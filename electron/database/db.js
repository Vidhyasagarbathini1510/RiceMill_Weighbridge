'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const { app } = require('electron');
const initSqlJs = require('sql.js');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

// Dedicated Rice Mill SQLite WASM Storage Path Resolution
function getRiceMillUserDataPath() {
  if (app && typeof app.getPath === 'function') {
    try {
      return app.getPath('userData');
    } catch (_) {}
  }
  // Standalone Node.js CLI environment: use OS AppData
  const baseAppData = process.env.APPDATA || (
    process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : path.join(os.homedir(), '.config')
  );
  return path.join(baseAppData, 'ricemill-weighbridge');
}

const userDataPath = getRiceMillUserDataPath();
const dbPath = path.join(userDataPath, 'ricemill_weighbridge.db');
const imagesDir = path.join(userDataPath, 'ricemill_images');

// Ensure dedicated directories exist
if (!fs.existsSync(userDataPath)) {
  fs.mkdirSync(userDataPath, { recursive: true });
}
if (!fs.existsSync(imagesDir)) {
  fs.mkdirSync(imagesDir, { recursive: true });
}

let dbInstance = null;

let saveTimeout = null;
let isSaving = false;
let pendingSave = false;

function saveToDisk() {
  if (!dbInstance) return;
  
  if (saveTimeout) {
    clearTimeout(saveTimeout);
  }
  
  saveTimeout = setTimeout(() => {
    saveTimeout = null;
    performSave();
  }, 100); // 100ms debounce to prevent multiple consecutive writes blocking the main thread
}

// ---- Safe saving ------------------------------------------------------------
// The database is held in memory and written out as a whole file. Writing that
// file in place is not crash-safe, so every save goes to a temp file first and
// is then renamed over the real one (a rename is atomic).
let tmpCounter = 0;
function nextTmpPath() {
  return `${dbPath}.${process.pid}.${++tmpCounter}.tmp`;
}

function finishAsyncSave(err, tmp) {
  isSaving = false;
  if (err) {
    console.error('[SQLite] Error persisting database to disk (async):', err);
    fs.unlink(tmp, () => {});
  }
  if (pendingSave) {
    pendingSave = false;
    performSave();
  }
}

// Second safety net: the file as it was one save ago (kept at most once a minute).
// If the newest file is ever unreadable, the app falls back to this copy.
const prevPath = () => `${dbPath}.prev`;
let lastPrevAt = 0;
let diskFileVerified = false;
function keepPreviousCopy() {
  try {
    // only copy a file that init() has verified/replaced, never an unchecked one
    if (!diskFileVerified || Date.now() - lastPrevAt < 60000 || !fs.existsSync(dbPath)) return;
    fs.copyFileSync(dbPath, prevPath());
    lastPrevAt = Date.now();
  } catch (_) {}
}

function writeFileAtomicSync(buffer) {
  const tmp = nextTmpPath();
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, buffer, 0, buffer.length, 0);
    fs.fsyncSync(fd); // force the bytes onto the disk before swapping
  } finally {
    fs.closeSync(fd);
  }
  keepPreviousCopy();
  try {
    fs.renameSync(tmp, dbPath);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (_) {}
    throw e;
  }
}

const BACKUP_KEEP_DAYS = 10;
// Daily backups (kept 10 days) in <userData>/backups. Only a healthy database is backed up.
const backupsDir = path.join(userDataPath, 'backups');
function listBackups() {
  try {
    return fs.readdirSync(backupsDir)
      .filter(f => /^ricemill_weighbridge_\d{8}\.db$/.test(f))
      .sort().reverse()
      .map(f => path.join(backupsDir, f));
  } catch (_) { return []; }
}
function makeDailyBackup(buffer) {
  try {
    fs.mkdirSync(backupsDir, { recursive: true });
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const target = path.join(backupsDir, `ricemill_weighbridge_${stamp}.db`);
    // Refresh today's backup at most once an hour, so a bad day cannot overwrite it quickly
    if (!fs.existsSync(target) || Date.now() - fs.statSync(target).mtimeMs > 3600000) {
      fs.writeFileSync(target, buffer);
    }
    // Keep the newest 10 daily backups; older ones are deleted automatically.
    listBackups().slice(BACKUP_KEEP_DAYS).forEach(f => { try { fs.unlinkSync(f); } catch (_) {} });
    // Safety copies taken before a cleanup: delete after the same 10 days.
    fs.readdirSync(backupsDir).filter(f => /^ricemill_weighbridge_prepurge_\d+\.db$/.test(f)).forEach(f => {
      const p = path.join(backupsDir, f);
      try { if (Date.now() - fs.statSync(p).mtimeMs > BACKUP_KEEP_DAYS * 86400000) fs.unlinkSync(p); } catch (_) {}
    });
  } catch (e) {
    console.error('[SQLite] Daily backup failed:', e.message);
  }
}

function performSave() {
  if (isSaving) {
    pendingSave = true;
    return;
  }
  
  isSaving = true;
  try {
    const startedAt = Date.now();
    const data = dbInstance.export();
    const buffer = Buffer.from(data);
    const blockedMs = Date.now() - startedAt;
    if (blockedMs > 150) {
      console.warn(`[SQLite] export() blocked the main process for ${blockedMs}ms (${(buffer.length / 1048576).toFixed(1)} MB)`);
    }
    // Write to a temp file, then swap it in. A power cut mid-write can never
    // leave a half-written ricemill_weighbridge.db.
    const tmp = nextTmpPath();
    fs.open(tmp, 'w', (openErr, fd) => {
      if (openErr) return finishAsyncSave(openErr, tmp);
      fs.write(fd, buffer, 0, buffer.length, 0, (writeErr) => {
        const afterSync = (syncErr) => {
          fs.close(fd, () => {
            const err = writeErr || syncErr;
            if (err) return finishAsyncSave(err, tmp);
            keepPreviousCopy();
            fs.rename(tmp, dbPath, (err2) => finishAsyncSave(err2, tmp));
          });
        };
        if (writeErr) return afterSync(null);
        fs.fsync(fd, afterSync); // data must be on the disk BEFORE the swap
      });
    });
  } catch (err) {
    isSaving = false;
    console.error('[SQLite] Error exporting database:', err);
  }
}

function saveToDiskSync() {
  if (!dbInstance) return;
  if (saveTimeout) {
    clearTimeout(saveTimeout);
    saveTimeout = null;
  }
  try {
    const startedAt = Date.now();
    const data = dbInstance.export();
    const buffer = Buffer.from(data);
    writeFileAtomicSync(buffer);
    console.log(`[SQLite] Synchronous database save completed in ${Date.now() - startedAt}ms (${(buffer.length / 1048576).toFixed(1)} MB).`);
  } catch (err) {
    console.error('[SQLite] Error persisting database synchronously:', err);
  }
}

// Image Utilities
function getRiceImagesDir() {
  return imagesDir;
}

function saveRiceImageBuffer(base64Data, prefix) {
  if (!base64Data || typeof base64Data !== 'string') return null;
  try {
    const cleanBase64 = base64Data.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(cleanBase64, 'base64');
    const fileName = `${prefix}_${Date.now()}.jpg`;
    const filePath = path.join(imagesDir, fileName);
    fs.writeFileSync(filePath, buffer);
    return filePath;
  } catch (err) {
    console.error('[SQLite] Error saving rice image buffer:', err);
    return null;
  }
}

function getRiceImageBase64(filePath) {
  if (!filePath || typeof filePath !== 'string') return null;
  try {
    if (fs.existsSync(filePath)) {
      const buffer = fs.readFileSync(filePath);
      return `data:image/jpeg;base64,${buffer.toString('base64')}`;
    }
  } catch (err) {
    console.error('[SQLite] Error reading rice image:', err);
  }
  return null;
}

function compressImage(base64Str) {
  return base64Str || '';
}

function saveImageSnapshot(prefix, base64Str) {
  return saveRiceImageBuffer(base64Str, prefix);
}

function readImageAsDataUrl(imagePath) {
  return getRiceImageBase64(imagePath);
}

// Initialize SQLite WASM Database
async function init() {
  console.log('[SQLite] Initializing Rice Mill WASM database at:', dbPath);
  const SQL = await initSqlJs();
  
  // Opens a file and checks it is really healthy (not just readable).
  const tryOpen = (file) => {
    try {
      const buf = fs.readFileSync(file);
      if (buf.length < 1024 || buf.toString('latin1', 0, 15) !== 'SQLite format 3') return null; // empty / not a database
      const candidate = new SQL.Database(buf);
      const res = candidate.exec('PRAGMA quick_check;');
      const ok = res.length && res[0].values[0][0] === 'ok';
      if (!ok) { candidate.close(); return null; }
      return { db: candidate, buf };
    } catch (_) { return null; }
  };

  if (!fs.existsSync(dbPath) && (fs.existsSync(prevPath()) || listBackups().length)) {
    // The main file is gone (e.g. power cut during a swap): never start empty if a copy exists.
    console.error('[SQLite] Main database file is missing, looking for a copy.');
    try { fs.writeFileSync(dbPath, Buffer.alloc(0)); } catch (_) {}
  }
  if (fs.existsSync(dbPath)) {
    const good = tryOpen(dbPath);
    if (good) {
      dbInstance = good.db;
      console.log('[SQLite] Rice Mill database loaded successfully from disk.');
      makeDailyBackup(good.buf);
    } else {
      // Corrupt database: keep the bad file for recovery and restore the newest healthy backup.
      console.error('[SQLite] Database failed the integrity check.');
      let restored = null;
      try { if (fs.statSync(dbPath).size > 0) fs.copyFileSync(dbPath, `${dbPath}.corrupt-${Date.now()}`); } catch (_) {}
      for (const b of [prevPath(), ...listBackups()]) {
        if (!fs.existsSync(b)) continue;
        restored = tryOpen(b);
        if (restored) { console.warn('[SQLite] Restored from backup:', b); break; }
      }
      if (restored) {
        dbInstance = restored.db;
        global.dbRestoredFromBackup = true;
      } else {
        // No healthy backup: never start silently with an empty database.
        throw new Error('The Rice Mill database file is damaged and no backup is available. ' +
          'The damaged file was kept as ricemill_weighbridge.db.corrupt-*. Please contact Noris Solutions.');
      }
    }
  } else {
    dbInstance = new SQL.Database();
    console.log('[SQLite] New Rice Mill database instance created.');
  }

  // WAL & Timeout Pragmas
  try {
    dbInstance.run('PRAGMA journal_mode = WAL;');
    dbInstance.run('PRAGMA busy_timeout = 5000;');
    dbInstance.run('PRAGMA synchronous = NORMAL;');
  } catch (e) {
    console.error('[SQLite] Error setting PRAGMAs:', e);
  }

  // 1. Sync Queue Table
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS sync_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      table_name TEXT NOT NULL,
      record_uuid TEXT NOT NULL,
      status TEXT DEFAULT 'PENDING',
      retry_count INTEGER DEFAULT 0,
      error_message TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 2. Users Table
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      full_name TEXT,
      role TEXT DEFAULT 'operator',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 3. Cameras Table
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS cameras (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      rtsp_port INTEGER DEFAULT 554,
      stream_path TEXT NOT NULL,
      username TEXT,
      password TEXT,
      group_name TEXT,
      group_id INTEGER,
      is_active INTEGER DEFAULT 1,
      status TEXT DEFAULT 'unknown',
      last_checked TEXT
    );
  `);

  // 4. Settings Table
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // 5. Purchase Weighments (Paddy Inward)
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS purchase_weighments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uuid TEXT UNIQUE NOT NULL,
      dc_num TEXT NOT NULL,
      center TEXT,
      truck_sheet TEXT,
      vehicle_no TEXT NOT NULL,
      phone TEXT,
      supplier TEXT,
      village TEXT,
      material TEXT,
      old_bags INTEGER DEFAULT 0,
      new_bags INTEGER DEFAULT 0,
      bags INTEGER DEFAULT 0,
      remarks TEXT,
      hamali REAL DEFAULT 0,
      hamali_name TEXT,
      godown TEXT,
      gross REAL DEFAULT 0,
      tare REAL DEFAULT 0,
      net REAL DEFAULT 0,
      moisture REAL DEFAULT 0,
      yield REAL DEFAULT 0,
      unloading REAL DEFAULT 0,
      other_deduction REAL DEFAULT 0,
      status TEXT DEFAULT '1ST_PENDING',
      date_time_1 TEXT NOT NULL,
      date_time_2 TEXT,
      operator TEXT DEFAULT 'Admin',
      image_path_1 TEXT,
      image_path_2 TEXT,
      image_path_3 TEXT,
      scan_doc_path TEXT,
      sync_status INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Auto-migrate missing columns for existing databases
  try { dbInstance.run("ALTER TABLE purchase_weighments ADD COLUMN hamali_name TEXT;"); } catch(e) {}
  try { dbInstance.run("ALTER TABLE purchase_weighments ADD COLUMN godown TEXT;"); } catch(e) {}
  try { dbInstance.run("ALTER TABLE purchase_weighments ADD COLUMN other_deduction REAL DEFAULT 0;"); } catch(e) {}
  // 6. Sales Weighments (Rice Outward)
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS sales_weighments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uuid TEXT UNIQUE NOT NULL,
      dc_num TEXT NOT NULL,
      center TEXT,
      party TEXT,
      phone TEXT,
      vehicle_no TEXT NOT NULL,
      material TEXT,
      bags INTEGER DEFAULT 0,
      bags_wt REAL DEFAULT 0,
      hamali REAL DEFAULT 0,
      gross REAL DEFAULT 0,
      tare REAL DEFAULT 0,
      net REAL DEFAULT 0,
      status TEXT DEFAULT '1ST_PENDING',
      date_time_1 TEXT NOT NULL,
      date_time_2 TEXT,
      operator TEXT DEFAULT 'Admin',
      image_path_1 TEXT,
      image_path_2 TEXT,
      image_path_3 TEXT,
      sync_status INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 7. Other Weighments (Public Commercial)
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS other_weighments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uuid TEXT UNIQUE NOT NULL,
      dc_num TEXT NOT NULL,
      wtype TEXT DEFAULT 'SINGLE',
      vehicle_no TEXT NOT NULL,
      phone TEXT,
      party TEXT,
      material TEXT,
      charges REAL DEFAULT 0,
      bags INTEGER DEFAULT 0,
      weight REAL DEFAULT 0,
      gross REAL DEFAULT 0,
      tare REAL DEFAULT 0,
      net REAL DEFAULT 0,
      date_time TEXT NOT NULL,
      operator TEXT DEFAULT 'Admin',
      image_path_1 TEXT,
      image_path_2 TEXT,
      sync_status INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 7b. Production Weighments (internal / self-use movement)
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS production_weighments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uuid TEXT UNIQUE NOT NULL,
      dc_num TEXT NOT NULL,
      vehicle_no TEXT NOT NULL,
      material TEXT,
      from_location TEXT,
      to_location TEXT,
      bags INTEGER DEFAULT 0,
      first_weight REAL DEFAULT 0,
      gross REAL DEFAULT 0,
      tare REAL DEFAULT 0,
      other_deduction REAL DEFAULT 0,
      net REAL DEFAULT 0,
      remarks TEXT,
      remarks_2 TEXT,
      status TEXT DEFAULT '1ST_PENDING',
      date_time_1 TEXT NOT NULL,
      date_time_2 TEXT,
      operator TEXT DEFAULT 'Admin',
      image_path_1 TEXT,
      image_path_2 TEXT,
      image_path_3 TEXT,
      image_path_4 TEXT,
      sync_status INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Audit Logs and Error Logs. Append-only: the triggers refuse any UPDATE or DELETE.
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      ts TEXT NOT NULL,
      user TEXT,
      role TEXT,
      action TEXT,
      module TEXT,
      record_id TEXT,
      summary TEXT,
      before_json TEXT,
      after_json TEXT,
      status TEXT DEFAULT 'success',
      prev_hash TEXT,
      hash TEXT
    );
  `);
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS error_logs (
      id TEXT PRIMARY KEY,
      ts TEXT NOT NULL,
      level TEXT,
      module TEXT,
      source TEXT,
      message TEXT,
      stack TEXT,
      context_json TEXT,
      repeated INTEGER,
      user TEXT,
      prev_hash TEXT,
      hash TEXT
    );
  `);
  try {
    dbInstance.run("CREATE INDEX IF NOT EXISTS idx_audit_logs_ts ON audit_logs(ts)");
    dbInstance.run("CREATE INDEX IF NOT EXISTS idx_error_logs_ts ON error_logs(ts)");
    for (const t of ['audit_logs', 'error_logs']) {
      dbInstance.run(`CREATE TRIGGER IF NOT EXISTS ${t}_no_update BEFORE UPDATE ON ${t} BEGIN SELECT RAISE(ABORT, 'Logs are read-only'); END;`);
      dbInstance.run(`CREATE TRIGGER IF NOT EXISTS ${t}_no_delete BEFORE DELETE ON ${t} BEGIN SELECT RAISE(ABORT, 'Logs are read-only'); END;`);
    }
  } catch (e) {
    console.error('[SQLite] Could not create the log table protections:', e);
  }

  // Safe Column Migrations
  // Final weight columns. They are calculated by the database itself, so they always equal
  // net (Gross - Tare - Other Deduction) and Gross - Tare, and cannot drift out of step.
  for (const t of ['purchase_weighments', 'sales_weighments', 'other_weighments', 'production_weighments']) {
    try { dbInstance.run(`ALTER TABLE ${t} ADD COLUMN final_weight REAL GENERATED ALWAYS AS (net) VIRTUAL;`); } catch (_) {}
    try { dbInstance.run(`ALTER TABLE ${t} ADD COLUMN nett_weight REAL GENERATED ALWAYS AS (MAX(0, COALESCE(gross,0) - COALESCE(tare,0))) VIRTUAL;`); } catch (_) {}
  }
  try { dbInstance.run("ALTER TABLE purchase_weighments ADD COLUMN phone TEXT;"); } catch (_) {}
  try { dbInstance.run("ALTER TABLE sales_weighments ADD COLUMN phone TEXT;"); } catch (_) {}
  try { dbInstance.run("ALTER TABLE other_weighments ADD COLUMN phone TEXT;"); } catch (_) {}
  try { dbInstance.run("ALTER TABLE purchase_weighments ADD COLUMN scan_doc_path TEXT;"); } catch (_) {}
  try { dbInstance.run("ALTER TABLE purchase_weighments ADD COLUMN image_path_4 TEXT;"); } catch (_) {}
  try { dbInstance.run("ALTER TABLE sales_weighments ADD COLUMN image_path_4 TEXT;"); } catch (_) {}
  try { dbInstance.run("ALTER TABLE other_weighments ADD COLUMN image_path_3 TEXT;"); } catch (_) {}
  try { dbInstance.run("ALTER TABLE other_weighments ADD COLUMN image_path_4 TEXT;"); } catch (_) {}
  try { dbInstance.run("ALTER TABLE sales_weighments ADD COLUMN scan_doc_path TEXT;"); } catch (_) {}
  try { dbInstance.run("ALTER TABLE other_weighments ADD COLUMN scan_doc_path TEXT;"); } catch (_) {}
  try { dbInstance.run("ALTER TABLE sales_weighments ADD COLUMN other_deduction REAL DEFAULT 0;"); } catch (_) {}
  try { dbInstance.run("ALTER TABLE other_weighments ADD COLUMN other_deduction REAL DEFAULT 0;"); } catch (_) {}
  // remarks = 1st weighment remarks, remarks_2 = 2nd weighment remarks
  try { dbInstance.run("ALTER TABLE purchase_weighments ADD COLUMN remarks_2 TEXT;"); } catch (_) {}
  try { dbInstance.run("ALTER TABLE sales_weighments ADD COLUMN remarks TEXT;"); } catch (_) {}
  try { dbInstance.run("ALTER TABLE sales_weighments ADD COLUMN remarks_2 TEXT;"); } catch (_) {}
  try { dbInstance.run("ALTER TABLE other_weighments ADD COLUMN remarks TEXT;"); } catch (_) {}
  try { dbInstance.run("ALTER TABLE other_weighments ADD COLUMN remarks_2 TEXT;"); } catch (_) {}

  // 8. Rice Masters Table
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS rice_masters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      name TEXT NOT NULL,
      code TEXT,
      phone TEXT,
      address TEXT,
      default_value REAL DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // 9. Rice Mill Settings Table
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS rice_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // 10. Scanned Transaction Documents Table
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS transaction_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_type TEXT NOT NULL,
      dc_no TEXT NOT NULL,
      transaction_uuid TEXT,
      doc_category TEXT DEFAULT 'GENERAL',
      file_name TEXT NOT NULL,
      file_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      file_size INTEGER DEFAULT 0,
      page_count INTEGER DEFAULT 1,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      sync_status TEXT DEFAULT 'PENDING'
    );
  `);
  try {
    dbInstance.run('CREATE INDEX IF NOT EXISTS idx_trans_docs ON transaction_documents (transaction_type, dc_no);');
  } catch (_) {}

  // 11. Independent DC Number Sequences Table
  dbInstance.run(`
    CREATE TABLE IF NOT EXISTS dc_number_sequences (
      dc_type TEXT PRIMARY KEY,
      last_number INTEGER NOT NULL DEFAULT 0
    );
  `);
  dbInstance.run("INSERT OR IGNORE INTO dc_number_sequences (dc_type, last_number) VALUES ('PURCHASE', 0)");
  dbInstance.run("INSERT OR IGNORE INTO dc_number_sequences (dc_type, last_number) VALUES ('SALES', 0)");
  dbInstance.run("INSERT OR IGNORE INTO dc_number_sequences (dc_type, last_number) VALUES ('OTHER', 0)");
  dbInstance.run("INSERT OR IGNORE INTO dc_number_sequences (dc_type, last_number) VALUES ('PRODUCTION', 0)");

  // Sync sequence table with existing records on disk if present
  syncDcSequenceWithExistingRecords();

  // Remove the retired standalone vehicle registry from existing databases.
  dbInstance.run('DROP TABLE IF EXISTS vehicle_tares');

  // Seed default admin user
  const userCheck = dbInstance.prepare('SELECT COUNT(*) as count FROM users');
  const userCount = userCheck.step() ? userCheck.getAsObject().count : 0;
  userCheck.free();

  if (userCount === 0) {
    console.log('[SQLite] Seeding default admin user...');
    const salt = bcrypt.genSaltSync(10);
    const hash = bcrypt.hashSync('admin123', salt);
    dbInstance.run(`
      INSERT INTO users (username, password_hash, full_name, role)
      VALUES (?, ?, ?, ?)
    `, ['admin', hash, 'Rice Mill Administrator', 'admin']);
    saveToDisk();
  }

  // Seed default cameras
  const cameraCheck = dbInstance.prepare('SELECT COUNT(*) as count FROM cameras');
  const cameraCount = cameraCheck.step() ? cameraCheck.getAsObject().count : 0;
  cameraCheck.free();

  if (cameraCount === 0) {
    console.log('[SQLite] Seeding default cameras...');
    const defaultCameras = [
      ['Gate Entry Cam', '192.168.0.3', 554, '/cam/realmonitor?channel=1&subtype=0', 'admin', 'admin.123$', 'Main Gate', 1, 1, 'online'],
      ['Weighbridge Outbound Cam', '192.168.0.12', 554, '/stream1', 'admin', 'Admin.123$', 'Weighbridge', 2, 1, 'online']
    ];

    for (const cam of defaultCameras) {
      dbInstance.run(`
        INSERT INTO cameras (name, ip_address, rtsp_port, stream_path, username, password, group_name, group_id, is_active, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, cam);
    }
    saveToDisk();
  }

  // Seed default Rice Masters if empty
  try {
    const riceMasterCheck = dbInstance.prepare('SELECT COUNT(*) as count FROM rice_masters');
    const rmCount = riceMasterCheck.step() ? riceMasterCheck.getAsObject().count : 0;
    riceMasterCheck.free();

    if (rmCount === 0) {
      console.log('[SQLite] Seeding default Rice Mill master records...');
      const seedCenters = ['Private', 'IKP Center', 'Govt Center', 'PACS', 'Market Yard', 'Mill Gate'];
      const seedMaterials = ['RAW PADDY', 'BOILED PADDY', 'STEAM PADDY', 'SONA MASOORI RICE', 'BROKEN RICE', 'BRAN', 'HUSK'];
      const seedSuppliers = ['CHANDRA SEKHAR', 'RAMA RAO', 'KOTI REDDY', 'VENKATESH'];
      const seedParties = ['HYDERABAD RICE TRADERS', 'SRI BALAJI TRADERS', 'METRO AGRO EXPORTS'];
      const seedVillages = ['WARANGAL', 'KARIMNAGAR', 'NIZAMABAD', 'KHAMMAM'];

      const seedGodowns = ['GODOWN 1', 'GODOWN 2', 'MAIN GODOWN', 'SHED A', 'SHED B'];
      const seedHamaliNames = ['RAMU TEAM', 'KOTI TEAM', 'SRINIVAS CONTRACTOR', 'VENKAT TEAM'];

      for (const name of seedCenters) addRiceMasterItem({ category: 'center', name });
      for (const name of seedMaterials) addRiceMasterItem({ category: 'material', name });
      for (const name of seedSuppliers) addRiceMasterItem({ category: 'supplier', name });
      for (const name of seedParties) addRiceMasterItem({ category: 'party', name });
      for (const name of seedVillages) addRiceMasterItem({ category: 'village', name });
      for (const name of seedGodowns) addRiceMasterItem({ category: 'godown', name });
      for (const name of seedHamaliNames) addRiceMasterItem({ category: 'hamali_name', name });
    }
  } catch (e) {
    console.error('[SQLite] Error seeding default Rice Masters:', e);
  }

  // Seed default Rice Mill Settings
  try {
    const settingsCheck = dbInstance.prepare('SELECT COUNT(*) as count FROM rice_settings');
    const rsCount = settingsCheck.step() ? settingsCheck.getAsObject().count : 0;
    settingsCheck.free();

    if (rsCount === 0) {
      dbInstance.run("INSERT INTO rice_settings (key, value) VALUES ('mill_name', 'SRI LAKSHMI RICE MILL')");
      dbInstance.run("INSERT INTO rice_settings (key, value) VALUES ('tagline', 'Modern Rice Mill & Weighbridge Division')");
      dbInstance.run("INSERT INTO rice_settings (key, value) VALUES ('default_bag_tare_wt', '0.05')");
      dbInstance.run("INSERT INTO rice_settings (key, value) VALUES ('default_hamali_rate', '10')");
      dbInstance.run("INSERT INTO rice_settings (key, value) VALUES ('moisture_limit', '17.0')");
    }
  } catch (e) {
    console.error('[SQLite] Error seeding default Rice Mill Settings:', e);
  }

  // Seed default admin user if not exists or ensure password is set
  try {
    const adminHash = bcrypt.hashSync('admin123', 10);
    const userCheck = dbInstance.prepare("SELECT COUNT(*) AS count FROM users WHERE username = 'admin'");
    const uCount = userCheck.step() ? userCheck.getAsObject().count : 0;
    userCheck.free();

    if (uCount === 0) {
      const insStmt = dbInstance.prepare("INSERT INTO users (username, password_hash, full_name, role) VALUES (?, ?, ?, ?)");
      insStmt.run(['admin', adminHash, 'Administrator', 'admin']);
      insStmt.free();
    }
  } catch (e) {
    console.error('[SQLite] Error seeding admin user:', e);
  }

  // Seed default general settings
  try {
    dbInstance.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('company_id', '987654321000000')");
    dbInstance.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('purchase_sync_url', 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=purchase')");
    dbInstance.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('boulder_sync_url', 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=purchase')");
    // Existing installs: move Purchase from the old endpoint to the shared ricemill-weighments.php one
    dbInstance.run("UPDATE settings SET value = 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=purchase' WHERE key IN ('purchase_sync_url', 'boulder_sync_url') AND value LIKE '%ricemill-purchase-weighment.php%'");
    dbInstance.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('production_sync_url', 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=production')");
    dbInstance.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('sales_sync_url','https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=sales')");
    dbInstance.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('other_sync_url', 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=other')");
    dbInstance.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('yard_sync_url', 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=other')");
    dbInstance.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('master_sync_url', 'https://crusher.norissolutions.com/backend/api/weighbridge/pending')");

    // Auto-migrate legacy crusher weighbridge URLs in existing databases to new Rice Mill endpoints
    dbInstance.run("UPDATE settings SET value = 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=purchase' WHERE key IN ('purchase_sync_url', 'boulder_sync_url') AND value LIKE '%weighbridge/boulders%'");
    dbInstance.run("UPDATE settings SET value = 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=sales' WHERE key = 'sales_sync_url' AND value LIKE '%weighbridge/sales%'");
    dbInstance.run("UPDATE settings SET value = 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=other' WHERE key IN ('yard_sync_url', 'other_sync_url') AND value LIKE '%weighbridge/yard%'");
  } catch (e) {}

  saveToDiskSync();
  diskFileVerified = true; // from here on the file on disk is one we wrote ourselves
  startBackupScheduler();
}

// The app can stay open for days, so also check once an hour whether today's
// backup exists yet. The first check of each new day creates it.
let backupTimer = null;
function startBackupScheduler() {
  if (backupTimer) clearInterval(backupTimer);
  backupTimer = setInterval(() => {
    try {
      if (!dbInstance) return;
      const d = new Date();
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
      if (fs.existsSync(path.join(backupsDir, `ricemill_weighbridge_${stamp}.db`))) return;
      const check = dbInstance.exec('PRAGMA quick_check;');
      if (check.length && check[0].values[0][0] === 'ok') makeDailyBackup(Buffer.from(dbInstance.export()));
    } catch (e) {
      console.error('[SQLite] Scheduled backup failed:', e.message);
    }
  }, 3600000);
  if (backupTimer.unref) backupTimer.unref();
}

// --- AUTHENTICATION & USERS ---
function loginUser(username, password) {
  if (!username || !password) {
    return { success: false, message: 'Username and password are required' };
  }

  const cleanUser = String(username).trim();
  const cleanPass = String(password);

  const stmt = dbInstance.prepare('SELECT * FROM users WHERE username = ?');
  stmt.bind([cleanUser]);
  let user = null;
  if (stmt.step()) {
    user = stmt.getAsObject();
  }
  stmt.free();

  // If user is admin but not in DB yet, verify admin123 directly
  if (!user && cleanUser === 'admin') {
    if (cleanPass === 'admin123') {
      const adminHash = bcrypt.hashSync('admin123', 10);
      try {
        const insStmt = dbInstance.prepare("INSERT OR REPLACE INTO users (username, password_hash, full_name, role) VALUES (?, ?, ?, ?)");
        insStmt.run(['admin', adminHash, 'Administrator', 'admin']);
        insStmt.free();
        saveToDisk();
      } catch (_) {}
      return {
        success: true,
        user: { username: 'admin', full_name: 'Administrator', role: 'admin' },
        token: `token_admin_${Date.now()}`
      };
    } else {
      return { success: false, message: 'Invalid password' };
    }
  }

  if (!user) return { success: false, message: 'User not found' };

  const isMatch = bcrypt.compareSync(cleanPass, user.password_hash);
  if (!isMatch) return { success: false, message: 'Invalid password' };

  const { password_hash, ...safeUser } = user;
  return {
    success: true,
    user: safeUser,
    token: `token_${safeUser.id}_${Date.now()}`
  };
}

const USER_ROLES = ['admin', 'operator'];

// Operator logins list. Never returns password_hash — passwords are stored
// as bcrypt hashes and cannot be shown back.
function getUsers() {
  const stmt = dbInstance.prepare('SELECT id, username, full_name, role, created_at FROM users ORDER BY id');
  const users = [];
  while (stmt.step()) users.push(stmt.getAsObject());
  stmt.free();
  return users;
}

function countAdmins(excludeId) {
  const stmt = dbInstance.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND id != ?");
  stmt.bind([excludeId || 0]);
  const c = stmt.step() ? stmt.getAsObject().c : 0;
  stmt.free();
  return c;
}

// Insert (no id) or update (id) an operator login. On update an empty
// password keeps the existing one.
function saveUser({ id, username, full_name, password, role } = {}) {
  try {
    const cleanUser = String(username || '').trim();
    const cleanName = String(full_name || '').trim();
    const cleanRole = USER_ROLES.includes(role) ? role : 'operator';
    const pass = password == null ? '' : String(password);

    if (!cleanName) return { success: false, message: 'Operator name is required' };
    if (!cleanUser) return { success: false, message: 'User ID is required' };
    if (/\s/.test(cleanUser)) return { success: false, message: 'User ID cannot contain spaces' };
    if (!id && !pass) return { success: false, message: 'Password is required for a new login' };
    if (pass && pass.length < 4) return { success: false, message: 'Password must be at least 4 characters' };

    const dup = dbInstance.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE AND id != ?');
    dup.bind([cleanUser, id || 0]);
    const taken = dup.step();
    dup.free();
    if (taken) return { success: false, message: `User ID "${cleanUser}" already exists` };

    if (id) {
      if (cleanRole !== 'admin' && countAdmins(id) === 0) {
        return { success: false, message: 'At least one Admin login must remain' };
      }
      if (pass) {
        dbInstance.run('UPDATE users SET username = ?, full_name = ?, role = ?, password_hash = ? WHERE id = ?',
          [cleanUser, cleanName, cleanRole, bcrypt.hashSync(pass, 10), id]);
      } else {
        dbInstance.run('UPDATE users SET username = ?, full_name = ?, role = ? WHERE id = ?',
          [cleanUser, cleanName, cleanRole, id]);
      }
    } else {
      dbInstance.run('INSERT INTO users (username, password_hash, full_name, role) VALUES (?, ?, ?, ?)',
        [cleanUser, bcrypt.hashSync(pass, 10), cleanName, cleanRole]);
    }
    saveToDisk();
    return { success: true };
  } catch (e) {
    console.error('[SQLite] Error saving user:', e);
    return { success: false, message: e.message };
  }
}

function deleteUser(id) {
  try {
    if (!id) return { success: false, message: 'Select a login to delete' };
    const stmt = dbInstance.prepare('SELECT role FROM users WHERE id = ?');
    stmt.bind([id]);
    const row = stmt.step() ? stmt.getAsObject() : null;
    stmt.free();
    if (!row) return { success: false, message: 'Login not found' };
    if (row.role === 'admin' && countAdmins(id) === 0) {
      return { success: false, message: 'Cannot delete the last Admin login' };
    }
    dbInstance.run('DELETE FROM users WHERE id = ?', [id]);
    saveToDisk();
    return { success: true };
  } catch (e) {
    console.error('[SQLite] Error deleting user:', e);
    return { success: false, message: e.message };
  }
}

// --- CAMERAS ---
function getAllCameras() {
  const stmt = dbInstance.prepare('SELECT * FROM cameras');
  const cameras = [];
  while (stmt.step()) {
    cameras.push(stmt.getAsObject());
  }
  stmt.free();
  return cameras;
}

function addCamera(cam) {
  const stmt = dbInstance.prepare(`
    INSERT INTO cameras (name, ip_address, rtsp_port, stream_path, username, password, group_name, group_id, is_active, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run([
    cam.name,
    cam.ip_address,
    cam.rtsp_port || 554,
    cam.stream_path,
    cam.username || '',
    cam.password || '',
    cam.group_name || '',
    cam.group_id || 1,
    cam.is_active !== undefined ? cam.is_active : 1,
    cam.status || 'unknown'
  ]);
  stmt.free();
  saveToDisk();
  return true;
}

function updateCamera(cam) {
  const stmt = dbInstance.prepare(`
    UPDATE cameras
    SET name = ?, ip_address = ?, rtsp_port = ?, stream_path = ?, username = ?, password = ?, group_name = ?, group_id = ?, is_active = ?
    WHERE id = ?
  `);
  stmt.run([
    cam.name,
    cam.ip_address,
    cam.rtsp_port || 554,
    cam.stream_path,
    cam.username || '',
    cam.password || '',
    cam.group_name || '',
    cam.group_id || 1,
    cam.is_active !== undefined ? cam.is_active : 1,
    cam.id
  ]);
  stmt.free();
  saveToDisk();
  return true;
}

function deleteCamera(id) {
  dbInstance.run('DELETE FROM cameras WHERE id = ?', [id]);
  saveToDisk();
  return true;
}

function updateCameraStatus(id, status) {
  const stmt = dbInstance.prepare('UPDATE cameras SET status = ?, last_checked = ? WHERE id = ?');
  stmt.run([status, new Date().toISOString(), id]);
  stmt.free();
  saveToDisk();
  return true;
}

// --- GENERAL SETTINGS ---
function getSettings() {
  const stmt = dbInstance.prepare('SELECT * FROM settings');
  const settingsObj = {};
  while (stmt.step()) {
    const row = stmt.getAsObject();
    settingsObj[row.key] = row.value;
  }
  stmt.free();
  return settingsObj;
}

function saveSetting(key, value) {
  dbInstance.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, value]);
  saveToDisk();
  return true;
}

// --- INDEPENDENT DC SEQUENCE HELPERS ---
function getMaxDcFromTable(tableName) {
  try {
    const res = dbInstance.exec(`SELECT dc_num FROM ${tableName}`);
    if (res.length > 0 && res[0].values) {
      let maxNum = 0;
      for (const row of res[0].values) {
        const val = String(row[0] || '');
        const match = val.match(/\d+/);
        if (match) {
          const num = parseInt(match[0], 10);
          if (!isNaN(num) && num > maxNum) {
            maxNum = num;
          }
        }
      }
      return maxNum;
    }
  } catch (e) {}
  return 0;
}

function syncDcSequenceWithExistingRecords() {
  try {
    const manual = (type) => {
      try {
        const r = dbInstance.exec("SELECT value FROM settings WHERE key = ?", [`dc_seq_manual_${type}`]);
        return !!(r.length && r[0].values.length && String(r[0].values[0][0]) === '1');
      } catch (_) { return false; }
    };
    const pMax = getMaxDcFromTable('purchase_weighments');
    const sMax = getMaxDcFromTable('sales_weighments');
    const oMax = getMaxDcFromTable('other_weighments');

    // A type whose number was set by hand (lower than existing DCs) is left exactly as chosen
    if (!manual('PURCHASE')) dbInstance.run("UPDATE dc_number_sequences SET last_number = MAX(last_number, ?) WHERE dc_type = 'PURCHASE'", [pMax]);
    if (!manual('SALES')) dbInstance.run("UPDATE dc_number_sequences SET last_number = MAX(last_number, ?) WHERE dc_type = 'SALES'", [sMax]);
    if (!manual('OTHER')) dbInstance.run("UPDATE dc_number_sequences SET last_number = MAX(last_number, ?) WHERE dc_type = 'OTHER'", [oMax]);
  } catch (e) {
    console.error('[SQLite] Error syncing DC sequences with existing records:', e);
  }
}

const DC_SEQUENCE_TYPES = [
  { type: 'PURCHASE', table: 'purchase_weighments', label: 'Purchase' },
  { type: 'SALES', table: 'sales_weighments', label: 'Sales' },
  { type: 'OTHER', table: 'other_weighments', label: 'Others' },
  { type: 'PRODUCTION', table: 'production_weighments', label: 'Production' }
];

// Text in front of the number for a sequence ("DC-" unless changed in Settings > DC Numbers)
function getDcPrefix(type) {
  try {
    const r = dbInstance.exec("SELECT value FROM settings WHERE key = ?", [`dc_prefix_${String(type).toUpperCase()}`]);
    if (r.length && r[0].values.length) return String(r[0].values[0][0] ?? '');
  } catch (_) {}
  return 'DC-';
}

// Highest number already used among DCs that start with this exact prefix
function getMaxDcWithPrefix(tableName, prefix) {
  try {
    const p = String(prefix);
    const res = dbInstance.exec(`SELECT dc_num FROM ${tableName}`);
    let max = 0;
    if (res.length && res[0].values) {
      for (const row of res[0].values) {
        const v = String(row[0] || '').trim();
        if (!v.startsWith(p)) continue;
        const rest = v.slice(p.length);
        if (/^[0-9]+$/.test(rest)) max = Math.max(max, parseInt(rest, 10) || 0);
      }
    }
    return max;
  } catch (_) { return 0; }
}

// Settings > DC Numbers: prefix, current counter and highest DC already used, for every sequence
function getDcSequences() {
  return DC_SEQUENCE_TYPES.map(({ type, table, label }) => {
    const prefix = getDcPrefix(type);
    let last = 0;
    try {
      const stmt = dbInstance.prepare("SELECT last_number FROM dc_number_sequences WHERE dc_type = ?");
      stmt.bind([type]);
      if (stmt.step()) last = Number(stmt.getAsObject().last_number) || 0;
      stmt.free();
    } catch (_) {}
    return {
      type, label,
      last_number: last,
      next_number: last + 1,
      prefix,
      next_dc: `${prefix}${last + 1}`,
      highest_used: getMaxDcWithPrefix(table, prefix)
    };
  });
}

// Make `nextNumber` the DC number the next record will get. A number at or below one that is
// already used is allowed (e.g. restarting from 1); it is remembered so the start-up check
// that normally raises the counter to the highest existing DC does not undo it.
function setDcSequence(type, nextNumber, newPrefix) {
  const cfg = DC_SEQUENCE_TYPES.find(t => t.type === String(type).toUpperCase());
  if (!cfg) return { success: false, message: 'Unknown DC type.' };
  const n = parseInt(nextNumber, 10);
  if (!Number.isInteger(n) || n < 1) return { success: false, message: 'Enter a whole number of 1 or more.' };

  // Prefix: letters and - _ / . only (no digits, so the number can always be read back from a DC)
  let prefix = getDcPrefix(cfg.type);
  if (typeof newPrefix === 'string') {
    const p = newPrefix.trim();
    if (p.length > 10 || !/^[A-Za-z\-_/.]*$/.test(p)) {
      return { success: false, message: 'Prefix can have up to 10 letters or - _ / . only (no numbers or spaces).' };
    }
    prefix = p;
    dbInstance.run("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", [`dc_prefix_${cfg.type}`, prefix]);
  }

  const used = getMaxDcWithPrefix(cfg.table, prefix);
  dbInstance.run("UPDATE dc_number_sequences SET last_number = ? WHERE dc_type = ?", [n - 1, cfg.type]);
  dbInstance.run("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", [`dc_seq_manual_${cfg.type}`, n <= used ? '1' : '0']);
  saveToDisk();
  return { success: true, next_dc: `${prefix}${n}`, repeats_old: n <= used, highest_used: used };
}

function getSequenceNextDc(dcType) {
  if (!dbInstance) return 'DC-1';
  try {
    const key = String(dcType).toUpperCase();
    const stmt = dbInstance.prepare("SELECT last_number FROM dc_number_sequences WHERE dc_type = ?");
    stmt.bind([key]);
    let lastNum = 0;
    if (stmt.step()) {
      lastNum = Number(stmt.getAsObject().last_number) || 0;
    }
    stmt.free();
    return `${getDcPrefix(key)}${lastNum + 1}`;
  } catch (e) {
    console.error(`[SQLite] Error getting next DC for ${dcType}:`, e);
    return 'DC-1';
  }
}

function incrementSequenceDc(dcType) {
  if (!dbInstance) return 'DC-1';
  try {
    const key = String(dcType).toUpperCase();
    dbInstance.run("UPDATE dc_number_sequences SET last_number = last_number + 1 WHERE dc_type = ?", [key]);
    saveToDisk();
    return getSequenceNextDc(key);
  } catch (e) {
    console.error(`[SQLite] Error incrementing DC for ${dcType}:`, e);
    return 'DC-1';
  }
}

// --- RICE MILL PURCHASE (PADDY INWARD) ---
function getNextPurchaseDc() {
  return getSequenceNextDc('PURCHASE');
}

function savePurchase1st(data, images = {}) {
  const uuid = data.uuid || crypto.randomUUID();
  const nextDc = getNextPurchaseDc();
  const dc_num = String(data.dc_num || nextDc).trim();
  
  if (!data.dc_num || String(data.dc_num).trim() === nextDc) {
    incrementSequenceDc('PURCHASE');
  } else {
    const match = dc_num.match(/\d+/);
    if (match) {
      const num = parseInt(match[0], 10);
      if (!isNaN(num) && num > 0) {
        dbInstance.run("UPDATE dc_number_sequences SET last_number = MAX(last_number, ?) WHERE dc_type = 'PURCHASE'", [num]);
      }
    }
  }
  const date_time_1 = data.date_time_1 || new Date().toLocaleString();

  const img1 = saveRiceImageBuffer(images.cam1 || images.image1, `purch_${dc_num}_cam1`);
  const img2 = saveRiceImageBuffer(images.cam2 || images.image2, `purch_${dc_num}_cam2`);
  const img3 = saveRiceImageBuffer(images.cam3 || images.image3, `purch_${dc_num}_cam3`);
  const scanDoc = saveRiceImageBuffer(images.scanDoc || images.scandoc || images.scan_doc, `purch_${dc_num}_doc`);

  const oldBags = parseInt(data.old_bags || 0, 10);
  const newBags = parseInt(data.new_bags || 0, 10);
  const totalBags = parseInt(data.bags || (oldBags + newBags), 10);

  const stmt = dbInstance.prepare(`
    INSERT INTO purchase_weighments (
      uuid, dc_num, center, truck_sheet, vehicle_no, phone, supplier, village,
      material, old_bags, new_bags, bags, remarks, hamali, hamali_name, godown, gross,
      status, date_time_1, operator, image_path_1, image_path_2, image_path_3, scan_doc_path
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '1ST_PENDING', ?, ?, ?, ?, ?, ?)
  `);

  stmt.run([
    uuid,
    dc_num,
    data.center || 'Private',
    data.truck_sheet || '',
    (data.vehicle_no || '').trim().toUpperCase(),
    (data.phone || '').trim(),
    (data.supplier || '').trim().toUpperCase(),
    data.village || '',
    (data.material || 'RAW PADDY').trim().toUpperCase(),
    oldBags,
    newBags,
    totalBags,
    data.remarks || '',
    parseFloat(data.hamali || 0),
    (data.hamali_name || data.hamaliName || '').trim().toUpperCase(),
    (data.godown || data.godam || '').trim().toUpperCase(),
    parseFloat(data.gross || 0),
    date_time_1,
    data.operator || 'Admin',
    img1, img2, img3, scanDoc
  ]);
  stmt.free();

  pushToSyncQueue('purchase_weighments', uuid);
  saveToDisk();
  return { success: true, uuid, dc_num, status: '1ST_PENDING' };
}

function getPendingPurchases(search = '') {
  const query = `
    SELECT * FROM purchase_weighments
    WHERE status = '1ST_PENDING'
    ORDER BY id DESC
  `;
  const res = dbInstance.exec(query);
  if (!res.length || !res[0].values) return [];
  
  const cols = res[0].columns;
  const list = res[0].values.map(row => {
    const obj = {};
    cols.forEach((col, idx) => { obj[col] = row[idx]; });
    return obj;
  });

  if (!search) return list;
  const s = search.toLowerCase();
  return list.filter(r => 
    String(r.dc_num).toLowerCase().includes(s) ||
    String(r.vehicle_no).toLowerCase().includes(s) ||
    String(r.supplier).toLowerCase().includes(s) ||
    String(r.truck_sheet).toLowerCase().includes(s) ||
    String(r.phone).toLowerCase().includes(s)
  );
}

function completePurchase2nd(data, images = {}) {
  const dc_num = String(data.dc_num).trim();
  const date_time_2 = data.date_time_2 || new Date().toLocaleString();
  let w1 = parseFloat(data.gross || 0);
  if (w1 <= 0) {
    const prev = getPurchaseByDc(dc_num, false);
    if (prev && prev.gross) w1 = parseFloat(prev.gross);
  }
  let w2 = parseFloat(data.tare || 0);
  const gross = (w1 > 0 && w2 > 0) ? Math.max(w1, w2) : (w1 || w2 || 0);
  const tare = (w1 > 0 && w2 > 0) ? Math.min(w1, w2) : 0;
  const other_deduction = parseFloat(data.other_deduction || 0);
  const net = Math.max(0, gross - tare - other_deduction);

  // 2nd weighment photos are kept in slots 3 and 4 so the 1st weighment's photos (1 and 2) stay intact
  const img3 = saveRiceImageBuffer(images.cam1 || images.image1, `purch_${dc_num}_2nd_cam1`);
  const img4 = saveRiceImageBuffer(images.cam2 || images.image2, `purch_${dc_num}_2nd_cam2`);

  let sql = `
    UPDATE purchase_weighments SET
      gross = ?,
      tare = ?,
      net = ?,
      other_deduction = ?,
      moisture = ?,
      yield = ?,
      unloading = ?,
      hamali = ?,
      hamali_name = COALESCE(?, hamali_name),
      godown = COALESCE(?, godown),
      bags = ?,
      status = 'COMPLETED',
      date_time_2 = ?,
      remarks = COALESCE(?, remarks),
      remarks_2 = ?
  `;
  const params = [
    gross,
    tare,
    net,
    other_deduction,
    parseFloat(data.moisture || 0),
    parseFloat(data.yield || 0),
    parseFloat(data.unloading || 0),
    parseFloat(data.hamali || 0),
    data.hamali_name ? data.hamali_name.trim().toUpperCase() : null,
    data.godown ? data.godown.trim().toUpperCase() : null,
    parseInt(data.bags || 0, 10),
    date_time_2,
    data.remarks || null,
    data.remarks_2 || ''
  ];

  if (img3) {
    sql += `, image_path_3 = ?`;
    params.push(img3);
  }
  if (img4) {
    sql += `, image_path_4 = ?`;
    params.push(img4);
  }

  sql += ` WHERE dc_num = ? AND status = '1ST_PENDING'`;
  params.push(dc_num);

  dbInstance.run(sql, params);
  
  const updated = getPurchaseByDc(dc_num);
  if (updated && updated.uuid) {
    pushToSyncQueue('purchase_weighments', updated.uuid);
  }
  saveToDisk();

  return updated;
}

function getPurchaseByDc(dc_num, withImages = true) {
  const stmt = dbInstance.prepare("SELECT * FROM purchase_weighments WHERE dc_num = ? ORDER BY id DESC LIMIT 1");
  stmt.bind([String(dc_num).trim()]);
  
  let record = null;
  if (stmt.step()) {
    record = stmt.getAsObject();
  }
  stmt.free();

  if (record && withImages) {
    if (record.image_path_1) record.image_base64_1 = getRiceImageBase64(record.image_path_1);
    if (record.image_path_2) record.image_base64_2 = getRiceImageBase64(record.image_path_2);
    if (record.image_path_3) record.image_base64_3 = getRiceImageBase64(record.image_path_3);
    if (record.image_path_4) record.image_base64_4 = getRiceImageBase64(record.image_path_4);
    if (record.scan_doc_path) record.scan_doc_base64 = getRiceImageBase64(record.scan_doc_path);
  }
  return record;
}

// Reports can ask for more than the default 200 rows (e.g. a whole month).
function historyLimit(filters) {
  const n = parseInt(filters && filters.limit, 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, 1), 20000) : 200;
}

function getPurchaseHistory(filters = {}) {
  let sql = "SELECT * FROM purchase_weighments WHERE 1=1";
  const params = [];

  if (filters.search) {
    const s = `%${filters.search}%`;
    sql += " AND (dc_num LIKE ? OR vehicle_no LIKE ? OR supplier LIKE ? OR truck_sheet LIKE ? OR phone LIKE ?)";
    params.push(s, s, s, s, s);
  }

  sql += ` ORDER BY id DESC LIMIT ${historyLimit(filters)}`;

  const res = dbInstance.exec(sql, params);
  if (!res.length || !res[0].values) return [];
  const cols = res[0].columns;
  return res[0].values.map(row => {
    const obj = {};
    cols.forEach((col, idx) => { obj[col] = row[idx]; });
    return obj;
  });
}

function markPurchaseSynced(uuid) {
  if (!dbInstance || !uuid) return;
  try {
    dbInstance.run("UPDATE purchase_weighments SET sync_status = 1 WHERE uuid = ?", [uuid]);
    saveToDisk();
  } catch (e) {}
}

// --- ADMIN REPORT EDITS ---
// Editable columns per report type. Nett is never taken from the client: it
// is recomputed here from gross / tare / deductions.
const REPORT_EDIT_CONFIG = {
  purchase: {
    table: 'purchase_weighments',
    text: ['vehicle_no', 'center', 'supplier', 'material', 'godown', 'hamali_name', 'remarks', 'remarks_2'],
    num: ['bags', 'gross', 'tare', 'other_deduction', 'moisture', 'yield', 'hamali', 'unloading'],
    net: r => Math.max(0, r.gross - r.tare - r.other_deduction)
  },
  sales: {
    table: 'sales_weighments',
    text: ['vehicle_no', 'center', 'party', 'material', 'remarks', 'remarks_2'],
    num: ['bags', 'bags_wt', 'hamali', 'gross', 'tare', 'other_deduction'],
    net: r => Math.max(0, r.gross - r.tare - r.bags_wt - r.other_deduction)
  },
  others: {
    table: 'other_weighments',
    text: ['vehicle_no', 'party', 'material', 'remarks', 'remarks_2'],
    num: ['bags', 'charges', 'gross', 'tare', 'other_deduction'],
    // single weighments have no tare: the gross is the weight
    net: r => (r.tare > 0 ? Math.max(0, r.gross - r.tare - r.other_deduction) : r.gross)
  }
};

// --- AUDIT / ERROR LOG TABLES (used only by services/logService.js) ---
const LOG_TABLES = {
  audit: {
    table: 'audit_logs',
    cols: ['id', 'ts', 'user', 'role', 'action', 'module', 'record_id', 'summary', 'before_json', 'after_json', 'status', 'prev_hash', 'hash']
  },
  error: {
    table: 'error_logs',
    cols: ['id', 'ts', 'level', 'module', 'source', 'message', 'stack', 'context_json', 'repeated', 'user', 'prev_hash', 'hash']
  }
};

function isLogDbReady() {
  return !!dbInstance;
}

// rows: arrays of values in LOG_TABLES[type].cols order. All-or-nothing; returns false if it could not be stored.
function appendLogRows(type, rows) {
  const cfg = LOG_TABLES[type];
  if (!dbInstance || !cfg || !rows || !rows.length) return !!dbInstance;
  try {
    dbInstance.run('BEGIN');
    const stmt = dbInstance.prepare(`INSERT INTO ${cfg.table} (${cfg.cols.join(', ')}) VALUES (${cfg.cols.map(() => '?').join(', ')})`);
    for (const r of rows) stmt.run(r);
    stmt.free();
    dbInstance.run('COMMIT');
    saveToDisk();
    return true;
  } catch (err) {
    try { dbInstance.run('ROLLBACK'); } catch (_) {}
    console.warn('[SQLite] Could not store log rows:', err.message);
    return false;
  }
}

// Every log row, oldest first, as plain objects.
function readLogRows(type) {
  const cfg = LOG_TABLES[type];
  if (!dbInstance || !cfg) return [];
  const res = dbInstance.exec(`SELECT ${cfg.cols.join(', ')} FROM ${cfg.table} ORDER BY rowid ASC`);
  if (!res.length) return [];
  return res[0].values.map(v => {
    const o = {};
    res[0].columns.forEach((c, i) => { o[c] = v[i]; });
    return o;
  });
}

function getLastLogHash(type) {
  const cfg = LOG_TABLES[type];
  if (!dbInstance || !cfg) return '';
  const res = dbInstance.exec(`SELECT hash FROM ${cfg.table} ORDER BY rowid DESC LIMIT 1`);
  return res.length && res[0].values.length ? (res[0].values[0][0] || '') : '';
}

// Read-only copy of a report row, used by the audit log for the "before" values.
function getReportRecordRaw(type, id) {
  const cfg = REPORT_EDIT_CONFIG[type];
  if (!cfg || !dbInstance) return null;
  const stmt = dbInstance.prepare(`SELECT * FROM ${cfg.table} WHERE id = ?`);
  stmt.bind([id]);
  const row = stmt.step() ? stmt.getAsObject() : null;
  stmt.free();
  return row;
}

function updateReportRecord(type, id, data = {}) {
  const cfg = REPORT_EDIT_CONFIG[type];
  if (!cfg) return { success: false, message: 'Unknown report type' };

  const stmt = dbInstance.prepare(`SELECT * FROM ${cfg.table} WHERE id = ?`);
  stmt.bind([id]);
  const current = stmt.step() ? stmt.getAsObject() : null;
  stmt.free();
  if (!current) return { success: false, message: 'Record not found' };

  const merged = { ...current };
  cfg.text.forEach(col => {
    if (data[col] !== undefined) {
      const v = String(data[col] ?? '').trim();
      merged[col] = col.startsWith('remarks') ? v : v.toUpperCase();
    }
  });
  cfg.num.forEach(col => {
    if (data[col] !== undefined) {
      merged[col] = col === 'bags' ? (parseInt(data[col], 10) || 0) : (parseFloat(data[col]) || 0);
    }
  });
  cfg.num.forEach(col => { merged[col] = Number(merged[col]) || 0; });

  if (merged.gross > 0 && merged.tare > merged.gross) {
    return { success: false, message: 'Tare cannot be more than Gross' };
  }
  merged.net = cfg.net(merged);

  const cols = [...cfg.text, ...cfg.num, 'net'];
  const extra = type === 'others' ? ', weight = ?' : '';
  const params = cols.map(c => merged[c]);
  if (type === 'others') params.push(merged.net);
  params.push(id);
  dbInstance.run(
    `UPDATE ${cfg.table} SET ${cols.map(c => `${c} = ?`).join(', ')}${extra}, sync_status = 0 WHERE id = ?`,
    params
  );

  if (current.uuid) pushToSyncQueue(cfg.table, current.uuid);
  saveToDisk();

  const out = dbInstance.prepare(`SELECT * FROM ${cfg.table} WHERE id = ?`);
  out.bind([id]);
  const updated = out.step() ? out.getAsObject() : null;
  out.free();
  return { success: true, record: updated };
}

// --- RICE MILL PRODUCTION (INTERNAL / SELF-USE) ---
function rowsToObjects(res) {
  if (!res.length || !res[0].values) return [];
  const cols = res[0].columns;
  return res[0].values.map(row => {
    const obj = {};
    cols.forEach((col, idx) => { obj[col] = row[idx]; });
    return obj;
  });
}

function getNextProductionDc() {
  return getSequenceNextDc('PRODUCTION');
}

function saveProduction1st(data, images = {}) {
  const uuid = data.uuid || crypto.randomUUID();
  const nextDc = getNextProductionDc();
  const dc_num = String(data.dc_num || nextDc).trim();

  if (!data.dc_num || String(data.dc_num).trim() === nextDc) {
    incrementSequenceDc('PRODUCTION');
  } else {
    const match = dc_num.match(/\d+/);
    if (match) {
      const num = parseInt(match[0], 10);
      if (!isNaN(num) && num > 0) {
        dbInstance.run("UPDATE dc_number_sequences SET last_number = MAX(last_number, ?) WHERE dc_type = 'PRODUCTION'", [num]);
      }
    }
  }
  const date_time_1 = data.date_time_1 || new Date().toLocaleString();

  const img1 = saveRiceImageBuffer(images.cam1 || images.image1, `prod_${dc_num}_cam1`);
  const img2 = saveRiceImageBuffer(images.cam2 || images.image2, `prod_${dc_num}_cam2`);

  const stmt = dbInstance.prepare(`
    INSERT INTO production_weighments (
      uuid, dc_num, vehicle_no, material, from_location, to_location, bags,
      first_weight, remarks, status, date_time_1, operator, image_path_1, image_path_2
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '1ST_PENDING', ?, ?, ?, ?)
  `);
  stmt.run([
    uuid,
    dc_num,
    (data.vehicle_no || '').trim().toUpperCase(),
    (data.material || '').trim().toUpperCase(),
    (data.from_location || '').trim().toUpperCase(),
    (data.to_location || '').trim().toUpperCase(),
    parseInt(data.bags || 0, 10),
    parseFloat(data.first_weight || 0),
    data.remarks || '',
    date_time_1,
    data.operator || 'Admin',
    img1, img2
  ]);
  stmt.free();

  saveToDisk();
  pushToSyncQueue('production_weighments', uuid);
  return { success: true, uuid, dc_num, status: '1ST_PENDING' };
}

function markProductionSynced(uuid) {
  if (!dbInstance || !uuid) return;
  try {
    dbInstance.run("UPDATE production_weighments SET sync_status = 1 WHERE uuid = ?", [uuid]);
    saveToDisk();
  } catch (e) {}
}

function getPendingProductions() {
  return rowsToObjects(dbInstance.exec(
    "SELECT * FROM production_weighments WHERE status = '1ST_PENDING' ORDER BY id DESC"
  ));
}

function completeProduction2nd(data, images = {}) {
  const dc_num = String(data.dc_num).trim();
  const date_time_2 = data.date_time_2 || new Date().toLocaleString();
  const prev = getProductionByDc(dc_num, false);
  const w1 = parseFloat((prev && prev.first_weight) || 0);
  const w2 = parseFloat(data.second_weight || 0);
  // Auto swap: higher weight is Gross, lower weight is Tare
  const gross = (w1 > 0 && w2 > 0) ? Math.max(w1, w2) : (w1 || w2 || 0);
  const tare = (w1 > 0 && w2 > 0) ? Math.min(w1, w2) : 0;
  const other_deduction = parseFloat(data.other_deduction || 0);
  const net = Math.max(0, gross - tare - other_deduction);

  const img3 = saveRiceImageBuffer(images.cam1 || images.image1, `prod_${dc_num}_2nd_cam1`);
  const img4 = saveRiceImageBuffer(images.cam2 || images.image2, `prod_${dc_num}_2nd_cam2`);

  let sql = `
    UPDATE production_weighments SET
      vehicle_no = ?,
      material = ?,
      from_location = ?,
      to_location = ?,
      bags = ?,
      gross = ?,
      tare = ?,
      other_deduction = ?,
      net = ?,
      remarks_2 = ?,
      status = 'COMPLETED',
      date_time_2 = ?,
      sync_status = 0
  `;
  const params = [
    (data.vehicle_no || '').trim().toUpperCase(),
    (data.material || '').trim().toUpperCase(),
    (data.from_location || '').trim().toUpperCase(),
    (data.to_location || '').trim().toUpperCase(),
    parseInt(data.bags || 0, 10),
    gross,
    tare,
    other_deduction,
    net,
    data.remarks_2 || '',
    date_time_2
  ];
  if (img3) {
    sql += `, image_path_3 = ?`;
    params.push(img3);
  }
  if (img4) {
    sql += `, image_path_4 = ?`;
    params.push(img4);
  }
  sql += ` WHERE dc_num = ? AND status = '1ST_PENDING'`;
  params.push(dc_num);

  dbInstance.run(sql, params);
  saveToDisk();
  if (prev && prev.uuid) pushToSyncQueue('production_weighments', prev.uuid);
  return getProductionByDc(dc_num);
}

function getProductionByDc(dc_num, withImages = true) {
  const stmt = dbInstance.prepare("SELECT * FROM production_weighments WHERE dc_num = ? ORDER BY id DESC LIMIT 1");
  stmt.bind([String(dc_num).trim()]);
  let record = null;
  if (stmt.step()) {
    record = stmt.getAsObject();
  }
  stmt.free();

  if (record && withImages) {
    if (record.image_path_1) record.image_base64_1 = getRiceImageBase64(record.image_path_1);
    if (record.image_path_2) record.image_base64_2 = getRiceImageBase64(record.image_path_2);
    if (record.image_path_3) record.image_base64_3 = getRiceImageBase64(record.image_path_3);
    if (record.image_path_4) record.image_base64_4 = getRiceImageBase64(record.image_path_4);
  }
  return record;
}

function getProductionHistory(filters = {}) {
  let sql = "SELECT * FROM production_weighments WHERE 1=1";
  const params = [];
  if (filters.search) {
    const s = `%${filters.search}%`;
    sql += " AND (dc_num LIKE ? OR vehicle_no LIKE ? OR material LIKE ?)";
    params.push(s, s, s);
  }
  sql += ` ORDER BY id DESC LIMIT ${historyLimit(filters)}`;
  return rowsToObjects(dbInstance.exec(sql, params));
}

// --- RICE MILL SALES (RICE OUTWARD) ---
function getNextSalesDc() {
  return getSequenceNextDc('SALES');
}

function saveSales1st(data, images = {}) {
  const uuid = data.uuid || crypto.randomUUID();
  const nextDc = getNextSalesDc();
  const dc_num = String(data.dc_num || nextDc).trim();

  if (!data.dc_num || String(data.dc_num).trim() === nextDc) {
    incrementSequenceDc('SALES');
  } else {
    const match = dc_num.match(/\d+/);
    if (match) {
      const num = parseInt(match[0], 10);
      if (!isNaN(num) && num > 0) {
        dbInstance.run("UPDATE dc_number_sequences SET last_number = MAX(last_number, ?) WHERE dc_type = 'SALES'", [num]);
      }
    }
  }
  const date_time_1 = data.date_time_1 || new Date().toLocaleString();

  const img1 = saveRiceImageBuffer(images.cam1 || images.image1, `sales_${dc_num}_cam1`);
  const img2 = saveRiceImageBuffer(images.cam2 || images.image2, `sales_${dc_num}_cam2`);

  const stmt = dbInstance.prepare(`
    INSERT INTO sales_weighments (
      uuid, dc_num, vehicle_no, phone, tare, remarks, status, date_time_1, operator, image_path_1, image_path_2
    ) VALUES (?, ?, ?, ?, ?, ?, '1ST_PENDING', ?, ?, ?, ?)
  `);

  stmt.run([
    uuid,
    dc_num,
    (data.vehicle_no || '').trim().toUpperCase(),
    (data.phone || '').trim(),
    parseFloat(data.tare || 0),
    data.remarks || '',
    date_time_1,
    data.operator || 'Admin',
    img1, img2
  ]);
  stmt.free();

  pushToSyncQueue('sales_weighments', uuid);
  saveToDisk();
  return { success: true, uuid, dc_num, status: '1ST_PENDING' };
}

function getPendingSales(search = '') {
  const query = `
    SELECT * FROM sales_weighments
    WHERE status = '1ST_PENDING'
    ORDER BY id DESC
  `;
  const res = dbInstance.exec(query);
  if (!res.length || !res[0].values) return [];
  
  const cols = res[0].columns;
  const list = res[0].values.map(row => {
    const obj = {};
    cols.forEach((col, idx) => { obj[col] = row[idx]; });
    return obj;
  });

  if (!search) return list;
  const s = search.toLowerCase();
  return list.filter(r => 
    String(r.dc_num).toLowerCase().includes(s) ||
    String(r.vehicle_no).toLowerCase().includes(s)
  );
}

function completeSales2nd(data, images = {}) {
  const dc_num = String(data.dc_num).trim();
  const date_time_2 = data.date_time_2 || new Date().toLocaleString();
  let w1 = parseFloat(data.gross || 0);
  let w2 = parseFloat(data.tare || 0);
  if (w2 <= 0) {
    const prev = getSalesByDc(dc_num, false);
    if (prev && prev.tare) w2 = parseFloat(prev.tare);
  }
  const gross = (w1 > 0 && w2 > 0) ? Math.max(w1, w2) : (w1 || w2 || 0);
  const tare = (w1 > 0 && w2 > 0) ? Math.min(w1, w2) : 0;
  const bagsWt = parseFloat(data.bags_wt || 0);
  const other_deduction = parseFloat(data.other_deduction || 0);
  const net = Math.max(0, gross - tare - bagsWt - other_deduction);

  // 2nd weighment photos are kept in slots 3 and 4 so the 1st weighment's photos (1 and 2) stay intact
  const img3 = saveRiceImageBuffer(images.cam1 || images.image1, `sales_${dc_num}_2nd_cam1`);
  const img4 = saveRiceImageBuffer(images.cam2 || images.image2, `sales_${dc_num}_2nd_cam2`);

  let sql = `
    UPDATE sales_weighments SET
      center = ?,
      party = ?,
      phone = COALESCE(NULLIF(?, ''), phone),
      material = ?,
      bags = ?,
      bags_wt = ?,
      other_deduction = ?,
      hamali = ?,
      gross = ?,
      tare = ?,
      net = ?,
      remarks = COALESCE(?, remarks),
      remarks_2 = ?,
      status = 'COMPLETED',
      date_time_2 = ?
  `;
  const params = [
    data.center || 'Private',
    (data.party || '').trim().toUpperCase(),
    (data.phone || '').trim(),
    (data.material || 'SONA MASOORI RICE').trim().toUpperCase(),
    parseInt(data.bags || 0, 10),
    bagsWt,
    other_deduction,
    parseFloat(data.hamali || 0),
    gross,
    tare,
    net,
    data.remarks || null,
    data.remarks_2 || '',
    date_time_2
  ];

  if (img3) {
    sql += `, image_path_3 = ?`;
    params.push(img3);
  }
  if (img4) {
    sql += `, image_path_4 = ?`;
    params.push(img4);
  }

  sql += ` WHERE dc_num = ? AND status = '1ST_PENDING'`;
  params.push(dc_num);

  dbInstance.run(sql, params);
  
  const updated = getSalesByDc(dc_num);
  if (updated && updated.uuid) {
    pushToSyncQueue('sales_weighments', updated.uuid);
  }
  saveToDisk();

  return updated;
}

function getSalesByDc(dc_num, withImages = true) {
  const stmt = dbInstance.prepare("SELECT * FROM sales_weighments WHERE dc_num = ? ORDER BY id DESC LIMIT 1");
  stmt.bind([String(dc_num).trim()]);
  
  let record = null;
  if (stmt.step()) {
    record = stmt.getAsObject();
  }
  stmt.free();

  if (record && withImages) {
    if (record.image_path_1) record.image_base64_1 = getRiceImageBase64(record.image_path_1);
    if (record.image_path_2) record.image_base64_2 = getRiceImageBase64(record.image_path_2);
    if (record.image_path_3) record.image_base64_3 = getRiceImageBase64(record.image_path_3);
    if (record.image_path_4) record.image_base64_4 = getRiceImageBase64(record.image_path_4);
  }
  return record;
}

function getSalesHistory(filters = {}) {
  let sql = "SELECT * FROM sales_weighments WHERE 1=1";
  const params = [];

  if (filters.search) {
    const s = `%${filters.search}%`;
    sql += " AND (dc_num LIKE ? OR vehicle_no LIKE ? OR party LIKE ? OR phone LIKE ?)";
    params.push(s, s, s, s);
  }

  sql += ` ORDER BY id DESC LIMIT ${historyLimit(filters)}`;

  const res = dbInstance.exec(sql, params);
  if (!res.length || !res[0].values) return [];
  const cols = res[0].columns;
  return res[0].values.map(row => {
    const obj = {};
    cols.forEach((col, idx) => { obj[col] = row[idx]; });
    return obj;
  });
}

function markSalesSynced(uuid) {
  if (!dbInstance || !uuid) return;
  try {
    dbInstance.run("UPDATE sales_weighments SET sync_status = 1 WHERE uuid = ?", [uuid]);
    saveToDisk();
  } catch (e) {}
}

// --- RICE MILL OTHERS (PUBLIC COMMERCIAL) ---
function getNextOthersDc() {
  return getSequenceNextDc('OTHER');
}

function saveOtherWeighment(data, images = {}) {
  const uuid = data.uuid || crypto.randomUUID();
  const nextDc = getNextOthersDc();
  const dc_num = String(data.dc_num || nextDc).trim();

  if (!data.dc_num || String(data.dc_num).trim() === nextDc) {
    incrementSequenceDc('OTHER');
  } else {
    const match = dc_num.match(/\d+/);
    if (match) {
      const num = parseInt(match[0], 10);
      if (!isNaN(num) && num > 0) {
        dbInstance.run("UPDATE dc_number_sequences SET last_number = MAX(last_number, ?) WHERE dc_type = 'OTHER'", [num]);
      }
    }
  }
  const date_time = data.date_time || new Date().toLocaleString();

  const img1 = saveRiceImageBuffer(images.cam1 || images.image1, `other_${dc_num}_cam1`);
  const img2 = saveRiceImageBuffer(images.cam2 || images.image2, `other_${dc_num}_cam2`);

  const weight = parseFloat(data.weight || 0);
  const gross = parseFloat(data.gross || weight);
  const tare = parseFloat(data.tare || 0);
  const other_deduction = parseFloat(data.other_deduction || 0);
  const net = (gross > 0 && tare > 0) ? Math.max(0, gross - tare - other_deduction) : weight;

  // 2nd weighment of an existing DC: update that record in place (same uuid) so a single record
  // carries all four camera images - 1-2 from the 1st weighment, 3-4 from the 2nd.
  if (String(data.wtype || '').toUpperCase().includes('SECOND')) {
    const existing = getOtherByDc(dc_num, false);
    if (existing && existing.uuid && !String(existing.wtype || '').toUpperCase().includes('SECOND')) {
      let usql = `UPDATE other_weighments SET wtype = ?, vehicle_no = ?, phone = COALESCE(NULLIF(?, ''), phone), party = ?, material = ?,
        charges = ?, bags = ?, weight = ?, gross = ?, tare = ?, other_deduction = ?, net = ?, remarks = ?, remarks_2 = ?,
        date_time = ?, sync_status = 0`;
      const uparams = [
        data.wtype || 'SECOND WEIGHMENT',
        (data.vehicle_no || existing.vehicle_no || '').trim().toUpperCase(),
        (data.phone || '').trim(),
        (data.party || '').trim().toUpperCase(),
        (data.material || '').trim().toUpperCase(),
        parseFloat(data.charges || 0),
        parseInt(data.bags || 0, 10),
        weight, gross, tare, other_deduction, net,
        data.remarks || '',
        data.remarks_2 || '',
        date_time
      ];
      if (img1) { usql += ', image_path_3 = ?'; uparams.push(img1); }
      if (img2) { usql += ', image_path_4 = ?'; uparams.push(img2); }
      usql += ' WHERE id = ?';
      uparams.push(existing.id);
      dbInstance.run(usql, uparams);
      pushToSyncQueue('other_weighments', existing.uuid);
      saveToDisk();
      return getOtherByDc(dc_num);
    }
  }

  const stmt = dbInstance.prepare(`
    INSERT INTO other_weighments (
      uuid, dc_num, wtype, vehicle_no, phone, party, material, charges, bags, weight,
      gross, tare, other_deduction, net, remarks, remarks_2, date_time, operator, image_path_1, image_path_2
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run([
    uuid,
    dc_num,
    data.wtype || 'SINGLE',
    (data.vehicle_no || '').trim().toUpperCase(),
    (data.phone || '').trim(),
    (data.party || '').trim().toUpperCase(),
    (data.material || '').trim().toUpperCase(),
    parseFloat(data.charges || 0),
    parseInt(data.bags || 0, 10),
    weight,
    gross,
    tare,
    other_deduction,
    net,
    data.remarks || '',
    data.remarks_2 || '',
    date_time,
    data.operator || 'Admin',
    img1, img2
  ]);
  stmt.free();

  pushToSyncQueue('other_weighments', uuid);
  saveToDisk();
  return getOtherByDc(dc_num);
}

function getOtherByDc(dc_num, withImages = true) {
  const stmt = dbInstance.prepare("SELECT * FROM other_weighments WHERE dc_num = ? ORDER BY id DESC LIMIT 1");
  stmt.bind([String(dc_num).trim()]);
  
  let record = null;
  if (stmt.step()) {
    record = stmt.getAsObject();
  }
  stmt.free();

  if (record && withImages) {
    if (record.image_path_1) record.image_base64_1 = getRiceImageBase64(record.image_path_1);
    if (record.image_path_2) record.image_base64_2 = getRiceImageBase64(record.image_path_2);
    if (record.image_path_3) record.image_base64_3 = getRiceImageBase64(record.image_path_3);
    if (record.image_path_4) record.image_base64_4 = getRiceImageBase64(record.image_path_4);
  }
  return record;
}

function getOtherHistory(filters = {}) {
  let sql = "SELECT * FROM other_weighments WHERE 1=1";
  const params = [];

  if (filters.search) {
    const s = `%${filters.search}%`;
    sql += " AND (dc_num LIKE ? OR vehicle_no LIKE ? OR party LIKE ?)";
    params.push(s, s, s);
  }

  sql += ` ORDER BY id DESC LIMIT ${historyLimit(filters)}`;

  const res = dbInstance.exec(sql, params);
  if (!res.length || !res[0].values) return [];
  const cols = res[0].columns;
  return res[0].values.map(row => {
    const obj = {};
    cols.forEach((col, idx) => { obj[col] = row[idx]; });
    return obj;
  });
}

function markOtherSynced(uuid) {
  if (!dbInstance || !uuid) return;
  try {
    dbInstance.run("UPDATE other_weighments SET sync_status = 1 WHERE uuid = ?", [uuid]);
    saveToDisk();
  } catch (e) {}
}

// --- RICE MASTERS ---
function getRiceMasters(category = '') {
  let sql = "SELECT * FROM rice_masters WHERE is_active = 1";
  const params = [];
  if (category) {
    sql += " AND category = ?";
    params.push(category.toLowerCase());
  }
  sql += " ORDER BY name ASC";

  const res = dbInstance.exec(sql, params);
  if (!res.length || !res[0].values) return [];
  const cols = res[0].columns;
  return res[0].values.map(row => {
    const obj = {};
    cols.forEach((col, idx) => { obj[col] = row[idx]; });
    return obj;
  });
}

function addRiceMasterItem(item) {
  const stmt = dbInstance.prepare(`
    INSERT INTO rice_masters (category, name, code, phone, address, default_value, is_active)
    VALUES (?, ?, ?, ?, ?, ?, 1)
  `);
  stmt.run([
    (item.category || 'center').toLowerCase(),
    (item.name || '').trim().toUpperCase(),
    item.code || '',
    item.phone || '',
    item.address || '',
    parseFloat(item.default_value || 0)
  ]);
  stmt.free();
  saveToDisk();
  return { success: true };
}

function updateRiceMasterItem(id, item) {
  const stmt = dbInstance.prepare(`
    UPDATE rice_masters SET
      name = ?,
      code = ?,
      phone = ?,
      address = ?,
      default_value = ?
    WHERE id = ?
  `);
  stmt.run([
    (item.name || '').trim().toUpperCase(),
    item.code || '',
    item.phone || '',
    item.address || '',
    parseFloat(item.default_value || 0),
    id
  ]);
  stmt.free();
  saveToDisk();
  return { success: true };
}

function deleteRiceMasterItem(id) {
  dbInstance.run("DELETE FROM rice_masters WHERE id = ?", [id]);
  saveToDisk();
  return { success: true };
}

// --- RICE SETTINGS ---
function getRiceSettings() {
  const res = dbInstance.exec("SELECT key, value FROM rice_settings");
  if (!res.length || !res[0].values) return {};
  const settings = {};
  res[0].values.forEach(row => {
    settings[row[0]] = row[1];
  });
  return settings;
}

function saveRiceSetting(key, value) {
  dbInstance.run("INSERT OR REPLACE INTO rice_settings (key, value) VALUES (?, ?)", [key, String(value)]);
  saveToDisk();
  return { success: true };
}

function saveRiceSettingsBulk(settingsObj) {
  for (const [k, v] of Object.entries(settingsObj)) {
    dbInstance.run("INSERT OR REPLACE INTO rice_settings (key, value) VALUES (?, ?)", [k, String(v)]);
  }
  saveToDisk();
  return { success: true };
}

// --- RICE DASHBOARD STATS ---
function getRiceDashboardStats() {
  const purchPendingRes = dbInstance.exec("SELECT COUNT(*) FROM purchase_weighments WHERE status = '1ST_PENDING'");
  const salesPendingRes = dbInstance.exec("SELECT COUNT(*) FROM sales_weighments WHERE status = '1ST_PENDING'");
  const pendingPurch = (purchPendingRes.length && purchPendingRes[0].values[0][0]) || 0;
  const pendingSales = (salesPendingRes.length && salesPendingRes[0].values[0][0]) || 0;

  const totalPurchRes = dbInstance.exec("SELECT COUNT(*), SUM(net), SUM(bags) FROM purchase_weighments WHERE status = 'COMPLETED'");
  const totalSalesRes = dbInstance.exec("SELECT COUNT(*), SUM(net), SUM(bags) FROM sales_weighments WHERE status = 'COMPLETED'");
  const totalOthersRes = dbInstance.exec("SELECT COUNT(*), SUM(charges) FROM other_weighments");

  const purchRow = (totalPurchRes.length && totalPurchRes[0].values[0]) || [0, 0, 0];
  const salesRow = (totalSalesRes.length && totalSalesRes[0].values[0]) || [0, 0, 0];
  const othersRow = (totalOthersRes.length && totalOthersRes[0].values[0]) || [0, 0];

  return {
    pendingPaddyTrucks: pendingPurch,
    pendingRiceTrucks: pendingSales,
    totalPaddyInwardKg: purchRow[1] || 0,
    totalPaddyBags: purchRow[2] || 0,
    totalRiceOutwardKg: salesRow[1] || 0,
    totalRiceBags: salesRow[2] || 0,
    totalOthersWeighments: othersRow[0] || 0,
    totalOthersCharges: othersRow[1] || 0
  };
}

// --- SERVER MASTER DATA PULL INTEGRATION ---
function savePendingRiceMasterData(data) {
  if (!dbInstance || !data) return false;
  try {
    if (Array.isArray(data.centers)) {
      for (const c of data.centers) {
        const name = typeof c === 'string' ? c : c.name;
        if (name) addRiceMasterItem({ category: 'center', name });
      }
    }
    if (Array.isArray(data.materials)) {
      for (const m of data.materials) {
        const name = typeof m === 'string' ? m : m.name;
        if (name) addRiceMasterItem({ category: 'material', name });
      }
    }
    if (Array.isArray(data.suppliers)) {
      for (const s of data.suppliers) {
        if (s.name) addRiceMasterItem({ category: 'supplier', name: s.name, phone: s.phone, address: s.address });
      }
    }
    if (Array.isArray(data.parties)) {
      for (const p of data.parties) {
        if (p.name) addRiceMasterItem({ category: 'party', name: p.name, phone: p.phone, address: p.address, code: p.code });
      }
    }
    if (Array.isArray(data.villages)) {
      for (const v of data.villages) {
        const name = typeof v === 'string' ? v : v.name;
        if (name) addRiceMasterItem({ category: 'village', name });
      }
    }
    saveToDisk();
    return true;
  } catch (err) {
    console.error('[SQLite] Error saving server rice master data:', err);
    return false;
  }
}

// --- SYNC QUEUE & OFFLINE-FIRST OPERATIONS ---
// Two-stage records (purchase / sales / production) go to the server only after the 2nd weighment
// is complete; a record still waiting for its 2nd weighment is never queued.
const TWO_STAGE_TABLES = ['purchase_weighments', 'sales_weighments', 'production_weighments'];

function pushToSyncQueue(tableName, recordUuid) {
  if (!dbInstance) return;
  try {
    if (TWO_STAGE_TABLES.includes(tableName)) {
      const st = dbInstance.exec(`SELECT status FROM ${tableName} WHERE uuid = ?`, [recordUuid]);
      if (st.length && st[0].values.length && st[0].values[0][0] === '1ST_PENDING') return;
    }
    const checkStmt = dbInstance.prepare(`
      SELECT id FROM sync_queue
      WHERE table_name = ? AND record_uuid = ? AND status IN ('PENDING', 'IN_PROGRESS', 'FAILED')
    `);
    checkStmt.bind([tableName, recordUuid]);
    const existing = checkStmt.step() ? checkStmt.getAsObject() : null;
    checkStmt.free();

    if (!existing) {
      dbInstance.run(`
        INSERT INTO sync_queue (table_name, record_uuid, status, retry_count, created_at)
        VALUES (?, ?, 'PENDING', 0, datetime('now'))
      `, [tableName, recordUuid]);
      saveToDisk();
    }
  } catch (err) {
    console.error('[SQLite] Error pushing to sync queue:', err);
  }
}

function getPendingSyncQueue(limit = 20) {
  if (!dbInstance) return [];
  try {
    const stmt = dbInstance.prepare(`
      SELECT * FROM sync_queue
      WHERE status IN ('PENDING', 'FAILED')
      ORDER BY id ASC
      LIMIT ?
    `);
    stmt.bind([limit]);
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
  } catch (err) {
    console.error('[SQLite] Error fetching pending sync queue:', err);
    return [];
  }
}

function updateSyncQueueStatus(id, status, errorMessage = null) {
  if (!dbInstance) return;
  try {
    if (status === 'FAILED') {
      dbInstance.run(`
        UPDATE sync_queue
        SET status = ?, retry_count = retry_count + 1, error_message = ?
        WHERE id = ?
      `, [status, errorMessage || 'Upload failed', id]);
    } else {
      dbInstance.run(`
        UPDATE sync_queue
        SET status = ?, error_message = ?
        WHERE id = ?
      `, [status, errorMessage, id]);
    }
    saveToDisk();
  } catch (err) {
    console.error('[SQLite] Error updating sync queue status:', err);
  }
}

function getSyncQueueSummary() {
  if (!dbInstance) return { pending: 0, completed: 0, failed: 0, rejected: 0, total: 0 };
  try {
    const stmt = dbInstance.prepare(`
      SELECT status, COUNT(*) as cnt
      FROM sync_queue
      GROUP BY status
    `);
    const summary = { pending: 0, completed: 0, failed: 0, rejected: 0, in_progress: 0, total: 0 };
    while (stmt.step()) {
      const row = stmt.getAsObject();
      const st = (row.status || '').toLowerCase();
      if (summary[st] !== undefined) summary[st] = row.cnt;
      summary.total += row.cnt;
    }
    stmt.free();
    return summary;
  } catch (err) {
    return { pending: 0, completed: 0, failed: 0, rejected: 0, total: 0 };
  }
}

function getFailedSyncQueue() {
  if (!dbInstance) return [];
  try {
    const stmt = dbInstance.prepare(`
      SELECT * FROM sync_queue
      WHERE status IN ('FAILED', 'REJECTED')
      ORDER BY id DESC
      LIMIT 100
    `);
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
  } catch (err) {
    return [];
  }
}

function retrySyncQueueItem(id) {
  if (!dbInstance) return false;
  try {
    dbInstance.run(`
      UPDATE sync_queue
      SET status = 'PENDING', retry_count = 0, error_message = NULL
      WHERE id = ?
    `, [id]);
    saveToDisk();
    return true;
  } catch (err) {
    return false;
  }
}

function retryAllFailedSyncQueue() {
  if (!dbInstance) return false;
  try {
    dbInstance.run(`
      UPDATE sync_queue
      SET status = 'PENDING', retry_count = 0, error_message = NULL
      WHERE status IN ('FAILED', 'REJECTED')
    `);
    saveToDisk();
    return true;
  } catch (err) {
    return false;
  }
}

function getRecordByUuid(tableName, uuid) {
  if (!dbInstance || !tableName || !uuid) return null;
  try {
    let sqlTable = tableName;
    if (tableName === 'purchase') sqlTable = 'purchase_weighments';
    if (tableName === 'sales') sqlTable = 'sales_weighments';
    if (tableName === 'others') sqlTable = 'other_weighments';

    const stmt = dbInstance.prepare(`SELECT * FROM ${sqlTable} WHERE uuid = ? LIMIT 1`);
    stmt.bind([uuid]);
    let record = null;
    if (stmt.step()) {
      record = stmt.getAsObject();
    }
    stmt.free();
    return record;
  } catch (err) {
    return null;
  }
}

// One fresh queue entry for every still-unsynced record that was refused only because of something
// that has since been fixed: the old 4-character vehicle rule, or the server being down / not yet
// migrated (HTTP 5xx, or the retry limit being used up while it was). Runs once at start-up.
function requeueVehicleRejected() {
  if (!dbInstance) return 0;
  let count = 0;
  try {
    const res = dbInstance.exec(
      "SELECT DISTINCT table_name, record_uuid FROM sync_queue WHERE status = 'REJECTED' AND (error_message LIKE '%Invalid or missing vehicle number%' OR error_message LIKE '%status code 5%' OR error_message LIKE '%Max retries%')"
    );
    if (!res.length) return 0;
    const allowed = ['purchase_weighments', 'sales_weighments', 'other_weighments', 'production_weighments'];
    for (const [table, uuid] of res[0].values) {
      if (!allowed.includes(table)) continue;
      const rec = dbInstance.exec(`SELECT sync_status FROM ${table} WHERE uuid = ?`, [uuid]);
      if (rec.length && rec[0].values.length && Number(rec[0].values[0][0]) === 0) {
        pushToSyncQueue(table, uuid);
        count++;
      }
    }
  } catch (err) {
    console.error('[SQLite] Error re-queueing vehicle-rejected records:', err);
  }
  return count;
}

// One-time resend of the Purchase records that have pictures. They were uploaded while the server could
// not yet store the picture data (so it kept them as null); the upload is an update by uuid, so sending
// them again fills the pictures in. Runs once (remembered in the settings table).
function resendPurchaseImagesOnce() {
  if (!dbInstance) return 0;
  const FLAG = 'resent_purchase_images_v2';
  try {
    const f = dbInstance.exec("SELECT value FROM settings WHERE key = ?", [FLAG]);
    if (f.length && f[0].values.length && String(f[0].values[0][0]) === '1') return 0;

    // Only records from 10 November 2026 on (when the new picture columns were introduced)
    const res = dbInstance.exec(
      "SELECT uuid FROM purchase_weighments WHERE created_at >= '2026-11-10' AND ((image_path_1 IS NOT NULL AND image_path_1 != '') OR (image_path_2 IS NOT NULL AND image_path_2 != '') OR (image_path_3 IS NOT NULL AND image_path_3 != '') OR (image_path_4 IS NOT NULL AND image_path_4 != '') OR (scan_doc_path IS NOT NULL AND scan_doc_path != ''))"
    );
    let count = 0;
    if (res.length) {
      for (const [uuid] of res[0].values) {
        if (!uuid) continue;
        dbInstance.run("UPDATE purchase_weighments SET sync_status = 0 WHERE uuid = ?", [uuid]);
        pushToSyncQueue('purchase_weighments', uuid);
        count++;
      }
    }
    dbInstance.run("INSERT OR REPLACE INTO settings (key, value) VALUES (?, '1')", [FLAG]);
    saveToDisk();
    console.log(`[SQLite] Re-queued ${count} purchase record(s) with pictures for a one-time resend.`);
    return count;
  } catch (err) {
    console.error('[SQLite] Error re-queueing purchase pictures:', err);
    return 0;
  }
}

function populateInitialSyncQueue() {
  if (!dbInstance) return;
  try {
    const tables = ['purchase_weighments', 'sales_weighments', 'other_weighments', 'production_weighments'];
    for (const t of tables) {
      try {
        const stmt = dbInstance.prepare(`SELECT uuid FROM ${t} WHERE sync_status = 0`);
        while (stmt.step()) {
          const row = stmt.getAsObject();
          if (row && row.uuid) {
            pushToSyncQueue(t, row.uuid);
          }
        }
        stmt.free();
      } catch (_) {}
    }
  } catch (err) {
    console.error('[SQLite] Error populating initial sync queue:', err);
  }
}

function markMasterDataUpdated() {
  dbInstance.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('last_master_sync', ?)", [new Date().toISOString()]);
  saveToDisk();
  return true;
}

// --- DATA MAINTENANCE & PURGING ---
function clearTable(tableName) {
  if (!dbInstance) return { success: false, error: 'Database not initialized' };
  const allowed = ['purchase_weighments', 'sales_weighments', 'other_weighments', 'rice_masters', 'sync_queue'];
  try {
    if (tableName === 'all') {
      for (const t of allowed) {
        dbInstance.run(`DELETE FROM ${t}`);
      }
      saveToDiskSync();
      return { success: true, message: 'All tables cleared successfully' };
    }
    if (allowed.includes(tableName)) {
      dbInstance.run(`DELETE FROM ${tableName}`);
      saveToDiskSync();
      return { success: true, message: `Table ${tableName} cleared successfully` };
    }
    return { success: false, error: `Invalid table: ${tableName}` };
  } catch (err) {
    console.error(`[SQLite] Error clearing table ${tableName}:`, err);
    return { success: false, error: err.message };
  }
}

// ---- Auto cleanup / retention ----------------------------------------------
// Removes OLD records that are already safely on the server. It is OFF unless the
// owner switches it on, only touches COMPLETED + fully synced rows, and takes a
// backup of the database before deleting anything.
const CLEANUP_TABLES = ['purchase_weighments', 'sales_weighments', 'other_weighments', 'production_weighments'];

function getCleanupConfig() {
  const s = getSettings();
  let lastResult = null;
  try { lastResult = s.cleanup_last_result ? JSON.parse(s.cleanup_last_result) : null; } catch (_) {}
  return {
    enabled: String(s.cleanup_enabled) === '1',
    days: Number(s.cleanup_days) || 30,
    tables: s.cleanup_tables || 'all',
    lastRun: s.cleanup_last_run || null,
    lastResult
  };
}

function setCleanupConfig(cfg = {}) {
  const days = Math.max(1, Math.min(3650, Number(cfg.days) || 30));
  saveSetting('cleanup_enabled', cfg.enabled ? '1' : '0');
  saveSetting('cleanup_days', String(days));
  saveSetting('cleanup_tables', String(cfg.tables || 'all'));
  return { success: true, config: getCleanupConfig() };
}

function getCleanupStatus() {
  const c = getCleanupConfig();
  return { enabled: c.enabled, lastRun: c.lastRun, lastResult: c.lastResult };
}

function formatBytes(n) {
  if (!n || n < 1024) return `${n || 0} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1048576).toFixed(1)} MB`;
}

function purgeOldRecords({ days, tables } = {}) {
  if (!dbInstance) return { success: false, error: 'Database not initialized' };
  const d = Math.max(1, Math.min(3650, Number(days) || 30));
  const list = (!tables || tables === 'all') ? CLEANUP_TABLES : CLEANUP_TABLES.filter(t => t === tables);
  if (!list.length) return { success: false, error: `Unsupported cleanup scope: ${tables}` };
  try {
    const param = [`-${d} days`];
    const whereFor = (t) => {
      const cols = dbInstance.exec(`PRAGMA table_info(${t})`)[0].values.map(c => c[1]);
      if (!['uuid', 'sync_status', 'created_at'].every(c => cols.includes(c))) return null;
      return `sync_status = 1${cols.includes('status') ? " AND status = 'COMPLETED'" : ''}
        AND uuid NOT IN (SELECT record_uuid FROM sync_queue WHERE status != 'COMPLETED')
        AND datetime(created_at) < datetime('now', ?)`;
    };
    const wheres = {};
    for (const t of list) wheres[t] = whereFor(t);
    let candidates = 0;
    for (const t of list) {
      if (!wheres[t]) continue;
      const r = dbInstance.exec(`SELECT COUNT(*) FROM ${t} WHERE ${wheres[t]}`, param);
      candidates += r.length ? Number(r[0].values[0][0]) : 0;
    }
    let totalDeleted = 0;
    let reclaimed = 0;
    if (candidates > 0) {
      // Safety copy first, so a purge can always be undone
      try {
        fs.mkdirSync(backupsDir, { recursive: true });
        fs.writeFileSync(path.join(backupsDir, `ricemill_weighbridge_prepurge_${Date.now()}.db`), Buffer.from(dbInstance.export()));
      } catch (e) {
        return { success: false, error: 'Backup before cleanup failed, nothing was deleted: ' + e.message };
      }
      const pageSize = Number(dbInstance.exec('PRAGMA page_size')[0].values[0][0]) || 4096;
      for (const t of list) {
        if (!wheres[t]) continue;
        dbInstance.run(`DELETE FROM ${t} WHERE ${wheres[t]}`, param);
        totalDeleted += dbInstance.getRowsModified();
      }
      const free = Number(dbInstance.exec('PRAGMA freelist_count')[0].values[0][0]) || 0;
      reclaimed = free * pageSize;
      saveToDiskSync();
    }
    const result = { success: true, totalDeleted, reclaimedFormatted: formatBytes(reclaimed) };
    saveSetting('cleanup_last_run', new Date().toISOString());
    saveSetting('cleanup_last_result', JSON.stringify({ totalDeleted, reclaimedFormatted: result.reclaimedFormatted }));
    return result;
  } catch (err) {
    console.error('[SQLite] Error during cleanup:', err);
    return { success: false, error: err.message };
  }
}

function clearPreTare(payload = 'PURCHASE') {
  if (!dbInstance) return { success: false, error: 'Database not initialized' };
  try {
    let purchaseDelete = false;
    let salesDelete = false;
    if (typeof payload === 'string') {
      if (payload === 'PURCHASE' || payload === 'ALL') purchaseDelete = true;
      if (payload === 'SALES' || payload === 'ALL') salesDelete = true;
    } else if (typeof payload === 'object' && payload !== null) {
      purchaseDelete = Boolean(payload.purchaseDelete || payload.bouldersDelete);
      salesDelete = Boolean(payload.salesDelete);
    }
    if (purchaseDelete) {
      dbInstance.run("DELETE FROM purchase_weighments WHERE status = '1ST_PENDING'");
    }
    if (salesDelete) {
      dbInstance.run("DELETE FROM sales_weighments WHERE status = '1ST_PENDING'");
    }
    saveToDiskSync();
    return { success: true, message: 'PreTare records cleared successfully' };
  } catch (e) {
    console.error('[SQLite] Error clearing pre-tare:', e);
    return { success: false, error: e.message };
  }
}

// ==========================================
// SCANNED TRANSACTION DOCUMENTS
// ==========================================

function saveTransactionDocument(doc) {
  if (!dbInstance) throw new Error('Database not initialized');
  const {
    transaction_type,
    dc_no,
    transaction_uuid = null,
    doc_category = 'GENERAL',
    file_name,
    file_path,
    mime_type = 'image/jpeg',
    file_size = 0,
    page_count = 1,
    notes = ''
  } = doc;

  const stmt = dbInstance.prepare(`
    INSERT INTO transaction_documents (
      transaction_type, dc_no, transaction_uuid, doc_category,
      file_name, file_path, mime_type, file_size, page_count, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run([
    String(transaction_type).toUpperCase(),
    String(dc_no),
    transaction_uuid,
    doc_category,
    file_name,
    file_path,
    mime_type,
    Number(file_size) || 0,
    Number(page_count) || 1,
    notes || ''
  ]);
  stmt.free();

  // Get inserted document
  const idQuery = dbInstance.prepare('SELECT last_insert_rowid() as id');
  let insertedId = null;
  if (idQuery.step()) {
    insertedId = idQuery.getAsObject().id;
  }
  idQuery.free();

  // Link scanned document to weighment record and trigger Cloud Sync Queue
  try {
    const txUpper = String(transaction_type).toUpperCase();
    let tableName = 'purchase_weighments';
    if (txUpper === 'SALES') tableName = 'sales_weighments';
    else if (txUpper === 'OTHERS') tableName = 'other_weighments';

    dbInstance.run(`UPDATE ${tableName} SET scan_doc_path = ? WHERE dc_num = ?`, [file_path, String(dc_no)]);

    const uuidStmt = dbInstance.prepare(`SELECT uuid FROM ${tableName} WHERE dc_num = ?`);
    uuidStmt.bind([String(dc_no)]);
    if (uuidStmt.step()) {
      const row = uuidStmt.getAsObject();
      if (row && row.uuid) {
        pushToSyncQueue(tableName, row.uuid);
      }
    }
    uuidStmt.free();
  } catch (syncErr) {
    console.warn('[SQLite] Error linking document to weighment sync:', syncErr.message);
  }

  saveToDisk();

  return {
    id: insertedId,
    transaction_type: String(transaction_type).toUpperCase(),
    dc_no: String(dc_no),
    transaction_uuid,
    doc_category,
    file_name,
    file_path,
    mime_type,
    file_size,
    page_count,
    notes,
    created_at: new Date().toISOString()
  };
}

function getDocumentsByDc(transactionType, dcNo) {
  if (!dbInstance) return [];
  const stmt = dbInstance.prepare(`
    SELECT * FROM transaction_documents 
    WHERE transaction_type = ? AND dc_no = ?
    ORDER BY id DESC
  `);
  stmt.bind([String(transactionType).toUpperCase(), String(dcNo)]);
  const docs = [];
  while (stmt.step()) {
    docs.push(stmt.getAsObject());
  }
  stmt.free();
  return docs;
}

function deleteTransactionDocument(id) {
  if (!dbInstance) return { success: false, error: 'Database not initialized' };
  try {
    const fetchStmt = dbInstance.prepare('SELECT file_path FROM transaction_documents WHERE id = ?');
    fetchStmt.bind([id]);
    let filePath = null;
    if (fetchStmt.step()) {
      filePath = fetchStmt.getAsObject().file_path;
    }
    fetchStmt.free();

    const delStmt = dbInstance.prepare('DELETE FROM transaction_documents WHERE id = ?');
    delStmt.run([id]);
    delStmt.free();

    saveToDisk();

    // Delete file from disk if it exists
    if (filePath && fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch (fErr) {
        console.warn('[SQLite] Could not delete document file from disk:', fErr.message);
      }
    }

    return { success: true };
  } catch (e) {
    console.error('[SQLite] Error deleting transaction document:', e);
    return { success: false, error: e.message };
  }
}

module.exports = {
  init,
  saveToDisk,
  saveToDiskSync,
  getCleanupConfig,
  setCleanupConfig,
  getCleanupStatus,
  purgeOldRecords,
  loginUser,
  getUsers,
  saveUser,
  deleteUser,
  getAllCameras,
  addCamera,
  updateCamera,
  deleteCamera,
  updateCameraStatus,
  getSettings,
  saveSetting,
  // Rice Mill Purchase
  getNextPurchaseDc,
  savePurchase1st,
  getPendingPurchases,
  completePurchase2nd,
  getPurchaseByDc,
  getPurchaseHistory,
  markPurchaseSynced,
  // Rice Mill Sales
  getNextSalesDc,
  saveSales1st,
  getPendingSales,
  completeSales2nd,
  getSalesByDc,
  getSalesHistory,
  markSalesSynced,
  // Rice Mill Others
  getNextOthersDc,
  saveOtherWeighment,
  getOtherByDc,
  getOtherHistory,
  markOtherSynced,
  updateReportRecord,
  // Rice Mill Production
  getNextProductionDc,
  saveProduction1st,
  markProductionSynced,
  getPendingProductions,
  completeProduction2nd,
  getProductionByDc,
  getProductionHistory,
  getDcSequences,
  setDcSequence,
  getReportRecordRaw,
  isLogDbReady,
  appendLogRows,
  readLogRows,
  getLastLogHash,
  // Rice Masters & Settings
  getRiceMasters,
  addRiceMasterItem,
  updateRiceMasterItem,
  deleteRiceMasterItem,
  getRiceSettings,
  saveRiceSetting,
  saveRiceSettingsBulk,
  getRiceDashboardStats,
  savePendingRiceMasterData,
  // Scanned Transaction Documents
  saveTransactionDocument,
  getDocumentsByDc,
  deleteTransactionDocument,
  // Sync Queue & Offline Processing
  pushToSyncQueue,
  getPendingSyncQueue,
  updateSyncQueueStatus,
  getSyncQueueSummary,
  getFailedSyncQueue,
  retrySyncQueueItem,
  retryAllFailedSyncQueue,
  getRecordByUuid,
  populateInitialSyncQueue,
  requeueVehicleRejected,
  resendPurchaseImagesOnce,
  markMasterDataUpdated,
  // Data Maintenance
  clearTable,
  clearPreTare,
  getRiceImagesDir,
  saveRiceImageBuffer,
  getRiceImageBase64
};

