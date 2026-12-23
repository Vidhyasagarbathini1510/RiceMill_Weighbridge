'use strict';
/**
 * preload.js — the SECURE BRIDGE.
 * ----------------------------------------------------------------------------
 * Runs before the renderer's web page loads, in a privileged context, but with
 * contextIsolation ON. We use contextBridge to expose a SMALL, explicit API to
 * the React app as `window.electronAPI`. React can only do what we allow here —
 * it can never call `require('net')` or spawn processes itself. This is the
 * recommended, secure Electron pattern.
 * ----------------------------------------------------------------------------
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // ---- commands (renderer -> main) ----
  openCamera: (payload) => ipcRenderer.invoke('camera:open', payload),
  closeCamera: (payload) => ipcRenderer.invoke('camera:close', payload),
  pauseCamera: (payload) => ipcRenderer.invoke('camera:pause', payload),
  testCamera: (payload) => ipcRenderer.invoke('camera:test', payload),

  // ---- events (main -> renderer) ----
  onFrame: (cb) => {
    const listener = (_e, d) => cb(d);
    ipcRenderer.on('camera:frame', listener);
    return () => ipcRenderer.removeListener('camera:frame', listener);
  },
  onSegment: (cb) => {
    const listener = (_e, d) => cb(d);
    ipcRenderer.on('camera:segment', listener);
    return () => ipcRenderer.removeListener('camera:segment', listener);
  },
  onLog: (cb) => {
    const listener = (_e, d) => cb(d);
    ipcRenderer.on('camera:log', listener);
    return () => ipcRenderer.removeListener('camera:log', listener);
  },
  onNetronData: (cb) => {
    const listener = (_e, d) => cb(d);
    ipcRenderer.on('netron:data', listener);
    return () => ipcRenderer.removeListener('netron:data', listener);
  },
  onMasterDataSynced: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('master-data:synced', listener);
    return () => ipcRenderer.removeListener('master-data:synced', listener);
  },

  // ---- error / audit logs (read-only for the UI; admin only, enforced in main) ----
  logs: {
    list: (type, query) => ipcRenderer.invoke('logs:list', { type, query }),
    get: (type, id) => ipcRenderer.invoke('logs:get', { type, id }),
    verify: (type) => ipcRenderer.invoke('logs:verify', { type })
  },
  logRendererError: (payload) => ipcRenderer.invoke('logs:renderer-error', payload),

  // ---- software update (Settings > Software Update) ----
  update: {
    getState: () => ipcRenderer.invoke('update:get-state'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    setAuto: (enabled) => ipcRenderer.invoke('update:set-auto', enabled),
    onState: (cb) => {
      const listener = (_e, s) => cb(s);
      ipcRenderer.on('update:state', listener);
      return () => ipcRenderer.removeListener('update:state', listener);
    }
  },
  logout: () => ipcRenderer.invoke('auth:logout'),

  // ---- database operations (renderer -> main) ----
  login: (payload) => ipcRenderer.invoke('db:login', payload),
  getUsers: () => ipcRenderer.invoke('db:getUsers'),
  saveUser: (payload) => ipcRenderer.invoke('db:saveUser', payload),
  deleteUser: (id) => ipcRenderer.invoke('db:deleteUser', id),
  getCameras: () => ipcRenderer.invoke('db:getCameras'),
  addCamera: (payload) => ipcRenderer.invoke('db:addCamera', payload),
  updateCamera: (payload) => ipcRenderer.invoke('db:updateCamera', payload),
  deleteCamera: (payload) => ipcRenderer.invoke('db:deleteCamera', payload),
  getTransactions: () => ipcRenderer.invoke('db:getTransactions'),
  addTransaction: (payload) => ipcRenderer.invoke('db:addTransaction', payload),
  getBoulders: () => ipcRenderer.invoke('db:getBoulders'),
  addBoulder: (payload) => ipcRenderer.invoke('db:addBoulder', payload),
  getSalesUnits: () => ipcRenderer.invoke('db:getSalesUnits'),
  addSalesUnits: (payload) => ipcRenderer.invoke('db:addSalesUnits', payload),
  getYardWeighments: () => ipcRenderer.invoke('db:getYardWeighments'),
  addYardWeighment: (payload) => ipcRenderer.invoke('db:addYardWeighment', payload),
  getLoadingSlips: () => ipcRenderer.invoke('db:getLoadingSlips'),
  addLoadingSlip: (payload) => ipcRenderer.invoke('db:addLoadingSlip', payload),
  getFirstWeighments: () => ipcRenderer.invoke('db:getFirstWeighments'),
  addFirstWeighment: (payload) => ipcRenderer.invoke('db:addFirstWeighment', payload),
  getSecondWeighments: () => ipcRenderer.invoke('db:getSecondWeighments'),
  addSecondWeighment: (payload) => ipcRenderer.invoke('db:addSecondWeighment', payload),
  getSettings: () => ipcRenderer.invoke('db:getSettings'),
  verifyOwnerPassword: (password) => ipcRenderer.invoke('auth:verifyOwner', password),
  saveSetting: (payload) => ipcRenderer.invoke('db:saveSetting', payload),
  getDebitors: () => ipcRenderer.invoke('db:getDebitors'),
  getMaterials: () => ipcRenderer.invoke('db:getMaterials'),
  getDestinations: () => ipcRenderer.invoke('db:getDestinations'),
  getTransporters: () => ipcRenderer.invoke('db:getTransporters'),
  getContractors: () => ipcRenderer.invoke('db:getContractors'),
  getContractorMaterials: () => ipcRenderer.invoke('db:getContractorMaterials'),
  getSources: () => ipcRenderer.invoke('db:getSources'),
  syncMasterData: () => ipcRenderer.invoke('db:syncMasterData'),
  resetSyncStatus: () => ipcRenderer.invoke('db:resetSyncStatus'),
  getSyncQueueSummary: () => ipcRenderer.invoke('db:get-sync-queue-summary'),
  getFailedSyncQueue: (limit) => ipcRenderer.invoke('db:get-failed-sync-queue', limit),
  retrySyncQueueItem: (id) => ipcRenderer.invoke('db:retry-sync-queue-item', id),
  retryAllFailedSyncQueue: () => ipcRenderer.invoke('db:retry-all-failed-sync-queue'),
  clearTable: (tableName) => ipcRenderer.invoke('db:clearTable', tableName),
  clearPreTare: (payload) => ipcRenderer.invoke('db:clearPreTare', payload),
  purgeOldRecords: (payload) => ipcRenderer.invoke('db:purge-old-records', payload),
  getCleanupConfig: () => ipcRenderer.invoke('db:get-cleanup-config'),
  setCleanupConfig: (payload) => ipcRenderer.invoke('db:set-cleanup-config', payload),
  getCleanupStatus: () => ipcRenderer.invoke('db:get-cleanup-status'),
  listSerialPorts: () => ipcRenderer.invoke('serial:list-ports'),

  // ---- printer operations ----
  getPrinters: () => ipcRenderer.invoke('printer:get-list'),
  printRaw: (payload) => ipcRenderer.invoke('printer:print-raw', payload),
  printHtml: (payload) => ipcRenderer.invoke('printer:print-html', payload),
  saveReportPdf: (payload) => ipcRenderer.invoke('report:save-pdf', payload),

  // ---- Rice Mill API ----
  rice: {
    // DC number sequences (Settings > DC Numbers)
    getDcSequences: () => ipcRenderer.invoke('rice:dc:get-sequences'),
    setDcSequence: (type, next, prefix) => ipcRenderer.invoke('rice:dc:set-sequence', { type, next, prefix }),

    // Purchase
    getNextPurchaseDc: () => ipcRenderer.invoke('rice:purchase:get-next-dc'),
    savePurchase1st: (data, images) => ipcRenderer.invoke('rice:purchase:save-1st', { data, images }),
    getPendingPurchases: (search) => ipcRenderer.invoke('rice:purchase:get-pending', { search }),
    completePurchase2nd: (data, images) => ipcRenderer.invoke('rice:purchase:complete-2nd', { data, images }),
    getPurchaseByDc: (dc_num, withImages) => ipcRenderer.invoke('rice:purchase:get-by-dc', { dc_num, withImages }),
    getPurchaseList: (filters) => ipcRenderer.invoke('rice:purchase:get-list', filters),

    // Sales
    getNextSalesDc: () => ipcRenderer.invoke('rice:sales:get-next-dc'),
    saveSales1st: (data, images) => ipcRenderer.invoke('rice:sales:save-1st', { data, images }),
    getPendingSales: (search) => ipcRenderer.invoke('rice:sales:get-pending', { search }),
    completeSales2nd: (data, images) => ipcRenderer.invoke('rice:sales:complete-2nd', { data, images }),
    getSalesByDc: (dc_num, withImages) => ipcRenderer.invoke('rice:sales:get-by-dc', { dc_num, withImages }),
    getSalesList: (filters) => ipcRenderer.invoke('rice:sales:get-list', filters),

    // Others
    getNextOthersDc: () => ipcRenderer.invoke('rice:others:get-next-dc'),
    saveOtherWeighment: (data, images) => ipcRenderer.invoke('rice:others:save', { data, images }),
    getOtherByDc: (dc_num, withImages) => ipcRenderer.invoke('rice:others:get-by-dc', { dc_num, withImages }),
    getOtherList: (filters) => ipcRenderer.invoke('rice:others:get-list', filters),

    // Admin report edits
    updateReportRecord: (type, id, data) => ipcRenderer.invoke('rice:report:update', { type, id, data }),

    // Production
    getNextProductionDc: () => ipcRenderer.invoke('rice:production:get-next-dc'),
    saveProduction1st: (data, images) => ipcRenderer.invoke('rice:production:save-1st', { data, images }),
    getPendingProductions: () => ipcRenderer.invoke('rice:production:get-pending'),
    completeProduction2nd: (data, images) => ipcRenderer.invoke('rice:production:complete-2nd', { data, images }),
    getProductionByDc: (dc_num, withImages) => ipcRenderer.invoke('rice:production:get-by-dc', { dc_num, withImages }),
    getProductionList: (filters) => ipcRenderer.invoke('rice:production:get-list', filters),

    // Masters
    getMasters: (category) => ipcRenderer.invoke('rice:masters:get', { category }),
    addMasterItem: (item) => ipcRenderer.invoke('rice:masters:add', item),
    updateMasterItem: (id, item) => ipcRenderer.invoke('rice:masters:update', { id, item }),
    deleteMasterItem: (id) => ipcRenderer.invoke('rice:masters:delete', { id }),

    // Settings
    getRiceSettings: () => ipcRenderer.invoke('rice:settings:get'),
    saveRiceSetting: (key, value) => ipcRenderer.invoke('rice:settings:save', { key, value }),
    saveRiceSettingsBulk: (settingsObj) => ipcRenderer.invoke('rice:settings:save-bulk', settingsObj),

    // Stats & Sync
    getStats: () => ipcRenderer.invoke('rice:stats:get'),
    getSyncStatus: () => ipcRenderer.invoke('rice:sync:get-status')
  },

  // ---- Document Scanner Operations (Samsung SCX-3401 / WIA) ----
  scanner: {
    listDevices: () => ipcRenderer.invoke('scanner:list-devices'),
    scanPage: (options) => ipcRenderer.invoke('scanner:scan-page', options),
    saveDocument: (docData) => ipcRenderer.invoke('scanner:save-document', docData),
    getDocuments: (payload) => ipcRenderer.invoke('scanner:get-documents', payload),
    openDocument: (filePath) => ipcRenderer.invoke('scanner:open-document', { filePath }),
    readDocumentData: (filePath) => ipcRenderer.invoke('scanner:read-document-data', { filePath }),
    deleteDocument: (id) => ipcRenderer.invoke('scanner:delete-document', { id })
  },

  // allow the UI to detach listeners when a component unmounts
  removeAll: () => {
    ipcRenderer.removeAllListeners('camera:frame');
    ipcRenderer.removeAllListeners('camera:segment');
    ipcRenderer.removeAllListeners('camera:log');
    ipcRenderer.removeAllListeners('netron:data');
    ipcRenderer.removeAllListeners('master-data:synced');
  },
});
