import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getCompanyHeaderLines } from '../utils/rptPageHeader.js';

/**
 * Print preview for the reports. The report is rendered as its own HTML page
 * inside an iframe, so what is on screen is exactly what prints, goes into the
 * PDF, and (as rows) into the Excel file.
 *
 * report = {
 *   title, subtitle, fileBase, landscape,
 *   columns: [{ label, align: 'left' | 'center' | 'right' }],
 *   rows:    [[cell, cell, ...]],   // display values, same order as columns
 *   totals:  [cell, ...] | null
 * }
 */

function esc(v) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function buildReportHtml(report) {
  const { title, subtitle, columns, rows, totals, landscape } = report;
  const company = getCompanyHeaderLines();
  const align = i => `text-align:${columns[i].align || 'left'};`;
  const printedOn = new Date().toLocaleString();

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>${esc(title)}</title>
<style>
  @page { size: A4${landscape ? ' landscape' : ''}; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #000; background: #fff; margin: 0; padding: 14px; font-size: 11px; }
  .head { text-align: center; margin-bottom: 8px; }
  .company { font-size: 17px; font-weight: bold; text-transform: uppercase; }
  .addr { font-size: 11px; color: #333; }
  .title { font-size: 15px; font-weight: bold; margin-top: 6px; letter-spacing: .5px; }
  .meta { display: flex; justify-content: space-between; font-size: 10.5px; color: #333; border-bottom: 1.5px solid #000; padding-bottom: 4px; margin-bottom: 6px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #555; padding: 4px 5px; }
  th { background: #e5e7eb; font-size: 10.5px; text-transform: uppercase; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  tr { page-break-inside: avoid; }
  thead { display: table-header-group; }
  tfoot td { font-weight: bold; background: #f1f5f9; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .empty { text-align: center; padding: 18px; color: #666; }
  .foot { margin-top: 26px; display: flex; justify-content: space-between; font-size: 11px; }
</style>
</head>
<body>
  <div class="head">
    ${company.length ? `<div class="company">${esc(company[0])}</div>` : ''}
    ${company.slice(1).map(l => `<div class="addr">${esc(l)}</div>`).join('')}
    <div class="title">${esc(title)}</div>
  </div>
  <div class="meta"><span>${esc(subtitle)}</span><span>Printed: ${esc(printedOn)} &nbsp;|&nbsp; Records: ${rows.length}</span></div>
  <table>
    <thead><tr>${columns.map((c, i) => `<th style="${align(i)}">${esc(c.label)}</th>`).join('')}</tr></thead>
    <tbody>
      ${rows.length === 0
        ? `<tr><td class="empty" colspan="${columns.length}">No records for the selected filters.</td></tr>`
        : rows.map(r => `<tr>${r.map((cell, i) => `<td style="${align(i)}">${esc(cell)}</td>`).join('')}</tr>`).join('')}
    </tbody>
    ${totals ? `<tfoot><tr>${totals.map((cell, i) => `<td style="${align(i)}">${esc(cell)}</td>`).join('')}</tr></tfoot>` : ''}
  </table>
  <div class="foot"><span>Prepared By</span><span>Authorised Signature</span></div>
</body>
</html>`;
}

function buildCsv(report) {
  const q = v => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    [report.title],
    [report.subtitle],
    [],
    report.columns.map(c => c.label),
    ...report.rows,
    ...(report.totals ? [report.totals] : [])
  ];
  // BOM so Excel reads ₹ and other UTF-8 text correctly
  return '﻿' + lines.map(l => l.map(q).join(',')).join('\r\n');
}

export default function ReportPreviewModal({ report, onClose, showToast }) {
  const html = useMemo(() => buildReportHtml(report), [report]);
  const frameRef = useRef(null);
  const [busy, setBusy] = useState(false);

  const handlePrint = () => {
    const win = frameRef.current?.contentWindow;
    if (!win) return;
    win.focus();
    win.print();
  };

  const handlePdf = async () => {
    if (!window.electronAPI?.saveReportPdf) {
      // Browser: the print dialog offers "Save as PDF"
      handlePrint();
      return;
    }
    setBusy(true);
    try {
      const res = await window.electronAPI.saveReportPdf({
        html,
        fileName: `${report.fileBase}.pdf`,
        landscape: !!report.landscape
      });
      if (res?.success) showToast(`PDF saved: ${res.filePath}`, 'success');
      else if (!res?.canceled) showToast(res?.message || 'Failed to save PDF', 'error');
    } catch (err) {
      console.error('[ReportPreview] PDF error:', err);
      showToast('Failed to save PDF', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleExcel = () => {
    const blob = new Blob([buildCsv(report)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${report.fileBase}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Excel file downloaded', 'success');
  };

  return createPortal(
    <div
      className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center p-3"
      style={{ background: 'rgba(0, 0, 0, 0.5)', zIndex: 100000 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      <div className="card border-0 shadow-lg rounded-3 bg-white d-flex flex-column" style={{ width: 'min(1200px, 96vw)', height: '92vh' }}>
        <div className="d-flex justify-content-between align-items-center px-3 py-2 border-bottom gap-2 flex-wrap">
          <div>
            <div className="fw-bold">🔍 Preview — {report.title}</div>
            <div className="small text-muted">{report.subtitle} · {report.rows.length} records · A4 {report.landscape ? 'Landscape' : 'Portrait'}</div>
          </div>
          <div className="d-flex gap-2">
            <button type="button" className="btn btn-sm btn-primary fw-bold px-3" disabled={busy} onClick={handlePrint}>
              🖨️ Print
            </button>
            <button type="button" className="btn btn-sm btn-danger fw-bold px-3" disabled={busy} onClick={handlePdf}>
              {busy ? 'Saving...' : '📄 Save PDF'}
            </button>
            <button type="button" className="btn btn-sm btn-success fw-bold px-3" disabled={busy} onClick={handleExcel}>
              📊 Excel
            </button>
            <button type="button" className="btn btn-sm btn-outline-secondary px-3" disabled={busy} onClick={onClose}>
              Close
            </button>
          </div>
        </div>
        <div className="flex-grow-1 p-2" style={{ background: '#e5e7eb', minHeight: 0 }}>
          <iframe
            ref={frameRef}
            title="Report preview"
            srcDoc={html}
            style={{ width: '100%', height: '100%', border: '1px solid #cbd5e1', background: '#fff', borderRadius: '4px' }}
          />
        </div>
      </div>
    </div>,
    document.body
  );
}
