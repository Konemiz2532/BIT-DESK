// server/admin.js — API trang Quản trị (/api/admin/*): tài khoản, admin_key, token VGCA, phiên đăng nhập, nhật ký, hệ thống, sao lưu.
// root (quản trị hệ thống): toàn bộ. admin (quản trị viên phòng / đơn vị, Lần 80): chỉ trong phòng / đơn vị mình kể cả phòng con (auth.adminScope) —
// tài khoản (trừ root / quản trị viên khác), admin_key, lĩnh vực, chức vụ thuộc phòng, phòng con, phiên, nhật ký; KHÔNG có Token, Hệ thống, sao lưu.
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const standbyInfo = require('./standby-info');   // Lần 392: Production đang chạy trên server hay laptop dự phòng
const vgca = require('./vgca'), tokenwatch = require('./tokenwatch'), { writeXlsx } = require('./xlsx-write');
const cfg = require('./config-server'), auth = require('./auth'), { adb } = auth, org = require('./org');
const log = (...a) => console.log(new Date().toLocaleString('vi-VN'), ...a);

const getUser = id => adb.prepare('SELECT * FROM users WHERE id = ?').get(id);
const activeAdmins = () => adb.prepare("SELECT COUNT(*) AS c FROM users WHERE role IN ('root', 'admin') AND active = 1").get().c;
const ROOT_ONLY = { error: 'Chỉ quản trị hệ thống (root) dùng được chức năng này.' };
/** Quyền quản trị viên phòng được cấp cho người trong phòng (không cấp root / admin / lãnh đạo tổ chức) */
const SCOPED_ROLES = ['staff', 'lead', 'admin'];   // 'admin' = bổ nhiệm quản trị viên cho phòng / đơn vị CẤP DƯỚI (roleRule kiểm thêm)
// Thêm token bằng cách ký (token đang cắm): mã thử thách theo phiên, vài phút, dùng một lần
const TOKEN_CH_MS = 5 * 60e3, tokenCh = new Map();
const row = u => ({ ...auth.publicUser(u), active: !!u.active, keyBy: u.admin_key_by || '', avatar: u.avatar || '', transferTo: u.transfer_to_org ? ((adb.prepare('SELECT name FROM departments WHERE id = ?').get(u.transfer_to_org) || {}).name || '') : '', transferredAt: u.transferred_at || 0, finMoved: !!u.fin_moved_to,
  sessions: adb.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ? AND expires_at > ?').get(u.id, Date.now()).c,
  ...lockInfo(u), tempExpired: auth.tempExpired(u) });
/** Số lần sai đang tính (đăng nhập + admin_key + mã xác thực 2 lớp) và thời điểm hết khóa (0 = không khóa) — xem auth.lockState */
function lockInfo(u) {
  const n = u.username.toLowerCase(), s = [n, 'key:' + n, '2fa:' + n].map(auth.lockState), until = Math.max(...s.map(x => x.until));
  return { fails: s.reduce((t, x) => t + x.fails, 0), lockedUntil: until > Date.now() ? until : 0 };
}
const fileSize = f => { try { return fs.statSync(f).size + ['-wal', '-shm'].reduce((s, x) => s + (fs.existsSync(f + x) ? fs.statSync(f + x).size : 0), 0); } catch { return 0; } };

/** Trả true nếu đã xử lý. me = admin đang đăng nhập (server.js đã kiểm tra đăng nhập + CSRF). db = CSDL dữ liệu (data.db) */
async function handle(req, res, p, me0, { readBody, readRaw, send, db, syncTasks, sheetWrite, attachments, reminders }) {
  if (!p.startsWith('/api/admin/')) return false;
  // Lần 161: ở Quản trị, root XEM TOÀN BỘ thông tin (mọi tổ chức) khi đọc — không phụ thuộc "đang xem tổ chức nào". Thao tác ghi vẫn theo tổ chức đang xem / tổ chức được chọn; cấu hình tổ chức (logo, mẫu biên bản) cần một tổ chức cụ thể nên vẫn theo tổ chức đang xem
  let me = me0;
  if (auth.isRoot(me0) && (req.method === 'GET' || /^\/api\/admin\/users\/\d+(\/|$)/.test(p)) && !p.startsWith('/api/admin/org-config')) me = { ...me0, activeOrg: null };   // Lần 370: thao tác lên MỘT tài khoản cụ thể (cấp lại mật khẩu, khóa, sửa…) cũng thấy mọi tổ chức như danh sách — trước đây danh sách hiện người tổ chức khác nhưng bấm thì báo 'Không tìm thấy tài khoản'
  if (!auth.isAdmin(me)) return send(res, 403, { error: 'Chỉ quản trị viên mới dùng được chức năng này.' }), true;
  const m = req.method, A = (action, detail) => auth.audit(me, action, detail, req);
  const ok = (code, obj) => (send(res, code, obj), true);
  // Phạm vi: root = toàn tổ chức; quản trị viên phòng = phòng / đơn vị mình + phòng con (myDep = phòng của chính họ)
  const root = auth.isRoot(me), myDep = me.departmentId || null, inSc = dep => auth.inScope(me, dep);
  /** Thấy tài khoản này ở trang Quản trị: root thấy hết; quản trị viên phòng thấy người trong phạm vi (kể cả quản trị viên phòng con) và chính mình */
  const sees = u => root ? (u.role === 'root' || auth.isProvLead(u) || u.id === me.id || org.ok(me, u)) : (u.id === me.id || (u.role !== 'root' && !auth.isProvLead(u) && !u.fin_only && org.ok(me, u) && inSc(u.department_id)));   // Lần 159: lãnh đạo cấp 1 do root cấp, chỉ root thấy / quản   // Lần 150: tài khoản "Chỉ dùng QLCT" do root cấp, chỉ root thấy / quản   // Lần 140: root chỉ thấy tổ chức đang xem (hoặc tất cả)
  /** Được sửa / khóa / xóa / cấp key cho tài khoản này: root — mọi người; quản trị viên phòng — người trong phạm vi, trừ root và quản trị viên */
  // Lần 145: quản trị viên cấp trên quản cả quản trị viên của nút CẤP DƯỚI (bổ nhiệm / hạ quyền); không quản người ngang cấp hoặc chính mình
  const manages = u => root ? (u.role === 'root' || auth.isProvLead(u) || org.ok(me, u)) : u.role !== 'root' && !auth.isProvLead(u) && !u.fin_only && org.ok(me, u) && inSc(u.department_id)
    && (!auth.ADMINS.includes(u.role) || (u.role === 'admin' && u.department_id != null && u.department_id !== myDep));
  const NOT_MINE = { error: 'Tài khoản này không thuộc phạm vi quản trị của bạn.' };
  /** Kiểm tra quyền sẽ đặt cho tài khoản (role, phòng dep, id tài khoản đang sửa). Trả lỗi hoặc '' */
  /** Tổ chức mặc định để lãnh đạo cấp 1 xem khi vừa đăng nhập: tổ chức thuộc nhánh có tên "Văn phòng…" (nếu có), không thì tổ chức đầu tiên của nhánh */
  const viewOrgOf = br => (adb.prepare("SELECT id FROM departments WHERE level = 2 AND parent_id = ? ORDER BY (name LIKE '%Văn phòng%') DESC, sort_order, id").get(br) || {}).id ?? null;
  const soPick = d => { const v = root && d && +d.org_id; return v && adb.prepare('SELECT 1 FROM departments WHERE id = ? AND level = 2').get(v) ? v : org.mine(me); };   // root chọn tổ chức ngay ở ô "Thuộc đơn vị" (cấp tổ chức); không chọn → tổ chức đang xem
  /** Chức vụ gõ tự do (Lần 268): chưa có trong danh sách chức vụ (của tổ chức hoặc dùng chung) → THÊM MỚI. Root / quản trị viên cấp tổ chức: chức vụ dùng chung của tổ chức (mọi phòng dùng được);
   *  quản trị viên phòng: chỉ gắn với phòng của tài khoản (đúng quy tắc chức vụ của quản trị viên phòng). Trả về tên chuẩn (khớp chức vụ có sẵn, không phân biệt hoa thường). */
  const ensurePosition = (name, dep, orgId) => {
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 100); if (!name) return '';
    const oid = orgId ?? (dep != null ? (auth.orgOfDept(dep) || {}).id : null) ?? org.mine(me);
    const fold = s => String(s).normalize('NFC').toLocaleLowerCase('vi'), key = fold(name);   // SQLite NOCASE chỉ bỏ hoa thường chữ không dấu → so sánh bằng JS cho tiếng Việt
    const all = adb.prepare('SELECT name, org_id FROM positions').all(), ex = all.filter(x => (x.org_id === oid || x.org_id == null) && fold(x.name) === key).sort((a, b) => (a.org_id == null) - (b.org_id == null))[0];
    if (ex) return ex.name;
    if (all.some(x => fold(x.name) === key)) return name;   // chỉ có ở tổ chức khác: để kiểm tra "không hợp" báo lỗi như cũ
    if (name.toLowerCase() === 'quản trị hệ thống') return name;
    const pid = adb.prepare('INSERT INTO positions (name, at_so, sort_order, created_at, org_id, branch_id) VALUES (?, 0, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM positions), ?, ?, NULL)').run(name, Date.now(), oid).lastInsertRowid;
    if (!(root || auth.isSoAdmin(me)) && dep != null) adb.prepare('INSERT INTO position_departments (position_id, department_id) VALUES (?, ?)').run(pid, dep);
    A('position_create', `${name} (tự thêm khi lưu tài khoản)`);
    return name;
  };
  const roleRule = (role, dep, id = 0, so0 = null) => {
    if (!auth.ROLES.includes(role)) return 'Quyền không hợp lệ';
    if (role === 'root') return 'Không tạo thêm được quản trị hệ thống (root): hệ thống chỉ có một root.';
    if (!root && !(SCOPED_ROLES.includes(role) && (role !== 'lead' || dep != null || auth.isSoAdmin(me)))) return 'Bạn chỉ cấp được quyền Nhân viên / Lãnh đạo cho người trong nhánh của mình.';   // lãnh đạo không thuộc phòng (đứng đầu tổ chức): chỉ quản trị viên cấp tổ chức cấp
    if (role === 'admin') {
      if (dep == null) { // quản trị viên CẤP TỔ CHỨC: chỉ root bổ nhiệm, mỗi tổ chức một người
        if (!root) return 'Chỉ quản trị hệ thống (root) bổ nhiệm quản trị viên tổ chức.';
        const so = so0 ?? org.mine(me); if (so == null) return 'Hãy chọn một tổ chức ở menu tài khoản (Đang xem tổ chức) rồi bổ nhiệm quản trị viên tổ chức.';
        const y = adb.prepare("SELECT username FROM users WHERE role = 'admin' AND department_id IS NULL AND org_id = ? AND id <> ?").get(so, id);
        return y ? `Tổ chức này đã có quản trị viên tổ chức (${y.username}). Mỗi tổ chức chỉ một quản trị viên tổ chức — hạ quyền người đó trước.` : '';
      }
      if (!root && (dep === myDep || !inSc(dep))) return 'Bạn chỉ bổ nhiệm quản trị viên cho phòng / đơn vị CẤP DƯỚI của mình (không bổ nhiệm cho nút của chính mình).';
      const x = adb.prepare("SELECT username FROM users WHERE role = 'admin' AND department_id = ? AND id <> ?").get(dep, id);
      if (x) return `${auth.deptLabel(dep)} đã có quản trị viên (${x.username}). Mỗi phòng / đơn vị chỉ một quản trị viên — hạ quyền người đó trước.`;
    }
    return '';
  };
  /** Không thuộc phòng (cấp tổ chức) chỉ dành cho Lãnh đạo tổ chức (root luôn ở cấp tổ chức). Trả lỗi hoặc '' */
  const soRule = (role, dep) => dep == null && !root && role !== 'admin' && !(role === 'lead' && auth.isSoAdmin(me))   // lãnh đạo không thuộc phòng: chỉ quản trị viên cấp tổ chức đặt được (kể cả khi chuyển phòng → trống, tránh nâng quyền ngầm)   // Lần 159: root đặt ai ở đâu cũng được (kể cả không thuộc phòng nào)
    ? 'Chỉ Lãnh đạo tổ chức mới thuộc cấp tổ chức (không thuộc phòng). Hãy chọn phòng / đơn vị ở ô "Thuộc phòng".' : '';
  /** Phòng gán cho tài khoản: quản trị viên phòng chỉ chọn được phòng trong phạm vi (không để trống) */
  const depRule = dep => root || inSc(dep) ? '' : 'Bạn chỉ chọn được phòng / đơn vị thuộc phạm vi quản trị của mình.';

  // ===== Tài khoản =====
  /** department_id trong dữ liệu gửi lên: null = chưa thuộc phòng, false = không hợp lệ */
  const deptOf = d => { const v = d.department_id; if (v === '' || v == null) return null; return auth.isDept(v) ? +v : false; };
  /** Quyền hợp với nơi công tác: lãnh đạo phòng sự nghiệp (sub_lead) chỉ ở phòng của đơn vị trực thuộc; lãnh đạo phòng / đơn vị (dept_lead) không ở đó. Trả lỗi hoặc '' */
  const roleMismatch = () => '';   // Lần 266: không còn quyền riêng theo loại phòng (lãnh đạo phòng sự nghiệp / lãnh đạo phòng): lãnh đạo = lãnh đạo của nút người đó thuộc
  const posMismatch = (pos, dep) => dep ? `Chức vụ "${pos}" không thuộc ${auth.deptLabel(dep)}. Chọn chức vụ khác, hoặc tick phòng này cho chức vụ ở tab Chức vụ.`
    : `Chức vụ "${pos}" không dùng ở cấp tổ chức (tài khoản không thuộc phòng nào). Chọn phòng cho tài khoản, hoặc tick "Cấp tổ chức" cho chức vụ ở tab Chức vụ.`;
  /** Lĩnh vực sẽ đặt cho tài khoản: root — đúng như gửi lên; quản trị viên phòng — chỉ đổi các lĩnh vực thuộc phạm vi, lĩnh vực khác giữ như cũ */
  const dutyPick = (userId, ids) => {
    if (root) return ids;
    const mine = new Set(adb.prepare('SELECT id, department_id, org_id FROM duties').all().filter(x => inSc(x.department_id) && org.ok(me, x)).map(x => x.id));
    const want = (Array.isArray(ids) ? ids : []).map(Number).filter(x => mine.has(x));
    return [...auth.dutiesOf(userId).map(x => x.id).filter(x => !mine.has(x)), ...want];
  };
  if (p === '/api/admin/users' && m === 'GET') return ok(200, adb.prepare('SELECT * FROM users ORDER BY id').all().filter(sees).map(u => ({ ...row(u), manageable: manages(u), ...(root && !u.fin_only && u.role !== 'root' ? { finStatus: require('./finance').accessStatus(u.id) } : {}) })));   // finStatus: chỉ root, để cấp / thu hồi QLCT nhanh // root tự sửa mình được; quản trị viên phòng sửa mình ở Thông tin tài khoản
  // Xuất Excel tài khoản chưa đăng nhập lần nào (Lần 91): STT | Phòng | Tên | username | mật khẩu. Mỗi tài khoản được cấp NGAY mật khẩu tạm mới,
  // hiệu lực EXPORT_HOURS giờ (mật khẩu cũ mất tác dụng). Chỉ tài khoản đang hoạt động trong phạm vi quản trị; không gồm root / chính mình.
  // Phiên OTP không gọi được (không có trong tier.js ALLOW) — cấp mật khẩu hàng loạt cần token. Nhật ký chỉ ghi tên đăng nhập, không ghi mật khẩu.
  if (p === '/api/admin/users/export-new' && m === 'POST') {
    const EXPORT_HOURS = 10, list = adb.prepare("SELECT * FROM users WHERE active = 1 AND last_login_at IS NULL AND role <> 'root' AND id <> ?").all(me.id).filter(manages);
    if (!list.length) return ok(400, { error: 'Không có tài khoản nào chưa đăng nhập (trong phạm vi quản trị của bạn).' });
    const order = new Map(auth.deptTree().map((d, i) => [d.id, i])), dep = u => u.fin_only ? 'Chỉ dùng QLCT' : u.department_id ? auth.deptLabel(u.department_id) : 'Lãnh đạo tổ chức';
    list.sort((a, b) => (a.department_id ? order.get(a.department_id) ?? 1e6 : -1) - (b.department_id ? order.get(b.department_id) ?? 1e6 : -1) || (a.full_name || a.username).localeCompare(b.full_name || b.username, 'vi'));
    const t = Date.now(), until = t + EXPORT_HOURS * 3600e3, rows = [];
    const upd = adb.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, temp_password_at = ?, temp_password_until = ?, updated_at = ? WHERE id = ?');
    for (const u of list) {
      const pw = auth.genPassword(); upd.run(await auth.hashPassword(pw), t, until, t, u.id);
      adb.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
      adb.prepare('DELETE FROM login_log WHERE ok = 0 AND username = ?').run(u.username.toLowerCase());
      rows.push([rows.length + 1, dep(u), u.full_name || u.username, u.username, pw]);
    }
    A('user_export_new', `${list.length} tài khoản, mật khẩu tạm ${EXPORT_HOURS} giờ: ${list.map(u => u.username).join(', ')}`);
    log(`Quản trị: ${me.username} xuất Excel ${list.length} tài khoản chưa đăng nhập (cấp mật khẩu tạm ${EXPORT_HOURS} giờ)`);
    const d = new Date(t), two = n => String(n).padStart(2, '0'), name = `TaiKhoan_ChuaDangNhap_${two(d.getDate())}${two(d.getMonth() + 1)}${d.getFullYear()}_${two(d.getHours())}${two(d.getMinutes())}.xlsx`;
    const buf = writeXlsx({ name: 'Tài khoản', head: ['STT', 'Phòng', 'Tên', 'Tên đăng nhập', 'Mật khẩu tạm'], widths: [7, 42, 30, 22, 20], rows });
    res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${name}"`,
      'X-Export-Count': String(list.length), 'X-Temp-Hours': String(EXPORT_HOURS), 'Access-Control-Expose-Headers': 'Content-Disposition, X-Export-Count, X-Temp-Hours' });
    return res.end(buf), true;
  }
  if (p === '/api/admin/users' && m === 'POST') {
    const d = await readBody(req), username = String(d.username || '').trim();
    if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) return ok(400, { error: 'Tên đăng nhập 3–40 ký tự, chỉ gồm chữ không dấu, số, dấu . _ -' });
    if (d.finOnly) { // Lần 135: tài khoản CHỈ dùng Quản lý chi tiêu — chỉ root tạo; không phòng, không chức vụ, không lĩnh vực; tạo là cấp luôn quyền QLCT (không chờ duyệt)
      if (!root) return ok(403, ROOT_ONLY);
      if (adb.prepare('SELECT 1 FROM users WHERE username = ? OR email = ?').get(username, username)) return ok(409, { error: 'Tên đăng nhập đã tồn tại' });
      const r = auth.profileFields({ fullName: d.fullName || username, ...['email'].reduce((o, k) => (k in d ? { ...o, [k]: d[k] } : o), {}) });
      if (r.error) return ok(400, { error: r.error });
      const pw = auth.genPassword(), t = Date.now(), s = { email: null, ...r.set };
      const id = adb.prepare(`INSERT INTO users (username, email, full_name, password_hash, role, must_change_password, temp_password_at, fin_only, org_id, created_at, updated_at)
        VALUES (?,?,?,?, 'staff', 1, ?, 1, ?, ?, ?)`).run(username, s.email, s.full_name, await auth.hashPassword(pw), t, org.mine(me), t, t).lastInsertRowid;
      try { require('./finance').setAccess(id, 'active', { requested_at: t, decided_at: t, decided_by: me.id }); } catch { }
      A('user_create', `${username} (chỉ dùng QLCT)`); log(`Quản trị: ${me.username} tạo tài khoản ${username} (chỉ dùng Quản lý chi tiêu)`);
      return ok(201, { user: row(getUser(id)), tempPassword: pw, tempHours: cfg.TEMP_PASSWORD_HOURS });
    }
    const wasProv = d.role === 'prov_lead'; d.role = auth.normRole(d.role);   // mã cũ từ giao diện cũ → mã chuẩn (lãnh đạo cấp 1 = lead + branch_id)
    if (!auth.ROLES.includes(d.role)) return ok(400, { error: 'Quyền không hợp lệ' });
    if (adb.prepare('SELECT 1 FROM users WHERE username = ? OR email = ?').get(username, username)) return ok(409, { error: 'Tên đăng nhập đã tồn tại' });
    if (deptOf(d) === false) return ok(400, { error: 'Phòng không hợp lệ' });
    // Lần 159: lãnh đạo cấp 1 (chỉ root tạo) gắn với một nút CẤP 1 (vd UBND tỉnh), không thuộc tổ chức / phòng nào; tổ chức mặc định để xem = tổ chức "Văn phòng…" của nhánh
    const prov = wasProv || (d.role === 'lead' && !!d.branch_id); let branch = null;
    if (prov || d.branch_id) {
      if (!root) return ok(403, ROOT_ONLY);
      if (!prov) return ok(400, { error: 'Chỉ lãnh đạo cấp 1 mới gắn với cơ quan cấp 1.' });
      branch = +d.branch_id;
      if (!branch || !adb.prepare('SELECT 1 FROM departments WHERE id = ? AND level = 1').get(branch)) return ok(400, { error: 'Lãnh đạo cấp 1 phải gắn với một cơ quan cấp 1 (vd UBND tỉnh): hãy bấm "Chọn" ở ô "Thuộc đơn vị" rồi chọn cơ quan cấp 1.' });
      if (deptOf(d) != null) return ok(400, { error: 'Lãnh đạo cấp 1 không thuộc phòng nào.' });
      if (!viewOrgOf(branch)) return ok(400, { error: 'Cơ quan cấp 1 này chưa có tổ chức nào để xem.' });
    }
    const rr = roleRule(d.role, deptOf(d), 0, soPick(d)) || soRule(d.role, deptOf(d)) || depRule(deptOf(d)); if (rr) return ok(400, { error: rr });
    const r = auth.profileFields({ fullName: d.fullName || username, ...['email', 'phone', 'position', 'department'].reduce((o, k) => (k in d ? { ...o, [k]: d[k] } : o), {}) }, undefined, { freePosition: true });
    if (r.error) return ok(400, { error: r.error });
    const dep = deptOf(d); if (dep === false) return ok(400, { error: 'Phòng không hợp lệ' });
    const pw = auth.genPassword(), t = Date.now(), s = { phone: '', position: '', department: '', email: null, ...r.set };
    if (s.position) s.position = ensurePosition(s.position, dep, dep != null ? undefined : prov ? viewOrgOf(branch) : soPick(d));   // chức vụ mới → thêm vào danh sách
    if (!auth.positionFits(s.position, dep, dep != null ? undefined : prov ? viewOrgOf(branch) : soPick(d))) return ok(400, { error: posMismatch(s.position, dep) });
    if (roleMismatch(d.role, dep)) return ok(400, { error: roleMismatch(d.role, dep) });
    const uorg = dep != null ? (auth.orgOfDept(dep) || {}).id : prov ? viewOrgOf(branch) : soPick(d);   // Lần 139: tổ chức của tài khoản = tổ chức của phòng đã chọn (cấp tổ chức: tổ chức của người tạo)
    const id = adb.prepare(`INSERT INTO users (username, email, full_name, phone, position, department, password_hash, role, must_change_password, temp_password_at, org_id, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,1,?,?,?,?)`).run(username, s.email, s.full_name, s.phone, s.position, s.department, await auth.hashPassword(pw), d.role, t, uorg, t, t).lastInsertRowid;
    if (dep != null) adb.prepare('UPDATE users SET department_id = ? WHERE id = ?').run(dep, id);
    if (prov) adb.prepare('UPDATE users SET branch_id = ? WHERE id = ?').run(branch, id);
    if ('duties' in d) auth.setDuties(id, dutyPick(id, d.duties));
    A('user_create', `${username} (${d.role})`); log(`Quản trị: ${me.username} tạo tài khoản ${username} (${d.role})`);
    return ok(201, { user: row(getUser(id)), tempPassword: pw, tempHours: cfg.TEMP_PASSWORD_HOURS });
  }
  // ===== Bật / tắt chức năng theo tổ chức (Lần 155): chỉ root =====
  if (p === '/api/admin/org-features' && (m === 'GET' || m === 'PUT')) {
    if (!root) return ok(403, { error: 'Chỉ quản trị hệ thống (root) bật / tắt chức năng của tổ chức.' });
    const feats = require('./features'), defId = org.defaultOrgId();
    if (m === 'GET') return ok(200, { features: feats.FEATURES.map(f => ({ key: f.key, label: f.label })), orgs: org.list().map(o => ({ id: o.id, name: o.name, short: o.short_name, isDefault: o.id === defId, values: feats.map(o.id, defId) })) });
    const d = await readBody(req), oid = +d.orgId;
    if (!org.list().some(o => o.id === oid)) return ok(400, { error: 'Tổ chức không hợp lệ' });
    feats.set(oid, String(d.feature), !!d.enabled);
    A('org_features', `Tổ chức #${oid}: ${d.feature} → ${d.enabled ? 'bật' : 'tắt'}`);
    return ok(200, { values: feats.map(oid, defId) });
  }
  // ===== Cấu hình riêng từng tổ chức (Lần 146): logo + file mẫu biên bản. Quản trị viên tổ chức / root (đang xem một tổ chức). Cần phiên token (không có trong danh sách OTP) =====
  const oc = p.match(/^\/api\/admin\/org-config(?:\/(logo|template\/(token|mat|simpki|thuhoi)))?$/);
  if (oc) {
    const orgcfg = require('./orgcfg'), so = org.of(me);
    if (!root && !auth.isSoAdmin(me)) return ok(403, { error: 'Chỉ quản trị viên tổ chức (hoặc root) cấu hình tổ chức.' });
    if (so == null) return ok(400, { error: 'Hãy chọn một tổ chức ở menu tài khoản (Đang xem tổ chức) rồi cấu hình.' });
    const node = adb.prepare('SELECT id, name FROM departments WHERE id = ?').get(so), defId = org.defaultOrgId();
    if (!oc[1] && m === 'GET') return ok(200, { orgId: so, orgName: node.name, isDefault: so === defId, logoV: orgcfg.logoV(so), templates: orgcfg.templateInfo(so, defId) });
    if (m === 'PUT' && +req.headers['content-length'] > (oc[1] === 'logo' ? 450 * 1024 : 3.2 * 1024 * 1024)) return ok(413, { error: oc[1] === 'logo' ? 'Logo lớn hơn 400 KB. Hãy dùng ảnh nhỏ hơn (khoảng 256 × 256 điểm ảnh).' : 'File mẫu lớn hơn 3 MB.' });
    try {
      if (oc[1] === 'logo' && m === 'PUT') { orgcfg.setLogo(so, await readRaw(req, 450 * 1024), String(req.headers['content-type'] || '').split(';')[0].trim()); A('org_config', `Logo ${node.name}: tải lên`); return ok(200, { logoV: orgcfg.logoV(so) }); }
      if (oc[1] === 'logo' && m === 'DELETE') { orgcfg.removeLogo(so); A('org_config', `Logo ${node.name}: xóa (về logo mặc định)`); return ok(200, { logoV: 0 }); }
      if (oc[2] && m === 'PUT') { orgcfg.setTemplate(so, oc[2], await readRaw(req, 3.2 * 1024 * 1024)); A('org_config', `Mẫu biên bản ${oc[2]} của ${node.name}: tải lên`); return ok(200, { templates: orgcfg.templateInfo(so, defId) }); }
      if (oc[2] && m === 'DELETE') { orgcfg.removeTemplate(so, oc[2]); A('org_config', `Mẫu biên bản ${oc[2]} của ${node.name}: xóa`); return ok(200, { templates: orgcfg.templateInfo(so, defId) }); }
    } catch (e) { if (e.expose || e.code === 413) return ok(e.code || 400, { error: e.message }); throw e; }
  }
  // ===== Chuyển công tác (Lần 145): quản trị viên tổ chức cũ bấm "Chuyển công tác" (vô hiệu hóa tài khoản + ghi tổ chức đích); quản trị viên tổ chức mới tạo tài khoản mới; dữ liệu QLCT gán lại cho tài khoản mới =====
  if (p === '/api/admin/orgs/names' && m === 'GET') return ok(200, adb.prepare('SELECT id, name, short_name FROM departments WHERE level = 2 ORDER BY sort_order, id').all());   // chỉ tên tổ chức (công khai), để chọn nơi chuyển đến
  if (p === '/api/admin/transfers' && m === 'GET') { // tài khoản được chuyển ĐẾN tổ chức của tôi (chưa gán xong dữ liệu QLCT)
    const mine = org.of(me), fin = require('./finance'), here = adb.prepare('SELECT * FROM users WHERE transfer_to_org IS NOT NULL ORDER BY transferred_at DESC').all().filter(x => mine == null ? root : x.transfer_to_org === mine);
    return ok(200, { incoming: here.map(x => ({ id: x.id, username: x.username, fullName: x.full_name || x.username, fromOrg: ((adb.prepare('SELECT name FROM departments WHERE id = ?').get(x.org_id) || {}).name) || '', toOrg: x.transfer_to_org, at: x.transferred_at, by: x.transferred_by, finMoved: !!x.fin_moved_to, hasFin: fin.hasData ? fin.hasData(x.id) : false })),
      candidates: adb.prepare("SELECT * FROM users WHERE active = 1 AND role <> 'root' AND transfer_to_org IS NULL ORDER BY full_name").all().filter(x => (mine == null ? root : x.org_id === mine) && sees(x)).map(x => ({ id: x.id, username: x.username, fullName: x.full_name || x.username })) });
  }
  if (p === '/api/admin/transfers/fin' && m === 'POST') { // gán lại chủ sở hữu dữ liệu QLCT: tài khoản cũ (đã chuyển đến tổ chức này) → tài khoản mới của tổ chức này
    const d = await readBody(req), from = getUser(+d.fromId), to = getUser(+d.toId);
    if (!from || !to || !from.transfer_to_org) return ok(404, { error: 'Không tìm thấy tài khoản.' });
    if (from.fin_moved_to) return ok(400, { error: 'Dữ liệu QLCT của tài khoản này đã được chuyển rồi.' });
    if (!(root ? true : org.mine(me) === from.transfer_to_org) || to.org_id !== from.transfer_to_org || !sees(to) || (!root && !manages(to))) return ok(403, { error: 'Chỉ chuyển cho tài khoản thuộc tổ chức được chuyển đến, trong phạm vi quản trị của bạn.' });
    if (to.id === from.id || to.role === 'root' || !to.active) return ok(400, { error: 'Tài khoản nhận không hợp lệ.' });
    const r = require('./finance').transferOwner(from.id, to.id); if (r.error) return ok(400, { error: r.error });
    adb.prepare('UPDATE users SET fin_moved_to = ?, updated_at = ? WHERE id = ?').run(to.id, Date.now(), from.id);
    A('fin_transfer', `Chuyển dữ liệu QLCT: ${from.username} → ${to.username}`);   // chỉ ghi tên tài khoản, không ghi nội dung / số liệu
    return ok(200, { ok: true });
  }
  const um = p.match(/^\/api\/admin\/users\/(\d+)(?:\/(reset-password|logout|unlock|key|transfer))?$/);
  if (um) {
    const u = getUser(+um[1]), act = um[2];
    if (!u || !sees(u)) return ok(404, { error: 'Không tìm thấy tài khoản' });
    if (!manages(u)) return ok(403, NOT_MINE);
    if (!act && m === 'PATCH') {
      const d = await readBody(req), r = auth.profileFields(d, u.id, { freePosition: true });
      if (r.error) return ok(400, { error: r.error });
      const wasProv = d.role === 'prov_lead'; if ('role' in d) d.role = auth.normRole(d.role); const curRole = auth.normRole(u.role);   // so sánh theo mã chuẩn
      const set = r.set, changes = [];
      if ('department_id' in d) {
        const dep = deptOf(d); if (dep === false) return ok(400, { error: 'Phòng không hợp lệ' });
        if (dep != null && auth.isProvLead(u)) return ok(400, { error: 'Lãnh đạo cấp 1 không thuộc phòng nào.' });
        if (dep !== (u.department_id || null) && u.role === 'root') return ok(400, { error: 'Quản trị hệ thống (root) thuộc cấp tổ chức, không gán vào phòng.' });
        if (dep !== (u.department_id || null) && depRule(dep)) return ok(400, { error: depRule(dep) });
        // Lần 139: chuyển sang đơn vị của SỞ KHÁC không làm bằng sửa tài khoản — tài khoản cũ vô hiệu hóa, tạo tài khoản mới ở tổ chức kia (giữ nguyên lịch sử dữ liệu)
        if (dep != null && dep !== (u.department_id || null) && !(u.fin_only && 'finOnly' in d && !d.finOnly) && (auth.orgOfDept(dep) || {}).id !== (u.org_id ?? org.defaultOrgId()))   // Lần 152: tài khoản chỉ-QLCT chưa thuộc tổ chức nào thật — cấp quyền QLCV thì chọn tổ chức / phòng tùy ý
          return ok(400, { error: 'Không chuyển được sang đơn vị của tổ chức khác bằng cách sửa tài khoản: hãy vô hiệu hóa tài khoản này và tạo tài khoản mới ở tổ chức đó.' });
        if (dep !== (u.department_id || null)) { set.department_id = dep; changes.push(`phòng: ${dep ? adb.prepare('SELECT name FROM departments WHERE id = ?').get(dep).name : '(không)'}`); }
      }
      if (('position' in set && set.position !== u.position) || 'department_id' in set) { // chỉ kiểm tra khi đổi chức vụ / phòng: dữ liệu cũ không khớp vẫn sửa được các mục khác
        let pos = 'position' in set ? set.position : u.position; const dep = 'department_id' in set ? set.department_id : u.department_id || null;
        if ('position' in set && pos && pos !== u.position) { pos = ensurePosition(pos, dep, u.org_id); set.position = pos; }   // chức vụ mới → thêm vào danh sách
        if (!auth.positionFits(pos, dep, u.org_id)) return ok(400, { error: posMismatch(pos, dep) });
      }
      if (('role' in d && d.role !== curRole) || 'department_id' in set) { // như trên: chỉ kiểm tra khi đổi quyền / phòng
        const nr = 'role' in d ? d.role : curRole, nd = 'department_id' in set ? set.department_id : u.department_id || null;
        const err = roleMismatch(nr, nd) || soRule(nr, nd);
        if (err) return ok(400, { error: err });
      }
      if ('role' in d && d.role !== curRole) {
        if (u.id === me.id) return ok(400, { error: 'Không thể tự đổi quyền của chính mình' });
        if (u.role === 'root') return ok(400, { error: 'Không đổi được quyền của quản trị hệ thống (root).' });
        if (wasProv || auth.isProvLead(u)) return ok(400, { error: 'Không đổi quyền từ / sang "Lãnh đạo cấp 1" bằng sửa tài khoản: hãy vô hiệu hóa tài khoản này và tạo tài khoản mới.' });
        const rr = roleRule(d.role, 'department_id' in set ? set.department_id : u.department_id || null, u.id); if (rr) return ok(400, { error: rr });
        set.role = d.role; changes.push(`quyền ${u.role} → ${d.role}`);
      } else if (u.role === 'admin' && 'department_id' in set) { // quản trị viên chuyển phòng: phòng mới chưa có quản trị viên, không để trống
        const rr = roleRule('admin', set.department_id, u.id); if (rr) return ok(400, { error: rr });
      }
      if ('finOnly' in d && !!d.finOnly !== !!u.fin_only) { // Lần 135: chỉ root; chỉ BỎ cờ (cấp quyền QLCV trên chính tài khoản này). Muốn đặt cờ phải tạo tài khoản mới
        if (!root) return ok(403, ROOT_ONLY);
        if (d.finOnly) return ok(400, { error: 'Chỉ đặt "Chỉ dùng QLCT" khi tạo tài khoản. Tài khoản đã có QLCV không chuyển ngược được.' });
        set.fin_only = 0; changes.push('cấp quyền dùng QLCV (bỏ "Chỉ dùng QLCT")');
      }
      if ('active' in d && !!d.active !== !!u.active) {
        if (!d.active && u.id === me.id) return ok(400, { error: 'Không thể tự vô hiệu hóa tài khoản đang dùng' });
        if (!d.active && u.role === 'root') return ok(400, { error: 'Không thể vô hiệu hóa quản trị hệ thống (root).' });
        set.active = d.active ? 1 : 0; changes.push(d.active ? 'kích hoạt' : 'vô hiệu hóa');
      }
      auth.updateUser(u.id, set);
      if (u.fin_only && set.fin_only === 0) { const no = 'department_id' in set && set.department_id != null ? (auth.orgOfDept(set.department_id) || {}).id : soPick(d); if (no && no !== u.org_id) adb.prepare('UPDATE users SET org_id = ? WHERE id = ?').run(no, u.id); }   // tổ chức của tài khoản theo nơi được cấp QLCV
      if (set.active === 1 && u.transfer_to_org) adb.prepare('UPDATE users SET transfer_to_org = NULL WHERE id = ?').run(u.id);   // kích hoạt lại = hủy chuyển công tác
      if ('duties' in d) {
        const before = auth.dutiesOf(u.id).map(x => x.code).join(',');
        auth.setDuties(u.id, dutyPick(u.id, d.duties));
        const after = auth.dutiesOf(u.id).map(x => x.code).join(',');
        if (before !== after) changes.push(`lĩnh vực: ${after || '(không)'}`);
      }
      if (set.active === 0 || (set.role && auth.ADMINS.includes(u.role))) adb.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id); // hạ quyền quản trị viên: đăng nhập lại theo quyền mới
      A('user_update', `${u.username}: ${changes.concat(Object.keys(r.set).length ? ['hồ sơ'] : []).join(', ') || 'không đổi'}`);
      return ok(200, row(getUser(u.id)));
    }
    if (!act && m === 'DELETE') {
      if (u.id === me.id) return ok(400, { error: 'Không thể tự xóa tài khoản đang dùng' });
      if (u.role === 'root') return ok(400, { error: 'Không thể xóa quản trị hệ thống (root).' });
      adb.prepare('DELETE FROM users WHERE id = ?').run(u.id); // phiên đăng nhập xóa theo (ON DELETE CASCADE)
      A('user_delete', u.username); log(`Quản trị: ${me.username} xóa tài khoản ${u.username}`);
      return ok(200, { deleted: u.id });
    }
    if (act === 'reset-password' && m === 'POST') {
      const pw = auth.genPassword();
      const t = Date.now(); adb.prepare('UPDATE users SET password_hash = ?, must_change_password = 1, temp_password_at = ?, temp_password_until = NULL, updated_at = ? WHERE id = ?').run(await auth.hashPassword(pw), t, t, u.id);
      adb.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
      adb.prepare('DELETE FROM login_log WHERE ok = 0 AND username = ?').run(u.username.toLowerCase());
      A('user_reset_password', u.username);
      return ok(200, { tempPassword: pw, tempHours: cfg.TEMP_PASSWORD_HOURS });
    }
    if (act === 'transfer' && m === 'POST') { // chuyển công tác sang tổ chức khác
      const d = await readBody(req), to = +d.orgId, dest = adb.prepare('SELECT * FROM departments WHERE id = ? AND level = 2').get(to);
      if (!dest) return ok(400, { error: 'Chọn tổ chức sẽ chuyển đến.' });
      if (u.id === me.id) return ok(400, { error: 'Không tự chuyển công tác tài khoản đang dùng.' });
      if (auth.ADMINS.includes(u.role)) return ok(400, { error: 'Hạ quyền quản trị viên xuống trước, rồi mới chuyển công tác.' });
      if (!u.active) return ok(400, { error: 'Tài khoản này đã bị vô hiệu hóa.' });
      if (u.org_id === to) return ok(400, { error: 'Người này đã thuộc tổ chức đó rồi.' });
      adb.prepare('UPDATE users SET active = 0, transfer_to_org = ?, transferred_at = ?, transferred_by = ?, updated_at = ? WHERE id = ?').run(to, Date.now(), me.username, Date.now(), u.id);
      adb.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
      A('user_transfer', `${u.username} chuyển công tác sang ${dest.name} (tài khoản vô hiệu hóa, nhiệm vụ cũ giữ nguyên ở tổ chức cũ)`); log(`Quản trị: ${me.username} chuyển công tác ${u.username} → ${dest.name}`);
      return ok(200, row(getUser(u.id)));
    }
    if (act === 'logout' && m === 'POST') {
      const n = adb.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id).changes;
      A('user_logout', `${u.username} (${n} phiên)`);
      return ok(200, { closed: n });
    }
    if (act === 'unlock' && m === 'POST') {
      adb.prepare('DELETE FROM login_log WHERE ok = 0 AND username IN (?, ?, ?)').run(u.username.toLowerCase(), 'key:' + u.username.toLowerCase(), '2fa:' + u.username.toLowerCase());
      A('user_unlock', u.username);
      return ok(200, { ok: true });
    }
    if (act === 'key' && m === 'POST') { // cấp mới (thay key cũ): key chỉ hiện MỘT lần, server chỉ lưu băm; mở khóa một lần là hết hiệu lực (auth.js)
      if (auth.ADMINS.includes(u.role)) return ok(400, { error: 'Quản trị viên không cần admin_key.' });
      const key = auth.genKey(), now = Date.now();
      adb.prepare('UPDATE users SET admin_key_hash = ?, admin_key_at = ?, admin_key_by = ?, admin_key_used_at = NULL, updated_at = ? WHERE id = ?')
        .run(auth.keyHash(key), now, me.username, now, u.id);
      adb.prepare('UPDATE sessions SET unlock_until = 0 WHERE user_id = ?').run(u.id); // key cũ hết hiệu lực ngay
      A('key_issue', u.username); log(`Quản trị: ${me.username} cấp admin_key cho ${u.username}`);
      return ok(200, { key, user: row(getUser(u.id)) });
    }
    if (act === 'key' && m === 'DELETE') {
      adb.prepare('UPDATE users SET admin_key_hash = NULL, admin_key_at = NULL, admin_key_by = NULL, admin_key_used_at = NULL, updated_at = ? WHERE id = ?').run(Date.now(), u.id);
      adb.prepare('UPDATE sessions SET unlock_until = 0 WHERE user_id = ?').run(u.id);
      A('key_revoke', u.username);
      return ok(200, row(getUser(u.id)));
    }
  }

  // ===== Lĩnh vực (duty) =====
  if (p === '/api/admin/duties' && m === 'GET') {
    const users = adb.prepare('SELECT ud.duty_id, u.id, u.username, u.full_name FROM user_duties ud JOIN users u ON u.id = ud.user_id ORDER BY u.full_name').all();
    const links = db.prepare('SELECT fd.duty_id, f.id, f.code, f.name FROM field_duties fd JOIN fields f ON f.id = fd.field_id WHERE f.is_default = 0 ORDER BY f.id').all();
    const defaults = db.prepare(`SELECT id, code, name FROM fields WHERE is_default = 1${org.only(me)} ORDER BY id`).all();
    const deps = new Map(auth.deptTree().map(x => [x.id, x.label]));
    return ok(200, adb.prepare('SELECT * FROM duties ORDER BY code').all().filter(x => root ? org.ok(me, x) : inSc(x.department_id) && org.ok(me, x)).map(x => ({ ...x, department_name: deps.get(x.department_id) || '', shared: x.department_id == null,
      users: users.filter(r => r.duty_id === x.id).map(({ duty_id, ...r }) => r),
      fields: links.filter(f => f.duty_id === x.id).map(({ duty_id, ...f }) => f), defaults })));
  }
  const dm = p.match(/^\/api\/admin\/duties(?:\/(\d+))?$/);
  if (dm && ['POST', 'PATCH', 'DELETE'].includes(m)) {
    const id = dm[1] && +dm[1], cur = id ? adb.prepare('SELECT * FROM duties WHERE id = ?').get(id) : null;
    if (id ? !cur || !(root ? org.ok(me, cur) : inSc(cur.department_id) && org.ok(me, cur)) : m !== 'POST') return ok(404, { error: 'Không tìm thấy lĩnh vực' });
    if (m === 'DELETE') {
      const n = db.prepare('SELECT COUNT(*) AS c FROM field_duties fd JOIN fields f ON f.id = fd.field_id WHERE fd.duty_id = ? AND f.is_default = 0').get(id).c;
      if (n) return ok(400, { error: `Còn ${n} danh mục nhiệm vụ đang gắn vào lĩnh vực "${cur.code}". Bỏ tick hết danh mục (nút Sửa) rồi mới xóa được.` });
      adb.prepare('DELETE FROM duties WHERE id = ?').run(id); // phân công theo lĩnh vực này xóa theo (ON DELETE CASCADE)
      db.prepare('DELETE FROM field_duties WHERE duty_id = ?').run(id); // chỉ còn liên kết thừa với danh mục mặc định
      A('duty_delete', cur.code); return ok(200, { deleted: id });
    }
    const d = await readBody(req), val = (k, max) => String(k in d ? d[k] ?? '' : cur ? cur[k] : '').replace(/\s+/g, ' ').trim().slice(0, max);
    const v = { code: val('code', 30), name: val('name', 120), description: val('description', 500) };
    if (!v.code) return ok(400, { error: 'Mã lĩnh vực không được để trống' });
    if (!v.name) return ok(400, { error: 'Tên lĩnh vực không được để trống' });
    if (cur && cur.code.toLowerCase() === cfg.CTS_DUTY.toLowerCase() && v.code.toLowerCase() !== cur.code.toLowerCase())
      return ok(400, { error: `Không đổi được mã "${cur.code}": hệ thống dùng mã này cho chức năng chứng thư số (CTS_DUTY trong config-server.js).` });
    // Thuộc phòng nào; để trống (NULL) = thuộc Tổ chức: dùng chung, phòng nào cũng thấy và chọn được
    v.department_id = 'department_id' in d ? (d.department_id === '' || d.department_id == null ? null : +d.department_id) : cur ? cur.department_id : null;
    if (v.department_id != null && !auth.isDept(v.department_id)) return ok(400, { error: 'Phòng không hợp lệ' });
    if (!root && !inSc(v.department_id)) return ok(400, { error: 'Lĩnh vực phải thuộc phòng / đơn vị trong phạm vi quản trị của bạn (lĩnh vực cấp tổ chức: chỉ quản trị hệ thống).' });
    // Lần 140: mã lĩnh vực riêng từng tổ chức (hai tổ chức dùng cùng mã được); lĩnh vực không chuyển sang tổ chức khác
    const dorg = v.department_id != null ? (auth.orgOfDept(v.department_id) || {}).id : (cur ? cur.org_id : org.mine(me));
    if (cur && cur.org_id != null && dorg !== cur.org_id) return ok(400, { error: 'Không chuyển lĩnh vực sang tổ chức khác.' });
    if (adb.prepare('SELECT 1 FROM duties WHERE code = ? COLLATE NOCASE AND id <> ? AND org_id IS ?').get(v.code, id || 0, dorg)) return ok(409, { error: `Đã có lĩnh vực mã "${v.code}"` });
    // Danh mục nhiệm vụ của lĩnh vực (tick thêm / bớt): chỉ đổi liên kết của lĩnh vực này, danh mục và liên kết với lĩnh vực khác giữ nguyên
    let fieldIds = null;
    if ('field_ids' in d) {
      const valid = new Set(db.prepare('SELECT id FROM fields WHERE is_default = 0').all().map(f => f.id)); // danh mục mặc định không cần tick
      fieldIds = [...new Set((Array.isArray(d.field_ids) ? d.field_ids : []).map(Number))].filter(x => valid.has(x));
    }
    let did = id;
    if (m === 'POST') did = adb.prepare('INSERT INTO duties (code, name, description, department_id, org_id, created_at) VALUES (@code, @name, @description, @department_id, @org_id, @t)').run({ ...v, org_id: dorg, t: Date.now() }).lastInsertRowid;
    else adb.prepare('UPDATE duties SET code = @code, name = @name, description = @description, department_id = @department_id WHERE id = @id').run({ ...v, id });
    let changed = '';
    if (fieldIds) {
      const codes = () => db.prepare('SELECT f.code FROM field_duties fd JOIN fields f ON f.id = fd.field_id WHERE fd.duty_id = ? AND f.is_default = 0 ORDER BY f.code').all(did).map(r => r.code).join(',');
      const before = codes();
      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM field_duties WHERE duty_id = ? AND field_id IN (SELECT id FROM fields WHERE is_default = 0)').run(did); // liên kết với danh mục mặc định giữ nguyên
        const ins = db.prepare('INSERT INTO field_duties (field_id, duty_id) VALUES (?, ?)');
        fieldIds.forEach(f => ins.run(f, did));
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      const after = codes(); if (before !== after) changed = ` • danh mục: ${after || '(không)'}`;
    }
    A(m === 'POST' ? 'duty_create' : 'duty_update', `${v.code} — ${v.name}${changed}`);
    return ok(m === 'POST' ? 201 : 200, adb.prepare('SELECT * FROM duties WHERE id = ?').get(did));
  }

  // ===== Cơ cấu tổ chức: Tổ chức → phòng / đơn vị trực thuộc (Chi cục, Trung tâm) → phòng của đơn vị =====
  if (p === '/api/admin/departments' && m === 'GET') {
    const cnt = (sql) => new Map(adb.prepare(sql).all().map(r => [r.k, r.c]));
    const nd = cnt('SELECT department_id AS k, COUNT(*) AS c FROM duties GROUP BY department_id'), nu = cnt('SELECT department_id AS k, COUNT(*) AS c FROM users GROUP BY department_id');
    const nc = cnt('SELECT parent_id AS k, COUNT(*) AS c FROM departments WHERE level = 4 GROUP BY parent_id');
    const allOrgs = root && new URL(req.url, 'http://x').searchParams.get('all');   // Lần 141: trang Cơ cấu tổ chức của root liệt kê phòng của MỌI tổ chức (các nơi khác theo tổ chức đang xem)
    return ok(200, (allOrgs ? auth.deptTree() : auth.deptTree(me)).filter(d => root || inSc(d.id)).map(d => ({ ...d, duties: nd.get(d.id) || 0, users: nu.get(d.id) || 0, children: nc.get(d.id) || 0,
      editable: root || d.id !== myDep })));
  }
  const nk = s => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  /** Tạo tổ chức mới (nút cấp 2 dưới nút tỉnh), nhân bộ mẫu từ tổ chức mặc định. Trả id */
  const makeOrg = (name, short, l1Id) => {
    const l1 = { id: l1Id ?? (adb.prepare('SELECT parent_id FROM departments WHERE id = ?').get(org.defaultOrgId()) || {}).parent_id ?? adb.prepare('SELECT id FROM departments WHERE level = 1 ORDER BY id').get().id };
    const nid = adb.prepare("INSERT INTO departments (name, short_name, kind, parent_id, level, sort_order, created_at) VALUES (?, ?, 'so', ?, 2, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM departments), ?)").run(name, short, l1.id, Date.now()).lastInsertRowid;
    adb.prepare('UPDATE departments SET org_id = id WHERE id = ?').run(nid); org.cloneTemplate(nid, org.defaultOrgId());
    return nid;
  };
  // Tạo các tổ chức còn thiếu trong danh sách đã duyệt (cfg.ORG_SEED) — chỉ root; tổ chức đã có (so tên) bỏ qua
  if (p === '/api/admin/orgs/seed' && m === 'POST') {
    if (!root) return ok(403, ROOT_ONLY);
    const have = new Set(org.list().map(o => nk(o.name))), made = [];
    for (const [name, short] of cfg.ORG_SEED) if (!have.has(nk(name))) { makeOrg(name, short); made.push(name); }
    if (made.length) A('department_create', `Tạo ${made.length} tổ chức theo danh sách: ${made.join('; ')}`);
    return ok(200, { created: made, total: org.list().length });
  }
  if (p === '/api/admin/orgs/missing' && m === 'GET') { const have = new Set(org.list().map(o => nk(o.name))); return ok(200, { missing: cfg.ORG_SEED.map(x => x[0]).filter(n => !have.has(nk(n))) }); }
  const pm = p.match(/^\/api\/admin\/departments(?:\/(\d+))?$/);
  if (pm && ['POST', 'PATCH', 'DELETE'].includes(m)) {
    const id = pm[1] && +pm[1], cur = id ? adb.prepare('SELECT * FROM departments WHERE id = ?').get(id) : null;
    if (id ? !cur || !(root || (cur.level >= 3 && inSc(cur.id))) : m !== 'POST') return ok(404, { error: 'Không tìm thấy phòng' });
    // Lần 137: nút tỉnh / tổ chức (cấp 1, 2) — chỉ root đổi tên + tên viết tắt; không xóa, không đổi cấp (thêm tổ chức mới: giai đoạn 2, khi đã cô lập dữ liệu giữa các tổ chức)
    if (cur && cur.level < 3) {
      if (m === 'DELETE') { // Lần 140: chỉ xóa được tổ chức RỖNG (chưa phòng, tài khoản, dữ liệu) và khi còn ít nhất một tổ chức khác; nút cấp tỉnh không xóa
        if (cur.level === 1) { // Lần 141: xóa được cơ quan cấp 1 RỖNG (chưa có tổ chức nào bên dưới) khi còn ít nhất một cơ quan cấp 1 khác
          if (adb.prepare('SELECT COUNT(*) AS c FROM departments WHERE parent_id = ?').get(cur.id).c) return ok(400, { error: `Không xóa được "${cur.name}": còn tổ chức / cơ quan bên dưới.` });
          if (adb.prepare('SELECT COUNT(*) AS c FROM departments WHERE level = 1').get().c <= 1) return ok(400, { error: 'Không xóa được cơ quan cấp 1 duy nhất.' });
          adb.prepare('DELETE FROM departments WHERE id = ?').run(cur.id); A('department_delete', `Cấp 1: ${cur.name}`); return ok(200, { deleted: cur.id });
        }
        if (org.list().length <= 1) return ok(400, { error: 'Không xóa được tổ chức duy nhất.' });
        const why = org.notEmpty(cur.id); if (why) return ok(400, { error: `Không xóa được "${cur.name}": ${why}.` });
        org.dropTemplate(cur.id); adb.prepare('DELETE FROM departments WHERE id = ?').run(cur.id); A('department_delete', `Tổ chức: ${cur.name}`);
        return ok(200, { deleted: cur.id });
      }
      const b = await readBody(req), nm = String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 150), sh = String('short_name' in b ? b.short_name ?? '' : cur.short_name).replace(/\s+/g, ' ').trim().slice(0, 40);
      if (!nm) return ok(400, { error: 'Tên không được để trống' });
      let ac = cur.asset_code || '';   // Lần 166: mã viết tắt trong MÃ TÀI SẢN (chỉ nút tổ chức; chữ thường không dấu + số, duy nhất giữa các tổ chức)
      if (cur.level === 2 && 'asset_code' in b) {
        ac = String(b.asset_code ?? '').toLowerCase().replace(/\s+/g, '');
        if (ac && !/^[a-z0-9]{2,12}$/.test(ac)) return ok(400, { error: 'Mã tài sản của tổ chức chỉ gồm chữ thường không dấu và số, 2–12 ký tự (vd: skhcn).' });
        if (ac && adb.prepare('SELECT 1 FROM departments WHERE asset_code = ? AND id <> ?').get(ac, cur.id)) return ok(409, { error: `Mã "${ac}" đã được tổ chức khác dùng.` });
      }
      adb.prepare('UPDATE departments SET name = ?, short_name = ?, asset_code = ? WHERE id = ?').run(nm, sh, ac, cur.id);
      A('department_update', `${cur.level === 1 ? 'Cấp tỉnh' : 'Tổ chức'}: ${cur.name} → ${nm}${sh ? ` (${sh})` : ''}${ac !== (cur.asset_code || '') ? ` · mã tài sản: ${ac || '(trống)'}` : ''}`);
      return ok(200, adb.prepare('SELECT * FROM departments WHERE id = ?').get(cur.id));
    }
    // Quản trị viên phòng: chỉ thêm / sửa / xóa phòng con của đơn vị mình (không sửa chính phòng / đơn vị của mình — việc của root)
    const myNode = root ? null : (auth.nodeOf(me) || {}).id || null;   // nút của quản trị viên (quản trị viên cấp tổ chức: nút cấp 2 của tổ chức)
    if (!root && cur && cur.id === myNode) return ok(403, { error: 'Phòng / đơn vị của bạn chỉ quản trị hệ thống (root) sửa được. Bạn quản lý được các phòng con.' });
    if (!root && !cur && !auth.canHaveChild(adb.prepare('SELECT level FROM departments WHERE id = ?').get(myNode)))
      return ok(403, { error: `Nút của bạn đã ở cấp sâu nhất (tối đa ${auth.MAX_LEVEL} cấp), không thêm được nút con.` });
    if (m === 'DELETE') {
      const n = adb.prepare('SELECT COUNT(*) AS c FROM duties WHERE department_id = ?').get(id).c;
      const nu = adb.prepare('SELECT COUNT(*) AS c FROM users WHERE department_id = ?').get(id).c;
      if (nu) return ok(400, { error: `Phòng "${cur.name}" còn ${nu} tài khoản, hãy chuyển họ sang phòng khác trước` });
      if (n) return ok(400, { error: `Còn ${n} lĩnh vực thuộc "${cur.name}". Chuyển các lĩnh vực sang phòng khác rồi mới xóa được.` });
      const nc = adb.prepare('SELECT COUNT(*) AS c FROM departments WHERE parent_id = ?').get(id).c;
      if (nc) return ok(400, { error: `"${cur.name}" còn ${nc} phòng trực thuộc. Xóa hoặc chuyển các phòng đó trước.` });
      adb.prepare('DELETE FROM departments WHERE id = ?').run(id); A('department_delete', cur.name); return ok(200, { deleted: id });
    }
    const body = await readBody(req);
    if (m === 'POST' && root && (body.kind === 'so' || body.kind === 'tinh')) { // thêm CƠ QUAN CẤP 1 (UBND tỉnh, HĐND tỉnh, Tỉnh ủy…) hoặc TỔ CHỨC (cấp 2) dưới một cơ quan cấp 1 — tổ chức mới rỗng + bộ mẫu nhân từ tổ chức mặc định
      const name = String(body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 150), short = String(body.short_name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (!name) return ok(400, { error: 'Tên không được để trống' });
      if (body.kind === 'tinh') {
        if (adb.prepare('SELECT name FROM departments WHERE level = 1').all().some(o => nk(o.name) === nk(name))) return ok(409, { error: `Đã có cơ quan cấp 1 "${name}"` });
        const nid = adb.prepare("INSERT INTO departments (name, short_name, kind, parent_id, level, sort_order, created_at) VALUES (?, ?, 'tinh', NULL, 1, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM departments), ?)").run(name, short, Date.now()).lastInsertRowid;
        A('department_create', `Cấp 1: ${name}`); return ok(201, adb.prepare('SELECT * FROM departments WHERE id = ?').get(nid));
      }
      const l1 = body.parent_id ? adb.prepare('SELECT id FROM departments WHERE id = ? AND level = 1').get(+body.parent_id) : adb.prepare('SELECT id FROM departments WHERE level = 1 ORDER BY sort_order, id').get();
      if (!l1) return ok(400, { error: 'Hãy chọn cơ quan cấp 1 (UBND tỉnh…) cho tổ chức này' });
      if (org.list().some(o => nk(o.name) === nk(name))) return ok(409, { error: `Đã có tổ chức "${name}"` });
      const id = makeOrg(name, short, l1.id); A('department_create', `Tổ chức: ${name}`);
      return ok(201, adb.prepare('SELECT * FROM departments WHERE id = ?').get(id));
    }
    if (!root && (body.kind === 'so' || body.kind === 'tinh')) return ok(403, ROOT_ONLY);   // thêm tổ chức / cơ quan cấp 1: chỉ root (không để rơi xuống đường thêm nút con)
    if (!root) {
      const sub = auth.deptSubtree(myNode), want = body.parent_id === '' || body.parent_id == null ? null : +body.parent_id;
      if (want != null && !sub.includes(want)) return ok(403, { error: 'Chỉ thêm / chuyển nút trong nhánh của bạn.' });   // trước đây lặng lẽ đổi về nút của mình; nay từ chối rõ ràng
      if (want == null && !cur) body.parent_id = myDep;
    } // quản trị viên: nút con của nút mình hoặc của nút cấp dưới của mình (Lần 265: mọi cấp)
    if (cur && (body.move === 'up' || body.move === 'down')) { // đổi chỗ với phòng liền trên / dưới trong cùng cấp cha
      const all = adb.prepare('SELECT id FROM departments WHERE parent_id IS ? ORDER BY sort_order, id').all(cur.parent_id ?? null).map(x => x.id), i = all.indexOf(id), j = body.move === 'up' ? i - 1 : i + 1;
      if (j >= 0 && j < all.length) { [all[i], all[j]] = [all[j], all[i]]; const set = adb.prepare('UPDATE departments SET sort_order = ? WHERE id = ?'); all.forEach((x, k) => set.run(k + 1, x)); }
      return ok(200, { ok: true });
    }
    const name = String(body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 150);
    const short = String('short_name' in body ? body.short_name ?? '' : cur ? cur.short_name : '').replace(/\s+/g, ' ').trim().slice(0, 40); // tên viết tắt hiện ở thanh bên
    if (!name) return ok(400, { error: 'Tên phòng không được để trống' });
    // Loại: phòng / văn phòng ('phong') hoặc đơn vị trực thuộc ('donvi'). Cấp cha: trống = trực thuộc Tổ chức; chỉ đơn vị trực thuộc Tổ chức mới có phòng con (cây 2 cấp)
    const kind = cur ? cur.kind : 'phong';   // Lần 265: `kind` không còn ý nghĩa (cấp tính theo cây); giữ cột cho dữ liệu cũ
    // Lần 136: phòng thuộc thẳng tổ chức có cha THẬT là nút tổ chức (cha trống từ giao diện / mã cũ = nút tổ chức)
    // Cha trống = nút tổ chức của người thao tác: admin — tổ chức mình; root — tổ chức chỉ định (body.org_id), hoặc tổ chức của phòng đang sửa, hoặc tổ chức đang xem (Lần 141)
    const SO = root ? ((+body.org_id && org.list().some(o => o.id === +body.org_id) ? +body.org_id : null) || (cur && cur.org_id) || org.mine(me)) : org.mine(me);
    const parent = 'parent_id' in body ? (body.parent_id === '' || body.parent_id == null ? SO : +body.parent_id) : cur ? cur.parent_id ?? SO : SO;
    let pr = null;
    if (parent !== SO) {   // cấp trên là MỘT NÚT BẤT KỲ trong cùng tổ chức (không còn luật "chỉ đơn vị trực thuộc"); không chuyển vào chính nhánh con của mình
      pr = adb.prepare('SELECT * FROM departments WHERE id = ?').get(parent);
      if (!pr || pr.id === id || pr.level < 3 || pr.org_id !== SO) return ok(400, { error: 'Cấp trên không hợp lệ: phải là một nút trong cùng tổ chức.' });
      if (cur && auth.deptSubtree(cur.id).includes(pr.id)) return ok(400, { error: 'Không chuyển được một nút vào chính nhánh con của nó.' });
    }
    const level = parent === SO ? 3 : pr.level + 1;
    if (level > auth.MAX_LEVEL) return ok(400, { error: `Cây tổ chức chỉ sâu tối đa ${auth.MAX_LEVEL} cấp.` });
    if (cur) { const deepest = Math.max(...auth.deptSubtree(cur.id).map(x => (adb.prepare('SELECT level FROM departments WHERE id = ?').get(x) || { level: cur.level }).level)); if (level + (deepest - cur.level) > auth.MAX_LEVEL) return ok(400, { error: `Chuyển nút này (cùng các nút con) sẽ vượt quá ${auth.MAX_LEVEL} cấp.` }); }
    if (adb.prepare('SELECT 1 FROM departments WHERE name = ? AND parent_id IS ? AND id <> ?').get(name, parent, id || 0)) return ok(409, { error: `Cùng cấp này đã có "${name}"` });
    // Nguồn nhiệm vụ: 'sheet' | 'web'; phòng của đơn vị được để trống (= theo đơn vị). Trực thuộc Tổ chức mà để trống → web
    let src = 'task_source' in body ? body.task_source : cur ? cur.task_source : null;
    src = src === 'sheet' || src === 'web' ? src : parent !== SO ? null : 'web';
    // Quy tắc người dùng chốt (09/11/2026): CHỈ Phòng Chuyển đổi số của Sở KH&CN lấy nhiệm vụ từ Google Sheet; MỌI phòng / đơn vị / tổ chức khác nhập nhiệm vụ trên web
    if (src === 'sheet' && !(parent === SO && SO === org.defaultOrgId() && name === cfg.DEPARTMENT_SEED)) return ok(400, { error: `Chỉ "${cfg.DEPARTMENT_SEED}" của tổ chức đầu tiên lấy nhiệm vụ từ Google Sheet; mọi phòng / đơn vị khác nhập nhiệm vụ trên web.` });
    const dorg = parent === SO ? SO : pr.org_id;
    if (cur && cur.org_id != null && dorg != null && cur.org_id !== dorg) return ok(400, { error: 'Không chuyển được phòng / đơn vị sang tổ chức khác.' });
    const nid = m === 'POST' ? adb.prepare('INSERT INTO departments (name, short_name, kind, parent_id, level, org_id, task_source, created_at, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM departments))').run(name, short, kind, parent, level, dorg, src, Date.now()).lastInsertRowid
      : (adb.prepare('UPDATE departments SET name = ?, short_name = ?, kind = ?, parent_id = ?, level = ?, org_id = ?, task_source = ? WHERE id = ?').run(name, short, kind, parent, level, dorg, src, id), auth.relevel(id), id);   // cấp con cháu tính lại theo cấp mới
    A(m === 'POST' ? 'department_create' : 'department_update', (auth.deptLabel(nid) || name) + (short ? ` (${short})` : '') + ` • nhiệm vụ: ${auth.taskSource(nid) === 'sheet' ? 'Google Sheet' : 'nhập trên web'}${src ? '' : ' (theo đơn vị)'}`);
    return ok(m === 'POST' ? 201 : 200, adb.prepare('SELECT * FROM departments WHERE id = ?').get(nid));
  }

  // ===== Chức vụ (thuộc phòng nào) =====
  /** Quản trị viên phòng sửa được chức vụ chỉ thuộc phòng trong phạm vi mình (không dùng chung, không cấp tổ chức) */
  const posMine = x => root || (!!x && !x.at_so && x.department_ids.length > 0 && x.department_ids.every(inSc));
  if (p === '/api/admin/positions' && m === 'GET') {
    const used = new Map(adb.prepare("SELECT lower(position) AS k, COUNT(*) AS c FROM users WHERE position <> '' GROUP BY lower(position)").all().map(r => [r.k, r.c]));
    const seeD = new Set(adb.prepare('SELECT id FROM departments WHERE level >= 3').all().map(x => x.id).filter(inSc));   // không lộ liên kết phòng của tổ chức khác
    return ok(200, auth.positionList(me).map(x => ({ ...x, scoped: x.department_ids.length > 0, department_ids: root ? x.department_ids : x.department_ids.filter(d => seeD.has(d)), users: used.get(x.name.toLowerCase()) || 0, editable: posMine(x), scopeEditable: x.org_id == null })));   // scopeEditable: chức vụ dùng chung — quản trị viên tổ chức chọn phòng của tổ chức mình
  }
  const om = p.match(/^\/api\/admin\/positions(?:\/(\d+))?$/);
  if (om && ['POST', 'PATCH', 'DELETE'].includes(m)) {
    const id = om[1] && +om[1], cur = id ? adb.prepare('SELECT * FROM positions WHERE id = ?').get(id) : null;
    if (id ? !cur || cur.name.toLowerCase() === auth.SYS_POSITION.toLowerCase() || (cur.org_id == null ? !(root || m === 'PATCH' || m === 'DELETE') : !org.ok(me, cur)) : m !== 'POST') return ok(404, { error: 'Không tìm thấy chức vụ' });   // org_id NULL = chức vụ dùng chung của mọi tổ chức (chỉ root sửa)
    if (cur && !root && cur.branch_id != null && cur.branch_id !== auth.branchOfOrg(org.mine(me))) return ok(404, { error: 'Không tìm thấy chức vụ' });   // Lần 156: chức vụ của nhánh cấp 1 khác
    const sharedPos = !!cur && cur.org_id == null;   // Lần 143: danh mục chung — root sửa tên / cấp tổ chức / xóa; quản trị viên tổ chức chỉ chọn PHÒNG CỦA SỞ MÌNH dùng chức vụ này (PATCH department_ids)
    if (cur && !root && sharedPos && m !== 'PATCH') return ok(403, { error: 'Chức vụ dùng chung: chỉ quản trị hệ thống (root) xóa / đổi tên được. Bạn chọn được phòng của tổ chức mình dùng chức vụ này (nút Sửa).' });
    if (cur && !(sharedPos && !root) && !posMine(auth.positionList(me).find(x => x.id === cur.id))) return ok(403, { error: 'Chức vụ của phòng khác / cấp tổ chức: chỉ quản trị hệ thống (root) sửa được.' });
    const nUsers = () => (cur.org_id == null ? adb.prepare('SELECT COUNT(*) AS c FROM users WHERE position = ? COLLATE NOCASE').get(cur.name) : adb.prepare('SELECT COUNT(*) AS c FROM users WHERE position = ? COLLATE NOCASE AND org_id IS ?').get(cur.name, cur.org_id)).c;
    if (m === 'DELETE') {
      const n = nUsers();
      if (n) return ok(400, { error: `Còn ${n} tài khoản giữ chức vụ "${cur.name}". Đổi chức vụ cho họ (tab Tài khoản) rồi mới xóa được.` });
      adb.prepare('DELETE FROM positions WHERE id = ?').run(id); A('position_delete', cur.name); return ok(200, { deleted: id });
    }
    const body = await readBody(req);
    if (cur && (body.move === 'up' || body.move === 'down')) { // đổi chỗ với chức vụ liền trên / dưới
      if (!root) return ok(403, ROOT_ONLY); // thứ tự chung cho mọi phòng
      const all = adb.prepare('SELECT id FROM positions WHERE name <> ? COLLATE NOCASE ORDER BY sort_order, id').all(auth.SYS_POSITION).map(x => x.id), i = all.indexOf(id), j = body.move === 'up' ? i - 1 : i + 1;
      if (j >= 0 && j < all.length) { [all[i], all[j]] = [all[j], all[i]]; const set = adb.prepare('UPDATE positions SET sort_order = ? WHERE id = ?'); all.forEach((x, k) => set.run(k + 1, x)); }
      return ok(200, { ok: true });
    }
    if (sharedPos && !root) { // chỉ thay liên kết với phòng TRONG PHẠM VI quản trị của mình; tên, cấp tổ chức, liên kết ở phòng khác / tổ chức khác giữ nguyên
      if (!Array.isArray(body.department_ids)) return ok(400, { error: 'Quản trị viên tổ chức chỉ chọn được phòng dùng chức vụ dùng chung (department_ids); tên chỉ quản trị hệ thống đổi.' });
      const mineD = adb.prepare('SELECT id FROM departments WHERE level >= 3').all().map(x => x.id).filter(inSc), set = new Set(mineD);
      const want = [...new Set((Array.isArray(body.department_ids) ? body.department_ids : []).map(Number))].filter(x => set.has(x));
      adb.exec('BEGIN');
      try {
        if (mineD.length) adb.prepare(`DELETE FROM position_departments WHERE position_id = ? AND department_id IN (${mineD.map(() => '?').join(',')})`).run(cur.id, ...mineD);
        const ins = adb.prepare('INSERT INTO position_departments (position_id, department_id) VALUES (?, ?)'); want.forEach(d => ins.run(cur.id, d));
        adb.exec('COMMIT');
      } catch (e) { adb.exec('ROLLBACK'); throw e; }
      A('position_update', `${cur.name} • phạm vi ở phòng của tổ chức mình: ${want.map(d => (adb.prepare('SELECT name FROM departments WHERE id = ?').get(d) || {}).name).join(', ') || '(không phòng nào)'}`);
      return ok(200, auth.positionList(me).find(x => x.id === cur.id));
    }
    const name = String(body.name ?? (cur ? cur.name : '')).replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!name) return ok(400, { error: 'Tên chức vụ không được để trống' });
    const atSo = 'at_so' in body ? (body.at_so && body.at_so !== '0' ? 1 : 0) : cur ? cur.at_so : 0;
    // Dùng ở đâu: cấp tổ chức (atSo) và / hoặc các phòng; không tick gì = dùng chung mọi nơi
    const valid = new Set(adb.prepare('SELECT id FROM departments WHERE level >= 3').all().map(x => x.id));
    const deps = 'department_ids' in body ? [...new Set((Array.isArray(body.department_ids) ? body.department_ids : []).map(Number))].filter(x => valid.has(x)) : null;
    // Lần 143: root tạo = DANH MỤC CHUNG toàn tỉnh (org_id NULL, tên không trùng bất kỳ chức vụ nào); quản trị viên tổ chức tạo = chức vụ riêng của tổ chức (không trùng trong tổ chức và với danh mục chung)
    const porg = cur ? cur.org_id : (root ? null : ((deps && deps.length ? (auth.orgOfDept(deps[0]) || {}).id : null) ?? org.mine(me)));
    if (porg == null ? adb.prepare('SELECT 1 FROM positions WHERE name = ? COLLATE NOCASE AND id <> ?').get(name, id || 0) : adb.prepare('SELECT 1 FROM positions WHERE name = ? COLLATE NOCASE AND id <> ? AND (org_id IS ? OR org_id IS NULL)').get(name, id || 0, porg))
      return ok(409, { error: `Đã có chức vụ "${name}"` });
    // Quản trị viên phòng: chức vụ chỉ thuộc các phòng trong phạm vi, không cấp tổ chức
    if (!root && (atSo || !(deps || (cur ? auth.positionList(me).find(x => x.id === cur.id).department_ids : [])).length || (deps || []).some(x => !inSc(x))))
      return ok(400, { error: 'Chức vụ phải thuộc ít nhất một phòng trong phạm vi quản trị của bạn, không tick "Cấp tổ chức".' });
    // Lần 156: chức vụ chỉ có ở một nhánh cấp 1 (root đặt; 0 / rỗng = mọi nhánh). Người khác giữ nguyên
    let branch = cur ? cur.branch_id : null;
    if (root && 'branch_id' in body) {
      const b = +body.branch_id || 0;
      if (b && !adb.prepare('SELECT 1 FROM departments WHERE id = ? AND level = 1').get(b)) return ok(400, { error: 'Nhánh tổ chức cấp 1 không hợp lệ' });
      branch = b || null;
    }
    let pid = id;
    adb.exec('BEGIN');
    try {
      if (m === 'POST') pid = adb.prepare('INSERT INTO positions (name, at_so, sort_order, created_at, org_id, branch_id) VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM positions), ?, ?, ?)').run(name, atSo, Date.now(), porg, branch).lastInsertRowid;
      else {
        adb.prepare('UPDATE positions SET name = ?, at_so = ?, org_id = ?, branch_id = ? WHERE id = ?').run(name, atSo, porg, branch, id);
        if (name !== cur.name) { if (cur.org_id == null) adb.prepare('UPDATE users SET position = ?, updated_at = ? WHERE position = ? COLLATE NOCASE').run(name, Date.now(), cur.name); else adb.prepare('UPDATE users SET position = ?, updated_at = ? WHERE position = ? COLLATE NOCASE AND org_id IS ?').run(name, Date.now(), cur.name, cur.org_id); } // tài khoản giữ chức vụ này đổi tên theo
      }
      if (deps) {
        // chức vụ dùng chung có liên kết ở NHIỀU tổ chức: chỉ thay liên kết của tổ chức được chọn (scope_org); scope_org = 0 → xóa hết liên kết ở mọi tổ chức (dùng chung mọi nơi)
        const scopeOrg = cur && cur.org_id == null ? (+body.scope_org === 0 && 'scope_org' in body ? 0 : (+body.scope_org || org.mine(me))) : -1;
        const inOrg = scopeOrg > 0 ? new Set(adb.prepare('SELECT id FROM departments WHERE level >= 3 AND org_id = ?').all(scopeOrg).map(x => x.id)) : null;
        if (inOrg) { const ids = [...inOrg]; if (ids.length) adb.prepare(`DELETE FROM position_departments WHERE position_id = ? AND department_id IN (${ids.map(() => '?').join(',')})`).run(pid, ...ids); }
        else adb.prepare('DELETE FROM position_departments WHERE position_id = ?').run(pid);
        const ins = adb.prepare('INSERT INTO position_departments (position_id, department_id) VALUES (?, ?)');
        deps.filter(d => !inOrg || inOrg.has(d)).forEach(d => ins.run(pid, d));
      }
      adb.exec('COMMIT');
    } catch (e) { adb.exec('ROLLBACK'); throw e; }
    const where = [atSo ? 'Cấp tổ chức' : '', ...(deps || []).map(d => adb.prepare('SELECT name FROM departments WHERE id = ?').get(d).name)].filter(Boolean).join(', ');
    A(m === 'POST' ? 'position_create' : 'position_update', `${cur && name !== cur.name ? cur.name + ' → ' : ''}${name} • ${where || 'dùng chung mọi nơi'}`);
    return ok(m === 'POST' ? 201 : 200, auth.positionList(me).find(x => x.id === pid) || adb.prepare('SELECT * FROM positions WHERE id = ?').get(pid));   // root đang xem tổ chức khác nhánh: chức vụ vừa tạo không nằm trong danh sách đã lọc
  }

  // ===== Token VGCA (Lần 76): danh sách token được đăng nhập toàn quyền của các quản trị viên. Chỉ phiên token (tier.js không cho phiên OTP), chỉ root =====
  if (p.startsWith('/api/admin/tokens') && !root) return ok(403, ROOT_ONLY);
  if (p === '/api/admin/tokens' && m === 'GET') {
    const names = new Map(adb.prepare("SELECT id, username, full_name FROM users WHERE role IN ('root', 'admin')").all().map(u => [u.id, u]));
    const used = adb.prepare('SELECT token_id, COUNT(*) AS c FROM sessions WHERE token_id IS NOT NULL AND expires_at > ? GROUP BY token_id').all(Date.now());
    const live = new Map(used.map(x => [x.token_id, x.c]));
    return ok(200, { admins: [...names.values()].map(u => ({ id: u.id, username: u.username, fullName: u.full_name || u.username })), currentToken: me.tokenId || null,
      crl: tokenwatch.status(),
      tokens: adb.prepare('SELECT id, user_id, subject, serial, issuer, valid_from, valid_to, added_at, added_by, via, last_used_at, revoked_at, crl_checked_at FROM user_tokens ORDER BY user_id, valid_to DESC').all()
        .map(t => ({ ...t, username: (names.get(t.user_id) || {}).username || '?', sessions: live.get(t.id) || 0 })) });
  }
  if (p === '/api/admin/tokens/check' && m === 'POST') { // "Kiểm tra ngay": tải CRL mới, kiểm thu hồi + nhắc hạn
    const r = await tokenwatch.run(true);
    A('token_check', `Kiểm thu hồi: ${r.crl.checked || 0} token${r.crl.revoked && r.crl.revoked.length ? `, BỊ THU HỒI: ${r.crl.revoked.join(', ')}` : ''}${r.crl.errors && r.crl.errors.length ? ` — lỗi: ${r.crl.errors.join('; ')}` : ''}`);
    return ok(200, r);
  }
  const tokenOwner = id => { const u = getUser(+id); return u && auth.ADMINS.includes(u.role) ? u : null; };
  if (p === '/api/admin/tokens' && m === 'POST') { // nhập file chứng thư (.crt / .cer, base64 hoặc PEM) — đăng nhập vẫn phải có token thật (khóa bí mật) mới ký được
    const d = await readBody(req), u = tokenOwner(d.user_id); if (!u) return ok(400, { error: 'Hãy chọn tài khoản quản trị viên.' });
    const cert = vgca.readCert(d.cert), bad = await auth.tokenCertProblem(cert); if (bad) return ok(400, { error: bad });
    auth.addToken(u.id, cert, me.username, 'file'); tokenwatch.run().catch(() => {}); // kiểm thu hồi ngay token vừa thêm (chạy nền)
    A('token_add', `${u.username}: thêm token (file) ${cert.subject.replace(/\n/g, ', ')} — serial ${cert.serialNumber}`);
    return ok(201, { ok: true });
  }
  if (p === '/api/admin/tokens/challenge' && m === 'POST') { // thêm token đang cắm: ký mã thử thách → chứng minh có token thật
    for (const [k, v] of tokenCh) if (Date.now() - v.at > TOKEN_CH_MS) tokenCh.delete(k);
    const ch = crypto.randomBytes(32); tokenCh.set(me.sid, { ch, at: Date.now() });
    return ok(200, { hash: vgca.sha256(ch).toString('base64') });
  }
  if (p === '/api/admin/tokens/sign' && m === 'POST') {
    const d = await readBody(req), t = tokenCh.get(me.sid); tokenCh.delete(me.sid);
    if (!t || Date.now() - t.at > TOKEN_CH_MS) return ok(400, { error: 'Hết thời gian, hãy bấm thêm lại.' });
    const u = tokenOwner(d.user_id); if (!u) return ok(400, { error: 'Hãy chọn tài khoản quản trị viên.' });
    const r = await auth.tokenCheck(null, t.ch, d.signature, d.cert); if (!r.ok) return ok(400, { error: r.error });
    auth.addToken(u.id, r.cert, me.username, 'sign'); tokenwatch.run().catch(() => {});
    A('token_add', `${u.username}: thêm token (ký bằng token đang cắm) ${r.cert.subject.replace(/\n/g, ', ')} — serial ${r.cert.serialNumber}`);
    return ok(201, { ok: true });
  }
  const tm = p.match(/^\/api\/admin\/tokens\/(\d+)$/);
  if (tm && m === 'DELETE') {
    const t = auth.removeToken(+tm[1]); if (!t) return ok(404, { error: 'Token không còn trong danh sách' });
    const u = getUser(t.user_id);
    A('token_remove', `${u ? u.username : '?'}: gỡ token ${t.subject} — serial ${t.serial}${t.closed ? ` (đóng ${t.closed} phiên đăng nhập bằng token này)` : ''}`);
    return ok(200, { deleted: t.id, closed: t.closed });
  }

  // ===== Phiên đăng nhập =====
  const userMap = () => new Map(adb.prepare('SELECT id, username, role, department_id, org_id FROM users').all().map(u => [u.id, u]));
  if (p === '/api/admin/sessions' && m === 'GET') {
    const U = userMap();
    return ok(200, auth.sessionList('').all(Date.now()).filter(s => U.has(s.user_id) && sees(U.get(s.user_id))).map(s => ({ ...s, current: s.id === me.sid })));
  }
  const sm = p.match(/^\/api\/admin\/sessions\/(\d+)$/);
  if (sm && m === 'DELETE') {
    const s = adb.prepare('SELECT s.id, s.user_id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?').get(+sm[1]);
    if (!s) return ok(404, { error: 'Phiên không còn tồn tại' });
    if (s.user_id !== me.id && !manages(getUser(s.user_id))) return ok(403, NOT_MINE);
    adb.prepare('DELETE FROM sessions WHERE id = ?').run(s.id);
    A('session_close', `${s.username} (phiên #${s.id})`);
    return ok(200, { deleted: s.id });
  }

  // ===== Nhật ký =====
  const lim = Math.min(1000, Math.max(1, +new URL(req.url, 'http://x').searchParams.get('limit') || 300));
  // Quản trị viên phòng: chỉ nhật ký của người trong phạm vi (đăng nhập: theo tên đăng nhập, gồm cả khóa 'key:' / '2fa:'; hoạt động: theo người thao tác)
  if (p === '/api/admin/login-log' && m === 'GET') {
    if (root && me.activeOrg == null) return ok(200, adb.prepare('SELECT * FROM login_log ORDER BY at DESC LIMIT ?').all(lim));
    const names = new Set([...userMap().values()].filter(sees).map(u => u.username.toLowerCase()));
    return ok(200, adb.prepare('SELECT * FROM login_log ORDER BY at DESC LIMIT 20000').all().filter(r => names.has(String(r.username || '').toLowerCase().replace(/^(key|2fa):/, ''))).slice(0, lim));
  }
  if (p === '/api/admin/audit' && m === 'GET') {
    if (root && me.activeOrg == null) return ok(200, adb.prepare('SELECT * FROM audit_log ORDER BY at DESC LIMIT ?').all(lim));
    const U = userMap();
    return ok(200, adb.prepare('SELECT * FROM audit_log WHERE user_id IS NOT NULL ORDER BY at DESC LIMIT 20000').all().filter(r => U.has(r.user_id) && sees(U.get(r.user_id))).slice(0, lim));
  }

  // ===== Từ đây: Hệ thống, đồng bộ, sao lưu — chỉ root =====
  if (!root) return ok(403, ROOT_ONLY);

  // ===== Sức khỏe hệ thống (Lần 203): sao lưu gần nhất, ổ đĩa, dung lượng CSDL, lỗi gần đây, tiến trình — chỉ đọc =====
  if (p === '/api/admin/health' && m === 'GET') {
    const now = Date.now(), disk = dir => { try { const s = fs.statfsSync(dir); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch { return null; } };
    const bdir = path.resolve(__dirname, '..', '..', 'Backups', 'DB-backups'), hasB = fs.existsSync(bdir) && path.resolve(cfg.DATA_DIR) === path.resolve(__dirname, '..', 'Data');
    const stampMs = n => { const x = /-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(n); return x ? new Date(+x[1], +x[2] - 1, +x[3], +x[4], +x[5], +x[6]).getTime() : null; };
    const latest = pre => { if (!hasB) return null; const l = fs.readdirSync(bdir).filter(n => n.startsWith(pre + '-')).sort(); const n = l[l.length - 1]; return n ? { name: n, at: stampMs(n), count: l.length } : null; };
    const dirSize = d => { let t = 0; try { for (const f of fs.readdirSync(d)) { const q = path.join(d, f), s = fs.statSync(q); t += s.isDirectory() ? dirSize(q) : s.size; } } catch { /* bỏ qua */ } return t; };
    let errors = [], logSize = 0; const lf = path.join(cfg.DATA_DIR, 'logs', 'server.log');
    try {
      const st = fs.statSync(lf); logSize = st.size; const fd = fs.openSync(lf, 'r'), len = Math.min(st.size, 600000), buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, st.size - len); fs.closeSync(fd);
      errors = buf.toString('utf8').split(/\r?\n/).filter(l => /Lỗi|lỗi|Error|không đồng bộ|không gửi|crash|uncaught/i.test(l)).slice(-12).map(l => l.slice(0, 300));
    } catch { /* chưa có nhật ký */ }
    const m0 = process.memoryUsage(), meta = Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map(r => [r.key, r.value]));
    return ok(200, {
      now, backups: { dir: hasB ? bdir : null, daily: latest('daily'), predeploy: latest('predeploy'), size: hasB ? dirSize(bdir) : 0, disk: hasB ? disk(bdir) : null },
      disk: disk(cfg.DATA_DIR), dbs: { data: fileSize(path.join(cfg.DATA_DIR, 'data.db')), accounts: fileSize(cfg.ACCOUNTS_DB), finance: fileSize(path.join(cfg.DATA_DIR, 'finance.db')) },
      attachments: attachments.stats(), errors, logSize, rss: m0.rss, uptime: Math.round(process.uptime()), node: process.version,
      syncedAt: meta.tasks_synced_at || null, digest: reminders.status(), assetAlertDate: meta.assets_alert_date || null,
      standby: await standbyInfo.info()
    });
  }
  // ===== Kiểm tra server (Lần 400): khám máy server thật (Tailscale, SSH, màn hình xanh / tắt đột ngột, ổ đĩa, RAM, mạng, link công khai) — mất tới ~1 phút =====
  if (p === '/api/admin/server-check' && m === 'POST') return ok(200, await require('./server-check').check());
  // ===== Bản thử (test-91 trên laptop): root bấm "Mở bản thử" → cấp VÉ ngắn hạn (120 giây, dùng một lần) ký HMAC bằng Data/test-bridge.key; bản thử kiểm vé rồi cấp phiên root. Không có khóa (hoặc đang là bản thử) → tắt =====
  if (p === '/api/admin/test-ticket' && (m === 'GET' || m === 'POST')) {
    if (!root) return ok(403, { error: 'Chỉ root mở được bản thử.' });
    let key = ''; try { key = process.env.BITDESK_TEST ? '' : fs.readFileSync(path.join(cfg.DATA_DIR, 'test-bridge.key'), 'utf8').trim(); } catch { }
    if (m === 'GET') return ok(200, { enabled: !!key });
    if (!key) return ok(404, { error: 'Chưa bật bản thử trên máy này.' });
    const body = Buffer.from(JSON.stringify({ u: 'root', n: crypto.randomBytes(12).toString('hex'), exp: Date.now() + 90000 })).toString('base64url');
    A('test_ticket', 'Mở bản thử');
    return ok(200, { url: (cfg.TEST_URL || 'https://bitdesktest.bitdxstudio.com') + '/test-bridge?t=' + body + '.' + crypto.createHmac('sha256', key).update(body).digest('base64url') });
  }
  // ===== Trang root (rootbit.bitdxstudio.com): root bấm "Mở trang root" → VÉ 60 giây, dùng một lần, ký HMAC bằng Data/root-bridge.key (tự tạo lần đầu).
  // rootbit kiểm vé rồi tự cấp phiên riêng (cookie gắn với rootbit) → không phải đăng nhập lại. Phiên OTP không gọi được (ngoài tier.js ALLOW) =====
  if (p === '/api/admin/root-ticket' && (m === 'GET' || m === 'POST')) {
    if (!root) return ok(403, { error: 'Chỉ root mở được trang root.' });
    if (m === 'GET') return ok(200, { enabled: true });
    const kf = path.join(cfg.DATA_DIR, 'root-bridge.key');
    let key = ''; try { key = fs.readFileSync(kf, 'utf8').trim(); } catch { }
    if (key.length < 32) { key = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(kf, key, { mode: 0o600 }); }
    const body = Buffer.from(JSON.stringify({ k: 'ticket', u: 'root', n: crypto.randomBytes(12).toString('hex'), exp: Date.now() + 60000 })).toString('base64url');
    A('root_ticket', 'Mở trang root');
    return ok(200, { url: (process.env.ROOTBIT_URL || 'https://rootbit.bitdxstudio.com') + '/bridge?t=' + body + '.' + crypto.createHmac('sha256', key).update(body).digest('base64url') });
  }
  // ===== Hệ thống =====
  if (p === '/api/admin/system' && m === 'GET') {
    const c = (d, sql) => d.prepare(sql).get().c, meta = Object.fromEntries(db.prepare('SELECT key, value FROM meta').all().map(r => [r.key, r.value]));
    return ok(200, {
      counts: {
        users: c(adb, 'SELECT COUNT(*) AS c FROM users'), activeUsers: c(adb, 'SELECT COUNT(*) AS c FROM users WHERE active = 1'),
        admins: activeAdmins(), withKey: c(adb, "SELECT COUNT(*) AS c FROM users WHERE admin_key_hash IS NOT NULL AND role NOT IN ('root', 'admin')"),
        sessions: adb.prepare('SELECT COUNT(*) AS c FROM sessions WHERE expires_at > ?').get(Date.now()).c,
        cts: c(db, require('./db').qltsMigrated() ? "SELECT COUNT(*) AS c FROM assets WHERE group_key = 'cks'" : 'SELECT COUNT(*) AS c FROM cts'), tasks: c(db, 'SELECT COUNT(*) AS c FROM tasks'),
        fields: c(db, 'SELECT COUNT(*) AS c FROM fields'), units: c(db, 'SELECT COUNT(*) AS c FROM units')
      },
      tasksSyncedAt: meta.tasks_synced_at || null, sheetWrite: sheetWrite.status(), attachments: attachments.stats(), digest: reminders.status(),
      files: { data: fileSize(path.join(cfg.DATA_DIR, 'data.db')), accounts: fileSize(cfg.ACCOUNTS_DB) },
      dataDir: cfg.DATA_DIR, node: process.version, platform: `${os.type()} ${os.release()}`, uptime: Math.round(process.uptime()),
      config: { host: cfg.HOST, port: cfg.PORT, sessionMaxHours: cfg.SESSION_MAX_HOURS, sessionGraceMin: cfg.SESSION_GRACE_MIN, sessionIdleMin: cfg.SESSION_IDLE_MIN, loginMaxFails: cfg.LOGIN_MAX_FAILS,
        loginWindowMin: cfg.LOGIN_WINDOW_MIN, loginLockMin: cfg.LOGIN_LOCK_MIN, tempPasswordHours: cfg.TEMP_PASSWORD_HOURS, keyUnlockMin: cfg.KEY_UNLOCK_MIN, syncMinutes: cfg.SYNC_MINUTES, sheetId: cfg.SHEET_ID }
    });
  }
  if (p === '/api/admin/sheet-write' && m === 'POST') { // ghi toàn bộ Ưu tiên / Danh mục / Reject lên sheet
    if (!sheetWrite.enabled()) return ok(400, { error: 'Chưa cấu hình SHEET_WRITE_URL và SHEET_WRITE_TOKEN trong Data/config.json' });
    const n = sheetWrite.enqueueAll(); A('sheet_write_all', `${n} nhiệm vụ`); return ok(200, { queued: n });
  }
  if (p === '/api/admin/digest' && m === 'POST') { const n = reminders.sendDigest(); A('digest', `${n} người`); return ok(200, { users: n }); } // gửi nhắc việc ngay (thay lần hằng ngày hôm nay)
  if (p === '/api/admin/sync' && m === 'POST') { const n = await syncTasks(); A('sync_tasks', `${n} nhiệm vụ`); return ok(200, { tasks: n }); }
  if (p === '/api/admin/sessions/cleanup' && m === 'POST') {
    const n = adb.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now()).changes;
    return ok(200, { deleted: n });
  }

  // Sao lưu file đính kèm: zip gồm thư mục attachments/ + danh-sach.csv (tên gốc từng file)
  if (p === '/api/admin/backup/attachments' && m === 'GET') {
    const d = new Date(), p2 = n => String(n).padStart(2, '0');
    const n = await attachments.backup(res, `attachments_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}.zip`);
    A('backup', `file đính kèm (${n} file)`);
    return true;
  }
  // Sao lưu: VACUUM INTO ra file tạm (bản chụp nhất quán kể cả khi đang ghi) rồi tải xuống
  const bm = p.match(/^\/api\/admin\/backup\/(data|accounts)$/);
  if (bm && m === 'GET') {
    const which = bm[1], src = which === 'data' ? db : adb, d = new Date(), p2 = n => String(n).padStart(2, '0');
    const name = `${which}_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}.db`;
    const tmp = path.join(os.tmpdir(), `qlcv_${process.pid}_${Date.now()}_${name}`);
    src.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    A('backup', `${which}.db`);
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${name}"` });
    const rs = fs.createReadStream(tmp); rs.pipe(res);
    rs.on('close', () => fs.unlink(tmp, () => {}));
    return true;
  }
  return ok(404, { error: 'Không có API này' });
}

module.exports = { handle };
