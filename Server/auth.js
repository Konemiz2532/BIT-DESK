// server/auth.js — đăng nhập, phiên, đổi mật khẩu, phân quyền. Không cần thư viện ngoài (dùng crypto có sẵn của Node).
const crypto = require('crypto'), fs = require('fs'), path = require('path'), { promisify } = require('util');
const cfg = require('./config-server'), open = require('./opendb'), twofa = require('./twofa'), vgca = require('./vgca'), webauthn = require('./webauthn');
const scrypt = promisify(crypto.scrypt);
const log = (...a) => console.log(new Date().toLocaleString('vi-VN'), ...a);

fs.mkdirSync(path.dirname(cfg.ACCOUNTS_DB), { recursive: true });
const adb = open(cfg.ACCOUNTS_DB, 'snapshot-accounts.sql');
adb.exec('PRAGMA foreign_keys = ON');
adb.exec(fs.readFileSync(path.join(__dirname, 'accounts.sql'), 'utf8'));
// Nâng cấp CSDL tài khoản tạo bởi bản cũ: thêm cột hồ sơ, admin_key, mở khóa phiên
const colsOf = t => adb.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
for (const [t, c, def] of [['users', 'phone', "TEXT NOT NULL DEFAULT ''"], ['users', 'position', "TEXT NOT NULL DEFAULT ''"], ['users', 'department', "TEXT NOT NULL DEFAULT ''"],
  ['users', 'avatar', 'TEXT'], ['users', 'cover', 'TEXT'], ['users', 'admin_key_hash', 'TEXT'], ['users', 'admin_key_at', 'INTEGER'], ['users', 'admin_key_by', 'TEXT'], ['users', 'admin_key_used_at', 'INTEGER'],
  ['sessions', 'unlock_until', 'INTEGER NOT NULL DEFAULT 0'], ['duties', 'department_id', 'INTEGER'], ['sessions', 'active_org', 'INTEGER'],   // active_org (Lần 140): tổ chức root đang xem — NULL = tổ chức mặc định, 0 = tất cả
  // Lần 135: tài khoản CHỈ dùng Quản lý chi tiêu (1 = bị chặn khỏi mọi trang / API của QLCV; chỉ root tạo, bỏ cờ này là cấp quyền QLCV trên chính tài khoản đó)
  ['users', 'fin_only', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'branch_id', 'INTEGER'],   // Lần 159: nhánh tổ chức cấp 1 của lãnh đạo cấp tỉnh (prov_lead); NULL với mọi người khác
  // Xác thực 2 lớp (Lần 71): khóa TOTP đã mã hóa, mã dự phòng, hạng phiên. Phiên admin cũ (chưa có hạng) bị sessionUser bỏ → phải đăng nhập lại qua bước 2
  ['users', 'totp_secret', 'TEXT'], ['users', 'totp_at', 'INTEGER'], ['users', 'totp_last', 'INTEGER'], ['users', 'totp_backup', 'TEXT'],
  ['sessions', 'tier', "TEXT NOT NULL DEFAULT 'pw'"], ['audit_log', 'tier', 'TEXT'],
  // Token VGCA (Lần 74): chứng thư đã ghim (base64 DER) + vân tay SHA-256, tên, hạn; mã thử thách đang chờ ký của lượt đăng nhập dở
  ['users', 'token_cert', 'TEXT'], ['users', 'token_fp', 'TEXT'], ['users', 'token_subject', 'TEXT'], ['users', 'token_until', 'INTEGER'], ['users', 'token_at', 'INTEGER'],
  ['login_pending', 'challenge', 'TEXT'], ['sessions', 'token_id', 'INTEGER'],
  // Lần 77 (tokenwatch.js): token bị thu hồi lúc nào (theo CRL), lần kiểm CRL gần nhất, mốc nhắc hạn đã báo (số ngày còn lại)
  ['user_tokens', 'revoked_at', 'INTEGER'], ['user_tokens', 'crl_checked_at', 'INTEGER'], ['user_tokens', 'alert_days', 'INTEGER'],
  ['sessions', 'passkey_id', 'INTEGER']])   // Lần 215: đăng nhập bằng passkey (Face ID / vân tay của thiết bị) — gỡ passkey thì đóng phiên đã đăng nhập bằng nó
  if (!colsOf(t).includes(c)) adb.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`);
// Thời điểm cấp mật khẩu tạm (hết hạn sau cfg.TEMP_PASSWORD_HOURS). Lần đầu thêm cột: mật khẩu tạm đang chờ tính từ lúc nâng cấp
// Hạn riêng của mật khẩu tạm (Lần 91: xuất Excel tài khoản chưa đăng nhập → hạn 10 giờ). NULL = theo cfg.TEMP_PASSWORD_HOURS
for (const [c, t] of [['transfer_to_org', 'INTEGER'], ['transferred_at', 'INTEGER'], ['transferred_by', 'TEXT'], ['fin_moved_to', 'INTEGER']]) if (!colsOf('users').includes(c)) adb.exec(`ALTER TABLE users ADD COLUMN ${c} ${t}`);   // Lần 145: chuyển công tác
if (!colsOf('users').includes('temp_password_until')) adb.exec('ALTER TABLE users ADD COLUMN temp_password_until INTEGER');
if (!colsOf('users').includes('temp_password_at')) {
  adb.exec('ALTER TABLE users ADD COLUMN temp_password_at INTEGER');
  adb.prepare('UPDATE users SET temp_password_at = ? WHERE must_change_password = 1').run(Date.now());
}
// Phòng của tài khoản (chọn từ bảng departments, admin gán): quyết định lãnh đạo phòng xem nhiệm vụ của ai.
// Tên viết tắt của phòng (thanh bên): lần đầu thêm cột thì điền theo cfg.DEPARTMENT_SHORT_SEED (so tên không phân biệt hoa/thường, chỉ ghi vào cột mới)
if (!colsOf('departments').includes('short_name')) {
  adb.exec("ALTER TABLE departments ADD COLUMN short_name TEXT NOT NULL DEFAULT ''");
  const set = adb.prepare("UPDATE departments SET short_name = ? WHERE lower(trim(name)) = lower(trim(?)) AND short_name = ''");
  Object.entries(cfg.DEPARTMENT_SHORT_SEED || {}).forEach(([n, s]) => set.run(s, n));
}
// Thứ tự phòng (trang Quản trị, danh sách chọn phòng): lần đầu thêm cột thì xếp theo cfg.DEPARTMENT_SHORT_SEED, phòng khác xếp sau theo id. Chỉ ghi vào cột mới
if (!colsOf('departments').includes('sort_order')) {
  adb.exec('ALTER TABLE departments ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0');
  const key = s => String(s).normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase(), order = Object.keys(cfg.DEPARTMENT_SHORT_SEED || {}).map(key);
  const set = adb.prepare('UPDATE departments SET sort_order = ? WHERE id = ?');
  adb.prepare('SELECT id, name FROM departments').all().forEach(d => { const i = order.indexOf(key(d.name)); set.run(i >= 0 ? i + 1 : 100 + d.id, d.id); });
}
// Cây tổ chức: parent_id (NULL = trực thuộc Tổ chức), kind ('phong' | 'donvi'). Lần đầu thêm cột: tên bắt đầu bằng "Chi cục" / "Trung tâm" → đơn vị trực thuộc
if (!colsOf('departments').includes('kind')) {
  adb.exec("ALTER TABLE departments ADD COLUMN kind TEXT NOT NULL DEFAULT 'phong'");
  adb.exec("UPDATE departments SET kind = 'donvi' WHERE lower(trim(name)) LIKE 'chi cục%' OR lower(trim(name)) LIKE 'trung tâm%'");
}
// Lần 256: loại tổ chức của nút cấp 2 — 'nn' cơ quan nhà nước (tổ chức, ban, ngành…; mặc định) | 'dn' doanh nghiệp. Chỉ đổi cách GỌI trên giao diện (Tổ chức / Công ty, Lãnh đạo tổ chức / Ban giám đốc), không đổi quyền
if (!colsOf('departments').includes('org_type')) adb.exec("ALTER TABLE departments ADD COLUMN org_type TEXT NOT NULL DEFAULT 'nn'");
if (!colsOf('departments').includes('parent_id')) adb.exec('ALTER TABLE departments ADD COLUMN parent_id INTEGER REFERENCES departments(id)');
// Bản cũ: tên phòng UNIQUE toàn bảng → dựng lại bảng bỏ ràng buộc (giữ nguyên id). Tắt khóa ngoại trong lúc dựng để không xóa lây position_departments
if (/\bUNIQUE\b/i.test((adb.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'departments'").get() || {}).sql || '')) {
  adb.exec('PRAGMA foreign_keys = OFF');
  try {
    adb.exec(`BEGIN;
      CREATE TABLE departments_new (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL COLLATE NOCASE, created_at INTEGER NOT NULL,
        short_name TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'phong', parent_id INTEGER REFERENCES departments(id));
      INSERT INTO departments_new (id, name, created_at, short_name, sort_order, kind, parent_id) SELECT id, name, created_at, short_name, sort_order, kind, parent_id FROM departments;
      DROP TABLE departments;
      ALTER TABLE departments_new RENAME TO departments;
      COMMIT;`);
  } catch (e) { try { adb.exec('ROLLBACK'); } catch { /* đã rollback */ } throw e; } finally { adb.exec('PRAGMA foreign_keys = ON'); }
}
// Nguồn nhiệm vụ của phòng: 'sheet' (kéo từ Google Sheet) | 'web' (nhập trên web) | NULL (phòng của đơn vị: theo đơn vị). Chỉ quản trị viên đổi.
// Lần đầu thêm cột: phòng thuộc Tổ chức tên cfg.DEPARTMENT_SEED (Phòng Chuyển đổi số) → sheet, phòng / đơn vị thuộc Tổ chức khác → web
if (!colsOf('departments').includes('task_source')) {
  adb.exec('ALTER TABLE departments ADD COLUMN task_source TEXT');
  adb.exec("UPDATE departments SET task_source = 'web' WHERE parent_id IS NULL");
  adb.prepare("UPDATE departments SET task_source = 'sheet' WHERE parent_id IS NULL AND lower(trim(name)) = lower(trim(?))").run(cfg.DEPARTMENT_SEED);
}
// Lần 136 (v10.0.0): cây tổ chức 4 cấp trong CÙNG bảng departments, cột level: 1 = tỉnh (UBND), 2 = tổ chức, 3 = phòng / đơn vị thuộc tổ chức, 4 = phòng của đơn vị.
// Mã cũ chỉ biết "phòng / đơn vị" (level 3, 4): hai nút 1, 2 không lẫn vào danh sách phòng (deptTree lọc level >= 3), deptParentId chỉ trả cha là level 3,
// deptTree trả parent_id = NULL cho phòng thuộc tổ chức như trước. Lần đầu: tạo nút tỉnh + nút tổ chức, gắn các phòng / đơn vị đang trực thuộc Tổ chức (parent_id NULL) vào nút tổ chức.
// Quay lui bản này = khôi phục CSDL từ bản sao lưu trước deploy (nút cha của các phòng đã đổi), không chỉ chép lại mã.
if (!colsOf('departments').includes('level')) adb.exec('ALTER TABLE departments ADD COLUMN level INTEGER');
if (adb.prepare('SELECT COUNT(*) AS c FROM departments WHERE level IS NULL').get().c || !adb.prepare('SELECT 1 FROM departments WHERE level = 2').get()) {
  adb.exec('BEGIN');
  try {
    const mk = (name, short, kind, parent, level, sort) => adb.prepare('INSERT INTO departments (name, short_name, kind, parent_id, level, sort_order, created_at) VALUES (?,?,?,?,?,?,?)').run(name, short, kind, parent, level, sort, Date.now()).lastInsertRowid;
    const l1 = (adb.prepare('SELECT id FROM departments WHERE level = 1 ORDER BY id').get() || {}).id || mk('Ủy ban nhân dân tỉnh Ninh Bình', 'UBND TỈNH NINH BÌNH', 'tinh', null, 1, 0);
    const l2 = (adb.prepare('SELECT id FROM departments WHERE level = 2 ORDER BY id').get() || {}).id || mk('Sở Khoa học và Công nghệ', 'SỞ KH&CN', 'so', l1, 2, 1);
    adb.prepare('UPDATE departments SET parent_id = ?, level = 3 WHERE level IS NULL AND parent_id IS NULL').run(l2);
    adb.exec('UPDATE departments SET level = 4 WHERE level IS NULL');
    adb.exec('COMMIT');
  } catch (e) { adb.exec('ROLLBACK'); throw e; }
}
// Lần đầu thêm cột: tài khoản nào ghi "Phòng / đơn vị công tác" trùng tên một phòng thì gán luôn (chỉ ghi vào cột mới).
if (!colsOf('users').includes('department_id')) {
  adb.exec('ALTER TABLE users ADD COLUMN department_id INTEGER');
  adb.exec("UPDATE users SET department_id = (SELECT d.id FROM departments d WHERE lower(trim(d.name)) = lower(trim(users.department))) WHERE trim(department) <> ''");
}

// Lần 139 (v10.1.0, giai đoạn 2A): cô lập theo TỔ CHỨC — cột org_id (id nút tổ chức = departments.level 2) cho phòng / đơn vị, tài khoản, lĩnh vực (duties), chức vụ.
// Root không thuộc tổ chức nào (org_id NULL = mọi tổ chức). Bảng của data.db có org_id riêng (org.js). Điền dòng chưa có tổ chức mỗi lần khởi động (rẻ: chỉ dòng NULL).
for (const t of ['departments', 'users', 'duties', 'positions']) if (!colsOf(t).includes('org_id')) adb.exec(`ALTER TABLE ${t} ADD COLUMN org_id INTEGER`);
// Lần 166 (QLTS, bước 1): mã viết tắt của tổ chức dùng trong MÃ TÀI SẢN (vd skhcn → skhcn-1011-0001): chữ thường không dấu, duy nhất giữa các tổ chức; trống = tổ chức chưa dùng được QLTS. Sở KH&CN được đặt sẵn 'skhcn' MỘT lần (khi chưa tổ chức nào có mã)
if (!colsOf('departments').includes('asset_code')) adb.exec("ALTER TABLE departments ADD COLUMN asset_code TEXT NOT NULL DEFAULT ''");
adb.exec("CREATE UNIQUE INDEX IF NOT EXISTS ux_dept_asset_code ON departments(asset_code) WHERE asset_code <> ''");
adb.prepare("UPDATE departments SET asset_code = 'skhcn' WHERE level = 2 AND short_name = 'SỞ KH&CN' AND NOT EXISTS (SELECT 1 FROM departments WHERE asset_code <> '')").run();
/** Điền org_id cho dòng chưa có tổ chức (dữ liệu cũ; hạt giống nạp lúc khởi động; dòng chèn bằng đường khác): theo phòng / tổ tiên, không có thì tổ chức mặc định. Gọi lúc khởi động (và sau các hàm nạp hạt giống) */
function repairOrgIds() {
  const so = (adb.prepare('SELECT id FROM departments WHERE level = 2 ORDER BY sort_order, id').get() || {}).id;
  if (!so) return;
  adb.exec('UPDATE departments SET org_id = id WHERE level = 2 AND org_id IS NULL');
  for (const lv of [3, 4]) adb.prepare('UPDATE departments SET org_id = COALESCE((SELECT p.org_id FROM departments p WHERE p.id = departments.parent_id), ?) WHERE level = ? AND org_id IS NULL').run(so, lv);
  adb.prepare("UPDATE users SET org_id = COALESCE((SELECT d.org_id FROM departments d WHERE d.id = users.department_id), ?) WHERE org_id IS NULL AND role <> 'root'").run(so);
  adb.prepare('UPDATE duties SET org_id = COALESCE((SELECT d.org_id FROM departments d WHERE d.id = duties.department_id), ?) WHERE org_id IS NULL').run(so);
  // Lần 143: chức vụ là DANH MỤC CHUNG toàn tỉnh (org_id NULL) — không gán tổ chức cho dòng nào; phạm vi dùng ở phòng nào do từng tổ chức gắn (position_departments).
  // Chỉ chức vụ riêng do quản trị viên một tổ chức tự tạo mới có org_id (gán lúc tạo).
}
repairOrgIds();
/** Bỏ ràng buộc UNIQUE viết thẳng trong cột (SQLite không gỡ được bằng ALTER): dựng lại bảng giữ nguyên id + chỉ mục, rồi tạo chỉ mục duy nhất theo (tổ chức, mã / tên). Chạy MỘT lần (khi còn UNIQUE trong CREATE TABLE) */
function dropUnique(d, table, uniqueIndexSql) {
  const row = d.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  if (!row) return false;
  if (!/\bUNIQUE\b/i.test(row.sql)) { d.exec(uniqueIndexSql); return false; }
  const idx = d.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL").all(table).map(r => r.sql);
  const cols = d.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name).join(', ');
  const sql = row.sql.replace(/\bUNIQUE\b\s*/gi, '').replace(new RegExp(`CREATE TABLE\\s+"?${table}"?`, 'i'), `CREATE TABLE ${table}_new`);
  d.exec('PRAGMA foreign_keys = OFF');
  try {
    d.exec('BEGIN'); d.exec(sql); d.exec(`INSERT INTO ${table}_new (${cols}) SELECT ${cols} FROM ${table}`); d.exec(`DROP TABLE ${table}`); d.exec(`ALTER TABLE ${table}_new RENAME TO ${table}`);
    idx.forEach(s => d.exec(s)); d.exec(uniqueIndexSql); d.exec('COMMIT');
  } catch (e) { try { d.exec('ROLLBACK'); } catch { /* đã rollback */ } throw e; } finally { d.exec('PRAGMA foreign_keys = ON'); }
  return true;
}
dropUnique(adb, 'duties', 'CREATE UNIQUE INDEX IF NOT EXISTS ux_duties_org_code ON duties(COALESCE(org_id, 0), code COLLATE NOCASE)');
dropUnique(adb, 'positions', 'CREATE UNIQUE INDEX IF NOT EXISTS ux_positions_org_name ON positions(COALESCE(org_id, 0), name COLLATE NOCASE)');
/** Lần 142: chức vụ dùng chung gom về MỘT nhóm dùng lại cho mọi tổ chức (trước đó mỗi tổ chức mới bị nhân bản "Trưởng phòng", "Nhân viên"... → 60 dòng). Chạy lại nhiều lần vẫn đúng:
 *  (1) xóa bản nhân bộ mẫu ở các tổ chức khác trùng tên với chức vụ dùng chung của tổ chức mặc định; (2) chức vụ dùng chung của tổ chức mặc định → org_id NULL (của mọi tổ chức) */
function shareCommonPositions() {
  // Lần 143: MỌI chức vụ hiện có (Kế toán, Văn thư, Chánh Văn phòng, Giám đốc… — tổ chức nào cũng có văn phòng và đơn vị sự nghiệp) thành danh mục chung; liên kết phòng giữ nguyên
  // (phòng của tổ chức nào thì thuộc tổ chức đó). Xóa bản nhân bộ mẫu còn sót ở tổ chức khác (không gắn phòng, trùng tên chức vụ chung).
  if (adb.prepare('PRAGMA user_version').get().user_version >= 143) return;   // chỉ MỘT lần: về sau chức vụ riêng do quản trị viên tổ chức tạo giữ nguyên org_id
  const so = (adb.prepare('SELECT id FROM departments WHERE level = 2 ORDER BY sort_order, id').get() || {}).id; if (!so) return;
  adb.prepare(`DELETE FROM positions WHERE org_id IS NOT NULL AND org_id <> ? AND at_so = 0 AND NOT EXISTS (SELECT 1 FROM position_departments d WHERE d.position_id = positions.id)
    AND name IN (SELECT p2.name FROM positions p2 WHERE p2.org_id IS NULL OR p2.org_id = ?)`).run(so, so);
  adb.prepare(`UPDATE positions SET org_id = NULL WHERE org_id = ? AND name <> 'Quản trị hệ thống' COLLATE NOCASE`).run(so);
  adb.exec('PRAGMA user_version = 143');
}
shareCommonPositions();

// Chức vụ: bản 8.16.0–8.16.2 gọi cột cấp tổ chức là is_leader → đổi tên, giữ nguyên giá trị
if (colsOf('positions').includes('is_leader')) adb.exec('ALTER TABLE positions RENAME COLUMN is_leader TO at_so');
// Lần 156: chức vụ chỉ có ở MỘT nhánh tổ chức cấp 1 (vd chỉ UBND tỉnh, không có ở Tỉnh ủy): positions.branch_id = id nút cấp 1; NULL = mọi nhánh
if (!colsOf('positions').includes('branch_id')) adb.exec('ALTER TABLE positions ADD COLUMN branch_id INTEGER');
/** Nhánh (nút cấp 1) của một tổ chức */
const branchOfOrg = orgId => orgId ? (adb.prepare('SELECT parent_id FROM departments WHERE id = ?').get(orgId) || {}).parent_id ?? null : null;
// Lần đầu (bảng trống) nạp theo cfg.POSITION_SEED, chức vụ đang ghi ở tài khoản mà chưa có trong danh sách thì thêm vào cuối
if (!adb.prepare('SELECT COUNT(*) AS c FROM positions').get().c) {
  const ins = adb.prepare('INSERT OR IGNORE INTO positions (name, at_so, sort_order, created_at) VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM positions), ?)');
  (cfg.POSITION_SEED || []).forEach(([n, so]) => ins.run(n, so ? 1 : 0, Date.now()));
  adb.prepare("SELECT DISTINCT trim(position) AS n FROM users WHERE trim(position) <> ''").all().forEach(r => ins.run(r.n, 0, Date.now()));
}
/** Chức vụ riêng của root (Lần 80): chỉ một tài khoản giữ → ẩn hoàn toàn khỏi danh sách chức vụ (tab Chức vụ, ô chọn), không ai khác chọn / sửa / xóa được */
const SYS_POSITION = 'Quản trị hệ thống';
/** Danh sách chức vụ theo thứ tự: [{ id, name, at_so, sort_order, department_ids: [] }]. Không cấp tổ chức và không phòng nào = dùng chung mọi nơi */
function positionList(u) {
  // Lần 139: chức vụ riêng từng tổ chức — truyền người dùng u (không phải root) → chỉ chức vụ của tổ chức đó
  const own = u ? (u.role === 'root' ? (u.activeOrg ?? null) : (u.org_id ?? u.orgId ?? (defaultOrg() || {}).id)) : null;   // root: theo tổ chức đang xem (null = tất cả)
  const links = adb.prepare('SELECT position_id, department_id FROM position_departments').all();
  const br = own ? branchOfOrg(own) : null;   // Lần 156: chỉ chức vụ của nhánh mình (hoặc chức vụ không giới hạn nhánh)
  return adb.prepare(`SELECT * FROM positions WHERE name <> ? COLLATE NOCASE${own ? ' AND (org_id = ' + +own + ' OR org_id IS NULL)' : ''} ORDER BY sort_order, id`).all(SYS_POSITION)   // Lần 142: của tổ chức + dùng chung (org_id NULL)
    .filter(x => !own || x.branch_id == null || x.branch_id === br)
    .map(x => ({ ...x, department_ids: links.filter(l => l.position_id === x.id).map(l => l.department_id) }));
}
/** Chức vụ có dùng được cho phòng depId (null = không thuộc phòng = cấp tổ chức) không. Không tìm thấy chức vụ → true (profileFields đã kiểm tra tên) */
function positionFits(name, depId, orgId) {
  // Lần 140: chức vụ riêng từng tổ chức — tra theo tổ chức của phòng (hoặc orgId nếu không thuộc phòng); chỉ có ở tổ chức khác thì KHÔNG dùng được
  const oid = orgId ?? (depId ? (orgOfDept(depId) || {}).id : null) ?? (defaultOrg() || {}).id ?? null;
  const p = name && adb.prepare('SELECT id, at_so, branch_id FROM positions WHERE name = ? AND (org_id IS ? OR org_id IS NULL) ORDER BY org_id IS NULL LIMIT 1').get(name, oid);   // chức vụ riêng của tổ chức trước, rồi dùng chung
  if (!p) return !(name && adb.prepare('SELECT 1 FROM positions WHERE name = ?').get(name));
  if (p.branch_id != null && oid && p.branch_id !== branchOfOrg(oid)) return false;   // Lần 156: chức vụ chỉ có ở nhánh cấp 1 khác
  const deps = adb.prepare('SELECT department_id FROM position_departments WHERE position_id = ?').all(p.id).map(r => r.department_id);
  if (!deps.length && !p.at_so) return true; // dùng chung
  return depId == null ? !!p.at_so : deps.includes(depId);
}

// Quyền: quản trị hệ thống (root — đúng MỘT tài khoản, toàn quyền), quản trị viên phòng / đơn vị (admin — cán bộ kiêm quản trị, mỗi phòng / đơn vị tối đa một,
// quyền như root nhưng chỉ trong phòng / đơn vị mình kể cả phòng con; không có Hệ thống, Token), lãnh đạo tổ chức (unit_lead), lãnh đạo phòng / đơn vị (dept_lead),
// lãnh đạo phòng sự nghiệp (sub_lead: phòng của đơn vị trực thuộc), nhân viên. Ngoài root / admin, mọi quyền đều được sửa (không quản trị); khác nhau ở phạm vi xem.
// Lần 80: quyền admin cũ (toàn quyền) đổi tên thành root; không ai (kể cả root) tạo thêm root — chỉ CSDL mới tự tạo một root (ensureFirstAdmin)
const ROLES = ['root', 'admin', 'lead', 'staff'];   // Lần 268: quyền chuẩn DUY NHẤT được ghi; CHECK của cột role cũng chỉ còn 4 mã khi không còn hàng mã cũ (khối roles_check4)
const ROLES_DB = [...ROLES, 'specialist', 'dept_lead', 'unit_lead', 'sub_lead', 'prov_lead'];   // mã cũ: chỉ để ĐỌC / nâng cấp CSDL cũ, không còn được ghi   // prov_lead (Lần 159): lãnh đạo cấp tỉnh (nút cấp 1)
const ADMINS = ['root', 'admin']; // có trang Quản trị + bắt buộc xác thực 2 lớp
const isRoot = u => !!u && u.role === 'root';
const isAdmin = u => !!u && ADMINS.includes(u.role);
// ===== Quyền chung theo vị trí trong cây (Lần 266, bước 2): root | admin | lead | staff — "lãnh đạo" và "nhân viên" của MỘT NÚT, không gắn cấp =====
// Mã cũ (unit_lead / dept_lead / sub_lead / prov_lead / specialist) vẫn được hiểu trong giai đoạn chuyển: mọi nơi kiểm quyền đi qua các hàm dưới, không so sánh mã trực tiếp.
//   Lãnh đạo đứng đầu tổ chức (cũ unit_lead) = lãnh đạo KHÔNG thuộc phòng / không có nhánh;  lãnh đạo nhánh cấp 1 (cũ prov_lead) = lãnh đạo có branch_id, không thuộc phòng;
//   lãnh đạo phòng (cũ dept_lead / sub_lead) = lãnh đạo thuộc một phòng.   Hàm nhận cả hàng CSDL (department_id / branch_id) lẫn người dùng đã dựng (departmentId / branchId).
const _dep = u => u.department_id ?? u.departmentId ?? null, _bra = u => u.branch_id ?? u.branchId ?? null;
const isProvLead = u => !!u && (u.role === 'prov_lead' || (u.role === 'lead' && _dep(u) == null && _bra(u) != null));
const isUnitLead = u => !!u && (u.role === 'unit_lead' || (u.role === 'lead' && _dep(u) == null && _bra(u) == null));
const isDeptLeadRole = u => !!u && (u.role === 'dept_lead' || u.role === 'sub_lead' || (u.role === 'lead' && _dep(u) != null));
const isStaff = u => !!u && (u.role === 'specialist' || u.role === 'staff');
/** Đoạn SQL tương ứng (a = tiền tố bảng, ví dụ 'u.') — dùng trong WHERE thay cho "role = 'unit_lead'" / "role IN (DEPT_LEADS)" */
const sqlUnitLead = (a = '') => `(${a}role = 'unit_lead' OR (${a}role = 'lead' AND ${a}department_id IS NULL AND ${a}branch_id IS NULL))`;
const sqlDeptLead = (a = '') => `(${a}role IN ('dept_lead', 'sub_lead') OR (${a}role = 'lead' AND ${a}department_id IS NOT NULL))`;
const sqlProvLead = (a = '') => `(${a}role = 'prov_lead' OR (${a}role = 'lead' AND ${a}department_id IS NULL AND ${a}branch_id IS NOT NULL))`;
const sqlStaff = (a = '') => `${a}role IN ('specialist', 'staff')`;
const DEPT_LEADS = ['dept_lead', 'sub_lead']; // (còn xuất để tương thích — dùng isDeptLeadRole / sqlDeptLead) lãnh đạo cấp phòng: xem nhiệm vụ / lĩnh vực của phòng mình (dept_lead ở đơn vị trực thuộc: cả phòng con)
// Quản trị viên phòng xem nhiệm vụ / gói thầu của phòng mình như lãnh đạo phòng (không vào danh sách người duyệt — DEPT_LEADS)
/** Cấp trên gần nhất của một người, theo TỔ CHỨC CẤP 1-2-3-4 (Lần 255) — không ngầm định "Tổ chức": phần mềm phục vụ cả cơ quan nhà nước lẫn doanh nghiệp.
 *  Bắt đầu từ đơn vị của người đó (người là lãnh đạo thì từ đơn vị cha), đi lên từng cấp 4 → 3 tới khi có lãnh đạo (DEPT_LEADS), rồi tới lãnh đạo đứng đầu tổ chức cấp 2 (unit_lead: giám đốc / phó giám đốc, lãnh đạo tổ chức…).
 *  Dùng chung cho xác nhận hoàn thành nhiệm vụ và ký duyệt phiếu đề nghị. Rỗng = chưa có ai. */
function nearestLeaders(ownerId, deptId, orgId) {
  const o = adb.prepare('SELECT id, role, department_id, branch_id FROM users WHERE id = ?').get(ownerId); if (!o) return [];
  const tree = new Map(deptTree().map(d => [d.id, d])), q = (where, ...a) => adb.prepare(`SELECT id, full_name, username FROM users WHERE active = 1 AND id <> ? AND ${where} ORDER BY full_name`).all(ownerId, ...a);
  let dep = deptId ? tree.get(deptId) : null, r = [];
  if (dep && isDeptLead(o)) dep = tree.get(dep.parent_id);
  for (let i = 0; dep && dep.level >= 3 && !r.length && i < 8; i++, dep = tree.get(dep.parent_id))
    r = q(`department_id = ? AND ${sqlDeptLead()}`, dep.id);
  if (!r.length && orgId != null) r = q(`org_id = ? AND ${sqlUnitLead()}`, orgId);
  return r;
}
const isDeptLead = u => !!u && (isDeptLeadRole(u) || u.role === 'admin');
/** Mã quyền chuẩn của một mã (mã cũ → mã mới): chỉ đổi tên mã; vị trí trong cây (phòng / nhánh) quyết định lãnh đạo thuộc cấp nào */
const normRole = r => ({ unit_lead: 'lead', dept_lead: 'lead', sub_lead: 'lead', prov_lead: 'lead', specialist: 'staff' }[r] || r);
// Ràng buộc CHECK của cột role thiếu quyền nào trong ROLES (CSDL cũ: editor / viewer; bản trước 8.18: chưa có sub_lead) → dựng lại bảng users,
// quyền không còn dùng → nhân viên. Giữ nguyên id, không mất phiên đăng nhập (tắt khóa ngoại trong lúc dựng)
{
  const sql = adb.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get().sql;
  if (ROLES.some(r => !sql.includes(`'${r}'`))) {   // thiếu mã CHUẨN (CSDL cũ) → dựng lại với đủ mã chuẩn + mã cũ; việc siết còn 4 mã làm ở khối roles_check4 bên dưới
    const cols = colsOf('users'), inList = ROLES_DB.map(r => `'${r}'`).join(', ');
    const newSql = sql.replace(/^CREATE TABLE\s+"?users"?/i, 'CREATE TABLE users_new')
      .replace(/DEFAULT\s+'\w+'\s+CHECK\s*\(\s*role\s+IN\s*\([^)]*\)\s*\)/i, `DEFAULT 'specialist' CHECK (role IN (${inList}))`);
    if (newSql === sql || ROLES_DB.some(r => !newSql.includes(`'${r}'`))) throw new Error('Không nâng cấp được bảng users (cấu trúc lạ)');
    // Bản trước Lần 80 chưa có root: admin cũ (toàn quyền) → root, tên đăng nhập "admin" → "root", chức vụ "Quản trị hệ thống" (một lần, cùng giao dịch dựng bảng)
    const toRoot = !sql.includes("'root'");
    adb.exec('PRAGMA foreign_keys = OFF');
    adb.exec('BEGIN');
    try {
      adb.exec(newSql);
      adb.exec(`INSERT INTO users_new (${cols.join(', ')}) SELECT ${cols.map(c => c === 'role' ? `CASE WHEN role = 'admin' AND ${toRoot ? 1 : 0} THEN 'root' WHEN role IN (${inList}) THEN role ELSE 'specialist' END` : c).join(', ')} FROM users`);
      adb.exec('DROP TABLE users');
      adb.exec('ALTER TABLE users_new RENAME TO users');
      if (toRoot) {
        const roots = adb.prepare("SELECT id, username FROM users WHERE role = 'root' ORDER BY id").all();
        // chỉ được một root: nếu trước đây có nhiều admin, giữ root cho tài khoản tên "admin" (hoặc tài khoản tạo sớm nhất), còn lại về nhân viên
        const keep = roots.find(r => r.username.toLowerCase() === 'admin') || roots[0];
        roots.filter(r => r !== keep).forEach(r => { adb.prepare("UPDATE users SET role = 'specialist' WHERE id = ?").run(r.id); log(`Chỉ một root: ${r.username} (admin cũ) chuyển về nhân viên`); });
        if (keep) {
          const name = keep.username.toLowerCase() === 'admin' && !adb.prepare("SELECT 1 FROM users WHERE username = 'root'").get() ? 'root' : keep.username;
          adb.prepare("INSERT OR IGNORE INTO positions (name, at_so, sort_order, created_at) VALUES ('Quản trị hệ thống', 1, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM positions), ?)").run(Date.now());
          adb.prepare("UPDATE users SET username = ?, position = 'Quản trị hệ thống', department_id = NULL, updated_at = ? WHERE id = ?").run(name, Date.now(), keep.id); // cấp tổ chức, không thuộc phòng
          log(`Quản trị hệ thống (root): ${keep.username}${name !== keep.username ? ' → ' + name : ''}`);
        }
      }
      adb.exec('COMMIT');
    } catch (e) { adb.exec('ROLLBACK'); throw e; } finally { adb.exec('PRAGMA foreign_keys = ON'); }
    log(`Đã nâng cấp danh sách quyền tài khoản: ${ROLES_DB.join(', ')}`);
  }
}
// Lần 266: chuyển mã quyền cũ → lead / staff (MỘT LẦN, khóa kv 'roles_v2'). Hàng không khớp vị trí (vd dept_lead không có phòng) giữ nguyên + ghi log.
if (!adb.prepare("SELECT 1 FROM kv WHERE key = 'roles_v2'").get() && colsOf('users').includes('branch_id')) {
  const n1 = adb.prepare("UPDATE users SET role = 'lead' WHERE role = 'unit_lead' AND department_id IS NULL AND branch_id IS NULL").run().changes;
  const n2 = adb.prepare("UPDATE users SET role = 'lead' WHERE role IN ('dept_lead', 'sub_lead') AND department_id IS NOT NULL").run().changes;
  const n3 = adb.prepare("UPDATE users SET role = 'lead' WHERE role = 'prov_lead' AND department_id IS NULL AND branch_id IS NOT NULL").run().changes;
  const n4 = adb.prepare("UPDATE users SET role = 'staff' WHERE role = 'specialist'").run().changes;
  const left = adb.prepare("SELECT username, role FROM users WHERE role IN ('unit_lead', 'dept_lead', 'sub_lead', 'prov_lead')").all();
  adb.prepare("INSERT INTO kv(key, value) VALUES ('roles_v2', '1')").run();
  log(`Quyền chuẩn root / admin / lead / staff: lãnh đạo tổ chức ${n1}, lãnh đạo phòng ${n2}, lãnh đạo cấp 1 ${n3}, nhân viên ${n4}${left.length ? '; GIỮ NGUYÊN (vị trí không khớp): ' + left.map(x => x.username + ' (' + x.role + ')').join(', ') : ''}`);
}
// Lần 268: siết CHECK của cột role còn 4 mã chuẩn (MỘT LẦN, khóa kv 'roles_check4'). Chỉ làm khi roles_v2 đã chạy và KHÔNG còn hàng mang mã cũ (còn thì bỏ qua + ghi log, không mất dữ liệu).
if (!adb.prepare("SELECT 1 FROM kv WHERE key = 'roles_check4'").get() && adb.prepare("SELECT 1 FROM kv WHERE key = 'roles_v2'").get()) {
  const q4 = ROLES.map(r => `'${r}'`).join(', '), legacy = adb.prepare(`SELECT username, role FROM users WHERE role NOT IN (${q4})`).all();
  const sql = adb.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get().sql, hasOld = t => ROLES_DB.some(r => !ROLES.includes(r) && t.includes(`'${r}'`));
  if (legacy.length) log(`Chưa siết ràng buộc quyền: còn tài khoản mã cũ ${legacy.map(x => x.username + ' (' + x.role + ')').join(', ')}`);
  else {
    if (hasOld(sql)) {
      const cols = colsOf('users');
      const newSql = sql.replace(/^CREATE TABLE\s+"?users"?/i, 'CREATE TABLE users_new').replace(/DEFAULT\s+'\w+'\s+CHECK\s*\(\s*role\s+IN\s*\([^)]*\)\s*\)/i, `DEFAULT 'staff' CHECK (role IN (${q4}))`);
      if (newSql === sql || hasOld(newSql)) throw new Error('Không siết được ràng buộc quyền của bảng users (cấu trúc lạ)');
      adb.exec('PRAGMA foreign_keys = OFF'); adb.exec('BEGIN');
      try {
        adb.exec(newSql);
        adb.exec(`INSERT INTO users_new (${cols.join(', ')}) SELECT ${cols.join(', ')} FROM users`);
        adb.exec('DROP TABLE users'); adb.exec('ALTER TABLE users_new RENAME TO users');
        adb.exec('COMMIT');
      } catch (e) { adb.exec('ROLLBACK'); throw e; } finally { adb.exec('PRAGMA foreign_keys = ON'); }
      log(`Đã siết ràng buộc quyền tài khoản: ${ROLES.join(', ')}`);
    }
    adb.prepare("INSERT INTO kv(key, value) VALUES ('roles_check4', '1')").run();
  }
}
// Chặn ở mức CSDL: đúng một root; mỗi phòng / đơn vị tối đa một quản trị viên (dựng lại bảng users làm mất chỉ mục → tạo sau khối trên)
adb.exec("CREATE UNIQUE INDEX IF NOT EXISTS ux_users_root ON users(role) WHERE role = 'root'");
adb.exec("CREATE UNIQUE INDEX IF NOT EXISTS ux_users_dept_admin ON users(department_id) WHERE role = 'admin'");
try { adb.exec("CREATE UNIQUE INDEX IF NOT EXISTS ux_users_so_admin ON users(org_id) WHERE role = 'admin' AND department_id IS NULL"); } catch (e) { log('Chưa tạo được chỉ mục một quản trị viên tổ chức / tổ chức:', e.message); }   // Lần 145
const COOKIE = 'qlcv_sid', PRE_COOKIE = 'qlcv_pre', PRE_PATH = '/api/auth/'; // PRE_COOKIE: đăng nhập dở của quản trị viên (chờ bước 2), chỉ gửi kèm /api/auth/*
const TIERS = ['otp', 'token']; // hạng phiên quản trị viên hợp lệ (tier.js)
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');

// ===== Mật khẩu: băm scrypt, mỗi mật khẩu một salt riêng =====
// N=2^14, r=8, p=5: một trong các bộ thông số OWASP khuyến nghị cho scrypt, chỉ tốn 16 MB RAM mỗi lần băm (N=2^17 tốn 128 MB → dễ bị đăng nhập dồn dập làm treo máy).
// Băm theo thông số cũ (bản trước 8.18.1: p=1) vẫn đăng nhập được, và được băm lại theo thông số mới ngay khi đăng nhập đúng (needsRehash)
const N = 16384, R = 8, P = 5, KEYLEN = 64;
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16), h = await scrypt(pw, salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${h.toString('base64')}`;
}
async function verifyPassword(pw, stored) {
  const [alg, n, r, p, s, h] = String(stored).split('$');
  if (alg !== 'scrypt' || !h) return false;
  const want = Buffer.from(h, 'base64'), got = await scrypt(pw, Buffer.from(s, 'base64'), want.length, { N: +n, r: +r, p: +p });
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
const needsRehash = stored => { const [alg, n, r, p] = String(stored).split('$'); return alg !== 'scrypt' || +n !== N || +r !== R || +p !== P; };
let dummyHash; // so khớp với băm giả khi tên đăng nhập không tồn tại → thời gian phản hồi như nhau, không dò được tên có thật
const dummy = async () => dummyHash ||= await hashPassword(crypto.randomBytes(12).toString('hex'));

// Chính sách mật khẩu: ≥ 8 ký tự, đủ chữ hoa + chữ thường + số + ký tự đặc biệt; không chứa tên đăng nhập,
// chuỗi liền nhau (1234, abcd, 4321, qwer), ký tự lặp (aaa, 111) hay từ dễ đoán (password, admin, matkhau… kể cả viết kiểu P@ssw0rd)
const SEQ_ROWS = ['0123456789', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1qaz2wsx3edc'];
const COMMON = ['password', 'passwd', 'matkhau', 'admin', 'qwerty', 'welcome', 'iloveyou', 'letmein', 'login', 'changeme', 'secret', 'default',
  'master', 'dragon', 'monkey', 'football', 'sunshine', 'princess', 'superman', 'batman', 'anhyeuem', 'yeuem', 'emyeuanh', 'vietnam', 'hanoi', 'ninhbinh',
  'saigon', 'qlcv', 'congviec', 'user', 'guest', 'test'];
const LEET = { '@': 'a', '4': 'a', '0': 'o', '1': 'i', '!': 'i', '3': 'e', '$': 's', '5': 's', '7': 't', '+': 't' };
function hasSequence(pw) {
  const s = pw.toLowerCase();
  if (/(.)\1\1/u.test(s)) return true;                                     // aaa, 111
  for (let i = 0; i + 4 <= s.length; i++) {
    const part = s.slice(i, i + 4), rev = [...part].reverse().join('');
    if (SEQ_ROWS.some(r => r.includes(part) || r.includes(rev))) return true;
  }
  return false;
}
function checkPolicy(pw, username) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Mật khẩu mới phải có ít nhất 8 ký tự';
  if (pw.length > 128) return 'Mật khẩu mới tối đa 128 ký tự';
  if (!/\p{Lu}/u.test(pw) || !/\p{Ll}/u.test(pw) || !/\d/.test(pw) || !/[^\p{L}\p{N}\s]/u.test(pw))
    return 'Mật khẩu mới phải có đủ chữ hoa, chữ thường, số và ký tự đặc biệt (VD: ! @ # $ % & *)';
  const low = pw.toLowerCase(), u = String(username || '').toLowerCase();
  const u2 = u.replace(/[^a-z0-9]/g, '');
  if ((u.length >= 3 && low.includes(u)) || (u2.length >= 3 && low.replace(/[^a-z0-9]/g, '').includes(u2))) return 'Mật khẩu không được chứa tên đăng nhập';
  if (hasSequence(pw)) return 'Mật khẩu quá đơn giản: không dùng chuỗi liền nhau (1234, abcd, qwer…) hay ký tự lặp (aaa, 111)';
  const plain = [...low].map(c => LEET[c] || c).join('').replace(/[^a-z]/g, '');
  { const hit = COMMON.find(w => plain.includes(w)); if (hit) return `Mật khẩu quá dễ đoán: có chứa từ phổ biến "${hit}" (cả khi viết hoa / đổi số thành chữ). Không dùng các từ như password, admin, matkhau, qwerty, ninhbinh…`; }
  return null;
}
// admin_key: 16 ký tự ngẫu nhiên dạng XXXX-XXXX-XXXX-XXXX (~80 bit) → băm SHA-256 là đủ. So khớp không phân biệt hoa/thường, bỏ qua dấu - và khoảng trắng
const KEY_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const normKey = k => String(k || '').toUpperCase().replace(/[\s-]/g, '');
const keyHash = k => sha('qlcv-key:' + normKey(k));
function genKey() { return Array.from({ length: 16 }, (_, i) => (i && i % 4 === 0 ? '-' : '') + KEY_ABC[crypto.randomInt(KEY_ABC.length)]).join(''); }
function genPassword() { // mật khẩu tạm ngẫu nhiên, bỏ các ký tự dễ nhầm (0/O, 1/l/I), có ký tự đặc biệt cho hợp chính sách
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789@#$%&*?!=+';
  for (;;) { const pw = Array.from({ length: 12 }, () => A[crypto.randomInt(A.length)]).join(''); if (!checkPolicy(pw)) return pw; }
}

// ===== Tiện ích HTTP =====
const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;
/** Kết nối đến từ proxy tin cậy: bật TRUST_PROXY và proxy chạy trên chính máy này (loopback). Người ngoài gửi thẳng header giả không được tin */
const fromProxy = req => cfg.TRUST_PROXY && LOOPBACK.test(req.socket.remoteAddress || '');
/** IP người dùng. Sau proxy: phần tử CUỐI của X-Forwarded-For (do proxy ghi thêm; các phần tử trước do trình duyệt tự gửi, giả được) */
const ipOf = req => {
  if (!fromProxy(req)) return req.socket.remoteAddress || '';
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : req.socket.remoteAddress || '';
};
/** IP có phân biệt được người dùng không: loopback / trống = mọi người đi qua proxy đều giống nhau → không dùng để khóa theo máy */
const ipKnown = ip => !!ip && !LOOPBACK.test(ip);
const isHttps = req => !!req.socket.encrypted || (fromProxy(req) && (req.headers['x-forwarded-proto'] === 'https' || cfg.PUBLIC_ORIGINS.includes('https://' + req.headers.host)));
const getCookie = (req, name = COOKIE) => {
  for (const part of String(req.headers.cookie || '').split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim(); }
  return '';
};
function setCookie(req, res, value, maxAgeSec, name = COOKIE, where = '/') {
  const c = `${name}=${value}; Path=${where}; HttpOnly; SameSite=Lax` + (maxAgeSec != null ? `; Max-Age=${maxAgeSec}` : '') + (isHttps(req) ? '; Secure' : '');
  const had = res.getHeader('Set-Cookie'); // đăng nhập bước 2: vừa xóa cookie đăng nhập dở vừa đặt cookie phiên
  res.setHeader('Set-Cookie', had ? [].concat(had, c) : c);
}
// Chống CSRF: yêu cầu thay đổi dữ liệu phải có header tự đặt (trình duyệt không gửi chéo trang được) và Origin (nếu có) phải trùng máy chủ
// hoặc là một địa chỉ công khai đã khai báo (cfg.PUBLIC_ORIGINS — proxy có thể đổi Host thành localhost)
function csrfOk(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  if (!req.headers['x-requested-with']) return false;
  const o = req.headers.origin;
  if (!o) return true;
  try { const u = new URL(o); return u.host === req.headers.host || cfg.PUBLIC_ORIGINS.includes(u.origin); } catch { return false; }
}

// ===== Phiên đăng nhập =====
// Tối đa SESSION_MAX_HOURS giờ kể từ lúc đăng nhập; có thao tác trong SESSION_GRACE_MIN phút cuối → gia hạn thêm SESSION_GRACE_MIN phút (một lần).
// Không thao tác SESSION_IDLE_MIN phút → hết phiên. last_seen = lần thao tác gần nhất (xem isActive)
const MAX_MS = cfg.SESSION_MAX_HOURS * 36e5, GRACE_MS = cfg.SESSION_GRACE_MIN * 6e4, IDLE_MS = cfg.SESSION_IDLE_MIN * 6e4;
// Phiên quản trị viên (đã qua xác thực 2 lớp — hạng otp / token): KHÔNG giới hạn thời gian, không tự đăng xuất khi không thao tác (người dùng chốt Lần 72:
// đã có nhiều lớp xác thực; phiên token đóng được phiên thiết bị khác; phiên OTP vốn bị hạn chế quyền). Chỉ kết thúc khi đăng xuất / bị đóng / đổi mật khẩu
const FOREVER_MS = 10 * 365 * 864e5;
/** Thời điểm hết phiên. hard = mốc tối đa; extended = đã được gia hạn (có thao tác trong khoảng gia hạn cuối) */
function sessionEnd(created, lastSeen) {
  const hard = created + MAX_MS, extended = lastSeen >= hard - GRACE_MS;
  return { end: Math.min(lastSeen + IDLE_MS, extended ? hard + GRACE_MS : hard), hard, extended };
}
/** Yêu cầu do người dùng thao tác: mở trang / tải tệp của trang, hoặc API có header X-Activity (web gửi khi vừa bấm, gõ, cuộn).
 *  Tự làm mới dữ liệu định kỳ không có header này → không gia hạn phiên */
const isActive = req => !String(req.url || '').startsWith('/api/') || req.headers['x-activity'] === '1';
/** remember ("Ghi nhớ đăng nhập"): đóng trình duyệt mở lại vẫn còn đăng nhập; giới hạn phiên ở trên vẫn áp dụng.
 *  tier: 'pw' (chỉ mật khẩu — người không phải admin) | 'otp' | 'token' (quản trị viên, sau bước 2 — tier.js) */
function createSession(user, req, res, remember, tier = 'pw', tokenId = null, passkeyId = null) {
  const token = crypto.randomBytes(32).toString('base64url'), now = Date.now(), forever = TIERS.includes(tier);
  adb.prepare('INSERT INTO sessions (token_hash, user_id, created_at, last_seen, expires_at, remember, ip, user_agent, tier, token_id, passkey_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(sha(token), user.id, now, now, forever ? now + FOREVER_MS : sessionEnd(now, now).end, remember || forever ? 1 : 0, ipOf(req), String(req.headers['user-agent'] || '').slice(0, 200), tier, tokenId, passkeyId);
  // không ghi nhớ: cookie phiên, đóng trình duyệt là mất. Quản trị viên (đã qua 2 lớp): cookie giữ tối đa trình duyệt cho phép (400 ngày)
  setCookie(req, res, token, forever ? 400 * 86400 : remember ? Math.ceil((MAX_MS + GRACE_MS) / 1000) : null);
}
/** Lĩnh vực phụ trách (duty) của một tài khoản: [{ id, code, name }] */
const dutiesOf = id => adb.prepare('SELECT d.id, d.code, d.name FROM user_duties ud JOIN duties d ON d.id = ud.duty_id WHERE ud.user_id = ? ORDER BY d.code').all(id);
/** Đặt lại toàn bộ lĩnh vực phụ trách của tài khoản (bỏ qua id không tồn tại) */
function setDuties(userId, ids) {
  const valid = new Set(adb.prepare('SELECT id FROM duties').all().map(r => r.id));
  adb.prepare('DELETE FROM user_duties WHERE user_id = ?').run(userId);
  const ins = adb.prepare('INSERT OR IGNORE INTO user_duties (user_id, duty_id) VALUES (?, ?)');
  for (const id of new Set((Array.isArray(ids) ? ids : []).map(Number))) if (valid.has(id)) ins.run(userId, id);
}
// ===== Cây tổ chức =====
/** Mọi phòng / đơn vị theo thứ tự cây (cha rồi tới các con), kèm depth (0 = trực thuộc Tổ chức, 1 = phòng của đơn vị), label (tên kèm đơn vị cha)
 *  và tasks_from (nguồn nhiệm vụ thực tế: 'sheet' | 'web' — phòng con không đặt riêng thì theo đơn vị) */
function deptTree(u) {
  // Lần 136: chỉ phòng / đơn vị (level >= 3); nút tỉnh / tổ chức ở trên không lẫn vào đây. Phòng thuộc tổ chức có parent_id NULL (như trước Lần 136), phòng của đơn vị trỏ về đơn vị.
  // Lần 139: truyền người dùng u (không phải root) → chỉ phòng của TỔ CHỨC người đó. Không truyền = mọi tổ chức (tra tên theo id; KHÔNG dùng để liệt kê cho người dùng)
  const own = u ? (u.role === 'root' ? (u.activeOrg ?? null) : (u.org_id ?? u.orgId ?? (defaultOrg() || {}).id)) : null;   // root: theo tổ chức đang xem (null = tất cả)
  const all = adb.prepare(`SELECT * FROM departments WHERE level >= 3${own ? ' AND org_id = ' + +own : ''} ORDER BY sort_order, id`).all(), ids = new Set(all.map(d => d.id)), out = [];
  const walk = (pid, depth, parent) => all.filter(d => (ids.has(d.parent_id) ? d.parent_id : null) === pid).forEach(d => {
    out.push({ ...d, parent_id: ids.has(d.parent_id) ? d.parent_id : null, depth, label: parent ? `${d.name} – ${parent.short_name || parent.name}` : d.name, tasks_from: d.task_source || (parent && parent.task_source) || 'web' });
    if (depth < 8) walk(d.id, depth + 1, d);   // không gắn cứng 2 tầng (Lần 265): sâu tới MAX_LEVEL
  });
  walk(null, 0, null);
  return out;
}
/** id nút và mọi nút con cháu của nó (mọi cấp: tổ chức → phòng / đơn vị → phòng của đơn vị). Nút lá chỉ trả chính nó. Thứ tự: nút, rồi các con theo id */
function deptSubtree(id) {
  if (!id) return [];
  const kids = adb.prepare('SELECT id, parent_id FROM departments WHERE parent_id IS NOT NULL ORDER BY id').all(), out = [id];
  for (let i = 0; i < out.length; i++) for (const k of kids) if (k.parent_id === out[i]) out.push(k.id);
  return out;
}
/** Cha của phòng / đơn vị trong phạm vi tổ chức: chỉ khi cha là đơn vị (level 3); phòng thuộc thẳng tổ chức → null (giữ nghĩa cũ của parent_id NULL) */
const deptParentId = id => { const r = id && adb.prepare('SELECT p.id FROM departments d JOIN departments p ON p.id = d.parent_id WHERE d.id = ? AND p.level >= 3').get(id); return r ? r.id : null; };
/** id có phải phòng / đơn vị (level 3, 4) không — chỗ nào nhận department_id từ người dùng phải kiểm tra bằng hàm này (nút tỉnh / tổ chức không phải "phòng") */
const isDept = id => !!id && !!adb.prepare('SELECT 1 FROM departments WHERE id = ? AND level >= 3').get(+id);

// ----- Cây 4 cấp (Lần 136): nút, tổ tiên, tổ chức của một nút, quyền nhìn / sửa -----
const nodeRows = () => adb.prepare('SELECT id, name, short_name, kind, parent_id, level, sort_order, asset_code FROM departments ORDER BY level, sort_order, id').all();   // Lần 293: kèm asset_code (hộp Sửa tổ chức hiện mã đã có thay vì ô trống)
/** Đường từ gốc tới nút id: [nút tỉnh, nút tổ chức, ..., nút id] */
function ancestorsOf(id) {
  const by = new Map(nodeRows().map(r => [r.id, r])), out = [];
  for (let n = by.get(+id), g = 0; n && g < 8; n = by.get(n.parent_id), g++) out.unshift(n);
  return out;
}
/** Nút tổ chức (level 2) của một nút; mặc định (chưa gắn tổ chức nào / root) = tổ chức đầu tiên. Một tổ chức duy nhất tới khi có users.org_id (giai đoạn 2) */
const defaultOrg = () => adb.prepare('SELECT * FROM departments WHERE level = 2 ORDER BY sort_order, id').get() || null;
const orgOfDept = id => ancestorsOf(id).find(n => n.level === 2) || defaultOrg();
/** Nút gắn của người dùng: phòng / đơn vị của họ; không thuộc phòng (lãnh đạo tổ chức, quản trị viên tổ chức) → nút tổ chức; root → nút tỉnh. u: hàng users hoặc người dùng của phiên */
function nodeOf(u) {
  if (u.role === 'root') return adb.prepare('SELECT * FROM departments WHERE level = 1 ORDER BY id').get() || null;
  const dep = u.department_id ?? u.departmentId;
  if (dep) return adb.prepare('SELECT * FROM departments WHERE id = ?').get(dep);
  const oid = u.org_id ?? u.orgId; // Lần 139: người cấp tổ chức (không phòng) → nút tổ chức của chính họ
  return (oid && adb.prepare('SELECT * FROM departments WHERE id = ?').get(oid)) || defaultOrg();
}
/** Nút "nhà" của người dùng (Lần 267): lãnh đạo cấp 1 → nút cấp 1 của họ; còn lại → nút theo phòng / tổ chức (nodeOf) */
function homeNode(u) {
  if (!u) return null;
  if (u.role !== 'root' && isProvLead(u)) { const b = u.branch_id ?? u.branchId, n = b && adb.prepare('SELECT * FROM departments WHERE id = ?').get(b); if (n) return n; }
  return nodeOf(u);
}
/** id các nút từ gốc tới nút của người dùng (gồm cả nút của họ) — những lịch / tài sản "của nút trên" họ xem được */
const ancestorIdsOf = u => { const n = homeNode(u); return n ? ancestorsOf(n.id).map(x => x.id) : []; };
/** Nút cấp 1 chứa người dùng (null = root: không bị giới hạn). Danh bạ chat chỉ trong cùng nút cấp 1 */
function l1RootId(u) {
  if (!u || u.role === 'root') return null;
  const n = homeNode(u), a = n ? ancestorsOf(n.id).find(x => x.level === 1) : null; return a ? a.id : null;
}
const orgOfUser = u => { const oid = u.role !== 'root' && (u.org_id ?? u.orgId); if (oid) { const n = adb.prepare('SELECT * FROM departments WHERE id = ?').get(oid); if (n) return n; } const n = nodeOf(u); return n ? (n.level <= 2 ? (n.level === 2 ? n : defaultOrg()) : orgOfDept(n.id)) : defaultOrg(); };
const isLeadOrAdmin = u => !!u && (u.role === 'admin' || isUnitLead(u) || isDeptLeadRole(u));   // quản trị viên / lãnh đạo: thấy thêm cây con của nút mình
/** Cây người dùng u nhìn thấy: root — cả cây; người khác — đường từ gốc tới nút của mình; quản trị viên / lãnh đạo — thêm toàn bộ cây con của nút mình */
function visibleNodes(u) {
  const rows = nodeRows();
  if (u.role === 'root') return rows;
  const me = nodeOf(u); if (!me) return [];
  const show = new Set(ancestorsOf(me.id).map(n => n.id));
  if (isLeadOrAdmin(u)) deptSubtree(me.id).forEach(i => show.add(i));
  return rows.filter(r => show.has(r.id));
}
/** Sửa / xóa / sắp xếp nút x: root — mọi nút; quản trị viên — CHỈ nút cấp dưới của nút mình (không sửa nút ngang cấp, không sửa chính nút mình) */
function canEditNode(u, id) {
  if (u.role === 'root') return true;
  if (u.role !== 'admin') return false;
  const me = nodeOf(u); return !!me && +id !== me.id && deptSubtree(me.id).includes(+id);
}
const MAX_LEVEL = cfg.MAX_LEVEL;
/** Nút còn thêm con được không (Lần 265): mọi nút ở cấp < MAX_LEVEL — KHÔNG còn luật theo loại (tỉnh / tổ chức / phòng / đơn vị); cấp chỉ là số độ sâu */
const canHaveChild = parent => !!parent && parent.level >= 1 && parent.level < MAX_LEVEL;
/** Đặt lại cấp (level) + tổ chức (org_id) cho mọi nút con cháu của id sau khi nút được chuyển / đổi cấp: con = cấp cha + 1 */
function relevel(id) {
  const n = adb.prepare('SELECT level, org_id FROM departments WHERE id = ?').get(id); if (!n) return;
  for (const c of adb.prepare('SELECT id FROM departments WHERE parent_id = ?').all(id)) { adb.prepare('UPDATE departments SET level = ?, org_id = ? WHERE id = ?').run(n.level + 1, n.org_id, c.id); relevel(c.id); }
}
/** Thêm nút con loại kind dưới parentId: root — mọi nút; quản trị viên — dưới chính nút của mình hoặc dưới nút cấp dưới của mình; và đúng luật cây */
function canAddUnder(u, parentId) {
  const p = adb.prepare('SELECT * FROM departments WHERE id = ?').get(+parentId);
  if (!canHaveChild(p)) return false;
  if (u.role === 'root') return true;
  if (u.role !== 'admin') return false;
  const me = nodeOf(u); return !!me && deptSubtree(me.id).includes(p.id);
}
/** Cây hiển thị cho người dùng u: [{ id, parent_id, level, name, short_name, kind, canAdd: [loại con thêm được], canEdit }] */
function orgTreeFor(u) {
  let lg = new Map(), gr = new Map();   // Lần 287: cờ pháp nhân (mọi người thấy) + nhánh được giao quản lý HTTT (chỉ root) — cột / bảng do legal.js tạo
  try { lg = new Map(adb.prepare('SELECT id, legal FROM departments').all().map(r => [r.id, !!r.legal])); if (u.role === 'root') for (const g of adb.prepare('SELECT node_id, scope_id FROM hts_branch_grants').all()) (gr.get(g.node_id) || gr.set(g.node_id, []).get(g.node_id)).push(g.scope_id); } catch { /* chưa có cột */ }
  return visibleNodes(u).map(n => ({ legal: !!lg.get(n.id), htsScopes: gr.get(n.id) || [], id: n.id, parent_id: n.parent_id, level: n.level, name: n.name, short_name: n.short_name, kind: n.kind, asset_code: n.level === 2 ? n.asset_code || '' : '',
    canAdd: canAddUnder(u, n.id) ? ['node'] : [], canEdit: canEditNode(u, n.id) }));
}
/** Nguồn nhiệm vụ của một phòng: 'sheet' | 'web'. Không thuộc phòng (cấp tổ chức) → web */
const taskSource = id => id ? (deptTree().find(d => d.id === id) || {}).tasks_from || 'web' : 'web';
const deptLabel = id => id ? (deptTree().find(d => d.id === id) || {}).label || '' : '';
const deptShort = id => id ? (adb.prepare('SELECT short_name FROM departments WHERE id = ?').get(id) || {}).short_name || '' : '';
const publicUser = u => ({ id: u.id, username: u.username, duties: dutiesOf(u.id), departmentId: u.department_id || null, departmentName: deptLabel(u.department_id), departmentShort: deptShort(u.department_id), orgLogo: require('./orgcfg').logoV((orgOfUser(u) || {}).id), branchId: u.branch_id ?? null, features: u.role === 'root' ? null : require('./features').map((orgOfUser(u) || {}).id, (defaultOrg() || {}).id), orgName: (orgOfUser(u) || {}).name || '', email: u.email || '', fullName: u.full_name || u.username, role: u.role, mustChange: !!u.must_change_password,
  phone: u.phone || '', position: u.position || '', department: u.department || '', avatar: u.avatar || '', hasCover: !!u.cover, coverV: u.updated_at || 0, hasKey: !!u.admin_key_hash,
  keyAt: u.admin_key_at || null, keyUsedAt: u.admin_key_used_at || null, lastLoginAt: u.last_login_at || null, createdAt: u.created_at,
  passwordChangedAt: u.password_changed_at || null, twofa: !!u.totp_secret, finOnly: !!u.fin_only, orgId: u.role === 'root' ? null : u.org_id ?? null });

/** Lĩnh vực chỉ được XEM (ngoài lĩnh vực phụ trách): lãnh đạo phòng → mọi lĩnh vực thuộc phòng mình (phòng là đơn vị trực thuộc: cả các phòng con); lãnh đạo đơn vị → mọi lĩnh vực;
 *  quyền xem tạm thời đã được duyệt và còn hạn (bảng duty_requests). [{ id, code, name, via: 'lead' | 'grant', until }] */
function viewDutiesOf(row, own) {
  if (isAdmin(row)) return []; // root: mọi lĩnh vực; quản trị viên phòng: mọi lĩnh vực của phòng đã tính là phụ trách (sessionUser)
  const mine = new Set(own.map(d => d.id)), out = new Map();
  const lead = isUnitLead(row) ? adb.prepare('SELECT id, code, name FROM duties WHERE org_id IS ? ORDER BY code').all(row.org_id ?? (defaultOrg() || {}).id ?? null)
    : isDeptLeadRole(row) && row.department_id ? (sub => adb.prepare(`SELECT id, code, name FROM duties WHERE department_id IN (${sub.map(() => '?').join(',')}) ORDER BY code`).all(...sub))(deptSubtree(row.department_id)) : [];
  lead.forEach(d => out.set(d.id, { ...d, via: 'lead', until: null }));
  for (const d of adb.prepare(`SELECT d.id, d.code, d.name, MAX(r.expires_at) AS until FROM duty_requests r JOIN duties d ON d.id = r.duty_id
    WHERE r.user_id = ? AND r.status = 'approved' AND r.expires_at > ? GROUP BY d.id ORDER BY d.code`).all(row.id, Date.now()))
    if (!out.has(d.id)) out.set(d.id, { ...d, via: 'grant' });
  return [...out.values()].filter(d => !mine.has(d.id));
}

/** Người dùng của yêu cầu hiện tại (hoặc null nếu chưa đăng nhập / phiên hết hạn / tài khoản bị khóa). Tự gia hạn phiên khi đang dùng. */
/** Người dùng của yêu cầu + (root) tổ chức đang xem: activeOrg = id tổ chức | null (tất cả các tổ chức); chưa chọn → tổ chức mặc định. orgName của root = tên tổ chức đang xem */
function sessionUser(req, res) {
  const u = sessionUserBase(req, res); if (!u) return u;
  if (isProvLead(u)) {   // Lần 159: lãnh đạo cấp tỉnh chọn SỞ ĐANG XEM trong các tổ chức thuộc nhánh của mình (không có "tất cả"); chưa chọn → tổ chức mặc định của tài khoản (Văn phòng UBND tỉnh)
    const r = adb.prepare('SELECT active_org FROM sessions WHERE id = ?').get(u.sid), a = r ? r.active_org : null;
    const okA = a && u.branchId && adb.prepare('SELECT 1 FROM departments WHERE id = ? AND level = 2 AND parent_id = ?').get(a, u.branchId);
    const act = okA ? a : (u.orgId ?? null), node = act ? adb.prepare('SELECT name FROM departments WHERE id = ?').get(act) : null;
    return { ...u, activeOrg: act, orgName: node ? node.name : '', orgLogo: require('./orgcfg').logoV(act) };
  }
  if (u.role !== 'root') return u;
  const r = adb.prepare('SELECT active_org FROM sessions WHERE id = ?').get(u.sid), a = r ? r.active_org : null, def = (defaultOrg() || {}).id ?? null;
  const act = a === 0 ? null : (a && adb.prepare('SELECT 1 FROM departments WHERE id = ? AND level = 2').get(a) ? a : def), node = act ? adb.prepare('SELECT name FROM departments WHERE id = ?').get(act) : null;
  return { ...u, activeOrg: act, orgName: node ? node.name : 'Tất cả các tổ chức', orgLogo: require('./orgcfg').logoV(act ?? (defaultOrg() || {}).id) };
}
function sessionUserBase(req, res) {
  const t = getCookie(req); if (!t) return null;
  const row = adb.prepare(`SELECT s.id AS sid, s.created_at AS s_created, s.last_seen, s.expires_at, s.unlock_until, s.tier, s.token_id, u.* FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND u.active = 1`).get(sha(t));
  if (!row) return null;
  // Quản trị viên phải qua bước 2: phiên chỉ-mật-khẩu (phiên cũ trước Lần 71, tài khoản vừa được nâng lên admin) → bỏ, đăng nhập lại
  if (isAdmin(row) && !TIERS.includes(row.tier)) { adb.prepare('DELETE FROM sessions WHERE id = ?').run(row.sid); return null; }
  if (TIERS.includes(row.tier)) { // phiên quản trị viên không giới hạn: chỉ ghi lần thao tác gần nhất (danh sách phiên)
    if (!isAdmin(row)) { adb.prepare('DELETE FROM sessions WHERE id = ?').run(row.sid); return null; } // bị hạ quyền: phiên 2 lớp cũ hết hiệu lực
    const now = Date.now();
    if (isActive(req) && now - row.last_seen > 60e3) adb.prepare('UPDATE sessions SET last_seen = ? WHERE id = ?').run(now, row.sid);
    const pu = publicUser(row);
    // Quản trị viên phòng: phụ trách mọi lĩnh vực của phòng / đơn vị mình (kể cả phòng con) — sửa, mật khẩu thiết bị CTS... như root trong phạm vi đó
    if (row.role === 'admin') { const have = new Set(pu.duties.map(d => d.id)); pu.duties = [...pu.duties, ...scopeDuties(row).filter(d => !have.has(d.id))].sort((a, b) => a.code.localeCompare(b.code)); }
    return { ...pu, tier: row.tier, tokenId: row.token_id || null, viewDuties: [], unlockMs: 0, sid: row.sid, session: { unlimited: true }, scope: adminScope(row) };
  }
  const now = Date.now(), cur = sessionEnd(row.s_created, row.last_seen);
  if (cur.end <= now) { adb.prepare('DELETE FROM sessions WHERE id = ?').run(row.sid); return null; }
  let seen = row.last_seen;
  // Đang thao tác → ghi lại (tối đa mỗi phút một lần; luôn ghi lần thao tác đầu tiên trong khoảng gia hạn cuối để được gia hạn)
  if (isActive(req) && (now - seen > Math.min(60e3, IDLE_MS / 10) || (now >= cur.hard - GRACE_MS && seen < cur.hard - GRACE_MS))) {
    seen = now; adb.prepare('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE id = ?').run(now, sessionEnd(row.s_created, now).end, row.sid);
  }
  const se = sessionEnd(row.s_created, seen);
  // Cho web đếm giờ: tự đăng xuất khi hết phiên, báo trước khi sắp hết
  const session = { endsInMs: se.end - now, hardInMs: se.hard - now, extended: se.extended, idleMs: IDLE_MS, graceMs: GRACE_MS, maxMs: MAX_MS };
  // Đã nhập đúng admin_key và còn hạn (cấp lại / thu hồi key → server đặt unlock_until = 0 cho mọi phiên của tài khoản đó)
  const unlockMs = row.unlock_until > now ? row.unlock_until - now : 0;
  const pu = publicUser(row);
  return { ...pu, tier: row.tier, viewDuties: viewDutiesOf(row, pu.duties), unlockMs, sid: row.sid, session };
}
const canWrite = u => !!u && ROLES_DB.includes(u.role);   // hiện mọi quyền đều được sửa; chỉ root / admin có trang Quản trị
const hasDuty = (u, code) => !!u && (isRoot(u) || u.duties.some(d => d.code.toLowerCase() === String(code).toLowerCase())); // quản trị viên phòng: u.duties gồm mọi lĩnh vực của phòng
/** Phạm vi quản trị: root → null (toàn tổ chức); quản trị viên phòng → [id phòng / đơn vị và các phòng con]; người khác → [] */
/** Lần 145: quản trị viên CẤP TỔ CHỨC = role admin, không thuộc phòng (department_id NULL), org_id = tổ chức của họ. Phạm vi = toàn bộ cây con của tổ chức + người cấp tổ chức của tổ chức đó */
const isSoAdmin = u => !!u && u.role === 'admin' && !(u.department_id ?? u.departmentId);
const soOf = u => (u.org_id ?? u.orgId) || (defaultOrg() || {}).id;
const adminScope = u => isRoot(u) ? null : u && u.role === 'admin' ? (isSoAdmin(u) ? deptSubtree(soOf(u)) : deptSubtree(u.department_id ?? u.departmentId)) : [];
/** Phòng depId có trong phạm vi quản trị của u không (root: mọi phòng kể cả "không thuộc phòng"). depId NULL (người cấp tổ chức) chỉ thuộc phạm vi của quản trị viên tổ chức — nơi gọi PHẢI kiểm thêm cùng tổ chức (org.ok) */
const inScope = (u, depId) => { const sc = adminScope(u); return sc === null || (depId != null ? sc.includes(depId) : isSoAdmin(u)); };
/** Lĩnh vực thuộc phạm vi của quản trị viên phòng */
const scopeDuties = row => { if (isSoAdmin(row)) return adb.prepare('SELECT id, code, name FROM duties WHERE org_id = ? ORDER BY code').all(soOf(row)); const sc = deptSubtree(row.department_id); return sc.length ? adb.prepare(`SELECT id, code, name FROM duties WHERE department_id IN (${sc.map(() => '?').join(',')}) ORDER BY code`).all(...sc) : []; };
/** Được xem lĩnh vực: phụ trách (hasDuty) hoặc chỉ xem (lãnh đạo, quyền xem tạm thời — u.viewDuties). Sửa vẫn phải phụ trách */
const canSee = (u, code) => hasDuty(u, code) || (!!u && (u.viewDuties || []).some(d => d.code.toLowerCase() === String(code).toLowerCase()));
const isLead = u => !!u && (isDeptLead(u) || isUnitLead(u));
const unlocked = u => !!u && u.unlockMs > 0;
const KEY_REQUIRED = { error: 'Cần nhập admin_key để xem/sửa mật khẩu thiết bị, xuất biên bản hoặc import.', code: 'KEY_REQUIRED' };
/** Ghi nhật ký hoạt động (trang Quản trị → Nhật ký hoạt động) */
function audit(user, action, detail, req) {
  adb.prepare('INSERT INTO audit_log (at, user_id, username, action, detail, ip, tier) VALUES (?,?,?,?,?,?,?)')
    .run(Date.now(), user ? user.id : null, user ? user.username : null, action, detail == null ? null : String(detail).slice(0, 500), req ? ipOf(req) : null, user && user.tier || null);
}
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const txt = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** Kiểm tra & chuẩn hóa các trường hồ sơ (dùng chung cho trang Thông tin tài khoản và trang Quản trị). Trả về { set } hoặc { error } */
function profileFields(d, selfId, opts = {}) {   // opts.freePosition: quản trị viên tạo / sửa tài khoản được gõ chức vụ MỚI (máy chủ sẽ thêm vào danh sách chức vụ)
  const set = {};
  if ('fullName' in d) { set.full_name = txt(d.fullName, 100); if (!set.full_name) return { error: 'Họ và tên không được để trống' }; }
  if ('email' in d) {
    const e = txt(d.email, 120).toLowerCase();
    if (e && !EMAIL_RE.test(e)) return { error: 'Email không hợp lệ' };
    if (e && adb.prepare('SELECT 1 FROM users WHERE (email = ? OR username = ?) AND id <> ?').get(e, e, selfId || 0)) return { error: 'Email đã được tài khoản khác sử dụng' };
    set.email = e || null;
  }
  if ('phone' in d) { set.phone = txt(d.phone, 30); if (set.phone && !/^[0-9+()\s.-]{6,30}$/.test(set.phone)) return { error: 'Số điện thoại không hợp lệ' }; }
  const target = selfId ? adb.prepare('SELECT role, position FROM users WHERE id = ?').get(selfId) : null;
  if ('position' in d && !(target && target.role === 'root')) { // root luôn giữ chức vụ "Quản trị hệ thống" (bỏ qua nếu gửi lên)
    const v = txt(d.position, 100), std = v && (adb.prepare('SELECT name FROM positions WHERE name = ?').get(v) || {}).name;
    const cur = target ? target.position : '';
    if (v && ((!std && v !== cur && !opts.freePosition) || (std && std.toLowerCase() === SYS_POSITION.toLowerCase()))) return { error: 'Chức vụ không hợp lệ, hãy chọn trong danh sách' };
    set.position = std || v;
  }
  if ('department' in d) set.department = txt(d.department, 150);
  return { set };
}
const updateUser = (id, set) => {
  const ks = Object.keys(set); if (!ks.length) return;
  adb.prepare(`UPDATE users SET ${ks.map(k => `${k} = @${k}`).join(', ')}, updated_at = @_t WHERE id = @_id`).run({ ...set, _t: Date.now(), _id: id });
};
const sessionList = where => adb.prepare(`SELECT s.id, s.user_id, u.username, u.full_name, s.created_at, s.last_seen, s.expires_at, s.remember, s.ip, s.user_agent, s.unlock_until, s.tier, s.token_id
  FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.expires_at > ? ${where ? 'AND ' + where : ''} ORDER BY s.last_seen DESC`);

// ===== Chặn dò mật khẩu =====
const WIN = () => cfg.LOGIN_WINDOW_MIN * 60e3;
const note = (username, ip, ok, reason) => adb.prepare('INSERT INTO login_log (at, username, ip, ok, reason) VALUES (?,?,?,?,?)').run(Date.now(), username, ip, ok, reason);
/** Khóa theo TÀI KHOẢN (key = tên đăng nhập viết thường; 'key:<tên>' cho admin_key). Đi lần lượt các lần sai (ok = 0) từ lần đúng gần nhất (ok = 1):
 *  lần sai thứ LOGIN_MAX_FAILS → khóa LOGIN_LOCK_MIN phút, mỗi lần sai sau đó → gấp đôi. Lần thử lúc đang khóa ghi ok = -1, không tính.
 *  Không sai thêm trong LOGIN_RESET_HOURS giờ sau khi hết khóa → đếm lại. Trả { fails, until } */
function lockState(key) {
  const m = cfg.LOGIN_MAX_FAILS, base = cfg.LOGIN_LOCK_MIN * 60e3, cap = cfg.LOGIN_LOCK_MAX_DAYS * 864e5, idle = cfg.LOGIN_RESET_HOURS * 3600e3;
  let fails = 0, until = 0, last = 0;
  for (const r of adb.prepare('SELECT at, ok FROM login_log WHERE username = ? AND ok IN (0, 1) ORDER BY at, id').all(key)) {
    if (r.ok === 1 || (fails && r.at > Math.max(until, last) + idle)) { fails = 0; until = 0; }
    if (r.ok === 1) continue;
    fails++; last = r.at;
    if (fails >= m) until = r.at + Math.min(cap, base * 2 ** (fails - m));
  }
  return { fails, until, last };
}
/** Số giây còn bị khóa (0 = không khóa): khóa tài khoản (lockState) hoặc khóa máy — một IP phân biệt được sai LOGIN_MAX_FAILS × 6 lần
 *  (mọi tên) trong LOGIN_WINDOW_MIN phút. IP không phân biệt được (loopback / trống) → chỉ khóa tài khoản, để một người gõ sai không khóa cả cơ quan */
function lockedFor(key, ip) {
  let wait = lockState(key).until - Date.now();
  if (ipKnown(ip)) {
    const lim = cfg.LOGIN_MAX_FAILS * 6, rows = adb.prepare('SELECT at FROM login_log WHERE ok = 0 AND at > ? AND ip = ? ORDER BY at DESC LIMIT ?').all(Date.now() - WIN(), ip, lim);
    if (rows.length >= lim) wait = Math.max(wait, rows[lim - 1].at + WIN() - Date.now());
  }
  return wait > 0 ? Math.ceil(wait / 1000) : 0;
}
/** Khóa tài khoản theo cách hiển thị: "15 phút", "2 giờ", "1 giờ 30 phút", "3 ngày" */
const fmtWait = s => { const m = Math.max(1, Math.ceil(s / 60)); if (m < 60) return `${m} phút`; if (m < 1440) { const h = Math.floor(m / 60), r = m % 60; return `${h} giờ${r ? ` ${r} phút` : ''}`; } return `${Math.ceil(m / 1440)} ngày`; };
const waitMsg = s => `Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ${fmtWait(s)} hoặc liên hệ quản trị viên để được mở khóa.`;
/** Lần sai vừa ghi làm tài khoản bị khóa từ LOGIN_ALERT_MIN phút trở lên → báo mọi quản trị viên (🔔 Thông báo hệ thống) để gỡ sớm / phát hiện bị dò.
 *  Chỉ báo tài khoản có thật; mỗi lần khóa (mỗi nấc gấp đôi) báo một lần. chat.js nạp muộn vì chat.js cũng require auth.js */
function lockAlert(u, ip) {
  const s = lockState(u.username.toLowerCase());
  // gọi ngay sau một lần sai được tính (lúc đang khóa thì bị chặn trước) → s.until là khóa do chính lần sai đó tạo, dài s.until - s.last
  if (s.until <= Date.now() || s.until - s.last < cfg.LOGIN_ALERT_MIN * 60e3) return;
  const text = `Tài khoản ${u.full_name || u.username} (${u.username}) bị khóa đăng nhập đến ${new Date(s.until).toLocaleString('vi-VN')} sau ${s.fails} lần sai mật khẩu`
    + `${ipKnown(ip) ? ` (lần sai cuối từ IP ${ip})` : ''}. Nếu đúng là người dùng quên mật khẩu: Quản trị → Tài khoản → Gỡ khóa; nếu không, có thể có người đang dò mật khẩu.`;
  try { const chat = require('./chat'); adminsOver(u).forEach(a => chat.notify(a.id, text)); }
  catch (e) { log('Không gửi được thông báo khóa tài khoản:', e.message); }
}
/** Người quản trị một tài khoản: root + quản trị viên phòng / đơn vị chứa tài khoản đó (đơn vị cha của phòng con) — trừ chính người đó */
function adminsOver(u) {
  const dep = u.department_id, par = deptParentId(dep), uo = u.org_id ?? (dep != null ? (orgOfDept(dep) || {}).id : null);
  return adb.prepare("SELECT id, role, department_id, org_id FROM users WHERE active = 1 AND role IN ('root', 'admin') AND id <> ?").all(u.id)
    .filter(a => a.role === 'root' || (dep != null && (a.department_id === dep || a.department_id === par)) || (a.department_id == null && uo != null && a.org_id === uo));   // + quản trị viên tổ chức của tổ chức đó
}
/** Gửi 🔔 Thông báo hệ thống cho quản trị hệ thống (root) */
function twofaNotify(text) {
  try { const chat = require('./chat'); adb.prepare("SELECT id FROM users WHERE role = 'root' AND active = 1").all().forEach(a => chat.notify(a.id, text)); }
  catch (e) { log('Không gửi được thông báo xác thực 2 lớp:', e.message); }
}
/** Sai mã bước 2 tới mức bị khóa → báo ngay: ai đó đã có ĐÚNG mật khẩu quản trị (khác sai mật khẩu, báo từ lần khóa đầu) */
function twofaAlert(u, ip) {
  const s = lockState('2fa:' + u.username.toLowerCase());
  if (s.until <= Date.now()) return;
  twofaNotify(`CẢNH BÁO: tài khoản ${u.username} đã nhập ĐÚNG mật khẩu nhưng sai mã xác thực 2 lớp ${s.fails} lần${ipKnown(ip) ? ` (IP ${ip})` : ''}, bị khóa bước 2 đến `
    + `${new Date(s.until).toLocaleString('vi-VN')}. Nếu không phải bạn: mật khẩu đã lộ, hãy đổi mật khẩu ngay.`);
}
// ===== Token VGCA (Lần 74) =====
/** Ghim chứng thư token vào tài khoản (đăng ký / đổi token). cert = X509Certificate */
// Lần 76: nhiều token mỗi tài khoản → bảng user_tokens. Các cột users.token_* (Lần 74, một token) chỉ còn để chuyển dữ liệu cũ sang (một lần)
for (const u of adb.prepare('SELECT id, token_cert FROM users WHERE token_cert IS NOT NULL').all()) {
  const c = vgca.readCert(u.token_cert);
  if (c) adb.prepare('INSERT OR IGNORE INTO user_tokens (user_id, cert, fp, subject, serial, issuer, valid_from, valid_to, added_at, added_by, via) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(u.id, u.token_cert, vgca.fpOf(c), c.subject.replace(/\n/g, ', '), c.serialNumber, c.issuer.replace(/\n/g, ', '), Date.parse(c.validFrom), Date.parse(c.validTo), Date.now(), 'chuyển từ bản cũ', 'cli');
  adb.prepare('UPDATE users SET token_cert = NULL, token_fp = NULL, token_subject = NULL, token_until = NULL, token_at = NULL WHERE id = ?').run(u.id);
}
/** Token được phép của một tài khoản (live = chỉ cái còn hạn và không bị thu hồi — tokenwatch.js) */
const tokensOf = (userId, live) => adb.prepare(`SELECT * FROM user_tokens WHERE user_id = ?${live ? ' AND valid_to > ? AND valid_from <= ? AND revoked_at IS NULL' : ''} ORDER BY valid_to DESC`).all(...(live ? [userId, Date.now(), Date.now()] : [userId]));
/** Chứng thư có thêm được vào danh sách token không: còn hạn + chuỗi tin cậy tới CA gốc Ban Cơ yếu (cfg.TOKEN_ROOTS). Trả null (được) hoặc lời báo lỗi */
async function tokenCertProblem(cert) {
  if (!cert) return 'Không đọc được chứng thư (cần file .crt / .cer xuất từ token).';
  const now = Date.now();
  if (now > Date.parse(cert.validTo)) return 'Chứng thư đã hết hạn.';
  if (now < Date.parse(cert.validFrom)) return 'Chứng thư chưa có hiệu lực.';
  const chain = await vgca.chainOf(cert);
  return chain.ok ? null : 'Chứng thư không có chuỗi tin cậy hợp lệ tới CA gốc của Ban Cơ yếu' + (chain.error ? ` (${chain.error})` : '') + '.';
}
/** Thêm token vào danh sách của tài khoản (đã kiểm tokenCertProblem). Trùng → lỗi. Trả id */
function addToken(userId, cert, by, via) {
  const fp = vgca.fpOf(cert);
  if (adb.prepare('SELECT 1 FROM user_tokens WHERE user_id = ? AND fp = ?').get(userId, fp)) throw Object.assign(new Error('Token này đã có trong danh sách của tài khoản.'), { expose: true, code: 409 });
  return adb.prepare('INSERT INTO user_tokens (user_id, cert, fp, subject, serial, issuer, valid_from, valid_to, added_at, added_by, via) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(userId, cert.raw.toString('base64'), fp, cert.subject.replace(/\n/g, ', '), cert.serialNumber, cert.issuer.replace(/\n/g, ', '), Date.parse(cert.validFrom), Date.parse(cert.validTo), Date.now(), by || null, via).lastInsertRowid;
}
/** Gỡ token: các phiên đã đăng nhập bằng token đó cũng bị đóng (mất token → chặn luôn phiên đang mở bằng nó) */
function removeToken(id) {
  const t = adb.prepare('SELECT * FROM user_tokens WHERE id = ?').get(id); if (!t) return null;
  const closed = adb.prepare('DELETE FROM sessions WHERE token_id = ?').run(id).changes;
  adb.prepare('DELETE FROM user_tokens WHERE id = ?').run(id);
  return { ...t, closed };
}
/** Kiểm một lần ký token. u = tài khoản đăng nhập: chứng thư token trả về phải TRÙNG một token trong danh sách của u (không gửi chứng thư → thử từng token còn hạn);
 *  u = null (thêm token bằng cách ký): dùng chính chứng thư gửi lên. Còn hạn, chuỗi tin cậy tới CA gốc Ban Cơ yếu (cfg.TOKEN_ROOTS) không sai (không tải được chứng thư
 *  cấp trên vì mạng → bỏ qua: đã kiểm lúc thêm), chữ ký đúng trên mã thử thách. Trả { ok, how, tokenId } | { ok: false, error } */
async function tokenCheck(u, challenge, signature, certIn) {
  const sent = certIn && (certIn.raw ? certIn : vgca.readCert(certIn));
  let list;
  if (u) {
    const mine = tokensOf(u.id, true);
    if (!mine.length) return { ok: false, error: 'Tài khoản không còn token nào còn hạn trong danh sách.' };
    list = sent ? mine.filter(t => t.fp === vgca.fpOf(sent)) : mine;
    const old = !list.length && tokensOf(u.id).find(t => t.fp === vgca.fpOf(sent));
    if (!list.length) return { ok: false, error: old ? (old.revoked_at ? 'Token đang cắm đã bị Ban Cơ yếu thu hồi.' : 'Token đang cắm đã hết hạn.') : 'Token đang cắm không có trong danh sách token của tài khoản này.' };
  } else {
    if (!sent) return { ok: false, error: 'Token không trả về chứng thư.' };
    const bad = await tokenCertProblem(sent); if (bad) return { ok: false, error: bad };
    list = [{ id: null, cert: sent }];
  }
  for (const t of list) {
    const cert = t.cert.raw ? t.cert : vgca.readCert(t.cert);
    if (u) {
      const chain = await vgca.chainOf(cert);
      if (!chain.ok && (chain.trusted === false || chain.steps.some(x => x.signedOk === false || !x.live))) return { ok: false, error: 'Chứng thư token không có chuỗi tin cậy hợp lệ tới CA gốc' + (chain.error ? ` (${chain.error})` : '') + '.' };
      if (!chain.ok) log('Không kiểm được chuỗi tin cậy token (bỏ qua, đã kiểm lúc thêm):', chain.error);
    }
    const v = vgca.verifyLogin(challenge, signature, cert);
    if (v.ok) return { ok: true, how: v.how, tokenId: t.id, cert };
  }
  return { ok: false, error: 'Chữ ký token không đúng. Thử ký lại; vẫn lỗi thì đăng nhập bằng mã OTP.' };
}

// ===== Passkey (Lần 215): "token" gắn với một thiết bị (Face ID / vân tay / Windows Hello) — xem server/webauthn.js =====
/** Passkey được phép của một tài khoản (live = chưa bị gỡ) */
const passkeysOf = (userId, live) => adb.prepare(`SELECT * FROM user_passkeys WHERE user_id = ?${live ? ' AND revoked_at IS NULL' : ''} ORDER BY added_at DESC`).all(userId);
/** Thêm passkey sau khi đã kiểm (registerInfo từ webauthn.parseAttestation). Trả id */
function addPasskey(userId, { credId, jwk, alg, label }, addedBy) {
  const cid = webauthn.b64u(credId);
  if (adb.prepare('SELECT 1 FROM user_passkeys WHERE cred_id = ?').get(cid)) throw Object.assign(new Error('Thiết bị này đã được đăng ký.'), { expose: true, code: 409 });
  return adb.prepare('INSERT INTO user_passkeys (user_id, cred_id, pub_jwk, alg, added_at, added_by, label) VALUES (?,?,?,?,?,?,?)')
    .run(userId, cid, JSON.stringify(jwk), alg, Date.now(), addedBy || null, String(label || '').slice(0, 80)).lastInsertRowid;
}
/** Gỡ passkey: phiên đã đăng nhập bằng nó cũng bị đóng (như removeToken) */
function removePasskey(id, userId) {
  const r = adb.prepare('SELECT * FROM user_passkeys WHERE id = ? AND user_id = ?').get(id, userId); if (!r) return null;
  const closed = adb.prepare('DELETE FROM sessions WHERE passkey_id = ?').run(id).changes;
  adb.prepare('DELETE FROM user_passkeys WHERE id = ?').run(id);
  return { ...r, closed };
}
/** Kiểm một lần xác thực passkey (bước 2 đăng nhập). rpId / expOrigin: tên miền + địa chỉ gốc máy chủ tính theo request (chống giả — khóa chỉ ký đúng khi
 *  trình duyệt ở đúng trang này). credIdIn: thiết bị người dùng chọn. Bắt buộc cờ UV (đã xác thực sinh trắc / PIN trên máy, không chỉ chạm cảm biến).
 *  Trả { ok, how, passkeyId } | { ok: false, error } */
function passkeyCheck(u, rpId, expOrigin, { credId: credIdIn, authenticatorData, clientDataJSON, signature }) {
  const row = adb.prepare('SELECT * FROM user_passkeys WHERE user_id = ? AND cred_id = ? AND revoked_at IS NULL').get(u.id, String(credIdIn || ''));
  if (!row) return { ok: false, error: 'Thiết bị này không có trong danh sách của tài khoản (có thể đã bị gỡ).' };
  let cd; try { cd = webauthn.parseClientData(clientDataJSON); } catch (e) { return { ok: false, error: e.message }; }
  if (cd.json.type !== 'webauthn.get') return { ok: false, error: 'Phản hồi không đúng kiểu xác thực.' };
  if (cd.json.origin !== expOrigin) return { ok: false, error: 'Địa chỉ trang không khớp (có thể đang mở trang giả).' };
  let r; try { r = webauthn.verifyAssertion(JSON.parse(row.pub_jwk), row.alg, authenticatorData, cd.buf, signature); } catch (e) { return { ok: false, error: e.message }; }
  if (!r.ok) return { ok: false, error: 'Chữ ký thiết bị không đúng.' };
  if (!webauthn.sha256(Buffer.from(rpId)).equals(r.rpIdHash)) return { ok: false, error: 'Tên miền không khớp.' };
  if (!r.flags.uv) return { ok: false, error: 'Thiết bị chưa xác thực Face ID / vân tay / mã PIN cho lần đăng nhập này.' };
  if (r.signCount && row.sign_count && r.signCount <= row.sign_count) { // cả hai đều đếm (không phải khóa đồng bộ luôn báo 0) mà không tăng → có thể bị sao chép
    twofaNotify(`CẢNH BÁO: thiết bị "${row.label || 'không tên'}" của tài khoản ${u.username} trả về bộ đếm chữ ký không tăng — có thể khóa đã bị sao chép sang máy khác. Đã CHẶN lần đăng nhập này; nếu nghi ngờ, hãy gỡ thiết bị (Cài đặt → Xác thực 2 lớp) rồi đăng ký lại.`);
    return { ok: false, error: 'Không xác thực được (bộ đếm không hợp lệ). Hãy báo quản trị hệ thống.' };
  }
  adb.prepare('UPDATE user_passkeys SET sign_count = ?, last_used_at = ? WHERE id = ?').run(r.signCount, Date.now(), row.id);
  return { ok: true, how: `passkey "${row.label || row.id}"`, passkeyId: row.id };
}

/** Trạng thái xác thực 2 lớp của một tài khoản (trang Thông tin tài khoản) */
const twofaStatus = r => ({ totp: !!r.totp_secret, totpAt: r.totp_at || null, backupLeft: r.totp_secret ? JSON.parse(r.totp_backup || '[]').length : 0,
  tokens: tokensOf(r.id).map(t => ({ id: t.id, subject: t.subject, serial: t.serial, from: t.valid_from, until: t.valid_to, lastUsed: t.last_used_at, revoked: t.revoked_at })),
  passkeys: passkeysOf(r.id).map(p => ({ id: p.id, label: p.label, addedAt: p.added_at, lastUsed: p.last_used_at, revoked: p.revoked_at }))  // Lần 215
});
// Đăng ký lại trong phiên token: khóa / mã thử thách chờ xác nhận, giữ trong bộ nhớ theo phiên (vài phút)
const SETUP_MS = 10 * 60e3, setups = new Map();
const firstSetup = new Map();   // pend.id → { secret, at }: khóa TOTP đang chờ xác nhận khi quản trị viên mới đăng nhập lần đầu; mất khi khởi động lại (làm lại từ đầu)
const setupOf = sid => { for (const [k, v] of setups) if (Date.now() - v.at > SETUP_MS) setups.delete(k); if (!setups.has(sid)) setups.set(sid, { at: Date.now() }); return setups.get(sid); };
// Mã QR thêm thiết bị bằng tay (Lần 216): cầu nối cho thiết bị KHÔNG đang mở trang này (vd điện thoại, lúc trình duyệt/hệ điều hành không tự hiện được lựa
// chọn "Dùng thiết bị khác" của WebAuthn — hay gặp trên Windows + Chrome chưa bật/không hỗ trợ). Tạo CHỈ trong phiên token thật, dùng ĐÚNG MỘT LẦN, hết hạn
// nhanh; trang /enroll-device.html không cần đăng nhập (như trang Đăng nhập) nhưng chỉ làm được việc DUY NHẤT: ký passkey khớp đúng mã này cho đúng tài khoản
// đã tạo mã — không mở được gì khác, không phải cách đăng nhập, không có token này thì vô dụng. Mất: enrollLinks (bộ nhớ) — khởi động lại máy chủ là mất hết.
const ENROLL_MS = 10 * 60e3, enrollLinks = new Map();
const enrollGc = () => { for (const [k, v] of enrollLinks) if (Date.now() - v.at > ENROLL_MS) enrollLinks.delete(k); };

/** Mật khẩu tạm đã quá TEMP_PASSWORD_HOURS giờ chưa (chỉ với tài khoản đang phải đổi mật khẩu) */
/** Số giờ hiệu lực của mật khẩu tạm đang cấp cho u (có temp_password_until → theo hạn riêng) */
const tempHours = u => u && u.temp_password_until && u.temp_password_at ? Math.round((u.temp_password_until - u.temp_password_at) / 3600e3) : cfg.TEMP_PASSWORD_HOURS;
const tempExpired = u => !!u.must_change_password && !!u.temp_password_at && (u.temp_password_until ? Date.now() > u.temp_password_until : Date.now() - u.temp_password_at > cfg.TEMP_PASSWORD_HOURS * 3600e3);
const TEMP_MSG = u => `Mật khẩu tạm đã hết hạn (chỉ dùng được trong ${tempHours(u)} giờ kể từ khi cấp). Vui lòng liên hệ quản trị viên để được cấp lại.`;

// ===== API /api/auth/* =====
async function handle(req, res, p, readBody, send) {
  const m = req.method;
  if (!p.startsWith('/api/auth/')) return false;
  if (!csrfOk(req)) return send(res, 403, { error: 'Yêu cầu không hợp lệ' }), true;

  if (p === '/api/auth/login' && m === 'POST') {
    const d = await readBody(req), ip = ipOf(req);
    const username = String(d.username || '').trim().toLowerCase().slice(0, 100), pw = String(d.password || '').slice(0, 200);
    if (!username || !pw) return send(res, 400, { error: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.' }), true;
    // Khóa theo TÀI KHOẢN: thử bằng email hay tên đăng nhập đều đếm chung vào tên đăng nhập (tên không tồn tại: đếm theo chuỗi đã gõ, phản hồi y như tên có thật)
    const u = adb.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(username, username), key = u ? u.username.toLowerCase() : username;
    const wait = lockedFor(key, ip);
    if (wait) { note(key, ip, -1, 'locked'); return send(res, 429, { error: waitMsg(wait), retryAfter: wait }), true; }
    const ok = await verifyPassword(pw, u ? u.password_hash : await dummy());
    if (!u || !ok) { note(key, ip, 0, u ? 'bad_password' : 'no_user'); if (u) lockAlert(u, ip); return send(res, 401, { error: 'Tên đăng nhập hoặc mật khẩu không đúng.' }), true; }
    if (needsRehash(u.password_hash)) adb.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(pw), u.id); // nâng thông số băm, không đổi mật khẩu
    if (!u.active) { note(key, ip, 0, 'inactive'); return send(res, 403, { error: 'Tài khoản đã bị vô hiệu hóa. Vui lòng liên hệ quản trị viên.' }), true; }
    // Mật khẩu tạm quá hạn: từ chối nhưng KHÔNG tính là lần sai (ok = 2) → không khóa tài khoản; quản trị cấp lại là dùng được
    if (tempExpired(u)) { note(key, ip, 2, 'temp_expired'); return send(res, 403, { code: 'TEMP_EXPIRED', error: TEMP_MSG(u) }), true; }
    const old = getCookie(req); if (old) adb.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(old)); // phiên mới cho mỗi lần đăng nhập
    // Quản trị viên: KHÔNG có cửa vào chỉ bằng mật khẩu → đăng nhập dở, chờ bước 2 (mã Google Authenticator; token VGCA: giai đoạn sau)
    if (isAdmin(u)) {
      // token: toàn quyền (máy tính có VGCA SignService); passkey: toàn quyền (Face ID / vân tay của CHÍNH thiết bị, Lần 215 — ẩn, không quảng cáo trên trang đăng nhập); otp: hạn chế
      const methods = [...(tokensOf(u.id, true).length ? ['token'] : []), ...(passkeysOf(u.id, true).length ? ['passkey'] : []), ...(u.totp_secret ? ['otp'] : [])];
      // Quản trị viên phòng / đơn vị (KHÔNG phải root) chưa có bước 2: cho đăng ký Google Authenticator ngay lượt đăng nhập đầu (/api/auth/2fa/first-setup/*). Root vẫn phải thiết lập trên máy chủ.
      if (!methods.length && u.role === 'root') { note(key, ip, 2, 'no_2fa'); return send(res, 403, { code: 'NO_2FA', error: (u.role === 'root' ? 'Tài khoản quản trị chưa đăng ký xác thực 2 lớp nên chưa đăng nhập được. Trên máy chủ, mở cửa sổ lệnh trong thư mục Server và chạy: node users.js totp ' + u.username
        : 'Tài khoản quản trị viên phòng / đơn vị phải đăng nhập 2 lớp nhưng chưa đăng ký. Nhờ quản trị hệ thống thêm chứng thư token VGCA của bạn (Quản trị → Token), hoặc đăng ký Google Authenticator trên máy chủ: node users.js totp ' + u.username) }), true; }
      note(key, ip, 1, 'password'); // đúng mật khẩu → đếm lại số lần sai mật khẩu; bước 2 đếm riêng (khóa '2fa:<tên>')
      const pre = crypto.randomBytes(32).toString('base64url'), now = Date.now();
      adb.prepare('DELETE FROM login_pending WHERE user_id = ? OR expires_at < ?').run(u.id, now); // mỗi tài khoản một lượt đăng nhập dở
      adb.prepare('INSERT INTO login_pending (token_hash, user_id, created_at, expires_at, ip) VALUES (?,?,?,?,?)').run(sha(pre), u.id, now, now + cfg.TWOFA_PENDING_MIN * 60e3, ip);
      setCookie(req, res, pre, cfg.TWOFA_PENDING_MIN * 60, PRE_COOKIE, PRE_PATH);
      return send(res, 200, { twofa: true, methods, setup: !methods.length, minutes: cfg.TWOFA_PENDING_MIN }), true;
    }
    note(key, ip, 1, 'login'); // lần đúng → lockState đếm lại từ đầu (giữ các lần sai trong nhật ký cho quản trị xem)
    adb.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), u.id);
    createSession(u, req, res, !!d.remember);
    log(`Đăng nhập: ${u.username} (${u.role}) từ ${ip}`);
    return send(res, 200, { user: publicUser(u), mustChange: !!u.must_change_password }), true;
  }

  // ----- Bước 2 của quản trị viên: mã 6 số Google Authenticator hoặc mã dự phòng → phiên hạng 'otp' (quyền hạn chế, tier.js) -----
  // Lượt đăng nhập dở (cookie qlcv_pre) + khóa sai bước 2. Trả { pend, u, ip, key, lk } hoặc đã gửi lỗi (null)
  const step2 = () => {
    const ip = ipOf(req), pre = getCookie(req, PRE_COOKIE);
    const pend = pre && adb.prepare('SELECT * FROM login_pending WHERE token_hash = ? AND expires_at > ?').get(sha(pre), Date.now());
    const u = pend && adb.prepare('SELECT * FROM users WHERE id = ?').get(pend.user_id);
    if (!u || !u.active || !isAdmin(u)) return send(res, 401, { code: 'PENDING_EXPIRED', error: 'Lượt đăng nhập đã hết hạn. Vui lòng nhập lại mật khẩu.' }), null;
    const key = u.username.toLowerCase(), lk = '2fa:' + key, wait = lockedFor(lk, ip);
    if (wait) { note(lk, ip, -1, 'locked'); return send(res, 429, { error: waitMsg(wait).replace('Đăng nhập sai', 'Xác thực bước 2 sai'), retryAfter: wait }), null; }
    return { pend, u, ip, key, lk };
  };
  // Sai bước 2: ghi nhật ký, đếm (đủ TWOFA_MAX_TRIES trong một lượt → bỏ lượt, nhập lại mật khẩu)
  const step2Fail = (s, reason, msg) => {
    note(s.lk, s.ip, 0, reason); twofaAlert(s.u, s.ip);
    const tries = s.pend.attempts + 1;
    if (tries >= cfg.TWOFA_MAX_TRIES) { adb.prepare('DELETE FROM login_pending WHERE id = ?').run(s.pend.id); setCookie(req, res, '', 0, PRE_COOKIE, PRE_PATH); return send(res, 401, { code: 'PENDING_EXPIRED', error: 'Sai quá nhiều lần. Vui lòng nhập lại mật khẩu.' }), true; }
    adb.prepare('UPDATE login_pending SET attempts = ? WHERE id = ?').run(tries, s.pend.id);
    return send(res, 400, { error: msg }), true;
  };
  // Qua bước 2: bỏ lượt dở, tạo phiên theo hạng (otp | token) — phiên quản trị viên không giới hạn thời gian
  const step2Done = (s, tier, how, detail, tokenId = null, passkeyId = null, extra = null) => {
    adb.prepare('DELETE FROM login_pending WHERE id = ?').run(s.pend.id);
    setCookie(req, res, '', 0, PRE_COOKIE, PRE_PATH);
    note(s.lk, s.ip, 1, how); note(s.key, s.ip, 1, 'login_' + tier);
    adb.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), s.u.id);
    createSession(s.u, req, res, false, tier, tokenId, passkeyId);
    audit({ ...s.u, tier }, 'login_2fa', detail, req);
    log(`Đăng nhập: ${s.u.username} (${s.u.role}, ${tier === 'token' ? 'token VGCA' : 'OTP'}${how === 'backup' ? ' – mã dự phòng' : ''}) từ ${s.ip}`);
    return send(res, 200, { user: publicUser(s.u), mustChange: !!s.u.must_change_password, tier, ...(extra || {}) }), true;
  };

  // ----- Lần đầu của quản trị viên phòng / đơn vị: chưa có token / passkey / OTP → tự đăng ký Google Authenticator ngay trong lượt đăng nhập dở (đã đúng mật khẩu). Chỉ khi tài khoản CHƯA có bước 2 nào; root không dùng đường này -----
  const firstOk = s => s.u.role !== 'root' && !s.u.totp_secret && !tokensOf(s.u.id, true).length && !passkeysOf(s.u.id, true).length;
  if (p === '/api/auth/2fa/first-setup/start' && m === 'POST') {
    const s = step2(); if (!s) return true;
    if (!firstOk(s)) return send(res, 403, { error: 'Tài khoản này không dùng được thiết lập lần đầu.' }), true;
    for (const [k, v] of firstSetup) if (Date.now() - v.at > SETUP_MS) firstSetup.delete(k);
    const x = twofa.newSecret(s.u.username); firstSetup.set(s.pend.id, { secret: x.secret, at: Date.now() });
    return send(res, 200, { b32: x.b32, uri: x.uri }), true;
  }
  if (p === '/api/auth/2fa/first-setup/confirm' && m === 'POST') {
    const d = await readBody(req), s = step2(); if (!s) return true;
    if (!firstOk(s)) return send(res, 403, { error: 'Tài khoản này không dùng được thiết lập lần đầu.' }), true;
    const f = firstSetup.get(s.pend.id);
    if (!f || Date.now() - f.at > SETUP_MS) return send(res, 400, { error: 'Hết thời gian, hãy bấm đăng ký lại.' }), true;
    if (twofa.checkCode(f.secret, String(d.code || '').replace(/\s/g, '')) < 0) return step2Fail(s, 'bad_otp', 'Mã không đúng. Nhập mã đang hiện trong Google Authenticator (mục vừa thêm).');
    firstSetup.delete(s.pend.id);
    const backups = twofa.newBackups(), r = twofa.enrollRow(f.secret, backups);
    const w = adb.prepare('UPDATE users SET totp_secret = ?, totp_at = ?, totp_last = ?, totp_backup = ?, updated_at = ? WHERE id = ? AND totp_secret IS NULL').run(r.totp_secret, r.totp_at, r.totp_last, r.totp_backup, Date.now(), s.u.id);
    if (!w.changes) return send(res, 409, { error: 'Tài khoản vừa được thiết lập ở nơi khác. Đăng nhập lại.' }), true;
    audit({ ...s.u, tier: 'otp' }, 'totp_enroll', 'Quản trị viên tự đăng ký Google Authenticator lần đầu (đăng nhập bằng mật khẩu)', req);
    twofaNotify(`Quản trị viên ${s.u.username} vừa tự đăng ký Google Authenticator lần đầu.`);
    return step2Done(s, 'otp', 'otp', 'Đăng nhập lần đầu: mật khẩu + đăng ký Google Authenticator', null, null, { backups });
  }

  if (p === '/api/auth/2fa/otp' && m === 'POST') {
    const d = await readBody(req), s = step2(); if (!s) return true;
    const r = twofa.verify(s.u, d.code);
    if (r.broken) return send(res, 500, { error: 'Máy chủ không đọc được khóa xác thực 2 lớp (file khóa thay đổi?). Đăng ký lại trên máy chủ: node users.js totp ' + s.u.username }), true;
    if (!r.ok) return step2Fail(s, 'bad_otp', 'Mã xác thực không đúng (hoặc đã dùng). Kiểm tra lại mã đang hiện trong Google Authenticator.');
    if (r.used === 'otp') adb.prepare('UPDATE users SET totp_last = ? WHERE id = ?').run(r.step, s.u.id);
    else adb.prepare('UPDATE users SET totp_backup = ? WHERE id = ?').run(r.backup, s.u.id);
    if (r.used === 'backup' && r.backupLeft <= 2) twofaNotify(`Tài khoản ${s.u.username} vừa dùng mã dự phòng xác thực 2 lớp, chỉ còn ${r.backupLeft} mã. Tạo mã mới: Thông tin tài khoản → Bảo mật đăng nhập (phiên token) hoặc trên máy chủ: node users.js totp ${s.u.username}`);
    return step2Done(s, 'otp', r.used === 'otp' ? 'otp' : 'backup', r.used === 'otp' ? 'Đăng nhập bằng mật khẩu + mã Google Authenticator' : `Đăng nhập bằng mã dự phòng (còn ${r.backupLeft} mã)`);
  }

  // ----- Bước 2 bằng token VGCA (Lần 74) → phiên 'token' (toàn quyền). Trình duyệt ký mã thử thách bằng VGCA SignService trên máy người dùng -----
  if (p === '/api/auth/2fa/token-challenge' && m === 'POST') {
    const s = step2(); if (!s) return true;
    if (!tokensOf(s.u.id, true).length) return send(res, 400, { error: 'Tài khoản chưa có token còn hạn.' }), true;
    const ch = crypto.randomBytes(32); // dùng một lần: lần ký sau phải xin mã mới
    adb.prepare('UPDATE login_pending SET challenge = ? WHERE id = ?').run(ch.toString('base64'), s.pend.id);
    return send(res, 200, { hash: vgca.sha256(ch).toString('base64') }), true;
  }
  if (p === '/api/auth/2fa/token' && m === 'POST') {
    const d = await readBody(req), s = step2(); if (!s) return true;
    const ch = s.pend.challenge; adb.prepare('UPDATE login_pending SET challenge = NULL WHERE id = ?').run(s.pend.id); // xóa ngay: chống dùng lại
    if (!ch) return send(res, 400, { error: 'Mã ký đã hết hiệu lực, hãy bấm ký lại.' }), true;
    const r = await tokenCheck(s.u, Buffer.from(ch, 'base64'), d.signature, d.cert);
    if (!r.ok) return step2Fail(s, 'bad_token', r.error);
    adb.prepare('UPDATE user_tokens SET last_used_at = ? WHERE id = ?').run(Date.now(), r.tokenId);
    return step2Done(s, 'token', 'token', `Đăng nhập bằng mật khẩu + token VGCA serial ${r.cert.serialNumber} (${r.how})`, r.tokenId);
  }

  // ----- Bước 2 bằng passkey (Lần 215) → cũng phiên 'token' (toàn quyền): Face ID / vân tay / Windows Hello của CHÍNH thiết bị đang đăng nhập.
  // Dùng khi máy không cắm được token VGCA (điện thoại) — mỗi thiết bị một khóa riêng, không phải mã dùng chung. Đăng ký thiết bị: xem khối /api/auth/2fa/* bên dưới (cần tier 'token' trước) -----
  // RP ID dùng chung (Lần 390): đặt PASSKEY_RP_ID=tail592487.ts.net (Data/config.json hoặc biến môi trường) → một passkey dùng được cho MỌI máy trong tailnet (đổi tên máy không mất passkey).
  // Chỉ áp khi Host đúng là con của RP ID đó (trình duyệt cũng đòi vậy); truy cập kiểu khác (localhost, IP) vẫn dùng Host như cũ.
  const rpIdOf = () => {
    const h = String(req.headers.host || '').split(':')[0].toLowerCase(), c = cfg.PASSKEY_RP_ID;
    return c && (h === c || h.endsWith('.' + c)) ? c : h;
  };
  const originOf = () => `${isHttps(req) ? 'https' : 'http'}://${req.headers.host}`;
  if (p === '/api/auth/2fa/passkey-challenge' && m === 'POST') {
    const s = step2(); if (!s) return true;
    const mine = passkeysOf(s.u.id, true); if (!mine.length) return send(res, 400, { error: 'Tài khoản chưa đăng ký thiết bị nào.' }), true;
    const ch = crypto.randomBytes(32);
    adb.prepare('UPDATE login_pending SET challenge = ? WHERE id = ?').run(ch.toString('base64'), s.pend.id);
    return send(res, 200, { challenge: webauthn.b64u(ch), rpId: rpIdOf(), allow: mine.map(p => p.cred_id) }), true;
  }
  if (p === '/api/auth/2fa/passkey' && m === 'POST') {
    const d = await readBody(req), s = step2(); if (!s) return true;
    const ch = s.pend.challenge; adb.prepare('UPDATE login_pending SET challenge = NULL WHERE id = ?').run(s.pend.id); // xóa ngay: chống dùng lại
    if (!ch) return send(res, 400, { error: 'Mã xác thực đã hết hiệu lực, hãy bấm lại.' }), true;
    let cd; try { cd = webauthn.parseClientData(d.clientDataJSON); } catch (e) { return step2Fail(s, 'bad_passkey', e.message); }
    if (cd.json.challenge !== webauthn.b64u(Buffer.from(ch, 'base64'))) return step2Fail(s, 'bad_passkey', 'Mã xác thực không khớp, hãy bấm lại.');
    const r = passkeyCheck(s.u, rpIdOf(), originOf(), d);
    if (!r.ok) return step2Fail(s, 'bad_passkey', r.error);
    return step2Done(s, 'token', r.how, `Đăng nhập bằng mật khẩu + ${r.how} trên thiết bị`, null, r.passkeyId);
  }

  // ----- Thêm thiết bị bằng mã QR (Lần 216) — mở từ ĐIỆN THOẠI, KHÔNG cần đăng nhập, chỉ cần mã một-lần đã tạo sẵn trong một phiên token thật (xem khối
  // /api/auth/2fa/passkey/enroll-link bên dưới). /enroll-device.html không nằm trong isPublic theo nghĩa "mở được dữ liệu" — chỉ ký được đúng mã này -----
  if (p === '/api/auth/device-enroll/info' && m === 'POST') {
    enrollGc(); const d = await readBody(req), e = enrollLinks.get(String(d.token || ''));
    if (!e) return send(res, 400, { error: 'Mã đã hết hạn hoặc không hợp lệ. Hãy tạo mã QR mới trên máy tính.' }), true;
    const u = adb.prepare('SELECT username, full_name FROM users WHERE id = ?').get(e.userId);
    return send(res, 200, { username: u ? u.username : '', fullName: u ? u.full_name : '' }), true;
  }
  if (p === '/api/auth/device-enroll/challenge' && m === 'POST') {
    enrollGc(); const d = await readBody(req), e = enrollLinks.get(String(d.token || ''));
    if (!e) return send(res, 400, { error: 'Mã đã hết hạn hoặc không hợp lệ. Hãy tạo mã QR mới trên máy tính.' }), true;
    e.challenge = crypto.randomBytes(32);
    return send(res, 200, { challenge: webauthn.b64u(e.challenge), rpId: rpIdOf(), userId: webauthn.b64u(Buffer.from('u' + e.userId)), userName: '', displayName: '',
      exclude: passkeysOf(e.userId, true).map(p => p.cred_id) }), true;
  }
  if (p === '/api/auth/device-enroll/register' && m === 'POST') {
    enrollGc(); const d = await readBody(req), e = enrollLinks.get(String(d.token || ''));
    if (!e) return send(res, 400, { error: 'Mã đã hết hạn hoặc không hợp lệ. Hãy tạo mã QR mới trên máy tính.' }), true;
    if (!e.challenge) return send(res, 400, { error: 'Chưa xin mã thử thách, hãy quét lại mã QR.' }), true;
    let cd; try { cd = webauthn.parseClientData(d.clientDataJSON); } catch (err) { return send(res, 400, { error: err.message }), true; }
    if (cd.json.type !== 'webauthn.create') return send(res, 400, { error: 'Phản hồi không đúng kiểu đăng ký.' }), true;
    if (cd.json.origin !== originOf()) return send(res, 400, { error: 'Địa chỉ trang không khớp (hãy mở đúng mã QR mới nhất).' }), true;
    if (cd.json.challenge !== webauthn.b64u(e.challenge)) return send(res, 400, { error: 'Mã đăng ký không khớp, hãy quét lại mã QR mới.' }), true;
    let info; try { info = webauthn.parseAttestation(d.attestationObject); } catch (err) { return send(res, 400, { error: err.message }), true; }
    if (!webauthn.sha256(Buffer.from(rpIdOf())).equals(info.rpIdHash)) return send(res, 400, { error: 'Tên miền không khớp.' }), true;
    if (!info.flags.uv) return send(res, 400, { error: 'Thiết bị chưa xác thực Face ID / vân tay / mã PIN.' }), true;
    enrollLinks.delete(d.token); // dùng MỘT LẦN — xóa ngay cả khi lỗi ở bước dưới
    let id; try { id = addPasskey(e.userId, { ...info, label: d.label }, e.userId); } catch (err) { return send(res, err.code || 400, { error: err.message }), true; }
    const u = adb.prepare('SELECT * FROM users WHERE id = ?').get(e.userId);
    if (u) audit(u, 'passkey_add', `Thêm thiết bị đăng nhập "${String(d.label || '').slice(0, 80)}" qua mã QR (passkey #${id})`, req);
    return send(res, 201, { ok: true }), true;
  }

  if (p === '/api/auth/2fa/cancel' && m === 'POST') { // bỏ lượt đăng nhập dở (bấm "Quay lại")
    const pre = getCookie(req, PRE_COOKIE); if (pre) adb.prepare('DELETE FROM login_pending WHERE token_hash = ?').run(sha(pre));
    setCookie(req, res, '', 0, PRE_COOKIE, PRE_PATH);
    return send(res, 200, { ok: true }), true;
  }

  if (p === '/api/auth/logout' && m === 'POST') {
    const t = getCookie(req); if (t) adb.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(t));
    setCookie(req, res, '', 0);
    return send(res, 200, { ok: true }), true;
  }

  const user = sessionUser(req, res);
  if (p === '/api/auth/ping' && m === 'POST') return user ? send(res, 200, { session: user.session }) : send(res, 401, { error: 'Phiên đăng nhập đã hết hạn' }), true; // web báo đang thao tác / hỏi giờ hết phiên
  if (p === '/api/auth/me' && m === 'GET') return user ? send(res, 200, { user: { ...(({ sid, ...u }) => u)(user), fin: require('./finance').allowed(user), qlts: require('./assets').anyAccess(user), qltsOn: !!require('./config-server').QLTS, hts: require('./hts').pageOk(user), hr: require('./hr').pageOk(user) } }) : send(res, 401, { error: 'Chưa đăng nhập' }), true; // fin: có nút Quản lý chi tiêu (Lần 92)
  if (!user) return send(res, 401, { error: 'Chưa đăng nhập', code: 'UNAUTHENTICATED' }), true;

  if (p === '/api/auth/password' && m === 'POST') {
    const d = await readBody(req), cur = String(d.current || ''), next = String(d.next || ''), ip = ipOf(req), key = user.username.toLowerCase();
    const wait = lockedFor(key, ip);
    if (wait) return send(res, 429, { error: waitMsg(wait), retryAfter: wait }), true;
    const row = adb.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    if (!await verifyPassword(cur, row.password_hash)) { note(key, ip, 0, 'pwchange'); lockAlert(row, ip); return send(res, 400, { error: 'Mật khẩu hiện tại không đúng.' }), true; }
    if (tempExpired(row)) return send(res, 403, { code: 'TEMP_EXPIRED', error: TEMP_MSG(row) }), true;
    const bad = checkPolicy(next, user.username) || (next === cur ? 'Mật khẩu mới phải khác mật khẩu hiện tại' : null);
    if (bad) return send(res, 400, { error: bad }), true;
    const now = Date.now();
    adb.prepare('UPDATE users SET password_hash = ?, must_change_password = 0, temp_password_at = NULL, temp_password_until = NULL, password_changed_at = ?, updated_at = ? WHERE id = ?').run(await hashPassword(next), now, now, user.id);
    adb.prepare('DELETE FROM login_log WHERE ok = 0 AND username = ?').run(key); // đổi được mật khẩu → bỏ các lần gõ sai trước đó
    adb.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(user.id, user.sid); // đăng xuất mọi nơi khác
    log(`Đổi mật khẩu: ${user.username}`);
    return send(res, 200, { ok: true }), true;
  }
  if (user.mustChange) return send(res, 403, { error: 'Bạn cần đổi mật khẩu trước khi tiếp tục.', code: 'MUST_CHANGE_PASSWORD' }), true;

  // ----- Hồ sơ của chính mình -----
  if (p === '/api/auth/profile' && m === 'PATCH') {
    const d = await readBody(req);
    // Họ tên quyết định trang tính nhiệm vụ được xem → chỉ quản trị viên đổi (ở trang Quản trị); người dùng gửi lên thì bỏ qua
    if (!isAdmin(user)) { delete d.fullName; delete d.position; } // chức vụ quyết định thứ tự trong danh sách tài khoản: cũng chỉ quản trị viên đổi
    const r = profileFields(d, user.id);
    if (r.error) return send(res, 400, { error: r.error }), true;
    updateUser(user.id, r.set);
    return send(res, 200, { user: publicUser(adb.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) }), true;
  }
  if (p === '/api/auth/avatar' && (m === 'PUT' || m === 'DELETE')) {
    let v = null;
    if (m === 'PUT') { // ảnh đã được trình duyệt thu nhỏ (≤ 256px) → chỉ nhận data URL ảnh base64, tối đa ~90KB
      v = String((await readBody(req)).avatar || '');
      if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(v)) return send(res, 400, { error: 'Ảnh không hợp lệ (chỉ nhận PNG, JPEG, WEBP)' }), true;
      if (v.length > 90000) return send(res, 400, { error: 'Ảnh quá lớn' }), true;
    }
    updateUser(user.id, { avatar: v });
    return send(res, 200, { avatar: v || '' }), true;
  }
  // Ảnh bìa trang hồ sơ (Lần 111): trình duyệt cắt + nén (≤ 1200px) rồi gửi data URL; lấy ảnh qua GET (đường dẫn có ?v= nên đổi ảnh là tải lại). Chưa đặt → web dùng ảnh bìa mặc định
  if (p === '/api/auth/cover' && m === 'GET') {
    const r = adb.prepare('SELECT cover FROM users WHERE id = ?').get(user.id), mt = r && /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(r.cover || '');
    if (!mt) { res.writeHead(404, { 'Cache-Control': 'no-store' }); return res.end(), true; }
    res.writeHead(200, { 'Content-Type': mt[1], 'Cache-Control': 'private, max-age=86400' });
    return res.end(Buffer.from(mt[2], 'base64')), true;
  }
  if (p === '/api/auth/cover' && (m === 'PUT' || m === 'DELETE')) {
    let v = null;
    if (m === 'PUT') {
      v = String((await readBody(req, 3e5)).cover || '');
      if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(v)) return send(res, 400, { error: 'Ảnh không hợp lệ (chỉ nhận PNG, JPEG, WEBP)' }), true;
      if (v.length > 260000) return send(res, 400, { error: 'Ảnh bìa quá lớn' }), true;
    }
    updateUser(user.id, { cover: v });
    return send(res, 200, { hasCover: !!v, coverV: Date.now() }), true;
  }
  if (p === '/api/auth/sessions' && m === 'GET') {
    return send(res, 200, sessionList('s.user_id = ?').all(Date.now(), user.id).map(s => ({ ...s, current: s.id === user.sid }))), true;
  }
  const sm = p.match(/^\/api\/auth\/sessions\/(\d+|others)$/);
  if (sm && m === 'DELETE') {
    if (sm[1] === 'others') adb.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(user.id, user.sid);
    else adb.prepare('DELETE FROM sessions WHERE user_id = ? AND id = ? AND id <> ?').run(user.id, +sm[1], user.sid);
    return send(res, 200, { ok: true }), true;
  }

  // ----- Bảo mật đăng nhập của quản trị viên (Thông tin tài khoản): xem trạng thái; đổi chỉ trong phiên token (toàn quyền) -----
  if (p.startsWith('/api/auth/2fa/') && isAdmin(user)) {
    const row = adb.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    if (p === '/api/auth/2fa/status' && m === 'GET') return send(res, 200, twofaStatus(row)), true;
    if (user.role === 'root' && user.tier !== 'token') return send(res, 403, { code: 'NEED_TOKEN', error: 'Việc này cần đăng nhập bằng token trên máy tính (phiên đăng nhập bằng mã OTP chỉ có quyền hạn chế).' }), true;
    const mine = setupOf(user.sid);
    if (p === '/api/auth/2fa/totp/start' && m === 'POST') { // khóa mới chờ xác nhận (chưa lưu): quét QR rồi nhập mã
      const x = twofa.newSecret(user.username); mine.totp = { secret: x.secret, at: Date.now() };
      return send(res, 200, { b32: x.b32, uri: x.uri }), true;
    }
    if (p === '/api/auth/2fa/totp/confirm' && m === 'POST') {
      const d = await readBody(req);
      if (!mine.totp || Date.now() - mine.totp.at > SETUP_MS) return send(res, 400, { error: 'Hết thời gian, hãy bấm đăng ký lại.' }), true;
      if (twofa.checkCode(mine.totp.secret, String(d.code || '').replace(/\s/g, '')) < 0) return send(res, 400, { error: 'Mã không đúng. Nhập mã đang hiện trong Google Authenticator (mục vừa thêm).' }), true;
      const backups = twofa.newBackups(), r = twofa.enrollRow(mine.totp.secret, backups); delete mine.totp;
      adb.prepare('UPDATE users SET totp_secret = ?, totp_at = ?, totp_last = ?, totp_backup = ?, updated_at = ? WHERE id = ?').run(r.totp_secret, r.totp_at, r.totp_last, r.totp_backup, Date.now(), user.id);
      audit(user, 'totp_enroll', 'Đăng ký lại Google Authenticator (trang Thông tin tài khoản)', req);
      return send(res, 200, { backups, status: twofaStatus(adb.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) }), true;
    }
    if (p === '/api/auth/2fa/backups' && m === 'POST') {
      if (!row.totp_secret) return send(res, 400, { error: 'Chưa đăng ký Google Authenticator.' }), true;
      const backups = twofa.newBackups();
      adb.prepare('UPDATE users SET totp_backup = ? WHERE id = ?').run(twofa.enrollRow(Buffer.alloc(20), backups).totp_backup, user.id);
      audit(user, 'totp_backups', 'Tạo 10 mã dự phòng mới (mã cũ hết hiệu lực)', req);
      return send(res, 200, { backups, status: twofaStatus(adb.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) }), true;
    }
    // Lần 216: mã QR thêm thiết bị KHÁC (vd máy tính đang mở trang này không tự hiện được lựa chọn "Dùng thiết bị khác" của WebAuthn) — xem /enroll-device.html
    if (p === '/api/auth/2fa/passkey/enroll-link' && m === 'POST') {
      enrollGc(); const token = crypto.randomBytes(24).toString('base64url');
      enrollLinks.set(token, { userId: user.id, at: Date.now() });
      audit(user, 'passkey_enroll_link', 'Tạo mã QR thêm thiết bị (một lần, hết hạn sau 10 phút)', req);
      return send(res, 200, { token, url: `${originOf()}/enroll-device.html?t=${token}`, minutes: 10 }), true;
    }
    // ----- Passkey (Lần 215): đăng ký THIẾT BỊ ĐANG DÙNG thêm vào tài khoản — như thêm một token nữa, chỉ làm được trong phiên token thật -----
    if (p === '/api/auth/2fa/passkey/register-challenge' && m === 'POST') {
      const ch = crypto.randomBytes(32); mine.passkey = { challenge: ch, at: Date.now() };
      return send(res, 200, { challenge: webauthn.b64u(ch), rpId: rpIdOf(), userId: webauthn.b64u(Buffer.from('u' + user.id)), userName: user.username, displayName: user.fullName || user.username,
        exclude: passkeysOf(user.id, true).map(p => p.cred_id) }), true;
    }
    if (p === '/api/auth/2fa/passkey/register' && m === 'POST') {
      const d = await readBody(req);
      if (!mine.passkey || Date.now() - mine.passkey.at > SETUP_MS) return send(res, 400, { error: 'Hết thời gian, hãy bấm thêm thiết bị lại.' }), true;
      let cd; try { cd = webauthn.parseClientData(d.clientDataJSON); } catch (e) { return send(res, 400, { error: e.message }), true; }
      if (cd.json.type !== 'webauthn.create') return send(res, 400, { error: 'Phản hồi không đúng kiểu đăng ký.' }), true;
      if (cd.json.origin !== originOf()) return send(res, 400, { error: 'Địa chỉ trang không khớp.' }), true;
      if (cd.json.challenge !== webauthn.b64u(mine.passkey.challenge)) return send(res, 400, { error: 'Mã đăng ký không khớp, hãy thử lại.' }), true;
      delete mine.passkey;
      let info; try { info = webauthn.parseAttestation(d.attestationObject); } catch (e) { return send(res, 400, { error: e.message }), true; }
      if (!webauthn.sha256(Buffer.from(rpIdOf())).equals(info.rpIdHash)) return send(res, 400, { error: 'Tên miền không khớp.' }), true;
      if (!info.flags.uv) return send(res, 400, { error: 'Thiết bị chưa xác thực Face ID / vân tay / mã PIN khi đăng ký.' }), true;
      let id; try { id = addPasskey(user.id, { ...info, label: d.label }, user.id); } catch (e) { return send(res, e.code || 400, { error: e.message }), true; }
      audit(user, 'passkey_add', `Thêm thiết bị đăng nhập "${String(d.label || '').slice(0, 80)}" (passkey #${id})`, req);
      return send(res, 201, { id, status: twofaStatus(adb.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) }), true;
    }
    const pkm = p.match(/^\/api\/auth\/2fa\/passkey\/(\d+)$/);
    if (pkm && m === 'DELETE') {
      const r = removePasskey(+pkm[1], user.id); if (!r) return send(res, 404, { error: 'Không tìm thấy thiết bị.' }), true;
      audit(user, 'passkey_remove', `Gỡ thiết bị đăng nhập "${r.label || r.id}"${r.closed ? ` (đóng ${r.closed} phiên)` : ''}`, req);
      return send(res, 200, { status: twofaStatus(adb.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) }), true;
    }
  }

  // ----- admin_key: mở khóa mật khẩu thiết bị cho phiên hiện tại -----
  if (p === '/api/auth/unlock' && m === 'POST') {
    const d = await readBody(req), ip = ipOf(req), lk = 'key:' + user.username.toLowerCase();
    const wait = lockedFor(lk, ip);
    if (wait) return send(res, 429, { error: waitMsg(wait).replace('Đăng nhập sai', 'Nhập sai admin_key'), retryAfter: wait }), true;
    if (isAdmin(user)) return send(res, 400, { error: 'Quản trị viên không cần admin_key.' }), true;
    const row = adb.prepare('SELECT admin_key_hash FROM users WHERE id = ?').get(user.id);
    if (!row.admin_key_hash) return send(res, 403, { code: 'NO_KEY', error: 'Tài khoản của bạn chưa được cấp admin_key hoặc key đã được dùng. Vui lòng liên hệ quản trị viên.' }), true;
    const a = Buffer.from(keyHash(d.key), 'hex'), b = Buffer.from(row.admin_key_hash, 'hex');
    if (!normKey(d.key) || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      note(lk, ip, 0, 'bad_key'); audit(user, 'key_fail', 'Nhập sai admin_key', req);
      return send(res, 400, { error: 'admin_key không đúng.' }), true;
    }
    const now = Date.now(), until = now + cfg.KEY_UNLOCK_MIN * 60e3;
    adb.prepare('DELETE FROM login_log WHERE ok = 0 AND username = ?').run(lk);
    adb.prepare('UPDATE sessions SET unlock_until = ? WHERE id = ?').run(until, user.sid);
    // key dùng MỘT lần: mở khóa xong là hết hiệu lực, lần sau quản trị viên cấp key mới
    adb.prepare('UPDATE users SET admin_key_used_at = ?, admin_key_hash = NULL WHERE id = ?').run(now, user.id);
    audit(user, 'key_unlock', `Mở khóa ${cfg.KEY_UNLOCK_MIN} phút (key dùng một lần, đã hết hiệu lực)`, req);
    return send(res, 200, { unlockMs: until - now }), true;
  }
  if (p === '/api/auth/lock' && m === 'POST') {
    adb.prepare('UPDATE sessions SET unlock_until = 0 WHERE id = ?').run(user.sid);
    return send(res, 200, { unlockMs: 0 }), true;
  }
  return send(res, 404, { error: 'Không có API này' }), true;
}

// ===== Khởi tạo & dọn dẹp =====
function ensureFirstAdmin() {
  if (adb.prepare('SELECT COUNT(*) AS c FROM users').get().c) return;
  // KHÔNG ghi mật khẩu ra nhật ký (Data/logs/server.log lưu lâu, ai mở máy cũng đọc được): tạo admin với mật khẩu ngẫu nhiên không ai biết,
  // người cài đặt lấy mật khẩu tạm bằng lệnh users.js passwd (chỉ in ra cửa sổ lệnh)
  const now = Date.now();
  hashPassword(crypto.randomBytes(24).toString('base64')).then(h => {
    adb.prepare("INSERT OR IGNORE INTO positions (name, at_so, sort_order, created_at) VALUES ('Quản trị hệ thống', 1, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM positions), ?)").run(now);
    adb.prepare("INSERT INTO users (username, full_name, position, password_hash, role, must_change_password, temp_password_at, created_at, updated_at) VALUES ('root', 'Quản trị hệ thống', 'Quản trị hệ thống', ?, 'root', 1, ?, ?, ?)").run(h, now, now, now);
    log('==========================================================');
    log(' Chưa có tài khoản nào → đã tạo tài khoản quản trị hệ thống "root".');
    log(' Lấy mật khẩu tạm: mở cửa sổ lệnh trong thư mục Server, chạy:  node users.js passwd root');
    log('==========================================================');
  });
}
function cleanup() {
  adb.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  adb.prepare('DELETE FROM login_pending WHERE expires_at < ?').run(Date.now());
  adb.prepare('DELETE FROM login_log WHERE at < ?').run(Date.now() - (cfg.LOGIN_LOCK_MAX_DAYS + 30) * 864e5); // giữ đủ lâu để tính khóa tăng dần
}
cleanup(); setInterval(cleanup, 36e5).unref();

module.exports = { branchOfOrg, isSoAdmin, tokensOf, tokenCertProblem, addToken, removeToken, tokenCheck, adb, ROLES, ADMINS, isRoot, isAdmin, adminScope, inScope, adminsOver, SYS_POSITION, DEPT_LEADS, normRole, homeNode, ancestorIdsOf, l1RootId, ancestorsOf, isDeptLead, isProvLead, isUnitLead, isDeptLeadRole, isStaff, sqlUnitLead, sqlDeptLead, sqlProvLead, sqlStaff, nearestLeaders, ipOf, MAX_LEVEL, relevel, canHaveChild, sessionUser, handle, canWrite, unlocked, KEY_REQUIRED, csrfOk, ensureFirstAdmin, hashPassword, genPassword, checkPolicy,
  genKey, keyHash, audit, ipOf, isHttps, lockedFor, lockState, tempExpired, tempHours, profileFields, updateUser, publicUser, sessionList, dutiesOf, setDuties, hasDuty, canSee, isLead, positionList, positionFits, deptTree, deptSubtree, deptParentId, deptLabel, taskSource,
  isDept, repairOrgIds, dropUnique, ancestorsOf, defaultOrg, orgOfDept, orgOfUser, nodeOf, visibleNodes, canEditNode, canAddUnder, orgTreeFor };
