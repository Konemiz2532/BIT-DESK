// server/proposals.js — Phiếu đề nghị (/api/proposals/*, /api/proposal-types): đề nghị tổ chức hội nghị, sửa chữa, mua sắm...
// Mọi tài khoản tạo được phiếu. Mỗi LOẠI PHIẾU gắn một LĨNH VỰC (mặc định CSVC – Cơ sở vật chất): phiếu gửi tới LÃNH ĐẠO được gán lĩnh vực đó
// (VD Phó Chánh Văn phòng), phòng xử lý = phòng của lĩnh vực. Chuyên viên dù được gán lĩnh vực cũng không nhận thẳng — lãnh đạo giao.
// Vòng đời: Đã gửi → (lãnh đạo mở xem) Đã tiếp nhận → (giao chuyên viên cùng phòng) Đang xử lý → Đã xử lý → (người tạo xác nhận) Hoàn thành.
//   Lãnh đạo có thể tự chuyển Đã xử lý (gọi thợ ngoài...) hoặc Từ chối (kèm lý do). Người tạo hủy được khi chưa có ai xử lý (Đã gửi / Đã tiếp nhận),
//   đề nghị bổ sung khi đã xử lý (phiếu quay lại Đang xử lý / Đã tiếp nhận).
// Nhắc người tạo: Đã xử lý được REMIND_DAYS ngày mà chưa xác nhận → nhắc; bấm "Chưa xong" → SNOOZE_DAYS ngày sau nhắc lại;
//   nhắc rồi mà AUTO_CLOSE_DAYS ngày không trả lời → tự Hoàn thành.
// Ai xem được: admin (tất cả, chỉ xem), người tạo, người xử lý, mọi người thuộc phòng tạo phiếu và phòng xử lý (lãnh đạo Sở không xem phiếu của người khác).
const crypto = require('crypto'), features = require('./features'), { db, tx } = require('./db'), tier = require('./tier'), auth = require('./auth'), chat = require('./chat'), attachments = require('./attachments'), meetings = require('./meetings'), org = require('./org'), { adb } = auth;

const DAY = 864e5, REMIND_DAYS = 5, SNOOZE_DAYS = 3, AUTO_CLOSE_DAYS = 2;
const ST = { draft: 'Chờ người trình ký', approval: 'Chờ trưởng phòng duyệt', sent: 'Đã gửi', received: 'Đã tiếp nhận', processing: 'Đang xử lý', processed: 'Đã xử lý', done: 'Hoàn thành', rejected: 'Từ chối', cancelled: 'Đã hủy' };
const CLOSED = ['done', 'rejected', 'cancelled'];
const EARLY = ['draft', 'approval'];   // Lần 210: ký số hai cấp — chưa tới văn phòng, chỉ người trình + người duyệt thấy
const SIGN_ROLE = { submit: 'Người trình ký', approve: 'Trưởng phòng ký duyệt' };
const FORMS = { meeting: 'Hội nghị', repair: 'Sửa chữa', general: 'Chung' }; // mẫu phiếu: quyết định các ô riêng (EXTRA)
const EXTRA = { meeting: ['time', 'place', 'people', 'equipment'], repair: ['place', 'asset'], general: [] };

db.exec(`CREATE TABLE IF NOT EXISTS proposal_types (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE,
  form       TEXT NOT NULL DEFAULT 'general',   -- meeting | repair | general
  duty_id    INTEGER,                           -- lĩnh vực (accounts.db duties.id) → người nhận phiếu
  sort_order INTEGER NOT NULL DEFAULT 0,
  active     INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS proposals (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  type_id         INTEGER,
  type_name       TEXT NOT NULL,                -- tên loại lúc tạo (đổi tên / xóa loại không ảnh hưởng phiếu cũ)
  form            TEXT NOT NULL DEFAULT 'general',
  title           TEXT NOT NULL,
  content         TEXT NOT NULL DEFAULT '',
  urgent          INTEGER NOT NULL DEFAULT 0,
  want_date       TEXT NOT NULL DEFAULT '',     -- thời hạn mong muốn (YYYY-MM-DD)
  extra           TEXT NOT NULL DEFAULT '{}',   -- ô riêng theo mẫu (JSON)
  created_by      INTEGER NOT NULL,
  creator_dept_id INTEGER,
  duty_id         INTEGER,
  handler_dept_id INTEGER,                      -- phòng xử lý
  status          TEXT NOT NULL DEFAULT 'sent',
  assignee_id     INTEGER,                      -- chuyên viên được giao
  received_by     INTEGER,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  processed_at    INTEGER,
  closed_at       INTEGER,
  remind_at       INTEGER,                      -- lúc nhắc người tạo xác nhận (khi Đã xử lý)
  close_at        INTEGER                       -- đã nhắc: lúc tự chuyển Hoàn thành nếu không trả lời
);
CREATE INDEX IF NOT EXISTS idx_proposals_status ON proposals(status);
CREATE TABLE IF NOT EXISTS proposal_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
  at          INTEGER NOT NULL,
  user_id     INTEGER,                          -- NULL = hệ thống
  action      TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_proposal_log ON proposal_log(proposal_id);
-- Lần 210: chữ ký số (token VGCA) của người trình và trưởng phòng; doc = đúng chuỗi byte đã ký (lưu để kiểm lại về sau)
CREATE TABLE IF NOT EXISTS proposal_signs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
  role        TEXT NOT NULL,                    -- submit | approve
  user_id     INTEGER NOT NULL,
  at          INTEGER NOT NULL,
  doc         TEXT NOT NULL,
  signature   TEXT NOT NULL,                    -- base64 do token trả về
  cert        TEXT NOT NULL,                    -- chứng thư (base64 DER)
  serial      TEXT NOT NULL DEFAULT '',
  subject     TEXT NOT NULL DEFAULT '',
  how         TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_proposal_signs ON proposal_signs(proposal_id);`);
if (!db.prepare('PRAGMA table_info(proposals)').all().some(c => c.name === 'flow')) db.exec('ALTER TABLE proposals ADD COLUMN flow INTEGER NOT NULL DEFAULT 0'); // 1 = tạo theo luồng ký số (Lần 210)
if (!db.prepare('PRAGMA table_info(proposals)').all().some(c => c.name === 'meeting_id')) db.exec('ALTER TABLE proposals ADD COLUMN meeting_id INTEGER'); // cuộc họp được chuẩn bị (Lịch họp)
if (!db.prepare('PRAGMA table_info(proposals)').all().some(c => c.name === 'assign_note')) db.exec("ALTER TABLE proposals ADD COLUMN assign_note TEXT NOT NULL DEFAULT ''"); // nội dung giao việc (người nhận phiếu ghi khi giao)
// Lần đầu: các loại phiếu thường gặp, gắn lĩnh vực CSVC nếu đã có
if (!db.prepare('SELECT COUNT(*) AS c FROM proposal_types').get().c) {
  const csvc = adb.prepare("SELECT id FROM duties WHERE lower(code) = 'csvc'").get(), ins = db.prepare('INSERT INTO proposal_types (name, form, duty_id, sort_order) VALUES (?, ?, ?, ?)');
  [['Tổ chức hội nghị', 'meeting'], ['Sửa chữa', 'repair'], ['Mua sắm', 'general'], ['Khác', 'general']].forEach(([n, f], i) => ins.run(n, f, csvc ? csvc.id : null, i + 1));
}

// ===== Người, phòng =====
const userRow = id => id ? adb.prepare('SELECT id, full_name, username, role, department_id, active FROM users WHERE id = ?').get(id) : null;
const nameOf = (id, m) => { if (!id) return ''; if (m && m.has(id)) return m.get(id); const r = userRow(id); return r ? r.full_name || r.username : '(Không rõ)'; };
const names = () => new Map(adb.prepare('SELECT id, full_name, username FROM users').all().map(x => [x.id, x.full_name || x.username]));
const dutyRow = id => id ? adb.prepare('SELECT id, code, name, department_id, org_id FROM duties WHERE id = ?').get(id) : null;
/** Người nhận phiếu của một lĩnh vực: lãnh đạo phòng (dept_lead / sub_lead) đang hoạt động được gán lĩnh vực đó;
 *  quản trị viên phòng (admin) cũng được nếu thuộc nút cấp 3 (phòng thuộc sở) — người dùng chốt 11/11/2026 */
const handlersOf = dutyId => dutyId ? adb.prepare(`SELECT u.id, u.full_name, u.username, u.department_id FROM users u JOIN user_duties ud ON ud.user_id = u.id
  LEFT JOIN departments dp ON dp.id = u.department_id
  WHERE ud.duty_id = ? AND u.active = 1 AND (u.role IN (${auth.DEPT_LEADS.map(() => '?').join(',')}) OR (u.role = 'admin' AND dp.level = 3)) ORDER BY u.full_name`).all(dutyId, ...auth.DEPT_LEADS) : [];
/** Người ký duyệt: trưởng phòng (lãnh đạo phòng) của phòng người trình; phòng không có / người trình là trưởng phòng → lãnh đạo Sở cùng sở */
const approversOf = p => {
  const q = (where, ...a) => adb.prepare(`SELECT id, full_name, username FROM users WHERE active = 1 AND id <> ? AND ${where}`).all(p.created_by, ...a);
  let r = p.creator_dept_id ? q(`department_id = ? AND role IN (${auth.DEPT_LEADS.map(() => '?').join(',')})`, p.creator_dept_id, ...auth.DEPT_LEADS) : [];
  if (!r.length && p.org_id != null) r = q("org_id = ? AND role = 'unit_lead'", p.org_id);
  return r;
};
const isApprover = (u, p) => !!u && p.status === 'approval' && approversOf(p).some(a => a.id === u.id);
const signOn = oid => features.on(oid, 'propsign', org.defaultOrgId());
const isHandler = (u, p) => handlersOf(p.duty_id).some(h => h.id === u.id);
/** Người lãnh đạo u giao việc được: tài khoản đang hoạt động cùng phòng (trừ chính mình) */
const staffOf = u => u.departmentId ? adb.prepare('SELECT id, full_name, username FROM users WHERE active = 1 AND department_id = ? AND id <> ? ORDER BY full_name').all(u.departmentId, u.id)
  .map(x => ({ id: x.id, name: x.full_name || x.username })) : [];
/** Phiếu đã tới văn phòng chưa: phiếu cũ (không theo luồng ký) luôn rồi; phiếu theo luồng ký phải đủ chữ ký trưởng phòng (bị từ chối / hủy trước đó thì không bao giờ tới) */
const inOffice = p => !EARLY.includes(p.status) && (!p.flow || !!db.prepare("SELECT 1 FROM proposal_signs WHERE proposal_id = ? AND role = 'approve'").get(p.id));
const visible = (u, p) => org.ok(u, p) && (!inOffice(p) ? u.role === 'root' || p.created_by === u.id || (p.status !== 'draft' && approversOf(p).some(a => a.id === u.id)) : u.role === 'root' || p.created_by === u.id || p.assignee_id === u.id || (!!u.departmentId && (u.departmentId === p.creator_dept_id || u.departmentId === p.handler_dept_id)) || isHandler(u, p));   // Lần 139: phiếu riêng từng sở

// ===== Đọc / ghi =====
const getP = id => db.prepare('SELECT * FROM proposals WHERE id = ?').get(id);
const log = (pid, uid, action, note = '') => db.prepare('INSERT INTO proposal_log (proposal_id, at, user_id, action, note) VALUES (?, ?, ?, ?, ?)').run(pid, Date.now(), uid, action, note);
const setP = (id, set) => { set.updated_at = Date.now(); db.prepare(`UPDATE proposals SET ${Object.keys(set).map(k => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...set, id }); };
const label = p => `phiếu #${p.id} "${p.title.slice(0, 80)}"`;
/** Báo vào kênh Thông báo hệ thống (bấm mở phiếu), không báo cho chính người thao tác */
const tell = (ids, text, p, actor) => [...new Set(ids.filter(Boolean))].filter(id => !actor || id !== actor.id).forEach(id => chat.notify(id, text, 'proposal', p.id));

/** Những việc người u làm được với phiếu p (quyết định nút trên web, và kiểm tra lại khi thao tác) */
function actions(u, p) {
  const mine = p.created_by === u.id, h = isHandler(u, p), a = [];
  if (mine && p.status === 'draft') a.push('sign', 'cancel');
  if (p.status === 'approval' && isApprover(u, p)) a.push('sign', 'reject');
  if (mine && ['sent', 'received'].includes(p.status)) a.push('cancel');
  if (h && ['sent', 'received'].includes(p.status)) a.push('assign', 'process', 'reject'); // giao việc HOẶC tự xử lý
  if (h && p.status === 'processing') a.push('assign'); // đã giao: phần của người nhận phiếu coi như xong, chỉ còn giao lại (giao nhầm, người được giao vắng)
  if (!h && p.assignee_id === u.id && p.status === 'processing') a.push('process');
  if (mine && p.status === 'processed') a.push('complete', 'more', ...(p.close_at ? ['notyet'] : []));
  return a;
}
/** Một phiếu gửi cho web */
function view(u, p, m = names(), files = attachments.listFor('proposal', [p.id])) {
  const hs = handlersOf(p.duty_id);
  return { id: p.id, type_id: p.type_id, type_name: p.type_name, form: p.form, title: p.title, content: p.content, urgent: !!p.urgent, want_date: p.want_date,
    extra: JSON.parse(p.extra || '{}'), status: p.status, status_name: ST[p.status] || p.status, created_by: p.created_by, created_by_name: nameOf(p.created_by, m),
    creator_dept: auth.deptLabel(p.creator_dept_id), handler_dept: auth.deptLabel(p.handler_dept_id) || '(chưa rõ phòng)', handlers: hs.map(x => x.full_name || x.username),
    assignee_id: p.assignee_id, assignee_name: nameOf(p.assignee_id, m), created_at: p.created_at, updated_at: p.updated_at, processed_at: p.processed_at, closed_at: p.closed_at,
    close_at: p.close_at, mine: p.created_by === u.id, todo: (p.status === 'draft' && p.created_by === u.id) || isApprover(u, p) || p.assignee_id === u.id && p.status === 'processing' || (isHandler(u, p) && ['sent', 'received'].includes(p.status)), assign_note: p.assign_note, meeting: meetingOf(u, p),
    actions: tier.restricted(u) ? [] : actions(u, p), files: files.get(p.id) || [] }; // quản trị viên phiên OTP: chỉ xem, tạo
}

/** Cuộc họp gắn với phiếu (tóm tắt; họp riêng tư mà mình không trong cuộc: chỉ giờ + địa điểm) */
function meetingOf(u, p) {
  const m = p.meeting_id && meetings.getM(p.meeting_id); if (!m) return null;
  const full = meetings.canFull(u, m);
  return { id: m.id, title: full ? m.title || 'Họp riêng tư' : 'Họp riêng tư', day: m.day, start: m.start, end: m.end, place: meetings.placeOf(m), status: m.status };
}
const clean = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const fail = (msg, code = 400) => Object.assign(new Error(msg), { expose: true, code });
/** Lần 144: loại phiếu là danh mục chung; lĩnh vực (người nhận) và bật / tắt là của TỪNG sở (proposal_type_orgs). Sở đang xem: root = sở đang chọn (null = tất cả → chưa có người nhận) */
const types = (all, u) => {
  const oid = org.of(u);
  return db.prepare(`SELECT t.id, t.name, t.form, t.sort_order, t.active AS global_active, o.duty_id AS duty_id, CASE WHEN t.active = 1 AND COALESCE(o.active, 1) = 1 THEN 1 ELSE 0 END AS active
    FROM proposal_types t LEFT JOIN proposal_type_orgs o ON o.type_id = t.id AND o.org_id = ? ORDER BY t.sort_order, t.id`).all(oid ?? 0).filter(t => all || t.active);
};
const setTypeOrg = (typeId, oid, f) => { const cur = db.prepare('SELECT * FROM proposal_type_orgs WHERE type_id = ? AND org_id = ?').get(typeId, oid) || { duty_id: null, active: 1 }, n = { ...cur, ...f };
  db.prepare('INSERT OR REPLACE INTO proposal_type_orgs (type_id, org_id, duty_id, active) VALUES (?, ?, ?, ?)').run(typeId, oid, n.duty_id, n.active); };
const typeView = t => { const d = dutyRow(t.duty_id), hs = handlersOf(t.duty_id);
  return { ...t, active: !!t.active, duty_code: d ? d.code : '', duty_name: d ? d.name : '', handler_dept: d ? auth.deptLabel(d.department_id) : '', handlers: hs.map(x => x.full_name || x.username) }; };

// Phiếu được tải file: người tạo, người nhận, người được giao — khi phiếu chưa đóng; ai xem được phiếu thì tải được file
attachments.register('proposal', {
  canView: (u, id) => { const p = getP(id); return !!p && visible(u, p); },
  canEdit: (u, id) => { const p = getP(id); if (p && p.status === 'approval') return false; if (p && p.status === 'draft') return p.created_by === u.id && auth.canWrite(u); return !!p && !CLOSED.includes(p.status) && auth.canWrite(u) && (p.created_by === u.id || p.assignee_id === u.id || isHandler(u, p)); },
  label: id => { const p = getP(id); return p ? label(p) : `phiếu #${id}`; }
});

/** Chuỗi byte được ký: nội dung phiếu + danh sách file + (người duyệt) chữ ký của người trình. Dựng lại y hệt khi kiểm → nội dung đổi là chữ ký sai */
function docOf(p, role) {
  const prior = role === 'approve' ? (db.prepare("SELECT signature FROM proposal_signs WHERE proposal_id = ? AND role = 'submit' ORDER BY id DESC").get(p.id) || {}).signature || '' : '';
  const files = (attachments.listFor('proposal', [p.id]).get(p.id) || []).map(f => [f.id, f.name, f.size]);
  return Buffer.from(JSON.stringify({ v: 1, so: p.id, loai: p.type_name, tieu_de: p.title, noi_dung: p.content, han: p.want_date, khan: !!p.urgent, them: JSON.parse(p.extra || '{}'),
    nguoi_trinh: p.created_by, phong: p.creator_dept_id, files, buoc: role, chu_ky_nguoi_trinh: prior ? crypto.createHash('sha256').update(prior).digest('hex') : null }), 'utf8');
}
const signsOf = (id, m = names()) => db.prepare('SELECT * FROM proposal_signs WHERE proposal_id = ? ORDER BY id').all(id)
  .map(g => ({ id: g.id, role: g.role, role_name: SIGN_ROLE[g.role], user_id: g.user_id, user: nameOf(g.user_id, m), at: g.at, serial: g.serial, subject: g.subject }));

/** Nhắc / tự hoàn thành (chạy định kỳ) */
function tick(now = Date.now()) {
  for (const p of db.prepare("SELECT * FROM proposals WHERE status = 'processed'").all()) {
    if (p.close_at && p.close_at <= now) {
      tx(() => { setP(p.id, { status: 'done', closed_at: now, remind_at: null, close_at: null }); log(p.id, null, 'auto_done', `Không có phản hồi sau ${AUTO_CLOSE_DAYS} ngày kể từ lần nhắc`); });
      tell([p.created_by], `Phiếu đề nghị #${p.id} "${p.title}" đã tự chuyển Hoàn thành (bạn chưa phản hồi lời nhắc).`, p);
    } else if (!p.close_at && p.remind_at && p.remind_at <= now) {
      tx(() => { setP(p.id, { close_at: now + AUTO_CLOSE_DAYS * DAY }); log(p.id, null, 'remind'); });
      tell([p.created_by], `Nhắc: phiếu đề nghị #${p.id} "${p.title}" đã được xử lý. Bấm vào để xác nhận Hoàn thành, báo Chưa xong hoặc Đề nghị bổ sung. `
        + `Sau ${AUTO_CLOSE_DAYS} ngày không phản hồi, phiếu tự chuyển Hoàn thành.`, p);
    }
  }
}

async function handle(req, res, p, u, { readBody, send, readRaw }) {
  if (!p.startsWith('/api/proposals') && !p.startsWith('/api/proposal-types')) return false;
  const m = req.method, ok = (c, o) => (send(res, c, o), true), admin = u.role === 'root';

  // ===== Loại phiếu (admin thêm / sửa / ẩn; ai cũng đọc được danh sách đang dùng) =====
  if (p === '/api/proposal-types' && m === 'GET') return ok(200, (admin ? types(true, u) : types(false, u)).map(typeView));
  const tm = p.match(/^\/api\/proposal-types(?:\/(\d+))?$/);
  if (tm && ['POST', 'PATCH', 'DELETE'].includes(m)) {
    const sadmin = u.role === 'admin' && auth.canWrite(u);   // Lần 144: quản trị viên sở chỉ chọn người nhận phiếu + bật / tắt loại phiếu cho SỞ MÌNH
    if (!admin && !sadmin) return ok(403, { error: 'Chỉ quản trị viên quản lý loại phiếu.' });
    const id = tm[1] && +tm[1], cur = id && db.prepare('SELECT * FROM proposal_types WHERE id = ?').get(id);
    if (id ? !cur : m !== 'POST') return ok(404, { error: 'Không tìm thấy loại phiếu' });
    if (!admin && m !== 'PATCH') return ok(403, { error: 'Loại phiếu dùng chung: chỉ quản trị hệ thống (root) thêm / xóa được. Bạn chọn được người nhận phiếu cho sở mình.' });
    if (m === 'DELETE') { // đã có phiếu thì chỉ ẩn (giữ lịch sử)
      if (db.prepare('SELECT 1 FROM proposals WHERE type_id = ?').get(id)) { db.prepare('UPDATE proposal_types SET active = 0 WHERE id = ?').run(id); auth.audit(u, 'proposal_type', `Ẩn loại phiếu ${cur.name}`, req); return ok(200, { hidden: id }); }
      db.prepare('DELETE FROM proposal_types WHERE id = ?').run(id); db.prepare('DELETE FROM proposal_type_orgs WHERE type_id = ?').run(id); auth.audit(u, 'proposal_type', `Xóa loại phiếu ${cur.name}`, req); return ok(200, { deleted: id });
    }
    const d = await readBody(req), v = {};
    const oid = org.of(u), perOrg = {};
    if ('duty_id' in d) { perOrg.duty_id = d.duty_id ? +d.duty_id : null; if (perOrg.duty_id) { const dr = dutyRow(perOrg.duty_id); if (!dr || (oid != null && dr.org_id !== oid)) return ok(400, { error: 'Lĩnh vực không hợp lệ' }); } }
    if (sadmin || (admin && oid != null)) { if ('active' in d) perOrg.active = d.active ? 1 : 0; }   // bật / tắt cho sở đang xem; root xem tất cả → bật / tắt toàn tỉnh (bên dưới)
    if (Object.keys(perOrg).length && oid == null) return ok(400, { error: 'Hãy chọn một sở ở menu tài khoản (Đang xem sở) rồi gắn người nhận phiếu.' });
    if (!admin) { // quản trị viên sở: chỉ phần của sở mình
      if (!Object.keys(perOrg).length) return ok(400, { error: 'Bạn chỉ đổi được người nhận phiếu (lĩnh vực) và bật / tắt loại phiếu cho sở mình.' });
      setTypeOrg(id, oid, perOrg); auth.audit(u, 'proposal_type', `Sở: loại phiếu ${cur.name} → ${JSON.stringify(perOrg)}`, req);
      return ok(200, typeView(types(true, u).find(t => t.id === id)));
    }
    if ('name' in d || !id) { v.name = clean(d.name, 100); if (!v.name) return ok(400, { error: 'Tên loại phiếu không được để trống' }); }
    if ('form' in d || !id) { v.form = d.form || 'general'; if (!FORMS[v.form]) return ok(400, { error: 'Mẫu phiếu không hợp lệ' }); }
    if ('active' in d && !(admin && oid != null)) v.active = d.active ? 1 : 0;   // toàn tỉnh
    if ('sort_order' in d) v.sort_order = +d.sort_order || 0;
    if (v.name && db.prepare('SELECT 1 FROM proposal_types WHERE lower(name) = lower(?) AND id <> ?').get(v.name, id || 0)) return ok(400, { error: 'Đã có loại phiếu tên này' });
    if (id) { if (Object.keys(v).length) db.prepare(`UPDATE proposal_types SET ${Object.keys(v).map(k => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...v, id }); }
    else v.sort_order = (db.prepare('SELECT MAX(sort_order) AS m FROM proposal_types').get().m || 0) + 1;   // org_id NULL = danh mục chung
    const nid = id || db.prepare(`INSERT INTO proposal_types (${Object.keys(v).join(',')}) VALUES (${Object.keys(v).map(k => '@' + k).join(',')})`).run(v).lastInsertRowid;
    if (Object.keys(perOrg).length) setTypeOrg(nid, oid, perOrg);
    auth.audit(u, 'proposal_type', `${id ? 'Sửa' : 'Thêm'} loại phiếu ${v.name || cur.name}`, req);
    return ok(id ? 200 : 201, typeView(types(true, u).find(t => t.id === nid)));
  }

  // ===== Phiếu =====
  if (p === '/api/proposals' && m === 'GET') {
    const all = db.prepare(`SELECT * FROM proposals WHERE 1 = 1${org.only(u)} ORDER BY id DESC`).all().filter(x => visible(u, x)), mp = names(), files = attachments.listFor('proposal', all.map(x => x.id));
    return ok(200, all.map(x => view(u, x, mp, files)));
  }
  if (p === '/api/proposals' && m === 'POST') {
    if (!auth.canWrite(u)) return ok(403, { error: 'Tài khoản của bạn chỉ có quyền xem.' });
    const d = await readBody(req), t = types(false, u).find(x => x.id === +d.type_id);
    if (!t) return ok(400, { error: 'Hãy chọn loại phiếu' });
    const hs = handlersOf(t.duty_id), duty = dutyRow(t.duty_id);
    if (!hs.length) return ok(400, { error: `Loại phiếu "${t.name}" chưa có người phụ trách (lãnh đạo được gán lĩnh vực ${duty ? duty.code : 'tương ứng'}). Hãy báo quản trị viên.` });
    const title = clean(d.title, 300); if (!title) return ok(400, { error: 'Tiêu đề không được để trống' });
    const want = clean(d.want_date, 10); if (want && !/^\d{4}-\d{2}-\d{2}$/.test(want)) return ok(400, { error: 'Thời hạn không hợp lệ' });
    const ex = d.extra || {}, extra = Object.fromEntries(EXTRA[t.form].map(k => [k, clean(ex[k], 500)]));
    const now = Date.now(), v = { type_id: t.id, type_name: t.name, form: t.form, title, content: clean(d.content, 5000), urgent: d.urgent ? 1 : 0, want_date: want,
      extra: JSON.stringify(extra), created_by: u.id, creator_dept_id: u.departmentId || null, duty_id: t.duty_id, handler_dept_id: (duty && duty.department_id) || hs[0].department_id || null,
      status: 'sent', created_at: now, updated_at: now, meeting_id: null, org_id: org.mine(u) };
    const signing = signOn(v.org_id);
    if (signing) {   // Lần 210: phải có token + người duyệt có token thì mới trình được
      if (!auth.tokensOf(u.id, true).length) return ok(400, { error: 'Phiếu đề nghị phải ký số bằng token. Tài khoản của bạn chưa đăng ký token còn hạn (Thông tin tài khoản → Bảo mật đăng nhập).' });
      const ap = approversOf({ created_by: u.id, creator_dept_id: v.creator_dept_id, org_id: v.org_id });
      if (!ap.length) return ok(400, { error: 'Chưa có trưởng phòng (hoặc lãnh đạo Sở) để ký duyệt phiếu của bạn. Hãy báo quản trị viên.' });
      if (!ap.some(a => auth.tokensOf(a.id, true).length)) return ok(400, { error: `Người ký duyệt (${ap.map(a => a.full_name || a.username).join(', ')}) chưa đăng ký token còn hạn. Hãy báo quản trị viên.` });
      v.status = 'draft'; v.flow = 1;
    }
    if (d.meeting_id) { // chuẩn bị cho một cuộc họp trong Lịch họp
      const mt = meetings.getM(+d.meeting_id); if (!mt || mt.status !== 'active' || !meetings.canFull(u, mt)) return ok(400, { error: 'Cuộc họp không còn trong lịch (đã hủy?). Hãy chọn lại.' });
      v.meeting_id = mt.id;
    }
    let id; tx(() => { id = db.prepare(`INSERT INTO proposals (${Object.keys(v).join(',')}) VALUES (${Object.keys(v).map(k => '@' + k).join(',')})`).run(v).lastInsertRowid; log(id, u.id, 'create'); });
    const np = getP(id);
    if (!signing) tell(hs.map(x => x.id), `${u.fullName}${u.departmentName ? ' (' + u.departmentName + ')' : ''} gửi ${v.urgent ? 'phiếu đề nghị KHẨN' : 'phiếu đề nghị'} #${id} — ${t.name}: "${title}".`, np, u);
    auth.audit(u, 'proposal_create', label(np), req);
    return ok(201, view(u, np));
  }
  const fm = p.match(/^\/api\/proposals\/(\d+)\/files$/);
  if (fm && m === 'POST') return ok(201, await attachments.upload(req, u, 'proposal', +fm[1], readRaw));
  const im = p.match(/^\/api\/proposals\/(\d+)$/);
  if (im && m === 'DELETE') { // admin xóa hẳn phiếu (bất kể trạng thái) để hỗ trợ người dùng khi phiếu sai: xóa cả lịch sử và file đính kèm
    if (!admin) return ok(403, { error: 'Chỉ quản trị viên xóa được phiếu đề nghị.' });
    const x = getP(+im[1]); if (!x) return ok(404, { error: 'Không tìm thấy phiếu' });
    const d = await readBody(req), note = clean(d.note, 500), hs = CLOSED.includes(x.status) ? [] : handlersOf(x.duty_id).map(h => h.id);
    let n = 0; tx(() => { db.prepare('DELETE FROM proposal_log WHERE proposal_id = ?').run(x.id); db.prepare('DELETE FROM proposals WHERE id = ?').run(x.id); n = attachments.removeAll('proposal', x.id); });
    [...new Set([x.created_by, x.assignee_id, ...hs].filter(id => id && id !== u.id))]
      .forEach(id => chat.notify(id, `Quản trị viên đã xóa phiếu đề nghị #${x.id} "${x.title}".${note ? ' Lý do: ' + note : ''}`));
    auth.audit(u, 'proposal_delete', `${label(x)} (${ST[x.status]}${n ? `, ${n} file` : ''})${note ? ' — ' + note : ''}`, req);
    return ok(200, { deleted: x.id });
  }
  if (im && m === 'GET') { // chi tiết + lịch sử; lãnh đạo nhận phiếu mở xem lần đầu → Đã tiếp nhận
    let x = getP(+im[1]); if (!x || !visible(u, x)) return ok(404, { error: 'Không tìm thấy phiếu' });
    if (x.status === 'sent' && isHandler(u, x)) {
      tx(() => { setP(x.id, { status: 'received', received_by: u.id }); log(x.id, u.id, 'receive'); });
      x = getP(x.id); tell([x.created_by], `${u.fullName} đã tiếp nhận phiếu đề nghị #${x.id} "${x.title}".`, x, u);
    }
    const mp = names();
    return ok(200, { ...view(u, x, mp), staff: isHandler(u, x) ? staffOf(u) : [], signs: signsOf(x.id, mp), approvers: EARLY.includes(x.status) ? approversOf(x).map(a => a.full_name || a.username) : [],
      log: db.prepare('SELECT * FROM proposal_log WHERE proposal_id = ? ORDER BY id').all(x.id).map(l => ({ at: l.at, user: l.user_id ? nameOf(l.user_id, mp) : 'Hệ thống', action: l.action, note: l.note })) });
  }
  // ===== Ký số (Lần 210): bước 1 xin chuỗi cần ký (băm SHA-256), bước 2 gửi chữ ký token → máy chủ kiểm rồi chuyển bước =====
  const sg = p.match(/^\/api\/proposals\/(\d+)\/sign(-challenge)?$/);
  if (sg && m === 'POST') {
    if (!auth.canWrite(u)) return ok(403, { error: 'Tài khoản của bạn chỉ có quyền xem.' });
    const x = getP(+sg[1]); if (!x || !visible(u, x)) return ok(404, { error: 'Không tìm thấy phiếu' });
    if (!actions(u, x).includes('sign')) return ok(409, { error: 'Phiếu không ở bước cần bạn ký. Hãy tải lại trang.' });
    const role = x.status === 'draft' ? 'submit' : 'approve', doc = docOf(x, role);
    if (sg[2]) return ok(200, { hash: crypto.createHash('sha256').update(doc).digest('base64'), role, role_name: SIGN_ROLE[role] });
    const d = await readBody(req);
    const r = await auth.tokenCheck(u, doc, d.signature, d.cert);
    if (!r.ok) return ok(400, { error: r.error });
    const now = Date.now(), cert = r.cert;
    tx(() => {
      db.prepare('INSERT INTO proposal_signs (proposal_id, role, user_id, at, doc, signature, cert, serial, subject, how) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(x.id, role, u.id, now, doc.toString('utf8'), String(d.signature), cert.raw.toString('base64'), cert.serialNumber, cert.subject.replace(/\n/g, ', '), r.how || '');
      if (r.tokenId) adb.prepare('UPDATE user_tokens SET last_used_at = ? WHERE id = ?').run(now, r.tokenId);
      setP(x.id, { status: role === 'submit' ? 'approval' : 'sent' });
      log(x.id, u.id, role === 'submit' ? 'sign_submit' : 'sign_approve', `token serial ${cert.serialNumber}`);
    });
    const np = getP(x.id);
    if (role === 'submit') tell(approversOf(np).map(a => a.id), `${u.fullName} đã ký và trình ${label(np)} — chờ bạn ký duyệt.`, np, u);
    else {
      tell(handlersOf(np.duty_id).map(h => h.id), `${nameOf(np.created_by)}${np.creator_dept_id ? ' (' + auth.deptLabel(np.creator_dept_id) + ')' : ''} gửi ${np.urgent ? 'phiếu đề nghị KHẨN' : 'phiếu đề nghị'} #${np.id} — ${np.type_name}: "${np.title}" (đã đủ 2 chữ ký số).`, np, u);
      tell([np.created_by], `${u.fullName} đã ký duyệt ${label(np)}; phiếu đã chuyển tới ${auth.deptLabel(np.handler_dept_id) || 'văn phòng'}.`, np, u);
    }
    auth.audit(u, 'proposal_sign', `${label(np)} — ${SIGN_ROLE[role]} (serial ${cert.serialNumber})`, req);
    return ok(200, view(u, np));
  }
  const pm = p.match(/^\/api\/proposals\/(\d+)\/proof$/);   // tải bằng chứng ký: nội dung đã ký + chữ ký + chứng thư (kiểm lại độc lập được)
  if (pm && m === 'GET') {
    const x = getP(+pm[1]); if (!x || !visible(u, x)) return ok(404, { error: 'Không tìm thấy phiếu' });
    const rows = db.prepare('SELECT * FROM proposal_signs WHERE proposal_id = ? ORDER BY id').all(x.id), mp = names();
    const body = JSON.stringify({ phieu: x.id, tieu_de: x.title, chu_ky: rows.map(g => ({ buoc: SIGN_ROLE[g.role], nguoi_ky: nameOf(g.user_id, mp), thoi_diem: new Date(g.at).toISOString(), serial: g.serial, chu_the: g.subject,
      noi_dung_da_ky: g.doc, chu_ky_base64: g.signature, chung_thu_base64: g.cert })) }, null, 2);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="phieu-${x.id}-chu-ky-so.json"`, 'Cache-Control': 'no-store' });
    return res.end(body), true;
  }
  const am = p.match(/^\/api\/proposals\/(\d+)\/act$/);
  if (am && m === 'POST') {
    if (!auth.canWrite(u)) return ok(403, { error: 'Tài khoản của bạn chỉ có quyền xem.' });
    const x = getP(+am[1]); if (!x || !visible(u, x)) return ok(404, { error: 'Không tìm thấy phiếu' });
    const d = await readBody(req), act = String(d.action || ''), note = clean(d.note, 2000), now = Date.now();
    if (act === 'sign') return ok(400, { error: 'Ký số đi qua /sign (cần token).' });
    if (!actions(u, x).includes(act)) return ok(409, { error: 'Không thực hiện được thao tác này với phiếu ở trạng thái hiện tại. Hãy tải lại trang.' });
    const hs = handlersOf(x.duty_id).map(h => h.id), who = u.fullName, L = `phiếu đề nghị #${x.id} "${x.title}"`;
    let set, msg, to;
    switch (act) {
      case 'cancel': set = { status: 'cancelled', closed_at: now }; msg = `${who} đã hủy ${L}.${note ? ' Lý do: ' + note : ''}`; to = x.status === 'draft' ? [] : hs; break;
      case 'assign': {
        const a = staffOf(u).find(s => s.id === +d.assignee_id); if (!a) return ok(400, { error: 'Hãy chọn người được giao (người cùng phòng với bạn).' });
        if (!note) return ok(400, { error: 'Hãy ghi nội dung giao việc (giao làm việc gì).' });
        set = { status: 'processing', assignee_id: a.id, assign_note: note, received_by: x.received_by || u.id }; to = [x.created_by, x.assignee_id !== a.id ? x.assignee_id : null];
        tell([a.id], `${who} giao bạn xử lý ${L} (${x.type_name}): ${note}`, x, u);
        msg = `${who} đã giao ${a.name} xử lý ${L}.`; log(x.id, u.id, 'assign', a.name + (note ? ' — ' + note : '')); break;
      }
      case 'process': set = { status: 'processed', processed_at: now, remind_at: now + REMIND_DAYS * DAY, close_at: null };
        msg = `${who} đã xử lý xong ${L}.${note ? ' Kết quả: ' + note : ''} Nếu đã ổn, hãy mở phiếu và bấm Hoàn thành.`; to = [x.created_by, x.assignee_id, ...hs]; break;
      case 'reject': if (!note) return ok(400, { error: 'Hãy ghi lý do từ chối' });
        set = { status: 'rejected', closed_at: now }; msg = `${who} đã từ chối ${L}. Lý do: ${note}`; to = [x.created_by, x.assignee_id]; break;
      case 'complete': set = { status: 'done', closed_at: now, remind_at: null, close_at: null }; msg = `${who} đã xác nhận Hoàn thành ${L}.`; to = [...hs, x.assignee_id]; break;
      case 'more': if (!note) return ok(400, { error: 'Hãy ghi nội dung cần bổ sung' });
        set = { status: x.assignee_id ? 'processing' : 'received', processed_at: null, remind_at: null, close_at: null };
        msg = `${who} đề nghị bổ sung ${L}: ${note}`; to = [...hs, x.assignee_id]; break;
      case 'notyet': set = { remind_at: now + SNOOZE_DAYS * DAY, close_at: null }; msg = null; break;
    }
    tx(() => { setP(x.id, set); if (act !== 'assign') log(x.id, u.id, act, note); });
    if (msg) tell(to, msg, getP(x.id), u);
    auth.audit(u, 'proposal_' + act, label(x) + (note ? ' — ' + note.slice(0, 100) : ''), req);
    return ok(200, view(u, getP(x.id)));
  }
  if (p === '/api/proposals/meta' && m === 'GET') // loại phiếu tạo được (kèm người nhận), có phải người nhận phiếu không
    return ok(200, { types: types(false, u).map(typeView).map(t => ({ id: t.id, name: t.name, form: t.form, handlers: t.handlers, handler_dept: t.handler_dept })),
      handler: types(true, u).some(t => handlersOf(t.duty_id).some(h => h.id === u.id)), sign: signOn(org.mine(u)), admin, typeAdmin: admin || u.role === 'admin' });
  return ok(404, { error: 'Không có API này' });
}

/** Phiếu người u xem được (tìm kiếm toàn cục dùng) */
const visibleList = u => db.prepare(`SELECT * FROM proposals WHERE 1 = 1${org.only(u)} ORDER BY id DESC`).all().filter(x => visible(u, x));
module.exports = { handle, tick, ST, FORMS, visibleList };
