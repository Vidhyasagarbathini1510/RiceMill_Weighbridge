'use strict';

const { ipcMain, shell } = require('electron');
const scannerService = require('../services/scannerService');
const db = require('../database/db');

/**
 * scannerHandlers.js
 * ----------------------------------------------------------------------------
 * Registers IPC handlers for document scanner operations:
 * - Detecting physical scanners (Samsung SCX-3401 / WIA)
 * - Initiating flatbed scan and converting to image/document
 * - Saving / linking scanned documents to Purchase/Sales/Others DC transactions
 * - Fetching attached documents
 * - Opening documents in native Windows viewer
 * - Deleting documents
 * ----------------------------------------------------------------------------
 */
function registerScannerHandlers() {
  // 1. List connected scanners
  ipcMain.handle('scanner:list-devices', async () => {
    try {
      const devices = await scannerService.listScanners();
      return { success: true, devices };
    } catch (e) {
      console.error('[IPC Scanner] Error listing scanners:', e);
      return { success: false, error: e.message, devices: [] };
    }
  });

  // 2. Scan a page from physical scanner
  ipcMain.handle('scanner:scan-page', async (_event, payload) => {
    try {
      const result = await scannerService.scanPage(payload || {});
      return result;
    } catch (e) {
      console.error('[IPC Scanner] Error during scan:', e);
      return { success: false, error: e.message };
    }
  });

  // 3. Save / Link scanned document in SQLite
  ipcMain.handle('scanner:save-document', async (_event, payload) => {
    try {
      if (!payload || !payload.transaction_type || !payload.dc_no || !payload.file_path) {
        return { success: false, error: 'Missing required document fields (transaction_type, dc_no, file_path)' };
      }
      const savedDoc = db.saveTransactionDocument(payload);
      return { success: true, document: savedDoc };
    } catch (e) {
      console.error('[IPC Scanner] Error saving document metadata:', e);
      return { success: false, error: e.message };
    }
  });

  // 4. Get all documents attached to a specific DC
  ipcMain.handle('scanner:get-documents', async (_event, payload) => {
    try {
      const txType = payload?.txType || payload?.transaction_type || 'PURCHASE';
      const dcNo = String(payload?.dcNo || payload?.dc_no || '');
      const docs = db.getDocumentsByDc(txType, dcNo);
      return { success: true, documents: docs };
    } catch (e) {
      console.error('[IPC Scanner] Error fetching documents:', e);
      return { success: false, error: e.message, documents: [] };
    }
  });

  // 5. Open document in native Windows default viewer or shell
  ipcMain.handle('scanner:open-document', async (_event, payload) => {
    try {
      const filePath = payload?.filePath || payload?.file_path;
      if (!filePath) return { success: false, error: 'No file path provided' };
      await shell.openPath(filePath);
      return { success: true };
    } catch (e) {
      console.error('[IPC Scanner] Error opening file with shell:', e);
      return { success: false, error: e.message };
    }
  });

  // 6. Read document Base64 for in-app preview
  ipcMain.handle('scanner:read-document-data', async (_event, payload) => {
    try {
      const filePath = payload?.filePath || payload?.file_path;
      const base64 = scannerService.readDocumentAsBase64(filePath);
      return { success: !!base64, dataUrl: base64 };
    } catch (e) {
      console.error('[IPC Scanner] Error reading document data:', e);
      return { success: false, error: e.message };
    }
  });

  // 7. Delete document from disk and database
  ipcMain.handle('scanner:delete-document', async (_event, payload) => {
    try {
      const id = payload?.id;
      if (!id) return { success: false, error: 'Document ID is required' };
      const res = db.deleteTransactionDocument(id);
      return res;
    } catch (e) {
      console.error('[IPC Scanner] Error deleting document:', e);
      return { success: false, error: e.message };
    }
  });
}

module.exports = { registerScannerHandlers };
