// server/hr-att.js — QLNS đợt 2: chấm công. Thiết kế: project note/DESIGN-nhan-su.md mục 5.3–5.5.
// Ca làm + lịch ca; ba cách chấm (nút web, mã QR động đổi 30 giây, vị trí) + nhập tay của Nhân sự; bảng công tháng DỰNG TỪ: ca + lần chấm + dấu ngày của đơn đã duyệt (hr_day_marks) + ngày lễ.
// Lần chấm (at_punches) KHÔNG sửa, KHÔNG xoá — sai thì Nhân sự ghi "điều chỉnh ngày" (at_adjust, có lý do) hoặc thêm lần chấm nhập tay. Chốt công = khoá tháng (at_locks); mở lại phải ghi lý do.
// Không KPI, không xếp hạng, không điểm cá nhân: chỉ số liệu công để tính lương.
const crypto = require('crypto');
const HR = require('./hr'), auth = require('./auth'), { adb } = auth;
const { hdb, fail, txt, day, todayIso, addDays } = HR;

hdb.exec(`
CREATE TABLE IF NOT EXISTS at_settings (legal_id INTEGER PRIMARY KEY, web_on INTEGER NOT NULL DEFAULT 1, qr_on INTEGER NOT NULL DEFAULT 0, gps_on INTEGER NOT NULL DEFAULT 0, lat REAL NOT NULL DEFAULT 0, lng REAL NOT NULL DEFAULT 0, radius INTEGER NOT NULL DEFAULT 200,
  sat_work INTEGER NOT NULL DEFAULT 0, qr_secret TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS at_shifts (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, name TEXT NOT NULL, start_t TEXT NOT NULL, end_t TEXT NOT NULL, break_from TEXT NOT NULL DEFAULT '', break_to TEXT NOT NULL DEFAULT '',
  grace_late INTEGER NOT NULL DEFAULT 5, grace_early INTEGER NOT NULL DEFAULT 5, def INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE INDEX IF NOT EXISTS at_shift_legal ON at_shifts (legal_id);
CREATE TABLE IF NOT EXISTS at_shift_plan (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, user_id INTEGER NOT NULL DEFAULT 0, shift_id INTEGER NOT NULL, from_day TEXT NOT NULL, to_day TEXT NOT NULL DEFAULT '', dows TEXT NOT NULL DEFAULT '12345', created_by INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS at_plan_legal ON at_shift_plan (legal_id);
CREATE TABLE IF NOT EXISTS at_punches (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL, day TEXT NOT NULL, source TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', created_by INTEGER, note TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS at_punch_user ON at_punches (user_id, day);
CREATE INDEX IF NOT EXISTS at_punch_legal ON at_punches (legal_id, day);
CREATE TABLE IF NOT EXISTS at_adjust (user_id INTEGER NOT NULL, day TEXT NOT NULL, legal_id INTEGER NOT NULL, code TEXT NOT NULL, work REAL NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', by_user INTEGER, at INTEGER NOT NULL, PRIMARY KEY (user_id, day));
CREATE TABLE IF NOT EXISTS at_locks (legal_id INTEGER NOT NULL, month TEXT NOT NULL, locked_by INTEGER, locked_at INTEGER NOT NULL, PRIMARY KEY (legal_id, month));
CREATE TABLE IF NOT EXISTS at_confirm (user_id INTEGER NOT NULL, month TEXT NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, resolved_by INTEGER, resolved_at INTEGER, PRIMARY KEY (user_id, month));
`);
try { hdb.exec("ALTER TABLE at_settings ADD COLUMN imp_map TEXT NOT NULL DEFAULT ''"); } catch { /* đã có cột */ }
try { hdb.exec("ALTER TABLE at_settings ADD COLUMN ip_list TEXT NOT NULL DEFAULT ''"); } catch { /* đã có cột */ }
try { hdb.exec("ALTER TABLE at_shift_plan ADD COLUMN rot TEXT NOT NULL DEFAULT ''"); } catch { /* đã có cột */ }

const nameOf = id => { const r = adb.prepare('SELECT full_name, username FROM users WHERE id = ?').get(id); return r ? r.full_name || r.username : '#' + id; };
const MONTH = /^\d{4}-\d{2}$/, monthOf = v => MONTH.test(String(v || '')) ? String(v) : todayIso().slice(0, 7);
const monthRange = mo => { const y = +mo.slice(0, 4), m = +mo.slice(5), last = new Date(y, m, 0).getDate(); return [mo + '-01', mo + '-' + String(last).padStart(2, '0')]; };
const dow = iso => new Date(iso + 'T00:00:00').getDay();
const t2m = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
const m2t = n => String(Math.floor(n / 60) % 24).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
const r2 = n => Math.round(n * 100) / 100;
const localDay = ts => { const d = new Date(ts), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const localMin = ts => { const d = new Date(ts); return d.getHours() * 60 + d.getMinutes(); };

// ===== Giới hạn theo mạng văn phòng (Lần 376): chỉ áp cho NÚT chấm công trên web; mã QR (đã phải có mặt tại màn hình văn phòng) và vị trí (có bán kính) không bị hạn chế thêm =====
const v4n = s => { const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(s)); if (!m || m.slice(1).some(x => +x > 255)) return null; return ((+m[1] << 24) >>> 0) + (+m[2] << 16) + (+m[3] << 8) + +m[4]; };
/** IPv6 → số 128 bit (BigInt), hoặc null nếu không hợp lệ. Hiểu dạng rút gọn "::" và đuôi IPv4 nhúng; bỏ phần "%vùng" (Lần 386) */
const v6n = s => {
  s = String(s).trim().replace(/%.*$/, '').toLowerCase();
  if (!s.includes(':') || !/^[0-9a-f:.]+$/.test(s)) return null;
  const m4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (m4) { const n = v4n(m4[1]); if (n == null) return null; s = s.slice(0, -m4[1].length) + ((n >>> 16) & 0xffff).toString(16) + ':' + (n & 0xffff).toString(16); }
  const parts = s.split('::'); if (parts.length > 2) return null;
  const head = parts[0] ? parts[0].split(':') : [], tail = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  if (parts.length === 1 && head.length !== 8) return null;
  if (parts.length === 2 && head.length + tail.length > 7) return null;
  const groups = parts.length === 2 ? [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail] : head;
  if (groups.some(g => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.reduce((a, g) => (a << 16n) | BigInt(parseInt(g, 16)), 0n);
};
const V6ALL = (1n << 128n) - 1n;
/** Chuẩn hoá danh sách IP / dải IP, phân tách bằng dấu phẩy, xuống dòng hoặc khoảng trắng: IPv4 (a.b.c.d, a.b.c.d/n) và IPv6 (địa chỉ hoặc dải x::/n, n ≤ 128); ném lỗi nếu có mục sai */
function ipListNorm(v) {
  const out = []; for (let e of String(v ?? '').split(/[\s,;]+/).filter(Boolean)) {
    e = e.replace(/^::ffff:/i, '');
    if (e.includes('/')) {
      const [b, k] = e.split('/'), v6 = b.includes(':');
      if (!/^\d{1,3}$/.test(k) || (v6 ? v6n(b) == null || +k > 128 : v4n(b) == null || +k > 32)) throw fail(`"${e}" không phải dải IP hợp lệ (ví dụ 203.0.113.0/24 hoặc 2001:db8:abcd::/48).`);
    }
    else if (v4n(e) == null && v6n(e) == null) throw fail(`"${e}" không phải địa chỉ IP hợp lệ.`);
    out.push(e.toLowerCase());
  }
  if (out.length > 20) throw fail('Tối đa 20 địa chỉ / dải IP.'); return [...new Set(out)].join(',');
}
function ipAllowed(list, ip) {
  ip = String(ip || '').replace(/^::ffff:/i, ''); const n = v4n(ip), n6 = n == null ? v6n(ip) : null;
  for (const e of String(list || '').split(',').filter(Boolean)) {
    if (e.includes('/')) {
      const [b, k] = e.split('/');
      if (b.includes(':')) {   // dải IPv6: so các bit đầu
        const bn = v6n(b); if (bn == null || n6 == null || !(+k >= 0 && +k <= 128)) continue;
        const mask = +k === 0 ? 0n : (V6ALL << BigInt(128 - +k)) & V6ALL; if ((n6 & mask) === (bn & mask)) return true;
      } else {
        const bn = v4n(b); if (bn == null || n == null) continue; const mask = +k === 0 ? 0 : (0xFFFFFFFF << (32 - +k)) >>> 0; if (((n & mask) >>> 0) === ((bn & mask) >>> 0)) return true;
      }
    }
    else if (e.includes(':')) { const en = v6n(e); if (en != null && n6 != null && en === n6) return true; }   // địa chỉ IPv6 nguyên: so theo giá trị, không so chữ (khác cách viết rút gọn vẫn khớp)
    else if (e.toLowerCase() === ip.toLowerCase()) return true;
  }
  return false;
}

// ===== Cấu hình theo pháp nhân =====
const SET_DEFAULT = { ip_list: '', web_on: 1, qr_on: 0, gps_on: 0, lat: 0, lng: 0, radius: 200, sat_work: 0 };
const settingsOf = L => ({ ...SET_DEFAULT, ...(hdb.prepare('SELECT * FROM at_settings WHERE legal_id = ?').get(L) || {}) });
function putSettings(L, d) {
  const n = settingsOf(L), b = v => v ? 1 : 0;
  if (d.web_on !== undefined) n.web_on = b(d.web_on); if (d.qr_on !== undefined) n.qr_on = b(d.qr_on); if (d.gps_on !== undefined) n.gps_on = b(d.gps_on); if (d.sat_work !== undefined) n.sat_work = b(d.sat_work);
  if (d.lat !== undefined) { const v = +String(d.lat).replace(',', '.') || 0; if (Math.abs(v) > 90) throw fail('Vĩ độ không hợp lệ.'); n.lat = v; }
  if (d.lng !== undefined) { const v = +String(d.lng).replace(',', '.') || 0; if (Math.abs(v) > 180) throw fail('Kinh độ không hợp lệ.'); n.lng = v; }
  if (d.ip_list !== undefined) n.ip_list = ipListNorm(d.ip_list);
  if (d.radius !== undefined) n.radius = Math.max(20, Math.min(5000, Math.floor(+d.radius) || 200));
  if (n.gps_on && !(n.lat || n.lng)) throw fail('Bật chấm công theo vị trí thì phải nhập toạ độ điểm làm việc (hoặc bấm "Lấy vị trí hiện tại").');
  if (!n.web_on && !n.qr_on && !n.gps_on) throw fail('Phải bật ít nhất một cách chấm công (hoặc chỉ dùng nhập tay: khi đó bật "Nút chấm trên web" rồi không ai dùng cũng được).');
  hdb.prepare(`INSERT INTO at_settings (legal_id, web_on, qr_on, gps_on, lat, lng, radius, sat_work, ip_list, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (legal_id) DO UPDATE SET ip_list = excluded.ip_list, web_on = excluded.web_on, qr_on = excluded.qr_on, gps_on = excluded.gps_on, lat = excluded.lat, lng = excluded.lng, radius = excluded.radius, sat_work = excluded.sat_work, updated_at = excluded.updated_at`)
    .run(L, n.web_on, n.qr_on, n.gps_on, n.lat, n.lng, n.radius, n.sat_work, n.ip_list || '', Date.now());
  return settingsOf(L);
}
/** Ca hành chính dựng sẵn cho pháp nhân (một lần) */
function ensureDefaultShift(L) {
  if (hdb.prepare('SELECT 1 FROM at_shifts WHERE legal_id = ? AND def = 1').get(L)) return;
  hdb.prepare("INSERT INTO at_shifts (legal_id, name, start_t, end_t, break_from, break_to, grace_late, grace_early, def, active) VALUES (?,?,?,?,?,?,5,5,1,1)").run(L, 'Hành chính', '08:00', '17:00', '12:00', '13:00');
}

// ===== Ca =====
/** Chuẩn hoá một ca: giờ tuyệt đối theo phút (ca qua nửa đêm: ra > 1440), số phút làm thực (đã trừ nghỉ giữa ca) */
function shiftInfo(s) {
  const st = t2m(s.start_t); let en = t2m(s.end_t); const cross = en <= st; if (cross) en += 1440;
  let bf = t2m(s.break_from), bt = t2m(s.break_to), brk = 0;
  if (bf != null && bt != null) { if (bf < st) bf += 1440; if (bt < st) bt += 1440; if (bt > bf) brk = bt - bf; else { bf = bt = null; } } else { bf = bt = null; }
  return { id: s.id, name: s.name, st, en, cross, bf, bt, brk, net: en - st - brk, grace_late: s.grace_late, grace_early: s.grace_early, night: cross || st >= 18 * 60 || en > 24 * 60 + 5 * 60 };
}
function shiftBody(d, cur) {
  const name = txt(d.name ?? (cur && cur.name), 60); if (!name) throw fail('Hãy nhập tên ca.');
  const start_t = txt(d.start_t ?? (cur && cur.start_t), 5), end_t = txt(d.end_t ?? (cur && cur.end_t), 5);
  if (t2m(start_t) == null || t2m(end_t) == null) throw fail('Giờ vào / giờ ra phải dạng HH:MM, ví dụ 08:00.');
  if (t2m(start_t) === t2m(end_t)) throw fail('Giờ vào và giờ ra không được trùng nhau.');
  const bf = txt(d.break_from ?? (cur && cur.break_from) ?? '', 5), bt = txt(d.break_to ?? (cur && cur.break_to) ?? '', 5);
  if ((bf || bt) && (t2m(bf) == null || t2m(bt) == null)) throw fail('Giờ nghỉ giữa ca phải dạng HH:MM (hoặc để trống cả hai).');
  const g = v => Math.max(0, Math.min(60, Math.floor(+v) || 0));
  const out = { name, start_t, end_t, break_from: bf, break_to: bt, grace_late: g(d.grace_late ?? (cur ? cur.grace_late : 5)), grace_early: g(d.grace_early ?? (cur ? cur.grace_early : 5)) };
  const inf = shiftInfo(out); if (inf.net <= 0) throw fail('Thời gian nghỉ giữa ca lớn hơn thời gian làm việc.');
  out.warn = inf.net > 480 ? [`Ca này làm ${r2(inf.net / 60)} giờ/ngày, vượt 8 giờ/ngày (Bộ luật Lao động 2019, Điều 105): phần vượt chỉ tính là làm thêm giờ khi có đơn.`] : [];
  return out;
}
const planWarn = (sh, dows) => { const w = shiftInfo(sh).net * dows.length / 60; return w > 48 ? [`Lịch này làm ${r2(w)} giờ/tuần, vượt 48 giờ/tuần (Điều 105): phần vượt chỉ tính là làm thêm giờ khi có đơn.`] : []; };
const shiftOut = s => ({ ...s, info: shiftInfo(s) });

/** Ca của (người, ngày): lịch riêng của người > lịch chung cả đơn vị > ca hành chính mặc định (thứ 2–6, thêm thứ 7 nếu bật). null = ngày nghỉ */
function makeShiftFor(L, st) {
  ensureDefaultShift(L);
  const shifts = new Map(hdb.prepare('SELECT * FROM at_shifts WHERE legal_id = ?').all(L).map(s => [s.id, s])), plans = hdb.prepare('SELECT * FROM at_shift_plan WHERE legal_id = ? ORDER BY from_day DESC, id DESC').all(L);
  const def = [...shifts.values()].find(s => s.def), memo = new Map();
  return (uid, d) => {
    const k = uid + '|' + d; if (memo.has(k)) return memo.get(k);
    const w = dow(d); let best = null;
    for (const pass of [uid, 0]) { best = plans.find(p => p.user_id === pass && p.from_day <= d && (!p.to_day || p.to_day >= d) && p.dows.includes(String(w))); if (best) break; }
    let r = null;
    if (best && best.rot) { const rot = JSON.parse(best.rot), mon = x => addDays(x, -((dow(x) + 6) % 7)), wk = Math.floor((new Date(mon(d) + 'T00:00:00') - new Date(mon(best.from_day) + 'T00:00:00')) / 6048e5), sid = rot[((wk % rot.length) + rot.length) % rot.length]; r = sid ? shiftInfo(shifts.get(sid) || def) : null; }   // ca xoay theo tuần: tuần thứ k lấy phần tử k mod n (0 = nghỉ cả tuần)
    else if (best) r = shiftInfo(shifts.get(best.shift_id) || def);
    else if (def && ((w >= 1 && w <= 5) || (w === 6 && st.sat_work))) r = shiftInfo(def);
    memo.set(k, r); return r;
  };
}

// ===== Dựng bảng công =====
/** Tỷ lệ giờ làm thêm rơi vào ban đêm (22:00–06:00) của các dấu làm thêm trong ngày, trọng số theo giờ đã duyệt (đọc giờ từ đơn gốc) */
const nightMin = (a, b) => { if (a == null || b == null) return 0; if (b <= a) b += 1440; let n = 0; for (let t = a; t < b; t++) { const m = t % 1440; if (m >= 1320 || m < 360) n++; } return n; };
function nightRatio(otm) {
  let tot = 0, nt = 0;
  for (const x of otm) { const r = x.request_id ? hdb.prepare('SELECT ot_from, ot_to FROM hr_requests WHERE id = ?').get(x.request_id) : null; if (!r || !x.hours) continue; const a = t2m(r.ot_from), b = t2m(r.ot_to); if (a == null || b == null) continue; const span = (b <= a ? b + 1440 : b) - a; tot += x.hours; nt += x.hours * nightMin(a, b) / (span || 1); }
  return tot ? nt / tot : 0;
}
const CODE_LEAVE = { annual: 'P', sick: 'Ô' };
/** Bảng công một pháp nhân L cho tháng `mo` của các người trong `users` ([{id, prof}]). Trả { items: [{ user, days[], sum }], locked } */
function buildSheet(L, mo, users) {
  const [from, to] = monthRange(mo), st = settingsOf(L), shiftFor = makeShiftFor(L, st), today = todayIso();
  const hol = new Map(hdb.prepare('SELECT day, name FROM hr_holidays WHERE legal_id = ? AND day >= ? AND day <= ?').all(L, from, to).map(r => [r.day, r.name]));
  const marks = new Map(); for (const x of hdb.prepare('SELECT * FROM hr_day_marks WHERE legal_id = ? AND day >= ? AND day <= ?').all(L, from, to)) { const k = x.user_id + '|' + x.day; (marks.get(k) || marks.set(k, []).get(k)).push(x); }
  const adj = new Map(hdb.prepare('SELECT * FROM at_adjust WHERE legal_id = ? AND day >= ? AND day <= ?').all(L, from, to).map(x => [x.user_id + '|' + x.day, x]));
  const rawP = hdb.prepare('SELECT * FROM at_punches WHERE legal_id = ? AND day >= ? AND day <= ? ORDER BY at').all(L, addDays(from, -1), addDays(to, 1)), punches = new Map();
  for (const p of rawP) {   // ca đêm: lần chấm trước 12 giờ trưa thuộc ca của ngày hôm trước nếu hôm trước có ca qua nửa đêm
    let d = p.day; if (localMin(p.at) < 720) { const sp = shiftFor(p.user_id, addDays(d, -1)); if (sp && sp.cross) d = addDays(d, -1); }
    if (d < from || d > to) continue; const k = p.user_id + '|' + d; (punches.get(k) || punches.set(k, []).get(k)).push({ ...p, d });
  }
  const hasPunchData = new Set(rawP.map(p => p.user_id));
  const expl = new Map(hdb.prepare("SELECT id, subject_user_id, from_day, status FROM hr_requests WHERE legal_id = ? AND kind = 'explain' AND status IN ('pending','approved') AND from_day >= ? AND from_day <= ?").all(L, from, to).map(x => [x.subject_user_id + '|' + x.from_day, { id: x.id, status: x.status }]));
  const items = [];
  for (const { id: uid, prof } of users) {
    const days = [], sum = { std: 0, std_full: 0, work: 0, leave_annual: 0, leave_paid_other: 0, leave_unpaid: 0, trip: 0, holiday: 0, absent: 0, missing: 0, late_count: 0, late_min: 0, early_min: 0, ot_approved: 0, ot_actual: 0, ot_counted: 0 };
    for (let d = from, g = 0; d <= to && g < 40; d = addDays(d, 1), g++) {
      const row = { day: d, dow: dow(d), code: '', work: 0, flags: [] }, w = dow(d);
      if ((prof && prof.join_day && d < prof.join_day) || (prof && prof.leave_day && d > prof.leave_day)) { row.out = true; if (shiftFor(uid, d)) sum.std_full += 1; days.push(row); continue; }   // std_full: công chuẩn ĐỦ THÁNG (kể cả ngày chưa vào / đã nghỉ việc) — dùng chia lương theo công
      const sh = shiftFor(uid, d), mk = marks.get(uid + '|' + d) || [], ps = punches.get(uid + '|' + d) || [], holName = hol.get(d);
      const trip = mk.some(x => x.kind === 'trip'), leaves = mk.filter(x => x.kind === 'leave_paid' || x.kind === 'leave_unpaid'), otm = mk.filter(x => x.kind === 'ot');
      row.punches = ps.map(p => { let meta = {}; try { meta = JSON.parse(p.meta); } catch { /* bỏ */ } return { id: p.id, at: p.at, source: p.source, out: !!meta.out, note: p.note || '' }; });
      let leaveWork = 0, leaveCode = '', lastPart = 'full';
      for (const x of leaves) { const half = x.part === 'am' || x.part === 'pm', lw = half ? 0.5 : 1; lastPart = x.part; row.leave_part = x.part;
        const code = x.kind === 'leave_unpaid' && x.sub !== 'sick' ? 'KL' : x.sub === 'sick' ? 'Ô' : CODE_LEAVE[x.sub] || 'P';
        leaveCode = leaveCode ? leaveCode : code; row.request_id = x.request_id;
        if (x.kind === 'leave_paid') leaveWork += lw;
        if (sh && !holName) { if (x.kind === 'leave_unpaid') sum.leave_unpaid += lw; else if (x.sub === 'annual') sum.leave_annual += lw; else sum.leave_paid_other += lw; }
      }
      const inT = ps.length ? Math.min(...ps.map(p => (p.day === d ? 0 : p.day > d ? 1440 : -1440) + localMin(p.at))) : null, outT = ps.length > 1 ? Math.max(...ps.map(p => (p.day === d ? 0 : p.day > d ? 1440 : -1440) + localMin(p.at))) : null;
      if (ps.length) { row.in = inT; row.out_t = outT; }
      row.shift = sh ? sh.name : '';
      // --- mã công ---
      if (holName) { row.code = 'L'; row.work = 1; row.holiday = holName; if (sh) sum.holiday += 1; }
      else if (!sh) { row.code = ''; row.rest = true; }
      else if (trip) { row.code = 'CT'; row.work = 1; row.request_id = (mk.find(x => x.kind === 'trip') || {}).request_id; sum.trip += 1; }
      else if (leaves.length && lastPart === 'full') { row.code = leaveCode; row.work = leaveWork; }
      else {
        // ngày có mặt (hoặc nửa ngày có phép)
        const half = leaves.length ? 0.5 : 1, a = { code: '', work: 0 };
        let stRef = sh.st, enRef = sh.en, net = sh.net;
        if (leaves.length) { net = sh.net / 2; if (lastPart === 'am') stRef = sh.bt != null ? sh.bt : sh.st + Math.round(sh.net / 2); else enRef = sh.bf != null ? sh.bf : sh.en - Math.round(sh.net / 2); }
        if (ps.length >= 2) {
          const late = inT - stRef > sh.grace_late ? inT - stRef : 0, early = enRef - outT > sh.grace_early ? enRef - outT : 0;
          row.late = Math.max(0, late); row.early = Math.max(0, early);
          a.work = r2(half * Math.max(0, Math.min(1, (net - row.late - row.early) / net))); a.code = 'X';
          if (row.late) { sum.late_count += 1; sum.late_min += row.late; } sum.early_min += row.early;
        } else if (ps.length === 1) { a.code = '?'; row.flags.push('missing'); sum.missing += 1; }
        else if (d < today) { a.code = 'V'; row.flags.push('absent'); row.absent_w = half; sum.absent += half; }
        row.code = leaves.length ? (a.code ? leaveCode + '/' + a.code : leaveCode) : a.code; row.work = r2(leaveWork + a.work);
      }
      if (sh) { sum.std += 1; sum.std_full += 1; }
      // --- làm thêm giờ ---
      const approved = otm.reduce((s, x) => s + x.hours, 0); let actual = 0;
      if (ps.length >= 2) { if (sh && !holName) actual = Math.max(0, outT - sh.en) / 60; else actual = (outT - inT) / 60; }
      if (approved || actual >= 0.5) {
        row.ot = { approved: r2(approved), actual: r2(actual), type: (otm[0] || {}).ot_day_type || (holName ? 'holiday' : !sh ? 'weekend' : 'normal'), counted: approved ? r2(hasPunchData.has(uid) ? Math.min(approved, actual) : approved) : 0 };
        row.ot.night = otm.length && row.ot.counted ? r2(row.ot.counted * nightRatio(otm)) : 0;   // phần giờ làm thêm ban đêm (22:00–06:00) theo giờ ghi trên đơn — để tính phụ cấp đêm
        if (!approved) row.flags.push('ot_no_request');
        sum.ot_approved += row.ot.approved; sum.ot_actual += row.ot.actual; sum.ot_counted += row.ot.counted;
      }
      if (expl.has(uid + '|' + d)) row.explain = expl.get(uid + '|' + d);
      const ad = adj.get(uid + '|' + d); if (ad) { row.adjusted = { code: ad.code, work: ad.work, note: ad.note, by: nameOf(ad.by_user), at: ad.at }; row.code = ad.code; row.work = ad.work; if (row.flags.includes('absent')) sum.absent -= row.absent_w || 1; if (row.flags.includes('missing')) sum.missing -= 1; row.flags = row.flags.filter(f => f !== 'absent' && f !== 'missing'); }
      sum.work += row.work; days.push(row);
    }
    Object.keys(sum).forEach(k => { sum[k] = r2(sum[k]); });
    items.push({ user_id: uid, days, sum });
  }
  return { month: mo, locked: !!hdb.prepare('SELECT 1 FROM at_locks WHERE legal_id = ? AND month = ?').get(L, mo), items };
}
/** Thiếu / thừa công đáng chú ý của người này tháng này (để nhắc giải trình, Tổng quan) */
const missingCount = (L, uid, mo) => { const s = buildSheet(L, mo, [{ id: uid, prof: hdb.prepare('SELECT * FROM hr_employees WHERE user_id = ?').get(uid) }]); return s.items[0].days.filter(d => d.flags.includes('missing') || d.flags.includes('absent')).length; };

// ===== Chấm công =====
const qrSecret = L => { const r = hdb.prepare('SELECT qr_secret FROM at_settings WHERE legal_id = ?').get(L); if (r && r.qr_secret) return r.qr_secret; const s = crypto.randomBytes(24).toString('hex'); hdb.prepare('INSERT INTO at_settings (legal_id, qr_secret) VALUES (?, ?) ON CONFLICT (legal_id) DO UPDATE SET qr_secret = excluded.qr_secret').run(L, s); return s; };
const qrCodeAt = (L, slot) => crypto.createHmac('sha256', qrSecret(L)).update(String(slot)).digest('hex').slice(0, 10);
const qrSlot = (now = Date.now()) => Math.floor(now / 30000);
/** Mã QR hiện hành; quét bằng mã của khe hiện tại hoặc khe liền trước (tối đa ~60 giây) mới hợp lệ */
const qrText = (L, now) => 'BITATT|' + L + '|' + qrCodeAt(L, qrSlot(now));
function qrValid(L, text, now = Date.now()) { const m = /^BITATT\|(\d+)\|([0-9a-f]{10})$/.exec(String(text || '').trim()); if (!m || +m[1] !== L) return false; const s = qrSlot(now); return m[2] === qrCodeAt(L, s) || m[2] === qrCodeAt(L, s - 1); }
const hav = (a, b, c, d) => { const R = 6371000, rad = x => x * Math.PI / 180, dl = rad(c - a), dg = rad(d - b), h = Math.sin(dl / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(dg / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
const isLocked = (L, d) => !!hdb.prepare('SELECT 1 FROM at_locks WHERE legal_id = ? AND month = ?').get(L, d.slice(0, 7));
const empOf = uid => hdb.prepare('SELECT * FROM hr_employees WHERE user_id = ?').get(uid) || null;

function punch(L, u, d, ip = '') {
  const st = settingsOf(L), now = Date.now(), pr = empOf(u.id);
  if (pr && (pr.status === 'Đã nghỉ' || (pr.leave_day && pr.leave_day < todayIso()))) throw fail('Hồ sơ của bạn đã nghỉ việc nên không chấm công được.');
  if (isLocked(L, localDay(now))) throw fail('Tháng này đã chốt công. Hãy nhờ Nhân sự mở lại hoặc ghi điều chỉnh.');
  const last = hdb.prepare('SELECT at FROM at_punches WHERE user_id = ? ORDER BY at DESC LIMIT 1').get(u.id);
  if (last && now - last.at < 60000) throw fail('Bạn vừa chấm công cách đây chưa đến 1 phút.');
  let source = '', meta = {};
  if (d.qr) { if (!st.qr_on) throw fail('Đơn vị chưa bật chấm công bằng mã QR.'); if (!qrValid(L, d.qr, now)) throw fail('Mã QR đã hết hạn hoặc không đúng. Hãy quét lại mã đang hiện trên màn hình.'); source = 'qr'; meta.qr = 1; }
  else if (st.gps_on && d.lat != null && d.lng != null) {
    const la = +d.lat, ln = +d.lng; if (!isFinite(la) || !isFinite(ln) || Math.abs(la) > 90 || Math.abs(ln) > 180) throw fail('Toạ độ không hợp lệ.');
    const dist = Math.round(hav(st.lat, st.lng, la, ln)); source = 'gps'; meta = { lat: la, lng: ln, acc: Math.round(+d.acc || 0), dist, out: dist > st.radius ? 1 : 0 };
  } else if (st.web_on) { if (st.ip_list && !ipAllowed(st.ip_list, ip)) throw fail(`Nút chấm công trên web chỉ dùng được khi nối mạng văn phòng (địa chỉ của bạn: ${ip || 'không rõ'}). Hãy nối mạng cơ quan, quét mã QR hoặc chấm bằng vị trí.`); source = 'web'; }
  else throw fail(st.qr_on ? 'Đơn vị dùng mã QR: hãy bấm "Quét mã QR" rồi quét mã trên màn hình văn phòng.' : st.gps_on ? 'Đơn vị dùng vị trí: hãy cho phép trình duyệt lấy vị trí rồi chấm công.' : 'Đơn vị chưa bật cách chấm công này.');
  const r = hdb.prepare('INSERT INTO at_punches (legal_id, user_id, at, day, source, meta, created_by) VALUES (?,?,?,?,?,?,?)').run(L, u.id, now, localDay(now), source, JSON.stringify(meta), u.id);
  return { id: +r.lastInsertRowid, at: now, source, out: !!meta.out, dist: meta.dist };
}


// ===== Nhập file máy chấm công (CSV / Excel): ghép mã chấm công (att_code) của nhân viên =====
const fold = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase().trim();
function parseCsv(text) {
  const first = text.split(/\r?\n/, 1)[0] || '', d = [';', '\t', ','].map(c => [c, first.split(c).length]).sort((a, b) => b[1] - a[1])[0][0], rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === d) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
    else cur += ch;
  }
  row.push(cur); if (row.some(x => x !== '')) rows.push(row); return rows;
}
const readTable = buf => buf.length > 1 && buf[0] === 0x50 && buf[1] === 0x4b ? require('./xlsx-read').readXlsx(buf).map(r => r.map(x => String(x ?? ''))) : parseCsv(buf.toString('utf8').replace(/^\uFEFF/, ''));
const excelMs = v => { const n = +v, d = new Date(1899, 11, 30); d.setTime(d.getTime() + Math.round(n * 1440) * 60000); return d.getTime(); };
/** Ngày giờ từ ô: "2026-10-05 08:03:12", "05/10/2026 8:03", số Excel; hoặc ngày + giờ ở hai cột. Trả ms (giờ máy chủ) hoặc null */
function parseDT(dv, tv) {
  const p2 = n => String(n).padStart(2, '0'), mk = (y, mo, d, h, mi) => { const t = new Date(+y, +mo - 1, +d, +h, +mi); return t.getFullYear() === +y && t.getMonth() === +mo - 1 && t.getDate() === +d && +h < 24 && +mi < 60 ? t.getTime() : null; };
  const one = v => { v = String(v ?? '').trim(); let m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})[T ]+(\d{1,2}):(\d{2})/.exec(v))) return mk(m[1], m[2], m[3], m[4], m[5]);
    if ((m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})[ T]+(\d{1,2}):(\d{2})/.exec(v))) return mk(m[3], m[2], m[1], m[4], m[5]);
    if (/^\d+(\.\d+)?$/.test(v) && +v > 20000) return excelMs(v); return null; };
  if (tv === undefined || tv === null || tv === '') return one(dv);
  const a = String(dv ?? '').trim(), b = String(tv ?? '').trim(); let day0 = null, m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(a))) day0 = [m[1], m[2], m[3]]; else if ((m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(a))) day0 = [m[3], m[2], m[1]];
  else if (/^\d+(\.\d+)?$/.test(a) && +a > 20000) { const t = new Date(excelMs(Math.floor(+a))); day0 = [t.getFullYear(), t.getMonth() + 1, t.getDate()]; }
  if (!day0) return one(a + ' ' + b);
  let h, mi; if ((m = /^(\d{1,2}):(\d{2})/.exec(b))) { h = +m[1]; mi = +m[2]; } else if (/^0?\.\d+$|^\d\.\d+$/.test(b) && +b < 1) { const t = Math.round(+b * 1440); h = Math.floor(t / 60); mi = t % 60; } else return null;
  return mk(day0[0], day0[1], day0[2], h, mi);
}
/** Đoán cột: mã chấm công, ngày, giờ (từ tiêu đề dòng đầu) */
function guessMap(rows) {
  const hd = (rows[0] || []).map(fold), find = re => hd.findIndex(h => re.test(h));
  let code = find(/ma cham cong|ma nv|ma nhan vien|ma so|^id$|user ?id|enroll|^no\.?$|^stt ma/); if (code < 0) code = 0;
  let date = find(/^ngay$|^date$/), time = find(/^gio$|^time$/);
  if (date < 0 || time < 0) { date = -1; time = find(/thoi gian|date ?time|ngay gio|check|cham cong luc|time/); if (time < 0) time = code === 0 ? 1 : 0; }
  const probe = rows[1] || rows[0] || []; const header = parseDT(probe[date >= 0 ? date : time], date >= 0 ? probe[time] : undefined) !== null && parseDT((rows[0] || [])[date >= 0 ? date : time], date >= 0 ? (rows[0] || [])[time] : undefined) === null;
  return { code, date, time, header };
}
function importPlan(L, buf, q, st) {
  const rows = readTable(buf); if (!rows.length) throw fail('File trống hoặc không đọc được. Hãy dùng file .xlsx hoặc .csv.');
  const saved = (() => { try { return JSON.parse(st.imp_map || ''); } catch { return null; } })(), guess = guessMap(rows);
  const ni = k => { const v = q.get(k); return v === null || v === '' ? null : +v; };
  const map = { code: ni('code') ?? guess.code, date: ni('date') ?? guess.date, time: ni('time') ?? guess.time, header: q.get('header') === null ? guess.header : q.get('header') === '1' };
  if (q.get('code') === null && saved && saved.cols === (rows[0] || []).length) Object.assign(map, { code: saved.code, date: saved.date, time: saved.time, header: saved.header });
  const heads = rows[0].map((h, i) => map.header ? (String(h).trim() || 'Cột ' + (i + 1)) : 'Cột ' + (i + 1)), data = map.header ? rows.slice(1) : rows;
  const emps = hdb.prepare("SELECT user_id, att_code FROM hr_employees WHERE legal_id = ? AND att_code <> '' AND status <> 'Đã nghỉ'").all(L), byCode = new Map(), norm = c => String(c).trim().replace(/^0+(?=\d)/, '');
  for (const e of emps) byCode.set(norm(e.att_code), e.user_id);
  const locked = new Set(hdb.prepare('SELECT month FROM at_locks WHERE legal_id = ?').all(L).map(x => x.month)), out = { map, headers: heads, sample: data.slice(0, 5), total: data.length, ready: [], dup: 0, errors: [], unknown: new Map() }, seen = new Set(), now = Date.now();
  data.forEach((r, i) => {
    const n = i + (map.header ? 2 : 1), code = norm(r[map.code] ?? ''); if (!code && !r.some(x => String(x).trim())) return;
    const uid = byCode.get(code); if (!uid) { out.unknown.set(code || '(trống)', (out.unknown.get(code || '(trống)') || 0) + 1); return; }
    const at = parseDT(r[map.date >= 0 ? map.date : map.time], map.date >= 0 ? r[map.time] : undefined); if (at == null) return out.errors.push({ row: n, msg: 'Không đọc được ngày giờ "' + String(r[map.date >= 0 ? map.date : map.time] ?? '') + (map.date >= 0 ? ' ' + String(r[map.time] ?? '') : '') + '".' });
    if (at > now + 60000) return out.errors.push({ row: n, msg: 'Thời điểm ở tương lai.' });
    const dy = localDay(at); if (locked.has(dy.slice(0, 7))) return out.errors.push({ row: n, msg: 'Tháng ' + dy.slice(5, 7) + '/' + dy.slice(0, 4) + ' đã chốt công.' });
    const key = uid + '|' + at; if (seen.has(key) || hdb.prepare('SELECT 1 FROM at_punches WHERE user_id = ? AND at = ?').get(uid, at)) { out.dup++; return; } seen.add(key);
    out.ready.push({ uid, at, day: dy });
  });
  return out;
}

// ===== API =====
const CODES = ['X', 'L', 'CT', 'P', 'Ô', 'KL', 'V', 'NB'];
async function handle(c, u, req, p, m, q, ok, readBody, res, readRaw) {
  const ft = require('./features').map(require('./org').of(u), require('./org').defaultOrgId());
  if (!ft.hr_att && !c.root) return ok(403, { error: 'Chức năng chấm công chưa được bật cho đơn vị của bạn.' });
  const legalFor = d => { const L = c.root ? (+(d && d.legal) || +q.get('legal') || 0) : c.L; if (!L) throw fail('Hãy chọn đơn vị (cơ quan pháp nhân).'); return L; };
  const userOf = id => adb.prepare('SELECT id, username, full_name, position, role, active, department_id, org_id FROM users WHERE id = ?').get(+id) || null;
  const seeAll = c.root || c.hr || c.full;

  // ----- Cấu hình + ca + lịch ca -----
  if (p === '/api/hr/att/config' && m === 'GET') {
    const L = legalFor(); if (!(c.hr || c.root)) return ok(403, { error: 'Chỉ Nhân sự xem / đặt cấu hình chấm công.' });
    ensureDefaultShift(L); const st = settingsOf(L); delete st.qr_secret; st.my_ip = auth.ipOf(req);
    const shifts = hdb.prepare('SELECT * FROM at_shifts WHERE legal_id = ? AND active = 1 ORDER BY def DESC, id').all(L).map(shiftOut);
    const plans = hdb.prepare('SELECT * FROM at_shift_plan WHERE legal_id = ? ORDER BY from_day DESC, id DESC').all(L).map(x => ({ ...x, rot: x.rot ? JSON.parse(x.rot) : [], who: x.user_id ? nameOf(x.user_id) : 'Cả đơn vị' }));
    return ok(200, { legal_id: L, settings: st, shifts, plans });
  }
  if (p === '/api/hr/att/config' && m === 'PUT') {
    if (!(c.hr || c.root)) return ok(403, { error: 'Chỉ Nhân sự đặt cấu hình chấm công.' });
    const d = await readBody(req), L = legalFor(d), s = putSettings(L, d); auth.audit(u, 'hr_att_config', `web ${s.web_on} · QR ${s.qr_on} · vị trí ${s.gps_on}`, req); delete s.qr_secret; return ok(200, s);
  }
  if (p === '/api/hr/att/shifts' && m === 'POST') {
    if (!(c.hr || c.root)) return ok(403, { error: 'Chỉ Nhân sự tạo ca.' });
    const d = await readBody(req), L = legalFor(d), b = shiftBody(d, null);
    const r = hdb.prepare('INSERT INTO at_shifts (legal_id, name, start_t, end_t, break_from, break_to, grace_late, grace_early) VALUES (?,?,?,?,?,?,?,?)').run(L, b.name, b.start_t, b.end_t, b.break_from, b.break_to, b.grace_late, b.grace_early);
    auth.audit(u, 'hr_att_shift', `tạo ca ${b.name} ${b.start_t}–${b.end_t}`, req); return ok(201, { id: +r.lastInsertRowid, warn: b.warn });
  }
  const ms = p.match(/^\/api\/hr\/att\/shifts\/(\d+)$/);
  if (ms) {
    const s = hdb.prepare('SELECT * FROM at_shifts WHERE id = ?').get(+ms[1]); if (!s || (!c.root && s.legal_id !== c.L)) return ok(404, { error: 'Không tìm thấy ca.' });
    if (!(c.hr || c.root)) return ok(403, { error: 'Chỉ Nhân sự sửa ca.' });
    if (m === 'PUT') { const b = shiftBody(await readBody(req), s); hdb.prepare('UPDATE at_shifts SET name = ?, start_t = ?, end_t = ?, break_from = ?, break_to = ?, grace_late = ?, grace_early = ? WHERE id = ?').run(b.name, b.start_t, b.end_t, b.break_from, b.break_to, b.grace_late, b.grace_early, s.id); auth.audit(u, 'hr_att_shift', `sửa ca ${b.name}`, req); return ok(200, { ok: true, warn: b.warn }); }
    if (m === 'DELETE') {
      if (s.def) throw fail('Không xoá được ca hành chính mặc định (có thể sửa giờ của nó).');
      if (hdb.prepare('SELECT 1 FROM at_shift_plan WHERE shift_id = ?').get(s.id)) throw fail('Ca này đang có trong lịch ca. Hãy xoá lịch ca đó trước.');
      hdb.prepare('UPDATE at_shifts SET active = 0 WHERE id = ?').run(s.id); auth.audit(u, 'hr_att_shift', `xoá ca ${s.name}`, req); return ok(200, { ok: true });
    }
  }
  if (p === '/api/hr/att/plans' && m === 'POST') {
    if (!(c.hr || c.root)) return ok(403, { error: 'Chỉ Nhân sự xếp lịch ca.' });
    const d = await readBody(req), L = legalFor(d); let rot = [];
    if (Array.isArray(d.rotation) && d.rotation.length) { rot = d.rotation.map(x => Math.floor(+x) || 0); if (rot.length < 2 || rot.length > 8) throw fail('Ca xoay cần từ 2 đến 8 tuần.'); if (!rot.some(x => x)) throw fail('Ca xoay phải có ít nhất một tuần làm việc.'); for (const x of rot) if (x && !hdb.prepare('SELECT 1 FROM at_shifts WHERE id = ? AND legal_id = ? AND active = 1').get(x, L)) throw fail('Có ca trong vòng xoay không tồn tại.'); d.shift_id = rot.find(x => x); }
    const s = hdb.prepare('SELECT * FROM at_shifts WHERE id = ? AND legal_id = ? AND active = 1').get(+d.shift_id, L); if (!s) throw fail('Hãy chọn ca.');
    const from = day(d.from_day), to = day(d.to_day), dows = [...new Set(String(d.dows || '').split('').filter(x => /[0-6]/.test(x)))].sort().join(''); if (!from) throw fail('Hãy nhập ngày bắt đầu.'); if (to && to < from) throw fail('Ngày kết thúc không thể trước ngày bắt đầu.'); if (!dows) throw fail('Hãy chọn ít nhất một thứ trong tuần.');
    let uid = 0; if (+d.user_id) { const r = userOf(d.user_id); if (!r || HR.rowInfo(c, r).legal !== L) throw fail('Người này không thuộc đơn vị.'); uid = r.id; }
    const r = hdb.prepare('INSERT INTO at_shift_plan (legal_id, user_id, shift_id, from_day, to_day, dows, rot, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(L, uid, s.id, from, to, dows, rot.length ? JSON.stringify(rot) : '', u.id, Date.now());
    auth.audit(u, 'hr_att_plan', `${uid ? nameOf(uid) : 'cả đơn vị'}: ${s.name} từ ${from}`, req); const warn = rot.length ? [...new Set(rot.filter(x => x).flatMap(x => planWarn(hdb.prepare('SELECT * FROM at_shifts WHERE id = ?').get(x), dows)))] : planWarn(s, dows); return ok(201, { id: +r.lastInsertRowid, warn });
  }
  const mp = p.match(/^\/api\/hr\/att\/plans\/(\d+)$/);
  if (mp && m === 'DELETE') {
    const x = hdb.prepare('SELECT * FROM at_shift_plan WHERE id = ?').get(+mp[1]); if (!x || (!c.root && x.legal_id !== c.L)) return ok(404, { error: 'Không tìm thấy.' });
    if (!(c.hr || c.root)) return ok(403, { error: 'Chỉ Nhân sự xoá lịch ca.' });
    hdb.prepare('DELETE FROM at_shift_plan WHERE id = ?').run(x.id); auth.audit(u, 'hr_att_plan', 'xoá lịch ca #' + x.id, req); return ok(200, { ok: true });
  }

  // ----- Chấm công của tôi -----
  if (p === '/api/hr/att/me' && m === 'GET') {
    if (c.root) return ok(200, { available: false, reason: 'Tài khoản quản trị hệ thống không chấm công.' });
    const L = c.L, st = settingsOf(L), td = todayIso(), sh = makeShiftFor(L, st)(u.id, td);
    const today = hdb.prepare('SELECT id, at, source, meta FROM at_punches WHERE user_id = ? AND day = ? ORDER BY at').all(u.id, td).map(x => { let mt = {}; try { mt = JSON.parse(x.meta); } catch { /* bỏ */ } return { id: x.id, at: x.at, source: x.source, out: !!mt.out }; });
    return ok(200, { available: true, today, methods: { web: !!st.web_on, qr: !!st.qr_on, gps: !!st.gps_on }, ip: { restricted: !!st.ip_list, ok: !st.ip_list || ipAllowed(st.ip_list, auth.ipOf(req)), mine: auth.ipOf(req) }, radius: st.radius, shift: sh ? { name: sh.name, start: m2t(sh.st), end: m2t(sh.en), net: sh.net } : null, locked: isLocked(L, td), day: td });
  }
  if (p === '/api/hr/att/punch' && m === 'POST') {
    if (c.root) return ok(403, { error: 'Tài khoản quản trị hệ thống không chấm công.' });
    const r = punch(c.L, u, await readBody(req), auth.ipOf(req)); auth.audit(u, 'hr_att_punch', r.source, req); return ok(201, r);
  }
  if (p === '/api/hr/att/qr' && m === 'GET') {
    if (!(c.hr || c.root)) return ok(403, { error: 'Chỉ Nhân sự mở được màn hình mã QR.' });
    const L = legalFor(); if (!settingsOf(L).qr_on) throw fail('Đơn vị chưa bật chấm công bằng mã QR (Cấu hình chấm công).');
    const now = Date.now(); return ok(200, { text: qrText(L, now), ttl: 30000 - (now % 30000), legal: HR.tree().name(L) });
  }

  // ----- Nhập tay (Nhân sự) + điều chỉnh ngày + chốt công -----
  if (p === '/api/hr/att/manual' && m === 'POST') {
    if (!(c.hr || c.root)) return ok(403, { error: 'Chỉ Nhân sự nhập lần chấm công.' });
    const d = await readBody(req), L = legalFor(d), r = userOf(d.user_id); if (!r || HR.rowInfo(c, r).legal !== L) throw fail('Người này không thuộc đơn vị.');
    const dy = day(d.day), tm = t2m(d.time), note = txt(d.note, 200); if (!dy || tm == null) throw fail('Hãy nhập ngày và giờ (HH:MM).'); if (!note) throw fail('Hãy ghi lý do nhập tay.');
    if (dy > todayIso()) throw fail('Không nhập lần chấm công của ngày chưa tới.'); if (isLocked(L, dy)) throw fail('Tháng này đã chốt công. Hãy mở lại trước.');
    const at = new Date(dy + 'T00:00:00').getTime() + tm * 60000;
    hdb.prepare('INSERT INTO at_punches (legal_id, user_id, at, day, source, meta, created_by, note) VALUES (?,?,?,?,?,?,?,?)').run(L, r.id, at, dy, 'manual', '{}', u.id, note);
    auth.audit(u, 'hr_att_manual', `${r.username} ${dy} ${d.time}: ${note}`, req); return ok(201, { ok: true });
  }
  if (p === '/api/hr/att/adjust' && m === 'POST') {
    if (!(c.hr || c.root)) return ok(403, { error: 'Chỉ Nhân sự điều chỉnh bảng công.' });
    const d = await readBody(req), L = legalFor(d), r = userOf(d.user_id); if (!r || HR.rowInfo(c, r).legal !== L) throw fail('Người này không thuộc đơn vị.');
    const dy = day(d.day); if (!dy) throw fail('Ngày không hợp lệ.'); if (isLocked(L, dy)) throw fail('Tháng này đã chốt công. Hãy mở lại trước.');
    if (d.clear) { hdb.prepare('DELETE FROM at_adjust WHERE user_id = ? AND day = ?').run(r.id, dy); auth.audit(u, 'hr_att_adjust', `${r.username} ${dy}: bỏ điều chỉnh`, req); return ok(200, { ok: true }); }
    const code = txt(d.code, 4), work = +String(d.work).replace(',', '.'), note = txt(d.note, 300); if (!CODES.includes(code)) throw fail('Mã công không hợp lệ.'); if (!(work >= 0 && work <= 1)) throw fail('Số công phải từ 0 đến 1.'); if (!note) throw fail('Hãy ghi lý do điều chỉnh.');
    hdb.prepare('INSERT INTO at_adjust (user_id, day, legal_id, code, work, note, by_user, at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (user_id, day) DO UPDATE SET code = excluded.code, work = excluded.work, note = excluded.note, by_user = excluded.by_user, at = excluded.at')
      .run(r.id, dy, L, code, work, note, u.id, Date.now());
    auth.audit(u, 'hr_att_adjust', `${r.username} ${dy}: ${code} ${work} — ${note}`, req); return ok(200, { ok: true });
  }
  if (p === '/api/hr/att/lock' && m === 'POST') {
    if (!(c.hr || c.root)) return ok(403, { error: 'Chỉ Nhân sự chốt / mở công.' });
    const d = await readBody(req), L = legalFor(d), mo = MONTH.test(String(d.month || '')) ? d.month : ''; if (!mo) throw fail('Tháng không hợp lệ.');
    if (d.on) {
      if (mo >= todayIso().slice(0, 7)) throw fail('Chỉ chốt được tháng đã qua.');
      const pend = hdb.prepare("SELECT user_id FROM at_confirm WHERE month = ? AND status = 'dispute'").all(mo).filter(x => { const r = userOf(x.user_id); return r && HR.rowInfo(c, r).legal === L; }).length;
      if (pend && !d.force) return ok(409, { error: `Còn ${pend} khiếu nại bảng công chưa xử lý. Hãy xử lý trước, hoặc chốt luôn nếu chắc chắn.`, disputes: pend });
      hdb.prepare('INSERT OR IGNORE INTO at_locks (legal_id, month, locked_by, locked_at) VALUES (?,?,?,?)').run(L, mo, u.id, Date.now()); auth.audit(u, 'hr_att_lock', `chốt công ${mo}`, req);
    } else { const note = txt(d.note, 300); if (!note) throw fail('Mở lại bảng công phải ghi lý do.'); hdb.prepare('DELETE FROM at_locks WHERE legal_id = ? AND month = ?').run(L, mo); auth.audit(u, 'hr_att_unlock', `mở lại công ${mo}: ${note}`, req); }
    return ok(200, { ok: true });
  }

  // ----- Nhập file máy chấm công (Nhân sự): xem trước → áp dụng; nhớ cách ghép cột cho lần sau -----
  if (p === '/api/hr/att/import/template' && m === 'GET') {
    if (!(c.hr || c.root)) return ok(403, { error: 'Chỉ Nhân sự nhập file máy chấm công.' });
    const buf = require('./xlsx-write').writeXlsx({ name: 'Máy chấm công', head: ['Mã chấm công', 'Thời gian'], widths: [16, 22], rows: [['0001', '05/10/2026 08:01'], ['0001', '05/10/2026 17:03']] });
    res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="Mau-file-may-cham-cong.xlsx"', 'Cache-Control': 'no-store' }); res.end(buf); return true;
  }
  if (p === '/api/hr/att/import' && m === 'POST') {
    if (!(c.hr || c.root)) return ok(403, { error: 'Chỉ Nhân sự nhập file máy chấm công.' });
    const L = legalFor({}), st = settingsOf(L); let r; const raw = await readRaw(req, 16 * 1048576);
    try { r = importPlan(L, raw, q, st); } catch (e) { if (e && e.expose) throw e; return ok(400, { error: 'Không đọc được file. Hãy dùng file .xlsx hoặc .csv (UTF-8) có cột mã chấm công và thời gian.' }); }
    const apply = q.get('apply') === '1', users = new Set(r.ready.map(x => x.uid));
    if (apply) {
      if (!r.ready.length) throw fail('Không có dòng hợp lệ nào để nhập.');
      const meta = JSON.stringify({ file: txt(q.get('name'), 80) }); hdb.exec('BEGIN');
      try { for (const x of r.ready) hdb.prepare("INSERT INTO at_punches (legal_id, user_id, at, day, source, meta, created_by) VALUES (?,?,?,?,'import',?,?)").run(L, x.uid, x.at, x.day, meta, u.id);
        hdb.prepare('INSERT INTO at_settings (legal_id, imp_map, updated_at) VALUES (?,?,?) ON CONFLICT (legal_id) DO UPDATE SET imp_map = excluded.imp_map').run(L, JSON.stringify({ ...r.map, cols: r.headers.length }), Date.now()); hdb.exec('COMMIT'); } catch (e) { hdb.exec('ROLLBACK'); throw e; }
      auth.audit(u, 'hr_att_import', `${r.ready.length} lần chấm, ${users.size} người (${txt(q.get('name'), 80)})`, req);
    }
    const days = r.ready.map(x => x.day).sort();
    return ok(200, { applied: apply, map: r.map, headers: r.headers, sample: r.sample, total: r.total, ready: r.ready.length, people: users.size, dup: r.dup, from: days[0] || '', to: days[days.length - 1] || '', errors: r.errors.slice(0, 30), errorCount: r.errors.length, unknown: [...r.unknown].slice(0, 30).map(([code, n]) => ({ code, n })), unknownCount: r.unknown.size });
  }

  // ----- Nhân viên xác nhận / khiếu nại bảng công tháng của mình; Nhân sự đánh dấu đã xử lý -----
  if (p === '/api/hr/att/confirm' && m === 'POST') {
    if (c.root) return ok(403, { error: 'Tài khoản quản trị hệ thống không có bảng công.' });
    const d = await readBody(req), mo = MONTH.test(String(d.month || '')) ? d.month : '', status = d.status === 'dispute' ? 'dispute' : d.status === 'ok' ? 'ok' : ''; if (!mo || !status) throw fail('Tháng hoặc lựa chọn không hợp lệ.');
    if (mo > todayIso().slice(0, 7)) throw fail('Chưa tới tháng này.'); if (isLocked(c.L, mo + '-01')) throw fail('Tháng này đã chốt công.');
    const note = txt(d.note, 500); if (status === 'dispute' && !note) throw fail('Hãy ghi rõ nội dung khiếu nại (ngày nào, sai thế nào).');
    hdb.prepare('INSERT INTO at_confirm (user_id, month, status, note, at, resolved_by, resolved_at) VALUES (?,?,?,?,?,NULL,NULL) ON CONFLICT (user_id, month) DO UPDATE SET status = excluded.status, note = excluded.note, at = excluded.at, resolved_by = NULL, resolved_at = NULL').run(u.id, mo, status, note, Date.now());
    auth.audit(u, 'hr_att_confirm', `${mo}: ${status === 'ok' ? 'xác nhận' : 'khiếu nại'}`, req);
    if (status === 'dispute') for (const x of hdb.prepare("SELECT user_id FROM hr_roles WHERE legal_id = ? AND role = 'hr'").all(c.L)) { try { require('./chat').notify(x.user_id, `📝 ${nameOf(u.id)} khiếu nại bảng công ${mo.slice(5)}/${mo.slice(0, 4)}: ${note}`); } catch { /* bỏ qua */ } }
    return ok(200, { ok: true });
  }
  if (p === '/api/hr/att/confirm/resolve' && m === 'POST') {
    if (!(c.hr || c.root)) return ok(403, { error: 'Chỉ Nhân sự xử lý khiếu nại.' });
    const d = await readBody(req), r = userOf(d.user_id), L = legalFor(d); if (!r || HR.rowInfo(c, r).legal !== L) throw fail('Người này không thuộc đơn vị.'); const mo = MONTH.test(String(d.month || '')) ? d.month : ''; if (!mo) throw fail('Tháng không hợp lệ.');
    const x = hdb.prepare("SELECT * FROM at_confirm WHERE user_id = ? AND month = ? AND status = 'dispute'").get(r.id, mo); if (!x) throw fail('Không có khiếu nại nào đang chờ.', 404);
    hdb.prepare("UPDATE at_confirm SET status = 'resolved', resolved_by = ?, resolved_at = ? WHERE user_id = ? AND month = ?").run(u.id, Date.now(), r.id, mo);
    try { require('./chat').notify(r.id, `✅ Bộ phận Nhân sự đã xử lý khiếu nại bảng công ${mo.slice(5)}/${mo.slice(0, 4)} của bạn. Hãy kiểm tra lại bảng công.`); } catch { /* bỏ qua */ }
    auth.audit(u, 'hr_att_resolve', `${r.username} ${mo}`, req); return ok(200, { ok: true });
  }

  // ----- Bảng công tháng (Nhân sự / kế toán lương / quản trị: cả đơn vị; lãnh đạo: cấp dưới; người khác: chỉ của mình) -----
  if (p === '/api/hr/att/timesheet' && m === 'GET') {
    const mo = monthOf(q.get('month')), want = +q.get('user_id') || 0;
    const leadView = !seeAll && c.lead; let people = []; for (const { r, v } of HR.visible(c, u)) { if (!r.active && !empOf(r.id)) continue; if (v !== 'full' && !(v === 'basic' && leadView)) continue; if (!seeAll && !leadView && r.id !== u.id) continue; people.push(r); }
    const lgq = c.root ? +q.get('legal') || 0 : 0; if (lgq) people = people.filter(r => HR.rowInfo(c, r).legal === lgq);
    if (want) { people = people.filter(r => r.id === want); if (!people.length) return ok(404, { error: 'Không tìm thấy nhân viên.' }); }
    const byL = new Map(); for (const r of people) { const L = HR.rowInfo(c, r).legal; if (!L) continue; (byL.get(L) || byL.set(L, []).get(L)).push(r); }
    const items = []; let locked = false;
    for (const [L, rs] of byL) {
      const sh = buildSheet(L, mo, rs.map(r => ({ id: r.id, prof: empOf(r.id) }))); locked = locked || sh.locked;
      const priv = x => !seeAll && x !== u.id;   // lãnh đạo xem cấp dưới: che lý do nghỉ ốm (Ô → KL) và ghi chú điều chỉnh
      for (const it of sh.items) { const r = rs.find(x => x.id === it.user_id), pr = empOf(r.id); if (want && priv(r.id)) for (const dd of it.days) { if (dd.code) dd.code = dd.code.replace('Ô', 'KL'); delete dd.request_id; if (dd.adjusted) dd.adjusted = { code: dd.adjusted.code, work: dd.adjusted.work, note: '', by: '', at: dd.adjusted.at }; } items.push({ user_id: r.id, name: r.full_name || r.username, unit: c.t.name(r.department_id ?? r.org_id), code: pr ? pr.emp_code : '', ord: c.t.ord(r.department_id ?? r.org_id), legal_id: L, sum: it.sum, days: want ? it.days : undefined }); }
    }
    { const cf = new Map(hdb.prepare('SELECT * FROM at_confirm WHERE month = ?').all(mo).map(x => [x.user_id, x])); for (const it of items) { const x = cf.get(it.user_id); it.confirm = x ? { status: x.status, note: seeAll || it.user_id === u.id ? x.note : '', at: x.at } : null; } }
    items.sort((a, b) => a.ord - b.ord || a.name.localeCompare(b.name, 'vi'));
    const tot = {}; for (const it of items) for (const k of Object.keys(it.sum)) tot[k] = r2((tot[k] || 0) + it.sum[k]);
    if (q.get('format') === 'xlsx') {
      if (!seeAll) return ok(403, { error: 'Chỉ Nhân sự và kế toán lương xuất được bảng công.' });
      const full = [], [from, to] = monthRange(mo), nd = +to.slice(8); for (const [L, rs] of byL) full.push(...buildSheet(L, mo, rs.map(r => ({ id: r.id, prof: empOf(r.id) }))).items.map(it => ({ ...it, r: rs.find(x => x.id === it.user_id) })));
      const head = ['STT', 'Họ tên', 'Mã NV', ...Array.from({ length: nd }, (_, i) => String(i + 1)), 'Công chuẩn', 'Tổng công', 'Phép năm', 'Nghỉ có lương khác', 'Nghỉ không lương', 'Công tác', 'Vắng', 'Đi muộn (lần)', 'Đi muộn (phút)', 'Về sớm (phút)', 'LT đã duyệt (giờ)', 'LT thực tế (giờ)', 'LT tính lương (giờ)'];
      const rows = full.map((x, i) => { const pr = empOf(x.user_id); return [i + 1, x.r.full_name || x.r.username, pr ? pr.emp_code : '', ...x.days.map(d => d.out ? '' : d.code + (d.code === 'X' && d.work < 1 ? '(' + d.work + ')' : '')), x.sum.std, x.sum.work, x.sum.leave_annual, x.sum.leave_paid_other, x.sum.leave_unpaid, x.sum.trip, x.sum.absent, x.sum.late_count, x.sum.late_min, x.sum.early_min, x.sum.ot_approved, x.sum.ot_actual, x.sum.ot_counted]; });
      const buf = require('./xlsx-write').writeXlsx({ name: 'Bảng công ' + mo, head, widths: [6, 24, 12, ...Array(nd).fill(5), 11, 11, 10, 12, 12, 10, 8, 10, 10, 10, 12, 12, 12], rows });
      res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="Bang-cong-${mo}.xlsx"`, 'Cache-Control': 'no-store' }); res.end(buf); return true;
    }
    return ok(200, { month: mo, locked, canEdit: c.hr || c.root, seeAll, lead: leadView, items, totals: tot, disputes: items.filter(x => x.confirm && x.confirm.status === 'dispute').length });
  }
  return false;
}

/** Người thiếu chấm công trong 7 ngày qua (có vào mà không có ra, hoặc vắng khi vẫn dùng chấm công) mà chưa có giải trình — để hr-req nhắc. Trả [{ uid, days: [yyyy-mm-dd] }] */
function missingScan(today = todayIso()) {
  const features = require('./features'), org = require('./org'), out = [], from = addDays(today, -7), to = addDays(today, -1), months = [...new Set([from.slice(0, 7), to.slice(0, 7)])];
  const users = hdb.prepare("SELECT e.user_id, e.legal_id FROM hr_employees e WHERE e.status = 'Đang làm' AND EXISTS (SELECT 1 FROM at_punches p WHERE p.user_id = e.user_id AND p.day >= ?)").all(addDays(today, -45));
  const byL = new Map(); for (const x of users) { const r = adb.prepare('SELECT org_id, active FROM users WHERE id = ?').get(x.user_id); if (!r || !r.active || !features.on(r.org_id, 'hr_att', org.defaultOrgId())) continue; (byL.get(x.legal_id) || byL.set(x.legal_id, []).get(x.legal_id)).push(x.user_id); }
  for (const [L, ids] of byL) {
    const days = new Map(); for (const mo of months) for (const it of buildSheet(L, mo, ids.map(id => ({ id, prof: empOf(id) }))).items) for (const d of it.days) if (d.day >= from && d.day <= to && (d.flags.includes('missing') || d.flags.includes('absent')) && !d.explain) (days.get(it.user_id) || days.set(it.user_id, []).get(it.user_id)).push(d.day);
    for (const [uid, ds] of days) out.push({ uid, days: ds });
  }
  return out;
}
module.exports = { ipAllowed, ipListNorm, handle, buildSheet, missingCount, qrValid, qrText, settingsOf, makeShiftFor, shiftInfo, punch, isLocked, t2m, missingScan };
