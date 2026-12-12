// server/migrate-qlts.js — QLTS (Lần 195, đợt A bước 2): bảng tài sản + chuyển chứng thư số từ bảng cts sang assets / asset_cks MỘT lần.
// Thiết kế: project note/DESIGN-qlts.md mục 3, 9, 13c. Chỉ chạy khi cfg.QLTS bật (assets.js gọi lúc khởi động). Chạy tay trên bản sao:
//   set DATA_DIR=D:\BIT-Sites\project-91\TestDB\<bản sao> && node migrate-qlts.js        (in số dòng; chạy lại không sinh trùng)
// Nguyên tắc: (1) MỘT giao dịch — lỗi giữa chừng thì không đổi gì; (2) giữ nguyên id (assets.id = cts.id) và mọi giá trị; (3) chữ ký số KHÔNG được cấp mã tài sản
// (assets.code = mã thiết bị do Cục Chứng thực số cấp, có thể trống); (4) bảng cts đổi tên thành cts_legacy (chỉ đọc, không code nào dùng) — giữ tới khi người dùng xác nhận;
// (5) mỗi chứng thư một sự kiện "nhập từ dữ liệu cũ"; (6) phân nhóm "cks" một lần cho người đang dùng chức năng chứng thư (lĩnh vực CTS + quản trị viên có lĩnh vực đó trong phạm vi).
// Cột cts.minutes (rất cũ, mã biên bản nay do web tự sinh) KHÔNG chuyển: kiểm tra trước là rỗng ở mọi dòng, không rỗng thì dừng.
const cfg = require('./config-server'), auth = require('./auth'), { db, hasTable, setMeta } = require('./db');
const adb = auth.adb;

const GROUPS = [['cks', 'Chứng thư chữ ký số', 1, 1], ['device', 'Thiết bị điện tử', 2, 0], ['other', 'Tài sản khác', 3, 0]];   // [khóa, tên, thứ tự, nhạy cảm]
/** Cột riêng của chứng thư (ngoài các cột chung ở assets: tên, mã thiết bị = assets.code, ghi chú, tổ chức, ngày tạo / sửa) */
const CKS_COLS = ['code', 'password', 'issuer', 'doc', 'doc_date', 'received', 'handover', 'manager', 'type', 'state', 'hstate', 'legacy_minutes'];

/** Tách "<số> ngày d/m/yyyy" trong asset_cks.doc thành doc + doc_date (chỉ dòng chưa có doc_date; ngày không hợp lệ thì để nguyên) */
function splitDocDates(log = console.log) {
  const re = /^(.*?)[\s,;–-]*ngày\s+(\d{1,2})\s*[\/.-]\s*(\d{1,2})\s*[\/.-]\s*(\d{4})\s*$/i;
  const rows = db.prepare("SELECT asset_id, doc FROM asset_cks WHERE doc_date = '' AND doc <> ''").all(), up = db.prepare('UPDATE asset_cks SET doc = ?, doc_date = ? WHERE asset_id = ?');
  let n = 0;
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const m = re.exec(r.doc.normalize('NFC').trim()); if (!m || !m[1].trim()) continue;
      const y = +m[4], mo = +m[3], d = +m[2], t = new Date(Date.UTC(y, mo - 1, d));
      if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) continue;
      up.run(m[1].trim(), `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`, r.asset_id); n++;
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  if (n) log(`QLTS: đã tách ngày văn bản đề nghị ra cột riêng ở ${n} chứng thư`);
  return n;
}

function ensureTables() {
  db.exec(`
  CREATE TABLE IF NOT EXISTS asset_groups (key TEXT PRIMARY KEY, name TEXT NOT NULL, sort INTEGER NOT NULL, sensitive INTEGER NOT NULL DEFAULT 0);
  -- Bảng chung của mọi tài sản. code: thiết bị / tài sản khác = mã tự sinh <mã tổ chức>-<d><m><yy>-<số 4 chữ số> (bất biến, không tái sử dụng);
  -- chữ ký số = mã thiết bị (người dùng nhập, có thể trống). status: chữ ký số = hstate nếu có, không thì state (giữ đồng bộ khi ghi)
  CREATE TABLE IF NOT EXISTS assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT, group_key TEXT NOT NULL, org_id INTEGER NOT NULL, code TEXT NOT NULL DEFAULT '', name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT '', dept_id INTEGER, holder_id INTEGER, note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, created_by INTEGER);
  CREATE INDEX IF NOT EXISTS idx_assets_org_group ON assets(org_id, group_key);
  CREATE UNIQUE INDEX IF NOT EXISTS ux_assets_org_code ON assets(org_id, code) WHERE code <> '';
  CREATE TABLE IF NOT EXISTS asset_cks (
    asset_id INTEGER PRIMARY KEY, cts_id INTEGER, code TEXT NOT NULL DEFAULT '', password TEXT NOT NULL DEFAULT '', issuer TEXT NOT NULL DEFAULT '', doc TEXT NOT NULL DEFAULT '', doc_date TEXT NOT NULL DEFAULT '',
    received TEXT NOT NULL DEFAULT '', handover TEXT NOT NULL DEFAULT '', manager TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '',
    hstate TEXT NOT NULL DEFAULT '', legacy_minutes TEXT);
  CREATE INDEX IF NOT EXISTS idx_asset_cks_manager ON asset_cks(manager);
  CREATE TABLE IF NOT EXISTS asset_device (
    asset_id INTEGER PRIMARY KEY, kind TEXT NOT NULL DEFAULT '', brand TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', serial TEXT NOT NULL DEFAULT '',
    bought TEXT NOT NULL DEFAULT '', supplier TEXT NOT NULL DEFAULT '', warranty_until TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '', mac TEXT NOT NULL DEFAULT '', config TEXT NOT NULL DEFAULT '');
  CREATE TABLE IF NOT EXISTS asset_other (
    asset_id INTEGER PRIMARY KEY, kind TEXT NOT NULL DEFAULT '', price INTEGER, in_use_from TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '');
  -- Lịch sử vòng đời + bàn giao: at = mili giây; by_user = người thao tác (NULL = hệ thống); from_text / to_text = mô tả trước → sau
  CREATE TABLE IF NOT EXISTS asset_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, asset_id INTEGER NOT NULL, org_id INTEGER NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL,
    from_text TEXT NOT NULL DEFAULT '', to_text TEXT NOT NULL DEFAULT '', minutes_code TEXT NOT NULL DEFAULT '', by_user INTEGER, note TEXT NOT NULL DEFAULT '');
  CREATE INDEX IF NOT EXISTS idx_asset_events_asset ON asset_events(asset_id, at);
  CREATE INDEX IF NOT EXISTS idx_asset_events_org ON asset_events(org_id, at);
  -- Bộ đếm số thứ tự mã tài sản của từng tổ chức (không dùng MAX + 1: số đã cấp không bao giờ cấp lại kể cả khi xóa)
  -- Lần 333: biên bản thu hồi chứng thư số (in ra ký tay). Mỗi biên bản chụp sẵn tên / đơn vị / mã thiết bị / lý do để in lại đúng như lúc lập; lý do đã dùng được lưu để gợi ý lần sau
  CREATE TABLE IF NOT EXISTS cks_recalls (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, code TEXT NOT NULL, at INTEGER NOT NULL, by_user INTEGER);
  CREATE TABLE IF NOT EXISTS cks_recall_items (recall_id INTEGER NOT NULL, asset_id INTEGER, name TEXT NOT NULL DEFAULT '', device TEXT NOT NULL DEFAULT '', manager TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '');
  CREATE INDEX IF NOT EXISTS idx_cks_recall_items ON cks_recall_items(recall_id);
  CREATE TABLE IF NOT EXISTS cks_recall_reasons (org_id INTEGER NOT NULL, text TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1, last_at INTEGER NOT NULL, PRIMARY KEY (org_id, text));
  CREATE TABLE IF NOT EXISTS asset_counters (org_id INTEGER PRIMARY KEY, next INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS org_features (org_id INTEGER NOT NULL, feature TEXT NOT NULL, enabled INTEGER NOT NULL, PRIMARY KEY (org_id, feature));`);
  // Lần 248: kiểm kê định kỳ. Mỗi đợt chụp sẵn danh sách tài sản (mã, tên, trạng thái, người giữ lúc đó) → kết quả ghi trên từng dòng; đợt đóng rồi là bản ghi lịch sử.
  // result: '' = chưa kiểm · found = có mặt · missing = không thấy · damaged = hỏng / cần xử lý · moved = sai vị trí / người giữ
  db.exec(`
  CREATE TABLE IF NOT EXISTS asset_stocktakes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, group_key TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', dept_id INTEGER,
    note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, created_by INTEGER, closed_at INTEGER, closed_by INTEGER);
  CREATE INDEX IF NOT EXISTS idx_stocktakes_org ON asset_stocktakes(org_id, group_key, created_at);
  CREATE TABLE IF NOT EXISTS asset_stocktake_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, stocktake_id INTEGER NOT NULL, asset_id INTEGER NOT NULL, code TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '',
    status_then TEXT NOT NULL DEFAULT '', holder_then TEXT NOT NULL DEFAULT '', result TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', checked_by INTEGER, checked_at INTEGER);
  CREATE UNIQUE INDEX IF NOT EXISTS ux_stocktake_item ON asset_stocktake_items(stocktake_id, asset_id);
  CREATE INDEX IF NOT EXISTS idx_stocktake_item_asset ON asset_stocktake_items(asset_id, checked_at);`);
  // Lần 248: khấu hao (đường thẳng theo tháng). price = nguyên giá, dep_years = số năm khấu hao (trống / 0 = không khấu hao), salvage = giá trị thu hồi ước tính
  const addCol = (t, c, ddl) => { if (!db.prepare(`PRAGMA table_info(${t})`).all().some(x => x.name === c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${ddl}`); };
  addCol('asset_device', 'price', 'INTEGER'); addCol('asset_device', 'in_use_from', "TEXT NOT NULL DEFAULT ''"); addCol('asset_device', 'dep_years', 'INTEGER'); addCol('asset_device', 'salvage', 'INTEGER');
  addCol('asset_other', 'dep_years', 'INTEGER'); addCol('asset_other', 'salvage', 'INTEGER');
  // Lần 440: ngày của văn bản đề nghị tách khỏi số văn bản (trước đây gõ chung "1231/SKHCN-CĐS ngày 05/05/2026"). doc = chỉ số; doc_date = YYYY-MM-DD. Chạy lại không đổi gì thêm.
  addCol('asset_cks', 'doc_date', "TEXT NOT NULL DEFAULT ''");
  splitDocDates();
  const g = db.prepare('INSERT OR IGNORE INTO asset_groups (key, name, sort, sensitive) VALUES (?, ?, ?, ?)');
  GROUPS.forEach(x => g.run(...x));
  // Phân nhóm tài sản (accounts.db, cạnh duties): ai được xem + quản lý nhóm nào. granted_by NULL = hệ thống chuyển đổi
  adb.exec('CREATE TABLE IF NOT EXISTS user_asset_groups (user_id INTEGER NOT NULL, group_key TEXT NOT NULL, granted_by INTEGER, granted_at INTEGER NOT NULL, PRIMARY KEY (user_id, group_key))');
}

/** Chuyển dữ liệu (một lần). Trả { moved, grants } hoặc null nếu đã chuyển / không có gì để chuyển */
function migrate(log = console.log) {
  ensureTables();
  let moved = null;
  if (hasTable('cts') && !hasTable('cts_legacy')) {
    const cols = db.prepare('PRAGMA table_info(cts)').all().map(c => c.name);
    if (cols.includes('minutes') && db.prepare("SELECT COUNT(*) AS c FROM cts WHERE minutes IS NOT NULL AND minutes <> ''").get().c)
      throw new Error('QLTS: cột cts.minutes còn dữ liệu — dừng chuyển đổi để không mất mã biên bản cũ (xem DESIGN-qlts.md mục 9)');
    if (db.prepare('SELECT COUNT(*) AS c FROM assets').get().c) throw new Error('QLTS: bảng assets đã có dữ liệu trong khi cts chưa chuyển — dừng (cần kiểm tra tay)');
    const rows = db.prepare('SELECT * FROM cts ORDER BY id').all(), def = (auth.defaultOrg() || {}).id ?? null, now = Date.now();
    const insA = db.prepare("INSERT INTO assets (id, group_key, org_id, code, name, status, note, created_at, updated_at) VALUES (?, 'cks', ?, ?, ?, ?, ?, ?, ?)");
    const insC = db.prepare(`INSERT INTO asset_cks (asset_id, cts_id, ${CKS_COLS.join(', ')}) VALUES (?, ?, ${CKS_COLS.map(() => '?').join(', ')})`);
    const insE = db.prepare("INSERT INTO asset_events (asset_id, org_id, at, kind, to_text, note) VALUES (?, ?, ?, 'import', ?, 'Chuyển từ dữ liệu chứng thư cũ (bảng cts) khi bật QLTS')");
    db.exec('BEGIN');
    try {
      for (const r of rows) {
        const oid = r.org_id ?? def, st = r.hstate || r.state || '';
        insA.run(r.id, oid, r.device || '', r.name, st, r.note || '', r.created_at, r.updated_at);
        insC.run(r.id, r.id, ...CKS_COLS.map(k => k === 'legacy_minutes' ? r[k] ?? null : r[k] ?? ''));
        insE.run(r.id, oid, now, st);
      }
      db.exec('ALTER TABLE cts RENAME TO cts_legacy');
      // chức năng theo tổ chức: "cts" → "qlts" (giữ nguyên bật / tắt của từng tổ chức)
      db.prepare("INSERT OR IGNORE INTO org_features (org_id, feature, enabled) SELECT org_id, 'qlts', enabled FROM org_features WHERE feature = 'cts'").run();
      setMeta('qlts_migrated', new Date().toISOString());
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    moved = rows.length;
    log(`QLTS: đã chuyển ${moved} chứng thư số từ bảng cts sang assets / asset_cks; bảng cũ đổi tên thành cts_legacy`);
  }
  // Phân nhóm "cks" một lần (accounts.db là CSDL khác → bước riêng, đánh dấu riêng; chạy lại không trùng nhờ INSERT OR IGNORE + dấu meta)
  let grants = null;
  if (hasTable('cts_legacy') && !db.prepare("SELECT 1 FROM meta WHERE key = 'qlts_grants'").get()) {
    const duties = adb.prepare('SELECT id, org_id, department_id FROM duties WHERE lower(code) = lower(?)').all(cfg.CTS_DUTY), ids = new Set();
    if (duties.length) {
      adb.prepare(`SELECT DISTINCT user_id FROM user_duties WHERE duty_id IN (${duties.map(() => '?').join(',')})`).all(...duties.map(d => d.id)).forEach(r => ids.add(r.user_id));
      for (const a of adb.prepare("SELECT id, role, department_id, org_id FROM users WHERE role = 'admin' AND active = 1").all()) {
        const sc = auth.adminScope(a) || [];
        if (duties.some(d => d.department_id != null ? sc.includes(d.department_id) : auth.isSoAdmin(a) && a.org_id === d.org_id)) ids.add(a.id);
      }
    }
    const ins = adb.prepare("INSERT OR IGNORE INTO user_asset_groups (user_id, group_key, granted_by, granted_at) VALUES (?, 'cks', NULL, ?)"), now = Date.now();
    grants = 0; for (const id of ids) grants += Number(ins.run(id, now).changes);
    setMeta('qlts_grants', new Date().toISOString());
    log(`QLTS: phân nhóm "Chứng thư chữ ký số" cho ${grants} người đang dùng chức năng chứng thư (lĩnh vực ${cfg.CTS_DUTY})`);
  }
  // Lần 202: bảng cũ cts_legacy bị XÓA (người dùng đã xác nhận dữ liệu QLTS đúng 11/11/2026) — chỉ khi đã chuyển xong và số dòng khớp; bản sao lưu predeploy / hằng ngày giữ dữ liệu cũ
  if (hasTable('cts_legacy') && db.prepare("SELECT 1 FROM meta WHERE key = 'qlts_migrated'").get() && !db.prepare("SELECT 1 FROM meta WHERE key = 'qlts_legacy_dropped'").get()) {
    const n = db.prepare('SELECT COUNT(*) AS c FROM cts_legacy').get().c, m = db.prepare("SELECT COUNT(*) AS c FROM assets WHERE group_key = 'cks'").get().c;
    if (m >= n) { db.exec('DROP TABLE cts_legacy'); setMeta('qlts_legacy_dropped', new Date().toISOString()); log(`QLTS: đã xóa bảng cũ cts_legacy (${n} dòng; chứng thư nay ở assets: ${m})`); }
    else log(`QLTS: KHÔNG xóa cts_legacy vì số chứng thư ở assets (${m}) ít hơn bảng cũ (${n})`);
  }
  return moved == null && grants == null ? null : { moved, grants };
}

module.exports = { GROUPS, CKS_COLS, ensureTables, migrate };

if (require.main === module) {
  const r = migrate();
  const c = t => db.prepare(`SELECT COUNT(*) AS c FROM ${t}`).get().c;
  console.log(r ? JSON.stringify(r) : 'Không có gì để chuyển (đã chuyển trước đó hoặc không có bảng cts).');
  console.log(`assets: ${c('assets')} · asset_cks: ${c('asset_cks')} · asset_events: ${c('asset_events')} · cts_legacy: ${hasTable('cts_legacy') ? c('cts_legacy') : '-'} · user_asset_groups: ${adb.prepare('SELECT COUNT(*) AS c FROM user_asset_groups').get().c}`);
}
