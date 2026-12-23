import React, { useState, useEffect, useRef } from 'react';
import { api } from '../api/client.js';
import SuggestInput from '../components/SuggestInput.jsx';
import CameraPlayer from '../components/CameraPlayer.jsx';
import CameraPreviewModal from '../components/CameraPreviewModal.jsx';
import Loader from '../components/Loader.jsx';
import DcSuggestInput from '../components/DcSuggestInput.jsx';
import { captureCameraSnapshot } from '../utils/cameraSnapshot.js';
import { useToast } from '../context/ToastContext.jsx';
import { generateRiceSalesHtml, printRiceSlip } from '../utils/riceMillPrintTemplates.js';

export default function SalesSecond() {
  const { showToast } = useToast ? useToast() : { showToast: (m, t) => alert(`${t || 'INFO'}: ${m}`) };

  const [cameras, setCameras] = useState(null);
  const [previewCam, setPreviewCam] = useState(null);
  const [pendingList, setPendingList] = useState([]);
  const [liveScaleWeight, setLiveScaleWeight] = useState('0');

  // Form Fields (matching exact 11 fields)
  const [dcNum, setDcNum] = useState('');
  const [center, setCenter] = useState('Private');
  const [vehicleNo, setVehicleNo] = useState('');
  const [party, setParty] = useState('');
  const [material, setMaterial] = useState('');
  const [bags, setBags] = useState('');
  const [bagsWt, setBagsWt] = useState('');
  const [hamali, setHamali] = useState('');
  const [gross, setGross] = useState('');
  const [tare, setTare] = useState('');
  const [otherDeduction, setOtherDeduction] = useState('');
  const [remarks, setRemarks] = useState(''); // 1st weighment remarks (read-only here)
  const [remarks2, setRemarks2] = useState('');

  // Masters & Settings
  const [centers, setCenters] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [parties, setParties] = useState([]);
  const [defaultBagRate, setDefaultBagRate] = useState(0.58);
  const [ticketData, setTicketData] = useState(null);

  // Modes
  const [manualMode, setManualMode] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // After a successful save the form is frozen until the operator clicks "New Entry".
  const [isLocked, setIsLocked] = useState(false);
  // Slip HTML built when the record is saved; printed only when the operator clicks Print.
  const [savedSlipHtml, setSavedSlipHtml] = useState(null);
  const dcInputRef = useRef(null);

  // Load Initial Data
  const loadPending = async () => {
    try {
      const list = await api.rice.getPendingSales();
      setPendingList(list || []);
    } catch (e) {
      console.error('[SalesSecond] Error loading pending:', e);
    }
  };

  useEffect(() => {
    api.cameras().then(setCameras).catch(() => setCameras([]));
    api.rice.getMasters('center').then(c => {
      if (c && c.length > 0) setCenters(c);
      else setCenters([{ id: 1, name: 'Private' }, { id: 2, name: 'FSC' }, { id: 3, name: 'Civil Supplies' }, { id: 4, name: 'FCI' }]);
    }).catch(() => {});

    api.rice.getMasters('material').then(m => {
      if (m && m.length > 0) setMaterials(m);
      else setMaterials([{ id: 1, name: 'RICE' }, { id: 2, name: 'BROKEN RICE' }, { id: 3, name: 'BRAN' }, { id: 4, name: 'HUSK' }, { id: 5, name: 'SONA MASOORI RICE' }]);
    }).catch(() => {});

    api.rice.getMasters('party').then(p => setParties(p || [])).catch(() => {});
    
    api.rice.getRiceSettings().then(s => {
      if (s?.default_bag_tare_wt) {
        setDefaultBagRate(parseFloat(s.default_bag_tare_wt) || 0.58);
      }
    }).catch(() => {});

    loadPending();
  }, []);

  // Scale Listener for Gross Weight & Top Display
  useEffect(() => {
    if (!window.electronAPI) return;
    const unsubscribe = window.electronAPI.onNetronData((data) => {
      if (data && data.value) {
        const rawVal = String(data.value);
        const numeric = rawVal.replace(/[^0-9.-]/g, '');
        if (!isLocked) setLiveScaleWeight(rawVal);
        if (numeric && !manualMode && !isLocked) {
          setGross(numeric);
        }
      }
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [manualMode, isLocked]);

  // Handle DC Number Selection or Direct Input Lookup
  const fetchDcDetails = async (dcValue) => {
    const cleanDc = String(dcValue || '').trim();
    if (!cleanDc) {
      setTicketData(null);
      setVehicleNo('');
      setTare('');
      return;
    }

    try {
      const record = await api.rice.getSalesByDc(cleanDc, true);
      if (record) {
        setTicketData(record);
        setVehicleNo(record.vehicle_no || '');
        setTare(String(record.tare || '0'));
        if (record.center) setCenter(record.center);
        if (record.party) setParty(record.party);
        if (record.material) setMaterial(record.material);
        if (record.bags) {
          setBags(String(record.bags));
          // Bags Wt is entered by the operator; only a value that was already saved is shown
          setBagsWt(record.bags_wt ? String(record.bags_wt) : '');
        }
        if (record.hamali) setHamali(String(record.hamali));
        setOtherDeduction(String(record.other_deduction || ''));
        setRemarks(record.remarks || '');
        setRemarks2(record.remarks_2 || '');
        showToast(`Loaded DC #${cleanDc} - Vehicle: ${record.vehicle_no}`, 'success');
      } else {
        showToast(`No record found for DC #${cleanDc}`, 'warning');
      }
    } catch (e) {
      console.error('[SalesSecond] Error fetching DC:', e);
      showToast('Error loading DC details', 'error');
    }
  };

  const handleDcChange = (val) => {
    setDcNum(val);
    // If selecting from pending or exact match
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

  // Changing the bags count no longer touches Bags Wt: the operator enters it by hand
  const handleBagsChange = (val) => {
    setBags(val);
  };

  const rawLive = parseFloat(gross || liveScaleWeight || 0);
  const raw1st = parseFloat(tare || ticketData?.tare || 0);

  // Auto Swap: GROSS is ALWAYS the higher weight, TARE is ALWAYS the lower weight
  const hasBothWeights = rawLive > 0 && raw1st > 0;
  const grossWeight = hasBothWeights ? Math.max(rawLive, raw1st) : (rawLive || raw1st || 0);
  const tareWeight = hasBothWeights ? Math.min(rawLive, raw1st) : 0;
  const bagDeduction = parseFloat(bagsWt || 0);
  const otherDeductionWeight = parseFloat(otherDeduction) || 0;
  const nettWeight = Math.max(0, grossWeight - tareWeight - otherDeductionWeight); // bag weight is NOT deducted

  const handleSaveAndPrint = async (shouldPrint = true) => {
    if (isLocked || isSaving) return;
    const cleanDc = String(dcNum || '').trim();
    if (!cleanDc) {
      showToast('Please enter or select a DC Number', 'warning');
      dcInputRef.current?.focus();
      return;
    }

    if (!vehicleNo) {
      showToast('Vehicle Number is required. Please select a valid DC.', 'warning');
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

      const updatedPayload = {
        dc_num: cleanDc,
        center: center || 'Private',
        vehicle_no: (vehicleNo || '').trim().toUpperCase(),
        party: (party || 'CASH SALE').trim().toUpperCase(),
        material: (material || 'RICE').trim().toUpperCase(),
        bags: parseInt(bags, 10) || 0,
        bags_wt: bagDeduction,
        other_deduction: otherDeductionWeight,
        hamali: parseFloat(hamali) || 0,
        gross: grossWeight,
        tare: tareWeight,
        net: nettWeight,
        remarks: remarks || '',
        remarks_2: remarks2.trim(),
        date_time_2: new Date().toLocaleString()
      };

      const completedRecord = await api.rice.completeSales2nd(updatedPayload, imagesPayload);
      showToast(`Sales 2nd Weighment Completed (DC #${cleanDc})!`, 'success');

      try {
        const companySettings = await api.rice.getRiceSettings();
        const slipHtml = generateRiceSalesHtml(
          { ...ticketData, ...updatedPayload, net: nettWeight, status: 'COMPLETED' },
          companySettings,
          [
            // 1st weighment cameras, then the 2nd weighment cameras
            completedRecord?.image_base64_1 || ticketData?.image_base64_1,
            completedRecord?.image_base64_2 || ticketData?.image_base64_2,
            completedRecord?.image_base64_3 || snapshots?.image_base64,
            completedRecord?.image_base64_4 || snapshots?.image_base64_2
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
      console.error('[SalesSecond] Error completing:', err);
      showToast('Failed to complete sales 2nd weighment', 'error');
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
    setBags('');
    setBagsWt('');
    setHamali('');
    setOtherDeduction('');
    setRemarks('');
    setRemarks2('');
    setTare('');
    if (!manualMode) setGross('');
    setTicketData(null);
    setIsLocked(false);
    setTimeout(() => dcInputRef.current?.focus(), 50);
  };

  // Keyboard shortcut: F12 to Save & Print
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'F12') {
        e.preventDefault();
        if (isLocked) handlePrint(); else handleSaveAndPrint(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dcNum, vehicleNo, party, center, material, bags, bagsWt, otherDeduction, remarks, remarks2, hamali, gross, tare, ticketData, isLocked, isSaving, savedSlipHtml]);

  if (!cameras) return <Loader label="Loading Sales 2nd Weighment..." />;

  return (
    <div className="container-fluid p-3 animate-fade-in" style={{ fontFamily: 'Segoe UI, sans-serif' }}>
      

      <div className="row g-3">
        {/* Left Column: Complete 11-Field Form */}
        <div className="col-lg-5 col-xl-4">
          <div className="card border-0 shadow-sm rounded-3 p-3 bg-white h-100">
            <form onSubmit={(e) => { e.preventDefault(); handleSaveAndPrint(false); }}>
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
                      items={pendingList.map(p => ({ key: p.id, value: p.dc_num, vehicle: p.vehicle_no, party: p.party, weightLabel: 'Tare ' + `${Number(p.tare || 0).toLocaleString()} kg` }))}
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

              {/* Field 2: Center */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Center</label>
                <div className="col-8">
                  <select 
                    className="form-select form-select-sm"
                    value={center} 
                    onChange={e => setCenter(e.target.value)}
                  >
                    {centers.map(c => <option key={c.id || c.name} value={c.name}>{c.name}</option>)}
                  </select>
                </div>
              </div>

              {/* Field 3: Vehicle */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Vehicle</label>
                <div className="col-8">
                  <input 
                    type="text" 
                    className="form-control form-control-sm fw-bold text-uppercase bg-light" 
                    value={vehicleNo} 
                    onChange={e => setVehicleNo(e.target.value.toUpperCase())}
                    readOnly={!!ticketData}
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
                    options={parties}
                  />
                </div>
              </div>

              {/* Field 5: Material */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Material</label>
                <div className="col-8">
                  <SuggestInput className="text-uppercase"
                    value={material}
                    placeholder="Select material"
                    onChange={setMaterial}
                    options={materials}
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
                    onChange={e => handleBagsChange(e.target.value)} 
                  />
                </div>
              </div>

              {/* Field 7: Bags Wt */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Bags Wt</label>
                <div className="col-8">
                  <input 
                    type="number" 
                    step="any"
                    className="form-control form-control-sm text-center fw-bold"
                    placeholder="Enter bags weight"
                    value={bagsWt}
                    onChange={e => setBagsWt(e.target.value)} 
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

              {/* Field 8: Hamali */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Hamali</label>
                <div className="col-8">
                  <input 
                    type="number" 
                    step="any"
                    className="form-control form-control-sm text-center fw-bold" 
                    value={hamali} 
                    onChange={e => setHamali(e.target.value)} 
                  />
                </div>
              </div>

              {/* Field 9: Gross (Auto-swapped Higher Weight) */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Gross</label>
                <div className="col-8">
                  <input 
                    type="number" 
                    step="any"
                    readOnly={!manualMode}
                    className={`form-control form-control-sm text-center fw-bolder ${manualMode ? 'bg-white border-warning' : 'bg-light border-success text-success'}`}
                    value={grossWeight > 0 ? grossWeight : gross} 
                    onChange={e => setGross(e.target.value)} 
                    required 
                  />
                </div>
              </div>

              {/* Field 10: Tare (Auto-swapped Lower Weight) */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Tare</label>
                <div className="col-8">
                  <input 
                    type="number" 
                    step="any"
                    className="form-control form-control-sm text-center fw-bold bg-light" 
                    value={tareWeight > 0 ? tareWeight : tare} 
                    onChange={e => setTare(e.target.value)} 
                    readOnly={!manualMode && !!ticketData}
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

              {/* Field 11: Nett (Gross - Tare, before bag weight / other deduction) */}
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

              {/* Field 12: Final weight = Nett - Other Ded. (bag weight is not deducted) (this is the value saved as net) */}
              <div className="row align-items-center mb-3">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Final Weight</label>
                <div className="col-8">
                  <input 
                    type="text" 
                    className="form-control form-control-sm text-center fw-bolder bg-light text-success border-success" 
                    style={{ fontSize: '15px', fontWeight: '900' }}
                    value={nettWeight.toLocaleString() + ' Kg'} 
                    readOnly 
                  />
                </div>
              </div>

              </fieldset>

              {/* Action Buttons */}
              {isLocked ? (
              <div className="d-flex align-items-center gap-3 pt-2 border-top">
                <span className="small fw-bold text-success">✔ Saved — DC #{dcNum}</span>
                <button type="button" onClick={handlePrint} disabled={!savedSlipHtml} className="btn btn-danger px-4 py-2 fw-bold shadow-sm">🖨️ Print</button>
                    <button type="button" onClick={handleNewEntry} autoFocus className="btn btn-primary flex-grow-1 py-2 fw-bold shadow-sm">➕ New Entry</button>
              </div>
              ) : (
                <div className="pt-2 border-top"><button type="submit" disabled={isSaving || !dcNum} className="btn btn-success px-4 py-2 fw-bold shadow-sm w-100" style={{ backgroundColor: '#2e7d32', borderColor: '#2e7d32' }}>{isSaving ? 'Saving...' : '💾 Save (F12)'}</button></div>
              )}
            </form>
          </div>
        </div>

        {/* Right Column: Live Scale Weight Display & CCTV Cameras */}
        <div className="col-lg-7 col-xl-8">
          {/* Live Weight Indicator Display Box */}
          <div className="card border-0 shadow-sm rounded-3 p-3 bg-white mb-3">
            <div className="d-flex align-items-center justify-content-between">
              <div className="d-flex align-items-center gap-2">
                <span className="badge bg-success bg-opacity-10 text-success fw-bold px-2 py-1">LIVE SCALE</span>
                <span className="small text-muted fw-semibold">Weighbridge Indicator</span>
              </div>
              
              {/* Digital Scale Box (matching top-right in user's image) */}
              <div className="d-flex align-items-center">
                <div 
                  className="px-4 py-2 rounded-start border border-end-0 fw-bolder text-end d-flex align-items-center justify-content-end"
                  style={{
                    backgroundColor: '#e8f5e9',
                    borderColor: '#81c784',
                    minWidth: '220px',
                    height: '54px',
                    fontFamily: 'monospace, "Courier New", Courier',
                    fontSize: '28px',
                    letterSpacing: '3px',
                    color: '#1b5e20',
                    fontWeight: '900'
                  }}
                >
                  {gross || liveScaleWeight || '0'}
                </div>
                <div 
                  className="px-3 py-2 rounded-end border border-start-0 d-flex align-items-center justify-content-center fw-bold"
                  style={{
                    backgroundColor: '#c8e6c9',
                    borderColor: '#81c784',
                    height: '54px',
                    fontSize: '22px',
                    color: '#1b5e20',
                    fontWeight: '800'
                  }}
                >
                  Kgs
                </div>
              </div>
            </div>
          </div>

          {/* CCTV Cameras Grid */}
          <div className="card border-0 shadow-sm rounded-3 p-3 bg-white">
            <div className="d-flex justify-content-between align-items-center mb-2 pb-1 border-bottom">
              <span className="fw-bold small text-secondary">LIVE CCTV CAMERAS</span>
              <span className="badge bg-success bg-opacity-10 text-success fw-bold">Live Streams ({cameras?.length || 0})</span>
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
                <div className="col-12 text-center py-5 text-muted small">
                  No Cameras configured. Configure RTSP URLs in Settings.
                </div>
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

