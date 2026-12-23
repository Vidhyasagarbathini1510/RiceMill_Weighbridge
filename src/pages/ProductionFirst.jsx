import React, { useState, useEffect, useRef } from 'react';
import { api } from '../api/client.js';
import SuggestInput from '../components/SuggestInput.jsx';
import CameraPlayer from '../components/CameraPlayer.jsx';
import CameraPreviewModal from '../components/CameraPreviewModal.jsx';
import Loader from '../components/Loader.jsx';
import { captureCameraSnapshot } from '../utils/cameraSnapshot.js';
import { useToast } from '../context/ToastContext.jsx';
import { generateRiceProductionHtml, printRiceSlip } from '../utils/riceMillPrintTemplates.js';

export default function ProductionFirst() {
  const { showToast } = useToast ? useToast() : { showToast: (m, t) => alert(`${t || 'INFO'}: ${m}`) };

  const [cameras, setCameras] = useState(null);
  const [godownsList, setGodownsList] = useState([]);
  const [previewCam, setPreviewCam] = useState(null);

  const [dcNum, setDcNum] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [material, setMaterial] = useState('');
  const [fromLocation, setFromLocation] = useState('');
  const [toLocation, setToLocation] = useState('');
  const [bags, setBags] = useState('');
  const [remarks, setRemarks] = useState('');
  const [weight, setWeight] = useState('');
  const [materialsList, setMaterialsList] = useState([]);

  const [manualMode, setManualMode] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // After a successful save the form is frozen until the operator clicks "New Entry".
  const [isLocked, setIsLocked] = useState(false);
  // Slip HTML built when the record is saved; printed only when the operator clicks Print.
  const [savedSlipHtml, setSavedSlipHtml] = useState(null);
  const vehicleInputRef = useRef(null);

  useEffect(() => {
    api.cameras().then(setCameras).catch(() => setCameras([]));
    api.rice.getNextProductionDc().then(dc => setDcNum(dc)).catch(() => setDcNum('DC-1'));
    api.rice.getMasters('material').then(m => setMaterialsList(m || [])).catch(() => {});
    api.rice.getMasters('godown').then(r => setGodownsList(r || [])).catch(() => {});
  }, []);

  // Scale Listener for 1st Weight
  useEffect(() => {
    if (!window.electronAPI) return;
    const unsubscribe = window.electronAPI.onNetronData((data) => {
      if (data && data.value) {
        const numeric = String(data.value).replace(/[^0-9.-]/g, '');
        if (numeric && !manualMode && !isLocked) {
          setWeight(numeric);
        }
      }
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [manualMode, isLocked]);

  const handleSave = async (actionType = 'save') => {
    if (isLocked || isSaving) return;
    const cleanVehicle = (vehicleNo || '').trim().toUpperCase();
    if (!cleanVehicle || cleanVehicle.length < 3) {
      showToast('Please enter a valid Vehicle Number', 'error');
      vehicleInputRef.current?.focus();
      return;
    }

    if (!weight || parseFloat(weight) <= 0) {
      showToast('Please capture or enter 1st Weight', 'warning');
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
        material: material.trim().toUpperCase(),
        from_location: fromLocation.trim().toUpperCase(),
        to_location: toLocation.trim().toUpperCase(),
        bags: parseInt(bags, 10) || 0,
        first_weight: parseFloat(weight) || 0,
        remarks: remarks.trim(),
        operator: 'Admin',
        date_time_1: new Date().toLocaleString()
      };

      const res = await api.rice.saveProduction1st(recordData, imagesPayload);
      const savedDc = res?.dc_num || dcNum;
      showToast(`Production 1st Weighment (DC #${savedDc}) Saved!`, 'success');

      try {
        const companySettings = await api.rice.getRiceSettings();
        const slipHtml = generateRiceProductionHtml(
          { ...recordData, dc_num: savedDc, status: '1ST_PENDING' },
          companySettings,
          [snapshots?.image_base64, snapshots?.image_base64_2].filter(Boolean)
        );
        setSavedSlipHtml(slipHtml);
      } catch (slipErr) {
        console.error('[Slip] build error:', slipErr);
      }

      // Freeze the saved values; "New Entry" clears them for the next vehicle.
      setIsLocked(true);
      setDcNum(savedDc);
    } catch (err) {
      console.error('[ProductionFirst] Error saving:', err);
      showToast('Failed to save production weighment', 'error');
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
    const nextDc = await api.rice.getNextProductionDc().catch(() => dcNum);
    setDcNum(nextDc);
    setVehicleNo('');
    setMaterial('');
    setFromLocation('');
    setToLocation('');
    setBags('');
    setRemarks('');
    if (!manualMode) setWeight('');
    setIsLocked(false);
    setTimeout(() => vehicleInputRef.current?.focus(), 50);
  };

  // Keyboard shortcut F12 for Save & Print
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'F12') {
        e.preventDefault();
        if (isLocked) handlePrint(); else handleSave('save');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dcNum, vehicleNo, material, fromLocation, toLocation, bags, remarks, weight, isLocked, isSaving, savedSlipHtml]);

  if (!cameras) return <Loader label="Loading Production 1st Weighment..." />;

  return (
    <div className="container-fluid p-3 animate-fade-in" style={{ fontFamily: 'Segoe UI, sans-serif' }}>
      <div className="row g-3">
        {/* Left Column: Form */}
        <div className="col-lg-6">
          <div className="card border-0 shadow-sm rounded-3 p-3 bg-white h-100">
            <form onSubmit={e => { e.preventDefault(); handleSave('save'); }}>
              <fieldset disabled={isLocked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              {/* Row 1: DC Num, Vehicle */}
              <div className="row g-2 mb-2">
                <div className="col-md-4">
                  <label className="form-label small fw-bold text-secondary mb-1">DC NUM</label>
                  <input
                    type="text"
                    className="form-control form-control-sm fw-bold bg-light"
                    value={dcNum}
                    onChange={e => setDcNum(e.target.value)}
                    required
                  />
                </div>
                <div className="col-md-8">
                  <label className="form-label small fw-bold text-secondary mb-1">VEHICLE *</label>
                  <input
                    ref={vehicleInputRef}
                    type="text"
                    className="form-control form-control-sm fw-bold text-uppercase border-primary"
                    value={vehicleNo}
                    onChange={e => setVehicleNo(e.target.value.toUpperCase())}
                    autoFocus
                    required
                  />
                </div>
              </div>

              {/* Row 2: Material, Bags */}
              <div className="row g-2 mb-2">
                <div className="col-md-8">
                  <label className="form-label small fw-bold text-secondary mb-1">MATERIAL</label>
                  <SuggestInput className="text-uppercase fw-bold text-success"
                    value={material}
                    onChange={setMaterial}
                    options={materialsList}
                  />
                </div>
                <div className="col-md-4">
                  <label className="form-label small fw-bold text-secondary mb-1">BAGS</label>
                  <input
                    type="number"
                    className="form-control form-control-sm text-center fw-bold"
                    value={bags}
                    onChange={e => setBags(e.target.value)}
                  />
                </div>
              </div>

              {/* Row 3: From, To */}
              <div className="row g-2 mb-2">
                <div className="col-md-6">
                  <label className="form-label small fw-bold text-secondary mb-1">FROM (GODOWN / SECTION)</label>
                  <SuggestInput className="text-uppercase"
                    value={fromLocation}
                    onChange={setFromLocation}
                    options={godownsList}
                  />
                </div>
                <div className="col-md-6">
                  <label className="form-label small fw-bold text-secondary mb-1">TO (GODOWN / SECTION)</label>
                  <SuggestInput className="text-uppercase"
                    value={toLocation}
                    onChange={setToLocation}
                    options={godownsList}
                  />
                </div>
              </div>

              {/* Row 4: Remarks */}
              <div className="row g-2 mb-3">
                <div className="col-12">
                  <label className="form-label small fw-bold text-secondary mb-1">REMARKS</label>
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    value={remarks}
                    onChange={e => setRemarks(e.target.value)}
                  />
                </div>
              </div>

              {/* 1st Weight Box */}
              <div className="p-3 mb-3 rounded-3 text-center" style={{ background: '#e0f2f1', border: '2px solid #00897b' }}>
                <div className="text-uppercase small fw-bold mb-1" style={{ color: '#00695c' }}>1ST WEIGHT</div>
                <div className="d-flex align-items-center justify-content-center gap-2">
                  <input
                    type="number"
                    step="any"
                    readOnly={!manualMode}
                    className="form-control text-center fw-black fs-1 border-0 bg-transparent text-dark"
                    style={{ letterSpacing: '2px', fontWeight: '900', maxWidth: '300px' }}
                    value={weight}
                    onChange={e => setWeight(e.target.value)}
                    required
                  />
                  <span className="fs-3 fw-bold text-secondary">Kgs</span>
                </div>
              </div>

              </fieldset>

              {/* Bottom Action Bar */}
              <div className="d-flex align-items-center justify-content-between pt-2 border-top">
                <div />

                {isLocked ? (
                  <div className="d-flex align-items-center gap-3">
                    <span className="small fw-bold text-success">✔ Saved — DC #{dcNum}</span>
                    <button type="button" onClick={handlePrint} disabled={!savedSlipHtml} className="btn btn-danger px-4 py-2 fw-bold shadow-sm">🖨️ Print</button>
                    <button type="button" onClick={handleNewEntry} autoFocus className="btn btn-primary px-4 py-2 fw-bold shadow-sm">➕ New Entry</button>
                  </div>
                ) : (
                <button type="submit" disabled={isSaving} className="btn btn-success px-4 py-2 fw-bold shadow-sm" style={{ backgroundColor: '#2e7d32', borderColor: '#2e7d32' }}>{isSaving ? 'Saving...' : '💾 Save (F12)'}</button>
                )}
              </div>
            </form>
          </div>
        </div>

        {/* Right Column: CCTV Cameras */}
        <div className="col-lg-6">
          <div className="card border-0 shadow-sm rounded-3 p-3 bg-white h-100">
            <div className="d-flex justify-content-between align-items-center mb-2 pb-1 border-bottom">
              <span className="fw-bold small text-secondary">LIVE CCTV CAMERAS</span>
              <span className="badge bg-success bg-opacity-10 text-success fw-bold">Live Stream</span>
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
