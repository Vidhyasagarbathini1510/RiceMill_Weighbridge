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
  { key: 'party', label: 'PARTY' },
  { key: 'material', label: 'MATERIAL' },
  { key: 'bags', label: 'BAGS', num: true },
  { key: 'bags_wt', label: 'BAGS WT (KG)', num: true },
  { key: 'hamali', label: 'HAMALI (₹)', num: true },
  { key: 'gross', label: 'GROSS (KG)', num: true },
  { key: 'tare', label: 'TARE (KG)', num: true },
  { key: 'other_deduction', label: 'OTHER DEDUCTION (KG)', num: true },
  { key: 'remarks', label: '1ST WT REMARKS', wide: true },
  { key: 'remarks_2', label: '2ND WT REMARKS', wide: true }
];
const calcEditNet = v => Math.max(0, v.gross - v.tare - v.bags_wt - v.other_deduction);

const fmt = v => (parseFloat(v) || 0).toLocaleString();

const REPORT_COLUMNS = [
  { key: 'dc_num', label: 'DC No', tdClass: 'fw-bold text-danger', cell: r => `#${r.dc_num}`, text: r => r.dc_num },
  { key: 'date', label: 'Date', tdClass: 'small text-muted', cell: r => r.date_time_1 || r.date_time_2 || '-', text: r => r.date_time_1 || r.date_time_2 || '' },
  { key: 'vehicle', label: 'Vehicle', tdClass: 'fw-bold', cell: r => r.vehicle_no, text: r => r.vehicle_no },
  { key: 'party', label: 'Party', cell: r => r.party || 'CASH SALE', text: r => r.party || 'CASH SALE' },
  { key: 'material', label: 'Material', cell: r => <strong className="text-success">{r.material || 'RICE'}</strong>, text: r => r.material || 'RICE' },
  { key: 'center', label: 'Center', cell: r => r.center || '-', text: r => r.center || '' },
  { key: 'bags', label: 'Bags', align: 'center', cell: r => r.bags || 0, text: r => r.bags || 0, total: t => t.bags },
  { key: 'gross', label: 'Gross (Kg)', align: 'right', cell: r => fmt(r.gross), text: r => fmt(r.gross), total: t => fmt(t.gross) },
  { key: 'tare', label: 'Tare (Kg)', align: 'right', tdClass: 'text-end text-muted', cell: r => fmt(r.tare), text: r => fmt(r.tare), total: t => fmt(t.tare) },
  { key: 'bags_wt', label: 'Bags Wt (Kg)', align: 'right', cell: r => fmt(r.bags_wt), text: r => fmt(r.bags_wt), total: t => fmt(t.bagsWt) },
  { key: 'ded', label: 'Other Ded (Kg)', align: 'right', cell: r => fmt(r.other_deduction), text: r => fmt(r.other_deduction), total: t => fmt(t.ded) },
  { key: 'net', label: 'Nett (Kg)', align: 'right', tdClass: 'text-end fw-bold text-primary', cell: r => fmt(r.net), text: r => fmt(r.net), total: t => fmt(t.net) }
];

export default function SalesReport() {
  const { showToast } = useToast ? useToast() : { showToast: (m, t) => alert(`${t || 'INFO'}: ${m}`) };
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [editRecord, setEditRecord] = useState(null);
  const [previewReport, setPreviewReport] = useState(null);

  // Filter States
  const [vehicle, setVehicle] = useState('');
  const [party, setParty] = useState('');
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
  const [activeTab, setActiveTab] = useState('Report'); // 'Report' | 'Party' | 'Material' | 'Vehicle'
  const [loading, setLoading] = useState(false);
  const [liveScaleWeight, setLiveScaleWeight] = useState('0');

  // Masters
  const [partiesList, setPartiesList] = useState([]);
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
      const list = await api.rice.getSalesList({
        search: vehicle || party || material || '',
        limit: 5000
      });

      // Filter client-side by exact criteria & date range if present
      let filtered = list || [];

      if (vehicle.trim()) {
        const v = vehicle.trim().toLowerCase();
        filtered = filtered.filter(r => String(r.vehicle_no || '').toLowerCase().includes(v));
      }

      if (party.trim()) {
        const p = party.trim().toLowerCase();
        filtered = filtered.filter(r => String(r.party || '').toLowerCase().includes(p));
      }

      if (material.trim()) {
        const m = material.trim().toLowerCase();
        filtered = filtered.filter(r => String(r.material || '').toLowerCase().includes(m));
      }

      if (fromDate) {
        const from = new Date(fromDate);
        from.setHours(0, 0, 0, 0);
        filtered = filtered.filter(r => {
          if (!r.date_time_1 && !r.date_time_2) return true;
          const recDate = new Date(r.date_time_1 || r.date_time_2);
          return isNaN(recDate.getTime()) || recDate >= from;
        });
      }

      if (toDate) {
        const to = new Date(toDate);
        to.setHours(23, 59, 59, 999);
        filtered = filtered.filter(r => {
          if (!r.date_time_1 && !r.date_time_2) return true;
          const recDate = new Date(r.date_time_1 || r.date_time_2);
          return isNaN(recDate.getTime()) || recDate <= to;
        });
      }

      setRecords(filtered);
    } catch (e) {
      console.error('[SalesReport] Error fetching:', e);
      showToast('Error loading sales report', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    api.rice.getMasters('material').then(m => setMaterialsList(m || [])).catch(() => {});
    api.rice.getMasters('party').then(p => setPartiesList(p || [])).catch(() => {});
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
  const totalBagsWt = records.reduce((acc, r) => acc + (parseFloat(r.bags_wt) || 0), 0);
  const totalNett = records.reduce((acc, r) => acc + (parseFloat(r.net) || 0), 0);

  // Grouped by Party
  const partySummary = React.useMemo(() => {
    const map = {};
    records.forEach(r => {
      const p = r.party || 'CASH SALE';
      if (!map[p]) map[p] = { party: p, trips: 0, bags: 0, gross: 0, tare: 0, net: 0 };
      map[p].trips += 1;
      map[p].bags += parseInt(r.bags, 10) || 0;
      map[p].gross += parseFloat(r.gross) || 0;
      map[p].tare += parseFloat(r.tare) || 0;
      map[p].net += parseFloat(r.net) || 0;
    });
    return Object.values(map);
  }, [records]);

  // Grouped by Material
  const materialSummary = React.useMemo(() => {
    const map = {};
    records.forEach(r => {
      const m = r.material || 'RICE';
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
  const { visibleCols, selected: selectedCols, toggle: toggleCol, selectAll: selectAllCols } = useColumnSelection('sales', REPORT_COLUMNS);

  // Print / PDF / Excel all open a preview of the tab being viewed
  const buildPreviewReport = () => {
    const n = v => (parseFloat(v) || 0).toLocaleString();
    const period = `From ${fromDate} To ${toDate}`;
    const fileBase = `Sales_${activeTab}_Report_${fromDate}_to_${toDate}`;
    if (activeTab === 'Report') {
      const totalDed = records.reduce((a, r) => a + (parseFloat(r.other_deduction) || 0), 0);
      const parts = previewParts(
        visibleCols, records,
        { trips: totalTrips, bags: totalBags, gross: totalGross, tare: totalTare, ded: totalDed, net: totalNett, bagsWt: totalBagsWt, },
        `${totalTrips} Trips`
      );
      return { title: 'RICE DISPATCH (SALES) REPORT', subtitle: period, fileBase, landscape: visibleCols.length > 5, ...parts };
    }
    const groups = { Party: ['Party / Customer', partySummary, 'party'], Material: ['Material', materialSummary, 'material'], Vehicle: ['Vehicle No', vehicleSummary, 'vehicle_no'] };
    const [label, list, key] = groups[activeTab];
    return {
      title: `SALES REPORT - ${activeTab.toUpperCase()} WISE`, subtitle: period, fileBase, landscape: false,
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

              {/* Party */}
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
                  <span className="fw-bold fs-6 text-dark">{totalBags.toLocaleString()}</span>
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
                  <span className="fw-bold text-primary">Total Nett</span>
                  <span className="fw-bold fs-5 text-primary">{totalNett.toLocaleString()}</span>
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
              {['Report', 'Party', 'Material', 'Vehicle'].map(tab => (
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
                <div className="p-5 text-center"><Loader label="Loading Sales Data..." /></div>
              ) : (
                <>
                  {/* Tab 1: Detailed Report (columns chosen with the Columns button) */}
                  {activeTab === 'Report' && (
                    <ReportDetailTable cols={visibleCols} records={records} isAdmin={isAdmin} onEdit={setEditRecord} />
                  )}

                  {/* Tab 2: Party-Wise Summary */}
                  {activeTab === 'Party' && (
                    <div className="table-responsive" style={{ maxHeight: '520px' }}>
                      <table className="table table-sm table-hover table-bordered align-middle mb-0" style={{ fontSize: '12px' }}>
                        <thead className="table-secondary text-uppercase fw-bold text-dark" style={{ fontSize: '11px' }}>
                          <tr>
                            <th>Party / Customer</th>
                            <th className="text-center">Total Trips</th>
                            <th className="text-center">Total Bags</th>
                            <th className="text-end">Gross (Kg)</th>
                            <th className="text-end">Tare (Kg)</th>
                            <th className="text-end">Nett (Kg)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {partySummary.length === 0 ? (
                            <tr><td colSpan="6" className="text-center py-4 text-muted">No data available.</td></tr>
                          ) : (
                            partySummary.map((p, idx) => (
                              <tr key={idx}>
                                <td className="fw-bold text-primary">{p.party}</td>
                                <td className="text-center fw-semibold">{p.trips}</td>
                                <td className="text-center">{p.bags.toLocaleString()}</td>
                                <td className="text-end">{p.gross.toLocaleString()}</td>
                                <td className="text-end text-muted">{p.tare.toLocaleString()}</td>
                                <td className="text-end fw-bold text-success">{p.net.toLocaleString()}</td>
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
                            <th>Material</th>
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
                                <td className="fw-bold text-success">{m.material}</td>
                                <td className="text-center fw-semibold">{m.trips}</td>
                                <td className="text-center">{m.bags.toLocaleString()}</td>
                                <td className="text-end">{m.gross.toLocaleString()}</td>
                                <td className="text-end text-muted">{m.tare.toLocaleString()}</td>
                                <td className="text-end fw-bold text-primary">{m.net.toLocaleString()}</td>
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
                                <td className="text-center">{v.bags.toLocaleString()}</td>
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

      {/* Bottom Processing Indicator (as shown in bottom right of screenshot) */}
      {loading && (
        <div 
          className="position-fixed bottom-0 end-0 m-3 px-3 py-1.5 text-white fw-bold shadow-lg rounded"
          style={{ backgroundColor: '#7f0000', fontSize: '13px', zIndex: 1050 }}
        >
          Processing...
        </div>
      )}

      {editRecord && (
        <ReportEditModal
          type="sales"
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
