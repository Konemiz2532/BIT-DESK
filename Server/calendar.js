// server/calendar.js — LỊCH CÔNG TÁC HỢP NHẤT (Lần 204): nhiệm vụ (hạn), cuộc họp, gói thầu (đóng thầu / hết hạn hợp đồng / hết hạn bảo lãnh), thiết bị (hết bảo hành) trên MỘT lịch.
// GET /api/calendar?from=&to=  — sự kiện người dùng được xem (dùng đúng quy tắc quyền của từng chức năng: visibleTasks, meetings.view, packages.visible, assets.warrantyBetween).
// GET /api/calendar/feed · POST /api/calendar/feed/reset — địa chỉ đăng ký iCal RIÊNG của người dùng (bí mật; đổi địa chỉ = đặt lại).
// GET /cal/<mã>.ics (KHÔNG cần đăng nhập — iPhone / Google Calendar không gửi cookie; mã bí mật 32 byte là chìa khóa): CHỈ lịch CỦA CHÍNH người đó (nhiệm vụ mình chủ trì + cuộc họp mình chủ trì / tham dự),
// không có gói thầu / dữ liệu phòng khác. Tài khoản bị khóa / vô hiệu hóa → 404.
const crypto = require('crypto'), auth = require('./auth'), org = require('./org'), reminders = require('./reminders'), meetings = require('./meetings'), packages = require('./packages'), assets = require('./assets'), sheet = require('./sheet');
const { db } = require('./db'), adb = auth.adb, todos = require('./todos');
adb.exec('CREATE TABLE IF NOT EXISTS cal_tokens (user_id INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL)');
try { adb.exec('ALTER TABLE cal_tokens ADD COLUMN todos INTEGER NOT NULL DEFAULT 1'); } catch { /* đã có cột */ }   // Lần 272: công tắc "gồm cả nhắc việc cá nhân" trong lịch iCal (mặc định bật)

const p2 = n => String(n).padStart(2, '0'), isoD = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, DAYRE = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return isoD(d); };
const PKG_DATES = [['close_date', 'Đóng thầu'], ['contract_end', 'Hết hạn hợp đồng'], ['guarantee_end', 'Hết hạn bảo lãnh']];

/** Sự kiện người u xem được trong [from, to] (yyyy-mm-dd) */
function events(u, from, to, visibleTasks, noMeet) {
  const out = [], today = isoD(new Date());
  for (const t of visibleTasks(u)) {
    if (t.done || (t.source !== 'web' && t.progress >= 1)) continue;
    const dl = reminders.parseDay(t.deadline); if (!dl) continue; const d = isoD(dl);
    if (d < from || d > to) continue;
    out.push({ kind: 'task', id: t.id, title: t.task, date: d, time: `${p2(t.dl_hour || 17)}:00`, who: t.owner || '', late: d < today, link: `tasks.html?task=${t.id}` });
  }
  const mp = meetings.names();
  if (!noMeet) for (const x of db.prepare(`SELECT * FROM meetings WHERE day >= ? AND day <= ? AND status = 'active'${meetings.visibleSql(u)} ORDER BY day, start`).all(from, to)) {
    const v = meetings.view(u, x, mp); out.push({ kind: 'meeting', id: x.id, title: v.title, date: x.day, time: x.start, end: x.end, who: v.chair_name || '', place: v.place || '', link: `calendar.html?id=${x.id}` });
  }
  if (packages.pkgOk(u)) {
    for (const x of packages.visible(u, db)) {
      if (x.cancelled) continue;
      for (const [k, label] of PKG_DATES) { const dl = reminders.parseDay(x[k]); if (!dl) continue; const d = isoD(dl); if (d >= from && d <= to) out.push({ kind: 'package', id: x.id, title: `${label}: ${x.name}`, date: d, late: d < today, link: 'packages.html' }); }
    }
  }
  for (const w of assets.warrantyBetween(u, from, to)) out.push({ kind: 'asset', id: w.id, title: `Hết bảo hành: ${w.name} (${w.code})`, date: w.warranty_until, link: 'taisan.html#device' });
  try { out.push(...require('./hts').calendarEvents(u, from, to)); } catch (e) { console.error('hts.calendarEvents', e.message); }   // Lần 290: bảo trì định kỳ + hạn hợp đồng nhà cung cấp (QLHTTT, chỉ hệ thống người xem thấy ĐẦY ĐỦ)
  try { out.push(...require('./hr-req').calendarEvents(u, from, to)); } catch (e) { console.error('hr.calendarEvents', e.message); }   // Lần 366: lớp Nghỉ phép (QLNS đã duyệt)
  out.push(...todos.calendarEvents(u, from, to));   // Lần 272: nhắc việc cá nhân (riêng tư: chỉ việc của chính người xem)
  return out.sort((a, b) => a.date.localeCompare(b.date) || String(a.time || '').localeCompare(String(b.time || '')));
}

const tokenOf = uid => { const r = adb.prepare('SELECT token FROM cal_tokens WHERE user_id = ?').get(uid); if (r) return r.token; return reset(uid); };
function reset(uid) { const t = crypto.randomBytes(32).toString('base64url'); adb.prepare('INSERT INTO cal_tokens (user_id, token, created_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET token = excluded.token, created_at = excluded.created_at').run(uid, t, Date.now()); return t; }

// ===== iCal =====
const ics = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const fold = line => { const b = Buffer.from(line, 'utf8'); if (b.length <= 74) return line; const parts = []; let cur = ''; for (const ch of line) { if (Buffer.byteLength(cur + ch) > (parts.length ? 73 : 74)) { parts.push(cur); cur = ''; } cur += ch; } parts.push(cur); return parts.join('\r\n '); };
const utc = (d, hm) => { const [h, m] = hm.split(':').map(Number), t = new Date(`${d}T00:00:00Z`); t.setUTCHours(h - 7, m); return t.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z/, 'Z'); };   // giờ Việt Nam UTC+7, không có giờ mùa hè
function feedFor(uid) {
  const u = adb.prepare('SELECT id, full_name, active FROM users WHERE id = ? AND active = 1').get(uid); if (!u) return null;
  const from = addDays(isoD(new Date()), -30), to = addDays(isoD(new Date()), 365), key = sheet.nameKey(u.full_name), stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z/, 'Z'), L = [];
  const ev = (uid2, a) => { L.push('BEGIN:VEVENT', `UID:${uid2}@project91`, `DTSTAMP:${stamp}`, ...a, 'END:VEVENT'); };
  for (const t of db.prepare("SELECT * FROM tasks WHERE deleted_at IS NULL AND done = 0 AND progress < 1 AND deadline IS NOT NULL AND deadline <> ''").all()) {
    if (!(t.source === 'web' ? t.owner_id === u.id : sheet.nameKey(t.owner) === key)) continue;
    const dl = reminders.parseDay(t.deadline); if (!dl) continue; const d = isoD(dl); if (d < from || d > to) continue;
    ev('task-' + t.id, [`DTSTART;VALUE=DATE:${d.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${addDays(d, 1).replace(/-/g, '')}`, `SUMMARY:${ics('Hạn: ' + t.task)}`, `DESCRIPTION:${ics(`Hạn ${p2(t.dl_hour || 17)}:00 — nhiệm vụ #${t.id}`)}`, 'TRANSP:TRANSPARENT']);
  }
  const mine = new Set(db.prepare('SELECT meeting_id FROM meeting_people WHERE user_id = ?').all(u.id).map(r => r.meeting_id));
  for (const m of db.prepare("SELECT * FROM meetings WHERE day >= ? AND day <= ? AND status = 'active'").all(from, to)) {
    if (m.chair_id !== u.id && !mine.has(m.id)) continue;
    ev('meeting-' + m.id, [`DTSTART:${utc(m.day, m.start)}`, `DTEND:${utc(m.day, m.end)}`, `SUMMARY:${ics(m.title || 'Họp')}`, `LOCATION:${ics(meetings.placeOf(m))}`, ...(m.content ? [`DESCRIPTION:${ics(m.content)}`] : []), 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Sắp họp', 'TRIGGER:-PT15M', 'END:VALARM']);
  }
  // Lần 272: nhắc việc cá nhân (công tắc mặc định bật). Việc lặp xuất thành từng lần cụ thể (đúng quy tắc lặp của ứng dụng, không dùng RRULE để khỏi lệch ngày cuối tháng / 29-2)
  const pref = adb.prepare('SELECT todos FROM cal_tokens WHERE user_id = ?').get(u.id);
  if (!pref || pref.todos !== 0) {
    const zulu = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z/, 'Z');
    for (const x of todos.feedItems(u.id, Date.now() - 30 * 864e5, Date.now() + 365 * 864e5)) {
      const d0 = isoD(new Date(x.at)), alarms = x.leads.flatMap(l => { const off = x.allDay ? todos.ALL_DAY_HOUR * 60 - l : -l, trig = off >= 0 ? `PT${off}M` : `-PT${-off}M`; return ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${ics(x.title)}`, `TRIGGER:${trig}`, 'END:VALARM']; });
      ev(`todo-${x.id}-${x.at}`, [...(x.allDay ? [`DTSTART;VALUE=DATE:${d0.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${addDays(d0, 1).replace(/-/g, '')}`] : [`DTSTART:${zulu(x.at)}`, `DTEND:${zulu(x.at + 15 * 60000)}`]),
        `SUMMARY:${ics(x.title)}`, ...(x.note ? [`DESCRIPTION:${ics(x.note)}`] : []), 'TRANSP:TRANSPARENT', 'CATEGORIES:Nhắc việc', ...alarms]);
    }
  }
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Project-91//Lich cong tac//VI', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${ics('Project-91 — Lịch của tôi')}`, 'X-WR-TIMEZONE:Asia/Ho_Chi_Minh', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H', ...L, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}
/** Công khai: GET /cal/<mã>.ics */
function serveIcs(req, res, p) {
  const m = /^\/cal\/([\w-]{20,80})\.ics$/.exec(p), r = m && adb.prepare('SELECT user_id FROM cal_tokens WHERE token = ?').get(m[1]), body = r && feedFor(r.user_id);
  if (!body) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end('Không tìm thấy lịch'); }
  res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': 'inline; filename="lich-cua-toi.ics"' }); res.end(body);
}

async function handle(req, res, p, u, { send, visibleTasks, readBody }) {
  if (p !== '/api/calendar' && !p.startsWith('/api/calendar/')) return false;
  const ok = (c, o) => (send(res, c, o), true), q = new URL(req.url, 'http://x').searchParams;
  if (p === '/api/calendar' && req.method === 'GET') {
    const from = DAYRE.test(q.get('from') || '') ? q.get('from') : isoD(new Date()), to = DAYRE.test(q.get('to') || '') ? q.get('to') : addDays(from, 42);
    if (to < from || new Date(to) - new Date(from) > 400 * 864e5) return ok(400, { error: 'Khoảng ngày không hợp lệ (tối đa 400 ngày).' });
    return ok(200, { from, to, events: events(u, from, to, visibleTasks, q.get('nomeet') === '1') });
  }
  if (p === '/api/calendar/feed' && req.method === 'GET') { const t = tokenOf(u.id); return ok(200, { path: `/cal/${t}.ics`, todos: (adb.prepare('SELECT todos FROM cal_tokens WHERE user_id = ?').get(u.id) || {}).todos !== 0 }); }
  if (p === '/api/calendar/feed/prefs' && req.method === 'POST') { const d = await readBody(req); tokenOf(u.id); adb.prepare('UPDATE cal_tokens SET todos = ? WHERE user_id = ?').run(d && d.todos === false ? 0 : 1, u.id); return ok(200, { todos: !(d && d.todos === false) }); }
  if (p === '/api/calendar/feed/reset' && req.method === 'POST') { const t = reset(u.id); auth.audit(u, 'calendar_feed_reset', 'Đặt lại địa chỉ đăng ký lịch', req); return ok(200, { path: `/cal/${t}.ics`, todos: (adb.prepare('SELECT todos FROM cal_tokens WHERE user_id = ?').get(u.id) || {}).todos !== 0 }); }
  return ok(404, { error: 'Không có API này' });
}
module.exports = { handle, serveIcs, events, feedFor };
