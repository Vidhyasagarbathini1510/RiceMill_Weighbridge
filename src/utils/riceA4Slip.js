// A4 rice-mill weighment slip copied from the site's paper format: blank
// letterhead space at the top, the slip type on the right, identity rows,
// weight rows, quality rows and a 3 x 2 grid of CCTV photos.
//
// Used for every rice-mill slip (Purchase / Sales / Others / Production) when
// RICE_A4_TEMPLATE_ID is the template chosen in Settings > Printer Setting.

import { renderRptPageHeader } from './rptPageHeader.js';

export const RICE_A4_TEMPLATE_ID = 'RPT-RICE-A4';

export const RICE_A4_CATALOGUE_ENTRY = {
  id: RICE_A4_TEMPLATE_ID,
  name: 'Rice Mill Slip – 6 Photos (A4)',
  detail: 'Purchase / Sales / Others / Production slip with 6 CCTV photos',
  paper: 'A4'
};

// The same slip drawn for an A5 portrait sheet (148 x 210 mm).
export const RICE_A5_TEMPLATE_ID = 'RPT-RICE-A5';

export const RICE_A5_CATALOGUE_ENTRY = {
  id: RICE_A5_TEMPLATE_ID,
  name: 'Rice Mill Slip – 6 Photos (A5 Portrait)',
  detail: 'Purchase / Sales / Others / Production slip with 6 CCTV photos on A5 portrait',
  paper: 'A5 P'
};

export const isRiceSlipTemplate = id => id === RICE_A4_TEMPLATE_ID || id === RICE_A5_TEMPLATE_ID;

// Sizes the one layout is drawn at. Same rows and photo grid on both sheets; A5 is drawn narrower
// so that, once the print step fits it to the sheet, the text stays a readable size.
const SIZES = {
  A4: { maxWidth: 780, font: 15, pad: 5, headerMin: 120, photoH: 170, svgW: 130, svgH: 95, noImgFont: 24, gapY: 18, signTop: 40 },
  A5: { maxWidth: 560, font: 12, pad: 3, headerMin: 80, photoH: 118, svgW: 84, svgH: 62, noImgFont: 16, gapY: 12, signTop: 24 }
};

function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const pick = (d, ...keys) => {
  for (const k of keys) {
    const v = d[k];
    if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
};

// Weights print as the scale reads them, and only when there is a weight —
// a pending 2nd weighment leaves its line blank, as on the paper form.
const kg = v => {
  const n = parseFloat(String(v ?? '').replace(/,/g, ''));
  return n > 0 ? String(Math.round(n * 100) / 100) : '';
};

// "11/2/2026, 4:03:37 PM" (how the app stores it) -> ["02-11-2026", "16:03"]
function splitDateTime(raw) {
  if (!raw) return ['', ''];
  const d = new Date(raw);
  if (isNaN(d.getTime())) {
    const parts = String(raw).split(/[,\s]+/);
    return [parts[0] || '', parts.slice(1).join(' ')];
  }
  const p = n => String(n).padStart(2, '0');
  return [`${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`, `${p(d.getHours())}:${p(d.getMinutes())}`];
}

function photoBox(src, z = SIZES.A4) {
  const box = `width:100%;height:${z.photoH}px;box-sizing:border-box;display:flex;align-items:center;justify-content:center;overflow:hidden;`;
  if (src && String(src).length > 20) {
    return `<div style="${box}"><img src="${src}" alt="" style="width:100%;height:100%;object-fit:cover;display:block;" /></div>`;
  }
  return `
    <div style="${box}flex-direction:column;">
      <svg width="${z.svgW}" height="${z.svgH}" viewBox="0 0 68 52" fill="none" stroke="#000" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
        <rect x="2" y="2" width="64" height="48" fill="none" />
        <circle cx="34" cy="15" r="4.5" />
        <path d="M4 46 L22 24 L34 38 L46 24 L64 46" />
      </svg>
      <div style="font-size:${z.noImgFont}px;font-weight:bold;text-align:center;line-height:1.15;margin-top:6px;">No image<br/>available</div>
    </div>`;
}

/**
 * Builds the slip from a raw record. Accepts the rice-mill record fields
 * (dc_num, vehicle_no, supplier / party, gross, tare, net, date_time_1 ...)
 * plus `slipTitle`, `partyLabel`, `villageLabel` and `images` (up to 6).
 */
function buildRiceSlipHtml(d = {}, z = SIZES.A4) {
  const title = pick(d, 'slipTitle') || 'PURCHASE';
  const partyLabel = pick(d, 'partyLabel') || 'Supplier';
  const villageLabel = pick(d, 'villageLabel') || 'Village';

  let [date1, time1] = splitDateTime(pick(d, 'date_time_1', 'date_time', 'dateTime'));
  let [date2, time2] = splitDateTime(pick(d, 'date_time_2'));
  // already-split dates (e.g. the Settings preview sample)
  if (!date1) [date1, time1] = [pick(d, 'date', 'grossDate'), pick(d, 'time', 'grossTime')];
  if (!date2) [date2, time2] = [pick(d, 'tareDate'), pick(d, 'tareTime')];
  const hasTare = parseFloat(d.tare || 0) > 0;

  const images = (Array.isArray(d.images) ? d.images : []).filter(Boolean).slice(0, 6);
  while (images.length < 6) images.push('');

  const lbl = `padding:${z.pad}px 4px;white-space:nowrap;`;
  const val = `padding:${z.pad}px 4px;white-space:nowrap;`;
  const rule = '<div style="border-top:2px solid #333;margin:2px 0;"></div>';

  return `
    <div style="font-family:Arial,Helvetica,sans-serif;font-size:${z.font}px;color:#000;background:#fff;max-width:${z.maxWidth}px;margin:0 auto;padding:0 6px;box-sizing:border-box;">
      <div style="min-height:${z.headerMin}px;">${renderRptPageHeader()}</div>
      <div style="border-top:1.5px solid #555;margin-bottom:8px;"></div>

      <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
        <colgroup>
          <col style="width:16%"><col style="width:28%"><col style="width:15%"><col style="width:20%"><col style="width:7%"><col style="width:14%">
        </colgroup>
        <tr>
          <td style="${lbl}"></td><td></td><td></td>
          <td colspan="3" style="${val}font-weight:bold;letter-spacing:.5px;">${esc(title)}</td>
        </tr>
        <tr>
          <td style="${lbl}">Serial No</td>
          <td style="${val}">${esc(pick(d, 'dc_num', 'dcNum', 'token'))}</td>
          <td colspan="4"></td>
        </tr>
        <tr>
          <td style="${lbl}">Vehicle No</td>
          <td style="${val}font-weight:bold;">${esc(pick(d, 'vehicle_no', 'vehicle', 'vehicleNo').toUpperCase())}</td>
          <td style="${lbl}">${esc(partyLabel)}</td>
          <td colspan="3" style="${val}font-weight:bold;">${esc(pick(d, 'supplier', 'party', 'customer'))}</td>
        </tr>
        <tr>
          <td style="${lbl}">Material</td>
          <td style="${val}">${esc(pick(d, 'material', 'product'))}</td>
          <td style="${lbl}">${esc(villageLabel)}</td>
          <td colspan="3" style="${val}">${esc(pick(d, 'village', 'destination'))}</td>
        </tr>
        <tr>
          <td style="${lbl}">Truck Sheet</td>
          <td style="${val}">${esc(pick(d, 'truck_sheet', 'truckSheet'))}</td>
          <td style="${lbl}">Bags</td>
          <td style="${val}">${esc(pick(d, 'bags') || '0')}</td>
          <td style="${lbl}font-weight:bold;">Ph:</td>
          <td style="${val}">${esc(pick(d, 'phone', 'mobile', 'mobileNo'))}</td>
        </tr>
      </table>

      ${rule}

      <table style="width:100%;border-collapse:collapse;table-layout:fixed;">
        <colgroup>
          <col style="width:16%"><col style="width:20%"><col style="width:8%"><col style="width:15%"><col style="width:20%"><col style="width:21%">
        </colgroup>
        <tr>
          <td style="${lbl}">Gross</td>
          <td style="${val}font-weight:bold;text-align:right;">${esc(kg(d.gross || d.first_weight))}</td>
          <td style="${val}">Kg</td>
          <td style="${lbl}">Date</td>
          <td style="${val}">${esc(date1)}</td>
          <td style="${val}">${esc(time1)}</td>
        </tr>
        <tr>
          <td style="${lbl}">Tare</td>
          <td style="${val}font-weight:bold;text-align:right;">${esc(kg(d.tare))}</td>
          <td style="${val}">Kg</td>
          <td style="${lbl}">Date</td>
          <td style="${val}">${esc(hasTare ? date2 : '')}</td>
          <td style="${val}">${esc(hasTare ? time2 : '')}</td>
        </tr>
        <tr>
          <td style="${lbl}">Nett</td>
          <td style="${val}font-weight:bold;text-align:right;">${esc(hasTare ? kg(d.net || d.nett) : '')}</td>
          <td style="${val}">Kg</td>
          <td style="${lbl}">Remarks</td>
          <td colspan="2" style="padding:${z.pad}px 4px;">${esc([pick(d, 'remarks'), pick(d, 'remarks_2')].filter(Boolean).join(' / '))}</td>
        </tr>
      </table>

      ${rule}

      <table style="width:100%;border-collapse:collapse;table-layout:fixed;margin-bottom:6px;">
        <colgroup>
          <col style="width:16%"><col style="width:16%"><col style="width:9%"><col style="width:14%"><col style="width:31%"><col style="width:14%">
        </colgroup>
        <tr>
          <td style="${lbl}">Moisture %</td>
          <td style="${val}">${esc(kg(d.moisture))}</td>
          <td style="${lbl}">Yield</td>
          <td style="${val}">${esc(kg(d.yield))}</td>
          <td style="${lbl}">Other Deductions Kgs</td>
          <td style="${val}">${esc(kg(d.other_deduction))}</td>
        </tr>
      </table>

      <table style="width:100%;border-collapse:separate;border-spacing:8px ${z.gapY}px;table-layout:fixed;">
        <tr>${images.slice(0, 3).map(src => `<td style="padding:0;">${photoBox(src, z)}</td>`).join('')}</tr>
        <tr>${images.slice(3, 6).map(src => `<td style="padding:0;">${photoBox(src, z)}</td>`).join('')}</tr>
      </table>

      <div style="display:flex;justify-content:flex-end;padding:${z.signTop}px 18% 10px 0;">
        <span>${esc(pick(d, 'operator') || 'Admin')}</span>
      </div>
    </div>`;
}

export function generateRiceA4SlipHtml(d = {}) {
  return buildRiceSlipHtml(d, SIZES.A4);
}

export function generateRiceA5SlipHtml(d = {}) {
  return buildRiceSlipHtml(d, SIZES.A5);
}
