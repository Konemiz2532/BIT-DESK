// server/requests.js — xin quyền XEM tạm thời một lĩnh vực mình không phụ trách (/api/duty-requests/*). Quyền chỉ xem, không sửa;
// mật khẩu thiết bị (CTS) vẫn cần admin_key. Thời hạn theo cfg.REQUEST_HOURS, tính từ lúc được duyệt.
// Lãnh đạo phòng ở đây = dept_lead hoặc sub_lead (lãnh đạo phòng sự nghiệp).
// Chuyên viên: xin lĩnh vực thuộc phòng mình hoặc lĩnh vực chung của Sở → lãnh đạo phòng duyệt.
// Lãnh đạo phòng (đã tự xem được lĩnh vực của phòng): xin lĩnh vực phòng khác hoặc lĩnh vực chung → lãnh đạo Sở (lãnh đạo đơn vị) duyệt.
// Cấp đó không có ai → lên cấp trên (lãnh đạo đơn vị → quản trị viên). Yêu cầu được gửi vào kênh "Yêu cầu cần phê duyệt" của người duyệt (chat.js).
const auth = require('./auth'), cfg = require('./config-server'), chat = require('./chat'), org = require('./org'), { adb } = auth;

const userRow = id => adb.prepare('SELECT id, username, full_name, role, department_id, org_id, active FROM users WHERE id = ?').get(id);
const activeBy = (where, ...a) => adb.prepare(`SELECT id, full_name, username, role FROM users WHERE active = 1 AND ${where} ORDER BY full_name`).all(...a);
/** Người duyệt yêu cầu của tài khoản r (dòng users) */
function approversFor(r) {
  // Lãnh đạo phòng mình → (phòng thuộc đơn vị trực thuộc) lãnh đạo đơn vị đó → lãnh đạo Sở → quản trị viên
  const parent = auth.deptParentId(r.department_id);
  const LEADS = "role IN ('dept_lead', 'sub_lead')";
  if (!auth.DEPT_LEADS.includes(r.role) && r.department_id) { const x = activeBy(`${LEADS} AND department_id = ? AND id <> ?`, r.department_id, r.id); if (x.length) return x; }
  if (parent) { const x = activeBy(`${LEADS} AND department_id = ? AND id <> ?`, parent, r.id); if (x.length) return x; }
  const x = activeBy("role = 'unit_lead' AND id <> ? AND org_id IS ?", r.id, r.org_id ?? org.defaultOrgId());   // Lần 139: lãnh đạo Sở của CHÍNH sở người xin
  return x.length ? x : activeBy("role = 'root' AND id <> ?", r.id);
}
// root: mọi yêu cầu; quản trị viên phòng: yêu cầu của người trong phòng / đơn vị mình
const canDecide = (u, r) => { const q = userRow(r.user_id); return !!q && u.id !== q.id && (u.role === 'root' || (u.role === 'admin' && auth.inScope(u, q.department_id) && (q.department_id != null || q.org_id === (u.org_id ?? u.orgId))) || approversFor(q).some(a => a.id === u.id)); };
/** pending | active | expired | rejected | cancelled | revoked */
const stateOf = (r, now = Date.now()) => r.status === 'approved' ? (r.expires_at > now ? 'active' : 'expired') : r.status;
const dutyInfo = id => adb.prepare('SELECT d.id, d.code, d.name, d.department_id, p.name AS dept FROM duties d LEFT JOIN departments p ON p.id = d.department_id WHERE d.id = ?').get(id);
const hoursText = h => h % 24 ? `${h} giờ` : `${h / 24} ngày`;
const timeText = t => new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });

/** Lĩnh vực tài khoản này xin được (chưa phụ trách, chưa tự xem được do là lãnh đạo) */
function requestable(u) {
  if (u.role === 'root' || u.role === 'admin' || u.role === 'unit_lead') return []; // quản trị viên phòng: đã phụ trách mọi lĩnh vực của phòng
  const skip = new Set([...u.duties, ...u.viewDuties.filter(d => d.via === 'lead')].map(d => d.id));
  // chuyên viên: lĩnh vực của phòng mình + của đơn vị cha (phòng thuộc Trung tâm / Chi cục); lãnh đạo: lĩnh vực ngoài phạm vi mình đã tự xem được
  const sub = auth.deptSubtree(u.departmentId), own = [u.departmentId, auth.deptParentId(u.departmentId)].filter(Boolean);
  return adb.prepare('SELECT d.id, d.code, d.name, d.department_id, p.name AS dept FROM duties d LEFT JOIN departments p ON p.id = d.department_id WHERE d.org_id IS ? ORDER BY d.code').all(org.of(u))
    .filter(d => !skip.has(d.id) && (d.department_id == null || (auth.isDeptLead(u) ? !sub.includes(d.department_id) : own.includes(d.department_id))));
}

/** Thẻ yêu cầu để hiện (trang tài khoản, thẻ trong tin nhắn). u = người đang xem */
function view(r, u) {
  const q = userRow(r.user_id) || {}, d = dutyInfo(r.duty_id) || {}, st = stateOf(r), dec = !!u && canDecide(u, r);
  const dep = q.department_id ? adb.prepare('SELECT name, short_name FROM departments WHERE id = ?').get(q.department_id) : null;
  return { id: r.id, state: st, userId: r.user_id, userName: q.full_name || q.username || '', userDept: dep ? dep.short_name || dep.name : '',
    dutyCode: d.code || '', dutyName: d.name || '', dutyDept: d.dept || (auth.defaultOrg() || {}).name || 'Sở Khoa học và Công nghệ', hours: r.hours, reason: r.reason,
    createdAt: r.created_at, decidedAt: r.decided_at, decidedName: r.decided_name, note: r.note, expiresAt: r.expires_at, endedAt: r.ended_at,
    mine: !!u && u.id === r.user_id, canDecide: st === 'pending' && dec, canRevoke: st === 'active' && dec };
}
const getReq = id => adb.prepare('SELECT * FROM duty_requests WHERE id = ?').get(id);
/** Cho chat.js: thẻ yêu cầu (null nếu yêu cầu không còn / người xem không liên quan) */
function card(id, u) {
  const r = getReq(id); if (!r) return null;
  return r.user_id === u.id || canDecide(u, r) || u.role === 'root' ? view(r, u) : null;
}

/** Trả true nếu đã xử lý. u = người dùng đã đăng nhập */
async function handle(req, res, p, u, { readBody, send }) {
  if (p !== '/api/duty-requests' && !p.startsWith('/api/duty-requests/')) return false;
  const m = req.method, ok = (code, obj) => (send(res, code, obj), true), A = (action, detail) => auth.audit(u, action, detail, req);

  if (p === '/api/duty-requests' && m === 'GET') {
    const me = userRow(u.id);
    return ok(200, { options: requestable(u), hours: cfg.REQUEST_HOURS, approvers: requestable(u).length ? approversFor(me).map(a => a.full_name || a.username) : [],
      mine: adb.prepare('SELECT * FROM duty_requests WHERE user_id = ? ORDER BY id DESC LIMIT 30').all(u.id).map(r => view(r, u)) });
  }

  if (p === '/api/duty-requests' && m === 'POST') {
    const d = await readBody(req), hours = +d.hours, reason = String(d.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!cfg.REQUEST_HOURS.includes(hours)) return ok(400, { error: 'Thời hạn không hợp lệ' });
    if (!reason) return ok(400, { error: 'Hãy ghi lý do cần xem' });
    const can = new Map(requestable(u).map(x => [x.id, x])), ids = [...new Set((Array.isArray(d.duty_ids) ? d.duty_ids : []).map(Number))];
    if (!ids.length) return ok(400, { error: 'Hãy chọn ít nhất một lĩnh vực' });
    if (ids.some(id => !can.has(id))) return ok(400, { error: 'Có lĩnh vực không xin được' });
    const now = Date.now(), open = adb.prepare("SELECT 1 FROM duty_requests WHERE user_id = ? AND duty_id = ? AND (status = 'pending' OR (status = 'approved' AND expires_at > ?))");
    const busy = ids.filter(id => open.get(u.id, id, now));
    if (busy.length) return ok(409, { error: `Đã có yêu cầu đang chờ duyệt hoặc đang hiệu lực: ${busy.map(id => can.get(id).code).join(', ')}` });
    const approvers = approversFor(userRow(u.id));
    if (!approvers.length) return ok(400, { error: 'Chưa có người duyệt yêu cầu. Vui lòng liên hệ quản trị viên.' });
    const ins = adb.prepare('INSERT INTO duty_requests (user_id, duty_id, hours, reason, created_at) VALUES (?, ?, ?, ?, ?)');
    for (const id of ids) {
      const rid = ins.run(u.id, id, hours, reason, now).lastInsertRowid, x = can.get(id);
      A('duty_request', `#${rid} ${x.code} (${hoursText(hours)})`);
      approvers.forEach(a => chat.approval(a.id, rid, `${u.fullName} xin quyền xem lĩnh vực ${x.code} – ${x.name} trong ${hoursText(hours)}`));
    }
    return ok(201, { sent: ids.length, approvers: approvers.map(a => a.full_name || a.username) });
  }

  const rm = p.match(/^\/api\/duty-requests\/(\d+)(?:\/(cancel|decide|revoke))?$/);
  if (!rm) return ok(404, { error: 'Không có API này' });
  const r = getReq(+rm[1]), act = rm[2];
  if (!r || !(r.user_id === u.id || canDecide(u, r) || u.role === 'root')) return ok(404, { error: 'Không tìm thấy yêu cầu' });
  if (!act && m === 'GET') return ok(200, view(r, u));
  if (m !== 'POST' || !act) return ok(404, { error: 'Không có API này' });
  const st = stateOf(r), now = Date.now(), d = await readBody(req), x = dutyInfo(r.duty_id) || { code: '?', name: '' };
  const note = String(d.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 500), label = `${x.code} – ${x.name}`;
  const done = () => ok(200, view(getReq(r.id), u)), stale = () => ok(409, { error: 'Yêu cầu đã được xử lý trước đó.', request: view(getReq(r.id), u) });

  if (act === 'cancel') { // người xin: hủy khi đang chờ, hoặc thôi xem sớm khi đang hiệu lực
    if (r.user_id !== u.id) return ok(403, { error: 'Chỉ người xin mới hủy được yêu cầu.' });
    if (st !== 'pending' && st !== 'active') return stale();
    if (!adb.prepare("UPDATE duty_requests SET status = 'cancelled', ended_at = ? WHERE id = ? AND status = ?").run(now, r.id, r.status).changes) return stale();
    A('duty_cancel', `#${r.id} ${x.code}`);
    return done();
  }
  if (!canDecide(u, r)) return ok(403, { error: 'Bạn không phải người duyệt yêu cầu này.' });
  if (act === 'decide') {
    if (st !== 'pending') return stale();
    const yes = !!d.approve, exp = now + r.hours * 36e5;
    const c = adb.prepare("UPDATE duty_requests SET status = ?, decided_at = ?, decided_by = ?, decided_name = ?, note = ?, expires_at = ? WHERE id = ? AND status = 'pending'")
      .run(yes ? 'approved' : 'rejected', now, u.id, u.fullName, note, yes ? exp : null, r.id).changes;
    if (!c) return stale();
    A(yes ? 'duty_approve' : 'duty_reject', `#${r.id} ${x.code} của ${(userRow(r.user_id) || {}).username || r.user_id}`);
    chat.notify(r.user_id, yes ? `${u.fullName} đã duyệt yêu cầu xem lĩnh vực ${label}. Bạn được xem đến ${timeText(exp)}.${note ? ' Ghi chú: ' + note : ''}`
      : `${u.fullName} đã từ chối yêu cầu xem lĩnh vực ${label}.${note ? ' Lý do: ' + note : ''}`);
    return done();
  }
  if (act === 'revoke') {
    if (st !== 'active') return stale();
    if (!adb.prepare("UPDATE duty_requests SET status = 'revoked', ended_at = ?, note = CASE WHEN ? <> '' THEN ? ELSE note END WHERE id = ? AND status = 'approved'").run(now, note, note, r.id).changes) return stale();
    A('duty_revoke', `#${r.id} ${x.code} của ${(userRow(r.user_id) || {}).username || r.user_id}`);
    chat.notify(r.user_id, `${u.fullName} đã thu hồi quyền xem lĩnh vực ${label}.${note ? ' Lý do: ' + note : ''}`);
    return done();
  }
  return ok(404, { error: 'Không có API này' });
}

module.exports = { handle, card };
