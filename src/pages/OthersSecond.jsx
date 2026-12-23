import React, { useState, useEffect, useRef } from 'react';
import { api } from '../api/client.js';
import SuggestInput from '../components/SuggestInput.jsx';
import CameraPlayer from '../components/CameraPlayer.jsx';
import CameraPreviewModal from '../components/CameraPreviewModal.jsx';
import Loader from '../components/Loader.jsx';
import DcSuggestInput from '../components/DcSuggestInput.jsx';
import { captureCameraSnapshot } from '../utils/cameraSnapshot.js';
import { useToast } from '../context/ToastContext.jsx';
import { generateRiceOthersHtml, printRiceSlip } from '../utils/riceMillPrintTemplates.js';

export default function OthersSecond() {
  const { showToast } = useToast ? useToast() : { showToast: (m, t) => alert(`${t || 'INFO'}: ${m}`) };

  const [cameras, setCameras] = useState(null);
  const [partiesList, setPartiesList] = useState([]);
  const [materialsList, setMaterialsList] = useState([]);
  const [previewCam, setPreviewCam] = useState(null);
  const [liveScaleWeight, setLiveScaleWeight] = useState('0');
  const [recentList, setRecentList] = useState([]);

  // Form Fields (Exact 9 fields from screenshot)
  const [dcNum, setDcNum] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [party, setParty] = useState('');
  const [material, setMaterial] = useState('');
  const [charges, setCharges] = useState('50');
  const [bags, setBags] = useState('');
  const [gross, setGross] = useState('');
  const [tare, setTare] = useState('');
  const [otherDeduction, setOtherDeduction] = useState('');
  const [remarks, setRemarks] = useState(''); // 1st weighment remarks (read-only here)
  const [remarks2, setRemarks2] = useState('');
  const [ticketData, setTicketData] = useState(null);

  // States
  const [manualMode, setManualMode] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // After a successful save the form is frozen until the operator clicks "New Entry".
  const [isLocked, setIsLocked] = useState(false);
  // Slip HTML built when the record is saved; printed only when the operator clicks Print.
  const [savedSlipHtml, setSavedSlipHtml] = useState(null);
  const dcInputRef = useRef(null);

  // Load Initial Data
  const loadRecent = async () => {
    try {
      const list = await api.rice.getOtherList({});
      setRecentList(list || []);
    } catch (e) {
      console.error('[OthersSecond] Error loading list:', e);
    }
  };

  useEffect(() => {
    api.cameras().then(setCameras).catch(() => setCameras([]));
    loadRecent();
    api.rice.getMasters('party').then(r => setPartiesList(r || [])).catch(() => {});
    api.rice.getMasters('material').then(r => setMaterialsList(r || [])).catch(() => {});
  }, []);

  // Scale Listener for Tare / 2nd Weight
  useEffect(() => {
    if (!window.electronAPI) return;
    const unsubscribe = window.electronAPI.onNetronData((data) => {
      if (data && data.value) {
        const rawVal = String(data.value);
        const numeric = rawVal.replace(/[^0-9.-]/g, '');
        if (isLocked) return;
        setLiveScaleWeight(rawVal);
        if (numeric && !manualMode) {
          setTare(numeric);
        }
      }
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [manualMode, isLocked]);

  // Load DC details
  const fetchDcDetails = async (dcValue) => {
    const cleanDc = String(dcValue || '').trim();
    if (!cleanDc) {
      setTicketData(null);
      setVehicleNo('');
      setGross('');
      return;
    }

    try {
      const record = await api.rice.getOtherByDc(cleanDc, true);
      if (record) {
        setTicketData(record);
        setVehicleNo(record.vehicle_no || '');
        setParty(record.party || '');
        setMaterial(record.material || '');
        setCharges(String(record.charges || 50));
        setBags(String(record.bags || ''));
        setRemarks(record.remarks || '');
        // If 1st weighment was Gross, set gross
        setGross(String(record.gross || record.weight || ''));
        showToast(`Loaded Public DC #${cleanDc} (${record.vehicle_no})`, 'success');
      } else {
        showToast(`No record found for DC #${cleanDc}`, 'warning');
      }
    } catch (e) {
      console.error('[OthersSecond] Error loading DC:', e);
      showToast('Error loading DC details', 'error');
    }
  };

  const handleDcChange = (val) => {
    setDcNum(val);
    const match = recentList.find(r => String(r.dc_num) === String(val).trim());
    if (match) {
      fetchDcDetails(match.dc_num);
    }
  };

  const handleDcKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      fetchDcDetails(dcNum);
    }
  };

  const rawW1 = parseFloat(gross || 0);
  const rawW2 = parseFloat(tare || liveScaleWeight || 0);

  // Auto Swap: GROSS is ALWAYS the higher weight, TARE is ALWAYS the lower weight
  const hasBoth = rawW1 > 0 && rawW2 > 0;
  const grossWeight = hasBoth ? Math.max(rawW1, rawW2) : (rawW1 || rawW2 || 0);
  const tareWeight = hasBoth ? Math.min(rawW1, rawW2) : 0;
  const otherDeductionWeight = parseFloat(otherDeduction) || 0;
  const nettWeight = Math.max(0, grossWeight - tareWeight - otherDeductionWeight);

  const handleSave = async (actionType = 'save') => {
    if (isLocked || isSaving) return;
    const cleanDc = String(dcNum || '').trim();
    if (!cleanDc) {
      showToast('Please enter or select a DC Number', 'warning');
      dcInputRef.current?.focus();
      return;
    }

    const cleanVehicle = (vehicleNo || '').trim().toUpperCase();
    if (!cleanVehicle || cleanVehicle.length < 3) {
      showToast('Please enter a valid Vehicle Number', 'error');
      return;
    }

    if (grossWeight <= 0 || tareWeight <= 0) {
      showToast('Both 1st weighment and 2nd weighment weights are required', 'warning');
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
        dc_num: cleanDc,
        wtype: 'SECOND WEIGHMENT',
        vehicle_no: cleanVehicle,
        party: party.trim().toUpperCase() || 'CASH',
        material: material.trim().toUpperCase() || 'GENERAL',
        charges: parseFloat(charges) || 0,
        bags: parseInt(bags, 10) || 0,
        weight: nettWeight,
        gross: grossWeight,
        tare: tareWeight,
        other_deduction: otherDeductionWeight,
        net: nettWeight,
        remarks: remarks || '',
        remarks_2: remarks2.trim(),
        operator: 'Admin',
        date_time: new Date().toLocaleString()
      };

      const savedRecord = await api.rice.saveOtherWeighment(recordData, imagesPayload);
      showToast(`Public 2nd Weighment (DC #${cleanDc}) Completed!`, 'success');

      try {
        const companySettings = await api.rice.getRiceSettings();
        const slipHtml = generateRiceOthersHtml(
          savedRecord || recordData,
          companySettings,
          [
            // 1st weighment cameras, then the 2nd weighment cameras
            savedRecord?.image_base64_1,
            savedRecord?.image_base64_2,
            savedRecord?.image_base64_3 || snapshots?.image_base64,
            savedRecord?.image_base64_4 || snapshots?.image_base64_2
          ].filter(Boolean)
        );
        setSavedSlipHtml(slipHtml);
      } catch (slipErr) {
        console.error('[Slip] build error:', slipErr);
      }

      // Freeze the saved values; "New Entry" clears them for the next vehicle.
      setIsLocked(true);
      loadRecent();
    } catch (err) {
      console.error('[OthersSecond] Error completing weighment:', err);
      showToast('Failed to complete 2nd weighment', 'error');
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

  const handleNewEntry = () => {
    setSavedSlipHtml(null);
    setDcNum('');
    setVehicleNo('');
    setParty('');
    setMaterial('');
    setBags('');
    setOtherDeduction('');
    setRemarks('');
    setRemarks2('');
    setGross('');
    if (!manualMode) setTare('');
    setTicketData(null);
    setIsLocked(false);
    setTimeout(() => dcInputRef.current?.focus(), 50);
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
  }, [dcNum, vehicleNo, gross, tare, otherDeduction, remarks, remarks2, charges, party, material, bags, isLocked, isSaving, savedSlipHtml]);

  if (!cameras) return <Loader label="Loading Public 2nd Weighment..." />;

  return (
    <div className="container-fluid p-3 animate-fade-in" style={{ fontFamily: 'Segoe UI, sans-serif' }}>
      

      <div className="row g-3">
        {/* Left Column: Form Details Box */}
        <div className="col-lg-5 col-xl-4">
          <div className="card border-0 shadow-sm rounded-2 p-3 bg-white h-100">
            <form onSubmit={(e) => { e.preventDefault(); handleSave('save'); }}>
              <fieldset disabled={isLocked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              {/* Field 1: DC Num */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">DC Num</label>
                <div className="col-8">
                  <div className="input-group input-group-sm">
                    <DcSuggestInput 
                      inputRef={dcInputRef}
                      className="form-control fw-bold border-success text-success" 
                      value={dcNum} 
                      onChange={handleDcChange} 
                      onBlur={() => dcNum && fetchDcDetails(dcNum)}
                      onKeyDown={handleDcKeyDown}
                      items={recentList.map(r => ({ key: r.id, value: r.dc_num, vehicle: r.vehicle_no, party: r.party, weightLabel: `${Number(r.gross || r.weight || 0).toLocaleString()} kg` }))}
                      autoFocus
                      required 
                    />
                    <button 
                      type="button" 
                      className="btn btn-outline-success" 
                      onClick={() => fetchDcDetails(dcNum)}
                      title="Load DC Details"
                    >
                      🔍
                    </button>
                  </div>
                </div>
              </div>

              {/* Field 2: Vehicle */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Vehicle</label>
                <div className="col-8">
                  <input 
                    type="text" 
                    className="form-control form-control-sm fw-bold text-uppercase bg-light" 
                    value={vehicleNo} 
                    onChange={e => setVehicleNo(e.target.value.toUpperCase())} 
                    required 
                  />
                </div>
              </div>

              {/* Field 3: Party */}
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

              {/* Field 4: Material */}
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

              {/* Field 5: Charges */}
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

              {/* Field 6: Bags */}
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

              {/* Other Deduction (Kg) */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Other Ded.</label>
                <div className="col-8">
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="form-control form-control-sm text-center fw-bold text-danger"
                    value={otherDeduction}
                    onChange={e => setOtherDeduction(e.target.value)}
                    placeholder="Kg"
                  />
                </div>
              </div>

              {/* Field 7: Gross */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Gross</label>
                <div className="col-8">
                  <input 
                    type="number" 
                    step="any"
                    className="form-control form-control-sm text-center fw-bold bg-light" 
                    value={grossWeight > 0 ? grossWeight : gross} 
                    onChange={e => setGross(e.target.value)} 
                    required 
                  />
                </div>
              </div>

              {/* Field 8: Tare */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Tare</label>
                <div className="col-8">
                  <input 
                    type="number" 
                    step="any"
                    readOnly={!manualMode}
                    className={`form-control form-control-sm text-center fw-bolder ${manualMode ? 'bg-white border-warning' : 'bg-light border-success text-success'}`}
                    value={manualMode ? tare : (hasBoth ? tareWeight : tare)} 
                    onChange={e => setTare(e.target.value)} 
                    required 
                  />
                </div>
              </div>

              {/* 1st / 2nd Weighment Remarks */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">1st Remarks</label>
                <div className="col-8">
                  <input
                    type="text"
                    className="form-control form-control-sm bg-light"
                    value={remarks}
                    readOnly
                  />
                </div>
              </div>
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">2nd Remarks</label>
                <div className="col-8">
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    value={remarks2}
                    onChange={e => setRemarks2(e.target.value)}
                  />
                </div>
              </div>

              {/* Field 9: Nett (Gross - Tare) */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Nett</label>
                <div className="col-8">
                  <input 
                    type="text" 
                    className="form-control form-control-sm text-center fw-bolder bg-light text-primary border-primary" 
                    style={{ fontSize: '15px', fontWeight: '900' }}
                    value={Math.max(0, grossWeight - tareWeight).toLocaleString() + ' Kg'} 
                    readOnly 
                  />
                </div>
              </div>

              {/* Final weight = Nett - Other Ded. (this is the value saved as net) */}
              <div className="row align-items-center mb-4">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Final Weight</label>
                <div className="col-8">
                  <input type="text" className="form-control form-control-sm text-center fw-bolder bg-light text-success border-success" style={{ fontSize: '15px', fontWeight: '900' }} value={nettWeight.toLocaleString() + ' Kg'} readOnly />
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
                <div className="pt-2 border-top"><button type="submit" disabled={isSaving || !dcNum} className="btn btn-success px-4 py-2 fw-bold shadow-sm w-100" style={{ backgroundColor: '#2e7d32', borderColor: '#2e7d32' }}>{isSaving ? 'Saving...' : '💾 Save (F12)'}</button></div>
              )}

              {/* Manual Mode Toggle Switch */}
              <fieldset disabled={isLocked} className="d-flex justify-content-center mt-3" style={{ border: 0, padding: 0, minWidth: 0 }}>
                <div className="form-check form-switch mb-0">
                  <input 
                    className="form-check-input" 
                    type="checkbox" 
                    id="manualOthersTareToggle" 
                    checked={manualMode} 
                    onChange={e => setManualMode(e.target.checked)} 
                  />
                  <label className="form-check-label small fw-semibold text-muted" htmlFor="manualOthersTareToggle">
                    Manual Tare Entry
                  </label>
                </div>
              </fieldset>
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
