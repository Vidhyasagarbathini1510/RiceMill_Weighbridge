'use strict';
/**
 * main.js — Electron MAIN PROCESS (Node.js side).
 * ----------------------------------------------------------------------------
 * The main process is the "backend" of the desktop app. It is the ONLY place
 * with full OS access: it can open TCP sockets, spawn FFmpeg, and read the disk.
 * The React UI runs in a separate, sandboxed RENDERER process and talks to main
 * only through the safe channels we expose in preload.js.
 *
 *   ┌─────────────────────┐  IPC (contextBridge)  ┌──────────────────────────┐
 *   │  MAIN (this file)   │◀────────────────────▶│  RENDERER (React in HTML) │
 *   │  net sockets, FFmpeg│                       │  no direct OS access      │
 *   └─────────────────────┘                       └──────────────────────────┘
 * ----------------------------------------------------------------------------
 */
const { app, BrowserWindow, ipcMain, nativeTheme, Menu, dialog, shell } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

// ---- Startup crash reporter -------------------------------------------------
// Installed BEFORE anything else is loaded, so a failure (missing runtime,
// native module, corrupt database...) shows a message and writes a log file
// instead of the app silently closing.
function reportFatal(stage, err) {
  const msg = `[${new Date().toISOString()}] ${stage}\n${(err && err.stack) || err}\n\n`;
  try {
    const dir = path.join(app.getPath('appData'), 'ricemill-weighbridge');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'startup-error.log'), msg);
  } catch (_) {}
  try {
    dialog.showErrorBox('Rice Mill Weighbridge - startup error',
      `${stage}\n\n${(err && err.message) || err}\n\nLog: %APPDATA%\\ricemill-weighbridge\\startup-error.log`);
  } catch (_) {}
}
process.on('uncaughtException', (err) => reportFatal('Uncaught error', err));
process.on('unhandledRejection', (err) => reportFatal('Unhandled promise error', err));

// Explicitly configure dedicated Rice Mill userData path BEFORE requiring db or services
const baseAppData = app.getPath('appData');
const riceMillUserData = path.join(baseAppData, 'ricemill-weighbridge');
app.setPath('userData', riceMillUserData);
app.setName('Rice Mill Weighbridge');
console.log(`[Main] Dedicated Rice Mill AppData directory: ${app.getPath('userData')}`);

const bcrypt = require('bcryptjs');
const { registerCameraHandlers, stopAllSessions } = require('./ipc/cameraHandlers');
const { registerScannerHandlers } = require('./ipc/scannerHandlers');
const NetronReader = require('./socket/NetronReader');
const db = require('./database/db');

/**
 * Software-owner password, used ONLY to unlock the Cloud Sync / Company ID
 * configuration.
 */
const OWNER_PASSWORD_HASH = '$2b$12$2ryHmWLp/ji8pHf3R5nE4OqtSM2uAj43GpldTmrObyASjju1Yszu6';
const { startSyncService, stopSyncService, runSyncCycle } = require('./services/syncService');
const autoCleanupService = require('./services/autoCleanupService');
const { startUpdateService } = require('./services/updateService');
const printerService = require('./services/printerService');
const logService = require('./services/logService');

const isDev = !app.isPackaged;

// Error Logs + Audit Logs. Installed before any IPC handler is registered so every call is observed.
logService.init({ app, ipcMain, db });

/** Where to find the ffmpeg binary. In production, bundle it under resources/. */
function getFfmpegPath() {
  if (isDev) {
    const fs = require('fs');
    const localFfmpeg = path.join(__dirname, '..', 'ffmpeg.exe');
    if (fs.existsSync(localFfmpeg)) {
      return localFfmpeg;
    }
    return process.env.FFMPEG_PATH || 'ffmpeg'; // must be on PATH in dev
  }
  return path.join(process.resourcesPath, 'ffmpeg', 'ffmpeg.exe');
}

// The window/taskbar icon. In dev it sits in the repo; in a packaged build it
// is copied to resources/assets by the extraResources rule in package.json.
// electron-builder stamps the same file onto the exe and the installer via
// build.win.icon, so all three stay in sync.
function getAppIconPath() {
  return isDev
    ? path.join(__dirname, '..', 'assets', 'icon.ico')
    : path.join(process.resourcesPath, 'assets', 'icon.ico');
}

// Role of the user who last logged in; report edits are allowed for admins only.
let sessionRole = null;

function registerDatabaseHandlers() {
  ipcMain.handle('db:login', async (event, { username, password }) => {
    const res = await db.loginUser(username, password);
    sessionRole = res && res.success && res.user ? res.user.role : null;
    return res;
  });
  ipcMain.handle('rice:report:update', async (event, payload) => {
    if (sessionRole !== 'admin') {
      return { success: false, message: 'Only admin can edit report records' };
    }
    const { type, id, data } = payload || {};
    return db.updateReportRecord(type, Number(id), data || {});
  });
  ipcMain.handle('db:getUsers', async () => db.getUsers());
  ipcMain.handle('db:saveUser', async (event, user) => db.saveUser(user));
  ipcMain.handle('db:deleteUser', async (event, id) => db.deleteUser(id));
  ipcMain.handle('db:getCameras', async () => {
    return db.getAllCameras();
  });
  ipcMain.handle('db:addCamera', async (event, cam) => {
    return db.addCamera(cam);
  });
  ipcMain.handle('db:updateCamera', async (event, cam) => {
    return db.updateCamera(cam);
  });
  ipcMain.handle('db:deleteCamera', async (event, id) => {
    return db.deleteCamera(id);
  });
  ipcMain.handle('db:getTransactions', async () => db.getAllTransactions ? db.getAllTransactions() : []);
  ipcMain.handle('db:addTransaction', async (event, { tx, base64Image }) => db.addTransaction ? db.addTransaction(tx, base64Image) : tx);
  ipcMain.handle('db:getBoulders', async () => db.getAllBoulders ? db.getAllBoulders() : []);
  ipcMain.handle('db:addBoulder', async (event, { tx, base64Image }) => db.addBoulderTransaction ? db.addBoulderTransaction(tx, base64Image) : tx);
  ipcMain.handle('db:getSalesUnits', async () => db.getAllSalesWeighmentUnits ? db.getAllSalesWeighmentUnits() : []);
  ipcMain.handle('db:addSalesUnits', async (event, { tx, base64Image }) => db.addSalesWeighmentUnits ? db.addSalesWeighmentUnits(tx, base64Image) : tx);
  ipcMain.handle('db:getYardWeighments', async () => db.getAllYardWeighments ? db.getAllYardWeighments() : []);
  ipcMain.handle('db:addYardWeighment', async (event, { tx, base64Image }) => db.addYardWeighment ? db.addYardWeighment(tx, base64Image) : tx);
  ipcMain.handle('db:getLoadingSlips', async () => db.getAllLoadingSlips ? db.getAllLoadingSlips() : []);
  ipcMain.handle('db:addLoadingSlip', async (event, { tx, base64Image }) => db.addLoadingSlip ? db.addLoadingSlip(tx, base64Image) : tx);
  ipcMain.handle('db:getFirstWeighments', async () => db.getAllFirstWeighments ? db.getAllFirstWeighments() : []);
  ipcMain.handle('db:addFirstWeighment', async (event, { tx, base64Image }) => db.addFirstWeighment ? db.addFirstWeighment(tx, base64Image) : tx);
  ipcMain.handle('db:getSecondWeighments', async () => db.getAllSecondWeighments ? db.getAllSecondWeighments() : []);
  ipcMain.handle('db:addSecondWeighment', async (event, { tx, base64Image }) => db.addSecondWeighment ? db.addSecondWeighment(tx, base64Image) : tx);
  ipcMain.handle('db:getSettings', async () => {
    return db.getSettings();
  });
  // Verifies the software-owner password. Returns a bare boolean — the hash and
  // the comparison both stay in the main process.
  ipcMain.handle('auth:verifyOwner', async (event, password) => {
    try {
      return bcrypt.compareSync(String(password || ''), OWNER_PASSWORD_HASH);
    } catch (e) {
      console.error('[Main] Owner password verification failed:', e.message);
      return false;
    }
  });
  ipcMain.handle('db:saveSetting', async (event, { key, value }) => {
    const result = db.saveSetting(key, value);
    if (key === 'comPort' || key === 'baudRate' || key === 'protocol' || key === 'scaleType' || key === 'scaleIp') {
      console.log(`[Main] Scale setting '${key}' changed to '${value}'. Restarting reader...`);
      if (global.restartSerialReader) {
        global.restartSerialReader();
      }
    }
    return result;
  });
  ipcMain.handle('db:getDebitors', async () => db.getDebitors ? db.getDebitors() : []);
  ipcMain.handle('db:getMaterials', async () => db.getMaterials ? db.getMaterials() : []);
  ipcMain.handle('db:getDestinations', async () => db.getDestinations ? db.getDestinations() : []);
  ipcMain.handle('db:getTransporters', async () => db.getTransporters ? db.getTransporters() : []);
  ipcMain.handle('db:getContractors', async () => db.getContractors ? db.getContractors() : []);
  ipcMain.handle('db:getContractorMaterials', async () => db.getContractorMaterials ? db.getContractorMaterials() : []);
  ipcMain.handle('db:getSources', async () => db.getSources ? db.getSources() : []);
  ipcMain.handle('db:syncMasterData', async () => {
    const { syncMasterData } = require('./services/syncService');
    return syncMasterData();
  });
  ipcMain.handle('db:resetSyncStatus', async () => {
    const result = db.resetSyncStatus ? db.resetSyncStatus() : true;
    runSyncCycle().catch(() => {});
    return result;
  });
  ipcMain.handle('db:get-sync-queue-summary', async () => {
    return db.getSyncQueueSummary ? db.getSyncQueueSummary() : { pending: 0, completed: 0, failed: 0, rejected: 0, total: 0 };
  });
  ipcMain.handle('db:get-failed-sync-queue', async (event, limit) => {
    return db.getFailedSyncQueue ? db.getFailedSyncQueue(limit) : [];
  });
  ipcMain.handle('db:retry-sync-queue-item', async (event, id) => {
    const result = db.retrySyncQueueItem ? db.retrySyncQueueItem(id) : { success: false, error: 'Unavailable' };
    if (result && result.success) {
      runSyncCycle().catch(() => {});
    }
    return result;
  });
  ipcMain.handle('db:retry-all-failed-sync-queue', async () => {
    const result = db.retryAllFailedSyncQueue ? db.retryAllFailedSyncQueue() : { success: false, error: 'Unavailable' };
    if (result && result.success) {
      runSyncCycle().catch(() => {});
    }
    return result;
  });
  // clearTable/clearPreTare block this process for seconds (DELETE + VACUUM +
  // full file write). The browser process also presents the renderer's frames,
  // so starting the work the instant the IPC lands can swallow the "Clearing,
  // please wait..." frame the renderer just produced and leave the window
  // looking frozen. One tick of breathing room lets that frame go out first.
  const yieldToCompositor = () => new Promise(resolve => setTimeout(resolve, 32));

  ipcMain.handle('db:clearTable', async (event, tableName) => {
    await yieldToCompositor();
    return db.clearTable(tableName);
  });
  ipcMain.handle('db:clearPreTare', async (event, payload) => {
    await yieldToCompositor();
    return db.clearPreTare(payload);
  });
  ipcMain.handle('db:purge-old-records', async (event, payload) => {
    await yieldToCompositor();
    return db.purgeOldRecords(payload || {});
  });
  ipcMain.handle('db:get-cleanup-config', async () => {
    return db.getCleanupConfig();
  });
  ipcMain.handle('db:set-cleanup-config', async (event, payload) => {
    return db.setCleanupConfig(payload || {});
  });
  ipcMain.handle('db:get-cleanup-status', async () => {
    return db.getCleanupStatus();
  });

  // ---- Rice Mill IPC Handlers (Backed by db.js) ----
  // Purchase
  ipcMain.handle('rice:purchase:get-next-dc', async () => {
    return db.getNextPurchaseDc();
  });
  ipcMain.handle('rice:purchase:save-1st', async (event, payload) => {
    return db.savePurchase1st(payload.data || payload, payload.images || {});
  });
  ipcMain.handle('rice:purchase:get-pending', async (event, payload) => {
    return db.getPendingPurchases(payload && payload.search ? payload.search : (typeof payload === 'string' ? payload : ''));
  });
  ipcMain.handle('rice:purchase:complete-2nd', async (event, payload) => {
    return db.completePurchase2nd(payload.data || payload, payload.images || {});
  });
  ipcMain.handle('rice:purchase:get-by-dc', async (event, payload) => {
    const dc = typeof payload === 'string' ? payload : (payload && payload.dc_num);
    const withImages = payload && payload.withImages !== undefined ? payload.withImages : true;
    return db.getPurchaseByDc(dc, withImages);
  });
  ipcMain.handle('rice:purchase:get-list', async (event, payload) => {
    return db.getPurchaseHistory(payload || {});
  });

  // Sales
  ipcMain.handle('rice:sales:get-next-dc', async () => {
    return db.getNextSalesDc();
  });
  ipcMain.handle('rice:sales:save-1st', async (event, payload) => {
    return db.saveSales1st(payload.data || payload, payload.images || {});
  });
  ipcMain.handle('rice:sales:get-pending', async (event, payload) => {
    return db.getPendingSales(payload && payload.search ? payload.search : (typeof payload === 'string' ? payload : ''));
  });
  ipcMain.handle('rice:sales:complete-2nd', async (event, payload) => {
    return db.completeSales2nd(payload.data || payload, payload.images || {});
  });
  ipcMain.handle('rice:sales:get-by-dc', async (event, payload) => {
    const dc = typeof payload === 'string' ? payload : (payload && payload.dc_num);
    const withImages = payload && payload.withImages !== undefined ? payload.withImages : true;
    return db.getSalesByDc(dc, withImages);
  });
  ipcMain.handle('rice:sales:get-list', async (event, payload) => {
    return db.getSalesHistory(payload || {});
  });

  // Others
  ipcMain.handle('rice:others:get-next-dc', async () => {
    return db.getNextOthersDc();
  });
  ipcMain.handle('rice:others:save', async (event, payload) => {
    return db.saveOtherWeighment(payload.data || payload, payload.images || {});
  });
  ipcMain.handle('rice:others:get-by-dc', async (event, payload) => {
    const dc = typeof payload === 'string' ? payload : (payload && payload.dc_num);
    const withImages = payload && payload.withImages !== undefined ? payload.withImages : true;
    return db.getOtherByDc(dc, withImages);
  });
  ipcMain.handle('rice:others:get-list', async (event, payload) => {
    return db.getOtherHistory(payload || {});
  });

  // DC number sequences (Settings > DC Numbers)
  ipcMain.handle('rice:dc:get-sequences', async () => db.getDcSequences());
  ipcMain.handle('rice:dc:set-sequence', async (event, payload) => db.setDcSequence(payload && payload.type, payload && payload.next, payload && payload.prefix));

  // Production
  ipcMain.handle('rice:production:get-next-dc', async () => {
    return db.getNextProductionDc();
  });
  ipcMain.handle('rice:production:save-1st', async (event, payload) => {
    const result = db.saveProduction1st(payload.data || payload, payload.images || {});
    setTimeout(() => runSyncCycle(), 200);
    return result;
  });
  ipcMain.handle('rice:production:get-pending', async () => {
    return db.getPendingProductions();
  });
  ipcMain.handle('rice:production:complete-2nd', async (event, payload) => {
    const result = db.completeProduction2nd(payload.data || payload, payload.images || {});
    setTimeout(() => runSyncCycle(), 200);
    return result;
  });
  ipcMain.handle('rice:production:get-by-dc', async (event, payload) => {
    const dc = typeof payload === 'string' ? payload : (payload && payload.dc_num);
    const withImages = payload && payload.withImages !== undefined ? payload.withImages : true;
    return db.getProductionByDc(dc, withImages);
  });
  ipcMain.handle('rice:production:get-list', async (event, payload) => {
    return db.getProductionHistory(payload || {});
  });

  // Masters
  ipcMain.handle('rice:masters:get', async (event, payload) => {
    const category = typeof payload === 'string' ? payload : (payload && payload.category);
    return db.getRiceMasters(category);
  });
  ipcMain.handle('rice:masters:add', async (event, payload) => {
    return db.addRiceMasterItem(payload);
  });
  ipcMain.handle('rice:masters:update', async (event, payload) => {
    return db.updateRiceMasterItem(payload.id, payload.item || payload);
  });
  ipcMain.handle('rice:masters:delete', async (event, payload) => {
    const id = typeof payload === 'number' || typeof payload === 'string' ? payload : (payload && payload.id);
    return db.deleteRiceMasterItem(id);
  });

  // Settings & Mill Profile
  ipcMain.handle('rice:settings:get', async () => {
    return db.getRiceSettings();
  });
  ipcMain.handle('rice:settings:save', async (event, payload) => {
    return db.saveRiceSetting(payload.key, payload.value);
  });
  ipcMain.handle('rice:settings:save-bulk', async (event, payload) => {
    return db.saveRiceSettingsBulk(payload);
  });

  // Stats & Sync Status
  ipcMain.handle('rice:stats:get', async () => {
    return db.getRiceDashboardStats();
  });
  ipcMain.handle('rice:sync:get-status', async () => {
    return db.getSyncQueueSummary();
  });

  // Printer IPC Handlers
  ipcMain.handle('printer:get-list', async () => {
    const wins = BrowserWindow.getAllWindows();
    const activeWin = wins.length > 0 ? wins[0] : null;
    return printerService.getAvailablePrinters(activeWin);
  });
  ipcMain.handle('printer:print-raw', async (event, payload) => {
    const printerName = typeof payload === 'string' ? payload : (payload && payload.printerName);
    const rawText = typeof payload === 'object' ? payload.rawText : payload;
    return printerService.printRawText(printerName, rawText);
  });
  // Report preview -> "Save PDF": asks where to save, renders the report HTML
  // off-screen to an A4 PDF, writes it and opens it.
  ipcMain.handle('report:save-pdf', async (event, payload) => {
    const { html, fileName, landscape } = payload || {};
    const owner = BrowserWindow.fromWebContents(event.sender);
    const { canceled, filePath } = await dialog.showSaveDialog(owner, {
      title: 'Save Report as PDF',
      defaultPath: path.join(app.getPath('documents'), fileName || 'Report.pdf'),
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    });
    if (canceled || !filePath) return { success: false, canceled: true };

    const tempPath = path.join(app.getPath('temp'), `noris_report_${Date.now()}.html`);
    const pdfWin = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false } });
    try {
      fs.writeFileSync(tempPath, html || '', 'utf8');
      await pdfWin.loadFile(tempPath);
      const data = await pdfWin.webContents.printToPDF({
        pageSize: 'A4',
        landscape: !!landscape,
        printBackground: true,
        margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
      });
      fs.writeFileSync(filePath, data);
      shell.openPath(filePath);
      return { success: true, filePath };
    } catch (err) {
      console.error('[Main] Report PDF failed:', err);
      return { success: false, message: err.message };
    } finally {
      if (!pdfWin.isDestroyed()) pdfWin.destroy();
      fs.unlink(tempPath, () => {});
    }
  });

  ipcMain.handle('printer:print-html', async (event, payload) => {
    const { printerName, htmlContent, options } = payload || {};
    return printerService.printSilentHtml(printerName, htmlContent, options);
  });

  // Serial Port Discovery IPC Handler
  ipcMain.handle('serial:list-ports', async () => {
    try {
      const { SerialPort } = require('serialport');
      const ports = await SerialPort.list();
      const portNames = ports.map(p => p.path).filter(Boolean);
      return portNames;
    } catch (err) {
      console.error('[Main] Error listing serial ports:', err.message);
      return [];
    }
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#0f1720',
    icon: getAppIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,  // renderer cannot touch Node directly (secure)
      nodeIntegration: false,  // no require() in the renderer
    },
  });

  win.maximize();


  // Dynamic scale reader setup
  let activeReader = null;
  let restartTimeout = null;

  const startReader = () => {
    if (restartTimeout) {
      clearTimeout(restartTimeout);
    }

    // Debounce restarts by 250ms to allow database batches to finish saving
    // and prevent concurrent port access conflicts
    restartTimeout = setTimeout(() => {
      const runNewReader = () => {
        const settings = db.getSettings ? db.getSettings() : {};
        const scaleType = settings.scaleType || 'serial'; // 'serial' | 'network'
        const comPort = settings.comPort || 'COM7';
        const baudRate = Number(settings.baudRate) || 9600;
        const scaleIp = settings.scaleIp || '192.168.0.50';

        if (scaleType === 'network') {
          const url = scaleIp.startsWith('http') ? scaleIp : `http://${scaleIp}/raw`;
          console.log(`[Main] Starting Network IP scale reader on ${url}...`);
          activeReader = new NetronReader(url);
        } else {
          console.log(`[Main] Starting SerialPortReader on ${comPort} (${baudRate} baud, ${settings.protocol || 'Weitex'})...`);
          const SerialPortReader = require('./socket/SerialPortReader');
          activeReader = new SerialPortReader(comPort, baudRate, settings.protocol || 'Weitex');
        }

        activeReader.on('data', (data) => {
          if (!win.isDestroyed()) {
            // Indicators often send zero-padded frames like "001290"; strip the
            // padding so pages display and save 1290. Status text passes through.
            if (data && data.value != null && !String(data.value).includes('Offline')) {
              const numeric = String(data.value).replace(/[^0-9.-]/g, '');
              const n = Number(numeric);
              if (numeric && Number.isFinite(n)) {
                data = { ...data, value: String(n) };
              }
            }
            win.webContents.send('netron:data', data);
          }
        });
        activeReader.start();
      };

      if (activeReader) {
        const oldReader = activeReader;
        activeReader = null;
        oldReader.stop(() => {
          setTimeout(() => {
            runNewReader();
          }, 300);
        });
      } else {
        runNewReader();
      }
    }, 250);
  };

  global.restartSerialReader = startReader;
  startReader();

  win.on('closed', () => {
    if (restartTimeout) {
      clearTimeout(restartTimeout);
    }
    if (activeReader) {
      activeReader.stop();
    }
    global.restartSerialReader = null;
    try {
      db.saveToDiskSync();
    } catch (e) {
      console.error('[Main] Error saving database synchronously on window close:', e);
    }
  });

  // In dev, load the Vite dev server; in prod, load the built files.
  if (isDev) {
    win.loadURL('http://localhost:5173');
    win.webContents.openDevTools({ mode: 'detach' });
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  // Wire up all camera IPC handlers, bound to this window.
  registerCameraHandlers(win, getFfmpegPath);
}

app.whenReady().then(async () => {
  // Without this Windows groups the taskbar button under "Electron" and shows
  // the default Electron icon instead of the installed shortcut's icon.
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.norissolutions.weighbridge');
  }
  nativeTheme.themeSource = 'light';
  // Disable default menu bar (File, Edit, etc.)
  Menu.setApplicationMenu(null);

  // Initialize Rice Mill Database schemas & seed data
  try {
    await db.init();
  } catch (err) {
    reportFatal('Database failed to start', err);
    app.exit(1);
    return;
  }
  
  // Register DB IPC handlers
  registerDatabaseHandlers();

  // Register Scanner IPC handlers (Samsung SCX-3401 / WIA)
  registerScannerHandlers();
  
  // Start Background Sync Poller
  startSyncService();

  // Start Automated Daily Retention / Cleanup Service
  autoCleanupService.start();

  createWindow();

  // Auto update (packaged app only): check the update server, download, ask to restart.
  startUpdateService({
    beforeInstall: () => {
      stopSyncService();
      autoCleanupService.stop();
      db.saveToDiskSync();
    },
    // Auto update is ON unless the operator switched it off in Settings > Software Update
    getAutoUpdate: () => {
      try { return String((db.getSettings() || {}).auto_update) !== '0'; } catch (_) { return true; }
    },
    setAutoUpdate: (enabled) => {
      try { db.saveSetting('auto_update', enabled ? '1' : '0'); } catch (_) {}
    }
  });
});

app.on('window-all-closed', () => {
  stopSyncService();
  autoCleanupService.stop();
  try {
    db.saveToDiskSync();
  } catch (e) {
    console.error('[Main] Error saving database synchronously on app quit:', e);
  }
  if (process.platform !== 'darwin') app.quit();
});

// Make sure the process really ends when the app is closed (and when the installer asks it to close):
// stop the camera helper processes, and force the exit if something keeps the process alive.
app.on('before-quit', () => {
  try { stopAllSessions(); } catch (_) {}
  setTimeout(() => app.exit(0), 4000).unref();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
