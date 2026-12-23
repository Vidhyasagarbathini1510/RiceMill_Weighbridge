// Utility for generating automatic sequential DC numbers starting from DC-01 (DC-02, DC-03...)
// Non-GST DC resets daily at 7:00 AM.
// GST DC resets annually on 1st April (Financial Year reset).

const NONGST_SEQ_KEY = 'noris_dc_counter_seq';
const NONGST_DATE_KEY = 'noris_dc_counter_date';

const GST_SEQ_KEY = 'noris_gst_dc_counter_seq';
const GST_YEAR_KEY = 'noris_gst_dc_counter_year';

function getBusinessDayDateString() {
  const d = new Date();
  d.setHours(d.getHours() - 7); // Subtract 7 hours to align 7 AM - 7 AM business day
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getFinancialYearString() {
  const d = new Date();
  const year = d.getFullYear();
  const month = d.getMonth() + 1; // 1-12
  const fyStart = month >= 4 ? year : year - 1;
  const fyEnd = fyStart + 1;
  return `${fyStart}-${fyEnd}`;
}

function checkAndResetCounter(type) {
  if (type === 'GST') {
    const currentFY = getFinancialYearString();
    const storedFY = localStorage.getItem(GST_YEAR_KEY);
    if (storedFY !== currentFY) {
      localStorage.setItem(GST_YEAR_KEY, currentFY);
      localStorage.setItem(GST_SEQ_KEY, '1');
      return true;
    }
  } else {
    // Default to NON-GST (7 AM - 7 AM business day date check)
    const todayBD = getBusinessDayDateString();
    const storedDate = localStorage.getItem(NONGST_DATE_KEY);
    if (storedDate !== todayBD) {
      localStorage.setItem(NONGST_DATE_KEY, todayBD);
      localStorage.setItem(NONGST_SEQ_KEY, '1');
      return true;
    }
  }
  return false;
}

export function getNextDcNumber(typeOrPrefix = 'NON-GST', prefix = 'DC-') {
  const type = (typeOrPrefix === 'GST' || typeOrPrefix === 'NON-GST') ? typeOrPrefix : 'NON-GST';
  const realPrefix = (typeOrPrefix === 'GST' || typeOrPrefix === 'NON-GST') ? prefix : typeOrPrefix;

  checkAndResetCounter(type);
  const seqKey = type === 'GST' ? GST_SEQ_KEY : NONGST_SEQ_KEY;
  const stored = localStorage.getItem(seqKey);
  let counter = 1;
  if (stored) {
    const parsed = parseInt(stored, 10);
    if (!isNaN(parsed) && parsed > 0) {
      counter = parsed;
    }
  } else {
    localStorage.setItem(seqKey, '1');
  }
  const numStr = String(counter).padStart(2, '0');
  return `${realPrefix}${numStr}`;
}

export function incrementDcNumber(typeOrPrefix = 'NON-GST', prefix = 'DC-') {
  const type = (typeOrPrefix === 'GST' || typeOrPrefix === 'NON-GST') ? typeOrPrefix : 'NON-GST';
  const realPrefix = (typeOrPrefix === 'GST' || typeOrPrefix === 'NON-GST') ? prefix : typeOrPrefix;

  const resetOccurred = checkAndResetCounter(type);
  const seqKey = type === 'GST' ? GST_SEQ_KEY : NONGST_SEQ_KEY;
  const stored = localStorage.getItem(seqKey);
  let counter = 1;

  if (resetOccurred) {
    counter = 2;
  } else if (stored) {
    const parsed = parseInt(stored, 10);
    if (!isNaN(parsed) && parsed > 0) {
      counter = parsed + 1;
    } else {
      counter = 2;
    }
  } else {
    counter = 2;
  }

  localStorage.setItem(seqKey, counter.toString());
  const numStr = String(counter).padStart(2, '0');
  return `${realPrefix}${numStr}`;
}

export function resetDcCounter(typeOrPrefix = 'NON-GST', prefix = 'DC-') {
  const type = (typeOrPrefix === 'GST' || typeOrPrefix === 'NON-GST') ? typeOrPrefix : 'NON-GST';
  const realPrefix = (typeOrPrefix === 'GST' || typeOrPrefix === 'NON-GST') ? prefix : typeOrPrefix;

  if (type === 'GST') {
    const currentFY = getFinancialYearString();
    localStorage.setItem(GST_YEAR_KEY, currentFY);
    localStorage.setItem(GST_SEQ_KEY, '1');
  } else {
    const todayBD = getBusinessDayDateString();
    localStorage.setItem(NONGST_DATE_KEY, todayBD);
    localStorage.setItem(NONGST_SEQ_KEY, '1');
  }
  const numStr = String(1).padStart(2, '0');
  return `${realPrefix}${numStr}`;
}
