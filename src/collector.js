import { supabase } from './supabase.js';

// === STATE MANAGEMENT ===
let globalTasks = [];
let filteredTasks = [];
let currentTaskPage = 1;
const tasksPerPage = 12;

// Cache lazy-loading detail debitur agar pindah halaman tidak query ulang
const debiturCache = new Map();
const DETAIL_CHUNK_SIZE = 80; // aman dari batas panjang URL PostgREST untuk UUID
let activeRenderToken = 0;
let activeSearchToken = 0;
let searchDebounceTimer = null;
let activeKategoriFilter = 'ALL';
let activeClientFilter = 'ALL';
let myDailyLogs = [];
let colActiveTab = 'rute';

// === STATE KOMPRESI FOTO & PREVIEW ===
let selectedBuktiFile = null;
let buktiPreviewUrl = null;
let buktiCompressPromise = null;
let buktiSelectToken = 0;

let selectedDailyLogFile = null;
let dailyLogPreviewUrl = null;
let dailyLogCompressPromise = null;
let dailyLogSelectToken = 0;

function formatFileSize(bytes) {
    if (!bytes || bytes <= 0) return '0 KB';
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function compressImageFile(file, {
    maxDimension = 1280,
    quality = 0.72,
    maxBytes = 350 * 1024,
    minDimension = 800
} = {}) {
    if (!file) return file;
    const isImageMime = file.type && file.type.startsWith('image/');
    const isImageExt = /\.(jpe?g|png|webp|bmp|heic|heif)$/i.test(file.name || '');
    if (!isImageMime && !isImageExt) return file;
    if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file;

    const loadImage = (src) => new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Gagal membaca gambar'));
        img.src = src;
    });

    const canvasToBlob = (canvas, q) => new Promise((resolve) => {
        canvas.toBlob((blob) => resolve(blob), 'image/jpeg', q);
    });

    let srcUrl = null;
    try {
        srcUrl = URL.createObjectURL(file);
        const img = await loadImage(srcUrl);

        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) return file;

        const drawScaled = (targetMax) => {
            const scale = Math.min(1, targetMax / Math.max(w, h));
            const dw = Math.max(1, Math.round(w * scale));
            const dh = Math.max(1, Math.round(h * scale));
            const canvas = document.createElement('canvas');
            canvas.width = dw;
            canvas.height = dh;
            const ctx = canvas.getContext('2d');
            if (!ctx) return null;
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, dw, dh);
            ctx.drawImage(img, 0, 0, dw, dh);
            return canvas;
        };

        const canvas = drawScaled(maxDimension);
        if (!canvas) return file;

        let blob = await canvasToBlob(canvas, quality);
        if (!blob) return file;

        if (blob.size > maxBytes) {
            const q2 = await canvasToBlob(canvas, 0.56);
            if (q2 && q2.size < blob.size) blob = q2;
        }
        if (blob.size > maxBytes && Math.max(w, h) > minDimension) {
            const smallCanvas = drawScaled(Math.max(minDimension, Math.round(maxDimension * 0.78)));
            if (smallCanvas) {
                const bSmall = await canvasToBlob(smallCanvas, 0.55);
                if (bSmall && bSmall.size < blob.size) blob = bSmall;
            }
        }

        if (blob.size >= file.size && file.type === 'image/jpeg' && Math.max(w, h) <= maxDimension) {
            return file;
        }

        const baseName = (file.name || 'foto').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_');
        return new File([blob], `${baseName}.jpg`, {
            type: 'image/jpeg',
            lastModified: Date.now()
        });
    } catch (err) {
        console.warn('Kompresi foto dilewati (pakai file asli):', err.message);
        return file;
    } finally {
        if (srcUrl) URL.revokeObjectURL(srcUrl);
    }
}

function resetBuktiFotoUI() {
    buktiSelectToken++;
    selectedBuktiFile = null;
    buktiCompressPromise = null;
    if (buktiPreviewUrl) {
        URL.revokeObjectURL(buktiPreviewUrl);
        buktiPreviewUrl = null;
    }
    const camEl = document.getElementById('foto_bukti');
    const galEl = document.getElementById('foto_bukti_galeri');
    if (camEl) camEl.value = '';
    if (galEl) galEl.value = '';
    const imgEl = document.getElementById('previewFotoBukti');
    if (imgEl) {
        imgEl.src = '';
        imgEl.classList.add('hidden');
    }
    const iconEl = document.getElementById('iconFotoBukti');
    if (iconEl) iconEl.classList.remove('hidden');
    const lblEl = document.getElementById('labelFoto');
    if (lblEl) lblEl.innerHTML = 'Tap untuk Buka Kamera<br>(Otomatis Dikompres)';
}

function resetDailyLogFotoUI() {
    dailyLogSelectToken++;
    selectedDailyLogFile = null;
    dailyLogCompressPromise = null;
    if (dailyLogPreviewUrl) {
        URL.revokeObjectURL(dailyLogPreviewUrl);
        dailyLogPreviewUrl = null;
    }
    const camEl = document.getElementById('dl_foto');
    const galEl = document.getElementById('dl_foto_galeri');
    if (camEl) camEl.value = '';
    if (galEl) galEl.value = '';
    const imgEl = document.getElementById('dl_foto_preview');
    if (imgEl) {
        imgEl.src = '';
        imgEl.classList.add('hidden');
    }
    const lblEl = document.getElementById('dl_foto_label');
    if (lblEl) lblEl.innerText = '📷 Tap untuk Buka Kamera (Auto Kompres)';
}




// Cek Sesi Login
if (localStorage.getItem('logged_in') !== 'true' || localStorage.getItem('user_role') !== 'collector') {
    window.location.href = 'login.html';
} else {
    const collectorName = localStorage.getItem('user_name') || 'Collector';
    document.getElementById('welcomeCollector').innerText = `Halo, ${collectorName}!`;
    loadCollectorTasks();
}

window.logout = function() {
    localStorage.clear();
    window.location.href = 'login.html';
}

// ==========================================
// HELPER PEMBACA DATA SESUAI TEMPLATE
// ==========================================
function isValidVal(val) {
    if (val === undefined || val === null) return false;
    const str = String(val).trim();
    return str !== '' && str !== '0' && str !== '.' && str !== '-';
}

// 2. Format WO menjadi 3 digit angka
function formatWO3Digit(val) {
    if (!isValidVal(val)) return '-';
    const num = Number(String(val).replace(/,/g, '.').replace(/[^\d.-]/g, ''));
    if (isNaN(num)) return String(val).trim();
    const rounded = Math.max(0, Math.round(num));
    return String(rounded).padStart(3, '0');
}

// 3. Format tampilan tanggal START / END (DD/MM/YYYY)
function formatDateDDMMYYYYDisplay(val) {
    if (!isValidVal(val)) return '-';
    if (typeof val === 'number' && val > 20000 && val < 90000) {
        const utcDays = Math.floor(val - 25569);
        const dt = new Date(utcDays * 86400 * 1000);
        return `${String(dt.getUTCDate()).padStart(2, '0')}/${String(dt.getUTCMonth() + 1).padStart(2, '0')}/${dt.getUTCFullYear()}`;
    }
    const str = String(val).trim();
    if (/^\d{5}$/.test(str)) {
        const numVal = Number(str);
        if (numVal > 20000 && numVal < 90000) return formatDateDDMMYYYYDisplay(numVal);
    }
    const isoMatch = str.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})(?:[T\s].*)?$/);
    if (isoMatch) {
        return `${isoMatch[3].padStart(2, '0')}/${isoMatch[2].padStart(2, '0')}/${isoMatch[1]}`;
    }
    const dmyMatch = str.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})(?:\s.*)?$/);
    if (dmyMatch) {
        const y = dmyMatch[3].length === 2 ? `20${dmyMatch[3]}` : dmyMatch[3];
        return `${dmyMatch[1].padStart(2, '0')}/${dmyMatch[2].padStart(2, '0')}/${y}`;
    }
    return str;
}

function getDebiturName(db, sumberTabel) {
    if (sumberTabel === 'excel_debitur' && db.debitur) {
        const raw = db.debitur;
        const keys = Object.keys(raw);
        const priority = ['nama nasabah', 'nama debitur', 'nama customer', 'nama', 'name'];
        for (const target of priority) {
            const found = keys.find(k => k.trim().toLowerCase() === target);
            if (found && isValidVal(raw[found])) return String(raw[found]).trim();
        }
        const fallback = keys.find(k => {
            const lk = k.trim().toLowerCase();
            return (lk.includes('nama') || lk.includes('name')) &&
                   !lk.includes('kantor') && !lk.includes('ec') && !lk.includes('ibu') && !lk.includes('mother');
        });
        if (fallback && isValidVal(raw[fallback])) return String(raw[fallback]).trim();
    }
    return db.name || 'Tanpa Nama';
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

    // 2. Cari alamat kedua / lainnya (MAIN = Alamat Utama) agar bisa tampil 2-2nya bila berbeda
    const otherCandidates = [];
    const namedOtherCols = [
        ['MAIN', 'Alamat Utama'],
        ['MAIN ADDRESS', 'Alamat Utama'],
        ['MAIN ALAMAT', 'Alamat Utama'],
        ['ALAMAT MAIN', 'Alamat Utama'],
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
    const otherIsUtama = otherLabel === 'Alamat Utama';
    let primaryLabel = '';
    let primaryAddr = '';
    let secondaryLabel = '';
    let secondaryAddr = '';

    if (hasBoth) {
        if (otherIsUtama) {
            primaryLabel = 'Alamat Utama';
            primaryAddr = alamatOtherFull;
            secondaryLabel = 'Alamat KTP';
            secondaryAddr = alamatKtpFull;
        } else {
            primaryLabel = 'Alamat KTP';
            primaryAddr = alamatKtpFull;
            secondaryLabel = otherLabel || 'Alamat Lain';
            secondaryAddr = alamatOtherFull;
        }
    } else if (alamatKtpFull) {
        primaryLabel = 'Alamat KTP';
        primaryAddr = alamatKtpFull;
    } else if (alamatOtherFull) {
        primaryLabel = otherLabel || 'Alamat Lengkap';
        primaryAddr = alamatOtherFull;
    }

    let combinedText = '';
    if (hasBoth) {
        combinedText = `${primaryLabel}: ${primaryAddr} | ${secondaryLabel}: ${secondaryAddr}`;
    } else if (primaryAddr) {
        combinedText = primaryAddr;
    } else {
        combinedText = extraWilayah.filter(Boolean).join(', ');
    }

    return {
        kelTemplate,
        kecTemplate,
        kotaTemplate,
        posTemplate,
        hasBoth,
        primaryLabel: primaryLabel || 'Alamat Lengkap',
        primaryAddr,
        secondaryLabel,
        secondaryAddr,
        combinedText,
        mapsQuery: primaryAddr || secondaryAddr || extraWilayah.filter(Boolean).join(', ') || ''
    };
}


// 4. Ekstrak User ID / No. Kartu & Debitur ID untuk tampil di depan seperti nama
function getDebiturIdentifiers(db, contactInfo) {
    return extractDualIdentifiers(contactInfo, db ? db.nik : null, isValidVal);
}

function getDebiturCardOrAccountNo(db, contactInfo) {
    const dual = getDebiturIdentifiers(db, contactInfo);
    return dual.userIdCard !== '-' ? dual.userIdCard : dual.debiturId;
}

// 6. Total Tagihan di data collector = Outstanding Amount (fallback jika kolom OS tidak ada)
function getDebiturAmount(contactInfo) {
    if (!contactInfo || typeof contactInfo !== 'object') return 0;

    const osAmount = getOutstandingAmountFromObj(contactInfo);
    if (osAmount !== null) return osAmount;

    const entries = Object.entries(contactInfo);
    const fallbackPriority = ['total terutang', 'total_terutang', 'tagihan', 'principal', 'installment', 'limit', 'amount'];
    for (const target of fallbackPriority) {
        const found = entries.find(([k, v]) => {
            const nk = normalizeKeyForMatch(k);
            if (/\b(date|tgl|tanggal|dt|payment|pay|paid|min|minimum)\b/.test(nk)) return false;
            return (nk === target || (target !== 'amount' && nk.includes(target))) && isValidVal(v);
        });
        if (found) {
            const num = parseNominalNumber(found[1]);
            if (num !== null) return num;
        }
    }
    return 0;
}

function normalizeIndoPhone(raw) {
    if (!isValidVal(raw)) return { raw: '', display: '', waDigits: '', telDigits: '' };
    const str = String(raw).trim();
    const firstPart = str.split(/[\/,;|]+/).map(s => s.trim()).find(s => s.replace(/\D/g, '').length >= 7) || str;
    const digits = firstPart.replace(/\D/g, '');
    if (!digits) return { raw: str, display: str, waDigits: '', telDigits: '' };

    const isMulti = firstPart !== str && str.replace(/\D/g, '').length > digits.length + 2;
    let waDigits = digits;
    let telDigits = digits;
    let displaySingle = firstPart;

    if (digits.startsWith('0')) {
        waDigits = '62' + digits.slice(1);
        telDigits = digits;
        displaySingle = digits;
    } else if (digits.startsWith('62')) {
        waDigits = digits;
        telDigits = '0' + digits.slice(2);
        displaySingle = '0' + digits.slice(2);
    } else if (/^8\d{7,13}$/.test(digits)) {
        waDigits = '62' + digits;
        telDigits = '0' + digits;
        displaySingle = '0' + digits;
    }
    return { raw: str, display: isMulti ? str : displaySingle, waDigits, telDigits };
}

function isDebiturHpKey(rawKey) {
    const nk = normalizeKeyForMatch(rawKey);
    if (/\b(kantor|office|ec|emergency|perusahaan|kerja|keluarga|saudara|pasangan|ibu|ayah|suami|istri|referensi|ref|penjamin)\b/.test(nk)) {
        return false;
    }
    return /^(hp|no\s*hp|nomor\s*hp|hp\s*debitur|hp\s*nasabah|no\s*hp\s*debitur|no\s*hp\s*nasabah|handphone|mobile|phone|no\s*telp|no\s*telepon|telepon|telp|wa|whatsapp|no\s*wa|no\s*whatsapp)$/.test(nk)
        || /\b(hp|whatsapp|handphone|mobile)\b/.test(nk);
}

function getDebiturPhoneInfo(contactInfo) {
    if (!contactInfo || typeof contactInfo !== 'object') {
        return { key: null, raw: '', display: '', waDigits: '', telDigits: '' };
    }
    const keys = Object.keys(contactInfo);
    const priority = ['hp', 'no hp', 'hp debitur', 'hp nasabah', 'no whatsapp', 'whatsapp', 'no wa', 'wa', 'handphone', 'mobile', 'telepon', 'telp', 'phone'];
    for (const target of priority) {
        const found = keys.find(k => {
            const nk = normalizeKeyForMatch(k);
            if (/\b(kantor|office|ec|emergency|perusahaan|kerja|keluarga|saudara|pasangan|ibu|ayah|suami|istri|referensi|ref|penjamin)\b/.test(nk)) return false;
            return nk === target;
        });
        if (found && isValidVal(contactInfo[found])) {
            return { key: found, ...normalizeIndoPhone(contactInfo[found]) };
        }
    }
    const fallback = keys.find(k => isDebiturHpKey(k) && isValidVal(contactInfo[k]));
    if (fallback) {
        return { key: fallback, ...normalizeIndoPhone(contactInfo[fallback]) };
    }
    return { key: null, raw: '', display: '', waDigits: '', telDigits: '' };
}

function getDebiturPhone(contactInfo) {
    return getDebiturPhoneInfo(contactInfo).display;
}

function getDebiturFullAddress(db, contactInfo) {
    const addrInfo = extractDualAddresses(contactInfo, db ? db.alamat_lengkap : null, isValidVal);
    return addrInfo.combinedText || '-';
}

// ==========================================
// HELPER FITUR BARU (START/END, DISKON, BARU/PERPANJANG/CICIL, ESCAPE)
// ==========================================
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
    const startVal = (startKey && isValidVal(data[startKey])) ? (formatDateDisplayValue(data[startKey]) || formatDateDDMMYYYYDisplay(data[startKey])) : '-';
    const endVal = (endKey && isValidVal(data[endKey])) ? (formatDateDisplayValue(data[endKey]) || formatDateDDMMYYYYDisplay(data[endKey])) : '-';
    return { start: startVal, end: endVal, hasAny: startVal !== '-' || endVal !== '-' };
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

function isTaskSudahCicil(task) {
    if (!task) return false;
    const kat = String(task.kategori_penugasan || '').trim().toLowerCase();
    const stat = String(task.status || '').toLowerCase();
    return kat === 'sudah cicil' || stat.includes('sebagian') || stat.includes('cicil');
}

function isTaskPerpanjang(task) {
    if (!task) return false;
    return String(task.kategori_penugasan || '').trim().toLowerCase() === 'perpanjang';
}

function getKategoriBadgeHtml(task) {
    if (isTaskSudahCicil(task)) {
        return `<span class="text-[9px] font-black text-blue-700 bg-blue-50 px-2 py-0.5 rounded uppercase tracking-wider border border-blue-200">💸 Sudah Cicil</span>`;
    }
    if (isTaskPerpanjang(task)) {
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

function buildDiskonBoxHtml(db) {
    if (!hasLunasDiskon(db)) return '';
    const nom = (db.lunas_diskon_nominal !== null && db.lunas_diskon_nominal !== undefined && Number(db.lunas_diskon_nominal) > 0)
        ? formatRupiahDisplay(db.lunas_diskon_nominal)
        : '';
    const ket = db.lunas_diskon_keterangan ? String(db.lunas_diskon_keterangan).trim() : '';
    return `<div class="bg-emerald-50 border border-emerald-300 rounded-xl px-3 py-2 mb-2.5">
        <p class="text-[9px] font-black text-emerald-700 uppercase tracking-widest">🏷️ Penawaran Lunas Diskon</p>
        ${nom ? `<p class="text-[13px] font-black text-emerald-900 mt-0.5">${escapeHtmlText(nom)}</p>` : ''}
        ${ket ? `<p class="text-[10px] font-semibold text-emerald-800 leading-snug mt-0.5">${escapeHtmlText(ket)}</p>` : ''}
    </div>`;
}

function buildStartEndBoxHtml(rawData, tenggatWaktu = null) {
    const se = extractStartEnd(rawData);
    const hasTenggat = Boolean(tenggatWaktu);
    if (!se.hasAny && !hasTenggat) return '';
    return `<div class="flex flex-wrap gap-1.5 mb-2.5 text-[9px] font-black">` +
        (se.hasAny ? `<span class="bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded">📅 START: ${escapeHtmlText(se.start)}</span><span class="bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 rounded">🏁 END: ${escapeHtmlText(se.end)}</span>` : '') +
        (hasTenggat ? `<span class="bg-indigo-50 text-indigo-700 border border-indigo-200 px-2 py-0.5 rounded">🔄 Perpanjang s/d: ${escapeHtmlText(formatDateIndoShort(tenggatWaktu))}</span>` : '') +
    `</div>`;
}


// ==========================================
// 1. TARIK DATA DARI SUPABASE
// ==========================================
function escapeHtmlText(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function getTaskCacheKey(task) {
    return `${task.sumber_tabel || 'excel_debitur'}:${String(task.debitur_id)}`;
}

function attachDebiturMeta(task, debiturDetail) {
    if (!debiturDetail) {
        task.detail_debitur = null;
        task.search_name = '';
        task._detailMissing = true;
        return;
    }
    const dName = getDebiturName(debiturDetail, task.sumber_tabel);
    const cInfo = task.sumber_tabel === 'excel_debitur' ? debiturDetail.debitur : debiturDetail.contact_info;
    const dualId = getDebiturIdentifiers(debiturDetail, cInfo);
    const hpInfoMeta = getDebiturPhoneInfo(cInfo);
    const extraTokens = [dName, dualId.userIdCard, dualId.debiturId, hpInfoMeta.display, hpInfoMeta.raw, debiturDetail.nik || '', debiturDetail.client || ''];

    if (cInfo && typeof cInfo === 'object') {
        for (const [k, v] of Object.entries(cInfo)) {
            if (!isValidVal(v)) continue;
            const lk = k.trim().toLowerCase();
            if (/(user|userid|kartu|card|nik|nasabah|debitur|debtor|cif|akun|nama|name)/.test(lk) &&
                !/(kantor|office|ec|emergency|ibu|mother|alamat|address)/.test(lk)) {
                extraTokens.push(String(v));
            }
        }
    }

    const joined = extraTokens.join(' ').toLowerCase();
    const compact = joined.replace(/[\s\-\/._]+/g, '');
    task.detail_debitur = debiturDetail;
    task.client_name = debiturDetail.client || task.client_name || '-';
    task.search_name = `${joined} ${compact}`;
    task._detailMissing = false;
}


async function fetchAllAssignments(userId) {
    let allData = [];
    let from = 0;
    const step = 1000;
    let totalCount = null;

    while (true) {
        const selectOpts = totalCount === null ? { count: 'exact' } : {};
        const { data, error, count } = await supabase
            .from('penugasan_kolektor')
            .select('*', selectOpts)
            .eq('collector_id', userId)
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

async function ensureDetailsLoaded(tasks, { onProgress = null, shouldAbort = null } = {}) {
    const missingByTable = new Map();
    const tasksNeedingAttach = [];

    for (const task of tasks) {
        const key = getTaskCacheKey(task);
        if (debiturCache.has(key)) {
            if (!task.detail_debitur && !task._detailMissing) {
                attachDebiturMeta(task, debiturCache.get(key));
            }
            continue;
        }
        tasksNeedingAttach.push(task);
        if (!task.sumber_tabel || !task.debitur_id) {
            debiturCache.set(key, null);
            continue;
        }
        if (!missingByTable.has(task.sumber_tabel)) {
            missingByTable.set(task.sumber_tabel, new Set());
        }
        missingByTable.get(task.sumber_tabel).add(String(task.debitur_id));
    }

    let totalUnique = 0;
    for (const idSet of missingByTable.values()) totalUnique += idSet.size;
    let fetchedUnique = 0;

    for (const [tableName, idSet] of missingByTable.entries()) {
        const ids = Array.from(idSet);
        for (let i = 0; i < ids.length; i += DETAIL_CHUNK_SIZE) {
            if (typeof shouldAbort === 'function' && shouldAbort()) return false;

            const chunkIds = ids.slice(i, i + DETAIL_CHUNK_SIZE);
            const { data, error } = await supabase
                .from(tableName)
                .select('*')
                .in('id', chunkIds);

            if (error) throw error;

            const foundMap = new Map();
            for (const row of (data || [])) {
                foundMap.set(String(row.id), row);
            }
            for (const id of chunkIds) {
                debiturCache.set(`${tableName}:${String(id)}`, foundMap.get(String(id)) || null);
            }

            fetchedUnique += chunkIds.length;
            if (typeof onProgress === 'function') {
                onProgress(fetchedUnique, totalUnique);
            }
        }
    }

    for (const task of tasksNeedingAttach) {
        const key = getTaskCacheKey(task);
        if (debiturCache.has(key)) {
            attachDebiturMeta(task, debiturCache.get(key));
        }
    }
    return true;
}

async function loadTaskClientMeta(tasks) {
    const byTable = new Map();
    for (const t of tasks) {
        const tbl = t.sumber_tabel || 'excel_debitur';
        if (!t.debitur_id) continue;
        if (!byTable.has(tbl)) byTable.set(tbl, new Set());
        byTable.get(tbl).add(String(t.debitur_id));
    }
    const clientMap = new Map();
    for (const [tbl, idSet] of byTable.entries()) {
        const ids = Array.from(idSet);
        for (let i = 0; i < ids.length; i += 60) {
            const chunk = ids.slice(i, i + 60);
            const { data, error } = await supabase.from(tbl).select('id, client').in('id', chunk);
            if (error) {
                console.warn('Gagal muat daftar client (chunk 60), coba ulang per 20:', error.message);
                for (let j = 0; j < chunk.length; j += 20) {
                    const sub = chunk.slice(j, j + 20);
                    const { data: sData, error: sErr } = await supabase.from(tbl).select('id, client').in('id', sub);
                    if (sErr) { console.warn('Gagal muat client sub-chunk:', sErr.message); continue; }
                    for (const r of (sData || [])) {
                        clientMap.set(`${tbl}:${String(r.id)}`, (r.client || '').trim() || '-');
                    }
                }
                continue;
            }
            for (const r of (data || [])) {
                clientMap.set(`${tbl}:${String(r.id)}`, (r.client || '').trim() || '-');
            }
        }
    }
    for (const t of tasks) {
        const key = getTaskCacheKey(t);
        t.client_name = clientMap.get(key) || (t.detail_debitur && t.detail_debitur.client) || '-';
    }
}

function populateClientDropdown() {
    const sel = document.getElementById('filterClient');
    if (!sel) return;
    const countMap = new Map();
    for (const t of globalTasks) {
        const c = (t.client_name || '-').trim();
        countMap.set(c, (countMap.get(c) || 0) + 1);
    }
    const sorted = Array.from(countMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    const prev = activeClientFilter;
    sel.innerHTML = `<option value="ALL">🏢 Semua Client / Bank (${globalTasks.length})</option>`;
    for (const [cName, cnt] of sorted) {
        sel.innerHTML += `<option value="${escapeHtmlText(cName)}">${escapeHtmlText(cName)} (${cnt})</option>`;
    }
    if (prev !== 'ALL' && countMap.has(prev)) sel.value = prev;
    else { activeClientFilter = 'ALL'; sel.value = 'ALL'; }
}

function updateKategoriChipCounts() {
    const baseByClient = activeClientFilter === 'ALL'
        ? globalTasks
        : globalTasks.filter(t => String(t.client_name || '-') === activeClientFilter);

    const cntAll = baseByClient.length;
    const cntBaru = baseByClient.filter(t => isTaskNewThisMonth(t)).length;
    const cntPerp = baseByClient.filter(t => isTaskPerpanjang(t)).length;
    const cntCicil = baseByClient.filter(t => isTaskSudahCicil(t)).length;

    const s = (id, v) => { const el = document.getElementById(id); if (el) el.innerText = v; };
    s('cntKatAll', cntAll);
    s('cntKatBaru', cntBaru);
    s('cntKatPerpanjang', cntPerp);
    s('cntKatCicil', cntCicil);
}

window.refreshCollectorTasks = async function() {
    debiturCache.clear();
    await loadCollectorTasks();
    if (colActiveTab === 'dailylog') await loadCollectorDailyLogs();
};

async function loadCollectorTasks() {
    const userId = localStorage.getItem('user_id');
    const taskList = document.getElementById('task-list');
    const pagWrapper = document.getElementById('pagination-wrapper');

    debiturCache.clear();

    try {
        const assignments = await fetchAllAssignments(userId);

        if (!assignments || assignments.length === 0) {
            globalTasks = [];
            filteredTasks = [];
            document.getElementById('badgeTugasCount').innerText = `0 KASUS`;
            populateClientDropdown();
            updateKategoriChipCounts();
            taskList.innerHTML = `<div class="col-span-full p-8 text-center text-slate-400 font-bold text-sm bg-white rounded-2xl border border-slate-200">Belum ada tugas penagihan untuk Anda.</div>`;
            pagWrapper.classList.add('hidden');
            return;
        }

        const finalTasks = assignments.map(task => ({
            ...task,
            detail_debitur: null,
            client_name: '-',
            search_name: '',
            _detailMissing: false
        }));

        finalTasks.sort((a, b) => {
            if (a.status === 'Ditugaskan' && b.status !== 'Ditugaskan') return -1;
            if (a.status !== 'Ditugaskan' && b.status === 'Ditugaskan') return 1;
            const ta = a.tenggat_waktu ? new Date(a.tenggat_waktu).getTime() : Infinity;
            const tb = b.tenggat_waktu ? new Date(b.tenggat_waktu).getTime() : Infinity;
            if (ta !== tb) return (isNaN(ta) ? Infinity : ta) - (isNaN(tb) ? Infinity : tb);
            return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
        });

        await loadTaskClientMeta(finalTasks);

        globalTasks = finalTasks;
        populateClientDropdown();
        updateKategoriChipCounts();

        const searchEl = document.getElementById('searchClient');
        if (searchEl) searchEl.value = '';
        await filterLocalTasks();

    } catch (err) {
        taskList.innerHTML = `<div class="col-span-full p-8 text-center text-red-500 font-bold text-sm bg-white rounded-2xl border border-slate-200">Error Load: ${escapeHtmlText(err.message)}</div>`;
    }
}


// ==========================================
// FUNGSI PEMBANTU (BACKGROUND CARD & BADGE)
// ==========================================
function getCardBackground(status) {
    if (!status || status === 'Ditugaskan') return 'bg-white border-slate-200 hover:border-orange-300';
    if (status.includes('Janji')) return 'bg-orange-50/40 border-orange-200 hover:border-orange-400';
    if (status.includes('Sebagian')) return 'bg-blue-50/40 border-blue-200 hover:border-blue-400';
    if (status.includes('Lunas')) return 'bg-green-50/40 border-green-200 hover:border-green-400';
    if (status.includes('Titip')) return 'bg-amber-50/50 border-amber-300 hover:border-amber-400';
    return 'bg-red-50/40 border-red-200 hover:border-red-400';
}

function getStatusBadge(status) {
    if (!status || status === 'Ditugaskan') {
        return `<span class="text-[10px] font-black text-slate-500 bg-slate-100 px-2 py-0.5 rounded uppercase tracking-widest border border-slate-200">⏳ Belum Dikerjakan</span>`;
    }
    if (status.includes('Janji')) {
        return `<span class="text-[10px] font-black text-orange-600 bg-orange-50 px-2 py-0.5 rounded uppercase tracking-widest border border-orange-200">📅 Janji Bayar</span>`;
    }
    if (status.includes('Sebagian')) {
        return `<span class="text-[10px] font-black text-blue-600 bg-blue-50 px-2 py-0.5 rounded uppercase tracking-widest border border-blue-200">💸 Bayar Sebagian</span>`;
    }
    if (status.includes('Lunas')) {
        return `<span class="text-[10px] font-black text-green-600 bg-green-50 px-2 py-0.5 rounded uppercase tracking-widest border border-green-200">✅ LUNAS</span>`;
    }
    
    if (status.includes('Titip')) {
        return `<span class="text-[10px] font-black text-amber-700 bg-amber-50 px-2 py-0.5 rounded uppercase tracking-widest border border-amber-300">✉️ Titip Pesan</span>`;
    }
    return `<span class="text-[10px] font-black text-red-600 bg-red-50 px-2 py-0.5 rounded uppercase tracking-widest border border-red-200">❌ ${escapeHtmlText(status)}</span>`;
}

// ==========================================
// 2. PAGINATION & RENDER KARTU TUGAS
// ==========================================
window.prevTaskPage = function() {
    if (currentTaskPage > 1) {
        currentTaskPage--;
        renderTaskPage();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }
}

window.nextTaskPage = function() {
    const maxPage = Math.ceil(filteredTasks.length / tasksPerPage);
    if (currentTaskPage < maxPage) {
        currentTaskPage++;
        renderTaskPage();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }
}

window.switchCollectorTab = function(tab) {
    colActiveTab = tab;
    const tRute = document.getElementById('tab-rute');
    const tLog = document.getElementById('tab-dailylog');
    const bRute = document.getElementById('btnTabRute');
    const bLog = document.getElementById('btnTabDailyLog');

    if (tab === 'dailylog') {
        tRute?.classList.add('hidden');
        tLog?.classList.remove('hidden');
        bRute?.classList.remove('bg-[#0B1B3D]', 'text-white');
        bRute?.classList.add('text-slate-600');
        bLog?.classList.add('bg-[#0B1B3D]', 'text-white');
        bLog?.classList.remove('text-slate-600');

        const lbl = document.getElementById('dl_col_today_label');
        if (lbl) lbl.innerText = formatDateIndoShort(getLocalISODate());
        const dFilter = document.getElementById('dl_filter_date_col');
        if (dFilter && !dFilter.dataset.inited) {
            dFilter.value = getLocalISODate();
            dFilter.dataset.inited = '1';
        }
        loadCollectorDailyLogs();
    } else {
        tLog?.classList.add('hidden');
        tRute?.classList.remove('hidden');
        bLog?.classList.remove('bg-[#0B1B3D]', 'text-white');
        bLog?.classList.add('text-slate-600');
        bRute?.classList.add('bg-[#0B1B3D]', 'text-white');
        bRute?.classList.remove('text-slate-600');
    }
};

window.onClientFilterChange = function() {
    activeClientFilter = document.getElementById('filterClient')?.value || 'ALL';
    updateKategoriChipCounts();
    filterLocalTasks();
};

window.setKategoriFilter = function(kat) {
    activeKategoriFilter = kat;
    document.querySelectorAll('.kat-chip').forEach(btn => {
        const isActive = btn.getAttribute('data-kat') === kat;
        btn.classList.toggle('bg-[#0B1B3D]', isActive);
        btn.classList.toggle('text-white', isActive);
        btn.classList.toggle('border-[#0B1B3D]', isActive);
        btn.classList.toggle('bg-slate-50', !isActive);
    });
    filterLocalTasks();
};

function getClientAndKategoriFiltered() {
    return globalTasks.filter(t => {
        const matchClient = activeClientFilter === 'ALL' || String(t.client_name || '-').trim() === activeClientFilter;
        let matchKat = true;
        if (activeKategoriFilter === 'Baru') matchKat = isTaskNewThisMonth(t);
        else if (activeKategoriFilter === 'Perpanjang') matchKat = isTaskPerpanjang(t);
        else if (activeKategoriFilter === 'Sudah Cicil') matchKat = isTaskSudahCicil(t);
        return matchClient && matchKat;
    });
}

window.filterLocalTasks = function() {
    const keyword = (document.getElementById('searchClient')?.value || '').trim().toLowerCase();
    const compactKw = keyword.replace(/[\s\-\/._]+/g, '');
    const container = document.getElementById('task-list');
    const pagWrapper = document.getElementById('pagination-wrapper');

    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);

    const baseTasks = getClientAndKategoriFiltered();

    if (!keyword) {
        activeSearchToken++;
        filteredTasks = baseTasks;
        currentTaskPage = 1;
        return renderTaskPage();
    }

    const hasUncached = baseTasks.some(t => !debiturCache.has(getTaskCacheKey(t)));
    if (hasUncached) {
        pagWrapper.classList.add('hidden');
        container.innerHTML = `<div class="col-span-full p-8 text-center text-slate-400 font-bold text-sm bg-white rounded-2xl border border-slate-200">⏳ Menyiapkan pencarian "${escapeHtmlText(keyword)}"...</div>`;
    }

    searchDebounceTimer = setTimeout(async () => {
        const myToken = ++activeSearchToken;

        try {
            if (hasUncached) {
                const completed = await ensureDetailsLoaded(baseTasks, {
                    shouldAbort: () => myToken !== activeSearchToken,
                    onProgress: (done, total) => {
                        if (myToken !== activeSearchToken) return;
                        container.innerHTML = `<div class="col-span-full p-8 text-center text-slate-400 font-bold text-sm bg-white rounded-2xl border border-slate-200">⏳ Memuat indeks pencarian "${escapeHtmlText(keyword)}" (${done}/${total} data)...</div>`;
                    }
                });
                if (!completed || myToken !== activeSearchToken) return;
            }

            filteredTasks = baseTasks.filter(t => {
                const db = t.detail_debitur || {};
                const hay = (t.search_name || '');
                return hay.includes(keyword) ||
                    (compactKw && hay.includes(compactKw)) ||
                    (t.client_name && String(t.client_name).toLowerCase().includes(keyword)) ||
                    (db.client && String(db.client).toLowerCase().includes(keyword)) ||
                    (db.kecamatan && String(db.kecamatan).toLowerCase().includes(keyword)) ||
                    (db.kelurahan && String(db.kelurahan).toLowerCase().includes(keyword)) ||
                    (t.status && String(t.status).toLowerCase().includes(keyword));
            });

            currentTaskPage = 1;
            await renderTaskPage();
        } catch (err) {
            if (myToken !== activeSearchToken) return;
            container.innerHTML = `<div class="col-span-full p-8 text-center text-red-500 font-bold text-sm bg-white rounded-2xl border border-slate-200">Gagal mencari data: ${escapeHtmlText(err.message)}</div>`;
        }
    }, 300);
};

async function renderTaskPage() {
    const myRenderToken = ++activeRenderToken;
    const container = document.getElementById('task-list');
    const badgeCount = document.getElementById('badgeTugasCount');
    const pageInfo = document.getElementById('pageInfoTugas');
    const btnPrev = document.getElementById('btnPrevTugas');
    const btnNext = document.getElementById('btnNextTugas');
    const pagWrapper = document.getElementById('pagination-wrapper');

    const totalTasks = filteredTasks.length;
    badgeCount.innerText = `${totalTasks} KASUS`;

    if (totalTasks === 0) {
        container.innerHTML = `<div class="col-span-full p-8 text-center text-slate-400 font-bold text-sm bg-white rounded-2xl border border-slate-200">Tidak ada rute sesuai filter / pencarian.</div>`;
        pagWrapper.classList.add('hidden');
        return;
    }

    pagWrapper.classList.remove('hidden');

    const maxPage = Math.ceil(totalTasks / tasksPerPage);
    if (currentTaskPage > maxPage) currentTaskPage = maxPage;
    if (currentTaskPage < 1) currentTaskPage = 1;

    const startIdx = (currentTaskPage - 1) * tasksPerPage;
    const endIdx = Math.min(startIdx + tasksPerPage, totalTasks);
    const paginatedData = filteredTasks.slice(startIdx, endIdx);

    pageInfo.innerText = `HALAMAN ${currentTaskPage} DARI ${maxPage}`;
    btnPrev.disabled = true;
    btnNext.disabled = true;

    const needFetch = paginatedData.some(t => !debiturCache.has(getTaskCacheKey(t)));
    if (needFetch) {
        container.innerHTML = `<div class="col-span-full p-8 text-center text-slate-400 font-bold text-sm bg-white rounded-2xl border border-slate-200">⏳ Memuat halaman ${currentTaskPage} (${startIdx + 1}–${endIdx} dari ${totalTasks})...</div>`;
        try {
            const hadMissingClient = paginatedData.some(t => !t.client_name || t.client_name === '-');
            await ensureDetailsLoaded(paginatedData);
            if (hadMissingClient && paginatedData.some(t => t.client_name && t.client_name !== '-')) {
                populateClientDropdown();
            }
        } catch (err) {
            if (myRenderToken !== activeRenderToken) return;
            container.innerHTML = `<div class="col-span-full p-8 text-center text-red-500 font-bold text-sm bg-white rounded-2xl border border-slate-200">Gagal memuat halaman ${currentTaskPage}: ${escapeHtmlText(err.message)}</div>`;
            btnPrev.disabled = currentTaskPage === 1;
            btnNext.disabled = currentTaskPage === maxPage;
            return;
        }
        if (myRenderToken !== activeRenderToken) return;
    }

    btnPrev.disabled = currentTaskPage === 1;
    btnNext.disabled = currentTaskPage === maxPage;

    container.innerHTML = paginatedData.map((task) => {
        const db = task.detail_debitur;
        if (!db) {
            return `
                <div class="bg-slate-50 p-5 rounded-2xl border border-slate-200 flex flex-col justify-between">
                    <div class="flex justify-between items-start mb-2">
                        <span class="text-[9px] font-black text-slate-400 bg-slate-100 px-2 py-0.5 rounded uppercase tracking-widest border border-slate-200">DATA DIHAPUS</span>
                        ${getStatusBadge(task.status)}
                    </div>
                    <p class="text-xs font-bold text-slate-500">Data debitur ini sudah tidak tersedia di master database.</p>
                </div>
            `;
        }

        const namaDebitur = getDebiturName(db, task.sumber_tabel);
        const contactInfo = task.sumber_tabel === 'excel_debitur' ? db.debitur : db.contact_info;
        const { userIdCard, debiturId } = getDebiturIdentifiers(db, contactInfo);

        const numericAmount = getDebiturAmount(contactInfo);
        const formatRp = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(numericAmount);

        const hpInfo = getDebiturPhoneInfo(contactInfo);
        const linkWa = hpInfo.waDigits ? `https://wa.me/${hpInfo.waDigits}` : '';

        const kelDisplay = db.kelurahan || (contactInfo && isValidVal(contactInfo['KEL']) ? contactInfo['KEL'] : '');
        const kecDisplay = db.kecamatan || (contactInfo && isValidVal(contactInfo['KEC']) ? contactInfo['KEC'] : '');
        const kotaDisplay = db.kota_kabupaten || (contactInfo && isValidVal(contactInfo['KOTA']) ? contactInfo['KOTA'] : '');
        const arrLokasi = [kelDisplay, kecDisplay, kotaDisplay].filter(Boolean);
        const alamatSingkat = arrLokasi.length > 0 ? arrLokasi.join(', ') : 'Cek Detail Alamat';

        const badgeStatus = getStatusBadge(task.status);
        const badgeKat = getKategoriBadgeHtml(task);
        const isDikerjakan = task.status !== 'Ditugaskan';
        const btnText = isDikerjakan ? 'Edit ✏️' : 'Eksekusi ⚡';

        const btnStyle = isDikerjakan
            ? 'bg-slate-700 hover:bg-slate-800 border-slate-800'
            : 'bg-[#E65C00] hover:bg-orange-600 border-orange-700';

        const cardBgClass = getCardBackground(task.status);

        return `
            <div class="${cardBgClass} p-5 rounded-2xl border shadow-[0_2px_15px_-4px_rgba(0,0,0,0.05)] flex flex-col h-full transition-colors">
                <div class="flex flex-wrap justify-between items-start gap-1.5 mb-2.5">
                    <span class="text-[9px] font-black text-slate-500 bg-slate-100 px-2 py-0.5 rounded uppercase tracking-widest border border-slate-200">
                        🏢 ${escapeHtmlText(db.client || '-')}
                    </span>
                    <div class="flex flex-wrap gap-1 justify-end">${badgeKat}${badgeStatus}</div>
                </div>

                <!-- USER ID / NO. KARTU & DEBITUR ID -->
                <div class="bg-slate-100/90 border border-slate-200 rounded-xl px-3 py-2 mb-2.5 space-y-1.5">
                    <div>
                        <span class="text-[9px] font-black text-slate-500 uppercase tracking-wider block leading-none mb-0.5">💳 User ID / No. Kartu</span>
                        <p class="font-black text-[#0B1B3D] text-[13px] tracking-wide leading-tight break-all">${escapeHtmlText(userIdCard)}</p>
                    </div>
                    <div class="pt-1.5 border-t border-slate-200/80">
                        <span class="text-[9px] font-black text-slate-500 uppercase tracking-wider block leading-none mb-0.5">🆔 Debitur ID</span>
                        <p class="font-black text-[#0B1B3D] text-[13px] tracking-wide leading-tight break-all">${escapeHtmlText(debiturId)}</p>
                    </div>
                </div>

                <h3 class="font-black text-[#0B1B3D] text-[15px] uppercase leading-tight mb-1.5">${escapeHtmlText(namaDebitur)}</h3>

                <!-- HP DEBITUR -->
                <div class="bg-emerald-50/70 border border-emerald-200 rounded-xl px-3 py-1.5 mb-2.5 flex items-center justify-between gap-2">
                    <div class="min-w-0">
                        <span class="text-[9px] font-black text-emerald-700 uppercase tracking-wider block leading-none mb-0.5">📱 HP Debitur</span>
                        ${hpInfo.display
                            ? `<p class="font-black text-[#0B1B3D] text-[12px] tracking-wide leading-tight break-all">${escapeHtmlText(hpInfo.display)}</p>`
                            : `<p class="font-bold text-slate-400 text-[11px] leading-tight">-</p>`}
                    </div>
                    ${hpInfo.telDigits
                        ? `<a href="tel:${escapeHtmlText(hpInfo.telDigits)}" class="shrink-0 bg-white hover:bg-emerald-100 text-emerald-700 border border-emerald-300 rounded-lg px-2 py-1 text-[9px] font-black uppercase tracking-wider">Telp</a>`
                        : ''}
                </div>

                ${buildStartEndBoxHtml(contactInfo, task.tenggat_waktu)}
                ${buildDiskonBoxHtml(db)}
                ${task.catatan_admin ? `<div class="bg-amber-50 border border-amber-200 rounded-xl px-3 py-1.5 mb-2.5 text-[10px] font-bold text-amber-800">📌 Catatan Admin: ${escapeHtmlText(task.catatan_admin)}</div>` : ''}

                <div class="flex justify-between items-center mt-2 border-t border-slate-100 pt-3 mb-4 flex-1">
                    <div>
                        <p class="text-[10px] text-slate-400 font-bold uppercase tracking-wider mb-0.5">Total Tagihan</p>
                        <p class="text-[13px] font-black text-slate-700">${formatRp}</p>
                    </div>
                    <div class="text-right">
                        <p class="text-[10px] text-slate-400 font-bold uppercase tracking-wider mb-0.5">Area</p>
                        <p class="text-[11px] font-bold text-slate-600 truncate max-w-[120px]">${escapeHtmlText(alamatSingkat)}</p>
                    </div>
                </div>

                <div class="grid grid-cols-4 gap-2 mt-auto">
                    <button type="button" onclick="openModalDetailByTaskId('${escapeAttr(task.id)}')" class="col-span-2 bg-slate-100 text-slate-600 text-[10px] font-black rounded-xl uppercase tracking-widest hover:bg-slate-200 transition-all border border-slate-200 w-full py-3 shadow-sm">
                        🔍 Rincian
                    </button>
                    ${linkWa
                        ? `<a href="${escapeHtmlText(linkWa)}" target="_blank" rel="noopener" class="col-span-1 bg-green-50 text-green-600 border border-green-200 rounded-xl flex items-center justify-center hover:bg-green-100 transition-colors shadow-sm"><span class="text-xl leading-none pt-0.5">📞</span></a>`
                        : `<span class="col-span-1 bg-slate-50 text-slate-300 border border-slate-200 rounded-xl flex items-center justify-center cursor-not-allowed"><span class="text-xl leading-none pt-0.5">📞</span></span>`}
                    <button type="button" onclick="openModalEksekusiByTaskId('${escapeAttr(task.id)}')" class="col-span-1 text-white rounded-xl flex items-center justify-center transition-all active:scale-95 shadow-sm border w-full ${btnStyle}">
                        <span class="text-sm font-bold pt-0.5 text-white">${btnText}</span>
                    </button>
                </div>
            </div>
        `;
    }).join('');

    if (currentTaskPage < maxPage) {
        const nextSlice = filteredTasks.slice(endIdx, Math.min(endIdx + tasksPerPage, totalTasks));
        const nextNeedsFetch = nextSlice.some(t => !debiturCache.has(getTaskCacheKey(t)));
        if (nextNeedsFetch) {
            setTimeout(() => {
                if (myRenderToken !== activeRenderToken) return;
                ensureDetailsLoaded(nextSlice).catch(() => {});
            }, 250);
        }
    }
}


// ==========================================
// 3. LOGIKA MODAL RINCIAN (NO KARTU/DEBITUR PALING ATAS, BUKAN DI COLLECTOR FIELD)
// ==========================================
function formatTemplateLabel(rawKey) {
    const k = rawKey.trim().toUpperCase();
    const nk = normalizeKeyForMatch(rawKey);
    if (nk === 'user') return 'USER (USER ID)';
    if (nk === 'main' || nk === 'main address' || nk === 'main alamat') return 'ALAMAT UTAMA (MAIN)';
    if (nk === 'alamat main') return 'ALAMAT UTAMA';
    if (k === 'KOTA.1' || k === 'KOTA_1') return 'KOTA KANTOR';
    if (k === 'KODE POS.1' || k === 'KODE POS_1') return 'KODE POS KANTOR';
    if (k === 'KOTA.2' || k === 'KOTA_2') return 'KOTA EC';
    if (k === 'KODE POS.2' || k === 'KODE POS_2') return 'KODE POS EC';
    return k.replace(/_/g, ' ');
}

function formatVAValue(val) {
    const str = String(val).trim();
    if (str.startsWith('{') && str.endsWith('}')) {
        try {
            const vaObj = JSON.parse(str);
            return Object.entries(vaObj)
                .map(([bank, nomor]) => `<span class="block text-[10px] leading-snug"><span class="text-slate-400">${bank}:</span> ${nomor}</span>`)
                .join('');
        } catch (e) {
            return str;
        }
    }
    return str;
}

window.openModalDetailByTaskId = function(taskId) {
    const task = globalTasks.find(t => String(t.id) === String(taskId));
    if (!task || !task.detail_debitur) return;
    const db = task.detail_debitur;
    const nama = getDebiturName(db, task.sumber_tabel);
    const cInfo = task.sumber_tabel === 'excel_debitur' ? db.debitur : db.contact_info;
    const fullAlamat = getDebiturFullAddress(db, cInfo);
    const enc = encodeURIComponent(JSON.stringify(cInfo || {})).replace(/'/g, '%27');
    openModalDetail(nama, fullAlamat, enc, { db, task });
};

window.openModalEksekusiByTaskId = function(taskId) {
    const task = globalTasks.find(t => String(t.id) === String(taskId));
    if (!task) return;
    const nama = task.detail_debitur ? getDebiturName(task.detail_debitur, task.sumber_tabel) : 'Debitur';
    openModalEksekusi(task.id, nama);
};

window.openModalDetail = function(nama, alamat, jsonStrEncoded, extraMeta = null) {
    const infoData = JSON.parse(decodeURIComponent(jsonStrEncoded));
    const bannerEl = document.getElementById('detail_extra_banner');
    if (bannerEl) {
        const dbObj = extraMeta ? extraMeta.db : null;
        const tObj = extraMeta ? extraMeta.task : null;
        let bHtml = '';
        if (tObj) {
            const kb = getKategoriBadgeHtml(tObj);
            if (kb) bHtml += '<div class="flex flex-wrap gap-1.5">' + kb + '</div>';
        }
        bHtml += buildStartEndBoxHtml(infoData, tObj ? tObj.tenggat_waktu : null);
        if (dbObj) bHtml += buildDiskonBoxHtml(dbObj);
        if (tObj && tObj.catatan_admin) {
            bHtml += '<div class="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-[11px] font-bold text-amber-800">📌 Catatan Admin: ' + escapeHtmlText(tObj.catatan_admin) + '</div>';
        }
        bannerEl.innerHTML = bHtml;
        bannerEl.classList.toggle('hidden', !bHtml.trim());
    }

    document.getElementById('detail_nama').innerText = nama;

    const hpInfo = getDebiturPhoneInfo(infoData);
    const detailHpEl = document.getElementById('detail_hp_box');
    if (detailHpEl) {
        if (hpInfo.display) {
            const telBtn = hpInfo.telDigits
                ? `<a href="tel:${escapeHtmlText(hpInfo.telDigits)}" class="bg-slate-800 hover:bg-slate-900 text-white px-3 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider flex items-center gap-1 active:scale-95">📞 Telp</a>`
                : '';
            const waBtn = hpInfo.waDigits
                ? `<a href="https://wa.me/${escapeHtmlText(hpInfo.waDigits)}" target="_blank" rel="noopener" class="bg-green-600 hover:bg-green-700 text-white px-3 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider flex items-center gap-1 active:scale-95">💬 WA</a>`
                : '';
            detailHpEl.innerHTML = `
                <div class="flex items-center justify-between gap-2 flex-wrap">
                    <div class="min-w-0">
                        <p class="text-[9px] font-black text-emerald-700 uppercase tracking-widest mb-0.5">📱 No. HP Debitur</p>
                        <p class="text-sm font-black text-[#0B1B3D] tracking-wide break-all">${escapeHtmlText(hpInfo.display)}</p>
                    </div>
                    <div class="flex items-center gap-1.5 shrink-0">${telBtn}${waBtn}</div>
                </div>
            `;
        } else {
            detailHpEl.innerHTML = `
                <p class="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-0.5">📱 No. HP Debitur</p>
                <p class="text-xs font-bold text-slate-400">Belum tersedia</p>
            `;
        }
        detailHpEl.classList.remove('hidden');
    }

    const addrInfo = extractDualAddresses(infoData, alamat, isValidVal);
    const detailAlamatEl = document.getElementById('detail_alamat');
    if (addrInfo.hasBoth) {
        const maps1 = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addrInfo.primaryAddr)}`;
        const maps2 = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addrInfo.secondaryAddr)}`;
        detailAlamatEl.innerHTML =
            `<span class="block"><span class="flex items-center justify-between gap-2 mb-0.5"><span class="text-[9px] font-black text-emerald-700 uppercase tracking-wider">${escapeHtmlText(addrInfo.primaryLabel)}</span><a href="${escapeHtmlText(maps1)}" target="_blank" rel="noopener" class="text-[9px] font-black text-blue-600 hover:underline">📍 Maps</a></span>${escapeHtmlText(addrInfo.primaryAddr)}</span>` +
            `<span class="block mt-2 pt-2 border-t border-slate-100"><span class="flex items-center justify-between gap-2 mb-0.5"><span class="text-[9px] font-black text-blue-700 uppercase tracking-wider">${escapeHtmlText(addrInfo.secondaryLabel)}</span><a href="${escapeHtmlText(maps2)}" target="_blank" rel="noopener" class="text-[9px] font-black text-blue-600 hover:underline">📍 Maps</a></span>${escapeHtmlText(addrInfo.secondaryAddr)}</span>`;
    } else if (addrInfo.primaryAddr) {
        detailAlamatEl.innerHTML =
            `<span class="block"><span class="block text-[9px] font-black text-emerald-700 uppercase tracking-wider mb-0.5">${escapeHtmlText(addrInfo.primaryLabel)}</span>${escapeHtmlText(addrInfo.primaryAddr)}</span>`;
    } else {
        detailAlamatEl.innerText = alamat || '-';
    }

    const btnMaps = document.getElementById('btn_maps_link');
    const queryMaps = addrInfo.mapsQuery || (alamat && alamat !== '-' ? alamat.replace(/^Alamat\s+[^:]+:\s*/i, '') : '') || (nama + ' ' + (infoData.KOTA || infoData.KEC || infoData.KECAMATAN || ''));
    if (btnMaps) {
        btnMaps.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(queryMaps)}`;
        btnMaps.innerHTML = addrInfo.primaryLabel === 'Alamat Utama'
            ? `<span class="text-base">📍</span> LACAK ALAMAT UTAMA`
            : `<span class="text-base">📍</span> LACAK DI GOOGLE MAPS`;
    }

    const listContainer = document.getElementById('detail_json_list');

    let htmlIdentitasAtas = '';
    let htmlTagihan = '';
    let htmlPribadi = '';
    let htmlAlamatMain = '';
    let htmlAlamat = '';
    let htmlKantor = '';
    let htmlEC = '';
    let htmlStartRow = '';
    let htmlEndRow = '';
    let htmlCollectorField = '';

    for (const [key, value] of Object.entries(infoData)) {
        const lowerKey = key.trim().toLowerCase();
        const nk = normalizeKeyForMatch(key);
        if (lowerKey === 'nama nasabah' || lowerKey === 'nama' || lowerKey === 'name' || lowerKey === '_sumber') continue;

        const fieldType = classifyFieldFormat(key, value);
        const isDupLastPay = /[._]\d+$/.test(key.trim()) && /^(last\s*pay(?:ment)?)$/.test(nk);

        let cleanKey = formatTemplateLabel(key);
        if (isDupLastPay) {
            cleanKey = nk.toUpperCase() + (fieldType === 'date' ? ' (TGL)' : ' (RP)');
        }

        let cleanValue = (value !== undefined && value !== null && String(value).trim() !== '') ? String(value).trim() : '-';
        let isRawHtmlValue = false;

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
        } else if (isDebiturHpKey(key) && cleanValue !== '-') {
            const normHp = normalizeIndoPhone(value);
            if (normHp.display) cleanValue = normHp.display;
        }

        if (lowerKey === 'va' && cleanValue !== '-') {
            cleanValue = formatVAValue(cleanValue);
            isRawHtmlValue = true;
        }

        const displayValue = isRawHtmlValue ? cleanValue : escapeHtmlText(cleanValue);
        const rowHtml = `
            <div class="flex justify-between py-2.5 border-b border-slate-100 last:border-0 items-start hover:bg-slate-50 transition-colors px-1 gap-2">
                <span class="text-[10px] font-bold text-slate-400 w-[42%] break-words leading-tight">${escapeHtmlText(cleanKey)}</span>
                <span class="text-[11px] font-black text-slate-700 w-[58%] text-right break-words leading-tight">${displayValue}</span>
            </div>
        `;

        if (/^(start|start\s*date|tgl\s*start|tanggal\s*start)$/.test(nk)) {
            htmlStartRow += rowHtml;
            continue;
        }
        if (/^(end|end\s*date|tgl\s*end|tanggal\s*end)$/.test(nk)) {
            htmlEndRow += rowHtml;
            continue;
        }
        if (hpInfo.key && key === hpInfo.key) {
            continue;
        }

        if (nk === 'user' || nk === 'user no' || nk === 'no user' ||
            lowerKey.match(/^(no\s*nasabah\/?\s*no\s*kartu|no\s*kartu|no\s*nasabah|no\s*debitur|no\s*akun|debtor|debtor\s*id|debitur\s*id|id\s*debitur|user\s*id|userid|user_id|nik|cif|customer\s*id|cust\s*id|card\s*no|card\s*number)$/) ||
            lowerKey.includes('no kartu') || lowerKey.includes('no nasabah') || lowerKey.includes('no debitur') ||
            lowerKey.includes('debitur id') || lowerKey.includes('debtor id') || lowerKey.includes('id debitur') ||
            lowerKey.includes('user id') || lowerKey.includes('userid')) {
            htmlIdentitasAtas += rowHtml;
        }
        else if (lowerKey.match(/^(os|outstanding|principal|limit|dpd|lpa|lpd|lpc|tenor|va|kartu|sum\s*pay|open\s*date|tahun\s*wo|bln\s*wo|wo|aktifasi|aktivasi|activation|active\s*date|act\s*date|expired|expiry|exp\s*date|valid\s*thru|masa\s*berlaku|ass?ig?n?(?:ment|met)?\s*date|assign(?:ed)?\s*date|last\s*pay|transaction|transaksi|trx\s*date|trans\s*date|loan\s*type|act\s*type)/) ||
            lowerKey.match(/amount|terutang|tagihan|installment|byr|bayar|loan|outstanding|last\s*pay|transaction|transaksi/)) {
            htmlTagihan += rowHtml;
        }
        else if (lowerKey.match(/^(ttl|agama|status|gender|sex|ibu\s*kandung|kerjaan|pekerjaan|birth|dob)/) ||
            lowerKey.match(/lahir|mother|ibu|sttus|birth|dob/)) {
            htmlPribadi += rowHtml;
        }
        else if (lowerKey.includes('kantor') || lowerKey === 'kota.1' || lowerKey === 'kota_1' || lowerKey === 'kode pos.1' || lowerKey === 'kode pos_1') {
            htmlKantor += rowHtml;
        }
        else if (lowerKey.includes(' ec') || lowerKey.startsWith('ec') || lowerKey === 'kota.2' || lowerKey === 'kota_2' || lowerKey === 'kode pos.2' || lowerKey === 'kode pos_2') {
            htmlEC += rowHtml;
        }
        else if (nk === 'main' || nk === 'main address' || nk === 'main alamat' || nk === 'alamat main' || nk === 'alamat utama') {
            htmlAlamatMain += rowHtml;
        }
        else if (isDebiturHpKey(key)) {
            htmlIdentitasAtas += rowHtml;
        }
        else if (lowerKey.match(/^(alamat|kota|kode\s*pos|kec|kel|city|kecamatan|kelurahan|provinsi)/)) {
            htmlAlamat += rowHtml;
        }
        else {
            htmlCollectorField += rowHtml;
        }
    }

    const htmlAlamatFinal = htmlAlamatMain + htmlAlamat;
    const htmlCollectorFinal = htmlStartRow + htmlEndRow + htmlCollectorField;

    listContainer.innerHTML = `
        ${htmlIdentitasAtas ? `<div class="mb-4 bg-orange-50/50 p-3 rounded-xl border border-orange-200"><div class="flex items-center gap-2 mb-2 pb-1.5 border-b border-orange-200"><span class="text-sm">💳</span><p class="text-[10px] font-black text-[#E65C00] uppercase tracking-widest">User ID / No. Kartu & Debitur ID</p></div>${htmlIdentitasAtas}</div>` : ''}
        ${htmlTagihan ? `<div class="mb-4 bg-red-50/30 p-3 rounded-xl border border-red-100"><div class="flex items-center gap-2 mb-2 pb-1.5 border-b border-red-100"><span class="text-sm">💰</span><p class="text-[10px] font-black text-red-600 uppercase tracking-widest">Detail Keuangan & Pinjaman</p></div>${htmlTagihan}</div>` : ''}
        ${htmlPribadi ? `<div class="mb-4 bg-blue-50/30 p-3 rounded-xl border border-blue-100"><div class="flex items-center gap-2 mb-2 pb-1.5 border-b border-blue-100"><span class="text-sm">👤</span><p class="text-[10px] font-black text-blue-600 uppercase tracking-widest">Profil Pribadi</p></div>${htmlPribadi}</div>` : ''}
        ${htmlAlamatFinal ? `<div class="mb-4 bg-emerald-50/30 p-3 rounded-xl border border-emerald-100"><div class="flex items-center gap-2 mb-2 pb-1.5 border-b border-emerald-100"><span class="text-sm">🏠</span><p class="text-[10px] font-black text-emerald-700 uppercase tracking-widest">Alamat Domisili & KTP</p></div>${htmlAlamatFinal}</div>` : ''}
        ${htmlKantor ? `<div class="mb-4 bg-amber-50/30 p-3 rounded-xl border border-amber-100"><div class="flex items-center gap-2 mb-2 pb-1.5 border-b border-amber-100"><span class="text-sm">🏢</span><p class="text-[10px] font-black text-amber-700 uppercase tracking-widest">Data Kantor & Pekerjaan</p></div>${htmlKantor}</div>` : ''}
        ${htmlEC ? `<div class="mb-4 bg-purple-50/30 p-3 rounded-xl border border-purple-100"><div class="flex items-center gap-2 mb-2 pb-1.5 border-b border-purple-100"><span class="text-sm">☎️</span><p class="text-[10px] font-black text-purple-700 uppercase tracking-widest">Emergency Contact (EC)</p></div>${htmlEC}</div>` : ''}
        ${htmlCollectorFinal ? `<div class="mb-2 bg-slate-50/60 p-3 rounded-xl border border-slate-200"><div class="flex items-center gap-2 mb-2 pb-1.5 border-b border-slate-200"><span class="text-sm">📋</span><p class="text-[10px] font-black text-slate-600 uppercase tracking-widest">Kontak & Collector Field</p></div>${htmlCollectorFinal}</div>` : ''}
    `;

    const paramTitle = listContainer.previousElementSibling;
    if (paramTitle && paramTitle.tagName.toLowerCase() === 'p') {
        paramTitle.style.display = 'none';
    }

    document.getElementById('modalDetailData').classList.remove('hidden');
    document.getElementById('modalDetailData').classList.add('flex');
    document.body.style.overflow = 'hidden';
}

window.closeModalDetail = function() { 
    document.getElementById('modalDetailData').classList.add('hidden'); 
    document.getElementById('modalDetailData').classList.remove('flex'); 
    document.body.style.overflow = 'auto'; 
}


// ==========================================
// 4. LOGIKA MODAL EKSEKUSI TUGAS
// ==========================================
window.formatRupiahInput = function(input) {
    let val = input.value.replace(/\D/g, '');
    if (val !== '') {
        val = new Intl.NumberFormat('id-ID').format(val);
    }
    input.value = val;
};

window.openModalEksekusi = function(penugasanId, nama) {
    resetBuktiFotoUI();
    const tpEl = document.getElementById('titip_pesan');
    if (tpEl) tpEl.value = '';

    document.getElementById('hidden_penugasan_id').value = penugasanId;
    document.getElementById('modalDebiturName').innerText = nama;

    const now = new Date();
    const options = { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' };
    document.getElementById('waktu_eksekusi').value = now.toLocaleDateString('id-ID', options).replace(/\./g, ':');

    document.getElementById('modalEksekusi').classList.remove('hidden');
    document.getElementById('modalEksekusi').classList.add('flex');
    document.body.style.overflow = 'hidden';

    toggleJanjiBayar();
};

window.closeModalEksekusi = function() {
    document.getElementById('modalEksekusi').classList.add('hidden');
    document.getElementById('modalEksekusi').classList.remove('flex');

    document.getElementById('formLogAktivitas').reset();
    resetBuktiFotoUI();
    toggleJanjiBayar();
    document.body.style.overflow = 'auto';
};

window.previewFileName = function(input) {
    if (!input.files || !input.files[0]) return;
    const originalFile = input.files[0];

    const otherId = input.id === 'foto_bukti' ? 'foto_bukti_galeri' : 'foto_bukti';
    const otherEl = document.getElementById(otherId);
    if (otherEl) otherEl.value = '';

    const lblEl = document.getElementById('labelFoto');
    const imgEl = document.getElementById('previewFotoBukti');
    const iconEl = document.getElementById('iconFotoBukti');

    const myToken = ++buktiSelectToken;
    selectedBuktiFile = null;
    if (lblEl) {
        lblEl.innerHTML = `<span class="text-[#E65C00] font-black">⏳ Mengompres foto...</span><br><span class="text-[9px] mt-1 text-slate-500">Asli: ${formatFileSize(originalFile.size)}</span>`;
    }

    buktiCompressPromise = compressImageFile(originalFile, {
        maxDimension: 1280,
        quality: 0.72,
        maxBytes: 350 * 1024
    }).then((compressed) => {
        if (myToken !== buktiSelectToken) return null;
        selectedBuktiFile = compressed;
        if (buktiPreviewUrl) URL.revokeObjectURL(buktiPreviewUrl);
        buktiPreviewUrl = URL.createObjectURL(compressed);
        if (imgEl) {
            imgEl.src = buktiPreviewUrl;
            imgEl.classList.remove('hidden');
        }
        if (iconEl) iconEl.classList.add('hidden');
        if (lblEl) {
            lblEl.innerHTML = `<span class="text-green-600 font-black">✅ FOTO SIAP (TERKOMPRES)</span><br><span class="text-[9px] mt-1 text-slate-500">${formatFileSize(originalFile.size)} ➔ ${formatFileSize(compressed.size)}</span>`;
        }
        return compressed;
    }).catch(() => {
        if (myToken !== buktiSelectToken) return null;
        selectedBuktiFile = originalFile;
        if (lblEl) {
            lblEl.innerHTML = `<span class="text-green-600 font-black">✅ FOTO SIAP</span><br><span class="text-[9px] mt-1 text-slate-500">${escapeHtmlText(originalFile.name)} (${formatFileSize(originalFile.size)})</span>`;
        }
        return originalFile;
    });
};

window.toggleJanjiBayar = function() {
    const val = document.getElementById('hasil_tindak_lanjut').value;
    const wrapDate = document.getElementById('wrapper_janji_bayar');
    const wrapNominal = document.getElementById('wrapper_nominal');
    const wrapTitip = document.getElementById('wrapper_titip_pesan');
    const lblTitip = document.getElementById('label_titip_pesan');
    const inputTitip = document.getElementById('titip_pesan');
    const inputCatatan = document.getElementById('catatan');
    const lblCatatan = document.getElementById('label_catatan');
    const isTitip = val.includes('Titip');

    if (val.includes('Janji') || val.includes('Cicil')) {
        wrapDate.style.display = 'block';
    } else {
        wrapDate.style.display = 'none';
        document.getElementById('tgl_janji').value = '';
    }

    if (val.includes('Janji') || val.includes('Sebagian') || val.includes('Lunas') || val.includes('Cicil')) {
        wrapNominal.style.display = 'block';
    } else {
        wrapNominal.style.display = 'none';
        document.getElementById('nominal_bayar').value = '';
    }

    if (wrapTitip && lblTitip && inputTitip) {
        if (isTitip) {
            wrapTitip.className = 'bg-amber-50 border border-amber-300 rounded-xl p-3 animate-[slideUp_0.2s_ease-out]';
            lblTitip.innerText = 'Isi Titip Pesan / Nama Penerima (Wajib)';
            lblTitip.className = 'block text-[10px] font-black text-amber-800 uppercase tracking-widest mb-1.5';
            inputTitip.required = true;
            inputTitip.className = 'w-full bg-white border border-amber-300 rounded-xl px-4 py-3 text-xs focus:ring-2 focus:ring-amber-500 outline-none font-medium shadow-inner';
            if (inputCatatan) inputCatatan.required = false;
            if (lblCatatan) lblCatatan.innerText = 'Catatan Tambahan (Opsional)';
        } else {
            wrapTitip.className = '';
            lblTitip.innerText = 'Titip Pesan (Opsional)';
            lblTitip.className = 'block text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5 ml-1';
            inputTitip.required = false;
            inputTitip.className = 'w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs focus:ring-2 focus:ring-[#E65C00] outline-none font-medium shadow-inner';
            if (inputCatatan) inputCatatan.required = true;
            if (lblCatatan) lblCatatan.innerText = 'Catatan Tambahan';
        }
    }
};

// ==========================================
// 5. PROSES UPLOAD (COMPRESSED), TITIP PESAN, HISTORY & DAILY LOG
// ==========================================
document.getElementById('formLogAktivitas')?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const btn = document.getElementById('btnSubmitLog');
    const penugasanId = document.getElementById('hidden_penugasan_id').value;
    const statusVal = document.getElementById('hasil_tindak_lanjut').value;
    const tglJanjiVal = document.getElementById('tgl_janji').value;
    const titipPesanVal = (document.getElementById('titip_pesan')?.value || '').trim();
    const catatanRaw = (document.getElementById('catatan')?.value || '').trim();
    if (statusVal.includes('Titip') && !titipPesanVal) {
        alert('❌ Wajib isi kolom Titip Pesan (nama penerima & isi pesan)!');
        document.getElementById('titip_pesan')?.focus();
        return;
    }
    const catatanVal = titipPesanVal
        ? (catatanRaw ? `${catatanRaw}\n[Titip Pesan]: ${titipPesanVal}` : `[Titip Pesan]: ${titipPesanVal}`)
        : catatanRaw;
    const waktuVal = document.getElementById('waktu_eksekusi').value;

    const nominalRaw = document.getElementById('nominal_bayar').value.replace(/\D/g, '');
    const nominalVal = nominalRaw ? parseInt(nominalRaw, 10) : null;

    if (buktiCompressPromise) {
        btn.innerHTML = "⏳ MENYELESAIKAN KOMPRESI...";
        btn.disabled = true;
        await buktiCompressPromise;
    }

    let fileBukti = selectedBuktiFile
        || document.getElementById('foto_bukti')?.files?.[0]
        || document.getElementById('foto_bukti_galeri')?.files?.[0]
        || null;

    if (!fileBukti) {
        btn.innerHTML = "🚀 SIMPAN & SELESAIKAN";
        btn.disabled = false;
        alert("❌ WAJIB MENGAMBIL FOTO / UPLOAD BUKTI LOKASI!");
        return;
    }

    const activeTask = globalTasks.find(t => String(t.id) === String(penugasanId));
    const userId = localStorage.getItem('user_id');
    const collectorName = localStorage.getItem('user_name') || 'Collector';

    btn.innerHTML = "⏳ MENGUNGGAH BUKTI...";
    btn.disabled = true;

    try {
        if (fileBukti !== selectedBuktiFile) {
            fileBukti = await compressImageFile(fileBukti, {
                maxDimension: 1280,
                quality: 0.72,
                maxBytes: 350 * 1024
            });
        }

        const rawExt = (fileBukti.name || '').includes('.') ? fileBukti.name.split('.').pop().toLowerCase() : '';
        const fileExt = fileBukti.type === 'image/jpeg' ? 'jpg' : (rawExt || 'jpg');
        const fileName = `bukti_${penugasanId}_${Date.now()}.${fileExt}`;

        const { error: uploadError } = await supabase.storage
            .from('bukti_kunjungan')
            .upload(fileName, fileBukti, {
                cacheControl: '3600',
                upsert: false,
                contentType: fileBukti.type || 'image/jpeg'
            });

        if (uploadError) throw new Error("Gagal upload foto: " + uploadError.message);

        const { data: { publicUrl } } = supabase.storage.from('bukti_kunjungan').getPublicUrl(fileName);

        btn.innerHTML = "⏳ MENYIMPAN DATA...";

        const updatePayload = {
            status: statusVal,
            foto_url: publicUrl,
            catatan_lapangan: catatanVal,
            tanggal_janji_bayar: tglJanjiVal || null,
            waktu_eksekusi: waktuVal,
            nominal_bayar: nominalVal,
            updated_at: new Date().toISOString()
        };
        if (statusVal.includes('Sebagian') || statusVal.includes('Cicil')) {
            updatePayload.kategori_penugasan = 'Sudah Cicil';
        }

        const { error: updateError } = await supabase.from('penugasan_kolektor')
            .update(updatePayload)
            .eq('id', penugasanId);

        if (updateError) throw updateError;

        const dbRef = activeTask ? activeTask.detail_debitur : null;
        const debNama = dbRef ? getDebiturName(dbRef, activeTask.sumber_tabel) : (document.getElementById('modalDebiturName')?.innerText || 'Debitur');
        const debClient = dbRef ? (dbRef.client || '-') : (activeTask ? activeTask.client_name : '-');
        const debId = activeTask ? String(activeTask.debitur_id) : '';
        const areaText = dbRef ? [dbRef.kelurahan, dbRef.kecamatan].filter(Boolean).join(', ') : '';

        const extraWarnings = [];
        try {
            const { error: hErr } = await supabase.from('penugasan_history').insert([{
                penugasan_id: String(penugasanId),
                debitur_id: debId,
                debitur_nama: debNama,
                client: debClient,
                collector_id: String(userId || ''),
                collector_name: collectorName,
                aktor_role: 'collector',
                aktor_name: collectorName,
                aksi: 'Laporan Kunjungan',
                status_hasil: statusVal,
                nominal_bayar: nominalVal,
                tanggal_janji_bayar: tglJanjiVal || null,
                foto_url: publicUrl,
                catatan: catatanVal,
                waktu_eksekusi: waktuVal
            }]);
            if (hErr) extraWarnings.push('History');
        } catch (_) { extraWarnings.push('History'); }

        try {
            const { error: dlErr } = await supabase.from('daily_logs').insert([{
                collector_id: String(userId || ''),
                collector_name: collectorName,
                tanggal: getLocalISODate(),
                waktu_log: waktuVal,
                jenis_aktivitas: 'Kunjungan Lapangan',
                sumber: 'otomatis_kunjungan',
                lokasi_area: areaText || null,
                debitur_id: debId || null,
                debitur_nama: debNama,
                client: debClient,
                status_hasil: statusVal,
                catatan: catatanVal,
                foto_url: publicUrl
            }]);
            if (dlErr) extraWarnings.push('Daily Log');
        } catch (_) { extraWarnings.push('Daily Log'); }

        alert(`✅ MANTAP! Laporan terkirim (Status: ${statusVal}).${extraWarnings.length ? `\n⚠️ Catatan: ${extraWarnings.join(' & ')} belum tersimpan (cek tabel SQL).` : ''}`);
        closeModalEksekusi();
        loadCollectorTasks();

    } catch (err) {
        alert("❌ Gagal mengirim laporan: " + err.message);
    } finally {
        btn.innerHTML = "🚀 SIMPAN & SELESAIKAN";
        btn.disabled = false;
    }
});

// --- DAILY LOG MANUAL KOLEKTOR ---
window.previewDailyLogFoto = function(input) {
    if (!input.files || !input.files[0]) return;
    const originalFile = input.files[0];

    const otherId = input.id === 'dl_foto' ? 'dl_foto_galeri' : 'dl_foto';
    const otherEl = document.getElementById(otherId);
    if (otherEl) otherEl.value = '';

    const lbl = document.getElementById('dl_foto_label');
    const imgEl = document.getElementById('dl_foto_preview');

    const myToken = ++dailyLogSelectToken;
    selectedDailyLogFile = null;
    if (lbl) {
        lbl.innerHTML = `<span class="text-[#E65C00] font-black">⏳ Mengompres foto (${formatFileSize(originalFile.size)})...</span>`;
    }

    dailyLogCompressPromise = compressImageFile(originalFile, {
        maxDimension: 1280,
        quality: 0.72,
        maxBytes: 350 * 1024
    }).then((compressed) => {
        if (myToken !== dailyLogSelectToken) return null;
        selectedDailyLogFile = compressed;
        if (dailyLogPreviewUrl) URL.revokeObjectURL(dailyLogPreviewUrl);
        dailyLogPreviewUrl = URL.createObjectURL(compressed);
        if (imgEl) {
            imgEl.src = dailyLogPreviewUrl;
            imgEl.classList.remove('hidden');
        }
        if (lbl) {
            lbl.innerHTML = `<span class="text-emerald-700 font-black">✅ Siap (${formatFileSize(originalFile.size)} ➔ ${formatFileSize(compressed.size)})</span>`;
        }
        return compressed;
    }).catch(() => {
        if (myToken !== dailyLogSelectToken) return null;
        selectedDailyLogFile = originalFile;
        if (lbl) {
            lbl.innerHTML = `<span class="text-emerald-700 font-black">✅ ${escapeHtmlText(originalFile.name)} (${formatFileSize(originalFile.size)})</span>`;
        }
        return originalFile;
    });
};

window.onDailyLogDateChange = function() { renderCollectorDailyLogs(); };
window.resetDailyLogDateCol = function() {
    const el = document.getElementById('dl_filter_date_col');
    if (el) el.value = '';
    renderCollectorDailyLogs();
};

async function loadCollectorDailyLogs() {
    const userId = localStorage.getItem('user_id');
    const listEl = document.getElementById('dailylog-list-col');
    if (!listEl) return;
    try {
        const { data, error } = await supabase
            .from('daily_logs')
            .select('*')
            .eq('collector_id', String(userId))
            .order('created_at', { ascending: false })
            .limit(200);
        if (error) throw error;
        myDailyLogs = data || [];
        renderCollectorDailyLogs();
    } catch (err) {
        listEl.innerHTML = `<p class="text-xs font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-4 text-center">⚠️ Gagal memuat Daily Log: ${escapeHtmlText(err.message)} (pastikan tabel daily_logs sudah dibuat di Supabase).</p>`;
    }
}

function renderCollectorDailyLogs() {
    const listEl = document.getElementById('dailylog-list-col');
    if (!listEl) return;
    const tgl = document.getElementById('dl_filter_date_col')?.value || '';
    const rows = myDailyLogs.filter(l => !tgl || String(l.tanggal || '').slice(0, 10) === tgl);
    if (rows.length === 0) {
        listEl.innerHTML = `<p class="text-xs text-slate-400 text-center py-5 font-bold">Belum ada daily log pada filter tanggal ini.</p>`;
        return;
    }
    listEl.innerHTML = rows.map(l => {
        const isAuto = l.sumber === 'otomatis_kunjungan';
        return `<div class="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
            <div class="flex flex-wrap justify-between items-center gap-1">
                <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded border ${isAuto ? 'bg-orange-50 text-[#E65C00] border-orange-200' : 'bg-blue-50 text-blue-700 border-blue-200'}">${escapeHtmlText(l.jenis_aktivitas)}</span>
                <span class="text-[9px] font-bold text-slate-400">${escapeHtmlText(l.waktu_log || formatDateTimeIndo(l.created_at))}</span>
            </div>
            ${l.debitur_nama ? `<p class="text-[10px] font-black text-[#0B1B3D]">${escapeHtmlText(l.debitur_nama)} (${escapeHtmlText(l.client || '-')}) • ${escapeHtmlText(l.status_hasil || '-')}</p>` : ''}
            ${l.lokasi_area ? `<p class="text-[10px] font-bold text-slate-500">📍 ${escapeHtmlText(l.lokasi_area)}</p>` : ''}
            <p class="text-xs font-semibold text-slate-700 leading-snug whitespace-pre-line">${escapeHtmlText(l.catatan)}</p>
            ${l.foto_url ? `<a href="${escapeAttr(l.foto_url)}" target="_blank" class="inline-block text-[10px] font-black text-blue-600 hover:underline">🖼️ Lihat Foto</a>` : ''}
        </div>`;
    }).join('');
}

document.getElementById('formDailyLog')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('btnSubmitDailyLog');
    const userId = localStorage.getItem('user_id');
    const collectorName = localStorage.getItem('user_name') || 'Collector';
    const jenis = document.getElementById('dl_jenis').value;
    const lokasi = document.getElementById('dl_lokasi').value.trim() || null;
    const catatan = document.getElementById('dl_catatan').value.trim();

    if (!catatan) { alert('Catatan aktivitas wajib diisi.'); return; }

    btn.disabled = true;
    btn.innerText = 'Menyimpan Daily Log...';

    try {
        if (dailyLogCompressPromise) {
            await dailyLogCompressPromise;
        }
        let file = selectedDailyLogFile
            || document.getElementById('dl_foto')?.files?.[0]
            || document.getElementById('dl_foto_galeri')?.files?.[0]
            || null;

        let fotoUrl = null;
        if (file) {
            if (file !== selectedDailyLogFile) {
                file = await compressImageFile(file, {
                    maxDimension: 1280,
                    quality: 0.72,
                    maxBytes: 350 * 1024
                });
            }
            const rawExt = (file.name || '').includes('.') ? file.name.split('.').pop().toLowerCase() : '';
            const ext = file.type === 'image/jpeg' ? 'jpg' : (rawExt || 'jpg');
            const fName = `dailylog_${userId}_${Date.now()}.${ext}`;
            const { error: uErr } = await supabase.storage.from('bukti_kunjungan').upload(fName, file, {
                cacheControl: '3600',
                upsert: false,
                contentType: file.type || 'image/jpeg'
            });
            if (uErr) throw new Error('Gagal unggah foto: ' + uErr.message);
            const { data: { publicUrl } } = supabase.storage.from('bukti_kunjungan').getPublicUrl(fName);
            fotoUrl = publicUrl;
        }

        const now = new Date();
        const waktuLog = now.toLocaleDateString('id-ID', { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(/\./g, ':');

        const { error } = await supabase.from('daily_logs').insert([{
            collector_id: String(userId),
            collector_name: collectorName,
            tanggal: getLocalISODate(now),
            waktu_log: waktuLog,
            jenis_aktivitas: jenis,
            sumber: 'manual',
            lokasi_area: lokasi,
            catatan,
            foto_url: fotoUrl
        }]);
        if (error) throw error;

        alert('✅ Daily Log berhasil disimpan & masuk ke Admin.');
        e.target.reset();
        resetDailyLogFotoUI();
        await loadCollectorDailyLogs();
    } catch (err) {
        alert('❌ Gagal menyimpan Daily Log: ' + err.message);
    } finally {
        btn.disabled = false;
        btn.innerText = '💾 Simpan Daily Log';
    }
});
