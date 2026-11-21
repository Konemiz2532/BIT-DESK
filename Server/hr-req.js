// server/hr-req.js — QLNS đợt 1a: yêu cầu (đơn từ) + quỹ phép + dấu ngày. Thiết kế: project note/DESIGN-nhan-su.md mục 13.
// Một "yêu cầu" duy nhất cho nghỉ phép (1a), công tác (1b), làm thêm giờ (1c): cùng vòng đời Chờ duyệt → Đã duyệt | Từ chối | Đã huỷ | Chờ huỷ | Đã thu hồi,
// duyệt bằng MỘT hàm (decide) dù bấm ở tin nhắn, trang Đơn từ QLCV hay tab Đơn từ QLNS. Duyệt xong sinh "dấu ngày" hr_day_marks (đầu vào duy nhất của chấm công / lương)
// và ghi sổ cái quỹ phép hr_leave_ledger (không sửa số trực tiếp). Máy chủ là nguồn sự thật: quyền, quỹ phép, trùng ngày đều kiểm ở đây.
// Không KPI, không chấm điểm cá nhân.
const HR = require('./hr'), auth = require('./auth'), { adb } = auth, chat = require('./chat'), { db: cdb } = require('./db');
const { hdb, fail, txt, day, todayIso, addDays } = HR;

hdb.exec(`
CREATE TABLE IF NOT EXISTS hr_settings (legal_id INTEGER PRIMARY KEY, sign_mode TEXT NOT NULL DEFAULT 'off', ot_block INTEGER NOT NULL DEFAULT 1, ot_year_cap INTEGER NOT NULL DEFAULT 200, backdate_days INTEGER NOT NULL DEFAULT 30,
  remind_days INTEGER NOT NULL DEFAULT 2, allow_negative_leave INTEGER NOT NULL DEFAULT 0, old_leave_until TEXT NOT NULL DEFAULT '03-31', updated_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS hr_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, created_by INTEGER NOT NULL, subject_user_id INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '', from_day TEXT NOT NULL DEFAULT '', to_day TEXT NOT NULL DEFAULT '', part_from TEXT NOT NULL DEFAULT 'full', part_to TEXT NOT NULL DEFAULT 'full', days REAL NOT NULL DEFAULT 0,
  place TEXT NOT NULL DEFAULT '', purpose TEXT NOT NULL DEFAULT '', leave_type TEXT NOT NULL DEFAULT '', handover_id INTEGER, ot_hours REAL NOT NULL DEFAULT 0, ot_from TEXT NOT NULL DEFAULT '', ot_to TEXT NOT NULL DEFAULT '', ot_day_type TEXT NOT NULL DEFAULT '',
  include_off_days INTEGER NOT NULL DEFAULT 0, after_the_fact INTEGER NOT NULL DEFAULT 0, task_id INTEGER, meeting_id INTEGER, approver_id INTEGER, version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, decided_at INTEGER, decided_by INTEGER, reason TEXT NOT NULL DEFAULT '', cancel_reason TEXT NOT NULL DEFAULT '', signed INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS hr_req_subject ON hr_requests (subject_user_id, status);
CREATE INDEX IF NOT EXISTS hr_req_legal ON hr_requests (legal_id, status, from_day);
CREATE INDEX IF NOT EXISTS hr_req_task ON hr_requests (task_id);
CREATE TABLE IF NOT EXISTS hr_request_people (request_id INTEGER NOT NULL, user_id INTEGER NOT NULL, role TEXT NOT NULL DEFAULT 'member', PRIMARY KEY (request_id, user_id));
CREATE TABLE IF NOT EXISTS hr_request_log (id INTEGER PRIMARY KEY AUTOINCREMENT, request_id INTEGER NOT NULL, at INTEGER NOT NULL, user_id INTEGER, action TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', how TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS hr_reqlog_req ON hr_request_log (request_id);
CREATE TABLE IF NOT EXISTS hr_request_signs (id INTEGER PRIMARY KEY AUTOINCREMENT, request_id INTEGER NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL, doc TEXT NOT NULL, signature TEXT NOT NULL, cert TEXT NOT NULL, serial TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL DEFAULT '', how TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS hr_reqsign_req ON hr_request_signs (request_id);
CREATE TABLE IF NOT EXISTS hr_day_marks (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, user_id INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, part TEXT NOT NULL DEFAULT 'full', hours REAL NOT NULL DEFAULT 0,
  ot_day_type TEXT NOT NULL DEFAULT '', sub TEXT NOT NULL DEFAULT '', place TEXT NOT NULL DEFAULT '', nights INTEGER NOT NULL DEFAULT 0, request_id INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS hr_mark_user ON hr_day_marks (user_id, day);
CREATE INDEX IF NOT EXISTS hr_mark_req ON hr_day_marks (request_id);
CREATE INDEX IF NOT EXISTS hr_mark_legal ON hr_day_marks (legal_id, day);
CREATE TABLE IF NOT EXISTS hr_leave_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, user_id INTEGER NOT NULL, year INTEGER NOT NULL, kind TEXT NOT NULL, days REAL NOT NULL, request_id INTEGER, note TEXT NOT NULL DEFAULT '', by_user INTEGER, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS hr_ledger_user ON hr_leave_ledger (user_id, year);
CREATE UNIQUE INDEX IF NOT EXISTS hr_ledger_grant ON hr_leave_ledger (legal_id, user_id, year) WHERE kind = 'grant';
`);

const KIND_LABEL = { leave: 'Nghỉ phép', ot: 'Làm thêm giờ', trip: 'Công tác', explain: 'Giải trình chấm công' };
const EXPLAIN_TYPES = { forgot: 'Quên chấm công', machine: 'Máy chấm công / mạng lỗi', field: 'Đi việc ngoài cơ quan', other: 'Lý do khác' };   // Lần 372 (đợt 2b)
const ST = { pending: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Từ chối', cancelled: 'Đã huỷ', cancel_pending: 'Chờ huỷ', revoked: 'Đã thu hồi' };
const LIVE = ['pending', 'approved', 'cancel_pending'];   // trạng thái còn giữ chỗ (tính trùng ngày)
const LEAVE_TYPES = {
  annual: { label: 'Phép năm', mark: 'leave_paid', deduct: true },
  special: { label: 'Việc riêng có lương (cưới, tang…)', mark: 'leave_paid' },
  sick: { label: 'Nghỉ ốm', mark: 'leave_unpaid', priv: true },
  unpaid: { label: 'Nghỉ không lương', mark: 'leave_unpaid' },
  other: { label: 'Lý do khác', mark: 'leave_unpaid', priv: true }
};
const PARTS = ['full', 'am', 'pm'], PART_LABEL = { full: 'cả ngày', am: 'buổi sáng', pm: 'buổi chiều' };
const SIGN_MODES = ['off', 'optional', 'required'];
const fmtD = iso => iso ? iso.split('-').reverse().join('/') : '';
const fmtN = n => String(Math.round(n * 10) / 10).replace('.', ',');
const userRow = id => adb.prepare('SELECT id, username, full_name, position, role, active, department_id, org_id FROM users WHERE id = ?').get(id) || null;
const nameOf = id => { const r = userRow(id); return r ? r.full_name || r.username : id ? '#' + id : ''; };
const tx = fn => { hdb.exec('BEGIN'); try { const r = fn(); hdb.exec('COMMIT'); return r; } catch (e) { try { hdb.exec('ROLLBACK'); } catch { /* đã hoàn */ } throw e; } };

// Lần 376 (đợt 4): duyệt HAI CẤP cho đơn nghỉ phép dài — need2 (đơn cần 2 cấp), stage (1 / 2), approver1 (người duyệt cấp 1)
for (const sql of ["ALTER TABLE hr_requests ADD COLUMN need2 INTEGER NOT NULL DEFAULT 0", "ALTER TABLE hr_requests ADD COLUMN stage INTEGER NOT NULL DEFAULT 1", "ALTER TABLE hr_requests ADD COLUMN approver1 INTEGER", "ALTER TABLE hr_settings ADD COLUMN two_level_days INTEGER NOT NULL DEFAULT 0"]) { try { hdb.exec(sql); } catch { /* đã có cột */ } }

// ===== Cấu hình theo pháp nhân =====
const SETTING_DEFAULT = { two_level_days: 0, sign_mode: 'off', ot_block: 1, ot_year_cap: 200, backdate_days: 30, remind_days: 2, allow_negative_leave: 0, old_leave_until: '03-31' };
const settingsOf = L => ({ ...SETTING_DEFAULT, ...(hdb.prepare('SELECT * FROM hr_settings WHERE legal_id = ?').get(L) || {}) });
function putSettings(L, d) {
  const cur = settingsOf(L), n = { ...cur };
  if (d.sign_mode !== undefined) { if (!SIGN_MODES.includes(d.sign_mode)) throw fail('Chế độ ký số không hợp lệ.'); n.sign_mode = d.sign_mode; }
  if (d.backdate_days !== undefined) n.backdate_days = Math.max(0, Math.min(365, Math.floor(+d.backdate_days) || 0));
  if (d.remind_days !== undefined) n.remind_days = Math.max(1, Math.min(30, Math.floor(+d.remind_days) || 2));
  if (d.allow_negative_leave !== undefined) n.allow_negative_leave = d.allow_negative_leave ? 1 : 0;
  if (d.ot_block !== undefined) n.ot_block = d.ot_block ? 1 : 0;
  if (d.ot_year_cap !== undefined) n.ot_year_cap = +d.ot_year_cap === 300 ? 300 : 200;
  if (d.two_level_days !== undefined) n.two_level_days = Math.max(0, Math.min(365, Math.floor(+d.two_level_days) || 0));
  if (d.old_leave_until !== undefined) { if (!/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(d.old_leave_until))) throw fail('Hạn dùng phép năm cũ phải dạng tháng-ngày, ví dụ 03-31.'); n.old_leave_until = d.old_leave_until; }
  hdb.prepare(`INSERT INTO hr_settings (legal_id, sign_mode, ot_block, ot_year_cap, backdate_days, remind_days, allow_negative_leave, old_leave_until, two_level_days, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (legal_id) DO UPDATE SET two_level_days = excluded.two_level_days, sign_mode = excluded.sign_mode, ot_block = excluded.ot_block, ot_year_cap = excluded.ot_year_cap, backdate_days = excluded.backdate_days, remind_days = excluded.remind_days, allow_negative_leave = excluded.allow_negative_leave, old_leave_until = excluded.old_leave_until, updated_at = excluded.updated_at`)
    .run(L, n.sign_mode, n.ot_block, n.ot_year_cap, n.backdate_days, n.remind_days, n.allow_negative_leave, n.old_leave_until, n.two_level_days, Date.now());
  return settingsOf(L);
}

// ===== Ngày làm việc =====
const holidaysOf = (L, from, to) => new Set(hdb.prepare('SELECT day FROM hr_holidays WHERE legal_id = ? AND day >= ? AND day <= ?').all(L, from, to).map(r => r.day));
const dow = iso => new Date(iso + 'T00:00:00').getDay();
/** Các ngày (và buổi) thực nghỉ của khoảng from..to: bỏ thứ bảy, chủ nhật, ngày lễ của pháp nhân (trừ khi includeOff). Trả [{ day, part, w }] */
function expandDays(L, from, to, pf, pt, includeOff = false) {
  const hol = holidaysOf(L, from, to), out = [];
  for (let d = from, g = 0; d <= to && g < 400; d = addDays(d, 1), g++) {
    const w = dow(d); if (!includeOff && (w === 0 || w === 6 || hol.has(d))) continue;
    const part = from === to ? pf : d === from ? (pf === 'pm' ? 'pm' : 'full') : d === to ? (pt === 'am' ? 'am' : 'full') : 'full';
    out.push({ day: d, part, w: part === 'full' ? 1 : 0.5 });
  }
  return out;
}
const sumW = list => list.reduce((s, x) => s + x.w, 0);

// ===== Quỹ phép năm (sổ cái) =====
/** Số ngày phép năm theo luật (Bộ luật Lao động 2019, Điều 113–114): 12 ngày + 1 ngày cho mỗi 5 năm thâm niên (tính đến ngày 1/1 của năm); vào giữa năm: theo tỷ lệ số tháng làm việc trong năm (làm sang nửa sau tháng vào làm thì không tính tháng đó), làm tròn tới 0,5 */
function entitlement(uid, year) {
  const pr = hdb.prepare('SELECT join_day, leave_day FROM hr_employees WHERE user_id = ?').get(uid), join = pr && pr.join_day;
  let base = 12, months = 12;
  if (join) {
    const jy = +join.slice(0, 4), jm = +join.slice(5, 7), jd = +join.slice(8, 10);
    if (jy > year) return 0;
    const yrs = Math.max(0, Math.floor(((new Date(`${year}-01-01`) - new Date(join + 'T00:00:00')) / 86400000) / 365.25));
    base += Math.floor(yrs / 5);
    if (jy === year) months = Math.max(0, 12 - jm + 1 - (jd > 15 ? 1 : 0));
  }
  return Math.round(base * months / 12 * 2) / 2;
}
const ledgerAdd = (L, uid, year, kind, days, reqId, note, by) => hdb.prepare('INSERT INTO hr_leave_ledger (legal_id, user_id, year, kind, days, request_id, note, by_user, at) VALUES (?,?,?,?,?,?,?,?,?)').run(L, uid, year, kind, days, reqId || null, note || '', by || null, Date.now());
/** Cấp phép năm một lần cho (người, năm) — khoá duy nhất nên gọi lại không cấp lặp */
function ensureGrant(L, uid, year) {
  if (hdb.prepare("SELECT 1 FROM hr_leave_ledger WHERE legal_id = ? AND user_id = ? AND year = ? AND kind = 'grant'").get(L, uid, year)) return false;
  const n = entitlement(uid, year); try { ledgerAdd(L, uid, year, 'grant', n, null, `Cấp phép năm ${year}`, null); return true; } catch { return false; }
}
/** Hết hạn phép năm cũ: phép năm Y-1 còn dư quá hạn old_leave_until của năm Y (mặc định 31/3) → ghi 'expire' một lần */
function expireOld(L, uid, today = todayIso()) {
  const st = settingsOf(L), y = +today.slice(0, 4);
  for (const row of hdb.prepare('SELECT DISTINCT year FROM hr_leave_ledger WHERE user_id = ? AND year < ?').all(uid, y)) {
    const cut = `${row.year + 1}-${st.old_leave_until}`; if (today <= cut) continue;
    if (hdb.prepare("SELECT 1 FROM hr_leave_ledger WHERE user_id = ? AND year = ? AND kind = 'expire'").get(uid, row.year)) continue;
    const bal = poolBal(uid, row.year); if (bal > 0) ledgerAdd(L, uid, row.year, 'expire', -bal, null, `Hết hạn phép năm ${row.year} (sau ${fmtD(cut)})`, null);
  }
}
const poolBal = (uid, year) => hdb.prepare('SELECT COALESCE(SUM(days), 0) AS s FROM hr_leave_ledger WHERE user_id = ? AND year = ?').get(uid, year).s;
const pendingAnnual = (uid, exceptId = 0) => hdb.prepare("SELECT COALESCE(SUM(days), 0) AS s FROM hr_requests WHERE subject_user_id = ? AND kind = 'leave' AND leave_type = 'annual' AND status IN ('pending') AND id <> ?").get(uid, exceptId).s;
function balances(L, uid, today = todayIso()) {
  const y = +today.slice(0, 4); ensureGrant(L, uid, y); expireOld(L, uid, today);
  const years = hdb.prepare('SELECT DISTINCT year FROM hr_leave_ledger WHERE user_id = ? ORDER BY year DESC').all(uid).map(r => r.year);
  const rows = years.map(yr => { const o = { year: yr, grant: 0, use: 0, restore: 0, expire: 0, adjust: 0 }; for (const r of hdb.prepare('SELECT kind, SUM(days) AS s FROM hr_leave_ledger WHERE user_id = ? AND year = ? GROUP BY kind').all(uid, yr)) o[r.kind] = r.s; o.bal = o.grant + o.use + o.restore + o.expire + o.adjust; return o; });
  const st = settingsOf(L), usable = rows.filter(r => r.year === y || (r.year === y - 1 && today <= `${y}-${st.old_leave_until}`));
  const avail = usable.reduce((s, r) => s + Math.max(0, r.bal), 0), pend = pendingAnnual(uid);
  return { year: y, rows, available: avail, pending: pend, free: avail - pend, old_until: `${y}-${st.old_leave_until}` };
}
/** Trừ phép năm cho các ngày thực nghỉ: lấy phép năm cũ (còn hạn) trước, rồi tới năm của ngày nghỉ */
function planUse(L, uid, list) {
  const st = settingsOf(L), take = new Map(), left = new Map();
  const bal = yr => { if (!left.has(yr)) left.set(yr, Math.max(0, poolBal(uid, yr))); return left.get(yr); };
  for (const x of list) {
    const yr = +x.day.slice(0, 4); ensureGrant(L, uid, yr); let need = x.w;
    const pools = [yr - 1, yr].filter(p => p === yr || x.day <= `${yr}-${st.old_leave_until}`);
    for (const p of pools) { const t = Math.min(need, bal(p)); if (t > 0) { left.set(p, left.get(p) - t); take.set(p, (take.get(p) || 0) + t); need -= t; } }
    if (need > 0) take.set(yr, (take.get(yr) || 0) + need);   // thiếu: ghi vào năm của ngày nghỉ (chỉ khi pháp nhân cho ứng phép)
  }
  return take;
}

// ===== Người duyệt =====
/** Thành viên đoàn (công tác) / người trong yêu cầu */
const membersOf = id => hdb.prepare('SELECT user_id, role FROM hr_request_people WHERE request_id = ?').all(id);
const isMember = (r, uid) => !!hdb.prepare('SELECT 1 FROM hr_request_people WHERE request_id = ? AND user_id = ?').get(r.id, uid);
/** Người duyệt: lãnh đạo gần nhất của người xin; yêu cầu công tác (cả đoàn) tính từ NGƯỜI TẠO (người nhập nhiệm vụ); thành viên đoàn không tự duyệt */
/** Người duyệt CẤP 2 của đơn đã qua cấp 1: lãnh đạo gần nhất phía trên người đã duyệt cấp 1 (không gồm người xin / người tạo / chính người duyệt cấp 1) */
function level2Of(r) {
  const s1 = userRow(r.approver1); if (!s1) return [];
  const skip = new Set([r.subject_user_id, r.created_by, r.approver1]);
  return [...new Set(auth.nearestLeaders(s1.id, s1.department_id, s1.org_id).map(x => x.id).filter(id => !skip.has(id)))];
}
function approversOf(r) {
  if (r.stage === 2 && r.approver1 && r.kind === 'leave') return level2Of(r);
  const base = r.kind === 'trip' ? r.created_by : r.subject_user_id, s = userRow(base); if (!s) return [];
  const skip = new Set([r.subject_user_id, r.created_by, ...(r.kind === 'trip' ? membersOf(r.id).map(x => x.user_id) : [])]);
  let ids = auth.nearestLeaders(s.id, s.department_id, s.org_id).map(x => x.id).filter(id => !skip.has(id));
  if (!ids.length) ids = hdb.prepare("SELECT user_id FROM hr_roles WHERE legal_id = ? AND role = 'hr'").all(r.legal_id).map(x => x.user_id).filter(id => !skip.has(id) && (userRow(id) || {}).active);
  return [...new Set(ids)];
}
const isApprover = (u, r) => u.role === 'root' || approversOf(r).includes(u.id);

// ===== Tin nhắn hệ thống =====
const sysMsg = (uid, kind, text, refId) => { try { chat.post(chat.sysChat(kind, uid), null, 'hrreq', text, refId); } catch (e) { console.error('hr-req tin nhắn:', e.message); } };
const touchCards = id => { try { cdb.prepare("UPDATE chat_messages SET updated_at = ? WHERE kind = 'hrreq' AND ref_id = ?").run(Date.now(), id); } catch { /* chưa có */ } };
function describe(r) {
  const who = nameOf(r.subject_user_id), span = r.from_day === r.to_day ? fmtD(r.from_day) : `${fmtD(r.from_day)} – ${fmtD(r.to_day)}`;
  if (r.kind === 'leave') return `${who} xin ${(LEAVE_TYPES[r.leave_type] || {}).label ? LEAVE_TYPES[r.leave_type].label.toLowerCase() : 'nghỉ'} ${span} (${fmtN(r.days)} ngày)`;
  if (r.kind === 'explain') return `${who} giải trình chấm công ngày ${fmtD(r.from_day)}: ${[r.ot_from ? 'vào ' + r.ot_from : '', r.ot_to ? 'ra ' + r.ot_to : ''].filter(Boolean).join(', ')} (${EXPLAIN_TYPES[r.leave_type] || ''})`;
  if (r.kind === 'ot') return `${who} đăng ký làm thêm giờ ${fmtD(r.from_day)} ${r.ot_from}–${r.ot_to} (${fmtN(r.ot_hours)} giờ, ${OT_TYPES[r.ot_day_type] || ''})`;
  if (r.kind === 'trip') { const n = membersOf(r.id).length; return `${nameOf(r.created_by)} xin cho ${n} người đi công tác ${span}${r.place ? ' tại ' + r.place : ''}${r.title ? ' — ' + r.title : ''}`; }
  return `${who}: ${KIND_LABEL[r.kind] || r.kind} ${span}`;
}
const logIt = (id, uid, action, note = '', how = '') => hdb.prepare('INSERT INTO hr_request_log (request_id, at, user_id, action, note, how) VALUES (?,?,?,?,?,?)').run(id, Date.now(), uid || null, action, txt(note, 500), how);
const getReq = id => hdb.prepare('SELECT * FROM hr_requests WHERE id = ?').get(id) || null;
/** Yêu cầu công tác gắn với nhiệm vụ (hiện thẻ nhỏ trên nhiệm vụ): Map(task_id → { id, status, state_label, from_day, to_day, place }) — mới nhất mỗi nhiệm vụ, bỏ đã huỷ */
function tripOfTask(ids) {
  const out = new Map(); if (!ids.length) return out;
  for (const r of hdb.prepare(`SELECT id, task_id, status, from_day, to_day, place FROM hr_requests WHERE kind = 'trip' AND status <> 'cancelled' AND task_id IN (${ids.map(Number).join(',')}) ORDER BY id`).all()) out.set(r.task_id, { id: r.id, status: r.status, state_label: ST[r.status] || r.status, from_day: r.from_day, to_day: r.to_day, place: r.place });
  return out;
}
function sendToApprovers(r, prefix = '') {
  const ids = approversOf(r); const t = (prefix ? prefix + ' ' : '') + describe(r) + (r.after_the_fact ? ' — xin duyệt bổ sung' : '');
  ids.forEach(id => sysMsg(id, 'approval', t, r.id));
  return ids;
}

// ===== Hiển thị =====
function canSee(c, u, r) {
  if (!r) return false;
  if (c.root) return true;
  if (r.legal_id !== c.L) return false;
  if (r.subject_user_id === u.id || r.created_by === u.id || c.hr) return true;
  if (r.kind === 'trip' && isMember(r, u.id)) return true;
  if (c.full) return true;   // kế toán lương / duyệt lương: xem số liệu (lý do bị che ở shape)
  if (approversOf(r).includes(u.id)) return true;
  const ids = r.kind === 'trip' ? membersOf(r.id).map(x => x.user_id) : [r.subject_user_id];
  return !!c.lead && ids.some(id => { const s = userRow(id), n = s && (s.department_id ?? s.org_id); return n != null && c.leadSet.has(n); });
}
function shape(c, u, r, full = false) {
  const s = userRow(r.subject_user_id), appr = isApprover(u, r), mine = r.subject_user_id === u.id || r.created_by === u.id;
  const trip = r.kind === 'trip', reasonOk = mine || appr || c.hr || c.root, lt = LEAVE_TYPES[r.leave_type] || {};
  const st = settingsOf(r.legal_id), canAct = appr && (r.status === 'pending' || r.status === 'cancel_pending') && r.subject_user_id !== u.id;
  const out = { id: r.id, kind: r.kind, kind_label: KIND_LABEL[r.kind] || r.kind, status: r.status, state_label: ST[r.status] || r.status, title: r.title, subject: { id: r.subject_user_id, name: nameOf(r.subject_user_id), unit: s ? c.t.name(s.department_id ?? s.org_id) : '' },
    created_by: r.created_by, by_name: nameOf(r.created_by), proxy: r.created_by !== r.subject_user_id, from_day: r.from_day, to_day: r.to_day, part_from: r.part_from, part_to: r.part_to, days: r.days, leave_type: r.leave_type, type_label: lt.label || '', private: !!lt.priv,
    reason: reasonOk || !lt.priv ? r.purpose : '', reason_hidden: !reasonOk && !!lt.priv, after_the_fact: !!r.after_the_fact, created_at: r.created_at, decided_at: r.decided_at, decided_by: r.decided_by ? nameOf(r.decided_by) : '', decide_reason: r.reason, cancel_reason: r.cancel_reason, signed: !!r.signed,
    sign_mode: st.sign_mode, canAct, canCancel: (r.status === 'pending' && (mine || c.hr || c.root)) || (r.status === 'approved' && mine && r.from_day > todayIso()), canRevoke: (c.hr || c.root) && r.status === 'approved', approvers: approversOf(r).map(nameOf), handover: r.handover_id ? nameOf(r.handover_id) : '', need2: !!r.need2, stage: r.stage, level_note: r.need2 && r.status === 'pending' ? (r.stage === 2 ? `Duyệt hai cấp: cấp 1 (${nameOf(r.approver1)}) đã duyệt — chờ cấp 2` : 'Duyệt hai cấp: đang chờ cấp 1, sau đó lên cấp 2') : r.need2 && r.status === 'approved' && r.approver1 ? `Duyệt hai cấp: cấp 1 ${nameOf(r.approver1)}, cấp 2 ${nameOf(r.decided_by)}` : '' };
  if (r.kind === 'ot') Object.assign(out, { ot_from: r.ot_from, ot_to: r.ot_to, ot_hours: r.ot_hours, ot_day_type: r.ot_day_type, ot_type_label: OT_TYPES[r.ot_day_type] || '', type_label: `Làm thêm giờ (${OT_TYPES[r.ot_day_type] || ''})`, reason: reasonOk ? r.purpose : '', reason_hidden: false, task_id: r.task_id || null });
  if (r.kind === 'explain') Object.assign(out, { explain_in: r.ot_from, explain_out: r.ot_to, explain_type: r.leave_type, type_label: `Giải trình chấm công (${EXPLAIN_TYPES[r.leave_type] || ''})`, reason: reasonOk ? r.purpose : '', reason_hidden: false, private: false });
  if (trip) {
    const tk = r.task_id ? cdb.prepare('SELECT id, task FROM tasks WHERE id = ?').get(r.task_id) : null;
    Object.assign(out, { place: r.place, purpose: r.purpose, reason: r.purpose, reason_hidden: false, type_label: 'Đi công tác (tính như ngày làm việc, không trừ phép)', include_off_days: !!r.include_off_days,
      people: membersOf(r.id).map(x => { const m = userRow(x.user_id); return { id: x.user_id, name: nameOf(x.user_id), unit: m ? c.t.name(m.department_id ?? m.org_id) : '', leader: x.role === 'leader' }; }),
      task: tk ? { id: tk.id, title: tk.task.slice(0, 120) } : null, canEdit: (mine || c.hr || c.root) && ['pending', 'approved'].includes(r.status) });
    out.canCancel = (r.status === 'pending' && (mine || c.hr || c.root)) || (r.status === 'approved' && mine && r.from_day > todayIso());
  }
  if (r.kind === 'leave' && r.leave_type === 'annual' && r.status === 'pending') { const b = balances(r.legal_id, r.subject_user_id); out.balance_after = b.available - b.pending; }
  if (full) {
    out.log = hdb.prepare('SELECT * FROM hr_request_log WHERE request_id = ? ORDER BY id').all(r.id).map(l => ({ at: l.at, user: l.user_id ? nameOf(l.user_id) : 'Hệ thống', action: l.action, note: l.note, how: l.how }));
    out.signs = hdb.prepare('SELECT id, user_id, at, serial, subject FROM hr_request_signs WHERE request_id = ? ORDER BY id').all(r.id).map(g => ({ ...g, user: nameOf(g.user_id) }));
  }
  return out;
}
/** Thẻ trong tin nhắn (chat.js gọi): tính lại từ dữ liệu hiện tại nên duyệt xong thẻ tự đổi trạng thái */
function card(id, u) {
  const r = getReq(id); if (!r) return null; let c; try { c = HR.ctxOf(u); } catch { return null; }
  return canSee(c, u, r) ? shape(c, u, r) : null;
}

// ===== Tạo yêu cầu nghỉ phép =====
function leaveParts(L, d) {
  const type = LEAVE_TYPES[d.leave_type] ? d.leave_type : '', from = day(d.from_day), to = day(d.to_day || d.from_day);
  if (!type) throw fail('Hãy chọn loại nghỉ.'); if (!from || !to) throw fail('Hãy chọn ngày bắt đầu và ngày kết thúc.'); if (to < from) throw fail('Ngày kết thúc không thể trước ngày bắt đầu.');
  if (to > addDays(from, 365)) throw fail('Một đơn nghỉ không dài quá 1 năm.');
  let pf = PARTS.includes(d.part_from) ? d.part_from : 'full', pt = PARTS.includes(d.part_to) ? d.part_to : 'full';
  if (from !== to) { if (pf === 'am') pf = 'full'; if (pt === 'pm') pt = 'full'; } else pt = pf;
  const list = expandDays(L, from, to, pf, pt, false);
  return { type, from, to, pf, pt, list, days: sumW(list) };
}
function preview(c, u, d) {
  const sid = +d.user_id || u.id, s = userRow(sid); if (!s || s.role === 'root') throw fail('Không tìm thấy người xin nghỉ.', 404);
  const info = HR.rowInfo(c, s), L = info.legal; if (!c.root && L !== c.L) throw fail('Không tìm thấy người xin nghỉ.', 404);
  const p = leaveParts(L, d), out = { user_id: sid, days: p.days, list: p.list, type: p.type, type_label: LEAVE_TYPES[p.type].label, after_the_fact: p.from < todayIso(), offs: [] };
  const hol = holidaysOf(L, p.from, p.to); for (let x = p.from, g = 0; x <= p.to && g < 400; x = addDays(x, 1), g++) if (!p.list.some(i => i.day === x)) out.offs.push({ day: x, why: hol.has(x) ? 'ngày lễ' : dow(x) === 0 ? 'chủ nhật' : 'thứ bảy' });
  if (p.type === 'annual') { const b = balances(L, sid); out.available = b.available; out.pending = b.pending; out.short = Math.max(0, p.days - (b.available - b.pending)); }
  return out;
}
function createLeave(c, u, d) {
  const sid = +d.subject_user_id || u.id, s = userRow(sid); if (!s || s.role === 'root') throw fail('Không tìm thấy người xin nghỉ.', 404);
  const L = HR.rowInfo(c, s).legal; if (!L || (!c.root && L !== c.L)) throw fail('Không tìm thấy người xin nghỉ.', 404);
  const proxy = sid !== u.id; if (proxy && !(c.hr || c.root)) throw fail('Chỉ vai trò Nhân sự mới nhập hộ đơn cho người khác.', 403);
  if (u.role === 'root' && !proxy) throw fail('Tài khoản quản trị hệ thống không xin nghỉ cho chính mình. Hãy chọn người cần nhập hộ.');
  const p = leaveParts(L, d), st = settingsOf(L), reason = txt(d.reason, 500);
  if (!p.list.length) throw fail('Khoảng ngày này toàn là ngày nghỉ tuần / ngày lễ — không cần xin nghỉ.');
  if ((p.type === 'other' || p.type === 'special') && !reason) throw fail('Hãy ghi lý do nghỉ.');
  const td = todayIso(), past = p.from < td;
  if (past && !(c.hr || c.root) && (new Date(td) - new Date(p.from)) / 86400000 > st.backdate_days) throw fail(`Đơn xin nghỉ đã quá ${st.backdate_days} ngày; hãy nhờ bộ phận Nhân sự nhập hộ kèm lý do.`);
  const tripClash = hdb.prepare(`SELECT r.id, r.from_day, r.to_day, r.include_off_days FROM hr_requests r WHERE r.kind = 'trip' AND r.status IN ('pending','approved','cancel_pending') AND r.from_day <= ? AND r.to_day >= ? AND EXISTS (SELECT 1 FROM hr_request_people q WHERE q.request_id = r.id AND q.user_id = ?)`).all(p.to, p.from, sid)
    .find(o => expandDays(L, o.from_day, o.to_day, 'full', 'full', !!o.include_off_days).some(x => p.list.some(y => y.day === x.day)));
  if (tripClash) throw fail(`Trùng với đợt công tác #${tripClash.id} (${fmtD(tripClash.from_day)} – ${fmtD(tripClash.to_day)}) — đi công tác là ngày làm việc nên không xin nghỉ cùng ngày. Hãy sửa đợt công tác hoặc chọn ngày khác.`);
  const clash = hdb.prepare(`SELECT id, from_day, to_day FROM hr_requests WHERE subject_user_id = ? AND kind = 'leave' AND status IN ('pending','approved','cancel_pending') AND from_day <= ? AND to_day >= ?`).all(sid, p.to, p.from)
    .find(o => expandDays(L, o.from_day, o.to_day, 'full', 'full').some(x => p.list.some(y => y.day === x.day)));
  if (clash) throw fail(`Trùng với đơn #${clash.id} (${fmtD(clash.from_day)} – ${fmtD(clash.to_day)}) của cùng người.`);
  let hand = null; if (d.handover_id) { hand = userRow(+d.handover_id); if (!hand || hand.role === 'root' || HR.rowInfo(c, hand).legal !== L) hand = null; }
  if (p.type === 'annual') {
    ensureGrant(L, sid, +p.from.slice(0, 4)); const b = balances(L, sid), free = b.available - b.pending;
    if (!st.allow_negative_leave && p.days > free + 1e-9) throw fail(`Quỹ phép năm không đủ: còn ${fmtN(Math.max(0, free))} ngày, đơn cần ${fmtN(p.days)} ngày. Hãy tách phần thiếu thành "Nghỉ không lương".`);
  }
  const now = Date.now(); let id;
  tx(() => {
    id = hdb.prepare(`INSERT INTO hr_requests (legal_id, kind, status, created_by, subject_user_id, title, from_day, to_day, part_from, part_to, days, purpose, leave_type, handover_id, after_the_fact, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(L, 'leave', 'pending', u.id, sid, LEAVE_TYPES[p.type].label, p.from, p.to, p.pf, p.pt, p.days, reason, p.type, hand ? hand.id : null, past ? 1 : 0, now, now).lastInsertRowid;
    if (st.two_level_days > 0 && p.days > st.two_level_days) hdb.prepare('UPDATE hr_requests SET need2 = 1 WHERE id = ?').run(id);   // nghỉ dài hơn N ngày: duyệt hai cấp
    hdb.prepare("INSERT INTO hr_request_people (request_id, user_id, role) VALUES (?,?,'member')").run(id, sid);
    logIt(id, u.id, proxy ? 'create_proxy' : 'create', reason);
  });
  const r = getReq(id), ap = sendToApprovers(r);
  if (!ap.length) logIt(id, null, 'no_approver', 'Chưa có người duyệt: root hoặc Nhân sự cần xử lý');
  if (proxy) sysMsg(sid, 'hr', `${nameOf(u.id)} đã nhập hộ ${describe(r).replace(nameOf(sid) + ' xin', 'đơn')} cho bạn — chờ duyệt.`, id);
  return r;
}

// ===== Yêu cầu công tác (đợt 1b): sinh từ nhiệm vụ giấy mời; một yêu cầu cho cả đoàn, một lần duyệt =====
/** Kiểm tra dữ liệu đoàn công tác. cur = yêu cầu đang sửa (bỏ qua khi tính trùng). Trả kế hoạch { L, from, to, place, purpose, title, people[{id,role}], list, days, nights, includeOff, past } */
function planTrip(c, u, d, cur = null) {
  const cs = userRow(cur ? cur.created_by : u.id); if (!cs || cs.role === 'root') throw fail('Tài khoản quản trị hệ thống không tạo yêu cầu công tác. Hãy dùng tài khoản cán bộ.');
  const L = cur ? cur.legal_id : HR.rowInfo(c, cs).legal; if (!L || (!c.root && L !== c.L)) throw fail('Bạn chưa thuộc đơn vị nào bật Quản lý nhân sự.', 403);
  const g = k => (k in d ? d[k] : cur ? { from_day: cur.from_day, to_day: cur.to_day, place: cur.place, purpose: cur.purpose, title: cur.title, include_off_days: cur.include_off_days }[k] : undefined);
  const from = day(g('from_day')), to = day(g('to_day') || g('from_day')); if (!from || !to) throw fail('Hãy chọn ngày đi và ngày về.'); if (to < from) throw fail('Ngày về không thể trước ngày đi.'); if (to > addDays(from, 120)) throw fail('Một đợt công tác không dài quá 120 ngày.');
  const place = txt(g('place'), 200); if (!place) throw fail('Hãy ghi nơi đến.');
  const title = txt(g('title'), 300), purpose = txt(g('purpose'), 1000) || title; if (!purpose) throw fail('Hãy ghi mục đích công tác.');
  let ids = 'people_ids' in d ? [...new Set((Array.isArray(d.people_ids) ? d.people_ids : []).map(Number).filter(Number.isInteger))] : cur ? membersOf(cur.id).map(x => x.user_id) : [];
  if (!ids.length) throw fail('Hãy chọn ít nhất một người đi công tác.'); if (ids.length > 60) throw fail('Một đoàn tối đa 60 người.');
  const leader = 'leader_id' in d ? +d.leader_id || 0 : cur ? (membersOf(cur.id).find(x => x.role === 'leader') || {}).user_id || 0 : 0;
  if (leader && !ids.includes(leader)) throw fail('Trưởng đoàn phải nằm trong danh sách người đi.');
  const people = ids.map(id => { const s = userRow(id); if (!s || !s.active || s.role === 'root') throw fail('Có người trong đoàn không hợp lệ.'); if (HR.rowInfo(c, s).legal !== L) throw fail(`${nameOf(id)} không thuộc cùng đơn vị pháp nhân với bạn.`); return { id, role: id === leader ? 'leader' : 'member' }; });
  const includeOff = !!g('include_off_days'), list = expandDays(L, from, to, 'full', 'full', includeOff);
  if (!list.length) throw fail('Khoảng ngày này toàn là ngày nghỉ tuần / ngày lễ. Hãy tick "tính cả ngày nghỉ" nếu đoàn thật sự làm việc những ngày đó.');
  const td = todayIso(), st = settingsOf(L), past = from < td;
  if (past && !(c.hr || c.root) && (new Date(td) - new Date(from)) / 86400000 > st.backdate_days) throw fail(`Đợt công tác đã bắt đầu quá ${st.backdate_days} ngày; hãy nhờ bộ phận Nhân sự nhập hộ kèm lý do.`);
  const exId = cur ? cur.id : 0, days = new Set(list.map(x => x.day));
  for (const p of people) {   // trùng với nghỉ phép / đợt công tác khác của cùng người
    for (const o of hdb.prepare(`SELECT r.id, r.kind, r.from_day, r.to_day, r.include_off_days FROM hr_requests r WHERE r.id <> ? AND r.status IN ('pending','approved','cancel_pending') AND r.from_day <= ? AND r.to_day >= ?
        AND ((r.kind = 'leave' AND r.subject_user_id = ?) OR (r.kind = 'trip' AND EXISTS (SELECT 1 FROM hr_request_people q WHERE q.request_id = r.id AND q.user_id = ?)))`).all(exId, to, from, p.id, p.id)) {
      if (expandDays(L, o.from_day, o.to_day, 'full', 'full', !!o.include_off_days).some(x => days.has(x.day))) throw fail(`${nameOf(p.id)} đã có ${o.kind === 'leave' ? 'đơn nghỉ phép' : 'đợt công tác'} #${o.id} (${fmtD(o.from_day)} – ${fmtD(o.to_day)}) trùng ngày với đợt này.`);
    }
  }
  const nights = Math.round((new Date(to) - new Date(from)) / 86400000);
  return { L, from, to, place, purpose, title, people, list, days: sumW(list), nights, includeOff, past };
}
function createTrip(c, u, plan, extra = {}) {
  const now = Date.now(), lead = plan.people.find(x => x.role === 'leader') || plan.people.find(x => x.id === u.id) || plan.people[0]; let id;
  tx(() => {
    id = hdb.prepare(`INSERT INTO hr_requests (legal_id, kind, status, created_by, subject_user_id, title, from_day, to_day, days, place, purpose, include_off_days, after_the_fact, task_id, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(plan.L, 'trip', 'pending', u.id, lead.id, plan.title || plan.purpose.slice(0, 120), plan.from, plan.to, plan.days, plan.place, plan.purpose, plan.includeOff ? 1 : 0, plan.past ? 1 : 0, extra.task_id || null, now, now).lastInsertRowid;
    plan.people.forEach(p => hdb.prepare('INSERT INTO hr_request_people (request_id, user_id, role) VALUES (?,?,?)').run(id, p.id, p.role));
    logIt(id, u.id, 'create', extra.task_id ? `Tạo từ nhiệm vụ #${extra.task_id}` : plan.purpose);
  });
  const r = getReq(id), ap = sendToApprovers(r);
  if (!ap.length) logIt(id, null, 'no_approver', 'Chưa có người duyệt: root hoặc Nhân sự cần xử lý');
  plan.people.forEach(p => { if (p.id !== u.id) sysMsg(p.id, 'hr', `Bạn có tên trong đoàn công tác ${fmtD(plan.from)}${plan.from === plan.to ? '' : ' – ' + fmtD(plan.to)} tại ${plan.place} (do ${nameOf(u.id)} tạo) — đang chờ duyệt.`, id); });
  return r;
}
/** Sửa yêu cầu công tác. Chỉ sửa lời văn (nơi đến, mục đích) → giữ nguyên; sửa ngày / đoàn khi đã duyệt → gỡ dấu ngày, về "Chờ duyệt" để duyệt lại */
function editTrip(c, u, r, d) {
  if (r.kind !== 'trip') throw fail('Chỉ sửa được yêu cầu công tác.');
  if (!(r.created_by === u.id || c.hr || c.root)) throw fail('Chỉ người tạo hoặc bộ phận Nhân sự sửa được.', 403);
  if (r.status !== 'pending' && r.status !== 'approved') throw fail('Yêu cầu ở trạng thái này không sửa được.', 409);
  const plan = planTrip(c, u, d, r), old = membersOf(r.id).map(x => `${x.user_id}:${x.role}`).sort().join(','), nw = plan.people.map(x => `${x.id}:${x.role}`).sort().join(',');
  const sched = plan.from !== r.from_day || plan.to !== r.to_day || old !== nw || (plan.includeOff ? 1 : 0) !== r.include_off_days, now = Date.now(); let back = false;
  tx(() => {
    hdb.prepare('UPDATE hr_requests SET title = ?, place = ?, purpose = ?, from_day = ?, to_day = ?, days = ?, include_off_days = ?, updated_at = ?, version = version + ? WHERE id = ?')
      .run(plan.title || plan.purpose.slice(0, 120), plan.place, plan.purpose, plan.from, plan.to, plan.days, plan.includeOff ? 1 : 0, now, sched ? 1 : 0, r.id);
    if (sched) { hdb.prepare('DELETE FROM hr_request_people WHERE request_id = ?').run(r.id); plan.people.forEach(p => hdb.prepare('INSERT INTO hr_request_people (request_id, user_id, role) VALUES (?,?,?)').run(r.id, p.id, p.role)); hdb.prepare('UPDATE hr_requests SET subject_user_id = ? WHERE id = ?').run((plan.people.find(x => x.role === 'leader') || plan.people.find(x => x.id === r.created_by) || plan.people[0]).id, r.id); }
    if (sched && r.status === 'approved') { hdb.prepare('DELETE FROM hr_day_marks WHERE request_id = ?').run(r.id); hdb.prepare("UPDATE hr_requests SET status = 'pending', decided_at = NULL, decided_by = NULL, signed = 0 WHERE id = ?").run(r.id); back = true; }
    logIt(r.id, u.id, sched ? 'edit_schedule' : 'edit', back ? 'Đổi ngày / đoàn sau khi đã duyệt → duyệt lại' : '');
  });
  const nr = getReq(r.id); touchCards(r.id);
  if (back) { sendToApprovers(nr, '🔁 Đã sửa, cần duyệt lại:'); tell(nr, `Yêu cầu công tác đã đổi ngày / danh sách đoàn nên cần duyệt lại: ${describe(nr)}`); }
  else if (sched) sendToApprovers(nr, '✏️ Đã sửa:');
  return nr;
}

// ===== Làm thêm giờ (đợt 1c) — giới hạn theo Bộ luật Lao động 2019, Điều 107 =====
const OT_TYPES = { normal: 'ngày thường', weekend: 'ngày nghỉ hằng tuần', holiday: 'ngày lễ, tết' };
const OT_DAY_MAX = { normal: 4, weekend: 8, holiday: 8 }, OT_MONTH_MAX = 40, HM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;   // ngày thường ≤ 50% giờ làm bình thường (8 giờ) = 4; nghỉ tuần / lễ ≤ số giờ làm bình thường của ngày đó
const otDayType = (L, d) => holidaysOf(L, d, d).has(d) ? 'holiday' : (dow(d) === 0 || dow(d) === 6) ? 'weekend' : 'normal';
const otLive = (uid, like, exceptId = 0) => hdb.prepare("SELECT COALESCE(SUM(ot_hours), 0) AS s FROM hr_requests WHERE kind = 'ot' AND subject_user_id = ? AND from_day LIKE ? AND status IN ('pending','approved','cancel_pending') AND id <> ?").get(uid, like, exceptId).s;
/** Kiểm đơn làm thêm giờ: trả { day, from, to, hours, type, month, year, warns[] }; vượt giới hạn: chặn (ot_block = 1) hoặc chỉ cảnh báo */
function otParts(L, sid, d, exceptId = 0, noBlock = false) {
  const dayIso = day(d.ot_day || d.from_day), a = String(d.ot_from || ''), b = String(d.ot_to || '');
  if (!dayIso) throw fail('Hãy chọn ngày làm thêm.'); if (!HM_RE.test(a) || !HM_RE.test(b)) throw fail('Hãy nhập giờ bắt đầu và giờ kết thúc (hh:mm).');
  const m1 = +a.slice(0, 2) * 60 + +a.slice(3), m2 = +b.slice(0, 2) * 60 + +b.slice(3); if (m2 <= m1) throw fail('Giờ kết thúc phải sau giờ bắt đầu (làm thêm qua nửa đêm: tách thành hai đơn).');
  const hours = Math.round((m2 - m1) / 60 * 100) / 100; if (hours < 0.5) throw fail('Làm thêm tối thiểu 30 phút.');
  const auto = otDayType(L, dayIso), type = OT_TYPES[d.ot_day_type] ? d.ot_day_type : auto, st = settingsOf(L), warns = [];
  const same = hdb.prepare("SELECT COALESCE(SUM(ot_hours), 0) AS s FROM hr_requests WHERE kind = 'ot' AND subject_user_id = ? AND from_day = ? AND status IN ('pending','approved','cancel_pending') AND id <> ?").get(sid, dayIso, exceptId).s;
  const month = otLive(sid, dayIso.slice(0, 7) + '%', exceptId) + hours, year = otLive(sid, dayIso.slice(0, 4) + '%', exceptId) + hours, dayTot = same + hours;
  if (dayTot > OT_DAY_MAX[type] + 1e-9) warns.push(`Làm thêm ${fmtN(dayTot)} giờ trong ngày — vượt mức ${fmtN(OT_DAY_MAX[type])} giờ cho ${OT_TYPES[type]} (Điều 107).`);
  if (month > OT_MONTH_MAX + 1e-9) warns.push(`Tổng làm thêm tháng ${dayIso.slice(5, 7)} sẽ là ${fmtN(month)} giờ — vượt 40 giờ/tháng.`);
  if (year > st.ot_year_cap + 1e-9) warns.push(`Tổng làm thêm năm ${dayIso.slice(0, 4)} sẽ là ${fmtN(year)} giờ — vượt ${st.ot_year_cap} giờ/năm.`);
  const clash = hdb.prepare("SELECT ot_from, ot_to FROM hr_requests WHERE kind = 'ot' AND subject_user_id = ? AND from_day = ? AND status IN ('pending','approved','cancel_pending') AND id <> ?").all(sid, dayIso, exceptId).find(o => o.ot_from < b && a < o.ot_to);
  if (clash) throw fail(`Trùng giờ với đơn làm thêm ${clash.ot_from}–${clash.ot_to} cùng ngày.`);
  if (hdb.prepare("SELECT 1 FROM hr_requests WHERE kind = 'leave' AND subject_user_id = ? AND status IN ('pending','approved','cancel_pending') AND from_day <= ? AND to_day >= ?").all(sid, dayIso, dayIso).length) {
    const lv = hdb.prepare("SELECT from_day, to_day, part_from, part_to FROM hr_requests WHERE kind = 'leave' AND subject_user_id = ? AND status IN ('pending','approved','cancel_pending') AND from_day <= ? AND to_day >= ?").all(sid, dayIso, dayIso);
    if (lv.some(o => expandDays(L, o.from_day, o.to_day, o.part_from, o.part_to).some(x => x.day === dayIso && x.part === 'full'))) throw fail('Ngày này bạn đã có đơn nghỉ phép cả ngày — không đăng ký làm thêm cùng ngày.');
  }
  if (warns.length && st.ot_block && !noBlock) throw fail(warns[0] + ' Pháp nhân đang chặn gửi khi vượt giới hạn; hãy giảm giờ hoặc nhờ Nhân sự xử lý.');
  return { day: dayIso, from: a, to: b, hours, type, auto, month, year, warns, block: !!st.ot_block };
}
function previewOt(c, u, d) {
  const sid = +d.user_id || u.id, s = userRow(sid); if (!s || s.role === 'root') throw fail('Không tìm thấy người đăng ký.', 404);
  const L = HR.rowInfo(c, s).legal; if (!c.root && L !== c.L) throw fail('Không tìm thấy người đăng ký.', 404);
  const dayIso = day(d.ot_day || d.from_day), p = otParts(L, sid, d, 0, true);   // xem trước: không chặn, để người dùng thấy cảnh báo
  return { user_id: sid, kind: 'ot', hours: p.hours, type: p.type, type_label: OT_TYPES[p.type], auto: p.auto, month: p.month, year: p.year, warns: p.warns, block: p.block, after_the_fact: !!dayIso && dayIso < todayIso() };
}
function createOt(c, u, d) {
  const sid = +d.subject_user_id || u.id, s = userRow(sid); if (!s || s.role === 'root') throw fail('Không tìm thấy người đăng ký.', 404);
  const L = HR.rowInfo(c, s).legal; if (!L || (!c.root && L !== c.L)) throw fail('Không tìm thấy người đăng ký.', 404);
  const proxy = sid !== u.id; if (proxy && !(c.hr || c.root)) throw fail('Chỉ vai trò Nhân sự mới nhập hộ đơn cho người khác.', 403);
  if (u.role === 'root' && !proxy) throw fail('Tài khoản quản trị hệ thống không đăng ký làm thêm cho chính mình. Hãy chọn người cần nhập hộ.');
  const p = otParts(L, sid, d), st = settingsOf(L), reason = txt(d.reason, 500); if (!reason) throw fail('Hãy ghi lý do / công việc làm thêm.');
  const td = todayIso(), past = p.day < td; if (past && !(c.hr || c.root) && (new Date(td) - new Date(p.day)) / 86400000 > st.backdate_days) throw fail(`Ngày làm thêm đã quá ${st.backdate_days} ngày; hãy nhờ bộ phận Nhân sự nhập hộ kèm lý do.`);
  const taskId = +d.task_id > 0 ? +d.task_id : null, now = Date.now(); let id;
  tx(() => {
    id = hdb.prepare(`INSERT INTO hr_requests (legal_id, kind, status, created_by, subject_user_id, title, from_day, to_day, days, purpose, ot_hours, ot_from, ot_to, ot_day_type, after_the_fact, task_id, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(L, 'ot', 'pending', u.id, sid, `Làm thêm giờ ${OT_TYPES[p.type]}`, p.day, p.day, 0, reason, p.hours, p.from, p.to, p.type, past ? 1 : 0, taskId, now, now).lastInsertRowid;
    hdb.prepare("INSERT INTO hr_request_people (request_id, user_id, role) VALUES (?,?,'member')").run(id, sid);
    logIt(id, u.id, proxy ? 'create_proxy' : 'create', reason + (p.warns.length ? ' · ' + p.warns.join(' ') : ''));
  });
  const r = getReq(id), ap = sendToApprovers(r);
  if (!ap.length) logIt(id, null, 'no_approver', 'Chưa có người duyệt: root hoặc Nhân sự cần xử lý');
  if (proxy) sysMsg(sid, 'hr', `${nameOf(u.id)} đã nhập hộ đơn làm thêm giờ cho bạn — chờ duyệt.`, id);
  return r;
}

/** Giải trình chấm công (Lần 372): người thiếu / quên chấm gửi giờ vào / ra thật + lý do → quản lý trực tiếp duyệt → hệ thống tự thêm lần chấm nguồn "explain" (bảng công tự sửa) */
function createExplain(c, u, d) {
  const att = require('./hr-att'), sid = +d.subject_user_id || u.id, s = userRow(sid); if (!s || s.role === 'root') throw fail('Không tìm thấy người giải trình.', 404);
  const L = HR.rowInfo(c, s).legal; if (!L || (!c.root && L !== c.L)) throw fail('Không tìm thấy người giải trình.', 404);
  const proxy = sid !== u.id; if (proxy && !(c.hr || c.root)) throw fail('Chỉ vai trò Nhân sự mới nhập hộ giải trình cho người khác.', 403);
  if (u.role === 'root' && !proxy) throw fail('Tài khoản quản trị hệ thống không giải trình chấm công cho chính mình.');
  const dy = day(d.day), td = todayIso(), st = settingsOf(L); if (!dy) throw fail('Hãy chọn ngày cần giải trình.'); if (dy > td) throw fail('Chưa tới ngày này nên chưa giải trình được.');
  if (!(c.hr || c.root) && (new Date(td) - new Date(dy)) / 86400000 > st.backdate_days) throw fail(`Ngày này đã quá ${st.backdate_days} ngày; hãy nhờ bộ phận Nhân sự xử lý.`);
  if (att.isLocked(L, dy)) throw fail('Tháng này đã chốt công. Hãy nhờ Nhân sự mở lại công.');
  const type = EXPLAIN_TYPES[d.explain_type] ? d.explain_type : ''; if (!type) throw fail('Hãy chọn lý do giải trình.');
  const fr = txt(d.time_in, 5), to = txt(d.time_out, 5); for (const t of [fr, to]) if (t && att.t2m(t) == null) throw fail('Giờ phải dạng HH:MM, ví dụ 08:00.'); if (!fr && !to) throw fail('Hãy nhập giờ vào và / hoặc giờ ra thực tế.');
  const reason = txt(d.reason, 500); if (!reason) throw fail('Hãy ghi rõ lý do / công việc.');
  if (hdb.prepare("SELECT 1 FROM hr_requests WHERE kind = 'explain' AND subject_user_id = ? AND from_day = ? AND status IN ('pending','approved','cancel_pending')").get(sid, dy)) throw fail('Ngày này đã có giải trình đang chờ hoặc đã được duyệt.');
  const now = Date.now(); let id;
  tx(() => {
    id = hdb.prepare(`INSERT INTO hr_requests (legal_id, kind, status, created_by, subject_user_id, title, from_day, to_day, days, purpose, leave_type, ot_from, ot_to, after_the_fact, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(L, 'explain', 'pending', u.id, sid, 'Giải trình chấm công', dy, dy, 0, reason, type, fr, to, 1, now, now).lastInsertRowid;
    hdb.prepare("INSERT INTO hr_request_people (request_id, user_id, role) VALUES (?,?,'member')").run(id, sid);
    logIt(id, u.id, proxy ? 'create_proxy' : 'create', reason);
  });
  const r = getReq(id), ap = sendToApprovers(r);
  if (!ap.length) logIt(id, null, 'no_approver', 'Chưa có người duyệt: root hoặc Nhân sự cần xử lý');
  if (proxy) sysMsg(sid, 'hr', `${nameOf(u.id)} đã nhập hộ giải trình chấm công cho bạn — chờ duyệt.`, id);
  return r;
}
/** Giờ giải trình đã duyệt → lần chấm nguồn 'explain' (xoá hết lần cũ của đơn rồi ghi lại: chạy lại ra cùng kết quả) */
function writeExplain(r, by) {
  const att = require('./hr-att'); if (att.isLocked(r.legal_id, r.from_day)) throw fail('Tháng này đã chốt công. Hãy mở lại công trước khi duyệt / thu hồi giải trình.', 409);
  const meta = JSON.stringify({ req: r.id }); hdb.prepare("DELETE FROM at_punches WHERE source = 'explain' AND meta = ?").run(meta);
  const a = att.t2m(r.ot_from), b = att.t2m(r.ot_to), base = new Date(r.from_day + 'T00:00:00').getTime();
  for (const [t, nextDay] of [[a, false], [b, a != null && b != null && b < a]]) {
    if (t == null) continue; const at = base + (nextDay ? 864e5 : 0) + t * 60000;
    hdb.prepare("INSERT INTO at_punches (legal_id, user_id, at, day, source, meta, created_by, note) VALUES (?,?,?,?,'explain',?,?,?)").run(r.legal_id, r.subject_user_id, at, nextDay ? addDays(r.from_day, 1) : r.from_day, meta, by || null, 'Giải trình #' + r.id);
  }
}

// ===== Duyệt (một hàm duy nhất) =====
function docOf(r) {
  const people = hdb.prepare('SELECT user_id, role FROM hr_request_people WHERE request_id = ? ORDER BY user_id').all(r.id);
  return Buffer.from(JSON.stringify({ v: 1, so: r.id, loai: r.kind, buoc: r.stage, loai_nghi: r.leave_type, nguoi: r.subject_user_id, tu: r.from_day, den: r.to_day, buoi_dau: r.part_from, buoi_cuoi: r.part_to, ngay: r.days, ly_do: r.purpose, noi_den: r.place, gio_tu: r.ot_from, gio_den: r.ot_to, gio: r.ot_hours, loai_ngay: r.ot_day_type, doan: people, phien_ban: r.version, nguoi_tao: r.created_by }), 'utf8');
}
function writeMarksAndLedger(r, by) {
  const L = r.legal_id;
  if (r.kind === 'trip') {   // công tác = ngày đi làm: dấu 'trip' cho từng người, từng ngày làm việc; KHÔNG đụng quỹ phép
    const list = expandDays(L, r.from_day, r.to_day, 'full', 'full', !!r.include_off_days), now = Date.now(), nights = Math.round((new Date(r.to_day) - new Date(r.from_day)) / 86400000);
    hdb.prepare('DELETE FROM hr_day_marks WHERE request_id = ?').run(r.id);
    for (const m of membersOf(r.id)) for (const x of list) hdb.prepare("INSERT INTO hr_day_marks (legal_id, user_id, day, kind, part, place, nights, request_id, created_at) VALUES (?,?,?,'trip',?,?,?,?,?)").run(L, m.user_id, x.day, x.part, r.place, nights, r.id, now);
    return;
  }
  if (r.kind === 'explain') return writeExplain(r, by);
  if (r.kind === 'ot') {   // làm thêm giờ: một dấu 'ot' kèm số giờ đã duyệt + loại ngày; chỉ giờ đã duyệt mới được tính lương (đợt 3)
    hdb.prepare('DELETE FROM hr_day_marks WHERE request_id = ?').run(r.id);
    hdb.prepare("INSERT INTO hr_day_marks (legal_id, user_id, day, kind, part, hours, ot_day_type, request_id, created_at) VALUES (?,?,?,'ot','full',?,?,?,?)").run(L, r.subject_user_id, r.from_day, r.ot_hours, r.ot_day_type, r.id, Date.now());
    return;
  }
  const lt = LEAVE_TYPES[r.leave_type]; if (r.kind !== 'leave' || !lt) return;
  const list = expandDays(L, r.from_day, r.to_day, r.part_from, r.part_to, !!r.include_off_days), now = Date.now();
  hdb.prepare('DELETE FROM hr_day_marks WHERE request_id = ?').run(r.id);   // chạy lại cho cùng yêu cầu ra cùng kết quả
  for (const x of list) hdb.prepare('INSERT INTO hr_day_marks (legal_id, user_id, day, kind, part, sub, request_id, created_at) VALUES (?,?,?,?,?,?,?,?)').run(L, r.subject_user_id, x.day, lt.mark, x.part, r.leave_type, r.id, now);
  if (lt.deduct) {
    hdb.prepare("DELETE FROM hr_leave_ledger WHERE request_id = ? AND kind = 'use'").run(r.id);
    for (const [yr, n] of planUse(L, r.subject_user_id, list)) if (n > 0) ledgerAdd(L, r.subject_user_id, yr, 'use', -n, r.id, `Nghỉ phép ${fmtD(r.from_day)}${r.from_day === r.to_day ? '' : ' – ' + fmtD(r.to_day)}`, by);
  }
}
function clearMarksAndLedger(r, by, why) {
  if (r.kind === 'explain') { const att = require('./hr-att'); if (att.isLocked(r.legal_id, r.from_day)) throw fail('Tháng này đã chốt công. Hãy mở lại công trước.', 409); hdb.prepare("DELETE FROM at_punches WHERE source = 'explain' AND meta = ?").run(JSON.stringify({ req: r.id })); return; }
  hdb.prepare('DELETE FROM hr_day_marks WHERE request_id = ?').run(r.id);
  for (const x of hdb.prepare("SELECT year, SUM(days) AS s FROM hr_leave_ledger WHERE request_id = ? AND kind = 'use' GROUP BY year").all(r.id)) if (x.s < 0) ledgerAdd(r.legal_id, r.subject_user_id, x.year, 'restore', -x.s, r.id, why, by);
}
const tell = (r, text) => { for (const id of new Set([r.subject_user_id, r.created_by, ...(r.kind === 'trip' ? membersOf(r.id).map(x => x.user_id) : [])])) sysMsg(id, 'hr', text, r.id); };
async function decide(c, u, r, d) {
  if (r.status !== 'pending' && r.status !== 'cancel_pending') throw fail('Yêu cầu này đã được xử lý. Hãy tải lại.', 409);
  if (!isApprover(u, r)) throw fail('Bạn không phải người duyệt yêu cầu này.', 403);
  if (r.subject_user_id === u.id || r.created_by === u.id && u.role !== 'root' || (r.kind === 'trip' && u.role !== 'root' && isMember(r, u.id))) throw fail('Không tự duyệt đơn của chính mình.', 403);
  const st = settingsOf(r.legal_id), approve = d.decision === 'approve', reason = txt(d.reason, 500);
  if (d.decision !== 'approve' && d.decision !== 'reject') throw fail('Quyết định không hợp lệ.');
  if (!approve && !reason && r.status === 'pending') throw fail('Hãy ghi lý do từ chối.');
  let how = 'tick', signed = null;
  if (approve && st.sign_mode !== 'off') {
    if (d.sign && d.sign.signature) {
      const rr = await auth.tokenCheck(u, docOf(r), d.sign.signature, d.sign.cert); if (!rr.ok) throw fail(rr.error || 'Chữ ký số không hợp lệ.');
      signed = { cert: rr.cert, how: rr.how || '', tokenId: rr.tokenId, sig: String(d.sign.signature) }; how = 'sign';
    } else if (st.sign_mode === 'required') throw Object.assign(fail('Pháp nhân này yêu cầu ký số khi duyệt. Hãy dùng nút "Ký số và đồng ý".', 428), { signRequired: true });
  }
  const cur = getReq(r.id); if (cur.status !== r.status) throw fail('Yêu cầu này vừa được người khác xử lý.', 409);
  const now = Date.now(); let res;
  tx(() => {
    if (r.status === 'pending') {
      if (approve) {
        if (r.leave_type === 'annual' && !st.allow_negative_leave) { const b = balances(r.legal_id, r.subject_user_id); if (r.days > b.available + 1e-9) throw fail(`Quỹ phép năm của ${nameOf(r.subject_user_id)} không đủ (còn ${fmtN(b.available)} ngày, đơn ${fmtN(r.days)} ngày). Hãy từ chối hoặc nhờ Nhân sự điều chỉnh quỹ phép.`, 409); }
        if (r.need2 && r.stage === 1 && u.role !== 'root') {   // đơn nghỉ dài: người duyệt cấp 1 xong thì chuyển lên cấp 2 (nếu có người)
          const l2 = level2Of({ ...r, approver1: u.id });
          if (l2.length) {
            hdb.prepare('UPDATE hr_requests SET stage = 2, approver1 = ?, updated_at = ? WHERE id = ?').run(u.id, now, r.id);
            if (signed) hdb.prepare('INSERT INTO hr_request_signs (request_id, user_id, at, doc, signature, cert, serial, subject, how) VALUES (?,?,?,?,?,?,?,?,?)').run(r.id, u.id, now, docOf(r).toString('utf8'), signed.sig, signed.cert.raw.toString('base64'), signed.cert.serialNumber, signed.cert.subject.replace(/\n/g, ', '), signed.how);
            logIt(r.id, u.id, 'approve_l1', reason, how); res = 'stage2'; return;
          }
          logIt(r.id, null, 'no_level2', 'Không có người duyệt cấp 2 phía trên: cấp 1 là cấp cuối');
        }
        writeMarksAndLedger(r, u.id);
        hdb.prepare("UPDATE hr_requests SET status = 'approved', stage = 1, decided_at = ?, decided_by = ?, approver_id = ?, updated_at = ?, signed = ?, reason = '' WHERE id = ?").run(now, u.id, u.id, now, signed ? 1 : 0, r.id);
        if (signed) { hdb.prepare('INSERT INTO hr_request_signs (request_id, user_id, at, doc, signature, cert, serial, subject, how) VALUES (?,?,?,?,?,?,?,?,?)').run(r.id, u.id, now, docOf(r).toString('utf8'), signed.sig, signed.cert.raw.toString('base64'), signed.cert.serialNumber, signed.cert.subject.replace(/\n/g, ', '), signed.how); if (signed.tokenId) adb.prepare('UPDATE user_tokens SET last_used_at = ? WHERE id = ?').run(now, signed.tokenId); }
        logIt(r.id, u.id, 'approve', reason, how); res = 'approved';
      } else { hdb.prepare("UPDATE hr_requests SET status = 'rejected', decided_at = ?, decided_by = ?, reason = ?, updated_at = ? WHERE id = ?").run(now, u.id, reason, now, r.id); logIt(r.id, u.id, 'reject', reason, 'tick'); res = 'rejected'; }
    } else if (approve) {   // duyệt yêu cầu huỷ
      clearMarksAndLedger(r, u.id, 'Huỷ đơn đã duyệt'); hdb.prepare("UPDATE hr_requests SET status = 'cancelled', decided_at = ?, decided_by = ?, updated_at = ? WHERE id = ?").run(now, u.id, now, r.id); logIt(r.id, u.id, 'cancel_approve', reason, how); res = 'cancelled';
    } else { hdb.prepare("UPDATE hr_requests SET status = 'approved', updated_at = ? WHERE id = ?").run(now, r.id); logIt(r.id, u.id, 'cancel_reject', reason, 'tick'); res = 'kept'; }
  });
  const nr = getReq(r.id); touchCards(r.id);
  const who = nameOf(u.id), text = describe(nr);
  if (res === 'stage2') { tell(nr, `✅ ${who} đã duyệt cấp 1: ${text}. Đơn chuyển lên cấp 2.`); sendToApprovers(nr, '⬆️ Chờ duyệt cấp 2:'); }
  else if (res === 'approved') tell(nr, `✅ ${who} đã duyệt: ${text}.${signed ? ' (có ký số)' : ''}`);
  else if (res === 'rejected') tell(nr, `❌ ${who} đã từ chối: ${text}. Lý do: ${reason}`);
  else if (res === 'cancelled') tell(nr, `↩️ ${who} đã đồng ý huỷ: ${text}.${nr.kind === 'leave' ? ' Quỹ phép đã được hoàn lại.' : ''}`);
  else tell(nr, `${who} không đồng ý huỷ nên đơn vẫn có hiệu lực: ${text}.${reason ? ' Lý do: ' + reason : ''}`);
  return nr;
}
function cancel(c, u, r, d) {
  const reason = txt(d.reason, 500), mine = r.subject_user_id === u.id || r.created_by === u.id, now = Date.now();
  if (r.status === 'pending') {
    if (!(mine || c.hr || c.root)) throw fail('Bạn không huỷ được đơn này.', 403);
    hdb.prepare("UPDATE hr_requests SET status = 'cancelled', updated_at = ?, cancel_reason = ? WHERE id = ?").run(now, reason, r.id); logIt(r.id, u.id, 'cancel', reason);
    touchCards(r.id); approversOf(r).forEach(id => sysMsg(id, 'approval', `${nameOf(u.id)} đã huỷ: ${describe(r)}`, r.id));
  } else if (r.status === 'approved') {
    if (!mine) throw fail('Chỉ người xin hoặc người tạo đơn xin huỷ được.', 403);
    if (r.from_day <= todayIso()) throw fail('Đơn đã tới ngày nghỉ, không tự huỷ được. Hãy nhờ bộ phận Nhân sự thu hồi.');
    if (!reason) throw fail('Hãy ghi lý do xin huỷ.');
    hdb.prepare("UPDATE hr_requests SET status = 'cancel_pending', cancel_reason = ?, updated_at = ? WHERE id = ?").run(reason, now, r.id); logIt(r.id, u.id, 'cancel_request', reason);
    touchCards(r.id); sendToApprovers(getReq(r.id), '↩️ Xin huỷ:');
  } else throw fail('Đơn ở trạng thái này không huỷ được.', 409);
  return getReq(r.id);
}
function revoke(c, u, r, d) {
  if (!(c.hr || c.root)) throw fail('Chỉ vai trò Nhân sự thu hồi được.', 403); const reason = txt(d.reason, 500); if (!reason) throw fail('Hãy ghi lý do thu hồi.');
  if (r.status !== 'approved' && r.status !== 'cancel_pending') throw fail('Chỉ thu hồi được đơn đã duyệt.', 409);
  const now = Date.now(); tx(() => { clearMarksAndLedger(r, u.id, 'Thu hồi đơn'); hdb.prepare("UPDATE hr_requests SET status = 'revoked', decided_at = ?, decided_by = ?, reason = ?, updated_at = ? WHERE id = ?").run(now, u.id, reason, now, r.id); logIt(r.id, u.id, 'revoke', reason); });
  touchCards(r.id); tell(getReq(r.id), `⛔ Bộ phận Nhân sự đã thu hồi: ${describe(r)}. Lý do: ${reason}`); return getReq(r.id);
}

// ===== API =====
/** Trả true nếu đã xử lý. ok(code, obj) do hr.js truyền vào */
async function handle(c, u, req, p, m, q, ok, readBody, res) {
  if (p === '/api/hr/requests/meta' && m === 'GET') {
    const L = c.root ? (+q.get('legal') || 0) : c.L, st = L ? settingsOf(L) : { ...SETTING_DEFAULT }, bal = !c.root && L ? balances(L, u.id) : null;
    const todo = hdb.prepare("SELECT * FROM hr_requests WHERE status IN ('pending','cancel_pending')" + (c.root ? '' : ' AND legal_id = ?')).all(...(c.root ? [] : [c.L])).filter(r => r.subject_user_id !== u.id && isApprover(u, r)).length;
    return ok(200, { explainTypes: EXPLAIN_TYPES, otTypes: OT_TYPES, otLimits: { day: OT_DAY_MAX, month: OT_MONTH_MAX, year: st.ot_year_cap, block: !!st.ot_block }, leaveTypes: Object.entries(LEAVE_TYPES).map(([k, v]) => ({ key: k, label: v.label, deduct: !!v.deduct })), parts: PART_LABEL, states: ST, settings: { sign_mode: st.sign_mode, backdate_days: st.backdate_days, allow_negative_leave: st.allow_negative_leave }, balance: bal, todo, isHr: c.hr, isLead: c.lead, root: c.root, canSetting: c.hr || c.canGrant });
  }
  if (p === '/api/hr/requests/preview' && m === 'POST') { const d = await readBody(req); return ok(200, d.kind === 'ot' ? previewOt(c, u, d) : preview(c, u, d)); }
  if (p === '/api/hr/requests' && m === 'GET') {
    const scope = q.get('scope') || 'mine', kind = q.get('kind') || '', status = q.get('status') || '', month = q.get('month') || '', uid = +q.get('user') || 0, k = txt(q.get('q'), 100).toLowerCase(), unit = +q.get('unit') || 0, lim = Math.min(500, +q.get('limit') || 200);
    let rows = hdb.prepare('SELECT * FROM hr_requests ' + (c.root ? '' : 'WHERE legal_id = ' + (+c.L | 0)) + ' ORDER BY id DESC LIMIT 2000').all();
    const subs = unit ? c.t.sub(unit) : null;
    rows = rows.filter(r => {
      if (kind && r.kind !== kind) return false; if (status && r.status !== status) return false; if (uid && r.subject_user_id !== uid && !(r.kind === 'trip' && isMember(r, uid))) return false;
      if (month && !(r.from_day.slice(0, 7) <= month && r.to_day.slice(0, 7) >= month)) return false;
      if (subs) { const s = userRow(r.subject_user_id); if (!s || !subs.has(s.department_id ?? s.org_id)) return false; }
      if (scope === 'mine') return r.subject_user_id === u.id || r.created_by === u.id || (r.kind === 'trip' && isMember(r, u.id));
      if (scope === 'todo') return (r.status === 'pending' || r.status === 'cancel_pending') && r.subject_user_id !== u.id && isApprover(u, r);
      return canSee(c, u, r);
    });
    if (k) rows = rows.filter(r => `${nameOf(r.subject_user_id)} ${r.title} ${r.purpose}`.toLowerCase().includes(k));
    if (q.get('format') === 'xlsx') return sendXlsx(res, 'Don-tu', requestsSheet(c, u, rows));
    return ok(200, { total: rows.length, items: rows.slice(0, lim).map(r => shape(c, u, r)) });
  }
  if (p === '/api/hr/requests' && m === 'POST') {
    const d = await readBody(req), kind = d.kind || 'leave'; if (!['leave', 'trip', 'ot', 'explain'].includes(kind)) throw fail('Loại yêu cầu này chưa mở (sắp có).');
    const r = kind === 'trip' ? createTrip(c, u, planTrip(c, u, d)) : kind === 'ot' ? createOt(c, u, d) : kind === 'explain' ? createExplain(c, u, d) : createLeave(c, u, d); return ok(201, shape(c, u, r, true));
  }
  const mr = p.match(/^\/api\/hr\/requests\/(\d+)(?:\/(decide|cancel|revoke|sign-challenge|edit))?$/);
  if (mr) {
    const r = getReq(+mr[1]); if (!r || !canSee(c, u, r)) return ok(404, { error: 'Không tìm thấy yêu cầu' });
    if (!mr[2] && m === 'GET') return ok(200, shape(c, u, r, true));
    if (m !== 'POST') return ok(405, { error: 'Không hỗ trợ' });
    if (mr[2] === 'sign-challenge') { if (!isApprover(u, r)) throw fail('Bạn không phải người duyệt yêu cầu này.', 403); return ok(200, { hash: require('crypto').createHash('sha256').update(docOf(r)).digest('base64'), mode: settingsOf(r.legal_id).sign_mode }); }
    const d = await readBody(req);
    if (mr[2] === 'decide') return ok(200, shape(c, u, await decide(c, u, r, d), true));
    if (mr[2] === 'cancel') return ok(200, shape(c, u, cancel(c, u, r, d), true));
    if (mr[2] === 'revoke') return ok(200, shape(c, u, revoke(c, u, r, d), true));
    if (mr[2] === 'edit') return ok(200, shape(c, u, editTrip(c, u, r, d), true));
  }

  // ----- Quỹ phép -----
  if (p === '/api/hr/leave/balance' && m === 'GET') {
    const sid = +q.get('user_id') || u.id, s = userRow(sid); if (!s || s.role === 'root') return ok(404, { error: 'Không tìm thấy' });
    const L = HR.rowInfo(c, s).legal; if (!c.root && L !== c.L) return ok(404, { error: 'Không tìm thấy' });
    if (sid !== u.id && !(c.hr || c.root || c.full)) return ok(403, { error: 'Bạn chỉ xem được quỹ phép của mình.' });
    const b = balances(L, sid), ledger = hdb.prepare('SELECT * FROM hr_leave_ledger WHERE user_id = ? ORDER BY id DESC LIMIT 200').all(sid).map(x => ({ ...x, by: x.by_user ? nameOf(x.by_user) : '' }));
    return ok(200, { user: { id: sid, name: nameOf(sid) }, ...b, ledger });
  }
  if (p === '/api/hr/leave/balances' && m === 'GET') {
    if (!(c.hr || c.root || c.full)) return ok(403, { error: 'Chỉ vai trò Nhân sự xem được quỹ phép cả đơn vị.' });
    const y = +q.get('year') || +todayIso().slice(0, 4), td = todayIso(), items = [];
    for (const { r } of HR.visible(c, u)) { const L = HR.rowInfo(c, r).legal; if (!L || !r.active) continue; const b = balances(L, r.id, td), row = b.rows.find(x => x.year === y) || { grant: 0, use: 0, restore: 0, expire: 0, adjust: 0, bal: 0 };
      items.push({ user_id: r.id, name: r.full_name || r.username, unit: c.t.name(r.department_id ?? r.org_id), ord: c.t.ord(r.department_id ?? r.org_id), path: c.t.path(r.department_id ?? r.org_id), year: y, grant: row.grant, adjust: row.adjust, used: -(row.use + row.restore), expired: -row.expire, bal: row.bal, available: b.available, pending: b.pending }); }
    items.sort((a, b) => a.ord - b.ord || a.name.localeCompare(b.name, 'vi')); return ok(200, { year: y, items });
  }
  if (p === '/api/hr/leave/adjust' && m === 'POST') {
    if (!(c.hr || c.root)) return ok(403, { error: 'Chỉ vai trò Nhân sự điều chỉnh được quỹ phép.' });
    const d = await readBody(req), s = userRow(+d.user_id); if (!s || s.role === 'root') return ok(404, { error: 'Không tìm thấy' });
    const L = HR.rowInfo(c, s).legal; if (!c.root && L !== c.L) return ok(404, { error: 'Không tìm thấy' });
    const days = Math.round(+d.days * 2) / 2, note = txt(d.note, 300), yr = +d.year || +todayIso().slice(0, 4);
    if (!days || Math.abs(days) > 60) throw fail('Số ngày điều chỉnh phải khác 0 và không quá 60.'); if (!note) throw fail('Điều chỉnh quỹ phép bắt buộc ghi lý do.');
    ensureGrant(L, s.id, yr); ledgerAdd(L, s.id, yr, 'adjust', days, null, note, u.id); auth.audit(u, 'hr_leave_adjust', `${s.username}: ${days > 0 ? '+' : ''}${days} ngày phép ${yr} — ${note}`, req);
    return ok(200, balances(L, s.id));
  }
  if (p === '/api/hr/leave/grant' && m === 'POST') {
    if (!(c.hr || c.root)) return ok(403, { error: 'Chỉ vai trò Nhân sự cấp phép năm được.' });
    const d = await readBody(req), yr = +d.year || +todayIso().slice(0, 4); let n = 0;
    for (const { r } of HR.visible(c, u)) { const L = HR.rowInfo(c, r).legal; if (L && r.active && (c.root || L === c.L) && ensureGrant(L, r.id, yr)) n++; }
    auth.audit(u, 'hr_leave_grant', `cấp phép năm ${yr} cho ${n} người`, req); return ok(200, { granted: n });
  }

  // ----- Ô trên Tổng quan QLNS: hôm nay ai nghỉ / đi công tác, đơn chờ quá hạn -----
  if (p === '/api/hr/leave/today' && m === 'GET') {
    if (!(c.hr || c.root || c.full || c.lead)) return ok(200, { out: 0, trip: 0, overdue: 0, names: [] });
    const td = todayIso(), marks = visibleMarks(c, u, td, td), leave = marks.filter(x => x.kind.startsWith('leave')), trip = new Set(marks.filter(x => x.kind === 'trip').map(x => x.user_id));
    const overdue = hdb.prepare("SELECT * FROM hr_requests WHERE status IN ('pending','cancel_pending')" + (c.root ? '' : ' AND legal_id = ' + (+c.L | 0))).all().filter(r => Math.floor((Date.now() - r.updated_at) / 864e5) >= settingsOf(r.legal_id).remind_days && canSee(c, u, r)).length;
    return ok(200, { out: new Set(leave.map(x => x.user_id)).size, trip: trip.size, overdue, names: [...new Set(leave.map(x => x.name))].slice(0, 8) });
  }
  // ----- Lịch nghỉ (QLNS): ai nghỉ / đi công tác / làm thêm theo ngày, cảnh báo ngày đơn vị vắng quá nửa -----
  if (p === '/api/hr/leave/calendar' && m === 'GET') {
    if (!(c.hr || c.root || c.full || c.lead)) return ok(403, { error: 'Chỉ Nhân sự và lãnh đạo xem được Lịch nghỉ.' });
    const mo = monthOf(q.get('month')), [from, to] = monthRange(mo), marks = visibleMarks(c, u, from, to), byDay = new Map();
    for (const x of marks) (byDay.get(x.day) || byDay.set(x.day, []).get(x.day)).push(x);
    const heads = new Map(); for (const { r } of HR.visible(c, u)) { if (!r.active) continue; const n = r.department_id ?? r.org_id; if (n != null) heads.set(n, (heads.get(n) || 0) + 1); }
    const days = [], alerts = [];
    for (let d = from, g = 0; d <= to && g < 40; d = addDays(d, 1), g++) {
      const items = byDay.get(d) || []; days.push({ day: d, dow: dow(d), items });
      const out = new Map(); for (const x of items) if (x.kind.startsWith('leave')) { const s = userRow(x.user_id), n = s && (s.department_id ?? s.org_id); if (n != null) { const set = out.get(n) || new Set(); set.add(x.user_id); out.set(n, set); } }
      for (const [n, set] of out) { const tot = heads.get(n) || 0; if (tot >= 2 && set.size * 2 > tot) alerts.push({ day: d, unit: c.t.name(n), out: set.size, total: tot }); }
    }
    return ok(200, { month: mo, days, alerts });
  }
  // ----- Tổng hợp tháng: bảng đầu vào của chấm công / lương (chỉ số liệu, không có lý do nghỉ ốm) -----
  if (p === '/api/hr/leave/summary' && m === 'GET') {
    if (!(c.hr || c.root || c.full)) return ok(403, { error: 'Chỉ Nhân sự và kế toán lương xem được Tổng hợp tháng.' });
    const sum = monthSummary(c, u, monthOf(q.get('month')));
    if (q.get('format') === 'xlsx') return sendXlsx(res, 'Tong-hop-' + sum.month, summarySheet(sum));
    return ok(200, sum);
  }

  // ----- Cấu hình -----
  if (p === '/api/hr/settings' && (m === 'GET' || m === 'PUT')) {
    if (!(c.hr || c.canGrant)) return ok(403, { error: 'Chỉ Nhân sự, quản trị viên tổ chức hoặc quản trị hệ thống xem / đặt cấu hình.' });
    const d = m === 'PUT' ? await readBody(req) : {}, L = c.root ? (+(m === 'PUT' ? d.legal : q.get('legal')) || 0) : c.L; if (!L) throw fail('Hãy chọn đơn vị (cơ quan pháp nhân).');
    if (m === 'PUT') { const s = putSettings(L, d); auth.audit(u, 'hr_settings', `ký số ${s.sign_mode}, bổ sung ${s.backdate_days} ngày`, req); return ok(200, { legal_id: L, ...s }); }
    const s = settingsOf(L), noTok = s.sign_mode === 'required' ? approverNoToken(L) : [];
    return ok(200, { legal_id: L, ...s, no_token: noTok });
  }

  // ----- Dấu ngày cho lịch (lớp "Nghỉ phép" của Lịch công tác) -----
  if (p === '/api/hr/marks' && m === 'GET') {
    const from = day(q.get('from')), to = day(q.get('to')); if (!from || !to || to < from || to > addDays(from, 100)) throw fail('Khoảng ngày không hợp lệ (tối đa 100 ngày).');
    return ok(200, { items: visibleMarks(c, u, from, to) });
  }
  return false;
}
/** Dấu ngày người xem được: chính mình, cấp dưới (lãnh đạo), mọi người (Nhân sự / kế toán lương / root). Không lộ loại nghỉ ốm — chỉ "Nghỉ không lương" / "Nghỉ phép" */
function visibleMarks(c, u, from, to) {
  const rows = hdb.prepare('SELECT * FROM hr_day_marks WHERE day >= ? AND day <= ?' + (c.root ? '' : ' AND legal_id = ?') + ' ORDER BY day, user_id').all(...(c.root ? [from, to] : [from, to, c.L])), items = [];
  for (const x of rows) {
    const s = userRow(x.user_id); if (!s) continue; const seeAll = c.root || c.hr || c.full, node = s.department_id ?? s.org_id;
    if (!(x.user_id === u.id || seeAll || (c.lead && node != null && c.leadSet.has(node)))) continue;
    items.push({ user_id: x.user_id, name: nameOf(x.user_id), unit: c.t.name(node), day: x.day, kind: x.kind, part: x.part, label: x.kind === 'leave_paid' ? 'Nghỉ phép' : x.kind === 'leave_unpaid' ? 'Nghỉ không lương' : x.kind === 'trip' ? 'Công tác' : x.kind === 'ot' ? 'Làm thêm giờ' : x.kind, place: x.place, hours: x.hours, ot_day_type: x.ot_day_type, sub: x.sub, request_id: x.request_id });
  }
  return items;
}
/** Sự kiện cho Lịch công tác (calendar.js): lớp "Nghỉ phép" — cả ngày, mỗi người một viên */
function calendarEvents(u, from, to) {
  if (!HR.enabledFor(u) || u.finOnly) return [];
  const c = HR.ctxOf(u); if (!c.root && !c.L) return [];
  const out = [], TL = { pending: ' (chờ duyệt)', cancel_pending: ' (xin huỷ)', rejected: ' (không được duyệt)' };
  for (const r of hdb.prepare("SELECT * FROM hr_requests WHERE kind = 'trip' AND status IN ('pending','approved','cancel_pending','rejected') AND from_day <= ? AND to_day >= ?" + (c.root ? '' : ' AND legal_id = ?')).all(...(c.root ? [to, from] : [to, from, c.L]))) {
    if (!canSee(c, u, r)) continue;
    const n = membersOf(r.id).length, who = nameOf(r.subject_user_id);
    for (let d = r.from_day < from ? from : r.from_day, g = 0; d <= r.to_day && d <= to && g < 400; d = addDays(d, 1), g++)
      out.push({ kind: 'trip', id: r.id, title: `Công tác: ${r.place} — ${n} người${TL[r.status] || ''}`, date: d, allDay: true, who: who + (n > 1 ? ` +${n - 1}` : ''), link: `leaves.html?id=${r.id}` });
  }
  return out.concat(visibleMarks(c, u, from, to).filter(x => x.kind !== 'trip' && x.kind !== 'ot').map(x => ({ kind: 'leave', id: x.request_id, title: `${x.name} — ${x.label}${x.part === 'am' ? ' (sáng)' : x.part === 'pm' ? ' (chiều)' : ''}`, date: x.day, allDay: true, who: x.unit, link: `leaves.html?id=${x.request_id}` })));
}
const monthOf = v => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(v || '')) ? v : todayIso().slice(0, 7);
const monthRange = mo => [mo + '-01', mo + '-' + String(new Date(+mo.slice(0, 4), +mo.slice(5), 0).getDate()).padStart(2, '0')];
const wDay = x => x.part === 'full' ? 1 : 0.5;
const ZERO = () => ({ annual: 0, paid_other: 0, unpaid: 0, trip: 0, ot_normal: 0, ot_weekend: 0, ot_holiday: 0 });
function monthSummary(c, u, mo) {
  const [from, to] = monthRange(mo), rows = hdb.prepare('SELECT * FROM hr_day_marks WHERE day >= ? AND day <= ?' + (c.root ? '' : ' AND legal_id = ?')).all(...(c.root ? [from, to] : [from, to, c.L])), by = new Map();
  for (const x of rows) { const o = by.get(x.user_id) || by.set(x.user_id, ZERO()).get(x.user_id);
    if (x.kind === 'leave_paid') o[x.sub === 'annual' ? 'annual' : 'paid_other'] += wDay(x); else if (x.kind === 'leave_unpaid') o.unpaid += wDay(x); else if (x.kind === 'trip') o.trip += wDay(x); else if (x.kind === 'ot') o['ot_' + (x.ot_day_type || 'normal')] += x.hours; }
  const items = [];
  for (const { r } of HR.visible(c, u)) {
    if (!r.active) continue; const L = HR.rowInfo(c, r).legal, o = by.get(r.id) || ZERO(), emp = hdb.prepare('SELECT emp_code FROM hr_employees WHERE user_id = ?').get(r.id);
    items.push({ user_id: r.id, name: r.full_name || r.username, code: emp ? emp.emp_code : '', unit: c.t.name(r.department_id ?? r.org_id), ord: c.t.ord(r.department_id ?? r.org_id), work_days: sumW(expandDays(L, from, to, 'full', 'full')), ...o, ot_total: o.ot_normal + o.ot_weekend + o.ot_holiday });
  }
  items.sort((a, b) => a.ord - b.ord || a.name.localeCompare(b.name, 'vi'));
  return { month: mo, items, totals: items.reduce((t, x) => { for (const k of ['annual', 'paid_other', 'unpaid', 'trip', 'ot_normal', 'ot_weekend', 'ot_holiday', 'ot_total']) t[k] = (t[k] || 0) + x[k]; return t; }, {}) };
}
const num = n => Math.round(n * 100) / 100;
function summarySheet(sm) {
  return { name: 'Tổng hợp ' + sm.month, head: ['STT', 'Họ và tên', 'Mã NV', 'Đơn vị', 'Ngày làm việc trong tháng', 'Nghỉ phép năm (ngày)', 'Nghỉ có lương khác (ngày)', 'Nghỉ không lương (ngày)', 'Công tác (ngày)', 'Làm thêm ngày thường (giờ)', 'Làm thêm ngày nghỉ tuần (giờ)', 'Làm thêm ngày lễ (giờ)', 'Tổng giờ làm thêm'], widths: [6, 28, 12, 30, 14, 14, 14, 14, 12, 14, 14, 14, 14],
    rows: sm.items.map((x, i) => [i + 1, x.name, x.code, x.unit, x.work_days, num(x.annual), num(x.paid_other), num(x.unpaid), num(x.trip), num(x.ot_normal), num(x.ot_weekend), num(x.ot_holiday), num(x.ot_total)]) };
}
function requestsSheet(c, u, rows) {
  const KL = { leave: 'Nghỉ phép', ot: 'Làm thêm giờ', trip: 'Công tác' }, dm = x => x ? x.split('-').reverse().join('/') : '';
  return { name: 'Đơn từ', head: ['Số', 'Loại', 'Người', 'Đơn vị', 'Từ ngày', 'Đến ngày', 'Số ngày', 'Giờ làm thêm', 'Trạng thái', 'Nơi đến / loại', 'Người duyệt', 'Ngày gửi'], widths: [8, 14, 26, 30, 12, 12, 10, 12, 14, 34, 24, 18],
    rows: rows.map(r => { const sh = shape(c, u, r); return [r.id, KL[r.kind] || r.kind, r.kind === 'trip' ? nameOf(r.created_by) + (sh.people ? ' (+' + sh.people.length + ' người)' : '') : sh.subject.name, sh.subject.unit, dm(r.from_day), dm(r.to_day), num(r.days), r.kind === 'ot' ? num(r.ot_hours) : '', ST[r.status] || r.status, r.kind === 'trip' ? r.place : r.kind === 'ot' ? OT_TYPES[r.ot_day_type] : sh.type_label, sh.decided_by, new Date(r.created_at).toLocaleString('vi-VN')]; }) };
}
function sendXlsx(res, name, sheet) {
  const buf = require('./xlsx-write').writeXlsx(sheet);
  res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="' + name + '.xlsx"', 'Cache-Control': 'no-store' }); res.end(buf); return true;
}

// ===== Nhắc duyệt / nhắc hợp đồng hết hạn (dedupe bằng hr_remind_sent) =====
hdb.exec('CREATE TABLE IF NOT EXISTS hr_remind_sent (k TEXT PRIMARY KEY, at INTEGER NOT NULL)');
const sentBefore = k => !!hdb.prepare('SELECT 1 FROM hr_remind_sent WHERE k = ?').get(k), markSent = k => hdb.prepare('INSERT OR IGNORE INTO hr_remind_sent (k, at) VALUES (?, ?)').run(k, Date.now());
/** Yêu cầu chờ quá remind_days ngày → nhắc người duyệt (mỗi ngày một lần, tối đa 3 lần); ngày bắt đầu đã tới mà chưa duyệt → báo người tạo và Nhân sự (một lần); hợp đồng sắp hết hạn → báo Nhân sự (30 ngày, 7 ngày, đã quá hạn). Trả số tin đã gửi */
function remindTick(today = todayIso()) {
  let n = 0;
  const hrOf = L => hdb.prepare("SELECT user_id FROM hr_roles WHERE legal_id = ? AND role = 'hr'").all(L).map(x => x.user_id).filter(id => (userRow(id) || {}).active);
  for (const r of hdb.prepare("SELECT * FROM hr_requests WHERE status IN ('pending','cancel_pending')").all()) {
    const age = Math.floor((Date.now() - r.updated_at) / 864e5), st = settingsOf(r.legal_id);
    if (age >= st.remind_days && !sentBefore('rem:' + r.id + ':' + today) && hdb.prepare("SELECT COUNT(*) AS c FROM hr_request_log WHERE request_id = ? AND action = 'remind'").get(r.id).c < 3) {
      approversOf(r).forEach(id => { sysMsg(id, 'approval', '⏰ Nhắc duyệt (đã chờ ' + age + ' ngày): ' + describe(r), r.id); n++; }); logIt(r.id, null, 'remind', 'Chờ ' + age + ' ngày'); markSent('rem:' + r.id + ':' + today);
    }
    if (r.from_day <= today && !sentBefore('start:' + r.id)) {
      new Set([r.created_by, r.subject_user_id, ...hrOf(r.legal_id)]).forEach(id => { sysMsg(id, 'hr', '⚠️ Đã tới ngày bắt đầu mà chưa được duyệt: ' + describe(r), r.id); n++; }); markSent('start:' + r.id);
    }
  }
  const lim30 = addDays(today, 30), lim7 = addDays(today, 7);
  for (const e of hdb.prepare("SELECT user_id, legal_id FROM hr_employees WHERE status <> 'Đã nghỉ'").all()) {
    const k = hdb.prepare("SELECT * FROM hr_contracts WHERE user_id = ? ORDER BY CASE WHEN end_day = '' THEN 1 ELSE 0 END, end_day DESC, id DESC LIMIT 1").get(e.user_id); if (!k || !k.end_day || k.end_day > lim30) continue;
    const tag = k.end_day < today ? 'late' : k.end_day <= lim7 ? '7' : '30', key = 'con:' + k.id + ':' + tag; if (sentBefore(key)) continue;
    const text = k.end_day < today ? 'Hợp đồng của ' + nameOf(e.user_id) + ' đã hết hạn từ ' + fmtD(k.end_day) + ' — cần ký mới hoặc cập nhật.' : 'Hợp đồng của ' + nameOf(e.user_id) + ' hết hạn ngày ' + fmtD(k.end_day) + ' (còn ' + Math.round((new Date(k.end_day) - new Date(today)) / 864e5) + ' ngày).';
    hrOf(e.legal_id).forEach(id => { try { chat.notify(id, '📄 ' + text); n++; } catch { /* bỏ qua */ } }); markSent(key);
  }
  try { for (const x of require('./hr-att').missingScan(today)) { const fresh = x.days.filter(d => !sentBefore('miss:' + x.uid + ':' + d)); if (!fresh.length) continue; chat.notify(x.uid, '⏰ Bạn thiếu chấm công các ngày: ' + fresh.map(fmtD).join(', ') + '. Hãy vào QLNS › Chấm công của tôi, bấm "Giải trình" để gửi lãnh đạo duyệt.'); fresh.forEach(d => markSent('miss:' + x.uid + ':' + d)); n++; } } catch (e) { console.error('hr nhắc thiếu chấm công:', e.message); }
  return n;
}
if (!process.env.HR_NO_REMIND) { const t = setInterval(() => { const h = new Date().getHours(); if (h >= 7 && h < 19) { try { remindTick(); } catch (e) { console.error('hr nhắc việc:', e.message); } } }, 30 * 60 * 1000); if (t.unref) t.unref(); }
/** Người có thể duyệt ở pháp nhân L nhưng chưa có token còn hạn (cảnh báo khi bật "bắt buộc ký") */
function approverNoToken(L) {
  const out = new Map();
  const ctx = { t: HR.tree() };
  for (const s of adb.prepare("SELECT id, department_id, org_id FROM users WHERE active = 1 AND role <> 'root'").all()) {
    if (HR.rowInfo(ctx, s).legal !== L) continue;
    for (const l of auth.nearestLeaders(s.id, s.department_id, s.org_id)) if (!out.has(l.id) && !auth.tokensOf(l.id, true).length) out.set(l.id, nameOf(l.id));
  }
  return [...out].map(([id, name]) => ({ id, name }));
}

module.exports = { handle, card, calendarEvents, planTrip, createTrip, tripOfTask, remindTick, LEAVE_TYPES, ST };
