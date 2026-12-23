import React, { useState, useEffect } from 'react';
import { api } from '../api/client.js';
import SuggestInput from '../components/SuggestInput.jsx';
import Loader from '../components/Loader.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import ReportEditModal from '../components/ReportEditModal.jsx';
import ReportPreviewModal from '../components/ReportPreviewModal.jsx';
import { useColumnSelection, ColumnPicker, ReportDetailTable, previewParts } from '../components/ReportColumns.jsx';

// Fields an admin can correct from the report (see updateReportRecord in db.js)
const EDIT_FIELDS = [
  { key: 'vehicle_no', label: 'VEHICLE' },
  { key: 'center', label: 'CENTER' },
  { key: 'supplier', label: 'SUPPLIER' },
  { key: 'material', label: 'MATERIAL' },
  { key: 'godown', label: 'GODOWN' },
  { key: 'hamali_name', label: 'HAMALI NAME' },
  { key: 'bags', label: 'BAGS', num: true },
  { key: 'gross', label: 'GROSS (KG)', num: true },
  { key: 'tare', label: 'TARE (KG)', num: true },
  { key: 'other_deduction', label: 'OTHER DEDUCTION (KG)', num: true },
  { key: 'moisture', label: 'MOISTURE (%)', num: true },
  { key: 'yield', label: 'YIELD (%)', num: true },
  { key: 'hamali', label: 'HAMALI (₹)', num: true },
  { key: 'unloading', label: 'UN LOADING (₹)', num: true },
  { key: 'remarks', label: '1ST WT REMARKS', wide: true },
  { key: 'remarks_2', label: '2ND WT REMARKS', wide: true }
];
const calcEditNet = v => Math.max(0, v.gross - v.tare - v.other_deduction);

const fmt = v => (parseFloat(v) || 0).toLocaleString();

const REPORT_COLUMNS = [
  { key: 'dc_num', label: 'DC No', tdClass: 'fw-bold text-danger', cell: r => `#${r.dc_num}`, text: r => r.dc_num },
  { key: 'date', label: 'Date', tdClass: 'small text-muted', cell: r => r.date_time_1 || r.date_time || '-', text: r => r.date_time_1 || r.date_time || '' },
  { key: 'center', label: 'Center', cell: r => <span className="badge bg-light text-dark border">{r.center || 'Private'}</span>, text: r => r.center || 'Private' },
  { key: 'vehicle', label: 'Vehicle', tdClass: 'fw-bold', cell: r => r.vehicle_no, text: r => r.vehicle_no },
  { key: 'supplier', label: 'Supplier', cell: r => r.supplier || '-', text: r => r.supplier || '' },
  { key: 'material', label: 'Material', cell: r => <strong className="text-dark">{r.material || 'RAW PADDY'}</strong>, text: r => r.material || 'RAW PADDY' },
  { key: 'godown', label: 'Godown', cell: r => r.godown || '-', text: r => r.godown || '' },
  { key: 'hamali', label: 'Hamali Name', cell: r => r.hamali_name || '-', text: r => r.hamali_name || '' },
  { key: 'bags', label: 'Bags', align: 'center', cell: r => r.bags || 0, text: r => r.bags || 0, total: t => t.bags },
  { key: 'gross', label: 'Gross (Kg)', align: 'right', cell: r => fmt(r.gross), text: r => fmt(r.gross), total: t => fmt(t.gross) },
  { key: 'tare', label: 'Tare (Kg)', align: 'right', tdClass: 'text-end text-muted', cell: r => fmt(r.tare), text: r => fmt(r.tare), total: t => fmt(t.tare) },
  { key: 'ded', label: 'Other Ded (Kg)', align: 'right', cell: r => fmt(r.other_deduction), text: r => fmt(r.other_deduction), total: t => fmt(t.ded) },
  { key: 'net', label: 'Nett (Kg)', align: 'right', tdClass: 'text-end fw-bold text-success', cell: r => fmt(r.net), text: r => fmt(r.net), total: t => fmt(t.net) },
  { key: 'moisture', label: 'Moisture %', align: 'center', cell: r => `${r.moisture || 0}%`, text: r => r.moisture || 0 },
  { key: 'yield', label: 'Yield %', align: 'center', cell: r => `${r.yield || 0}%`, text: r => r.yield || 0 }
];

export default function PurchaseReport() {
  const { showToast } = useToast ? useToast() : { showToast: (m, t) => alert(`${t || 'INFO'}: ${m}`) };
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [editRecord, setEditRecord] = useState(null);
  const [previewReport, setPreviewReport] = useState(null);

  // Filter States
  const [vehicle, setVehicle] = useState('');
  const [supplier, setSupplier] = useState('');
  const [material, setMaterial] = useState('');
  
  // Date restrictions: Only allow today and past 2 days
  const getLocalDateStr = (offsetDays = 0) => {
    const d = new Date();
    d.setDate(d.getDate() - offsetDays);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const todayStr = getLocalDateStr(0);
  const minDateStr = ''; // any past date is allowed for every user (no future dates)
  const maxDateStr = todayStr; // no future dates

  const [fromDate, setFromDate] = useState(todayStr);
  const [toDate, setToDate] = useState(todayStr);

  // Data & State
  const [records, setRecords] = useState([]);
  const [activeTab, setActiveTab] = useState('Report'); // 'Report' | 'Supplier' | 'Material' | 'Vehicle'
  const [loading, setLoading] = useState(false);
  const [liveScaleWeight, setLiveScaleWeight] = useState('0');

  // Masters
  const [suppliersList, setSuppliersList] = useState([]);
  const [materialsList, setMaterialsList] = useState([]);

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

  const fetchRecords = async () => {
    setLoading(true);
    try {
      const list = await api.rice.getPurchaseList({
        search: vehicle || supplier || material || '',
        limit: 5000
      });

      // Filter client-side by exact criteria & date range
      let filtered = list || [];

      if (vehicle.trim()) {
        const v = vehicle.trim().toLowerCase();
        filtered = filtered.filter(r => String(r.vehicle_no || '').toLowerCase().includes(v));
      }

      if (supplier.trim()) {
        const s = supplier.trim().toLowerCase();
        filtered = filtered.filter(r => String(r.supplier || '').toLowerCase().includes(s));
      }

      if (material.trim()) {
        const m = material.trim().toLowerCase();
        filtered = filtered.filter(r => String(r.material || '').toLowerCase().includes(m));
      }

      if (fromDate) {
        const from = new Date(fromDate);
        from.setHours(0, 0, 0, 0);
        filtered = filtered.filter(r => {
          const dStr = r.date_time_1 || r.date_time;
          if (!dStr) return true;
          const recDate = new Date(dStr);
          return isNaN(recDate.getTime()) || recDate >= from;
        });
      }

      if (toDate) {
        const to = new Date(toDate);
        to.setHours(23, 59, 59, 999);
        filtered = filtered.filter(r => {
          const dStr = r.date_time_1 || r.date_time;
          if (!dStr) return true;
          const recDate = new Date(dStr);
          return isNaN(recDate.getTime()) || recDate <= to;
        });
      }

      setRecords(filtered);
    } catch (e) {
      console.error('[PurchaseReport] Error fetching:', e);
      showToast('Error loading purchase report', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    api.rice.getMasters('material').then(m => setMaterialsList(m || [])).catch(() => {});
    api.rice.getMasters('supplier').then(s => setSuppliersList(s || [])).catch(() => {});
    fetchRecords();
  }, []);

  const handleSearch = (e) => {
    if (e) e.preventDefault();
    fetchRecords();
  };

  // Calculations
  const totalTrips = records.length;
  const totalBags = records.reduce((acc, r) => acc + (parseInt(r.bags, 10) || 0), 0);
  const totalGross = records.reduce((acc, r) => acc + (parseFloat(r.gross) || 0), 0);
  const totalTare = records.reduce((acc, r) => acc + (parseFloat(r.tare) || 0), 0);
  const totalNett = records.reduce((acc, r) => acc + (parseFloat(r.net) || 0), 0);

  // Grouped by Supplier
  const supplierSummary = React.useMemo(() => {
    const map = {};
    records.forEach(r => {
      const s = r.supplier || 'UNKNOWN';
      if (!map[s]) map[s] = { supplier: s, trips: 0, bags: 0, gross: 0, tare: 0, net: 0 };
      map[s].trips += 1;
      map[s].bags += parseInt(r.bags, 10) || 0;
      map[s].gross += parseFloat(r.gross) || 0;
      map[s].tare += parseFloat(r.tare) || 0;
      map[s].net += parseFloat(r.net) || 0;
    });
    return Object.values(map);
  }, [records]);

  // Grouped by Material
  const materialSummary = React.useMemo(() => {
    const map = {};
    records.forEach(r => {
      const m = r.material || 'RAW PADDY';
      if (!map[m]) map[m] = { material: m, trips: 0, bags: 0, gross: 0, tare: 0, net: 0 };
      map[m].trips += 1;
      map[m].bags += parseInt(r.bags, 10) || 0;
      map[m].gross += parseFloat(r.gross) || 0;
      map[m].tare += parseFloat(r.tare) || 0;
      map[m].net += parseFloat(r.net) || 0;
    });
    return Object.values(map);
  }, [records]);

  // Grouped by Vehicle
  const vehicleSummary = React.useMemo(() => {
    const map = {};
    records.forEach(r => {
      const v = r.vehicle_no || 'UNKNOWN';
      if (!map[v]) map[v] = { vehicle_no: v, trips: 0, bags: 0, gross: 0, tare: 0, net: 0 };
      map[v].trips += 1;
      map[v].bags += parseInt(r.bags, 10) || 0;
      map[v].gross += parseFloat(r.gross) || 0;
      map[v].tare += parseFloat(r.tare) || 0;
      map[v].net += parseFloat(r.net) || 0;
    });
    return Object.values(map);
  }, [records]);

  // Which detail columns are shown on screen and in Print / Excel / PDF (remembered on this PC)
  const { visibleCols, selected: selectedCols, toggle: toggleCol, selectAll: selectAllCols } = useColumnSelection('purchase', REPORT_COLUMNS);

  // Print / PDF / Excel all open a preview of the tab being viewed
  const buildPreviewReport = () => {
    const n = v => (parseFloat(v) || 0).toLocaleString();
    const period = `From ${fromDate} To ${toDate}`;
    const fileBase = `Purchase_${activeTab}_Report_${fromDate}_to_${toDate}`;
    if (activeTab === 'Report') {
      const totalDed = records.reduce((a, r) => a + (parseFloat(r.other_deduction) || 0), 0);
      const parts = previewParts(
        visibleCols, records,
        { trips: totalTrips, bags: totalBags, gross: totalGross, tare: totalTare, ded: totalDed, net: totalNett, },
        `${totalTrips} Trips`
      );
      return { title: 'PADDY INWARD (PURCHASE) REPORT', subtitle: period, fileBase, landscape: visibleCols.length > 5, ...parts };
    }
    const groups = { Supplier: ['Supplier / Farmer', supplierSummary, 'supplier'], Material: ['Material / Variety', materialSummary, 'material'], Vehicle: ['Vehicle No', vehicleSummary, 'vehicle_no'] };
    const [label, list, key] = groups[activeTab];
    return {
      title: `PURCHASE REPORT - ${activeTab.toUpperCase()} WISE`, subtitle: period, fileBase, landscape: false,
      columns: [{ label }, { label: 'Trips', align: 'center' }, { label: 'Bags', align: 'center' }, { label: 'Gross (Kg)', align: 'right' }, { label: 'Tare (Kg)', align: 'right' }, { label: 'Nett (Kg)', align: 'right' }],
      rows: list.map(s => [s[key], s.trips, s.bags, n(s.gross), n(s.tare), n(s.net)]),
      totals: ['TOTAL', totalTrips, totalBags, n(totalGross), n(totalTare), n(totalNett)]
    };
  };

  return (
    <div className="container-fluid p-3 animate-fade-in" style={{ fontFamily: 'Segoe UI, sans-serif' }}>
      

      <div className="row g-3">
        {/* Left Column: Filter Panel & Totals */}
        <div className="col-lg-4 col-md-5">
          <div className="card border-0 shadow-sm rounded-2 p-3 bg-white h-100">
            <form onSubmit={handleSearch}>
              
              {/* Vehicle */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Vehicle</label>
                <div className="col-8">
                  <input 
                    type="text" 
                    className="form-control form-control-sm text-uppercase" 
                    value={vehicle} 
                    onChange={e => setVehicle(e.target.value)} 
                  />
                </div>
              </div>

              {/* Supplier */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Supplier</label>
                <div className="col-8">
                  <SuggestInput className="text-uppercase"
                    value={supplier}
                    onChange={setSupplier}
                    options={suppliersList}
                  />
                </div>
              </div>

              {/* Material */}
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

              {/* From Date */}
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">From Date</label>
                <div className="col-8">
                  <input 
                    type="date" 
                    className="form-control form-control-sm" 
                    value={fromDate} 
                    min={minDateStr || undefined}
                    max={maxDateStr}
                    onChange={e => {
                      const val = e.target.value;
                      if (!val || (val >= minDateStr && val <= maxDateStr)) {
                        setFromDate(val);
                      }
                    }} 
                  />
                </div>
              </div>

              {/* To Date */}
              <div className="row align-items-center mb-3">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">To Date</label>
                <div className="col-8">
                  <input 
                    type="date" 
                    className="form-control form-control-sm" 
                    value={toDate} 
                    min={minDateStr || undefined}
                    max={maxDateStr}
                    onChange={e => {
                      const val = e.target.value;
                      if (!val || (val >= minDateStr && val <= maxDateStr)) {
                        setToDate(val);
                      }
                    }} 
                  />
                </div>
              </div>

              {/* 4 Buttons Grid */}
              <div className="row g-2 mb-4">
                <div className="col-6">
                  <button 
                    type="submit" 
                    className="btn btn-sm w-100 fw-bold text-white shadow-sm"
                    style={{ backgroundColor: '#2e7d32', borderColor: '#1b5e20' }}
                  >
                    Search
                  </button>
                </div>
                <div className="col-6">
                  <button 
                    type="button" 
                    onClick={() => setPreviewReport(buildPreviewReport())}
                    className="btn btn-sm w-100 fw-bold text-white shadow-sm"
                    style={{ backgroundColor: '#d32f2f', borderColor: '#c62828' }}
                  >
                    Print
                  </button>
                </div>
                <div className="col-6">
                  <button 
                    type="button" 
                    onClick={() => setPreviewReport(buildPreviewReport())}
                    className="btn btn-sm w-100 fw-bold text-white shadow-sm"
                    style={{ backgroundColor: '#d32f2f', borderColor: '#c62828' }}
                  >
                    Excel
                  </button>
                </div>
                <div className="col-6">
                  <button 
                    type="button" 
                    onClick={() => setPreviewReport(buildPreviewReport())}
                    className="btn btn-sm w-100 fw-bold text-white shadow-sm"
                    style={{ backgroundColor: '#d32f2f', borderColor: '#c62828' }}
                  >
                    PDF
                  </button>
                </div>
              </div>

              {/* Totals Summary */}
              <div className="pt-2 border-top">
                <div className="d-flex justify-content-between py-1 border-bottom">
                  <span className="fw-semibold text-secondary">Total Trips</span>
                  <span className="fw-bold fs-6 text-dark">{totalTrips}</span>
                </div>
                <div className="d-flex justify-content-between py-1 border-bottom">
                  <span className="fw-semibold text-secondary">Total Bags</span>
                  <span className="fw-bold fs-6 text-primary">{totalBags.toLocaleString()}</span>
                </div>
                <div className="d-flex justify-content-between py-1 border-bottom">
                  <span className="fw-semibold text-secondary">Total Gross</span>
                  <span className="fw-bold fs-6 text-dark">{totalGross.toLocaleString()}</span>
                </div>
                <div className="d-flex justify-content-between py-1 border-bottom">
                  <span className="fw-semibold text-secondary">Total Tare</span>
                  <span className="fw-bold fs-6 text-dark">{totalTare.toLocaleString()}</span>
                </div>
                <div className="d-flex justify-content-between py-1">
                  <span className="fw-bold text-success">Total Nett</span>
                  <span className="fw-bold fs-5 text-success">{totalNett.toLocaleString()}</span>
                </div>
              </div>
            </form>
          </div>
        </div>

        {/* Right Column: Tabbed Data Grid */}
        <div className="col-lg-8 col-md-7">
          <div className="card border-0 shadow-sm rounded-2 bg-white h-100 overflow-hidden">
            
            {/* Tabs Header */}
            <div className="d-flex border-bottom bg-light px-2 pt-2 gap-1">
              {['Report', 'Supplier', 'Material', 'Vehicle'].map(tab => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  className={`btn btn-sm px-3 py-1.5 fw-semibold border-bottom-0 rounded-top ${
                    activeTab === tab 
                      ? 'bg-white text-dark border fw-bold shadow-sm' 
                      : 'text-secondary bg-transparent'
                  }`}
                  style={{ marginBottom: '-1px' }}
                >
                  {tab}
                </button>
              ))}
              {activeTab === 'Report' && (
                <div className="ms-auto pb-1 pe-1">
                  <ColumnPicker columns={REPORT_COLUMNS} selected={selectedCols} onToggle={toggleCol} onSelectAll={selectAllCols} />
                </div>
              )}
            </div>

            {/* Tab Body */}
            <div className="p-2 flex-grow-1" style={{ minHeight: '380px' }}>
              {loading ? (
                <div className="p-5 text-center"><Loader label="Loading Purchase Report..." /></div>
              ) : (
                <>
                  {/* Tab 1: Detailed Report (columns chosen with the Columns button) */}
                  {activeTab === 'Report' && (
                    <ReportDetailTable cols={visibleCols} records={records} isAdmin={isAdmin} onEdit={setEditRecord} />
                  )}

                  {/* Tab 2: Supplier-Wise Summary */}
                  {activeTab === 'Supplier' && (
                    <div className="table-responsive" style={{ maxHeight: '520px' }}>
                      <table className="table table-sm table-hover table-bordered align-middle mb-0" style={{ fontSize: '12px' }}>
                        <thead className="table-secondary text-uppercase fw-bold text-dark" style={{ fontSize: '11px' }}>
                          <tr>
                            <th>Supplier / Farmer</th>
                            <th className="text-center">Total Trips</th>
                            <th className="text-center">Total Bags</th>
                            <th className="text-end">Gross (Kg)</th>
                            <th className="text-end">Tare (Kg)</th>
                            <th className="text-end">Nett (Kg)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {supplierSummary.length === 0 ? (
                            <tr><td colSpan="6" className="text-center py-4 text-muted">No data available.</td></tr>
                          ) : (
                            supplierSummary.map((s, idx) => (
                              <tr key={idx}>
                                <td className="fw-bold text-primary">{s.supplier}</td>
                                <td className="text-center fw-semibold">{s.trips}</td>
                                <td className="text-center fw-bold">{s.bags.toLocaleString()}</td>
                                <td className="text-end">{s.gross.toLocaleString()}</td>
                                <td className="text-end text-muted">{s.tare.toLocaleString()}</td>
                                <td className="text-end fw-bold text-success">{s.net.toLocaleString()}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Tab 3: Material-Wise Summary */}
                  {activeTab === 'Material' && (
                    <div className="table-responsive" style={{ maxHeight: '520px' }}>
                      <table className="table table-sm table-hover table-bordered align-middle mb-0" style={{ fontSize: '12px' }}>
                        <thead className="table-secondary text-uppercase fw-bold text-dark" style={{ fontSize: '11px' }}>
                          <tr>
                            <th>Material / Variety</th>
                            <th className="text-center">Total Trips</th>
                            <th className="text-center">Total Bags</th>
                            <th className="text-end">Gross (Kg)</th>
                            <th className="text-end">Tare (Kg)</th>
                            <th className="text-end">Nett (Kg)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {materialSummary.length === 0 ? (
                            <tr><td colSpan="6" className="text-center py-4 text-muted">No data available.</td></tr>
                          ) : (
                            materialSummary.map((m, idx) => (
                              <tr key={idx}>
                                <td className="fw-bold text-dark">{m.material}</td>
                                <td className="text-center fw-semibold">{m.trips}</td>
                                <td className="text-center fw-bold">{m.bags.toLocaleString()}</td>
                                <td className="text-end">{m.gross.toLocaleString()}</td>
                                <td className="text-end text-muted">{m.tare.toLocaleString()}</td>
                                <td className="text-end fw-bold text-success">{m.net.toLocaleString()}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Tab 4: Vehicle-Wise Summary */}
                  {activeTab === 'Vehicle' && (
                    <div className="table-responsive" style={{ maxHeight: '520px' }}>
                      <table className="table table-sm table-hover table-bordered align-middle mb-0" style={{ fontSize: '12px' }}>
                        <thead className="table-secondary text-uppercase fw-bold text-dark" style={{ fontSize: '11px' }}>
                          <tr>
                            <th>Vehicle No</th>
                            <th className="text-center">Total Trips</th>
                            <th className="text-center">Total Bags</th>
                            <th className="text-end">Gross (Kg)</th>
                            <th className="text-end">Tare (Kg)</th>
                            <th className="text-end">Nett (Kg)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {vehicleSummary.length === 0 ? (
                            <tr><td colSpan="6" className="text-center py-4 text-muted">No data available.</td></tr>
                          ) : (
                            vehicleSummary.map((v, idx) => (
                              <tr key={idx}>
                                <td className="fw-bold text-dark">{v.vehicle_no}</td>
                                <td className="text-center fw-semibold">{v.trips}</td>
                                <td className="text-center fw-bold">{v.bags.toLocaleString()}</td>
                                <td className="text-end">{v.gross.toLocaleString()}</td>
                                <td className="text-end text-muted">{v.tare.toLocaleString()}</td>
                                <td className="text-end fw-bold text-success">{v.net.toLocaleString()}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {editRecord && (
        <ReportEditModal
          type="purchase"
          record={editRecord}
          fields={EDIT_FIELDS}
          calcNet={calcEditNet}
          showToast={showToast}
          onClose={() => setEditRecord(null)}
          onSaved={(updated) => {
            setRecords(prev => prev.map(x => (x.id === editRecord.id ? { ...x, ...updated } : x)));
            setEditRecord(null);
          }}
        />
      )}

      {previewReport && (
        <ReportPreviewModal report={previewReport} showToast={showToast} onClose={() => setPreviewReport(null)} />
      )}
    </div>
  );
}

