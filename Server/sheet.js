// server/sheet.js — đọc Google Sheet (gviz CSV). Chạy phía server nên không vướng CORS.
const cfg = require('./config-server');

const BASE = `https://docs.google.com/spreadsheets/d/${cfg.SHEET_ID}`;
async function fetchCSV({ name, gid }) {
  const res = await fetch(`${BASE}/gviz/tq?tqx=out:csv&gid=${gid}`);
  if (!res.ok) throw new Error(`Không đọc được trang tính "${name}" (HTTP ${res.status}). Sheet cần chia sẻ "Anyone with the link – Viewer".`);
  return res.text();
}

/** Danh sách trang tính [{ name, gid }]. Phải tra trước vì gviz gọi theo tên sai sẽ lặng lẽ trả về trang tính ĐẦU TIÊN. */
async function listSheets() {
  if (!cfg.SHEET_ID) throw new Error('Chưa cấu hình SHEET_ID (Data/config.json)');
  const res = await fetch(`${BASE}/htmlview`);
  if (!res.ok) throw new Error(`Không đọc được danh sách trang tính (HTTP ${res.status}). Sheet cần chia sẻ "Anyone with the link – Viewer".`);
  const html = await res.text(), out = [];
  const unJs = s => s.replace(/\\(x[0-9a-f]{2}|u[0-9a-f]{4}|.)/gi, (_, e) => e.length > 1 ? String.fromCharCode(parseInt(e.slice(1), 16)) : e);
  for (const m of html.matchAll(/items\.push\(\{name: "((?:[^"\\]|\\.)*)",[^}]*?gid: "(\d+)"/g)) out.push({ name: unJs(m[1]), gid: m[2] });
  if (!out.length) throw new Error('Không tìm thấy trang tính nào trong Google Sheet');
  return out;
}
/** Chuẩn hóa tên để so khớp trang tính với họ tên tài khoản */
const nameKey = s => (s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') { if (q && text[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
    else if (ch === ',' && !q) { row.push(cur); cur = ''; }
    else if ((ch === '\n' || ch === '\r') && !q) {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); cur = ''; rows.push(row); row = [];
    } else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

/** Chỉ lấy dòng dữ liệu thật: cột A là số thứ tự, cột B không rỗng */
async function dataRows(sheet) {
  const rows = parseCSV(await fetchCSV(sheet)).filter(r => /^\d+$/.test((r[0] || '').trim()) && (r[1] || '').trim());
  if (!rows.length) throw new Error(`Trang tính "${sheet.name}" không có dòng dữ liệu nào. Kiểm tra cấu trúc cột và quyền chia sẻ.`);
  return rows;
}

// Ngày trong CSV theo định dạng hiển thị của sheet: tự nhận dd/mm/yyyy hay mm/dd/yyyy theo toàn cột
function detectOrder(vals) {
  let dmy = false, mdy = false;
  for (const v of vals) {
    const m = /^(\d{1,2})\/(\d{1,2})\/\d{4}/.exec(v || '');
    if (!m) continue;
    if (+m[1] > 12) dmy = true;
    if (+m[2] > 12) mdy = true;
  }
  return mdy && !dmy ? 'mdy' : 'dmy';
}
function toISO(s, order) {
  s = (s || '').trim(); if (!s) return '';
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); if (m) return m[0];
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s); if (!m) return '';
  const [d, mo] = order === 'mdy' ? [m[2], m[1]] : [m[1], m[2]];
  return `${m[3]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
const pct = s => { s = (s || '').replace(',', '.'); if (s.endsWith('%')) return (parseFloat(s) / 100) || 0; const n = parseFloat(s) || 0; return n > 1 ? n / 100 : n; };
const hour = s => { const m = /(\d{1,2}):\d{2}/.exec(s || ''); if (!m) return 17; let h = +m[1]; if (/pm/i.test(s) && h < 12) h += 12; return h; };

/** Đọc nhiệm vụ của một trang tính ({ name, gid } lấy từ listSheets) */
async function readTasks(sheet) {
  const raw = await dataRows(sheet), c = cfg.COL, t = (r, i) => (r[i] || '').trim();
  const order = detectOrder(raw.flatMap(r => [t(r, c.START), t(r, c.DEADLINE)]));
  return raw.map(r => ({
    stt: t(r, c.STT), task: t(r, c.TASK), priority: t(r, c.PRIORITY), field: t(r, c.FIELD),
    basis: t(r, c.BASIS), result: t(r, c.RESULT), note: t(r, c.NOTE),
    reject: t(r, c.REJECT) === 'TRUE' ? 1 : 0, done: t(r, c.DONE) === 'TRUE' ? 1 : 0,
    progress: pct(t(r, c.PROGRESS)), start_date: toISO(t(r, c.START), order),
    deadline: toISO(t(r, c.DEADLINE), order), dl_hour: hour(t(r, c.DEADLINE_HOUR))
  }));
}

module.exports = { listSheets, nameKey, readTasks, parseCSV, detectOrder, toISO };
