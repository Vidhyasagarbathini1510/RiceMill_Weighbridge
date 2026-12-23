// What sits at the top of a printed RPT slip, above the layout itself.
//
// Three cases, because the paper differs from site to site:
//   NONE     nothing at all — the slip starts at the top of the sheet
//   EMPTY    a blank strip, so a pre-printed letterhead is not overprinted
//   COMPANY  the name and address entered under Settings -> Address Setting
//
// NONE is the default, so a machine that has never opened this setting keeps
// printing exactly what it printed before.

export const RPT_HEADER_MODE_KEY = 'noris_rpt_page_header_mode';
export const RPT_HEADER_GAP_KEY = 'noris_rpt_page_header_gap';

// Paired with the key classicReportPrinter.js writes from the Address Setting
// tab. Read directly rather than imported so the slip layouts do not have to
// pull in the report printer.
const COMPANY_STORAGE_KEY = 'noris_company_details';

export const RPT_HEADER_MODES = [
  { value: 'NONE', label: 'None — slip starts at the top of the page' },
  { value: 'EMPTY', label: 'Empty — leave blank space for pre-printed paper' },
  { value: 'COMPANY', label: 'Company address — from Address Setting' }
];

export const DEFAULT_HEADER_GAP_PX = 60;

export function getRptHeaderMode() {
  try {
    return localStorage.getItem(RPT_HEADER_MODE_KEY) || 'NONE';
  } catch (_) {
    return 'NONE';
  }
}

export function setRptHeaderMode(mode) {
  try {
    localStorage.setItem(RPT_HEADER_MODE_KEY, mode);
  } catch (_) {}
}

export function getRptHeaderGap() {
  try {
    const raw = Number(localStorage.getItem(RPT_HEADER_GAP_KEY));
    return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_HEADER_GAP_PX;
  } catch (_) {
    return DEFAULT_HEADER_GAP_PX;
  }
}

export function setRptHeaderGap(px) {
  try {
    localStorage.setItem(RPT_HEADER_GAP_KEY, String(px));
  } catch (_) {}
}

// Only the lines actually entered. An address that was never filled in prints
// nothing, rather than a placeholder or a caption with no value after it.
export function getCompanyHeaderLines() {
  try {
    const raw = localStorage.getItem(COMPANY_STORAGE_KEY);
    if (!raw) return [];
    const saved = JSON.parse(raw);
    return [saved.companyName, saved.address1, saved.address2]
      .map(line => (line === null || line === undefined ? '' : String(line).trim()))
      .filter(line => line !== '');
  } catch (_) {
    return [];
  }
}

function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Returns '' for the default mode, so the markup of an unconfigured slip is
// byte-for-byte what it was before this setting existed.
export function renderRptPageHeader(mode = getRptHeaderMode()) {
  if (mode === 'EMPTY') {
    return `<div style="height:${getRptHeaderGap()}px;"></div>`;
  }

  if (mode === 'COMPANY') {
    const lines = getCompanyHeaderLines();
    // Company mode with nothing entered falls through to printing nothing,
    // rather than reserving a strip the operator did not ask for.
    if (lines.length === 0) return '';
    const [name, ...rest] = lines;
    // The block is centred on the slip's own content box, so it lines up with
    // the frame below it rather than with the sheet. Its own line-height and a
    // clear gap at the foot stop the last address line from sitting on the top
    // border of the slip, which is what made the heading look cramped.
    return `
      <div style="text-align:center;line-height:1.35;padding:2px 0 11px;">
        <div style="font-weight:bold;font-size:15px;letter-spacing:.5px;">${esc(name)}</div>
        ${rest.map(line => `<div style="font-size:11.5px;letter-spacing:.2px;">${esc(line)}</div>`).join('')}
      </div>`;
  }

  return '';
}
