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
const db = open(file);
// Nâng cấp CSDL tạo bởi bản cũ (không mất dữ liệu chứng thư)
const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
if (cols('tasks').includes('web_owned')) db.exec('ALTER TABLE tasks DROP COLUMN web_owned'); // cột của bản trước, nay không dùng (giữ nguyên dữ liệu đã sửa trên web)
db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
if (!cols('cts').includes('legacy_minutes')) db.exec('ALTER TABLE cts ADD COLUMN legacy_minutes TEXT');
if (!cols('cts').includes('password')) db.exec("ALTER TABLE cts ADD COLUMN password TEXT NOT NULL DEFAULT ''");
if (!cols('fields').includes('duty_id')) db.exec('ALTER TABLE fields ADD COLUMN duty_id INTEGER'); // cách gắn lĩnh vực cũ, giữ lại (nay dùng bảng field_duties)
if (!cols('fields').includes('is_default')) db.exec('ALTER TABLE fields ADD COLUMN is_default INTEGER NOT NULL DEFAULT 0'); // 1 = danh mục mặc định: lĩnh vực nào cũng có

const FIELDS = ['name', 'device', 'password', 'code', 'issuer', 'doc', 'received', 'handover', 'manager', 'type', 'state', 'hstate', 'note'];
const insertStmt = db.prepare(`INSERT INTO cts (${FIELDS.join(',')}) VALUES (${FIELDS.map(f => '@' + f).join(',')})`);
const insertCTS = d => insertStmt.run(Object.fromEntries(FIELDS.map(f => [f, d[f] ?? ''])));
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
const tx = fn => { db.exec('BEGIN'); try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } };
const setMeta = (k, v) => db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, v);

module.exports = { db, CTS_SQL: ctsSql, FIELDS, insertCTS, tx, setMeta };
