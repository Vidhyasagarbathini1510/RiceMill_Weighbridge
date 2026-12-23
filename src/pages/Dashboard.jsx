import React, { useState, useEffect, useMemo } from 'react';
import { NavLink } from 'react-router-dom';
import { api } from '../api/client.js';
import Loader from '../components/Loader.jsx';
import CameraPlayer from '../components/CameraPlayer.jsx';
import CameraPreviewModal from '../components/CameraPreviewModal.jsx';
import './dashboard.css';

const LAYOUT_KEY = 'dashboard.camLayout';

const Icon = {
  paddy: <path d="M12 22V8M12 8c0-3 2-5 5-6 0 3-2 5-5 6zm0 0c0-3-2-5-5-6 0 3 2 5 5 6zm0 6c0-3 2-5 5-6 0 3-2 5-5 6zm0 0c0-3-2-5-5-6 0 3 2 5 5 6z" />,
  rice: <><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /><polyline points="3.3 7 12 12 20.7 7" /><line x1="12" y1="22" x2="12" y2="12" /></>,
  truck: <><rect x="1" y="3" width="15" height="13" /><polygon points="16 8 20 8 23 11 23 16 16 16 16 8" /><circle cx="5.5" cy="18.5" r="2.5" /><circle cx="18.5" cy="18.5" r="2.5" /></>,
  receipt: <><path d="M4 2v20l3-2 3 2 3-2 3 2 3-2 2 2V2l-2 2-3-2-3 2-3-2-3 2z" /><line x1="8" y1="9" x2="16" y2="9" /><line x1="8" y1="13" x2="14" y2="13" /></>,
  camera: <><path d="M23 7l-7 5 7 5V7z" /><rect x="1" y="5" width="15" height="14" rx="2" /></>,
  plus: <><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></>,
  inward: <><polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" /><line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" /></>,
  check: <><polyline points="9 11 12 14 22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>,
  arrow: <><line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" /></>,
  expand: <><polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" /><line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" /></>,
  grid: <><rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" /><rect x="14" y="14" width="7" height="7" /><rect x="3" y="14" width="7" height="7" /></>,
  single: <rect x="3" y="3" width="18" height="18" rx="2" />,
  cloud: <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z" />,
};

function Svg({ children, size = 20, stroke = 2 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

const fmtMT = (kg) => (parseFloat(kg || 0) / 1000).toFixed(2);
const fmtKg = (kg) => parseFloat(kg || 0).toLocaleString('en-IN');

// Ticking timestamp for the camera overlay. Kept in its own component so the
// once-a-second re-render never touches the video players.
function CamClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="rmd-cam-time">
      {now.toLocaleDateString('en-GB')} {now.toLocaleTimeString('en-GB')}
    </span>
  );
}

function CameraPanel({ cameras, onPreview }) {
  const [layout, setLayout] = useState(() => {
    try { return localStorage.getItem(LAYOUT_KEY) || 'grid'; } catch { return 'grid'; }
  });
  const [focusId, setFocusId] = useState(null);

  const changeLayout = (l) => {
    setLayout(l);
    try { localStorage.setItem(LAYOUT_KEY, l); } catch { /* ignore */ }
  };

  const active = cameras.filter((c) => c.is_active !== 0);
  const focused = active.find((c) => c.id === focusId) || active[0];
  const shown = layout === 'single' ? (focused ? [focused] : []) : active.slice(0, 4);
  const online = active.filter((c) => c.status === 'online').length;

  return (
    <section className="rmd-card rmd-cam-panel">
      <header className="rmd-card-head">
        <h2 className="rmd-card-title">
          <Svg size={16}>{Icon.camera}</Svg> Live CCTV · Weighbridge
        </h2>
        <div className="rmd-cam-tools">
          {active.length > 0 && (
            <span className="rmd-cam-count">{online > 0 ? `${online}/${active.length} online` : `${active.length} cameras`}</span>
          )}
          <div className="rmd-seg" role="group" aria-label="Camera layout">
            <button type="button" className={layout === 'single' ? 'on' : ''} onClick={() => changeLayout('single')} title="Single view">
              <Svg size={14}>{Icon.single}</Svg>
            </button>
            <button type="button" className={layout === 'grid' ? 'on' : ''} onClick={() => changeLayout('grid')} title="2 × 2 grid">
              <Svg size={14}>{Icon.grid}</Svg>
            </button>
          </div>
          <NavLink to="/grid" className="rmd-link">All cameras <Svg size={12} stroke={2.5}>{Icon.arrow}</Svg></NavLink>
        </div>
      </header>

      {active.length === 0 ? (
        <div className="rmd-cam-empty">
          <Svg size={34} stroke={1.5}>{Icon.camera}</Svg>
          <strong>No cameras configured</strong>
          <span>Add RTSP cameras in Settings to watch the weighbridge here.</span>
          <NavLink to="/settings" className="rmd-btn rmd-btn-ghost">Open Settings</NavLink>
        </div>
      ) : (
        <>
          <div className="rmd-cam-grid" data-count={shown.length}>
            {shown.map((cam, idx) => (
              <div
                key={cam.id}
                className="rmd-cam-tile"
                onClick={() => onPreview(cam)}
                title="Click to enlarge"
              >
                <div className="rmd-cam-backdrop"><Svg size={30} stroke={1.5}>{Icon.camera}</Svg></div>
                <CameraPlayer camera={cam} mode="fmp4" objectFit="cover" />
                <span className="rmd-cam-live"><i /> LIVE</span>
                <div className="rmd-cam-meta">
                  <span className="rmd-cam-name">CAM {idx + 1} · {cam.name}</span>
                  <CamClock />
                </div>
                <span className="rmd-cam-expand"><Svg size={16}>{Icon.expand}</Svg></span>
              </div>
            ))}
          </div>
          {layout === 'single' && active.length > 1 && (
            <div className="rmd-cam-tabs">
              {active.map((cam) => (
                <button
                  key={cam.id}
                  type="button"
                  className={focused && focused.id === cam.id ? 'on' : ''}
                  onClick={() => setFocusId(cam.id)}
                >
                  <span className={`rmd-dot ${cam.status === 'online' ? 'ok' : cam.status === 'offline' ? 'bad' : ''}`} />
                  {cam.name}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function KpiCard({ tone, label, icon, value, unit, children }) {
  return (
    <div className={`rmd-kpi tone-${tone}`}>
      <div className="rmd-kpi-top">
        <span className="rmd-kpi-label">{label}</span>
        <span className="rmd-kpi-icon"><Svg size={20}>{icon}</Svg></span>
      </div>
      <div className="rmd-kpi-value">
        {value}{unit && <small>{unit}</small>}
      </div>
      <div className="rmd-kpi-foot">{children}</div>
    </div>
  );
}

function RecentTable({ title, tone, to, rows, cols, empty }) {
  return (
    <section className="rmd-card">
      <header className="rmd-card-head">
        <h2 className={`rmd-card-title tone-${tone}`}>{title}</h2>
        <NavLink to={to} className="rmd-link">View all <Svg size={12} stroke={2.5}>{Icon.arrow}</Svg></NavLink>
      </header>
      {rows.length === 0 ? (
        <div className="rmd-empty">{empty}</div>
      ) : (
        <div className="rmd-table-wrap">
          <table className="rmd-table">
            <thead>
              <tr>{cols.map((c) => <th key={c.key} className={c.right ? 'r' : ''}>{c.label}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  {cols.map((c) => <td key={c.key} className={c.right ? 'r' : ''}>{c.render(r)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const nettCell = (tone) => (r) => (parseFloat(r.net || 0) > 0
  ? <b className={`rmd-num tone-${tone}`}>{fmtKg(r.net)}</b>
  : <span className="rmd-pill warn">In yard</span>);

const PURCHASE_COLS = [
  { key: 'dc', label: 'DC No', render: (r) => <span className="rmd-dc">#{r.dc_num}</span> },
  { key: 'veh', label: 'Vehicle', render: (r) => <b>{r.vehicle_no}</b> },
  { key: 'sup', label: 'Supplier', render: (r) => r.supplier || '—' },
  { key: 'bags', label: 'Bags', right: true, render: (r) => <span className="rmd-num">{r.bags || 0}</span> },
  { key: 'net', label: 'Nett (Kg)', right: true, render: nettCell('ok') },
];

const SALES_COLS = [
  { key: 'dc', label: 'DC No', render: (r) => <span className="rmd-dc">#{r.dc_num}</span> },
  { key: 'veh', label: 'Vehicle', render: (r) => <b>{r.vehicle_no}</b> },
  { key: 'party', label: 'Party', render: (r) => r.party || 'CASH' },
  { key: 'mat', label: 'Material', render: (r) => (r.material ? <span className="rmd-pill gold">{r.material}</span> : '—') },
  { key: 'net', label: 'Nett (Kg)', right: true, render: nettCell('gold') },
];

export default function Dashboard() {
  const [stats, setStats] = useState(null);
  const [syncStatus, setSyncStatus] = useState({ pending: 0, completed: 0, failed: 0 });
  const [recentPurchases, setRecentPurchases] = useState([]);
  const [recentSales, setRecentSales] = useState([]);
  const [cameras, setCameras] = useState([]);
  const [previewCam, setPreviewCam] = useState(null);

  const loadData = async () => {
    try {
      const [s, sync, pList, sList] = await Promise.all([
        api.rice.getStats(),
        api.rice.getSyncStatus(),
        api.rice.getPurchaseList({}),
        api.rice.getSalesList({})
      ]);
      setStats(s);
      if (sync) setSyncStatus(sync);
      setRecentPurchases((pList || []).slice(0, 6));
      setRecentSales((sList || []).slice(0, 6));
    } catch (e) {
      console.error('[Dashboard] Error loading data:', e);
    }
  };

  useEffect(() => {
    loadData();
    const interval = setInterval(loadData, 4000);
    return () => clearInterval(interval);
  }, []);

  // Cameras load once — re-fetching would hand CameraPlayer new objects and
  // is unnecessary since the RTSP URLs only change from Settings.
  useEffect(() => {
    api.cameras().then(setCameras).catch(() => setCameras([]));
  }, []);

  const yard = useMemo(() => ({
    inward: stats?.pendingPaddyTrucks || 0,
    outward: stats?.pendingRiceTrucks || 0,
  }), [stats]);

  if (!stats) return <Loader label="Loading Rice Mill Dashboard..." />;

  const yardTotal = yard.inward + yard.outward;
  const pending = syncStatus.pending || 0;

  return (
    <div className="rmd animate-fade-in">
      {/* Header */}
      <div className="rmd-head">
        <div>
          <h1 className="rmd-title">Operations Overview</h1>
          <p className="rmd-sub">Paddy inward, rice dispatch and live yard monitoring</p>
        </div>
        <div className="rmd-head-actions">
          <span className={`rmd-sync ${pending > 0 ? 'warn' : 'ok'}`} title="Cloud sync status">
            <Svg size={14}>{Icon.cloud}</Svg>
            {pending > 0 ? `${pending} pending sync` : 'All synced'}
          </span>
          <NavLink to="/purchase/first" className="rmd-btn rmd-btn-ok">
            <Svg size={14} stroke={2.5}>{Icon.plus}</Svg> Purchase 1st
          </NavLink>
          <NavLink to="/sales/first" className="rmd-btn rmd-btn-gold">
            <Svg size={14} stroke={2.5}>{Icon.plus}</Svg> Sales 1st
          </NavLink>
        </div>
      </div>

      {/* KPIs */}
      <div className="rmd-kpis">
        <KpiCard tone="ok" label="Paddy Inward" icon={Icon.paddy} value={fmtMT(stats.totalPaddyInwardKg)} unit="MT">
          <b>{fmtKg(stats.totalPaddyBags)}</b> bags received
        </KpiCard>
        <KpiCard tone="gold" label="Rice Dispatched" icon={Icon.rice} value={fmtMT(stats.totalRiceOutwardKg)} unit="MT">
          <b>{fmtKg(stats.totalRiceBags)}</b> bags dispatched
        </KpiCard>
        <KpiCard tone="navy" label="Trucks in Yard" icon={Icon.truck} value={yardTotal} unit={yardTotal === 1 ? 'truck' : 'trucks'}>
          <span className="tone-ok">{yard.inward} inward</span> · <span className="tone-gold">{yard.outward} outward</span>
        </KpiCard>
        <KpiCard tone="plum" label="Public Weighments" icon={Icon.receipt}
                 value={`₹ ${parseFloat(stats.totalOthersCharges || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`}>
          <b>{stats.totalOthersWeighments || 0}</b> passes issued
        </KpiCard>
      </div>

      {/* Cameras + side column */}
      <div className="rmd-main">
        <CameraPanel cameras={cameras} onPreview={setPreviewCam} />

        <div className="rmd-side">
          <section className="rmd-card">
            <header className="rmd-card-head">
              <h2 className="rmd-card-title">Quick Workflows</h2>
            </header>
            <nav className="rmd-flows">
              <NavLink to="/purchase/first" className="rmd-flow">
                <span className="rmd-flow-ic tone-ok"><Svg size={18} stroke={2.2}>{Icon.inward}</Svg></span>
                <span><b>Purchase · 1st Weighment</b><small>Inward paddy truck gross weight</small></span>
                <Svg size={14} stroke={2.5}>{Icon.arrow}</Svg>
              </NavLink>
              <NavLink to="/purchase/second" className="rmd-flow">
                <span className="rmd-flow-ic tone-ok"><Svg size={18} stroke={2.2}>{Icon.check}</Svg></span>
                <span><b>Purchase · 2nd Weighment</b><small>Empty truck tare &amp; paddy receipt</small></span>
                <Svg size={14} stroke={2.5}>{Icon.arrow}</Svg>
              </NavLink>
              <NavLink to="/sales/first" className="rmd-flow">
                <span className="rmd-flow-ic tone-gold"><Svg size={18} stroke={2.2}>{Icon.truck}</Svg></span>
                <span><b>Sales · 1st Weighment</b><small>Empty truck tare before loading</small></span>
                <Svg size={14} stroke={2.5}>{Icon.arrow}</Svg>
              </NavLink>
              <NavLink to="/sales/second" className="rmd-flow">
                <span className="rmd-flow-ic tone-gold"><Svg size={18} stroke={2.2}>{Icon.rice}</Svg></span>
                <span><b>Sales · 2nd Weighment</b><small>Loaded rice gross &amp; dispatch challan</small></span>
                <Svg size={14} stroke={2.5}>{Icon.arrow}</Svg>
              </NavLink>
            </nav>
          </section>

          <section className="rmd-card">
            <header className="rmd-card-head">
              <h2 className="rmd-card-title">Yard Status</h2>
              <span className="rmd-pill navy">{yardTotal} waiting</span>
            </header>
            <div className="rmd-yard">
              <div className="rmd-yard-row">
                <span>Paddy trucks awaiting tare</span>
                <b className="tone-ok">{yard.inward}</b>
              </div>
              <div className="rmd-yard-bar">
                <i className="ok" style={{ width: `${yardTotal ? (yard.inward / yardTotal) * 100 : 0}%` }} />
                <i className="gold" style={{ width: `${yardTotal ? (yard.outward / yardTotal) * 100 : 0}%` }} />
              </div>
              <div className="rmd-yard-row">
                <span>Rice trucks awaiting gross</span>
                <b className="tone-gold">{yard.outward}</b>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Recent activity */}
      <div className="rmd-recent">
        <RecentTable
          title="Recent Paddy Inward" tone="ok" to="/purchase/duplicate"
          rows={recentPurchases} cols={PURCHASE_COLS} empty="No recent purchase weighments."
        />
        <RecentTable
          title="Recent Rice Dispatches" tone="gold" to="/sales/duplicate"
          rows={recentSales} cols={SALES_COLS} empty="No recent sales weighments."
        />
      </div>

      {previewCam && <CameraPreviewModal camera={previewCam} onClose={() => setPreviewCam(null)} />}
    </div>
  );
}
