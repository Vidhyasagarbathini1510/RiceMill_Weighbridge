import React, { useState, useEffect, useRef } from 'react';
import { api } from '../api/client.js';
import SuggestInput from '../components/SuggestInput.jsx';
import CameraPlayer from '../components/CameraPlayer.jsx';
import CameraPreviewModal from '../components/CameraPreviewModal.jsx';
import Loader from '../components/Loader.jsx';
import DcSuggestInput from '../components/DcSuggestInput.jsx';
import { captureCameraSnapshot } from '../utils/cameraSnapshot.js';
import { useToast } from '../context/ToastContext.jsx';
import { generateRicePurchaseHtml, printRiceSlip } from '../utils/riceMillPrintTemplates.js';

export default function PurchaseSecond() {
  const { showToast } = useToast ? useToast() : { showToast: (m, t) => alert(`${t || 'INFO'}: ${m}`) };

  const [cameras, setCameras] = useState(null);
  const [suppliers, setSuppliers] = useState([]);
  const [godowns, setGodowns] = useState([]);
  const [materialsList, setMaterialsList] = useState([]);
  const [hamaliNames, setHamaliNames] = useState([]);
  const [previewCam, setPreviewCam] = useState(null);
  const [pendingList, setPendingList] = useState([]);
  const [liveScaleWeight, setLiveScaleWeight] = useState('0');

  // 15 Form Fields in exact order from screenshot
  const [dcNum, setDcNum] = useState('');
  const [ikpCenter, setIkpCenter] = useState('Private');
  const [truckSheet, setTruckSheet] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [supplier, setSupplier] = useState('');
  const [material, setMaterial] = useState('');
  const [bags, setBags] = useState('');
  const [remarks, setRemarks] = useState(''); // 1st weighment remarks (read-only here)
  const [remarks2, setRemarks2] = useState('');
  const [gross, setGross] = useState('');
  const [tare, setTare] = useState('');
  const [hamali, setHamali] = useState('');
  const [hamaliName, setHamaliName] = useState('');
  const [godown, setGodown] = useState('');
  const [moisture, setMoisture] = useState('');
  const [yieldVal, setYieldVal] = useState('');
  const [unLoading, setUnLoading] = useState('');
  const [otherDeduction, setOtherDeduction] = useState('');
  // Weights of the last saved ticket, held on screen until the next DC is entered
  const [frozenWeights, setFrozenWeights] = useState(null);

  const [ticketData, setTicketData] = useState(null);
  const [manualMode, setManualMode] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // After a successful save the form is frozen until the operator clicks "New Entry".
  const [isLocked, setIsLocked] = useState(false);
  // Slip HTML built when the record is saved; printed only when the operator clicks Print.
  const [savedSlipHtml, setSavedSlipHtml] = useState(null);
  const dcInputRef = useRef(null);

  // Load Pending Inward Purchases
  const loadPending = async () => {
    try {
      const list = await api.rice.getPendingPurchases();
      setPendingList(list || []);
    } catch (e) {
      console.error('[PurchaseSecond] Error loading pending:', e);
    }
  };

  useEffect(() => {
    api.cameras().then(setCameras).catch(() => setCameras([]));
    loadPending();
    api.rice.getMasters('supplier').then(r => setSuppliers(r || [])).catch(() => {});
    api.rice.getMasters('godown').then(r => setGodowns(r || [])).catch(() => {});
    api.rice.getMasters('material').then(r => setMaterialsList(r || [])).catch(() => {});
    api.rice.getMasters('hamali_name').then(r => setHamaliNames(r || [])).catch(() => {});
  }, []);

  // Scale Listener for Tare
  useEffect(() => {
    if (!window.electronAPI) return;
    const unsubscribe = window.electronAPI.onNetronData((data) => {
      if (data && data.value) {
        const rawVal = String(data.value);
        setLiveScaleWeight(rawVal);

        const numeric = rawVal.replace(/[^0-9.-]/g, '');
        if (numeric && !manualMode && !isLocked) {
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
      setIkpCenter('Private');
      setTruckSheet('');
      setVehicle('');
      setSupplier('');
      setMaterial('');
      setBags('');
      setRemarks('');
      setRemarks2('');
      setGross('');
      setHamali('');
      setHamaliName('');
      setGodown('');
      setMoisture('');
      setYieldVal('');
      setUnLoading('');
      setOtherDeduction('');
      return;
    }

    try {
      const record = await api.rice.getPurchaseByDc(cleanDc, true);
      if (record) {
        setTicketData(record);
        setIkpCenter(record.center || 'Private');
        setTruckSheet(record.truck_sheet || '');
        setVehicle(record.vehicle_no || '');
        setSupplier(record.supplier || '');
        setMaterial(record.material || 'RAW PADDY');
        setBags(String(record.bags || record.old_bags || record.new_bags || ''));
        setRemarks(record.remarks || '');
        setRemarks2(record.remarks_2 || '');
        setGross(String(record.gross || record.weight || ''));
        setHamali(String(record.hamali || ''));
        setHamaliName(record.hamali_name || '');
        setGodown(record.godown || '');
        setMoisture(String(record.moisture || ''));
        setYieldVal(String(record.yield || ''));
        setUnLoading(String(record.unloading || ''));
        setOtherDeduction(String(record.other_deduction || ''));
        showToast(`Loaded Inward DC #${cleanDc} (${record.vehicle_no})`, 'success');
      } else {
        showToast(`No pending record found for DC #${cleanDc}`, 'warning');
      }
    } catch (e) {
      console.error('[PurchaseSecond] Error loading DC:', e);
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

  const rawGross1st = parseFloat(gross || 0);
  const rawTare2nd = parseFloat(tare || liveScaleWeight || 0);

  // Auto Swap: GROSS is ALWAYS the higher weight, TARE is ALWAYS the lower weight
  const hasBoth = rawGross1st > 0 && rawTare2nd > 0;
  const grossWeight = hasBoth ? Math.max(rawGross1st, rawTare2nd) : (rawGross1st || rawTare2nd || 0);
  const tareWeight = hasBoth ? Math.min(rawGross1st, rawTare2nd) : 0;
  const otherDeductionWeight = parseFloat(otherDeduction) || 0;
  // Until a DC (1st weight) is loaded, only the live scale weight is shown as Gross
  const nettWeight = hasBoth ? Math.max(0, grossWeight - tareWeight - otherDeductionWeight) : 0;

  // What the weight box shows: frozen saved values after a save, otherwise live values
  const shownGross = frozenWeights ? frozenWeights.gross : grossWeight;
  const shownTare = frozenWeights ? frozenWeights.tare : tareWeight;
  const shownNett = frozenWeights ? frozenWeights.net : nettWeight;

  const handleSave = async (actionType = 'save') => {
    if (isLocked || isSaving) return;
    const cleanDc = String(dcNum || '').trim();
    if (!cleanDc) {
      showToast('Please enter or select a pending DC Number', 'warning');
      dcInputRef.current?.focus();
      return;
    }

    const cleanVehicle = (vehicle || '').trim().toUpperCase();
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

      const updatedPayload = {
        dc_num: cleanDc,
        center: ikpCenter,
        truck_sheet: truckSheet,
        vehicle_no: cleanVehicle,
        supplier: supplier.trim().toUpperCase(),
        material: material.trim().toUpperCase(),
        bags: parseInt(bags, 10) || 0,
        remarks: remarks || '',
        remarks_2: remarks2.trim(),
        gross: grossWeight,
        tare: tareWeight,
        net: nettWeight,
        other_deduction: otherDeductionWeight,
        hamali: parseFloat(hamali) || 0,
        hamali_name: hamaliName.trim().toUpperCase(),
        godown: godown.trim().toUpperCase(),
        moisture: parseFloat(moisture) || 0,
        yield: parseFloat(yieldVal) || 0,
        unloading: parseFloat(unLoading) || 0,
        date_time_2: new Date().toLocaleString()
      };

      const completedRecord = await api.rice.completePurchase2nd(updatedPayload, imagesPayload);
      showToast(`Purchase 2nd Weighment Completed (DC #${cleanDc})!`, 'success');
      setFrozenWeights({
        gross: grossWeight,
        tare: tareWeight,
        net: nettWeight
      });

      try {
        const companySettings = await api.rice.getRiceSettings();
        const slipHtml = generateRicePurchaseHtml(
          { ...(ticketData || {}), ...updatedPayload, status: 'COMPLETED' },
          companySettings,
          [
            // 1st weighment cameras, scanned document, then the 2nd weighment cameras
            completedRecord?.image_base64_1 || ticketData?.image_base64_1,
            completedRecord?.image_base64_2 || ticketData?.image_base64_2,
            completedRecord?.scan_doc_base64 || ticketData?.scan_doc_base64,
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
      console.error('[PurchaseSecond] Error completing weighment:', err);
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
    setIkpCenter('Private');
    setTruckSheet('');
    setVehicle('');
    setSupplier('');
    setMaterial('');
    setBags('');
    setRemarks('');
    setRemarks2('');
    setGross('');
    if (!manualMode) setTare('');
    setHamali('');
    setHamaliName('');
    setGodown('');
    setMoisture('');
    setYieldVal('');
    setUnLoading('');
    setOtherDeduction('');
    setTicketData(null);
    setFrozenWeights(null);
    setIsLocked(false);
    setTimeout(() => dcInputRef.current?.focus(), 50);
  };

  // Keyboard shortcut F12 for Print
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'F12') {
        e.preventDefault();
        if (isLocked) handlePrint(); else handleSave('save');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dcNum, vehicle, gross, tare, hamali, moisture, yieldVal, unLoading, otherDeduction, bags, supplier, ikpCenter, remarks, remarks2, isLocked, isSaving, savedSlipHtml]);

  if (!cameras) return <Loader label="Loading Purchase 2nd Weighment..." />;

  return (
    <div className="container-fluid p-3 animate-fade-in" style={{ fontFamily: 'Segoe UI, sans-serif' }}>
      

      <div className="row g-3">
        {/* Left Column: Form Details Box (Exact 15 Second Weighment Fields) */}
        <div className="col-lg-6">
          <div className="card border-0 shadow-sm rounded-3 p-3 bg-white h-100">
            <form onSubmit={e => { e.preventDefault(); handleSave('save'); }}>
              <fieldset disabled={isLocked} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              {/* Row 1: DC Num, IKP Center, Truck Sheet */}
              <div className="row g-2 mb-2">
                <div className="col-md-4">
                  <label className="form-label small fw-bold text-secondary mb-1">DC NUM</label>
                  <div className="input-group input-group-sm">
                    <DcSuggestInput 
                      inputRef={dcInputRef}
                      className="form-control form-control-sm fw-bold bg-light" 
                      value={dcNum} 
                      onChange={handleDcChange}
                      onBlur={() => dcNum && fetchDcDetails(dcNum)}
                      onKeyDown={handleDcKeyDown}
                      items={pendingList.map(p => ({ key: p.id, value: p.dc_num, vehicle: p.vehicle_no, party: p.supplier, weightLabel: 'Gross ' + `${Number(p.gross || p.weight || 0).toLocaleString()} kg` }))}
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
                <div className="col-md-4">
                  <label className="form-label small fw-bold text-secondary mb-1">CENTER</label>
                  <select 
                    className="form-select form-select-sm" 
                    value={ikpCenter} 
                    onChange={e => setIkpCenter(e.target.value)} 
                  >
                    <option value="Private">Private</option>
                    <option value="IKP">IKP</option>
                    <option value="PACS">PACS</option>
                    {ikpCenter && !['Private', 'IKP', 'PACS'].includes(ikpCenter) && (
                      <option value={ikpCenter}>{ikpCenter}</option>
                    )}
                  </select>
                </div>
                <div className="col-md-4">
                  <label className="form-label small fw-bold text-secondary mb-1">TRUCK SHEET</label>
                  <input 
                    type="text" 
                    className="form-control form-control-sm" 
                    value={truckSheet} 
                    onChange={e => setTruckSheet(e.target.value)} 
                  />
                </div>
              </div>

              {/* Row 2: Vehicle, Supplier */}
              <div className="row g-2 mb-2">
                <div className="col-md-6">
                  <label className="form-label small fw-bold text-secondary mb-1">VEHICLE *</label>
                  <input 
                    type="text" 
                    className="form-control form-control-sm fw-bold text-uppercase border-primary" 
                    value={vehicle} 
                    onChange={e => setVehicle(e.target.value.toUpperCase())} 
                    required 
                  />
                </div>
                <div className="col-md-6">
                  <label className="form-label small fw-bold text-secondary mb-1">SUPPLIER</label>
                  <SuggestInput className="text-uppercase"
                    value={supplier}
                    onChange={setSupplier}
                    options={suppliers}
                  />
                </div>
              </div>

              {/* Row 3: Material, Bags */}
              <div className="row g-2 mb-2">
                <div className="col-md-6">
                  <label className="form-label small fw-bold text-secondary mb-1">MATERIAL</label>
                  <SuggestInput className="text-uppercase fw-bold text-success"
                    value={material}
                    placeholder="Select material"
                    onChange={setMaterial}
                    options={materialsList}
                  />
                </div>
                <div className="col-md-6">
                  <label className="form-label small fw-bold text-secondary mb-1">BAGS</label>
                  <input 
                    type="number" 
                    className="form-control form-control-sm text-center fw-bold bg-white" 
                    value={bags} 
                    onChange={e => setBags(e.target.value)} 
                  />
                </div>
              </div>

              {/* Row 4: Hamali, Hamali Name, Godown, Moisture, Yield */}
              <div className="row g-2 mb-2">
                <div className="col-md-6">
                  <label className="form-label small fw-bold text-secondary mb-1">GODOWN / GODAM</label>
                  <SuggestInput className="text-uppercase fw-semibold"
                    value={godown}
                    onChange={setGodown}
                    options={godowns}
                  />
                </div>
                <div className="col-md-6">
                  <label className="form-label small fw-bold text-secondary mb-1">HAMALI NAME</label>
                  <SuggestInput className="text-uppercase"
                    value={hamaliName}
                    onChange={setHamaliName}
                    options={hamaliNames}
                  />
                </div>
              </div>

              <div className="row g-2 mb-2">
                <div className="col-md-4">
                  <label className="form-label small fw-bold text-secondary mb-1">HAMALI (₹)</label>
                  <input 
                    type="number" 
                    step="any"
                    className="form-control form-control-sm text-center" 
                    value={hamali} 
                    onChange={e => setHamali(e.target.value)} 
                  />
                </div>
                <div className="col-md-4">
                  <label className="form-label small fw-bold text-secondary mb-1">MOISTURE (%)</label>
                  <input 
                    type="number" 
                    step="any"
                    className="form-control form-control-sm text-center" 
                    value={moisture} 
                    onChange={e => setMoisture(e.target.value)} 
                  />
                </div>
                <div className="col-md-4">
                  <label className="form-label small fw-bold text-secondary mb-1">YIELD (%)</label>
                  <input 
                    type="number" 
                    step="any"
                    className="form-control form-control-sm text-center" 
                    value={yieldVal} 
                    onChange={e => setYieldVal(e.target.value)} 
                  />
                </div>
              </div>

              {/* Row 5: Un Loading, Other Deduction */}
              <div className="row g-2 mb-2">
                <div className="col-md-6">
                  <label className="form-label small fw-bold text-secondary mb-1">UN LOADING (₹)</label>
                  <input
                    type="number"
                    step="any"
                    className="form-control form-control-sm text-center"
                    value={unLoading}
                    onChange={e => setUnLoading(e.target.value)}
                  />
                </div>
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

              {/* Row 6: 1st Weighment Remarks (read-only), 2nd Weighment Remarks */}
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

              {/* Row 6: Weights Box (Gross, Tare, Nett) */}
              <div className="p-2 mb-3 rounded-3 text-center" style={{ background: '#f1f8e9', border: '2px solid #689f38' }}>
                <div className="row g-2 align-items-center">
                  <div className="col-4 border-end">
                    <div className="text-uppercase small fw-bold text-secondary" style={{ fontSize: '11px' }}>
                      GROSS WEIGHT {!frozenWeights && hasBoth ? (rawGross1st >= rawTare2nd ? '(1ST WT)' : '(2ND WT)') : ''}
                    </div>
                    <div className="fs-5 fw-bold text-dark">{shownGross ? `${shownGross.toLocaleString()} Kg` : '0 Kg'}</div>
                  </div>
                  <div className="col-4 border-end">
                    <div className="text-uppercase small fw-bold text-success" style={{ fontSize: '11px' }}>
                      TARE WEIGHT {frozenWeights ? '' : hasBoth ? (rawGross1st < rawTare2nd ? '(1ST WT)' : '(2ND WT)') : '(2ND WT)'}
                    </div>
                    <div className="d-flex align-items-center justify-content-center">
                      <input
                        type="number"
                        step="any"
                        readOnly={!manualMode || !!frozenWeights}
                        className="form-control text-center fw-black fs-4 border-0 bg-transparent text-success p-0"
                        style={{ fontWeight: '900', maxWidth: '120px' }}
                        value={frozenWeights ? shownTare : manualMode ? tare : (hasBoth ? tareWeight : 0)}
                        onChange={e => setTare(e.target.value)}
                        required
                      />
                      <span className="small fw-bold text-secondary ms-1">Kg</span>
                    </div>
                  </div>
                  <div className="col-4">
                    <div className="text-uppercase small fw-bold text-primary" style={{ fontSize: '11px' }}>NETT WEIGHT</div>
                    <div className="fs-5 fw-black text-primary" style={{ fontWeight: '900' }}>{(shownNett + otherDeductionWeight).toLocaleString()} Kg</div>                  </div>
                </div>
                {/* Final weight = Nett - Other Ded. (this is the value saved as net) */}
                <div className="border-top mt-2 pt-2">
                  <div className="text-uppercase small fw-bold text-success" style={{ fontSize: '11px' }}>FINAL WEIGHT</div>
                  <div className="fs-4 fw-black text-success" style={{ fontWeight: '900' }}>{shownNett.toLocaleString()} Kg</div>
                </div>
              </div>

              </fieldset>

              {/* Row 7: Bottom Action Bar */}
              <div className="d-flex align-items-center justify-content-between pt-2 border-top">
                <div />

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

        {/* Right Column: CCTV Live Camera Previews */}
        <div className="col-lg-6">
          <div className="card border-0 shadow-sm rounded-3 p-3 bg-white h-100">
            <div className="d-flex justify-content-between align-items-center mb-2 pb-1 border-bottom">
              <div className="d-flex align-items-center gap-2">
                <span className="fw-bold small text-secondary">LIVE CCTV SECURITY FEEDS</span>
                <span className="badge bg-success bg-opacity-10 text-success fw-bold">Live Stream</span>
              </div>
              <span className="small text-muted" style={{ fontSize: '11px' }}>
                {cameras.length} Active Feeds
              </span>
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

