// server/db.js — dùng better-sqlite3 nếu đã cài, không thì dùng node:sqlite có sẵn (Node >= 22.5)
const fs = require('fs'), path = require('path');
const { DATA_DIR, LEGACY_TASK_OWNER } = require('./config-server');
fs.mkdirSync(DATA_DIR, { recursive: true });
const file = path.join(DATA_DIR, 'data.db');
// Chuyển dữ liệu từ chỗ cũ (Server/data.db) sang thư mục Data/ một lần duy nhất, kèm file -wal/-shm để không mất chỗ vừa sửa
const legacy = path.join(__dirname, 'data.db');
if (!fs.existsSync(file) && fs.existsSync(legacy)) {
  for (const ext of ['', '-wal', '-shm']) if (fs.existsSync(legacy + ext)) fs.renameSync(legacy + ext, file + ext);
  console.log(`Đã chuyển CSDL từ ${legacy} sang ${file}`);
}
// File nạp dữ liệu chứng thư ban đầu cũng nằm trong Data/ (nếu còn ở Server/ thì chuyển sang)
const ctsSql = path.join(DATA_DIR, 'cts-data.sql'), ctsSqlOld = path.join(__dirname, 'cts-data.sql');
if (!fs.existsSync(ctsSql) && fs.existsSync(ctsSqlOld)) fs.renameSync(ctsSqlOld, ctsSql);
const open = require('./opendb');
const db = open(file, 'snapshot-data.sql');
// Nâng cấp CSDL tạo bởi bản cũ (không mất dữ liệu chứng thư)
const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
if (cols('tasks').includes('web_owned')) db.exec('ALTER TABLE tasks DROP COLUMN web_owned'); // cột của bản trước, nay không dùng (giữ nguyên dữ liệu đã sửa trên web)
db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
// Lần 195: đã chuyển sang QLTS (có cts_legacy) → KHÔNG tạo lại bảng cts (nếu tạo lại, seedCTSIfEmpty sẽ nạp lại cts-data.sql thành một bản thứ hai)
const hasTable = t => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
const qltsMigrated = () => hasTable('cts_legacy') || hasTable('assets');   // Lần 202: cts_legacy đã bị xóa sau khi chuyển → nhận biết bằng bảng assets
if (!qltsMigrated()) {
  // Chứng thư số: lưu OFFLINE, thêm/sửa/xóa trên web. Mã biên bản KHÔNG lưu: web tự sinh (web/js/minutes.js); legacy_minutes = mã cũ đã phát hành (NULL = tự sinh)
  db.exec(`CREATE TABLE IF NOT EXISTS cts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, device TEXT NOT NULL DEFAULT '', code TEXT NOT NULL DEFAULT '', password TEXT NOT NULL DEFAULT '',
    issuer TEXT NOT NULL DEFAULT '', doc TEXT NOT NULL DEFAULT '', received TEXT NOT NULL DEFAULT '', handover TEXT NOT NULL DEFAULT '', manager TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', hstate TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', legacy_minutes TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE INDEX IF NOT EXISTS idx_cts_device ON cts(device); CREATE INDEX IF NOT EXISTS idx_cts_hstate ON cts(hstate); CREATE INDEX IF NOT EXISTS idx_cts_manager ON cts(manager);`);
  if (!cols('cts').includes('legacy_minutes')) db.exec('ALTER TABLE cts ADD COLUMN legacy_minutes TEXT');
  if (!cols('cts').includes('password')) db.exec("ALTER TABLE cts ADD COLUMN password TEXT NOT NULL DEFAULT ''");
}
if (!cols('fields').includes('duty_id')) db.exec('ALTER TABLE fields ADD COLUMN duty_id INTEGER'); // cách gắn lĩnh vực cũ, giữ lại (nay dùng bảng field_duties)
if (!cols('fields').includes('is_default')) db.exec('ALTER TABLE fields ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0'); // 1 = danh mục mặc định: lĩnh vực nào cũng có

const FIELDS = ['name', 'device', 'password', 'code', 'issuer', 'doc', 'received', 'handover', 'manager', 'type', 'state', 'hstate', 'note'];
let insertStmt = null;   // chuẩn bị lúc dùng lần đầu: sau khi chuyển QLTS không còn bảng cts
const insertCTS = (d, orgId) => (insertStmt ||= db.prepare(`INSERT INTO cts (${FIELDS.join(',')}, org_id) VALUES (${FIELDS.map(f => '@' + f).join(',')}, @org_id)`)).run({ ...Object.fromEntries(FIELDS.map(f => [f, d[f] ?? ''])), org_id: orgId ?? null });
// Nhiệm vụ theo từng trang tính: thêm cột owner, gán nhiệm vụ cũ (sheet "Task Tracker") cho LEGACY_TASK_OWNER, khóa (stt) → (owner, stt). Không xóa dòng nào.
if (!cols('tasks').includes('owner')) {
  db.exec('BEGIN');
  try {
    db.exec("ALTER TABLE tasks ADD COLUMN owner TEXT NOT NULL DEFAULT ''");
    db.prepare("UPDATE tasks SET owner = ? WHERE owner = ''").run(LEGACY_TASK_OWNER);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  console.log(`Nhiệm vụ: gán các nhiệm vụ đã có cho trang tính "${LEGACY_TASK_OWNER}"`);
}
// Nhiệm vụ nhập trên web (phòng không dùng Google Sheet): nguồn, phòng lúc tạo, người chủ trì / giao / tạo (id tài khoản), thời điểm, xóa mềm.
// Nhiệm vụ đang có → nguồn 'sheet'
for (const [c, def] of [['source', "TEXT NOT NULL DEFAULT 'sheet'"], ['department_id', 'INTEGER'], ['owner_id', 'INTEGER'], ['assigned_by', 'INTEGER'],
  ['created_by', 'INTEGER'], ['created_at', 'INTEGER'], ['updated_at', 'INTEGER'], ['deleted_at', 'INTEGER'], ['deleted_by', 'INTEGER']])
  if (!cols('tasks').includes(c)) db.exec(`ALTER TABLE tasks ADD COLUMN ${c} ${def}`);
// Khóa: nhiệm vụ sheet = (tên trang tính, stt) — đồng bộ dựa vào đây; nhiệm vụ web = (người chủ trì, stt). Hai nguồn không đụng nhau
db.exec('DROP INDEX IF EXISTS idx_tasks_stt');
db.exec('DROP INDEX IF EXISTS idx_tasks_owner_stt');
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_sheet_key ON tasks(owner, stt) WHERE source = 'sheet'");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_web_key ON tasks(owner_id, stt) WHERE source = 'web'");
// Lần 253: nhiệm vụ web — nhân viên BÁO hoàn thành (review = 'pending', claim_kind = trong hạn / quá hạn tự báo), cấp trên gần nhất XÁC NHẬN hoặc chỉnh (done_kind) hoặc trả lại
for (const [c, def] of [['review', "TEXT NOT NULL DEFAULT ''"], ['claim_kind', "TEXT NOT NULL DEFAULT ''"], ['done_kind', "TEXT NOT NULL DEFAULT ''"], ['done_at', 'INTEGER'], ['confirmed_by', 'INTEGER'], ['confirmed_at', 'INTEGER'], ['review_note', "TEXT NOT NULL DEFAULT ''"]])
  if (!cols('tasks').includes(c)) db.exec(`ALTER TABLE tasks ADD COLUMN ${c} ${def}`);
// Trước Lần 253 tiến độ 100% = hoàn thành; từ nay nhiệm vụ web chỉ hoàn thành khi cấp trên xác nhận → giữ nguyên những nhiệm vụ đang 100% (một lần)
if (!db.prepare("SELECT 1 FROM meta WHERE key = 'web_done_review'").get()) { db.exec("UPDATE tasks SET done = 1 WHERE source = 'web' AND progress >= 1 AND done = 0"); db.prepare("INSERT INTO meta(key, value) VALUES ('web_done_review', '1')").run(); }
const tx = fn => { db.exec('BEGIN'); try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } };
const setMeta = (k, v) => db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);

module.exports = { db, CTS_SQL: ctsSql, FIELDS, insertCTS, tx, setMeta, hasTable, qltsMigrated };
