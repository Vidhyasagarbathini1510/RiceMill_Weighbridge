import React, { useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api/client.js';

/**
 * Admin-only popup for correcting a saved weighment from the reports.
 * Nett is shown as a live preview; the database recomputes and stores it.
 *
 * type   - 'purchase' | 'sales' | 'others'
 * fields - [{ key, label, num?, wide? }]
 * calcNet(values) - same formula the database uses, for the preview
 */
export default function ReportEditModal({ type, record, fields, calcNet, onClose, onSaved, showToast }) {
  const [values, setValues] = useState(() => {
    const v = {};
    fields.forEach(f => { v[f.key] = record[f.key] ?? (f.num ? 0 : ''); });
    return v;
  });
  const [saving, setSaving] = useState(false);

  const set = (key) => (e) => setValues(prev => ({ ...prev, [key]: e.target.value }));

  const nums = useMemo(() => {
    const n = {};
    fields.forEach(f => { if (f.num) n[f.key] = parseFloat(values[f.key]) || 0; });
    return n;
  }, [values, fields]);
  const net = calcNet(nums);

  const handleSave = async (e) => {
    e.preventDefault();
    if (nums.gross > 0 && nums.tare > nums.gross) {
      showToast('Tare cannot be more than Gross', 'warning');
      return;
    }
    setSaving(true);
    try {
      const res = await api.rice.updateReportRecord(type, record.id, values);
      if (res && res.success) {
        showToast(`DC #${record.dc_num} updated`, 'success');
        onSaved(res.record);
      } else {
        showToast(res?.message || 'Failed to update record', 'error');
      }
    } catch (err) {
      console.error('[ReportEditModal] Error updating:', err);
      showToast('Failed to update record', 'error');
    } finally {
      setSaving(false);
    }
  };

  // Portalled to <body> so it sits above the sticky top bars (z-index 99999)
  // and is not trapped inside the page's animated container.
  return createPortal(
    <div
      className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-3"
      style={{ background: 'rgba(0, 0, 0, 0.45)', zIndex: 100000 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}
    >
      <form
        onSubmit={handleSave}
        className="card border-0 shadow-lg rounded-3 bg-white d-flex flex-column"
        style={{ width: 'min(760px, 96vw)', maxHeight: '92vh' }}
      >
        <div className="d-flex justify-content-between align-items-center px-3 py-2 border-bottom">
          <div>
            <div className="fw-bold fs-6">Edit DC #{record.dc_num}</div>
            <div className="small text-muted">{record.date_time_1 || record.date_time || ''}</div>
          </div>
          <span className="badge bg-warning bg-opacity-25 text-dark border">ADMIN EDIT</span>
        </div>

        <div className="px-3 pt-2" style={{ overflowY: 'auto', flex: '1 1 auto' }}>
        <div className="row g-2 mb-2">
          {fields.map(f => (
            <div key={f.key} className={f.wide ? 'col-md-6' : 'col-md-4 col-6'}>
              <label className="form-label small fw-bold text-secondary mb-1">{f.label}</label>
              <input
                type={f.num ? 'number' : 'text'}
                step={f.num ? 'any' : undefined}
                min={f.num ? '0' : undefined}
                className={`form-control form-control-sm ${f.num ? 'text-center fw-bold' : f.key.startsWith('remarks') ? '' : 'text-uppercase'}`}
                value={values[f.key]}
                onChange={set(f.key)}
              />
            </div>
          ))}
        </div>

        </div>

        {/* Footer stays visible: live Nett + actions */}
        <div className="d-flex align-items-center justify-content-between gap-2 px-3 py-2 border-top">
          <div className="px-3 py-1 rounded-3" style={{ background: '#f1f8e9', border: '2px solid #689f38' }}>
            <span className="small fw-bold text-secondary me-2">NETT WEIGHT</span>
            <span className="fs-5 text-primary" style={{ fontWeight: '900' }}>{net.toLocaleString()} Kg</span>
          </div>
          <div className="d-flex gap-2">
            <button type="button" className="btn btn-outline-secondary btn-sm px-3" disabled={saving} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-success btn-sm px-4 fw-bold" disabled={saving}>
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </div>
      </form>
    </div>,
    document.body
  );
}
