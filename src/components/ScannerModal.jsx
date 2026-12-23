import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api/client';

/**
 * ScannerModal.jsx
 * ----------------------------------------------------------------------------
 * Clean, modern, intuitive document scanner interface.
 * Auto-detects physical scanners (Samsung SCX-3401 / Windows WIA), provides
 * one-click scanning with direct preview, rotate/print controls, and instant saving.
 * ----------------------------------------------------------------------------
 */
export default function ScannerModal({
  isOpen,
  onClose,
  transactionType = 'PURCHASE',
  dcNo = '',
  transactionUuid = null,
  onDocumentAttached = () => {}
}) {
  const [devices, setDevices] = useState([]);
  const [selectedDevice, setSelectedDevice] = useState('');
  const [loadingDevices, setLoadingDevices] = useState(false);
  
  // Settings
  const [docCategory, setDocCategory] = useState('FARMER_PASSBOOK');
  const [qualityMode, setQualityMode] = useState('standard'); // standard (150 dpi color), high (300 dpi color)
  const [notes, setNotes] = useState('');
  
  // Scanning state
  const [isScanning, setIsScanning] = useState(false);
  const [scanStep, setScanStep] = useState('');
  const [scannedDoc, setScannedDoc] = useState(null); // { filePath, fileName, fileSize, previewBase64, isMock }
  const [isSaving, setIsSaving] = useState(false);

  // Preview controls
  const [zoomLevel, setZoomLevel] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  // Predefined Document Types for quick selection
  const DOC_TYPES = [
    { id: 'FARMER_PASSBOOK', label: 'Farmer Passbook', icon: '🌾', defaultQuality: 'standard' },
    { id: 'WEIGHMENT_SLIP', label: 'Weighment Slip', icon: '⚖️', defaultQuality: 'standard' },
    { id: 'TAX_INVOICE', label: 'Tax Invoice / Bill', icon: '📑', defaultQuality: 'standard' },
    { id: 'E_WAY_BILL', label: 'E-Way / LR', icon: '🚚', defaultQuality: 'standard' },
    { id: 'AADHAR_ID', label: 'ID Proof (Aadhar)', icon: '🪪', defaultQuality: 'high' },
    { id: 'GENERAL', label: 'General Document', icon: '📁', defaultQuality: 'standard' }
  ];

  // Load available scanners on open
  useEffect(() => {
    if (isOpen) {
      setScannedDoc(null);
      setErrorMessage('');
      setSuccessMessage('');
      setRotation(0);
      setZoomLevel(1);
      setNotes('');
      fetchDevices();
    }
  }, [isOpen]);

  const fetchDevices = async () => {
    setLoadingDevices(true);
    try {
      const res = await api.scanner.listDevices();
      if (res && res.devices && res.devices.length > 0) {
        setDevices(res.devices);
        // Prioritize Samsung SCX-3401 or first device
        const preferred = res.devices.find(d => 
          (d.name && d.name.toLowerCase().includes('samsung')) || 
          (d.name && d.name.toLowerCase().includes('340'))
        );
        setSelectedDevice(preferred ? preferred.id : res.devices[0].id);
      } else {
        setDevices([]);
        setSelectedDevice('');
      }
    } catch (e) {
      console.warn('Error fetching scanner devices:', e);
      setDevices([]);
    } finally {
      setLoadingDevices(false);
    }
  };

  const handleDocTypeSelect = (typeId) => {
    setDocCategory(typeId);
    const item = DOC_TYPES.find(d => d.id === typeId);
    if (item && item.defaultQuality) {
      setQualityMode(item.defaultQuality);
    }
  };

  // Execute Scan
  const handleStartScan = async () => {
    setIsScanning(true);
    setErrorMessage('');
    setSuccessMessage('');
    setScanStep('Connecting to scanner...');

    // Always scan in colour so documents look like the original, not a photocopy.
    // The quality switch only changes resolution.
    const dpi = qualityMode === 'high' ? 300 : 150;
    const colorMode = 'color';

    try {
      const stepTimer = setTimeout(() => {
        setScanStep('Scanning page from flatbed glass...');
      }, 1200);

      const result = await api.scanner.scanPage({
        deviceId: selectedDevice,
        source: 'flatbed',
        dpi,
        colorMode,
        transactionType,
        dcNo: dcNo || 'TEMP',
        allowMock: true
      });

      clearTimeout(stepTimer);

      if (result && result.success) {
        let preview = result.previewBase64;
        if (!preview && result.filePath) {
          try {
            const dataRes = await api.scanner.readDocumentData(result.filePath);
            if (dataRes && dataRes.dataUrl) {
              preview = dataRes.dataUrl;
            }
          } catch (_) {}
        }
        setScannedDoc({ ...result, previewBase64: preview });
        setRotation(0);
        setZoomLevel(1);
        setSuccessMessage(result.isMock 
          ? 'Preview ready (Simulated test scan).' 
          : 'Document scanned successfully!');
      } else {
        setErrorMessage(result?.error || 'Scan failed. Please ensure the scanner is turned on and connected via USB.');
      }
    } catch (err) {
      setErrorMessage(err.message || 'Error occurred while scanning.');
    } finally {
      setIsScanning(false);
      setScanStep('');
    }
  };

  // Save Scanned Document & Link to DC
  const handleAttachDocument = async () => {
    if (!scannedDoc || !scannedDoc.filePath) {
      setErrorMessage('Please complete a scan before saving.');
      return;
    }

    setIsSaving(true);
    try {
      const docPayload = {
        transaction_type: transactionType,
        dc_no: String(dcNo || 'TEMP'),
        transaction_uuid: transactionUuid,
        doc_category: docCategory,
        file_name: scannedDoc.fileName,
        file_path: scannedDoc.filePath,
        mime_type: scannedDoc.mimeType || 'image/jpeg',
        file_size: scannedDoc.fileSize || 0,
        page_count: scannedDoc.pageCount || 1,
        notes: notes.trim()
      };

      const res = await api.scanner.saveDocument(docPayload);
      if (res && res.success) {
        onDocumentAttached({
          ...(res.document || docPayload),
          previewBase64: scannedDoc.previewBase64
        });
        onClose();
      } else {
        setErrorMessage(res?.error || 'Failed to save document record.');
      }
    } catch (err) {
      setErrorMessage(err.message || 'Failed saving document.');
    } finally {
      setIsSaving(false);
    }
  };

  // Print Scanned Image directly
  const handlePrint = () => {
    if (!scannedDoc || !scannedDoc.previewBase64) return;
    const printWin = window.open('', '_blank');
    if (printWin) {
      printWin.document.write(`
        <html>
          <head>
            <title>${scannedDoc.fileName || 'Scanned Document'}</title>
            <style>
              @page { size: auto; margin: 5mm; }
              body { margin: 0; display: flex; justify-content: center; align-items: center; background: #fff; }
              img { max-width: 98vw; max-height: 98vh; object-fit: contain; }
            </style>
          </head>
          <body onload="window.print(); window.close();">
            <img src="${scannedDoc.previewBase64}" />
          </body>
        </html>
      `);
      printWin.document.close();
    }
  };

  // Download JPG file
  const handleDownload = () => {
    if (!scannedDoc || !scannedDoc.previewBase64) return;
    const link = document.createElement('a');
    link.href = scannedDoc.previewBase64;
    link.download = scannedDoc.fileName || `Scan_DC_${dcNo || 'doc'}_${Date.now()}.jpg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  if (!isOpen) return null;

  const currentDeviceName = devices.find(d => d.id === selectedDevice)?.name || 'Samsung SCX-3401 (Auto-Detect)';
  const busy = isScanning || isSaving;

  // Small numbered badge used for the step headings (renders the same on every PC, unlike emoji digits)
  const StepBadge = ({ n }) => (
    <span
      className="d-inline-flex align-items-center justify-content-center fw-bold"
      style={{ width: 20, height: 20, borderRadius: '50%', backgroundColor: '#1B2A44', color: '#fff', fontSize: '0.7rem' }}
    >
      {n}
    </span>
  );

  const card = { borderRadius: 12, border: '1px solid #E2E8F0', backgroundColor: '#fff' };
  const iconBtn = { fontSize: '0.78rem', borderRadius: 6 };

  // Rendered on document.body: the page wrapper has an animation (transform), which would
  // otherwise trap this fixed overlay inside the content area and hide it behind the top bar.
  return createPortal(
    <div
      className="d-flex align-items-center justify-content-center"
      tabIndex="-1"
      style={{
        position: 'fixed', inset: 0, zIndex: 1060, padding: 16,
        backgroundColor: 'rgba(15, 23, 42, 0.78)', backdropFilter: 'blur(4px)'
      }}
    >
      {/* Dialog: never taller than the window. Header and footer stay put, only the middle scrolls. */}
      <div
        className="d-flex flex-column"
        style={{
          width: 'min(1040px, 100%)', maxHeight: 'calc(100vh - 32px)',
          borderRadius: 16, overflow: 'hidden', backgroundColor: '#fff',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)'
        }}
      >
        {/* ---------- Header ---------- */}
        <div
          className="d-flex justify-content-between align-items-center px-4 py-3 flex-shrink-0"
          style={{ background: 'linear-gradient(135deg, #1B2A44 0%, #111C30 100%)', color: '#fff' }}
        >
          <div className="d-flex align-items-center gap-3">
            <div
              className="d-flex align-items-center justify-content-center rounded-circle"
              style={{ width: 38, height: 38, backgroundColor: 'rgba(255,255,255,0.12)', fontSize: '1.2rem' }}
            >
              🖨️
            </div>
            <div>
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <span className="fw-bold" style={{ fontSize: '1.1rem', color: '#fff' }}>Document Scanner</span>
                <span
                  className="badge px-2 py-1"
                  style={{ backgroundColor: 'rgba(201,162,39,0.25)', color: '#F4D375', border: '1px solid rgba(201,162,39,0.4)', fontSize: '0.72rem' }}
                >
                  {transactionType} DC #{dcNo || 'New'}
                </span>
              </div>
              <div className="d-flex align-items-center gap-2 mt-1">
                <span
                  className="rounded-circle d-inline-block"
                  style={{ width: 8, height: 8, backgroundColor: devices.length ? '#10B981' : '#F59E0B', boxShadow: `0 0 6px ${devices.length ? '#10B981' : '#F59E0B'}` }}
                />
                <small style={{ fontSize: '0.78rem', color: 'rgba(255,255,255,0.85)' }}>
                  {devices.length ? currentDeviceName : 'No scanner detected - using auto-detect'}
                </small>
              </div>
            </div>
          </div>
          <button type="button" className="btn-close btn-close-white" onClick={onClose} disabled={busy} style={{ opacity: 0.85 }} />
        </div>

        {/* ---------- Messages ---------- */}
        {(errorMessage || (successMessage && !errorMessage)) && (
          <div className="px-4 pt-3 flex-shrink-0" style={{ backgroundColor: '#F8FAFC' }}>
            {errorMessage ? (
              <div
                className="d-flex align-items-center justify-content-between gap-2 py-2 px-3 shadow-sm"
                style={{ borderRadius: 10, backgroundColor: '#FEE2E2', color: '#991B1B' }}
              >
                <span className="small fw-medium">⚠️ {errorMessage}</span>
                <button type="button" className="btn btn-sm btn-outline-danger py-0 px-2 fw-semibold flex-shrink-0" onClick={fetchDevices} style={{ fontSize: '0.75rem' }}>
                  Retry Detection
                </button>
              </div>
            ) : (
              <div className="py-2 px-3 shadow-sm small fw-medium" style={{ borderRadius: 10, backgroundColor: '#ECFDF5', color: '#065F46' }}>
                ✅ {successMessage}
              </div>
            )}
          </div>
        )}

        {/* ---------- Body (only this part scrolls) ---------- */}
        <div className="d-flex flex-grow-1 gap-3 p-3 p-lg-4" style={{ backgroundColor: '#F8FAFC', minHeight: 0, overflowY: 'auto' }}>

          {/* Left: settings */}
          <div className="d-flex flex-column gap-3 flex-shrink-0" style={{ width: 330 }}>

            {/* 1. Scanner */}
            <div className="p-3" style={card}>
              <div className="d-flex justify-content-between align-items-center mb-2">
                <span className="fw-bold text-dark small d-flex align-items-center gap-2"><StepBadge n="1" /> Scanner</span>
                <button
                  type="button"
                  className="btn btn-sm btn-light border py-0 px-2 text-secondary"
                  onClick={fetchDevices}
                  disabled={loadingDevices || isScanning}
                  style={iconBtn}
                >
                  {loadingDevices ? 'Checking...' : '🔄 Refresh'}
                </button>
              </div>
              <select
                className="form-select form-select-sm fw-medium"
                value={selectedDevice}
                onChange={(e) => setSelectedDevice(e.target.value)}
                disabled={isScanning || loadingDevices}
                style={{ borderRadius: 8, borderColor: '#CBD5E1', backgroundColor: '#F8FAFC', fontSize: '0.85rem' }}
              >
                {devices.length > 0 ? (
                  devices.map(d => <option key={d.id} value={d.id}>{d.name}</option>)
                ) : (
                  <option value="">Samsung SCX-3401 (Auto-Detect)</option>
                )}
              </select>
            </div>

            {/* 2. Document type */}
            <div className="p-3" style={card}>
              <div className="fw-bold text-dark small mb-2 d-flex align-items-center gap-2"><StepBadge n="2" /> What are you scanning?</div>
              <div className="row g-2">
                {DOC_TYPES.map((t) => {
                  const isSelected = docCategory === t.id;
                  return (
                    <div className="col-6" key={t.id}>
                      <button
                        type="button"
                        className="btn w-100 d-flex align-items-center gap-2 py-2 px-2 text-start"
                        onClick={() => handleDocTypeSelect(t.id)}
                        disabled={isScanning}
                        title={t.label}
                        style={{
                          borderRadius: 8, fontSize: '0.78rem', lineHeight: 1.15,
                          fontWeight: isSelected ? 700 : 500,
                          backgroundColor: isSelected ? '#FAF2DE' : '#F8FAFC',
                          color: isSelected ? '#6F5010' : '#475569',
                          border: `1.5px solid ${isSelected ? '#8A6413' : '#E2E8F0'}`
                        }}
                      >
                        <span style={{ fontSize: '1.05rem' }}>{t.icon}</span>
                        <span>{t.label}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 3. Quality + remarks */}
            <div className="p-3" style={card}>
              <div className="fw-bold text-dark small mb-2 d-flex align-items-center gap-2"><StepBadge n="3" /> Quality &amp; note</div>
              <div className="btn-group btn-group-sm w-100 mb-2" role="group">
                <button
                  type="button"
                  className={`btn fw-semibold ${qualityMode === 'standard' ? 'btn-dark' : 'btn-outline-secondary'}`}
                  onClick={() => setQualityMode('standard')}
                  disabled={isScanning}
                  style={{ fontSize: '0.75rem' }}
                >
                  Standard · 150 DPI
                </button>
                <button
                  type="button"
                  className={`btn fw-semibold ${qualityMode === 'high' ? 'btn-dark' : 'btn-outline-secondary'}`}
                  onClick={() => setQualityMode('high')}
                  disabled={isScanning}
                  style={{ fontSize: '0.75rem' }}
                >
                  HD · 300 DPI
                </button>
              </div>
              <input
                type="text"
                className="form-control form-control-sm"
                placeholder="Note (optional) e.g. Page 1 of passbook"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                disabled={isScanning}
                style={{ borderRadius: 8, fontSize: '0.82rem' }}
              />
            </div>
          </div>

          {/* Right: preview */}
          <div className="d-flex flex-column flex-grow-1" style={{ ...card, minWidth: 0, overflow: 'hidden' }}>
            <div className="px-3 py-2 border-bottom d-flex justify-content-between align-items-center gap-2 flex-wrap" style={{ backgroundColor: '#F8FAFC' }}>
              <div className="d-flex align-items-center gap-2">
                <span className="fw-bold text-dark small">Preview</span>
                {scannedDoc && (
                  <span className="badge bg-secondary-subtle text-secondary border px-2" style={{ fontSize: '0.72rem' }}>
                    {((scannedDoc.fileSize || 0) / 1024).toFixed(1)} KB · JPG
                  </span>
                )}
              </div>
              {scannedDoc && (
                <div className="btn-group btn-group-sm">
                  <button type="button" className="btn btn-outline-secondary px-2" title="Rotate 90°" onClick={() => setRotation((r) => (r + 90) % 360)} style={iconBtn}>⟳ Rotate</button>
                  <button type="button" className="btn btn-outline-secondary px-2" title="Zoom in" onClick={() => setZoomLevel((z) => Math.min(z + 0.25, 2.5))} style={iconBtn}>＋</button>
                  <button type="button" className="btn btn-outline-secondary px-2" title="Zoom out" onClick={() => setZoomLevel((z) => Math.max(z - 0.25, 0.5))} style={iconBtn}>－</button>
                  <button type="button" className="btn btn-outline-secondary px-2" title="Reset view" onClick={() => { setZoomLevel(1); setRotation(0); }} style={iconBtn}>Reset</button>
                  <button type="button" className="btn btn-outline-primary px-2" title="Print scanned copy" onClick={handlePrint} style={iconBtn}>🖨️ Print</button>
                </div>
              )}
            </div>

            <div
              className="flex-grow-1 d-flex align-items-center justify-content-center p-3"
              style={{ backgroundColor: '#F1F5F9', minHeight: 260, overflow: 'auto' }}
            >
              {isScanning ? (
                <div className="text-center p-4">
                  <div className="spinner-grow text-success mb-3" style={{ width: '3rem', height: '3rem' }} role="status" />
                  <h6 className="fw-bold text-dark mb-1">{scanStep || 'Scanning...'}</h6>
                  <p className="text-muted small mb-0">Keep the scanner lid closed while scanning.</p>
                </div>
              ) : scannedDoc ? (
                <div style={{ transform: `scale(${zoomLevel}) rotate(${rotation}deg)`, transition: 'transform 0.2s ease-in-out', transformOrigin: 'center center', maxWidth: '100%' }}>
                  <img
                    src={scannedDoc.previewBase64}
                    alt="Scanned Document Preview"
                    className="rounded bg-white"
                    style={{ maxWidth: '100%', maxHeight: 'calc(100vh - 380px)', minHeight: 200, objectFit: 'contain', border: '1px solid #CBD5E1', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}
                  />
                </div>
              ) : (
                <div className="text-center text-muted p-4">
                  <div
                    className="d-inline-flex align-items-center justify-content-center rounded-circle mb-3"
                    style={{ width: 72, height: 72, backgroundColor: '#E2E8F0', fontSize: '2rem' }}
                  >
                    📄
                  </div>
                  <h6 className="fw-bold text-secondary mb-1">Ready to scan</h6>
                  <p className="text-muted small mb-0" style={{ maxWidth: 320 }}>
                    Place the paper face-down on the glass, choose the document type, then click <b>Start Scan</b>.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ---------- Footer: the main actions are always visible here ---------- */}
        <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 px-4 py-3 border-top flex-shrink-0" style={{ backgroundColor: '#fff' }}>
          <div className="d-flex align-items-center gap-2">
            {scannedDoc && !isScanning && (
              <>
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={handleDownload} disabled={busy} style={{ borderRadius: 8 }}>
                  📥 Download JPG
                </button>
                <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setScannedDoc(null)} disabled={busy} style={{ borderRadius: 8 }}>
                  Discard
                </button>
              </>
            )}
          </div>

          <div className="d-flex align-items-center gap-2">
            <button type="button" className="btn btn-outline-secondary px-3" onClick={onClose} disabled={busy} style={{ borderRadius: 8 }}>
              Cancel
            </button>

            <button
              type="button"
              className={`btn px-4 fw-bold d-flex align-items-center gap-2 ${scannedDoc ? 'btn-outline-success' : 'btn-success'}`}
              onClick={handleStartScan}
              disabled={busy}
              style={{ borderRadius: 8, ...(scannedDoc ? {} : { backgroundColor: '#1D7A4C', borderColor: '#16603B' }) }}
            >
              {isScanning ? (
                <><span className="spinner-border spinner-border-sm" role="status"></span><span>Scanning...</span></>
              ) : (
                <span>{scannedDoc ? '🔁 Scan Again' : '📥 Start Scan'}</span>
              )}
            </button>

            {scannedDoc && (
              <button
                type="button"
                className="btn btn-success fw-bold px-4 d-flex align-items-center gap-2"
                onClick={handleAttachDocument}
                disabled={busy}
                style={{ backgroundColor: '#1D7A4C', borderColor: '#16603B', borderRadius: 8 }}
              >
                {isSaving ? (
                  <><span className="spinner-border spinner-border-sm" role="status"></span><span>Saving...</span></>
                ) : (
                  <span>💾 Attach to DC #{dcNo || 'Record'}</span>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
