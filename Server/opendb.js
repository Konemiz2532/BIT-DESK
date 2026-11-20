// server/opendb.js — mở file SQLite: better-sqlite3 nếu đã cài, không thì node:sqlite có sẵn (Node >= 22.13). Dùng chung cho data.db và accounts.db
const fs = require('fs'), path = require('path');
// snapshot (tuỳ chọn): tên file cấu trúc trong thư mục server (snapshot-data.sql…, tạo bằng export-schema.js). Chỉ nạp khi CSDL còn TRỐNG (máy mới cài):
// các bước nâng cấp từng lần (ALTER…) của bản đang chạy không còn nằm trong mã, nên CSDL trống phải nhận đúng cấu trúc hiện tại từ snapshot.
module.exports = function open(file, snapshot) {
  const d = openRaw(file);
  if (snapshot) {
    const sf = path.join(__dirname, snapshot);
    if (fs.existsSync(sf) && !d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' LIMIT 1").get()) d.exec(fs.readFileSync(sf, 'utf8'));
  }
  return d;
};
function openRaw(file) {
  let d;
  try {
    const Database = require('better-sqlite3');
    d = new Database(file); d.pragma('journal_mode = WAL');
  } catch (e) {
    try {
      const { DatabaseSync } = require('node:sqlite');
      d = new DatabaseSync(file); d.exec('PRAGMA journal_mode = WAL');
    } catch {
      throw new Error('Thiếu thư viện SQLite: dùng Node.js >= 22.13, hoặc chạy "npm install" trong thư mục server.');
    }
  }
  return d;
}
