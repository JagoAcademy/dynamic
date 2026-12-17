import { supabase } from './supabase.js';

// Load Worker PDF.js jika tersedia
if (window['pdfjs-dist/build/pdf']) {
    window.pdfjsLib = window['pdfjs-dist/build/pdf'];
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js';
}

// === STATE MANAGEMENT ===
let globalDebitur = [];
let globalPenugasan = [];
let globalCollectors = [];

let unassignedDebitur = [];

// State Pagination Tab Penugasan Kolektor (15 per halaman)
let assignFilteredData = [];
let assignCurrentPage = 1;
const assignPerPage = 15;
let selectedAssignSet = new Set();

// State Pagination Tab Menunggu Penugasan / Antrean (15 per halaman)
let antreanCurrentPage = 1;
const antreanPerPage = 15;

// State Pagination Tab Master Data
let masterFilteredData = [];
let masterCurrentPage = 1;
const itemsPerPage = 12;

let globalHistory = [];
let globalDailyLogs = [];
let debiturById = new Map();
let collectorById = new Map();
let historyByDebiturId = new Map();

let monViewMode = 'aktif';
let monFilteredData = [];
let monCurrentPage = 1;
const monPerPage = 15;
let histFilteredData = [];
let histCurrentPage = 1;
const histPerPage = 20;
let historyTableReady = true;
let dailyLogsTableReady = true;


// Cek Sesi Login
if (localStorage.getItem('logged_in') !== 'true' || localStorage.getItem('user_role') !== 'admin') {
  window.location.href = 'login.html';
} else {
  const adminName = localStorage.getItem('user_name') || 'Admin';
  document.getElementById('welcomeAdmin').innerText = `Halo, ${adminName}!`;
}

// Inisialisasi Aplikasi
const initApp = async () => {
  const elExcel = document.getElementById('excel_date'); 
  const today = new Date();
  
  const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
  const strDate = today.toLocaleDateString('id-ID', options);
  const isoDate = today.getFullYear() + "-" + String(today.getMonth() + 1).padStart(2, '0') + "-" + String(today.getDate()).padStart(2, '0');

  if (elExcel) { elExcel.value = strDate; elExcel.dataset.date = isoDate; }

  // Hilangkan tampilan form manual debitur oleh admin
  const formManual = document.getElementById('formEditDebitur');
  if (formManual) {
    const manualCard = formManual.closest('.bg-white') || formManual.parentElement;
    if (manualCard) {
      const parentGrid = manualCard.parentElement;
      manualCard.style.display = 'none';
      if (parentGrid && parentGrid.className.includes('lg:grid-cols-2')) {
        parentGrid.classList.remove('lg:grid-cols-2');
        parentGrid.classList.add('grid-cols-1');
      }
    }
  }

  await fetchAllData(); 
};
initApp();

window.logout = function() {
  localStorage.clear();
  window.location.href = 'login.html';
}

// === LOGIKA NAVIGASI SIDEBAR ===
const navItems = document.querySelectorAll('.nav-item');
const sectionTabs = document.querySelectorAll('.section-tab');
const pageTitle = document.getElementById('pageTitle');
const sidebar = document.getElementById('sidebar');
const sidebarOverlay = document.getElementById('sidebarOverlay');

navItems.forEach(item => {
  item.addEventListener('click', (e) => {
    navItems.forEach(nav => nav.classList.remove('active'));
    e.currentTarget.classList.add('active');
    
    pageTitle.innerText = e.currentTarget.innerText.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|\uD83C[\uDF00-\uDFFF]|\uD83D[\uDC00-\uDE4F]/g, '').trim();
    
    const targetId = e.currentTarget.getAttribute('data-target');
    sectionTabs.forEach(tab => {
      tab.classList.remove('active');
      if (tab.id === targetId) tab.classList.add('active');
    });
    
    closeMobileSidebar();
  });
});

window.openMobileSidebar = function() { 
    sidebar.classList.remove('-translate-x-full'); 
    sidebarOverlay.classList.remove('hidden'); 
}
window.closeMobileSidebar = function() { 
    sidebar.classList.add('-translate-x-full'); 
    sidebarOverlay.classList.add('hidden'); 
}

// =========================================
// HELPER VALIDASI & FORMAT TEMPLATE
// =========================================
function isValidCell(val) {
    if (val === undefined || val === null) return false;
    const str = String(val).trim();
    return str !== '' && str !== '0' && str !== '.' && str !== '-';
}

// WO buat 3 digit angka (contoh: 177.416174 -> "177", 45 -> "045")
function formatWO3Digit(val) {
    if (!isValidCell(val)) return val;
    const num = Number(String(val).replace(/,/g, '.').replace(/[^\d.-]/g, ''));
    if (isNaN(num)) return String(val).trim();
    const rounded = Math.max(0, Math.round(num));
    return String(rounded).padStart(3, '0');
}

// Paksa membaca Tanggal-Bulan-Tahun (DD/MM/YYYY) atau serial Excel
function parseDateDDMMYYYY(val) {
    if (val === undefined || val === null || String(val).trim() === '' || String(val).trim() === '-') {
        return null;
    }

    if (val instanceof Date && !isNaN(val.getTime())) {
        const d = val.getDate();
        const m = val.getMonth() + 1;
        const y = val.getFullYear();
        return {
            date: new Date(y, m - 1, d),
            formatted: `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
        };
    }

    if (typeof val === 'number' && val > 20000 && val < 90000) {
        const utcDays = Math.floor(val - 25569);
        const utcValue = utcDays * 86400 * 1000;
        const dt = new Date(utcValue);
        const d = dt.getUTCDate();
        const m = dt.getUTCMonth() + 1;
        const y = dt.getUTCFullYear();
        return {
            date: new Date(y, m - 1, d),
            formatted: `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
        };
    }

    const str = String(val).trim();

    if (/^\d{5}$/.test(str)) {
        const numVal = Number(str);
        if (numVal > 20000 && numVal < 90000) {
            return parseDateDDMMYYYY(numVal);
        }
    }

    const isoMatch = str.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})(?:[T\s].*)?$/);
    if (isoMatch) {
        const y = parseInt(isoMatch[1], 10);
        const m = parseInt(isoMatch[2], 10);
        const d = parseInt(isoMatch[3], 10);
        const dt = new Date(y, m - 1, d);
        if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
            return {
                date: dt,
                formatted: `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
            };
        }
    }

    const dmyMatch = str.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})(?:\s.*)?$/);
    if (dmyMatch) {
        const d = parseInt(dmyMatch[1], 10);
        const m = parseInt(dmyMatch[2], 10);
        let y = parseInt(dmyMatch[3], 10);
        if (y < 100) y += 2000;
        const dt = new Date(y, m - 1, d);
        if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
            return {
                date: dt,
                formatted: `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
            };
        }
    }

    const monthMap = {
        jan: 1, januari: 1, january: 1,
        feb: 2, februari: 2, february: 2,
        mar: 3, maret: 3, march: 3,
        apr: 4, april: 4,
        mei: 5, may: 5,
        jun: 6, juni: 6, june: 6,
        jul: 7, juli: 7, july: 7,
        agu: 8, ags: 8, agustus: 8, aug: 8, august: 8,
        sep: 9, sept: 9, september: 9,
        okt: 10, oktober: 10, oct: 10, october: 10,
        nov: 11, november: 11,
        des: 12, desember: 12, dec: 12, december: 12
    };
    const textMonthMatch = str.match(/^(\d{1,2})[-\s\/.]([a-zA-Z]+)[-\s\/.](\d{2,4})$/);
    if (textMonthMatch) {
        const d = parseInt(textMonthMatch[1], 10);
        const mName = textMonthMatch[2].toLowerCase();
        let y = parseInt(textMonthMatch[3], 10);
        if (y < 100) y += 2000;
        const m = monthMap[mName];
        if (m) {
            const dt = new Date(y, m - 1, d);
            if (dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d) {
                return {
                    date: dt,
                    formatted: `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
                };
            }
        }
    }

    return null;
}

function normalizeKeyForMatch(rawKey) {
    return String(rawKey || '')
        .trim()
        .toLowerCase()
        .replace(/[._]\d+$/, '')
        .replace(/[_\s]+/g, ' ')
        .trim();
}

function parseNominalNumber(val) {
    if (val === undefined || val === null) return null;
    if (typeof val === 'number') {
        return Number.isFinite(val) ? Math.round(val) : null;
    }
    let str = String(val).trim();
    if (str === '' || str === '-' || str === '.' || str.toLowerCase() === 'null') return null;

    let isNeg = false;
    if (/^\(.*\)$/.test(str)) {
        isNeg = true;
        str = str.slice(1, -1).trim();
    }
    str = str.replace(/rp\.?|idr|\s/gi, '');
    if (str.startsWith('-')) {
        isNeg = true;
        str = str.slice(1);
    } else if (str.startsWith('+')) {
        str = str.slice(1);
    }

    if (/^\d+(?:\.\d+)?e[+-]?\d+$/i.test(str)) {
        const expNum = Number(str);
        if (Number.isFinite(expNum)) return Math.round(isNeg ? -expNum : expNum);
    }

    str = str.replace(/[^\d.,]/g, '');
    if (!str) return null;

    const hasDot = str.includes('.');
    const hasComma = str.includes(',');
    let normalized = str;

    if (hasDot && hasComma) {
        if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
            normalized = str.replace(/\./g, '').replace(',', '.');
        } else {
            normalized = str.replace(/,/g, '');
        }
    } else if (hasComma) {
        const parts = str.split(',');
        if (parts.length === 2 && parts[1].length <= 2) {
            normalized = parts[0] + '.' + parts[1];
        } else {
            normalized = str.replace(/,/g, '');
        }
    } else if (hasDot) {
        const parts = str.split('.');
        if (parts.length === 2 && parts[1].length <= 2) {
            normalized = str;
        } else {
            normalized = str.replace(/\./g, '');
        }
    }

    const num = Number(normalized);
    if (!Number.isFinite(num)) return null;
    const rounded = Math.round(num);
    return isNeg ? -rounded : rounded;
}

function formatRupiahDisplay(val) {
    const num = parseNominalNumber(val);
    if (num === null) return '-';
    return new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency: 'IDR',
        minimumFractionDigits: 0,
        maximumFractionDigits: 0
    }).format(num);
}

function formatDateDisplayValue(val, { isBirthdate = false, allowNumberSerial = true, _noEmbed = false } = {}) {
    if (val === undefined || val === null) return null;

    const pad2 = (n) => String(n).padStart(2, '0');
    const isMaskToken = (t) => /^(?:xx|\*\*)$/i.test(String(t));
    const makeResult = (y, m, d) => {
        if (y < 1900 || y > 2150 || m < 1 || m > 12 || d < 1 || d > 31) return null;
        const dt = new Date(y, m - 1, d);
        if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
        return `${pad2(d)}/${pad2(m)}/${y}`;
    };
    const expandYear = (y) => {
        if (y >= 100) return y;
        if (isBirthdate) {
            const curYY = new Date().getFullYear() % 100;
            return y > curYY ? 1900 + y : 2000 + y;
        }
        return 2000 + y;
    };

    if (val instanceof Date && !isNaN(val.getTime())) {
        return makeResult(val.getFullYear(), val.getMonth() + 1, val.getDate());
    }

    if (typeof val === 'number') {
        if (allowNumberSerial && Number.isFinite(val) && val >= 1000 && val < 90000) {
            const utcDays = Math.floor(val + 1e-7 - 25569);
            const dt = new Date(utcDays * 86400 * 1000);
            return makeResult(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
        }
        return null;
    }

    const str = String(val).trim();
    if (!str || str === '-' || str === '.' || str === '0' || /^0+[\/\-.\s]+0+[\/\-.\s]+0+$/.test(str)) {
        return null;
    }

    if (/^\d{5}(?:\.\d+)?$/.test(str)) {
        const numVal = Number(str);
        if (allowNumberSerial && numVal >= 10000 && numVal < 90000) {
            return formatDateDisplayValue(numVal, { isBirthdate, allowNumberSerial: true, _noEmbed: true });
        }
    }

    if (/^\d{8}(?:\.0+)?$/.test(str)) {
        const clean8 = str.slice(0, 8);
        const y = parseInt(clean8.slice(0, 4), 10);
        const m = parseInt(clean8.slice(4, 6), 10);
        const d = parseInt(clean8.slice(6, 8), 10);
        const res = makeResult(y, m, d);
        if (res) return res;
    }

    // Format tahun di depan fleksibel: 1990/.05 /.12, 1990-05-12, 1990/.xx /.xx, 1990.5.2
    const ymdFlex = str.match(/^(\d{4})\s*[-\/.,]+\s*(\d{1,2}|xx|\*\*)\s*[-\/.,]+\s*(\d{1,2}|xx|\*\*)(?:[T\s].*)?$/i);
    if (ymdFlex) {
        const y = parseInt(ymdFlex[1], 10);
        const p1 = ymdFlex[2];
        const p2 = ymdFlex[3];
        const m1 = isMaskToken(p1);
        const m2 = isMaskToken(p2);

        if (!m1 && !m2) {
            const n1 = parseInt(p1, 10);
            const n2 = parseInt(p2, 10);
            if (n1 > 12 && n1 <= 31 && n2 >= 1 && n2 <= 12) {
                return makeResult(y, n2, n1);
            }
            const strictRes = makeResult(y, n1, n2);
            if (strictRes) return strictRes;
            if (isBirthdate && y >= 1900 && y <= 2150 && (n1 === 0 || n2 === 0)) {
                return `${n2 === 0 ? '00' : pad2(n2)}/${n1 === 0 ? '00' : pad2(n1)}/${y}`;
            }
        } else if (isBirthdate && y >= 1900 && y <= 2150) {
            const mStr = m1 ? 'XX' : pad2(parseInt(p1, 10));
            const dStr = m2 ? 'XX' : pad2(parseInt(p2, 10));
            return `${dStr}/${mStr}/${y}`;
        }
    }

    // Format tanggal/bulan di depan fleksibel: 12/.05 /.1990, 12-05-1990, xx/xx/1990
    const dmyFlex = str.match(/^(\d{1,2}|xx|\*\*)\s*[-\/.,]+\s*(\d{1,2}|xx|\*\*)\s*[-\/.,]+\s*(\d{2,4})(?:\s.*)?$/i);
    if (dmyFlex) {
        const p1 = dmyFlex[1];
        const p2 = dmyFlex[2];
        const y = expandYear(parseInt(dmyFlex[3], 10));
        const m1 = isMaskToken(p1);
        const m2 = isMaskToken(p2);

        if (!m1 && !m2) {
            const n1 = parseInt(p1, 10);
            const n2 = parseInt(p2, 10);
            if (n2 > 12 && n1 <= 12) return makeResult(y, n1, n2);
            const strictRes = makeResult(y, n2, n1);
            if (strictRes) return strictRes;
            if (isBirthdate && y >= 1900 && y <= 2150 && (n1 === 0 || n2 === 0)) {
                return `${n1 === 0 ? '00' : pad2(n1)}/${n2 === 0 ? '00' : pad2(n2)}/${y}`;
            }
        } else if (isBirthdate && y >= 1900 && y <= 2150) {
            const dStr = m1 ? 'XX' : pad2(parseInt(p1, 10));
            const mStr = m2 ? 'XX' : pad2(parseInt(p2, 10));
            return `${dStr}/${mStr}/${y}`;
        }
    }

    const monthMap = {
        jan: 1, januari: 1, january: 1,
        feb: 2, februari: 2, february: 2,
        mar: 3, maret: 3, march: 3,
        apr: 4, april: 4,
        mei: 5, may: 5,
        jun: 6, juni: 6, june: 6,
        jul: 7, juli: 7, july: 7,
        agu: 8, ags: 8, agustus: 8, aug: 8, august: 8,
        sep: 9, sept: 9, september: 9,
        okt: 10, oktober: 10, oct: 10, october: 10,
        nov: 11, november: 11,
        des: 12, desember: 12, dec: 12, december: 12
    };

    const textDMY = str.match(/^(\d{1,2})[-\s\/.,]+([a-zA-Z]+)[-\s\/.,]+(\d{2,4})(?:\s.*)?$/);
    if (textDMY) {
        const m = monthMap[textDMY[2].toLowerCase()];
        if (m) return makeResult(expandYear(parseInt(textDMY[3], 10)), m, parseInt(textDMY[1], 10));
    }

    const textMDY = str.match(/^([a-zA-Z]+)[-\s\/.,]+(\d{1,2})[-\s\/.,]+(\d{2,4})(?:\s.*)?$/);
    if (textMDY) {
        const m = monthMap[textMDY[1].toLowerCase()];
        if (m) return makeResult(expandYear(parseInt(textMDY[3], 10)), m, parseInt(textMDY[2], 10));
    }

    const textYMD = str.match(/^(\d{4})[-\s\/.,]+([a-zA-Z]+)[-\s\/.,]+(\d{1,2})(?:\s.*)?$/);
    if (textYMD) {
        const m = monthMap[textYMD[2].toLowerCase()];
        if (m) return makeResult(parseInt(textYMD[1], 10), m, parseInt(textYMD[3], 10));
    }

    // Jika TTL berisi kota + tanggal, mis. "SURABAYA, 1990/.05 /.12" atau "SURABAYA, 1990/.xx /.xx"
    if (isBirthdate && !_noEmbed) {
        const embeddedPatterns = [
            /\b(\d{4}\s*[-\/.,]+\s*(?:\d{1,2}|xx|\*\*)\s*[-\/.,]+\s*(?:\d{1,2}|xx|\*\*))/i,
            /\b(\d{1,2}\s*[-\/.,]+\s*\d{1,2}\s*[-\/.,]+\s*\d{2,4})\b/,
            /\b(\d{1,2}[-\s\/.,]+(?:jan|feb|mar|apr|mei|may|jun|jul|agu|ags|aug|sep|sept|okt|oct|nov|des|dec)[a-z]*[-\s\/.,]+\d{2,4})\b/i
        ];
        for (const rgx of embeddedPatterns) {
            const match = str.match(rgx);
            if (match && match[1]) {
                const parsedPart = formatDateDisplayValue(match[1], { isBirthdate: true, allowNumberSerial: false, _noEmbed: true });
                if (parsedPart) {
                    const pos = str.indexOf(match[1]);
                    return `${str.slice(0, pos)}${parsedPart}${str.slice(pos + match[1].length)}`.trim();
                }
            }
        }
    }

    return null;
}

function isLikelyDateValue(val) {
    if (val instanceof Date) return !isNaN(val.getTime());
    if (typeof val !== 'string') return false;
    const str = val.trim();
    if (!str || str === '-' || str === '.' || str === '0') return false;
    if (/rp\.?|idr/i.test(str)) return false;
    if (/^\d{4}\s*[-\/.,]+\s*(?:\d{1,2}|xx|\*\*)\s*[-\/.,]+\s*(?:\d{1,2}|xx|\*\*)(?:[T\s].*)?$/i.test(str)) {
        return Boolean(formatDateDisplayValue(str, { isBirthdate: true, allowNumberSerial: false }));
    }
    if (/^\d{1,2}\s*[-\/.,]+\s*\d{1,2}\s*[-\/.,]+\s*\d{2,4}(?:\s.*)?$/.test(str)) {
        return Boolean(formatDateDisplayValue(str, { isBirthdate: true, allowNumberSerial: false }));
    }
    if (/[a-zA-Z]{3,}/.test(str)) {
        return Boolean(formatDateDisplayValue(str, { isBirthdate: true, allowNumberSerial: false }));
    }
    if (/^\d{8}(?:\.0+)?$/.test(str)) {
        return Boolean(formatDateDisplayValue(str, { isBirthdate: true, allowNumberSerial: false }));
    }
    return false;
}

function classifyFieldFormat(rawKey, value, { isExcelDateCellFlag = false } = {}) {
    const nk = normalizeKeyForMatch(rawKey);
    if (/\b(ratio|pct|persen|percent|type|tipe|code|kode|count|qty|hari|days?)\b/.test(nk)) {
        return 'none';
    }

    if (/^(birth\s*date|birthdate|dob|date\s*of\s*birth|tgl\s*lahir|tanggal\s*lahir|birthday|bdate|born\s*date)$/.test(nk) ||
        /\b(birth\s*date|birthdate|dob|date\s*of\s*birth|tgl\s*lahir|tanggal\s*lahir)\b/.test(nk)) {
        return 'birthdate';
    }
    if (nk === 'ttl' || /^tempat[\s\/]*(?:tgl|tanggal)[\s\/]*lahir$/.test(nk)) {
        if (isLikelyDateValue(value) || Boolean(formatDateDisplayValue(value, { isBirthdate: true }))) {
            return 'birthdate';
        }
    }
    if (/^(expired\s*date|expire\s*date|expiry\s*date|exp\s*date|expired|expiry|valid\s*thru|masa\s*berlaku|tgl\s*expired?|tanggal\s*expired?|tgl\s*exp|tanggal\s*exp)$/.test(nk) ||
        /\b(expired?\s*date|expiry\s*date|exp\s*date|tgl\s*expired?|tanggal\s*expired?|valid\s*thru|masa\s*berlaku)\b/.test(nk)) {
        return 'date';
    }
    if (/^(ass?ig?n?(?:ment|met)?\s*(?:date|tgl|tanggal|dt)|assign(?:ed)?\s*(?:date|tgl|tanggal|dt)|tgl\s*(?:ass?ig?n?(?:ment|met)?|penugasan)|tanggal\s*(?:ass?ig?n?(?:ment|met)?|penugasan))$/.test(nk) ||
        /\b(ass?ig?n?(?:ment|met)?\s*date|assign(?:ed)?\s*date|tgl\s*penugasan|tanggal\s*penugasan)\b/.test(nk)) {
        return 'date';
    }
    if (/^(activation\s*date|active\s*date|act\s*date|activation|aktifasi|aktivasi|tgl\s*akti[fv]asi|tanggal\s*akti[fv]asi|open\s*date)$/.test(nk) ||
        /\b(activation\s*date|active\s*date|act\s*date|tgl\s*akti[fv]asi|tanggal\s*akti[fv]asi)\b/.test(nk)) {
        return 'date';
    }
    if (/^(last\s*pay(?:ment)?\s*(?:date|tgl|tanggal|dt)|lpd|tgl\s*last\s*pay(?:ment)?|tanggal\s*last\s*pay(?:ment)?|tgl\s*bayar\s*terakhir|tanggal\s*bayar\s*terakhir)$/.test(nk) ||
        /\b(last\s*pay(?:ment)?\s*date|tgl\s*bayar\s*terakhir|tanggal\s*bayar\s*terakhir)\b/.test(nk)) {
        return 'date';
    }
    if (/^(?:last\s*)?(?:transaction|transaksi|trx|trans)\s*(?:akhir|terakhir)?\s*(?:date|tgl|tanggal|dt)$/.test(nk) ||
        /^(transaksi\s*akhir|last\s*transaction|tgl\s*(?:transaction|transaksi|trx|trans)(?:\s*akhir|\s*terakhir)?|tanggal\s*(?:transaction|transaksi|trx|trans)(?:\s*akhir|\s*terakhir)?)$/.test(nk)) {
        return 'date';
    }
    if (/^(start|end)$/.test(nk)) {
        return 'date';
    }
    if (/\b(date|tgl|tanggal)\b/.test(nk) && !/\b(amount|amt|nominal|rp|value|nilai)\b/.test(nk)) {
        if (/(birth|lahir|exp|assign|asig|penugasan|activ|aktif|last\s*pay|trans|trx)/.test(nk)) {
            return /(birth|lahir)/.test(nk) ? 'birthdate' : 'date';
        }
    }

    if (/^(last\s*pay(?:ment)?|pembayaran\s*terakhir|bayar\s*terakhir)$/.test(nk)) {
        if (isExcelDateCellFlag || isLikelyDateValue(value)) return 'date';
        return 'money';
    }

    if (/\b(outstanding|os\s*(?:amount|amt|balance|rp|total)|curr(?:ent)?\s*os|total\s*os|baki\s*debet|sisa\s*tagihan|sisa\s*pokok)\b/.test(nk) || nk === 'os') {
        if (!/\b(date|tgl|tanggal|dt)\b/.test(nk)) return 'money';
    }
    if (/^(last\s*pay(?:ment)?\s*(?:amount|amt|nominal|rp|value|nilai)|lpa|nominal\s*last\s*pay(?:ment)?|nominal\s*bayar\s*terakhir|jumlah\s*bayar\s*terakhir)$/.test(nk) ||
        /\blast\s*pay(?:ment)?\s*(?:amount|amt|nominal|rp|value|nilai)\b/.test(nk)) {
        return 'money';
    }
    if (/^(principal|limit|sum\s*pay|total\s*terutang|terutang|tagihan|amount|installment|transaction\s*amount|trx\s*amount)$/.test(nk) ||
        /\b(terutang|tagihan|principal|installment)\b/.test(nk)) {
        if (!/\b(date|tgl|tanggal|dt)\b/.test(nk)) return 'money';
    }

    return 'none';
}

function getOutstandingAmountFromObj(contactInfo) {
    if (!contactInfo || typeof contactInfo !== 'object') return null;
    const entries = Object.entries(contactInfo);
    const hasNum = (v) => v !== undefined && v !== null && String(v).trim() !== '' && String(v).trim() !== '-' && parseNominalNumber(v) !== null;

    const exactPriority = [
        'outstanding amount', 'outstanding amt', 'outstanding balance', 'outstanding',
        'total outstanding', 'current os', 'curr os', 'os amount', 'os amt', 'os balance',
        'os', 'baki debet', 'sisa tagihan', 'sisa pokok'
    ];
    for (const target of exactPriority) {
        const hit = entries.find(([k, v]) => normalizeKeyForMatch(k) === target && hasNum(v));
        if (hit) return parseNominalNumber(hit[1]);
    }
    const partialOS = entries.find(([k, v]) => {
        const nk = normalizeKeyForMatch(k);
        return nk.includes('outstanding') && !/\b(date|tgl|tanggal|dt|ratio|pct|persen)\b/.test(nk) && hasNum(v);
    });
    if (partialOS) return parseNominalNumber(partialOS[1]);

    return null;
}

function extractDualIdentifiers(rawData, fallbackNik, isValidFn) {
    const data = rawData || {};
    const keys = Object.keys(data);

    const userExact = [
        'user id/no kartu', 'user id / no kartu', 'user id/ no kartu', 'userid/no kartu',
        'no nasabah/ no kartu', 'no nasabah/no kartu',
        'user id', 'user_id', 'userid', 'user', 'user no', 'no user', 'no. user',
        'no kartu', 'no. kartu', 'no_kartu', 'card no', 'card number',
        'no nasabah', 'no_nasabah', 'no akun', 'no_akun', 'account no', 'nik'
    ];
    let userKey = null;
    for (const target of userExact) {
        const hit = keys.find(k => (k.trim().toLowerCase() === target || normalizeKeyForMatch(k) === target) && isValidFn(data[k]));
        if (hit) { userKey = hit; break; }
    }
    if (!userKey) {
        userKey = keys.find(k => {
            const lk = k.trim().toLowerCase();
            const nk = normalizeKeyForMatch(k);
            return (nk === 'user' || lk.includes('user id') || lk.includes('userid') || lk.includes('no kartu') || lk.includes('card no') || lk.includes('card number') || lk.includes('no nasabah') || lk.includes('no akun') || lk.includes('nik')) &&
                   !lk.includes('debitur') && !lk.includes('debtor') && !lk.includes('kantor') && !lk.includes('ec') && !lk.includes('ibu') && lk !== 'va' &&
                   isValidFn(data[k]);
        }) || null;
    }

    const debiturExact = [
        'debitur id', 'debitur_id', 'debiturid', 'debtor id', 'debtor_id', 'debtorid',
        'id debitur', 'id_debitur', 'no debitur', 'no. debitur', 'no_debitur',
        'debtor', 'customer id', 'cust id', 'cif', 'id nasabah'
    ];
    let debiturKey = null;
    for (const target of debiturExact) {
        const hit = keys.find(k => (k.trim().toLowerCase() === target || normalizeKeyForMatch(k) === target) && k !== userKey && isValidFn(data[k]));
        if (hit) { debiturKey = hit; break; }
    }
    if (!debiturKey) {
        debiturKey = keys.find(k => {
            if (k === userKey) return false;
            const lk = k.trim().toLowerCase();
            return (lk.includes('debitur id') || lk.includes('debtor id') || lk.includes('id debitur') || lk.includes('no debitur') || lk.includes('debtor') || lk.includes('customer id') || lk.includes('cust id') || lk === 'cif') &&
                   !lk.includes('nama') && !lk.includes('name') && !lk.includes('alamat') && !lk.includes('kantor') && !lk.includes('ec') &&
                   isValidFn(data[k]);
        }) || null;
    }

    let userIdCard = (userKey && isValidFn(data[userKey])) ? String(data[userKey]).trim() : '-';
    const debiturId = (debiturKey && isValidFn(data[debiturKey])) ? String(data[debiturKey]).trim() : '-';

    if (userIdCard === '-' && isValidFn(fallbackNik)) {
        const fb = String(fallbackNik).trim();
        if (fb !== debiturId) userIdCard = fb;
    }

    return { userIdCard, debiturId, userKey, debiturKey };
}

function extractDualAddresses(rawData, fallbackAlamatLengkap, isValidFn) {
    const data = rawData || {};
    const normMap = {};
    for (const [k, v] of Object.entries(data)) {
        const cleanK = k.trim().toUpperCase().replace(/[_\s]+/g, ' ');
        if (!(cleanK in normMap) || !isValidFn(normMap[cleanK])) {
            normMap[cleanK] = v;
        }
    }

    const normText = (s) => String(s || '')
        .toLowerCase()
        .replace(/^alamat\s+[^:]+:\s*/i, '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const kelTemplate = isValidFn(normMap['KEL']) ? String(normMap['KEL']).trim() : (isValidFn(normMap['KELURAHAN']) ? String(normMap['KELURAHAN']).trim() : null);
    const kecTemplate = isValidFn(normMap['KEC']) ? String(normMap['KEC']).trim() : (isValidFn(normMap['KECAMATAN']) ? String(normMap['KECAMATAN']).trim() : null);
    const kotaTemplate = isValidFn(normMap['KOTA']) ? String(normMap['KOTA']).trim() : (isValidFn(normMap['CITY']) ? String(normMap['CITY']).trim() : null);
    const posTemplate = isValidFn(normMap['KODE POS']) ? String(normMap['KODE POS']).trim() : (isValidFn(normMap['KODEPOS']) ? String(normMap['KODEPOS']).trim() : null);
    const extraWilayah = [kelTemplate, kecTemplate, kotaTemplate, posTemplate];

    const appendArea = (addr) => {
        if (!addr) return '';
        const missing = extraWilayah.filter(w => w && !addr.toLowerCase().includes(w.toLowerCase()));
        return missing.length > 0 ? `${addr}, ${missing.join(', ')}` : addr;
    };

    // 1. Cari ALAMAT KTP (diprioritaskan sebagai Alamat Lengkap)
    let alamatKtp = '';
    const ktpPriority = ['ALAMAT KTP', 'ADDR KTP', 'ADDRESS KTP', 'KTP ADDRESS', 'KTP ALAMAT'];
    for (const col of ktpPriority) {
        if (isValidFn(normMap[col])) {
            alamatKtp = String(normMap[col]).trim();
            break;
        }
    }
    if (!alamatKtp) {
        const ktpKey = Object.keys(normMap).find(k => {
            return (k.includes('ALAMAT') || k.includes('ADDRESS')) &&
                k.includes('KTP') &&
                !k.includes('KANTOR') && !k.includes('OFFICE') && !k.includes('EC') && !k.includes('EMERGENCY');
        });
        if (ktpKey && isValidFn(normMap[ktpKey])) {
            alamatKtp = String(normMap[ktpKey]).trim();
        }
    }

    // 2. Cari alamat kedua / lainnya agar bisa tampil 2-2nya bila berbeda
    const otherCandidates = [];
    const namedOtherCols = [
        ['ALAMAT MAIN', 'Alamat Main'],
        ['ALAMAT UTAMA', 'Alamat Utama'],
        ['ALAMAT LENGKAP', 'Alamat Lengkap'],
        ['ALAMAT DOMISILI', 'Alamat Domisili'],
        ['ALAMAT RUMAH', 'Alamat Rumah'],
        ['ALAMAT TINGGAL', 'Alamat Tinggal'],
        ['ALAMAT SEKARANG', 'Alamat Sekarang'],
        ['ALAMAT SURAT', 'Alamat Surat'],
        ['ALAMAT', 'Alamat'],
        ['ADDRESS', 'Alamat'],
        ['FULL ADDRESS', 'Alamat Lengkap']
    ];
    for (const [col, label] of namedOtherCols) {
        if (isValidFn(normMap[col])) {
            otherCandidates.push({ label, val: String(normMap[col]).trim() });
        }
    }
    const parts14 = ['ALAMAT 1', 'ALAMAT 2', 'ALAMAT 3', 'ALAMAT 4']
        .map(col => isValidFn(normMap[col]) ? String(normMap[col]).trim() : null)
        .filter(Boolean);
    if (parts14.length > 0) {
        otherCandidates.push({ label: 'Alamat Utama', val: parts14.join(', ') });
    }
    if (otherCandidates.length === 0) {
        const fallbackKey = Object.keys(normMap).find(k => {
            return (k.includes('ALAMAT') || k.includes('ADDRESS')) &&
                !k.includes('KTP') && !k.includes('KANTOR') && !k.includes('OFFICE') &&
                !k.includes('EC') && !k.includes('EMERGENCY') && !k.includes('PERUSAHAAN') && !k.includes('KERJA');
        });
        if (fallbackKey && isValidFn(normMap[fallbackKey])) {
            otherCandidates.push({ label: 'Alamat Lain', val: String(normMap[fallbackKey]).trim() });
        }
    }

    let alamatOther = '';
    let otherLabel = '';
    const normKtp = normText(alamatKtp);
    for (const cand of otherCandidates) {
        const nCand = normText(cand.val);
        if (!nCand) continue;
        if (!normKtp || nCand !== normKtp) {
            alamatOther = cand.val;
            otherLabel = cand.label;
            break;
        }
    }

    // 3. Fallback ke db.alamat_lengkap tersimpan (mis. data lama sebelum patch)
    if (!alamatOther && isValidFn(fallbackAlamatLengkap)) {
        const fbStr = String(fallbackAlamatLengkap).trim();
        if (fbStr !== '-') {
            const segments = fbStr.split(/\s*\|\s*/).map(s => s.trim()).filter(Boolean);
            for (const seg of segments) {
                const lblMatch = seg.match(/^(Alamat\s+[^:]+):\s*(.+)$/i);
                const segLabel = lblMatch ? lblMatch[1].trim() : 'Alamat Tersimpan';
                const segVal = lblMatch ? lblMatch[2].trim() : seg;
                if (!isValidFn(segVal)) continue;

                const nSeg = normText(segVal);
                if (!alamatKtp && /ktp/i.test(segLabel)) {
                    alamatKtp = segVal;
                    continue;
                }
                if (alamatKtp) {
                    const nK = normText(alamatKtp);
                    if (nSeg === nK) continue;
                    if (nK.length >= 6 && nSeg.includes(nK)) {
                        alamatKtp = segVal;
                        continue;
                    }
                    if (nSeg.length >= 6 && nK.includes(nSeg)) continue;
                }
                if (!alamatOther) {
                    alamatOther = segVal;
                    otherLabel = segLabel;
                }
            }
        }
    }

    let alamatKtpFull = alamatKtp;
    let alamatOtherFull = alamatOther;
    if (alamatKtpFull && alamatOtherFull) {
        alamatOtherFull = appendArea(alamatOtherFull);
    } else if (alamatKtpFull) {
        alamatKtpFull = appendArea(alamatKtpFull);
    } else if (alamatOtherFull) {
        alamatOtherFull = appendArea(alamatOtherFull);
    }

    const hasBoth = Boolean(alamatKtpFull && alamatOtherFull && normText(alamatKtpFull) !== normText(alamatOtherFull));
    let combinedText = '';
    if (hasBoth) {
        combinedText = `Alamat KTP: ${alamatKtpFull} | ${otherLabel || 'Alamat Lain'}: ${alamatOtherFull}`;
    } else if (alamatKtpFull) {
        combinedText = alamatKtpFull;
    } else if (alamatOtherFull) {
        combinedText = alamatOtherFull;
    } else {
        combinedText = extraWilayah.filter(Boolean).join(', ');
    }

    return {
        kelTemplate,
        kecTemplate,
        kotaTemplate,
        posTemplate,
        hasBoth,
        primaryLabel: alamatKtpFull ? 'Alamat KTP' : (otherLabel || 'Alamat Lengkap'),
        primaryAddr: alamatKtpFull || alamatOtherFull || '',
        secondaryLabel: hasBoth ? (otherLabel || 'Alamat Lain') : '',
        secondaryAddr: hasBoth ? alamatOtherFull : '',
        combinedText,
        mapsQuery: alamatKtpFull || alamatOtherFull || extraWilayah.filter(Boolean).join(', ') || ''
    };
}

function isExcelDateCell(cell) {
    if (!cell) return false;
    if (cell.t === 'd') return true;
    if (cell.t === 'n' && cell.z) {
        const z = String(cell.z).replace(/\[[^\]]*\]/g, '').replace(/"[^"]*"/g, '').replace(/\\./g, '').trim();
        if (z && z !== 'General' && z !== '@' && !/^[#0,.\s%+()-]+$/.test(z)) {
            try {
                if (window.XLSX && window.XLSX.SSF && typeof window.XLSX.SSF.is_date === 'function' && window.XLSX.SSF.is_date(cell.z)) {
                    return true;
                }
            } catch (_) {}
            if (/[dmy]/i.test(z)) return true;
        }
    }
    if (cell.w && typeof cell.w === 'string') {
        const w = cell.w.trim();
        if ((/^\d{1,2}\s*[-\/.,]+\s*\d{1,2}\s*[-\/.,]+\s*\d{2,4}(?:\s.*)?$/.test(w) ||
             /^\d{4}\s*[-\/.,]+\s*\d{1,2}\s*[-\/.,]+\s*\d{1,2}(?:[T\s].*)?$/.test(w) ||
             /^\d{1,2}[-\s\/.,]+(?:jan|feb|mar|apr|mei|may|jun|jul|agu|ags|aug|sep|sept|okt|oct|nov|des|dec)[a-z]*[-\s\/.,]+\d{2,4}(?:\s.*)?$/i.test(w)) &&
            Boolean(formatDateDisplayValue(w, { allowNumberSerial: false }))) {
            return true;
        }
    }
    return false;
}

function readSheetRowsWithDateMeta(sheet) {
    if (!sheet || !sheet['!ref']) return { rows: [], dateMeta: [] };
    const range = XLSX.utils.decode_range(sheet['!ref']);
    const headerNames = [];
    const seenCounts = new Map();

    for (let c = range.s.c; c <= range.e.c; c++) {
        const hCell = sheet[XLSX.utils.encode_cell({ r: range.s.r, c })];
        let baseName = (hCell && hCell.v !== undefined && hCell.v !== null && String(hCell.v).trim() !== '')
            ? String(hCell.v).trim()
            : '__EMPTY';
        if (seenCounts.has(baseName)) {
            const count = seenCounts.get(baseName) + 1;
            seenCounts.set(baseName, count);
            headerNames.push(`${baseName}_${count}`);
        } else {
            seenCounts.set(baseName, 0);
            headerNames.push(baseName);
        }
    }

    const rows = [];
    const dateMeta = [];

    for (let r = range.s.r + 1; r <= range.e.r; r++) {
        const rowObj = {};
        const dateKeys = new Set();
        let hasAnyContent = false;

        for (let c = range.s.c; c <= range.e.c; c++) {
            const key = headerNames[c - range.s.c];
            const cell = sheet[XLSX.utils.encode_cell({ r, c })];
            let val = '';
            if (cell && cell.t !== 'e' && cell.v !== undefined && cell.v !== null) {
                val = cell.v;
            }
            if (String(val).trim() !== '') {
                hasAnyContent = true;
            }
            if (cell && isExcelDateCell(cell)) {
                dateKeys.add(key.trim());
            }
            rowObj[key] = val;
        }

        if (hasAnyContent) {
            rows.push(rowObj);
            dateMeta.push(dateKeys);
        }
    }

    return { rows, dateMeta };
}

function escapeHtmlText(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function extractDebiturIdentity(rawData) {
    const keys = Object.keys(rawData || {});
    
    const namePriority = ['nama nasabah', 'nama debitur', 'nama customer', 'nama', 'name'];
    let nameKey = null;
    for (const target of namePriority) {
        nameKey = keys.find(k => k.trim().toLowerCase() === target);
        if (nameKey && isValidCell(rawData[nameKey])) break;
    }
    if (!nameKey || !isValidCell(rawData[nameKey])) {
        nameKey = keys.find(k => {
            const lk = k.trim().toLowerCase();
            return (lk.includes('nama') || lk.includes('name')) && 
                   !lk.includes('kantor') && !lk.includes('ec') && !lk.includes('ibu') && !lk.includes('mother');
        });
    }

    const dual = extractDualIdentifiers(rawData, null, isValidCell);
    const idKey = dual.userKey || dual.debiturKey || null;
    const nameVal = (nameKey && isValidCell(rawData[nameKey])) ? String(rawData[nameKey]).trim() : 'Tanpa Nama';
    const nikVal = dual.userIdCard !== '-' ? dual.userIdCard : dual.debiturId;

    return {
        name: nameVal,
        nik: nikVal,
        userIdCard: dual.userIdCard,
        debiturId: dual.debiturId,
        nameKey,
        idKey
    };
}

function extractTemplateLocation(rawData) {
    const addrInfo = extractDualAddresses(rawData, null, isValidCell);
    const parsedPrimary = parseAlamat(addrInfo.primaryAddr);
    const parsedSecondary = parseAlamat(addrInfo.secondaryAddr);

    return {
        alamat_lengkap: addrInfo.combinedText || null,
        kelurahan: addrInfo.kelTemplate || parsedPrimary.kelurahan || parsedSecondary.kelurahan || null,
        kecamatan: addrInfo.kecTemplate || parsedPrimary.kecamatan || parsedSecondary.kecamatan || null,
        kota_kabupaten: addrInfo.kotaTemplate || parsedPrimary.kota_kabupaten || parsedSecondary.kota_kabupaten || null,
        kodepos: addrInfo.posTemplate || parsedPrimary.kodepos || parsedSecondary.kodepos || null,
        provinsi: parsedPrimary.provinsi || parsedSecondary.provinsi || null
    };
}

function matchCollectorByFC(fcRaw) {
    if (!isValidCell(fcRaw)) return null;
    const fcClean = String(fcRaw).trim().toLowerCase();
    
    let found = globalCollectors.find(c => 
        (c.username && c.username.trim().toLowerCase() === fcClean) ||
        (c.name && c.name.trim().toLowerCase() === fcClean)
    );
    if (found) return found;

    if (fcClean.length >= 3) {
        found = globalCollectors.find(c => 
            c.name && c.name.trim().toLowerCase().split(/\s+/)[0] === fcClean
        );
    }
    return found || null;
}

// =========================================
// HELPER FITUR BARU (START/END, DISKON, KATEGORI, ESCAPE)
// =========================================
function escapeAttr(str) {
    return String(str === undefined || str === null ? '' : str)
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/"/g, '&quot;')
        .replace(/\r?\n/g, ' ');
}

function getLocalISODate(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDateIndoShort(val) {
    if (!val) return '-';
    const s = String(val).trim();
    const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
    const dt = new Date(s);
    if (!isNaN(dt.getTime())) {
        return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear()}`;
    }
    return s;
}

function formatDateTimeIndo(val) {
    if (!val) return '-';
    const dt = new Date(val);
    if (isNaN(dt.getTime())) return String(val);
    return dt.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(/\./g, ':');
}

function extractStartEnd(rawData) {
    const data = (rawData && typeof rawData === 'object') ? rawData : {};
    const keys = Object.keys(data);
    const startKey = keys.find(k => /^(start|start\s*date|tgl\s*start|tanggal\s*start)$/i.test(normalizeKeyForMatch(k)));
    const endKey = keys.find(k => /^(end|end\s*date|tgl\s*end|tanggal\s*end)$/i.test(normalizeKeyForMatch(k)));
    const startVal = (startKey && isValidCell(data[startKey])) ? (formatDateDisplayValue(data[startKey]) || String(data[startKey]).trim()) : '-';
    const endVal = (endKey && isValidCell(data[endKey])) ? (formatDateDisplayValue(data[endKey]) || String(data[endKey]).trim()) : '-';
    return { start: startVal, end: endVal, startKey, endKey, hasAny: startVal !== '-' || endVal !== '-' };
}

function isTaskNewThisMonth(task) {
    if (!task) return false;
    const kat = String(task.kategori_penugasan || 'Baru').trim().toLowerCase();
    if (kat === 'perpanjang' || kat === 'sudah cicil') return false;
    if (!task.created_at) return false;
    const dt = new Date(task.created_at);
    if (isNaN(dt.getTime())) return false;
    const now = new Date();
    return dt.getFullYear() === now.getFullYear() && dt.getMonth() === now.getMonth();
}

function getKategoriBadgeHtml(task) {
    if (!task) return '';
    const kat = String(task.kategori_penugasan || '').trim().toLowerCase();
    const stat = String(task.status || '').toLowerCase();
    if (kat === 'sudah cicil' || stat.includes('sebagian') || stat.includes('cicil')) {
        return `<span class="text-[9px] font-black text-blue-700 bg-blue-50 px-2 py-0.5 rounded uppercase tracking-wider border border-blue-200">💸 Sudah Cicil</span>`;
    }
    if (kat === 'perpanjang') {
        return `<span class="text-[9px] font-black text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded uppercase tracking-wider border border-indigo-200">🔄 Perpanjang</span>`;
    }
    if (isTaskNewThisMonth(task)) {
        return `<span class="text-[9px] font-black text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded uppercase tracking-wider border border-emerald-200">🆕 Baru</span>`;
    }
    return '';
}

function hasLunasDiskon(db) {
    if (!db) return false;
    const hasNom = db.lunas_diskon_nominal !== null && db.lunas_diskon_nominal !== undefined && String(db.lunas_diskon_nominal).trim() !== '' && Number(db.lunas_diskon_nominal) > 0;
    const hasKet = db.lunas_diskon_keterangan !== null && db.lunas_diskon_keterangan !== undefined && String(db.lunas_diskon_keterangan).trim() !== '';
    return hasNom || hasKet;
}

function buildDiskonBadgeHtml(db) {
    if (!hasLunasDiskon(db)) return '';
    const nom = (db.lunas_diskon_nominal !== null && db.lunas_diskon_nominal !== undefined && Number(db.lunas_diskon_nominal) > 0)
        ? formatRupiahDisplay(db.lunas_diskon_nominal)
        : '';
    const ket = db.lunas_diskon_keterangan ? String(db.lunas_diskon_keterangan).trim() : '';
    return `<div class="mt-2 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 text-[10px] leading-snug"><span class="font-black text-emerald-700 uppercase">🏷️ Lunas Diskon${nom ? ': ' + escapeHtmlText(nom) : ''}</span>${ket ? `<span class="block text-emerald-800 font-semibold mt-0.5">${escapeHtmlText(ket)}</span>` : ''}</div>`;
}

function buildStartEndStripHtml(rawData, tenggatWaktu = null) {
    const se = extractStartEnd(rawData);
    const hasTenggat = Boolean(tenggatWaktu);
    if (!se.hasAny && !hasTenggat) return '';
    return `<div class="mt-1.5 flex flex-wrap gap-1.5 text-[9px] font-black">` +
        (se.hasAny ? `<span class="bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded">📅 Start: ${escapeHtmlText(se.start)}</span><span class="bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded">🏁 End: ${escapeHtmlText(se.end)}</span>` : '') +
        (hasTenggat ? `<span class="bg-indigo-50 text-indigo-700 border border-indigo-200 px-2 py-0.5 rounded">🔄 Perpanjang s/d: ${escapeHtmlText(formatDateIndoShort(tenggatWaktu))}</span>` : '') +
    `</div>`;
}

window.formatRupiahInputAdmin = function(input) {
    let val = input.value.replace(/\D/g, '');
    if (val !== '') val = new Intl.NumberFormat('id-ID').format(val);
    input.value = val;
};

async function fetchOptionalTableRows(tableName) {
    let allData = [];
    let from = 0;
    const step = 1000;
    while (true) {
        const { data, error } = await supabase
            .from(tableName)
            .select('*')
            .order('created_at', { ascending: false })
            .range(from, from + step - 1);
        if (error) throw error;
        if (data && data.length > 0) {
            allData = allData.concat(data);
            from += data.length;
            if (data.length < step) break;
        } else {
            break;
        }
    }
    return allData;
}


// =========================================
// FUNGSI BYPASS LIMIT 1000 SUPABASE (LOOP FETCH)
// =========================================
async function fetchAllRows(tableName) {
    let allData = [];
    let from = 0;
    const step = 1000;
    let totalCount = null;

    while (true) {
        const selectOpts = totalCount === null ? { count: 'exact' } : {};
        const { data, error, count } = await supabase
            .from(tableName)
            .select('*', selectOpts)
            .order('id', { ascending: true })
            .range(from, from + step - 1);

        if (error) throw error;
        if (totalCount === null && typeof count === 'number') totalCount = count;

        if (data && data.length > 0) {
            allData = allData.concat(data);
            from += data.length;
            if (totalCount !== null && allData.length >= totalCount) break;
            if (totalCount === null && data.length < step) break;
        } else {
            break;
        }
    }
    return allData;
}


// =========================================
// FETCH ALL DATA UTAMA
// =========================================
async function fetchAllData() {
    const loadingUI = document.getElementById('global-loading');
    if(loadingUI) loadingUI.classList.remove('hidden');

    try {
        const resExc = await fetchAllRows('excel_debitur');
        const resPen = await fetchAllRows('penugasan_kolektor');

        const { data: resCol, error: errCol } = await supabase.from('users').select('*').eq('role', 'collector').order('created_at', { ascending: false });
        if (errCol) throw errCol;

        try {
            globalHistory = await fetchOptionalTableRows('penugasan_history');
            historyTableReady = true;
        } catch (hErr) {
            globalHistory = [];
            historyTableReady = false;
            console.warn('Tabel penugasan_history belum siap:', hErr.message);
        }

        try {
            globalDailyLogs = await fetchOptionalTableRows('daily_logs');
            dailyLogsTableReady = true;
        } catch (dErr) {
            globalDailyLogs = [];
            dailyLogsTableReady = false;
            console.warn('Tabel daily_logs belum siap:', dErr.message);
        }

        globalCollectors = resCol || [];
        globalPenugasan = resPen || [];

        collectorById = new Map();
        for (const c of globalCollectors) collectorById.set(String(c.id), c);

        historyByDebiturId = new Map();
        for (const h of globalHistory) {
            const dk = String(h.debitur_id);
            if (!historyByDebiturId.has(dk)) historyByDebiturId.set(dk, []);
            historyByDebiturId.get(dk).push(h);
        }

        const normalizedExcel = (resExc || []).map(e => {
            const rawData = e.debitur || {};
            const identity = extractDebiturIdentity(rawData);
            const se = extractStartEnd(rawData);

            const contactInfo = { ...rawData };
            if (identity.nameKey) delete contactInfo[identity.nameKey];

            return {
                ...e,
                name: identity.name,
                nik: identity.nik,
                user_id_card: identity.userIdCard,
                debitur_id_label: identity.debiturId,
                start_date: se.start,
                end_date: se.end,
                outstanding_amount: getOutstandingAmountFromObj(rawData),
                contact_info: contactInfo,
                sumber_tabel: 'excel_debitur'
            };
        });

        globalDebitur = [...normalizedExcel].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        debiturById = new Map();
        for (const d of globalDebitur) debiturById.set(String(d.id), d);

        const assignedIds = new Set(globalPenugasan.map(p => String(p.debitur_id)));
        unassignedDebitur = globalDebitur.filter(d => !assignedIds.has(String(d.id)));

        selectedAssignSet.clear();
        assignCurrentPage = 1;
        antreanCurrentPage = 1;

        masterFilteredData = [...globalDebitur];
        masterCurrentPage = 1;

        renderAkunTab();
        populateAssignDropdowns();
        runAssignFilter();
        populateMonitorDropdowns();
        runMonitorFilter();
        populateMasterDropdowns();
        runMasterFilter();
        renderAntreanTab();
        populateDailyLogDropdowns();
        runDailyLogFilter();

    } catch (err) {
        alert("Gagal sinkronisasi data: " + err.message);
    } finally {
        if(loadingUI) loadingUI.classList.add('hidden');
    }
}


// =========================================
// TAB 1: KELOLA AKUN
// =========================================
function renderAkunTab() {
    const listContainer = document.getElementById('collector-list');
    const selectKol = document.getElementById('select_kolektor'); 
    
    if(selectKol) {
      selectKol.innerHTML = '<option value="">-- Pilih Kolektor --</option>';
      globalCollectors.forEach(kol => { selectKol.innerHTML += `<option value="${kol.id}">${kol.name}</option>`; });
    }
    
    if(listContainer) {
      if(globalCollectors.length === 0) { 
          listContainer.innerHTML = '<p class="text-sm text-slate-500 py-4 text-center">Belum ada akun kolektor.</p>'; 
      } else {
         listContainer.innerHTML = globalCollectors.map(kol => `
            <div class="flex items-center justify-between p-4 bg-slate-50 rounded-xl border border-slate-100 hover:border-orange-300 transition-colors mb-2">
               <div>
                  <p class="text-[12px] font-black text-slate-800 uppercase tracking-wide">${kol.name}</p>
                  <p class="text-[10px] font-semibold text-slate-500 mt-0.5">User: <span class="text-slate-700">${kol.username}</span> | WA: ${kol.phone || '-'}</p>
               </div>
               <button onclick="openEditKolektor('${kol.id}', '${kol.name.replace(/'/g, "\\'")}', '${kol.username.replace(/'/g, "\\'")}', '${kol.phone || ''}')" class="text-[10px] bg-white border border-slate-200 px-3 py-1.5 rounded-lg font-black uppercase text-slate-600 hover:bg-orange-100 hover:text-[#E65C00] transition-all shadow-sm">✏️ Edit</button>
            </div>
         `).join('');
      }
    }
}

document.getElementById('formCollector')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); 
    
    const nameVal = document.getElementById('c_name').value.trim();
    const usernameVal = document.getElementById('c_user').value.trim();
    const passwordVal = document.getElementById('c_pass').value;
    const passConfirmVal = document.getElementById('c_pass_confirm').value;
    const phoneVal = document.getElementById('c_phone').value.trim();
    
    if (passwordVal !== passConfirmVal) {
        alert("❌ Password dan Konfirmasi Password tidak sama!");
        return;
    }

    btn.innerText = "Memproses...";
    
    try {
      const { error } = await supabase.from('users').insert([{ 
          name: nameVal, 
          username: usernameVal, 
          password: passwordVal, 
          phone: phoneVal || null, 
          role: 'collector', 
          created_by: localStorage.getItem('user_id') 
      }]);
      if (error) throw error; 
      
      alert(`✅ Akun Collector atas nama "${nameVal}" berhasil dibuat!`); 
      e.target.reset(); 
      await fetchAllData(); 
      
    } catch (err) { 
        alert("Gagal membuat akun: " + err.message); 
    } finally { 
        btn.innerText = "Simpan Akun Collector"; 
    }
});

window.openEditKolektor = function(id, name, username, phone) {
    document.getElementById('edit_col_id').value = id; 
    document.getElementById('edit_col_name').value = name; 
    document.getElementById('edit_col_user').value = username; 
    document.getElementById('edit_col_phone').value = phone || ''; 
    document.getElementById('edit_col_pass').value = ''; 
    
    document.getElementById('modal-edit-kolektor').classList.remove('hidden'); 
    document.getElementById('modal-edit-kolektor').classList.add('flex');
}

window.closeEditKolektor = function() {
    document.getElementById('modal-edit-kolektor').classList.add('hidden'); 
    document.getElementById('modal-edit-kolektor').classList.remove('flex'); 
    document.getElementById('formEditKolektor').reset();
}

document.getElementById('formEditKolektor')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); btn.innerText = "Menyimpan Perubahan...";
    
    const id = document.getElementById('edit_col_id').value; 
    const name = document.getElementById('edit_col_name').value.trim(); 
    const phone = document.getElementById('edit_col_phone').value.trim(); 
    const newPass = document.getElementById('edit_col_pass').value; 
    
    let payload = { name: name, phone: phone || null }; 
    if(newPass.length > 0) payload.password = newPass; 
    
    try {
        const { error } = await supabase.from('users').update(payload).eq('id', id); 
        if (error) throw error; 
        alert(`✅ Profil kolektor "${name}" sukses diperbarui!${newPass ? '\nPassword juga telah di-reset.' : ''}`); 
        closeEditKolektor(); 
        await fetchAllData(); 
    } catch (err) { alert("Gagal update profil: " + err.message); } finally { btn.innerText = "Simpan Perubahan"; }
});


// =========================================
// TAB 4: MENUNGGU PENUGASAN / ANTREAN (15 PER HALAMAN)
// =========================================
window.prevAntreanPage = function() {
    if (antreanCurrentPage > 1) {
        antreanCurrentPage--;
        renderAntreanTab();
    }
}

window.nextAntreanPage = function() {
    const maxPage = Math.ceil(unassignedDebitur.length / antreanPerPage);
    if (antreanCurrentPage < maxPage) {
        antreanCurrentPage++;
        renderAntreanTab();
    }
}

function renderAntreanTab() {
    const listContainer = document.getElementById('antrean-list');
    const totalItems = unassignedDebitur.length;
    document.getElementById('badgeAntreanCount').innerText = `${totalItems} Antrean`;

    if(totalItems === 0) {
        listContainer.innerHTML = '<p class="text-sm text-slate-500 py-4 text-center bg-slate-50 rounded-xl border border-slate-200">Tidak ada kasus menganggur. Semua sudah ditugaskan!</p>';
        return;
    }

    const maxPage = Math.ceil(totalItems / antreanPerPage);
    if (antreanCurrentPage > maxPage) antreanCurrentPage = maxPage;
    if (antreanCurrentPage < 1) antreanCurrentPage = 1;

    const startIdx = (antreanCurrentPage - 1) * antreanPerPage;
    const paginatedAntrean = unassignedDebitur.slice(startIdx, startIdx + antreanPerPage);

    const cardsHtml = paginatedAntrean.map(d => {
        const histCount = (historyByDebiturId.get(String(d.id)) || []).length;
        return `
        <div class="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-3 hover:border-orange-200 transition-colors">
           <div class="flex-1 w-full">
              <div class="flex flex-wrap items-center gap-1.5 mb-1">
                 <span class="text-[9px] font-black text-orange-600 uppercase tracking-wider bg-orange-50 px-2 py-0.5 rounded-md">🏢 ${escapeHtmlText(d.client || '-')}</span>
                 ${histCount > 0 ? `<span class="text-[9px] font-black text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">📜 ${histCount} Riwayat Lama</span>` : ''}
              </div>
              <h3 class="font-black text-slate-800 text-[13px] uppercase">${escapeHtmlText(d.name)}</h3>
              <p class="text-[10px] text-slate-500 font-bold mt-0.5">User ID/Kartu: ${escapeHtmlText(d.user_id_card || d.nik)} | Debitur ID: ${escapeHtmlText(d.debitur_id_label || '-')} | Kec. ${escapeHtmlText(d.kecamatan || '-')}${d.outstanding_amount !== null && d.outstanding_amount !== undefined ? ' | OS: ' + formatRupiahDisplay(d.outstanding_amount) : ''}</p>
              ${buildStartEndStripHtml(d.debitur || d.contact_info)}
              ${buildDiskonBadgeHtml(d)}
           </div>
           <div class="flex flex-wrap items-center gap-2 shrink-0">
              <button type="button" onclick="openDiskonModal('${escapeAttr(d.id)}')" class="text-[9px] bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-black px-2.5 py-1.5 rounded-lg border border-emerald-200 uppercase">🏷️ Diskon</button>
              <button type="button" onclick="openHistoryDebitur('${escapeAttr(d.id)}')" class="text-[9px] bg-blue-50 hover:bg-blue-100 text-blue-700 font-black px-2.5 py-1.5 rounded-lg border border-blue-200 uppercase">📜 History${histCount > 0 ? ` (${histCount})` : ''}</button>
              <span class="text-[9px] bg-slate-100 text-slate-500 font-bold px-2.5 py-1.5 rounded-lg border border-slate-200">Menunggu Kolektor</span>
           </div>
        </div>`;
    }).join('');

    const paginationHtml = `
        <div class="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between gap-3 mt-3">
            <button onclick="prevAntreanPage()" ${antreanCurrentPage === 1 ? 'disabled' : ''} class="px-4 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider border border-slate-200 bg-slate-50 text-slate-700 hover:bg-orange-50 hover:text-[#E65C00] hover:border-orange-200 disabled:opacity-40 disabled:pointer-events-none transition-all">
                ⬅️ Prev 15
            </button>
            <div class="text-center">
                <span class="text-[11px] font-black text-[#0B1B3D] block">Halaman ${antreanCurrentPage} dari ${maxPage}</span>
                <span class="text-[9px] font-bold text-slate-400">Menampilkan ${startIdx + 1}–${Math.min(startIdx + antreanPerPage, totalItems)} dari ${totalItems} antrean</span>
            </div>
            <button onclick="nextAntreanPage()" ${antreanCurrentPage === maxPage ? 'disabled' : ''} class="px-4 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider border border-slate-200 bg-slate-50 text-slate-700 hover:bg-orange-50 hover:text-[#E65C00] hover:border-orange-200 disabled:opacity-40 disabled:pointer-events-none transition-all">
                Next 15 ➡️
            </button>
        </div>
    `;

    listContainer.innerHTML = cardsHtml + paginationHtml;
}


// =========================================
// TAB 2: PENUGASAN KOLEKTOR (15 PER HALAMAN)
// =========================================
function populateAssignDropdowns() {
    const uniqueClients = [...new Set(unassignedDebitur.map(d => d.client))].filter(Boolean); 
    const filterTab = document.getElementById('filter_assign_client');
    if(filterTab) { 
        filterTab.innerHTML = `<option value="ALL">Semua Klien</option>`; 
        uniqueClients.forEach(c => filterTab.innerHTML += `<option value="${c}">${c}</option>`); 
    }
}

window.runAssignFilter = function() {
  const client = document.getElementById('filter_assign_client').value; 
  const kec = document.getElementById('filter_assign_kecamatan').value.toLowerCase(); 
  const kel = document.getElementById('filter_assign_kelurahan').value.toLowerCase(); 
  const pos = document.getElementById('filter_assign_kodepos').value.toLowerCase();
  
  assignFilteredData = unassignedDebitur.filter(d => {
    const cekLokasi = (key) => (d[key] || '').toLowerCase(); 
    return (client === 'ALL' || d.client === client) && 
           (!kec || cekLokasi('kecamatan').includes(kec)) && 
           (!kel || cekLokasi('kelurahan').includes(kel)) && 
           (!pos || cekLokasi('kodepos').includes(pos));
  });

  assignCurrentPage = 1;
  renderAssignList();
}

window.prevAssignPage = function() {
    if (assignCurrentPage > 1) {
        assignCurrentPage--;
        renderAssignList();
    }
}

window.nextAssignPage = function() {
    const maxPage = Math.ceil(assignFilteredData.length / assignPerPage);
    if (assignCurrentPage < maxPage) {
        assignCurrentPage++;
        renderAssignList();
    }
}

window.updateSelectedCount = function() { 
    const badge = document.getElementById('assign-selected-count');
    if (badge) badge.innerText = `${selectedAssignSet.size} Dipilih`; 
}

window.toggleSingleAssign = function(checkbox) {
    if (checkbox.checked) {
        selectedAssignSet.add(checkbox.value);
    } else {
        selectedAssignSet.delete(checkbox.value);
    }
    
    const pageCheckboxes = Array.from(document.querySelectorAll('.assign-checkbox'));
    const selectAllEl = document.getElementById('assign-select-all-page');
    if (selectAllEl) {
        selectAllEl.checked = pageCheckboxes.length > 0 && pageCheckboxes.every(cb => cb.checked);
    }
    updateSelectedCount();
}

window.toggleAllAssign = function(sourceCheckbox) { 
    document.querySelectorAll('.assign-checkbox').forEach(cb => {
        cb.checked = sourceCheckbox.checked;
        if (sourceCheckbox.checked) {
            selectedAssignSet.add(cb.value);
        } else {
            selectedAssignSet.delete(cb.value);
        }
    }); 
    updateSelectedCount(); 
}

window.clearAllAssignSelection = function() {
    selectedAssignSet.clear();
    renderAssignList();
}

function renderAssignList() {
  const container = document.getElementById('assign-debitur-list');
  const totalItems = assignFilteredData.length;

  if (totalItems === 0) { 
      container.innerHTML = `<p class="col-span-full text-sm text-slate-500 py-4 text-center bg-white rounded-2xl border border-slate-200">Tidak ada debitur *menganggur* di area ini.</p>`; 
      updateSelectedCount();
      return; 
  }

  const maxPage = Math.ceil(totalItems / assignPerPage);
  if (assignCurrentPage > maxPage) assignCurrentPage = maxPage;
  if (assignCurrentPage < 1) assignCurrentPage = 1;

  const startIdx = (assignCurrentPage - 1) * assignPerPage;
  const paginatedData = assignFilteredData.slice(startIdx, startIdx + assignPerPage);

  const allPageChecked = paginatedData.length > 0 && paginatedData.every(d => selectedAssignSet.has(`${d.id}|${d.sumber_tabel}`));
  
  const headerBar = `
    <div class="col-span-full bg-blue-50 px-4 py-3 rounded-xl border border-blue-200 flex flex-wrap justify-between items-center gap-2 mb-1">
        <label class="flex gap-3 items-center cursor-pointer">
            <input type="checkbox" id="assign-select-all-page" ${allPageChecked ? 'checked' : ''} onclick="toggleAllAssign(this)" class="w-5 h-5 cursor-pointer accent-blue-600 rounded">
            <span class="text-xs font-black text-blue-900 uppercase tracking-wide">Pilih Semua di Halaman Ini (${paginatedData.length} dari ${totalItems} Debitur)</span>
        </label>
        ${selectedAssignSet.size > 0 ? `<button type="button" onclick="clearAllAssignSelection()" class="text-[10px] font-black text-red-600 bg-white border border-red-200 px-2.5 py-1 rounded-lg uppercase hover:bg-red-50 transition-colors">Reset (${selectedAssignSet.size})</button>` : ''}
    </div>
  `;

  const cardsHtml = paginatedData.map(d => {
    const itemVal = `${d.id}|${d.sumber_tabel}`;
    const isChecked = selectedAssignSet.has(itemVal) ? 'checked' : '';
    const fullAlamat = [d.alamat_lengkap, d.kelurahan, d.kecamatan].filter(Boolean).join(' | ');
    return `
      <label class="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex items-start gap-4 cursor-pointer hover:border-blue-400 transition-colors">
        <input type="checkbox" value="${itemVal}" ${isChecked} onchange="toggleSingleAssign(this)" class="assign-checkbox w-5 h-5 accent-blue-600 rounded mt-1 shadow-sm">
        <div class="flex-1 overflow-hidden">
          <div class="flex items-center gap-2 mb-1">
            <span class="text-[9px] font-black text-orange-600 uppercase tracking-wider bg-orange-50 px-2 py-0.5 rounded-md">🏢 ${d.client}</span>
            <span class="text-slate-500 text-[9px] font-bold truncate">Kartu: ${escapeHtmlText(d.user_id_card || d.nik)}${d.debitur_id_label && d.debitur_id_label !== '-' ? ' | ID: ' + escapeHtmlText(d.debitur_id_label) : ''}</span>
          </div>
          <h3 class="font-black text-[#0B1B3D] text-[13px] uppercase leading-tight truncate">${escapeHtmlText(d.name)}</h3>
          ${d.outstanding_amount !== null && d.outstanding_amount !== undefined ? `<p class="text-[10px] text-red-600 font-black mt-0.5">OS: ${formatRupiahDisplay(d.outstanding_amount)}</p>` : ''}
          ${buildStartEndStripHtml(d.debitur || d.contact_info)}
          ${buildDiskonBadgeHtml(d)}
          <p class="text-[10px] text-slate-500 font-medium mt-1 truncate">📍 ${fullAlamat || '-'}</p>
        </div>
      </label>
    `;
  }).join('');

  const paginationBar = `
    <div class="col-span-full bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between gap-3 mt-2">
        <button type="button" onclick="prevAssignPage()" ${assignCurrentPage === 1 ? 'disabled' : ''} class="px-4 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider border border-slate-200 bg-slate-50 text-slate-700 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200 disabled:opacity-40 disabled:pointer-events-none transition-all">
            ⬅️ Prev 15
        </button>
        <div class="text-center">
            <span class="text-[11px] font-black text-[#0B1B3D] block">Halaman ${assignCurrentPage} dari ${maxPage}</span>
            <span class="text-[9px] font-bold text-slate-400">Menampilkan ${startIdx + 1}–${Math.min(startIdx + assignPerPage, totalItems)} dari ${totalItems} debitur</span>
        </div>
        <button type="button" onclick="nextAssignPage()" ${assignCurrentPage === maxPage ? 'disabled' : ''} class="px-4 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider border border-slate-200 bg-slate-50 text-slate-700 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200 disabled:opacity-40 disabled:pointer-events-none transition-all">
            Next 15 ➡️
        </button>
    </div>
  `;

  container.innerHTML = headerBar + cardsHtml + paginationBar;
  updateSelectedCount(); 
}

window.submitPenugasan = async function() {
  const selectedKolektor = document.getElementById('select_kolektor').value; 
  if(!selectedKolektor) { alert("❌ Pilih nama kolektornya dulu bray!"); return; } 
  if(selectedAssignSet.size === 0) { alert("❌ Belum ada debitur yang dicentang!"); return; }
  
  const payload = Array.from(selectedAssignSet).map(val => { 
      const [debitur_id, sumber_tabel] = val.split('|'); 
      return { collector_id: selectedKolektor, debitur_id: debitur_id, sumber_tabel: sumber_tabel, status: 'Ditugaskan' }; 
  });
  
  try { 
      const chunkSize = 500;
      for (let i = 0; i < payload.length; i += chunkSize) {
          const chunk = payload.slice(i, i + chunkSize);
          const { error } = await supabase.from('penugasan_kolektor').insert(chunk); 
          if (error) throw error; 
      }
      alert(`🚀 MANTAP! ${payload.length} Debitur berhasil ditugaskan.`); 
      selectedAssignSet.clear();
      await fetchAllData(); 
  } catch (err) { 
      alert("❌ Gagal menugaskan kolektor: " + err.message); 
  }
}


// =========================================
// TAB 3: MONITORING, HISTORY, KELOLA PENUGASAN & DISKON
// =========================================
function populateMonitorDropdowns() {
    const sel = document.getElementById('filter_mon_kolektor');
    if (sel) {
        const prev = sel.value || 'ALL';
        sel.innerHTML = '<option value="ALL">Semua Kolektor</option>';
        globalCollectors.forEach(c => { sel.innerHTML += `<option value="${escapeAttr(c.id)}">${escapeHtmlText(c.name)}</option>`; });
        if (prev === 'ALL' || globalCollectors.some(c => String(c.id) === String(prev))) sel.value = prev;
    }
}

window.setMonitorViewMode = function(mode) {
    monViewMode = mode;
    const btnAktif = document.getElementById('btnMonModeAktif');
    const btnHist = document.getElementById('btnMonModeHistory');
    const selKat = document.getElementById('filter_mon_kategori');
    const selStat = document.getElementById('filter_mon_status');
    const selAksi = document.getElementById('filter_mon_aksi');

    if (mode === 'history') {
        btnAktif?.classList.remove('bg-[#0B1B3D]', 'text-white');
        btnAktif?.classList.add('bg-slate-100', 'text-slate-600');
        btnHist?.classList.add('bg-[#0B1B3D]', 'text-white');
        btnHist?.classList.remove('bg-slate-100', 'text-slate-600');
        selKat?.classList.add('hidden');
        selStat?.classList.add('hidden');
        selAksi?.classList.remove('hidden');
    } else {
        btnHist?.classList.remove('bg-[#0B1B3D]', 'text-white');
        btnHist?.classList.add('bg-slate-100', 'text-slate-600');
        btnAktif?.classList.add('bg-[#0B1B3D]', 'text-white');
        btnAktif?.classList.remove('bg-slate-100', 'text-slate-600');
        selKat?.classList.remove('hidden');
        selStat?.classList.remove('hidden');
        selAksi?.classList.add('hidden');
    }
    monCurrentPage = 1;
    histCurrentPage = 1;
    runMonitorFilter();
};

window.prevMonitorPage = function() {
    if (monViewMode === 'history') {
        if (histCurrentPage > 1) { histCurrentPage--; renderGlobalHistoryList(); }
    } else {
        if (monCurrentPage > 1) { monCurrentPage--; renderMonitoringList(); }
    }
};

window.nextMonitorPage = function() {
    if (monViewMode === 'history') {
        const maxPage = Math.ceil(histFilteredData.length / histPerPage);
        if (histCurrentPage < maxPage) { histCurrentPage++; renderGlobalHistoryList(); }
    } else {
        const maxPage = Math.ceil(monFilteredData.length / monPerPage);
        if (monCurrentPage < maxPage) { monCurrentPage++; renderMonitoringList(); }
    }
};

window.runMonitorFilter = function() {
    const search = (document.getElementById('filter_mon_search')?.value || '').trim().toLowerCase();
    const kolId = document.getElementById('filter_mon_kolektor')?.value || 'ALL';

    if (monViewMode === 'history') {
        const aksi = document.getElementById('filter_mon_aksi')?.value || 'ALL';
        histFilteredData = globalHistory.filter(h => {
            const matchKol = (kolId === 'ALL' || String(h.collector_id || '') === String(kolId));
            const matchAksi = (aksi === 'ALL' || String(h.aksi || '') === aksi);
            const dbt = debiturById.get(String(h.debitur_id));
            const hay = `${h.debitur_nama || ''} ${h.client || ''} ${h.collector_name || ''} ${h.catatan || ''} ${h.status_hasil || ''} ${dbt ? `${dbt.user_id_card} ${dbt.debitur_id_label}` : ''}`.toLowerCase();
            return matchKol && matchAksi && (!search || hay.includes(search));
        });
        histCurrentPage = 1;
        renderGlobalHistoryList();
        return;
    }

    const kat = document.getElementById('filter_mon_kategori')?.value || 'ALL';
    const stat = document.getElementById('filter_mon_status')?.value || 'ALL';

    monFilteredData = globalPenugasan.filter(p => {
        const matchKol = (kolId === 'ALL' || String(p.collector_id) === String(kolId));
        const pStatus = String(p.status || 'Ditugaskan');
        const pKat = String(p.kategori_penugasan || '').toLowerCase();

        let matchKat = true;
        if (kat === 'Baru') matchKat = isTaskNewThisMonth(p);
        else if (kat === 'Perpanjang') matchKat = (pKat === 'perpanjang');
        else if (kat === 'Sudah Cicil') matchKat = (pKat === 'sudah cicil' || pStatus.toLowerCase().includes('sebagian') || pStatus.toLowerCase().includes('cicil'));

        let matchStat = true;
        if (stat !== 'ALL') {
            if (stat === 'Gagal') matchStat = pStatus.includes('Kosong') || pStatus.includes('Menolak') || pStatus.includes('Palsu');
            else if (stat === 'Sebagian') matchStat = pStatus.includes('Sebagian') || pStatus.includes('Cicil') || pKat === 'sudah cicil';
            else matchStat = pStatus.includes(stat);
        }

        const dbt = debiturById.get(String(p.debitur_id));
        const hay = dbt ? `${dbt.name} ${dbt.client} ${dbt.user_id_card} ${dbt.debitur_id_label} ${dbt.nik}`.toLowerCase() : '';
        const matchSearch = !search || hay.includes(search);

        return matchKol && matchKat && matchStat && matchSearch;
    }).sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    monCurrentPage = 1;
    renderMonitoringList();
};

function getStatusBadge(status) {
    if (!status || status === 'Ditugaskan') return `<span class="text-[9px] font-black text-slate-500 bg-slate-100 px-2 py-0.5 rounded uppercase tracking-widest border border-slate-200 shadow-sm">⏳ Menunggu</span>`;
    if (status.includes('Janji')) return `<span class="text-[9px] font-black text-orange-600 bg-orange-50 px-2 py-0.5 rounded uppercase tracking-widest border border-orange-200 shadow-sm">📅 Janji Bayar</span>`;
    if (status.includes('Sebagian') || status.includes('Cicil')) return `<span class="text-[9px] font-black text-blue-600 bg-blue-50 px-2 py-0.5 rounded uppercase tracking-widest border border-blue-200 shadow-sm">💸 Cicil</span>`;
    if (status.includes('Lunas')) return `<span class="text-[9px] font-black text-green-600 bg-green-50 px-2 py-0.5 rounded uppercase tracking-widest border border-green-200 shadow-sm">✅ LUNAS</span>`;
    return `<span class="text-[9px] font-black text-red-600 bg-red-50 px-2 py-0.5 rounded uppercase tracking-widest border border-red-200 shadow-sm">❌ Invalid</span>`;
}

function renderMonitoringList() {
    const container = document.getElementById('monitoring-list');
    const pagEl = document.getElementById('monitoring-pagination');
    const total = monFilteredData.length;

    if (total === 0) {
        container.innerHTML = `<p class="col-span-full text-sm text-slate-500 py-6 text-center bg-white rounded-2xl border border-slate-200">Tidak ada data penugasan sesuai filter.</p>`;
        pagEl?.classList.add('hidden');
        return;
    }

    const maxPage = Math.ceil(total / monPerPage);
    if (monCurrentPage > maxPage) monCurrentPage = maxPage;
    const startIdx = (monCurrentPage - 1) * monPerPage;
    const pageData = monFilteredData.slice(startIdx, startIdx + monPerPage);

    if (pagEl) {
        pagEl.classList.remove('hidden');
        document.getElementById('mon-page-info').innerText = `Halaman ${monCurrentPage} / ${maxPage} (${total} data)`;
        document.getElementById('btn-mon-prev').disabled = monCurrentPage <= 1;
        document.getElementById('btn-mon-next').disabled = monCurrentPage >= maxPage;
    }

    container.innerHTML = pageData.map(task => {
        const dbt = debiturById.get(String(task.debitur_id)) || { name: 'Data Dihapus', client: '-', debitur: {} };
        const col = collectorById.get(String(task.collector_id)) || { name: 'Kolektor Dihapus' };
        const histCount = (historyByDebiturId.get(String(task.debitur_id)) || []).length;

        const nominalFormatted = task.nominal_bayar
            ? new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(task.nominal_bayar)
            : '-';

        return `<div class="bg-white p-4 rounded-xl border border-slate-200 shadow-[0_2px_15px_-4px_rgba(0,0,0,0.05)] flex flex-col h-full hover:border-blue-300 transition-colors">
            <div class="flex flex-wrap justify-between items-start gap-1.5 mb-2.5">
                <span class="text-[9px] font-black text-slate-600 bg-slate-100 px-2 py-0.5 rounded uppercase tracking-widest border border-slate-200">👤 ${escapeHtmlText(col.name)}</span>
                <div class="flex flex-wrap gap-1 justify-end">${getKategoriBadgeHtml(task)}${getStatusBadge(task.status)}</div>
            </div>
            <h3 class="font-black text-[#0B1B3D] text-[13px] uppercase leading-tight mb-0.5 truncate">${escapeHtmlText(dbt.name)}</h3>
            <p class="text-[10px] text-slate-400 font-bold mb-1">🏢 ${escapeHtmlText(dbt.client || '-')}${dbt.user_id_card && dbt.user_id_card !== '-' ? ` | ${escapeHtmlText(dbt.user_id_card)}` : ''}</p>
            ${buildStartEndStripHtml(dbt.debitur || dbt.contact_info, task.tenggat_waktu)}
            ${buildDiskonBadgeHtml(dbt)}
            ${task.catatan_admin ? `<p class="mt-2 bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-2.5 py-1.5 text-[10px] font-semibold">📌 Admin: ${escapeHtmlText(task.catatan_admin)}</p>` : ''}
            <p class="text-[11px] font-black text-blue-600 mt-2 mb-3">💰 Nominal: ${nominalFormatted}</p>
            <div class="mt-auto grid grid-cols-2 gap-2">
                <button type="button" onclick="openLaporanByTaskId('${escapeAttr(task.id)}')" class="bg-slate-50 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 text-[10px] font-black py-2 rounded-xl uppercase">👁️ Laporan</button>
                <button type="button" onclick="openKelolaPenugasan('${escapeAttr(task.id)}')" class="bg-[#0B1B3D] hover:bg-slate-800 text-white text-[10px] font-black py-2 rounded-xl uppercase">⚙️ Update / Tarik</button>
                <button type="button" onclick="openHistoryDebitur('${escapeAttr(task.debitur_id)}')" class="bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[10px] font-black py-2 rounded-xl uppercase">📜 History${histCount > 0 ? ` (${histCount})` : ''}</button>
                <button type="button" onclick="openDiskonModal('${escapeAttr(task.debitur_id)}')" class="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-black py-2 rounded-xl uppercase">🏷️ Diskon</button>
            </div>
        </div>`;
    }).join('');
}

function renderGlobalHistoryList() {
    const container = document.getElementById('monitoring-list');
    const pagEl = document.getElementById('monitoring-pagination');

    if (!historyTableReady) {
        container.innerHTML = `<div class="col-span-full bg-amber-50 border border-amber-200 p-6 rounded-2xl text-center text-xs font-bold text-amber-800">⚠️ Tabel <b>penugasan_history</b> belum dibuat di Supabase. Jalankan SQL migrasi terlebih dahulu.</div>`;
        pagEl?.classList.add('hidden');
        return;
    }

    const total = histFilteredData.length;
    if (total === 0) {
        container.innerHTML = `<p class="col-span-full text-sm text-slate-500 py-6 text-center bg-white rounded-2xl border border-slate-200">Belum ada history pengerjaan atau perubahan penugasan.</p>`;
        pagEl?.classList.add('hidden');
        return;
    }

    const maxPage = Math.ceil(total / histPerPage);
    if (histCurrentPage > maxPage) histCurrentPage = maxPage;
    const startIdx = (histCurrentPage - 1) * histPerPage;
    const pageData = histFilteredData.slice(startIdx, startIdx + histPerPage);

    if (pagEl) {
        pagEl.classList.remove('hidden');
        document.getElementById('mon-page-info').innerText = `History Halaman ${histCurrentPage} / ${maxPage} (${total} log)`;
        document.getElementById('btn-mon-prev').disabled = histCurrentPage <= 1;
        document.getElementById('btn-mon-next').disabled = histCurrentPage >= maxPage;
    }

    container.innerHTML = pageData.map(h => {
        const badgeCls = h.aksi === 'Tarik Data'
            ? 'bg-red-50 text-red-700 border-red-200'
            : h.aksi === 'Perpanjang'
            ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
            : h.aksi === 'Sudah Cicil'
            ? 'bg-blue-50 text-blue-700 border-blue-200'
            : h.aksi === 'Pindah Kolektor'
            ? 'bg-purple-50 text-purple-700 border-purple-200'
            : 'bg-emerald-50 text-emerald-700 border-emerald-200';
        const nomTxt = h.nominal_bayar ? formatRupiahDisplay(h.nominal_bayar) : '';
        return `<div class="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-col gap-2">
            <div class="flex flex-wrap justify-between items-center gap-1.5">
                <span class="text-[9px] font-black px-2 py-0.5 rounded border uppercase ${badgeCls}">${escapeHtmlText(h.aksi)}</span>
                <span class="text-[9px] font-bold text-slate-400">${escapeHtmlText(formatDateTimeIndo(h.created_at))}</span>
            </div>
            <div>
                <h4 class="text-[12px] font-black text-[#0B1B3D] uppercase truncate">${escapeHtmlText(h.debitur_nama || 'Debitur')}</h4>
                <p class="text-[10px] font-bold text-slate-500">🏢 ${escapeHtmlText(h.client || '-')} | 👤 Kolektor: ${escapeHtmlText(h.collector_name || '-')}</p>
            </div>
            <p class="text-[10px] font-bold text-slate-600">Oleh: <span class="uppercase">${escapeHtmlText(h.aktor_role)}</span> (${escapeHtmlText(h.aktor_name || '-')})${h.status_hasil ? ` • Status: ${escapeHtmlText(h.status_hasil)}` : ''}${nomTxt ? ` • ${nomTxt}` : ''}</p>
            ${h.tenggat_baru ? `<p class="text-[10px] font-bold text-indigo-700">🔄 Perpanjang s/d: ${escapeHtmlText(formatDateIndoShort(h.tenggat_baru))}</p>` : ''}
            ${h.catatan ? `<p class="text-[11px] font-semibold text-slate-700 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-1.5 italic">"${escapeHtmlText(h.catatan)}"</p>` : ''}
            <div class="flex gap-2 mt-auto pt-1">
                ${h.foto_url ? `<button type="button" onclick="openFotoPreview('${escapeAttr(h.foto_url)}', '${escapeAttr(h.debitur_nama || 'Bukti Kunjungan')}')" class="text-[10px] font-black bg-slate-100 hover:bg-slate-200 text-slate-700 px-3 py-1.5 rounded-lg uppercase">🖼️ Lihat Foto</button>` : ''}
                <button type="button" onclick="openHistoryDebitur('${escapeAttr(h.debitur_id)}')" class="text-[10px] font-black bg-blue-50 hover:bg-blue-100 text-blue-700 px-3 py-1.5 rounded-lg uppercase border border-blue-200">📜 Timeline Debitur</button>
            </div>
        </div>`;
    }).join('');
}

window.openLaporanByTaskId = function(taskId) {
    const task = globalPenugasan.find(p => String(p.id) === String(taskId));
    if (!task) return;
    const dbt = debiturById.get(String(task.debitur_id)) || { name: 'Data Dihapus' };
    const col = collectorById.get(String(task.collector_id)) || { name: 'Kolektor Dihapus' };
    openLaporan(dbt.name, col.name, task.status || 'Ditugaskan', task.catatan_lapangan || '-', task.tanggal_janji_bayar || '-', task.foto_url || '');
};

window.openLaporan = function(namaDb, namaKol, status, catatan, tgl, img) {
    document.getElementById('lap_debitur_name').innerText = namaDb;
    document.getElementById('lap_kol_name').innerText = namaKol;
    document.getElementById('lap_status').innerText = status;
    document.getElementById('lap_catatan').innerText = catatan;

    if(tgl !== '-' && tgl) {
        document.getElementById('lap_tgl_wrap').classList.remove('hidden');
        document.getElementById('lap_tgl_janji').innerText = tgl;
    } else {
        document.getElementById('lap_tgl_wrap').classList.add('hidden');
    }

    const imgEl = document.getElementById('lap_foto');
    const txtNoImg = document.getElementById('lap_no_foto');
    if(img) {
        imgEl.src = img; imgEl.style.display = 'block'; txtNoImg.classList.add('hidden');
    } else {
        imgEl.style.display = 'none'; txtNoImg.classList.remove('hidden');
    }

    document.getElementById('modal-laporan').classList.remove('hidden');
    document.getElementById('modal-laporan').classList.add('flex');
};

window.closeLaporan = function() {
    document.getElementById('modal-laporan').classList.add('hidden');
    document.getElementById('modal-laporan').classList.remove('flex');
};

// --- MODAL LUNAS DISKON ---
window.openDiskonModal = function(debiturId) {
    const dbt = debiturById.get(String(debiturId));
    if (!dbt) { alert('Data debitur tidak ditemukan.'); return; }
    document.getElementById('diskon_debitur_id').value = dbt.id;
    document.getElementById('diskon_debitur_nama').innerText = dbt.name;
    const osTxt = (dbt.outstanding_amount !== null && dbt.outstanding_amount !== undefined) ? ` | OS: ${formatRupiahDisplay(dbt.outstanding_amount)}` : '';
    document.getElementById('diskon_debitur_meta').innerText = `🏢 ${dbt.client || '-'}${osTxt}`;

    const nomVal = dbt.lunas_diskon_nominal ? new Intl.NumberFormat('id-ID').format(Math.round(Number(dbt.lunas_diskon_nominal))) : '';
    document.getElementById('diskon_nominal').value = nomVal;
    document.getElementById('diskon_keterangan').value = dbt.lunas_diskon_keterangan || '';

    const btnClear = document.getElementById('btnClearDiskon');
    if (hasLunasDiskon(dbt)) btnClear.classList.remove('hidden');
    else btnClear.classList.add('hidden');

    const modal = document.getElementById('modal-lunas-diskon');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
};

window.closeDiskonModal = function() {
    const modal = document.getElementById('modal-lunas-diskon');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
};

document.getElementById('formLunasDiskon')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btnSaveDiskon');
    const debiturId = document.getElementById('diskon_debitur_id').value;
    const nomRaw = document.getElementById('diskon_nominal').value.replace(/\D/g, '');
    const nomVal = nomRaw ? parseInt(nomRaw, 10) : null;
    const ketVal = document.getElementById('diskon_keterangan').value.trim() || null;

    if (!nomVal && !ketVal) {
        alert('Isi nominal diskon atau keterangan penawaran terlebih dahulu.');
        return;
    }
    btn.disabled = true;
    btn.innerText = 'Menyimpan...';
    try {
        const { error } = await supabase
            .from('excel_debitur')
            .update({
                lunas_diskon_nominal: nomVal,
                lunas_diskon_keterangan: ketVal,
                lunas_diskon_updated_at: new Date().toISOString()
            })
            .eq('id', debiturId);
        if (error) throw error;
        alert('✅ Keterangan lunas diskon tersimpan dan langsung tampil ke kolektor.');
        closeDiskonModal();
        await fetchAllData();
    } catch (err) {
        alert('❌ Gagal menyimpan lunas diskon: ' + err.message + '\nPastikan SQL migrasi sudah dijalankan.');
    } finally {
        btn.disabled = false;
        btn.innerText = '💾 Simpan Penawaran Diskon';
    }
});

window.hapusDiskonModal = async function() {
    const debiturId = document.getElementById('diskon_debitur_id').value;
    if (!confirm('Hapus keterangan lunas diskon dari debitur ini?')) return;
    try {
        const { error } = await supabase
            .from('excel_debitur')
            .update({
                lunas_diskon_nominal: null,
                lunas_diskon_keterangan: null,
                lunas_diskon_updated_at: null
            })
            .eq('id', debiturId);
        if (error) throw error;
        alert('✅ Keterangan lunas diskon dihapus.');
        closeDiskonModal();
        await fetchAllData();
    } catch (err) {
        alert('❌ Gagal menghapus diskon: ' + err.message);
    }
};

// --- MODAL KELOLA PENUGASAN (PERPANJANG / SUDAH CICIL / PINDAH FC / TARIK DATA) ---
window.toggleKelolaFields = function() {
    const aksi = document.getElementById('kp_aksi').value;
    document.getElementById('kp_wrap_tenggat').classList.toggle('hidden', aksi !== 'Perpanjang');
    document.getElementById('kp_wrap_nominal').classList.toggle('hidden', aksi !== 'Sudah Cicil');
    document.getElementById('kp_wrap_kolektor').classList.toggle('hidden', aksi !== 'Pindah Kolektor');
    document.getElementById('kp_wrap_reset').classList.toggle('hidden', !(aksi === 'Perpanjang' || aksi === 'Pindah Kolektor'));
    document.getElementById('kp_wrap_tarik_warn').classList.toggle('hidden', aksi !== 'Tarik Data');
};

window.openKelolaPenugasan = function(taskId) {
    const task = globalPenugasan.find(p => String(p.id) === String(taskId));
    if (!task) return;
    const dbt = debiturById.get(String(task.debitur_id)) || { name: 'Data Dihapus', client: '-' };
    const col = collectorById.get(String(task.collector_id)) || { name: 'Kolektor Dihapus' };

    document.getElementById('kp_penugasan_id').value = task.id;
    document.getElementById('kp_debitur_id').value = task.debitur_id;
    document.getElementById('kp_debitur_nama').innerText = dbt.name;
    document.getElementById('kp_debitur_meta').innerText = `🏢 ${dbt.client || '-'} | 👤 ${col.name} | Status: ${task.status || 'Ditugaskan'}`;

    document.getElementById('kp_aksi').value = 'Perpanjang';
    document.getElementById('kp_tenggat_baru').value = task.tenggat_waktu ? String(task.tenggat_waktu).slice(0, 10) : '';
    document.getElementById('kp_update_end').checked = false;
    document.getElementById('kp_nominal_cicil').value = task.nominal_bayar ? new Intl.NumberFormat('id-ID').format(Math.round(Number(task.nominal_bayar))) : '';
    document.getElementById('kp_set_status_cicil').checked = true;
    document.getElementById('kp_reset_status').checked = true;
    document.getElementById('kp_catatan').value = task.catatan_admin || '';

    const selCol = document.getElementById('kp_kolektor_baru');
    selCol.innerHTML = '';
    globalCollectors.forEach(c => {
        if (String(c.id) !== String(task.collector_id)) {
            selCol.innerHTML += `<option value="${escapeAttr(c.id)}">${escapeHtmlText(c.name)}</option>`;
        }
    });

    toggleKelolaFields();
    const modal = document.getElementById('modal-kelola-penugasan');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
};

window.closeKelolaPenugasan = function() {
    const modal = document.getElementById('modal-kelola-penugasan');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
};

document.getElementById('formKelolaPenugasan')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btnSubmitKelola');
    const taskId = document.getElementById('kp_penugasan_id').value;
    const task = globalPenugasan.find(p => String(p.id) === String(taskId));
    if (!task) return;

    const dbt = debiturById.get(String(task.debitur_id)) || { id: task.debitur_id, name: 'Debitur', client: '-', debitur: {} };
    const oldCol = collectorById.get(String(task.collector_id)) || { id: task.collector_id, name: 'Kolektor' };
    const aksi = document.getElementById('kp_aksi').value;
    const catatan = document.getElementById('kp_catatan').value.trim() || null;
    const adminName = localStorage.getItem('user_name') || 'Admin';

    btn.disabled = true;
    btn.innerText = 'Memproses...';

    try {
        let histPayload = {
            penugasan_id: String(task.id),
            debitur_id: String(task.debitur_id),
            debitur_nama: dbt.name,
            client: dbt.client || '-',
            collector_id: String(oldCol.id || ''),
            collector_name: oldCol.name,
            aktor_role: 'admin',
            aktor_name: adminName,
            aksi,
            status_hasil: task.status || 'Ditugaskan',
            nominal_bayar: task.nominal_bayar || null,
            tanggal_janji_bayar: task.tanggal_janji_bayar || null,
            foto_url: task.foto_url || null,
            catatan: catatan || `${aksi} oleh admin`
        };

        if (aksi === 'Perpanjang') {
            const tenggatBaru = document.getElementById('kp_tenggat_baru').value || null;
            const resetStatus = document.getElementById('kp_reset_status').checked;
            const updateEnd = document.getElementById('kp_update_end').checked;

            const upd = {
                kategori_penugasan: 'Perpanjang',
                tenggat_waktu: tenggatBaru,
                catatan_admin: catatan,
                updated_at: new Date().toISOString()
            };
            if (resetStatus) upd.status = 'Ditugaskan';

            const { error } = await supabase.from('penugasan_kolektor').update(upd).eq('id', task.id);
            if (error) throw error;

            if (updateEnd && tenggatBaru && dbt.debitur) {
                const se = extractStartEnd(dbt.debitur);
                const newDeb = { ...dbt.debitur };
                newDeb[se.endKey || 'END'] = formatDateIndoShort(tenggatBaru);
                const { error: eEnd } = await supabase.from('excel_debitur').update({ debitur: newDeb }).eq('id', dbt.id);
                if (eEnd) throw eEnd;
            }
            histPayload.tenggat_baru = tenggatBaru;
            histPayload.status_hasil = resetStatus ? 'Ditugaskan (Perpanjang)' : (task.status || 'Ditugaskan');

        } else if (aksi === 'Sudah Cicil') {
            const nomRaw = document.getElementById('kp_nominal_cicil').value.replace(/\D/g, '');
            const nomVal = nomRaw ? parseInt(nomRaw, 10) : (task.nominal_bayar || null);
            const setStatus = document.getElementById('kp_set_status_cicil').checked;

            const upd = {
                kategori_penugasan: 'Sudah Cicil',
                nominal_bayar: nomVal,
                catatan_admin: catatan,
                updated_at: new Date().toISOString()
            };
            if (setStatus) upd.status = 'Bayar Sebagian';

            const { error } = await supabase.from('penugasan_kolektor').update(upd).eq('id', task.id);
            if (error) throw error;
            histPayload.nominal_bayar = nomVal;
            histPayload.status_hasil = setStatus ? 'Bayar Sebagian' : (task.status || 'Sudah Cicil');

        } else if (aksi === 'Pindah Kolektor') {
            const newColId = document.getElementById('kp_kolektor_baru').value;
            if (!newColId) throw new Error('Tidak ada kolektor lain yang dipilih.');
            const newCol = collectorById.get(String(newColId));
            const newKat = document.getElementById('kp_kategori_baru').value;
            const resetStatus = document.getElementById('kp_reset_status').checked;

            const upd = {
                collector_id: newColId,
                kategori_penugasan: newKat,
                catatan_admin: catatan,
                updated_at: new Date().toISOString()
            };
            if (resetStatus) upd.status = 'Ditugaskan';

            const { error } = await supabase.from('penugasan_kolektor').update(upd).eq('id', task.id);
            if (error) throw error;
            histPayload.collector_id = String(newColId);
            histPayload.collector_name = `${oldCol.name} ➔ ${newCol ? newCol.name : newColId}`;
            histPayload.status_hasil = resetStatus ? 'Ditugaskan' : (task.status || 'Ditugaskan');

        } else if (aksi === 'Tarik Data') {
            if (!confirm(`Tarik data "${dbt.name}" dari kolektor "${oldCol.name}" ke Antrean?\nRiwayat kerja kolektor tetap tersimpan.`)) {
                btn.disabled = false;
                btn.innerText = '✅ Terapkan Perubahan';
                return;
            }
            const { error: hErr } = await supabase.from('penugasan_history').insert([histPayload]);
            if (hErr) console.warn('History gagal disimpan:', hErr.message);

            const { error: delErr } = await supabase.from('penugasan_kolektor').delete().eq('id', task.id);
            if (delErr) throw delErr;

            alert(`✅ Data "${dbt.name}" berhasil ditarik dari ${oldCol.name} dan masuk kembali ke Antrean.`);
            closeKelolaPenugasan();
            await fetchAllData();
            return;
        }

        const { error: hErr } = await supabase.from('penugasan_history').insert([histPayload]);
        if (hErr) console.warn('History gagal disimpan:', hErr.message);

        alert(`✅ Penugasan "${dbt.name}" berhasil diperbarui (${aksi}).`);
        closeKelolaPenugasan();
        await fetchAllData();
    } catch (err) {
        alert('❌ Gagal memperbarui penugasan: ' + err.message + '\nPastikan SQL migrasi sudah dijalankan.');
    } finally {
        btn.disabled = false;
        btn.innerText = '✅ Terapkan Perubahan';
    }
});

// --- MODAL HISTORY DEBITUR ---
window.openHistoryDebitur = function(debiturId) {
    const dbt = debiturById.get(String(debiturId)) || { name: 'Debitur', client: '-', debitur: {} };
    const rows = historyByDebiturId.get(String(debiturId)) || [];

    document.getElementById('hist_debitur_nama').innerText = dbt.name;
    document.getElementById('hist_debitur_meta').innerText = `🏢 ${dbt.client || '-'} | Total ${rows.length} catatan`;

    const container = document.getElementById('hist_timeline_content');
    if (!historyTableReady) {
        container.innerHTML = `<div class="bg-amber-50 border border-amber-200 p-4 rounded-xl text-xs font-bold text-amber-800">⚠️ Tabel <b>penugasan_history</b> belum dibuat di Supabase.</div>`;
    } else if (rows.length === 0) {
        container.innerHTML = `<p class="text-xs font-bold text-slate-400 text-center py-6 bg-slate-50 rounded-xl border border-slate-200">Belum ada history pengerjaan atau perubahan penugasan untuk debitur ini.</p>`;
    } else {
        container.innerHTML = rows.map(h => `
            <div class="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-1.5">
                <div class="flex flex-wrap justify-between items-center gap-1">
                    <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded bg-white border border-slate-200 text-[#0B1B3D]">${escapeHtmlText(h.aksi)} • ${escapeHtmlText(h.aktor_role)}</span>
                    <span class="text-[9px] font-bold text-slate-400">${escapeHtmlText(formatDateTimeIndo(h.created_at))}</span>
                </div>
                <p class="text-[11px] font-black text-slate-700">${escapeHtmlText(h.aktor_name || '-')}${h.collector_name ? ` (Kolektor: ${escapeHtmlText(h.collector_name)})` : ''}</p>
                <p class="text-[10px] font-bold text-slate-500">Status: ${escapeHtmlText(h.status_hasil || '-')}${h.nominal_bayar ? ` • ${formatRupiahDisplay(h.nominal_bayar)}` : ''}${h.tanggal_janji_bayar ? ` • Janji: ${escapeHtmlText(h.tanggal_janji_bayar)}` : ''}${h.tenggat_baru ? ` • Perpanjang s/d: ${escapeHtmlText(formatDateIndoShort(h.tenggat_baru))}` : ''}</p>
                ${h.catatan ? `<p class="text-[11px] font-semibold text-slate-700 italic">"${escapeHtmlText(h.catatan)}"</p>` : ''}
                ${h.foto_url ? `<button type="button" onclick="openFotoPreview('${escapeAttr(h.foto_url)}', '${escapeAttr(h.aksi + ' - ' + (h.debitur_nama || ''))}')" class="text-[10px] font-black text-blue-600 hover:underline mt-1">🖼️ Lihat Bukti Foto</button>` : ''}
            </div>
        `).join('');
    }

    const modal = document.getElementById('modal-history-debitur');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
};

window.closeHistoryDebitur = function() {
    const modal = document.getElementById('modal-history-debitur');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
};

window.openFotoPreview = function(url, caption) {
    document.getElementById('foto_preview_img').src = url;
    document.getElementById('foto_preview_caption').innerText = caption || 'Bukti Foto';
    const modal = document.getElementById('modal-foto-preview');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
};

window.closeFotoPreview = function() {
    const modal = document.getElementById('modal-foto-preview');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
};

// =========================================
// TAB 6: DAILY LOG KOLEKTOR (ADMIN)
// =========================================
function populateDailyLogDropdowns() {
    const sel = document.getElementById('filter_dl_kolektor');
    if (sel) {
        const prev = sel.value || 'ALL';
        sel.innerHTML = '<option value="ALL">Semua Kolektor</option>';
        globalCollectors.forEach(c => { sel.innerHTML += `<option value="${escapeAttr(c.id)}">${escapeHtmlText(c.name)}</option>`; });
        if (prev === 'ALL' || globalCollectors.some(c => String(c.id) === String(prev))) sel.value = prev;
    }
    const tglEl = document.getElementById('filter_dl_tanggal');
    if (tglEl && !tglEl.dataset.inited) {
        tglEl.value = getLocalISODate();
        tglEl.dataset.inited = '1';
    }
}

window.resetDailyLogDate = function() {
    const tglEl = document.getElementById('filter_dl_tanggal');
    if (tglEl) tglEl.value = '';
    runDailyLogFilter();
};

window.runDailyLogFilter = function() {
    const container = document.getElementById('dailylog-admin-list');
    if (!container) return;

    if (!dailyLogsTableReady) {
        container.innerHTML = `<div class="bg-amber-50 border border-amber-200 p-6 rounded-2xl text-center text-xs font-bold text-amber-800">⚠️ Tabel <b>daily_logs</b> belum dibuat di Supabase. Jalankan SQL migrasi terlebih dahulu.</div>`;
        return;
    }

    const tglFilter = document.getElementById('filter_dl_tanggal')?.value || '';
    const kolFilter = document.getElementById('filter_dl_kolektor')?.value || 'ALL';
    const srcFilter = document.getElementById('filter_dl_sumber')?.value || 'ALL';

    const filtered = globalDailyLogs.filter(l => {
        const lDate = String(l.tanggal || '').slice(0, 10);
        const matchDate = !tglFilter || lDate === tglFilter;
        const matchKol = kolFilter === 'ALL' || String(l.collector_id) === String(kolFilter);
        const matchSrc = srcFilter === 'ALL' || String(l.sumber || 'manual') === srcFilter;
        return matchDate && matchKol && matchSrc;
    });

    const activeCols = new Set(filtered.map(l => String(l.collector_id))).size;
    const manualCnt = filtered.filter(l => (l.sumber || 'manual') === 'manual').length;
    const autoCnt = filtered.filter(l => l.sumber === 'otomatis_kunjungan').length;

    document.getElementById('dl_stat_total').innerText = filtered.length;
    document.getElementById('dl_stat_cols').innerText = activeCols;
    document.getElementById('dl_stat_manual').innerText = manualCnt;
    document.getElementById('dl_stat_auto').innerText = autoCnt;

    if (filtered.length === 0) {
        container.innerHTML = `<p class="text-sm text-slate-500 py-6 text-center bg-white rounded-2xl border border-slate-200">Tidak ada daily log sesuai filter.</p>`;
        return;
    }

    container.innerHTML = filtered.map(l => {
        const isAuto = l.sumber === 'otomatis_kunjungan';
        return `<div class="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-col gap-2">
            <div class="flex flex-wrap justify-between items-center gap-2">
                <div class="flex flex-wrap items-center gap-1.5">
                    <span class="text-[10px] font-black text-[#0B1B3D] bg-slate-100 px-2.5 py-0.5 rounded uppercase border border-slate-200">👤 ${escapeHtmlText(l.collector_name)}</span>
                    <span class="text-[9px] font-black px-2 py-0.5 rounded uppercase border ${isAuto ? 'bg-orange-50 text-[#E65C00] border-orange-200' : 'bg-blue-50 text-blue-700 border-blue-200'}">${isAuto ? '⚡ Otomatis Kunjungan' : '📝 Log Manual'}</span>
                    <span class="text-[9px] font-bold text-slate-600 bg-slate-50 px-2 py-0.5 rounded border border-slate-200">${escapeHtmlText(l.jenis_aktivitas || '-')}</span>
                </div>
                <span class="text-[10px] font-bold text-slate-400">${escapeHtmlText(l.waktu_log || formatDateTimeIndo(l.created_at))} (${escapeHtmlText(formatDateIndoShort(l.tanggal))})</span>
            </div>
            ${(l.debitur_nama || l.lokasi_area) ? `<p class="text-[10px] font-bold text-slate-500">${l.debitur_nama ? `👤 Debitur: ${escapeHtmlText(l.debitur_nama)} (${escapeHtmlText(l.client || '-')}) • ${escapeHtmlText(l.status_hasil || '-')}` : ''}${l.lokasi_area ? ` 📍 ${escapeHtmlText(l.lokasi_area)}` : ''}</p>` : ''}
            <p class="text-xs font-semibold text-slate-700 leading-relaxed bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">${escapeHtmlText(l.catatan)}</p>
            ${l.foto_url ? `<div><button type="button" onclick="openFotoPreview('${escapeAttr(l.foto_url)}', '${escapeAttr(l.collector_name + ' - ' + (l.jenis_aktivitas || 'Log'))}')" class="text-[10px] font-black bg-slate-100 hover:bg-slate-200 text-slate-700 px-3 py-1.5 rounded-lg uppercase">🖼️ Lihat Foto</button></div>` : ''}
        </div>`;
    }).join('');
};


// =========================================
// TAB 5: MASTER DATA & PEMBERSIHAN
// =========================================
function populateMasterDropdowns() {
    const uniqueClients = [...new Set(globalDebitur.map(d => d.client))].filter(Boolean);
    const filterTab = document.getElementById('filter_master_client');
    if(filterTab) {
        filterTab.innerHTML = `<option value="ALL">Semua Klien</option>`;
        uniqueClients.forEach(c => filterTab.innerHTML += `<option value="${c}">${c}</option>`);
    }
}

window.runMasterFilter = function() {
    const client = document.getElementById('filter_master_client').value;
    const search = document.getElementById('filter_master_search').value.toLowerCase();
    
    masterFilteredData = globalDebitur.filter(d => {
        const matchClient = (client === 'ALL' || d.client === client);
        const matchSearch = !search || (d.name.toLowerCase().includes(search) || String(d.nik).toLowerCase().includes(search) || String(d.user_id_card || '').toLowerCase().includes(search) || String(d.debitur_id_label || '').toLowerCase().includes(search));
        return matchClient && matchSearch;
    });
    
    masterCurrentPage = 1;
    renderMasterTab();
}

window.updateMasterSelectedCount = function() {
    document.getElementById('master-selected-count').innerText = document.querySelectorAll('.master-checkbox:checked').length;
}

window.toggleAllMaster = function(sourceCheckbox) {
    document.querySelectorAll('.master-checkbox').forEach(cb => cb.checked = sourceCheckbox.checked);
    updateMasterSelectedCount();
}

window.prevMasterPage = function() { if (masterCurrentPage > 1) { masterCurrentPage--; renderMasterTab(); } }
window.nextMasterPage = function() { if (masterCurrentPage < Math.ceil(masterFilteredData.length / itemsPerPage)) { masterCurrentPage++; renderMasterTab(); } }

function renderMasterTab() {
  const container = document.getElementById('master-debitur-list');
  const counterBadge = document.getElementById('total-master-count');
  const pagControls = document.getElementById('pagination-controls');
  const pageInfo = document.getElementById('page-info');
  const btnPrev = document.getElementById('btn-prev');
  const btnNext = document.getElementById('btn-next');
  
  const totalItems = masterFilteredData.length;
  if(counterBadge) counterBadge.innerText = totalItems;
  
  if (totalItems === 0) {
    container.innerHTML = `<p class="text-sm text-slate-500 py-4 text-center bg-white rounded-2xl border border-slate-200">Database kosong atau tidak ditemukan pencarian yang cocok.</p>`;
    pagControls.classList.add('hidden'); 
    return;
  }
  
  const maxPage = Math.ceil(totalItems / itemsPerPage);
  const startIdx = (masterCurrentPage - 1) * itemsPerPage;
  const paginatedData = masterFilteredData.slice(startIdx, startIdx + itemsPerPage);
  
  pagControls.classList.remove('hidden');
  pageInfo.innerText = `Halaman ${masterCurrentPage} dari ${maxPage}`;
  btnPrev.disabled = masterCurrentPage === 1;
  btnNext.disabled = masterCurrentPage === maxPage;
  
  let htmlResult = `<div class="bg-red-50 px-4 py-3 rounded-xl border border-red-200 flex gap-3 items-center mb-1"><input type="checkbox" onclick="toggleAllMaster(this)" class="w-5 h-5 cursor-pointer accent-red-600 rounded"><span class="text-xs font-black text-red-900 uppercase tracking-wide">Pilih Semua di Halaman Ini</span></div>`;

  htmlResult += paginatedData.map(d => {
    const isAssigned = globalPenugasan.find(p => String(p.debitur_id) === String(d.id));
    const histCount = (historyByDebiturId.get(String(d.id)) || []).length;
    const badgeAsg = isAssigned
        ? `<span class="text-[9px] bg-green-100 text-green-700 font-bold px-2 py-0.5 rounded border border-green-200">Ditugaskan</span>`
        : `<span class="text-[9px] bg-slate-100 text-slate-500 font-bold px-2 py-0.5 rounded border border-slate-200">Nganggur</span>`;

    const contactInfo = d.debitur || d.contact_info || {};
    const jsonEncoded = encodeURIComponent(JSON.stringify(contactInfo)).replace(/'/g, '%27');

    return `
      <div class="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-col sm:flex-row items-start gap-3 hover:border-red-300 transition-colors">
        <div class="flex items-start gap-3 flex-1 w-full overflow-hidden">
          <input type="checkbox" value="${d.id}|${d.sumber_tabel}" onchange="updateMasterSelectedCount()" class="master-checkbox w-5 h-5 accent-red-600 rounded mt-1 shadow-sm shrink-0 cursor-pointer">
          <div class="flex-1 overflow-hidden">
            <div class="flex flex-wrap items-center gap-1.5 mb-1">
               <span class="text-[9px] font-black text-orange-600 uppercase tracking-wider bg-orange-50 px-2 py-0.5 rounded-md">🏢 ${escapeHtmlText(d.client || '-')}</span>
               ${badgeAsg}
               ${isAssigned ? getKategoriBadgeHtml(isAssigned) : ''}
            </div>
            <h3 onclick="openMasterDetail('${jsonEncoded}')" class="font-black text-[#0B1B3D] text-[13px] uppercase leading-tight mb-0.5 truncate cursor-pointer hover:text-red-600 transition-colors flex items-center gap-2">
               <span>${escapeHtmlText(d.name)}</span>
               <span class="bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded text-[9px] shrink-0 border border-blue-100 shadow-sm font-bold">🔍 Cek Data JSON</span>
            </h3>
            <p class="text-[10px] text-slate-400 font-bold">User ID/No. Kartu: <span class="text-slate-700">${escapeHtmlText(d.user_id_card || d.nik)}</span> | Debitur ID: <span class="text-slate-700">${escapeHtmlText(d.debitur_id_label || '-')}</span>${d.outstanding_amount !== null && d.outstanding_amount !== undefined ? ` | OS: <span class="text-red-600">${formatRupiahDisplay(d.outstanding_amount)}</span>` : ''} | Masuk: ${d.tanggal_upload}</p>
            ${buildStartEndStripHtml(contactInfo, isAssigned ? isAssigned.tenggat_waktu : null)}
            ${buildDiskonBadgeHtml(d)}
          </div>
        </div>
        <div class="flex sm:flex-col gap-1.5 shrink-0 pl-8 sm:pl-0">
          <button type="button" onclick="openDiskonModal('${escapeAttr(d.id)}')" class="text-[9px] bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-black px-3 py-1.5 rounded-lg uppercase">🏷️ Diskon</button>
          <button type="button" onclick="openHistoryDebitur('${escapeAttr(d.id)}')" class="text-[9px] bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 font-black px-3 py-1.5 rounded-lg uppercase">📜 History${histCount > 0 ? ` (${histCount})` : ''}</button>
        </div>
      </div>
    `;
  }).join('');


  container.innerHTML = htmlResult;
  updateMasterSelectedCount();
}

window.openMasterDetail = function(jsonStrEncoded) {
    const infoData = JSON.parse(decodeURIComponent(jsonStrEncoded));
    const container = document.getElementById('master-detail-content');
    container.innerHTML = '';

    for (const [key, value] of Object.entries(infoData)) {
        const lowerKey = key.trim().toLowerCase();
        const nk = normalizeKeyForMatch(key);
        const isDupLastPay = /[._]\d+$/.test(key.trim()) && /^(last\s*pay(?:ment)?)$/.test(nk);
        const fieldType = classifyFieldFormat(key, value);

        let cleanKey = nk === 'user' ? 'USER (USER ID)' : key.replace(/_/g, ' ').toUpperCase();
        if (isDupLastPay) {
            cleanKey = nk.toUpperCase() + (fieldType === 'date' ? ' (TGL)' : ' (RP)');
        }

        let cleanValue = (value !== undefined && value !== null && String(value).trim() !== '') ? String(value).trim() : '-';

        if (/^(bln\s*wo|wo)$/i.test(lowerKey) && cleanValue !== '-') {
            cleanValue = formatWO3Digit(cleanValue);
        } else if (fieldType === 'date' || fieldType === 'birthdate') {
            if (cleanValue === '-' || cleanValue === '0') {
                cleanValue = '-';
            } else {
                const fDate = formatDateDisplayValue(value, { isBirthdate: fieldType === 'birthdate' });
                if (fDate) cleanValue = fDate;
            }
        } else if (fieldType === 'money') {
            if (cleanValue !== '-') {
                const fRp = formatRupiahDisplay(value);
                if (fRp !== '-') cleanValue = fRp;
            }
        }

        container.innerHTML += `
            <div class="bg-slate-50 p-3 rounded-xl border border-slate-100">
                <span class="text-[9px] font-black text-slate-400 block uppercase mb-1 tracking-widest">${escapeHtmlText(cleanKey)}</span>
                <span class="text-xs font-bold text-slate-800 block break-words">${escapeHtmlText(cleanValue)}</span>
            </div>
        `;
    }
    document.getElementById('modal-master-detail').classList.remove('hidden');
    document.getElementById('modal-master-detail').classList.add('flex');
}

window.closeMasterDetail = function() {
    document.getElementById('modal-master-detail').classList.add('hidden');
    document.getElementById('modal-master-detail').classList.remove('flex');
}


// --- FITUR HAPUS MASSAL & EXPORT PDF ---
window.triggerMassDelete = function() {
    const checked = document.querySelectorAll('.master-checkbox:checked');
    if (checked.length === 0) { alert("❌ Pilih minimal 1 data dengan mencentang kotak di daftar untuk dihapus."); return; }
    document.getElementById('del-count-text').innerText = checked.length;
    document.getElementById('modal-delete-confirm').classList.remove('hidden');
    document.getElementById('modal-delete-confirm').classList.add('flex');
}

window.closeDeleteConfirm = function() {
    document.getElementById('modal-delete-confirm').classList.add('hidden');
    document.getElementById('modal-delete-confirm').classList.remove('flex');
}

window.executeMassDelete = async function(isExportPdf) {
    closeDeleteConfirm();
    const checkedBoxes = Array.from(document.querySelectorAll('.master-checkbox:checked'));
    const idsToDelete = checkedBoxes.map(cb => cb.value.split('|')[0]);
    const dataToExport = globalDebitur.filter(d => idsToDelete.includes(d.id));

    if (isExportPdf) {
        const loadingUI = document.getElementById('global-loading');
        loadingUI.classList.remove('hidden');
        document.getElementById('loading-text').innerText = "Menyiapkan PDF...";
        
        const reportDiv = document.createElement('div');
        reportDiv.style.padding = '30px'; reportDiv.style.fontFamily = 'Helvetica, Arial, sans-serif';
        reportDiv.innerHTML = `
           <h2 style="text-align:center; color:#0B1B3D; margin-bottom:5px;">Laporan Penghapusan Master Data ACS</h2>
           <p style="text-align:center; font-size:12px; color:#666; margin-top:0;">Diekspor pada: ${new Date().toLocaleString('id-ID')}</p>
           <table border="1" cellpadding="8" cellspacing="0" style="width:100%; border-collapse:collapse; font-size:11px; margin-top:20px; border-color:#ccc;">
             <tr style="background-color:#f1f5f9; color:#333;"><th>No</th><th>Perusahaan Klien</th><th>Nama Debitur</th><th>No. Kartu / Debitur</th><th>Tanggal Masuk Database</th></tr>
             ${dataToExport.map((d, index) => `<tr><td style="text-align:center;">${index + 1}</td><td>${d.client}</td><td>${d.name}</td><td>${d.nik}</td><td>${d.tanggal_upload}</td></tr>`).join('')}
           </table>
           <p style="font-size:10px; color:#999; margin-top:30px;">Dokumen ini digenerate secara otomatis oleh Aviando Collector System.</p>
        `;
        
        const opt = { margin: 0.5, filename: `Report_Delete_${new Date().getTime()}.pdf`, image: { type: 'jpeg', quality: 0.98 }, html2canvas: { scale: 2 }, jsPDF: { unit: 'in', format: 'letter', orientation: 'portrait' } };
        await html2pdf().set(opt).from(reportDiv).save();
    }

    const loadingUI = document.getElementById('global-loading');
    loadingUI.classList.remove('hidden'); document.getElementById('loading-text').innerText = "Menghapus Data...";

    try {
        for (const id of idsToDelete) { await supabase.from('penugasan_kolektor').delete().eq('debitur_id', id); }
        
        const tableMap = {};
        checkedBoxes.forEach(cb => { 
            const [id, tabel] = cb.value.split('|'); 
            if(!tableMap[tabel]) tableMap[tabel] = []; 
            tableMap[tabel].push(id); 
        });
        
        for (const tabel in tableMap) {
            const { error } = await supabase.from(tabel).delete().in('id', tableMap[tabel]);
            if (error) throw error;
        }
        
        alert(`✅ Selesai! ${checkedBoxes.length} Data telah dihapus dari database.`);
        await fetchAllData();
        
    } catch (err) { 
        alert("Gagal menghapus data: " + err.message); 
    } finally { 
        loadingUI.classList.add('hidden'); 
        document.getElementById('loading-text').innerText = "Sinkronisasi Database..."; 
    }
}

window.massDeleteAll = async function() {
    if(!confirm("⚠️ PERINGATAN KERAS ⚠️\n\nAnda yakin ingin menghapus SELURUH DATA DEBITUR beserta riwayat penugasannya?\nIni akan mengosongkan database!\n\nKetik OK jika setuju.")) return;
    try {
        document.getElementById('global-loading').classList.remove('hidden');
        await supabase.from('penugasan_kolektor').delete().not('id', 'is', null);
        await supabase.from('excel_debitur').delete().not('id', 'is', null);
        await supabase.from('manual_debitur').delete().not('id', 'is', null);
        alert("✅ SELURUH DATABASE BERHASIL DIKOSONGKAN!");
        await fetchAllData();
    } catch (err) { alert("Gagal hapus massal: " + err.message); }
}

function parseAlamat(alamatStr) {
  if (!alamatStr) return {}; const str = String(alamatStr);
  const extract = (prefix) => { const rgx = new RegExp(`(?:${prefix})\\s*([a-zA-Z\\s]+?)(?:,|\\b(?:kec|kel|desa|kota|kab|prov)\\b|\\d{5}|$)`, 'i'); const match = str.match(rgx); return match ? match[1].trim() : null; };
  return { kodepos: str.match(/\b\d{5}\b/)?.[0] || null, kelurahan: extract('kelurahan|kel\\.?|desa'), kecamatan: extract('kecamatan|kec\\.?'), kota_kabupaten: extract('kota|kabupaten|kab\\.?'), provinsi: extract('provinsi|prov\\.?') };
}


// =========================================
// PARSER PDF
// =========================================
async function parsePDFToJSON(file) {
    if (!window.pdfjsLib) throw new Error("Library PDF.js belum termuat.");
    const arrayBuffer = await file.arrayBuffer(); 
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise; 
    let extractedRows = [];
    
    for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i); 
        const textContent = await page.getTextContent(); 
        const rawStrings = textContent.items.map(item => item.str);
        
        const textNormalized = rawStrings.join(' ').replace(/\s+/g, ' '); 
        const textNoSpace = rawStrings.join('').replace(/\s+/g, ''); 
        
        let rowData = { "_sumber": `PDF Halaman ${i}` };
        
        const matchCcBri = textNoSpace.match(/(\d{16})/); 
        if (matchCcBri) {
            rowData["NIK"] = matchCcBri[1]; 
        } else { 
            const matchNikUmum = textNormalized.match(/(?:NIK|No Akun|ID|KTP)\s*[:\-]?\s*(\d{10,16})/i); 
            if (matchNikUmum) rowData["NIK"] = matchNikUmum[1].trim(); 
        }
        
        let namaDebitur = null;
        const matchNamaBri = textNormalized.match(/NAMA CUSTOMER\s*:\s*([A-Za-z\s\.\'\-]{3,40})/i); 
        const matchNamaUmum = textNormalized.match(/(?:Nama Debitur|Nama|Name)\s*:\s*([A-Za-z\s\.\'\-]{3,40})/i);
        
        if (matchNamaBri) namaDebitur = matchNamaBri[1].replace(/TELEPON|JENIS/i, '').trim(); 
        else if (matchNamaUmum) namaDebitur = matchNamaUmum[1].trim();
        
        if (namaDebitur && !namaDebitur.toLowerCase().includes("periode")) {
            rowData["Nama"] = namaDebitur;
        }
        
        const matchUangBriNoSpace = textNoSpace.match(/Rp\.?(\d{5,})/i); 
        const matchUangNormal = textNormalized.match(/Rp\.?\s*([\d\.,]{5,})/i);
        if (matchUangBriNoSpace) rowData["Total Terutang"] = matchUangBriNoSpace[1]; 
        else if (matchUangNormal) rowData["Total Terutang"] = matchUangNormal[1].replace(/[^\d]/g, '');
        
        const matchAlamatBri = textNormalized.match(/ALAMAT[^:]*:\s*(.*?)(?:KANTOR|EMERGENCY|TELEPON|MEMO|$)/i); 
        if (matchAlamatBri) rowData["Alamat Lengkap"] = matchAlamatBri[1].replace(/\b\d{16}\b/g, '').replace(/\|/g, '').trim();
        
        const matchTelp = textNoSpace.match(/(?:08|628)\d{8,11}/); 
        if (matchTelp) rowData["No WhatsApp"] = matchTelp[0];
        
        const matchKol = textNormalized.match(/(MACET|DIRAGUKAN|KURANG LANCAR)/i); 
        if (matchKol) rowData["Kolektibilitas"] = matchKol[1].toUpperCase();
        
        if (rowData["NIK"]) { 
            if (!rowData["Nama"]) rowData["Nama"] = `Debitur (${rowData["NIK"].substring(0, 6)}...)`; 
            extractedRows.push(rowData); 
        } else if (rowData["Nama"]) { 
            extractedRows.push(rowData); 
        }
    }
    
    if (extractedRows.length === 0) throw new Error("Gagal membaca data (Mesin tidak mendeteksi format yang tepat)."); 
    return extractedRows;
}

window.openExcelModal = function() { document.getElementById('modal-excel').classList.remove('hidden'); }
window.closeExcelModal = function() { document.getElementById('modal-excel').classList.add('hidden'); document.getElementById('formUploadExcel').reset(); }

document.getElementById('formUploadExcel')?.addEventListener('submit', async (e) => {
  e.preventDefault(); 
  
  const clientName = document.getElementById('excel_client').value.trim(); 
  const fileInput = document.getElementById('excel_file'); 
  const submitBtn = document.getElementById('btnUploadProcess'); 
  const isoUploadDate = document.getElementById('excel_date').dataset.date;
  
  if (fileInput.files.length > 0) {
    const file = fileInput.files[0]; 
    const isPDF = file.name.toLowerCase().endsWith('.pdf'); 
    
    submitBtn.innerText = isPDF ? "Menerjemahkan PDF..." : "Membaca Excel..."; 
    submitBtn.disabled = true;
    
    try {
        if (globalCollectors.length === 0) {
            const { data: freshCols } = await supabase.from('users').select('*').eq('role', 'collector');
            globalCollectors = freshCols || [];
        }

                let extractedRows = [];
        let selectedDateMeta = [];
        let selectedSheetInfo = '';
        let otherNonEmptySheets = [];

        if (isPDF) {
            extractedRows = await parsePDFToJSON(file);
            selectedSheetInfo = 'PDF';
        } else {
            const arrayBuffer = await file.arrayBuffer();
            const workbook = XLSX.read(new Uint8Array(arrayBuffer), { type: 'array' });

            const sheetSummaries = workbook.SheetNames.map(sName => {
                const parsed = readSheetRowsWithDateMeta(workbook.Sheets[sName]);
                return { name: sName, rows: parsed.rows, dateMeta: parsed.dateMeta, count: parsed.rows.length };
            });

            const firstNonEmpty = sheetSummaries.find(s => s.count > 0);
            if (firstNonEmpty) {
                extractedRows = firstNonEmpty.rows;
                selectedDateMeta = firstNonEmpty.dateMeta;
                selectedSheetInfo = `${firstNonEmpty.name} (${firstNonEmpty.count} baris)`;
                otherNonEmptySheets = sheetSummaries
                    .filter(s => s.name !== firstNonEmpty.name && s.count > 0)
                    .map(s => `${s.name} (${s.count} baris)`);
            }
        }

        if (!extractedRows || extractedRows.length === 0) throw new Error("File kosong atau format rusak.");

        let skippedEmpty = 0;
        const skippedSamples = [];
        const unmatchedFC = new Set();
        const parsedItems = [];
        let dedupInFileCount = 0;

        const normDupId = (val) => {
            if (val === undefined || val === null) return null;
            const s = String(val).trim().toLowerCase().replace(/\s+/g, '');
            if (!s || s === '-' || s === '0' || s === 'null' || s === 'undefined' || s === 'n/a' || s === 'na') return null;
            return s;
        };

        for (let idx = 0; idx < extractedRows.length; idx++) {
            const rawRow = extractedRows[idx];
            const cleanRow = {};
            for (const [k, v] of Object.entries(rawRow)) {
                const trimmedKey = k.trim();
                cleanRow[trimmedKey] = v;
            }

            const identity = extractDebiturIdentity(cleanRow);
            if (identity.name === 'Tanpa Nama' && identity.nik === '-') {
                skippedEmpty++;
                if (skippedSamples.length < 5) skippedSamples.push(idx + 2);
                continue;
            }

            for (const k of Object.keys(cleanRow)) {
                if (/^(bln\s*wo|wo)$/i.test(k.trim()) && isValidCell(cleanRow[k])) {
                    cleanRow[k] = formatWO3Digit(cleanRow[k]);
                }
            }

            const rowDateMeta = (selectedDateMeta && selectedDateMeta[idx]) || new Set();
            for (const k of Object.keys(cleanRow)) {
                const lk = k.trim().toLowerCase();
                if (lk === 'start' || lk === 'end' || /^(bln\s*wo|wo)$/i.test(lk)) continue;
                const val = cleanRow[k];
                const fieldType = classifyFieldFormat(k, val, { isExcelDateCellFlag: rowDateMeta.has(k) });
                if (fieldType === 'date' || fieldType === 'birthdate') {
                    if (isValidCell(val)) {
                        const fmtDate = formatDateDisplayValue(val, { isBirthdate: fieldType === 'birthdate' });
                        if (fmtDate) cleanRow[k] = fmtDate;
                    }
                } else if (fieldType === 'money') {
                    if (val !== undefined && val !== null && String(val).trim() !== '' && String(val).trim() !== '-') {
                        const parsedNum = parseNominalNumber(val);
                        if (parsedNum !== null) cleanRow[k] = parsedNum;
                    }
                }
            }

            const startKey = Object.keys(cleanRow).find(k => k.trim().toLowerCase() === 'start');
            const endKey = Object.keys(cleanRow).find(k => k.trim().toLowerCase() === 'end');
            const hasStart = startKey && isValidCell(cleanRow[startKey]);
            const hasEnd = endKey && isValidCell(cleanRow[endKey]);

            if (hasStart || hasEnd) {
                const parsedStart = hasStart ? parseDateDDMMYYYY(cleanRow[startKey]) : null;
                const parsedEnd = hasEnd ? parseDateDDMMYYYY(cleanRow[endKey]) : null;

                if (hasStart && !parsedStart) {
                    throw new Error(`Baris ke-${idx + 2} (${identity.name}): Format tanggal START "${cleanRow[startKey]}" tidak valid. Wajib Tanggal/Bulan/Tahun (DD/MM/YYYY).`);
                }
                if (hasEnd && !parsedEnd) {
                    throw new Error(`Baris ke-${idx + 2} (${identity.name}): Format tanggal END "${cleanRow[endKey]}" tidak valid. Wajib Tanggal/Bulan/Tahun (DD/MM/YYYY).`);
                }
                if (parsedStart && parsedEnd && parsedStart.date.getTime() >= parsedEnd.date.getTime()) {
                    throw new Error(`Baris ke-${idx + 2} (${identity.name}): Tanggal START (${parsedStart.formatted}) harus lebih awal (duluan) daripada tanggal END (${parsedEnd.formatted})!`);
                }

                if (parsedStart) cleanRow[startKey] = parsedStart.formatted;
                if (parsedEnd) cleanRow[endKey] = parsedEnd.formatted;
            }

            const locInfo = extractTemplateLocation(cleanRow);
            const rowRecord = {
                tanggal_upload: isoUploadDate,
                client: clientName,
                alamat_lengkap: locInfo.alamat_lengkap,
                kelurahan: locInfo.kelurahan,
                kecamatan: locInfo.kecamatan,
                kota_kabupaten: locInfo.kota_kabupaten,
                kodepos: locInfo.kodepos,
                provinsi: locInfo.provinsi,
                debitur: cleanRow,
                status: 'Pending'
            };

            const fcKey = Object.keys(cleanRow).find(k => /^(fc|field\s*collector)$/i.test(k.trim()));
            const fcVal = fcKey ? cleanRow[fcKey] : null;
            let matchedCol = null;
            if (isValidCell(fcVal)) {
                matchedCol = matchCollectorByFC(fcVal);
                if (!matchedCol) {
                    unmatchedFC.add(String(fcVal).trim());
                }
            }

            const cand = {
                rowRecord,
                normUser: normDupId(identity.userIdCard),
                normDeb: normDupId(identity.debiturId),
                matchedCol: matchedCol || null,
                oldIds: []
            };

            if (cand.normUser || cand.normDeb) {
                const matchIdxs = [];
                for (let p = 0; p < parsedItems.length; p++) {
                    const it = parsedItems[p];
                    if ((cand.normUser && it.normUser === cand.normUser) || (cand.normDeb && it.normDeb === cand.normDeb)) {
                        matchIdxs.push(p);
                    }
                }
                if (matchIdxs.length > 0) {
                    dedupInFileCount++;
                    const target = parsedItems[matchIdxs[0]];
                    for (let m = 1; m < matchIdxs.length; m++) {
                        const extra = parsedItems[matchIdxs[m]];
                        if (extra.matchedCol) target.matchedCol = extra.matchedCol;
                        if (extra.normUser) target.normUser = extra.normUser;
                        if (extra.normDeb) target.normDeb = extra.normDeb;
                    }
                    for (let m = matchIdxs.length - 1; m >= 1; m--) {
                        parsedItems.splice(matchIdxs[m], 1);
                    }
                    target.rowRecord = cand.rowRecord;
                    if (cand.normUser) target.normUser = cand.normUser;
                    if (cand.normDeb) target.normDeb = cand.normDeb;
                    if (cand.matchedCol) target.matchedCol = cand.matchedCol;
                    continue;
                }
            }

            parsedItems.push(cand);
        }

        if (parsedItems.length === 0) {
            throw new Error(`Tidak ditemukan baris data nasabah yang valid (${extractedRows.length} baris dibaca, semua dilewati karena Nama & NIK/ID kosong).`);
        }

        const targetClientNorm = clientName.trim().toLowerCase();
        const escapedClientPattern = clientName.replace(/[\\%_]/g, '\\$&');
        const existingRows = [];
        const fetchPageSize = 500;
        let fetchFrom = 0;
        while (true) {
            submitBtn.innerText = `Cek Duplikat (${existingRows.length} data lama)...`;
            const { data: pageData, error: fetchErr } = await supabase
                .from('excel_debitur')
                .select('id, client, debitur')
                .ilike('client', escapedClientPattern)
                .order('id', { ascending: true })
                .range(fetchFrom, fetchFrom + fetchPageSize - 1);
            if (fetchErr) throw new Error(`Gagal memeriksa duplikat: ${fetchErr.message}`);
            const rows = pageData || [];
            for (const r of rows) {
                if (String(r.client || '').trim().toLowerCase() === targetClientNorm) {
                    existingRows.push(r);
                }
            }
            if (rows.length < fetchPageSize) break;
            fetchFrom += fetchPageSize;
        }

        const existingByUser = new Map();
        const existingByDeb = new Map();
        for (const r of existingRows) {
            let rawDeb = r.debitur;
            if (typeof rawDeb === 'string') {
                try { rawDeb = JSON.parse(rawDeb); } catch (_) { rawDeb = {}; }
            }
            const idObj = extractDebiturIdentity(rawDeb && typeof rawDeb === 'object' ? rawDeb : {});
            const nU = normDupId(idObj.userIdCard);
            const nD = normDupId(idObj.debiturId);
            if (nU) {
                if (!existingByUser.has(nU)) existingByUser.set(nU, []);
                existingByUser.get(nU).push(r.id);
            }
            if (nD) {
                if (!existingByDeb.has(nD)) existingByDeb.set(nD, []);
                existingByDeb.get(nD).push(r.id);
            }
        }

        const finalItems = [];
        for (const item of parsedItems) {
            const hitSet = new Set();
            if (item.normUser && existingByUser.has(item.normUser)) {
                for (const eid of existingByUser.get(item.normUser)) hitSet.add(eid);
            }
            if (item.normDeb && existingByDeb.has(item.normDeb)) {
                for (const eid of existingByDeb.get(item.normDeb)) hitSet.add(eid);
            }
            item.oldIds = Array.from(hitSet);

            if (item.oldIds.length > 0) {
                const sharedIdxs = [];
                for (let f = 0; f < finalItems.length; f++) {
                    if (finalItems[f].oldIds.some(id => hitSet.has(id))) sharedIdxs.push(f);
                }
                if (sharedIdxs.length > 0) {
                    dedupInFileCount++;
                    const target = finalItems[sharedIdxs[0]];
                    const mergedOld = new Set([...target.oldIds, ...item.oldIds]);
                    for (let m = 1; m < sharedIdxs.length; m++) {
                        const extra = finalItems[sharedIdxs[m]];
                        if (extra.matchedCol) target.matchedCol = extra.matchedCol;
                        for (const oid of extra.oldIds) mergedOld.add(oid);
                        if (extra.normUser) target.normUser = extra.normUser;
                        if (extra.normDeb) target.normDeb = extra.normDeb;
                    }
                    for (let m = sharedIdxs.length - 1; m >= 1; m--) {
                        finalItems.splice(sharedIdxs[m], 1);
                    }
                    target.rowRecord = item.rowRecord;
                    target.oldIds = Array.from(mergedOld);
                    if (item.normUser) target.normUser = item.normUser;
                    if (item.normDeb) target.normDeb = item.normDeb;
                    if (item.matchedCol) target.matchedCol = item.matchedCol;
                    continue;
                }
            }
            finalItems.push(item);
        }

        const totalValid = finalItems.length;
        const chunkSize = 200;
        const delChunkSize = 100;
        let insertedCount = 0;
        let autoAssignCount = 0;
        let reassignedDupCount = 0;
        let keptAssignedCount = 0;
        let updatedUnassignedCount = 0;
        let extraDupDeletedCount = 0;
        let updateBlockedCount = 0;

        const runWithRetry = async (fn, label) => {
            let lastErr = null;
            for (let attempt = 1; attempt <= 3; attempt++) {
                try {
                    return await fn();
                } catch (err) {
                    lastErr = err;
                    if (attempt < 3) {
                        submitBtn.innerText = `Ulangi ${label} (${attempt}/2)...`;
                        await new Promise(r => setTimeout(r, 800 * attempt));
                    }
                }
            }
            throw new Error(`${label} gagal: ${lastErr.message}. (Sudah diproses ${insertedCount} dari ${totalValid} baris — cek data sebelum upload ulang.)`);
        };

        const deleteOldExcelAndAssign = async (ids, labelPrefix) => {
            const uniqueIds = Array.from(new Set((ids || []).filter(v => v !== undefined && v !== null)));
            for (let i = 0; i < uniqueIds.length; i += delChunkSize) {
                const idChunk = uniqueIds.slice(i, i + delChunkSize);
                await runWithRetry(async () => {
                    const { error } = await supabase
                        .from('penugasan_kolektor')
                        .delete()
                        .eq('sumber_tabel', 'excel_debitur')
                        .in('debitur_id', idChunk);
                    if (error) throw error;
                }, `${labelPrefix} Hapus Penugasan ${i + 1}-${i + idChunk.length}`);
            }
            for (let i = 0; i < uniqueIds.length; i += delChunkSize) {
                const idChunk = uniqueIds.slice(i, i + delChunkSize);
                await runWithRetry(async () => {
                    const { error } = await supabase
                        .from('excel_debitur')
                        .delete()
                        .in('id', idChunk);
                    if (error) throw error;
                }, `${labelPrefix} Hapus Debitur Lama ${i + 1}-${i + idChunk.length}`);
            }
        };

        const newUnassignedPayload = [];
        const assignedByCollector = new Map();
        const keepExistingItems = [];

        for (const it of finalItems) {
            if (it.matchedCol) {
                if (!assignedByCollector.has(it.matchedCol.id)) {
                    assignedByCollector.set(it.matchedCol.id, []);
                }
                assignedByCollector.get(it.matchedCol.id).push(it);
            } else if (it.oldIds.length > 0) {
                keepExistingItems.push(it);
            } else {
                newUnassignedPayload.push(it.rowRecord);
            }
        }

        const compareIdAsc = (a, b) => {
            const na = Number(a);
            const nb = Number(b);
            if (Number.isFinite(na) && Number.isFinite(nb) && String(a).trim() !== '' && String(b).trim() !== '') {
                return na - nb;
            }
            return String(a).localeCompare(String(b));
        };

        if (keepExistingItems.length > 0) {
            const keepCheckIds = Array.from(new Set(keepExistingItems.flatMap(it => it.oldIds)));
            const existingAssignByDebId = new Map();
            for (let i = 0; i < keepCheckIds.length; i += delChunkSize) {
                const idChunk = keepCheckIds.slice(i, i + delChunkSize);
                const pRows = await runWithRetry(async () => {
                    const { data, error } = await supabase
                        .from('penugasan_kolektor')
                        .select('id, debitur_id, collector_id, status')
                        .eq('sumber_tabel', 'excel_debitur')
                        .in('debitur_id', idChunk);
                    if (error) throw error;
                    return data || [];
                }, `Cek Penugasan Lama ${i + 1}-${i + idChunk.length}`);
                for (const pr of pRows) {
                    if (!existingAssignByDebId.has(pr.debitur_id)) existingAssignByDebId.set(pr.debitur_id, []);
                    existingAssignByDebId.get(pr.debitur_id).push(pr);
                }
            }

            const extraOldIdsToDelete = [];
            const extraAssignIdsToDelete = [];
            const updateTasks = [];

            for (const it of keepExistingItems) {
                const sortedOld = [...it.oldIds].sort(compareIdAsc);
                const assignedOld = sortedOld.filter(id => (existingAssignByDebId.get(id) || []).length > 0);
                const keepId = assignedOld.length > 0 ? assignedOld[assignedOld.length - 1] : sortedOld[sortedOld.length - 1];
                const hasExistingAssign = assignedOld.length > 0;

                for (const oid of sortedOld) {
                    if (oid !== keepId) extraOldIdsToDelete.push(oid);
                }

                const keepAssignRows = existingAssignByDebId.get(keepId) || [];
                if (keepAssignRows.length > 1) {
                    const sortedAssign = [...keepAssignRows].sort((a, b) => compareIdAsc(a.id, b.id));
                    for (let k = 0; k < sortedAssign.length - 1; k++) {
                        extraAssignIdsToDelete.push(sortedAssign[k].id);
                    }
                }

                updateTasks.push({ it, keepId, hasExistingAssign });
            }

            if (extraAssignIdsToDelete.length > 0) {
                for (let i = 0; i < extraAssignIdsToDelete.length; i += delChunkSize) {
                    const aChunk = extraAssignIdsToDelete.slice(i, i + delChunkSize);
                    await runWithRetry(async () => {
                        const { error } = await supabase
                            .from('penugasan_kolektor')
                            .delete()
                            .in('id', aChunk);
                        if (error) throw error;
                    }, `Hapus Duplikat Penugasan ${i + 1}-${i + aChunk.length}`);
                }
            }

            if (extraOldIdsToDelete.length > 0) {
                await deleteOldExcelAndAssign(extraOldIdsToDelete, 'Bersihkan Duplikat');
                extraDupDeletedCount += extraOldIdsToDelete.length;
            }

            const updBatchSize = 10;
            for (let i = 0; i < updateTasks.length; i += updBatchSize) {
                const batch = updateTasks.slice(i, i + updBatchSize);
                submitBtn.innerText = `Perbarui Data Lama ${insertedCount}/${totalValid}...`;
                await Promise.all(batch.map(async ({ it, keepId, hasExistingAssign }) => {
                    const updatedRows = await runWithRetry(async () => {
                        const { data, error } = await supabase
                            .from('excel_debitur')
                            .update({
                                tanggal_upload: it.rowRecord.tanggal_upload,
                                client: it.rowRecord.client,
                                alamat_lengkap: it.rowRecord.alamat_lengkap,
                                kelurahan: it.rowRecord.kelurahan,
                                kecamatan: it.rowRecord.kecamatan,
                                kota_kabupaten: it.rowRecord.kota_kabupaten,
                                kodepos: it.rowRecord.kodepos,
                                provinsi: it.rowRecord.provinsi,
                                debitur: it.rowRecord.debitur
                            })
                            .eq('id', keepId)
                            .select('id');
                        if (error) throw error;
                        return data || [];
                    }, `Update ID ${keepId}`);

                    if (updatedRows.length > 0) {
                        if (hasExistingAssign) keptAssignedCount++;
                        else updatedUnassignedCount++;
                    } else if (!hasExistingAssign) {
                        await runWithRetry(async () => {
                            const { error } = await supabase.from('excel_debitur').insert([it.rowRecord]);
                            if (error) throw error;
                        }, `Simpan Ulang ID ${keepId}`);
                        await deleteOldExcelAndAssign([keepId], 'Ganti Antrean');
                        updatedUnassignedCount++;
                    } else {
                        updateBlockedCount++;
                    }
                }));
                insertedCount += batch.length;
            }
        }

        for (let i = 0; i < newUnassignedPayload.length; i += chunkSize) {
            const chunk = newUnassignedPayload.slice(i, i + chunkSize);
            submitBtn.innerText = `Menyimpan ${insertedCount}/${totalValid} Baris...`;
            await runWithRetry(async () => {
                const { error } = await supabase.from('excel_debitur').insert(chunk);
                if (error) throw error;
            }, `Batch ${insertedCount + 1}-${insertedCount + chunk.length}`);
            insertedCount += chunk.length;
        }

        for (const [collectorId, items] of assignedByCollector.entries()) {
            for (let i = 0; i < items.length; i += chunkSize) {
                const chunkItems = items.slice(i, i + chunkSize);
                const chunkRecords = chunkItems.map(it => it.rowRecord);
                const oldIdsToRemove = Array.from(new Set(chunkItems.flatMap(it => it.oldIds)));
                const dupItemsInChunk = chunkItems.filter(it => it.oldIds.length > 0).length;

                submitBtn.innerText = `Menyimpan & Menugaskan ${insertedCount}/${totalValid}...`;
                const insertedIds = await runWithRetry(async () => {
                    const { data, error } = await supabase
                        .from('excel_debitur')
                        .insert(chunkRecords)
                        .select('id');
                    if (error) throw error;
                    return data || [];
                }, `Batch FC ${insertedCount + 1}-${insertedCount + chunkRecords.length}`);

                if (oldIdsToRemove.length > 0) {
                    await deleteOldExcelAndAssign(oldIdsToRemove, 'Ganti FC Lama');
                    reassignedDupCount += dupItemsInChunk;
                    if (oldIdsToRemove.length > dupItemsInChunk) {
                        extraDupDeletedCount += (oldIdsToRemove.length - dupItemsInChunk);
                    }
                }

                insertedCount += insertedIds.length;
                if (insertedIds.length > 0) {
                    const assignPayload = insertedIds.map(r => ({
                        collector_id: collectorId,
                        debitur_id: r.id,
                        sumber_tabel: 'excel_debitur',
                        status: 'Ditugaskan'
                    }));
                    await runWithRetry(async () => {
                        const { error: assignErr } = await supabase.from('penugasan_kolektor').insert(assignPayload);
                        if (assignErr) throw assignErr;
                    }, `Penugasan ${autoAssignCount + 1}-${autoAssignCount + assignPayload.length}`);
                    autoAssignCount += assignPayload.length;
                }
            }
        }


        let msgSuccess = `✅ UPLOAD BERHASIL!\n\n• Sumber: ${selectedSheetInfo}\n• Baris mentah terbaca: ${extractedRows.length}\n• Berhasil masuk DB: ${insertedCount} baris`;
        if (skippedEmpty > 0) {
            msgSuccess += `\n• Dilewati (Nama & NIK kosong): ${skippedEmpty} baris (contoh baris Excel: ${skippedSamples.join(', ')})`;
        }
        if (otherNonEmptySheets.length > 0) {
            msgSuccess += `\n• ⚠️ Sheet lain belum ikut diimport: ${otherNonEmptySheets.join(', ')}`;
        }
        if (autoAssignCount > 0) {
            msgSuccess += `\n• 🤖 ${autoAssignCount} data otomatis ditugaskan sesuai kolom FC.`;
        }
        if (unmatchedFC.size > 0) {
            msgSuccess += `\n• ⚠️ Nama FC tidak ditemukan di akun kolektor (masuk antrean): ${Array.from(unmatchedFC).join(', ')}`;
        }

        if (dedupInFileCount > 0) {
            msgSuccess += `\n• 🔁 Duplikat dalam file digabung: ${dedupInFileCount} baris`;
        }
        if (reassignedDupCount > 0) {
            msgSuccess += `\n• 🔄 Duplikat diganti & dipindah FC: ${reassignedDupCount} data (penugasan FC lama dihapus)`;
        }
        if (keptAssignedCount > 0) {
            msgSuccess += `\n• 📌 Duplikat diperbarui, FC lama dipertahankan: ${keptAssignedCount} data`;
        }
        if (updatedUnassignedCount > 0) {
            msgSuccess += `\n• ✏️ Duplikat di antrean diperbarui: ${updatedUnassignedCount} data`;
        }
        if (extraDupDeletedCount > 0) {
            msgSuccess += `\n• 🧹 Data ganda lama dibersihkan: ${extraDupDeletedCount} baris`;
        }
        if (updateBlockedCount > 0) {
            msgSuccess += `\n• ⚠️ ${updateBlockedCount} data lama belum ter-update (aktifkan policy UPDATE untuk tabel excel_debitur di Supabase).`;
        }


        alert(msgSuccess);
        closeExcelModal();
        await fetchAllData();

    
} catch (err) { 
        alert(`❌ ERROR: ${err.message}`); 
    } finally { 
        submitBtn.innerText = "Mulai Proses & Upload Data"; 
        submitBtn.disabled = false; 
    }
  }
});
