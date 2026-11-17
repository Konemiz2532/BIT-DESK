// server/tokenwatch.js — theo dõi token VGCA của quản trị viên (Lần 77, giai đoạn 4): chạy nền lúc khởi động và mỗi TOKEN_WATCH_HOURS giờ.
//  1. Kiểm thu hồi: tải CRL (danh sách chứng thư bị thu hồi) theo địa chỉ ghi trong chứng thư token (VD http://ca.gov.vn/pki/pub/crl/cpcag2.crl, ~18 MB, Ban Cơ yếu
//     cập nhật 2 ngày / lần), kiểm chữ ký CRL bằng chứng thư CA cấp token, dò serial các token → bị thu hồi: ghi user_tokens.revoked_at (đăng nhập bằng token đó bị chặn —
//     auth.tokensOf), đóng phiên đang dùng nó, báo admin. Không tải được CRL: vẫn cho đăng nhập (không khóa admin ngoài), quá TOKEN_CRL_STALE_DAYS ngày thì báo admin.
//  2. Nhắc hạn: token còn 30 / 14 / 7 / 3 / 1 ngày và ngày hết hạn → 🔔 báo mọi quản trị viên (mỗi mốc một lần — user_tokens.alert_days), kèm số token còn hạn của tài khoản.
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const cfg = require('./config-server'), vgca = require('./vgca'), auth = require('./auth'), { adb } = auth;
const log = (...a) => console.log(new Date().toLocaleString('vi-VN'), ...a);
const DAY = 864e5, MARKS = [30, 14, 7, 3, 1, 0];
const CRL_DIR = path.join(cfg.DATA_DIR, 'crl'), META = path.join(CRL_DIR, 'crl-status.json');
fs.mkdirSync(CRL_DIR, { recursive: true });

// ===== Đọc DER (đủ cho CRL X.509) =====
/** Phần tử TLV tại vị trí off: { tag, start (đầu nội dung), end } */
function tlv(b, off) {
  const tag = b[off]; let len = b[off + 1], p = off + 2;
  if (len & 0x80) { const n = len & 0x7f; if (n > 4) throw new Error('DER: độ dài quá lớn'); len = 0; for (let i = 0; i < n; i++) len = len * 256 + b[p + i]; p += n; }
  if (p + len > b.length) throw new Error('DER: vượt cuối dữ liệu');
  return { tag, start: p, end: p + len, off };
}
const kids = (b, t) => { const out = []; for (let p = t.start; p < t.end;) { const k = tlv(b, p); out.push(k); p = k.end; } return out; };
const oidOf = (b, t) => { // OID dạng chuỗi số chấm
  const v = b.subarray(t.start, t.end), out = [Math.floor(v[0] / 40), v[0] % 40]; let n = 0;
  for (let i = 1; i < v.length; i++) { n = n * 128 + (v[i] & 0x7f); if (!(v[i] & 0x80)) { out.push(n); n = 0; } }
  return out.join('.');
};
const timeOf = (b, t) => { // UTCTime (0x17) YYMMDDHHMMSSZ / GeneralizedTime (0x18) YYYYMMDDHHMMSSZ
  const s = b.toString('latin1', t.start, t.end), g = t.tag === 0x18, y = g ? +s.slice(0, 4) : (+s.slice(0, 2) < 50 ? 2000 : 1900) + +s.slice(0, 2), o = g ? 4 : 2;
  return Date.UTC(y, +s.slice(o, o + 2) - 1, +s.slice(o + 2, o + 4), +s.slice(o + 4, o + 6), +s.slice(o + 6, o + 8), +s.slice(o + 8, o + 10) || 0);
};
const normSerial = s => String(s).toUpperCase().replace(/^(00)+(?=.)/, '');
const SIG_ALG = { '1.2.840.113549.1.1.5': 'sha1', '1.2.840.113549.1.1.11': 'sha256', '1.2.840.113549.1.1.12': 'sha384', '1.2.840.113549.1.1.13': 'sha512',
  '1.2.840.10045.4.3.2': 'sha256', '1.2.840.10045.4.3.3': 'sha384', '1.2.840.10045.4.3.4': 'sha512' };
/** Đọc CRL (DER) + kiểm chữ ký bằng chứng thư CA cấp (issuer: X509Certificate). Trả { thisUpdate, nextUpdate, revoked: Map(serial → ngày thu hồi) } hoặc ném lỗi */
function parseCrl(der, issuer) {
  if (der[0] !== 0x30) der = Buffer.from(der.toString('latin1').replace(/-----[^-]+-----|[^A-Za-z0-9+/=]/g, ''), 'base64'); // bản PEM
  const top = tlv(der, 0), [tbs, alg, sig] = kids(der, top);
  const algo = SIG_ALG[oidOf(der, kids(der, alg)[0])]; if (!algo) throw new Error('CRL: thuật toán ký lạ');
  const sigBytes = der.subarray(sig.start + 1, sig.end); // BIT STRING: bỏ byte "số bit thừa"
  if (!crypto.verify(algo, der.subarray(tbs.off, tbs.end), issuer.publicKey, sigBytes)) throw new Error('CRL: chữ ký không đúng (không phải do CA cấp token ký)');
  const f = kids(der, tbs); let i = 0;
  if (f[i].tag === 0x02) i++; // version
  i += 2;                     // signature, issuer
  const thisUpdate = timeOf(der, f[i++]);
  const nextUpdate = f[i] && (f[i].tag === 0x17 || f[i].tag === 0x18) ? timeOf(der, f[i++]) : null;
  const revoked = new Map();
  if (f[i] && f[i].tag === 0x30) for (const e of kids(der, f[i])) {
    const [sn, when] = kids(der, e);
    revoked.set(normSerial(der.toString('hex', sn.start, sn.end)), timeOf(der, when));
  }
  return { thisUpdate, nextUpdate, revoked };
}

// ===== Thông báo =====
/** Báo root; owner = id chủ token (quản trị viên phòng) → báo cả người đó */
function notifyAdmins(text, owner) {
  try { const chat = require('./chat'); adb.prepare("SELECT id FROM users WHERE active = 1 AND (role = 'root' OR (role = 'admin' AND id = ?))").all(owner ?? -1).forEach(a => chat.notify(a.id, text)); }
  catch (e) { log('Không gửi được thông báo token:', e.message); }
}
const cnOf = s => (String(s).split(', ').find(x => x.startsWith('CN=')) || s).replace(/^CN=/, '');
const dayVN = t => new Date(t).toLocaleDateString('vi-VN');
const nameOf = id => { const u = adb.prepare('SELECT username FROM users WHERE id = ?').get(id); return u ? u.username : '?'; };
const liveLeft = userId => auth.tokensOf(userId, true).length;
const leftNote = n => n === 0 ? ' TÀI KHOẢN KHÔNG CÒN TOKEN NÀO CÒN HẠN: chỉ đăng nhập được bằng mã OTP (quyền hạn chế) — thêm token trên máy chủ: node users.js token <tên> <file.crt>.'
  : n === 1 ? ' Tài khoản chỉ còn 1 token còn hạn — nên thêm token dự phòng (Quản trị → Token).' : ` Tài khoản còn ${n} token còn hạn.`;

// ===== Trạng thái CRL (Data/crl/crl-status.json) =====
const readMeta = () => { try { return JSON.parse(fs.readFileSync(META, 'utf8')); } catch { return {}; } };
const writeMeta = m => { try { fs.writeFileSync(META, JSON.stringify(m, null, 1)); } catch (e) { log('Không ghi được trạng thái CRL:', e.message); } };
const crlUrls = cert => [...new Set(cert.raw.toString('latin1').match(/https?:\/\/[\x21-\x7e]+?\.crl/g) || [])];
const fileOf = url => path.join(CRL_DIR, crypto.createHash('sha1').update(url).digest('hex').slice(0, 16) + '.crl');

/** CRL của một địa chỉ: dùng bản đã lưu nếu chưa tới nextUpdate (và tải chưa quá 1 ngày), không thì tải mới. Trả { crl, fetchedAt } hoặc ném lỗi */
async function crlFor(url, issuer, meta, force) {
  const m = meta[url] || {}, file = fileOf(url), now = Date.now();
  if (!force && m.ok && fs.existsSync(file) && (!m.nextUpdate || now < m.nextUpdate) && now - m.fetchedAt < DAY) {
    try { return { crl: parseCrl(fs.readFileSync(file), issuer), fetchedAt: m.fetchedAt }; } catch { /* hỏng → tải lại */ }
  }
  try {
    // ca.gov.vn có nhiều máy chủ trả LẪN bản mới và bản cũ (đo 05/11/2026: cpcag2 lúc bản 04/11, lúc bản 18/09) → tải tối đa 3 lượt, lấy bản lập mới nhất;
    // KHÔNG BAO GIỜ thay bản đã lưu bằng bản cũ hơn (bản cũ thiếu các token vừa bị thu hồi — cũng là cách kẻ gian "lùi bản" để giấu thu hồi)
    // Từ 08/11/2026 host ca.gov.vn trả 404 cho cpcag2.crl; pub.ca.gov.vn vẫn phục vụ (17/11/2026) → thử xen kẽ cả hai host (chữ ký CRL được kiểm nên mirror nào cũng an toàn)
    const urls = /^https?:\/\/ca\.gov\.vn\//.test(url) ? [url, url.replace('//ca.gov.vn/', '//pub.ca.gov.vn/')] : [url];
    let best = null, lastErr = null;
    for (let i = 0; i < 3 * urls.length; i++) {
      try {
        const r = await fetch(urls[i % urls.length], { signal: AbortSignal.timeout(120e3) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const buf = Buffer.from(await r.arrayBuffer()), crl = parseCrl(buf, issuer); // kiểm chữ ký TRƯỚC khi dùng / lưu
        if (!best || crl.thisUpdate > best.crl.thisUpdate) best = { buf, crl };
        if (crl.nextUpdate && Date.now() < crl.nextUpdate && (!m.thisUpdate || crl.thisUpdate >= m.thisUpdate)) break; // bản còn hiệu lực, không cũ hơn bản đã có → đủ
      } catch (e) { lastErr = e; }
    }
    if (!best) throw lastErr || new Error('không tải được');
    if (m.thisUpdate && best.crl.thisUpdate < m.thisUpdate && fs.existsSync(file)) { // máy chủ chỉ trả bản cũ hơn → giữ bản đã lưu
      try { best = { buf: null, crl: parseCrl(fs.readFileSync(file), issuer) }; } catch { /* bản lưu hỏng → dùng bản vừa tải */ }
    }
    if (best.buf) fs.writeFileSync(file, best.buf);
    const crl = best.crl;
    meta[url] = { ...m, ok: true, fetchedAt: now, thisUpdate: crl.thisUpdate, nextUpdate: crl.nextUpdate, count: crl.revoked.size, error: null, lastOk: now };
    return { crl, fetchedAt: now };
  } catch (e) {
    meta[url] = { ...m, ok: false, error: e.message, triedAt: now };
    if (fs.existsSync(file)) try { return { crl: parseCrl(fs.readFileSync(file), issuer), fetchedAt: m.fetchedAt, stale: true }; } catch { /* bản cũ hỏng */ }
    throw e;
  }
}

/** Kiểm thu hồi mọi token chưa bị thu hồi. force = tải CRL mới (nút "Kiểm tra ngay") */
async function checkRevocation(force) {
  const meta = readMeta(), tokens = adb.prepare('SELECT * FROM user_tokens WHERE revoked_at IS NULL').all(), byUrl = new Map(), result = { checked: 0, revoked: [], errors: [] };
  for (const t of tokens) {
    const cert = vgca.readCert(t.cert); if (!cert) continue;
    for (const url of crlUrls(cert)) { if (!byUrl.has(url)) byUrl.set(url, { cert, list: [] }); byUrl.get(url).list.push(t); }
  }
  for (const [url, { cert, list }] of byUrl) {
    let issuer;
    try { const aia = vgca.aiaUrl(cert); if (!aia) throw new Error('chứng thư không ghi nơi tải CA cấp'); issuer = await vgca.fetchCert(aia); }
    catch (e) { result.errors.push(`${url}: không tải được chứng thư CA (${e.message})`); continue; }
    let got;
    try { got = await crlFor(url, issuer, meta, force); } catch (e) { result.errors.push(`${url}: ${e.message}`); continue; }
    for (const t of list) {
      result.checked++;
      const when = got.crl.revoked.get(normSerial(t.serial));
      adb.prepare('UPDATE user_tokens SET crl_checked_at = ? WHERE id = ?').run(Date.now(), t.id);
      if (when == null) continue;
      adb.prepare('UPDATE user_tokens SET revoked_at = ? WHERE id = ?').run(when, t.id);
      const closed = adb.prepare('DELETE FROM sessions WHERE token_id = ?').run(t.id).changes, who = nameOf(t.user_id);
      auth.audit(null, 'token_revoked', `${who}: token ${t.subject} — serial ${t.serial} BỊ THU HỒI (CRL, ngày ${dayVN(when)})${closed ? `, đóng ${closed} phiên` : ''}`, null);
      notifyAdmins(`CẢNH BÁO: token "${cnOf(t.subject)}" (serial ${t.serial}) của tài khoản ${who} đã bị Ban Cơ yếu THU HỒI ngày ${dayVN(when)} → không đăng nhập được bằng token này nữa`
        + `${closed ? `, đã đóng ${closed} phiên đang dùng nó` : ''}. Nếu không phải bạn yêu cầu thu hồi: token có thể đã bị mất / lộ.` + leftNote(liveLeft(t.user_id)), t.user_id);
      log(`Token bị thu hồi: ${who} serial ${t.serial}`);
      result.revoked.push(t.serial);
    }
  }
  // CRL lỗi thời quá TOKEN_CRL_STALE_DAYS ngày → báo (vẫn dùng bản cũ để kiểm, không khóa đăng nhập):
  //  - máy chủ không tải được (mạng): mỗi ngày tối đa một lần
  //  - CA chưa phát hành bản mới (bản đang có đã quá nextUpdate — VD sscag2.crl của "CA phục vụ cho dịch vụ phần mềm G2" ngừng từ 19/9/2026): mỗi bản CRL báo một lần
  const now = Date.now(), lim = cfg.TOKEN_CRL_STALE_DAYS * DAY;
  for (const u of byUrl.keys()) {
    const x = meta[u]; if (!x) continue;
    if (!x.lastOk || now - x.lastOk > lim) {
      if (now - (x.alertedAt || 0) < DAY) continue;
      x.alertedAt = now;
      notifyAdmins(`Không tải được danh sách thu hồi chứng thư (CRL) ${u} quá ${cfg.TOKEN_CRL_STALE_DAYS} ngày (${x.error || 'lỗi'}). Đăng nhập bằng token vẫn dùng được nhưng chưa kiểm được `
        + 'token có bị thu hồi không. Kiểm tra mạng của máy chủ tới ca.gov.vn.');
    } else if (x.nextUpdate && now - x.nextUpdate > lim && x.alertedFor !== x.thisUpdate) {
      x.alertedFor = x.thisUpdate;
      notifyAdmins(`Danh sách thu hồi chứng thư (CRL) ${u} đã hết hiệu lực từ ${dayVN(x.nextUpdate)} mà CA chưa phát hành bản mới (bản đang có lập ngày ${dayVN(x.thisUpdate)}). `
        + `Token do CA này cấp vẫn đăng nhập được, nhưng nếu bị thu hồi SAU ngày ${dayVN(x.thisUpdate)} thì máy chủ chưa biết. Token liên quan: `
        + byUrl.get(u).list.map(t => `"${cnOf(t.subject)}" (${nameOf(t.user_id)})`).join(', ') + '.');
    }
  }
  writeMeta(meta);
  return result;
}

/** Nhắc hạn: mỗi token báo ở các mốc MARKS (ngày còn lại), mỗi mốc một lần */
function remindExpiry() {
  const now = Date.now(), sent = [];
  for (const t of adb.prepare('SELECT * FROM user_tokens WHERE revoked_at IS NULL').all()) {
    const days = Math.max(0, Math.ceil((t.valid_to - now) / DAY)), mark = MARKS.filter(x => days <= x).pop();
    if (mark == null || (t.alert_days != null && t.alert_days <= mark)) continue;
    adb.prepare('UPDATE user_tokens SET alert_days = ? WHERE id = ?').run(mark, t.id);
    const who = nameOf(t.user_id), name = `token "${cnOf(t.subject)}" (serial ${t.serial}) của tài khoản ${who}`;
    notifyAdmins((t.valid_to <= now ? `Token đã HẾT HẠN: ${name} hết hạn ngày ${dayVN(t.valid_to)}, không đăng nhập được bằng token này nữa.`
      : `Token sắp hết hạn: ${name} còn ${days} ngày (hết hạn ${dayVN(t.valid_to)}). Hãy gia hạn / xin cấp token mới rồi thêm ở Quản trị → Token.`) + leftNote(liveLeft(t.user_id)), t.user_id);
    sent.push(`${t.serial}: ${days} ngày`);
  }
  if (sent.length) log('Nhắc hạn token:', sent.join(', '));
  return sent;
}

let running = null;
/** Chạy một lượt (nhắc hạn + kiểm thu hồi). Không chạy chồng */
async function run(force) {
  if (running) return running;
  running = (async () => {
    const expiry = remindExpiry();
    let crl; try { crl = await checkRevocation(force); } catch (e) { crl = { errors: [e.message] }; log('Lỗi kiểm thu hồi token:', e.message); }
    if (crl.errors && crl.errors.length) log('Kiểm thu hồi token:', crl.errors.join(' | '));
    return { expiry, crl };
  })();
  try { return await running; } finally { running = null; }
}
/** Trạng thái CRL cho trang Quản trị → Token */
const status = () => { const m = readMeta(); return Object.entries(m).filter(([k]) => !k.startsWith('_')).map(([url, v]) => ({ url, ...v })); };
function start() {
  setTimeout(() => run().catch(e => log('Lỗi theo dõi token:', e.message)), 60e3).unref(); // sau khi máy chủ khởi động xong
  setInterval(() => run().catch(e => log('Lỗi theo dõi token:', e.message)), cfg.TOKEN_WATCH_HOURS * 3600e3).unref();
}

module.exports = { start, run, status, parseCrl, remindExpiry, checkRevocation };
