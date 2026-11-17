// server/meetings.js — Lịch họp (/api/meetings/*, /api/meeting-rooms): đăng ký cuộc họp / hội nghị, đặt phòng họp của Tổ chức (không cần duyệt).
// Địa điểm: phòng họp trong danh mục (admin quản lý, kiểm tra TRÙNG PHÒNG theo khung giờ) | Trực tuyến | Địa điểm khác (gõ tay).
// Mọi người xem được lịch. Họp riêng tư: người ngoài chỉ thấy "Họp riêng tư" + giờ + địa điểm (biết phòng bận); nội dung, chủ trì, thành phần
// chỉ người đăng ký, chủ trì, người được mời và admin xem. Sửa / dời / hủy: người đăng ký, chủ trì, admin.
// Thông báo 🔔: mời họp, đổi giờ / địa điểm, hủy họp (kèm người xử lý phiếu đề nghị chuẩn bị họp còn mở). Nhắc họp trong bản nhắc việc sáng (reminders.js).
// Phiếu đề nghị loại hội nghị gắn được với cuộc họp (proposals.meeting_id) — xem proposals.js.
const { db, tx } = require('./db'), auth = require('./auth'), chat = require('./chat'), attachments = require('./attachments'), org = require('./org'), { adb } = auth;

db.exec(`CREATE TABLE IF NOT EXISTS meeting_rooms (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE,
  capacity   INTEGER NOT NULL DEFAULT 0,       -- 0 = không rõ
  sort_order INTEGER NOT NULL DEFAULT 0,
  active     INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS meetings (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL DEFAULT '',        -- họp riêng tư: có thể để trống
  private       INTEGER NOT NULL DEFAULT 0,
  chair_id      INTEGER,                         -- người chủ trì (tài khoản)
  location_kind TEXT NOT NULL DEFAULT 'room',    -- room | online | other
  room_id       INTEGER,
  location_text TEXT NOT NULL DEFAULT '',        -- địa điểm khác
  day           TEXT NOT NULL,                   -- YYYY-MM-DD
  start         TEXT NOT NULL,                   -- HH:MM
  end           TEXT NOT NULL,
  guests        TEXT NOT NULL DEFAULT '',        -- khách mời ngoài hệ thống
  people        INTEGER NOT NULL DEFAULT 0,      -- số người dự kiến
  content       TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'active',  -- active | cancelled
  cancel_note   TEXT NOT NULL DEFAULT '',
  created_by    INTEGER NOT NULL,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_meetings_day ON meetings(day);
CREATE TABLE IF NOT EXISTS meeting_people (
  meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL,
  PRIMARY KEY (meeting_id, user_id)
);`);
// Lần 267: mỗi cuộc họp thuộc LỊCH CỦA MỘT NÚT (calendar_node_id) + bảng cấp quyền tạo lịch cho nút trên (chỉ quản trị viên cấp)
if (!db.prepare('PRAGMA table_info(meetings)').all().some(c => c.name === 'calendar_node_id')) db.exec('ALTER TABLE meetings ADD COLUMN calendar_node_id INTEGER');
db.exec('CREATE INDEX IF NOT EXISTS idx_meetings_cal ON meetings(calendar_node_id)');
adb.exec('CREATE TABLE IF NOT EXISTS calendar_grants (user_id INTEGER NOT NULL, node_id INTEGER NOT NULL, granted_by INTEGER, granted_at INTEGER, PRIMARY KEY (user_id, node_id))');
/** Lịch mặc định của một người (hàng users / người dùng): từ cấp 3 trở xuống → nút NGAY TRÊN nút của họ; cấp 2 trở lên → chính nút của họ */
const calOfUser = u => { const n = auth.homeNode(u); return n ? (n.level >= 3 && n.parent_id ? n.parent_id : n.id) : null; };
{ // cuộc họp cũ (chưa có lịch): theo người đăng ký
  const rows = db.prepare('SELECT id, created_by, org_id FROM meetings WHERE calendar_node_id IS NULL').all();
  if (rows.length) { const up = db.prepare('UPDATE meetings SET calendar_node_id = ? WHERE id = ?'); tx(() => rows.forEach(r => { const cu = adb.prepare('SELECT * FROM users WHERE id = ?').get(r.created_by); up.run((cu && cu.role !== 'root' ? calOfUser(cu) : null) ?? r.org_id, r.id); })); }
}
if (!db.prepare('SELECT COUNT(*) AS c FROM meeting_rooms').get().c) { // các phòng họp hiện có của Tổ chức
  const ins = db.prepare('INSERT INTO meeting_rooms (name, capacity, sort_order) VALUES (?, 0, ?)');
  ['Hội trường tầng 3', 'Phòng họp tầng 2', 'Phòng họp tầng 3'].forEach((n, i) => ins.run(n, i + 1));
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/, TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const fail = (msg, code = 400) => Object.assign(new Error(msg), { expose: true, code });
const clean = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const names = () => new Map(adb.prepare('SELECT id, full_name, username FROM users').all().map(x => [x.id, x.full_name || x.username]));
const grantsOf = uid => adb.prepare('SELECT node_id FROM calendar_grants WHERE user_id = ?').all(uid).map(r => r.node_id);
/** Phòng họp thuộc tổ chức (cấp 2) tổ tiên của người dùng; phòng gắn nút cấp 1 chỉ cho người được quyền tạo lịch cấp 1 đó (root / lãnh đạo cấp 1: theo tổ chức đang xem) */
const roomOrgIds = u => { if (u.role === 'root' || auth.isProvLead(u)) return null; const anc = auth.ancestorsOf((auth.homeNode(u) || {}).id), g = new Set(grantsOf(u.id)); return anc.filter(n => (n.level >= 2) || g.has(n.id)).map(n => n.id); };
const roomSql = u => { const ids = roomOrgIds(u); return ids == null ? (u ? org.only(u) : '') : ` AND org_id IN (${ids.map(Number).join(',') || 0})`; };
const rooms = (all, u) => db.prepare(`SELECT * FROM meeting_rooms WHERE 1 = 1${all ? '' : ' AND active = 1'}${u ? roomSql(u) : ''} ORDER BY sort_order, id`).all();   // Lần 139: phòng họp riêng từng tổ chức
const roomName = id => (db.prepare('SELECT name FROM meeting_rooms WHERE id = ?').get(id) || {}).name || '(phòng đã xóa)';
const placeOf = m => m.location_kind === 'room' ? roomName(m.room_id) : m.location_kind === 'online' ? 'Trực tuyến' : m.location_text;
const peopleOf = id => db.prepare('SELECT user_id FROM meeting_people WHERE meeting_id = ?').all(id).map(r => r.user_id);
const getM = id => db.prepare('SELECT * FROM meetings WHERE id = ?').get(id);
const dmy = s => s.split('-').reverse().join('/');
const when = m => `${m.start}–${m.end} ngày ${dmy(m.day)}`;
const label = m => m.private && !m.title ? `cuộc họp riêng tư ${when(m)}` : `cuộc họp "${m.title}"`;

/** Người trong cuộc: người đăng ký, chủ trì, người được mời */
// chủ trì họp = lãnh đạo (cũ: CHAIR_ROLES); kiểm bằng auth.sqlUnitLead / sqlDeptLead // được chủ trì họp: lãnh đạo tổ chức, lãnh đạo phòng / đơn vị, lãnh đạo phòng sự nghiệp
const insiders = m => [...new Set([m.created_by, m.chair_id, ...peopleOf(m.id)].filter(Boolean))];
/** Nút có lịch mà người dùng xem được: tổ tiên-hoặc-chính nút của mình; lãnh đạo / quản trị viên thêm cây con của nút mình. Root / lãnh đạo cấp 1: theo tổ chức đang xem (org) */
const calNodes = u => { const n = auth.homeNode(u); if (!n) return new Set(); const s = new Set(auth.ancestorIdsOf(u)); if (auth.isUnitLead(u) || auth.isDeptLeadRole(u) || u.role === 'admin') auth.deptSubtree(n.id).forEach(i => s.add(i)); return s; };
const calOf = m => m.calendar_node_id ?? m.org_id;
const sees = (u, m) => (u.role === 'root' || auth.isProvLead(u)) ? org.ok(u, m) : calNodes(u).has(calOf(m));
/** Đoạn SQL lọc cuộc họp xem được (thay org.only) */
const visibleSql = u => (u.role === 'root' || auth.isProvLead(u)) ? org.only(u) : ` AND COALESCE(calendar_node_id, org_id) IN (${[...calNodes(u)].map(Number).join(',') || 0})`;
const canFull = (u, m) => sees(u, m) && (u.role === 'root' || !m.private || insiders(m).includes(u.id)); // xem đầy đủ (Lần 139: chỉ cuộc họp của tổ chức mình)
const canEdit = (u, m) => sees(u, m) && (u.role === 'root' || m.created_by === u.id || m.chair_id === u.id);
const getMu = (u, id) => { const x = getM(id); return x && sees(u, x) ? x : null; };   // cuộc họp theo id, KHÔNG trả cuộc họp của tổ chức khác

/** Phiếu đề nghị gắn với cuộc họp (bảng proposals có thể chưa có cột meeting_id ở lần chạy đầu) */
const hasPropCol = () => db.prepare('PRAGMA table_info(proposals)').all().some(c => c.name === 'meeting_id');
const propsOf = id => hasPropCol() ? db.prepare("SELECT id, status, type_name, title, duty_id, assignee_id FROM proposals WHERE meeting_id = ? AND status NOT IN ('draft', 'approval') AND (flow = 0 OR EXISTS (SELECT 1 FROM proposal_signs s WHERE s.proposal_id = proposals.id AND s.role = 'approve')) ORDER BY id").all(id) : [];

/** Một cuộc họp gửi cho web (riêng tư mà không phải người trong cuộc: che chi tiết) */
function view(u, m, mp = names(), full = canFull(u, m)) {
  const base = { id: m.id, private: !!m.private, day: m.day, start: m.start, end: m.end, location_kind: m.location_kind, room_id: m.room_id, place: placeOf(m),
    status: m.status, cancel_note: m.cancel_note, full, calendar_node_id: calOf(m), calendar_name: (adb.prepare('SELECT name FROM departments WHERE id = ?').get(calOf(m)) || {}).name || '' };
  if (!full) return { ...base, title: 'Họp riêng tư' };
  const ppl = peopleOf(m.id);
  return { ...base, title: m.title || 'Họp riêng tư', raw_title: m.title, chair_id: m.chair_id, chair_name: mp.get(m.chair_id) || '', location_text: m.location_text,
    people_ids: ppl, people_names: ppl.map(id => mp.get(id) || '(Không rõ)'), guests: m.guests, people: m.people, content: m.content,
    created_by: m.created_by, created_by_name: mp.get(m.created_by) || '', created_at: m.created_at, updated_at: m.updated_at,
    mine: insiders(m).includes(u.id), editable: canEdit(u, m) && m.status === 'active' };
}

/** Kiểm tra, chuẩn hóa dữ liệu gửi lên; cur = cuộc họp đang sửa. Trả về { v, people } */
function cleanMeeting(d, cur, u) {
  const v = {}, g = k => (k in d ? d[k] : cur ? cur[k] : undefined);
  v.private = g('private') ? 1 : 0;
  v.title = clean(g('title'), 300); if (!v.title && !v.private) throw fail('Hãy ghi tên cuộc họp (họp riêng tư thì để trống được).');
  v.day = clean(g('day'), 10); if (!DAY_RE.test(v.day) || isNaN(Date.parse(v.day))) throw fail('Ngày họp không hợp lệ');
  v.start = clean(g('start'), 5); v.end = clean(g('end'), 5);
  if (!TIME_RE.test(v.start) || !TIME_RE.test(v.end)) throw fail('Giờ họp không hợp lệ');
  if (v.end <= v.start) throw fail('Giờ kết thúc phải sau giờ bắt đầu');
  v.chair_id = +g('chair_id') || null;
  // Lần 89: chủ trì chỉ là lãnh đạo tổ chức / lãnh đạo phòng, đơn vị (CHAIR_ROLES); cuộc họp cũ giữ nguyên người chủ trì cũ thì vẫn sửa được
  if (!v.chair_id || !(cur && cur.chair_id === v.chair_id ? adb.prepare(`SELECT 1 FROM users WHERE id = ? AND active = 1 AND role <> 'root' AND fin_only = 0${org.only(u)}`)
    : adb.prepare(`SELECT 1 FROM users WHERE id = ? AND active = 1 AND (${auth.sqlUnitLead()} OR ${auth.sqlDeptLead()})${org.only(u)}`)).get(v.chair_id))
    throw fail('Hãy chọn người chủ trì (lãnh đạo tổ chức hoặc lãnh đạo phòng / đơn vị)');
  v.location_kind = g('location_kind') || 'room';
  if (!['room', 'online', 'other'].includes(v.location_kind)) throw fail('Địa điểm không hợp lệ');
  v.room_id = v.location_kind === 'room' ? +g('room_id') || null : null;
  v.location_text = v.location_kind === 'other' ? clean(g('location_text'), 200) : '';
  if (v.location_kind === 'room' && !(v.room_id && db.prepare(`SELECT 1 FROM meeting_rooms WHERE id = ? AND active = 1${roomSql(u)}`).get(v.room_id))
    && !(cur && cur.room_id === v.room_id)) throw fail('Hãy chọn phòng họp');
  if (v.location_kind === 'other' && !v.location_text) throw fail('Hãy ghi địa điểm');
  v.guests = clean(g('guests'), 2000); v.content = clean(g('content'), 5000);
  v.people = Math.max(0, Math.min(5000, Math.round(+g('people') || 0)));
  const people = 'people_ids' in d ? [...new Set((Array.isArray(d.people_ids) ? d.people_ids : []).map(Number).filter(Number.isInteger))]
    .filter(id => adb.prepare(`SELECT 1 FROM users WHERE id = ? AND active = 1 AND role <> 'root' AND fin_only = 0${org.only(u)}`).get(id)) : null; // bỏ tài khoản quản trị hệ thống (quản trị viên phòng là cán bộ: vẫn dự họp)
  // trùng phòng: cùng phòng, cùng ngày, khung giờ giao nhau (cuộc họp chưa hủy)
  if (v.location_kind === 'room') {
    const c = db.prepare("SELECT * FROM meetings WHERE status = 'active' AND location_kind = 'room' AND room_id = ? AND day = ? AND start < ? AND ? < end AND id <> ?")
      .get(v.room_id, v.day, v.end, v.start, cur ? cur.id : 0);
    if (c) throw fail(`${roomName(v.room_id)} đã có ${c.private ? 'cuộc họp riêng tư' : `cuộc họp "${c.title}"`} từ ${c.start} đến ${c.end} ngày ${dmy(c.day)}. Hãy chọn giờ hoặc phòng khác.`, 409);
  }
  return { v, people };
}

/** Báo cho người trong cuộc (trừ người thao tác) và người đang xử lý phiếu đề nghị chuẩn bị họp còn mở */
function tell(m, u, text, extra = []) {
  const props = propsOf(m.id).filter(p => ['sent', 'received', 'processing'].includes(p.status)), ids = new Set([...insiders(m), ...extra]);
  for (const p of props) {
    if (p.assignee_id && p.status === 'processing') ids.add(p.assignee_id);
    else adb.prepare(`SELECT u.id FROM users u JOIN user_duties ud ON ud.user_id = u.id LEFT JOIN departments dp ON dp.id = u.department_id WHERE ud.duty_id = ? AND u.active = 1 AND (${auth.sqlDeptLead('u.')} OR (u.role = 'admin' AND dp.level = 3))`)
      .all(p.duty_id).forEach(x => ids.add(x.id));
  }
  const pnote = props.length ? ` (liên quan phiếu đề nghị ${props.map(p => '#' + p.id).join(', ')})` : '';
  ids.forEach(id => { if (id !== u.id) chat.notify(id, text + pnote, 'meeting', m.id); });
}

attachments.register('meeting', {
  canView: (u, id) => { const m = getM(id); return !!m && canFull(u, m); },
  canEdit: (u, id) => { const m = getM(id); return !!m && m.status === 'active' && auth.canWrite(u) && (canEdit(u, m) || insiders(m).includes(u.id)); },
  label: id => { const m = getM(id); return m ? label(m) : `cuộc họp #${id}`; }
});

/** Cuộc họp hôm nay của một người (cho bản nhắc việc sáng): Map(userId → [text]) */
function todayFor(day) {
  const out = new Map();
  for (const m of db.prepare("SELECT * FROM meetings WHERE status = 'active' AND day = ? ORDER BY start").all(day))
    insiders(m).forEach(id => (out.get(id) || out.set(id, []).get(id)).push(`${m.start}–${m.end} ${m.title || 'Họp riêng tư'} (${placeOf(m)})`));
  return out;
}

/** Lịch người dùng được tạo cuộc họp lên: lịch mặc định (nút ngay trên) + các nút tổ tiên được quản trị viên cấp quyền. [{ id, name, level, default }] */
function calendarChoices(u) {
  if (u.role === 'root') { const o = org.mine(u), n = o && adb.prepare('SELECT id, name, level FROM departments WHERE id = ?').get(o); return n ? [{ ...n, default: true }] : []; }
  const def = calOfUser(u), anc = auth.ancestorsOf((auth.homeNode(u) || {}).id), g = new Set(grantsOf(u.id));
  return anc.filter(n => n.id === def || (g.has(n.id) && n.id !== (auth.homeNode(u) || {}).id)).sort((a, b) => b.level - a.level).map(n => ({ id: n.id, name: n.name, level: n.level, default: n.id === def }));
}
/** Quản trị viên cấp quyền "tạo lịch cho nút trên" (Lần 267): chỉ QUẢN TRỊ VIÊN (lãnh đạo không có quyền quản trị) của nút có lịch (hoặc nút cha của nó); cho từng người + từng nút tổ tiên của người đó */
function grantInfo(me, target) {
  const tn = auth.homeNode(target), anc = tn ? auth.ancestorsOf(tn.id).filter(n => n.id !== tn.id && n.id !== calOfUser(target)) : [];
  const mn = me.role === 'root' ? null : auth.homeNode(me), sub = mn ? new Set(auth.deptSubtree(mn.id)) : null, have = new Set(grantsOf(target.id));
  return anc.map(n => ({ id: n.id, name: n.name, level: n.level, granted: have.has(n.id), canGrant: me.role === 'root' || !!(sub && sub.has(n.id)) }));
}
async function handle(req, res, p, u, { readBody, send, readRaw }) {
  if (!p.startsWith('/api/meetings') && !p.startsWith('/api/meeting-rooms')) return false;
  const m = req.method, ok = (c, o) => (send(res, c, o), true), admin = u.role === 'root' || auth.isSoAdmin(u);   // Lần 159: quản trị viên tổ chức quản lý phòng họp của tổ chức mình (org.ok trong từng thao tác)

  // ===== Phòng họp (admin) =====
  if (p === '/api/meeting-rooms' && m === 'GET') return ok(200, rooms(admin, u));
  const rm = p.match(/^\/api\/meeting-rooms(?:\/(\d+))?$/);
  if (rm && ['POST', 'PATCH', 'DELETE'].includes(m)) {
    if (!admin) return ok(403, { error: 'Chỉ quản trị viên quản lý phòng họp.' });
    const id = rm[1] && +rm[1], cur = id && db.prepare('SELECT * FROM meeting_rooms WHERE id = ?').get(id);
    if (id && (!cur || !org.ok(u, cur))) return ok(404, { error: 'Không tìm thấy phòng họp' });
    if (m === 'DELETE') { // đã có cuộc họp thì chỉ ẩn
      if (db.prepare('SELECT 1 FROM meetings WHERE room_id = ?').get(id)) db.prepare('UPDATE meeting_rooms SET active = 0 WHERE id = ?').run(id);
      else db.prepare('DELETE FROM meeting_rooms WHERE id = ?').run(id);
      auth.audit(u, 'meeting_room', `Xóa / ẩn phòng họp ${cur.name}`, req); return ok(200, { deleted: id });
    }
    const d = await readBody(req), v = {};
    if ('name' in d || !id) { v.name = clean(d.name, 100); if (!v.name) return ok(400, { error: 'Tên phòng họp không được để trống' }); }
    if ('capacity' in d) v.capacity = Math.max(0, Math.round(+d.capacity || 0));
    if ('active' in d) v.active = d.active ? 1 : 0;
    if (v.name && db.prepare('SELECT 1 FROM meeting_rooms WHERE lower(name) = lower(?) AND id <> ? AND org_id IS ?').get(v.name, id || 0, cur ? cur.org_id : org.mine(u))) return ok(400, { error: 'Đã có phòng họp tên này' });
    if (!id) { v.sort_order = (db.prepare('SELECT MAX(sort_order) AS m FROM meeting_rooms').get().m || 0) + 1; v.org_id = org.mine(u); }
    const nid = id ? (db.prepare(`UPDATE meeting_rooms SET ${Object.keys(v).map(k => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...v, id }), id)
      : db.prepare(`INSERT INTO meeting_rooms (${Object.keys(v).join(',')}) VALUES (${Object.keys(v).map(k => '@' + k).join(',')})`).run(v).lastInsertRowid;
    auth.audit(u, 'meeting_room', `${id ? 'Sửa' : 'Thêm'} phòng họp ${v.name || cur.name}`, req);
    return ok(id ? 200 : 201, db.prepare('SELECT * FROM meeting_rooms WHERE id = ?').get(nid));
  }

  // ===== Cấp quyền tạo lịch cho nút trên (chỉ quản trị viên) =====
  const gm = p.match(/^\/api\/meetings\/grants\/(\d+)$/);
  if (gm && ['GET', 'PUT'].includes(m)) {
    if (u.role !== 'root' && u.role !== 'admin') return ok(403, { error: 'Chỉ quản trị viên cấp quyền tạo lịch họp cho nút cấp trên.' });
    const t = adb.prepare('SELECT * FROM users WHERE id = ?').get(+gm[1]);
    if (!t || t.role === 'root' || !t.active || (u.role !== 'root' && !(auth.homeNode(u) && auth.deptSubtree(auth.homeNode(u).id).includes((auth.homeNode(t) || {}).id)))) return ok(404, { error: 'Không tìm thấy tài khoản trong phạm vi của bạn.' });
    const info = grantInfo(u, t);
    if (m === 'GET') return ok(200, { options: info });
    const d = await readBody(req), want = new Set((Array.isArray(d.nodes) ? d.nodes : []).map(Number)); let n = 0;
    for (const o of info) { if (!o.canGrant || o.granted === want.has(o.id)) continue; n++; if (want.has(o.id)) adb.prepare('INSERT OR REPLACE INTO calendar_grants (user_id, node_id, granted_by, granted_at) VALUES (?, ?, ?, ?)').run(t.id, o.id, u.id, Date.now()); else adb.prepare('DELETE FROM calendar_grants WHERE user_id = ? AND node_id = ?').run(t.id, o.id); }
    if (n) auth.audit(u, 'calendar_grant', t.username + ': quyền tạo lịch cho nút trên (' + ([...want].join(',') || 'không') + ')', req);
    return ok(200, { options: grantInfo(u, t) });
  }
  // ===== Cuộc họp =====
  if (p === '/api/meetings/meta' && m === 'GET') { // phòng họp, danh sách người (chủ trì, thành phần) theo phòng
    const deps = new Map(auth.deptTree(u).map((d, i) => [d.id, { ...d, order: i }])), RANK = { unit_lead: 0, dept_lead: 1, sub_lead: 2, specialist: 3, admin: 4 };
    const users = adb.prepare(`SELECT id, full_name, username, role, department_id, org_id, branch_id FROM users WHERE active = 1 AND role <> 'root' AND fin_only = 0${org.only(u)}`).all() // quản trị hệ thống không chủ trì / dự họp
      .map(x => ({ id: x.id, name: x.full_name || x.username, role: x.role, department_id: x.department_id || null, nodes: (n => n ? auth.ancestorsOf(n.id).map(y => y.id) : [])(auth.homeNode(x)),   // nodes: nút của người này và các nút tổ tiên → form lọc theo lịch đang chọn
        dept: x.department_id ? (deps.get(x.department_id) || {}).label || '' : 'Lãnh đạo tổ chức',
        order: x.department_id ? ((deps.get(x.department_id) || {}).order ?? 999) : -1 }))
      .sort((a, b) => a.order - b.order || (RANK[a.role] ?? 5) - (RANK[b.role] ?? 5) || a.name.localeCompare(b.name, 'vi'));
    return ok(200, { rooms: rooms(false, u), users, admin, me: u.id, calendars: calendarChoices(u) });
  }
  if (p === '/api/meetings' && m === 'GET') { // ?from=&to= (YYYY-MM-DD, gồm cả hai đầu)
    const q = new URL(req.url, 'http://x').searchParams, from = DAY_RE.test(q.get('from') || '') ? q.get('from') : '0000', to = DAY_RE.test(q.get('to') || '') ? q.get('to') : '9999';
    const mp = names();
    return ok(200, db.prepare(`SELECT * FROM meetings WHERE day >= ? AND day <= ?${visibleSql(u)} ORDER BY day, start`).all(from, to).map(x => view(u, x, mp)));
  }
  if (p === '/api/meetings' && m === 'POST') {
    if (!auth.canWrite(u)) return ok(403, { error: 'Tài khoản của bạn chỉ có quyền xem.' });
    const d = await readBody(req), { v, people } = cleanMeeting(d, null, u), now = Date.now(), cals = calendarChoices(u), cal = cals.find(c => c.id === +d.calendar_node_id) || cals.find(c => c.default) || cals[0];
    if (+d.calendar_node_id && !cals.some(c => c.id === +d.calendar_node_id)) return ok(403, { error: 'Bạn chưa được cấp quyền tạo lịch họp cho nút này.' });
    if (!cal) return ok(400, { error: 'Không xác định được lịch họp cho tài khoản này.' });
    let id; tx(() => {
      id = db.prepare(`INSERT INTO meetings (${Object.keys(v).join(',')}, created_by, created_at, updated_at, org_id, calendar_node_id) VALUES (${Object.keys(v).map(k => '@' + k).join(',')}, @created_by, @now, @now, @org_id, @cal)`)
        .run({ ...v, created_by: u.id, now, org_id: org.mine(u), cal: cal.id }).lastInsertRowid;
      (people || []).forEach(x => db.prepare('INSERT INTO meeting_people (meeting_id, user_id) VALUES (?, ?)').run(id, x));
    });
    const x = getM(id);
    insiders(x).filter(i => i !== u.id).forEach(i => chat.notify(i, `${u.fullName} mời bạn ${i === x.chair_id ? 'chủ trì ' : 'dự '}${label(x)} lúc ${when(x)} tại ${placeOf(x)}.`, 'meeting', id));
    auth.audit(u, 'meeting_create', `${label(x)} ${when(x)} — ${placeOf(x)}`, req);
    return ok(201, view(u, x));
  }
  const fm = p.match(/^\/api\/meetings\/(\d+)\/files$/);
  if (fm && m === 'POST') return ok(201, await attachments.upload(req, u, 'meeting', +fm[1], readRaw));
  const cm = p.match(/^\/api\/meetings\/(\d+)\/cancel$/);
  if (cm && m === 'POST') {
    const x = getMu(u, +cm[1]); if (!x || !canFull(u, x)) return ok(404, { error: 'Không tìm thấy cuộc họp' });
    if (!canEdit(u, x) || x.status !== 'active') return ok(403, { error: 'Chỉ người đăng ký, người chủ trì (hoặc quản trị viên) hủy được cuộc họp đang có.' });
    const note = clean((await readBody(req)).note, 500);
    db.prepare("UPDATE meetings SET status = 'cancelled', cancel_note = ?, updated_at = ? WHERE id = ?").run(note, Date.now(), x.id);
    tell(x, u, `${u.fullName} đã HỦY ${label(x)} lúc ${when(x)} tại ${placeOf(x)}.${note ? ' Lý do: ' + note : ''}`);
    auth.audit(u, 'meeting_cancel', `${label(x)} ${when(x)}${note ? ' — ' + note : ''}`, req);
    return ok(200, view(u, getM(x.id)));
  }
  const im = p.match(/^\/api\/meetings\/(\d+)$/);
  if (im && m === 'GET') {
    const x = getMu(u, +im[1]); if (!x) return ok(404, { error: 'Không tìm thấy cuộc họp' });
    const full = canFull(u, x), ST = { sent: 'Đã gửi', received: 'Đã tiếp nhận', processing: 'Đang xử lý', processed: 'Đã xử lý', done: 'Hoàn thành', rejected: 'Từ chối', cancelled: 'Đã hủy' };
    return ok(200, { ...view(u, x, names(), full), ...(full ? { files: attachments.listFor('meeting', [x.id]).get(x.id) || [],
      proposals: propsOf(x.id).map(q => ({ id: q.id, status: q.status, status_name: ST[q.status] || q.status, type_name: q.type_name, title: q.title })) } : {}) });
  }
  if (im && m === 'PATCH') {
    const x = getMu(u, +im[1]); if (!x || !canFull(u, x)) return ok(404, { error: 'Không tìm thấy cuộc họp' });
    if (!auth.canWrite(u) || !canEdit(u, x) || x.status !== 'active') return ok(403, { error: 'Chỉ người đăng ký, người chủ trì (hoặc quản trị viên) sửa được cuộc họp đang có.' });
    const d = await readBody(req), { v, people } = cleanMeeting(d, x, u), before = peopleOf(x.id);
    tx(() => {
      db.prepare(`UPDATE meetings SET ${Object.keys(v).map(k => `${k} = @${k}`).join(', ')}, updated_at = @now WHERE id = @id`).run({ ...v, now: Date.now(), id: x.id });
      if (people) { db.prepare('DELETE FROM meeting_people WHERE meeting_id = ?').run(x.id); people.forEach(i => db.prepare('INSERT INTO meeting_people (meeting_id, user_id) VALUES (?, ?)').run(x.id, i)); }
    });
    const y = getM(x.id), moved = x.day !== y.day || x.start !== y.start || x.end !== y.end, placed = placeOf(x) !== placeOf(y);
    const added = (people || before).filter(i => !before.includes(i)), removed = people ? before.filter(i => !people.includes(i)) : [];
    if (moved || placed) tell(y, u, `${u.fullName} đã đổi ${label(y)}: ${moved ? `thời gian ${when(x)} → ${when(y)}` : ''}${moved && placed ? '; ' : ''}${placed ? `địa điểm ${placeOf(x)} → ${placeOf(y)}` : ''}.`);
    added.filter(i => i !== u.id).forEach(i => chat.notify(i, `${u.fullName} mời bạn dự ${label(y)} lúc ${when(y)} tại ${placeOf(y)}.`, 'meeting', y.id));
    removed.filter(i => i !== u.id).forEach(i => chat.notify(i, `${u.fullName} đã bỏ bạn khỏi thành phần ${label(y)} lúc ${when(y)}.`, 'meeting', y.id));
    if (x.chair_id !== y.chair_id && y.chair_id !== u.id && !added.includes(y.chair_id)) chat.notify(y.chair_id, `${u.fullName} mời bạn chủ trì ${label(y)} lúc ${when(y)} tại ${placeOf(y)}.`, 'meeting', y.id);
    auth.audit(u, 'meeting_edit', `${label(y)} ${when(y)} — ${placeOf(y)}`, req);
    return ok(200, view(u, y));
  }
  return ok(404, { error: 'Không có API này' });
}

module.exports = { handle, getM, canFull, view, placeOf, todayFor, names, sees, visibleSql, calOfUser };
