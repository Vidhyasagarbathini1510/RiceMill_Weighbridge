import React, { useState, useEffect, useRef, useCallback } from 'react';

/**
 * Shared "choose columns" support for the report pages.
 *
 * A report page describes its detailed table once as a list of column definitions:
 *   { key, label, align?, tdClass?, cell: r => node, text: r => string, total?: totals => string }
 * and these helpers handle the picker, remembering the choice, the on-screen table and the
 * rows sent to the Print / Excel / PDF preview, so all of them always show the same columns.
 */

const storageKeyFor = (name) => `reportColumns:${name}`;

export function useColumnSelection(name, columns) {
  const allKeys = columns.map(c => c.key);

  const [selected, setSelected] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKeyFor(name)) || 'null');
      if (Array.isArray(saved)) {
        const valid = saved.filter(k => allKeys.includes(k));
        if (valid.length > 0) return valid;
      }
    } catch (_) { /* storage unavailable - use defaults */ }
    return allKeys;
  });

  const persist = useCallback((keys) => {
    setSelected(keys);
    try { localStorage.setItem(storageKeyFor(name), JSON.stringify(keys)); } catch (_) {}
  }, [name]);

  const toggle = (key) => {
    const next = selected.includes(key) ? selected.filter(k => k !== key) : [...selected, key];
    if (next.length === 0) return; // keep at least one column
    persist(allKeys.filter(k => next.includes(k))); // keep the original column order
  };

  const visibleCols = columns.filter(c => selected.includes(c.key));
  return {
    visibleCols,
    selected,
    toggle,
    selectAll: () => persist(allKeys),
    reset: () => persist(allKeys)
  };
}

export function ColumnPicker({ columns, selected, onToggle, onSelectAll }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ top: 0, right: 0 });
  const btnRef = useRef(null);
  const panelRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (panelRef.current?.contains(e.target) || btnRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const openPanel = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (r) setPos({ top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) });
    setOpen(o => !o);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="btn btn-sm btn-outline-secondary fw-semibold d-flex align-items-center gap-1"
        onClick={openPanel}
        title="Choose which columns to show, print and export"
        style={{ fontSize: '12px', borderRadius: 6 }}
      >
        <span>☰ Columns</span>
        <span className="badge bg-secondary">{selected.length}/{columns.length}</span>
      </button>

      {open && (
        <div
          ref={panelRef}
          className="bg-white border shadow rounded-3 p-2"
          style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 2000, width: 230, maxHeight: '60vh', overflowY: 'auto' }}
        >
          <div className="d-flex justify-content-between align-items-center px-1 pb-2 mb-1 border-bottom">
            <span className="small fw-bold text-dark">Show columns</span>
            <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" onClick={onSelectAll} style={{ fontSize: '12px' }}>
              Select all
            </button>
          </div>
          {columns.map(c => (
            <label key={c.key} className="d-flex align-items-center gap-2 px-1 py-1 small" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                className="form-check-input mt-0"
                checked={selected.includes(c.key)}
                onChange={() => onToggle(c.key)}
                disabled={selected.length === 1 && selected.includes(c.key)}
              />
              <span>{c.label}</span>
            </label>
          ))}
        </div>
      )}
    </>
  );
}

const thClassFor = (c) => (c.align === 'right' ? 'text-end' : c.align === 'center' ? 'text-center' : '');

export function ReportDetailTable({ cols, records, isAdmin, onEdit, rowKey = r => r.id }) {
  const span = cols.length + (isAdmin ? 1 : 0);
  return (
    <div className="table-responsive" style={{ maxHeight: '520px' }}>
      <table className="table table-sm table-hover table-bordered align-middle mb-0" style={{ fontSize: '12px' }}>
        <thead className="table-secondary text-uppercase fw-bold text-dark" style={{ fontSize: '11px' }}>
          <tr>
            {cols.map(c => <th key={c.key} className={thClassFor(c)}>{c.label}</th>)}
            {isAdmin && onEdit && <th className="text-center">Edit</th>}
          </tr>
        </thead>
        <tbody>
          {records.length === 0 ? (
            <tr>
              <td colSpan={span} className="text-center py-4 text-muted">No records match the filter criteria.</td>
            </tr>
          ) : (
            records.map(r => (
              <tr key={rowKey(r)}>
                {cols.map(c => <td key={c.key} className={c.tdClass || thClassFor(c)}>{c.cell(r)}</td>)}
                {isAdmin && onEdit && (
                  <td className="text-center">
                    <button type="button" className="btn btn-sm btn-outline-primary py-0 px-2" onClick={() => onEdit(r)} title="Edit record (admin)">
                      ✏️ Edit
                    </button>
                  </td>
                )}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Columns / rows / totals for the Print, Excel and PDF preview, using only the chosen columns. */
export function previewParts(cols, records, totals, tripsLabel) {
  const columns = cols.map(c => ({ label: c.label, ...(c.align ? { align: c.align } : {}) }));
  const rows = records.map(r => cols.map(c => c.text(r)));
  const totalRow = cols.map((c, i) => {
    const value = c.total ? c.total(totals) : '';
    if (i === 0) return value !== '' ? `TOTAL ${value}` : 'TOTAL';
    if (i === 1 && value === '') return tripsLabel;
    return value;
  });
  return { columns, rows, totals: totalRow };
}
