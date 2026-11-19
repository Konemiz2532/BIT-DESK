// server/feedback.js — PHẢN ÁNH của người dùng (Lần 321 → 322): góp ý, báo lỗi, đề xuất chức năng — ẨN DANH với quản trị viên, xử lý qua tin nhắn bot dạng TICKET.
// Luồng: người dùng gửi (kèm tối đa MAX_IMG ảnh) → bot "BIT - Phản ánh" nhắn xác nhận cho người đó; mỗi root nhận một phiếu (kind 'ticket') ở kênh "BIT - Ticket" với 2 nút
//   Tiếp nhận / Từ chối. Tiếp nhận → phiếu thành "Đang xử lý" (nút Từ chối / Trả kết quả) + tự thêm một việc vào Nhắc việc của người tiếp nhận (danh mục "Ticket").
//   Từ chối (nhập lý do) hoặc Trả kết quả (ghi chú + ảnh) → bot "BIT - Phản ánh" nhắn kết quả cho người gửi; việc Ticket tự đánh dấu xong.
// ẨN DANH: user_id chỉ để bot nhắn lại người gửi — KHÔNG BAO GIỜ có trong API / thẻ phiếu / tin nhắn gửi root (không tên, tổ chức, tài khoản). Người gửi cũng không biết root nào xử lý.
// API: POST /api/feedback (tạo nháp) · POST /api/feedback/:id/files (ảnh) · POST /api/feedback/:id/send (gửi) · root: GET /api/feedback (danh sách ẩn danh, chỉ đọc)
//      · POST /api/feedback/:id/accept | decline {reason} | resolve {note} (ảnh kết quả gửi trước qua .../files?slot=result)
const { db, tx: tx0 } = require('./db'), auth = require('./auth'), chat = require('./chat'), attachments = require('./attachments'), todos = require('./todos');
const tx = fn => (db.isTransaction ? fn() : tx0(fn));   // chỉ dùng cho nâng cấp bảng
const seq = fn => fn();   // KHÔNG bọc giao dịch quanh chat.sysChat / chat.post (chúng tự mở giao dịch, db.js không cho lồng nhau): đổi trạng thái trước, nhắn tin sau

const SCHEMA = `CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, org_id INTEGER,
  kind TEXT NOT NULL CHECK (kind IN ('idea', 'bug', 'feature')), body TEXT NOT NULL, page TEXT NOT NULL DEFAULT '', ver TEXT NOT NULL DEFAULT '', ua TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'new', 'doing', 'done', 'declined')), handler_id INTEGER, todo_id INTEGER,
  reason TEXT NOT NULL DEFAULT '', result TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, sent_at INTEGER, decided_at INTEGER
)`;
{   // Lần 322: bảng bản 321 (trạng thái new / seen / done / declined, có user_name) → bản mới; bỏ tên người gửi (ẩn danh), "seen" → "doing"
  const old = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'feedback'").get();
  if (old && /user_name/.test(old.sql)) tx(() => {
    db.exec('ALTER TABLE feedback RENAME TO feedback_old'); db.exec('DROP INDEX IF EXISTS feedback_status'); db.exec(SCHEMA);
    db.exec(`INSERT INTO feedback (id, user_id, org_id, kind, body, page, ver, ua, status, reason, result, created_at, updated_at, sent_at, decided_at)
      SELECT id, COALESCE(user_id, 0), org_id, kind, body, page, ver, ua, CASE status WHEN 'seen' THEN 'doing' ELSE status END,
        CASE WHEN status = 'declined' THEN note ELSE '' END, CASE WHEN status = 'done' THEN note ELSE '' END, created_at, updated_at, created_at, NULL FROM feedback_old`);
    db.exec('DROP TABLE feedback_old');
  });
  db.exec(SCHEMA); db.exec('CREATE INDEX IF NOT EXISTS feedback_status ON feedback (status, created_at DESC)');
}

const KINDS = { idea: 'Góp ý', bug: 'Báo lỗi', feature: 'Đề xuất chức năng' };
const MIN_LEN = 5, MAX_LEN = 3000, MAX_PER_HOUR = 8, MAX_IMG = 4, HOUR = 36e5, DRAFT_TTL = 24 * HOUR;
const clip = (v, n) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
const snip = (s, n = 90) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const err = (m, code = 400) => Object.assign(new Error(m), { expose: true, code });
const get = id => db.prepare('SELECT * FROM feedback WHERE id = ?').get(id);
const roots = () => auth.adb.prepare("SELECT id, full_name, username FROM users WHERE role = 'root' AND active = 1").all();

// Ảnh của phản ánh: người gửi + mọi root xem được (root không biết người gửi là ai); không xóa / sửa qua /api/files
attachments.register('feedback', {
  canView: (u, id) => { const f = get(id); return !!f && (u.role === 'root' || f.user_id === u.id); },
  canEdit: () => false,
  label: id => `phản ánh #${id}`
});
const images = (id, slot) => db.prepare("SELECT id, name FROM files WHERE kind = 'feedback' AND owner_id = ? AND slot = ? ORDER BY id").all(id, slot).map(x => ({ id: x.id, name: x.name }));
const nameOf = id => { const r = auth.adb.prepare('SELECT full_name, username FROM users WHERE id = ?').get(id); return r ? r.full_name || r.username : ''; };

// Lần 322: bỏ các thông báo cũ của bản 321 có TÊN người gửi (ẩn danh)
try { db.prepare("DELETE FROM chat_messages WHERE user_id IS NULL AND kind = 'text' AND body LIKE 'Phản ánh mới (%'").run(); } catch { /* bảng tin nhắn chưa có */ }
// dọn nháp bỏ dở (người dùng đóng trang giữa chừng) mỗi lần khởi động
for (const r of db.prepare("SELECT id FROM feedback WHERE status = 'draft' AND created_at < ?").all(Date.now() - DRAFT_TTL)) { attachments.removeAll('feedback', r.id); db.prepare('DELETE FROM feedback WHERE id = ?').run(r.id); }

/** Thẻ phiếu trong tin nhắn. kind 'ticket': dành cho root (KHÔNG có thông tin người gửi); 'fbres': dành cho người gửi (kết quả) */
function card(id, u, kind) {
  const f = get(id); if (!f || f.status === 'draft') return null;
  if (kind === 'ticket') {
    if (u.role !== 'root') return null;
    return { id: f.id, state: f.status, kind: f.kind, kindLabel: KINDS[f.kind], body: f.body, page: f.page, ver: f.ver, at: f.sent_at, decidedAt: f.decided_at, images: images(f.id, ''), reason: f.reason, result: f.result, resultImages: images(f.id, 'result'),
      mine: f.handler_id === u.id, handler: f.handler_id && f.handler_id !== u.id ? nameOf(f.handler_id) : '', canAct: f.status === 'new' || f.status === 'doing' };
  }
  if (f.user_id !== u.id) return null;   // kết quả chỉ người gửi xem
  return { id: f.id, state: f.status, kindLabel: KINDS[f.kind], at: f.decided_at, note: f.status === 'declined' ? f.reason : f.result, images: images(f.id, 'result') };
}

const toUser = (f, text) => { try { chat.post(chat.sysChat('fb', f.user_id), null, 'text', text); } catch (e) { console.log('Lỗi nhắn người gửi phản ánh:', e.message); } };

async function handle(req, res, p, u, { send, readBody, readRaw }) {
  const mt = p.match(/^\/api\/feedback(?:\/(\d+)(?:\/(files|send|accept|decline|resolve))?)?$/); if (!mt) return false;
  const ok = (c, o) => (send(res, c, o), true), id = mt[1] ? +mt[1] : null, act = mt[2] || null, m = req.method, root = u.role === 'root';
  try {
    // ----- Người gửi: tạo nháp → ảnh → gửi -----
    if (!id && m === 'POST') {
      const d = await readBody(req), kind = String(d.kind || ''), body = clip(d.body, MAX_LEN), now = Date.now();
      if (!KINDS[kind]) return ok(400, { error: 'Chọn loại phản ánh: Góp ý, Báo lỗi hoặc Đề xuất chức năng.' });
      if (body.length < MIN_LEN) return ok(400, { error: `Nội dung quá ngắn (tối thiểu ${MIN_LEN} ký tự).` });
      if (db.prepare("SELECT COUNT(*) AS c FROM feedback WHERE user_id = ? AND status <> 'draft' AND sent_at > ?").get(u.id, now - HOUR).c >= MAX_PER_HOUR)
        return ok(429, { error: 'Bạn gửi hơi nhiều phản ánh trong một giờ. Vui lòng thử lại sau.' });
      const nid = db.prepare('INSERT INTO feedback (user_id, org_id, kind, body, page, ver, ua, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(u.id, u.orgId ?? null, kind, body, clip(d.page, 120), clip(d.ver, 20), clip(req.headers['user-agent'], 200), 'draft', now, now).lastInsertRowid;
      return ok(200, { ok: true, id: nid });
    }
    if (id && act === 'files' && m === 'POST') {
      const f = get(id), slot = new URL(req.url, 'http://x').searchParams.get('slot') || '';
      if (!f) return ok(404, { error: 'Không tìm thấy phản ánh.' });
      if (slot === 'result') { if (!root || f.status !== 'doing') return ok(403, { error: 'Chỉ đính kèm ảnh kết quả khi đang xử lý phản ánh.' }); }
      else if (f.user_id !== u.id || f.status !== 'draft') return ok(403, { error: 'Không đính kèm ảnh cho phản ánh này được.' });
      if (images(id, slot).length >= MAX_IMG) return ok(400, { error: `Tối đa ${MAX_IMG} ảnh.` });
      let file; try { file = await attachments.upload(req, u, 'feedback', id, readRaw, { checked: true, noLimit: true, imagesOnly: true }); }
      catch (e) { return ok(e.code || 400, { error: e.expose ? e.message : 'Không nhận được ảnh' }); }
      return ok(200, { id: file.id, name: file.name });
    }
    if (id && act === 'send' && m === 'POST') {
      const f = get(id); if (!f || f.user_id !== u.id) return ok(404, { error: 'Không tìm thấy phản ánh.' });
      if (f.status !== 'draft') return ok(200, { ok: true, id });   // gửi lại (mạng chập chờn): không nhân đôi phiếu
      const now = Date.now();
      seq(() => {
        db.prepare("UPDATE feedback SET status = 'new', sent_at = ?, updated_at = ? WHERE id = ?").run(now, now, id);
        for (const r of roots()) chat.post(chat.sysChat('ticket', r.id), null, 'ticket', `Ticket #${id} · ${KINDS[f.kind]}: ${snip(f.body)}`, id);
        chat.post(chat.sysChat('fb', u.id), null, 'text', `Đã ghi nhận phản ánh #${id} (${KINDS[f.kind]}) của bạn:\n"${snip(f.body, 140)}"\nPhản ánh được gửi ẩn danh. Quản trị hệ thống sẽ tiếp nhận và phản hồi ngay tại đây.`);
      });
      return ok(200, { ok: true, id });
    }
    // ----- Root: xử lý phiếu -----
    if (!root) return ok(403, { error: 'Chỉ quản trị hệ thống xử lý được phản ánh.' });
    if (!id && m === 'GET') {   // danh sách ẨN DANH (Quản trị → Phản ánh), chỉ đọc
      const q = new URL(req.url, 'http://x').searchParams, st = q.get('status'), kd = q.get('kind'), w = ["status <> 'draft'"], a = [];
      if (['new', 'doing', 'done', 'declined'].includes(st)) { w.push('status = ?'); a.push(st); } if (KINDS[kd]) { w.push('kind = ?'); a.push(kd); }
      const rows = db.prepare(`SELECT * FROM feedback WHERE ${w.join(' AND ')} ORDER BY (status = 'new') DESC, sent_at DESC LIMIT 500`).all(...a);
      const count = {}; for (const r of db.prepare("SELECT status, COUNT(*) AS c FROM feedback WHERE status <> 'draft' GROUP BY status").all()) count[r.status] = r.c;
      return ok(200, { items: rows.map(r => ({ id: r.id, kind: r.kind, body: r.body, page: r.page, ver: r.ver, status: r.status, reason: r.reason, result: r.result, sent_at: r.sent_at, decided_at: r.decided_at, images: images(r.id, '').length, resultImages: images(r.id, 'result').length })), count });
    }
    if (id && m === 'POST' && ['accept', 'decline', 'resolve'].includes(act)) {
      const f = get(id), d = act === 'accept' ? {} : await readBody(req); if (!f || f.status === 'draft') return ok(404, { error: 'Không tìm thấy phản ánh.' });
      const now = Date.now(), tag = `#${id} (${KINDS[f.kind]})`;
      if (act === 'accept') {
        if (f.status !== 'new') return ok(409, { error: 'Phản ánh này đã được xử lý rồi.' });
        seq(() => {
          const tid = todos.addAuto(u, `Ticket #${id} · ${KINDS[f.kind]}: ${snip(f.body, 70)}`, `${f.body}${f.page ? `\n\nTrang: ${f.page}` : ''}${f.ver ? ` · v${f.ver}` : ''}\n(Phản ánh ẩn danh — xử lý và trả kết quả trong tin nhắn BIT - Ticket)`, 'Ticket');
          db.prepare("UPDATE feedback SET status = 'doing', handler_id = ?, todo_id = ?, decided_at = ?, updated_at = ? WHERE id = ?").run(u.id, tid, now, now, id);
          toUser(f, `Phản ánh ${tag} của bạn đã được tiếp nhận và đang xử lý. Kết quả sẽ được gửi tại đây.`);
        });
      } else if (act === 'decline') {
        if (f.status !== 'new' && f.status !== 'doing') return ok(409, { error: 'Phản ánh này đã được xử lý rồi.' });
        const reason = clip(d.reason, 500); if (reason.length < 3) return ok(400, { error: 'Hãy nhập lý do từ chối.' });
        seq(() => {
          db.prepare("UPDATE feedback SET status = 'declined', reason = ?, handler_id = COALESCE(handler_id, ?), decided_at = ?, updated_at = ? WHERE id = ?").run(reason, u.id, now, now, id);
          todos.setAutoDone(f.todo_id, true);
          toUser(f, `Phản ánh ${tag} của bạn đã bị từ chối.\nLý do: ${reason}`);
        });
      } else {
        if (f.status !== 'doing') return ok(409, { error: f.status === 'new' ? 'Hãy tiếp nhận phản ánh trước khi trả kết quả.' : 'Phản ánh này đã được xử lý rồi.' });
        const note = clip(d.note, 2000), imgs = images(id, 'result').length; if (note.length < 2 && !imgs) return ok(400, { error: 'Hãy nhập ghi chú hoặc đính kèm ảnh kết quả.' });
        seq(() => {
          db.prepare("UPDATE feedback SET status = 'done', result = ?, decided_at = ?, updated_at = ? WHERE id = ?").run(note, now, now, id);
          todos.setAutoDone(f.todo_id, true);
          try { chat.post(chat.sysChat('fb', f.user_id), null, 'fbres', `Phản ánh ${tag} của bạn đã có kết quả${note ? ': ' + snip(note, 100) : ''}`, id); } catch (e) { console.log('Lỗi gửi kết quả phản ánh:', e.message); }
        });
      }
      return ok(200, card(id, u, 'ticket'));
    }
    return ok(405, { error: 'Phương thức không hỗ trợ' });
  } catch (e) { return ok(e.expose ? e.code || 400 : 500, { error: e.expose ? e.message : 'Lỗi máy chủ' }); }
}

module.exports = { handle, card, KINDS };
