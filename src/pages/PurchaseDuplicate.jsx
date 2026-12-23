import React, { useState, useEffect, useRef } from 'react';
import { api } from '../api/client.js';
import Loader from '../components/Loader.jsx';
import DcSuggestInput from '../components/DcSuggestInput.jsx';
import CameraPlayer from '../components/CameraPlayer.jsx';
import CameraPreviewModal from '../components/CameraPreviewModal.jsx';
import AttachedDocumentsTray from '../components/AttachedDocumentsTray.jsx';
import { generateRicePurchaseHtml, printRiceSlip } from '../utils/riceMillPrintTemplates.js';
import { useToast } from '../context/ToastContext.jsx';

export default function PurchaseDuplicate() {
  const { showToast } = useToast ? useToast() : { showToast: (m, t) => alert(`${t || 'INFO'}: ${m}`) };

  const [dcNum, setDcNum] = useState('');
  const [record, setRecord] = useState(null);
  const [recentRecords, setRecentRecords] = useState([]);
  const [cameras, setCameras] = useState([]);
  const [previewCam, setPreviewCam] = useState(null);
  const [viewTab, setViewTab] = useState('live');
  const [liveScaleWeight, setLiveScaleWeight] = useState('0');
  const [isPrinting, setIsPrinting] = useState(false);
  const [loading, setLoading] = useState(false);
  const dcInputRef = useRef(null);

  // Load Cameras & Recent Purchase Records
  useEffect(() => {
    const initData = async () => {
      try {
        const [camList, list] = await Promise.all([
          api.cameras(),
          api.rice.getPurchaseList({})
        ]);
        setCameras(camList || []);
        setRecentRecords(list || []);
        if (list && list.length > 0 && !dcNum) {
          loadDcDetails(list[0].dc_num);
        }
      } catch (e) {
        console.error('[PurchaseDuplicate] Error init data:', e);
      }
    };
    initData();
  }, []);

  // Scale Listener for Top Weight Display
  useEffect(() => {
    if (!window.electronAPI) return;
    const unsubscribe = window.electronAPI.onNetronData((data) => {
      if (data && data.value) {
        setLiveScaleWeight(String(data.value));
      }
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, []);

  // Fetch DC details
  const loadDcDetails = async (dcValue) => {
    const cleanDc = String(dcValue || '').trim();
    if (!cleanDc) {
      setRecord(null);
      return;
    }

    setLoading(true);
    try {
      const full = await api.rice.getPurchaseByDc(cleanDc, true);
      if (full) {
        setRecord(full);
        setDcNum(String(full.dc_num));
      } else {
        setRecord(null);
        showToast(`No purchase weighment record found for DC #${cleanDc}`, 'warning');
      }
    } catch (e) {
      console.error('[PurchaseDuplicate] Error fetching DC:', e);
      showToast('Error loading DC details', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleDcChange = (val) => {
    setDcNum(val);
    const match = recentRecords.find(r => String(r.dc_num) === String(val).trim());
    if (match) {
      loadDcDetails(match.dc_num);
    }
  };

  const handleDcKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      loadDcDetails(dcNum);
    }
  };

  // Print PDF
  const handlePrintPdf = async () => {
    if (!record) {
      showToast('Please search and select a valid DC record first', 'warning');
      dcInputRef.current?.focus();
      return;
    }

    setIsPrinting(true);
    try {
      const companySettings = await api.rice.getRiceSettings();
      const snapshots = [
        record.image_base64_1,
        record.image_base64_2,
        record.scan_doc_base64,
        record.image_base64_3,
        record.image_base64_4
      ].filter(Boolean);

      const slipHtml = generateRicePurchaseHtml(
        record,
        companySettings,
        snapshots
      );

      await printRiceSlip(slipHtml);
      showToast(`Reprinted Purchase DC #${record.dc_num} successfully!`, 'success');
    } catch (err) {
      console.error('[PurchaseDuplicate] Print error:', err);
      showToast('Failed to print PDF challan', 'error');
    } finally {
      setIsPrinting(false);
    }
  };

  // Keyboard shortcut F12 for Print
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'F12') {
        e.preventDefault();
        handlePrintPdf();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [record]);

  const grossWt = parseFloat(record?.gross || 0);
  const tareWt = parseFloat(record?.tare || 0);
  const nettWt = parseFloat(record?.net || Math.max(0, grossWt - tareWt));

  // Prepare images array for 6 boxes
  const imageList = [
    { title: 'Cam 1 (1st Weight)', img: record?.image_base64_1 },
    { title: 'Cam 2 (1st Weight)', img: record?.image_base64_2 },
    { title: 'Inward Scanned Doc', img: record?.scan_doc_base64 },
    { title: 'Cam 1 (2nd Weight)', img: record?.image_base64_3 },
    { title: 'Cam 2 (2nd Weight)', img: record?.image_base64_4 }
  ];

  return (
    <div className="container-fluid p-3 animate-fade-in" style={{ fontFamily: 'Segoe UI, sans-serif' }}>
      

      <div className="row g-3">
        {/* Left Column: Form Details Box (Weighment Form Layout) */}
        <div className="col-lg-6">
          <div className="card border-0 shadow-sm rounded-3 p-3 bg-white h-100">
            
            {/* Row 1: DC Num, Center, Truck Sheet */}
            <div className="row g-2 mb-2">
              <div className="col-md-4">
                <label className="form-label small fw-bold text-secondary mb-1">DC NUM</label>
                <div className="input-group input-group-sm">
                  <DcSuggestInput 
                    inputRef={dcInputRef}
                    className="form-control form-control-sm fw-bold border-success text-success" 
                    value={dcNum} 
                    onChange={handleDcChange}
                    onBlur={() => dcNum && loadDcDetails(dcNum)}
                    onKeyDown={handleDcKeyDown}
                    items={recentRecords.map(r => ({ key: r.id, value: r.dc_num, vehicle: r.vehicle_no, party: r.supplier, weightLabel: 'Net ' + `${Number(r.net || r.gross || 0).toLocaleString()} kg` }))}
                    autoFocus 
                  />
                  <button 
                    type="button" 
                    className="btn btn-outline-success px-2" 
                    onClick={() => loadDcDetails(dcNum)}
                    title="Search DC"
                  >
                    🔍
                  </button>
                </div>
              </div>

              <div className="col-md-4">
                <label className="form-label small fw-bold text-secondary mb-1">CENTER</label>
                <input 
                  type="text" 
                  className="form-control form-control-sm bg-light" 
                  value={record?.center || ''} 
                  readOnly 
                />
              </div>

              <div className="col-md-4">
                <label className="form-label small fw-bold text-secondary mb-1">TRUCK SHEET</label>
                <input 
                  type="text" 
                  className="form-control form-control-sm bg-light" 
                  value={record?.truck_sheet || ''} 
                  readOnly 
                />
              </div>
            </div>

            {/* Row 2: Vehicle, Supplier */}
            <div className="row g-2 mb-2">
              <div className="col-md-6">
                <label className="form-label small fw-bold text-secondary mb-1">VEHICLE NO *</label>
                <input 
                  type="text" 
                  className="form-control form-control-sm fw-bold text-uppercase bg-light border-primary" 
                  value={record?.vehicle_no || ''} 
                  readOnly 
                />
              </div>

              <div className="col-md-6">
                <label className="form-label small fw-bold text-secondary mb-1">SUPPLIER / FARMER</label>
                <input 
                  type="text" 
                  className="form-control form-control-sm text-uppercase bg-light" 
                  value={record?.supplier || ''} 
                  readOnly 
                />
              </div>
            </div>

            {/* Row 3: Material, Hamali */}
            <div className="row g-2 mb-2">
              <div className="col-md-6">
                <label className="form-label small fw-bold text-secondary mb-1">MATERIAL</label>
                <input 
                  type="text" 
                  className="form-control form-control-sm text-uppercase fw-bold text-success bg-light" 
                  value={record?.material || 'RAW PADDY'} 
                  readOnly 
                />
              </div>

              <div className="col-md-6">
                <label className="form-label small fw-bold text-secondary mb-1">HAMALI (₹)</label>
                <input 
                  type="text" 
                  className="form-control form-control-sm text-center bg-light" 
                  value={record ? `₹ ${record.hamali || 0}` : ''} 
                  readOnly 
                />
              </div>
            </div>

            {/* Row 4: Bags */}
            <div className="p-2 mb-2 rounded bg-light border">
              <div className="row g-2 text-center align-items-center">
                <div className="col-6">
                  <label className="form-label small fw-semibold text-muted mb-1">TOTAL BAGS</label>
                  <input 
                    type="text" 
                    className="form-control form-control-sm text-center fw-bold bg-white" 
                    value={record?.bags ?? '0'} 
                    readOnly 
                  />
                </div>
                <div className="col-6">
                  <label className="form-label small fw-semibold text-muted mb-1">BAGS TYPE / WEIGHT</label>
                  <input 
                    type="text" 
                    className="form-control form-control-sm text-center bg-white" 
                    value={record?.bags_wt ? `${record.bags_wt} Kg` : 'Standard'} 
                    readOnly 
                  />
                </div>
              </div>
            </div>

            {/* Row 5: Remarks */}
            <div className="mb-2">
              <label className="form-label small fw-bold text-secondary mb-1">REMARKS</label>
              <input 
                type="text" 
                className="form-control form-control-sm bg-light" 
                value={record?.remarks || ''} 
                readOnly 
              />
            </div>

            {/* Row 6: Prominent Weights Box (Gross, Tare, Nett) */}
            <div className="p-3 mb-3 rounded-3" style={{ background: '#f8fafc', border: '2px solid #0284c7' }}>
              <div className="row g-2 text-center align-items-center">
                <div className="col-4">
                  <div className="text-uppercase small fw-bold text-muted mb-1" style={{ fontSize: '11px' }}>GROSS</div>
                  <div className="fw-black fs-5 text-dark">{record ? grossWt.toLocaleString() : '0'} <small className="fs-6 text-muted">Kgs</small></div>
                </div>
                <div className="col-4 border-start border-end">
                  <div className="text-uppercase small fw-bold text-muted mb-1" style={{ fontSize: '11px' }}>TARE</div>
                  <div className="fw-black fs-5 text-dark">{record ? tareWt.toLocaleString() : '0'} <small className="fs-6 text-muted">Kgs</small></div>
                </div>
                <div className="col-4">
                  <div className="text-uppercase small fw-bold text-primary mb-1" style={{ fontSize: '11px' }}>NETT WEIGHT</div>
                  <div className="fw-black fs-4 text-primary" style={{ letterSpacing: '1px', fontWeight: '900' }}>
                    {record ? nettWt.toLocaleString() : '0'} <small className="fs-6">Kgs</small>
                  </div>
                </div>
              </div>
            </div>

            {/* Attached Scanned Documents Tray (Samsung SCX-3401) */}
            {record && (
              <AttachedDocumentsTray
                transactionType="PURCHASE"
                dcNo={String(record.dc_num)}
                transactionUuid={record.uuid}
              />
            )}

            {/* Print-PDF Button Bar */}
            <div className="text-center pt-2 border-top">
              <button 
                type="button" 
                disabled={isPrinting || !record}
                onClick={handlePrintPdf}
                className="btn btn-danger px-4 py-2.5 fw-bold d-inline-flex align-items-center justify-content-center gap-2 shadow"
                style={{
                  backgroundColor: '#d32f2f',
                  borderColor: '#c62828',
                  minWidth: '180px',
                  borderRadius: '6px'
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polyline points="6 9 6 2 18 2 18 9"/>
                  <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/>
                  <rect x="6" y="14" width="12" height="8"/>
                </svg>
                <span>{isPrinting ? 'Printing...' : 'Print-PDF (F12)'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: CCTV Live Streams & Snapshots Preview */}
        <div className="col-lg-6">
          <div className="card border-0 shadow-sm rounded-3 p-3 bg-white h-100">
            <div className="d-flex justify-content-between align-items-center mb-2 pb-1 border-bottom">
              <div className="d-flex align-items-center gap-2">
                <div className="btn-group btn-group-sm">
                  <button 
                    type="button" 
                    className={`btn btn-sm ${viewTab === 'live' ? 'btn-success fw-bold' : 'btn-outline-secondary'}`}
                    onClick={() => setViewTab('live')}
                  >
                    🎥 LIVE CCTV ({cameras.length})
                  </button>
                  <button 
                    type="button" 
                    className={`btn btn-sm ${viewTab === 'snapshots' ? 'btn-primary fw-bold' : 'btn-outline-secondary'}`}
                    onClick={() => setViewTab('snapshots')}
                  >
                    📸 BILL SNAPSHOTS
                  </button>
                </div>
              </div>
              <span className="badge bg-light text-secondary border">
                {record ? `DC #${record.dc_num}` : 'No Record Loaded'}
              </span>
            </div>

            {viewTab === 'live' ? (
              /* Live CCTV Cameras Grid */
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
                  <div className="col-12 text-center py-5 text-muted small">
                    No RTSP Cameras configured. Add cameras in Settings.
                  </div>
                )}
              </div>
            ) : (
              /* Saved 6-Box Snapshots Grid */
              <div className="row g-2">
                {imageList.map((item, idx) => (
                  <div key={idx} className="col-4">
                    <div 
                      className="rounded-2 overflow-hidden border d-flex align-items-center justify-content-center position-relative shadow-sm"
                      style={{
                        aspectRatio: '4/3',
                        width: '100%',
                        backgroundColor: '#fbf5f2',
                        borderColor: '#e0d6d0'
                      }}
                    >
                      {item.img ? (
                        <img 
                          src={item.img} 
                          alt={item.title}
                          style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                        />
                      ) : (
                        <div className="text-center text-muted p-2">
                          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" className="mb-1 text-secondary opacity-50">
                            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
                            <circle cx="8.5" cy="8.5" r="1.5"/>
                            <polyline points="21 15 16 10 5 21"/>
                          </svg>
                          <div style={{ fontSize: '11px', color: '#888' }}>{item.title}</div>
                        </div>
                      )}
                      <div 
                        className="position-absolute bottom-0 start-0 m-1 px-1.5 py-0.5 rounded text-white"
                        style={{ fontSize: '10px', background: 'rgba(0, 0, 0, 0.65)', zIndex: 3 }}
                      >
                        📷 {item.title}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {previewCam && (
        <CameraPreviewModal camera={previewCam} onClose={() => setPreviewCam(null)} />
      )}
    </div>
  );
}

