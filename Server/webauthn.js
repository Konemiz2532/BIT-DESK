// server/webauthn.js — phần mật mã THUẦN của chuẩn WebAuthn (đăng nhập bằng Face ID / vân tay / Windows Hello của chính thiết bị, không cần thư viện ngoài).
// Dùng cho "phương thức đăng nhập thứ 3" của quản trị viên (Lần 215): điện thoại không cắm được token VGCA nhưng có vân tay / khuôn mặt của máy đó —
// đăng ký một khóa riêng cho TỪNG THIẾT BỊ (như thêm một "token" nữa, không phải mật khẩu/mã dùng chung): khóa riêng không rời khỏi chip bảo mật của máy,
// mất máy thì gỡ đúng thiết bị đó (auth.js removePasskey), không ảnh hưởng thiết bị khác — khác hẳn một mã bí mật dùng chung mà ai biết cũng dùng được mãi mãi.
// Tệp này CHỈ giải mã CBOR / COSE và kiểm chữ ký bằng crypto có sẵn của Node; chính sách (khớp mã thử thách, khớp tên miền, bắt buộc xác thực sinh trắc…) nằm ở auth.js.
const crypto = require('crypto');

const b64u = v => Buffer.from(v).toString('base64url');
const unb64u = s => Buffer.from(String(s || ''), 'base64url');
const sha256 = b => crypto.createHash('sha256').update(b).digest();

// ===== Bộ giải mã CBOR tối giản (đủ dùng cho attestationObject / COSE_Key của WebAuthn — không cần gói ngoài) =====
function cborDecode(buf, off) {
  const ib = buf[off], major = ib >> 5, ai = ib & 0x1f; off++;
  let len;
  if (ai < 24) len = ai;
  else if (ai === 24) { len = buf[off]; off += 1; }
  else if (ai === 25) { len = buf.readUInt16BE(off); off += 2; }
  else if (ai === 26) { len = buf.readUInt32BE(off); off += 4; }
  else if (ai === 27) { len = Number(buf.readBigUInt64BE(off)); off += 8; }
  else if (ai === 31) len = null; // độ dài không xác định (kết bằng byte 0xff)
  else throw new Error('CBOR: khuôn dạng không hỗ trợ');
  const readItems = (push) => { while (buf[off] !== 0xff) { const r = cborDecode(buf, off); push(r.value); off = r.off; } off++; };
  switch (major) {
    case 0: return { value: len, off }; // số nguyên không dấu
    case 1: return { value: -1 - len, off }; // số nguyên âm
    case 2: { // chuỗi byte
      if (len === null) { const parts = []; readItems(v => parts.push(v)); return { value: Buffer.concat(parts), off }; }
      return { value: buf.subarray(off, off + len), off: off + len };
    }
    case 3: { // chuỗi chữ
      if (len === null) { const parts = []; readItems(v => parts.push(v)); return { value: parts.join(''), off }; }
      return { value: buf.toString('utf8', off, off + len), off: off + len };
    }
    case 4: { // mảng
      const out = [];
      if (len === null) { readItems(v => out.push(v)); return { value: out, off }; }
      for (let i = 0; i < len; i++) { const r = cborDecode(buf, off); out.push(r.value); off = r.off; }
      return { value: out, off };
    }
    case 5: { // ánh xạ (map)
      const out = new Map();
      const one = () => { const k = cborDecode(buf, off); const v = cborDecode(buf, k.off); out.set(k.value, v.value); off = v.off; };
      if (len === null) { while (buf[off] !== 0xff) one(); off++; return { value: out, off }; }
      for (let i = 0; i < len; i++) one();
      return { value: out, off };
    }
    case 6: return cborDecode(buf, off); // tag: bỏ số hiệu, giải mã giá trị bên trong
    case 7:
      if (ai === 20) return { value: false, off }; if (ai === 21) return { value: true, off }; if (ai === 22) return { value: null, off };
      throw new Error('CBOR: kiểu đơn giản không hỗ trợ');
    default: throw new Error('CBOR: kiểu dữ liệu không hỗ trợ');
  }
}
const cborDecodeOne = buf => cborDecode(buf, 0).value;

/** authenticatorData (chuẩn WebAuthn, không phải CBOR): rpIdHash(32) + cờ(1) + bộ đếm(4) + [aaguid(16) + độ dài khóa(2) + id khóa + COSE_Key] */
function parseAuthData(buf) {
  if (buf.length < 37) throw new Error('authenticatorData quá ngắn');
  const rpIdHash = buf.subarray(0, 32), fb = buf[32];
  const flags = { up: !!(fb & 0x01), uv: !!(fb & 0x04), at: !!(fb & 0x40), ed: !!(fb & 0x80) };
  const signCount = buf.readUInt32BE(33);
  let off = 37, credId = null, coseKey = null;
  if (flags.at) {
    off += 16; // aaguid — không dùng tới
    const n = buf.readUInt16BE(off); off += 2;
    credId = buf.subarray(off, off + n); off += n;
    const r = cborDecode(buf, off); coseKey = r.value; off = r.off; // COSE_Key (map)
  }
  return { rpIdHash, flags, signCount, credId, coseKey };
}

/** COSE_Key (map số nguyên) → JWK dùng được với crypto.createPublicKey. Chỉ hỗ trợ EC2/P-256 (ES256, alg -7) và RSA (RS256, alg -257)
 *  — đúng hai thuật toán mọi trình duyệt / Face ID / Windows Hello / vân tay Android hiện dùng cho khóa nền tảng (platform authenticator) */
function coseToJwk(m) {
  const kty = m.get(1), alg = m.get(3);
  if (kty === 2) { // EC2
    if (m.get(-1) !== 1) throw new Error('Chỉ hỗ trợ đường cong P-256');
    return { jwk: { kty: 'EC', crv: 'P-256', x: b64u(m.get(-2)), y: b64u(m.get(-3)) }, alg };
  }
  if (kty === 3) return { jwk: { kty: 'RSA', n: b64u(m.get(-1)), e: b64u(m.get(-2)) }, alg }; // RSA
  throw new Error('Thiết bị dùng loại khóa chưa hỗ trợ (chỉ ES256 / RS256)');
}
const ALG_DIGEST = { '-7': 'sha256', '-257': 'RSA-SHA256' };
function verifySig(jwk, alg, data, signature) {
  const algName = ALG_DIGEST[String(alg)]; if (!algName) throw new Error('Thuật toán chữ ký không hỗ trợ (chỉ ES256 / RS256)');
  const key = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  try { return crypto.verify(algName, data, key, Buffer.from(signature)); } catch { return false; }
}

/** Đăng ký thiết bị mới: giải mã attestationObject (base64url, từ navigator.credentials.create) → khóa công khai + id. Không kiểm chuỗi chứng thực
 *  (attestation statement) — không cần thiết vì việc đăng ký đã bị chặn sau xác thực token thật (auth.js), không ai ngoài chủ tài khoản thêm được thiết bị */
function parseAttestation(attestationObjectB64) {
  const top = cborDecodeOne(unb64u(attestationObjectB64));
  const authData = top.get('authData'); if (!(authData instanceof Buffer) && !(authData instanceof Uint8Array)) throw new Error('Không đọc được authenticatorData');
  const ad = parseAuthData(Buffer.from(authData));
  if (!ad.flags.at || !ad.coseKey || !ad.credId) throw new Error('Phản hồi đăng ký thiếu khóa công khai');
  const { jwk, alg } = coseToJwk(ad.coseKey);
  return { credId: ad.credId, jwk, alg, flags: ad.flags, rpIdHash: ad.rpIdHash };
}

/** Xác thực một lần đăng nhập (navigator.credentials.get): kiểm chữ ký trên (authenticatorData || SHA-256(clientDataJSON)). Trả { ok, flags, rpIdHash, signCount } */
function verifyAssertion(jwk, alg, authenticatorDataB64, clientDataJSONBuf, signatureB64) {
  const authData = unb64u(authenticatorDataB64), signed = Buffer.concat([authData, sha256(clientDataJSONBuf)]);
  const ok = verifySig(jwk, alg, signed, unb64u(signatureB64));
  const ad = parseAuthData(authData);
  return { ok, flags: ad.flags, rpIdHash: ad.rpIdHash, signCount: ad.signCount };
}
/** clientDataJSON (base64url) → { buf (để băm SHA-256 — PHẢI dùng đúng byte gốc, không chuỗi lại JSON), json } */
function parseClientData(b64) {
  const buf = unb64u(b64); let json; try { json = JSON.parse(buf.toString('utf8')); } catch { throw new Error('clientDataJSON không hợp lệ'); }
  return { buf, json };
}

module.exports = { b64u, unb64u, sha256, parseAttestation, verifyAssertion, parseClientData };
