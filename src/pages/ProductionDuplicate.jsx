import React, { useState, useEffect, useRef } from 'react';
import { api } from '../api/client.js';
import DcSuggestInput from '../components/DcSuggestInput.jsx';
import { generateRiceProductionHtml, printRiceSlip } from '../utils/riceMillPrintTemplates.js';
import { useToast } from '../context/ToastContext.jsx';

export default function ProductionDuplicate() {
  const { showToast } = useToast ? useToast() : { showToast: (m, t) => alert(`${t || 'INFO'}: ${m}`) };

  const [dcNum, setDcNum] = useState('');
  const [record, setRecord] = useState(null);
  const [recentRecords, setRecentRecords] = useState([]);
  const [isPrinting, setIsPrinting] = useState(false);
  const dcInputRef = useRef(null);

  useEffect(() => {
    api.rice.getProductionList({}).then(list => {
      setRecentRecords(list || []);
      if (list && list.length > 0) loadDcDetails(list[0].dc_num);
    }).catch(e => console.error('[ProductionDuplicate] Error loading list:', e));
  }, []);

  const loadDcDetails = async (dcValue) => {
    const cleanDc = String(dcValue || '').trim();
    if (!cleanDc) {
      setRecord(null);
      return;
    }
    try {
      const full = await api.rice.getProductionByDc(cleanDc, true);
      if (full) {
        setRecord(full);
        setDcNum(String(full.dc_num));
      } else {
        setRecord(null);
        showToast(`No production record found for DC #${cleanDc}`, 'warning');
      }
    } catch (e) {
      console.error('[ProductionDuplicate] Error fetching DC:', e);
      showToast('Error loading DC details', 'error');
    }
  };

  const handleDcChange = (val) => {
    setDcNum(val);
    const match = recentRecords.find(r => String(r.dc_num) === String(val).trim());
    if (match) loadDcDetails(match.dc_num);
  };

  const handlePrint = async () => {
    if (!record) {
      showToast('Please search and load a valid DC record first', 'warning');
      dcInputRef.current?.focus();
      return;
    }
    setIsPrinting(true);
    try {
      const companySettings = await api.rice.getRiceSettings();
      const slipHtml = generateRiceProductionHtml(
        record,
        companySettings,
        [record.image_base64_1, record.image_base64_2, record.image_base64_3, record.image_base64_4].filter(Boolean)
      );
      await printRiceSlip(slipHtml);
      showToast(`Reprinted DC #${record.dc_num} successfully!`, 'success');
    } catch (err) {
      console.error('[ProductionDuplicate] Print error:', err);
      showToast('Failed to print slip', 'error');
    } finally {
      setIsPrinting(false);
    }
  };

  // Keyboard shortcut F12 for Print
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'F12') {
        e.preventDefault();
        handlePrint();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [record]);

  const isPending = record?.status === '1ST_PENDING';
  const field = (label, value, cls = '') => (
    <div className="col-md-6">
      <label className="form-label small fw-bold text-secondary mb-1">{label}</label>
      <input type="text" className={`form-control form-control-sm bg-light ${cls}`} value={value ?? ''} readOnly />
    </div>
  );

  const images = [
    { title: 'Cam 1 (1st Wt)', img: record?.image_base64_1 },
    { title: 'Cam 2 (1st Wt)', img: record?.image_base64_2 },
    { title: 'Cam 1 (2nd Wt)', img: record?.image_base64_3 },
    { title: 'Cam 2 (2nd Wt)', img: record?.image_base64_4 }
  ];

  return (
    <div className="container-fluid p-3 animate-fade-in" style={{ fontFamily: 'Segoe UI, sans-serif' }}>
      <div className="row g-3">
        {/* Left Column: Record Details */}
        <div className="col-lg-6">
          <div className="card border-0 shadow-sm rounded-3 p-3 bg-white h-100">
            <div className="row g-2 mb-2">
              <div className="col-md-6">
                <label className="form-label small fw-bold text-secondary mb-1">DC NUM</label>
                <div className="input-group input-group-sm">
                  <DcSuggestInput
                    inputRef={dcInputRef}
                    className="form-control form-control-sm fw-bold border-success text-success"
                    value={dcNum}
                    onChange={handleDcChange}
                    onBlur={() => dcNum && loadDcDetails(dcNum)}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); loadDcDetails(dcNum); } }}
                    items={recentRecords.map(r => ({ key: r.id, value: r.dc_num, vehicle: r.vehicle_no, party: r.material, weightLabel: r.status === '1ST_PENDING' ? 'Pending' : 'Net ' + `${Number(r.net || 0).toLocaleString()} kg` }))}
                    autoFocus
                  />
                  <button type="button" className="btn btn-outline-success px-2" onClick={() => loadDcDetails(dcNum)} title="Search DC">
                    🔍
                  </button>
                </div>
              </div>
              {field('STATUS', record ? (isPending ? '1ST WEIGHMENT PENDING' : 'COMPLETED') : '', isPending ? 'text-warning fw-bold' : 'text-success fw-bold')}
            </div>

            <div className="row g-2 mb-2">
              {field('VEHICLE NO', record?.vehicle_no, 'fw-bold text-uppercase')}
              {field('MATERIAL', record?.material, 'fw-bold text-success')}
            </div>
            <div className="row g-2 mb-2">
              {field('FROM', record?.from_location)}
              {field('TO', record?.to_location)}
            </div>
            <div className="row g-2 mb-2">
              {field('BAGS', record?.bags)}
              {field('OTHER DEDUCTION (KG)', record ? Number(record.other_deduction || 0).toLocaleString() : '')}
            </div>
            <div className="row g-2 mb-2">
              {field('1ST WT REMARKS', record?.remarks)}
              {field('2ND WT REMARKS', record?.remarks_2)}
            </div>

            {/* Weights */}
            <div className="p-3 mb-3 rounded-3" style={{ background: '#f8fafc', border: '2px solid #00897b' }}>
              <div className="row g-2 text-center align-items-center">
                {isPending ? (
                  <div className="col-12">
                    <div className="text-uppercase small fw-bold text-muted mb-1" style={{ fontSize: '11px' }}>1ST WEIGHT</div>
                    <div className="fs-4 text-dark" style={{ fontWeight: '900' }}>{Number(record?.first_weight || 0).toLocaleString()} <small className="fs-6 text-muted">Kgs</small></div>
                  </div>
                ) : (
                  <>
                    <div className="col-4">
                      <div className="text-uppercase small fw-bold text-muted mb-1" style={{ fontSize: '11px' }}>GROSS</div>
                      <div className="fs-5 text-dark" style={{ fontWeight: '900' }}>{Number(record?.gross || 0).toLocaleString()} <small className="fs-6 text-muted">Kgs</small></div>
                    </div>
                    <div className="col-4 border-start border-end">
                      <div className="text-uppercase small fw-bold text-muted mb-1" style={{ fontSize: '11px' }}>TARE</div>
                      <div className="fs-5 text-dark" style={{ fontWeight: '900' }}>{Number(record?.tare || 0).toLocaleString()} <small className="fs-6 text-muted">Kgs</small></div>
                    </div>
                    <div className="col-4">
                      <div className="text-uppercase small fw-bold text-primary mb-1" style={{ fontSize: '11px' }}>NETT WEIGHT</div>
                      <div className="fs-4 text-primary" style={{ fontWeight: '900' }}>{Number(record?.net || 0).toLocaleString()} <small className="fs-6">Kgs</small></div>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="text-center pt-2 border-top">
              <button
                type="button"
                disabled={isPrinting || !record}
                onClick={handlePrint}
                className="btn btn-danger px-4 py-2 fw-bold shadow"
                style={{ minWidth: '180px' }}
              >
                {isPrinting ? 'Printing...' : 'Print-PDF (F12)'}
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Saved Snapshots */}
        <div className="col-lg-6">
          <div className="card border-0 shadow-sm rounded-3 p-3 bg-white h-100">
            <div className="d-flex justify-content-between align-items-center mb-2 pb-1 border-bottom">
              <span className="fw-bold small text-secondary">📸 BILL SNAPSHOTS</span>
              <span className="badge bg-light text-secondary border">{record ? `DC #${record.dc_num}` : 'No Record Loaded'}</span>
            </div>
            <div className="row g-2">
              {images.map((item, idx) => (
                <div key={idx} className="col-6">
                  <div
                    className="rounded-2 overflow-hidden border d-flex align-items-center justify-content-center position-relative"
                    style={{ aspectRatio: '4/3', backgroundColor: '#fbf5f2' }}
                  >
                    {item.img ? (
                      <img src={item.img} alt={item.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <div className="text-muted small">{item.title}</div>
                    )}
                    <div
                      className="position-absolute bottom-0 start-0 m-1 px-1 rounded text-white"
                      style={{ fontSize: '10px', background: 'rgba(0, 0, 0, 0.65)' }}
                    >
                      📷 {item.title}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
