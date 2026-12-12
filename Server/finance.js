// server/finance.js — Quản lý chi tiêu cá nhân (chức năng cá nhân hóa, Lần 92). API /api/fin/*, CSDL riêng Data/finance.db (biến môi trường FIN_DB).
// RIÊNG TƯ TUYỆT ĐỐI: mọi truy vấn dữ liệu đều lọc theo user_id của PHIÊN ĐĂNG NHẬP — không có nhánh nào cho root / quản trị viên / lãnh đạo xem dữ liệu người khác,
// không có API nào nhận user_id của người khác để đọc dữ liệu. Root chỉ thấy danh sách AI đang dùng (tên, phòng, trạng thái) để duyệt / cấp / thu hồi quyền.
// Nhật ký thao tác chỉ ghi việc xin / duyệt / tắt quyền, xóa dữ liệu — KHÔNG ghi số tiền, ghi chú, tên tài khoản / mục.
// Quyền dùng (fin_access.status): pending (chờ root duyệt) | active | rejected (xin lại sau REJECT_WAIT) | off (người dùng tự tắt) | revoked (root thu hồi).
// Root luôn dùng được (không cần xin). Tắt / bị thu hồi: dữ liệu GIỮ NGUYÊN, người dùng nhận tin kèm đường tới nút "Xóa dữ liệu của tôi"; bật lại thấy dữ liệu cũ.
const path = require('path');
const cfg = require('./config-server'), auth = require('./auth'), open = require('./opendb'), { adb } = auth, { writeXlsx } = require('./xlsx-write');

const FILE = process.env.FIN_DB || path.join(cfg.DATA_DIR, 'finance.db');
const fdb = open(FILE, 'snapshot-finance.sql');
fdb.exec(`
CREATE TABLE IF NOT EXISTS fin_access (
  user_id     INTEGER PRIMARY KEY,
  status      TEXT NOT NULL CHECK (status IN ('pending', 'active', 'rejected', 'off', 'revoked')),
  requested_at INTEGER, decided_at INTEGER, decided_by INTEGER, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fin_profile (user_id INTEGER PRIMARY KEY, seeded_at INTEGER);
CREATE TABLE IF NOT EXISTS fin_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, last4 TEXT NOT NULL DEFAULT '', color TEXT NOT NULL,
  opening INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS fin_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, account_id INTEGER NOT NULL, name TEXT NOT NULL, icon TEXT NOT NULL, color TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS fin_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, icon TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0
);
-- kind: out = chi (account_id, category_id) | in = thu (account_id, source_id) | move = chuyển (account_id → to_account_id) | adjust = điều chỉnh số dư (amount có dấu)
CREATE TABLE IF NOT EXISTS fin_tx (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('out', 'in', 'move', 'adjust')),
  amount INTEGER NOT NULL, day TEXT NOT NULL, account_id INTEGER NOT NULL, to_account_id INTEGER, category_id INTEGER, source_id INTEGER,
  note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  quantity REAL NOT NULL DEFAULT 1, place TEXT NOT NULL DEFAULT ''   -- Lần 106: số lượng (đơn giá = amount / quantity, chỉ khoản chi) + nơi mua
);
CREATE INDEX IF NOT EXISTS fin_tx_user_day ON fin_tx (user_id, day);
-- Lần 97: mục chi dùng chung cho mọi tài khoản của người dùng (cùng tên = cùng mục); bảng này ghi mục hiện ở những tài khoản nào. fin_categories.account_id bỏ, luôn 0
CREATE TABLE IF NOT EXISTS fin_cat_accounts (category_id INTEGER NOT NULL, account_id INTEGER NOT NULL, PRIMARY KEY (category_id, account_id));
CREATE INDEX IF NOT EXISTS fin_acc_user ON fin_accounts (user_id);
-- Lần 122: hóa đơn = phần đầu (nơi mua, ngày, giờ); các món là những dòng fin_tx có invoice_id trỏ về đây (vẫn là giao dịch chi bình thường). Tài khoản / mục chi / tổng tiền lấy từ chính các giao dịch
CREATE TABLE IF NOT EXISTS fin_invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, place TEXT NOT NULL DEFAULT '', day TEXT NOT NULL, tm TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS fin_inv_user_day ON fin_invoices (user_id, day);
-- Lần 222: ngân sách theo mục chi (month '' = mọi tháng; 'YYYY-MM' = riêng tháng đó, đè lên mức chung) + khoản chi định kỳ do người dùng tự thêm (mode: confirm = nhắc rồi xác nhận | auto = tự ghi giao dịch khi đến hạn)
CREATE TABLE IF NOT EXISTS fin_budgets (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, category_id INTEGER NOT NULL, month TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL, UNIQUE (user_id, category_id, month));
CREATE TABLE IF NOT EXISTS fin_recurring (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, amount INTEGER NOT NULL, account_id INTEGER NOT NULL, category_id INTEGER, place TEXT NOT NULL DEFAULT '',
  freq TEXT NOT NULL CHECK (freq IN ('week', 'month', 'year')), start_day TEXT NOT NULL, end_day TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT 'confirm', active INTEGER NOT NULL DEFAULT 1,
  last_done TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS fin_rec_user ON fin_recurring (user_id);
-- Lần 223: tiết kiệm TRONG CÙNG tài khoản. Số dư tài khoản không đổi; phần tiết kiệm = tổng fin_save của tài khoản (amount có dấu: + gửi vào, − rút về), phần chi tiêu = số dư − tiết kiệm. Mục tiêu tiết kiệm (fin_goals) là tùy chọn, mỗi lần gửi / rút có thể gắn một mục tiêu
CREATE TABLE IF NOT EXISTS fin_goals (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, target INTEGER NOT NULL, deadline TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS fin_save (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, account_id INTEGER NOT NULL, goal_id INTEGER, amount INTEGER NOT NULL, day TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS fin_save_user ON fin_save (user_id, account_id);
-- Lần 224: khoản vay CẢ HAI CHIỀU (dir: owe = tôi đi vay / tôi nợ | owed = tôi cho vay / người khác nợ tôi). Tiền vay / trả gốc ghi vào tài khoản (nếu người dùng chọn) bằng giao dịch kind 'adjust' (đổi số dư, KHÔNG tính vào thu / chi); tx_id trỏ về giao dịch đó
CREATE TABLE IF NOT EXISTS fin_loans (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, dir TEXT NOT NULL CHECK (dir IN ('owe', 'owed')), person TEXT NOT NULL, principal INTEGER NOT NULL, day TEXT NOT NULL, due TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', tx_id INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS fin_loan_pay (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, loan_id INTEGER NOT NULL, amount INTEGER NOT NULL, day TEXT NOT NULL, tx_id INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS fin_loan_user ON fin_loans (user_id);
-- Lần 389: Mốc chi tiêu tháng (month '' = mọi tháng; 'YYYY-MM' = riêng tháng đó, đè lên mức chung — cùng kiểu fin_budgets)
CREATE TABLE IF NOT EXISTS fin_cap (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, month TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL, UNIQUE (user_id, month));
`);

/** Chuẩn hóa tên để so trùng: bỏ khoảng trắng thừa, không phân biệt hoa / thường ("Ăn đêm" = "ăn  đêm") */
// Lần 106: CSDL cũ chưa có cột số lượng / nơi mua → thêm (không mất dữ liệu; giao dịch cũ = số lượng 1, không nơi mua)
// Lần 220: loại tài khoản — 'bank' (thẻ / ngân hàng, tối đa 3) hoặc 'cash' (ví tiền mặt, tối đa 1, không tính vào 3); tài khoản cũ = bank
{ const ac = fdb.prepare('PRAGMA table_info(fin_accounts)').all().map(c => c.name);
  if (!ac.includes('kind')) fdb.exec("ALTER TABLE fin_accounts ADD COLUMN kind TEXT NOT NULL DEFAULT 'bank'"); }
{ const cols = fdb.prepare('PRAGMA table_info(fin_tx)').all().map(c => c.name);
  if (!cols.includes('quantity')) fdb.exec('ALTER TABLE fin_tx ADD COLUMN quantity REAL NOT NULL DEFAULT 1');
  if (!cols.includes('place')) fdb.exec("ALTER TABLE fin_tx ADD COLUMN place TEXT NOT NULL DEFAULT ''");
  // Lần 107: giờ giao dịch "HH:MM" (rỗng = giao dịch cũ chưa có giờ)
  if (!cols.includes('tm')) fdb.exec("ALTER TABLE fin_tx ADD COLUMN tm TEXT NOT NULL DEFAULT ''");
  // Lần 122: giao dịch thuộc hóa đơn nào (NULL = giao dịch lẻ; giao dịch cũ tách từ hóa đơn trước Lần 122 không có thông tin này nên vẫn là giao dịch lẻ)
  if (!cols.includes('invoice_id')) fdb.exec('ALTER TABLE fin_tx ADD COLUMN invoice_id INTEGER');
  fdb.exec('CREATE INDEX IF NOT EXISTS fin_tx_inv ON fin_tx (invoice_id)');
  // Lần 389: khoản chi LỚN (không tính vào mốc chi tiêu tháng, trừ vào tiết kiệm)
  if (!cols.includes('big')) fdb.exec('ALTER TABLE fin_tx ADD COLUMN big INTEGER NOT NULL DEFAULT 0');
  // Lần 429: nhãn của khoản chi lớn — 0 = "Khoản lớn", 1 = "Chi đột xuất" (chức năng như nhau, chỉ khác tên để người dùng phân biệt)
  if (!cols.includes('big_kind')) fdb.exec('ALTER TABLE fin_tx ADD COLUMN big_kind INTEGER NOT NULL DEFAULT 0'); }
{ const sc = fdb.prepare('PRAGMA table_info(fin_save)').all().map(c => c.name);   // Lần 389: dòng rút tiết kiệm do khoản chi lớn tạo ra trỏ về khoản chi đó
  if (!sc.includes('tx_id')) fdb.exec('ALTER TABLE fin_save ADD COLUMN tx_id INTEGER'); }
// Lần 395: khoản định kỳ chia 2 loại — kind 'bill' (chi tiêu định kỳ) | 'sub' (subscription: hằng tháng / hằng năm, mục chi "Subscription", trừ ở ĐÚNG MỘT tài khoản ngân hàng gắn với mục đó).
// Mục chi đặc biệt: fin_categories.special = 'sub' (mỗi người tối đa một). Lần đầu: mục tên "Subscription" có sẵn → đánh dấu, chỉ giữ 1 liên kết ngân hàng, khoản định kỳ thuộc mục đó → kind 'sub'.
{ const rc = fdb.prepare('PRAGMA table_info(fin_recurring)').all().map(c => c.name), cc = fdb.prepare('PRAGMA table_info(fin_categories)').all().map(c => c.name);
  if (!rc.includes('kind')) fdb.exec("ALTER TABLE fin_recurring ADD COLUMN kind TEXT NOT NULL DEFAULT 'bill'");
  if (!rc.includes('big')) fdb.exec('ALTER TABLE fin_recurring ADD COLUMN big INTEGER NOT NULL DEFAULT 0');   // Lần 420: kỳ nào ghi ra cũng là khoản lớn
  if (!rc.includes('goal_id')) fdb.exec('ALTER TABLE fin_recurring ADD COLUMN goal_id INTEGER');
  if (!cc.includes('special')) {
    fdb.exec("ALTER TABLE fin_categories ADD COLUMN special TEXT NOT NULL DEFAULT ''");
    fdb.exec('BEGIN');
    try {
      const seen = new Set();
      for (const c of fdb.prepare('SELECT id, user_id, name FROM fin_categories ORDER BY id').all()) {
        if (seen.has(c.user_id) || String(c.name).normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase() !== 'subscription') continue;
        seen.add(c.user_id);
        fdb.prepare("UPDATE fin_categories SET special = 'sub' WHERE id = ?").run(c.id);
        const banks = fdb.prepare("SELECT a.id FROM fin_cat_accounts l JOIN fin_accounts a ON a.id = l.account_id WHERE l.category_id = ? AND a.kind = 'bank' ORDER BY a.id").all(c.id).map(r => r.id);
        const used = (fdb.prepare("SELECT account_id FROM fin_recurring WHERE category_id = ? AND freq IN ('month', 'year') ORDER BY id").get(c.id) || {}).account_id;
        const keep = banks.includes(used) ? used : banks[0];
        if (keep) {
          fdb.prepare('DELETE FROM fin_cat_accounts WHERE category_id = ? AND account_id <> ?').run(c.id, keep);
          fdb.prepare("UPDATE fin_recurring SET kind = 'sub', account_id = ? WHERE category_id = ? AND freq IN ('month', 'year')").run(keep, c.id);
        }
      }
      fdb.exec('COMMIT');
    } catch (e) { fdb.exec('ROLLBACK'); throw e; }
  } }
const subCat = uid => fdb.prepare("SELECT * FROM fin_categories WHERE user_id = ? AND special = 'sub'").get(uid) || null;
const subBanks = catId => fdb.prepare("SELECT a.id FROM fin_cat_accounts l JOIN fin_accounts a ON a.id = l.account_id WHERE l.category_id = ? AND a.kind = 'bank' ORDER BY a.id").all(catId).map(r => r.id);
/** Bỏ những hóa đơn không còn giao dịch nào (sau khi xóa giao dịch / tài khoản) */
const pruneInvoices = uid => fdb.prepare('DELETE FROM fin_invoices WHERE user_id = ? AND NOT EXISTS (SELECT 1 FROM fin_tx WHERE invoice_id = fin_invoices.id)').run(uid);
const nameKey = s => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('vi');
/** Gộp mục / nguồn `from` vào `into` (cùng người dùng): chuyển giao dịch, hợp danh sách tài khoản, xóa `from` */
function mergeInto(table, uid, from, into) {
  if (from === into) return;
  if (table === 'fin_categories') {
    fdb.prepare('UPDATE fin_tx SET category_id = ? WHERE user_id = ? AND category_id = ?').run(into, uid, from);
    fdb.prepare('INSERT OR IGNORE INTO fin_cat_accounts (category_id, account_id) SELECT ?, account_id FROM fin_cat_accounts WHERE category_id = ?').run(into, from);
    fdb.prepare('DELETE FROM fin_cat_accounts WHERE category_id = ?').run(from);
    fdb.prepare('DELETE FROM fin_budgets WHERE user_id = ? AND category_id = ?').run(uid, from);   // ngân sách của mục bị gộp bỏ đi, giữ ngân sách của mục đích
    fdb.prepare('UPDATE fin_recurring SET category_id = ? WHERE user_id = ? AND category_id = ?').run(into, uid, from);
  } else fdb.prepare('UPDATE fin_tx SET source_id = ? WHERE user_id = ? AND source_id = ?').run(into, uid, from);
  fdb.prepare(`DELETE FROM ${table} WHERE id = ? AND user_id = ?`).run(from, uid);
}
// Chuyển dữ liệu cũ (Lần 92–96: mục chi riêng từng tài khoản) → mục dùng chung: ghi liên kết tài khoản, gộp các mục trùng tên của cùng người dùng
{
  const old = fdb.prepare('SELECT id, user_id, account_id, name FROM fin_categories WHERE account_id <> 0 ORDER BY id').all();
  if (old.length) {
    fdb.exec('BEGIN');
    try {
      const keep = new Map();
      for (const c of old) {
        fdb.prepare('INSERT OR IGNORE INTO fin_cat_accounts (category_id, account_id) VALUES (?, ?)').run(c.id, c.account_id);
        const k = c.user_id + ':' + nameKey(c.name);
        if (keep.has(k)) mergeInto('fin_categories', c.user_id, c.id, keep.get(k)); else keep.set(k, c.id);
      }
      fdb.exec('UPDATE fin_categories SET account_id = 0');
      fdb.exec('COMMIT');
    } catch (e) { fdb.exec('ROLLBACK'); throw e; }
  }
}
const REJECT_WAIT = 60 * 60e3;      // bị từ chối: 60 phút sau mới xin lại được
const MAX_ACCOUNTS = 3, MAX_AMOUNT = 1e12;
const COLORS = ['#0D9488', '#2563EB', '#7C3AED', '#DC2626', '#D97706', '#DB2777', '#0891B2', '#65A30D', '#475569'];
const ICONS = ['utensils', 'car', 'bag-shopping', 'bolt', 'tv', 'house', 'heart-pulse', 'graduation-cap', 'gift', 'shirt', 'mug-hot', 'baby', 'plane', 'paw', 'mobile-screen', 'gas-pump',
  'briefcase', 'sack-dollar', 'laptop-code', 'chart-line', 'hand-holding-dollar', 'coins', 'piggy-bank', 'ellipsis'];
const DEF_CATS = [['Ăn uống', 'utensils', '#DC2626'], ['Di chuyển', 'car', '#2563EB'], ['Mua sắm', 'bag-shopping', '#D97706'], ['Hóa đơn & tiện ích', 'bolt', '#7C3AED'], ['Giải trí', 'tv', '#0D9488']];
const DEF_SOURCES = [['Lương', 'briefcase'], ['Thưởng', 'gift'], ['Freelance', 'laptop-code'], ['Đầu tư', 'chart-line'], ['Quà tặng', 'hand-holding-dollar'], ['Khác', 'coins']];

const isRoot = u => !!u && u.role === 'root';
const accessOf = uid => fdb.prepare('SELECT * FROM fin_access WHERE user_id = ?').get(uid) || null;
/** Người u có được dùng chức năng không (root: luôn được) */
const allowed = u => !!u && (isRoot(u) || u.finOnly || (accessOf(u.id) || {}).status === 'active'); // finOnly (Lần 135): tài khoản root tạo riêng cho QLCT — luôn dùng được
const hasData = uid => !!fdb.prepare('SELECT 1 FROM fin_accounts WHERE user_id = ? UNION SELECT 1 FROM fin_tx WHERE user_id = ? LIMIT 1').get(uid, uid);
const setAccess = (uid, status, extra = {}) => {
  const now = Date.now(), cur = accessOf(uid);
  if (cur) fdb.prepare('UPDATE fin_access SET status = ?, requested_at = COALESCE(?, requested_at), decided_at = ?, decided_by = ?, updated_at = ? WHERE user_id = ?')
    .run(status, extra.requested_at ?? null, extra.decided_at ?? null, extra.decided_by ?? null, now, uid);
  else fdb.prepare('INSERT INTO fin_access (user_id, status, requested_at, decided_at, decided_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(uid, status, extra.requested_at ?? null, extra.decided_at ?? null, extra.decided_by ?? null, now);
};
const notify = (uid, text) => { try { require('./chat').notify(uid, text, 'fin'); } catch { } }; // chat.js nạp muộn (tránh vòng require)
/** Thẻ "xin dùng chức năng cá nhân hóa" trong tin nhắn hệ thống của root (Lần 373): trạng thái đọc trực tiếp nên duyệt ở Cài đặt hay ở thẻ đều cập nhật */
function card(id, viewer) {
  const t = userRow(+id); if (!t || t.role === 'root') return null;
  const a = accessOf(t.id), st = a ? a.status : 'none', dep = t.department_id ? auth.deptLabel(t.department_id) : 'Lãnh đạo tổ chức', by = a && a.decided_by ? userRow(a.decided_by) : null;
  const retry = st === 'rejected' && a.decided_at ? a.decided_at + REJECT_WAIT : 0;
  return { id: t.id, name: t.full_name || t.username, dept: dep, state: st, requestedAt: a ? a.requested_at : null, decidedAt: a ? a.decided_at : null, decidedBy: by ? by.full_name || by.username : '', canAct: isRoot(viewer) && st === 'pending', canRevoke: isRoot(viewer) && st === 'active', retryAt: retry > Date.now() ? retry : 0 };
}
/** Làm mới các thẻ đang mở (cập nhật trạng thái hiển thị ngay) */
const touchCards = id => { try { require('./db').db.prepare("UPDATE chat_messages SET updated_at = ? WHERE kind = 'finreq' AND ref_id = ?").run(Date.now(), id); } catch { /* chưa có */ } };
const roots = () => adb.prepare("SELECT id FROM users WHERE role = 'root' AND active = 1").all().map(r => r.id);
const userRow = id => adb.prepare('SELECT id, username, full_name, role, department_id, active FROM users WHERE id = ?').get(id);
const nameOf = r => r ? r.full_name || r.username : '?';
/** Trạng thái quyền của chính người u (trang Cài đặt → Cá nhân hóa) */
function stateFor(u) {
  const a = accessOf(u.id), st = isRoot(u) || u.finOnly ? 'active' : a ? a.status : 'none';
  const retryAt = st === 'rejected' && a.decided_at ? a.decided_at + REJECT_WAIT : 0;
  return { status: st, root: isRoot(u), requestedAt: a ? a.requested_at : null, decidedAt: a ? a.decided_at : null, retryAt: retryAt > Date.now() ? retryAt : 0, hasData: hasData(u.id) };
}

const fail = (msg, code = 400) => Object.assign(new Error(msg), { expose: true, code });
const clean = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const money = (v, { signed = false, zero = false } = {}) => {
  const n = typeof v === 'string' ? +v.replace(/[.,\s₫]/g, '') : +v;
  if (!Number.isInteger(n) || Math.abs(n) > MAX_AMOUNT || (!signed && n < 0) || (!zero && n === 0)) throw fail('Số tiền không hợp lệ');
  return n;
};
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/, MONTH_RE = /^\d{4}-\d{2}$/;
const MAX_BILL = 50;
const TM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const dayOk = d => DAY_RE.test(d) && !isNaN(Date.parse(d));
const own = (table, id, uid) => (id ? fdb.prepare(`SELECT * FROM ${table} WHERE id = ? AND user_id = ?`).get(+id, uid) : null) || null; // chỉ bản ghi của chính mình

/** Lần đầu dùng: tạo sẵn nguồn thu mặc định (người dùng sửa / xóa được, không tạo lại) */
function seed(uid) {
  if (fdb.prepare('SELECT 1 FROM fin_profile WHERE user_id = ?').get(uid)) return;
  const ins = fdb.prepare('INSERT INTO fin_sources (user_id, name, icon, sort) VALUES (?, ?, ?, ?)');
  DEF_SOURCES.forEach(([n, i], k) => ins.run(uid, n, i, k));
  fdb.prepare('INSERT INTO fin_profile (user_id, seeded_at) VALUES (?, ?)').run(uid, Date.now());
}
/** Cho QLNS (Lần 376): người dùng tự chọn ghi phiếu lương của CHÍNH MÌNH vào sổ cá nhân — danh sách tài khoản / nguồn thu của người đó (chỉ trả cho chính họ) */
function incomeOptions(uid) { seed(uid); return { accounts: fdb.prepare('SELECT id, name, last4 FROM fin_accounts WHERE user_id = ? ORDER BY sort, id').all(uid), sources: fdb.prepare('SELECT id, name FROM fin_sources WHERE user_id = ? ORDER BY sort, id').all(uid) }; }
/** Ghi một khoản THU vào sổ của chính uid (nguồn "Lương" nếu không chọn; tạo nguồn nếu chưa có) — trả id giao dịch */
function addIncome(uid, { account_id, source_id, amount, day, note }) {
  seed(uid); const acc = own('fin_accounts', account_id, uid); if (!acc) throw fail('Hãy chọn một tài khoản trong Quản lý chi tiêu.');
  if (!(Number.isInteger(amount) && amount > 0)) throw fail('Số tiền không hợp lệ.'); if (!dayOk(day)) throw fail('Ngày không hợp lệ.');
  let src = own('fin_sources', source_id, uid) || fdb.prepare("SELECT * FROM fin_sources WHERE user_id = ? AND lower(name) = 'lương'").get(uid);
  if (!src) { const r = fdb.prepare('INSERT INTO fin_sources (user_id, name, icon, sort) VALUES (?, ?, ?, ?)').run(uid, 'Lương', (DEF_SOURCES[0] || ['', 'wallet'])[1], 99); src = { id: +r.lastInsertRowid }; }
  const now = Date.now(); return +fdb.prepare('INSERT INTO fin_tx (user_id, kind, amount, day, account_id, to_account_id, category_id, source_id, note, quantity, place, tm, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(uid, 'in', amount, day, acc.id, null, null, src.id, clean(note, 200), 1, '', '', now, now).lastInsertRowid;
}
/** Số dư từng tài khoản = số dư đầu + thu − chi − chuyển đi + chuyển đến ± điều chỉnh (tính lại mỗi lần, không lưu sẵn) */
function balances(uid) {
  const m = new Map(fdb.prepare('SELECT id, opening FROM fin_accounts WHERE user_id = ?').all(uid).map(a => [a.id, a.opening]));
  for (const t of fdb.prepare('SELECT kind, amount, account_id, to_account_id FROM fin_tx WHERE user_id = ?').all(uid)) {
    const d = t.kind === 'out' || t.kind === 'move' ? -t.amount : t.amount;
    if (m.has(t.account_id)) m.set(t.account_id, m.get(t.account_id) + d);
    if (t.kind === 'move' && m.has(t.to_account_id)) m.set(t.to_account_id, m.get(t.to_account_id) + t.amount);
  }
  return m;
}
const monthOf = (y, mo) => `${y}-${String(mo).padStart(2, '0')}`;
const shiftMonth = (ym, n) => { const [y, m] = ym.split('-').map(Number), d = new Date(y, m - 1 + n, 1); return monthOf(d.getFullYear(), d.getMonth() + 1); };
const txView = t => ({ id: t.id, kind: t.kind, amount: t.amount, day: t.day, accountId: t.account_id, toAccountId: t.to_account_id, categoryId: t.category_id, sourceId: t.source_id, note: t.note, quantity: t.quantity, place: t.place, tm: t.tm, invoiceId: t.invoice_id || null, big: t.big ? 1 : 0, bigKind: t.big && t.big_kind ? 1 : 0, bigGoalId: t.big ? ((fdb.prepare('SELECT goal_id FROM fin_save WHERE tx_id = ?').get(t.id) || {}).goal_id || null) : null, createdAt: t.created_at });
/** Nơi mua đã dùng của người dùng (gợi ý khi gõ): gộp cùng tên không phân biệt hoa thường, mới dùng gần đây nhất lên đầu */
function placeList(uid, col = 'place') { // col = 'note': tên khoản chi đã ghi (Lần 108, gợi ý ô ghi chú — chỉ khoản chi)
  const m = new Map(), c = col === 'note' ? 'note' : 'place';
  for (const r of fdb.prepare(`SELECT ${c} AS v, COUNT(*) AS n FROM fin_tx WHERE user_id = ? AND ${c} <> ''${c === 'note' ? " AND kind = 'out'" : ''} GROUP BY ${c} ORDER BY MAX(day) DESC, MAX(id) DESC LIMIT 600`).all(uid)) {
    const k = nameKey(r.v), x = m.get(k); if (x) x.n += r.n; else m.set(k, { name: r.v, n: r.n });
  }
  const out = [...m.values()].slice(0, 300);
  if (c === 'note') { // Lần 109: số tiền / số lượng của lần gần nhất ứng với từng mục chi (0 = chưa phân loại) → khi chọn lại tên + mục thì tự điền
    const last = new Map();
    for (const r of fdb.prepare("SELECT note, category_id, amount, quantity FROM fin_tx WHERE user_id = ? AND kind = 'out' AND note <> '' ORDER BY day DESC, tm DESC, id DESC LIMIT 4000").all(uid)) {
      const k = nameKey(r.note); let o = last.get(k); if (!o) last.set(k, o = {});
      if (!((r.category_id || 0) in o)) o[r.category_id || 0] = { a: r.amount, q: r.quantity };
    }
    out.forEach(x => { x.last = last.get(nameKey(x.name)) || {}; });
  }
  return out;
}

// ===== Khoản vay (Lần 224) =====
const insAdj = fdb.prepare("INSERT INTO fin_tx (user_id, kind, amount, day, account_id, note, created_at, updated_at) VALUES (?, 'adjust', ?, ?, ?, ?, ?, ?)");
/** Ghi một lần đổi số dư (có dấu) vào tài khoản, không tính thu / chi; trả id giao dịch */
const recordAdj = (uid, accId, amount, day, note) => { const now = Date.now(); return +insAdj.run(uid, amount, day, accId, note, now, now).lastInsertRowid; };
const loanPaid = (uid, id) => fdb.prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM fin_loan_pay WHERE user_id = ? AND loan_id = ?').get(uid, id).s;
const loanView = (r, paid) => ({ id: r.id, dir: r.dir, person: r.person, principal: r.principal, day: r.day, due: r.due, note: r.note, paid, remaining: r.principal - paid, recorded: !!r.tx_id });
// ===== Tiết kiệm (Lần 223) =====
const savedMap = uid => new Map(fdb.prepare('SELECT account_id, SUM(amount) AS s FROM fin_save WHERE user_id = ? GROUP BY account_id').all(uid).map(r => [r.account_id, r.s]));
const goalSaved = (uid, goalId) => fdb.prepare('SELECT COALESCE(SUM(amount), 0) AS s FROM fin_save WHERE user_id = ? AND goal_id = ?').get(uid, goalId).s;
/** Chi / chuyển tiền làm phần chi tiêu của tài khoản âm (đang dùng tiền tiết kiệm) → { account, spendable }; không thì null. Chỉ cảnh báo, vẫn cho ghi */
function spendWarn(uid, accId) {
  const sv = savedMap(uid).get(accId) || 0; if (sv <= 0) return null;
  const left = (balances(uid).get(accId) || 0) - sv; if (left >= 0) return null;
  return { account: (own('fin_accounts', accId, uid) || {}).name || '', spendable: left };
}
const saveView = r => ({ id: r.id, accountId: r.account_id, goalId: r.goal_id || null, amount: r.amount, day: r.day, note: r.note, txId: r.tx_id || null, bigKind: r.tx_id ? ((fdb.prepare('SELECT big_kind FROM fin_tx WHERE id = ? AND big = 1').get(r.tx_id) || {}).big_kind ? 1 : 0) : 0 });
// ===== Mốc chi tiêu tháng (Lần 389) =====
/** Mốc của một tháng: mức riêng của tháng đó, không có thì mức chung; null = chưa đặt */
const capOf = (uid, month) => {
  const r = fdb.prepare("SELECT month, amount FROM fin_cap WHERE user_id = ? AND month IN ('', ?)").all(uid, month);
  const x = r.find(y => y.month === month) || r.find(y => y.month === '');
  return x && x.amount > 0 ? { amount: x.amount, scope: x.month === '' ? 'default' : 'month' } : null;
};
/** Tiền chi sinh hoạt (kind out, KHÔNG phải khoản lớn) của mọi tài khoản, trong khoảng ngày [from, to) */
const lifeSpend = (uid, from, to) => fdb.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM fin_tx WHERE user_id = ? AND kind = 'out' AND big = 0 AND day >= ? AND day < ?").get(uid, from, to).s;
/** Mốc tháng + cách chia theo ngày. Luôn tính lại từ giao dịch (không lưu trạng thái). Không làm tròn. Không có mốc → null */
function capView(uid, month) {
  const c = capOf(uid, month); if (!c) return null;
  const [y, mo] = month.split('-').map(Number), N = new Date(Date.UTC(y, mo, 0)).getUTCDate(), td = todayStr(), cm = td.slice(0, 7);
  const from = month + '-01', to = shiftMonth(month, 1) + '-01', spent = lifeSpend(uid, from, to);
  const big = fdb.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM fin_tx WHERE user_id = ? AND kind = 'out' AND big = 1 AND day >= ? AND day < ?").get(uid, from, to).s;
  const out = { month, amount: c.amount, scope: c.scope, days: N, spent, big, left: c.amount - spent, state: month === cm ? 'current' : month < cm ? 'past' : 'future' };
  if (out.state !== 'current') return out;
  const d = +td.slice(8, 10), chiTruoc = lifeSpend(uid, from, td), chiHomNay = lifeSpend(uid, td, addDays(td, 1)), chiSau = spent - chiTruoc - chiHomNay, soNgayCon = N - d + 1;
  const homNayDuocTieu = (c.amount - chiTruoc - chiSau) / soNgayCon;
  return { ...out, today: td, chiTruoc, chiHomNay, chiSau, soNgayCon, homNayDuocTieu, homNayCon: homNayDuocTieu - chiHomNay, thangCon: c.amount - spent };
}
/** Mốc của THÁNG HIỆN TẠI, để báo ngay sau khi ghi khoản chi (không có mốc → null) */
const capNow = uid => capView(uid, todayStr().slice(0, 7));
// ===== Ngân sách (Lần 222) =====
/** Mức ngân sách của một mục trong một tháng: mức riêng của tháng đó, không có thì mức chung; 0 = không đặt */
const budgetOf = (uid, catId, month) => {
  const r = fdb.prepare("SELECT month, amount FROM fin_budgets WHERE user_id = ? AND category_id = ? AND month IN ('', ?)").all(uid, catId, month);
  return (r.find(x => x.month === month) || r.find(x => x.month === '') || {}).amount || 0;
};
/** Cảnh báo sau khi ghi khoản chi: mục có ngân sách và đã dùng ≥ 80% → { name, limit, spent, over } (không có thì null) */
function budgetAlert(uid, catId, day) {
  if (!catId) return null;
  const month = String(day).slice(0, 7), limit = budgetOf(uid, catId, month); if (!limit) return null;
  const spent = fdb.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM fin_tx WHERE user_id = ? AND kind = 'out' AND category_id = ? AND day >= ? AND day < ?").get(uid, catId, month + '-01', shiftMonth(month, 1) + '-01').s;
  if (spent < limit * 0.8) return null;
  return { name: (own('fin_categories', catId, uid) || {}).name || '', limit, spent, over: spent > limit };
}
// ===== Khoản chi định kỳ (Lần 222) =====
const todayStr = () => { const t = new Date(); return `${monthOf(t.getFullYear(), t.getMonth() + 1)}-${String(t.getDate()).padStart(2, '0')}`; };
const addDays = (day, n) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
/** Ngày đến hạn thứ n của khoản định kỳ (n = 0 là ngày bắt đầu); tháng ngắn hơn thì lùi về ngày cuối tháng */
function nthDue(r, n) {
  const [sy, sm, sd] = r.start_day.split('-').map(Number);
  if (r.freq === 'week') return addDays(r.start_day, 7 * n);
  const y = r.freq === 'year' ? sy + n : sy + Math.floor((sm - 1 + n) / 12), mo = r.freq === 'year' ? sm - 1 : (sm - 1 + n) % 12;
  const dim = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
  return `${y}-${String(mo + 1).padStart(2, '0')}-${String(Math.min(sd, dim)).padStart(2, '0')}`;
}
/** Các ngày đến hạn trong (after, upTo], tối đa cap ngày; dừng ở ngày kết thúc nếu có */
function dues(r, after, upTo, cap = 60) {
  const out = [], end = r.end_day || '9999-12-31';
  for (let n = 0; n < 6000 && out.length < cap; n++) { const d = nthDue(r, n); if (d > upTo || d > end) break; if (d > after) out.push(d); }
  return out;
}
const nowTm = () => { const t = new Date(); return String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0'); };
const insTx = fdb.prepare('INSERT INTO fin_tx (user_id, kind, amount, day, account_id, category_id, note, quantity, place, tm, big, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)');
/** Lần 420: ghi một kỳ định kỳ / subscription thành khoản chi — có nơi mua, giờ (nếu kỳ là hôm nay; kỳ cũ bù thì để trống) và dấu khoản lớn (trừ tiết kiệm như khoản chi nhập tay) */
function postRec(uid, r, day, amount) {
  const now = Date.now(), big = r.big ? 1 : 0, tm = day === todayStr() ? nowTm() : '';
  const id = insTx.run(uid, 'out', amount, day, r.account_id, r.category_id || null, r.name, r.place || '', tm, big, now, now).lastInsertRowid;
  if (big) syncBig(uid, +id, { kind: 'out', big: 1, account_id: r.account_id, amount, day, note: r.name, goal_id: r.goal_id && own('fin_goals', r.goal_id, uid) ? r.goal_id : null });
}
/** Khoản "tự ghi": đến hạn thì tạo giao dịch chi (chạy mỗi khi mở tổng quan; ngày đến hạn là ngày của giao dịch) */
function runRecurring(uid) {
  const td = todayStr();
  for (const r of fdb.prepare("SELECT * FROM fin_recurring WHERE user_id = ? AND active = 1 AND mode = 'auto'").all(uid)) {
    const list = dues(r, r.last_done, td, 24); if (!list.length || !own('fin_accounts', r.account_id, uid)) continue;
    const now = Date.now();
    for (const d of list) postRec(uid, r, d, r.amount);
    fdb.prepare('UPDATE fin_recurring SET last_done = ? WHERE id = ?').run(list[list.length - 1], r.id);
  }
}
/** Khoản định kỳ gửi về web: pending = kỳ đã đến hạn chờ xác nhận (ngày sớm nhất + số kỳ), next = kỳ kế tiếp trong 60 ngày */
const recView = (r, td) => {
  const p = r.active && r.mode === 'confirm' ? dues(r, r.last_done, td, 12) : [];
  const nx = r.active ? dues(r, p.length ? p[p.length - 1] : (td > r.last_done ? td : r.last_done), addDays(td, 60), 1)[0] || null : null;
  return { id: r.id, kind: r.kind || 'bill', place: r.place || '', big: !!r.big, name: r.name, amount: r.amount, accountId: r.account_id, categoryId: r.category_id || null, place: r.place, freq: r.freq, startDay: r.start_day, endDay: r.end_day, mode: r.mode, active: !!r.active,
    pending: p.length ? { day: p[0], count: p.length } : null, next: nx,
    renew: r.kind === 'sub' && r.active ? dues(r, p.length ? p[p.length - 1] : (td > r.last_done ? addDays(td, -1) : r.last_done), '9999-12-31', 1)[0] || null : null };   // subscription: lần gia hạn kế tiếp (kể cả hôm nay, không giới hạn 60 ngày)
};
/** Lần 405: khoản chi vừa ghi ở mục "Subscription" → tạo subscription theo dõi gia hạn. Kỳ sau tính từ ngày giao dịch (last_done = ngày đó, nên kỳ này không bị ghi lần nữa).
 *  Trùng tên với subscription đã có thì không tạo thêm (trả null). Chạy trong giao dịch SQL của khoản chi: lỗi → hủy cả khoản chi */
function trackSub(uid, v, o) {
  const c = own('fin_categories', v.category_id, uid); if (!c || c.special !== 'sub') return null;
  if (!v.note) throw fail('Muốn theo dõi gia hạn, hãy ghi tên dịch vụ ở ô Tên khoản chi');
  if (fdb.prepare("SELECT name FROM fin_recurring WHERE user_id = ? AND kind = 'sub'").all(uid).some(x => nameKey(x.name) === nameKey(v.note))) return null;
  if (fdb.prepare('SELECT COUNT(*) AS c FROM fin_recurring WHERE user_id = ?').get(uid).c >= 40) throw fail('Tối đa 40 khoản định kỳ');
  const r = cleanRec({ kind: 'sub', name: v.note, amount: v.amount, freq: o.freq, mode: o.mode, start_day: v.day, end_day: '', account_id: v.account_id, place: v.place, big: v.big }, uid);
  fdb.prepare('INSERT INTO fin_recurring (user_id, kind, name, amount, account_id, category_id, place, freq, start_day, end_day, mode, active, last_done, created_at, big, goal_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(uid, r.kind, r.name, r.amount, r.account_id, r.category_id, r.place, r.freq, r.start_day, r.end_day, r.mode, r.active, v.day, Date.now(), r.big, v.goal_id || null);
  return { name: r.name, freq: r.freq, next: dues(r, v.day, '9999-12-31', 1)[0] || null };
}
function cleanRec(d, uid, cur) {
  const g = k => (k in d ? d[k] : cur ? cur[k] : undefined);
  const kind = cur ? (cur.kind || 'bill') : pick(d.kind, ['bill', 'sub'], 'bill');   // loại không đổi sau khi tạo
  const v = { kind, name: clean(g('name'), 60), amount: money(g('amount')), place: clean(g('place'), 100), freq: pick(g('freq'), kind === 'sub' ? ['month', 'year'] : ['week', 'month', 'year'], null), mode: pick(g('mode'), ['confirm', 'auto'], 'confirm'),
    start_day: String(g('start_day') || ''), end_day: String(g('end_day') || ''), active: 'active' in d ? (d.active ? 1 : 0) : cur ? cur.active : 1, big: 'big' in d ? (d.big ? 1 : 0) : cur ? (cur.big ? 1 : 0) : 0 };
  if (!v.name) throw fail(kind === 'sub' ? 'Hãy ghi tên dịch vụ' : 'Hãy ghi tên khoản chi');
  if (!v.freq) throw fail(kind === 'sub' ? 'Subscription chỉ gia hạn hằng tháng hoặc hằng năm' : 'Hãy chọn chu kỳ');
  if (!dayOk(v.start_day)) throw fail('Ngày bắt đầu không hợp lệ');
  if (v.end_day && (!dayOk(v.end_day) || v.end_day < v.start_day)) throw fail('Ngày kết thúc phải sau ngày bắt đầu');
  if (kind === 'sub') {   // tài khoản = ngân hàng duy nhất gắn với mục "Subscription"; chưa có mục → tạo, gắn với ngân hàng người dùng chọn
    let c = subCat(uid);
    if (c && !subBanks(c.id).length) { const acc = own('fin_accounts', d.account_id, uid); if (acc && acc.kind === 'bank') { fdb.prepare('DELETE FROM fin_cat_accounts WHERE category_id = ?').run(c.id); setLinks(c.id, [acc.id]); } }   // mục có rồi nhưng mất ngân hàng (vd đã xóa tài khoản)
    if (!c) {
      const acc = own('fin_accounts', d.account_id, uid); if (!acc || acc.kind !== 'bank') throw fail('Hãy chọn tài khoản ngân hàng trả tiền subscription');
      const same = fdb.prepare('SELECT id FROM fin_categories WHERE user_id = ?').all(uid).find(x => nameKey(x.name) === 'subscription');
      const id = same ? same.id : fdb.prepare("INSERT INTO fin_categories (user_id, account_id, name, icon, color, sort) VALUES (?, 0, 'Subscription', 'laptop-code', '#7C3AED', ?)").run(uid, fdb.prepare('SELECT COUNT(*) AS c FROM fin_categories WHERE user_id = ?').get(uid).c).lastInsertRowid;
      fdb.prepare("UPDATE fin_categories SET special = 'sub' WHERE id = ?").run(id); setLinks(id, [acc.id]); c = subCat(uid);
    }
    const banks = subBanks(c.id); if (banks.length !== 1) throw fail(`Mục chi "${c.name}" phải gắn đúng một tài khoản ngân hàng (Cài đặt → Mục chi → Sửa).`);
    v.account_id = banks[0]; v.category_id = c.id; return v;
  }
  const acc = own('fin_accounts', g('account_id'), uid); if (!acc) throw fail('Hãy chọn tài khoản'); v.account_id = acc.id;
  v.category_id = null; if (g('category_id')) { const c = own('fin_categories', g('category_id'), uid); if (!c) throw fail('Mục chi không hợp lệ'); if (c.special === 'sub') throw fail(`Mục "${c.name}" dành cho subscription: hãy thêm ở phần Subscription.`); v.category_id = c.id; }
  return v;
}

/** Tổng quan một tháng: tài khoản (số dư, thu / chi trong tháng), mục, nguồn, chi theo mục, 6 tháng gần nhất, giao dịch gần đây */
function summary(uid, month) {
  seed(uid); runRecurring(uid);
  const bal = balances(uid), from = month + '-01', to = shiftMonth(month, 1) + '-01';
  const accounts = fdb.prepare('SELECT * FROM fin_accounts WHERE user_id = ? ORDER BY sort, id').all(uid);
  const inMonth = fdb.prepare('SELECT * FROM fin_tx WHERE user_id = ? AND day >= ? AND day < ?').all(uid, from, to);
  const sv = savedMap(uid);
  const acc = accounts.map(a => {
    const mine = inMonth.filter(t => t.account_id === a.id);
    return { id: a.id, name: a.name, kind: a.kind, last4: a.last4, color: a.color, opening: a.opening, balance: bal.get(a.id) || 0, saved: sv.get(a.id) || 0, spendable: (bal.get(a.id) || 0) - (sv.get(a.id) || 0),
      monthIn: mine.filter(t => t.kind === 'in').reduce((s, t) => s + t.amount, 0), monthOut: mine.filter(t => t.kind === 'out').reduce((s, t) => s + t.amount, 0) };
  });
  const byCat = new Map();
  inMonth.filter(t => t.kind === 'out').forEach(t => { const k = t.account_id + ':' + (t.category_id || 0), x = byCat.get(k) || { accountId: t.account_id, categoryId: t.category_id || null, total: 0, count: 0 }; x.total += t.amount; x.count++; byCat.set(k, x); });
  const bySrc = new Map();
  inMonth.filter(t => t.kind === 'in').forEach(t => { const k = t.source_id || 0, x = bySrc.get(k) || { sourceId: t.source_id || null, total: 0, count: 0 }; x.total += t.amount; x.count++; bySrc.set(k, x); });
  const start = shiftMonth(month, -5) + '-01', series = [];
  const rows = fdb.prepare("SELECT substr(day, 1, 7) AS m, kind, SUM(amount) AS s FROM fin_tx WHERE user_id = ? AND day >= ? AND day < ? AND kind IN ('in', 'out') GROUP BY m, kind").all(uid, start, to);
  for (let i = -5; i <= 0; i++) { const m = shiftMonth(month, i); series.push({ month: m, in: (rows.find(r => r.m === m && r.kind === 'in') || {}).s || 0, out: (rows.find(r => r.m === m && r.kind === 'out') || {}).s || 0 }); }
  return { month, accounts: acc, total: acc.reduce((s, a) => s + a.balance, 0),
    categories: (links => fdb.prepare('SELECT id, name, icon, color, sort, special FROM fin_categories WHERE user_id = ? ORDER BY sort, id').all(uid).map(c => ({ ...c, accounts: links.filter(l => l.category_id === c.id).map(l => l.account_id) })))(
      fdb.prepare('SELECT l.category_id, l.account_id FROM fin_cat_accounts l JOIN fin_categories c ON c.id = l.category_id WHERE c.user_id = ?').all(uid)),
    sources: fdb.prepare('SELECT id, name, icon, sort FROM fin_sources WHERE user_id = ? ORDER BY sort, id').all(uid),
    monthIn: acc.reduce((s, a) => s + a.monthIn, 0), monthOut: acc.reduce((s, a) => s + a.monthOut, 0),
    countOut: inMonth.filter(t => t.kind === 'out').length, countIn: inMonth.filter(t => t.kind === 'in').length,
    byCat: [...byCat.values()], bySrc: [...bySrc.values()], series,
    savedTotal: acc.reduce((t, a) => t + a.saved, 0),
    goals: fdb.prepare("SELECT g.id, g.name, g.target, g.deadline, COALESCE((SELECT SUM(amount) FROM fin_save WHERE goal_id = g.id), 0) AS saved, (SELECT MIN(day) FROM fin_save WHERE goal_id = g.id AND amount > 0) AS firstDay FROM fin_goals g WHERE g.user_id = ? ORDER BY g.id").all(uid),
    loans: fdb.prepare("SELECT l.*, COALESCE((SELECT SUM(amount) FROM fin_loan_pay WHERE loan_id = l.id), 0) AS paid FROM fin_loans l WHERE l.user_id = ? ORDER BY l.id DESC LIMIT 200").all(uid).map(r => loanView(r, r.paid)),
    loanPays: fdb.prepare('SELECT id, loan_id AS loanId, amount, day FROM fin_loan_pay WHERE user_id = ? ORDER BY day DESC, id DESC LIMIT 200').all(uid),
    saveMoves: fdb.prepare('SELECT * FROM fin_save WHERE user_id = ? ORDER BY day DESC, id DESC LIMIT 40').all(uid).map(saveView),
    budgets: fdb.prepare("SELECT category_id AS categoryId, month, amount FROM fin_budgets WHERE user_id = ? AND month IN ('', ?)").all(uid, month), cap: capView(uid, month),
    recurring: (td => fdb.prepare('SELECT * FROM fin_recurring WHERE user_id = ? ORDER BY active DESC, id').all(uid).map(r => recView(r, td)))(todayStr()),
    recent: fdb.prepare('SELECT * FROM fin_tx WHERE user_id = ? ORDER BY day DESC, tm DESC, id DESC LIMIT 8').all(uid).map(txView), places: placeList(uid), notes: placeList(uid, 'note') };
}

/** Kiểm tra dữ liệu giao dịch gửi lên (cur = giao dịch đang sửa) */
function cleanTx(d, uid, cur) {
  const g = k => (k in d ? d[k] : cur ? cur[k] : undefined), kind = g('kind');
  if (!['out', 'in', 'move', 'adjust'].includes(kind)) throw fail('Loại giao dịch không hợp lệ');
  const v = { kind, amount: money(g('amount'), { signed: kind === 'adjust' }), day: String(g('day') || ''), note: clean(g('note'), 200) };
  if (!dayOk(v.day)) throw fail('Ngày không hợp lệ');
  v.tm = String(g('tm') || ''); if (v.tm && !TM_RE.test(v.tm)) throw fail('Giờ không hợp lệ');
  const acc = own('fin_accounts', g('account_id'), uid); if (!acc) throw fail('Hãy chọn tài khoản');
  v.account_id = acc.id; v.to_account_id = null; v.category_id = null; v.source_id = null; v.quantity = 1; v.place = ''; v.big = 0; v.big_kind = 0; v.goal_id = null;
  if (kind === 'out' && g('big')) { // Lần 389: khoản lớn — không tính vào mốc tháng, trừ vào tiết kiệm (được phép làm tiết kiệm âm)
    v.big = 1; v.big_kind = g('big_kind') ? 1 : 0; const gid = 'goal_id' in d ? d.goal_id : cur ? (fdb.prepare('SELECT goal_id FROM fin_save WHERE tx_id = ?').get(cur.id) || {}).goal_id : null;
    if (gid) { const gl = own('fin_goals', gid, uid); if (!gl) throw fail('Mục tiêu không hợp lệ'); v.goal_id = gl.id; }
  }
  if (kind === 'out') { // số lượng (mặc định 1) + nơi mua: chỉ khoản chi
    const q0 = g('quantity'), q = q0 === undefined || q0 === null || q0 === '' ? 1 : +String(q0).replace(',', '.');
    if (!(q > 0) || q > 1e6) throw fail('Số lượng phải lớn hơn 0');
    v.quantity = Math.round(q * 1000) / 1000; v.place = clean(g('place'), 100);
  }
  if (kind === 'move') {
    const to = own('fin_accounts', g('to_account_id'), uid); if (!to) throw fail('Hãy chọn tài khoản nhận');
    if (to.id === acc.id) throw fail('Tài khoản chuyển và nhận phải khác nhau'); v.to_account_id = to.id;
  }
  if (kind === 'out' && g('category_id')) { const c = own('fin_categories', g('category_id'), uid); if (!c) throw fail('Mục chi không hợp lệ'); v.category_id = c.id; }
  if (kind === 'in' && g('source_id')) { const s = own('fin_sources', g('source_id'), uid); if (!s) throw fail('Nguồn thu không hợp lệ'); v.source_id = s.id; }
  return v;
}
/** Lần 389: khoản chi lớn ↔ một dòng rút tiết kiệm (âm) cùng số tiền, cùng tài khoản, trỏ về khoản chi qua tx_id. Gọi sau khi ghi / sửa khoản chi: xóa dòng cũ rồi ghi lại theo trạng thái mới (bỏ dấu lớn / đổi loại → chỉ xóa = hoàn lại hũ) */
function syncBig(uid, txId, v) {
  fdb.prepare('DELETE FROM fin_save WHERE tx_id = ? AND user_id = ?').run(txId, uid);
  if (v.kind === 'out' && v.big) fdb.prepare('INSERT INTO fin_save (user_id, account_id, goal_id, amount, day, note, tx_id, created_at) VALUES (?,?,?,?,?,?,?,?)').run(uid, v.account_id, v.goal_id || null, -v.amount, v.day, ((v.big_kind ? 'Chi đột xuất' : 'Khoản lớn') + (v.note ? ': ' + v.note : '')).slice(0, 200), txId, Date.now());
}
const pick = (v, list, def) => list.includes(v) ? v : def;
/** Danh sách id tài khoản hợp lệ của chính người dùng (bỏ id lạ / của người khác) */
const accIds = (v, uid) => [...new Set((Array.isArray(v) ? v : []).map(Number))].filter(id => own('fin_accounts', id, uid));
/** Đặt (add = false: thay toàn bộ) / thêm (add = true) các tài khoản hiện mục chi */
function setLinks(catId, accs, add) {
  if (!add) fdb.prepare('DELETE FROM fin_cat_accounts WHERE category_id = ?').run(catId);
  accs.forEach(a => fdb.prepare('INSERT OR IGNORE INTO fin_cat_accounts (category_id, account_id) VALUES (?, ?)').run(catId, a));
}

/** Trả true nếu đã xử lý. u = người dùng đã đăng nhập (server.js đã kiểm tra đăng nhập + CSRF) */
async function handle(req, res, p, u, { readBody, send }) {
  if (!p.startsWith('/api/fin/')) return false;
  const m = req.method, ok = (c, o) => (send(res, c, o), true), A = (action, detail) => auth.audit(u, action, detail, req), uid = u.id;
  const q = new URL(req.url, 'http://x').searchParams;

  // ===== Quyền dùng (trang Cài đặt → Cá nhân hóa) =====
  if (p === '/api/fin/access' && m === 'GET') {
    const out = stateFor(u);
    if (isRoot(u)) { // root: danh sách người dùng + trạng thái quyền (KHÔNG có số liệu chi tiêu)
      const acc = new Map(fdb.prepare('SELECT * FROM fin_access').all().map(a => [a.user_id, a]));
      out.users = adb.prepare("SELECT id, username, full_name, role, department_id, fin_only FROM users WHERE active = 1 AND role <> 'root' ORDER BY full_name").all().map(r => {
        const a = acc.get(r.id); return { id: r.id, name: nameOf(r), username: r.username, dept: r.fin_only ? 'Chỉ dùng QLCT' : r.department_id ? auth.deptLabel(r.department_id) : 'Lãnh đạo tổ chức',
          status: a ? a.status : 'none', requestedAt: a ? a.requested_at : null, decidedAt: a ? a.decided_at : null };
      });
    }
    return ok(200, out);
  }
  if (p === '/api/fin/access/request' && m === 'POST') { // người dùng bật chức năng (đã đọc và xác nhận cảnh báo) → chờ root duyệt
    if (isRoot(u)) return ok(400, { error: 'Quản trị hệ thống luôn dùng được chức năng này.' });
    const st = stateFor(u);
    if (st.status === 'active') return ok(400, { error: 'Bạn đã được dùng chức năng này.' });
    if (st.status === 'pending') return ok(400, { error: 'Yêu cầu đang chờ quản trị hệ thống duyệt.' });
    if (st.retryAt) return ok(429, { error: `Yêu cầu trước bị từ chối. Bạn có thể xin lại sau ${new Date(st.retryAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}.`, retryAt: st.retryAt });
    const rs = roots(); if (!rs.length) return ok(400, { error: 'Chưa có quản trị hệ thống để duyệt.' });
    setAccess(uid, 'pending', { requested_at: Date.now() });
    A('fin_request', 'xin dùng chức năng cá nhân hóa');
    const me = userRow(uid), dep = me && me.department_id ? auth.deptLabel(me.department_id) : 'Lãnh đạo tổ chức';
    rs.forEach(r => { try { const chat = require('./chat'); chat.post(chat.sysChat('approval', r), null, 'finreq', `${u.fullName} (${dep}) xin dùng chức năng cá nhân hóa (Quản lý chi tiêu).`, uid); } catch (e) { notify(r, `${u.fullName} (${dep}) xin dùng chức năng cá nhân hóa (Quản lý chi tiêu). Vào Cài đặt → Cá nhân hóa để duyệt hoặc từ chối.`); } });   // Lần 373: thẻ có nút Duyệt / Từ chối ngay trong tin nhắn (dự phòng: tin văn bản)
    touchCards(uid);
    return ok(200, stateFor(u));
  }
  if (p === '/api/fin/access/off' && m === 'POST') { // người dùng tự tắt (hoặc hủy yêu cầu đang chờ). Dữ liệu giữ nguyên
    if (isRoot(u)) return ok(400, { error: 'Quản trị hệ thống không tắt được chức năng này (có thể xóa dữ liệu trong Cài đặt của ứng dụng).' });
    const st = stateFor(u);
    if (st.status !== 'active' && st.status !== 'pending') return ok(400, { error: 'Chức năng đang không bật.' });
    setAccess(uid, 'off'); A('fin_off', st.status === 'pending' ? 'hủy yêu cầu cá nhân hóa' : 'tắt chức năng cá nhân hóa');
    if (st.status === 'active' && hasData(uid)) notify(uid, 'Bạn đã tắt chức năng cá nhân hóa (Quản lý chi tiêu). Dữ liệu của bạn vẫn được giữ; muốn xóa hẳn, vào Cài đặt → Cá nhân hóa → "Xóa dữ liệu của tôi".');
    return ok(200, stateFor(u));
  }
  const cm = p.match(/^\/api\/fin\/card\/(\d+)$/);   // thẻ trong tin nhắn root làm mới sau khi bấm
  if (cm && m === 'GET') { if (!isRoot(u)) return ok(403, { error: 'Chỉ quản trị hệ thống xem thẻ này.' }); return ok(200, card(+cm[1], u) || { gone: true }); }
  const am = p.match(/^\/api\/fin\/access\/(\d+)\/(approve|reject|grant|revoke)$/);
  if (am && m === 'POST') { // root duyệt / từ chối / cấp thẳng / thu hồi — chỉ đổi trạng thái quyền, không đụng dữ liệu
    if (!isRoot(u)) return ok(403, { error: 'Chỉ quản trị hệ thống mới cấp quyền chức năng này.' });
    const t = userRow(+am[1]), act = am[2];
    if (!t || !t.active || t.role === 'root') return ok(404, { error: 'Không tìm thấy tài khoản' });
    const cur = (accessOf(t.id) || {}).status || 'none', now = Date.now();
    if ((act === 'approve' || act === 'reject') && cur !== 'pending') return ok(409, { error: 'Yêu cầu này không còn chờ duyệt.' });
    if (act === 'grant' && cur === 'active') return ok(409, { error: 'Tài khoản này đã được dùng.' });
    if (act === 'revoke' && cur !== 'active') return ok(409, { error: 'Tài khoản này đang không được dùng.' });
    setAccess(t.id, { approve: 'active', grant: 'active', reject: 'rejected', revoke: 'revoked' }[act], { decided_at: now, decided_by: uid });
    A('fin_' + act, t.username); touchCards(t.id);
    if (act === 'approve' || act === 'grant') notify(t.id, `${u.fullName} đã ${act === 'approve' ? 'duyệt yêu cầu' : 'cấp quyền'} dùng chức năng cá nhân hóa. Mở Quản lý chi tiêu trong menu tài khoản (bấm vào tên của bạn ở góc trên).`);
    if (act === 'reject') notify(t.id, `${u.fullName} đã từ chối yêu cầu dùng chức năng cá nhân hóa. Bạn có thể xin lại sau 60 phút.`);
    if (act === 'revoke') notify(t.id, `${u.fullName} đã thu hồi quyền dùng chức năng cá nhân hóa. Dữ liệu của bạn vẫn được giữ (không ai khác xem được); muốn xóa hẳn, vào Cài đặt → Cá nhân hóa → "Xóa dữ liệu của tôi".`);
    return ok(200, { ok: true });
  }
  if (p === '/api/fin/data' && m === 'DELETE') { // xóa toàn bộ dữ liệu của CHÍNH MÌNH (được cả khi đã tắt / bị thu hồi)
    fdb.prepare('DELETE FROM fin_cat_accounts WHERE category_id IN (SELECT id FROM fin_categories WHERE user_id = ?)').run(uid);
    for (const t of ['fin_tx', 'fin_invoices', 'fin_budgets', 'fin_cap', 'fin_recurring', 'fin_save', 'fin_goals', 'fin_loans', 'fin_loan_pay', 'fin_categories', 'fin_sources', 'fin_accounts', 'fin_profile']) fdb.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(uid);
    A('fin_wipe', 'xóa toàn bộ dữ liệu chi tiêu của mình');
    return ok(200, stateFor(u));
  }

  // ===== Dữ liệu: chỉ người đang được dùng, chỉ của chính mình =====
  if (!allowed(u)) return ok(403, { error: 'Bạn chưa được dùng chức năng Quản lý chi tiêu. Bật trong Cài đặt → Cá nhân hóa.', code: 'FIN_OFF' });

  if (p === '/api/fin/summary' && m === 'GET') {
    const now = new Date(), month = MONTH_RE.test(q.get('month') || '') ? q.get('month') : monthOf(now.getFullYear(), now.getMonth() + 1);
    return ok(200, summary(uid, month));
  }
  // Lần 282: xuất Excel lịch sử giao dịch theo ĐÚNG bộ lọc đang xem (không có tháng = toàn bộ thời gian). Chỉ giao dịch của chính người dùng; không ghi nhật ký số tiền.
  if (p === '/api/fin/tx/export' && m === 'GET') {
    const w = ['user_id = ?'], a = [uid], month = MONTH_RE.test(q.get('month') || '') ? q.get('month') : '';
    if (month) { w.push('day >= ? AND day < ?'); a.push(month + '-01', shiftMonth(month, 1) + '-01'); }
    if (+q.get('account')) { w.push('(account_id = ? OR to_account_id = ?)'); a.push(+q.get('account'), +q.get('account')); }
    if (['out', 'in', 'move', 'adjust'].includes(q.get('kind'))) { w.push('kind = ?'); a.push(q.get('kind')); }
    if (+q.get('category')) { w.push('category_id = ?'); a.push(+q.get('category')); }
    if (q.get('q')) { const k = '%' + clean(q.get('q'), 100).replace(/[%_]/g, '') + '%'; w.push('(note LIKE ? OR place LIKE ?)'); a.push(k, k); }
    const names = t => Object.fromEntries(fdb.prepare(`SELECT id, name FROM ${t} WHERE user_id = ?`).all(uid).map(r => [r.id, r.name]));
    const acc = names('fin_accounts'), cat = names('fin_categories'), src = names('fin_sources'), KIND = { out: 'Chi tiêu', in: 'Thu nhập', move: 'Chuyển tiền', adjust: 'Điều chỉnh' };
    const rows = fdb.prepare(`SELECT * FROM fin_tx WHERE ${w.join(' AND ')} ORDER BY day DESC, id DESC LIMIT 20000`).all(...a).map(t => {
      const v = txView(t), signed = t.kind === 'out' ? -t.amount : t.amount;   // số có dấu để cộng trong Excel: chi âm, thu dương
      return [t.day.split('-').reverse().join('/'), v.tm || '', KIND[t.kind] || t.kind, signed, acc[t.account_id] || '', t.to_account_id ? acc[t.to_account_id] || '' : '', t.kind === 'out' ? cat[t.category_id] || 'Chưa phân loại' : t.kind === 'in' ? src[t.source_id] || '' : '', t.place || '', t.note || '', t.kind === 'out' ? t.quantity : ''];
    });
    const buf = writeXlsx({ name: 'Giao dịch', head: ['Ngày', 'Giờ', 'Loại', 'Số tiền (đ)', 'Tài khoản', 'Chuyển đến', 'Mục chi / Nguồn thu', 'Nơi mua', 'Ghi chú', 'Số lượng'], widths: [12, 8, 14, 16, 22, 22, 24, 26, 36, 10], rows });
    res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="Giao-dich-${month || 'tat-ca'}.xlsx"` });
    res.end(buf); return true;
  }
  if (p === '/api/fin/tx' && m === 'GET') {
    const w = ['user_id = ?'], a = [uid];
    if (MONTH_RE.test(q.get('month') || '')) { w.push('day >= ? AND day < ?'); a.push(q.get('month') + '-01', shiftMonth(q.get('month'), 1) + '-01'); }
    if (+q.get('account')) { w.push('(account_id = ? OR to_account_id = ?)'); a.push(+q.get('account'), +q.get('account')); }
    if (['out', 'in', 'move', 'adjust'].includes(q.get('kind'))) { w.push('kind = ?'); a.push(q.get('kind')); }
    if (+q.get('category')) { w.push('category_id = ?'); a.push(+q.get('category')); }
    if (q.get('q')) { const k = '%' + clean(q.get('q'), 100).replace(/[%_]/g, '') + '%'; w.push('(note LIKE ? OR place LIKE ?)'); a.push(k, k); } // tìm theo ghi chú hoặc nơi mua
    const limit = Math.min(Math.max(+q.get('limit') || 100, 1), 500), offset = Math.max(+q.get('offset') || 0, 0);
    const total = fdb.prepare(`SELECT COUNT(*) AS c FROM fin_tx WHERE ${w.join(' AND ')}`).get(...a).c;
    return ok(200, { total, items: fdb.prepare(`SELECT * FROM fin_tx WHERE ${w.join(' AND ')} ORDER BY day DESC, tm DESC, id DESC LIMIT ? OFFSET ?`).all(...a, limit, offset).map(txView) });
  }
  if (p === '/api/fin/tx' && m === 'POST') {
    const d0 = await readBody(req), v = cleanTx(d0, uid), now = Date.now();
    let id, sub = null; fdb.exec('BEGIN');
    try {
      id = fdb.prepare('INSERT INTO fin_tx (user_id, kind, amount, day, account_id, to_account_id, category_id, source_id, note, quantity, place, tm, big, big_kind, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(uid, v.kind, v.amount, v.day, v.account_id, v.to_account_id, v.category_id, v.source_id, v.note, v.quantity, v.place, v.tm, v.big, v.big_kind, now, now).lastInsertRowid;
      syncBig(uid, +id, v);
      if (v.kind === 'out' && v.category_id && d0.sub && typeof d0.sub === 'object') sub = trackSub(uid, v, d0.sub);   // Lần 405: chọn mục Subscription → tự thêm vào trang Định kỳ
      fdb.exec('COMMIT');
    } catch (e) { fdb.exec('ROLLBACK'); throw e; }
    return ok(201, { ...txView(own('fin_tx', id, uid)), sub, cap: v.kind === 'out' ? capNow(uid) : null, budget: v.kind === 'out' ? budgetAlert(uid, v.category_id, v.day) : null, spend: v.kind === 'out' || v.kind === 'move' ? spendWarn(uid, v.account_id) : null });
  }
  // Lần 108: top 5 thứ mua nhiều nhất = khoản chi cùng tên (ghi chú, không phân biệt hoa thường) xếp theo số lần mua; ?month=YYYY-MM hoặc cả thời gian
  if (p === '/api/fin/top' && m === 'GET') {
    const w = ["user_id = ?", "kind = 'out'", "note <> ''"], a = [uid];
    if (MONTH_RE.test(q.get('month') || '')) { w.push('day >= ? AND day < ?'); a.push(q.get('month') + '-01', shiftMonth(q.get('month'), 1) + '-01'); }
    const g = new Map();
    for (const r of fdb.prepare(`SELECT note, amount, quantity FROM fin_tx WHERE ${w.join(' AND ')} ORDER BY id DESC`).all(...a)) {
      const k = nameKey(r.note), x = g.get(k) || { name: r.note, count: 0, total: 0, qty: 0 }; x.count++; x.total += r.amount; x.qty += r.quantity; g.set(k, x);
    }
    return ok(200, { items: [...g.values()].sort((x, y) => y.count - x.count || y.total - x.total).slice(0, 5) });
  }
  // Lần 129: thống kê chi tiêu theo NƠI MUA (kind = out, chỉ của chính người dùng). Cùng tên (bỏ hoa thường, khoảng trắng thừa) là cùng một nơi; hóa đơn nhiều món tính một lần mua.
  // month = YYYY-MM (bỏ trống = tất cả). Trả về 8 nơi tiêu nhiều nhất + phần chi chưa ghi nơi mua + tổng chi cùng kỳ (để tính %).
  if (p === '/api/fin/places' && m === 'GET') {
    const w = ["user_id = ?", "kind = 'out'"], a = [uid];
    if (MONTH_RE.test(q.get('month') || '')) { w.push('day >= ? AND day < ?'); a.push(q.get('month') + '-01', shiftMonth(q.get('month'), 1) + '-01'); }
    const g = new Map(), none = { total: 0, visits: new Set() }; let total = 0;
    for (const r of fdb.prepare(`SELECT id, place, amount, day, invoice_id FROM fin_tx WHERE ${w.join(' AND ')} ORDER BY id DESC`).all(...a)) {
      total += r.amount; const visit = r.invoice_id ? 'i' + r.invoice_id : 't' + r.id;
      if (!r.place) { none.total += r.amount; none.visits.add(visit); continue; }
      const k = nameKey(r.place), x = g.get(k) || { name: r.place, total: 0, visits: new Set(), last: '' };
      x.total += r.amount; x.visits.add(visit); if (r.day > x.last) x.last = r.day; g.set(k, x);
    }
    const items = [...g.values()].sort((x, y) => y.total - x.total || y.visits.size - x.visits.size).slice(0, 8).map(x => ({ name: x.name, total: x.total, count: x.visits.size, last: x.last }));
    return ok(200, { items, none: { total: none.total, count: none.visits.size }, total, places: g.size });
  }
  // Lần 107: hóa đơn — nhập nơi mua / mục chi / ngày giờ / tài khoản MỘT lần + danh sách món (tên, đơn giá) → tách thành từng giao dịch chi, lưu cùng lúc (hỏng một món là không lưu món nào)
  if (p === '/api/fin/invoice' && m === 'POST') {
    const d = await readBody(req), items = Array.isArray(d.items) ? d.items : [];
    if (!items.length) return ok(400, { error: 'Hóa đơn cần ít nhất một sản phẩm' });
    if (items.length > MAX_BILL) return ok(400, { error: `Một hóa đơn tối đa ${MAX_BILL} sản phẩm` });
    const rows = items.map((it, i) => { // mỗi món đi qua đúng bộ kiểm tra của một khoản chi thường
      try { return cleanTx({ kind: 'out', amount: it && it.amount, quantity: it && it.quantity, note: it && it.name, day: d.day, tm: d.tm, account_id: d.account_id, category_id: d.category_id, place: d.place, big: d.big, big_kind: d.big_kind, goal_id: d.goal_id }, uid); }
      catch (e) { throw fail(`Sản phẩm ${i + 1}: ${e.message}`); }
    });
    const now = Date.now(), ins = fdb.prepare('INSERT INTO fin_tx (user_id, kind, amount, day, account_id, to_account_id, category_id, source_id, note, quantity, place, tm, invoice_id, big, big_kind, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'), ids = [];
    let invId = 0;
    fdb.exec('BEGIN');
    try {
      invId = +fdb.prepare('INSERT INTO fin_invoices (user_id, place, day, tm, created_at) VALUES (?,?,?,?,?)').run(uid, rows[0].place, rows[0].day, rows[0].tm, now).lastInsertRowid;
      for (const v of rows) { const tid = +ins.run(uid, v.kind, v.amount, v.day, v.account_id, v.to_account_id, v.category_id, v.source_id, v.note, v.quantity, v.place, v.tm, invId, v.big, v.big_kind, now, now).lastInsertRowid; ids.push(tid); syncBig(uid, tid, v); }   // khoản lớn / chi đột xuất: mỗi món trừ vào tiết kiệm như một khoản chi thường
      fdb.exec('COMMIT');
    } catch (e) { fdb.exec('ROLLBACK'); throw e; }
    return ok(201, { id: invId, cap: capNow(uid), count: ids.length, total: rows.reduce((a, v) => a + v.amount, 0), budget: budgetAlert(uid, rows[0].category_id, rows[0].day), spend: spendWarn(uid, rows[0].account_id), items: ids.map(id => txView(own('fin_tx', id, uid))) });
  }
  // Lần 122: danh sách hóa đơn (tab Hóa đơn ở trang Giao dịch): lọc theo tháng / tài khoản / từ khóa (nơi mua hoặc tên món); mỗi hóa đơn kèm các giao dịch của nó
  if (p === '/api/fin/invoices' && m === 'GET') {
    const w = ['i.user_id = ?'], a = [uid];
    if (MONTH_RE.test(q.get('month') || '')) { w.push('i.day >= ? AND i.day < ?'); a.push(q.get('month') + '-01', shiftMonth(q.get('month'), 1) + '-01'); }
    if (+q.get('account')) { w.push('EXISTS (SELECT 1 FROM fin_tx t WHERE t.invoice_id = i.id AND t.account_id = ?)'); a.push(+q.get('account')); }
    if (q.get('q')) { const k = '%' + clean(q.get('q'), 100).replace(/[%_]/g, '') + '%'; w.push('(i.place LIKE ? OR EXISTS (SELECT 1 FROM fin_tx t WHERE t.invoice_id = i.id AND t.note LIKE ?))'); a.push(k, k); }
    const limit = Math.min(Math.max(+q.get('limit') || 50, 1), 200), offset = Math.max(+q.get('offset') || 0, 0);
    const total = fdb.prepare(`SELECT COUNT(*) AS c FROM fin_invoices i WHERE ${w.join(' AND ')}`).get(...a).c;
    const heads = fdb.prepare(`SELECT i.* FROM fin_invoices i WHERE ${w.join(' AND ')} ORDER BY i.day DESC, i.tm DESC, i.id DESC LIMIT ? OFFSET ?`).all(...a, limit, offset);
    const byInv = new Map(heads.map(h => [h.id, []]));
    if (heads.length) for (const t of fdb.prepare(`SELECT * FROM fin_tx WHERE user_id = ? AND invoice_id IN (${heads.map(() => '?').join(',')}) ORDER BY id`).all(uid, ...heads.map(h => h.id))) byInv.get(t.invoice_id).push(txView(t));
    return ok(200, { total, items: heads.map(h => { const its = byInv.get(h.id); return { id: h.id, place: h.place, day: h.day, tm: h.tm, createdAt: h.created_at, accountId: its[0] ? its[0].accountId : null, categoryId: its[0] ? its[0].categoryId : null, count: its.length, total: its.reduce((s2, x) => s2 + x.amount, 0), items: its }; }) });
  }
  const im = p.match(/^\/api\/fin\/invoices\/(\d+)$/);
  if (im && m === 'DELETE') { // xóa hóa đơn = xóa luôn các giao dịch của nó (số dư tự tính lại)
    const inv = own('fin_invoices', im[1], uid); if (!inv) return ok(404, { error: 'Không tìm thấy hóa đơn' });
    fdb.prepare('DELETE FROM fin_save WHERE user_id = ? AND tx_id IN (SELECT id FROM fin_tx WHERE user_id = ? AND invoice_id = ?)').run(uid, uid, inv.id);   // trả lại phần đã trừ tiết kiệm của các món khoản lớn
    const n = fdb.prepare('DELETE FROM fin_tx WHERE user_id = ? AND invoice_id = ?').run(uid, inv.id).changes;
    fdb.prepare('DELETE FROM fin_invoices WHERE id = ? AND user_id = ?').run(inv.id, uid);
    return ok(200, { deleted: inv.id, count: n });
  }
  const tm = p.match(/^\/api\/fin\/tx\/(\d+)$/);
  if (tm) {
    const cur = own('fin_tx', tm[1], uid); if (!cur) return ok(404, { error: 'Không tìm thấy giao dịch' });
    if (m === 'PATCH') {
      const v = cleanTx(await readBody(req), uid, cur);
      fdb.exec('BEGIN');
      try {
        fdb.prepare('UPDATE fin_tx SET kind = ?, amount = ?, day = ?, account_id = ?, to_account_id = ?, category_id = ?, source_id = ?, note = ?, quantity = ?, place = ?, tm = ?, big = ?, big_kind = ?, updated_at = ? WHERE id = ? AND user_id = ?')
          .run(v.kind, v.amount, v.day, v.account_id, v.to_account_id, v.category_id, v.source_id, v.note, v.quantity, v.place, v.tm, v.big, v.big_kind, Date.now(), cur.id, uid);
        syncBig(uid, cur.id, v); fdb.exec('COMMIT');
      } catch (e) { fdb.exec('ROLLBACK'); throw e; }
      return ok(200, { ...txView(own('fin_tx', cur.id, uid)), cap: v.kind === 'out' ? capNow(uid) : null, budget: v.kind === 'out' ? budgetAlert(uid, v.category_id, v.day) : null, spend: v.kind === 'out' || v.kind === 'move' ? spendWarn(uid, v.account_id) : null });
    }
    if (m === 'DELETE') { fdb.prepare('DELETE FROM fin_save WHERE tx_id = ? AND user_id = ?').run(cur.id, uid); fdb.prepare('DELETE FROM fin_tx WHERE id = ? AND user_id = ?').run(cur.id, uid); pruneInvoices(uid); return ok(200, { deleted: cur.id }); }
  }

  // ----- So sánh tháng với tháng trước / năm với năm trước (Lần 224) -----
  if (p === '/api/fin/compare' && m === 'GET') {
    const mode = q.get('mode') === 'year' ? 'year' : 'month', per0 = q.get('p') || '', nowD = new Date();
    const per = mode === 'year' ? (/^\d{4}$/.test(per0) ? per0 : String(nowD.getFullYear())) : (MONTH_RE.test(per0) ? per0 : monthOf(nowD.getFullYear(), nowD.getMonth() + 1));
    const prev = mode === 'year' ? String(+per - 1) : shiftMonth(per, -1);
    const agg = x => { const [a, b] = mode === 'year' ? [x + '-01-01', (+x + 1) + '-01-01'] : [x + '-01', shiftMonth(x, 1) + '-01'];
      const rows = fdb.prepare("SELECT kind, category_id AS c, SUM(amount) AS s, COUNT(*) AS n FROM fin_tx WHERE user_id = ? AND day >= ? AND day < ? AND kind IN ('in', 'out') GROUP BY kind, category_id").all(uid, a, b);
      return { in: rows.filter(r => r.kind === 'in').reduce((t, r) => t + r.s, 0), out: rows.filter(r => r.kind === 'out').reduce((t, r) => t + r.s, 0), byCat: rows.filter(r => r.kind === 'out').map(r => ({ categoryId: r.c || null, total: r.s })) }; };
    return ok(200, { mode, cur: per, prev, a: agg(per), b: agg(prev) });
  }
  // ----- Khoản vay cả hai chiều (Lần 224) -----
  if (p === '/api/fin/loans' && m === 'POST') {
    if (fdb.prepare('SELECT COUNT(*) AS c FROM fin_loans WHERE user_id = ?').get(uid).c >= 200) return ok(400, { error: 'Tối đa 200 khoản vay' });
    const d = await readBody(req), dir = d.dir === 'owed' ? 'owed' : 'owe', person = clean(d.person, 60), amount = money(d.amount), day = d.day ? String(d.day) : todayStr(), due = d.due ? String(d.due) : '';
    if (!person) return ok(400, { error: dir === 'owe' ? 'Hãy ghi tên người cho bạn vay' : 'Hãy ghi tên người vay của bạn' });
    if (!dayOk(day)) return ok(400, { error: 'Ngày vay không hợp lệ' }); if (due && (!dayOk(due) || due < day)) return ok(400, { error: 'Ngày hẹn phải sau ngày vay' });
    const acc = d.account_id ? own('fin_accounts', d.account_id, uid) : null; if (d.account_id && !acc) return ok(400, { error: 'Tài khoản không hợp lệ' });
    fdb.exec('BEGIN');
    try {
      const txId = acc ? recordAdj(uid, acc.id, dir === 'owe' ? amount : -amount, day, dir === 'owe' ? `Vay của ${person}` : `Cho ${person} vay`) : null;
      const id = fdb.prepare('INSERT INTO fin_loans (user_id, dir, person, principal, day, due, note, tx_id, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(uid, dir, person, amount, day, due, clean(d.note, 200), txId, Date.now()).lastInsertRowid;
      fdb.exec('COMMIT'); return ok(201, { id });
    } catch (e) { fdb.exec('ROLLBACK'); throw e; }
  }
  const lpm = p.match(/^\/api\/fin\/loans\/pay\/(\d+)$/);
  if (lpm && m === 'DELETE') { // hoàn tác một lần trả / thu (xóa luôn giao dịch đã ghi)
    const x = own('fin_loan_pay', lpm[1], uid); if (!x) return ok(404, { error: 'Không tìm thấy' });
    if (x.tx_id) fdb.prepare('DELETE FROM fin_tx WHERE id = ? AND user_id = ?').run(x.tx_id, uid);
    fdb.prepare('DELETE FROM fin_loan_pay WHERE id = ? AND user_id = ?').run(x.id, uid); return ok(200, { deleted: x.id });
  }
  const lm = p.match(/^\/api\/fin\/loans\/(\d+)(\/pay)?$/);
  if (lm) {
    const l = own('fin_loans', lm[1], uid); if (!l) return ok(404, { error: 'Không tìm thấy khoản vay' });
    if (lm[2] && m === 'POST') { // trả nợ (tôi nợ) / thu nợ (nợ tôi)
      const d = await readBody(req), paid = loanPaid(uid, l.id), amount = money(d.amount), day = d.day ? String(d.day) : todayStr();
      if (!dayOk(day)) return ok(400, { error: 'Ngày không hợp lệ' });
      if (amount > l.principal - paid) return ok(400, { error: `Khoản này chỉ còn ${(l.principal - paid).toLocaleString('vi-VN')} ₫.` });
      const acc = d.account_id ? own('fin_accounts', d.account_id, uid) : null; if (d.account_id && !acc) return ok(400, { error: 'Tài khoản không hợp lệ' });
      fdb.exec('BEGIN');
      try {
        const txId = acc ? recordAdj(uid, acc.id, l.dir === 'owe' ? -amount : amount, day, l.dir === 'owe' ? `Trả nợ ${l.person}` : `${l.person} trả nợ`) : null;
        fdb.prepare('INSERT INTO fin_loan_pay (user_id, loan_id, amount, day, tx_id, created_at) VALUES (?,?,?,?,?,?)').run(uid, l.id, amount, day, txId, Date.now());
        fdb.exec('COMMIT'); return ok(201, { remaining: l.principal - paid - amount });
      } catch (e) { fdb.exec('ROLLBACK'); throw e; }
    }
    if (m === 'PATCH') { // chỉ sửa người, ngày hẹn, ghi chú (số gốc muốn đổi thì xóa và tạo lại)
      const d = await readBody(req), person = clean('person' in d ? d.person : l.person, 60), due = 'due' in d ? String(d.due || '') : l.due;
      if (!person) return ok(400, { error: 'Hãy ghi tên' }); if (due && (!dayOk(due) || due < l.day)) return ok(400, { error: 'Ngày hẹn phải sau ngày vay' });
      fdb.prepare('UPDATE fin_loans SET person = ?, due = ?, note = ? WHERE id = ? AND user_id = ?').run(person, due, clean('note' in d ? d.note : l.note, 200), l.id, uid); return ok(200, { id: l.id });
    }
    if (m === 'DELETE') { // xóa khoản vay + các giao dịch đã ghi cho nó
      fdb.exec('BEGIN');
      try {
        for (const r of fdb.prepare('SELECT tx_id FROM fin_loan_pay WHERE user_id = ? AND loan_id = ? AND tx_id IS NOT NULL').all(uid, l.id)) fdb.prepare('DELETE FROM fin_tx WHERE id = ? AND user_id = ?').run(r.tx_id, uid);
        if (l.tx_id) fdb.prepare('DELETE FROM fin_tx WHERE id = ? AND user_id = ?').run(l.tx_id, uid);
        fdb.prepare('DELETE FROM fin_loan_pay WHERE user_id = ? AND loan_id = ?').run(uid, l.id); fdb.prepare('DELETE FROM fin_loans WHERE id = ? AND user_id = ?').run(l.id, uid);
        fdb.exec('COMMIT'); return ok(200, { deleted: l.id });
      } catch (e) { fdb.exec('ROLLBACK'); throw e; }
    }
  }
  // ----- Mốc chi tiêu tháng (Lần 389): đặt / bỏ mốc (month '' = mọi tháng, 'YYYY-MM' = riêng tháng đó); amount trống / 0 = bỏ -----
  if (p === '/api/fin/cap' && m === 'POST') {
    const d = await readBody(req), month = d.month ? String(d.month) : '';
    if (month && !MONTH_RE.test(month)) return ok(400, { error: 'Tháng không hợp lệ' });
    const raw = String(d.amount ?? '').replace(/[.,\s₫]/g, '');
    if (raw === '' || raw === '0') fdb.prepare('DELETE FROM fin_cap WHERE user_id = ? AND month = ?').run(uid, month);
    else fdb.prepare('INSERT INTO fin_cap (user_id, month, amount) VALUES (?,?,?) ON CONFLICT (user_id, month) DO UPDATE SET amount = excluded.amount').run(uid, month, money(raw));
    return ok(200, { cap: capView(uid, MONTH_RE.test(String(d.view || '')) ? d.view : (month || todayStr().slice(0, 7))) });
  }
  // ----- Tiết kiệm trong cùng tài khoản (Lần 223): gửi vào / rút về; số dư tài khoản không đổi -----
  if (p === '/api/fin/save' && m === 'POST') {
    const d = await readBody(req), acc = own('fin_accounts', d.account_id, uid); if (!acc) return ok(400, { error: 'Hãy chọn tài khoản' });
    const dir = d.mode === 'out' ? -1 : 1, amount = money(d.amount), day = d.day ? String(d.day) : todayStr(); if (!dayOk(day)) return ok(400, { error: 'Ngày không hợp lệ' });
    let goal = null; if (d.goal_id) { goal = own('fin_goals', d.goal_id, uid); if (!goal) return ok(400, { error: 'Mục tiêu không hợp lệ' }); }
    const saved = savedMap(uid).get(acc.id) || 0, bal = balances(uid).get(acc.id) || 0;
    if (dir > 0 && amount > Math.max(0, bal - saved)) return ok(400, { error: `Phần chi tiêu của tài khoản chỉ còn ${Math.max(0, bal - saved).toLocaleString('vi-VN')} ₫, không gửi thêm được.` });
    if (dir < 0 && amount > saved) return ok(400, { error: `Tiết kiệm của tài khoản chỉ có ${saved.toLocaleString('vi-VN')} ₫.` });
    if (dir < 0 && goal && amount > goalSaved(uid, goal.id)) return ok(400, { error: `Mục tiêu "${goal.name}" chỉ có ${goalSaved(uid, goal.id).toLocaleString('vi-VN')} ₫.` });
    const id = fdb.prepare('INSERT INTO fin_save (user_id, account_id, goal_id, amount, day, note, created_at) VALUES (?,?,?,?,?,?,?)').run(uid, acc.id, goal ? goal.id : null, dir * amount, day, clean(d.note, 200), Date.now()).lastInsertRowid;
    return ok(201, { id });
  }
  const svm = p.match(/^\/api\/fin\/save\/(\d+)$/);
  if (svm && m === 'DELETE') { // hoàn tác một lần gửi / rút — không được làm tiết kiệm (của tài khoản hoặc của mục tiêu) âm
    const x = own('fin_save', svm[1], uid); if (!x) return ok(404, { error: 'Không tìm thấy' });
    if (x.tx_id) return ok(400, { error: 'Dòng rút này do một khoản chi lớn tạo ra. Hãy sửa hoặc xóa khoản chi đó (bỏ dấu "Khoản lớn") để hoàn lại.' });
    if (x.amount > 0 && (savedMap(uid).get(x.account_id) || 0) - x.amount < 0) return ok(400, { error: 'Không hoàn tác được: đã rút phần tiết kiệm này ra rồi. Hãy hoàn tác các lần rút trước.' });
    if (x.amount > 0 && x.goal_id && goalSaved(uid, x.goal_id) - x.amount < 0) return ok(400, { error: 'Không hoàn tác được: mục tiêu này đã rút phần tiền đó ra rồi.' });
    fdb.prepare('DELETE FROM fin_save WHERE id = ? AND user_id = ?').run(x.id, uid);
    return ok(200, { deleted: x.id });
  }
  const gm = p.match(/^\/api\/fin\/goals(?:\/(\d+))?$/);
  if (gm) {
    const body = (d, cur) => { const v = { name: clean('name' in d ? d.name : cur && cur.name, 60), target: money('target' in d ? d.target : cur && cur.target), deadline: String('deadline' in d ? d.deadline || '' : cur ? cur.deadline : '') };
      if (!v.name) throw fail('Hãy ghi tên mục tiêu'); if (v.deadline && !dayOk(v.deadline)) throw fail('Hạn không hợp lệ'); return v; };
    if (!gm[1] && m === 'POST') {
      if (fdb.prepare('SELECT COUNT(*) AS c FROM fin_goals WHERE user_id = ?').get(uid).c >= 20) return ok(400, { error: 'Tối đa 20 mục tiêu' });
      const v = body(await readBody(req)); return ok(201, { id: fdb.prepare('INSERT INTO fin_goals (user_id, name, target, deadline, created_at) VALUES (?,?,?,?,?)').run(uid, v.name, v.target, v.deadline, Date.now()).lastInsertRowid });
    }
    const g = gm[1] ? own('fin_goals', gm[1], uid) : null; if (gm[1] && !g) return ok(404, { error: 'Không tìm thấy mục tiêu' });
    if (g && m === 'PATCH') { const v = body(await readBody(req), g); fdb.prepare('UPDATE fin_goals SET name = ?, target = ?, deadline = ? WHERE id = ? AND user_id = ?').run(v.name, v.target, v.deadline, g.id, uid); return ok(200, { id: g.id }); }
    if (g && m === 'DELETE') { fdb.prepare('UPDATE fin_save SET goal_id = NULL WHERE user_id = ? AND goal_id = ?').run(uid, g.id); fdb.prepare('DELETE FROM fin_goals WHERE id = ? AND user_id = ?').run(g.id, uid); return ok(200, { deleted: g.id }); }  // tiền đã gửi vẫn ở phần tiết kiệm, chỉ không gắn mục tiêu nào
  }
  // ----- Ngân sách theo mục chi (Lần 222): đặt nhiều mục một lúc; số tiền trống / 0 = bỏ ngân sách của mục đó -----
  if (p === '/api/fin/budgets' && m === 'POST') {
    const d = await readBody(req), month = d.month ? String(d.month) : '';
    if (month && !MONTH_RE.test(month)) return ok(400, { error: 'Tháng không hợp lệ' });
    const items = Array.isArray(d.items) ? d.items.slice(0, 80) : [];
    fdb.exec('BEGIN');
    try {
      for (const it of items) {
        const c = own('fin_categories', it && it.category_id, uid); if (!c) continue;
        const raw = String(it.amount ?? '').replace(/[.,\s₫]/g, '');
        if (raw === '' || raw === '0') fdb.prepare('DELETE FROM fin_budgets WHERE user_id = ? AND category_id = ? AND month = ?').run(uid, c.id, month);
        else fdb.prepare('INSERT INTO fin_budgets (user_id, category_id, month, amount) VALUES (?,?,?,?) ON CONFLICT (user_id, category_id, month) DO UPDATE SET amount = excluded.amount').run(uid, c.id, month, money(raw));
      }
      fdb.exec('COMMIT');
    } catch (e) { fdb.exec('ROLLBACK'); throw e; }
    return ok(200, { ok: true });
  }
  // ----- Khoản chi định kỳ (Lần 222): người dùng tự thêm, không có khoản mặc định -----
  if (p === '/api/fin/recurring' && m === 'POST') {
    if (fdb.prepare('SELECT COUNT(*) AS c FROM fin_recurring WHERE user_id = ?').get(uid).c >= 40) return ok(400, { error: 'Tối đa 40 khoản định kỳ' });
    const v = cleanRec(await readBody(req), uid), before = dues(v, '', addDays(todayStr(), -1), 6000);   // ngày bắt đầu trong quá khứ: chỉ tính từ hôm nay, không đòi bù các kỳ đã qua
    fdb.prepare('INSERT INTO fin_recurring (user_id, kind, name, amount, account_id, category_id, place, freq, start_day, end_day, mode, active, last_done, created_at, big, goal_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(uid, v.kind, v.name, v.amount, v.account_id, v.category_id, v.place, v.freq, v.start_day, v.end_day, v.mode, v.active, before.length ? before[before.length - 1] : '', Date.now(), v.big, null);
    return ok(201, { ok: true });
  }
  const rcm = p.match(/^\/api\/fin\/recurring\/(\d+)(?:\/(confirm|skip))?$/);
  if (rcm) {
    const r = own('fin_recurring', rcm[1], uid); if (!r) return ok(404, { error: 'Không tìm thấy khoản định kỳ' });
    if (rcm[2] && m === 'POST') { // xác nhận / bỏ qua kỳ đến hạn sớm nhất
      const d = await readBody(req), day = dues(r, r.last_done, todayStr(), 1)[0]; if (!day) return ok(400, { error: 'Chưa có kỳ nào đến hạn' });
      if (rcm[2] === 'confirm') {
        if (!own('fin_accounts', r.account_id, uid)) return ok(400, { error: 'Tài khoản của khoản này không còn' });
        const amount = d.amount !== undefined && d.amount !== null && d.amount !== '' ? money(d.amount) : r.amount, now = Date.now();
        postRec(uid, r, day, amount);
      }
      fdb.prepare('UPDATE fin_recurring SET last_done = ? WHERE id = ? AND user_id = ?').run(day, r.id, uid);
      return ok(200, { day, cap: capNow(uid), budget: rcm[2] === 'confirm' ? budgetAlert(uid, r.category_id, day) : null });
    }
    if (m === 'PATCH') {
      const v = cleanRec(await readBody(req), uid, r), moved = v.start_day !== r.start_day || v.freq !== r.freq;
      const b = moved ? dues(v, '', addDays(todayStr(), -1), 6000) : null, last = moved ? (b.length ? b[b.length - 1] : '') : r.last_done;
      fdb.prepare('UPDATE fin_recurring SET name = ?, amount = ?, account_id = ?, category_id = ?, place = ?, freq = ?, start_day = ?, end_day = ?, mode = ?, active = ?, big = ?, last_done = ? WHERE id = ? AND user_id = ?')
        .run(v.name, v.amount, v.account_id, v.category_id, v.place, v.freq, v.start_day, v.end_day, v.mode, v.active, v.big, last, r.id, uid);
      return ok(200, { id: r.id });
    }
    if (m === 'DELETE') { fdb.prepare('DELETE FROM fin_recurring WHERE id = ? AND user_id = ?').run(r.id, uid); return ok(200, { deleted: r.id }); }
  }

  // ----- Tài khoản (ngân hàng 1–3 + ví tiền mặt 0–1) -----
  if (p === '/api/fin/accounts' && m === 'POST') {
    const d = await readBody(req), n = fdb.prepare('SELECT COUNT(*) AS c FROM fin_accounts WHERE user_id = ?').get(uid).c;
    const kind = d.kind === 'cash' ? 'cash' : 'bank', nk = fdb.prepare('SELECT COUNT(*) AS c FROM fin_accounts WHERE user_id = ? AND kind = ?').get(uid, kind).c;
    if (kind === 'cash' ? nk >= 1 : nk >= MAX_ACCOUNTS) return ok(400, { error: kind === 'cash' ? 'Bạn đã có ví tiền mặt.' : `Tối đa ${MAX_ACCOUNTS} tài khoản ngân hàng.` });
    const name = clean(d.name, 40); if (!name) return ok(400, { error: kind === 'cash' ? 'Hãy ghi tên ví (VD: Tiền mặt)' : 'Hãy ghi tên tài khoản (VD: Vietcombank)' });
    const last4 = kind === 'cash' ? '' : clean(d.last4, 4); if (last4 && !/^\d{4}$/.test(last4)) return ok(400, { error: '4 số cuối phải là 4 chữ số' });
    const id = fdb.prepare('INSERT INTO fin_accounts (user_id, name, last4, color, opening, sort, created_at, kind) VALUES (?,?,?,?,?,?,?,?)')
      .run(uid, name, last4, pick(d.color, COLORS, COLORS[n % COLORS.length]), money(d.opening ?? 0, { signed: true, zero: true }), n, Date.now(), kind).lastInsertRowid;
    // Mục chi mặc định: đã có mục cùng tên (từ tài khoản khác) → chỉ bật mục đó cho tài khoản mới; chưa có → tạo. Lần đầu (tài khoản thứ nhất) mới tạo đủ 5 mục
    const mine = fdb.prepare('SELECT id, name FROM fin_categories WHERE user_id = ?').all(uid);
    if (!mine.length) DEF_CATS.forEach(([c, i, col], k) => mine.push({ id: fdb.prepare('INSERT INTO fin_categories (user_id, account_id, name, icon, color, sort) VALUES (?, 0, ?, ?, ?, ?)').run(uid, c, i, col, k).lastInsertRowid, name: c }));
    const subId = (subCat(uid) || {}).id;   // mục "Subscription" chỉ gắn một ngân hàng: không tự bật cho tài khoản mới
    mine.forEach(c => { if (c.id !== subId) fdb.prepare('INSERT OR IGNORE INTO fin_cat_accounts (category_id, account_id) VALUES (?, ?)').run(c.id, id); }); // tài khoản mới: hiện mọi mục đang có
    return ok(201, { id });
  }
  const acm = p.match(/^\/api\/fin\/accounts\/(\d+)(\/adjust)?$/);
  if (acm) {
    const a = own('fin_accounts', acm[1], uid); if (!a) return ok(404, { error: 'Không tìm thấy tài khoản' });
    if (acm[2] && m === 'POST') { // điều chỉnh số dư cho khớp thực tế: tạo giao dịch "điều chỉnh" (không tính vào thu / chi)
      const d = await readBody(req), want = money(d.balance, { signed: true, zero: true }), diff = want - (balances(uid).get(a.id) || 0);
      if (!diff) return ok(200, { diff: 0 });
      const now = Date.now(), t = new Date(), day = `${monthOf(t.getFullYear(), t.getMonth() + 1)}-${String(t.getDate()).padStart(2, '0')}`;
      fdb.prepare("INSERT INTO fin_tx (user_id, kind, amount, day, account_id, note, created_at, updated_at) VALUES (?, 'adjust', ?, ?, ?, ?, ?, ?)").run(uid, diff, day, a.id, clean(d.note, 200) || 'Điều chỉnh số dư', now, now);
      return ok(200, { diff });
    }
    if (m === 'PATCH') {
      const d = await readBody(req), v = { name: a.name, last4: a.last4, color: a.color, opening: a.opening, sort: a.sort };
      if ('name' in d) { v.name = clean(d.name, 40); if (!v.name) return ok(400, { error: 'Hãy ghi tên tài khoản' }); }
      if ('last4' in d && a.kind !== 'cash') { v.last4 = clean(d.last4, 4); if (v.last4 && !/^\d{4}$/.test(v.last4)) return ok(400, { error: '4 số cuối phải là 4 chữ số' }); }
      if ('color' in d) v.color = pick(d.color, COLORS, a.color);
      if ('opening' in d) v.opening = money(d.opening, { signed: true, zero: true });
      if ('sort' in d) v.sort = Math.max(0, Math.min(99, +d.sort | 0));
      fdb.prepare('UPDATE fin_accounts SET name = ?, last4 = ?, color = ?, opening = ?, sort = ? WHERE id = ? AND user_id = ?').run(v.name, v.last4, v.color, v.opening, v.sort, a.id, uid);
      return ok(200, { id: a.id });
    }
    if (m === 'DELETE') { // xóa tài khoản: xóa luôn mục chi và mọi giao dịch của nó (kể cả chuyển đến / đi)
      fdb.prepare('DELETE FROM fin_tx WHERE user_id = ? AND (account_id = ? OR to_account_id = ?)').run(uid, a.id, a.id); pruneInvoices(uid);
      fdb.prepare('DELETE FROM fin_recurring WHERE user_id = ? AND account_id = ?').run(uid, a.id);
      fdb.prepare('DELETE FROM fin_save WHERE user_id = ? AND account_id = ?').run(uid, a.id);
      fdb.prepare('DELETE FROM fin_cat_accounts WHERE account_id = ?').run(a.id); // mục chi dùng chung: chỉ bỏ liên kết, mục vẫn còn
      fdb.prepare('DELETE FROM fin_accounts WHERE id = ? AND user_id = ?').run(a.id, uid);
      return ok(200, { deleted: a.id });
    }
  }

  // ----- Mục chi (dùng chung, chọn tài khoản hiện mục — Lần 97) / nguồn thu. Cùng tên (không phân biệt hoa thường) = cùng mục: thêm trùng → bật thêm, đổi tên trùng → gộp -----
  const sm = p.match(/^\/api\/fin\/(categories|sources)(?:\/(\d+))?$/);
  if (sm) {
    const cat = sm[1] === 'categories', table = cat ? 'fin_categories' : 'fin_sources', d = m === 'GET' || m === 'DELETE' ? {} : await readBody(req);
    if (!sm[2] && m === 'POST') {
      const name = clean(d.name, 40); if (!name) return ok(400, { error: 'Hãy ghi tên' });
      const same = fdb.prepare(`SELECT id, name FROM ${table} WHERE user_id = ?`).all(uid).find(x => nameKey(x.name) === nameKey(name));
      if (cat) {
        const accs = accIds(d.account_ids, uid); if (!accs.length) return ok(400, { error: 'Hãy chọn ít nhất một tài khoản dùng mục này' });
        if (same && (subCat(uid) || {}).id === same.id) return ok(400, { error: `Đã có mục "${same.name}" (dành cho subscription, chỉ một tài khoản ngân hàng). Đổi tài khoản trả ở chính mục đó.` });
        if (same) { setLinks(same.id, accs, true); return ok(200, { id: same.id, merged: true, name: same.name }); } // đã có mục cùng tên → bật thêm cho các tài khoản đã chọn
        const n = fdb.prepare('SELECT COUNT(*) AS c FROM fin_categories WHERE user_id = ?').get(uid).c; if (n >= 60) return ok(400, { error: 'Tối đa 60 mục chi' });
        const id = fdb.prepare('INSERT INTO fin_categories (user_id, account_id, name, icon, color, sort) VALUES (?, 0, ?, ?, ?, ?)').run(uid, name, pick(d.icon, ICONS, 'ellipsis'), pick(d.color, COLORS, COLORS[n % COLORS.length]), n).lastInsertRowid;
        setLinks(id, accs);
        return ok(201, { id });
      }
      if (same) return ok(200, { id: same.id, merged: true, name: same.name });
      const n = fdb.prepare('SELECT COUNT(*) AS c FROM fin_sources WHERE user_id = ?').get(uid).c; if (n >= 40) return ok(400, { error: 'Tối đa 40 nguồn thu' });
      return ok(201, { id: fdb.prepare('INSERT INTO fin_sources (user_id, name, icon, sort) VALUES (?,?,?,?)').run(uid, name, pick(d.icon, ICONS, 'coins'), n).lastInsertRowid });
    }
    const x = own(table, sm[2], uid); if (!x) return ok(404, { error: 'Không tìm thấy' });
    if (m === 'PATCH') {
      const name = 'name' in d ? clean(d.name, 40) : x.name; if (!name) return ok(400, { error: 'Hãy ghi tên' });
      const icon = 'icon' in d ? pick(d.icon, ICONS, x.icon) : x.icon, sort = 'sort' in d ? Math.max(0, Math.min(99, +d.sort | 0)) : x.sort;
      const accs = cat && 'account_ids' in d ? accIds(d.account_ids, uid) : null;
      if (accs && !accs.length) return ok(400, { error: 'Hãy chọn ít nhất một tài khoản dùng mục này' });
      const isSub = cat && x.special === 'sub';
      if (isSub && accs && (accs.length !== 1 || (own('fin_accounts', accs[0], uid) || {}).kind !== 'bank')) return ok(400, { error: `Mục "${x.name}" dành cho subscription: chọn đúng MỘT tài khoản ngân hàng (subscription sẽ trừ tiền ở tài khoản đó).` });
      const same = fdb.prepare(`SELECT id, name, ${cat ? 'special' : "'' AS special"} FROM ${table} WHERE user_id = ? AND id <> ?`).all(uid, x.id).find(y => nameKey(y.name) === nameKey(name));
      if (same && (isSub || same.special === 'sub')) return ok(400, { error: 'Mục dành cho subscription không gộp được với mục khác: hãy chọn tên khác.' });
      if (same) { // đổi thành tên của mục / nguồn khác → gộp vào đó
        fdb.exec('BEGIN'); try { if (accs) setLinks(x.id, accs); mergeInto(table, uid, x.id, same.id); fdb.exec('COMMIT'); } catch (e) { fdb.exec('ROLLBACK'); throw e; }
        return ok(200, { id: same.id, merged: true, name: same.name });
      }
      if (cat) { fdb.prepare('UPDATE fin_categories SET name = ?, icon = ?, color = ?, sort = ? WHERE id = ? AND user_id = ?').run(name, icon, 'color' in d ? pick(d.color, COLORS, x.color) : x.color, sort, x.id, uid); if (accs) setLinks(x.id, accs);
        if (isSub && accs) fdb.prepare("UPDATE fin_recurring SET account_id = ? WHERE user_id = ? AND kind = 'sub'").run(accs[0], uid); }   // đổi ngân hàng trả → mọi subscription trừ ở ngân hàng mới
      else fdb.prepare('UPDATE fin_sources SET name = ?, icon = ?, sort = ? WHERE id = ? AND user_id = ?').run(name, icon, sort, x.id, uid);
      return ok(200, { id: x.id });
    }
    if (m === 'DELETE' && cat && x.special === 'sub' && fdb.prepare("SELECT 1 FROM fin_recurring WHERE user_id = ? AND kind = 'sub'").get(uid)) return ok(400, { error: `Còn subscription dùng mục "${x.name}": xóa các subscription trước.` });
    if (m === 'DELETE') { // giao dịch đã gắn mục / nguồn này vẫn giữ, chuyển thành "Chưa phân loại"
      fdb.prepare(`UPDATE fin_tx SET ${cat ? 'category_id' : 'source_id'} = NULL WHERE user_id = ? AND ${cat ? 'category_id' : 'source_id'} = ?`).run(uid, x.id);
      if (cat) { fdb.prepare('DELETE FROM fin_cat_accounts WHERE category_id = ?').run(x.id); fdb.prepare('DELETE FROM fin_budgets WHERE user_id = ? AND category_id = ?').run(uid, x.id); fdb.prepare('UPDATE fin_recurring SET category_id = NULL WHERE user_id = ? AND category_id = ?').run(uid, x.id); }
      fdb.prepare(`DELETE FROM ${table} WHERE id = ? AND user_id = ?`).run(x.id, uid);
      return ok(200, { deleted: x.id });
    }
  }
  return ok(404, { error: 'Không có API này' });
}

/** Lần 145 (chuyển công tác): gán lại CHỦ SỞ HỮU toàn bộ dữ liệu QLCT từ tài khoản cũ sang tài khoản mới. Chỉ đổi cột user_id ở máy chủ, KHÔNG đọc nội dung (kể cả người gọi hàm).
 *  Tài khoản mới phải chưa có giao dịch / tài khoản tiền (chỉ có danh mục mặc định tự sinh thì được: xóa đi, lấy dữ liệu cũ). Trả { ok: true } | { error } */
function transferOwner(from, to) {
  const T = ['fin_accounts', 'fin_categories', 'fin_sources', 'fin_tx', 'fin_invoices', 'fin_budgets', 'fin_cap', 'fin_recurring', 'fin_save', 'fin_goals', 'fin_loans', 'fin_loan_pay'], has = (id, t) => !!fdb.prepare(`SELECT 1 FROM ${t} WHERE user_id = ? LIMIT 1`).get(id);
  if (!T.some(t => has(from, t)) && !accessOf(from)) return { error: 'Tài khoản cũ chưa dùng Quản lý chi tiêu, không có gì để chuyển.' };
  if (has(to, 'fin_tx') || has(to, 'fin_accounts')) return { error: 'Tài khoản mới đã có dữ liệu Quản lý chi tiêu — không chuyển đè được.' };
  fdb.exec('BEGIN');
  try {
    for (const t of ['fin_categories', 'fin_sources', 'fin_invoices', 'fin_budgets', 'fin_cap', 'fin_recurring', 'fin_save', 'fin_goals', 'fin_loans', 'fin_loan_pay', 'fin_profile', 'fin_access']) fdb.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(to);   // danh mục mặc định tự sinh của tài khoản mới
    for (const t of [...T, 'fin_profile', 'fin_access']) fdb.prepare(`UPDATE ${t} SET user_id = ? WHERE user_id = ?`).run(to, from);
    fdb.exec('COMMIT');
  } catch (e) { fdb.exec('ROLLBACK'); throw e; }
  return { ok: true };
}
const accessStatus = uid => (accessOf(uid) || {}).status || 'none';
module.exports = { handle, card, incomeOptions, addIncome, allowed, stateFor, setAccess, transferOwner, hasData, accessStatus, FILE, COLORS, ICONS };
