import React, { useState, useEffect, useRef } from 'react';
import { api } from '../api/client.js';
import SuggestInput from '../components/SuggestInput.jsx';
import CameraPlayer from '../components/CameraPlayer.jsx';
import CameraPreviewModal from '../components/CameraPreviewModal.jsx';
import Loader from '../components/Loader.jsx';
import { captureCameraSnapshot } from '../utils/cameraSnapshot.js';
import { useToast } from '../context/ToastContext.jsx';
import { generateRiceOthersHtml, printRiceSlip } from '../utils/riceMillPrintTemplates.js';

export default function OthersWeighment() {
  const { showToast } = useToast ? useToast() : { showToast: (m, t) => alert(`${t || 'INFO'}: ${m}`) };

  const [cameras, setCameras] = useState(null);
  const [previewCam, setPreviewCam] = useState(null);
  const [liveScaleWeight, setLiveScaleWeight] = useState('0');

  // Form Fields (Exact 8 fields from screenshot)
  const [wtype, setWtype] = useState('SINGLE WEIGHMENT');
  const [dcNum, setDcNum] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [party, setParty] = useState('');
  const [material, setMaterial] = useState('');
  const [charges, setCharges] = useState('50');
  const [bags, setBags] = useState('');
  const [weight, setWeight] = useState('');
  const [remarks, setRemarks] = useState('');

  // Masters / Suggestions
  const [partiesList, setPartiesList] = useState([]);
  const [materialsList, setMaterialsList] = useState([]);

  // States
  const [manualMode, setManualMode] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // After a successful save the form is frozen until the operator clicks "New Entry".
  const [isLocked, setIsLocked] = useState(false);
  // Slip HTML built when the record is saved; printed only when the operator clicks Print.
  const [savedSlipHtml, setSavedSlipHtml] = useState(null);
  const vehicleInputRef = useRef(null);

  useEffect(() => {
    api.cameras().then(setCameras).catch(() => setCameras([]));
    api.rice.getNextOthersDc().then(dc => setDcNum(dc)).catch(() => setDcNum('DC-1'));
    api.rice.getMasters('party').then(p => setPartiesList(p || [])).catch(() => {});
    api.rice.getMasters('material').then(m => setMaterialsList(m || [])).catch(() => {});
  }, []);

  // Scale Listener for Live Weight and Weight input
  useEffect(() => {
    if (!window.electronAPI) return;
    const unsubscribe = window.electronAPI.onNetronData((data) => {
      if (data && data.value) {
        const rawVal = String(data.value);
        const numeric = rawVal.replace(/[^0-9.-]/g, '');
        if (isLocked) return;
        setLiveScaleWeight(rawVal);
        if (numeric && !manualMode) {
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
      showToast('Please capture or enter Weight', 'warning');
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
        wtype,
        vehicle_no: cleanVehicle,
        party: party.trim().toUpperCase() || 'CASH',
        material: material.trim().toUpperCase() || 'GENERAL',
        charges: parseFloat(charges) || 0,
        bags: parseInt(bags, 10) || 0,
        weight: parseFloat(weight) || 0,
        gross: parseFloat(weight) || 0,
        tare: 0,
        net: parseFloat(weight) || 0,
        remarks: remarks.trim(),
        operator: 'Admin',
        date_time: new Date().toLocaleString()
      };

      const savedRecord = await api.rice.saveOtherWeighment(recordData, imagesPayload);
      showToast(`Public Weighment (DC #${dcNum}) Saved Successfully!`, 'success');

      try {
        const companySettings = await api.rice.getRiceSettings();
        const slipHtml = generateRiceOthersHtml(
          savedRecord || recordData,
          companySettings,
          [savedRecord?.image_base64_1 || snapshots?.image_base64, savedRecord?.image_base64_2 || snapshots?.image_base64_2]
        );
        setSavedSlipHtml(slipHtml);
      } catch (slipErr) {
        console.error('[Slip] build error:', slipErr);
      }

      // Freeze the saved values; "New Entry" clears them for the next vehicle.
      setIsLocked(true);
    } catch (err) {
      console.error('[OthersWeighment] Error saving:', err);
      showToast('Failed to save weighment record', 'error');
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
    const nextDc = await api.rice.getNextOthersDc().catch(() => dcNum);
    setDcNum(nextDc);
    setVehicleNo('');
    setParty('');
    setMaterial('');
    setBags('');
    setCharges('50');
    setRemarks('');
    if (!manualMode) setWeight('');
    setIsLocked(false);
    setTimeout(() => vehicleInputRef.current?.focus(), 50);
  };

  // Keyboard shortcut F12
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'F12') {
        e.preventDefault();
        if (isLocked) handlePrint(); else handleSave('save');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dcNum, vehicleNo, weight, charges, wtype, party, material, bags, remarks, isLocked, isSaving, savedSlipHtml]);

  if (!cameras) return <Loader label="Loading Public Weighbridge..." />;

  return (
    <div className="container-fluid p-3 animate-fade-in" style={{ fontFamily: 'Segoe UI, sans-serif' }}>
      

      <div className="row g-3">
        {/* Left Column: Form Details Box */}
        <div className="col-lg-5 col-xl-4">
          <div className="card border-0 shadow-sm rounded-2 p-3 bg-white h-100">
            <form onSubmit={(e) => { e.preventDefault(); handleSave('save'); }}>
              <fieldset disabled={isLocked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              {/* Field 1: WType */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">WType</label>
                <div className="col-8">
                  <select 
                    className="form-select form-select-sm"
                    value={wtype} 
                    onChange={e => setWtype(e.target.value)}
                  >
                    <option value="SINGLE WEIGHMENT">SINGLE WEIGHMENT</option>
                    <option value="GROSS WEIGHMENT">GROSS WEIGHMENT</option>
                    <option value="TARE WEIGHMENT">TARE WEIGHMENT</option>
                    <option value="MISCELLANEOUS">MISCELLANEOUS</option>
                  </select>
                </div>
              </div>

              {/* Field 2: DC Num */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">DC Num</label>
                <div className="col-8">
                  <input 
                    type="text" 
                    className="form-control form-control-sm fw-bold bg-light" 
                    value={dcNum} 
                    onChange={e => setDcNum(e.target.value)} 
                    required 
                  />
                </div>
              </div>

              {/* Field 3: Vehicle */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Vehicle</label>
                <div className="col-8">
                  <input 
                    ref={vehicleInputRef}
                    type="text" 
                    className="form-control form-control-sm fw-bold text-uppercase border-success" 
                    value={vehicleNo} 
                    onChange={e => setVehicleNo(e.target.value.toUpperCase())} 
                    autoFocus
                    required 
                  />
                </div>
              </div>

              {/* Field 4: Party */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Party</label>
                <div className="col-8">
                  <SuggestInput className="text-uppercase"
                    value={party}
                    onChange={setParty}
                    options={partiesList}
                  />
                </div>
              </div>

              {/* Field 5: Material */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Material</label>
                <div className="col-8">
                  <SuggestInput className="text-uppercase"
                    value={material}
                    onChange={setMaterial}
                    options={materialsList}
                  />
                </div>
              </div>

              {/* Field 6: Charges */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Charges</label>
                <div className="col-8">
                  <input 
                    type="number" 
                    step="any"
                    className="form-control form-control-sm text-center fw-bold" 
                    value={charges} 
                    onChange={e => setCharges(e.target.value)} 
                  />
                </div>
              </div>

              {/* Field 7: Bags */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Bags</label>
                <div className="col-8">
                  <input 
                    type="number" 
                    className="form-control form-control-sm text-center fw-bold" 
                    value={bags} 
                    onChange={e => setBags(e.target.value)} 
                  />
                </div>
              </div>

              {/* Remarks */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Remarks</label>
                <div className="col-8">
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    value={remarks}
                    onChange={e => setRemarks(e.target.value)}
                  />
                </div>
              </div>

              {/* Field 8: Weight */}
              <div className="row align-items-center mb-4">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Weight</label>
                <div className="col-8">
                  <input 
                    type="number" 
                    step="any"
                    readOnly={!manualMode}
                    className={`form-control form-control-sm text-center fw-bolder ${manualMode ? 'bg-white border-warning' : 'bg-light border-success text-success'}`}
                    style={{ fontSize: '15px', fontWeight: '900' }}
                    value={weight} 
                    onChange={e => setWeight(e.target.value)} 
                    required 
                  />
                </div>
              </div>

              </fieldset>

              {/* 3 Buttons Grid: Save, Print, Print-PDF */}
              {isLocked ? (
              <div className="d-flex align-items-center gap-3 pt-2 border-top">
                <span className="small fw-bold text-success">✔ Saved — DC #{dcNum}</span>
                <button type="button" onClick={handlePrint} disabled={!savedSlipHtml} className="btn btn-danger px-4 py-2 fw-bold shadow-sm">🖨️ Print</button>
                    <button type="button" onClick={handleNewEntry} autoFocus className="btn btn-primary flex-grow-1 fw-bold shadow-sm">➕ New Entry</button>
              </div>
              ) : (
                <div className="pt-2 border-top"><button type="submit" disabled={isSaving} className="btn btn-success px-4 py-2 fw-bold shadow-sm w-100" style={{ backgroundColor: '#2e7d32', borderColor: '#2e7d32' }}>{isSaving ? 'Saving...' : '💾 Save (F12)'}</button></div>
              )}

            </form>
          </div>
        </div>

        {/* Right Column: CCTV Cameras */}
        <div className="col-lg-7 col-xl-8">
          <div className="card border-0 shadow-sm rounded-2 p-3 bg-white h-100">
            <div className="d-flex justify-content-between align-items-center mb-2 pb-1 border-bottom">
              <span className="fw-bold small text-secondary">LIVE CCTV CAMERAS</span>
              <span className="badge bg-success bg-opacity-10 text-success fw-bold">Live Stream</span>
            </div>

            <div className="row g-2">
              {cameras && cameras.length > 0 ? (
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

