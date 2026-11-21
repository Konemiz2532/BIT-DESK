// server/chat.js — trang Tin nhắn (/api/chat/*): nhắn tin 1–1, nhóm; kênh hệ thống "Thông báo hệ thống" (mỗi người một kênh)
// và "Yêu cầu cần phê duyệt" (thẻ yêu cầu, duyệt ngay trong tin nhắn — requests.js). Gửi chữ và file (Lần 86: Word, Excel, PDF, zip, ảnh — dùng chung attachments.js;
// tin kind = 'file', ref_id = files.id, body = tên file; chỉ thành viên cuộc trò chuyện tải được; thu hồi tin = xóa file).
// Dữ liệu trong data.db; người dùng lấy từ accounts.db. Web tự hỏi tin mới định kỳ (không có kết nối giữ mở).
const { db, tx } = require('./db'), auth = require('./auth'), { adb } = auth, attachments = require('./attachments');

// Lần 322: thêm 2 bot cho nút Phản ánh — fb "BIT - Phản ánh" (người gửi nhận xác nhận + kết quả), ticket "BIT - Ticket" (root nhận phiếu, bấm tiếp nhận / từ chối / trả kết quả ngay trong tin nhắn; feedback.js)
const SYS = { notice: 'BIT - Thông báo hệ thống', approval: 'Yêu cầu cần phê duyệt', fb: 'BIT - Phản ánh', ticket: 'BIT - Ticket', hr: 'BIT - Nhân sự' };   // Lần 366: hr = bot Nhân sự (kết quả duyệt đơn nghỉ phép / công tác / làm thêm giờ gửi người xin)   // Lần 168: kênh thông báo mang tên linh vật BIT
const SYS_KINDS = Object.keys(SYS);
for (const k of ['notice', 'fb', 'ticket', 'hr']) db.prepare('UPDATE chats SET title = ? WHERE kind = ? AND title <> ?').run(SYS[k], k, SYS[k]);   // đổi tên kênh đã tạo trước đó (mỗi lần khởi động, rẻ)
const MAX_BODY = 4000, PAGE = 50, EMOJI = ['👍', '❤️', '😆', '😮', '😢', '😡'], RECALLED = 'Tin nhắn đã thu hồi';
// Nâng cấp CSDL tạo bởi bản trước (không mất tin nhắn): trả lời, chuyển tiếp, thu hồi, thời điểm đổi gần nhất
{
  const cols = db.prepare('PRAGMA table_info(chat_messages)').all().map(c => c.name);
  for (const [c, def] of [['reply_to', 'INTEGER'], ['fwd', 'INTEGER NOT NULL DEFAULT 0'], ['recalled_at', 'INTEGER'], ['updated_at', 'INTEGER NOT NULL DEFAULT 0']])
    if (!cols.includes(c)) db.exec(`ALTER TABLE chat_messages ADD COLUMN ${c} ${def}`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_chat_messages_upd ON chat_messages(chat_id, updated_at)');
}
// Lần 309: ghim cuộc trò chuyện (riêng từng người): chat_members.pinned_at = lúc ghim (NULL = không ghim)
{ const mc = db.prepare('PRAGMA table_info(chat_members)').all().map(c => c.name); if (!mc.includes('pinned_at')) db.exec('ALTER TABLE chat_members ADD COLUMN pinned_at INTEGER'); }
const MAX_CONV_PINS = 10;
const snippet = r => !r ? '' : r.recalled_at ? RECALLED : (r.kind === 'file' ? '📎 ' : '') + String(r.body).replace(/\s+/g, ' ').slice(0, 120);
/** File gửi trong tin nhắn: owner_id = id tin nhắn; xem được = thành viên cuộc trò chuyện. Không xóa qua /api/files (thu hồi tin mới xóa) */
attachments.register('chat', {
  canView: (u, mid) => { const r = db.prepare('SELECT chat_id, recalled_at FROM chat_messages WHERE id = ?').get(mid); return !!r && !r.recalled_at && !!db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?').get(r.chat_id, u.id); },
  canEdit: () => false,
  label: mid => `tin nhắn #${mid}`
});
const IMG = /^image\//;
/** Tin nhắn gửi cho web: thu hồi thì bỏ nội dung; kèm tin được trả lời (đoạn ngắn), cảm xúc, đã ghim chưa */
function shape(rows, u, card) {
  if (!rows.length) return [];
  const ids = rows.map(r => r.id), q = ids.map(() => '?').join(',');
  const reacts = db.prepare(`SELECT message_id, user_id, emoji FROM chat_reactions WHERE message_id IN (${q}) ORDER BY at`).all(...ids);
  const pins = new Set(db.prepare(`SELECT message_id FROM chat_pins WHERE message_id IN (${q})`).all(...ids).map(r => r.message_id));
  const rids = [...new Set(rows.map(r => r.reply_to).filter(Boolean))];
  const reps = new Map(rids.length ? db.prepare(`SELECT id, user_id, kind, body, recalled_at FROM chat_messages WHERE id IN (${rids.map(() => '?').join(',')})`).all(...rids).map(r => [r.id, r]) : []);
  const fids = rows.filter(r => r.kind === 'file' && r.ref_id && !r.recalled_at).map(r => r.ref_id);
  const files = new Map(fids.length ? db.prepare(`SELECT id, name, size, mime FROM files WHERE kind = 'chat' AND id IN (${fids.map(() => '?').join(',')})`).all(...fids).map(f => [f.id, f]) : []);
  return rows.map(r => {
    const rc = !!r.recalled_at, rp = r.reply_to && reps.get(r.reply_to), mr = reacts.filter(x => x.message_id === r.id);
    const grp = []; mr.forEach(x => { const g = grp.find(y => y.emoji === x.emoji); if (g) g.users.push(x.user_id); else grp.push({ emoji: x.emoji, users: [x.user_id] }); });
    return { id: r.id, userId: r.user_id, kind: r.kind, body: rc ? '' : r.body, at: r.created_at, recalled: rc, fwd: !rc && !!r.fwd, pinned: pins.has(r.id),
      reply: rc || !r.reply_to ? null : { id: r.reply_to, userId: rp ? rp.user_id : null, body: rp ? snippet(rp) : RECALLED },
      reacts: rc ? [] : grp, ...(r.kind === 'request' ? { card: card(r.ref_id, u) } : {}), ...(r.kind === 'ticket' || r.kind === 'fbres' ? { card: require('./feedback').card(r.ref_id, u, r.kind) } : {}), ...(r.kind === 'hrreq' ? { card: require('./hr-req').card(r.ref_id, u) } : {}), ...(r.kind === 'finreq' ? { card: require('./finance').card(r.ref_id, u) } : {}), ...(linkOf(r) ? { link: linkOf(r) } : {}),
      ...(r.kind === 'file' && !rc ? { file: (f => f ? { id: f.id, name: f.name, size: f.size, image: IMG.test(f.mime) } : { gone: true })(files.get(r.ref_id)) } : {}) };
  });
}
const touch = id => db.prepare('UPDATE chat_messages SET updated_at = ? WHERE id = ?').run(Date.now(), id);
const txt = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Kênh hệ thống của một người (tạo khi cần) */
function sysChat(kind, userId) {
  const key = kind[0] + ':' + userId, cur = db.prepare('SELECT id FROM chats WHERE key = ?').get(key);
  if (cur) return cur.id;
  let id; const now = Date.now();
  tx(() => {
    id = db.prepare('INSERT INTO chats (kind, key, title, created_at, last_at) VALUES (?, ?, ?, ?, ?)').run(kind, key, SYS[kind], now, now).lastInsertRowid;
    db.prepare('INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)').run(id, userId, now);
  });
  return id;
}
// ===== Đẩy thời gian thực (Lần 373): trình duyệt giữ một kết nối SSE /api/chat/stream; có tin mới / đã đọc → báo ngay để cập nhật số trên icon (vòng hỏi 30 giây vẫn giữ làm dự phòng) =====
const streams = new Map();   // userId → Set<res>
function pushTo(ids) { for (const id of new Set(ids)) for (const r of streams.get(id) || []) { try { r.write('event: inbox\ndata: 1\n\n'); } catch { /* kết nối đã đóng */ } } }
function post(chatId, userId, kind, body, refId = null, extra = {}) {
  const now = Date.now(), id = db.prepare('INSERT INTO chat_messages (chat_id, user_id, kind, body, ref_id, created_at, updated_at, reply_to, fwd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(chatId, userId, kind, body, refId, now, now, extra.replyTo || null, extra.fwd ? 1 : 0).lastInsertRowid;
  db.prepare('UPDATE chats SET last_at = ? WHERE id = ?').run(now, chatId);
  if (userId) db.prepare('UPDATE chat_members SET last_read = ? WHERE chat_id = ? AND user_id = ?').run(id, chatId, userId); // tin của mình: coi như đã đọc
  // Thông báo đẩy (Lần 83) tới người nhận — chạy sau (không chậm / không hỏng việc lưu tin nếu gửi lỗi)
  setImmediate(() => { try { pushTo(db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(chatId).map(r => r.user_id)); } catch { /* không để lỗi đẩy chặn việc gửi tin */ } try {
    const c = db.prepare('SELECT id, kind, title FROM chats WHERE id = ?').get(chatId); if (!c) return;
    const to = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ? AND user_id IS NOT ?').all(chatId, userId).map(r => r.user_id);
    require('./push').onMessage(c, { id, userId, kind, body, link: linkOf({ kind, ref_id: refId }) }, to);
  } catch { } });
  return id;
}
/** Thông báo gắn đối tượng (kind của tin) → trang web mở thẳng đối tượng đó */
const LINKS = { proposal: id => `proposals.html?id=${id}`, task: id => `tasks.html?task=${id}`, soon: () => 'soon.html', meeting: id => `calendar.html?id=${id}`, meetings: () => 'calendar.html', fin: () => 'settings.html#personal', stock: () => 'taisan.html#stock', todo: id => `reminders.html?id=${id}`, hrreq: id => `leaves.html?id=${id}`, hts: id => `qlhttt.html#incident/${id}`, 'hts-sys': id => `qlhttt.html#system/${id}` };
const linkOf = r => LINKS[r.kind] ? LINKS[r.kind](r.ref_id) : null;
/** Hệ thống báo cho một người (kênh Thông báo hệ thống). refKind + refId: thông báo gắn với một đối tượng (LINKS: phiếu đề nghị, nhiệm vụ, trang tới hạn) */
const notify = (userId, text, refKind = null, refId = null) => post(sysChat('notice', userId), null, refKind || 'text', text, refId);
/** Thẻ "yêu cầu cần phê duyệt" gửi cho người duyệt */
const approval = (userId, refId, text) => post(sysChat('approval', userId), null, 'request', text, refId);

/** Danh bạ: tài khoản đang hoạt động (ảnh đại diện tải riêng qua /api/chat/avatar/:id) */
function people() {
  const all = adb.prepare('SELECT id, name, short_name, level FROM departments').all(), deps = new Map(all.map(d => [d.id, d.short_name || d.name])), multi = all.filter(d => d.level === 2).length > 1;
  const orgs = new Map(all.filter(d => d.level === 2).map(d => [d.id, d.short_name || d.name]));   // Lần 140: nhiều tổ chức → nhãn "Phòng – Tổ chức" (danh bạ liên tổ chức)
  return adb.prepare('SELECT id, username, full_name, role, department_id, org_id, position, active, updated_at, avatar IS NOT NULL AND avatar <> \'\' AS has_av FROM users WHERE fin_only = 0 ORDER BY full_name').all()   // fin_only (Lần 135): tài khoản chỉ dùng QLCT không nằm trong danh bạ
    .map(x => ({ id: x.id, username: x.username, fullName: x.full_name || x.username, role: x.role, dept: [deps.get(x.department_id) || '', multi && x.org_id ? orgs.get(x.org_id) || '' : ''].filter(Boolean).join(' – '), position: x.position || '',
      active: !!x.active, avatar: x.has_av ? `/api/chat/avatar/${x.id}?v=${x.updated_at || 0}` : '' }));
}
const member = (chatId, uid) => db.prepare('SELECT * FROM chat_members WHERE chat_id = ? AND user_id = ?').get(chatId, uid);
const membersOf = chatId => db.prepare('SELECT user_id, admin, last_read, joined_at, pinned_at FROM chat_members WHERE chat_id = ? ORDER BY joined_at, user_id').all(chatId);
const unreadSql = `SELECT COUNT(*) AS c FROM chat_messages x WHERE x.chat_id = ? AND x.id > ? AND (x.user_id IS NULL OR x.user_id <> ?)`;

/** Thông tin một cuộc trò chuyện cho người u (tên hiển thị, người còn lại nếu là 1–1) */
function info(c, u, ppl) {
  const mem = membersOf(c.id), me = mem.find(x => x.user_id === u.id) || {};
  const other = c.kind === 'direct' ? ppl.get((mem.find(x => x.user_id !== u.id) || {}).user_id) : null;
  const last = db.prepare('SELECT id, user_id, kind, body, created_at, recalled_at FROM chat_messages WHERE chat_id = ? ORDER BY id DESC LIMIT 1').get(c.id);
  return { id: c.id, kind: c.kind, title: c.kind === 'direct' ? (other ? other.fullName : 'Người dùng đã xóa') : c.title, other: other || null,
    members: mem.length, admin: !!me.admin, pinnedAt: me.pinned_at || 0, lastAt: c.last_at, unread: db.prepare(unreadSql).get(c.id, me.last_read || 0, u.id).c,
    last: last ? { userId: last.user_id, name: last.user_id ? (ppl.get(last.user_id) || {}).fullName || '' : '', body: last.recalled_at ? RECALLED : last.kind === 'request' ? '📋 ' + last.body : last.kind === 'ticket' || last.kind === 'fbres' ? '🎫 ' + last.body : last.kind === 'hrreq' ? '🗓️ ' + last.body : last.kind === 'finreq' ? '🔐 ' + last.body : last.kind === 'file' ? '📎 ' + last.body : last.body, at: last.created_at } : null };
}

/** Trả true nếu đã xử lý. u = người dùng đã đăng nhập. card(refId, u) = thẻ yêu cầu (requests.js) */
async function handle(req, res, p, u, { readBody, send, readRaw, card }) {
  if (!p.startsWith('/api/chat/')) return false;
  const m = req.method, ok = (code, obj) => (send(res, code, obj), true), q = new URL(req.url, 'http://x').searchParams;

  // Kết nối đẩy thời gian thực: giữ mở, máy chủ gửi "inbox" mỗi khi có tin mới / đã đọc; nhịp tim 25 giây giữ kết nối qua proxy
  if (p === '/api/chat/stream' && m === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 5000\n\n');
    const set = streams.get(u.id) || streams.set(u.id, new Set()).get(u.id); if (set.size >= 6) { const old = set.values().next().value; try { old.end(); } catch { /* đã đóng */ } set.delete(old); }
    set.add(res); const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch { /* đóng */ } }, 25000);
    req.on('close', () => { clearInterval(hb); set.delete(res); if (!set.size) streams.delete(u.id); });
    return true;
  }
  // Số tin chưa đọc (chấm đỏ trên thanh bên, hỏi định kỳ)
  if (p === '/api/chat/unread' && m === 'GET') {
    const rows = db.prepare(`SELECT c.kind, (${unreadSql.replace('x.chat_id = ?', 'x.chat_id = c.id').replace('x.id > ?', 'x.id > m.last_read').replace('x.user_id <> ?', 'x.user_id <> m.user_id')}) AS n
      FROM chats c JOIN chat_members m ON m.chat_id = c.id WHERE m.user_id = ?`).all(u.id);
    const sum = f => rows.filter(f).reduce((s, r) => s + r.n, 0);
    return ok(200, { total: sum(() => true), notice: sum(r => r.kind === 'notice'), approval: sum(r => r.kind === 'approval') });
  }
  // Nút chuông: thông báo hệ thống + yêu cầu cần phê duyệt gần nhất (gộp 2 kênh). read: đánh dấu đã đọc cả 2 kênh
  if (p === '/api/chat/notices' && m === 'GET') {
    const chs = db.prepare("SELECT c.id, c.kind, m.last_read FROM chats c JOIN chat_members m ON m.chat_id = c.id WHERE m.user_id = ? AND c.kind IN ('notice', 'approval')").all(u.id);
    const by = new Map(chs.map(c => [c.id, c])), ids = chs.map(c => c.id);
    const rows = ids.length ? db.prepare(`SELECT * FROM chat_messages WHERE chat_id IN (${ids.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 20`).all(...ids) : [];
    return ok(200, { chats: Object.fromEntries(chs.map(c => [c.kind, c.id])),
      items: rows.map(r => ({ id: r.id, chatId: r.chat_id, kind: by.get(r.chat_id).kind, body: r.body, at: r.created_at, unread: r.id > by.get(r.chat_id).last_read,
        ...(r.kind === 'request' ? { state: (card(r.ref_id, u) || { state: 'gone' }).state } : {}), ...(linkOf(r) ? { link: linkOf(r) } : {}) })) });
  }
  if (p === '/api/chat/notices/read' && m === 'POST') {
    db.prepare(`UPDATE chat_members SET last_read = (SELECT COALESCE(MAX(x.id), 0) FROM chat_messages x WHERE x.chat_id = chat_members.chat_id)
      WHERE user_id = ? AND chat_id IN (SELECT id FROM chats WHERE kind IN ('notice', 'approval'))`).run(u.id);
    pushTo([u.id]);   // các tab / thiết bị khác của người này cập nhật số ngay
    return ok(200, { ok: true });
  }
  // Danh bạ chat chỉ trong CHÍNH NÚT CẤP 1 (Lần 267): cùng khối / cơ quan chủ quản thấy nhau; khác khối không thấy (root: tất cả)
  const l1Of = new Map(), l1 = id => { if (!l1Of.has(id)) { const r = adb.prepare('SELECT * FROM users WHERE id = ?').get(id); l1Of.set(id, r ? auth.l1RootId(r) : undefined); } return l1Of.get(id); };
  const sameL1 = id => { const mine = auth.l1RootId(u); return mine == null || l1(id) === mine; };
  if (p === '/api/chat/people' && m === 'GET') return ok(200, people().filter(x => x.active && sameL1(x.id)));
  const am = p.match(/^\/api\/chat\/avatar\/(\d+)$/);
  if (am && m === 'GET') {
    const r = adb.prepare('SELECT avatar FROM users WHERE id = ?').get(+am[1]), mt = r && /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(r.avatar || '');
    if (!mt) { res.writeHead(404, { 'Cache-Control': 'no-store' }); return res.end(), true; }
    res.writeHead(200, { 'Content-Type': mt[1], 'Cache-Control': 'private, max-age=86400' }); // đường dẫn có ?v=<lần sửa tài khoản> nên đổi ảnh là tải lại
    return res.end(Buffer.from(mt[2], 'base64')), true;
  }

  if (p === '/api/chat/list' && m === 'GET') {
    sysChat('notice', u.id); // ai cũng có kênh Thông báo hệ thống
    const ppl = new Map(people().map(x => [x.id, x]));
    return ok(200, db.prepare('SELECT c.* FROM chats c JOIN chat_members m ON m.chat_id = c.id WHERE m.user_id = ? ORDER BY c.last_at DESC, c.id DESC').all(u.id).map(c => info(c, u, ppl)));
  }

  // Mở trò chuyện 1–1 (tạo nếu chưa có)
  if (p === '/api/chat/direct' && m === 'POST') {
    const id = +(await readBody(req)).userId, o = adb.prepare('SELECT id, active FROM users WHERE id = ?').get(id);
    if (!o || !o.active || !sameL1(id)) return ok(404, { error: 'Không tìm thấy người này' });
    if (id === u.id) return ok(400, { error: 'Không nhắn cho chính mình được' });
    const key = `d:${Math.min(id, u.id)}:${Math.max(id, u.id)}`, now = Date.now();
    let c = db.prepare('SELECT id FROM chats WHERE key = ?').get(key);
    if (!c) {
      let cid;
      tx(() => {
        cid = db.prepare("INSERT INTO chats (kind, key, created_by, created_at, last_at) VALUES ('direct', ?, ?, ?, ?)").run(key, u.id, now, now).lastInsertRowid;
        [u.id, id].forEach(x => db.prepare('INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)').run(cid, x, now));
      });
      c = { id: cid };
    }
    return ok(200, { id: c.id });
  }

  // Tạo nhóm
  if (p === '/api/chat/groups' && m === 'POST') {
    const d = await readBody(req), title = txt(d.title, 100), act = new Set(adb.prepare('SELECT id FROM users WHERE active = 1 AND fin_only = 0').all().map(x => x.id));
    const ids = [...new Set((Array.isArray(d.members) ? d.members : []).map(Number))].filter(x => x !== u.id && act.has(x) && sameL1(x));
    if (!title) return ok(400, { error: 'Hãy đặt tên nhóm' });
    if (!ids.length) return ok(400, { error: 'Hãy chọn ít nhất một thành viên' });
    if (ids.length > 200) return ok(400, { error: 'Nhóm quá đông' });
    const now = Date.now(); let cid;
    tx(() => {
      cid = db.prepare("INSERT INTO chats (kind, title, created_by, created_at, last_at) VALUES ('group', ?, ?, ?, ?)").run(title, u.id, now, now).lastInsertRowid;
      db.prepare('INSERT INTO chat_members (chat_id, user_id, admin, joined_at) VALUES (?, ?, 1, ?)').run(cid, u.id, now);
      ids.forEach(x => db.prepare('INSERT INTO chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)').run(cid, x, now));
      post(cid, u.id, 'event', `${u.fullName} đã tạo nhóm "${title}"`);
    });
    return ok(201, { id: cid });
  }

  const cm = p.match(/^\/api\/chat\/(\d+)(?:\/(messages|read|members|files|convpin)(?:\/(\d+)(?:\/(recall|react|pin|report))?)?)?$/);
  if (!cm) return ok(404, { error: 'Không có API này' });
  const c = db.prepare('SELECT * FROM chats WHERE id = ?').get(+cm[1]), me = c && member(c.id, u.id), sub = cm[2];
  if (!c || !me) return ok(404, { error: 'Không tìm thấy cuộc trò chuyện' });
  const group = c.kind === 'group', sys = SYS_KINDS.includes(c.kind);

  if (sub === 'messages' && m === 'GET' && !cm[3]) {
    const after = +q.get('after') || 0, before = +q.get('before') || 0, since = +q.get('since') || 0, now = Date.now();
    let rows = after ? db.prepare('SELECT * FROM chat_messages WHERE chat_id = ? AND id > ? ORDER BY id LIMIT 200').all(c.id, after)
      : db.prepare(`SELECT * FROM chat_messages WHERE chat_id = ? ${before ? 'AND id < ?' : ''} ORDER BY id DESC LIMIT ${PAGE}`).all(...(before ? [c.id, before] : [c.id])).reverse();
    const ppl = new Map(people().map(x => [x.id, x]));
    const out = { messages: shape(rows, u, card), more: !after && rows.length === PAGE, now };
    if (after && since) // tin cũ vừa đổi (thu hồi, cảm xúc, ghim) từ lần hỏi trước
      out.changed = shape(db.prepare('SELECT * FROM chat_messages WHERE chat_id = ? AND id <= ? AND updated_at > ? ORDER BY id LIMIT 200').all(c.id, after, since - 2000), u, card);
    if (q.get('full') || q.get('pins')) out.pins = shape(db.prepare('SELECT m.* FROM chat_pins p JOIN chat_messages m ON m.id = p.message_id WHERE p.chat_id = ? ORDER BY p.at DESC').all(c.id), u, card);
    if (q.get('full')) { // lần mở đầu: kèm thông tin cuộc trò chuyện + thành viên
      out.chat = info(c, u, ppl); out.sys = sys;
      out.members = membersOf(c.id).map(x => ({ ...(ppl.get(x.user_id) || { id: x.user_id, fullName: 'Người dùng đã xóa' }), admin: !!x.admin, lastRead: x.last_read }));
    }
    return ok(200, out);
  }
  if (sub === 'messages' && m === 'POST' && !cm[3]) {
    if (sys) return ok(400, { error: 'Đây là kênh thông báo của hệ thống, không gửi tin được.' });
    const d = await readBody(req);
    let body = String(d.body ?? ''), fwd = false, replyTo = null;
    if (d.forwardOf) { // chuyển tiếp: chép nội dung tin gốc (người gửi phải đọc được tin gốc)
      const src = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(+d.forwardOf);
      if (!src || !member(src.chat_id, u.id) || src.recalled_at || src.kind !== 'text') return ok(404, { error: 'Không tìm thấy tin nhắn để chuyển tiếp' });
      body = src.body; fwd = true;
    }
    if (d.replyTo) {
      const r = db.prepare('SELECT id FROM chat_messages WHERE id = ? AND chat_id = ?').get(+d.replyTo, c.id);
      if (!r) return ok(400, { error: 'Tin nhắn được trả lời không còn' });
      replyTo = r.id;
    }
    body = body.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    if (!body) return ok(400, { error: 'Tin nhắn trống' });
    if (body.length > MAX_BODY) return ok(400, { error: `Tin nhắn tối đa ${MAX_BODY} ký tự` });
    const id = post(c.id, u.id, 'text', body, null, { replyTo, fwd });
    return ok(201, shape([db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id)], u, card)[0]);
  }
  // Gửi file (Lần 86): thân = nội dung file, ?name= tên gốc, ?replyTo=. Nhận file trước (kiểm định dạng, dung lượng), tạo tin sau rồi gắn file vào tin
  if (sub === 'files' && m === 'POST' && !cm[3]) {
    if (sys) return ok(400, { error: 'Đây là kênh thông báo của hệ thống, không gửi file được.' });
    const rt = +q.get('replyTo') || 0, reply = rt ? db.prepare('SELECT id FROM chat_messages WHERE id = ? AND chat_id = ?').get(rt, c.id) : null;
    let f; try { f = await attachments.upload(req, u, 'chat', 0, readRaw, { checked: true, noLimit: true }); }
    catch (e) { return ok(e.code || 400, { error: e.expose ? e.message : 'Không nhận được file' }); }
    let id; try { tx(() => { id = post(c.id, u.id, 'file', f.name, f.id, { replyTo: reply ? reply.id : null }); db.prepare('UPDATE files SET owner_id = ? WHERE id = ?').run(id, f.id); }); }
    catch (e) { attachments.removeOne(f.id); throw e; }
    return ok(201, shape([db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id)], u, card)[0]);
  }
  // Thao tác trên một tin: thu hồi (tin của mình), cảm xúc, ghim / bỏ ghim, báo cáo (tin của người khác → quản trị viên)
  if (sub === 'messages' && cm[3] && cm[4] && m === 'POST') {
    if (sys) return ok(400, { error: 'Tin của hệ thống không thao tác được.' });
    const msg = db.prepare('SELECT * FROM chat_messages WHERE id = ? AND chat_id = ?').get(+cm[3], c.id), act = cm[4], d = await readBody(req);
    if (!msg || !['text', 'file'].includes(msg.kind)) return ok(404, { error: 'Không tìm thấy tin nhắn' });
    if (msg.recalled_at) return ok(400, { error: 'Tin nhắn đã được thu hồi.' });
    const one = () => ok(200, shape([db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(msg.id)], u, card)[0]);
    if (act === 'recall') {
      if (msg.user_id !== u.id) return ok(403, { error: 'Chỉ thu hồi được tin nhắn của mình.' });
      tx(() => {
        db.prepare('UPDATE chat_messages SET recalled_at = ?, updated_at = ? WHERE id = ?').run(Date.now(), Date.now(), msg.id);
        db.prepare('DELETE FROM chat_reactions WHERE message_id = ?').run(msg.id);
        db.prepare('DELETE FROM chat_pins WHERE message_id = ?').run(msg.id);
      });
      if (msg.kind === 'file') attachments.removeAll('chat', msg.id); // thu hồi file = xóa hẳn file trên máy chủ
      return one();
    }
    if (act === 'react') {
      const e = String(d.emoji || ''), cur = db.prepare('SELECT emoji FROM chat_reactions WHERE message_id = ? AND user_id = ?').get(msg.id, u.id);
      if (e && !EMOJI.includes(e)) return ok(400, { error: 'Cảm xúc không hợp lệ' });
      if (!e || (cur && cur.emoji === e)) db.prepare('DELETE FROM chat_reactions WHERE message_id = ? AND user_id = ?').run(msg.id, u.id); // bấm lại cảm xúc đang chọn = bỏ
      else db.prepare('INSERT INTO chat_reactions (message_id, user_id, emoji, at) VALUES (?, ?, ?, ?) ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji, at = excluded.at').run(msg.id, u.id, e, Date.now());
      touch(msg.id);
      return one();
    }
    if (act === 'pin') {
      const on = !!d.on, has = db.prepare('SELECT 1 FROM chat_pins WHERE chat_id = ? AND message_id = ?').get(c.id, msg.id);
      if (on !== !!has) tx(() => {
        if (on) db.prepare('INSERT INTO chat_pins (chat_id, message_id, user_id, at) VALUES (?, ?, ?, ?)').run(c.id, msg.id, u.id, Date.now());
        else db.prepare('DELETE FROM chat_pins WHERE chat_id = ? AND message_id = ?').run(c.id, msg.id);
        touch(msg.id);
        post(c.id, u.id, 'event', `${u.fullName} đã ${on ? 'ghim' : 'bỏ ghim'} một tin nhắn`); // không chép nội dung: tin bị thu hồi sau đó thì không lộ
      });
      return one();
    }
    if (act === 'report') {
      if (msg.user_id === u.id) return ok(400, { error: 'Không báo cáo tin nhắn của chính mình.' });
      const reason = txt(d.reason, 300), who = adb.prepare('SELECT full_name, username FROM users WHERE id = ?').get(msg.user_id) || {};
      const where = c.kind === 'group' ? `nhóm "${c.title}"` : 'trò chuyện riêng';
      const admins = auth.adminsOver(adb.prepare('SELECT id, department_id FROM users WHERE id = ?').get(msg.user_id) || { id: -1, department_id: null }); // root + quản trị viên phòng của người bị báo cáo
      admins.forEach(a => notify(a.id, `${u.fullName} báo cáo tin nhắn của ${who.full_name || who.username || 'một người'} trong ${where}: "${snippet(msg)}"${reason ? '. Lý do: ' + reason : ''}`));
      auth.audit(u, 'chat_report', `Tin #${msg.id} của ${who.username || msg.user_id}${reason ? ': ' + reason : ''}`, req);
      return ok(200, { reported: admins.length });
    }
    return ok(404, { error: 'Không có API này' });
  }
  if (sub === 'convpin' && m === 'POST') {   // ghim / bỏ ghim cuộc trò chuyện trong danh sách của CHÍNH người này
    const on = !!(await readBody(req)).on;
    if (on && !me.pinned_at && db.prepare('SELECT COUNT(*) AS n FROM chat_members WHERE user_id = ? AND pinned_at IS NOT NULL').get(u.id).n >= MAX_CONV_PINS) return ok(400, { error: `Chỉ ghim được tối đa ${MAX_CONV_PINS} cuộc trò chuyện.` });
    db.prepare('UPDATE chat_members SET pinned_at = ? WHERE chat_id = ? AND user_id = ?').run(on ? (me.pinned_at || Date.now()) : null, c.id, u.id);
    return ok(200, { ok: true, pinnedAt: on ? (me.pinned_at || Date.now()) : 0 });
  }
  if (sub === 'read' && m === 'POST') {
    const upTo = Math.min(+(await readBody(req)).upTo || 0, (db.prepare('SELECT MAX(id) AS x FROM chat_messages WHERE chat_id = ?').get(c.id).x || 0));
    if (upTo > me.last_read) { db.prepare('UPDATE chat_members SET last_read = ? WHERE chat_id = ? AND user_id = ?').run(upTo, c.id, u.id); pushTo([u.id]); }
    return ok(200, { ok: true });
  }
  if (!sub && m === 'PATCH') { // đổi tên nhóm
    if (!group || !me.admin) return ok(403, { error: 'Chỉ quản trị nhóm mới đổi được tên nhóm.' });
    const title = txt((await readBody(req)).title, 100);
    if (!title) return ok(400, { error: 'Tên nhóm không được để trống' });
    if (title !== c.title) tx(() => { db.prepare('UPDATE chats SET title = ? WHERE id = ?').run(title, c.id); post(c.id, u.id, 'event', `${u.fullName} đã đổi tên nhóm thành "${title}"`); });
    return ok(200, { ok: true });
  }
  if (sub === 'members' && m === 'POST' && !cm[3]) { // thêm người vào nhóm
    if (!group || !me.admin) return ok(403, { error: 'Chỉ quản trị nhóm mới thêm được thành viên.' });
    const d = await readBody(req), have = new Set(membersOf(c.id).map(x => x.user_id));
    const act = new Map(adb.prepare('SELECT id, full_name, username FROM users WHERE active = 1').all().map(x => [x.id, x]));
    const ids = [...new Set((Array.isArray(d.ids) ? d.ids : []).map(Number))].filter(x => act.has(x) && !have.has(x) && sameL1(x));
    if (!ids.length) return ok(400, { error: 'Chưa chọn người mới nào' });
    if (have.size + ids.length > 200) return ok(400, { error: 'Nhóm quá đông' });
    const now = Date.now(), last = db.prepare('SELECT MAX(id) AS x FROM chat_messages WHERE chat_id = ?').get(c.id).x || 0;
    tx(() => {
      ids.forEach(x => db.prepare('INSERT INTO chat_members (chat_id, user_id, last_read, joined_at) VALUES (?, ?, ?, ?)').run(c.id, x, last, now));
      post(c.id, u.id, 'event', `${u.fullName} đã thêm ${ids.map(x => act.get(x).full_name || act.get(x).username).join(', ')} vào nhóm`);
    });
    return ok(200, { added: ids.length });
  }
  if (sub === 'members' && m === 'DELETE' && cm[3]) { // rời nhóm (chính mình) hoặc quản trị nhóm mời ra
    const uid = +cm[3], self = uid === u.id, x = member(c.id, uid);
    if (!group) return ok(400, { error: 'Chỉ rời được nhóm.' });
    if (!x) return ok(404, { error: 'Người này không còn trong nhóm' });
    if (!self && !me.admin) return ok(403, { error: 'Chỉ quản trị nhóm mới mời người khác ra khỏi nhóm.' });
    const name = (adb.prepare('SELECT full_name, username FROM users WHERE id = ?').get(uid) || {});
    tx(() => {
      db.prepare('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?').run(c.id, uid);
      post(c.id, null, 'event', self ? `${u.fullName} đã rời nhóm` : `${u.fullName} đã mời ${name.full_name || name.username || 'một người'} ra khỏi nhóm`);
      // nhóm không còn quản trị → người vào sớm nhất làm quản trị
      if (!db.prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND admin = 1').get(c.id)) {
        const nx = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ? ORDER BY joined_at, user_id LIMIT 1').get(c.id);
        if (nx) db.prepare('UPDATE chat_members SET admin = 1 WHERE chat_id = ? AND user_id = ?').run(c.id, nx.user_id);
      }
    });
    return ok(200, { ok: true });
  }
  return ok(404, { error: 'Không có API này' });
}

module.exports = { handle, notify, approval, sysChat, post, pushTo };
