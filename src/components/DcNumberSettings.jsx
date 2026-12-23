import React, { useState, useEffect } from 'react';
import { api } from '../api/client.js';

/**
 * Settings > DC Numbers
 * Pick a module (Purchase, Sales, Others, Production), set the prefix and the next DC number,
 * see the live preview and save. Every module has its own running number.
 */
export default function DcNumberSettings() {
  const [rows, setRows] = useState([]);
  const [moduleType, setModuleType] = useState('PURCHASE');
  const [prefix, setPrefix] = useState('DC-');
  const [nextNumber, setNextNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState(null); // { ok, text }

  const current = rows.find(r => r.type === moduleType);

  // Fill the form from the saved values of one module
  const fillForm = (list, type) => {
    const row = list.find(r => r.type === type);
    if (row) {
      setPrefix(row.prefix ?? 'DC-');
      setNextNumber(String(row.next_number));
    }
  };

  const load = async (keepMessage = false) => {
    setLoading(true);
    try {
      const list = (await api.rice.getDcSequences()) || [];
      setRows(list);
      fillForm(list, moduleType);
      if (!keepMessage) setMsg(null);
    } catch (e) {
      setMsg({ ok: false, text: 'Could not load DC numbers.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const changeModule = (type) => {
    setModuleType(type);
    fillForm(rows, type);
    setMsg(null);
  };

  const wanted = parseInt(nextNumber, 10);
  const validNumber = Number.isInteger(wanted) && wanted >= 1;
  // Same prefix and a number that is already used: new records would repeat old DC numbers
  const prefixChanged = current ? prefix.trim() !== (current.prefix ?? 'DC-') : false;
  const repeatsOld = !!current && validNumber && !prefixChanged && current.highest_used > 0 && wanted <= current.highest_used;
  const preview = validNumber ? `${prefix}${wanted}` : `${prefix}…`;

  const save = async () => {
    if (!current) return;
    if (!validNumber) {
      setMsg({ ok: false, text: 'Enter a whole number of 1 or more for the next DC number.' });
      return;
    }

    setBusy(true);
    setMsg(null);
    try {
      const res = await api.rice.setDcSequence(moduleType, wanted, prefix);
      if (res && res.success) {
        setMsg({ ok: true, text: `${current.label}: the next DC number is now ${res.next_dc}.` });
        await load(true);
      } else {
        setMsg({ ok: false, text: (res && res.message) || 'Could not change the DC number.' });
      }
    } catch (e) {
      setMsg({ ok: false, text: e.message || 'Could not change the DC number.' });
    } finally {
      setBusy(false);
    }
  };

  const labelStyle = { fontSize: '0.72rem', letterSpacing: '0.06em' };

  return (
    <div className="card border-0 shadow-sm rounded-3 bg-white">
      <div className="d-flex justify-content-between align-items-center px-4 py-3 border-bottom flex-wrap gap-2">
        <div className="fw-bold text-dark fs-6">🔢 Delivery Challan (DC) Sequence &amp; Data Formatting</div>
        <span className="badge bg-primary-subtle text-primary-emphasis text-uppercase" style={{ letterSpacing: '0.06em' }}>
          Host DB configuration
        </span>
      </div>

      <div className="p-4">
        <p className="text-muted small mb-4">
          Set the text in front of the DC number and the number the next record will get, for each module.
          Open entry screens pick up the change the next time they are opened or refreshed.
        </p>

        {msg && <div className={`alert py-2 small ${msg.ok ? 'alert-success' : 'alert-danger'}`}>{msg.text}</div>}

        <div className="row g-3 mb-3">
          <div className="col-md-4">
            <label className="form-label fw-bold text-secondary text-uppercase" style={labelStyle}>Operational module</label>
            <select
              className="form-select"
              value={moduleType}
              onChange={e => changeModule(e.target.value)}
              disabled={loading || busy}
            >
              {rows.map(r => <option key={r.type} value={r.type}>{r.label}</option>)}
            </select>
          </div>

          <div className="col-md-3">
            <label className="form-label fw-bold text-secondary text-uppercase" style={labelStyle}>Custom prefix / format</label>
            <input
              className="form-control fw-semibold"
              value={prefix}
              maxLength={10}
              onChange={e => setPrefix(e.target.value)}
              placeholder="DC-"
              disabled={loading || busy}
            />
          </div>

          <div className="col-md-5">
            <label className="form-label fw-bold text-secondary text-uppercase" style={labelStyle}>Next DC starting number</label>
            <div className="input-group">
              <span className="input-group-text fw-bold">#</span>
              <input
                type="number"
                min={1}
                className="form-control fw-semibold"
                value={nextNumber}
                onChange={e => setNextNumber(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && save()}
                disabled={loading || busy}
              />
            </div>
            <div className="form-text">Set the number the next record should get (e.g. 1 or 450).</div>
          </div>
        </div>

        <div className="rounded-3 p-3 mb-3" style={{ backgroundColor: '#FAF6EE', border: '1px solid #E8DFC8' }}>
          <div className="small fw-semibold text-secondary mb-2">Live Format Preview</div>
          <div className="d-flex align-items-center gap-3 flex-wrap">
            <span
              className="badge fs-6 px-3 py-2"
              style={{ backgroundColor: '#E8F5EE', color: '#1D7A4C', border: '1px solid #BFE3CF', fontFamily: 'Consolas, monospace' }}
            >
              {preview}
            </span>
            <span className="small text-muted">Next assigned ticket DC</span>
          </div>
          {repeatsOld && (
            <div className="small fw-semibold mt-2" style={{ color: '#b45309' }}>
              ⚠ {current.label} numbers up to {current.prefix}{current.highest_used} are already used, so new records will repeat old DC numbers.
            </div>
          )}
          {current && (
            <div className="small text-muted mt-2">
              Right now {current.label} is at <b>{current.next_dc}</b>
              {current.highest_used > 0 && <> · highest already used with this prefix: <b>{current.prefix}{current.highest_used}</b></>}
            </div>
          )}
        </div>

        <div className="d-flex gap-2 pt-3 border-top">
          <button
            type="button"
            className="btn btn-success fw-bold px-4"
            onClick={save}
            disabled={loading || busy || !current}
            style={{ backgroundColor: '#1D7A4C', borderColor: '#1D7A4C' }}
          >
            {busy ? 'Saving...' : '💾 Save Sequence & Data Format'}
          </button>
          <button type="button" className="btn btn-outline-secondary px-3" onClick={() => load()} disabled={loading || busy}>
            🔄 Refresh Sequence
          </button>
        </div>

        {/* Overview of every module */}
        <div className="table-responsive mt-4">
          <table className="table table-sm align-middle mb-0" style={{ fontSize: '13px' }}>
            <thead className="table-secondary text-uppercase" style={{ fontSize: '11px' }}>
              <tr>
                <th>Module</th>
                <th className="text-center">Prefix</th>
                <th className="text-center">Next DC</th>
                <th className="text-center">Highest used</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.type} className={r.type === moduleType ? 'table-warning' : ''} style={{ cursor: 'pointer' }} onClick={() => changeModule(r.type)}>
                  <td className="fw-bold">{r.label}</td>
                  <td className="text-center text-muted">{r.prefix === '' ? '(none)' : r.prefix}</td>
                  <td className="text-center"><span className="badge bg-success-subtle text-success border">{r.next_dc}</span></td>
                  <td className="text-center text-muted">{r.highest_used > 0 ? `${r.prefix}${r.highest_used}` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
