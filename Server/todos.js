// server/todos.js — NHẮC VIỆC cá nhân (Lần 270, đợt A của DESIGN-nhac-viec.md): sổ việc cần làm RIÊNG của từng người + nhắc đúng giờ qua Thông báo 🔔 / thông báo đẩy.
// RIÊNG TƯ TUYỆT ĐỐI: mọi câu SQL trên todos / todo_alerts đi qua `mine` / `listOf` dưới đây và LUÔN lọc theo user_id của người gọi — không có đường tắt cho quản trị viên / root.
// Việc của người khác trả 404 (không lộ sự tồn tại). Nội dung không vào nhật ký kiểm toán, báo cáo, xuất Word / Excel.
// API: GET/POST /api/todos · PATCH/DELETE /api/todos/:id · POST /api/todos/:id/done | reopen | snooze
// Bộ máy nhắc: mỗi phút (TODO_TICK_MS để thử nghiệm) gửi các mốc todo_alerts đến hạn đúng MỘT lần; máy chủ tắt thì gửi bù (trễ ≤ 24 giờ: kèm "đã trễ"; hơn: gộp một tin);
// ≥ 3 mốc cùng lúc của một người → một tin gộp. Việc lặp: mốc cuối của lần hiện tại đã gửi (hoặc bấm Xong) → sinh bản kế tiếp, bản cũ thành việc thường (giữ "quá hạn").
const { db, tx: tx0, setMeta } = require('./db'), auth = require('./auth'), chat = require('./chat'), org = require('./org'), features = require('./features');
const tx = fn => (db.isTransaction ? fn() : tx0(fn));   // tx của db.js không lồng nhau được → nếu đang trong giao dịch thì chạy thẳng

db.exec(`CREATE TABLE IF NOT EXISTS todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, org_id INTEGER, title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  due_at INTEGER, all_day INTEGER NOT NULL DEFAULT 0, priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'high')),
  lead_minutes TEXT NOT NULL DEFAULT '[0]', repeat TEXT NOT NULL DEFAULT 'none' CHECK (repeat IN ('none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly')),
  rep_every INTEGER NOT NULL DEFAULT 1, rep_dom INTEGER, rep_until INTEGER, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')), done_at INTEGER,
  task_id INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS todos_user ON todos (user_id, status, due_at);
CREATE TABLE IF NOT EXISTS todo_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, todo_id INTEGER NOT NULL REFERENCES todos(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
  fire_at INTEGER NOT NULL, sent_at INTEGER, snoozed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS todo_alerts_due ON todo_alerts (sent_at, fire_at);`);
db.exec('PRAGMA foreign_keys = ON');
// Lần 322: danh mục của việc (hiện chữ nhỏ cạnh tiêu đề). Hiện chỉ dùng 'Ticket' (việc tự tạo khi root tiếp nhận một phản ánh — feedback.js)
if (!db.prepare('PRAGMA table_info(todos)').all().some(c => c.name === 'category')) db.exec("ALTER TABLE todos ADD COLUMN category TEXT NOT NULL DEFAULT ''");

// Lần 273 (đợt D): cấu hình riêng từng người — giờ yên lặng (accounts.db, cạnh push_prefs)
auth.adb.exec("CREATE TABLE IF NOT EXISTS todo_prefs (user_id INTEGER PRIMARY KEY, quiet_on INTEGER NOT NULL DEFAULT 0, quiet_from TEXT NOT NULL DEFAULT '22:00', quiet_to TEXT NOT NULL DEFAULT '07:00')");
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const prefsOf = uid => { const r = auth.adb.prepare('SELECT quiet_on, quiet_from, quiet_to FROM todo_prefs WHERE user_id = ?').get(uid); return r ? { quiet_on: !!r.quiet_on, quiet_from: r.quiet_from, quiet_to: r.quiet_to } : { quiet_on: false, quiet_from: '22:00', quiet_to: '07:00' }; };
/** Đang trong giờ yên lặng tại thời điểm ms? Trả mốc KẾT THÚC (ms) nếu đang yên lặng, ngược lại null */
function quietEnd(p, ms) {
  if (!p.quiet_on) return null; const d = new Date(ms), t = d.getHours() * 60 + d.getMinutes(), hm = s => +s.slice(0, 2) * 60 + +s.slice(3), f = hm(p.quiet_from), e = hm(p.quiet_to);
  if (f === e) return null; const inside = f < e ? t >= f && t < e : t >= f || t < e; if (!inside) return null;
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(e / 60), e % 60, 0, 0); if (end.getTime() <= ms) end.setDate(end.getDate() + 1); return end.getTime();
}
const MIN = 6e4, HOUR = 36e5, DAY = 864e5, MAX_OPEN = 500, MAX_ALERTS = 8, ALL_DAY_HOUR = 8, LATE_LIMIT = 24 * HOUR;
const LEADS = [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10080], REPEATS = ['none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly'];
const p2 = n => String(n).padStart(2, '0'), isoDay = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const err = (m, code = 400) => Object.assign(new Error(m), { expose: true, code });
const txt = (v, max) => String(v ?? '').replace(/[ \t]+/g, ' ').replace(/\r\n?/g, '\n').trim().slice(0, max);

// ===== Truy cập dữ liệu: DUY NHẤT qua đây (luôn theo user_id) =====
const mine = (u, id) => db.prepare('SELECT * FROM todos WHERE id = ? AND user_id = ?').get(id, u.id) || null;
const openCount = u => db.prepare("SELECT COUNT(*) AS c FROM todos WHERE user_id = ? AND status = 'open'").get(u.id).c;
function listOf(u, { status, from, to }) {
  const w = ['user_id = ?'], a = [u.id];
  if (status === 'open' || status === 'done') { w.push('status = ?'); a.push(status); }
  if (from != null) { w.push('due_at >= ?'); a.push(from); } if (to != null) { w.push('due_at <= ?'); a.push(to); }
  const order = status === 'done' ? 'done_at DESC' : '(due_at IS NULL), due_at, id';
  return db.prepare(`SELECT * FROM todos WHERE ${w.join(' AND ')} ORDER BY ${order} LIMIT 600`).all(...a);
}
const view = (r, now = Date.now()) => ({
  id: r.id, title: r.title, note: r.note, category: r.category || '', due_at: r.due_at, all_day: !!r.all_day, priority: r.priority, lead_minutes: JSON.parse(r.lead_minutes || '[0]'),
  repeat: r.repeat, rep_every: r.rep_every, rep_until: r.rep_until, status: r.status, done_at: r.done_at, task_id: r.task_id,
  overdue: r.status === 'open' && r.due_at != null && r.due_at < now, created_at: r.created_at, updated_at: r.updated_at
});

// ===== Lặp lại (giờ máy chủ; tháng ngắn lùi về ngày cuối tháng, neo theo rep_dom) =====
const dim = (y, m) => new Date(y, m + 1, 0).getDate();
function addPeriod(ms, repeat, every, dom) {
  const d = new Date(ms), H = d.getHours(), M = d.getMinutes(), S = d.getSeconds(), X = d.getMilliseconds();
  if (repeat === 'daily') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + every, H, M, S, X).getTime();
  if (repeat === 'weekly') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * every, H, M, S, X).getTime();
  if (repeat === 'weekdays') { let n = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, H, M, S, X); while (n.getDay() === 0 || n.getDay() === 6) n = new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1, H, M, S, X); return n.getTime(); }
  const months = repeat === 'yearly' ? 12 * every : every, t = d.getMonth() + months, y = d.getFullYear() + Math.floor(t / 12), mo = ((t % 12) + 12) % 12;
  return new Date(y, mo, Math.min(dom || d.getDate(), dim(y, mo)), H, M, S, X).getTime();
}
/** Lần xuất hiện kế tiếp SAU mốc `after` (bỏ qua các lần đã lỡ); null nếu không lặp / quá rep_until */
function nextDue(r, after) {
  if (r.repeat === 'none' || r.due_at == null) return null;
  let n = r.due_at;
  for (let i = 0; i < 5000; i++) { n = addPeriod(n, r.repeat, r.rep_every, r.rep_dom); if (n > after) break; }
  return n > after && (r.rep_until == null || n <= r.rep_until) ? n : null;
}

// ===== Kiểm tra dữ liệu vào =====
function parseDue(v, allDay) {
  if (v == null || v === '') return null;
  let ms = typeof v === 'number' ? v : /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(String(v)) ? new Date(String(v).length === 10 ? v + 'T00:00' : v).getTime() : NaN;
  if (!Number.isFinite(ms)) throw err('Ngày giờ nhắc không hợp lệ.');
  if (allDay) { const d = new Date(ms); ms = new Date(d.getFullYear(), d.getMonth(), d.getDate(), ALL_DAY_HOUR, 0).getTime(); }
  const now = Date.now(); if (ms < now - 366 * DAY || ms > now + 5 * 366 * DAY) throw err('Ngày giờ nhắc phải trong khoảng từ 1 năm trước đến 5 năm tới.');
  return ms;
}
/** Hợp dữ liệu gửi lên với bản hiện có (cur) → hàng hoàn chỉnh để ghi */
function clean(d, cur) {
  const has = k => Object.prototype.hasOwnProperty.call(d, k), pick = (k, dflt) => (has(k) ? d[k] : cur ? cur[k] : dflt);
  const title = txt(has('title') ? d.title : cur && cur.title, 200); if (!title) throw err('Cần nhập tiêu đề.');
  const note = txt(pick('note', ''), 2000);
  const allDay = has('all_day') ? !!d.all_day : cur ? !!cur.all_day : false;
  const due = has('due_at') || has('all_day') ? parseDue(has('due_at') ? d.due_at : cur && cur.due_at, allDay) : cur ? cur.due_at : null;
  const priority = ['normal', 'high'].includes(pick('priority', 'normal')) ? pick('priority', 'normal') : (() => { throw err('Mức ưu tiên không hợp lệ.'); })();
  let leads = has('lead_minutes') ? d.lead_minutes : cur ? JSON.parse(cur.lead_minutes) : [0];
  if (!Array.isArray(leads)) throw err('Mốc nhắc trước không hợp lệ.');
  leads = [...new Set(leads.map(Number))].sort((a, b) => a - b); if (!leads.length) leads = [0];
  if (leads.length > MAX_ALERTS || leads.some(x => !LEADS.includes(x))) throw err(`Mốc nhắc trước chỉ nhận ${LEADS.join(', ')} phút, tối đa ${MAX_ALERTS} mốc.`);
  const repeat = pick('repeat', 'none'); if (!REPEATS.includes(repeat)) throw err('Kiểu lặp không hợp lệ.');
  const every = has('rep_every') ? +d.rep_every : cur ? cur.rep_every : 1; if (!Number.isInteger(every) || every < 1 || every > 99) throw err('Lặp mỗi N: từ 1 đến 99.');
  if (repeat !== 'none' && due == null) throw err('Việc lặp lại cần có ngày giờ nhắc.');
  const until = has('rep_until') ? (d.rep_until == null || d.rep_until === '' ? null : Number(d.rep_until)) : cur ? cur.rep_until : null;
  if (until != null && (!Number.isFinite(until) || (due != null && until < due))) throw err('Ngày ngừng lặp không hợp lệ.');
  return { title, note, due_at: due, all_day: allDay ? 1 : 0, priority, lead_minutes: JSON.stringify(leads), repeat, rep_every: every, rep_dom: due != null ? new Date(due).getDate() : null, rep_until: until };
}

// ===== Mốc nhắc =====
/** Dựng lại mốc nhắc CHƯA gửi của một việc (chỉ mốc từ bây giờ trở đi) */
function rebuildAlerts(r, now = Date.now()) {
  db.prepare('DELETE FROM todo_alerts WHERE todo_id = ? AND sent_at IS NULL').run(r.id);
  if (r.status !== 'open' || r.due_at == null) return;
  const ins = db.prepare('INSERT INTO todo_alerts (todo_id, user_id, fire_at, snoozed) VALUES (?, ?, ?, 0)');
  for (const lead of JSON.parse(r.lead_minutes || '[0]')) { const f = r.due_at - lead * MIN; if (f >= now - MIN) ins.run(r.id, r.user_id, f); }
}
const COLS = ['title', 'note', 'due_at', 'all_day', 'priority', 'lead_minutes', 'repeat', 'rep_every', 'rep_dom', 'rep_until'];
/** Sinh bản kế tiếp của việc lặp; bản cũ thành việc thường (không lặp nữa). Trả hàng mới hoặc null */
function spawnNext(r, now = Date.now()) {
  const n = nextDue(r, Math.max(now, r.due_at ?? 0)); if (n == null) return null;
  let created = null;
  tx(() => {
    const id = db.prepare(`INSERT INTO todos (user_id, org_id, ${COLS.join(', ')}, status, created_at, updated_at) VALUES (?, ?, ${COLS.map(() => '?').join(', ')}, 'open', ?, ?)`)
      .run(r.user_id, r.org_id, ...COLS.map(c => (c === 'due_at' ? n : r[c])), now, now).lastInsertRowid;
    db.prepare("UPDATE todos SET repeat = 'none', updated_at = ? WHERE id = ?").run(now, r.id);
    created = db.prepare('SELECT * FROM todos WHERE id = ?').get(id); rebuildAlerts(created, now);
  });
  return created;
}

// ===== Bộ máy nhắc =====
const when = ms => { const d = new Date(ms), t = new Date(); return `${p2(d.getHours())}:${p2(d.getMinutes())} ${p2(d.getDate())}/${p2(d.getMonth() + 1)}${d.getFullYear() === t.getFullYear() ? '' : '/' + d.getFullYear()}`; };
const span = ms => { const m = Math.round(ms / MIN); return m >= 1440 && m % 1440 === 0 ? `${m / 1440} ngày` : m >= 60 && m % 60 === 0 ? `${m / 60} giờ` : m >= 120 ? `${Math.floor(m / 60)} giờ ${m % 60} phút` : `${m} phút`; };
function lineOf(a, now) {
  const late = now - a.fire_at, tail = late > 5 * MIN ? ` (đã trễ ${span(late)})` : '';
  if (a.snoozed) return `Nhắc lại: "${a.title}"${tail}`;
  const lead = a.due_at - a.fire_at;
  return lead > 0 ? `Nhắc việc: "${a.title}" — còn ${span(lead)} nữa (lúc ${when(a.due_at)})${tail}` : `Nhắc việc: "${a.title}" — đến hạn lúc ${when(a.due_at)}${tail}`;
}
/** Gửi các mốc đến hạn. Trả số mốc đã xử lý. Đánh dấu đã gửi TRƯỚC khi báo (nhiều nhất một lần, không dội lại nếu có lỗi) */
function tick(now = Date.now()) {
  const dead = auth.adb.prepare('SELECT id FROM users WHERE active = 0').all().map(r => r.id);   // tài khoản vô hiệu hóa: bỏ khỏi hàng đợi (bật lại thì gửi bù)
  const rows = db.prepare(`SELECT a.id AS aid, a.todo_id, a.user_id, a.fire_at, a.snoozed, t.title, t.due_at, t.repeat, t.org_id
    FROM todo_alerts a JOIN todos t ON t.id = a.todo_id
    WHERE a.sent_at IS NULL AND a.fire_at <= ? AND t.status = 'open'${dead.length ? ` AND a.user_id NOT IN (${dead.map(() => '?').join(',')})` : ''} ORDER BY a.fire_at LIMIT 300`).all(now, ...dead);
  if (!rows.length) return 0;
  // tài khoản nằm ở accounts.db (khác data.db): chỉ gửi cho tài khoản đang hoạt động; mốc của tài khoản bị vô hiệu hóa để nguyên (bật lại thì gửi bù)
  const live = new Set(auth.adb.prepare(`SELECT id FROM users WHERE active = 1 AND id IN (${[...new Set(rows.map(r => r.user_id))].map(() => '?').join(',')})`).all(...new Set(rows.map(r => r.user_id))).map(r => r.id));
  const def = org.defaultOrgId(), byUser = new Map();
  for (const a of rows) { if (!live.has(a.user_id) || !features.on(a.org_id, 'todo', def)) continue; (byUser.get(a.user_id) || byUser.set(a.user_id, []).get(a.user_id)).push(a); }
  const hold = db.prepare('UPDATE todo_alerts SET fire_at = ? WHERE id = ?');   // giờ yên lặng: dời mốc tới hết khoảng yên lặng (không bỏ)
  for (const [uid, list] of [...byUser]) { const end = quietEnd(prefsOf(uid), now); if (end != null) { tx(() => list.forEach(a => hold.run(end, a.aid))); byUser.delete(uid); } }
  const mark = db.prepare('UPDATE todo_alerts SET sent_at = ? WHERE id = ?'), msgs = [], repeatIds = new Set();
  tx(() => { for (const list of byUser.values()) for (const a of list) mark.run(now, a.aid); });
  for (const [uid, list] of byUser) {
    const fresh = list.filter(a => now - a.fire_at <= LATE_LIMIT), missed = list.filter(a => now - a.fire_at > LATE_LIMIT);
    if (missed.length) msgs.push([uid, `Bạn có ${missed.length} nhắc việc đã lỡ trong lúc hệ thống không hoạt động: ${missed.slice(0, 5).map(a => '"' + a.title + '"').join(', ')}${missed.length > 5 ? '…' : ''}.`, missed[0].todo_id]);
    if (fresh.length >= 3) msgs.push([uid, `Bạn có ${fresh.length} nhắc việc đến hạn:\n` + fresh.slice(0, 10).map(a => `- ${a.title}${a.due_at ? ' (lúc ' + when(a.due_at) + ')' : ''}`).join('\n') + (fresh.length > 10 ? '\n…' : ''), fresh[0].todo_id]);
    else fresh.forEach(a => msgs.push([uid, lineOf(a, now), a.todo_id]));
    list.forEach(a => { if (a.repeat !== 'none') repeatIds.add(a.todo_id); });
  }
  for (const [uid, text, id] of msgs) { try { chat.notify(uid, text, 'todo', id); } catch (e) { console.log('Lỗi báo nhắc việc:', e.message); } }
  // việc lặp đã gửi hết mốc của lần hiện tại → sinh lần kế tiếp
  for (const id of repeatIds) {
    const r = db.prepare("SELECT * FROM todos WHERE id = ? AND status = 'open' AND repeat <> 'none'").get(id);
    if (r && !db.prepare('SELECT 1 FROM todo_alerts WHERE todo_id = ? AND sent_at IS NULL').get(id)) { try { spawnNext(r, now); } catch (e) { console.log('Lỗi sinh việc lặp:', e.message); } }
  }
  return rows.length;
}
/** Dọn hằng ngày: việc đã xong quá 90 ngày, mốc đã gửi quá 30 ngày */
function purge(now = Date.now()) {
  const day = isoDay(new Date(now)), last = db.prepare("SELECT value FROM meta WHERE key = 'todo_purge'").get();
  if (last && last.value === day) return;
  db.prepare("DELETE FROM todos WHERE status = 'done' AND done_at < ?").run(now - 90 * DAY);
  db.prepare('DELETE FROM todo_alerts WHERE sent_at IS NOT NULL AND sent_at < ?').run(now - 30 * DAY);
  setMeta('todo_purge', day);
}
let timer = null;
function start(log = console.log) {
  const ms = Math.max(500, +process.env.TODO_TICK_MS || 60000), run = () => { try { tick(); purge(); } catch (e) { log('Lỗi nhắc việc cá nhân:', e.message); } };
  setTimeout(run, 10000).unref(); timer = setInterval(run, ms); timer.unref();
}

// ===== API =====
async function handle(req, res, p, u, { send, readBody }) {
  const m = req.method;
  if (p === '/api/todos/prefs') {
    if (m === 'GET') return send(res, 200, prefsOf(u.id)), true;
    if (m === 'PUT') {
      if (!auth.canWrite(u)) return send(res, 403, { error: 'Tài khoản của bạn chỉ có quyền xem.' }), true;
      const d = await readBody(req), cur = prefsOf(u.id), on = 'quiet_on' in d ? !!d.quiet_on : cur.quiet_on, f = 'quiet_from' in d ? String(d.quiet_from) : cur.quiet_from, e = 'quiet_to' in d ? String(d.quiet_to) : cur.quiet_to;
      if (!TIME_RE.test(f) || !TIME_RE.test(e)) return send(res, 400, { error: 'Giờ yên lặng phải dạng HH:MM.' }), true;
      auth.adb.prepare('INSERT INTO todo_prefs (user_id, quiet_on, quiet_from, quiet_to) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET quiet_on = excluded.quiet_on, quiet_from = excluded.quiet_from, quiet_to = excluded.quiet_to').run(u.id, on ? 1 : 0, f, e);
      return send(res, 200, prefsOf(u.id)), true;
    }
    return send(res, 405, { error: 'Phương thức không hỗ trợ' }), true;
  }
  const mt = p.match(/^\/api\/todos(?:\/(\d+)(?:\/(done|reopen|snooze|to-task))?)?$/); if (!mt) return false;
  const ok = (c, o) => (send(res, c, o), true), id = mt[1] ? +mt[1] : null, act = mt[2] || null;
  try {
    if (m !== 'GET' && !auth.canWrite(u)) return ok(403, { error: 'Tài khoản của bạn chỉ có quyền xem.' });
    if (!id) {
      if (m === 'GET') {
        const q = new URL(req.url, 'http://x').searchParams, st = q.get('status') || 'open', num = k => (q.get(k) && /^\d+$/.test(q.get(k)) ? +q.get(k) : null), now = Date.now();
        return ok(200, listOf(u, { status: ['open', 'done', 'all'].includes(st) ? st : 'open', from: num('from'), to: num('to') }).map(r => view(r, now)));
      }
      if (m === 'POST') {
        if (openCount(u) >= MAX_OPEN) return ok(400, { error: `Tối đa ${MAX_OPEN} việc đang mở. Hãy xóa hoặc đánh dấu xong bớt.` });
        const v = clean(await readBody(req), null), now = Date.now(); let row;
        tx(() => {
          const nid = db.prepare(`INSERT INTO todos (user_id, org_id, ${COLS.join(', ')}, status, created_at, updated_at) VALUES (@uid, @oid, ${COLS.map(c => '@' + c).join(', ')}, 'open', @now, @now)`)
            .run({ ...v, uid: u.id, oid: org.mine(u) ?? null, now }).lastInsertRowid;
          row = db.prepare('SELECT * FROM todos WHERE id = ?').get(nid); rebuildAlerts(row, now);
        });
        return ok(201, view(row));
      }
      return ok(405, { error: 'Phương thức không hỗ trợ' });
    }
    const cur = mine(u, id); if (!cur) return ok(404, { error: 'Không tìm thấy việc cần làm' });
    const now = Date.now();
    if (!act && m === 'PATCH') {
      const v = clean(await readBody(req), cur);
      tx(() => { db.prepare(`UPDATE todos SET ${COLS.map(c => c + ' = @' + c).join(', ')}, updated_at = @now WHERE id = @id`).run({ ...v, now, id }); rebuildAlerts(db.prepare('SELECT * FROM todos WHERE id = ?').get(id), now); });
      return ok(200, view(mine(u, id)));
    }
    if (!act && m === 'DELETE') { db.prepare('DELETE FROM todos WHERE id = ? AND user_id = ?').run(id, u.id); return ok(200, { ok: true }); }
    if (act === 'done' && m === 'POST') {
      if (cur.status === 'done') return ok(200, view(cur));
      let next = null;
      tx(() => {
        db.prepare("UPDATE todos SET status = 'done', done_at = ?, updated_at = ? WHERE id = ?").run(now, now, id); db.prepare('DELETE FROM todo_alerts WHERE todo_id = ? AND sent_at IS NULL').run(id);
        if (cur.repeat !== 'none') next = spawnNext(cur, now);   // bản kế tiếp (bản này đã xong; spawnNext đặt repeat = 'none' cho bản cũ)
      });
      return ok(200, { ...view(mine(u, id)), next: next ? view(next) : null });
    }
    if (act === 'reopen' && m === 'POST') {
      db.prepare("UPDATE todos SET status = 'open', done_at = NULL, updated_at = ? WHERE id = ?").run(now, id); rebuildAlerts(mine(u, id), now); return ok(200, view(mine(u, id)));
    }
    if (act === 'snooze' && m === 'POST') {
      if (cur.status !== 'open') return ok(400, { error: 'Việc đã xong, không hoãn nhắc được.' });
      const d = await readBody(req); let at = d.until != null ? Number(d.until) : now + Number(d.minutes) * MIN;
      if (!Number.isFinite(at) || at < now + MIN || at > now + 30 * DAY) return ok(400, { error: 'Thời điểm nhắc lại phải từ 1 phút đến 30 ngày tới.' });
      if (db.prepare('SELECT COUNT(*) AS c FROM todo_alerts WHERE todo_id = ? AND sent_at IS NULL').get(id).c >= MAX_ALERTS) return ok(400, { error: `Việc này đã có ${MAX_ALERTS} mốc nhắc đang chờ.` });
      db.prepare('INSERT INTO todo_alerts (todo_id, user_id, fire_at, snoozed) VALUES (?, ?, ?, 1)').run(id, u.id, Math.round(at)); return ok(200, view(cur));
    }
    if (act === 'to-task' && m === 'POST') {
      // Chuyển thành nhiệm vụ (Lần 273): giao diện tạo nhiệm vụ qua API nhiệm vụ SẴN CÓ (đủ kiểm quyền / giao việc), rồi gọi đây với task_id để ĐÓNG nhắc việc NGAY
      // → từ đó chỉ nhiệm vụ nhắc (không để cả nhắc việc lẫn nhiệm vụ cùng báo một việc). Máy chủ kiểm: nhiệm vụ do CHÍNH người này vừa tạo, chưa gắn với nhắc việc nào.
      if (cur.status !== 'open') return ok(400, { error: 'Việc đã xong, không chuyển thành nhiệm vụ được.' });
      if (cur.repeat !== 'none') return ok(400, { error: 'Việc đang lặp lại không chuyển được (nhiệm vụ lặp lại dùng "Mẫu nhiệm vụ").' });
      const d = await readBody(req), tid = Number.isInteger(+d.task_id) ? +d.task_id : 0, t = tid && db.prepare('SELECT id, created_by, created_at, source, deleted_at FROM tasks WHERE id = ?').get(tid);
      if (!t || t.deleted_at || t.source !== 'web' || t.created_by !== u.id || Date.now() - t.created_at > 15 * MIN) return ok(400, { error: 'Nhiệm vụ không hợp lệ: chỉ nhận nhiệm vụ web do chính bạn vừa tạo (trong 15 phút).' });
      if (db.prepare('SELECT 1 FROM todos WHERE task_id = ?').get(tid)) return ok(400, { error: 'Nhiệm vụ này đã gắn với một nhắc việc khác.' });
      tx(() => { db.prepare("UPDATE todos SET status = 'done', done_at = ?, task_id = ?, updated_at = ? WHERE id = ?").run(now, tid, now, id); db.prepare('DELETE FROM todo_alerts WHERE todo_id = ? AND sent_at IS NULL').run(id); });
      return ok(200, view(mine(u, id)));
    }
    return ok(405, { error: 'Phương thức không hỗ trợ' });
  } catch (e) { if (e.expose) return ok(e.code || 400, { error: e.message }); throw e; }
}

// ===== Cấp dữ liệu cho Lịch công tác / iCal / tìm kiếm (Lần 272, đợt C) — chỉ việc của CHÍNH người đó =====
const REPEAT_TEXT = { daily: 'Hằng ngày', weekdays: 'Các ngày làm việc', weekly: 'Hằng tuần', monthly: 'Hằng tháng', yearly: 'Hằng năm' };
const repeatText = r => (REPEAT_TEXT[r.repeat] || '') + (r.rep_every > 1 && r.repeat !== 'weekdays' ? ` (mỗi ${r.rep_every})` : '');
/** Tính năng bật cho tổ chức này không (tổ chức tắt thì việc không hiện trên lịch / tìm kiếm / iCal) */
const enabledFor = orgId => features.on(orgId ?? null, 'todo', org.defaultOrgId());
/** Các lần xuất hiện của một việc đang mở trong [fromMs, toMs]: lần hiện tại + (việc lặp) các lần kế tiếp theo đúng quy tắc lặp của ứng dụng; tối đa cap lần */
function occurrences(r, fromMs, toMs, cap = 400) {
  const out = []; if (r.due_at == null) return out; let cur = r.due_at;
  for (let i = 0; i < cap && cur != null && cur <= toMs; i++) {
    if (cur >= fromMs) out.push({ at: cur, first: i === 0 });
    cur = nextDue({ ...r, due_at: cur }, cur);
  }
  return out;
}
/** Sự kiện cho Lịch công tác: { kind: 'todo', ... } của người u trong [from, to] (YYYY-MM-DD, ngày địa phương) */
function calendarEvents(u, from, to) {
  if (!enabledFor(org.mine(u))) return [];
  const f = new Date(from + 'T00:00:00').getTime(), t = new Date(to + 'T23:59:59.999').getTime(), now = Date.now(), out = [];
  for (const r of listOf(u, { status: 'open' })) {
    for (const o of occurrences(r, f, t, 120)) {
      const d = new Date(o.at);
      out.push({ kind: 'todo', id: r.id, title: r.title, date: isoDay(d), time: r.all_day ? undefined : `${p2(d.getHours())}:${p2(d.getMinutes())}`, allDay: !!r.all_day, who: '', note: r.note || '',
        repeat: repeatText(r), later: !o.first, late: o.first && (r.all_day ? isoDay(d) < isoDay(new Date(now)) : o.at < now), link: `reminders.html?id=${r.id}` });
    }
  }
  return out;
}
/** Việc đang mở của người uid cho iCal (kèm các lần lặp trong cửa sổ): [{ id, title, note, at, allDay, leads, n }] — chỉ dùng cho chủ địa chỉ iCal */
function feedItems(uid, fromMs, toMs) {
  const u = auth.adb.prepare('SELECT org_id FROM users WHERE id = ? AND active = 1').get(uid); if (!u || !enabledFor(u.org_id)) return [];
  const out = [];
  for (const r of db.prepare("SELECT * FROM todos WHERE user_id = ? AND status = 'open' AND due_at IS NOT NULL ORDER BY due_at LIMIT 600").all(uid)) {
    occurrences(r, fromMs, toMs, 400).forEach((o, n) => out.push({ id: r.id, title: r.title, note: r.note, at: o.at, allDay: !!r.all_day, leads: JSON.parse(r.lead_minutes || '[0]'), n: o.at }));
  }
  return out;
}
/** Tìm kiếm toàn cục: việc của người u (cả đã xong) khớp `match(title, note)` */
const searchOf = (u, match) => (enabledFor(org.mine(u)) ? listOf(u, { status: 'all' }).filter(r => match(r.title, r.note)) : []);

/** Việc tự tạo cho người u (Lần 322: root tiếp nhận ticket phản ánh) — danh mục "Ticket", không hạn, không nhắc giờ. Trả id việc */
function addAuto(u, title, note, category) {
  const now = Date.now();
  return db.prepare("INSERT INTO todos (user_id, org_id, title, note, category, due_at, all_day, priority, lead_minutes, repeat, rep_every, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, 0, 'normal', '[0]', 'none', 1, 'open', ?, ?)")
    .run(u.id, org.mine(u) ?? null, txt(title, 200), txt(note, 2000), category, now, now).lastInsertRowid;
}
/** Đánh dấu xong / mở lại việc tự tạo (ticket xử lý xong hoặc bị từ chối) */
function setAutoDone(id, done) {
  if (!id) return; const now = Date.now();
  db.prepare('UPDATE todos SET status = ?, done_at = ?, updated_at = ? WHERE id = ?').run(done ? 'done' : 'open', done ? now : null, now, id);
  db.prepare('DELETE FROM todo_alerts WHERE todo_id = ? AND sent_at IS NULL').run(id);
}

module.exports = { addAuto, setAutoDone, handle, start, tick, purge, nextDue, spawnNext, view, calendarEvents, feedItems, searchOf, occurrences, ALL_DAY_HOUR };
