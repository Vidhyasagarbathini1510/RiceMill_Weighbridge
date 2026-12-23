/**
 * SQLite Interactive CLI & Query Tool for Rice Mill Database
 * Usage:
 *   node scratch/sqlite_cli.js "SELECT * FROM purchase_weighments;"
 *   node scratch/sqlite_cli.js (Interactive mode)
 */
const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const os = require('os');

// Resolve dedicated Rice Mill AppData path
const baseAppData = process.env.APPDATA || (
  process.platform === 'darwin'
    ? path.join(os.homedir(), 'Library', 'Application Support')
    : path.join(os.homedir(), '.config')
);
const appDataDb = path.join(baseAppData, 'ricemill-weighbridge', 'ricemill_weighbridge.db');
const localDb = path.join(__dirname, '..', 'ricemill_weighbridge.db');
const dbPath = fs.existsSync(appDataDb) ? appDataDb : (fs.existsSync(localDb) ? localDb : appDataDb);

async function main() {
  if (!fs.existsSync(dbPath)) {
    console.error('❌ Database file not found at:', dbPath);
    return;
  }

  const SQL = await initSqlJs();
  const filebuffer = fs.readFileSync(dbPath);
  const db = new SQL.Database(filebuffer);

  // Set WAL & timeout pragma
  try {
    db.run('PRAGMA journal_mode = WAL;');
    db.run('PRAGMA busy_timeout = 5000;');
  } catch (e) {}

  const queryArg = process.argv.slice(2).join(' ').trim();

  const executeSql = (query) => {
    if (!query) return;
    try {
      const results = db.exec(query);
      if (!results || results.length === 0) {
        console.log('✅ Query executed successfully (No rows returned / 0 rows affected).');
        return;
      }
      for (const res of results) {
        const rows = res.values.map(v => {
          const rowObj = {};
          res.columns.forEach((col, idx) => {
            rowObj[col] = v[idx];
          });
          return rowObj;
        });
        console.table(rows);
      }
    } catch (err) {
      console.error('❌ SQL Error:', err.message);
    }
  };

  if (queryArg) {
    executeSql(queryArg);
    return;
  }

  console.log('================================================================');
  console.log('🌾 Rice Mill SQLite WAL Database Console');
  console.log('📁 Database:', dbPath);
  console.log('💡 Type any SQL query (e.g. SELECT * FROM rice_masters;)');
  console.log('💡 Type .tables to list tables, or .exit to quit.');
  console.log('================================================================\n');

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: 'sqlite> '
  });

  rl.prompt();

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (trimmed === '.exit' || trimmed === 'exit' || trimmed === 'quit') {
      rl.close();
      return;
    }
    if (trimmed === '.tables') {
      executeSql("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%';");
      rl.prompt();
      return;
    }
    if (trimmed.startsWith('.schema')) {
      const parts = trimmed.split(' ');
      const tbl = parts[1];
      if (tbl) {
        executeSql(`SELECT sql FROM sqlite_master WHERE type='table' AND name='${tbl}';`);
      } else {
        executeSql("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%';");
      }
      rl.prompt();
      return;
    }

    executeSql(trimmed);
    rl.prompt();
  }).on('close', () => {
    console.log('\nExiting SQLite console. Goodbye!');
    process.exit(0);
  });
}

main().catch(console.error);
