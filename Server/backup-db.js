// server/backup-db.js — sao lưu CSDL (Lần 130). Dùng ở 2 chỗ: Deploy\deploy.ps1 (trước mỗi lần deploy) và server.js (tự động mỗi ngày).
// Chạy tay: node backup-db.js <thư-mục-đích> <tiền-tố> <số-bản-giữ>   (đọc DATA_DIR / TWOFA_KEY_FILE như máy chủ; mặc định Data/ cạnh Server/)
// Mỗi bản = một thư mục <tiền-tố>-<yyyyMMdd-HHmmss>: mọi tệp *.db trong Data/ (accounts, data, finance… sao bằng VACUUM INTO — an toàn khi máy chủ đang ghi, không phải chép -wal/-shm
// rồi hỏng), kèm config.json, push-vapid.json, templates/ và khóa 2FA (2fa.key; không có khóa này thì các khóa TOTP trong accounts.db không giải mã được).
// Mỗi tệp .db sao ra đều bị kiểm tra PRAGMA integrity_check; hỏng thì xóa cả bản và báo lỗi. Thư mục đích nằm NGOÀI Data/ và ngoài git. Không ghi nội dung khóa / mật khẩu ra màn hình.
const fs = require('fs'), path = require('path');

const pad = n => String(n).padStart(2, '0');
const stamp = (d = new Date()) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

/** Sao lưu một lần, rồi xóa bớt bản cũ cùng tiền tố (giữ `keep` bản mới nhất). Trả về { dest, files, removed }. Ném lỗi nếu bản sao không toàn vẹn. */
function backup({ dataDir, keyFile, destRoot, prefix, keep }) {
  const { DatabaseSync } = require('node:sqlite');
  const dest = path.join(destRoot, `${prefix}-${stamp()}`);
  fs.mkdirSync(dest, { recursive: true });
  const files = [];
  try {
    for (const f of fs.readdirSync(dataDir).filter(x => /\.db$/i.test(x)).sort()) {
      const out = path.join(dest, f), src = new DatabaseSync(path.join(dataDir, f));
      try { src.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`); } finally { src.close(); }
      const chk = new DatabaseSync(out);
      try { const r = chk.prepare('PRAGMA integrity_check').get(); if (Object.values(r)[0] !== 'ok') throw new Error(`Bản sao ${f} không qua kiểm tra toàn vẹn`); } finally { chk.close(); }
      files.push(f);
    }
    if (!files.length) throw new Error('Không thấy tệp .db nào trong ' + dataDir);
    for (const f of ['config.json', 'push-vapid.json']) if (fs.existsSync(path.join(dataDir, f))) fs.copyFileSync(path.join(dataDir, f), path.join(dest, f));
    if (fs.existsSync(path.join(dataDir, 'org'))) fs.cpSync(path.join(dataDir, 'org'), path.join(dest, 'org'), { recursive: true });   // Lần 146: logo + mẫu biên bản riêng từng tổ chức
    if (fs.existsSync(path.join(dataDir, 'templates'))) fs.cpSync(path.join(dataDir, 'templates'), path.join(dest, 'templates'), { recursive: true });
    if (keyFile && fs.existsSync(keyFile)) fs.copyFileSync(keyFile, path.join(dest, '2fa.key'));
  } catch (e) { try { fs.rmSync(dest, { recursive: true, force: true }); } catch { } throw e; }
  const removed = [];
  const old = fs.readdirSync(destRoot, { withFileTypes: true }).filter(d => d.isDirectory() && d.name.startsWith(prefix + '-')).map(d => d.name).sort().reverse().slice(Math.max(1, keep | 0));
  for (const n of old) { fs.rmSync(path.join(destRoot, n), { recursive: true, force: true }); removed.push(n); }
  return { dest, files, removed };
}

module.exports = { backup, stamp };

if (require.main === module) {
  const [destRoot, prefix = 'manual', keep = '7'] = process.argv.slice(2);
  if (!destRoot) { console.error('Cách dùng: node backup-db.js <thư-mục-đích> <tiền-tố> <số-bản-giữ>'); process.exit(2); }
  const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'Data'), keyFile = process.env.TWOFA_KEY_FILE || path.join(__dirname, '..', 'Host config', '2fa.key');
  try {
    const r = backup({ dataDir, keyFile, destRoot: path.resolve(destRoot), prefix, keep: +keep });
    console.log(`Đã sao lưu CSDL (${r.files.join(', ')}) vào ${r.dest}` + (r.removed.length ? `; xóa bản cũ: ${r.removed.join(', ')}` : ''));
  } catch (e) { console.error('Lỗi sao lưu CSDL: ' + e.message); process.exit(1); }
}
