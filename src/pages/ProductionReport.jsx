import React, { useState, useEffect, useMemo } from 'react';
import { api } from '../api/client.js';
import SuggestInput from '../components/SuggestInput.jsx';
import Loader from '../components/Loader.jsx';
import { useToast } from '../context/ToastContext.jsx';
import ReportPreviewModal from '../components/ReportPreviewModal.jsx';
import { useColumnSelection, ColumnPicker, ReportDetailTable, previewParts } from '../components/ReportColumns.jsx';

const TABS = ['Report', 'Material', 'Vehicle', 'Route'];

const getLocalDateStr = (offsetDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() - offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const num = v => parseFloat(v) || 0;
const fmt = v => num(v).toLocaleString();
const statusLabel = s => (s === 'COMPLETED' ? 'Completed' : 'Pending 2nd');

const REPORT_COLUMNS = [
  { key: 'dc_num', label: 'DC No', tdClass: 'fw-bold text-danger', cell: r => `#${r.dc_num}`, text: r => r.dc_num },
  { key: 'date', label: 'Date', tdClass: 'small text-muted', cell: r => r.date_time_1 || '-', text: r => r.date_time_1 || '' },
  { key: 'vehicle', label: 'Vehicle', tdClass: 'fw-bold', cell: r => r.vehicle_no, text: r => r.vehicle_no },
  { key: 'material', label: 'Material', cell: r => <strong className="text-dark">{r.material || '-'}</strong>, text: r => r.material || '' },
  { key: 'from', label: 'From', cell: r => r.from_location || '-', text: r => r.from_location || '' },
  { key: 'to', label: 'To', cell: r => r.to_location || '-', text: r => r.to_location || '' },
  { key: 'bags', label: 'Bags', align: 'center', cell: r => r.bags || 0, text: r => r.bags || 0, total: t => t.bags },
  { key: 'gross', label: 'Gross (Kg)', align: 'right', cell: r => fmt(r.gross), text: r => fmt(r.gross), total: t => fmt(t.gross) },
  { key: 'tare', label: 'Tare (Kg)', align: 'right', tdClass: 'text-end text-muted', cell: r => fmt(r.tare), text: r => fmt(r.tare), total: t => fmt(t.tare) },
  { key: 'ded', label: 'Other Ded (Kg)', align: 'right', cell: r => fmt(r.other_deduction), text: r => fmt(r.other_deduction), total: t => fmt(t.ded) },
  { key: 'net', label: 'Nett (Kg)', align: 'right', tdClass: 'text-end fw-bold text-primary', cell: r => fmt(r.net), text: r => fmt(r.net), total: t => fmt(t.net) },
  {
    key: 'status', label: 'Status',
    cell: r => <span className={`badge ${r.status === 'COMPLETED' ? 'bg-success' : 'bg-warning text-dark'}`}>{statusLabel(r.status)}</span>,
    text: r => statusLabel(r.status)
  }
];

export default function ProductionReport() {
  const { showToast } = useToast ? useToast() : { showToast: (m, t) => alert(`${t || 'INFO'}: ${m}`) };
  const [previewReport, setPreviewReport] = useState(null);

  // Filters
  const [vehicle, setVehicle] = useState('');
  const [material, setMaterial] = useState('');
  const [status, setStatus] = useState('ALL'); // ALL | COMPLETED | 1ST_PENDING

  const todayStr = getLocalDateStr(0);
  const minDateStr = ''; // any past date is allowed for every user (no future dates)
  const [fromDate, setFromDate] = useState(todayStr);
  const [toDate, setToDate] = useState(todayStr);

  const [records, setRecords] = useState([]);
  const [activeTab, setActiveTab] = useState('Report');
  const [loading, setLoading] = useState(false);
  const [materialsList, setMaterialsList] = useState([]);

  const fetchRecords = async () => {
    setLoading(true);
    try {
      const list = (await api.rice.getProductionList({ search: vehicle || material || '', limit: 5000 })) || [];
      let filtered = list;

      if (vehicle.trim()) {
        const v = vehicle.trim().toLowerCase();
        filtered = filtered.filter(r => String(r.vehicle_no || '').toLowerCase().includes(v));
      }
      if (material.trim()) {
        const m = material.trim().toLowerCase();
        filtered = filtered.filter(r => String(r.material || '').toLowerCase().includes(m));
      }
      if (status !== 'ALL') {
        filtered = filtered.filter(r => r.status === status);
      }
      if (fromDate) {
        const from = new Date(fromDate);
        from.setHours(0, 0, 0, 0);
        filtered = filtered.filter(r => {
          const d = new Date(r.date_time_1);
          return isNaN(d.getTime()) || d >= from;
        });
      }
      if (toDate) {
        const to = new Date(toDate);
        to.setHours(23, 59, 59, 999);
        filtered = filtered.filter(r => {
          const d = new Date(r.date_time_1);
          return isNaN(d.getTime()) || d <= to;
        });
      }
      setRecords(filtered);
    } catch (e) {
      console.error('[ProductionReport] Error fetching:', e);
      showToast('Error loading production report', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    api.rice.getMasters('material').then(m => setMaterialsList(m || [])).catch(() => {});
    fetchRecords();
  }, []);

  const handleSearch = (e) => {
    if (e) e.preventDefault();
    fetchRecords();
  };

  // Only completed trips have a nett weight; pending ones count as trips in progress.
  const completed = records.filter(r => r.status === 'COMPLETED');
  const totalTrips = records.length;
  const totalBags = records.reduce((a, r) => a + (parseInt(r.bags, 10) || 0), 0);
  const totalGross = completed.reduce((a, r) => a + num(r.gross), 0);
  const totalTare = completed.reduce((a, r) => a + num(r.tare), 0);
  const totalDed = completed.reduce((a, r) => a + num(r.other_deduction), 0);
  const totalNett = completed.reduce((a, r) => a + num(r.net), 0);

  const groupBy = (keyFn) => {
    const map = {};
    records.forEach(r => {
      const k = keyFn(r);
      if (!map[k]) map[k] = { key: k, trips: 0, bags: 0, gross: 0, tare: 0, net: 0 };
      map[k].trips += 1;
      map[k].bags += parseInt(r.bags, 10) || 0;
      if (r.status === 'COMPLETED') {
        map[k].gross += num(r.gross);
        map[k].tare += num(r.tare);
        map[k].net += num(r.net);
      }
    });
    return Object.values(map);
  };

  const materialSummary = useMemo(() => groupBy(r => r.material || 'GENERAL'), [records]);
  const vehicleSummary = useMemo(() => groupBy(r => r.vehicle_no || 'UNKNOWN'), [records]);
  const routeSummary = useMemo(
    () => groupBy(r => `${r.from_location || '-'} → ${r.to_location || '-'}`),
    [records]
  );

  // Which detail columns are shown on screen and in Print / Excel / PDF (remembered on this PC)
  const { visibleCols, selected: selectedCols, toggle: toggleCol, selectAll: selectAllCols } = useColumnSelection('production', REPORT_COLUMNS);

  // Print / PDF / Excel all open a preview of the tab being viewed
  const buildPreviewReport = () => {
    const n = v => num(v).toLocaleString();
    const period = `From ${fromDate} To ${toDate}`;
    const fileBase = `Production_${activeTab}_Report_${fromDate}_to_${toDate}`;
    if (activeTab === 'Report') {
      const parts = previewParts(
        visibleCols, records,
        { trips: totalTrips, bags: totalBags, gross: totalGross, tare: totalTare, ded: totalDed, net: totalNett },
        `${totalTrips} Trips`
      );
      return { title: 'PRODUCTION WEIGHMENT REPORT', subtitle: period, fileBase, landscape: visibleCols.length > 5, ...parts };
    }
    const groups = {
      Material: ['Material', materialSummary],
      Vehicle: ['Vehicle No', vehicleSummary],
      Route: ['From → To', routeSummary]
    };
    const [label, list] = groups[activeTab];
    return {
      title: `PRODUCTION REPORT - ${activeTab.toUpperCase()} WISE`, subtitle: period, fileBase, landscape: false,
      columns: [{ label }, { label: 'Trips', align: 'center' }, { label: 'Bags', align: 'center' }, { label: 'Gross (Kg)', align: 'right' }, { label: 'Tare (Kg)', align: 'right' }, { label: 'Nett (Kg)', align: 'right' }],
      rows: list.map(s => [s.key, s.trips, s.bags, n(s.gross), n(s.tare), n(s.net)]),
      totals: ['TOTAL', totalTrips, totalBags, n(totalGross), n(totalTare), n(totalNett)]
    };
  };

  const dateInput = (value, setter) => (
    <input
      type="date"
      className="form-control form-control-sm"
      value={value}
      min={minDateStr}
      max={todayStr}
      onChange={e => {
        const val = e.target.value;
        if (!val || (val >= minDateStr && val <= todayStr)) setter(val);
      }}
    />
  );

  const summaryTable = (label, list) => (
    <div className="table-responsive" style={{ maxHeight: '520px' }}>
      <table className="table table-sm table-hover table-bordered align-middle mb-0" style={{ fontSize: '12px' }}>
        <thead className="table-secondary text-uppercase fw-bold text-dark" style={{ fontSize: '11px' }}>
          <tr>
            <th>{label}</th>
            <th className="text-center">Total Trips</th>
            <th className="text-center">Bags</th>
            <th className="text-end">Gross (Kg)</th>
            <th className="text-end">Tare (Kg)</th>
            <th className="text-end">Nett (Kg)</th>
          </tr>
        </thead>
        <tbody>
          {list.length === 0 ? (
            <tr><td colSpan="6" className="text-center py-4 text-muted">No data available.</td></tr>
          ) : (
            list.map((s, idx) => (
              <tr key={idx}>
                <td className="fw-bold text-dark">{s.key}</td>
                <td className="text-center fw-semibold">{s.trips}</td>
                <td className="text-center">{s.bags}</td>
                <td className="text-end">{s.gross.toLocaleString()}</td>
                <td className="text-end text-muted">{s.tare.toLocaleString()}</td>
                <td className="text-end fw-bold text-primary">{s.net.toLocaleString()}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="container-fluid p-3 animate-fade-in" style={{ fontFamily: 'Segoe UI, sans-serif' }}>
      <div className="row g-3">
        {/* Left Column: Filter Panel & Totals */}
        <div className="col-lg-4 col-md-5">
          <div className="card border-0 shadow-sm rounded-2 p-3 bg-white h-100">
            <form onSubmit={handleSearch}>
              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Vehicle</label>
                <div className="col-8">
                  <input type="text" className="form-control form-control-sm text-uppercase" value={vehicle} onChange={e => setVehicle(e.target.value)} />
                </div>
              </div>

              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Material</label>
                <div className="col-8">
                  <SuggestInput className="text-uppercase" value={material} onChange={setMaterial} options={materialsList} />
                </div>
              </div>

              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">Status</label>
                <div className="col-8">
                  <select className="form-select form-select-sm" value={status} onChange={e => setStatus(e.target.value)}>
                    <option value="ALL">All</option>
                    <option value="COMPLETED">Completed</option>
                    <option value="1ST_PENDING">Pending 2nd weighment</option>
                  </select>
                </div>
              </div>


              <div className="row align-items-center mb-2">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">From Date</label>
                <div className="col-8">{dateInput(fromDate, setFromDate)}</div>
              </div>

              <div className="row align-items-center mb-3">
                <label className="col-4 col-form-label col-form-label-sm fw-bold text-dark">To Date</label>
                <div className="col-8">{dateInput(toDate, setToDate)}</div>
              </div>

              <div className="row g-2 mb-4">
                <div className="col-6">
                  <button type="submit" className="btn btn-sm w-100 fw-bold text-white shadow-sm" style={{ backgroundColor: '#2e7d32', borderColor: '#1b5e20' }}>Search</button>
                </div>
                {['Print', 'EXCEL', 'PDF'].map(label => (
                  <div className="col-6" key={label}>
                    <button
                      type="button"
                      onClick={() => setPreviewReport(buildPreviewReport())}
                      className="btn btn-sm w-100 fw-bold text-white shadow-sm"
                      style={{ backgroundColor: '#d32f2f', borderColor: '#c62828' }}
                    >
                      {label}
                    </button>
                  </div>
                ))}
              </div>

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
            <div className="d-flex border-bottom bg-light px-2 pt-2 gap-1">
              {TABS.map(tab => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveTab(tab)}
                  className={`btn btn-sm px-3 py-1.5 fw-semibold border-bottom-0 rounded-top ${
                    activeTab === tab ? 'bg-white text-dark border fw-bold shadow-sm' : 'text-secondary bg-transparent'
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

            <div className="p-2 flex-grow-1" style={{ minHeight: '380px' }}>
              {loading ? (
                <div className="p-5 text-center"><Loader label="Loading Production Data..." /></div>
              ) : (
                <>
                  {activeTab === 'Report' && (
                    <ReportDetailTable cols={visibleCols} records={records} isAdmin={false} />
                  )}

                  {activeTab === 'Material' && summaryTable('Material', materialSummary)}
                  {activeTab === 'Vehicle' && summaryTable('Vehicle No', vehicleSummary)}
                  {activeTab === 'Route' && summaryTable('From → To', routeSummary)}
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {previewReport && (
        <ReportPreviewModal report={previewReport} showToast={showToast} onClose={() => setPreviewReport(null)} />
      )}
    </div>
  );
}
