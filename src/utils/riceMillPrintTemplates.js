/**
 * Specialized Rice Mill Weighbridge Slip Templates & Printer Helper
 */

import { getSelectedTemplate, getPrinterConfig, getPageSetupForTemplate } from './printHelper.js';
import { isRiceSlipTemplate, RICE_A5_TEMPLATE_ID, generateRiceA4SlipHtml, generateRiceA5SlipHtml } from './riceA4Slip.js';

// When the A4 rice-mill slip is the template chosen in Settings, every rice
// slip below prints in that format instead of its own built-in design.
const riceA4Selected = () => isRiceSlipTemplate(getSelectedTemplate());
// The slip layout for whichever of the two sheets is selected
const riceSlipHtml = data => (getSelectedTemplate() === RICE_A5_TEMPLATE_ID ? generateRiceA5SlipHtml(data) : generateRiceA4SlipHtml(data));

// 1st / 2nd weighment remarks line (empty when neither is set)
function remarksHtml(ticket) {
  const r1 = String(ticket.remarks || '').trim();
  const r2 = String(ticket.remarks_2 || '').trim();
  if (!r1 && !r2) return '';
  return `
    <div style="margin-top: 6px; font-size: 12px; display: flex; gap: 24px;">
      ${r1 ? `<div><strong>1st Wt Remarks:</strong> ${r1}</div>` : ''}
      ${r2 ? `<div><strong>2nd Wt Remarks:</strong> ${r2}</div>` : ''}
    </div>
  `;
}

export function generateRicePurchaseHtml(ticket, company = {}, snapshots = []) {
  if (riceA4Selected()) {
    return riceSlipHtml({ ...ticket, slipTitle: 'PURCHASE', images: snapshots });
  }
  const millName = company.mill_name || 'SRI LAKSHMI GANESH RICE INDUSTRIES';
  const millTagline = company.mill_tagline || 'Modern High Tech Rice Mill & Weighbridge';
  const millAddress = company.mill_address || 'Industrial Area, Bypass Road';
  const millPhone = company.mill_phone || '+91 98765 43210';
  const millGstin = company.mill_gstin || '36AAAAA0000A1Z5';

  const isFirstWeighment = ticket.status === '1ST_PENDING' || !ticket.tare || ticket.isFirstOnly;
  const gross = parseFloat(ticket.gross || 0);
  const tare = parseFloat(ticket.tare || 0);
  const net = parseFloat(ticket.net || (gross - tare));

  const totalBags = ticket.bags || ((parseInt(ticket.old_bags || 0, 10) + parseInt(ticket.new_bags || 0, 10)) || 0);

  const imagesHtml = (snapshots && snapshots.length > 0)
    ? `<div style="display: flex; gap: 8px; justify-content: center; margin-top: 10px; margin-bottom: 8px;">
        ${snapshots.filter(Boolean).map(img => `
          <img src="${img}" style="width: 140px; height: 90px; object-fit: cover; border: 1px solid #333; border-radius: 4px;" />
        `).join('')}
       </div>`
    : '';

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8" />
      <title>Paddy Purchase Ticket - DC #${ticket.dc_num}</title>
      <style>
        @page { size: A5 landscape; margin: 8mm; }
        body {
          font-family: 'Segoe UI', Arial, sans-serif;
          margin: 0;
          padding: 8px;
          color: #111;
          background: #fff;
          font-size: 13px;
        }
        .slip-box {
          border: 2px solid #222;
          padding: 12px;
          border-radius: 6px;
          max-width: 780px;
          margin: 0 auto;
        }
        .header {
          text-align: center;
          border-bottom: 2px solid #222;
          padding-bottom: 6px;
          margin-bottom: 8px;
        }
        .mill-title {
          font-size: 20px;
          font-weight: 800;
          letter-spacing: 0.5px;
          text-transform: uppercase;
        }
        .mill-subtitle {
          font-size: 12px;
          color: #444;
          margin-top: 2px;
        }
        .slip-tag {
          display: inline-block;
          background: #2e7d32;
          color: #fff;
          font-weight: 700;
          font-size: 12px;
          padding: 2px 12px;
          border-radius: 4px;
          margin-top: 4px;
          text-transform: uppercase;
        }
        .grid-table {
          width: 100%;
          border-collapse: collapse;
          margin-top: 6px;
        }
        .grid-table td {
          padding: 4px 6px;
          border: 1px solid #ccc;
        }
        .label {
          font-weight: 600;
          background: #f4f6f8;
          width: 18%;
        }
        .val {
          font-weight: 700;
          width: 32%;
        }
        .weight-hero {
          margin-top: 8px;
          display: flex;
          justify-content: ${isFirstWeighment ? 'center' : 'space-between'};
          gap: ${isFirstWeighment ? '30px' : '0'};
          background: #f8fafc;
          border: 2px solid #0f172a;
          border-radius: 6px;
          padding: 8px 16px;
        }
        .w-item {
          text-align: center;
        }
        .w-lbl {
          font-size: 11px;
          font-weight: 700;
          color: #555;
          text-transform: uppercase;
        }
        .w-val {
          font-size: 18px;
          font-weight: 900;
          color: #0f172a;
        }
        .w-net {
          color: #2e7d32;
          font-size: 22px;
        }
        .signatures {
          display: flex;
          justify-content: space-between;
          margin-top: 20px;
          padding: 0 16px;
          font-size: 11px;
          font-weight: 600;
        }
      </style>
    </head>
    <body>
      <div class="slip-box">
        <div class="header">
          <div class="mill-title">${millName}</div>
          <div class="mill-subtitle">${millAddress} | Ph: ${millPhone} | GSTIN: ${millGstin}</div>
          <div class="slip-tag">${isFirstWeighment ? 'PADDY PURCHASE - 1ST WEIGHMENT SLIP (INITIAL)' : 'PADDY PURCHASE WEIGHMENT SLIP'}</div>
        </div>

        <table class="grid-table">
          <tr>
            <td class="label">DC / Slip No:</td>
            <td class="val" style="color: #c62828; font-size: 15px;">#${ticket.dc_num}</td>
            <td class="label">Center:</td>
            <td class="val">${ticket.center || 'Private'}</td>
          </tr>
          <tr>
            <td class="label">Vehicle No:</td>
            <td class="val" style="font-size: 14px;">${ticket.vehicle_no || ''}</td>
            <td class="label">Truck Sheet:</td>
            <td class="val">${ticket.truck_sheet || 'N/A'}</td>
          </tr>
          <tr>
            <td class="label">Supplier/Farmer:</td>
            <td class="val">${ticket.supplier || 'N/A'}</td>
            <td class="label">Village/Mandi:</td>
            <td class="val">${ticket.village || 'N/A'}</td>
          </tr>
          <tr>
            <td class="label">Material:</td>
            <td class="val">${ticket.material || 'PADDY'}</td>
            <td class="label">Godown/Godam:</td>
            <td class="val">${ticket.godown || 'N/A'}</td>
          </tr>
          <tr>
            <td class="label">Hamali Name:</td>
            <td class="val">${ticket.hamali_name || ticket.hamaliName || 'N/A'}</td>
            <td class="label">Phone:</td>
            <td class="val">${ticket.phone || 'N/A'}</td>
          </tr>
          <tr>
            <td class="label">Bags Count:</td>
            <td class="val">
              Total: <strong>${totalBags}</strong> 
              ${(ticket.old_bags || ticket.new_bags) ? `(Old: ${ticket.old_bags || 0}, New: ${ticket.new_bags || 0})` : ''}
            </td>
            <td class="label">Quality:</td>
            <td class="val">
              Moisture: <strong>${ticket.moisture || 0}%</strong> | Yield: <strong>${ticket.yield || 0}%</strong>
            </td>
          </tr>
          <tr>
            <td class="label">1st Date/Time:</td>
            <td class="val" ${isFirstWeighment ? 'colspan="3"' : ''}>${ticket.date_time_1 || new Date().toLocaleString()}</td>
            ${!isFirstWeighment ? `
              <td class="label">2nd Date/Time:</td>
              <td class="val">${ticket.date_time_2 || (ticket.status === 'COMPLETED' ? new Date().toLocaleString() : 'Pending')}</td>
            ` : ''}
          </tr>
        </table>

        <div class="weight-hero">
          ${isFirstWeighment ? `
            <div class="w-item" style="padding: 6px 24px;">
              <div class="w-lbl" style="font-size: 12px; color: #2e7d32;">Gross Weight (1st Weighment)</div>
              <div class="w-val" style="font-size: 26px; color: #2e7d32;">${gross.toLocaleString()} <span style="font-size:14px;">Kg</span></div>
            </div>
            ${parseFloat(ticket.hamali || 0) > 0 ? `
              <div class="w-item" style="padding: 6px 20px;">
                <div class="w-lbl">Hamali Charges</div>
                <div class="w-val">₹ ${parseFloat(ticket.hamali || 0).toFixed(2)}</div>
              </div>
            ` : ''}
          ` : `
            <div class="w-item">
              <div class="w-lbl">Gross Weight</div>
              <div class="w-val">${gross.toLocaleString()} <span style="font-size:12px;">Kg</span></div>
            </div>
            <div class="w-item">
              <div class="w-lbl">Tare Weight</div>
              <div class="w-val">${tare.toLocaleString()} <span style="font-size:12px;">Kg</span></div>
            </div>
            <div class="w-item">
              <div class="w-lbl">Nett Paddy Weight</div>
              <div class="w-val w-net">${net.toLocaleString()} <span style="font-size:14px;">Kg</span></div>
            </div>
            ${parseFloat(ticket.other_deduction || 0) > 0 ? `
              <div class="w-item">
                <div class="w-lbl">Other Deduction</div>
                <div class="w-val">${parseFloat(ticket.other_deduction).toLocaleString()} <span style="font-size:12px;">Kg</span></div>
              </div>
            ` : ''}
            <div class="w-item">
              <div class="w-lbl">Hamali / Unloading</div>
              <div class="w-val">₹ ${(parseFloat(ticket.hamali || 0) + parseFloat(ticket.unloading || 0)).toFixed(2)}</div>
            </div>
          `}
        </div>

        ${remarksHtml(ticket)}

        ${imagesHtml}

        <div class="signatures">
          <div>Driver Signature: ____________________</div>
          <div>Weighbridge Operator: ${ticket.operator || 'Admin'}</div>
          <div>Authorized Signatory: ____________________</div>
        </div>
      </div>
    </body>
    </html>
  `;
}

export function generateRiceSalesHtml(ticket, company = {}, snapshots = []) {
  if (riceA4Selected()) {
    return riceSlipHtml({
      ...ticket, slipTitle: 'SALES', partyLabel: 'Party', villageLabel: 'Center', village: ticket.center, images: snapshots
    });
  }
  const millName = company.mill_name || 'SRI LAKSHMI GANESH RICE INDUSTRIES';
  const millTagline = company.mill_tagline || 'Modern High Tech Rice Mill & Weighbridge';
  const millAddress = company.mill_address || 'Industrial Area, Bypass Road';
  const millPhone = company.mill_phone || '+91 98765 43210';
  const millGstin = company.mill_gstin || '36AAAAA0000A1Z5';

  const gross = parseFloat(ticket.gross || 0);
  const tare = parseFloat(ticket.tare || 0);
  const bagsWt = parseFloat(ticket.bags_wt || 0);
  const net = parseFloat(ticket.net || Math.max(0, gross - tare - bagsWt));

  const imagesHtml = (snapshots && snapshots.length > 0)
    ? `<div style="display: flex; gap: 8px; justify-content: center; margin-top: 10px; margin-bottom: 8px;">
        ${snapshots.filter(Boolean).map(img => `
          <img src="${img}" style="width: 140px; height: 90px; object-fit: cover; border: 1px solid #333; border-radius: 4px;" />
        `).join('')}
       </div>`
    : '';

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8" />
      <title>Rice Sales Ticket - DC #${ticket.dc_num}</title>
      <style>
        @page { size: A5 landscape; margin: 8mm; }
        body {
          font-family: 'Segoe UI', Arial, sans-serif;
          margin: 0;
          padding: 8px;
          color: #111;
          background: #fff;
          font-size: 13px;
        }
        .slip-box {
          border: 2px solid #222;
          padding: 12px;
          border-radius: 6px;
          max-width: 780px;
          margin: 0 auto;
        }
        .header {
          text-align: center;
          border-bottom: 2px solid #222;
          padding-bottom: 6px;
          margin-bottom: 8px;
        }
        .mill-title {
          font-size: 20px;
          font-weight: 800;
          letter-spacing: 0.5px;
          text-transform: uppercase;
        }
        .mill-subtitle {
          font-size: 12px;
          color: #444;
          margin-top: 2px;
        }
        .slip-tag {
          display: inline-block;
          background: #1565c0;
          color: #fff;
          font-weight: 700;
          font-size: 12px;
          padding: 2px 12px;
          border-radius: 4px;
          margin-top: 4px;
          text-transform: uppercase;
        }
        .grid-table {
          width: 100%;
          border-collapse: collapse;
          margin-top: 6px;
        }
        .grid-table td {
          padding: 4px 6px;
          border: 1px solid #ccc;
        }
        .label {
          font-weight: 600;
          background: #f4f6f8;
          width: 18%;
        }
        .val {
          font-weight: 700;
          width: 32%;
        }
        .weight-hero {
          margin-top: 8px;
          display: flex;
          justify-content: space-between;
          background: #f8fafc;
          border: 2px solid #0f172a;
          border-radius: 6px;
          padding: 8px 16px;
        }
        .w-item {
          text-align: center;
        }
        .w-lbl {
          font-size: 11px;
          font-weight: 700;
          color: #555;
          text-transform: uppercase;
        }
        .w-val {
          font-size: 18px;
          font-weight: 900;
          color: #0f172a;
        }
        .w-net {
          color: #1565c0;
          font-size: 22px;
        }
        .signatures {
          display: flex;
          justify-content: space-between;
          margin-top: 20px;
          padding: 0 16px;
          font-size: 11px;
          font-weight: 600;
        }
      </style>
    </head>
    <body>
      <div class="slip-box">
        <div class="header">
          <div class="mill-title">${millName}</div>
          <div class="mill-subtitle">${millAddress} | Ph: ${millPhone} | GSTIN: ${millGstin}</div>
          <div class="slip-tag">RICE / BYPRODUCT DISPATCH WEIGHMENT SLIP</div>
        </div>

        <table class="grid-table">
          <tr>
            <td class="label">DC / Slip No:</td>
            <td class="val" style="color: #c62828; font-size: 15px;">#${ticket.dc_num}</td>
            <td class="label">Center / Dest:</td>
            <td class="val">${ticket.center || 'Private'}</td>
          </tr>
          <tr>
            <td class="label">Vehicle No:</td>
            <td class="val" style="font-size: 14px;">${ticket.vehicle_no || ''}</td>
            <td class="label">Party / Buyer:</td>
            <td class="val">${ticket.party || 'CASH SALE'}</td>
          </tr>
          <tr>
            <td class="label">Material:</td>
            <td class="val">${ticket.material || 'RICE'}</td>
            <td class="label">Bags Count:</td>
            <td class="val"><strong>${ticket.bags || 0} Bags</strong> (Tare: ${bagsWt} Kg)</td>
          </tr>
          <tr>
            <td class="label">1st Date/Time:</td>
            <td class="val">${ticket.date_time_1 || new Date().toLocaleString()}</td>
            <td class="label">2nd Date/Time:</td>
            <td class="val">${ticket.date_time_2 || (ticket.status === 'COMPLETED' ? new Date().toLocaleString() : 'Pending')}</td>
          </tr>
        </table>

        <div class="weight-hero">
          <div class="w-item">
            <div class="w-lbl">Gross Weight</div>
            <div class="w-val">${gross.toLocaleString()} <span style="font-size:12px;">Kg</span></div>
          </div>
          <div class="w-item">
            <div class="w-lbl">Tare Weight</div>
            <div class="w-val">${tare.toLocaleString()} <span style="font-size:12px;">Kg</span></div>
          </div>
          <div class="w-item">
            <div class="w-lbl">Gunny Bag Wt</div>
            <div class="w-val">${bagsWt.toLocaleString()} <span style="font-size:12px;">Kg</span></div>
          </div>
          ${parseFloat(ticket.other_deduction || 0) > 0 ? `
            <div class="w-item">
              <div class="w-lbl">Other Deduction</div>
              <div class="w-val">${parseFloat(ticket.other_deduction).toLocaleString()} <span style="font-size:12px;">Kg</span></div>
            </div>
          ` : ''}
          <div class="w-item">
            <div class="w-lbl">Nett Material Weight</div>
            <div class="w-val w-net">${net.toLocaleString()} <span style="font-size:14px;">Kg</span></div>
          </div>
        </div>

        ${remarksHtml(ticket)}

        ${imagesHtml}

        <div class="signatures">
          <div>Driver Signature: ____________________</div>
          <div>Weighbridge Operator: ${ticket.operator || 'Admin'}</div>
          <div>Authorized Signatory: ____________________</div>
        </div>
      </div>
    </body>
    </html>
  `;
}

export function generateRiceOthersHtml(ticket, company = {}, snapshots = []) {
  if (riceA4Selected()) {
    return riceSlipHtml({ ...ticket, slipTitle: 'OTHERS', partyLabel: 'Party', images: snapshots });
  }
  const millName = company.mill_name || 'SRI LAKSHMI GANESH RICE INDUSTRIES';
  const millAddress = company.mill_address || 'Industrial Area, Bypass Road';
  const millPhone = company.mill_phone || '+91 98765 43210';

  const imagesHtml = (snapshots && snapshots.length > 0)
    ? `<div style="display: flex; gap: 8px; justify-content: center; margin-top: 10px; margin-bottom: 8px;">
        ${snapshots.filter(Boolean).map(img => `
          <img src="${img}" style="width: 140px; height: 90px; object-fit: cover; border: 1px solid #333; border-radius: 4px;" />
        `).join('')}
       </div>`
    : '';

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8" />
      <title>Public Weighment Slip - DC #${ticket.dc_num}</title>
      <style>
        @page { size: A5 landscape; margin: 8mm; }
        body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; padding: 8px; font-size: 13px; }
        .slip-box { border: 2px solid #222; padding: 12px; border-radius: 6px; max-width: 780px; margin: 0 auto; }
        .header { text-align: center; border-bottom: 2px solid #222; padding-bottom: 6px; margin-bottom: 8px; }
        .mill-title { font-size: 18px; font-weight: 800; text-transform: uppercase; }
        .slip-tag { display: inline-block; background: #6a1b9a; color: #fff; font-weight: 700; font-size: 12px; padding: 2px 12px; border-radius: 4px; margin-top: 4px; }
        .grid-table { width: 100%; border-collapse: collapse; margin-top: 6px; }
        .grid-table td { padding: 5px 8px; border: 1px solid #ccc; }
        .label { font-weight: 600; background: #f4f6f8; width: 20%; }
        .val { font-weight: 700; width: 30%; }
        .weight-hero { margin-top: 8px; display: flex; justify-content: space-around; background: #f8fafc; border: 2px solid #222; border-radius: 6px; padding: 10px; }
        .signatures { display: flex; justify-content: space-between; margin-top: 20px; font-size: 11px; font-weight: 600; }
      </style>
    </head>
    <body>
      <div class="slip-box">
        <div class="header">
          <div class="mill-title">${millName}</div>
          <div style="font-size: 12px; color: #444;">${millAddress} | Ph: ${millPhone}</div>
          <div class="slip-tag">PUBLIC WEIGHMENT CERTIFICATE</div>
        </div>

        <table class="grid-table">
          <tr>
            <td class="label">DC No:</td>
            <td class="val" style="color: #c62828;">#${ticket.dc_num}</td>
            <td class="label">Weighment Type:</td>
            <td class="val">${ticket.wtype || 'SINGLE WEIGHMENT'}</td>
          </tr>
          <tr>
            <td class="label">Vehicle No:</td>
            <td class="val">${ticket.vehicle_no || ''}</td>
            <td class="label">Party Name:</td>
            <td class="val">${ticket.party || 'CASH'}</td>
          </tr>
          <tr>
            <td class="label">Material:</td>
            <td class="val">${ticket.material || 'N/A'}</td>
            <td class="label">Date & Time:</td>
            <td class="val">${ticket.date_time || new Date().toLocaleString()}</td>
          </tr>
          <tr>
            <td class="label">Bags:</td>
            <td class="val">${ticket.bags || 0}</td>
            <td class="label">Charges Paid:</td>
            <td class="val" style="color: #2e7d32; font-size: 14px;">₹ ${parseFloat(ticket.charges || 0).toFixed(2)}</td>
          </tr>
        </table>

        <div class="weight-hero">
          ${ticket.wtype === 'SECOND WEIGHMENT' ? `
            <div style="text-align: center;"><div style="font-size: 11px; color: #666; font-weight: 700;">GROSS</div><div style="font-size: 22px; font-weight: 900;">${parseFloat(ticket.gross || 0).toLocaleString()} <span style="font-size: 14px;">Kg</span></div></div>
            <div style="text-align: center;"><div style="font-size: 11px; color: #666; font-weight: 700;">TARE</div><div style="font-size: 22px; font-weight: 900;">${parseFloat(ticket.tare || 0).toLocaleString()} <span style="font-size: 14px;">Kg</span></div></div>
            ${parseFloat(ticket.other_deduction || 0) > 0 ? `<div style="text-align: center;"><div style="font-size: 11px; color: #666; font-weight: 700;">OTHER DEDUCTION</div><div style="font-size: 22px; font-weight: 900;">${parseFloat(ticket.other_deduction).toLocaleString()} <span style="font-size: 14px;">Kg</span></div></div>` : ''}
            <div style="text-align: center;"><div style="font-size: 11px; color: #666; font-weight: 700;">NETT</div><div style="font-size: 26px; font-weight: 900; color: #6a1b9a;">${parseFloat(ticket.net || ticket.weight || 0).toLocaleString()} <span style="font-size: 14px;">Kg</span></div></div>
          ` : `
            <div style="text-align: center;">
              <div style="font-size: 11px; color: #666; font-weight: 700;">TOTAL WEIGHT</div>
              <div style="font-size: 26px; font-weight: 900; color: #6a1b9a;">${parseFloat(ticket.weight || ticket.net || 0).toLocaleString()} <span style="font-size: 14px;">Kg</span></div>
            </div>
          `}
        </div>

        ${remarksHtml(ticket)}

        ${imagesHtml}

        <div class="signatures">
          <div>Customer Signature: ____________________</div>
          <div>Operator: ${ticket.operator || 'Admin'}</div>
        </div>
      </div>
    </body>
    </html>
  `;
}

export function generateRiceProductionHtml(ticket, company = {}, snapshots = []) {
  if (riceA4Selected()) {
    return riceSlipHtml({
      ...ticket, slipTitle: 'PRODUCTION', partyLabel: 'From', supplier: ticket.from_location,
      villageLabel: 'To', village: ticket.to_location, images: snapshots
    });
  }
  const millName = company.mill_name || 'SRI LAKSHMI GANESH RICE INDUSTRIES';
  const millAddress = company.mill_address || 'Industrial Area, Bypass Road';
  const millPhone = company.mill_phone || '+91 98765 43210';

  const isFirstWeighment = ticket.status === '1ST_PENDING';
  const gross = parseFloat(ticket.gross || 0);
  const tare = parseFloat(ticket.tare || 0);
  const otherDed = parseFloat(ticket.other_deduction || 0);
  const net = parseFloat(ticket.net || Math.max(0, gross - tare - otherDed));

  const imagesHtml = (snapshots && snapshots.length > 0)
    ? `<div style="display: flex; gap: 8px; justify-content: center; margin-top: 10px; margin-bottom: 8px;">
        ${snapshots.filter(Boolean).map(img => `
          <img src="${img}" style="width: 140px; height: 90px; object-fit: cover; border: 1px solid #333; border-radius: 4px;" />
        `).join('')}
       </div>`
    : '';

  const box = (label, value, color = '#222') => `
    <div style="text-align: center;">
      <div style="font-size: 11px; color: #666; font-weight: 700;">${label}</div>
      <div style="font-size: 22px; font-weight: 900; color: ${color};">${value.toLocaleString()} <span style="font-size: 14px;">Kg</span></div>
    </div>`;

  return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8" />
      <title>Production Weighment Slip - DC #${ticket.dc_num}</title>
      <style>
        @page { size: A5 landscape; margin: 8mm; }
        body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; padding: 8px; font-size: 13px; }
        .slip-box { border: 2px solid #222; padding: 12px; border-radius: 6px; max-width: 780px; margin: 0 auto; }
        .header { text-align: center; border-bottom: 2px solid #222; padding-bottom: 6px; margin-bottom: 8px; }
        .mill-title { font-size: 18px; font-weight: 800; text-transform: uppercase; }
        .slip-tag { display: inline-block; background: #00695c; color: #fff; font-weight: 700; font-size: 12px; padding: 2px 12px; border-radius: 4px; margin-top: 4px; }
        .grid-table { width: 100%; border-collapse: collapse; margin-top: 6px; }
        .grid-table td { padding: 5px 8px; border: 1px solid #ccc; }
        .label { font-weight: 600; background: #f4f6f8; width: 20%; }
        .val { font-weight: 700; width: 30%; }
        .weight-hero { margin-top: 8px; display: flex; justify-content: space-around; background: #f8fafc; border: 2px solid #222; border-radius: 6px; padding: 10px; }
        .signatures { display: flex; justify-content: space-between; margin-top: 20px; font-size: 11px; font-weight: 600; }
      </style>
    </head>
    <body>
      <div class="slip-box">
        <div class="header">
          <div class="mill-title">${millName}</div>
          <div style="font-size: 12px; color: #444;">${millAddress} | Ph: ${millPhone}</div>
          <div class="slip-tag">PRODUCTION / SELF-USE WEIGHMENT${isFirstWeighment ? ' (1ST WT)' : ''}</div>
        </div>

        <table class="grid-table">
          <tr>
            <td class="label">DC No:</td>
            <td class="val" style="color: #c62828;">#${ticket.dc_num}</td>
            <td class="label">Vehicle No:</td>
            <td class="val">${ticket.vehicle_no || ''}</td>
          </tr>
          <tr>
            <td class="label">Material:</td>
            <td class="val">${ticket.material || 'N/A'}</td>
            <td class="label">Bags:</td>
            <td class="val">${ticket.bags || 0}</td>
          </tr>
          <tr>
            <td class="label">From:</td>
            <td class="val">${ticket.from_location || '-'}</td>
            <td class="label">To:</td>
            <td class="val">${ticket.to_location || '-'}</td>
          </tr>
          <tr>
            <td class="label">1st Date/Time:</td>
            <td class="val">${ticket.date_time_1 || ''}</td>
            <td class="label">2nd Date/Time:</td>
            <td class="val">${ticket.date_time_2 || (isFirstWeighment ? 'Pending' : '')}</td>
          </tr>
        </table>

        <div class="weight-hero">
          ${isFirstWeighment
            ? box('1ST WEIGHT', parseFloat(ticket.first_weight || 0), '#00695c')
            : `${box('GROSS', gross)}${box('TARE', tare)}${otherDed > 0 ? box('OTHER DEDUCTION', otherDed) : ''}${box('NETT', net, '#00695c')}`}
        </div>

        ${remarksHtml(ticket)}

        ${imagesHtml}

        <div class="signatures">
          <div>Supervisor Signature: ____________________</div>
          <div>Operator: ${ticket.operator || 'Admin'}</div>
        </div>
      </div>
    </body>
    </html>
  `;
}

export async function printRiceSlip(htmlContent) {
  if (window.electronAPI?.printHtml) {
    try {
      if (riceA4Selected()) {
        // A4 or A5 portrait (whichever slip is chosen) on the printer chosen in Settings
        const config = getPrinterConfig();
        return await window.electronAPI.printHtml({
          printerName: config.printerName,
          htmlContent,
          options: { copies: config.copies, jobName: 'Rice Mill Slip', ...getPageSetupForTemplate(getSelectedTemplate()) }
        });
      }
      return await window.electronAPI.printHtml({ htmlContent });
    } catch (e) {
      console.warn('[PrintHelper] electronAPI.printHtml failed, falling back to browser print:', e);
    }
  }

  // Browser Fallback
  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.write(htmlContent);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
    }, 250);
  }
}
