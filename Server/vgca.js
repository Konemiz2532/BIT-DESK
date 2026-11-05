// server/vgca.js — token VGCA (Ban Cơ yếu Chính phủ) qua phần mềm VGCA SignService trên máy người dùng (wss://127.0.0.1:8987).
// Giai đoạn 3 (Lần 74): auth.js dùng verifyLogin / readCert / chainOf để đăng nhập bằng token (phiên toàn quyền) và ghim chứng thư.
// Giai đoạn 2 (Lần 73): trang THỬ (/token-test.html, chỉ quản trị viên) — cấp mã thử thách, nhận chữ ký + chứng thư token trả về, phân tích:
// token ký đúng chuỗi byte nào (giải mã chữ ký RSA bằng khóa công khai), kiểu Encode nào dùng được, chứng thư có chuỗi tin cậy tới CA gốc không.
// Kết quả thô lưu Data/token-test/ để đối chiếu. Chưa đổi gì ở đăng nhập (giai đoạn 3 dùng kết quả này).
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const cfg = require('./config-server'); // auth.js nạp muộn trong handle (auth.js cũng require file này → tránh vòng lặp)
const log = (...a) => console.log(new Date().toLocaleString('vi-VN'), ...a);

const CHALLENGE_MS = 5 * 60e3, challenges = new Map(); // id → { buf, user, at } (bộ nhớ: khởi động lại là mất, chỉ dùng để thử)
const OUT_DIR = path.join(cfg.DATA_DIR, 'token-test');
const sha256 = b => crypto.createHash('sha256').update(b).digest();
// Tiền tố DigestInfo (PKCS#1 v1.5) của SHA-256 / SHA-1: chữ ký RSA chuẩn = mã hóa (DigestInfo + giá trị băm)
const DI = { sha256: Buffer.from('3031300d060960864801650304020105000420', 'hex'), sha1: Buffer.from('3021300906052b0e03021a05000414', 'hex') };

// ===== Chứng thư: cha (qua địa chỉ "CA Issuers" ghi trong chứng thư) và chuỗi tới CA gốc tự ký =====
const issuerCache = new Map(); // URL → X509Certificate
async function fetchCert(url) {
  if (issuerCache.has(url)) return issuerCache.get(url);
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Tải ${url}: HTTP ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer()), c = new crypto.X509Certificate(buf);
  issuerCache.set(url, c);
  return c;
}
const aiaUrl = c => ((c.infoAccess || '').match(/CA Issuers - URI:(\S+)/) || [])[1] || '';
const certInfo = c => ({ subject: c.subject.replace(/\n/g, ', '), issuer: c.issuer.replace(/\n/g, ', '), serial: c.serialNumber, validFrom: c.validFrom, validTo: c.validTo,
  fingerprint256: c.fingerprint256, key: c.publicKey.asymmetricKeyType + (c.publicKey.asymmetricKeyDetails?.modulusLength ? ' ' + c.publicKey.asymmetricKeyDetails.modulusLength : ''),
  selfSigned: c.checkIssued(c) && c.verify(c.publicKey) });
/** Đi từ chứng thư token lên tới CA gốc: mỗi bậc kiểm tra cha cấp (checkIssued) + chữ ký của cha (verify) + còn hạn */
async function chainOf(leaf) {
  const steps = [], now = Date.now();
  let c = leaf;
  for (let i = 0; i < 4; i++) {
    const info = certInfo(c), live = Date.parse(c.validFrom) <= now && now <= Date.parse(c.validTo);
    steps.push({ ...info, live });
    if (info.selfSigned) { // gốc tự ký: phải là CA gốc được tin (cfg.TOKEN_ROOTS)
      const trusted = cfg.TOKEN_ROOTS.includes(fpOf(c));
      return { ok: trusted && steps.every(s => s.live && s.signedOk !== false), steps, trusted, error: trusted ? undefined : 'CA gốc không phải CA gốc của Ban Cơ yếu được tin' };
    }
    const url = aiaUrl(c); if (!url) return { ok: false, steps, error: 'Chứng thư không ghi nơi tải chứng thư cấp trên' };
    let p; try { p = await fetchCert(url); } catch (e) { return { ok: false, steps, error: e.message }; }
    steps[steps.length - 1].signedOk = c.checkIssued(p) && c.verify(p.publicKey);
    if (!steps[steps.length - 1].signedOk) return { ok: false, steps, error: 'Chữ ký của cấp trên không khớp' };
    c = p;
  }
  return { ok: false, steps, error: 'Chuỗi quá dài' };
}

// ===== Chữ ký: token đã ký lên chuỗi byte nào? =====
/** Tìm trong DER mọi OCTET STRING dài đúng n byte (chữ ký RSA nằm trong gói PKCS#7) */
function octetsOfLen(der, n) {
  const out = [];
  for (let i = 0; i + 4 < der.length; i++) {
    if (der[i] !== 0x04) continue;
    let len = der[i + 1], off = 2;
    if (len === 0x81) { len = der[i + 2]; off = 3; } else if (len === 0x82) { len = der.readUInt16BE(i + 2); off = 4; } else if (len > 0x80) continue;
    if (len === n && i + off + n <= der.length) out.push(der.subarray(i + off, i + off + n));
  }
  return out;
}
/** Giải mã khối chữ ký RSA bằng khóa công khai rồi so với các cách băm có thể có */
function readRsaBlock(pub, sig, challenge) {
  let block; try { block = crypto.publicDecrypt({ key: pub, padding: crypto.constants.RSA_PKCS1_PADDING }, sig); } catch { return null; }
  const d1 = sha256(challenge), d2 = sha256(d1), d64 = sha256(Buffer.from(d1.toString('base64'))), hex = block.toString('hex');
  const cases = [
    ['PKCS#1 v1.5, SHA-256 của mã thử thách (chuẩn — Node crypto.verify kiểm được)', Buffer.concat([DI.sha256, d1])],
    ['PKCS#1 v1.5, SHA-256 của SHA-256 (token băm lại HashValue lần nữa)', Buffer.concat([DI.sha256, d2])],
    ['PKCS#1 v1.5, SHA-256 của chuỗi base64 HashValue', Buffer.concat([DI.sha256, d64])],
    ['Ký thô 32 byte băm (không DigestInfo)', d1]
  ];
  const hit = cases.find(([, want]) => want.equals(block));
  return { match: hit ? hit[0] : null, blockHex: hex.length > 140 ? hex.slice(0, 140) + '…' : hex, blockLen: block.length };
}
async function analyse(challenge, raw) {
  let r; try { r = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return { error: 'Phản hồi không phải JSON', raw: String(raw).slice(0, 300) }; }
  const out = { status: r.Status, message: r.Error || r.Message || r.ErrorMessage || '', fields: Object.keys(r || {}) };
  if (!r || !r.Signature) return out;
  const sig = Buffer.from(String(r.Signature), 'base64');
  out.sigLen = sig.length; out.sigStartsDer = sig[0] === 0x30;
  out.isPkcs7 = sig.includes(Buffer.from('2a864886f70d010702', 'hex')); // OID signedData
  let cert = null;
  const certB64 = r.CertBase64 || r.Certificate || r.Cert;
  if (certB64) {
    try { cert = new crypto.X509Certificate(Buffer.from(String(certB64), 'base64')); out.cert = certInfo(cert); out.chain = await chainOf(cert); }
    catch (e) { out.certError = e.message; }
  }
  if (!cert) return out;
  const pub = cert.publicKey, n = (pub.asymmetricKeyDetails?.modulusLength || 0) / 8;
  if (pub.asymmetricKeyType === 'rsa') {
    out.verifyStd = (() => { try { return crypto.verify('sha256', challenge, pub, sig); } catch { return false; } })();
    out.verifyPss = (() => { try { return crypto.verify('sha256', challenge, { key: pub, padding: crypto.constants.RSA_PKCS1_PSS_PADDING }, sig); } catch { return false; } })();
    if (sig.length === n) out.rsa = readRsaBlock(pub, sig, challenge);
    else if (out.isPkcs7) out.pkcs7Sigs = octetsOfLen(sig, n).map(s => readRsaBlock(pub, s, challenge)).filter(Boolean); // gói CMS: chữ ký bên trong (thường ký trên thuộc tính đã ký)
    if (out.isPkcs7) out.pkcs7HasDigest = sig.includes(sha256(challenge)); // băm mã thử thách có nằm trong gói không
  } else {
    out.verifyStd = (() => { try { return crypto.verify('sha256', challenge, pub, sig) || crypto.verify('sha256', challenge, { key: pub, dsaEncoding: 'ieee-p1363' }, sig); } catch { return false; } })();
  }
  return out;
}

// ===== Dùng cho đăng nhập bằng token (auth.js) =====
/** Chứng thư từ base64 / PEM / DER. Lỗi → null */
function readCert(any) {
  try {
    if (Buffer.isBuffer(any) && any[0] === 0x30) return new crypto.X509Certificate(any);
    const b64 = String(any).replace(/-----[^-]+-----/g, '').replace(/[^A-Za-z0-9+/=]/g, '');
    return new crypto.X509Certificate(Buffer.from(b64, 'base64'));
  } catch { return null; }
}
const fpOf = c => c.fingerprint256.replace(/:/g, '').toUpperCase();
/** Chữ ký sigB64 (token trả về) có phải do khóa của chứng thư cert ký lên mã thử thách không. Nhận: chuẩn PKCS#1 v1.5 SHA-256, hoặc token băm HashValue
 *  thêm một lần / băm chuỗi base64 / ký thô băm (mọi cách đều gắn chặt với mã thử thách dùng một lần — chưa biết SignService làm cách nào). Trả { ok, how } */
function verifyLogin(challenge, sigB64, cert) {
  const sig = Buffer.from(String(sigB64 || ''), 'base64'), pub = cert.publicKey;
  if (!sig.length) return { ok: false, how: 'không có chữ ký' };
  try { if (crypto.verify('sha256', challenge, pub, sig)) return { ok: true, how: 'chuẩn' }; } catch { /* thử cách khác */ }
  if (pub.asymmetricKeyType !== 'rsa' || sig.length !== pub.asymmetricKeyDetails.modulusLength / 8) return { ok: false, how: 'chữ ký không khớp' };
  const r = readRsaBlock(pub, sig, challenge);
  return r && r.match ? { ok: true, how: r.match } : { ok: false, how: 'chữ ký không khớp' };
}

const p2 = n => String(n).padStart(2, '0');
async function handle(req, res, p, u, { readBody, send }) {
  if (!p.startsWith('/api/token-test/')) return false;
  const ok = (c, o) => (send(res, c, o), true);
  if (u.role !== 'root') return ok(403, { error: 'Chỉ quản trị hệ thống (root).' });
  if (p === '/api/token-test/challenge' && req.method === 'POST') {
    for (const [k, v] of challenges) if (Date.now() - v.at > CHALLENGE_MS) challenges.delete(k);
    const id = crypto.randomBytes(12).toString('hex'), buf = crypto.randomBytes(32);
    challenges.set(id, { buf, user: u.id, at: Date.now() });
    return ok(200, { id, challenge: buf.toString('base64'), hash: sha256(buf).toString('base64') });
  }
  if (p === '/api/token-test/result' && req.method === 'POST') {
    const d = await readBody(req), c = challenges.get(String(d.id || ''));
    if (!c || c.user !== u.id) return ok(400, { error: 'Mã thử thách hết hạn, hãy chạy lại.' });
    const result = d.response != null ? await analyse(c.buf, d.response) : { error: String(d.error || 'Không có phản hồi') };
    const now = new Date(), name = `${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}-${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}-${String(d.variant || 'x').replace(/[^\w-]/g, '')}.json`;
    try {
      fs.mkdirSync(OUT_DIR, { recursive: true });
      fs.writeFileSync(path.join(OUT_DIR, name), JSON.stringify({ at: now.toISOString(), user: u.username, variant: d.variant, request: d.request, env: d.env,
        challenge: c.buf.toString('base64'), response: d.response, error: d.error, result }, null, 2));
    } catch (e) { log('Không lưu được kết quả thử token:', e.message); }
    require('./auth').audit(u, 'token_test', `${d.variant}: ${result.verifyStd ? 'kiểm chữ ký chuẩn ĐẠT' : result.rsa && result.rsa.match ? result.rsa.match : result.error || result.message || 'chưa khớp'}`, req);
    return ok(200, result);
  }
  return ok(404, { error: 'Không có API này' });
}

module.exports = { handle, analyse, chainOf, readCert, fpOf, verifyLogin, certInfo, sha256, fetchCert, aiaUrl };
