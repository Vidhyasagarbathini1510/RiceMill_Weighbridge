import React, { useState, useEffect, useRef } from 'react';
import { api } from '../api/client.js';
import SuggestInput from '../components/SuggestInput.jsx';
import CameraPlayer from '../components/CameraPlayer.jsx';
import CameraPreviewModal from '../components/CameraPreviewModal.jsx';
import Loader from '../components/Loader.jsx';
import ScannerModal from '../components/ScannerModal.jsx';
import AttachedDocumentsTray from '../components/AttachedDocumentsTray.jsx';
import { captureCameraSnapshot } from '../utils/cameraSnapshot.js';
import { useToast } from '../context/ToastContext.jsx';
import { useScale } from '../context/ScaleContext.jsx';
import { generateRicePurchaseHtml, printRiceSlip } from '../utils/riceMillPrintTemplates.js';

export default function PurchaseFirst() {
  const { showToast } = useToast ? useToast() : { showToast: (m, t) => alert(`${t || 'INFO'}: ${m}`) };
  const { isConnected } = useScale ? useScale() : { isConnected: true };

  const [cameras, setCameras] = useState(null);
  const [previewCam, setPreviewCam] = useState(null);
  const [centers, setCenters] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [villages, setVillages] = useState([]);

  // Form State
  const [dcNum, setDcNum] = useState('');
  const [center, setCenter] = useState('Private');
  const [truckSheet, setTruckSheet] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [phone, setPhone] = useState('');
  const [supplier, setSupplier] = useState('');
  const [village, setVillage] = useState('');
  const [material, setMaterial] = useState('');
  const [oldBags, setOldBags] = useState(0);
  const [newBags, setNewBags] = useState(0);
  const [totalBags, setTotalBags] = useState(0);
  const [remarks, setRemarks] = useState('');
  const [hamali, setHamali] = useState(0);
  const [hamaliName, setHamaliName] = useState('');
  const [godown, setGodown] = useState('');
  const [godowns, setGodowns] = useState([]);
  const [hamaliNames, setHamaliNames] = useState([]);
  const [gross, setGross] = useState('');
  
  const [manualMode, setManualMode] = useState(false);
  const [scanDocChecked, setScanDocChecked] = useState(false);
  const [scannedDocBase64, setScannedDocBase64] = useState(null);
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // After a successful save the form is frozen until the operator clicks "New Entry".
  const [isLocked, setIsLocked] = useState(false);
  // Slip HTML built when the record is saved; printed only when the operator clicks Print.
  const [savedSlipHtml, setSavedSlipHtml] = useState(null);

  const fileInputRef = useRef(null);

  // Load initial data
  useEffect(() => {
    api.cameras().then(setCameras).catch(() => setCameras([]));

    // Get Next DC
    api.rice.getNextPurchaseDc().then(dc => setDcNum(dc)).catch(() => setDcNum('DC-1'));

    // Load Masters
    api.rice.getMasters('center').then(c => setCenters(c)).catch(() => {});
    api.rice.getMasters('material').then(m => setMaterials(m)).catch(() => {});
    api.rice.getMasters('supplier').then(s => setSuppliers(s)).catch(() => {});
    api.rice.getMasters('village').then(v => setVillages(v)).catch(() => {});
    api.rice.getMasters('godown').then(g => setGodowns(g)).catch(() => {});
    api.rice.getMasters('hamali_name').then(h => setHamaliNames(h)).catch(() => {});
  }, []);

  // Update total bags automatically when old/new bags change
  useEffect(() => {
    const sum = (parseInt(oldBags, 10) || 0) + (parseInt(newBags, 10) || 0);
    setTotalBags(sum);
  }, [oldBags, newBags]);

  // Scale Listener
  useEffect(() => {
    if (!window.electronAPI) return;
    const unsubscribe = window.electronAPI.onNetronData((data) => {
      if (data && data.value) {
        const numeric = data.value.replace(/[^0-9.-]/g, '');
        if (numeric && !manualMode && !isLocked) {
          setGross(numeric);
        }
      }
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [manualMode, isLocked]);

  // Handle supplier change to auto-populate phone/village if known
  const handleSupplierChange = (val) => {
    setSupplier(val);
    const match = suppliers.find(s => s.name.toUpperCase() === val.toUpperCase());
    if (match) {
      if (match.phone) setPhone(match.phone);
      if (match.address) setVillage(match.address);
    }
  };

  // Handle Document Scanner modal open & close
  const handleScanDocument = () => {
    setIsScannerOpen(true);
  };

  const handleScannerClose = () => {
    setIsScannerOpen(false);
    if (!scannedDocBase64) {
      setScanDocChecked(false);
    }
  };

  const handleDocumentAttached = (doc) => {
    if (doc?.previewBase64) {
      setScannedDocBase64(doc.previewBase64);
    }
    setScanDocChecked(true);
    showToast('Document scanned & attached successfully!', 'success');
  };

  const handleScanCheckboxChange = (e) => {
    if (e.target.checked) {
      setIsScannerOpen(true);
    } else {
      setScanDocChecked(false);
      setScannedDocBase64(null);
    }
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        setScannedDocBase64(event.target?.result);
        setScanDocChecked(true);
        showToast('Document attached successfully!', 'success');
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSave = async (e, shouldPrint = false) => {
    if (e && e.preventDefault) e.preventDefault();
    if (isLocked || isSaving) return;
    const cleanVehicle = (vehicleNo || '').trim().toUpperCase();
    if (!cleanVehicle || cleanVehicle.length < 3) {
      showToast('Please enter a valid Vehicle Number', 'error');
      return;
    }

    if (!gross || parseFloat(gross) <= 0) {
      showToast('Please capture or enter Gross Weight', 'warning');
      return;
    }

    if (!material || !material.trim()) {
      showToast('Please select the Material', 'warning');
      return;
    }

    setIsSaving(true);
    try {
      const snapshots = captureCameraSnapshot();
      const imagesPayload = {
        cam1: snapshots?.image_base64,
        cam2: snapshots?.image_base64_2,
        scan_doc: scannedDocBase64
      };

      const recordData = {
        dc_num: dcNum,
        center: center || 'Private',
        truck_sheet: truckSheet,
        vehicle_no: cleanVehicle,
        phone,
        supplier: supplier.trim().toUpperCase(),
        village: village.trim().toUpperCase(),
        material: material.trim().toUpperCase(),
        old_bags: parseInt(oldBags, 10) || 0,
        new_bags: parseInt(newBags, 10) || 0,
        bags: totalBags,
        remarks,
        hamali: parseFloat(hamali) || 0,
        hamali_name: hamaliName.trim().toUpperCase(),
        godown: godown.trim().toUpperCase(),
        gross: parseFloat(gross) || 0,
        operator: 'Admin',
        date_time_1: new Date().toLocaleString()
      };

      const res = await api.rice.savePurchase1st(recordData, imagesPayload);
      if (res) {
        showToast(`Purchase 1st Weighment (DC #${dcNum}) Saved Successfully!`, 'success');
        
        try {
          const companySettings = await api.rice.getRiceSettings();
          const slipHtml = generateRicePurchaseHtml(
            { ...recordData, status: '1ST_PENDING', isFirstOnly: true },
            companySettings,
            [imagesPayload.cam1, imagesPayload.cam2, imagesPayload.scan_doc].filter(Boolean)
          );
          setSavedSlipHtml(slipHtml);
        } catch (slipErr) {
          console.error('[PurchaseFirst] Slip build error:', slipErr);
        }

        // Freeze the saved values; "New Entry" clears them for the next vehicle.
        setIsLocked(true);
      }
    } catch (err) {
      console.error('[PurchaseFirst] Error saving:', err);
      showToast('Failed to save purchase record', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handlePrint = async () => {
    if (!savedSlipHtml) return;
    try {
      await printRiceSlip(savedSlipHtml);
    } catch (err) {
      console.error('[Print] Slip printing error:', err);
      showToast('Failed to print slip', 'error');
    }
  };

  const handleNewEntry = async () => {
    setSavedSlipHtml(null);
    const nextDc = await api.rice.getNextPurchaseDc().catch(() => dcNum);
    setDcNum(nextDc);
    setVehicleNo('');
    setTruckSheet('');
    setPhone('');
    setSupplier('');
    setVillage('');
    setOldBags(0);
    setNewBags(0);
    setTotalBags(0);
    setRemarks('');
    setHamali(0);
    setHamaliName('');
    setGodown('');
    setScannedDocBase64(null);
    setScanDocChecked(false);
    if (!manualMode) setGross('');
    setIsLocked(false);
  };

  // Keyboard shortcut: F12 for Save & Print, Enter for default
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'F12') {
        e.preventDefault();
        if (isLocked) handlePrint(); else handleSave(null, false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dcNum, vehicleNo, gross, oldBags, newBags, center, material, supplier, village, hamali, hamaliName, godown, scannedDocBase64, truckSheet, phone, remarks, totalBags, manualMode, isLocked, isSaving, savedSlipHtml]);

  if (!cameras) return <Loader label="Loading Purchase Weighbridge..." />;

  return (
    <div className="container-fluid p-3 animate-fade-in" style={{ fontFamily: 'Segoe UI, sans-serif' }}>
      {/* Hidden file input for document scanning */}
      <input 
        type="file" 
        ref={fileInputRef} 
        style={{ display: 'none' }} 
        accept="image/*,.pdf" 
        onChange={handleFileChange} 
      />


      <div className="row g-3">
        {/* Left: Form Details (3 of 4 columns) */}
        <div className="col-lg-9">
          <div className="card border-0 shadow-sm rounded-3 p-3 bg-white h-100">
            <form onSubmit={handleSave}>
              <fieldset disabled={isLocked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              <div className="row g-2 mb-2">
                <div className="col-md-3">
                  <label className="form-label small fw-bold text-secondary mb-1">DC NUM</label>
                  <input 
                    type="text" 
                    className="form-control form-control-sm fw-bold bg-light" 
                    value={dcNum} 
                    onChange={e => setDcNum(e.target.value)} 
                    required 
                  />
                </div>
                <div className="col-md-3">
                  <label className="form-label small fw-bold text-secondary mb-1">CENTER</label>
                  <select 
                    className="form-select form-select-sm"
                    value={center}
                    onChange={e => setCenter(e.target.value)}
                  >
                    <option value="Private">Private</option>
                    <option value="IKP">IKP</option>
                    <option value="PACS">PACS</option>
                    {centers && centers
                      .filter(c => !['Private', 'IKP', 'PACS', 'IKP Center'].includes(c.name))
                      .map(c => <option key={c.id} value={c.name}>{c.name}</option>)
                    }
                  </select>
                </div>
                <div className="col-md-3">
                  <label className="form-label small fw-bold text-secondary mb-1">TRUCK SHEET</label>
                  <input 
                    type="text" 
                    className="form-control form-control-sm" 
                    value={truckSheet} 
                    onChange={e => setTruckSheet(e.target.value)} 
                  />
                </div>
              
                <div className="col-md-3">
                  <label className="form-label small fw-bold text-secondary mb-1">VEHICLE NO *</label>
                  <input 
                    type="text" 
                    className="form-control form-control-sm fw-bold text-uppercase border-primary" 
                    value={vehicleNo} 
                    onChange={e => setVehicleNo(e.target.value.toUpperCase())} 
                    required 
                    autoFocus 
                  />
                </div>
                <div className="col-md-3">
                  <label className="form-label small fw-bold text-secondary mb-1">PHONE NUMBER</label>
                  <input 
                    type="text" 
                    className="form-control form-control-sm" 
                    value={phone} 
                    onChange={e => setPhone(e.target.value)} 
                  />
                </div>
              
                <div className="col-md-3">
                  <label className="form-label small fw-bold text-secondary mb-1">SUPPLIER / FARMER</label>
                  <SuggestInput className="text-uppercase"
                    value={supplier}
                    onChange={handleSupplierChange}
                    options={suppliers}
                  />
                </div>
                <div className="col-md-3">
                  <label className="form-label small fw-bold text-secondary mb-1">VILLAGE / MANDI</label>
                  <SuggestInput className="text-uppercase"
                    value={village}
                    onChange={setVillage}
                    options={villages}
                  />
                </div>
              
                <div className="col-md-3">
                  <label className="form-label small fw-bold text-secondary mb-1">MATERIAL</label>
                  <SuggestInput className="text-uppercase"
                    value={material}
                    placeholder="Select material"
                    onChange={setMaterial}
                    options={materials.length > 0 ? materials : ['PADDY', 'RAW PADDY', 'BOILED PADDY', 'BRAAN', 'RICE', 'BROKEN RICE', 'HUSK']}
                  />
                </div>
                <div className="col-md-3">
                  <label className="form-label small fw-bold text-secondary mb-1">GODOWN </label>
                  <SuggestInput className="text-uppercase fw-semibold"
                    value={godown}
                    onChange={setGodown}
                    options={godowns}
                  />
                </div>
              
                <div className="col-md-3">
                  <label className="form-label small fw-bold text-secondary mb-1">HAMALI (₹)</label>
                  <input 
                    type="number" 
                    step="any"
                    className="form-control form-control-sm" 
                    value={hamali} 
                    onChange={e => setHamali(e.target.value)} 
                  />
                </div>
                <div className="col-md-3">
                  <label className="form-label small fw-bold text-secondary mb-1">HAMALI NAME</label>
                  <SuggestInput className="text-uppercase"
                    value={hamaliName}
                    onChange={setHamaliName}
                    options={hamaliNames}
                  />
                </div>
                <div className="col-md-3">
                  <label className="form-label small fw-bold text-secondary mb-1">REMARKS</label>
                  <input 
                    type="text" 
                    className="form-control form-control-sm" 
                    value={remarks} 
                    onChange={e => setRemarks(e.target.value)} 
                  />
                </div>
              </div>

              <div className="row g-3 mb-3 align-items-stretch">
              <div className="col-md-6">
              {/* Bags Grid */}
              <div className="p-2 rounded bg-light border h-100 d-flex flex-column justify-content-center">
                <div className="row g-2 text-center">
                  <div className="col-4">
                    <label className="form-label small fw-semibold text-muted mb-1">OLD BAGS</label>
                    <input 
                      type="number" 
                      className="form-control form-control-sm text-center fw-bold" 
                      value={oldBags} 
                      onChange={e => setOldBags(e.target.value)} 
                    />
                  </div>
                  <div className="col-4">
                    <label className="form-label small fw-semibold text-muted mb-1">NEW BAGS</label>
                    <input 
                      type="number" 
                      className="form-control form-control-sm text-center fw-bold" 
                      value={newBags} 
                      onChange={e => setNewBags(e.target.value)} 
                    />
                  </div>
                  <div className="col-4">
                    <label className="form-label small fw-bold text-primary mb-1">TOTAL BAGS</label>
                    <input 
                      type="number" 
                      className="form-control form-control-sm text-center fw-bolder bg-white text-primary border-primary" 
                      value={totalBags} 
                      onChange={e => setTotalBags(parseInt(e.target.value, 10) || 0)} 
                    />
                  </div>
                </div>
              </div>

              </div>
              <div className="col-md-6">
              {/* Gross Weight Display / Input */}
              <div className="p-3 rounded-3 text-center h-100" style={{ background: '#f1f8e9', border: '2px solid #689f38' }}>
                <div className="text-uppercase small fw-bold text-success mb-1">1ST WEIGHMENT WEIGHT (GROSS / TARE)</div>
                <div className="d-flex align-items-center justify-content-center gap-2">
                  <input 
                    type="number" 
                    step="any"
                    readOnly={!manualMode}
                    className="form-control text-center fw-black fs-2 border-0 bg-transparent text-dark" 
                    style={{ letterSpacing: '2px', fontWeight: '900', maxWidth: '280px' }}
                    value={gross} 
                    onChange={e => setGross(e.target.value)} 
                    required 
                  />
                  <span className="fs-4 fw-bold text-secondary">Kgs</span>
                </div>
              </div>

              </div>
              </div>
              </fieldset>

              {/* Document Scanning and Save Bar */}
              <div className="d-flex align-items-center justify-content-between pt-2 border-top">
                <fieldset disabled={isLocked} className="d-flex align-items-center gap-2" style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
                  <div className="form-check mb-0">
                    <input 
                      className="form-check-input" 
                      type="checkbox" 
                      id="scanCheck" 
                      checked={scanDocChecked} 
                      onChange={handleScanCheckboxChange} 
                    />
                    <label className="form-check-label small fw-semibold" htmlFor="scanCheck" style={{ cursor: 'pointer' }}>
                      Scan Document
                    </label>
                  </div>
                  <button 
                    type="button" 
                    className={`btn btn-sm ${scannedDocBase64 ? 'btn-outline-success fw-semibold' : 'btn-outline-secondary'} d-flex align-items-center gap-1`}
                    onClick={handleScanDocument}
                    style={{ borderRadius: '6px' }}
                    title={scannedDocBase64 ? 'Document Attached - Click to view or re-scan' : 'Open scanner'}
                  >
                    {scannedDocBase64 ? (
                      <>
                        <span>✅</span>
                        <span>Attached (Re-Scan)</span>
                      </>
                    ) : (
                      <>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/>
                          <circle cx="12" cy="13" r="4"/>
                        </svg>
                        <span>Scan Document</span>
                      </>
                    )}
                  </button>
                </fieldset>

                {isLocked ? (
                  <div className="d-flex align-items-center gap-3">
                    <span className="small fw-bold text-success">✔ Saved — DC #{dcNum}</span>
                    <button type="button" onClick={handlePrint} disabled={!savedSlipHtml} className="btn btn-danger px-4 py-2 fw-bold shadow-sm">🖨️ Print</button>
                    <button
                      type="button"
                      onClick={handleNewEntry}
                      autoFocus
                      className="btn btn-primary px-4 py-2 fw-bold shadow-sm"
                    >
                      ➕ New Entry
                    </button>
                  </div>
                ) : (
                <button type="submit" disabled={isSaving} className="btn btn-success px-4 py-2 fw-bold shadow-sm" style={{ backgroundColor: '#2e7d32', borderColor: '#2e7d32' }}>{isSaving ? 'Saving...' : '💾 Save (F12)'}</button>
                )}
              </div>
            </form>
          </div>
        </div>

        {/* Right: CCTV (1 of 4 columns) — two cameras stacked, then scanned doc */}
        <div className="col-lg-3">
          <div className="card border-0 shadow-sm rounded-3 p-3 bg-white h-100">
            <div className="d-flex justify-content-between align-items-center mb-2 pb-1 border-bottom">
              <div className="d-flex align-items-center gap-2">
                <span className="fw-bold small text-secondary">LIVE CCTV SECURITY FEEDS</span>
                <span className="badge bg-success bg-opacity-10 text-success fw-bold">Live Stream</span>
              </div>
              <span className="small text-muted" style={{ fontSize: '11px' }}>
                {Math.min(cameras.length, 2)} of {cameras.length} Feeds
              </span>
            </div>

            <div className="row g-2">
              {cameras.length > 0 ? (
                cameras.slice(0, 2).map((cam, idx) => (
                  <div key={cam.id || idx} className="col-12">
                    <div 
                      className="camera-tile-card"
                      style={{ cursor: 'pointer' }}
                      onClick={() => setPreviewCam(cam)}
                      title="Click to Enlarge Live Preview"
                    >
                      <CameraPlayer camera={cam} mode="fmp4" objectFit="cover" />
                      <div className="camera-badge-live">Live</div>
                      <div className="camera-badge-name">
                        🎥 {cam.name || `Camera ${idx + 1}`} ⛶
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="col-12 text-center py-5 text-muted small">
                  No RTSP Cameras configured. Add cameras in Settings.
                </div>
              )}

              {/* Scanned Document Preview Box */}
              <div className="col-12">
                <div 
                  className="camera-tile-card bg-white"
                  style={{ border: '1px dashed #ced4da' }}
                >
                  {scannedDocBase64 ? (
                    <img 
                      src={scannedDocBase64} 
                      alt="Scanned Document" 
                      style={{ width: '100%', height: '100%', objectFit: 'contain' }} 
                    />
                  ) : (
                    <div className="text-center text-muted p-2">
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="mb-1 text-secondary opacity-75">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                        <polyline points="14 2 14 8 20 8"/>
                      </svg>
                      <div style={{ fontSize: '11px', fontWeight: '600', color: '#495057' }}>Scanned Document Preview</div>
                      <div className="text-muted" style={{ fontSize: '10px' }}>(Attach physical receipt)</div>
                    </div>
                  )}
                  <div className="camera-badge-name">
                    📄 Inward Document
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {previewCam && (
        <CameraPreviewModal camera={previewCam} onClose={() => setPreviewCam(null)} />
      )}

      {/* Samsung SCX-3401 Document Scanner Modal */}
      <ScannerModal
        isOpen={isScannerOpen}
        onClose={handleScannerClose}
        transactionType="PURCHASE"
        dcNo={dcNum || 'TEMP'}
        onDocumentAttached={handleDocumentAttached}
      />
    </div>
  );
}
