// server/server.js — chạy: node server.js  → mở http://localhost:3000
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const cfg = require('./config-server'), sheet = require('./sheet'), bitauto = require('./bitauto'), bitdx = require('./bitdx');
const { db, FIELDS, tx, setMeta } = require('./db');
const auth = require('./auth'), admin = require('./admin'), packages = require('./packages'), tier = require('./tier'), vgca = require('./vgca');
const chat = require('./chat'), requests = require('./requests'), sheetWrite = require('./sheet-write'), attachments = require('./attachments'), proposals = require('./proposals'), reminders = require('./reminders'), meetings = require('./meetings'), push = require('./push'), finance = require('./finance');
const assets = require('./assets'), calendar = require('./calendar'), reports = require('./reports'), gsearch = require('./search'), taskx = require('./taskx'), todos = require('./todos'), feedback = require('./feedback'), legal = require('./legal'), hts = require('./hts');   // Lần 195: QLTS — bật (cfg.QLTS) thì chuyển bảng cts sang assets NGAY lúc nạp (trước org.migrate bên dưới)
const FB_SEND = /^\/api\/feedback(\/\d+\/(files|send))?$/;   // Lần 322: nút Phản ánh — phần NGƯỜI GỬI (tạo nháp, ảnh, gửi): ai đăng nhập cũng được (kể cả chỉ QLCT, lãnh đạo cấp tỉnh)

const org = require('./org'), orgcfg = require('./orgcfg'), features = require('./features'); org.migrate();   // Lần 139: cột org_id (tổ chức) cho bảng dữ liệu — SAU khi mọi module đã tạo bảng của mình
const WEB = ['Web', 'web'].map(d => path.join(__dirname, '..', d)).find(d => fs.existsSync(d)) || path.join(__dirname, '..', 'Web');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const log = (...a) => console.log(new Date().toLocaleString('vi-VN'), ...a);

// JSON ≥ 1 KB: nén br (mức 5: nhanh, ~10 ms cho danh sách 1500 nhiệm vụ 800 KB → ~55 KB) hoặc gzip nếu trình duyệt nhận
const send = (res, code, obj) => {
  let body = Buffer.from(JSON.stringify(obj), 'utf8');
  const head = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Accept-Encoding' }, ae = String((res.req && res.req.headers['accept-encoding']) || '');
  if (body.length >= 1024 && /\b(br|gzip)\b/.test(ae)) {
    const br = /\bbr\b/.test(ae);
    body = br ? zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length } }) : zlib.gzipSync(body, { level: 6 });
    head['Content-Encoding'] = br ? 'br' : 'gzip';
  }
  res.writeHead(code, { ...head, 'Content-Length': body.length }); res.end(body);
};
/** Lỗi có thông báo dành cho người dùng (hiện nguyên văn). Lỗi khác chỉ ghi log, người dùng nhận thông báo chung — không lộ chi tiết bên trong máy chủ */
const userError = (msg, code = 400) => Object.assign(new Error(msg), { expose: true, code });
const readBody = (req, limit = 1e5) => new Promise((ok, no) => {   // limit: ảnh bìa (Lần 111) cần rộng hơn mặc định
  let s = '';
  req.on('data', c => { s += c; if (s.length > limit) { no(userError('Dữ liệu quá lớn', 413)); req.destroy(); } });
  req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch { no(userError('JSON không hợp lệ')); } });
});
const readRaw = (req, limit = 8e6) => new Promise((ok, no) => {   // thân yêu cầu dạng nhị phân (file Excel)
  const chunks = []; let n = 0;
  req.on('data', c => { n += c.length; if (n > limit) { no(userError('File quá lớn', 413)); req.destroy(); } else chunks.push(c); });
  req.on('end', () => ok(Buffer.concat(chunks))); req.on('error', no);
});
const clean = d => Object.fromEntries(FIELDS.filter(k => k in d).map(k => {
  const v = String(d[k] ?? '').trim();
  return [k, k === 'manager' ? v.replace(/\s+/g, ' ') : v];
}));
const nkey = s => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();   // so tên không phân biệt hoa/thường
// Đơn vị quản lý gõ tự do trên chứng thư: nếu chưa có trong danh mục thì tự thêm
const ensureUnit = (name, orgId) => {   // Lần 139: danh mục đơn vị riêng từng tổ chức (orgId = tổ chức của người thao tác)
  if (name && !db.prepare('SELECT name FROM units WHERE org_id IS ?').all(orgId).some(u => nkey(u.name) === nkey(name))) { try { db.prepare('INSERT INTO units (name, org_id) VALUES (?, ?)').run(name, orgId); } catch { /* tên đã có ở tổ chức khác (UNIQUE toàn cục, gỡ ở giai đoạn 2B) */ } }
};
// Quyền chỉnh sửa (thêm/sửa/xóa, import, xuất biên bản): hiện mọi quyền đều có (auth.canWrite). Người dùng đã được kiểm tra đăng nhập ở bộ xử lý chính (req.user)
const authed = req => auth.canWrite(req.user);
const NO_WRITE = 'Tài khoản của bạn chỉ có quyền xem, không được chỉnh sửa.';
// Mật khẩu thiết bị (xem/sửa, xuất biên bản, import): admin hoặc người có nhiệm vụ Chứng thư số (cfg.CTS_DUTY) luôn được;
// người khác phải nhập admin_key (auth.unlocked). Chưa được: chỉ báo có hay không có mật khẩu
const keyed = req => !tier.restricted(req.user) && (auth.hasDuty(req.user, cfg.CTS_DUTY) || auth.unlocked(req.user)); // quản trị viên phiên OTP: mật khẩu thiết bị ẩn như mọi người
const keyErr = req => tier.restricted(req.user) ? tier.NEED_TOKEN : auth.KEY_REQUIRED; // quản trị viên không có admin_key → báo cần đăng nhập bằng token
// Chức năng chứng thư số (Thống kê CTS, Chứng Thư Số, Biên bản, Danh mục đơn vị CTS, Import): admin / người phụ trách lĩnh vực CTS;
// lãnh đạo và người có quyền xem tạm thời chỉ xem (không thêm / sửa / xóa / import / xuất biên bản)
const ctsOk = u => auth.canSee(u, cfg.CTS_DUTY);
const NO_CTS = 'Chức năng chứng thư số chỉ dành cho người phụ trách lĩnh vực Chứng thư số.';
const VIEW_ONLY = 'Bạn chỉ có quyền xem lĩnh vực này, không được chỉnh sửa.';
const CTS_PAGES = ['/ca.html', '/certs.html', '/minutes.html', '/units.html'];
const QLTS_MOVED = { '/ca.html': '/taisan.html#cks/stats', '/certs.html': '/taisan.html#cks/list', '/minutes.html': '/taisan.html#cks/min', '/units.html': '/taisan.html#units' };
const isAdmin = u => auth.isAdmin(u);   // root + quản trị viên phòng / đơn vị (trang Quản trị)
const isRoot = u => auth.isRoot(u);     // quản trị hệ thống: toàn tổ chức

// ===== Danh mục nhiệm vụ theo lĩnh vực: mỗi người chỉ thấy/chọn danh mục chung + danh mục thuộc lĩnh vực mình phụ trách =====
// Một danh mục thuộc được nhiều lĩnh vực (bảng field_duties). Danh mục chưa gắn lĩnh vực nào: chỉ admin thấy
const dutyMap = () => new Map(auth.adb.prepare('SELECT id, code, name FROM duties').all().map(d => [d.id, d]));
const myDutyIds = u => new Set(u.duties.map(d => d.id));
const seeDutyIds = u => new Set([...u.duties, ...(u.viewDuties || [])].map(d => d.id)); // phụ trách + chỉ xem
/** Map field_id → [duty_id] */
const fieldLinks = () => { const m = new Map(); for (const r of db.prepare('SELECT field_id, duty_id FROM field_duties').all()) (m.get(r.field_id) || m.set(r.field_id, []).get(r.field_id)).push(r.duty_id); return m; };
// Danh mục mặc định (is_default): lĩnh vực nào cũng có → ai cũng thấy, chỉ admin sửa. own = chỉ tính lĩnh vực phụ trách (chọn danh mục cho nhiệm vụ)
const fieldVisible = (u, f, ids, own) => org.ok(u, f) && (isRoot(u) || !!f.is_default || ids.some(id => (own ? myDutyIds(u) : seeDutyIds(u)).has(id)));
/** Người thường chỉ sửa được danh mục mà mọi lĩnh vực của nó đều do mình phụ trách (không sửa danh mục dùng chung với lĩnh vực khác) */
const fieldEditable = (u, f, ids) => org.ok(u, f) && (isRoot(u) || (!f.is_default && ids.length > 0 && ids.every(id => myDutyIds(u).has(id))));
/** Mã các danh mục người này KHÔNG được thấy → ẩn luôn nhiệm vụ thuộc các danh mục đó */
const hiddenFieldCodes = (u, own) => { const L = fieldLinks(); return new Set(db.prepare(`SELECT id, code, is_default, org_id FROM fields WHERE 1 = 1${org.only(u)}`).all().filter(f => !fieldVisible(u, f, L.get(f.id) || [], own)).map(f => f.code)); };
/** Gắn lại toàn bộ lĩnh vực của một danh mục */
const setFieldDuties = (fieldId, ids) => {
  db.prepare('DELETE FROM field_duties WHERE field_id = ?').run(fieldId);
  const ins = db.prepare('INSERT OR IGNORE INTO field_duties (field_id, duty_id) VALUES (?, ?)');
  ids.forEach(d => ins.run(fieldId, d));
};

// ===== Đồng bộ nhiệm vụ: Google Sheet → SQL. Mỗi người một trang tính, tên trang tính = họ tên tài khoản (khóa: owner + stt) =====
// Chỉ đọc trang tính trùng tên một tài khoản đang hoạt động. Trang tính lỗi / rỗng / không còn → bỏ qua, KHÔNG đụng nhiệm vụ cũ của trang đó.
// Dữ liệu kế thừa (nội dung, căn cứ, kết quả, ghi chú, ngày, Done...) luôn cập nhật từ sheet.
// Dữ liệu độc lập (priority, field, reject): lấy từ sheet MỘT LẦN khi nhiệm vụ vào DB nếu bắt đầu đến hết cfg.SNAPSHOT_UNTIL;
// nhiệm vụ sau mốc vào DB với giá trị trống. Sau đó đồng bộ không bao giờ ghi đè 3 trường này.
let syncing = null;
const ownerOf = u => sheet.nameKey(u && u.fullName);
function syncOwner(owner, rows) {
  const common = ['task', 'basis', 'result', 'note', 'done', 'progress', 'start_date', 'deadline', 'dl_hour'];
  const pick = (r, keys) => Object.fromEntries(keys.map(k => [k, r[k]]));
  // Chỉ đụng nhiệm vụ nguồn sheet: nhiệm vụ nhập trên web của người trùng tên không bao giờ bị sửa / xóa
  const so = org.defaultOrgId();   // Lần 139: nhiệm vụ lấy từ Google Sheet thuộc tổ chức mặc định (sheet chỉ cấu hình cho một tổ chức)
  const ins = db.prepare(`INSERT INTO tasks (source, owner, stt, priority, field, reject, org_id, ${common.join(',')}) VALUES ('sheet', @owner, @stt, @priority, @field, @reject, ${so == null ? 'NULL' : +so}, ${common.map(c => '@' + c).join(',')})`);
  const upd = db.prepare(`UPDATE tasks SET ${common.map(c => `${c} = @${c}`).join(', ')} WHERE source = 'sheet' AND owner = @owner AND stt = @stt`);
  const have = new Set(db.prepare("SELECT stt FROM tasks WHERE source = 'sheet' AND owner = ?").all(owner).map(r => r.stt)), seen = new Set();
  let added = 0, snap = 0;
  tx(() => {
    for (const r of rows) {
      if (seen.has(r.stt)) continue; seen.add(r.stt);
      if (have.has(r.stt)) { upd.run({ owner, ...pick(r, ['stt', ...common]) }); continue; }
      const fromSheet = !(r.start_date > cfg.SNAPSHOT_UNTIL); // ngày trống cũng coi là nhiệm vụ cũ
      ins.run({ owner, ...pick(r, ['stt', ...common]), priority: fromSheet ? r.priority : '', field: fromSheet ? r.field : '', reject: fromSheet ? r.reject : 0 });
      added++; if (fromSheet) snap++;
    }
    const del = db.prepare("DELETE FROM tasks WHERE source = 'sheet' AND owner = ? AND stt = ?");
    have.forEach(stt => { if (!seen.has(stt)) del.run(owner, stt); });
  });
  log(`Đồng bộ "${owner}": ${seen.size} nhiệm vụ` + (added ? ` (mới ${added}, trong đó snapshot từ sheet ${snap})` : ''));
  return seen.size;
}
// ===== Phạm vi xem / quyền với nhiệm vụ =====
const seesAllTasks = u => isRoot(u) || auth.isUnitLead(u) || auth.isSoAdmin(u) || auth.isProvLead(u);   // Lần 154: + quản trị viên tổ chức (toàn tổ chức của họ; org.ok vẫn giới hạn đúng tổ chức) // quản trị hệ thống, lãnh đạo tổ chức: toàn tổ chức (quản trị viên phòng: như lãnh đạo phòng)
const leadSub = u => auth.isDeptLead(u) && u.departmentId ? auth.deptSubtree(u.departmentId) : []; // lãnh đạo phòng (đơn vị trực thuộc: cả phòng con)
/** Nhiệm vụ web: xem được = sửa được (chủ trì; lãnh đạo phòng / đơn vị của phòng lúc tạo; lãnh đạo tổ chức, admin) */
const webVisible = (u, t) => org.ok(u, t) && (seesAllTasks(u) || t.owner_id === u.id || leadSub(u).includes(t.department_id));
/** Nhiệm vụ web: xóa / khôi phục — lãnh đạo như trên, nhân viên chỉ nhiệm vụ do chính mình tạo */
const webDeletable = (u, t) => org.ok(u, t) && (seesAllTasks(u) || leadSub(u).includes(t.department_id) || t.created_by === u.id);
const userNames = () => new Map(auth.adb.prepare('SELECT id, full_name, username FROM users').all().map(x => [x.id, x.full_name || x.username]));
/** Người được giao nhiệm vụ web: tài khoản đang hoạt động thuộc phòng nhập trên web, và
 *  chính mình | lãnh đạo phòng: người trong phòng (đơn vị trực thuộc: cả phòng con) | lãnh đạo tổ chức, admin: bất kỳ ai */
function assignees(u) {
  const sub = leadSub(u), deps = new Map(auth.deptTree().map(d => [d.id, d]));
  return auth.adb.prepare(`SELECT id, full_name, username, department_id FROM users WHERE active = 1 AND role <> 'root' AND fin_only = 0${org.only(u)} ORDER BY full_name`).all() // không giao nhiệm vụ cho quản trị hệ thống (quản trị viên phòng là cán bộ)
    .filter(x => (deps.get(x.department_id) || { tasks_from: 'web' }).tasks_from === 'web' && (x.id === u.id || seesAllTasks(u) || sub.includes(x.department_id)))
    .map(x => ({ id: x.id, name: x.full_name || x.username, departmentId: x.department_id || null, departmentName: x.department_id ? (deps.get(x.department_id) || {}).label || '' : '' }));
}
/** Phạm vi xem nhiệm vụ SHEET (theo họ tên = tên trang tính): admin, lãnh đạo tổ chức = tất cả; lãnh đạo phòng = mọi người cùng phòng
 *  (đơn vị trực thuộc: cả phòng con); còn lại = chỉ trang tính mang họ tên mình. Nhiệm vụ web: xem webVisible.
 *  people = những người có nhiệm vụ trong phạm vi xem (cả hai nguồn), cho bộ lọc phòng / cá nhân.
 *  Trả về { keys: Set(nameKey) của nhiệm vụ sheet xem được, people: [{ key, name, departmentId, departmentName, departmentShort }] } */
function taskScope(u) {
  const me = ownerOf(u), all = seesAllTasks(u), lead = auth.isLead(u) && u.departmentId, sub = new Set(auth.deptSubtree(u.departmentId));
  const deps = new Map(auth.deptTree().map(d => [d.id, { ...d, name: d.label }]));
  const byKey = new Map(auth.adb.prepare(`SELECT full_name, department_id FROM users WHERE full_name <> ''${org.only(u)}`).all().map(x => [sheet.nameKey(x.full_name), x]));
  const people = new Map(), keys = new Set();
  const add = (key, name, dep) => { if (people.has(key)) return; const d = deps.get(dep) || {}; people.set(key, { key, name, departmentId: dep, departmentName: d.name || '', departmentShort: d.short_name || '' }); };
  for (const { owner } of db.prepare(`SELECT DISTINCT owner FROM tasks WHERE source = 'sheet'${org.only(u)}`).all()) {
    const key = sheet.nameKey(owner), x = byKey.get(key), dep = x ? x.department_id || null : null;
    if (!(all || key === me || (lead && sub.has(dep)))) continue;
    keys.add(key); add(key, owner, dep);
  }
  const names = userNames();
  for (const t of db.prepare(`SELECT owner_id, department_id, created_by, org_id FROM tasks WHERE source = 'web' AND deleted_at IS NULL${org.only(u)}`).all())
    if (webVisible(u, t)) { const n = names.get(t.owner_id) || '(Không rõ)'; add(sheet.nameKey(n), n, t.department_id || null); }
  return { keys, people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi')) };
}
/** Nhiệm vụ (chưa xóa, cả hai nguồn) người u xem được. Danh mục bị ẩn (khác lĩnh vực) chỉ lọc trên nhiệm vụ sheet của chính mình */
function visibleTasks(u) {
  const hidden = hiddenFieldCodes(u), me = ownerOf(u), { keys } = taskScope(u);
  return db.prepare(`SELECT * FROM tasks WHERE deleted_at IS NULL${org.only(u)} ORDER BY id`).all().filter(t => {
    if (t.source === 'web') return webVisible(u, t);
    const k = sheet.nameKey(t.owner);
    return keys.has(k) && !(k === me && hidden.has(t.field));
  });
}
/** Trạng thái nhiệm vụ — GIỐNG HỆT Utils.calcStatus (Web/js/utils.js), dùng khi lọc ở server (trang Nhiệm vụ phân trang). Sửa một bên thì sửa cả hai */
function taskStatus(t, now = new Date()) {
  if (t.source === 'web') { if (t.done) return 'Hoàn thành'; if (t.review === 'pending') return 'Chờ xác nhận'; }   // nhiệm vụ web: chỉ cấp trên xác nhận mới hoàn thành (tiến độ không còn tự hoàn thành)
  else if (t.done || t.progress >= 1) return 'Hoàn thành';
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const st = reminders.parseDay(t.start_date); if (st && st > today) return 'Lên lịch';
  const dl = reminders.parseDay(t.deadline); if (!dl) return 'Thường xuyên';
  dl.setHours(t.dl_hour || 17, 0, 0, 0);
  return dl >= now ? 'Mở' : 'Trễ';
}
/** Dòng nhiệm vụ gửi cho web (danh sách đầy đủ). Chỉ sửa được nhiệm vụ sheet của mình (admin: tất cả) */
function taskRows(u, list) {
  const ck = new Map(db.prepare('SELECT task_id, COUNT(*) AS t, SUM(done) AS d FROM task_checklist GROUP BY task_id').all().map(r => [r.task_id, r]));   // Lần 207: số việc con
  const me = ownerOf(u), admin = isAdmin(u), names = userNames(), files = attachments.listFor('task', list.filter(t => t.source === 'web').map(t => t.id));
  let trips = new Map(); try { const hr = require('./hr'); if (hr.enabledFor(u)) trips = require('./hr-req').tripOfTask(list.filter(t => t.source === 'web').map(t => t.id)); } catch { /* QLNS chưa sẵn sàng: bỏ thẻ công tác */ }   // Lần 367: thẻ "Yêu cầu công tác" trên nhiệm vụ
  return list.map(t => {
    if (t.source === 'web') { const row = webRow(u, t, names, files), tr = trips.get(t.id); return tr ? { ...row, trip: tr } : row; }
    const own = sheet.nameKey(t.owner) === me;
    return { ...t, mine: own, editable: (admin || own) && !tier.restricted(u), deletable: false };
  }).map(r => { const c = ck.get(r.id); return c ? { ...r, ck_total: c.t, ck_done: c.d } : r; });
}
/** Một dòng nhiệm vụ gửi cho web. Nhiệm vụ web: tên chủ trì theo tài khoản hiện tại, phòng lúc tạo, file đính kèm (Ghi chú / Kết quả) */
/** Cấp trên gần nhất xác nhận hoàn thành nhiệm vụ web (Lần 253): nhân viên → lãnh đạo phòng của phòng lúc tạo; lãnh đạo phòng (hoặc phòng không có lãnh đạo) → lãnh đạo tổ chức cùng tổ chức. Rỗng = chưa có ai (người chủ trì tự xác nhận) */
const reviewersOf = t => auth.nearestLeaders(t.owner_id, t.department_id, t.org_id);   // Lần 255: dùng chung với phiếu đề nghị, theo tổ chức cấp 1-2-3-4
/** Được xác nhận / chỉnh / trả lại / mở lại: không phải chính người chủ trì, và là cấp trên gần nhất hoặc cấp cao hơn (quản trị hệ thống, lãnh đạo tổ chức, quản trị viên tổ chức) */
const canReview = (u, t) => !!u && u.id !== t.owner_id && auth.canWrite(u) && !tier.restricted(u) && webVisible(u, t) && (seesAllTasks(u) || reviewersOf(t).some(a => a.id === u.id));
const reviewInfo = (u, t) => {
  const x = { can_report: t.owner_id === u.id && !t.done && t.review !== 'pending' && auth.canWrite(u) && !tier.restricted(u), can_review: false, can_reopen: false, can_withdraw: false, reviewers: [] };
  if (t.review === 'pending' || t.done) { const rv = reviewersOf(t), cr = canReview(u, t); x.reviewers = rv.map(a => a.full_name || a.username); x.can_review = cr && t.review === 'pending'; x.can_reopen = cr && !!t.done; x.can_withdraw = t.owner_id === u.id && t.review === 'pending'; }
  return x;
};
const webRow = (u, t, names = userNames(), files = attachments.listFor('task', [t.id])) => ({ ...t, ...reviewInfo(u, t), confirmed_by_name: names.get(t.confirmed_by) || '', owner: names.get(t.owner_id) || t.owner, mine: t.owner_id === u.id, editable: !tier.restricted(u), deletable: !tier.restricted(u) && webDeletable(u, t),
  department_name: auth.deptLabel(t.department_id), assigned_by_name: names.get(t.assigned_by) || '', created_by_name: names.get(t.created_by) || '', files: files.get(t.id) || [] });
// File đính kèm Ghi chú / Kết quả: chỉ nhiệm vụ nhập trên web chưa xóa. Xem được nhiệm vụ = tải được file; thêm / xóa file: người sửa được nhiệm vụ (cũng là webVisible)
const liveWebTask = id => { const t = getTask(id); return t && t.source === 'web' && !t.deleted_at ? t : null; };
attachments.register('task', {
  canView: (u, id) => { const t = liveWebTask(id); return !!t && webVisible(u, t); },
  canEdit: (u, id) => { const t = liveWebTask(id); return !!t && auth.canWrite(u) && webVisible(u, t); },
  label: id => { const t = getTask(id); return `nhiệm vụ #${id}${t ? ' ' + t.task.slice(0, 60) : ''}`; }
});

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Kiểm tra & chuẩn hóa dữ liệu nhiệm vụ web gửi lên (chỉ các trường có mặt). u = người thao tác. Trả về { set } hoặc { error } */
function cleanTask(d, u, cur) {
  const set = {}, txt = (v, max) => String(v ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
  if ('task' in d || !cur) { set.task = txt(d.task, 2000); if (!set.task) return { error: 'Nội dung nhiệm vụ không được để trống' }; }
  for (const k of ['basis', 'result', 'note']) if (k in d) set[k] = txt(d[k], 5000);
  if ('priority' in d) { if (d.priority && !cfg.PRIORITIES.includes(d.priority)) return { error: 'Ưu tiên không hợp lệ' }; set.priority = d.priority || ''; }
  if ('field' in d) {
    if (d.field && (!db.prepare(`SELECT 1 FROM fields WHERE code = ?${org.only(u)}`).get(d.field) || hiddenFieldCodes(u, true).has(d.field))) return { error: 'Danh mục nhiệm vụ không hợp lệ' };
    set.field = d.field || '';
  }
  if ('reject' in d) set.reject = d.reject && d.reject !== '0' ? 1 : 0;   // 'done' không nhận ở đây: nhiệm vụ web hoàn thành qua báo cáo + xác nhận của cấp trên (/api/tasks/:id/report | review)
  if ('progress' in d) { const n = Number(d.progress); if (!(n >= 50 && n <= 95)) return { error: 'Tiến độ phải từ 50 đến 95% (hoàn thành do cấp trên xác nhận)' }; set.progress = Math.round(n) / 100; } // tạo mới mặc định 60%, không cho xuống dưới 50% / lên 100%
  for (const k of ['start_date', 'deadline']) if (k in d) { const v = String(d[k] || '').trim(); if (v && !DATE_RE.test(v)) return { error: 'Ngày không hợp lệ' }; set[k] = v; }
  if ('dl_hour' in d) { const h = Number(d.dl_hour); if (!(Number.isInteger(h) && h >= 0 && h <= 23)) return { error: 'Giờ hạn không hợp lệ' }; set.dl_hour = h; }
  const start = 'start_date' in set ? set.start_date : cur && cur.start_date, end = 'deadline' in set ? set.deadline : cur && cur.deadline;
  if (start && end && end < start) return { error: 'Ngày kết thúc phải sau hoặc bằng ngày bắt đầu' };
  return { set };
}
const nextWebStt = ownerId => String((db.prepare("SELECT MAX(CAST(stt AS INTEGER)) AS m FROM tasks WHERE source = 'web' AND owner_id = ?").get(ownerId).m || 0) + 1);
const getTask = id => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
function syncTasks() {
  return syncing ||= (async () => {
    try {
      const names = new Set(auth.adb.prepare("SELECT full_name FROM users WHERE active = 1 AND full_name <> ''").all().map(u => sheet.nameKey(u.full_name)));
      const tabs = (await sheet.listSheets()).filter(t => names.has(sheet.nameKey(t.name)));
      // owner lưu theo tên đã có trong DB nếu trùng (tránh tách đôi khi tên trang tính chỉ khác hoa thường / khoảng trắng)
      const known = new Map(db.prepare("SELECT DISTINCT owner FROM tasks WHERE source = 'sheet'").all().map(r => [sheet.nameKey(r.owner), r.owner]));
      let total = 0;
      for (const t of tabs) {
        try { total += syncOwner(known.get(sheet.nameKey(t.name)) || t.name, await sheet.readTasks(t)); }
        catch (e) { log(`Bỏ qua trang tính "${t.name}": ${e.message}`); }
      }
      setMeta('tasks_synced_at', new Date().toISOString());
      return total;
    } finally { syncing = null; }
  })();
}

// Danh mục: nạp lần đầu (lĩnh vực từ config, đơn vị từ các chứng thư hiện có); sau đó chỉ quản lý trên web
function seedCatalogs() {
  if (!db.prepare('SELECT COUNT(*) AS c FROM fields').get().c) {
    const ins = db.prepare('INSERT INTO fields (code, name, description) VALUES (?, ?, ?)');
    tx(() => cfg.FIELDS_SEED.forEach(f => ins.run(...f)));
  }
}

// Lĩnh vực (duties, trong accounts.db) và gắn danh mục nhiệm vụ có sẵn vào lĩnh vực: chạy MỘT lần (đánh dấu trong meta)
function seedFieldDuties() {
  if (db.prepare("SELECT 1 FROM meta WHERE key = 'field_duties_seeded'").get()) return;
  const ins = auth.adb.prepare('INSERT OR IGNORE INTO duties (code, name, description, created_at) VALUES (?, ?, \'\', ?)');
  cfg.DUTY_SEED.forEach(([code, name]) => ins.run(code, name, Date.now()));
  const byCode = new Map(auth.adb.prepare('SELECT id, code FROM duties').all().map(d => [d.code.toLowerCase(), d.id]));
  const set = db.prepare('UPDATE fields SET duty_id = ? WHERE lower(code) = lower(?) AND duty_id IS NULL');
  let n = 0;
  tx(() => Object.entries(cfg.FIELD_DUTY_SEED).forEach(([f, d]) => { const id = byCode.get(d.toLowerCase()); if (id) n += set.run(id, f).changes; }));
  setMeta('field_duties_seeded', new Date().toISOString());
  log(`Lĩnh vực: đảm bảo ${cfg.DUTY_SEED.length} lĩnh vực, gắn ${n} danh mục nhiệm vụ vào lĩnh vực (còn lại là danh mục chung)`);
}
// Chuyển cách gắn cũ (fields.duty_id: một lĩnh vực, NULL = chung) sang bảng nhiều–nhiều field_duties: MỘT lần, chỉ THÊM dòng, không xóa gì.
// Danh mục chung → gắn vào mọi lĩnh vực đang có (đúng nghĩa "lĩnh vực nào cũng có")
function migrateFieldDutiesM2M() {
  if (db.prepare("SELECT 1 FROM meta WHERE key = 'field_duties_m2m'").get()) return;
  const all = auth.adb.prepare('SELECT id FROM duties').all().map(d => d.id), ins = db.prepare('INSERT OR IGNORE INTO field_duties (field_id, duty_id) VALUES (?, ?)');
  let n = 0;
  tx(() => {
    for (const f of db.prepare('SELECT id, duty_id FROM fields').all()) for (const d of f.duty_id == null ? all : [f.duty_id]) n += ins.run(f.id, d).changes;
    setMeta('field_duties_m2m', new Date().toISOString());
  });
  log(`Danh mục nhiệm vụ ↔ lĩnh vực: chuyển sang nhiều–nhiều (${n} liên kết; danh mục chung được gắn vào cả ${all.length} lĩnh vực)`);
}
// Danh mục mặc định (PGĐ, QLNN, TH, GPY): bật cờ is_default MỘT lần
function seedDefaultFields() {
  if (db.prepare("SELECT 1 FROM meta WHERE key = 'field_defaults_seeded'").get()) return;
  const set = db.prepare('UPDATE fields SET is_default = 1 WHERE lower(code) = lower(?)');
  let n = 0;
  tx(() => { cfg.DEFAULT_FIELDS.forEach(c => { n += set.run(c).changes; }); setMeta('field_defaults_seeded', new Date().toISOString()); });
  log(`Danh mục mặc định cho mọi lĩnh vực: ${n} danh mục (${cfg.DEFAULT_FIELDS.join(', ')})`);
}
// Phòng: nạp "Phòng Chuyển đổi số" lần đầu và gán các lĩnh vực chưa thuộc phòng nào vào đó
function seedDepartments() {
  const a = auth.adb;
  if (a.prepare('SELECT COUNT(*) AS c FROM departments WHERE level >= 3').get().c) return;
  const id = a.prepare("INSERT INTO departments (name, task_source, parent_id, level, created_at) VALUES (?, 'sheet', ?, 3, ?)").run(cfg.DEPARTMENT_SEED, (auth.defaultOrg() || {}).id ?? null, Date.now()).lastInsertRowid;
  const n = a.prepare('UPDATE duties SET department_id = ? WHERE department_id IS NULL').run(id).changes;
  log(`Phòng: tạo "${cfg.DEPARTMENT_SEED}", gán ${n} lĩnh vực vào phòng này`);
}

// ===== Danh mục nhiệm vụ (fields): xem / thêm / sửa / xóa (đơn vị quản lý CTS cũ → QLTS: /api/assets/units) =====
async function catalog(req, res, kind, id) {
  const m = req.method, isField = kind === 'fields', key = isField ? 'code' : 'name', u = req.user;
  if (m === 'GET' && !id) {
    const dm = dutyMap(), L = fieldLinks();
    return send(res, 200, db.prepare(`SELECT f.id, f.code, f.name, f.description, f.is_default, f.org_id, (SELECT COUNT(*) FROM tasks t WHERE t.field = f.code AND t.org_id IS f.org_id) AS used FROM fields f WHERE 1 = 1${org.only(u, 'f.org_id')} ORDER BY f.id`).all()
      .filter(f => fieldVisible(u, f, L.get(f.id) || [])).map(f => {
        const ids = (L.get(f.id) || []).filter(id => dm.has(id));
        return { ...f, is_default: !!f.is_default, duties: f.is_default ? [] : ids.map(id => dm.get(id)).sort((a, b) => a.code.localeCompare(b.code)), editable: fieldEditable(u, f, ids) && !tier.restricted(u) };
      }));
  }
  if (!['POST', 'PATCH', 'DELETE'].includes(m)) return send(res, 404, { error: 'Không có API này' });
  if (!authed(req)) return send(res, 403, { error: NO_WRITE });
  const cur = id ? db.prepare(`SELECT * FROM ${kind} WHERE id = ?`).get(id) : null;
  const curIds = isField && cur ? (fieldLinks().get(cur.id) || []) : [];
  if (id ? !cur || !org.ok(u, cur) || (isField && !fieldVisible(u, cur, curIds)) : m !== 'POST') return send(res, 404, { error: 'Không tìm thấy mục này' });
  // Ai cũng thêm được; chỉ admin xóa được. Danh mục nhiệm vụ: người thường chỉ sửa danh mục chỉ thuộc lĩnh vực mình phụ trách
  if (m === 'DELETE' && !(isRoot(u) || (u.role === 'admin' && (isField ? fieldEditable(u, cur, curIds) : auth.hasDuty(u, cfg.CTS_DUTY))))) return send(res, 403, { error: 'Chỉ quản trị viên mới được xóa.' });
  if (isField && m === 'PATCH' && !fieldEditable(u, cur, curIds))
    return send(res, 403, { error: cur.is_default ? 'Danh mục mặc định chỉ quản trị viên sửa được.' : 'Danh mục này dùng chung với lĩnh vực khác, chỉ quản trị viên sửa được.' });
  if (m === 'DELETE') {
    tx(() => {
      if (isField) { db.prepare("UPDATE tasks SET field = '' WHERE field = ? AND org_id IS ?").run(cur.code, cur.org_id); db.prepare('DELETE FROM field_duties WHERE field_id = ?').run(id); } // nhiệm vụ đang dùng → "Chưa chọn"
      db.prepare(`DELETE FROM ${kind} WHERE id = ?`).run(id);
    });
    return send(res, 200, { deleted: id });
  }
  const d = await readBody(req), val = s => String(s ?? '').replace(/\s+/g, ' ').trim();
  const v = { [key]: val(key in d ? d[key] : cur && cur[key]) };
  if (!v[key]) return send(res, 400, { error: isField ? 'Mã danh mục không được để trống' : 'Tên đơn vị không được để trống' });
  if (db.prepare(`SELECT id, ${key} FROM ${kind} WHERE org_id IS ?`).all(cur ? cur.org_id : org.mine(u)).some(r => r.id !== id && nkey(r[key]) === nkey(v[key])))   // Lần 140: mã / tên riêng theo tổ chức
    return send(res, 409, { error: (isField ? 'Đã có danh mục trùng mã' : 'Đã có đơn vị trùng tên') + ` "${v[key]}"` });
  if (isField) {
    v.name = val('name' in d ? d.name : cur && cur.name); v.description = String('description' in d ? d.description : (cur && cur.description) ?? '').trim();
    // Mặc định cho mọi lĩnh vực: chỉ admin bật/tắt. Danh mục mặc định không cần chọn lĩnh vực
    v.is_default = isRoot(u) && 'is_default' in d ? (d.is_default ? 1 : 0) : cur ? cur.is_default : 0;
    // Lĩnh vực của danh mục (tick nhiều): bắt buộc ít nhất một (trừ danh mục mặc định). Admin chọn bất kỳ; người khác chỉ lĩnh vực mình phụ trách
    if ('duty_ids' in d) {
      const dm = dutyMap();
      v.duty_ids = [...new Set((Array.isArray(d.duty_ids) ? d.duty_ids : []).map(Number))];
      if (v.duty_ids.some(x => !dm.has(x))) return send(res, 400, { error: 'Lĩnh vực không hợp lệ' });
      if (!v.duty_ids.length && !v.is_default) return send(res, 400, { error: 'Hãy chọn ít nhất một lĩnh vực cho danh mục' });
      if (!isRoot(u) && v.duty_ids.some(x => !myDutyIds(u).has(x))) return send(res, 400, { error: 'Bạn chỉ chọn được lĩnh vực mình phụ trách' });
    } else if (m === 'POST' && !v.is_default) return send(res, 400, { error: 'Hãy chọn ít nhất một lĩnh vực cho danh mục' });
    if (!isRoot(u) && !u.duties.length) return send(res, 403, { error: 'Bạn chưa được phân lĩnh vực nào nên chưa thêm được danh mục nhiệm vụ.' });
  }
  if (m === 'POST') {
    let nid;
    tx(() => {
      nid = isField ? db.prepare('INSERT INTO fields (code, name, description, is_default, org_id) VALUES (@code, @name, @description, @is_default, @org_id)').run({ code: v.code, name: v.name, description: v.description, is_default: v.is_default, org_id: org.mine(u) }).lastInsertRowid
        : db.prepare('INSERT INTO units (name, org_id) VALUES (@name, @org_id)').run({ ...v, org_id: org.mine(u) }).lastInsertRowid;
      if (isField) setFieldDuties(nid, v.duty_ids || []);
    });
    if (isField) sheetWrite.syncFields(); // danh mục mới → thêm vào ô thả xuống cột E của Google Sheet (chạy nền)
    return send(res, 201, db.prepare(`SELECT * FROM ${kind} WHERE id = ?`).get(nid));
  }
  tx(() => {   // đổi mã/tên → cập nhật luôn dữ liệu đang dùng
    if (isField) {
      if (v.code !== cur.code) db.prepare('UPDATE tasks SET field = ? WHERE field = ? AND org_id IS ?').run(v.code, cur.code, cur.org_id);
      db.prepare('UPDATE fields SET code = @code, name = @name, description = @description, is_default = @is_default WHERE id = @id').run({ code: v.code, name: v.name, description: v.description, is_default: v.is_default, id });
      if (v.duty_ids) setFieldDuties(id, v.duty_ids);
    }
  });
  if (isField && v.code !== cur.code) sheetWrite.syncFields(); // đổi mã danh mục → mã mới vào ô thả xuống của Google Sheet
  return send(res, 200, db.prepare(`SELECT * FROM ${kind} WHERE id = ?`).get(id));
}

// ===== API =====
async function api(req, res, p) {
  const m = req.method;
  if (m === 'GET' && p === '/api/tasks') return send(res, 200, taskRows(req.user, visibleTasks(req.user)));
  // Trang Nhiệm vụ: lọc, sắp xếp, phân trang ở server — chỉ gửi trang đang xem. Tham số: page, size, q (tìm trong nội dung), field ('__none__' = chưa chọn),
  // status, dept ('0' = chưa thuộc phòng), owner (nameKey người chủ trì), task (id cần mở từ thông báo — trả thêm ở open, dù không nằm trong trang).
  // Phạm vi (dept / owner) như bộ lọc "Xem nhiệm vụ của" trên trình duyệt; STT hiển thị = thứ tự trong phạm vi, STT gốc lớn nhất (mới nhất) = 1
  if (m === 'GET' && p === '/api/tasks/page') {
    const u = req.user, q = new URL(req.url, 'http://x').searchParams, names = userNames(), now = new Date();
    const people = new Map(taskScope(u).people.map(x => [x.key, x])), list = visibleTasks(u);
    const ownerKey = t => sheet.nameKey(t.source === 'web' ? names.get(t.owner_id) || t.owner : t.owner);
    const deptOf = t => { if (t.source === 'web' && t.department_id) return String(t.department_id); const x = people.get(ownerKey(t)); return x && x.departmentId ? String(x.departmentId) : '0'; };
    // ô chọn phòng: phòng của người có nhiệm vụ + phòng lúc tạo của nhiệm vụ web
    const depts = new Map([...people.values()].map(x => [x.departmentId ? String(x.departmentId) : '0', x.departmentName || '(Chưa thuộc phòng)']));
    list.forEach(t => { if (t.source === 'web' && t.department_id && !depts.has(String(t.department_id))) depts.set(String(t.department_id), auth.deptLabel(t.department_id)); });
    const dept = q.get('dept') || '', owner = q.get('owner') || '', byStt = (a, b) => (+b.stt || 0) - (+a.stt || 0);
    const scope = list.filter(t => (!owner || ownerKey(t) === owner) && (!dept || deptOf(t) === dept)).sort(byStt);
    const noOf = new Map(scope.map((t, i) => [t.id, i + 1]));
    const text = (q.get('q') || '').toLowerCase(), field = q.get('field') || '', status = q.get('status') || '';
    const rows = scope.filter(t => (!text || String(t.task || '').toLowerCase().includes(text))
      && (!field || (field === '__none__' ? !t.field : t.field === field)) && (!status || taskStatus(t, now) === status));
    const size = Math.min(200, Math.max(1, +q.get('size') || 20)), pages = Math.max(1, Math.ceil(rows.length / size)), page = Math.min(Math.max(1, +q.get('page') || 1), pages);
    const items = taskRows(u, rows.slice((page - 1) * size, page * size)), want = +q.get('task'), ot = want && list.find(t => t.id === want);
    const open = ot ? taskRows(u, [ot])[0] : null;
    return send(res, 200, { items, total: rows.length, scopeTotal: scope.length, page, pages, noOf: Object.fromEntries([...items, ...(open ? [open] : [])].map(t => [t.id, noOf.get(t.id) || null])),
      multi: new Set(scope.map(ownerKey)).size > 1, mixed: new Set(scope.map(t => t.source)).size > 1, depts: [...depts], open });
  }
  // Trang Nhiệm vụ tới hạn: chỉ nhiệm vụ chưa xong, hạn đến hết 3 ngày tới (isSoon của tasktracker.js) + 1 ngày dư phòng lệch giờ; trình duyệt tự lọc đúng sắp đến hạn / trễ hạn
  if (m === 'GET' && p === '/api/tasks/due') {
    const lim = new Date(); lim.setHours(0, 0, 0, 0); lim.setDate(lim.getDate() + Math.max(3, cfg.SOON_DAYS) + 1);
    return send(res, 200, taskRows(req.user, visibleTasks(req.user).filter(t => {
      const dl = reminders.parseDay(t.deadline);
      return !t.done && t.review !== 'pending' && !(t.source !== 'web' && t.progress >= 1) && dl && dl <= lim;
    })));
  }
  // Trang Tổng quan: chỉ các trường để đếm / vẽ biểu đồ (trình duyệt tự tính trạng thái như trang Nhiệm vụ), nhiệm vụ giống hệt nhau gộp một dòng.
  // { owners: [tên], depts: { id: tên phòng }, rows: [[chỉ số owners, web 1 | sheet 0, phòng (web), priority, field, reject, done (0 chưa | 1 xong | 2 xong quá hạn | 3 chờ xác nhận), progress, start_date, deadline, dl_hour, số nhiệm vụ]] }
  if (m === 'GET' && p === '/api/tasks/summary') {
    const names = userNames(), owners = [], oi = new Map(), groups = new Map();
    for (const t of visibleTasks(req.user)) {
      const web = t.source === 'web', owner = web ? names.get(t.owner_id) || t.owner : t.owner;
      if (!oi.has(owner)) { oi.set(owner, owners.length); owners.push(owner); }
      const row = [oi.get(owner), web ? 1 : 0, web ? t.department_id || 0 : 0, t.priority || '', t.field || '', t.reject ? 1 : 0, !t.done ? (t.review === 'pending' ? 3 : 0) : t.done_kind === 'late' ? 2 : 1, t.progress || 0, t.start_date || '', t.deadline || '', t.dl_hour];
      const k = JSON.stringify(row), g = groups.get(k);
      if (g) g[11]++; else groups.set(k, [...row, 1]);
    }
    return send(res, 200, { owners, depts: Object.fromEntries(auth.deptTree(req.user).map(d => [d.id, d.label])), rows: [...groups.values()] });
  }
  if (m === 'GET' && p === '/api/tasks/people') return send(res, 200, taskScope(req.user).people); // cho bộ lọc phòng / cá nhân
  // Thêm nhiệm vụ trên web: ai được giao cho ai (phòng dùng Google Sheet không thêm được)
  if (m === 'GET' && p === '/api/tasks/meta') {
    const list = auth.canWrite(req.user) ? assignees(req.user) : [];
    let hrOn = false; try { hrOn = require('./hr').pageOk(req.user); } catch { /* chưa bật */ }   // Lần 367: ô "Đi công tác" trên form nhiệm vụ chỉ hiện khi tổ chức bật QLNS
    return send(res, 200, { canCreate: list.length > 0, assignees: list, source: auth.taskSource(req.user.departmentId), seesAll: seesAllTasks(req.user), hrTrip: hrOn && req.user.role !== 'root' });
  }
  if (m === 'POST' && p === '/api/tasks') {
    if (!authed(req)) return send(res, 403, { error: NO_WRITE });
    const u = req.user, d = await readBody(req), ownerId = d.owner_id ? +d.owner_id : u.id;
    if (!assignees(u).some(x => x.id === ownerId))
      return send(res, 403, { error: ownerId === u.id && auth.taskSource(u.departmentId) === 'sheet' ? 'Phòng của bạn nhập nhiệm vụ từ Google Sheet, không thêm nhiệm vụ trên web.' : 'Bạn không giao được nhiệm vụ cho người này.' });
    const r = cleanTask(d, u, null); if (r.error) return send(res, 400, { error: r.error });
    // Lần 367 (QLNS 1b): tick "Đi công tác" → kiểm đoàn TRƯỚC khi lưu nhiệm vụ (lỗi thì không tạo gì); lưu xong tạo yêu cầu công tác gửi lãnh đạo
    let tripPlan = null, hrq = null;
    if (d.trip && typeof d.trip === 'object') {
      try { const hr = require('./hr'); if (!hr.pageOk(u) || u.role === 'root') return send(res, 403, { error: 'Quản lý nhân sự chưa được bật cho đơn vị của bạn nên chưa tạo được yêu cầu công tác.' }); hrq = require('./hr-req'); tripPlan = hrq.planTrip(hr.ctxOf(u), u, { title: r.set.task.slice(0, 300), ...d.trip }); }
      catch (e) { return send(res, e.code && e.code < 500 ? e.code : 400, { error: e.expose ? e.message : 'Không kiểm tra được yêu cầu công tác.' }); }
    }
    const owner = auth.adb.prepare('SELECT full_name, username, department_id, org_id FROM users WHERE id = ?').get(ownerId), now = Date.now();
    const v = { priority: '', field: '', basis: '', result: '', note: '', reject: 0, done: 0, progress: 0.6, start_date: '', deadline: '', dl_hour: 17, ...r.set, // tiến độ mặc định 60% (form web không có ô tiến độ)
      source: 'web', owner: owner.full_name || owner.username, owner_id: ownerId, department_id: owner.department_id || null, org_id: owner.org_id ?? org.mine(u), stt: nextWebStt(ownerId),
      assigned_by: ownerId === u.id ? null : u.id, created_by: u.id, created_at: now, updated_at: now };
    const ks = Object.keys(v), id = db.prepare(`INSERT INTO tasks (${ks.join(',')}) VALUES (${ks.map(k => '@' + k).join(',')})`).run(v).lastInsertRowid;
    auth.audit(u, 'task_create', `#${id} ${v.task.slice(0, 80)}${v.assigned_by ? ' → giao cho ' + v.owner : ''}`, req);
    reminders.taskEvent('create', u, null, getTask(id)); // giao cho người khác → báo người đó
    let trip = null; if (tripPlan) { try { const q = hrq.createTrip(require('./hr').ctxOf(u), u, tripPlan, { task_id: id }); trip = { id: q.id, status: q.status, state_label: 'Chờ duyệt', from_day: q.from_day, to_day: q.to_day, place: q.place }; auth.audit(u, 'hr_trip_create', `#${q.id} từ nhiệm vụ #${id}`, req); } catch (e) { log('Tạo yêu cầu công tác từ nhiệm vụ lỗi:', e.message); } }
    return send(res, 201, { ...webRow(u, getTask(id)), ...(trip ? { trip } : {}), ...(tripPlan && !trip ? { trip_error: 'Nhiệm vụ đã lưu nhưng chưa tạo được yêu cầu công tác. Hãy tạo lại ở QLCV › Đơn từ.' } : {}) });
  }
  // Thùng rác: nhiệm vụ web đã xóa mà mình được khôi phục
  if (m === 'GET' && p === '/api/tasks/trash') {
    const u = req.user, names = userNames();
    return send(res, 200, db.prepare("SELECT * FROM tasks WHERE source = 'web' AND deleted_at IS NOT NULL ORDER BY deleted_at DESC").all()
      .filter(t => webDeletable(u, t)).map(t => ({ ...webRow(u, t, names), deleted_by_name: names.get(t.deleted_by) || '' })));
  }
  const fm = p.match(/^\/api\/tasks\/(\d+)\/files$/); // đính kèm file vào Ghi chú / Kết quả (thân yêu cầu = nội dung file, ?slot=note|result&name=)
  if (fm && m === 'POST') {
    if (!authed(req)) return send(res, 403, { error: NO_WRITE });
    return send(res, 201, await attachments.upload(req, req.user, 'task', +fm[1], readRaw));
  }
  const rm = p.match(/^\/api\/tasks\/(\d+)\/restore$/);
  if (rm && m === 'POST') {
    if (!authed(req)) return send(res, 403, { error: NO_WRITE });
    const t = getTask(+rm[1]);
    if (!t || t.source !== 'web' || !t.deleted_at || !webDeletable(req.user, t)) return send(res, 404, { error: 'Không tìm thấy nhiệm vụ trong thùng rác' });
    db.prepare('UPDATE tasks SET deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ?').run(Date.now(), t.id);
    auth.audit(req.user, 'task_restore', `#${t.id} ${t.task.slice(0, 80)}`, req);
    reminders.taskEvent('restore', req.user, t, getTask(t.id));
    return send(res, 200, webRow(req.user, getTask(t.id)));
  }
  if (m === 'GET' && p === '/api/duties') { // lĩnh vực được chọn khi thêm danh mục nhiệm vụ: admin = tất cả, người khác = lĩnh vực mình phụ trách
    return send(res, 200, isRoot(req.user) ? auth.adb.prepare(`SELECT id, code, name FROM duties WHERE 1 = 1${org.only(req.user)} ORDER BY code`).all() : req.user.duties);
  }
  if (m === 'GET' && p === '/api/positions') return send(res, 200, auth.positionList(req.user).map(({ name, at_so, department_ids }) => ({ name, at_so, department_ids }))); // ô chọn chức vụ (trang Thông tin tài khoản)
  if (/^\/api\/(cts|units|import\/cts|minutes)(\/|$)/.test(p)) return send(res, 410, { error: 'Chứng thư số đã chuyển sang Quản lý tài sản (/taisan.html). Hãy tải lại trang.', code: 'MOVED_TO_QLTS' });   // Lần 202: mã cũ đã gỡ
  if (m === 'POST' && p === '/api/sync/tasks') { // nút làm mới (chỉ admin): lỗi chi tiết chỉ ghi log / hiện ở Quản trị. Người khác chờ đồng bộ tự động (SYNC_MINUTES)
    if (!isAdmin(req.user)) return send(res, 403, { error: 'Chỉ quản trị viên mới yêu cầu đồng bộ ngay được. Dữ liệu vẫn tự cập nhật định kỳ.' });
    try { return send(res, 200, { tasks: await syncTasks() }); }
    catch (e) { log('Lỗi cập nhật nhiệm vụ:', e.message); return send(res, 502, { error: 'Chưa cập nhật được dữ liệu nhiệm vụ mới. Vui lòng thử lại sau.' }); }
  }
  const cm = p.match(/^\/api\/(fields)(?:\/(\d+))?$/);   // /api/units đã trả 410 ở trên (QLTS có /api/assets/units)
  if (cm) return catalog(req, res, cm[1], cm[2] && +cm[2]);

  // Hoàn thành nhiệm vụ web (Lần 253): nhân viên báo (kèm minh chứng) → cấp trên gần nhất chấp nhận / chỉnh trong hạn ↔ quá hạn / trả lại
  const rv = p.match(/^\/api\/tasks\/(\d+)\/(report|review|withdraw)$/);
  if (rv && m === 'POST') {
    if (!authed(req)) return send(res, 403, { error: NO_WRITE });
    const u = req.user, t = liveWebTask(+rv[1]), d = await readBody(req), act = rv[2], now = Date.now(), KT = { ontime: 'trong hạn', late: 'quá hạn' };
    const note = String(d.note ?? '').replace(/\r\n/g, '\n').trim().slice(0, 2000);
    if (!t || !webVisible(u, t)) return send(res, 404, { error: 'Không tìm thấy nhiệm vụ' });
    const upd = set => db.prepare(`UPDATE tasks SET ${Object.keys(set).map(k => `${k} = @${k}`).join(', ')}, updated_at = @now WHERE id = @id`).run({ ...set, now, id: t.id });
    const done = () => send(res, 200, webRow(u, getTask(t.id))), bad = (c, e) => send(res, c, { error: e });
    if (act === 'report') {
      if (t.owner_id !== u.id) return bad(403, 'Chỉ người chủ trì báo hoàn thành được.');
      if (t.done) return bad(400, 'Nhiệm vụ đã hoàn thành.');
      if (t.review === 'pending') return bad(400, 'Nhiệm vụ đang chờ cấp trên xác nhận.');
      if (!KT[d.kind]) return bad(400, 'Hãy chọn hoàn thành trong hạn hay quá hạn.');
      if (!String(t.result || '').trim() && !(attachments.listFor('task', [t.id]).get(t.id) || []).some(f => f.slot === 'result')) return bad(400, 'Cần minh chứng: ghi nội dung ở mục Kết quả hoặc đính kèm file vào mục Kết quả (bấm Sửa).');
      const rvs = reviewersOf(t);
      if (!rvs.length) { upd({ done: 1, review: '', claim_kind: d.kind, done_kind: d.kind, done_at: now, confirmed_by: u.id, confirmed_at: now, review_note: '' }); auth.audit(u, 'task_done', `#${t.id} hoàn thành ${KT[d.kind]} (chưa có cấp trên: tự xác nhận)`, req); return done(); }
      upd({ review: 'pending', claim_kind: d.kind, done_at: now, review_note: '' });
      auth.audit(u, 'task_report', `#${t.id} báo hoàn thành ${KT[d.kind]}`, req);
      reminders.taskEvent('report', u, t, getTask(t.id), { to: rvs.map(a => a.id) }); return done();
    }
    if (act === 'withdraw') {
      if (t.owner_id !== u.id || t.review !== 'pending') return bad(400, 'Không có báo cáo nào để thu hồi.');
      upd({ review: '', claim_kind: '', done_at: null }); auth.audit(u, 'task_withdraw', `#${t.id}`, req); return done();
    }
    if (!canReview(u, t)) return bad(403, 'Chỉ cấp trên gần nhất của người chủ trì mới xác nhận được.');
    const a = String(d.action || '');
    if (a === 'accept' || a === 'adjust') {
      if (t.review !== 'pending') return bad(400, 'Nhiệm vụ này không chờ xác nhận.');
      const kind = a === 'accept' ? t.claim_kind : d.kind; if (!KT[kind]) return bad(400, 'Hãy chọn hoàn thành trong hạn hay quá hạn.');
      upd({ done: 1, review: '', done_kind: kind, confirmed_by: u.id, confirmed_at: now, review_note: note });
      auth.audit(u, 'task_confirm', `#${t.id} xác nhận hoàn thành ${KT[kind]}${kind !== t.claim_kind ? ` (nhân viên báo ${KT[t.claim_kind]})` : ''}`, req);
      reminders.taskEvent('confirm', u, t, getTask(t.id), { from: t.claim_kind }); return done();
    }
    if (a === 'return') {
      if (t.review !== 'pending') return bad(400, 'Nhiệm vụ này không chờ xác nhận.');
      if (!note) return bad(400, 'Hãy ghi lý do trả lại.');
      upd({ review: '', claim_kind: '', done_at: null, review_note: note }); auth.audit(u, 'task_return', `#${t.id} trả lại: ${note.slice(0, 80)}`, req);
      reminders.taskEvent('return', u, t, getTask(t.id)); return done();
    }
    if (a === 'reopen') {
      if (!t.done) return bad(400, 'Nhiệm vụ chưa hoàn thành.');
      upd({ done: 0, review: '', claim_kind: '', done_kind: '', done_at: null, confirmed_by: null, confirmed_at: null, review_note: note }); auth.audit(u, 'task_reopen', `#${t.id}`, req);
      reminders.taskEvent('reopen', u, t, getTask(t.id)); return done();
    }
    return bad(400, 'Thao tác không hợp lệ.');
  }
  const tm = p.match(/^\/api\/tasks\/(\d+)$/);
  const wt = tm && getTask(+tm[1]);
  if (wt && wt.source === 'web' && ['PATCH', 'DELETE'].includes(m)) { // nhiệm vụ nhập trên web: sửa mọi trường, giao lại, xóa mềm
    if (!authed(req)) return send(res, 403, { error: NO_WRITE });
    const u = req.user;
    if (wt.deleted_at || !webVisible(u, wt)) return send(res, 404, { error: 'Không tìm thấy nhiệm vụ' });
    if (m === 'DELETE') {
      if (!webDeletable(u, wt)) return send(res, 403, { error: 'Chỉ lãnh đạo phòng hoặc người tạo nhiệm vụ mới xóa được.' });
      db.prepare('UPDATE tasks SET deleted_at = ?, deleted_by = ? WHERE id = ?').run(Date.now(), u.id, wt.id);
      auth.audit(u, 'task_delete', `#${wt.id} ${wt.task.slice(0, 80)}`, req);
      reminders.taskEvent('delete', u, wt, null);
      return send(res, 200, { deleted: wt.id });
    }
    const d = await readBody(req), r = cleanTask(d, u, wt); if (r.error) return send(res, 400, { error: r.error });
    const set = r.set;
    if ('owner_id' in d && +d.owner_id !== wt.owner_id) { // giao lại: người mới phải nằm trong phạm vi giao của mình; nhiệm vụ theo phòng của người mới
      const nid = +d.owner_id;
      if (!assignees(u).some(x => x.id === nid)) return send(res, 403, { error: 'Bạn không giao được nhiệm vụ cho người này.' });
      const o = auth.adb.prepare('SELECT full_name, username, department_id, org_id FROM users WHERE id = ?').get(nid);
      Object.assign(set, { owner_id: nid, owner: o.full_name || o.username, department_id: o.department_id || null, org_id: o.org_id ?? wt.org_id, stt: nextWebStt(nid), assigned_by: nid === u.id ? null : u.id });
    }
    if (!Object.keys(set).length) return send(res, 400, { error: 'Không có trường nào để cập nhật' });
    set.updated_at = Date.now();
    db.prepare(`UPDATE tasks SET ${Object.keys(set).map(k => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...set, id: wt.id });
    if (set.owner_id) auth.audit(u, 'task_assign', `#${wt.id} ${wt.task.slice(0, 80)} → giao cho ${set.owner}`, req);
    reminders.taskEvent(set.owner_id ? 'assign' : 'edit', u, wt, getTask(wt.id)); // người khác sửa / chuyển nhiệm vụ của mình → báo
    return send(res, 200, webRow(u, getTask(wt.id)));
  }
  if (wt && m === 'DELETE') return send(res, 400, { error: 'Nhiệm vụ lấy từ Google Sheet: xóa dòng trên Sheet, lần đồng bộ sau sẽ tự bỏ.' });
  if (tm && m === 'PATCH') { // nhiệm vụ sheet: chỉ sửa dữ liệu độc lập priority, field, reject
    if (!authed(req)) return send(res, 403, { error: NO_WRITE });
    const d = await readBody(req), id = +tm[1], cur = db.prepare("SELECT field, owner FROM tasks WHERE id = ? AND source = 'sheet'").get(id), hidden = hiddenFieldCodes(req.user);
    const own = cur && sheet.nameKey(cur.owner) === ownerOf(req.user);
    if (!cur || !taskScope(req.user).keys.has(sheet.nameKey(cur.owner)) || (own && hidden.has(cur.field))) return send(res, 404, { error: 'Không tìm thấy nhiệm vụ' });
    if (!own && !isAdmin(req.user)) return send(res, 403, { error: 'Chỉ người chủ trì (hoặc quản trị viên) mới sửa được nhiệm vụ này' });
    if (d.field && hiddenFieldCodes(req.user, true).has(d.field)) return send(res, 400, { error: 'Danh mục nhiệm vụ không hợp lệ' });
    const set = {};
    if ('priority' in d) { if (d.priority && !cfg.PRIORITIES.includes(d.priority)) return send(res, 400, { error: 'Ưu tiên không hợp lệ' }); set.priority = d.priority || ''; }
    if ('field' in d) { if (d.field && !db.prepare(`SELECT 1 FROM fields WHERE code = ?${org.only(req.user)}`).get(d.field)) return send(res, 400, { error: 'Lĩnh vực không hợp lệ' }); set.field = d.field || ''; }
    if ('reject' in d) set.reject = d.reject ? 1 : 0;
    const ks = Object.keys(set);
    if (!ks.length) return send(res, 400, { error: 'Không có trường nào để cập nhật' });
    db.prepare(`UPDATE tasks SET ${ks.map(k => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...set, id });
    sheetWrite.enqueue(id); // ghi ngược lên Google Sheet (chạy nền, nếu đã cấu hình)
    return send(res, 200, db.prepare('SELECT * FROM tasks WHERE id = ?').get(id));
  }

  send(res, 404, { error: 'Không có API này' });
}

/** tier.js: nhiệm vụ / phiếu do u tạo trong vài phút gần đây (form thêm mới đính kèm file ngay sau khi tạo) */
const TIER_CTX = {
  recent(kind, id, u) {
    const since = Date.now() - tier.RECENT_MS;
    if (kind === 'task') return !!db.prepare("SELECT 1 FROM tasks WHERE id = ? AND source = 'web' AND created_by = ? AND created_at > ?").get(id, u.id, since);
    if (kind === 'proposal') return !!db.prepare('SELECT 1 FROM proposals WHERE id = ? AND created_by = ? AND created_at > ?').get(id, u.id, since);
    return false;
  }
};

// Trang/tệp không cần đăng nhập: chính trang đăng nhập và những gì nó dùng (CSS, nền động, logo)
require('./hr');   // Lần 354: nạp Quản lý nhân sự ngay khi khởi động (tạo Data/hr.db nếu chưa có)
require('./hr-att'); require('./hr-req'); require('./hr-pay');   // Lần 372: nạp chấm công + đơn từ ngay khi khởi động (bảng at_*, bộ nhắc việc chạy từ đầu)
const PAGE_DIR = { '/chitieu.html': 'QLCT', '/taisan.html': 'QLTS', '/qlhttt.html': 'QLHTTT', '/nhansu.html': 'QLNS' }; // trang không nằm trong Web/index/
const ADMIN_PAGES = ['/admin.html'];   // root + quản trị viên phòng / đơn vị
const ROOT_PAGES = ['/token-test.html']; // chỉ quản trị hệ thống
// Lần 216: /enroll-device.html mở được KHÔNG cần đăng nhập (mở từ điện thoại qua mã QR) — tự nó không lộ gì: chỉ ký được passkey khớp đúng mã một-lần
// đã tạo sẵn trong một phiên token thật (auth.js enrollLinks), không có mã đó thì mọi API /api/auth/device-enroll/* đều báo "hết hạn / không hợp lệ"
const isPublic = rel => rel === '/sw.js' || rel === '/login.html' || rel === '/enroll-device.html' || rel === '/css/auth.css' || rel === '/css/theme.css' || rel === '/css/notfound.css' || rel === '/home.html' || rel === '/guide.html' || rel === '/legal.html' || rel === '/css/landing.css' || rel === '/css/info.css' || rel === '/js/landing.js' || rel === '/js/notfound.js' || rel === '/js/theme.js' || rel === '/js/auth-bg.js' || rel === '/js/login.js' || rel === '/js/vgca.js' || rel === '/js/webauthn.js' || rel === '/js/enroll-device.js' || rel === '/js/config-web.js' || rel.startsWith('/asset/');
// Lần 241 (QLCV gộp một trang, đợt 5): 13 trang QLCV = MỘT khung tĩnh (Web/index/shell.html: thanh bên + thanh trên + chân trang + script dùng chung)
// + mỗi trang một "mảnh" (Web/index/views/<tên>.html: tiêu đề, <main>, script riêng). Địa chỉ cũ (/tasks.html…) giữ nguyên và đi qua ĐÚNG các cổng quyền bên dưới; không có đường dẫn mới nào.
// Mở thường → trả khung + mảnh đã ghép; yêu cầu của js/spa.js (X-Requested-With: qlcv) → chỉ trả mảnh để thay vào khung đang mở.
const VIEW_NAMES = new Set(['index', 'soon', 'tasks', 'proposals', 'packages', 'fields', 'calendar', 'reminders', 'leaves', 'reports', 'profile', 'settings', 'admin', 'messages']);
const isView = rel => /^\/[^/]+\.html$/i.test(rel) && VIEW_NAMES.has(rel.slice(1, -5));
const viewCache = new Map();   // tên|loại → { raw, data, html }
function viewHtml(name, frag) {
  const vw = loadFile(path.join(WEB, 'index', 'views', name + '.html')).data.toString('utf8');
  let out = vw;
  if (!frag) {
    const sh = loadFile(path.join(WEB, 'index', 'shell.html')).data.toString('utf8');
    const m = (re, d = '') => { const x = re.exec(vw); return x ? x[1] || x[0] : d; };
    const main = m(/<main[\s\S]*<\/main>/), scripts = [...vw.matchAll(/<script src="[^"]+"><\/script>/g)].map(x => '  ' + x[0]).join('\n').trim();
    out = sh.replace('__DOCTITLE__', () => m(/<title>([^<]*)<\/title>/)).replace(/__PAGE__/g, () => m(/data-page="([^"]+)"/)).replace(/__DTITLE__/g, () => m(/data-title="([^"]*)"/))
      .replace('<!--VIEW-->', () => main).replace('<!--VIEW_SCRIPTS-->', () => scripts);
    out = out.replace(`<a href="${name}.html" class="sidebar-link"`, `<a href="${name}.html" class="sidebar-link active"`);
    if (name === 'messages') out = out.replace('id="btnChat" class="hdr-icon"', 'id="btnChat" class="hdr-icon active"');   // trang Tin nhắn: nút Tin nhắn sáng
  }
  const key = name + (frag ? '|f' : ''), h = viewCache.get(key) || {};
  if (h.raw !== out) { h.raw = out; h.data = Buffer.from(out, 'utf8'); h.html = null; }
  viewCache.set(key, h);
  return htmlOf(h);
}
const FIN_ONLY_PAGES = ['/chitieu.html', '/change-password.html'];   // Lần 135: tài khoản chỉ dùng QLCT chỉ mở được các trang HTML này (trang khác → về Quản lý chi tiêu); file js / css / asset vẫn tải được (không chứa dữ liệu)
const FIN_ONLY_DENY = { code: 'FIN_ONLY', error: 'Tài khoản này chỉ dùng Quản lý chi tiêu.' };
const MUST_CHANGE_OK = ['/change-password.html', '/js/change-password.js'];   // phải đổi mật khẩu: chỉ mở được trang đổi mật khẩu và script của nó
const redirect = (res, to) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }); res.end(); };
// Lần 330: đường dẫn không có thật → trang 404 (kiểu trang) hoặc chữ thường (file js / css / ảnh)
function notFound(req, res, page) {
  if (!page) return plain(res, 404, 'Không tìm thấy trang');
  try { const c = loadFile(path.join(WEB, 'index', '404.html')); return sendPacked(req, res, { 'Content-Type': MIME['.html'], Vary: 'Accept-Encoding', 'Cache-Control': 'no-store' }, htmlOf(c), '.html', 404); }
  catch { return plain(res, 404, 'Không tìm thấy trang'); }
}
// Lần 347: đã đăng nhập nhưng chưa đủ quyền vào trang → trang 403 (kiểu trang) thay vì lặng lẽ đẩy về Tổng quan
function forbidden(req, res) {
  try { const c = loadFile(path.join(WEB, 'index', '403.html')); return sendPacked(req, res, { 'Content-Type': MIME['.html'], Vary: 'Accept-Encoding', 'Cache-Control': 'no-store' }, htmlOf(c), '.html', 403); }
  catch { return plain(res, 403, 'Bạn không có quyền truy cập trang này'); }
}
const plain = (res, code, msg) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(msg); };

function serveStatic(req, res, p) {
  let rel; try { rel = decodeURIComponent(p === '/' ? '/index.html' : p); } catch { return plain(res, 400, 'Địa chỉ không hợp lệ'); }
  // Trang HTML nằm trong Web/index/ (Lần 63) nhưng địa chỉ giữ nguyên /tasks.html… (link, js/, css/ tương đối vẫn đúng).
  // Không cho mở thẳng /index/… — lách được kiểm tra quyền theo tên trang (VD /index/admin.html)
  // Quản lý chi tiêu (Lần 94): trang nằm trong Web/QLCT/ (thư mục riêng, cạnh index/), địa chỉ vẫn là /chitieu.html; không mở thẳng /QLCT/…
  if (/^\/(index|QLCT|QLTS|QLHTTT|QLNS)\//i.test(rel) || rel === '/shell.html') return notFound(req, res, !path.extname(rel) || path.extname(rel) === '.html');
  let f = path.join(WEB, /^\/[^/]+\.html$/i.test(rel) ? (PAGE_DIR[rel] || 'index') + rel : rel);
  // Chặn cả "\" (%5C): Windows coi là dấu phân cách thư mục → "/asset/x\..\..\admin.html" lọt qua isPublic('/asset/') mà mở trang khác không cần đăng nhập
  if (!f.startsWith(WEB + path.sep) || /[\\\0]/.test(rel) || rel.split('/').some(s => s.startsWith('.'))) return plain(res, 403, 'Không được truy cập');
  const page = path.extname(f) === '.html' || !path.extname(f), user = auth.sessionUser(req, res); // không có đuôi: coi như mở trang
  // Lần 332: vào địa chỉ gốc khi CHƯA đăng nhập → trang chủ giới thiệu (index/home.html); đã đăng nhập → vào thẳng Tổng quan như cũ
  if (rel === '/index.html' && !user) { rel = '/home.html'; f = path.join(WEB, 'index', 'home.html'); }
  if (rel === '/login.html' && user) return redirect(res, '/');   // đã đăng nhập thì không cần thấy trang đăng nhập
  if (!isPublic(rel)) {
    if (!user) {
      // Lần 346: chưa đăng nhập mở trang nào có thật cũng về trang chủ giới thiệu (nút Đăng nhập ở đó); địa chỉ không có thật → trang 404, không bắt đăng nhập
      if (!page) return plain(res, 401, 'Chưa đăng nhập');
      const real = isView(rel) || rel === '/meetings.html' || CTS_PAGES.includes(rel) || ADMIN_PAGES.includes(rel) || ROOT_PAGES.includes(rel) || (path.extname(f) === '.html' && fs.existsSync(f));
      return real ? redirect(res, '/') : notFound(req, res, true);
    }
    if (user.mustChange && !MUST_CHANGE_OK.includes(rel)) return page ? redirect(res, '/change-password.html?next=' + encodeURIComponent(rel)) : plain(res, 403, 'Cần đổi mật khẩu trước');
    if (user.finOnly && page && !FIN_ONLY_PAGES.includes(rel)) return redirect(res, '/chitieu.html');
    if (ADMIN_PAGES.includes(rel) && !isAdmin(user)) return forbidden(req, res);
    if (ROOT_PAGES.includes(rel) && !isRoot(user)) return forbidden(req, res);
    if (cfg.QLTS && QLTS_MOVED[rel]) return redirect(res, QLTS_MOVED[rel]);   // Lần 196: trang chứng thư cũ → Quản lý tài sản
    if (rel === '/taisan.html' && !assets.anyAccess(user)) return forbidden(req, res);   // chưa bật QLTS / chưa được phân nhóm nào
    if (!cfg.QLTS && rel === '/taisan.html') return redirect(res, '/');
    if (rel === '/leaves.html' && !require('./hr').enabledFor(user)) return redirect(res, '/');   // Lần 366: QLCV › Đơn từ — chỉ khi tổ chức bật Quản lý nhân sự
    if (rel === '/nhansu.html' && !require('./hr').pageOk(user)) return forbidden(req, res);   // Lần 354: QLNS — tổ chức chưa bật / người dùng chưa thuộc đơn vị
    if (rel === '/qlhttt.html' && !hts.pageOk(user)) return forbidden(req, res);   // Lần 288: QLHTTT — tổ chức chưa bật / chưa có phạm vi
    if (CTS_PAGES.includes(rel) && !ctsOk(user)) return forbidden(req, res);
    if (rel === '/packages.html' && !packages.pkgOk(user)) return forbidden(req, res);
    if (rel === '/chitieu.html' && !finance.allowed(user)) return redirect(res, '/settings.html#personal'); // Quản lý chi tiêu (Lần 92): chỉ người đã được duyệt + root
    if (!tier.pageAllowed(user, rel)) return redirect(res, '/'); // quản trị viên phiên OTP: trang bị ẩn hoàn toàn (Đấu thầu)
  }
  // Lần 276: Lịch họp gộp vào Lịch công tác — địa chỉ cũ (thông báo, đánh dấu trang, ?id=) chuyển sang calendar.html, giữ nguyên tham số
  if (rel === '/meetings.html') return redirect(res, '/calendar.html' + new URL(req.url, 'http://x').search);
  if (isView(rel)) {
    try { return sendPacked(req, res, { 'Content-Type': MIME['.html'], Vary: 'Accept-Encoding, X-Requested-With', 'Cache-Control': 'no-store' }, viewHtml(rel.slice(1, -5), req.headers['x-requested-with'] === 'qlcv'), '.html'); }
    catch { return notFound(req, res, true); }
  }
  let c; try { c = loadFile(f); } catch { return notFound(req, res, page); }
  const ext = path.extname(f), head = { 'Content-Type': MIME[ext] || 'application/octet-stream', Vary: 'Accept-Encoding' };
  if (ext === '.html') return sendPacked(req, res, { ...head, 'Cache-Control': 'no-store' }, htmlOf(c), ext);
  // Có ?v= (trang HTML tự gắn theo nội dung file) → giữ 1 năm; không có → hỏi lại mỗi lần, file không đổi thì 304 (không tải lại)
  const versioned = new URL(req.url, 'http://x').searchParams.has('v'), etag = `W/"${c.tag}"`;
  Object.assign(head, { 'Cache-Control': versioned ? 'private, max-age=31536000, immutable' : 'no-cache', ETag: etag });
  if (String(req.headers['if-none-match'] || '').split(/\s*,\s*/).includes(etag)) { res.writeHead(304, head); return res.end(); }
  sendPacked(req, res, head, c, ext);
}

// ===== File tĩnh: nén br / gzip + cache trình duyệt =====
// Đọc một lần, giữ trong bộ nhớ theo thời điểm sửa file (sửa file trong Web/ là tự đọc lại, không cần khởi động lại server).
// Trang HTML: tự gắn ?v=<mã nội dung> vào js/, css/, asset/ → trình duyệt dùng bản đã lưu, chỉ tải lại file nào vừa sửa.
const PACK = new Set(['.html', '.js', '.css', '.json', '.svg']); // ảnh (png, jpg, webp) vốn đã nén
const fileCache = new Map(); // đường dẫn → { mtime, size, data, tag, enc: { br, gzip } }
const hashTag = buf => crypto.createHash('sha1').update(buf).digest('base64url').slice(0, 12);
function loadFile(f) {
  const st = fs.statSync(f); if (!st.isFile()) throw new Error('không phải file');
  const c = fileCache.get(f);
  if (c && c.mtime === st.mtimeMs && c.size === st.size) return c;
  const data = fs.readFileSync(f), n = { mtime: st.mtimeMs, size: st.size, data, tag: hashTag(data), enc: {} };
  fileCache.set(f, n);
  return n;
}
/** Trang HTML với ?v= gắn vào các file của web (cache theo nội dung: file con đổi thì trang đổi theo) */
function htmlOf(c) {
  const out = c.data.toString('utf8').replace(/(\b(?:src|href)=")((?:js|css|asset)\/[^"?#]+)"/g, (all, a, ref) => {
    try { return `${a}${ref}?v=${loadFile(path.join(WEB, ref)).tag}"`; } catch { return all; }
  });
  if (!c.html || c.html.src !== out) c.html = { src: out, data: Buffer.from(out, 'utf8'), enc: {} };
  return c.html;
}
/** Gửi file (c = { data, enc }), nén nếu trình duyệt nhận và file là chữ; bản nén giữ lại cho lần sau */
function sendPacked(req, res, head, c, ext, code = 200) {
  const ae = String(req.headers['accept-encoding'] || ''), enc = !PACK.has(ext) || c.data.length < 1024 ? null : /\bbr\b/.test(ae) ? 'br' : /\bgzip\b/.test(ae) ? 'gzip' : null;
  let body = c.data;
  if (enc) {
    body = c.enc[enc] ||= enc === 'br' ? zlib.brotliCompressSync(c.data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: c.data.length > 400000 ? 5 : 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: c.data.length } })
      : zlib.gzipSync(c.data, { level: c.data.length > 400000 ? 6 : 9 });
    head['Content-Encoding'] = enc;
  }
  res.writeHead(code, { ...head, 'Content-Length': body.length });
  res.end(req.method === 'HEAD' ? undefined : body);
}

// CSP CHẶN THẬT (từ Lần 35, trước đó Report-Only): không có script viết thẳng trong HTML, không onclick=…, không eval — thêm script mới phải để file .js riêng
const CSP = ["default-src 'self'", "script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net","style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com",
  "font-src 'self' data: https://cdnjs.cloudflare.com", "img-src 'self' data: blob:", "connect-src 'self' wss://127.0.0.1:8987", "object-src 'none'", "base-uri 'self'",
  "form-action 'self'", "frame-ancestors 'none'"].join('; ');
/** DEBUG_HEADERS: in header proxy để biết proxy (Tailscale Funnel...) gửi gì → cấu hình TRUST_PROXY / PUBLIC_ORIGINS cho đúng */
function debugHeaders(req, p) {
  if (!cfg.DEBUG_HEADERS || !(p === '/' || p.endsWith('.html') || p.startsWith('/api/auth/'))) return;
  const h = req.headers, extra = Object.keys(h).filter(k => /^(x-forwarded-|x-real-ip|forwarded|tailscale-)/.test(k) && !['x-forwarded-for', 'x-forwarded-proto'].includes(k));
  log(`[header] ${req.method} ${p} | từ ${req.socket.remoteAddress} | Host=${h.host || '-'} | Origin=${h.origin || '-'} | X-Forwarded-For=${h['x-forwarded-for'] || '-'}`
    + ` | X-Forwarded-Proto=${h['x-forwarded-proto'] || '-'}${extra.map(k => ` | ${k}=${h[k]}`).join('')} → IP dùng: ${auth.ipOf(req) || '-'}, HTTPS: ${auth.isHttps(req) ? 'có' : 'không'}`);
}

http.createServer(async (req, res) => {
  if (bitdx.isHost(req)) return bitdx.serve(req, res);   // Lần 423: trang chủ công ty bitdxstudio.com — HTML tĩnh, không đăng nhập
  if (bitauto.isHost(req)) return bitauto.serve(req, res);   // Lần 422: tên miền phát bản cập nhật BIT Auto DLA — chỉ file tĩnh, không đụng phần còn lại
  const p = new URL(req.url, 'http://x').pathname;
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', CSP);
  if (auth.isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000'); // đã chạy HTTPS thì trình duyệt luôn dùng HTTPS (1 năm)
  debugHeaders(req, p);
  try {
    if (p.startsWith('/cal/')) return calendar.serveIcs(req, res, p);   // Lần 204: địa chỉ đăng ký iCal riêng (mã bí mật, không cần cookie)
    if (!p.startsWith('/api/')) return serveStatic(req, res, p);
    if (await auth.handle(req, res, p, readBody, send)) return;   // /api/auth/*: đăng nhập, đăng xuất, tài khoản, đổi mật khẩu
    if (!auth.csrfOk(req)) return send(res, 403, { error: 'Yêu cầu không hợp lệ' });
    const user = auth.sessionUser(req, res);
    if (!user) return send(res, 401, { error: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.', code: 'UNAUTHENTICATED' });
    if (user.mustChange) return send(res, 403, { error: 'Bạn cần đổi mật khẩu trước khi tiếp tục.', code: 'MUST_CHANGE_PASSWORD' });
    req.user = user; push.seen(user.sid); // thiết bị đang mở app → không đẩy thông báo tới nó (push.js)
    // Quản trị viên phiên OTP (hạn chế): chỉ các API trong danh sách cho phép (tier.js) — chặn TRƯỚC khi đụng dữ liệu
    if (user.finOnly && !p.startsWith('/api/fin/') && !(FB_SEND.test(p) && req.method === 'POST')) return send(res, 403, FIN_ONLY_DENY);   // Lần 135: mặc định TỪ CHỐI mọi API ngoài /api/fin/* (/api/auth/* đã xử lý ở trên)
    if (!tier.allowed(user, req.method, p, TIER_CTX)) { auth.audit(user, 'tier_block', `${req.method} ${p}`, req); return send(res, 403, tier.NEED_TOKEN); }
    if (auth.isProvLead(user)) {   // Lần 159: lãnh đạo cấp tỉnh CHỈ XEM (nhiệm vụ, họp, đấu thầu) — mặc định từ chối; chỉ cho đổi tổ chức đang xem + chức năng cá nhân (QLCT, thông báo)
      const hit = l => l.some(a => p === a || p.startsWith(a.endsWith('/') ? a : a + '/'));
      if (p === '/api/chat/unread' && req.method === 'GET') return send(res, 200, { total: 0, notice: 0, approval: 0 });   // chuông thông báo của trang vẫn gọi: trả 0 (lãnh đạo cấp tỉnh không dùng Tin nhắn)
      if (!(hit(['/api/org/active', '/api/fin/', '/api/push/']) || (req.method === 'POST' && FB_SEND.test(p)) || (req.method === 'GET' && hit(['/api/calendar', '/api/tasks', '/api/duties', '/api/fields', '/api/meetings', '/api/meeting-rooms', '/api/packages', '/api/org/']))))
        return send(res, 403, { error: 'Tài khoản lãnh đạo cấp tỉnh chỉ được xem nhiệm vụ, lịch họp và gói thầu.', code: 'PROV_READONLY' });
    }
    if (user.role !== 'root') {   // Lần 155: chức năng bị root tắt cho tổ chức của người này → 403 (menu chỉ là ẩn cho gọn)
      const fk = features.keyOfApi(p);
      if (fk && !features.on(org.of(user), fk, org.defaultOrgId())) return send(res, 403, { error: 'Chức năng này chưa được bật cho đơn vị của bạn. Liên hệ quản trị hệ thống nếu cần dùng.', code: 'FEATURE_OFF' });
    }
    if (p === '/api/org/logo' && req.method === 'GET') { // logo của tổ chức đang dùng (root: tổ chức đang xem; chưa chọn → tổ chức mặc định); không có → 404, trang dùng logo mặc định
      const oid = org.of(user) ?? org.defaultOrgId(), l = orgcfg.logoFile(oid);
      if (!l) return send(res, 404, { error: 'Chưa có logo riêng' });
      res.writeHead(200, { 'Content-Type': l.mime, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' }); return res.end(fs.readFileSync(l.file));
    }
    const provOrgs = () => auth.isProvLead(user) ? auth.adb.prepare('SELECT id FROM departments WHERE level = 2 AND parent_id = ?').all(user.branchId || 0).map(r => r.id) : [];   // Lần 159: các tổ chức thuộc nhánh của lãnh đạo cấp tỉnh
    if (p === '/api/org/list' && req.method === 'GET') return send(res, 200, { orgs: user.role === 'root' ? org.list() : auth.isProvLead(user) ? org.list().filter(o => provOrgs().includes(o.id)) : org.list().filter(o => o.id === org.of(user)), active: user.role === 'root' ? (user.activeOrg ?? 0) : org.of(user), noAll: user.role !== 'root' });   // Lần 140: root chọn tổ chức đang xem (0 = tất cả)
    if (p === '/api/org/active' && req.method === 'POST') {
      if (user.role !== 'root' && !auth.isProvLead(user)) return send(res, 403, { error: 'Chỉ quản trị hệ thống chọn được tổ chức đang xem.' });
      const d = await readBody(req), id = +d.orgId || 0;
      if (auth.isProvLead(user) && !provOrgs().includes(id)) return send(res, 400, { error: 'Chỉ chọn được tổ chức thuộc nhánh của bạn.' });
      if (id && !org.list().some(o => o.id === id)) return send(res, 400, { error: 'Tổ chức không hợp lệ' });
      auth.adb.prepare('UPDATE sessions SET active_org = ? WHERE id = ?').run(id, user.sid);
      return send(res, 200, { ok: true, active: id });
    }
    if (p === '/api/org/tree' && req.method === 'GET') return send(res, 200, auth.orgTreeFor(user));   // Lần 136: cây tổ chức người dùng được nhìn thấy (đường tới nút của mình + cây con nếu là quản trị viên / lãnh đạo); root: cả cây
    if (await legal.handle(req, res, p, user, { send, readBody })) return;   // Lần 287: cơ quan pháp nhân + giao quản lý HTTT toàn nhánh (root)
    if (await admin.handle(req, res, p, user, { readBody, readRaw, send, db, syncTasks, sheetWrite, attachments, reminders })) return;   // /api/admin/*: trang Quản trị
    if (await vgca.handle(req, res, p, user, { readBody, send })) return;   // /api/token-test/*: thử token VGCA (quản trị viên)
    if (await attachments.handle(req, res, p, user, { send })) return;   // /api/files/:id: tải / xóa file đính kèm
    if (await proposals.handle(req, res, p, user, { readBody, send, readRaw })) return;   // /api/proposals/*: Phiếu đề nghị
    if (await meetings.handle(req, res, p, user, { readBody, send, readRaw })) return;   // /api/meetings/*: Lịch họp
    if (await packages.handle(req, res, p, user, { readBody, send, db, tx })) return;   // /api/packages/*: trang Quản lý gói thầu
    if (await requests.handle(req, res, p, user, { readBody, send })) return;   // /api/duty-requests/*: xin quyền xem tạm thời
    if (await finance.handle(req, res, p, user, { readBody, send })) return;
    if (await assets.handle(req, res, p, user, { readBody, readRaw, send })) return;
    if (await require('./hr').handle(req, res, p, user, { readBody, readRaw, send })) return;   // Lần 354: Quản lý nhân sự
    if (await hts.handle(req, res, p, user, { readBody, readRaw, send })) return;   // Lần 288: Quản lý hệ thống thông tin
    if (await calendar.handle(req, res, p, user, { send, visibleTasks, readBody })) return;
    if (await feedback.handle(req, res, p, user, { send, readBody, readRaw })) return;   // Lần 321: nút Phản ánh (góp ý / báo lỗi / đề xuất chức năng) — ai cũng gửi, root xem
    if (await todos.handle(req, res, p, user, { send, readBody })) return;   // Lần 270: nhắc việc cá nhân (riêng tư tuyệt đối, chỉ chủ)
    if (await gsearch.handle(req, res, p, user, { send, visibleTasks })) return;
    if (/^\/api\/(tasks\/\d+\/checklist|task-templates)/.test(p) && await taskx.handle(req, res, p, user, { send, readBody, authed: () => auth.canWrite(user), visibleTasks, getTask, nextWebStt, isAdmin, ownerOf })) return;   // Lần 207: checklist con + mẫu / lặp lại   // Lần 206: tìm kiếm toàn cục
    if (p.startsWith('/api/reports')) {   // Lần 205: báo cáo tuần / tháng (thống kê thuần, xuất Excel / Word)
      const sc = taskScope(user), dm = new Map(sc.people.map(x => [x.key, x.departmentName])), deps = new Map(auth.deptTree().map(d => [d.id, d.label]));
      if (await reports.handle(req, res, p, user, { send, visibleTasks, taskStatus, deptOf: t => (t.source === 'web' ? deps.get(t.department_id) : dm.get(sheet.nameKey(t.owner))) || '' })) return;
    }   // /api/calendar/*: Lịch công tác hợp nhất (Lần 204)   // /api/assets/*: Quản lý tài sản (Lần 195; chỉ khi cfg.QLTS)   // /api/fin/*: Quản lý chi tiêu cá nhân (chỉ dữ liệu của chính người đăng nhập)
    if (await push.handle(req, res, p, user, { readBody, send })) return;   // /api/push/*: thông báo đẩy (Cài đặt → Cài đặt thông báo)
    if (await chat.handle(req, res, p, user, { readBody, send, readRaw, card: requests.card })) return;   // /api/chat/*: trang Tin nhắn
    await api(req, res, p);
  } catch (e) {
    if (e.expose) return send(res, e.code || 400, { error: e.message });
    log('Lỗi', req.method, p, e.stack || e.message);
    send(res, 500, { error: 'Máy chủ gặp lỗi khi xử lý yêu cầu. Vui lòng thử lại; nếu vẫn lỗi, báo quản trị viên.' });
  }
}).listen(cfg.PORT, cfg.HOST, () => {
  log(`Web chạy tại http://localhost:${cfg.PORT}`);
});

// Khởi động lại theo yêu cầu: "Host config/restart-server.cmd" tạo Data/restart.flag → máy chủ tự thoát, run-forever.cmd chạy lại sau 5 giây.
// (Máy chủ chạy nền bằng tác vụ "QLCV Server" nên tài khoản không có quyền quản trị không tắt thẳng tiến trình được)
const RESTART_FLAG = path.join(cfg.DATA_DIR, 'restart.flag');
try { fs.unlinkSync(RESTART_FLAG); } catch {}
setInterval(() => {
  if (!fs.existsSync(RESTART_FLAG)) return;
  try { fs.unlinkSync(RESTART_FLAG); } catch {}
  log('Khởi động lại theo yêu cầu (restart.flag)');
  process.exit(0);
}, 2000).unref();

(async () => {
  try { auth.ensureFirstAdmin(); } catch (e) { log('Không khởi tạo được tài khoản:', e.message); }
  try { seedCatalogs(); seedFieldDuties(); migrateFieldDutiesM2M(); seedDefaultFields(); seedDepartments(); org.repair(); } catch (e) { log('Không nạp được dữ liệu ban đầu:', e.message); }
  // Phiếu đề nghị: nhắc người tạo xác nhận / tự Hoàn thành — kiểm tra lúc khởi động (bù thời gian máy chủ tắt) và mỗi 30 phút
  const proposalTick = () => { try { proposals.tick(); } catch (e) { log('Lỗi nhắc phiếu đề nghị:', e.message); } };
  proposalTick(); setInterval(proposalTick, 30 * 60000);
  startDbBackup(); // đặt TRƯỚC lần đồng bộ Google Sheet (đồng bộ chậm / treo vì mất mạng không được cản sao lưu)
  try { await syncTasks(); } catch (e) { log('Không đồng bộ được nhiệm vụ từ Google Sheet:', e.message); }
  taskx.startRecurring({ nextWebStt }, log);   // Lần 207: nhiệm vụ lặp lại từ mẫu
  assets.startAlerts(log);   // Lần 201: nhắc bảo hành thiết bị sắp hết (QLTS)
  todos.start(log); // nhắc việc cá nhân: gửi các mốc đến hạn mỗi phút
  reminders.start(log); // nhắc việc hằng ngày (sau lần đồng bộ đầu để số liệu mới nhất; máy chủ bật muộn trong ngày thì gửi bù)
  setInterval(() => syncTasks().catch(e => log('Lỗi đồng bộ:', e.message)), cfg.SYNC_MINUTES * 60000);
  sheetWrite.start();
  require('./tokenwatch').start(); // token VGCA của quản trị viên: kiểm thu hồi (CRL) + nhắc sắp hết hạn
})();

// Sao lưu CSDL tự động (Lần 130): mỗi ngày MỘT bản (từ 02:00; chưa có bản nào thì sau khởi động ~2 phút) vào Backups/DB-backups, giữ 14 bản mới nhất (tiền tố "daily").
// Chỉ chạy khi máy chủ dùng đúng thư mục Data/ cạnh Server/ VÀ có thư mục ../../Backups/DB-backups (cấu trúc Production) — máy chủ thử (DATA_DIR khác) không đụng tới.
// Ép bằng biến BACKUP_DIR (thư mục đích) hoặc BACKUP_DIR=off để tắt; BACKUP_DELAY_MS đổi độ trễ lần kiểm đầu (dùng khi thử). Lỗi chỉ ghi nhật ký, không làm sập máy chủ.
function startDbBackup() {
  const env = process.env.BACKUP_DIR;
  if (env === 'off') return;
  const dir = env ? path.resolve(env) : path.resolve(__dirname, '..', '..', 'Backups', 'DB-backups');
  if (!env && (path.resolve(cfg.DATA_DIR) !== path.resolve(__dirname, '..', 'Data') || !fs.existsSync(dir))) return;
  const { backup, stamp } = require('./backup-db');
  const tick = () => {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const last = fs.readdirSync(dir).filter(n => /^daily-\d{8}-\d{6}$/.test(n)).sort().pop(), now = new Date();
      if (last && (last.slice(6, 14) === stamp(now).slice(0, 8) || now.getHours() < 2)) return; // hôm nay đã có rồi / chưa tới 02:00
      const r = backup({ dataDir: cfg.DATA_DIR, keyFile: cfg.TWOFA_KEY_FILE, destRoot: dir, prefix: 'daily', keep: 14 });
      log(`Đã sao lưu CSDL tự động (${r.files.join(', ')}) → ${path.basename(r.dest)}` + (r.removed.length ? `; xóa bản cũ ${r.removed.length}` : ''));
    } catch (e) { log('Lỗi sao lưu CSDL tự động:', e.message); }
  };
  setTimeout(tick, +process.env.BACKUP_DELAY_MS || 120000).unref();
  setInterval(tick, 10 * 60000).unref();
}
