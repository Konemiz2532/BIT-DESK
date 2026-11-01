// Chạy: npm run import-cts — nạp dữ liệu chứng thư số từ file cts-data.sql vào data.db (OFFLINE, không cần mạng).
// CẢNH BÁO: xóa toàn bộ chứng thư hiện có trong data.db rồi nạp lại. Hãy sao lưu data.db trước nếu đã nhập liệu trên web.
const fs = require('fs'), path = require('path');
const { db, CTS_SQL } = require('./db');
const before = db.prepare('SELECT COUNT(*) AS c FROM cts').get().c;
db.exec(fs.readFileSync(CTS_SQL, 'utf8'));
// bổ sung các đơn vị của chứng thư vừa nạp vào danh mục (không xóa đơn vị nào)
db.exec("INSERT OR IGNORE INTO units (name) SELECT DISTINCT manager FROM cts WHERE manager <> ''");
const after = db.prepare('SELECT COUNT(*) AS c FROM cts').get().c;
console.log(`Đã nạp chứng thư số từ cts-data.sql: trước ${before} → sau ${after} dòng.`);
