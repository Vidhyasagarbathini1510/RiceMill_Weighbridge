'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const urlModule = require('url');
const { app } = require('electron');
const db = require('../database/db');

// A record the server answered with an error (HTTP 5xx, e.g. a missing database migration) is tried
// again after this wait instead of every few seconds, and the records behind it carry on uploading.
const SERVER_ERROR_WAIT_MS = 60 * 1000;
const retryAfter = new Map(); // queue item id -> time it may be tried again

let syncInterval = null;
let masterSyncInterval = null;
let editsSyncInterval = null;
let isSyncing = false;
let isMasterSyncing = false;
let isEditsSyncing = false;

// Default sync endpoints for Rice Mill. Can be overridden in settings (saved in SQLite).
const DEFAULT_PURCHASE_SYNC_URL = 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=purchase';
const DEFAULT_SALES_SYNC_URL = 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=sales';
const DEFAULT_OTHER_SYNC_URL = 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=other';
const DEFAULT_PRODUCTION_SYNC_URL = 'https://crusher.norissolutions.com/backend/api/ricemill-weighments.php?type=production';

// Legacy fallback aliases
const DEFAULT_SYNC_URL = DEFAULT_PURCHASE_SYNC_URL;
const DEFAULT_BOULDER_SYNC_URL = DEFAULT_PURCHASE_SYNC_URL;
const DEFAULT_YARD_SYNC_URL = DEFAULT_OTHER_SYNC_URL;

function injectCompanyId(urlStr, companyId) {
  if (!urlStr || typeof urlStr !== 'string') return urlStr;
  try {
    if (urlStr.includes('company_id=')) {
      return urlStr.replace(/company_id=[^&]+/, `company_id=${encodeURIComponent(companyId)}`);
    } else {
      return urlStr + (urlStr.includes('?') ? '&' : '?') + `company_id=${encodeURIComponent(companyId)}`;
    }
  } catch (_) {
    return urlStr;
  }
}

function startSyncService(intervalMs = 3000) {
  console.log('[Sync Service] Starting sync service (polling every', intervalMs, 'ms)...');
  
  if (syncInterval) clearInterval(syncInterval);
  if (masterSyncInterval) clearInterval(masterSyncInterval);
  if (editsSyncInterval) clearInterval(editsSyncInterval);
  
  // Records that were rejected only by the old 4-character vehicle rule get one fresh attempt.
  try { if (db.requeueVehicleRejected) db.requeueVehicleRejected(); } catch (e) { console.error('[Sync Service] requeue failed:', e.message); }
  try { if (db.resendPurchaseImagesOnce) db.resendPurchaseImagesOnce(); } catch (e) { console.error('[Sync Service] picture resend failed:', e.message); }

  syncInterval = setInterval(() => {
    runSyncCycle();
  }, intervalMs);

  // Poll master data automatically every 2 seconds (2000 ms) for near-instant updates
  masterSyncInterval = setInterval(() => {
    syncMasterData();
  }, 2000);

  // Poll pending server edits (boulders and sales) every 5 seconds (5000 ms)
  editsSyncInterval = setInterval(() => {
    syncServerEdits();
  }, 5000);

  // Run immediately on start
  setTimeout(runSyncCycle, 1000);
  setTimeout(syncMasterData, 1000);
  setTimeout(syncServerEdits, 2000);
}

function stopSyncService() {
  if (syncInterval) {
    clearInterval(syncInterval);
    syncInterval = null;
  }
  if (masterSyncInterval) {
    clearInterval(masterSyncInterval);
    masterSyncInterval = null;
  }
  if (editsSyncInterval) {
    clearInterval(editsSyncInterval);
    editsSyncInterval = null;
  }
  console.log('[Sync Service] Stopped sync service.');
}

async function runSyncCycle() {
  if (isSyncing) return;
  isSyncing = true;

  try {
    // Populate sync queue for any unsynced table rows before starting batch pass
    if (db.populateInitialSyncQueue) {
      db.populateInitialSyncQueue();
    }

    const settings = db.getSettings ? db.getSettings() : {};
    const companyId = settings.company_id || settings.companyId || '987654321000000';

    // Helper to sanitize old crusher endpoints stored in database
    const sanitizeUrl = (url, fallback, oldMarker) => {
      if (!url || typeof url !== 'string' || url.trim() === '' || (oldMarker && url.includes(oldMarker))) {
        return fallback;
      }
      return url;
    };

    const rawPurchaseUrl = sanitizeUrl(settings.purchase_sync_url || settings.boulder_sync_url, DEFAULT_PURCHASE_SYNC_URL, 'weighbridge/boulders');
    const rawSalesUrl = sanitizeUrl(settings.sales_sync_url, DEFAULT_SALES_SYNC_URL, 'weighbridge/sales');
    const rawOtherUrl = sanitizeUrl(settings.other_sync_url || settings.yard_sync_url, DEFAULT_OTHER_SYNC_URL, 'weighbridge/yard');

    const purchaseSyncUrl = injectCompanyId(rawPurchaseUrl, companyId);
    const salesSyncUrl = injectCompanyId(rawSalesUrl, companyId);
    const otherSyncUrl = injectCompanyId(rawOtherUrl, companyId);
    const productionSyncUrl = injectCompanyId(sanitizeUrl(settings.production_sync_url, DEFAULT_PRODUCTION_SYNC_URL), companyId);

    // 1. Fetch PENDING/FAILED items from sync_queue (Strict FIFO order)
    const queueItems = db.getPendingSyncQueue ? db.getPendingSyncQueue(30) : [];

    // Items waiting out a server error are skipped until their wait is over
    const readyItems = queueItems.filter(i => (retryAfter.get(i.id) || 0) <= Date.now());

    if (readyItems.length === 0) {
      isSyncing = false;
      return;
    }

    console.log(`[Sync Service] Found ${readyItems.length} pending items in sync_queue. Checking connectivity...`);

    // 2. Test connectivity to primary sync server
    const online = await checkOnline(purchaseSyncUrl);
    if (!online) {
      console.log('[Sync Service] Server offline. Skipping sync cycle.');
      isSyncing = false;
      return;
    }

    console.log(`[Sync Service] Server reachable. Uploading batch of ${queueItems.length} records in FIFO order...`);

    // 3. Process batch sequentially
    for (const item of readyItems) {
      const record = db.getRecordByUuid ? db.getRecordByUuid(item.table_name, item.record_uuid) : null;

      if (!record) {
        if (db.updateSyncQueueStatus) db.updateSyncQueueStatus(item.id, 'COMPLETED');
        continue;
      }

      // Purchase / sales / production wait for the 2nd weighment before going to the server.
      // (Drops anything queued earlier; completing the 2nd weighment queues it again.)
      if (['purchase_weighments', 'sales_weighments', 'production_weighments'].includes(item.table_name) && record.status === '1ST_PENDING') {
        if (db.updateSyncQueueStatus) db.updateSyncQueueStatus(item.id, 'COMPLETED');
        continue;
      }

      record._source = item.table_name;

      // Select specific target endpoint per record type / table
      let targetSyncUrl = salesSyncUrl;
      if (item.table_name === 'purchase_weighments' || item.table_name === 'boulders') {
        targetSyncUrl = purchaseSyncUrl;
      } else if (item.table_name === 'sales_weighments' || item.table_name === 'sales_units' || item.table_name === 'sales_weighment_units') {
        targetSyncUrl = salesSyncUrl;
      } else if (item.table_name === 'other_weighments' || item.table_name === 'yard' || item.table_name === 'yard_weighments') {
        targetSyncUrl = otherSyncUrl;
      } else if (item.table_name === 'production_weighments') {
        targetSyncUrl = productionSyncUrl;
      } else {
        targetSyncUrl = salesSyncUrl;
      }

      try {
        const serverReply = await uploadRecord(targetSyncUrl, record);

        // Update queue item status to COMPLETED
        retryAfter.delete(item.id);
        if (db.updateSyncQueueStatus) db.updateSyncQueueStatus(item.id, 'COMPLETED');

        // Update business table sync_status = 1
        if (item.table_name === 'purchase_weighments' && db.markPurchaseSynced) {
          db.markPurchaseSynced(item.record_uuid);
        } else if (item.table_name === 'sales_weighments' && db.markSalesSynced) {
          db.markSalesSynced(item.record_uuid);
        } else if (item.table_name === 'other_weighments' && db.markOtherSynced) {
          db.markOtherSynced(item.record_uuid);
        } else if (item.table_name === 'production_weighments' && db.markProductionSynced) {
          db.markProductionSynced(item.record_uuid);
        } else if (item.table_name === 'boulders' && db.markBoulderSynced) {
          db.markBoulderSynced(item.record_uuid);
        } else if ((item.table_name === 'sales_units' || item.table_name === 'sales_weighment_units') && db.markSalesWeighmentUnitsSynced) {
          db.markSalesWeighmentUnitsSynced(item.record_uuid);
        } else if ((item.table_name === 'yard' || item.table_name === 'yard_weighments') && db.markYardWeighmentSynced) {
          db.markYardWeighmentSynced(item.record_uuid);
        } else if (item.table_name === 'loading_slips' && db.markLoadingSlipSynced) {
          db.markLoadingSlipSynced(item.record_uuid);
        } else if (item.table_name === 'first_weighment' && db.markFirstWeighmentSynced) {
          db.markFirstWeighmentSynced(item.record_uuid);
        } else if (item.table_name === 'second_weighment' && db.markSecondWeighmentSynced) {
          db.markSecondWeighmentSynced(item.record_uuid);
        } else if (db.markTransactionSynced) {
          db.markTransactionSynced(item.record_uuid);
        }

        console.log(`[Sync Service] Synced ${item.table_name} [${item.record_uuid}] (Queue #${item.id}) to ${targetSyncUrl}`);
      } catch (err) {
        console.error(`[Sync Service] Upload failed for queue item #${item.id} (${item.table_name} -> ${targetSyncUrl}):`, err.message);
        
        // Error Classification:
        const isRecordError = err.isRecordError === true ||
          err.statusCode === 400 ||
          err.statusCode === 422 ||
          (err.message && err.message.includes('Server API rejected record'));

        const isServerSideError = err.isServerError === true || (err.statusCode >= 500 && err.statusCode < 600);

        if (isRecordError) {
          if (db.updateSyncQueueStatus) db.updateSyncQueueStatus(item.id, 'REJECTED', err.message);
          continue;
        } else if (isServerSideError) {
          // The server is up but cannot take this record yet. Keep it (it is not the record's fault),
          // wait a minute, and let the other records go through meanwhile.
          retryAfter.set(item.id, Date.now() + SERVER_ERROR_WAIT_MS);
          if (db.updateSyncQueueStatus) db.updateSyncQueueStatus(item.id, 'FAILED', err.message);
          console.log(`[Sync Service] Queue item #${item.id} will be tried again in ${SERVER_ERROR_WAIT_MS / 1000}s.`);
          continue;
        } else {
          const nextRetry = Number(item.retry_count || 0) + 1;
          if (nextRetry >= 20) {
            if (db.updateSyncQueueStatus) db.updateSyncQueueStatus(item.id, 'REJECTED', `Max retries (20) exceeded: ${err.message}`);
          } else {
            if (db.updateSyncQueueStatus) db.updateSyncQueueStatus(item.id, 'FAILED', err.message);
          }
          break;
        }
      }
    }

    // 4. Throttle pause (200ms) between batches to keep CPU and disk I/O low
    await new Promise(r => setTimeout(r, 200));

    // If queue still has pending items, trigger next batch pass
    const remaining = (db.getPendingSyncQueue ? db.getPendingSyncQueue(30) : [])
      .filter(i => (retryAfter.get(i.id) || 0) <= Date.now());
    if (remaining.length > 0) {
      setTimeout(runSyncCycle, 300);
    }
  } catch (err) {
    console.error('[Sync Service] Error in sync cycle:', err);
  } finally {
    isSyncing = false;
  }
}

// Check if endpoint is reachable via a quick request
function checkOnline(targetUrl) {
  return new Promise((resolve) => {
    try {
      if (!targetUrl || typeof targetUrl !== 'string') {
        return resolve(false);
      }
      const parsedUrl = urlModule.parse(targetUrl);
      const protocol = parsedUrl.protocol === 'https:' ? https : http;

      const options = {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
        path: parsedUrl.path,
        method: 'GET',
        timeout: 4000,
        rejectUnauthorized: false
      };

      const req = protocol.request(options, (res) => {
        res.resume(); // Consume data stream so socket closes cleanly
        resolve(true);
      });

      req.on('error', () => {
        resolve(false);
      });

      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });

      req.end();
    } catch (_) {
      resolve(false);
    }
  });
}

// Upload a single transaction (and its snapshot image if available)
function uploadRecord(syncUrl, record) {
  return new Promise((resolve, reject) => {
    try {
      const settings = db.getSettings ? db.getSettings() : {};
      const companyId = (settings && (settings.company_id || settings.companyId)) || '987654321000000';
      const finalUrl = injectCompanyId(syncUrl, companyId);
      const parsedUrl = urlModule.parse(finalUrl);
      const protocol = parsedUrl.protocol === 'https:' ? https : http;

      const resolvePath = (p) => {
        if (!p || typeof p !== 'string' || p.trim() === '') return null;
        if (fs.existsSync(p)) return p;
        try {
          const userDataPath = (app && typeof app.getPath === 'function') ? app.getPath('userData') : process.cwd();
          const filename = path.basename(p);
          const p1 = path.join(userDataPath, 'ricemill_images', filename);
          if (fs.existsSync(p1)) return p1;
          const p2 = path.join(userDataPath, 'weighbridge_images', filename);
          if (fs.existsSync(p2)) return p2;
        } catch (_) {}
        return null;
      };

      // Resolve Image 1
      const rawImg1 = record.image_path_1 || record.image_path;
      const resolvedImagePath = resolvePath(rawImg1);
      let base64Image = null;
      if (resolvedImagePath) {
        try {
          base64Image = fs.readFileSync(resolvedImagePath).toString('base64');
        } catch (err) {
          console.error('[Sync Service] Could not read image file 1:', resolvedImagePath, err);
        }
      }
      if (!base64Image && typeof record.image_base64 === 'string' && record.image_base64.trim() !== '') {
        base64Image = record.image_base64;
      }

      // Resolve Image 2
      const rawImg2 = record.image_path_2;
      const resolvedImagePath2 = resolvePath(rawImg2);
      let base64Image2 = null;
      if (resolvedImagePath2) {
        try {
          base64Image2 = fs.readFileSync(resolvedImagePath2).toString('base64');
        } catch (err) {
          console.error('[Sync Service] Could not read image file 2:', resolvedImagePath2, err);
        }
      }
      if (!base64Image2 && typeof record.image_base64_2 === 'string' && record.image_base64_2.trim() !== '') {
        base64Image2 = record.image_base64_2;
      }

      // Resolve and load Scanned Document Image
      let resolvedScanDocPath = null;
      if (typeof record.scan_doc_path === 'string' && record.scan_doc_path.trim() !== '') {
        if (fs.existsSync(record.scan_doc_path)) {
          resolvedScanDocPath = record.scan_doc_path;
        }
      }
      let base64ScanDoc = null;
      if (resolvedScanDocPath) {
        try {
          const fileData = fs.readFileSync(resolvedScanDocPath);
          base64ScanDoc = fileData.toString('base64');
        } catch (err) {
          console.error('[Sync Service] Could not read scanned doc file:', resolvedScanDocPath, err);
        }
      }

      const compressBase64To25KB = (base64Str) => {
        if (!base64Str || typeof base64Str !== 'string' || base64Str.trim() === '') return '';
        try {
          const { nativeImage } = require('electron');
          const clean = base64Str.replace(/^data:image\/\w+;base64,/, '');
          const buf = Buffer.from(clean, 'base64');
          const img = nativeImage.createFromBuffer(buf);
          if (!img.isEmpty()) {
            const size = img.getSize();
            let targetImg = img;
            if (size.width > 640) {
              const scale = 640 / size.width;
              targetImg = img.resize({
                width: 640,
                height: Math.round(size.height * scale),
                quality: 'better'
              });
            }
            return targetImg.toJPEG(60).toString('base64');
          }
        } catch (_) {}
        return base64Str.replace(/^data:image\/\w+;base64,/, '');
      };

      let rawBase64 = compressBase64To25KB(base64Image);
      let formattedBase64 = rawBase64 ? `data:image/jpeg;base64,${rawBase64}` : null;

      let rawBase64_2 = compressBase64To25KB(base64Image2);
      let formattedBase64_2 = rawBase64_2 ? `data:image/jpeg;base64,${rawBase64_2}` : null;

      let rawScanDoc = compressBase64To25KB(base64ScanDoc);
      let formattedScanDoc = rawScanDoc ? `data:image/jpeg;base64,${rawScanDoc}` : null;

      // Images 3 and 4 (the 2nd weighment's cameras) for purchase, sales and others
      const loadSlotImage = (rawPath) => {
        const resolved = resolvePath(rawPath);
        if (!resolved) return null;
        try {
          const b64 = compressBase64To25KB(fs.readFileSync(resolved).toString('base64'));
          return b64 ? `data:image/jpeg;base64,${b64}` : null;
        } catch (err) {
          console.error('[Sync Service] Could not read image file:', resolved, err);
          return null;
        }
      };

      const recordUuid = record.uuid || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'uuid-' + Date.now() + '-' + Math.floor(Math.random() * 1000000));

      // No local vehicle-number validation: the server decides what it accepts.
      const vehicleNo = (record.vehicle_no || record.vehicle || '').trim().toUpperCase();

      const validMat = (record.material || record.product || '').trim();

      // Format date/time helper for dd-mm-yyyy HH:mm:ss (24h)
      const formatTo24Hr = (dtStr) => {
        if (!dtStr || typeof dtStr !== 'string') return '';
        const str = dtStr.trim();

        // Check if the string has standard locale-formatted features (like a comma, AM/PM, or ISO 'T'/'Z').
        // If it does, standard Date parsing is extremely reliable and handles AM/PM and 12/24 hour conversion.
        const hasAmPm = /[ap]\.?m\.?/i.test(str);
        const hasComma = str.includes(',');
        const isIso = str.includes('T') || str.includes('Z');

        if (hasComma || hasAmPm || isIso) {
          const d = new Date(str);
          if (!isNaN(d.getTime())) {
            const day = String(d.getDate()).padStart(2, '0');
            const month = String(d.getMonth() + 1).padStart(2, '0');
            const year = d.getFullYear();
            const hours = String(d.getHours()).padStart(2, '0');
            const mins = String(d.getMinutes()).padStart(2, '0');
            const secs = String(d.getSeconds()).padStart(2, '0');
            return `${day}-${month}-${year} ${hours}:${mins}:${secs}`;
          }
        }

        // Clean commas and collapse extra whitespaces
        const cleanStr = str.replace(/,/g, '').replace(/\s+/g, ' ');
        // Regex pattern to capture: DD/MM/YYYY or DD-MM-YYYY (or M/D/YYYY)
        // plus optional space and HH:MM:SS or HH:MM plus optional AM/PM
        const dmyMatch = cleanStr.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?(?:\s*([ap]\.?m\.?))?)?/i);
        if (dmyMatch) {
          let dayVal = parseInt(dmyMatch[1], 10);
          let monthVal = parseInt(dmyMatch[2], 10);
          const year = dmyMatch[3];
          let hoursVal = parseInt(dmyMatch[4] || '0', 10);
          const mins = String(dmyMatch[5] || '00').padStart(2, '0');
          const secs = String(dmyMatch[6] || '00').padStart(2, '0');
          const ampm = dmyMatch[7];

          if (ampm) {
            const isPm = ampm.toLowerCase().startsWith('p');
            if (isPm && hoursVal < 12) hoursVal += 12;
            if (!isPm && hoursVal === 12) hoursVal = 0;
          }

          // If month is greater than 12, it's likely MM/DD/YYYY format, swap them
          if (monthVal > 12 && dayVal <= 12) {
            const temp = dayVal;
            dayVal = monthVal;
            monthVal = temp;
          }

          const day = String(dayVal).padStart(2, '0');
          const month = String(monthVal).padStart(2, '0');
          const hours = String(hoursVal).padStart(2, '0');
          return `${day}-${month}-${year} ${hours}:${mins}:${secs}`;
        }

        const d = new Date(str);
        if (isNaN(d.getTime())) return str;
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const year = d.getFullYear();
        const hours = String(d.getHours()).padStart(2, '0');
        const mins = String(d.getMinutes()).padStart(2, '0');
        const secs = String(d.getSeconds()).padStart(2, '0');
        return `${day}-${month}-${year} ${hours}:${mins}:${secs}`;
      };

      // Helper to convert DD-MM-YYYY HH:mm:ss to YYYY-MM-DD HH:mm:ss for SQL DATETIME columns
      const toSqlDateTime = (ddMMyyyyStr) => {
        if (!ddMMyyyyStr) return '';
        const match = ddMMyyyyStr.match(/^(\d{2})\-(\d{2})\-(\d{4})\s+(.+)$/);
        if (match) {
          return `${match[3]}-${match[2]}-${match[1]} ${match[4]}`;
        }
        return ddMMyyyyStr;
      };

      const formattedDateTime = formatTo24Hr(record.date_time) || formatTo24Hr(new Date().toISOString());
      const rawTareDate = (record.tare_date || record.tareDate || '').trim();
      const rawTareTime = (record.tare_time || record.tareTime || '').trim();
      const rawTareDateTime = rawTareDate ? (rawTareDate + (rawTareTime ? ' ' + rawTareTime : '')) : '';
      
      const formattedTareDateTimeStr = formatTo24Hr(rawTareDateTime) || formattedDateTime;
      const formattedTareDateTime = toSqlDateTime(formattedTareDateTimeStr);

      let payloadObj = null;

      const isPurchase = record._source === 'purchase_weighments' || record._source === 'boulders' || (syncUrl && (syncUrl.includes('ricemill-purchase-weighment') || syncUrl.includes('type=purchase')));
      const isSales = record._source === 'sales_weighments' || record._source === 'sales_units' || record._source === 'sales_weighment_units' || (syncUrl && syncUrl.includes('type=sales'));
      const isOther = record._source === 'other_weighments' || record._source === 'yard' || record._source === 'yard_weighments' || (syncUrl && syncUrl.includes('type=other'));

      const isProduction = record._source === 'production_weighments' || (syncUrl && syncUrl.includes('type=production'));

      if (isProduction) {
        // Production images must be at least ~30 KB: step width/quality up until the
        // JPEG reaches that size (or the source cannot get any bigger).
        const MIN_BYTES = 30 * 1024;
        const encodeMin30KB = (base64Str) => {
          if (!base64Str || typeof base64Str !== 'string' || base64Str.trim() === '') return null;
          try {
            const { nativeImage } = require('electron');
            const clean = base64Str.replace(/^data:image\/\w+;base64,/, '');
            const img = nativeImage.createFromBuffer(Buffer.from(clean, 'base64'));
            if (img.isEmpty()) return `data:image/jpeg;base64,${clean}`;
            const size = img.getSize();
            let best = null;
            for (const width of [800, 1024, 1280, 1600]) {
              const target = size.width > width
                ? img.resize({ width, height: Math.round(size.height * width / size.width), quality: 'better' })
                : img;
              for (const q of [75, 85, 92]) {
                best = target.toJPEG(q);
                if (best.length >= MIN_BYTES) return `data:image/jpeg;base64,${best.toString('base64')}`;
              }
              if (target === img) break; // already full size, cannot grow further
            }
            return best ? `data:image/jpeg;base64,${best.toString('base64')}` : null;
          } catch (_) {
            return `data:image/jpeg;base64,${base64Str.replace(/^data:image\/\w+;base64,/, '')}`;
          }
        };
        const loadExtraImage = (rawPath) => {
          const resolved = resolvePath(rawPath);
          if (!resolved) return null;
          try {
            return encodeMin30KB(fs.readFileSync(resolved).toString('base64'));
          } catch (err) {
            console.error('[Sync Service] Could not read production image:', resolved, err);
            return null;
          }
        };
        const prodImg1 = encodeMin30KB(base64Image);
        const prodImg2 = encodeMin30KB(base64Image2);
        const formattedBase64_3 = loadExtraImage(record.image_path_3);
        const formattedBase64_4 = loadExtraImage(record.image_path_4);
        const num = (v) => Math.round((Number(v) || 0) * 100) / 100;

        payloadObj = {
          companyId: String(companyId),
          uuid: recordUuid,
          id: record.id !== undefined && record.id !== null ? Number(record.id) : 1,
          dc_num: String(record.dc_num || record.id || ''),
          vehicle_no: vehicleNo,
          material: String(record.material || ''),
          from_location: String(record.from_location || ''),
          to_location: String(record.to_location || ''),
          bags: Math.trunc(Number(record.bags) || 0),
          first_weight: num(record.first_weight),
          gross: num(record.gross),
          tare: num(record.tare),
          other_deduction: num(record.other_deduction),
          net: num(record.net),
          final_weight: num(record.net),
          nett_weight: Math.max(0, num(record.gross) - num(record.tare)),
          remarks: String(record.remarks || ''),
          remarks_2: String(record.remarks_2 || ''),
          status: record.status === 'COMPLETED' ? 'COMPLETED' : '1ST_PENDING',
          operator: String(record.operator || 'Admin'),
          date_time_1: formatTo24Hr(record.date_time_1),
          date_time_2: formatTo24Hr(record.date_time_2),
          // Omitted images leave the server copy unchanged
          image_base64: prodImg1,
          image_name: prodImg1 ? `${recordUuid}.jpg` : null,
          image_base64_2: prodImg2,
          image_name_2: prodImg2 ? `${recordUuid}_2.jpg` : null,
          image_base64_1: prodImg1,
          image_name_1: prodImg1 ? `${recordUuid}.jpg` : null,
          image_base64_3: formattedBase64_3,
          image_name_3: formattedBase64_3 ? `${recordUuid}_3.jpg` : null,
          image_base64_4: formattedBase64_4,
          image_name_4: formattedBase64_4 ? `${recordUuid}_4.jpg` : null
        };
      } else if (isPurchase) {
        // Purchase carries 4 camera images: 1-2 from the 1st weighment, 3-4 from the 2nd weighment
        const purchaseImg3 = loadSlotImage(record.image_path_3);
        const purchaseImg4 = loadSlotImage(record.image_path_4);
        const grossVal = record.gross !== undefined && record.gross !== null ? Number(record.gross) : Number(record.grossVal || 0);
        const tareVal = record.tare !== undefined && record.tare !== null ? Number(record.tare) : Number(record.tareVal || 0);
        const netVal = record.net !== undefined && record.net !== null ? Number(record.net) : (grossVal > 0 && tareVal > 0 ? Math.max(0, grossVal - tareVal - Number(record.other_deduction || 0)) : 0);
        const oldBags = Number(record.old_bags || 0);
        const newBags = Number(record.new_bags || 0);
        const totalBags = Number(record.bags || (oldBags + newBags) || 0);
        const dcVal = record.dc_num || record.dcNum || record.token || String(record.id || '');

        payloadObj = {
          companyId: String(companyId),
          uuid: recordUuid,
          id: record.id !== undefined && record.id !== null ? Number(record.id) : 1,
          dc_num: String(dcVal),
          token: String(dcVal),
          vehicle_no: vehicleNo,
          phone: String(record.phone || ''),
          center: String(record.center || 'Private'),
          supplier: String(record.supplier || record.party || ''),
          village: String(record.village || ''),
          truck_sheet: String(record.truck_sheet || ''),
          material: validMat || 'RAW PADDY',
          product: validMat || 'RAW PADDY',
          contractor_material: validMat || 'RAW PADDY',
          godown: String(record.godown || ''),
          hamali_name: String(record.hamali_name || ''),
          old_bags: oldBags,
          new_bags: newBags,
          bags: totalBags,
          gross: grossVal,
          tare: tareVal,
          net: netVal,
          final_weight: netVal,
          nett_weight: Math.max(0, grossVal - tareVal),
          other_deduction: Number(record.other_deduction || 0),          moisture: Number(record.moisture || 0),
          yield: Number(record.yield || 0),
          unloading: Number(record.unloading || 0),
          hamali: Number(record.hamali || 0),
          status: String(record.status || 'COMPLETED'),
          remarks: String(record.remarks || ''),
          remarks_2: String(record.remarks_2 || ''),
          operator: String(record.operator || 'Admin'),
          date_time: formatTo24Hr(record.date_time_1 || record.date_time) || formattedDateTime,
          tare_datetime: toSqlDateTime(formatTo24Hr(record.date_time_2 || record.tare_datetime || record.date_time_1)) || formattedTareDateTime,
          date_time_1: String(record.date_time_1 || record.date_time || ''),
          date_time_2: String(record.date_time_2 || record.date_time || ''),
          image_data_1: formattedBase64 || null,
          image_data_2: formattedBase64_2 || null,
          image_data_3: purchaseImg3,
          image_data_4: purchaseImg4,
          // Purchase pictures use the new endpoint's field names only (the same shape that works in Postman)
          scan_doc_data: formattedScanDoc || null
        };
      } else if (isSales) {
        // Sales carries 4 camera images: 1-2 from the 1st weighment, 3-4 from the 2nd weighment
        const salesImg3 = loadSlotImage(record.image_path_3);
        const salesImg4 = loadSlotImage(record.image_path_4);
        const grossVal = record.gross !== undefined && record.gross !== null ? Number(record.gross) : Number(record.grossVal || 0);
        const tareVal = record.tare !== undefined && record.tare !== null ? Number(record.tare) : Number(record.tareVal || 0);
        const bagsWt = Number(record.bags_wt || 0);
        const otherDeduction = Number(record.other_deduction || 0);
        const netVal = record.net !== undefined && record.net !== null ? Number(record.net) : (grossVal > 0 && tareVal > 0 ? Math.max(0, grossVal - tareVal - bagsWt - otherDeduction) : 0);
        const totalBags = Number(record.bags || 0);
        const dcVal = record.dc_num || record.dcNum || record.token || String(record.id || '');

        payloadObj = {
          companyId: String(companyId),
          uuid: recordUuid,
          id: record.id !== undefined && record.id !== null ? Number(record.id) : 1,
          dcNum: String(dcVal),
          token: String(dcVal),
          vehicleNo: vehicleNo,
          phone: String(record.phone || ''),
          center: String(record.center || 'Private'),
          party: String(record.party || record.contractor || ''),
          contractor: String(record.contractor || record.party || ''),
          material: validMat || 'SONA MASOORI RICE',
          product: validMat || 'SONA MASOORI RICE',
          contractor_material: validMat || 'SONA MASOORI RICE',
          bags: totalBags,
          bags_wt: bagsWt,
          other_deduction: otherDeduction,
          hamali: Number(record.hamali || 0),
          gross: grossVal,
          tare: tareVal,
          net: netVal,
          final_weight: netVal,
          nett_weight: Math.max(0, grossVal - tareVal),
          remarks: String(record.remarks || ''),
          remarks_2: String(record.remarks_2 || ''),
          status: String(record.status || 'COMPLETED'),
          operator: String(record.operator || 'Admin'),
          date_time: formatTo24Hr(record.date_time_2 || record.date_time || record.date_time_1) || formattedDateTime,
          tare_datetime: toSqlDateTime(formatTo24Hr(record.date_time_1 || record.tare_datetime)) || formattedTareDateTime,
          date_time_1: String(record.date_time_1 || record.date_time || ''),
          date_time_2: String(record.date_time_2 || record.date_time || ''),
          image_base64: formattedBase64 || null,
          image_base64_2: formattedBase64_2 || null,
          image_name: formattedBase64 ? `${recordUuid}.jpg` : null,
          image_name_2: formattedBase64_2 ? `${recordUuid}_2.jpg` : null,
          image_base64_1: formattedBase64 || null,
          image_name_1: formattedBase64 ? `${recordUuid}.jpg` : null,
          image_base64_3: salesImg3,
          image_name_3: salesImg3 ? `${recordUuid}_3.jpg` : null,
          image_base64_4: salesImg4,
          image_name_4: salesImg4 ? `${recordUuid}_4.jpg` : null
        };
      } else {
        // Other Weighments carry 4 camera images: 1-2 from the 1st weighment, 3-4 from the 2nd weighment
        const otherImg3 = loadSlotImage(record.image_path_3);
        const otherImg4 = loadSlotImage(record.image_path_4);
        const weightVal = Number(record.weight || record.net || record.gross || 0);
        const grossVal = record.gross !== undefined && record.gross !== null ? Number(record.gross) : weightVal;
        const tareVal = record.tare !== undefined && record.tare !== null ? Number(record.tare) : 0;
        const otherDeduction = Number(record.other_deduction || 0);
        const netVal = record.net !== undefined && record.net !== null ? Number(record.net) : (grossVal > 0 && tareVal > 0 ? Math.max(0, grossVal - tareVal - otherDeduction) : weightVal);
        const dcVal = record.dc_num || record.dcNum || record.token || String(record.id || '');

        payloadObj = {
          companyId: String(companyId),
          uuid: recordUuid,
          id: record.id !== undefined && record.id !== null ? Number(record.id) : 1,
          dcNum: String(dcVal),
          token: String(dcVal),
          vehicleNo: vehicleNo,
          phone: String(record.phone || ''),
          wtype: String(record.wtype || 'SINGLE'),
          party: String(record.party || record.contractor || ''),
          contractor: String(record.contractor || record.party || ''),
          material: validMat || 'CEMENT',
          product: validMat || 'CEMENT',
          charges: Number(record.charges || 0),
          bags: Number(record.bags || 0),
          weight: weightVal,
          gross: grossVal,
          tare: tareVal,
          other_deduction: otherDeduction,
          net: netVal,
          final_weight: netVal,
          nett_weight: Math.max(0, grossVal - tareVal),
          remarks: String(record.remarks || ''),
          remarks_2: String(record.remarks_2 || ''),
          status: String(record.status || 'COMPLETED'),
          operator: String(record.operator || 'Admin'),
          date_time: formatTo24Hr(record.date_time || record.date_time_1) || formattedDateTime,
          tare_datetime: toSqlDateTime(formatTo24Hr(record.tare_datetime || record.date_time || record.date_time_1)) || formattedTareDateTime,
          image_base64: formattedBase64 || null,
          image_base64_2: formattedBase64_2 || null,
          image_name: formattedBase64 ? `${recordUuid}.jpg` : null,
          image_name_2: formattedBase64_2 ? `${recordUuid}_2.jpg` : null,
          image_base64_1: formattedBase64 || null,
          image_name_1: formattedBase64 ? `${recordUuid}.jpg` : null,
          image_base64_3: otherImg3,
          image_name_3: otherImg3 ? `${recordUuid}_3.jpg` : null,
          image_base64_4: otherImg4,
          image_name_4: otherImg4 ? `${recordUuid}_4.jpg` : null
        };
      }

      const payload = JSON.stringify(payloadObj);

      const options = {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
        path: parsedUrl.path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        },
        timeout: 10000,
        rejectUnauthorized: false
      };

      const req = protocol.request(options, (res) => {
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              const parsed = JSON.parse(body);
              if (parsed.success === false || parsed.status === 'error' || parsed.error || (parsed.result && parsed.result.failed > 0)) {
                const apiErr = new Error(`Server API rejected record: ${parsed.result && parsed.result.errors ? JSON.stringify(parsed.result.errors) : (parsed.message || parsed.error || body)}`);
                apiErr.isRecordError = true;
                apiErr.statusCode = res.statusCode;
                return reject(apiErr);
              }
            } catch (_) {
              // Body is non-JSON or plain OK text
            }
            resolve(body);
          } else {
            const httpErr = new Error(`Server returned status code ${res.statusCode}: ${body}`);
            httpErr.statusCode = res.statusCode;
            if (res.statusCode === 400 || res.statusCode === 422) {
              httpErr.isRecordError = true;
            } else {
              httpErr.isServerError = true;
            }
            reject(httpErr);
          }
        });
      });

      req.on('error', (err) => {
        reject(err);
      });

      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Upload request timed out'));
      });

      req.write(payload);
      req.end();
    } catch (err) {
      reject(err);
    }
  });
}

function fetchJson(targetUrl) {
  return new Promise((resolve, reject) => {
    try {
      const parsedUrl = urlModule.parse(targetUrl);
      const protocol = parsedUrl.protocol === 'https:' ? https : http;

      const options = {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
        path: parsedUrl.path,
        method: 'GET',
        headers: {
          'Accept': 'application/json'
        },
        timeout: 10000,
        rejectUnauthorized: false
      };

      const req = protocol.request(options, (res) => {
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              resolve(JSON.parse(body));
            } catch (e) {
              reject(new Error(`Failed to parse response body as JSON: ${body}`));
            }
          } else {
            reject(new Error(`Server returned status code ${res.statusCode}: ${body}`));
          }
        });
      });

      req.on('error', (err) => {
        reject(err);
      });

      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Request timed out'));
      });

      req.end();
    } catch (err) {
      reject(err);
    }
  });
}

function postJson(targetUrl, payloadObj) {
  return new Promise((resolve, reject) => {
    try {
      const parsedUrl = urlModule.parse(targetUrl);
      const protocol = parsedUrl.protocol === 'https:' ? https : http;
      const payload = JSON.stringify(payloadObj);

      const options = {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
        path: parsedUrl.path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        },
        timeout: 10000,
        rejectUnauthorized: false
      };

      const req = protocol.request(options, (res) => {
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              resolve(JSON.parse(body));
            } catch (e) {
              resolve({ success: true, raw: body });
            }
          } else {
            reject(new Error(`Server returned status code ${res.statusCode}: ${body}`));
          }
        });
      });

      req.on('error', (err) => {
        reject(err);
      });

      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Request timed out'));
      });

      req.write(payload);
      req.end();
    } catch (err) {
      reject(err);
    }
  });
}

async function syncMasterData() {
  if (isMasterSyncing) return { success: false, error: 'Sync already in progress' };
  isMasterSyncing = true;
  try {
    const settings = db.getSettings();
    const companyId = settings.company_id || 'CRUSHER-3080';
    let baseUrl = settings.master_sync_url || 'https://crusher.norissolutions.com/backend/api/weighbridge/pending';
    const url = injectCompanyId(baseUrl, companyId);

    const data = await fetchJson(url);
    if (data) {
      const rawCM = data.contractor_materials || data.contractorMaterials;
      const hasNewItems = (data.debitors && data.debitors.length > 0) ||
                          (data.materials && data.materials.length > 0) ||
                          (data.destinations && data.destinations.length > 0) ||
                          (data.transporters && data.transporters.length > 0) ||
                          (data.contractors && data.contractors.length > 0) ||
                          (rawCM && rawCM.length > 0) ||
                          (data.sources && data.sources.length > 0) ||
                          (data.centers && data.centers.length > 0) ||
                          (data.suppliers && data.suppliers.length > 0) ||
                          (data.parties && data.parties.length > 0) ||
                          (data.villages && data.villages.length > 0);

      if (hasNewItems) {
        let isImported = false;
        if (db.savePendingData) {
          isImported = db.savePendingData(data) || isImported;
        }
        if (db.savePendingRiceMasterData) {
          isImported = db.savePendingRiceMasterData(data) || isImported;
        }

        if (isImported) {
          console.log('[Sync Service] Successfully stored new server endpoint master data into local SQLite database.');
          
          try {
            const ackUrl = injectCompanyId('https://crusher.norissolutions.com/backend/api/weighbridge/ack', companyId);
            console.log('[Sync Service] Sending acknowledgment to server endpoint:', ackUrl);
            const ackResult = await postJson(ackUrl, { company_id: companyId, status: 'updated' });
            console.log('[Sync Service] Server acknowledgment response:', JSON.stringify(ackResult));
            if (db.markMasterDataUpdated) {
              db.markMasterDataUpdated();
            }
          } catch (ackErr) {
            console.error('[Sync Service] Acknowledgment request failed:', ackErr.message);
          }
        } else {
          console.error('[Sync Service] Failed to store downloaded data into SQLite database.');
        }
      }

      // Broadcast sync event to renderer windows
      try {
        const { BrowserWindow } = require('electron');
        const windows = BrowserWindow.getAllWindows();
        for (const win of windows) {
          if (!win.isDestroyed()) {
            win.webContents.send('master-data:synced');
          }
        }
      } catch (e) {
        console.error('[Sync Service] Error broadcasting sync event:', e.message);
      }

      return { success: true };
    }
    return { success: false, error: 'Empty or invalid response from master server' };
  } catch (err) {
    console.error('[Sync Service] Error syncing pending master data from server endpoint:', err.message);
    return { success: false, error: err.message };
  } finally {
    isMasterSyncing = false;
  }
}

function isToday(dateStr) {
  if (!dateStr) return false;
  try {
    const today = new Date();
    const recordDate = new Date(dateStr);
    if (!isNaN(recordDate.getTime())) {
      return recordDate.getDate() === today.getDate() &&
             recordDate.getMonth() === today.getMonth() &&
             recordDate.getFullYear() === today.getFullYear();
    }
    
    // Fallback parser for strings like "8/7/2026, 10:21:59 AM" or "07-08-2026"
    const todayStringEN = today.toLocaleDateString('en-IN'); // e.g. "7/8/2026" or "07/08/2026"
    const todayStringUS = today.toLocaleDateString('en-US'); // e.g. "8/7/2026"
    const cleanDateStr = dateStr.split(',')[0].trim();
    
    if (cleanDateStr === todayStringEN || cleanDateStr === todayStringUS) {
      return true;
    }
    
    // Check if parts match
    const parts = cleanDateStr.split(/[-/]/);
    if (parts.length === 3) {
      const year = parseInt(parts[2]) || 0;
      const month = parseInt(parts[1]) || 0;
      const day = parseInt(parts[0]) || 0;
      if (year === today.getFullYear()) {
        // match DD/MM or MM/DD
        if ((day === today.getDate() && month === today.getMonth() + 1) ||
            (month === today.getDate() && day === today.getMonth() + 1)) {
          return true;
        }
      }
    }
    return dateStr.includes(today.getFullYear().toString()) && dateStr.includes((today.getMonth() + 1).toString()) && dateStr.includes(today.getDate().toString());
  } catch (_) {
    return false;
  }
}

async function processIncomingPendingRecords(tableName, records, companyId) {
  const processedUuids = [];
  
  for (const record of records) {
    if (!record || !record.uuid) continue;
    
    // Extract fields object (falling back to record root if not present)
    const fields = record.fields || {};
    
    // The record date no longer decides whether the edit is applied — an edit to
    // an old record must still land locally. It decides one thing only: whether a
    // record that is MISSING locally may be created. Today's may, older may not.
    //
    // A payload with no usable date cannot be proven to be from today, so it is
    // treated as old: existing records still update, missing ones are skipped
    // rather than inserted as empty rows.
    const recordDateStr = fields.date_time || fields.dateTime || record.date_time || record.dateTime || record.created_at || '';
    const allowInsertWhenMissing = !!recordDateStr && isToday(recordDateStr);

    // Flatten the record structure for the DB updater
    const flattenedRecord = {
      uuid: record.uuid,
      ...fields
    };

    let result;
    try {
      result = db.updateRecordFromPending
        ? db.updateRecordFromPending(tableName, flattenedRecord, { allowInsertWhenMissing })
        : { applied: false, action: 'failed', reason: 'updateRecordFromPending is unavailable' };
    } catch (dbErr) {
      result = { applied: false, action: 'failed', reason: dbErr.message };
    }

    if (result.action === 'updated') {
      console.log(`[Sync Service] ${tableName} ${record.uuid} updated from server edit`);
    } else if (result.action === 'inserted') {
      // Log why the insert was allowed: an empty payload date counts as today, so
      // a server payload that omits the date will always create the record.
      console.log(`[Sync Service] ${tableName} ${record.uuid} inserted from today's server edit (payload date: ${recordDateStr || 'MISSING'}, payload fields: ${Object.keys(fields).join(', ') || 'none'})`);
    } else if (result.action === 'skipped') {
      console.log(`[Sync Service] ${tableName} ${record.uuid} is an old record and does not exist locally - skipped insert (payload date: ${recordDateStr || 'MISSING'})`);
    } else {
      console.error(`[Sync Service] ${tableName} ${record.uuid} failed to apply - ${result.reason}`);
    }

    // ACK only what actually landed (or was deliberately skipped). Anything that
    // failed stays unacked so the server resends it on the next cycle.
    if (result.applied) {
      processedUuids.push(record.uuid);
    }
  }

  // Send ACK back to server
  if (processedUuids.length > 0) {
    try {
      const ackUrlBase = tableName === 'boulders' 
        ? 'https://crusher.norissolutions.com/backend/api/weighbridge/boulders/ack'
        : 'https://crusher.norissolutions.com/backend/api/weighbridge/sales/ack';
      const ackUrl = injectCompanyId(ackUrlBase, companyId);
      
      console.log(`[Sync Service] Sending ACK for ${processedUuids.length} records to ${ackUrl}`);
      const response = await postJson(ackUrl, { uuids: processedUuids });
      console.log(`[Sync Service] ACK response from server:`, JSON.stringify(response));
    } catch (ackErr) {
      console.error(`[Sync Service] Failed to send ACK back to server:`, ackErr.message);
    }
  }
}

async function syncServerEdits() {
  if (isEditsSyncing) return;
  isEditsSyncing = true;

  try {
    const settings = db.getSettings();
    const companyId = settings.company_id || 'CRUSHER-3080';

    // 1. Fetch pending boulders
    try {
      const bouldersUrl = injectCompanyId('https://crusher.norissolutions.com/backend/api/weighbridge/boulders/pending', companyId);
      const bouldersData = await fetchJson(bouldersUrl);
      if (bouldersData) {
        const boulderRecords = Array.isArray(bouldersData) ? bouldersData : (bouldersData.records || bouldersData.boulders || bouldersData.data || []);
        if (boulderRecords.length > 0) {
          await processIncomingPendingRecords('boulders', boulderRecords, companyId);
        }
      }
    } catch (boulderErr) {
      console.error('[Sync Service] Error fetching pending boulders from server:', boulderErr.message);
    }

    // 2. Fetch pending sales
    try {
      const salesUrl = injectCompanyId('https://crusher.norissolutions.com/backend/api/weighbridge/sales/pending', companyId);
      const salesData = await fetchJson(salesUrl);
      if (salesData) {
        const salesRecords = Array.isArray(salesData) ? salesData : (salesData.records || salesData.sales || salesData.data || []);
        if (salesRecords.length > 0) {
          await processIncomingPendingRecords('sales_weighment_units', salesRecords, companyId);
        }
      }
    } catch (salesErr) {
      console.error('[Sync Service] Error fetching pending sales from server:', salesErr.message);
    }
  } catch (err) {
    console.error('[Sync Service] Error in syncServerEdits cycle:', err.message);
  } finally {
    isEditsSyncing = false;
  }
}

module.exports = {
  startSyncService,
  stopSyncService,
  runSyncCycle,
  syncMasterData,
  syncServerEdits
};
