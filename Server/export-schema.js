// server/export-schema.js — xuất CẤU TRÚC (không dữ liệu) của các CSDL đang chạy thành file snapshot-*.sql (Lần 350).
// Dùng khi: thêm bảng / cột mới → chạy lại để máy MỚI cài (CSDL trống) có đúng cấu trúc như máy đang chạy.
// Máy mới: opendb.js thấy file CSDL trống → nạp snapshot-*.sql trước, rồi các bước khởi tạo / nâng cấp thường lệ chạy như cũ (không đụng CSDL đã có dữ liệu).
// Cách chạy:  node export-schema.js [thư-mục-Data]     (mặc định: biến DATA_DIR hoặc ../Data)
const fs = require('fs'), path = require('path');
const dir = process.argv[2] || process.env.DATA_DIR || path.join(__dirname, '..', 'Data');
const open = require('./opendb');
const ORDER = { table: 0, index: 1, trigger: 2, view: 3 };
for (const [db, out] of [['data', 'snapshot-data.sql'], ['accounts', 'snapshot-accounts.sql'], ['finance', 'snapshot-finance.sql'], ['hr', 'snapshot-hr.sql']]) {
  const f = path.join(dir, db + '.db');
  if (!fs.existsSync(f)) { console.log('Bỏ qua (không có):', f); continue; }
  const d = open(f);
  const rows = d.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name").all()
    .sort((a, b) => (ORDER[a.type] ?? 9) - (ORDER[b.type] ?? 9) || (a.type === 'table' ? 0 : a.name.localeCompare(b.name)));   // bảng giữ thứ tự tên; chỉ mục / trigger sau bảng
  const body = rows.map(r => r.sql.replace(/^CREATE (UNIQUE INDEX|TABLE|INDEX|TRIGGER|VIEW) (?!IF NOT EXISTS)/i, 'CREATE $1 IF NOT EXISTS ') + ';').join('\n\n');
  fs.writeFileSync(path.join(__dirname, out), `-- ${out} — cấu trúc ${db}.db xuất bằng "node export-schema.js" (Lần 350). KHÔNG sửa tay; chỉ nạp khi CSDL còn trống.\n\n${body}\n`);
  console.log(out, '—', rows.length, 'đối tượng');
  d.close();
}
