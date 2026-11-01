// server/opendb.js — mở file SQLite: better-sqlite3 nếu đã cài, không thì node:sqlite có sẵn (Node >= 22.5). Dùng chung cho data.db và accounts.db
module.exports = function open(file) {
  let d;
  try {
    const Database = require('better-sqlite3');
    d = new Database(file); d.pragma('journal_mode = WAL');
  } catch (e) {
    try {
      const { DatabaseSync } = require('node:sqlite');
      d = new DatabaseSync(file); d.exec('PRAGMA journal_mode = WAL');
    } catch {
      throw new Error('Thiếu thư viện SQLite: dùng Node.js >= 22.5, hoặc chạy "npm install" trong thư mục server.');
    }
  }
  return d;
};
