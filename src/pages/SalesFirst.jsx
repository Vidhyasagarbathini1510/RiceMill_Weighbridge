import React, { useState, useEffect } from 'react';
import { api } from '../api/client.js';
import CameraPlayer from '../components/CameraPlayer.jsx';
import CameraPreviewModal from '../components/CameraPreviewModal.jsx';
import Loader from '../components/Loader.jsx';
import { captureCameraSnapshot } from '../utils/cameraSnapshot.js';
import { useToast } from '../context/ToastContext.jsx';
import { generateRiceSalesHtml, printRiceSlip } from '../utils/riceMillPrintTemplates.js';

export default function SalesFirst() {
  const { showToast } = useToast ? useToast() : { showToast: (m, t) => alert(`${t || 'INFO'}: ${m}`) };

  const [cameras, setCameras] = useState(null);
  const [previewCam, setPreviewCam] = useState(null);
  const [dcNum, setDcNum] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [tare, setTare] = useState('');
  const [remarks, setRemarks] = useState('');
  const [manualMode, setManualMode] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // After a successful save the form is frozen until the operator clicks "New Entry".
  const [isLocked, setIsLocked] = useState(false);
  // Slip HTML built when the record is saved; printed only when the operator clicks Print.
  const [savedSlipHtml, setSavedSlipHtml] = useState(null);

  useEffect(() => {
    api.cameras().then(setCameras).catch(() => setCameras([]));
    api.rice.getNextSalesDc().then(dc => setDcNum(dc)).catch(() => setDcNum('DC-1'));
  }, []);

  // Scale Listener for Tare
  useEffect(() => {
    if (!window.electronAPI) return;
    const unsubscribe = window.electronAPI.onNetronData((data) => {
      if (data && data.value) {
        const numeric = data.value.replace(/[^0-9.-]/g, '');
        if (numeric && !manualMode && !isLocked) {
          setTare(numeric);
        }
      }
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [manualMode, isLocked]);

  const handleSave = async (e) => {
    if (e) e.preventDefault();
    if (isLocked || isSaving) return;
    const cleanVehicle = (vehicleNo || '').trim().toUpperCase();
    if (!cleanVehicle || cleanVehicle.length < 3) {
      showToast('Please enter a valid Vehicle Number', 'error');
      return;
    }

    if (!tare || parseFloat(tare) <= 0) {
      showToast('Please capture or enter Tare Weight', 'warning');
      return;
    }

    setIsSaving(true);
    try {
      const snapshots = captureCameraSnapshot();
      const imagesPayload = {
        cam1: snapshots?.image_base64,
        cam2: snapshots?.image_base64_2
      };

      const recordData = {
        dc_num: dcNum,
        vehicle_no: cleanVehicle,
        tare: parseFloat(tare) || 0,
        remarks: remarks.trim(),
        operator: 'Admin',
        date_time_1: new Date().toLocaleString()
      };

      const res = await api.rice.saveSales1st(recordData, imagesPayload);
      if (res) {
        showToast(`Sales 1st Weighment (DC #${dcNum}) Saved Successfully!`, 'success');

        try {
          const companySettings = await api.rice.getRiceSettings();
          const slipHtml = generateRiceSalesHtml(
            { ...recordData, status: '1ST_PENDING', isFirstOnly: true },
            companySettings,
            [imagesPayload.cam1, imagesPayload.cam2].filter(Boolean)
          );
          setSavedSlipHtml(slipHtml);
        } catch (slipErr) {
          console.error('[SalesFirst] Slip build error:', slipErr);
        }

        // Freeze the saved values; "New Entry" clears them for the next vehicle.
        setIsLocked(true);
      }
    } catch (err) {
      console.error('[SalesFirst] Error saving:', err);
      showToast('Failed to save sales tare record', 'error');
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
    const nextDc = await api.rice.getNextSalesDc().catch(() => dcNum);
    setDcNum(nextDc);
    setVehicleNo('');
    setRemarks('');
    if (!manualMode) setTare('');
    setIsLocked(false);
  };

  // Keyboard shortcut F12
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'F12') {
        e.preventDefault();
        if (isLocked) handlePrint(); else handleSave();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dcNum, vehicleNo, tare, remarks, isLocked, isSaving, savedSlipHtml]);

  if (!cameras) return <Loader label="Loading Sales Weighbridge..." />;

  return (
    <div className="container-fluid p-3 animate-fade-in" style={{ fontFamily: 'Segoe UI, sans-serif' }}>

      <div className="row g-3">
        {/* Left Column: Form Details */}
        <div className="col-lg-6">
          <div className="card border-0 shadow-sm rounded-3 p-4 bg-white h-100">
            <form onSubmit={handleSave}>
              <fieldset disabled={isLocked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              <div className="mb-3">
                <label className="form-label small fw-bold text-secondary mb-1">DC NUM</label>
                <input 
                  type="text" 
                  className="form-control form-control-sm fw-bold bg-light" 
                  value={dcNum} 
                  onChange={e => setDcNum(e.target.value)} 
                  required 
                />
              </div>

              <div className="mb-4">
                <label className="form-label small fw-bold text-secondary mb-1">VEHICLE NO *</label>
                <input 
                  type="text" 
                  className="form-control form-control-lg fw-bold text-uppercase border-primary" 
                  value={vehicleNo} 
                  onChange={e => setVehicleNo(e.target.value.toUpperCase())} 
                  required 
                  autoFocus
                />
              </div>

              <div className="mb-4">
                <label className="form-label small fw-bold text-secondary mb-1">REMARKS</label>
                <input
                  type="text"
                  className="form-control form-control-sm"
                  value={remarks}
                  onChange={e => setRemarks(e.target.value)}
                />
              </div>

              {/* Tare Weight Box */}
              <div className="p-4 mb-4 rounded-3 text-center" style={{ background: '#e3f2fd', border: '2px solid #1976d2' }}>
                <div className="text-uppercase small fw-bold text-primary mb-1">TARE WEIGHT (1ST WEIGHMENT)</div>
                <div className="d-flex align-items-center justify-content-center gap-2">
                  <input 
                    type="number" 
                    step="any"
                    readOnly={!manualMode}
                    className="form-control text-center fw-black fs-1 border-0 bg-transparent text-dark" 
                    style={{ letterSpacing: '2px', fontWeight: '900', maxWidth: '300px' }}
                    value={tare} 
                    onChange={e => setTare(e.target.value)} 
                    required 
                  />
                  <span className="fs-3 fw-bold text-secondary">Kgs</span>
                </div>
              </div>
              </fieldset>

              {isLocked ? (
                <div className="d-flex align-items-center gap-3">
                  <span className="fw-bold text-success">✔ Saved — DC #{dcNum}</span>
                  <button type="button" onClick={handlePrint} disabled={!savedSlipHtml} className="btn btn-danger py-3 px-4 fw-bold shadow-sm">🖨️ Print</button>
                  <button type="button" onClick={handleNewEntry} autoFocus className="btn btn-primary flex-grow-1 py-3 fw-bold fs-6 shadow-sm">➕ New Entry</button>
                </div>
              ) : (
              <button 
                type="submit" 
                disabled={isSaving}
                className="btn btn-primary w-100 py-3 fw-bold fs-6 d-flex align-items-center justify-content-center gap-2 shadow-sm"
                style={{ backgroundColor: '#1565c0' }}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/>
                  <polyline points="17 21 17 13 7 13 7 21"/>
                </svg>
                <span>{isSaving ? 'Saving...' : '💾 Save (F12)'}</span>
              </button>
              )}
            </form>
          </div>
        </div>

        {/* Right Column: CCTV Cameras */}
        <div className="col-lg-6">
          <div className="card border-0 shadow-sm rounded-3 p-3 bg-white h-100">
            <div className="d-flex justify-content-between align-items-center mb-2 pb-1 border-bottom">
              <span className="fw-bold small text-secondary">LIVE CCTV CAMERAS</span>
              <span className="badge bg-primary bg-opacity-10 text-primary fw-bold">Live Stream</span>
            </div>

            <div className="row g-2">
              {cameras.length > 0 ? (
                cameras.slice(0, 4).map((cam, idx) => (
                  <div key={cam.id || idx} className="col-6">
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
                <div className="col-12 text-center py-5 text-muted small">No Cameras configured.</div>
              )}
            </div>
          </div>
        </div>
      </div>

      {previewCam && (
        <CameraPreviewModal camera={previewCam} onClose={() => setPreviewCam(null)} />
      )}
    </div>
  );
}
