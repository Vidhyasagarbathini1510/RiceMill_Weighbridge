'use strict';

const { app, dialog, BrowserWindow, ipcMain } = require('electron');

// Checks the generic update feed configured in package.json ("build.publish"),
// downloads a newer installer and asks the operator to restart.
// Only runs in the packaged app; `electron .` in dev has no installer to update.
//
// Settings > Software Update controls it (check now, download, install, auto on/off).
// Auto update ON (the default): checks 15 s after start and every 4 hours, downloads by itself and
// asks to restart. Auto update OFF: nothing happens until someone presses "Check for updates".

const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // every 4 hours
const FIRST_CHECK_DELAY_MS = 15 * 1000;       // let the app finish starting first

let timer = null;
let firstCheckTimer = null;
let promptOpen = false;
let autoUpdater = null;
let manualFlow = false; // true while the operator started the check from the screen (no pop-up then)
let hooks = {};

const state = {
  status: 'idle',       // idle | checking | available | downloading | downloaded | uptodate | error | disabled
  currentVersion: app.getVersion(),
  version: null,        // the newer version found
  percent: 0,
  message: '',
  lastChecked: null,
  autoUpdate: true
};

function push() {
  BrowserWindow.getAllWindows().forEach((w) => {
    try { if (!w.isDestroyed()) w.webContents.send('update:state', { ...state }); } catch (_) {}
  });
}
function setState(patch) {
  Object.assign(state, patch);
  push();
}

function scheduleChecks() {
  if (timer) { clearInterval(timer); timer = null; }
  if (firstCheckTimer) { clearTimeout(firstCheckTimer); firstCheckTimer = null; }
  if (!autoUpdater || !state.autoUpdate) return;
  firstCheckTimer = setTimeout(() => runCheck(false), FIRST_CHECK_DELAY_MS);
  timer = setInterval(() => runCheck(false), CHECK_INTERVAL_MS);
}

function runCheck(manual) {
  if (!autoUpdater) return Promise.resolve();
  manualFlow = !!manual;
  setState({ status: 'checking', message: '', percent: 0 });
  return autoUpdater.checkForUpdates().catch((err) => {
    // Offline or server unreachable - try again next interval.
    console.error('[Updater] Check failed:', err && err.message);
    setState({ status: 'error', message: 'Could not reach the update server. Check the internet connection.', lastChecked: new Date().toISOString() });
  });
}

function startUpdateService({ beforeInstall, getAutoUpdate, setAutoUpdate } = {}) {
  hooks = { beforeInstall, getAutoUpdate, setAutoUpdate };
  try { state.autoUpdate = typeof getAutoUpdate === 'function' ? getAutoUpdate() !== false : true; } catch (_) {}

  // The screen can always ask; in dev it is told updates are off
  ipcMain.handle('update:get-state', async () => ({ ...state }));
  ipcMain.handle('update:check', async () => {
    if (!autoUpdater) return { ...state };
    await runCheck(true);
    return { ...state };
  });
  ipcMain.handle('update:download', async () => {
    if (!autoUpdater || state.status !== 'available') return { ...state };
    manualFlow = true;
    setState({ status: 'downloading', percent: 0 });
    autoUpdater.downloadUpdate().catch((err) => {
      console.error('[Updater] Download failed:', err && err.message);
      setState({ status: 'error', message: 'Download failed. Try again.' });
    });
    return { ...state };
  });
  ipcMain.handle('update:install', async () => {
    if (!autoUpdater || state.status !== 'downloaded') return { ...state };
    // Flush the local database before the installer closes the app.
    try { if (typeof hooks.beforeInstall === 'function') hooks.beforeInstall(); } catch (e) {
      console.error('[Updater] beforeInstall failed:', e.message);
    }
    autoUpdater.quitAndInstall(false, true);
    return { ...state };
  });
  ipcMain.handle('update:set-auto', async (_e, enabled) => {
    state.autoUpdate = !!enabled;
    try { if (typeof hooks.setAutoUpdate === 'function') hooks.setAutoUpdate(state.autoUpdate); } catch (_) {}
    if (autoUpdater) autoUpdater.autoDownload = state.autoUpdate;
    scheduleChecks();
    push();
    return { ...state };
  });

  if (!app.isPackaged) {
    console.log('[Updater] Dev mode - auto update disabled.');
    setState({ status: 'disabled', message: 'Updates work in the installed app only.' });
    return;
  }

  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (err) {
    console.error('[Updater] electron-updater is not available:', err.message);
    setState({ status: 'disabled', message: 'The update component is not available in this build.' });
    return;
  }

  autoUpdater.autoDownload = state.autoUpdate;
  // If the operator picks "Later", the update installs the next time the app is closed.
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.logger = console;

  autoUpdater.on('checking-for-update', () => console.log('[Updater] Checking for update...'));
  autoUpdater.on('update-available', (info) => {
    console.log('[Updater] Update available:', info.version);
    setState({ status: state.autoUpdate ? 'downloading' : 'available', version: info.version, percent: 0, lastChecked: new Date().toISOString(), message: '' });
  });
  autoUpdater.on('update-not-available', () => {
    console.log('[Updater] App is up to date.');
    setState({ status: 'uptodate', version: null, lastChecked: new Date().toISOString(), message: '' });
  });
  autoUpdater.on('error', (err) => {
    console.error('[Updater] Error:', err == null ? 'unknown' : err.message);
    setState({ status: 'error', message: 'The update could not be completed. Try again later.' });
  });
  autoUpdater.on('download-progress', (p) => {
    console.log(`[Updater] Downloading ${Math.round(p.percent)}%`);
    setState({ status: 'downloading', percent: Math.round(p.percent) });
  });

  autoUpdater.on('update-downloaded', async (info) => {
    console.log('[Updater] Update downloaded:', info.version);
    setState({ status: 'downloaded', version: info.version, percent: 100, message: '' });
    // A check started from the Settings screen is answered on that screen (Restart & Install button)
    if (manualFlow || promptOpen) return;
    promptOpen = true;
    try {
      const win = BrowserWindow.getAllWindows()[0];
      const { response } = await dialog.showMessageBox(win || undefined, {
        type: 'info',
        buttons: ['Restart & Update', 'Later'],
        defaultId: 0,
        cancelId: 1,
        title: 'Update ready',
        message: `Version ${info.version} has been downloaded.`,
        detail: 'Restart now to install it. Do this when no vehicle is on the weighbridge. If you choose Later, it installs the next time the app is closed.'
      });
      if (response === 0) {
        // Flush the local database before the installer closes the app.
        try { if (typeof hooks.beforeInstall === 'function') hooks.beforeInstall(); } catch (e) {
          console.error('[Updater] beforeInstall failed:', e.message);
        }
        autoUpdater.quitAndInstall(false, true);
      }
    } finally {
      promptOpen = false;
    }
  });

  scheduleChecks();
}

function stopUpdateService() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (firstCheckTimer) {
    clearTimeout(firstCheckTimer);
    firstCheckTimer = null;
  }
}

module.exports = { startUpdateService, stopUpdateService };
