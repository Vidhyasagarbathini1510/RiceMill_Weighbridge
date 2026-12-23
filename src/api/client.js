// SQLite-backed API client routing queries through secure Electron IPC bridge

export const api = {
  login: async (username, password) => {
    if (!password || !String(password).trim()) {
      throw new Error('Password is required. Please enter password');
    } 
    if (window.electronAPI) {
      const res = await window.electronAPI.login({ username, password });
      if (!res || !res.success) {
        throw new Error(res?.message || 'Invalid username or password');
      }
      return { token: res.token || 'auth-token', user: res.user };
    }
    // Offline/Browser fallback - strictly require admin123
    if (String(password).trim() !== 'admin123') {
      throw new Error('Invalid password. Default password is admin123');
    }
    const user = { username: username || 'admin', full_name: 'Administrator', role: 'admin' };
    return { token: 'mock-jwt-token-for-offline-use', user };
  },

  logout: async () => {
    // Only records the logout in the audit log; nothing else changes
    try { if (window.electronAPI?.logout) await window.electronAPI.logout(); } catch (_) {}
    return true;
  },

  users: {
    list: async () => (window.electronAPI?.getUsers ? window.electronAPI.getUsers() : []),
    save: async (user) => (window.electronAPI?.saveUser
      ? window.electronAPI.saveUser(user)
      : { success: false, message: 'Run inside the desktop app to manage logins' }),
    remove: async (id) => (window.electronAPI?.deleteUser
      ? window.electronAPI.deleteUser(id)
      : { success: false, message: 'Run inside the desktop app to manage logins' }),
  },

  cameras: async () => {
    if (window.electronAPI) {
      const cams = await window.electronAPI.getCameras();
      return cams.map(c => {
        const auth = c.username ? `${encodeURIComponent(c.username)}:${encodeURIComponent(c.password || '')}@` : '';
        return {
          ...c,
          rtsp_url: `rtsp://${auth}${c.ip_address}:${c.rtsp_port}${c.stream_path}`
        };
      });
    }
    return [];
  },

  // Probes an RTSP URL without saving anything. Used by the Add Camera form to
  // confirm the brand-generated stream path actually works.
  testCamera: async (url) => {
    if (window.electronAPI && window.electronAPI.testCamera) {
      return window.electronAPI.testCamera({ url });
    }
    return { ok: false, code: 'unavailable', message: 'Connection testing is only available in the desktop app.' };
  },

  addCamera: async (data) => {
    if (window.electronAPI) {
      return window.electronAPI.addCamera(data);
    }
    return data;
  },

  updateCamera: async (data) => {
    if (window.electronAPI) {
      return window.electronAPI.updateCamera(data);
    }
    return data;
  },

  deleteCamera: async (id) => {
    if (window.electronAPI) {
      return window.electronAPI.deleteCamera(id);
    }
    return true;
  },

  status: async () => {
    if (window.electronAPI) {
      const cams = await window.electronAPI.getCameras();
      return cams.map(c => ({
        camera_id: c.id,
        state: c.status || 'unknown',
        last_checked: c.last_checked || new Date().toISOString()
      }));
    }
    return [];
  },

  reportStatus: async (camera_id, state) => {
    return true;
  },

  settings: async () => {
    if (window.electronAPI) {
      return window.electronAPI.getSettings();
    }
    return {};
  },

  saveSetting: async (key, value) => {
    if (window.electronAPI) {
      return window.electronAPI.saveSetting({ key, value });
    }
    return true;
  },

  // Pass { withImages: true } only when the caller actually renders the
  // snapshots. Hydrating them reads every photo off the disk and base64-encodes
  // it on the main process, which blocks the whole window while it runs.
  transactions: async (options) => {
    if (window.electronAPI) {
      return window.electronAPI.getTransactions(options);
    }
    return [];
  },

  addTransaction: async (txData, base64Image = null) => {
    if (window.electronAPI && window.electronAPI.addTransaction) {
      return window.electronAPI.addTransaction({ tx: txData, base64Image });
    }
    const recordUuid = txData.uuid || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'uuid-' + Date.now() + '-' + Math.floor(Math.random() * 1000000));
    txData.uuid = recordUuid;
    try {
      fetch('https://crusher.norissolutions.com/backend/api/ricemill-purchase-weighment.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: txData.companyId || txData.company_id || '987654321000000',
          uuid: recordUuid,
          id: txData.id || 1,
          dc_num: txData.dc_num || txData.token || 'N/A',
          token: txData.token || txData.dc_num || 'N/A',
          vehicle_no: txData.vehicle_no || txData.vehicle || '',
          phone: txData.phone || '',
          center: txData.center || 'Private',
          supplier: txData.supplier || txData.party || 'N/A',
          village: txData.village || '',
          truck_sheet: txData.truck_sheet || '',
          material: txData.material || txData.product || 'RAW PADDY',
          product: txData.product || txData.material || 'RAW PADDY',
          contractor_material: txData.contractor_material || txData.material || 'RAW PADDY',
          godown: txData.godown || '',
          hamali_name: txData.hamali_name || '',
          old_bags: Number(txData.old_bags || 0),
          new_bags: Number(txData.new_bags || 0),
          bags: Number(txData.bags || 0),
          gross: Number(txData.gross || 0),
          tare: Number(txData.tare || 0),
          net: Number(txData.net || 0),
          other_deduction: Number(txData.other_deduction || 0),          moisture: Number(txData.moisture || 0),
          yield: Number(txData.yield || 0),
          unloading: Number(txData.unloading || 0),
          hamali: Number(txData.hamali || 0),
          status: txData.status || 'COMPLETED',
          remarks: txData.remarks || '',
          remarks_2: txData.remarks_2 || '',
          operator: txData.operator || 'Admin',
          date_time: txData.date_time || new Date().toLocaleString(),
          tare_datetime: txData.tare_datetime || new Date().toLocaleString(),
          date_time_1: txData.date_time_1 || txData.date_time || '',
          date_time_2: txData.date_time_2 || '',
          image_base64: base64Image || txData.base64Image || null,
          image_name: `${recordUuid}.jpg`
        })
      }).catch(err => console.error('[API Client] Direct push to transaction server failed:', err));
    } catch (_) {}
    return txData;
  },

  boulders: async (options) => {
    if (window.electronAPI && window.electronAPI.getBoulders) {
      return window.electronAPI.getBoulders(options);
    }
    return [];
  },

  getBoulders: async (options) => {
    if (window.electronAPI && window.electronAPI.getBoulders) {
      return window.electronAPI.getBoulders(options);
    }
    return [];
  },

  addBoulder: async (txData, base64Image) => {
    if (window.electronAPI && window.electronAPI.addBoulder) {
      return window.electronAPI.addBoulder({ tx: txData, base64Image });
    }
    const recordUuid = txData.uuid || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'uuid-' + Date.now() + '-' + Math.floor(Math.random() * 1000000));
    txData.uuid = recordUuid;
    try {
      fetch('https://crusher.norissolutions.com/backend/api/ricemill-purchase-weighment.php', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: txData.companyId || txData.company_id || '987654321000000',
          uuid: recordUuid,
          id: txData.id || 1,
          dc_num: txData.dc_num || txData.token || 'N/A',
          token: txData.token || txData.dc_num || 'N/A',
          vehicle_no: txData.vehicle_no || txData.vehicle || '',
          phone: txData.phone || '',
          center: txData.center || 'Private',
          supplier: txData.supplier || txData.party || 'N/A',
          village: txData.village || '',
          truck_sheet: txData.truck_sheet || '',
          material: txData.material || 'RAW PADDY',
          product: txData.product || 'RAW PADDY',
          contractor_material: txData.material || 'RAW PADDY',
          old_bags: Number(txData.old_bags || 0),
          new_bags: Number(txData.new_bags || 0),
          bags: Number(txData.bags || 0),
          gross: Number(txData.gross || 0),
          tare: Number(txData.tare || 0),
          net: Number(txData.net || 0),
          other_deduction: Number(txData.other_deduction || 0),          moisture: Number(txData.moisture || 0),
          yield: Number(txData.yield || 0),
          unloading: Number(txData.unloading || 0),
          hamali: Number(txData.hamali || 0),
          status: txData.status || 'COMPLETED',
          remarks: txData.remarks || '',
          remarks_2: txData.remarks_2 || '',
          operator: txData.operator || 'Admin',
          date_time: txData.date_time || new Date().toLocaleString(),
          tare_datetime: txData.tare_datetime || new Date().toLocaleString(),
          image_base64: base64Image || txData.base64Image || null,
          image_name: `${recordUuid}.jpg`
        })
      }).catch(err => console.error('[API Client] Direct push to purchase server failed:', err));
    } catch (_) {}
    return txData;
  },

  salesUnits: async (options) => {
    if (window.electronAPI && window.electronAPI.getSalesUnits) {
      return window.electronAPI.getSalesUnits(options);
    }
    return [];
  },

  addSalesUnits: async (txData, base64Image) => {
    if (window.electronAPI && window.electronAPI.addSalesUnits) {
      return window.electronAPI.addSalesUnits({ tx: txData, base64Image });
    }
    const recordUuid = txData.uuid || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'uuid-' + Date.now() + '-' + Math.floor(Math.random() * 1000000));
    txData.uuid = recordUuid;
    try {
      fetch('https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: txData.companyId || txData.company_id || '987654321000000',
          uuid: recordUuid,
          id: txData.id || 1,
          dcNum: txData.dc_num || txData.dcNum || 'N/A',
          token: txData.token || txData.dc_num || 'N/A',
          vehicleNo: txData.vehicle_no || txData.vehicle || '',
          phone: txData.phone || '',
          center: txData.center || 'Private',
          party: txData.party || 'N/A',
          contractor: txData.contractor || txData.party || 'N/A',
          material: txData.material || 'SONA MASOORI RICE',
          product: txData.product || 'SONA MASOORI RICE',
          contractor_material: txData.contractor_material || 'SONA MASOORI RICE',
          bags: Number(txData.bags || 0),
          bags_wt: Number(txData.bags_wt || 0),
          other_deduction: Number(txData.other_deduction || 0),
          hamali: Number(txData.hamali || 0),
          gross: Number(txData.gross || 0),
          tare: Number(txData.tare || 0),
          net: Number(txData.net || 0),
          remarks: txData.remarks || '',
          remarks_2: txData.remarks_2 || '',
          status: txData.status || 'COMPLETED',
          operator: txData.operator || 'Admin',
          date_time: txData.date_time || new Date().toLocaleString(),
          tare_datetime: txData.tare_datetime || new Date().toLocaleString(),
          image_base64: base64Image || txData.base64Image || null,
          image_name: `${recordUuid}.jpg`
        })
      }).catch(err => console.error('[API Client] Direct push to sales server failed:', err));
    } catch (_) {}
    return txData;
  },

  yardWeighments: async (options) => {
    if (window.electronAPI && window.electronAPI.getYardWeighments) {
      return window.electronAPI.getYardWeighments(options);
    }
    return [];
  },

  addYardWeighment: async (txData, base64Image) => {
    if (window.electronAPI && window.electronAPI.addYardWeighment) {
      return window.electronAPI.addYardWeighment({ tx: txData, base64Image });
    }
    const recordUuid = txData.uuid || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'uuid-' + Date.now() + '-' + Math.floor(Math.random() * 1000000));
    txData.uuid = recordUuid;
    try {
      fetch('https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=other', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyId: txData.companyId || txData.company_id || '987654321000000',
          uuid: recordUuid,
          id: txData.id || 1,
          dcNum: txData.dc_num || txData.dcNum || 'N/A',
          token: txData.token || txData.dc_num || 'N/A',
          vehicleNo: txData.vehicle_no || txData.vehicle || '',
          phone: txData.phone || '',
          wtype: txData.wtype || 'SINGLE',
          party: txData.party || 'N/A',
          contractor: txData.contractor || txData.party || 'N/A',
          material: txData.material || 'CEMENT',
          product: txData.product || 'CEMENT',
          charges: Number(txData.charges || 0),
          bags: Number(txData.bags || 0),
          weight: Number(txData.weight || 0),
          gross: Number(txData.gross || 0),
          tare: Number(txData.tare || 0),
          other_deduction: Number(txData.other_deduction || 0),
          net: Number(txData.net || 0),
          remarks: txData.remarks || '',
          remarks_2: txData.remarks_2 || '',
          status: txData.status || 'COMPLETED',
          operator: txData.operator || 'Admin',
          date_time: txData.date_time || new Date().toLocaleString(),
          tare_datetime: txData.tare_datetime || new Date().toLocaleString(),
          image_base64: base64Image || txData.base64Image || null,
          image_name: `${recordUuid}.jpg`
        })
      }).catch(err => console.error('[API Client] Direct push to yard/other server failed:', err));
    } catch (_) {}
    return txData;
  },

  loadingSlips: async (options) => {
    if (window.electronAPI && window.electronAPI.getLoadingSlips) {
      return window.electronAPI.getLoadingSlips(options);
    }
    return [];
  },

  addLoadingSlip: async (txData, base64Image) => {
    if (window.electronAPI && window.electronAPI.addLoadingSlip) {
      return window.electronAPI.addLoadingSlip({ tx: txData, base64Image });
    }
    return txData;
  },

  firstWeighments: async (options) => {
    if (window.electronAPI && window.electronAPI.getFirstWeighments) {
      return window.electronAPI.getFirstWeighments(options);
    }
    return [];
  },

  addFirstWeighment: async (txData, base64Image) => {
    if (window.electronAPI && window.electronAPI.addFirstWeighment) {
      return window.electronAPI.addFirstWeighment({ tx: txData, base64Image });
    }
    return txData;
  },

  secondWeighments: async (options) => {
    if (window.electronAPI && window.electronAPI.getSecondWeighments) {
      return window.electronAPI.getSecondWeighments(options);
    }
    return [];
  },

  addSecondWeighment: async (txData, base64Image) => {
    if (window.electronAPI && window.electronAPI.addSecondWeighment) {
      return window.electronAPI.addSecondWeighment({ tx: txData, base64Image });
    }
    return txData;
  },

  getDebitors: async () => {
    if (window.electronAPI) {
      return window.electronAPI.getDebitors();
    }
    return [];
  },

  getMaterials: async () => {
    if (window.electronAPI) {
      return window.electronAPI.getMaterials();
    }
    return [];
  },

  getDestinations: async () => {
    if (window.electronAPI) {
      return window.electronAPI.getDestinations();
    }
    return [];
  },

  getTransporters: async () => {
    if (window.electronAPI) {
      return window.electronAPI.getTransporters();
    }
    return [];
  },

  getContractors: async () => {
    if (window.electronAPI) {
      return window.electronAPI.getContractors();
    }
    return [];
  },

  getContractorMaterials: async () => {
    if (window.electronAPI && window.electronAPI.getContractorMaterials) {
      return window.electronAPI.getContractorMaterials();
    }
    return [];
  },

  getSources: async () => {
    if (window.electronAPI && window.electronAPI.getSources) {
      return window.electronAPI.getSources();
    }
    return [];
  },

  syncMasterData: async () => {
    if (window.electronAPI) {
      return window.electronAPI.syncMasterData();
    }
    return { success: false, error: 'Desktop bridge not available' };
  },

  resetSyncStatus: async () => {
    if (window.electronAPI && window.electronAPI.resetSyncStatus) {
      return window.electronAPI.resetSyncStatus();
    }
    return true;
  },

  clearTable: async (tableName) => {
    if (window.electronAPI && window.electronAPI.clearTable) {
      const res = await window.electronAPI.clearTable(tableName);
      if (typeof res === 'boolean') {
        return { success: res, error: res ? undefined : 'Failed to clear table' };
      }
      return res;
    }
    return { success: true, message: `Cleared table ${tableName}` };
  },

  clearPreTare: async (purchaseDelete, salesDelete) => {
    if (window.electronAPI && window.electronAPI.clearPreTare) {
      const res = await window.electronAPI.clearPreTare({ purchaseDelete, salesDelete });
      if (typeof res === 'boolean') {
        return { success: res, error: res ? undefined : 'Failed to clear pre-tare' };
      }
      return res;
    }
    return { success: true, message: 'Cleared pre-tare' };
  },

  // ==================== Rice Mill API Client ====================
  rice: {
    getDcSequences: async () => {
      if (window.electronAPI?.rice?.getDcSequences) {
        return window.electronAPI.rice.getDcSequences();
      }
      return [];
    },
    setDcSequence: async (type, next, prefix) => {
      if (window.electronAPI?.rice?.setDcSequence) {
        return window.electronAPI.rice.setDcSequence(type, next, prefix);
      }
      return { success: false, message: 'Run inside the desktop app to change DC numbers' };
    },
    getNextPurchaseDc: async () => {
      if (window.electronAPI?.rice?.getNextPurchaseDc) {
        return window.electronAPI.rice.getNextPurchaseDc();
      }
      return '1';
    },
    savePurchase1st: async (data, images) => {
      if (window.electronAPI?.rice?.savePurchase1st) {
        return window.electronAPI.rice.savePurchase1st(data, images);
      }
      return { success: true, dc_num: data.dc_num || '1' };
    },
    getPendingPurchases: async (search) => {
      if (window.electronAPI?.rice?.getPendingPurchases) {
        return window.electronAPI.rice.getPendingPurchases(search);
      }
      return [];
    },
    completePurchase2nd: async (data, images) => {
      if (window.electronAPI?.rice?.completePurchase2nd) {
        return window.electronAPI.rice.completePurchase2nd(data, images);
      }
      return data;
    },
    getPurchaseByDc: async (dc_num, withImages = true) => {
      if (window.electronAPI?.rice?.getPurchaseByDc) {
        return window.electronAPI.rice.getPurchaseByDc(dc_num, withImages);
      }
      return null;
    },
    getPurchaseList: async (filters) => {
      if (window.electronAPI?.rice?.getPurchaseList) {
        return window.electronAPI.rice.getPurchaseList(filters);
      }
      return [];
    },

    // Sales
    getNextSalesDc: async () => {
      if (window.electronAPI?.rice?.getNextSalesDc) {
        return window.electronAPI.rice.getNextSalesDc();
      }
      return '1';
    },
    saveSales1st: async (data, images) => {
      if (window.electronAPI?.rice?.saveSales1st) {
        return window.electronAPI.rice.saveSales1st(data, images);
      }
      return { success: true, dc_num: data.dc_num || '1' };
    },
    getPendingSales: async (search) => {
      if (window.electronAPI?.rice?.getPendingSales) {
        return window.electronAPI.rice.getPendingSales(search);
      }
      return [];
    },
    completeSales2nd: async (data, images) => {
      if (window.electronAPI?.rice?.completeSales2nd) {
        return window.electronAPI.rice.completeSales2nd(data, images);
      }
      return data;
    },
    getSalesByDc: async (dc_num, withImages = true) => {
      if (window.electronAPI?.rice?.getSalesByDc) {
        return window.electronAPI.rice.getSalesByDc(dc_num, withImages);
      }
      return null;
    },
    getSalesList: async (filters) => {
      if (window.electronAPI?.rice?.getSalesList) {
        return window.electronAPI.rice.getSalesList(filters);
      }
      return [];
    },

    // Others
    getNextOthersDc: async () => {
      if (window.electronAPI?.rice?.getNextOthersDc) {
        return window.electronAPI.rice.getNextOthersDc();
      }
      return '1';
    },
    saveOtherWeighment: async (data, images) => {
      if (window.electronAPI?.rice?.saveOtherWeighment) {
        return window.electronAPI.rice.saveOtherWeighment(data, images);
      }
      return data;
    },
    getOtherByDc: async (dc_num, withImages = true) => {
      if (window.electronAPI?.rice?.getOtherByDc) {
        return window.electronAPI.rice.getOtherByDc(dc_num, withImages);
      }
      return null;
    },
    getOtherList: async (filters) => {
      if (window.electronAPI?.rice?.getOtherList) {
        return window.electronAPI.rice.getOtherList(filters);
      }
      return [];
    },

    // Admin report edits
    updateReportRecord: async (type, id, data) => {
      if (window.electronAPI?.rice?.updateReportRecord) {
        return window.electronAPI.rice.updateReportRecord(type, id, data);
      }
      return { success: false, message: 'Editing is only available in the desktop app' };
    },

    // Production
    getNextProductionDc: async () => {
      if (window.electronAPI?.rice?.getNextProductionDc) {
        return window.electronAPI.rice.getNextProductionDc();
      }
      return 'DC-1';
    },
    saveProduction1st: async (data, images) => {
      if (window.electronAPI?.rice?.saveProduction1st) {
        return window.electronAPI.rice.saveProduction1st(data, images);
      }
      return { success: true, dc_num: data.dc_num || '1' };
    },
    getPendingProductions: async () => {
      if (window.electronAPI?.rice?.getPendingProductions) {
        return window.electronAPI.rice.getPendingProductions();
      }
      return [];
    },
    completeProduction2nd: async (data, images) => {
      if (window.electronAPI?.rice?.completeProduction2nd) {
        return window.electronAPI.rice.completeProduction2nd(data, images);
      }
      return data;
    },
    getProductionByDc: async (dc_num, withImages = true) => {
      if (window.electronAPI?.rice?.getProductionByDc) {
        return window.electronAPI.rice.getProductionByDc(dc_num, withImages);
      }
      return null;
    },
    getProductionList: async (filters) => {
      if (window.electronAPI?.rice?.getProductionList) {
        return window.electronAPI.rice.getProductionList(filters);
      }
      return [];
    },

    // Masters
    getMasters: async (category) => {
      if (window.electronAPI?.rice?.getMasters) {
        return window.electronAPI.rice.getMasters(category);
      }
      return [];
    },
    addMasterItem: async (item) => {
      if (window.electronAPI?.rice?.addMasterItem) {
        return window.electronAPI.rice.addMasterItem(item);
      }
      return { success: true };
    },
    updateMasterItem: async (id, item) => {
      if (window.electronAPI?.rice?.updateMasterItem) {
        return window.electronAPI.rice.updateMasterItem(id, item);
      }
      return { success: true };
    },
    deleteMasterItem: async (id) => {
      if (window.electronAPI?.rice?.deleteMasterItem) {
        return window.electronAPI.rice.deleteMasterItem(id);
      }
      return { success: true };
    },

    // Settings
    getRiceSettings: async () => {
      if (window.electronAPI?.rice?.getRiceSettings) {
        return window.electronAPI.rice.getRiceSettings();
      }
      return {};
    },
    saveRiceSetting: async (key, value) => {
      if (window.electronAPI?.rice?.saveRiceSetting) {
        return window.electronAPI.rice.saveRiceSetting(key, value);
      }
      return { success: true };
    },
    saveRiceSettingsBulk: async (settingsObj) => {
      if (window.electronAPI?.rice?.saveRiceSettingsBulk) {
        return window.electronAPI.rice.saveRiceSettingsBulk(settingsObj);
      }
      return { success: true };
    },

    // Stats
    getStats: async () => {
      if (window.electronAPI?.rice?.getStats) {
        return window.electronAPI.rice.getStats();
      }
      return {
        pendingPaddyTrucks: 0,
        pendingRiceTrucks: 0,
        totalPaddyInwardKg: 0,
        totalPaddyBags: 0,
        totalRiceOutwardKg: 0,
        totalRiceBags: 0,
        totalOthersWeighments: 0,
        totalOthersCharges: 0
      };
    },

    // Sync Status
    getSyncStatus: async () => {
      if (window.electronAPI?.rice?.getSyncStatus) {
        return window.electronAPI.rice.getSyncStatus();
      }
      return { pending: 0, completed: 0, failed: 0 };
    }
  },

  // Document Scanner API (Samsung SCX-3401 / WIA / TWAIN)
  scanner: {
    listDevices: async () => {
      if (window.electronAPI?.scanner?.listDevices) {
        return window.electronAPI.scanner.listDevices();
      }
      return { success: true, devices: [{ id: 'mock-01', name: 'Samsung SCX-3401 (Simulated)', type: 'WIA' }] };
    },
    scanPage: async (options) => {
      if (window.electronAPI?.scanner?.scanPage) {
        return window.electronAPI.scanner.scanPage(options);
      }
      return {
        success: true,
        isMock: true,
        filePath: 'mock_doc.jpg',
        fileName: 'mock_doc.jpg',
        fileSize: 102400,
        mimeType: 'image/jpeg',
        previewBase64: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAAMAAwBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='
      };
    },
    saveDocument: async (docData) => {
      if (window.electronAPI?.scanner?.saveDocument) {
        return window.electronAPI.scanner.saveDocument(docData);
      }
      return { success: true, document: { id: Date.now(), ...docData } };
    },
    getDocuments: async (txType, dcNo) => {
      if (window.electronAPI?.scanner?.getDocuments) {
        return window.electronAPI.scanner.getDocuments({ txType, dcNo });
      }
      return { success: true, documents: [] };
    },
    openDocument: async (filePath) => {
      if (window.electronAPI?.scanner?.openDocument) {
        return window.electronAPI.scanner.openDocument(filePath);
      }
      return { success: true };
    },
    readDocumentData: async (filePath) => {
      if (window.electronAPI?.scanner?.readDocumentData) {
        return window.electronAPI.scanner.readDocumentData(filePath);
      }
      return { success: false };
    },
    deleteDocument: async (id) => {
      if (window.electronAPI?.scanner?.deleteDocument) {
        return window.electronAPI.scanner.deleteDocument(id);
      }
      return { success: true };
    }
  }
};
