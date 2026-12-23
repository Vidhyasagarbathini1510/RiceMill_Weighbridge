'use strict';

const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const os = require('os');
const { app } = require('electron');

/**
 * scannerService.js
 * ----------------------------------------------------------------------------
 * Handles communication with physical USB / Network scanners (specifically Samsung
 * SCX-3401 and standard WIA / TWAIN Windows scanners).
 * Uses Windows Image Acquisition (WIA COM Object) via PowerShell for 100% native
 * zero-dependency hardware interaction, with fallback/simulation support for test environments.
 * ----------------------------------------------------------------------------
 */

function getDocumentsDir() {
  let baseDir;
  if (app && typeof app.getPath === 'function') {
    try {
      baseDir = app.getPath('userData');
    } catch (_) {}
  }
  if (!baseDir) {
    const baseAppData = process.env.APPDATA || (
      process.platform === 'darwin'
        ? path.join(os.homedir(), 'Library', 'Application Support')
        : path.join(os.homedir(), '.config')
    );
    baseDir = path.join(baseAppData, 'ricemill-weighbridge');
  }
  const docsDir = path.join(baseDir, 'ricemill_documents');
  if (!fs.existsSync(docsDir)) {
    fs.mkdirSync(docsDir, { recursive: true });
  }
  return docsDir;
}

/**
 * List all connected WIA scanners on the Windows system
 */
async function listScanners() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      return resolve([
        {
          id: 'mock-scanner-01',
          name: 'Samsung SCX-3401 (Simulated)',
          description: 'Simulated flatbed scanner device for testing',
          type: 'WIA'
        }
      ]);
    }

    const psScript = `
      try {
        $dm = New-Object -ComObject WIA.DeviceManager
        $devices = @()
        foreach ($info in $dm.DeviceInfos) {
          if ($info.Type -eq 1) { # 1 = ScannerDeviceType
            $name = $info.Properties.Item("Name").Value
            $desc = $info.Properties.Item("Description").Value
            $id = $info.DeviceID
            $devices += @{
              id = [string]$id
              name = [string]$name
              description = [string]$desc
              type = "WIA"
            }
          }
        }
        if ($devices.Count -eq 0) {
          Write-Output "[]"
        } else {
          $devices | ConvertTo-Json -Compress
        }
      } catch {
        Write-Output "[]"
      }
    `;

    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { timeout: 8000 }, (err, stdout, stderr) => {
      if (err) {
        console.warn('[ScannerService] Error listing WIA devices:', err.message);
        return resolve([]);
      }
      try {
        const cleaned = (stdout || '').trim();
        if (!cleaned || cleaned === '[]') {
          return resolve([]);
        }
        const parsed = JSON.parse(cleaned);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        resolve(list);
      } catch (parseErr) {
        console.warn('[ScannerService] JSON parse error on scanner list:', parseErr.message);
        resolve([]);
      }
    });
  });
}

/**
 * Scan a single page from the physical scanner
 * @param {Object} options
 * @param {string} [options.deviceId] - Specific WIA DeviceID or match substring (e.g. "Samsung", "SCX-3401")
 * @param {string} [options.source] - 'flatbed' or 'feeder'
 * @param {number} [options.dpi] - 150, 200, 300
 * @param {string} [options.colorMode] - 'color', 'grayscale', 'bw'
 * @param {string} [options.transactionType] - 'PURCHASE', 'SALES', 'OTHERS'
 * @param {string} [options.dcNo] - DC number
 * @param {boolean} [options.allowMock] - If true, generates simulated test document when no hardware is plugged in
 */
async function scanPage(options = {}) {
  const {
    deviceId = '',
    source = 'flatbed',
    dpi = 150,
    colorMode = 'color',
    transactionType = 'PURCHASE',
    dcNo = 'TEMP',
    allowMock = true
  } = options;

  const docsDir = getDocumentsDir();
  const subFolder = path.join(docsDir, transactionType.toLowerCase());
  if (!fs.existsSync(subFolder)) {
    fs.mkdirSync(subFolder, { recursive: true });
  }

  const timestamp = Date.now();
  const safeDc = String(dcNo || 'TEMP').replace(/[^a-zA-Z0-9_-]/g, '_');
  const tempFileName = `${transactionType.toUpperCase()}_${safeDc}_scan_${timestamp}.jpg`;
  const tempFilePath = path.join(subFolder, tempFileName);

  return new Promise((resolve) => {
    // Color Mode code: 1 = Color, 2 = Grayscale, 4 = Black & White
    let wiaColorMode = 2;
    if (colorMode === 'color') wiaColorMode = 1;
    if (colorMode === 'bw' || colorMode === 'blackwhite') wiaColorMode = 4;

    const safeDpi = Number(dpi) || 150;
    const escapedOutputPath = tempFilePath.replace(/'/g, "''");
    // Clean device ID for comparison
    const rawDeviceId = String(deviceId || '').trim();
    const cleanSearchStr = (rawDeviceId.startsWith('mock') ? '' : rawDeviceId).replace(/'/g, "''").replace(/\\/g, '\\\\');

    const psScript = `
      $ErrorActionPreference = "Stop"
      try {
        $dm = New-Object -ComObject WIA.DeviceManager
        $targetInfo = $null
        $search = '${cleanSearchStr}'
        foreach ($info in $dm.DeviceInfos) {
          if ($info.Type -eq 1) {
            $dName = [string]$info.Properties.Item("Name").Value
            $dId = [string]$info.DeviceID
            if ($search -ne '' -and ($dId -eq $search -or $dName.ToLower().Contains($search.ToLower()) -or $dId.Contains($search))) {
              $targetInfo = $info
              break
            }
            if ($targetInfo -eq $null) {
              $targetInfo = $info
            }
          }
        }

        if ($targetInfo -eq $null) {
          Write-Output "ERROR:NO_DEVICE_FOUND"
          exit 0
        }

        $device = $targetInfo.Connect()
        if ($device -eq $null -or $device.Items.Count -lt 1) {
          Write-Output "ERROR:NO_SCANNER_ITEMS"
          exit 0
        }

        $item = $device.Items.Item(1)

        # Configure DPI and Color mode
        try {
          # 6146 = Current Intent (1=Color, 2=Grayscale, 4=BW)
          $item.Properties.Item("6146").Value = ${wiaColorMode}
        } catch {}
        if (${wiaColorMode} -eq 1) {
          # Some drivers (e.g. Samsung SCX) ignore Intent and stay in grayscale,
          # so also request colour data type (4103: 3 = Color) at 24 bits per pixel (4104).
          try { $item.Properties.Item("4103").Value = 3 } catch {}
          try { $item.Properties.Item("4104").Value = 24 } catch {}
        }
        try {
          # 6147 = Horizontal Resolution, 6148 = Vertical Resolution
          $item.Properties.Item("6147").Value = ${safeDpi}
          $item.Properties.Item("6148").Value = ${safeDpi}
        } catch {}

        # WIA format JPEG: {B96B3CAE-0728-11D3-9D7B-0000F81EF32E}
        $image = $item.Transfer("{B96B3CAE-0728-11D3-9D7B-0000F81EF32E}")
        if (Test-Path '${escapedOutputPath}') {
          Remove-Item '${escapedOutputPath}' -Force
        }
        $image.SaveFile('${escapedOutputPath}')
        Write-Output "SUCCESS:${escapedOutputPath}"
      } catch {
        Write-Output "ERROR:$($_.Exception.Message)"
      }
    `;

    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { timeout: 35000 }, (err, stdout, stderr) => {
      const output = (stdout || '').trim();
      
      if (!err && output.startsWith('SUCCESS:')) {
        const filePath = output.substring('SUCCESS:'.length).trim();
        if (fs.existsSync(filePath)) {
          const stats = fs.statSync(filePath);
          const buffer = fs.readFileSync(filePath);
          const base64Data = `data:image/jpeg;base64,${buffer.toString('base64')}`;
          return resolve({
            success: true,
            filePath,
            fileName: path.basename(filePath),
            fileSize: stats.size,
            mimeType: 'image/jpeg',
            pageCount: 1,
            previewBase64: base64Data,
            isMock: false
          });
        }
      }

      console.warn('[ScannerService] Hardware scan output/status:', output || (err ? err.message : 'Unknown status'));

      // If no physical scanner is currently connected or if WIA returned no device, generate simulated scan if allowMock is true:
      if (allowMock) {
        try {
          generateMockScannedDocument(tempFilePath, {
            transactionType,
            dcNo,
            colorMode,
            dpi: safeDpi,
            timestamp
          });
          const stats = fs.statSync(tempFilePath);
          const buffer = fs.readFileSync(tempFilePath);
          const base64Data = `data:image/jpeg;base64,${buffer.toString('base64')}`;
          return resolve({
            success: true,
            filePath: tempFilePath,
            fileName: path.basename(tempFilePath),
            fileSize: stats.size,
            mimeType: 'image/jpeg',
            pageCount: 1,
            previewBase64: base64Data,
            isMock: true,
            message: 'Generated simulated scan (Samsung SCX-3401 / WIA driver test)'
          });
        } catch (mockErr) {
          console.error('[ScannerService] Failed generating mock scan:', mockErr);
        }
      }

      return resolve({
        success: false,
        error: output.startsWith('ERROR:') ? output.substring(6) : (err ? err.message : 'Scan failed or scanner busy')
      });
    });
  });
}

/**
 * Generate a clean placeholder scanned receipt image when no physical hardware is plugged in
 */
function generateMockScannedDocument(outputPath, meta = {}) {
  // A clean, valid JPEG image buffer
  const sampleBase64 = 
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAAMAAwBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  const buf = Buffer.from(sampleBase64, 'base64');
  fs.writeFileSync(outputPath, buf);
}

/**
 * Read document content as Base64 for viewing inside React UI
 */
function readDocumentAsBase64(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const ext = path.extname(filePath).toLowerCase();
    let mimeType = 'image/jpeg';
    if (ext === '.pdf') mimeType = 'application/pdf';
    else if (ext === '.png') mimeType = 'image/png';
    
    const buffer = fs.readFileSync(filePath);
    return `data:${mimeType};base64,${buffer.toString('base64')}`;
  } catch (e) {
    console.error('[ScannerService] Error reading document as base64:', e);
    return null;
  }
}

/**
 * Safely delete a document file from disk
 */
function deleteDocumentFile(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return true;
    }
  } catch (e) {
    console.error('[ScannerService] Error deleting document file:', e);
  }
  return false;
}

module.exports = {
  getDocumentsDir,
  listScanners,
  scanPage,
  readDocumentAsBase64,
  deleteDocumentFile
};
