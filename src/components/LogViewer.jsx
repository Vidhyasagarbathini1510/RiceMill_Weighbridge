// Read-only viewer for the Audit Logs and Error Logs (admin only; enforced in the main process).
// There is no edit or delete control anywhere: logs cannot be changed from the UI.
import React, { useCallback, useEffect, useState } from 'react';

const fmtTime = (ts) => {
  if (!ts) return '—';
  const d = new Date(ts);
  return isNaN(d) ? ts : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
};

const badge = (text, kind) => (
  <span className={`badge text-bg-${kind}`} style={{ fontSize: '0.7rem' }}>{text}</span>
);
const statusKind = (s) => (s === 'failed' ? 'danger' : 'success');
const levelKind = (l) => (l === 'warn' ? 'warning' : 'danger');

function Json({ title, value }) {
  if (value === undefined || value === null || (typeof value === 'object' && !Object.keys(value).length)) return null;
  return (
    <div className="mb-3">
      <div className="fw-bold text-secondary mb-1" style={{ fontSize: '0.78rem' }}>{title}</div>
      <pre className="bg-light border rounded p-2 mb-0" style={{ fontSize: '0.75rem', maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap' }}>
        {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

function DetailModal({ type, id, onClose }) {
  const [entry, setEntry] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    window.electronAPI.logs.get(type, id).then((res) => {
      if (!alive) return;
      if (res && res.success) setEntry(res.entry); else setErr(res?.message || 'Could not load the entry');
    }).catch((e) => alive && setErr(e.message));
    return () => { alive = false; };
  }, [type, id]);

  const field = (label, val) => (val === undefined || val === null || val === '' ? null : (
    <div className="col-6 col-md-4 mb-2">
      <div className="text-secondary" style={{ fontSize: '0.7rem' }}>{label}</div>
      <div className="fw-semibold" style={{ fontSize: '0.82rem', wordBreak: 'break-word' }}>{val}</div>
    </div>
  ));

  return (
    <div className="modal d-block" style={{ background: 'rgba(0,0,0,0.45)', zIndex: 2000 }} onClick={onClose}>
      <div className="modal-dialog modal-lg modal-dialog-scrollable" onClick={(e) => e.stopPropagation()}>
        <div className="modal-content">
          <div className="modal-header py-2">
            <h6 className="modal-title mb-0">{type === 'audit' ? 'Audit log entry' : 'Error log entry'}</h6>
            <button type="button" className="btn-close" onClick={onClose} />
          </div>
          <div className="modal-body">
            {err && <div className="alert alert-danger py-2">{err}</div>}
            {!entry && !err && <div className="text-secondary">Loading…</div>}
            {entry && (
              <>
                <div className="row">
                  {field('Time', fmtTime(entry.ts))}
                  {field('Module', entry.module)}
                  {type === 'audit' ? field('User', entry.user + (entry.role ? ` (${entry.role})` : '')) : field('Level', entry.level)}
                  {type === 'audit' ? field('Action', entry.action) : field('Source', entry.source)}
                  {type === 'audit' ? field('Record', entry.recordId) : field('User', entry.user)}
                  {type === 'audit' && field('Status', entry.status)}
                  {entry.repeated ? field('Repeated before this', `${entry.repeated} time(s)`) : null}
                </div>
                {field('Entry ID', entry.id)}
                <Json title={type === 'audit' ? 'Summary' : 'Message'} value={entry.summary || entry.message} />
                <Json title="Before" value={entry.before} />
                <Json title="After" value={entry.after} />
                <Json title="Context" value={entry.context} />
                <Json title="Stack trace" value={entry.stack} />
                <div className="text-secondary" style={{ fontSize: '0.68rem', wordBreak: 'break-all' }}>Chain hash: {entry.hash}</div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LogViewer({ type }) {
  const isAudit = type === 'audit';
  const blank = { search: '', module: '', user: '', action: '', level: '', status: '', from: '', to: '' };
  const [filters, setFilters] = useState(blank);
  const [applied, setApplied] = useState(blank);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [data, setData] = useState({ rows: [], total: 0, pages: 1, facets: { modules: [], users: [], actions: [] } });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState(null);
  const [integrity, setIntegrity] = useState(null);

  const load = useCallback(async () => {
    if (!window.electronAPI?.logs) { setError('Logs are available inside the desktop app only.'); return; }
    setLoading(true);
    setError('');
    try {
      const res = await window.electronAPI.logs.list(type, { ...applied, page, pageSize });
      if (res && res.success) { setData(res); if (res.page !== page) setPage(res.page); }
      else setError(res?.message || 'Could not load logs');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [type, applied, page, pageSize]);

  useEffect(() => { load(); }, [load]);

  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const apply = (e) => { if (e) e.preventDefault(); setPage(1); setApplied(filters); };
  const reset = () => { setFilters(blank); setApplied(blank); setPage(1); };

  const verify = async () => {
    setIntegrity({ busy: true });
    try { setIntegrity(await window.electronAPI.logs.verify(type)); }
    catch (e) { setIntegrity({ success: false, message: e.message }); }
  };

  const sel = (value, onChange, label, options) => (
    <select className="form-select form-select-sm" value={value} onChange={onChange} aria-label={label}>
      <option value="">{label}</option>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );

  return (
    <div className="card shadow-sm border-0">
      <div className="card-header bg-white d-flex flex-wrap justify-content-between align-items-center gap-2 py-2">
        <div>
          <span className="fw-bold">{isAudit ? '🧾 Audit Logs' : '⚠️ Error Logs'}</span>
          <span className="text-secondary ms-2" style={{ fontSize: '0.78rem' }}>
            {isAudit ? 'Who did what, and when. Read-only.' : 'Application errors and failures. Read-only.'}
          </span>
        </div>
        <div className="d-flex gap-2">
          <button className="btn btn-sm btn-outline-secondary" onClick={load} disabled={loading}>↻ Refresh</button>
          <button className="btn btn-sm btn-outline-dark" onClick={verify} disabled={integrity?.busy}>🔒 Verify integrity</button>
        </div>
      </div>

      <div className="card-body">
        {integrity && !integrity.busy && (
          <div className={`alert ${integrity.ok ? 'alert-success' : 'alert-danger'} py-2 d-flex justify-content-between`} style={{ fontSize: '0.82rem' }}>
            <span>{integrity.message}</span>
            <button type="button" className="btn-close" onClick={() => setIntegrity(null)} />
          </div>
        )}

        <form className="row g-2 mb-3" onSubmit={apply}>
          <div className="col-12 col-md-4">
            <input className="form-control form-control-sm" placeholder="Search text, record, user…" value={filters.search} onChange={set('search')} />
          </div>
          <div className="col-6 col-md-2"><input type="date" className="form-control form-control-sm" value={filters.from} onChange={set('from')} title="From date" /></div>
          <div className="col-6 col-md-2"><input type="date" className="form-control form-control-sm" value={filters.to} onChange={set('to')} title="To date" /></div>
          <div className="col-6 col-md-2">{sel(filters.module, set('module'), 'All modules', data.facets.modules)}</div>
          {isAudit ? (
            <>
              <div className="col-6 col-md-2">{sel(filters.user, set('user'), 'All users', data.facets.users)}</div>
              <div className="col-6 col-md-2">{sel(filters.action, set('action'), 'All actions', data.facets.actions)}</div>
              <div className="col-6 col-md-2">{sel(filters.status, set('status'), 'Any status', ['success', 'failed'])}</div>
            </>
          ) : (
            <div className="col-6 col-md-2">{sel(filters.level, set('level'), 'Any level', ['error', 'warn'])}</div>
          )}
          <div className="col-12 col-md-auto d-flex gap-2">
            <button type="submit" className="btn btn-sm btn-dark px-3">Search</button>
            <button type="button" className="btn btn-sm btn-light border" onClick={reset}>Clear</button>
          </div>
        </form>

        {error && <div className="alert alert-danger py-2">{error}</div>}

        <div className="table-responsive">
          <table className="table table-sm table-hover align-middle mb-2" style={{ fontSize: '0.8rem' }}>
            <thead className="table-light">
              {isAudit ? (
                <tr><th>Time</th><th>User</th><th>Action</th><th>Module</th><th>Record</th><th>Summary</th><th>Status</th><th /></tr>
              ) : (
                <tr><th>Time</th><th>Level</th><th>Module</th><th>Message</th><th>Source</th><th>User</th><th /></tr>
              )}
            </thead>
            <tbody>
              {data.rows.length === 0 && (
                <tr><td colSpan={8} className="text-center text-secondary py-4">{loading ? 'Loading…' : 'No log entries found.'}</td></tr>
              )}
              {data.rows.map((r) => (
                <tr key={r.id} style={{ cursor: 'pointer' }} onClick={() => setOpenId(r.id)}>
                  <td className="text-nowrap">{fmtTime(r.ts)}</td>
                  {isAudit ? (
                    <>
                      <td>{r.user}</td>
                      <td>{badge(r.action, 'secondary')}</td>
                      <td>{r.module}</td>
                      <td>{r.recordId || '—'}</td>
                      <td style={{ maxWidth: 320 }} className="text-truncate">{r.summary}</td>
                      <td>{badge(r.status || 'success', statusKind(r.status))}</td>
                    </>
                  ) : (
                    <>
                      <td>{badge(r.level, levelKind(r.level))}</td>
                      <td>{r.module}</td>
                      <td style={{ maxWidth: 420 }} className="text-truncate">{r.message}{r.repeated ? ` (+${r.repeated} repeats)` : ''}</td>
                      <td>{r.source}</td>
                      <td>{r.user}</td>
                    </>
                  )}
                  <td className="text-end"><button className="btn btn-sm btn-link p-0" onClick={(e) => { e.stopPropagation(); setOpenId(r.id); }}>Details</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
          <span className="text-secondary" style={{ fontSize: '0.78rem' }}>
            {data.total} entr{data.total === 1 ? 'y' : 'ies'} · page {data.page || page} of {data.pages}
          </span>
          <div className="d-flex align-items-center gap-2">
            <select className="form-select form-select-sm" style={{ width: 90 }} value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}>
              {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n} / page</option>)}
            </select>
            <button className="btn btn-sm btn-outline-secondary" disabled={page <= 1 || loading} onClick={() => setPage(1)}>«</button>
            <button className="btn btn-sm btn-outline-secondary" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>‹ Prev</button>
            <button className="btn btn-sm btn-outline-secondary" disabled={page >= data.pages || loading} onClick={() => setPage((p) => p + 1)}>Next ›</button>
            <button className="btn btn-sm btn-outline-secondary" disabled={page >= data.pages || loading} onClick={() => setPage(data.pages)}>»</button>
          </div>
        </div>
      </div>

      {openId && <DetailModal type={type} id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}
