import React, { useState, useEffect, useRef } from 'react';
import { api } from '../api/client.js';
import SuggestInput from '../components/SuggestInput.jsx';
import CameraPlayer from '../components/CameraPlayer.jsx';
import CameraPreviewModal from '../components/CameraPreviewModal.jsx';
import Loader from '../components/Loader.jsx';
import DcSuggestInput from '../components/DcSuggestInput.jsx';
import { captureCameraSnapshot } from '../utils/cameraSnapshot.js';
import { useToast } from '../context/ToastContext.jsx';
import { generateRiceProductionHtml, printRiceSlip } from '../utils/riceMillPrintTemplates.js';

export default function ProductionSecond() {
  const { showToast } = useToast ? useToast() : { showToast: (m, t) => alert(`${t || 'INFO'}: ${m}`) };

  const [cameras, setCameras] = useState(null);
  const [materialsList, setMaterialsList] = useState([]);
  const [godownsList, setGodownsList] = useState([]);
  const [previewCam, setPreviewCam] = useState(null);
  const [pendingList, setPendingList] = useState([]);
  const [liveScaleWeight, setLiveScaleWeight] = useState('0');

  const [dcNum, setDcNum] = useState('');
  const [vehicleNo, setVehicleNo] = useState('');
  const [material, setMaterial] = useState('');
  const [fromLocation, setFromLocation] = useState('');
  const [toLocation, setToLocation] = useState('');
  const [bags, setBags] = useState('');
  const [remarks, setRemarks] = useState(''); // 1st weighment remarks (read-only here)
  const [remarks2, setRemarks2] = useState('');
  const [otherDeduction, setOtherDeduction] = useState('');
  const [firstWeight, setFirstWeight] = useState('');
  const [secondWeight, setSecondWeight] = useState('');

  const [ticketData, setTicketData] = useState(null);
  // Weights of the last saved ticket, held on screen until the next DC is entered
  const [frozenWeights, setFrozenWeights] = useState(null);
  const [manualMode, setManualMode] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // After a successful save the form is frozen until the operator clicks "New Entry".
  const [isLocked, setIsLocked] = useState(false);
  // Slip HTML built when the record is saved; printed only when the operator clicks Print.
  const [savedSlipHtml, setSavedSlipHtml] = useState(null);
  const dcInputRef = useRef(null);

  const loadPending = async () => {
    try {
      const list = await api.rice.getPendingProductions();
      setPendingList(list || []);
    } catch (e) {
      console.error('[ProductionSecond] Error loading pending:', e);
    }
  };

  useEffect(() => {
    api.cameras().then(setCameras).catch(() => setCameras([]));
    loadPending();
    api.rice.getMasters('material').then(r => setMaterialsList(r || [])).catch(() => {});
    api.rice.getMasters('godown').then(r => setGodownsList(r || [])).catch(() => {});
  }, []);

  // Scale Listener for 2nd Weight
  useEffect(() => {
    if (!window.electronAPI) return;
    const unsubscribe = window.electronAPI.onNetronData((data) => {
      if (data && data.value) {
        const rawVal = String(data.value);
        const numeric = rawVal.replace(/[^0-9.-]/g, '');
        if (isLocked) return;
        setLiveScaleWeight(rawVal);
        if (numeric && !manualMode) {
          setSecondWeight(numeric);
        }
      }
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [manualMode, isLocked]);

  const resetForm = () => {
    setTicketData(null);
    setVehicleNo('');
    setMaterial('');
    setFromLocation('');
    setToLocation('');
    setBags('');
    setRemarks('');
    setRemarks2('');
    setOtherDeduction('');
    setFirstWeight('');
  };

  const fetchDcDetails = async (dcValue) => {
    const cleanDc = String(dcValue || '').trim();
    if (!cleanDc) {
      resetForm();
      return;
    }

    try {
      const record = await api.rice.getProductionByDc(cleanDc, true);
      if (record && record.status === '1ST_PENDING') {
        setTicketData(record);
        setVehicleNo(record.vehicle_no || '');
        setMaterial(record.material || '');
        setFromLocation(record.from_location || '');
        setToLocation(record.to_location || '');
        setBags(String(record.bags || ''));
        setRemarks(record.remarks || '');
        setRemarks2(record.remarks_2 || '');
        setOtherDeduction(String(record.other_deduction || ''));
        setFirstWeight(String(record.first_weight || ''));
        showToast(`Loaded Production DC #${cleanDc} (${record.vehicle_no})`, 'success');
      } else if (record) {
        showToast(`DC #${cleanDc} is already completed. Use Duplicate Bills to reprint.`, 'warning');
      } else {
        showToast(`No pending record found for DC #${cleanDc}`, 'warning');
      }
    } catch (e) {
      console.error('[ProductionSecond] Error loading DC:', e);
      showToast('Error loading DC details', 'error');
    }
  };

  const handleDcChange = (val) => {
    setDcNum(val);
    if (String(val).trim()) setFrozenWeights(null);
    const match = pendingList.find(p => String(p.dc_num) === String(val).trim());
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

  const rawW1 = parseFloat(firstWeight || 0);
  const rawW2 = parseFloat(secondWeight || liveScaleWeight || 0);

  // Auto Swap: GROSS is ALWAYS the higher weight, TARE is ALWAYS the lower weight
  const hasBoth = rawW1 > 0 && rawW2 > 0;
  const grossWeight = hasBoth ? Math.max(rawW1, rawW2) : (rawW1 || rawW2 || 0);
  const tareWeight = hasBoth ? Math.min(rawW1, rawW2) : 0;
  const otherDeductionWeight = parseFloat(otherDeduction) || 0;
  // Until a DC (1st weight) is loaded, only the live scale weight is shown as Gross
  const nettWeight = hasBoth ? Math.max(0, grossWeight - tareWeight - otherDeductionWeight) : 0;

  const shownGross = frozenWeights ? frozenWeights.gross : grossWeight;
  const shownTare = frozenWeights ? frozenWeights.tare : tareWeight;
  const shownNett = frozenWeights ? frozenWeights.net : nettWeight;

  const handleSave = async (actionType = 'save') => {
    if (isLocked || isSaving) return;
    const cleanDc = String(dcNum || '').trim();
    if (!cleanDc || !ticketData) {
      showToast('Please enter or select a pending DC Number', 'warning');
      dcInputRef.current?.focus();
      return;
    }

    const cleanVehicle = (vehicleNo || '').trim().toUpperCase();
    if (!cleanVehicle || cleanVehicle.length < 3) {
      showToast('Please enter a valid Vehicle Number', 'error');
      return;
    }

    if (!hasBoth) {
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

      const payload = {
        dc_num: cleanDc,
        vehicle_no: cleanVehicle,
        material: material.trim().toUpperCase(),
        from_location: fromLocation.trim().toUpperCase(),
        to_location: toLocation.trim().toUpperCase(),
        bags: parseInt(bags, 10) || 0,
        second_weight: rawW2,
        other_deduction: otherDeductionWeight,
        remarks_2: remarks2.trim(),
        date_time_2: new Date().toLocaleString()
      };

      const completed = await api.rice.completeProduction2nd(payload, imagesPayload);
      showToast(`Production 2nd Weighment Completed (DC #${cleanDc})!`, 'success');
      setFrozenWeights({ gross: grossWeight, tare: tareWeight, net: nettWeight });

      try {
        const companySettings = await api.rice.getRiceSettings();
        const record = completed || {
          ...ticketData, ...payload,
          gross: grossWeight, tare: tareWeight, net: nettWeight, status: 'COMPLETED'
        };
        const slipHtml = generateRiceProductionHtml(
          record,
          companySettings,
          [
            record.image_base64_1, record.image_base64_2,
            record.image_base64_3 || snapshots?.image_base64,
            record.image_base64_4 || snapshots?.image_base64_2
          ].filter(Boolean)
        );
        setSavedSlipHtml(slipHtml);
      } catch (slipErr) {
        console.error('[Slip] build error:', slipErr);
      }

      // Freeze the saved values; "New Entry" clears them for the next vehicle.
      setIsLocked(true);
      loadPending();
    } catch (err) {
      console.error('[ProductionSecond] Error completing weighment:', err);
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
    resetForm();
    if (!manualMode) setSecondWeight('');
    setFrozenWeights(null);
    setIsLocked(false);
    setTimeout(() => dcInputRef.current?.focus(), 50);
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
  }, [dcNum, ticketData, vehicleNo, material, fromLocation, toLocation, bags, remarks2, otherDeduction, firstWeight, secondWeight, liveScaleWeight, isLocked, isSaving, savedSlipHtml]);

  if (!cameras) return <Loader label="Loading Production 2nd Weighment..." />;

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
                <div className="col-md-5">
                  <label className="form-label small fw-bold text-secondary mb-1">DC NUM</label>
                  <div className="input-group input-group-sm">
                    <DcSuggestInput
                      inputRef={dcInputRef}
                      className="form-control form-control-sm fw-bold bg-light"
                      value={dcNum}
                      onChange={handleDcChange}
                      onBlur={() => dcNum && fetchDcDetails(dcNum)}
                      onKeyDown={handleDcKeyDown}
                      items={pendingList.map(p => ({ key: p.id, value: p.dc_num, vehicle: p.vehicle_no, party: p.material, weightLabel: '1st ' + `${Number(p.first_weight || 0).toLocaleString()} kg` }))}
                      autoFocus
                      required
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary px-2"
                      onClick={() => fetchDcDetails(dcNum)}
                      title="Load DC"
                    >
                      🔍
                    </button>
                  </div>
                </div>
                <div className="col-md-7">
                  <label className="form-label small fw-bold text-secondary mb-1">VEHICLE *</label>
                  <input
                    type="text"
                    className="form-control form-control-sm fw-bold text-uppercase border-primary"
                    value={vehicleNo}
                    onChange={e => setVehicleNo(e.target.value.toUpperCase())}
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

              {/* Row 4: Other Deduction */}
              <div className="row g-2 mb-2">
                <div className="col-md-6">
                  <label className="form-label small fw-bold text-secondary mb-1">OTHER DEDUCTION (KG)</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="form-control form-control-sm text-center fw-bold text-danger"
                    value={otherDeduction}
                    onChange={e => setOtherDeduction(e.target.value)}
                  />
                </div>
              </div>

              {/* Row 5: 1st / 2nd Weighment Remarks */}
              <div className="row g-2 mb-2">
                <div className="col-md-6">
                  <label className="form-label small fw-bold text-secondary mb-1">1ST WT REMARKS</label>
                  <input
                    type="text"
                    className="form-control form-control-sm bg-light"
                    value={remarks}
                    readOnly
                  />
                </div>
                <div className="col-md-6">
                  <label className="form-label small fw-bold text-secondary mb-1">2ND WT REMARKS</label>
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    value={remarks2}
                    onChange={e => setRemarks2(e.target.value)}
                  />
                </div>
              </div>

              {/* Weights Box (Gross, Tare, Nett) */}
              <div className="p-2 mb-3 rounded-3 text-center" style={{ background: '#e0f2f1', border: '2px solid #00897b' }}>
                <div className="row g-2 align-items-center">
                  <div className="col-4 border-end">
                    <div className="text-uppercase small fw-bold text-secondary" style={{ fontSize: '11px' }}>
                      GROSS WEIGHT {!frozenWeights && hasBoth ? (rawW1 >= rawW2 ? '(1ST WT)' : '(2ND WT)') : ''}
                    </div>
                    <div className="fs-5 fw-bold text-dark">{shownGross ? `${shownGross.toLocaleString()} Kg` : '0 Kg'}</div>
                  </div>
                  <div className="col-4 border-end">
                    <div className="text-uppercase small fw-bold text-success" style={{ fontSize: '11px' }}>
                      TARE WEIGHT {frozenWeights ? '' : hasBoth ? (rawW1 < rawW2 ? '(1ST WT)' : '(2ND WT)') : '(2ND WT)'}
                    </div>
                    <div className="d-flex align-items-center justify-content-center">
                      <input
                        type="number"
                        step="any"
                        readOnly={!manualMode || !!frozenWeights}
                        className="form-control text-center fw-black fs-4 border-0 bg-transparent text-success p-0"
                        style={{ fontWeight: '900', maxWidth: '120px' }}
                        value={frozenWeights ? shownTare : manualMode ? secondWeight : (hasBoth ? tareWeight : 0)}
                        onChange={e => setSecondWeight(e.target.value)}
                      />
                      <span className="small fw-bold text-secondary ms-1">Kg</span>
                    </div>
                  </div>
                  <div className="col-4">
                    <div className="text-uppercase small fw-bold text-primary" style={{ fontSize: '11px' }}>NETT WEIGHT</div>
                    <div className="fs-5 fw-black text-primary" style={{ fontWeight: '900' }}>{shownNett.toLocaleString()} Kg</div>
                  </div>
                </div>
              </div>

              </fieldset>

              {/* Bottom Action Bar */}
              <div className="d-flex align-items-center justify-content-between pt-2 border-top">
                <fieldset disabled={isLocked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
                <div className="form-check form-switch mb-0">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id="manualProductionTareToggle"
                    checked={manualMode}
                    onChange={e => setManualMode(e.target.checked)}
                  />
                  <label className="form-check-label small fw-semibold" htmlFor="manualProductionTareToggle">Manual 2nd Weight</label>
                </div>
                </fieldset>

                {isLocked ? (
                  <div className="d-flex align-items-center gap-3">
                    <span className="small fw-bold text-success">✔ Saved — DC #{dcNum}</span>
                    <button type="button" onClick={handlePrint} disabled={!savedSlipHtml} className="btn btn-danger px-4 py-2 fw-bold shadow-sm">🖨️ Print</button>
                    <button type="button" onClick={handleNewEntry} autoFocus className="btn btn-primary px-4 py-2 fw-bold shadow-sm">➕ New Entry</button>
                  </div>
                ) : (
                <button type="submit" disabled={isSaving || !dcNum} className="btn btn-success px-4 py-2 fw-bold shadow-sm" style={{ backgroundColor: '#2e7d32', borderColor: '#2e7d32' }}>{isSaving ? 'Saving...' : '💾 Save (F12)'}</button>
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
