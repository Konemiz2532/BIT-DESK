// server/auth.js — đăng nhập, phiên, đổi mật khẩu, phân quyền. Không cần thư viện ngoài (dùng crypto có sẵn của Node).
const crypto = require('crypto'), fs = require('fs'), path = require('path'), { promisify } = require('util');
const cfg = require('./config-server'), open = require('./opendb');
const scrypt = promisify(crypto.scrypt);
const log = (...a) => console.log(new Date().toLocaleString('vi-VN'), ...a);

fs.mkdirSync(path.dirname(cfg.ACCOUNTS_DB), { recursive: true });
const adb = open(cfg.ACCOUNTS_DB);
adb.exec('PRAGMA foreign_keys = ON');
adb.exec(fs.readFileSync(path.join(__dirname, 'accounts.sql'), 'utf8'));
// Nâng cấp CSDL tài khoản tạo bởi bản cũ: thêm cột hồ sơ, admin_key, mở khóa phiên
const colsOf = t => adb.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
for (const [t, c, def] of [['users', 'phone', "TEXT NOT NULL DEFAULT ''"], ['users', 'position', "TEXT NOT NULL DEFAULT ''"], ['users', 'department', "TEXT NOT NULL DEFAULT ''"],
  ['users', 'avatar', 'TEXT'], ['users', 'admin_key_hash', 'TEXT'], ['users', 'admin_key_at', 'INTEGER'], ['users', 'admin_key_by', 'TEXT'], ['users', 'admin_key_used_at', 'INTEGER'],
  ['sessions', 'unlock_until', 'INTEGER NOT NULL DEFAULT 0'], ['duties', 'department_id', 'INTEGER']])
  if (!colsOf(t).includes(c)) adb.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`);
// Thời điểm cấp mật khẩu tạm (hết hạn sau cfg.TEMP_PASSWORD_HOURS). Lần đầu thêm cột: mật khẩu tạm đang chờ tính từ lúc nâng cấp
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
// Cây tổ chức: parent_id (NULL = trực thuộc Sở), kind ('phong' | 'donvi'). Lần đầu thêm cột: tên bắt đầu bằng "Chi cục" / "Trung tâm" → đơn vị trực thuộc
if (!colsOf('departments').includes('kind')) {
  adb.exec("ALTER TABLE departments ADD COLUMN kind TEXT NOT NULL DEFAULT 'phong'");
  adb.exec("UPDATE departments SET kind = 'donvi' WHERE lower(trim(name)) LIKE 'chi cục%' OR lower(trim(name)) LIKE 'trung tâm%'");
}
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
// Lần đầu thêm cột: phòng thuộc Sở tên cfg.DEPARTMENT_SEED (Phòng Chuyển đổi số) → sheet, phòng / đơn vị thuộc Sở khác → web
if (!colsOf('departments').includes('task_source')) {
  adb.exec('ALTER TABLE departments ADD COLUMN task_source TEXT');
  adb.exec("UPDATE departments SET task_source = 'web' WHERE parent_id IS NULL");
  adb.prepare("UPDATE departments SET task_source = 'sheet' WHERE parent_id IS NULL AND lower(trim(name)) = lower(trim(?))").run(cfg.DEPARTMENT_SEED);
}
// Lần đầu thêm cột: tài khoản nào ghi "Phòng / đơn vị công tác" trùng tên một phòng thì gán luôn (chỉ ghi vào cột mới).
if (!colsOf('users').includes('department_id')) {
  adb.exec('ALTER TABLE users ADD COLUMN department_id INTEGER');
  adb.exec("UPDATE users SET department_id = (SELECT d.id FROM departments d WHERE lower(trim(d.name)) = lower(trim(users.department))) WHERE trim(department) <> ''");
}

// Chức vụ: bản 8.16.0–8.16.2 gọi cột cấp Sở là is_leader → đổi tên, giữ nguyên giá trị
if (colsOf('positions').includes('is_leader')) adb.exec('ALTER TABLE positions RENAME COLUMN is_leader TO at_so');
// Lần đầu (bảng trống) nạp theo cfg.POSITION_SEED, chức vụ đang ghi ở tài khoản mà chưa có trong danh sách thì thêm vào cuối
if (!adb.prepare('SELECT COUNT(*) AS c FROM positions').get().c) {
  const ins = adb.prepare('INSERT OR IGNORE INTO positions (name, at_so, sort_order, created_at) VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM positions), ?)');
  (cfg.POSITION_SEED || []).forEach(([n, so]) => ins.run(n, so ? 1 : 0, Date.now()));
  adb.prepare("SELECT DISTINCT trim(position) AS n FROM users WHERE trim(position) <> ''").all().forEach(r => ins.run(r.n, 0, Date.now()));
}
/** Danh sách chức vụ theo thứ tự: [{ id, name, at_so, sort_order, department_ids: [] }]. Không cấp Sở và không phòng nào = dùng chung mọi nơi */
function positionList() {
  const links = adb.prepare('SELECT position_id, department_id FROM position_departments').all();
  return adb.prepare('SELECT * FROM positions ORDER BY sort_order, id').all()
    .map(x => ({ ...x, department_ids: links.filter(l => l.position_id === x.id).map(l => l.department_id) }));
}
/** Chức vụ có dùng được cho phòng depId (null = không thuộc phòng = cấp Sở) không. Không tìm thấy chức vụ → true (profileFields đã kiểm tra tên) */
function positionFits(name, depId) {
  const p = name && adb.prepare('SELECT id, at_so FROM positions WHERE name = ?').get(name);
  if (!p) return true;
  const deps = adb.prepare('SELECT department_id FROM position_departments WHERE position_id = ?').all(p.id).map(r => r.department_id);
  if (!deps.length && !p.at_so) return true; // dùng chung
  return depId == null ? !!p.at_so : deps.includes(depId);
}

// Quyền: quản trị viên, lãnh đạo Sở (unit_lead), lãnh đạo phòng / đơn vị (dept_lead), lãnh đạo phòng sự nghiệp (sub_lead: phòng của đơn vị trực thuộc),
// chuyên viên. Ngoài admin, mọi quyền đều được sửa (không quản trị); khác nhau ở phạm vi xem
const ROLES = ['admin', 'specialist', 'dept_lead', 'unit_lead', 'sub_lead'];
const DEPT_LEADS = ['dept_lead', 'sub_lead']; // lãnh đạo cấp phòng: xem nhiệm vụ / lĩnh vực của phòng mình (dept_lead ở đơn vị trực thuộc: cả phòng con)
const isDeptLead = u => !!u && DEPT_LEADS.includes(u.role);
// Ràng buộc CHECK của cột role thiếu quyền nào trong ROLES (CSDL cũ: editor / viewer; bản trước 8.18: chưa có sub_lead) → dựng lại bảng users,
// quyền không còn dùng → chuyên viên. Giữ nguyên id, không mất phiên đăng nhập (tắt khóa ngoại trong lúc dựng)
{
  const sql = adb.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").get().sql;
  if (ROLES.some(r => !sql.includes(`'${r}'`))) {
    const cols = colsOf('users'), inList = ROLES.map(r => `'${r}'`).join(', ');
    const newSql = sql.replace(/^CREATE TABLE\s+"?users"?/i, 'CREATE TABLE users_new')
      .replace(/DEFAULT\s+'\w+'\s+CHECK\s*\(\s*role\s+IN\s*\([^)]*\)\s*\)/i, `DEFAULT 'specialist' CHECK (role IN (${inList}))`);
    if (newSql === sql || ROLES.some(r => !newSql.includes(`'${r}'`))) throw new Error('Không nâng cấp được bảng users (cấu trúc lạ)');
    adb.exec('PRAGMA foreign_keys = OFF');
    adb.exec('BEGIN');
    try {
      adb.exec(newSql);
      adb.exec(`INSERT INTO users_new (${cols.join(', ')}) SELECT ${cols.map(c => c === 'role' ? `CASE WHEN role IN (${inList}) THEN role ELSE 'specialist' END` : c).join(', ')} FROM users`);
      adb.exec('DROP TABLE users');
      adb.exec('ALTER TABLE users_new RENAME TO users');
      adb.exec('COMMIT');
    } catch (e) { adb.exec('ROLLBACK'); throw e; } finally { adb.exec('PRAGMA foreign_keys = ON'); }
    log(`Đã nâng cấp danh sách quyền tài khoản: ${ROLES.join(', ')}`);
  }
}
const COOKIE = 'qlcv_sid';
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
  if (COMMON.some(w => plain.includes(w))) return 'Mật khẩu quá dễ đoán: không dùng các từ phổ biến như password, admin, matkhau, qwerty…';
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
const getCookie = req => {
  for (const part of String(req.headers.cookie || '').split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim(); }
  return '';
};
function setCookie(req, res, value, maxAgeSec) {
  const c = `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax` + (maxAgeSec != null ? `; Max-Age=${maxAgeSec}` : '') + (isHttps(req) ? '; Secure' : '');
  res.setHeader('Set-Cookie', c);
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
/** Thời điểm hết phiên. hard = mốc tối đa; extended = đã được gia hạn (có thao tác trong khoảng gia hạn cuối) */
function sessionEnd(created, lastSeen) {
  const hard = created + MAX_MS, extended = lastSeen >= hard - GRACE_MS;
  return { end: Math.min(lastSeen + IDLE_MS, extended ? hard + GRACE_MS : hard), hard, extended };
}
/** Yêu cầu do người dùng thao tác: mở trang / tải tệp của trang, hoặc API có header X-Activity (web gửi khi vừa bấm, gõ, cuộn).
 *  Tự làm mới dữ liệu định kỳ không có header này → không gia hạn phiên */
const isActive = req => !String(req.url || '').startsWith('/api/') || req.headers['x-activity'] === '1';
/** remember ("Ghi nhớ đăng nhập"): đóng trình duyệt mở lại vẫn còn đăng nhập; giới hạn phiên ở trên vẫn áp dụng */
function createSession(user, req, res, remember) {
  const token = crypto.randomBytes(32).toString('base64url'), now = Date.now();
  adb.prepare('INSERT INTO sessions (token_hash, user_id, created_at, last_seen, expires_at, remember, ip, user_agent) VALUES (?,?,?,?,?,?,?,?)')
    .run(sha(token), user.id, now, now, sessionEnd(now, now).end, remember ? 1 : 0, ipOf(req), String(req.headers['user-agent'] || '').slice(0, 200));
  setCookie(req, res, token, remember ? Math.ceil((MAX_MS + GRACE_MS) / 1000) : null); // không ghi nhớ: cookie phiên, đóng trình duyệt là mất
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
/** Mọi phòng / đơn vị theo thứ tự cây (cha rồi tới các con), kèm depth (0 = trực thuộc Sở, 1 = phòng của đơn vị), label (tên kèm đơn vị cha)
 *  và tasks_from (nguồn nhiệm vụ thực tế: 'sheet' | 'web' — phòng con không đặt riêng thì theo đơn vị) */
function deptTree() {
  const all = adb.prepare('SELECT * FROM departments ORDER BY sort_order, id').all(), ids = new Set(all.map(d => d.id)), out = [];
  const walk = (pid, depth, parent) => all.filter(d => (ids.has(d.parent_id) ? d.parent_id : null) === pid).forEach(d => {
    out.push({ ...d, depth, label: parent ? `${d.name} – ${parent.short_name || parent.name}` : d.name, tasks_from: d.task_source || (parent && parent.task_source) || 'web' });
    if (depth < 1) walk(d.id, depth + 1, d);
  });
  walk(null, 0, null);
  return out;
}
/** id phòng / đơn vị và các phòng con (lãnh đạo đơn vị xem được cả phòng con). Cây chỉ 2 cấp */
const deptSubtree = id => id ? [id, ...adb.prepare('SELECT id FROM departments WHERE parent_id = ?').all(id).map(r => r.id)] : [];
const deptParentId = id => id ? (adb.prepare('SELECT parent_id FROM departments WHERE id = ?').get(id) || {}).parent_id || null : null;
/** Nguồn nhiệm vụ của một phòng: 'sheet' | 'web'. Không thuộc phòng (cấp Sở) → web */
const taskSource = id => id ? (deptTree().find(d => d.id === id) || {}).tasks_from || 'web' : 'web';
const deptLabel = id => id ? (deptTree().find(d => d.id === id) || {}).label || '' : '';
const deptShort = id => id ? (adb.prepare('SELECT short_name FROM departments WHERE id = ?').get(id) || {}).short_name || '' : '';
const publicUser = u => ({ id: u.id, username: u.username, duties: dutiesOf(u.id), departmentId: u.department_id || null, departmentName: deptLabel(u.department_id), departmentShort: deptShort(u.department_id), email: u.email || '', fullName: u.full_name || u.username, role: u.role, mustChange: !!u.must_change_password,
  phone: u.phone || '', position: u.position || '', department: u.department || '', avatar: u.avatar || '', hasKey: !!u.admin_key_hash,
  keyAt: u.admin_key_at || null, keyUsedAt: u.admin_key_used_at || null, lastLoginAt: u.last_login_at || null, createdAt: u.created_at,
  passwordChangedAt: u.password_changed_at || null });

/** Lĩnh vực chỉ được XEM (ngoài lĩnh vực phụ trách): lãnh đạo phòng → mọi lĩnh vực thuộc phòng mình (phòng là đơn vị trực thuộc: cả các phòng con); lãnh đạo đơn vị → mọi lĩnh vực;
 *  quyền xem tạm thời đã được duyệt và còn hạn (bảng duty_requests). [{ id, code, name, via: 'lead' | 'grant', until }] */
function viewDutiesOf(row, own) {
  if (row.role === 'admin') return [];
  const mine = new Set(own.map(d => d.id)), out = new Map();
  const lead = row.role === 'unit_lead' ? adb.prepare('SELECT id, code, name FROM duties ORDER BY code').all()
    : DEPT_LEADS.includes(row.role) && row.department_id ? (sub => adb.prepare(`SELECT id, code, name FROM duties WHERE department_id IN (${sub.map(() => '?').join(',')}) ORDER BY code`).all(...sub))(deptSubtree(row.department_id)) : [];
  lead.forEach(d => out.set(d.id, { ...d, via: 'lead', until: null }));
  for (const d of adb.prepare(`SELECT d.id, d.code, d.name, MAX(r.expires_at) AS until FROM duty_requests r JOIN duties d ON d.id = r.duty_id
    WHERE r.user_id = ? AND r.status = 'approved' AND r.expires_at > ? GROUP BY d.id ORDER BY d.code`).all(row.id, Date.now()))
    if (!out.has(d.id)) out.set(d.id, { ...d, via: 'grant' });
  return [...out.values()].filter(d => !mine.has(d.id));
}

/** Người dùng của yêu cầu hiện tại (hoặc null nếu chưa đăng nhập / phiên hết hạn / tài khoản bị khóa). Tự gia hạn phiên khi đang dùng. */
function sessionUser(req, res) {
  const t = getCookie(req); if (!t) return null;
  const row = adb.prepare(`SELECT s.id AS sid, s.created_at AS s_created, s.last_seen, s.expires_at, s.unlock_until, u.* FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND u.active = 1`).get(sha(t));
  if (!row) return null;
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
  return { ...pu, viewDuties: viewDutiesOf(row, pu.duties), unlockMs, sid: row.sid, session };
}
const canWrite = u => !!u && ROLES.includes(u.role);   // hiện mọi quyền đều được sửa; chỉ admin có trang Quản trị
const hasDuty = (u, code) => !!u && (u.role === 'admin' || u.duties.some(d => d.code.toLowerCase() === String(code).toLowerCase())); // dùng sau để ẩn/hiện chức năng
/** Được xem lĩnh vực: phụ trách (hasDuty) hoặc chỉ xem (lãnh đạo, quyền xem tạm thời — u.viewDuties). Sửa vẫn phải phụ trách */
const canSee = (u, code) => hasDuty(u, code) || (!!u && (u.viewDuties || []).some(d => d.code.toLowerCase() === String(code).toLowerCase()));
const isLead = u => !!u && (isDeptLead(u) || u.role === 'unit_lead');
const unlocked = u => !!u && u.unlockMs > 0;
const KEY_REQUIRED = { error: 'Cần nhập admin_key để xem/sửa mật khẩu thiết bị, xuất biên bản hoặc import.', code: 'KEY_REQUIRED' };
/** Ghi nhật ký hoạt động (trang Quản trị → Nhật ký hoạt động) */
function audit(user, action, detail, req) {
  adb.prepare('INSERT INTO audit_log (at, user_id, username, action, detail, ip) VALUES (?,?,?,?,?,?)')
    .run(Date.now(), user ? user.id : null, user ? user.username : null, action, detail == null ? null : String(detail).slice(0, 500), req ? ipOf(req) : null);
}
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const txt = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
/** Kiểm tra & chuẩn hóa các trường hồ sơ (dùng chung cho trang Thông tin tài khoản và trang Quản trị). Trả về { set } hoặc { error } */
function profileFields(d, selfId) {
  const set = {};
  if ('fullName' in d) { set.full_name = txt(d.fullName, 100); if (!set.full_name) return { error: 'Họ và tên không được để trống' }; }
  if ('email' in d) {
    const e = txt(d.email, 120).toLowerCase();
    if (e && !EMAIL_RE.test(e)) return { error: 'Email không hợp lệ' };
    if (e && adb.prepare('SELECT 1 FROM users WHERE (email = ? OR username = ?) AND id <> ?').get(e, e, selfId || 0)) return { error: 'Email đã được tài khoản khác sử dụng' };
    set.email = e || null;
  }
  if ('phone' in d) { set.phone = txt(d.phone, 30); if (set.phone && !/^[0-9+()\s.-]{6,30}$/.test(set.phone)) return { error: 'Số điện thoại không hợp lệ' }; }
  if ('position' in d) {
    const v = txt(d.position, 100), std = v && (adb.prepare('SELECT name FROM positions WHERE name = ?').get(v) || {}).name;
    const cur = selfId ? (adb.prepare('SELECT position FROM users WHERE id = ?').get(selfId) || {}).position : '';
    if (v && !std && v !== cur) return { error: 'Chức vụ không hợp lệ, hãy chọn trong danh sách' };
    set.position = std || v;
  }
  if ('department' in d) set.department = txt(d.department, 150);
  return { set };
}
const updateUser = (id, set) => {
  const ks = Object.keys(set); if (!ks.length) return;
  adb.prepare(`UPDATE users SET ${ks.map(k => `${k} = @${k}`).join(', ')}, updated_at = @_t WHERE id = @_id`).run({ ...set, _t: Date.now(), _id: id });
};
const sessionList = where => adb.prepare(`SELECT s.id, s.user_id, u.username, u.full_name, s.created_at, s.last_seen, s.expires_at, s.remember, s.ip, s.user_agent, s.unlock_until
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
  try { const chat = require('./chat'); adb.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all().forEach(a => chat.notify(a.id, text)); }
  catch (e) { log('Không gửi được thông báo khóa tài khoản:', e.message); }
}
/** Mật khẩu tạm đã quá TEMP_PASSWORD_HOURS giờ chưa (chỉ với tài khoản đang phải đổi mật khẩu) */
const tempExpired = u => !!u.must_change_password && !!u.temp_password_at && Date.now() - u.temp_password_at > cfg.TEMP_PASSWORD_HOURS * 3600e3;
const TEMP_MSG = () => `Mật khẩu tạm đã hết hạn (chỉ dùng được trong ${cfg.TEMP_PASSWORD_HOURS} giờ kể từ khi cấp). Vui lòng liên hệ quản trị viên để được cấp lại.`;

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
    if (tempExpired(u)) { note(key, ip, 2, 'temp_expired'); return send(res, 403, { code: 'TEMP_EXPIRED', error: TEMP_MSG() }), true; }
    const old = getCookie(req); if (old) adb.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(old)); // phiên mới cho mỗi lần đăng nhập
    note(key, ip, 1, 'login'); // lần đúng → lockState đếm lại từ đầu (giữ các lần sai trong nhật ký cho quản trị xem)
    adb.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), u.id);
    createSession(u, req, res, !!d.remember);
    log(`Đăng nhập: ${u.username} (${u.role}) từ ${ip}`);
    return send(res, 200, { user: publicUser(u), mustChange: !!u.must_change_password }), true;
  }

  if (p === '/api/auth/logout' && m === 'POST') {
    const t = getCookie(req); if (t) adb.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(t));
    setCookie(req, res, '', 0);
    return send(res, 200, { ok: true }), true;
  }

  const user = sessionUser(req, res);
  if (p === '/api/auth/ping' && m === 'POST') return user ? send(res, 200, { session: user.session }) : send(res, 401, { error: 'Phiên đăng nhập đã hết hạn' }), true; // web báo đang thao tác / hỏi giờ hết phiên
  if (p === '/api/auth/me' && m === 'GET') return user ? send(res, 200, { user: (({ sid, ...u }) => u)(user) }) : send(res, 401, { error: 'Chưa đăng nhập' }), true;
  if (!user) return send(res, 401, { error: 'Chưa đăng nhập', code: 'UNAUTHENTICATED' }), true;

  if (p === '/api/auth/password' && m === 'POST') {
    const d = await readBody(req), cur = String(d.current || ''), next = String(d.next || ''), ip = ipOf(req), key = user.username.toLowerCase();
    const wait = lockedFor(key, ip);
    if (wait) return send(res, 429, { error: waitMsg(wait), retryAfter: wait }), true;
    const row = adb.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    if (!await verifyPassword(cur, row.password_hash)) { note(key, ip, 0, 'pwchange'); lockAlert(row, ip); return send(res, 400, { error: 'Mật khẩu hiện tại không đúng.' }), true; }
    if (tempExpired(row)) return send(res, 403, { code: 'TEMP_EXPIRED', error: TEMP_MSG() }), true;
    const bad = checkPolicy(next, user.username) || (next === cur ? 'Mật khẩu mới phải khác mật khẩu hiện tại' : null);
    if (bad) return send(res, 400, { error: bad }), true;
    const now = Date.now();
    adb.prepare('UPDATE users SET password_hash = ?, must_change_password = 0, temp_password_at = NULL, password_changed_at = ?, updated_at = ? WHERE id = ?').run(await hashPassword(next), now, now, user.id);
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
    if (user.role !== 'admin') { delete d.fullName; delete d.position; } // chức vụ quyết định thứ tự trong danh sách tài khoản: cũng chỉ quản trị viên đổi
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
  if (p === '/api/auth/sessions' && m === 'GET') {
    return send(res, 200, sessionList('s.user_id = ?').all(Date.now(), user.id).map(s => ({ ...s, current: s.id === user.sid }))), true;
  }
  const sm = p.match(/^\/api\/auth\/sessions\/(\d+|others)$/);
  if (sm && m === 'DELETE') {
    if (sm[1] === 'others') adb.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(user.id, user.sid);
    else adb.prepare('DELETE FROM sessions WHERE user_id = ? AND id = ? AND id <> ?').run(user.id, +sm[1], user.sid);
    return send(res, 200, { ok: true }), true;
  }

  // ----- admin_key: mở khóa mật khẩu thiết bị cho phiên hiện tại -----
  if (p === '/api/auth/unlock' && m === 'POST') {
    const d = await readBody(req), ip = ipOf(req), lk = 'key:' + user.username.toLowerCase();
    const wait = lockedFor(lk, ip);
    if (wait) return send(res, 429, { error: waitMsg(wait).replace('Đăng nhập sai', 'Nhập sai admin_key'), retryAfter: wait }), true;
    if (user.role === 'admin') return send(res, 400, { error: 'Quản trị viên không cần admin_key.' }), true;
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
    adb.prepare("INSERT INTO users (username, full_name, password_hash, role, must_change_password, temp_password_at, created_at, updated_at) VALUES ('admin', 'Quản trị viên', ?, 'admin', 1, ?, ?, ?)").run(h, now, now, now);
    log('==========================================================');
    log(' Chưa có tài khoản nào → đã tạo tài khoản quản trị "admin".');
    log(' Lấy mật khẩu tạm: mở cửa sổ lệnh trong thư mục Server, chạy:  node users.js passwd admin');
    log('==========================================================');
  });
}
function cleanup() {
  adb.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  adb.prepare('DELETE FROM login_log WHERE at < ?').run(Date.now() - (cfg.LOGIN_LOCK_MAX_DAYS + 30) * 864e5); // giữ đủ lâu để tính khóa tăng dần
}
cleanup(); setInterval(cleanup, 36e5).unref();

module.exports = { adb, ROLES, DEPT_LEADS, isDeptLead, sessionUser, handle, canWrite, unlocked, KEY_REQUIRED, csrfOk, ensureFirstAdmin, hashPassword, genPassword, checkPolicy,
  genKey, keyHash, audit, ipOf, isHttps, lockedFor, lockState, tempExpired, profileFields, updateUser, publicUser, sessionList, dutiesOf, setDuties, hasDuty, canSee, isLead, positionList, positionFits, deptTree, deptSubtree, deptParentId, deptLabel, taskSource };
