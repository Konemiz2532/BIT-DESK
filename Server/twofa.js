// server/twofa.js — xác thực 2 lớp cho quản trị viên: mã Google Authenticator (TOTP, RFC 6238), mã dự phòng, mã hóa khóa bí mật khi lưu.
// Không cần thư viện ngoài (crypto có sẵn của Node). Đăng nhập 2 bước: auth.js; phân hạng phiên: tier.js
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const cfg = require('./config-server');

// ===== Mã hóa khóa bí mật TOTP khi lưu trong accounts.db (AES-256-GCM) =====
// Khóa mã hóa để trong file riêng ngoài thư mục Data/ (mặc định "Host config/2fa.key", tự tạo lần đầu): lộ bản sao CSDL / bản sao lưu accounts.db
// mà không có file này thì không đọc được khóa TOTP. Mất file này → phải đăng ký lại Google Authenticator (node users.js totp <tên>)
const KEY_FILE = cfg.TWOFA_KEY_FILE;
let encKey = null;
function key() {
  if (encKey) return encKey;
  try { encKey = Buffer.from(fs.readFileSync(KEY_FILE, 'utf8').trim(), 'hex'); } catch { encKey = null; }
  if (!encKey || encKey.length !== 32) {
    if (fs.existsSync(KEY_FILE)) throw new Error(`File khóa xác thực 2 lớp hỏng: ${KEY_FILE}`);
    fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
    encKey = crypto.randomBytes(32);
    fs.writeFileSync(KEY_FILE, encKey.toString('hex') + '\n', { flag: 'wx' });
  }
  return encKey;
}
const seal = buf => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key(), iv), ct = Buffer.concat([c.update(buf), c.final()]);
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
};
const open = s => {
  const b = Buffer.from(String(s).replace(/^v1:/, ''), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
};

// ===== TOTP: HMAC-SHA1, bước 30 giây, 6 chữ số (mặc định của Google Authenticator) =====
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', STEP = 30, DIGITS = 6;
const base32 = buf => { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out; };
function hotp(secret, counter) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', secret).update(msg).digest(), o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 10 ** DIGITS).padStart(DIGITS, '0');
}
const stepNow = () => Math.floor(Date.now() / 1000 / STEP);
/** Khóa bí mật mới: { secret (Buffer 20 byte), b32 (để nhập tay), uri (otpauth://… cho mã QR) } */
function newSecret(username) {
  const secret = crypto.randomBytes(20), b32 = base32(secret), issuer = cfg.TWOFA_ISSUER;
  const uri = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(username)}?secret=${b32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP}`;
  return { secret, b32, uri };
}
/** Mã 6 số có đúng không: chấp nhận lệch ±1 bước (đồng hồ điện thoại lệch ~30 giây). Trả về bước thời gian của mã (để chống dùng lại) hoặc -1 */
function checkCode(secret, code, after = -1) {
  if (!/^\d{6}$/.test(code)) return -1;
  const now = stepNow();
  for (const c of [now, now - 1, now + 1]) {
    if (c <= after) continue; // mã đã dùng (hoặc cũ hơn mã đã dùng) → không nhận lại
    const a = Buffer.from(hotp(secret, c)), b = Buffer.from(code);
    if (crypto.timingSafeEqual(a, b)) return c;
  }
  return -1;
}

// ===== Mã dự phòng: 10 mã XXXX-XXXX dùng một lần (mất điện thoại). Chỉ lưu băm =====
const BK_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const normBackup = s => String(s || '').toUpperCase().replace(/[\s-]/g, '');
const backupHash = s => crypto.createHash('sha256').update('qlcv-2fa-backup:' + normBackup(s)).digest('hex');
const newBackups = (n = 10) => Array.from({ length: n }, () => Array.from({ length: 8 }, (_, i) => (i === 4 ? '-' : '') + BK_ABC[crypto.randomInt(BK_ABC.length)]).join(''));
const isBackupShape = s => /^[A-Z0-9]{8}$/.test(normBackup(s)) && !/^\d+$/.test(normBackup(s));

/** Dữ liệu ghi vào bảng users khi đăng ký: khóa đã mã hóa + băm mã dự phòng */
const enrollRow = (secret, backups) => ({ totp_secret: seal(secret), totp_at: Date.now(), totp_last: -1, totp_backup: JSON.stringify(backups.map(backupHash)) });

/** Kiểm tra mã người dùng gõ ở bước 2 (row = dòng users). Trả { ok, step?, backupLeft?, used: 'otp' | 'backup' } — gọi ghi lại bằng applyUse */
function verify(row, input) {
  if (!row.totp_secret) return { ok: false };
  const code = String(input || '').replace(/\s/g, '');
  if (/^\d{6}$/.test(code)) {
    let secret; try { secret = open(row.totp_secret); } catch { return { ok: false, broken: true }; }
    const step = checkCode(secret, code, row.totp_last == null ? -1 : row.totp_last);
    return step >= 0 ? { ok: true, used: 'otp', step } : { ok: false };
  }
  if (!isBackupShape(code)) return { ok: false };
  const list = JSON.parse(row.totp_backup || '[]'), h = backupHash(code), i = list.indexOf(h);
  if (i < 0) return { ok: false };
  list.splice(i, 1);
  return { ok: true, used: 'backup', backup: JSON.stringify(list), backupLeft: list.length };
}

module.exports = { newSecret, checkCode, newBackups, enrollRow, verify, seal, open, hotp, stepNow, KEY_FILE };
