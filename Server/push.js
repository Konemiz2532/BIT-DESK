// server/push.js — thông báo đẩy (Web Push, Lần 83): điện thoại / máy tính nhận thông báo cả khi đã đóng app.
// Trình duyệt đăng ký với máy chủ đẩy của hãng (Google FCM, Apple, Mozilla, Microsoft) → gửi "endpoint" + khóa lên đây (bảng push_subs, accounts.db).
// Có tin mới (chat.js post) → mã hóa nội dung (aes128gcm, RFC 8291) + ký VAPID (ES256, RFC 8292) → POST tới endpoint. Chỉ dùng crypto của Node, không thư viện ngoài.
// Nội dung mã hóa đầu cuối: máy chủ đẩy của hãng không đọc được. Dù vậy tin nhắn chỉ báo người gửi (không kèm nội dung) — màn hình khóa ai cũng nhìn thấy.
// Mỗi thiết bị gắn với một phiên đăng nhập: đăng xuất / hết phiên / bị đóng phiên → thiết bị đó thôi nhận. Thiết bị đang mở app (vừa gọi API) → không đẩy (đã tự cập nhật).
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const cfg = require('./config-server'), auth = require('./auth'), { adb } = auth;

const KEY_FILE = process.env.PUSH_KEY_FILE || path.join(cfg.DATA_DIR, 'push-vapid.json');
const ACTIVE_MS = 35e3;          // thiết bị gọi API trong khoảng này = đang mở app (web tự hỏi tin mới 4–30 giây/lần khi đang hiện) → không đẩy
const TTL = 24 * 3600;           // máy chủ đẩy giữ tin tối đa 1 ngày nếu thiết bị đang tắt
const MAX_FAIL = 10;             // lỗi liên tiếp quá số này → bỏ đăng ký
// Chỉ gửi tới máy chủ đẩy chính thức: endpoint do trình duyệt gửi lên, không kiểm thì kẻ xấu lợi dụng server gọi vào mạng nội bộ (SSRF)
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];
/** Nhóm thông báo người dùng tự bật / tắt (trang Cài đặt → Cài đặt thông báo). Mặc định bật hết */
const CATS = ['msg', 'task', 'proposal', 'meeting', 'approval', 'todo', 'system'];
const DEFAULT_PREFS = { ...Object.fromEntries(CATS.map(c => [c, true])), sound: true, todoTitle: false };   // todoTitle: hiện tiêu đề nhắc việc trong thông báo đẩy (mặc định TẮT: màn hình khóa ai cũng đọc được)

adb.exec(`CREATE TABLE IF NOT EXISTS push_subs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, session_id INTEGER NOT NULL,
  endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, user_agent TEXT, created_at INTEGER NOT NULL, last_ok_at INTEGER, fails INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subs(user_id);
CREATE TABLE IF NOT EXISTS push_prefs (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, prefs TEXT NOT NULL);`);

const b64u = b => Buffer.from(b).toString('base64url');
const unb64u = s => Buffer.from(String(s || ''), 'base64url');

// ===== Khóa VAPID: sinh một lần (P-256), lưu Data/push-vapid.json. Mất file → mọi thiết bị phải bật thông báo lại =====
let vapid = null;
function keys() {
  if (vapid) return vapid;
  let j = null; try { j = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8')); } catch { }
  if (!j || !j.d || !j.pub) {
    const ec = crypto.createECDH('prime256v1'); ec.generateKeys();
    j = { pub: b64u(ec.getPublicKey()), d: b64u(ec.getPrivateKey()), at: new Date().toISOString() };
    fs.writeFileSync(KEY_FILE, JSON.stringify(j), { mode: 0o600 });
  }
  const pub = unb64u(j.pub);
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: j.d, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) } });
  return (vapid = { pub: j.pub, key });
}
/** Chủ thể VAPID (hãng liên hệ khi có sự cố): địa chỉ web công khai; Apple không nhận localhost */
const subject = () => cfg.PUSH_SUBJECT || (cfg.PUBLIC_ORIGINS || []).find(o => o.startsWith('https://')) || 'mailto:admin@localhost.localdomain';
function vapidHeader(endpoint) {
  const v = keys(), aud = new URL(endpoint).origin;
  const data = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' })) + '.' + b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject() }));
  const sig = crypto.sign('sha256', Buffer.from(data), { key: v.key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${data}.${b64u(sig)}, k=${v.pub}`;
}

/** Mã hóa nội dung theo RFC 8291 (aes128gcm, một bản ghi). t = { asPrivate, salt } chỉ để kiểm thử theo dữ liệu mẫu của RFC */
function encrypt(payload, p256dh, authSecret, t = {}) {
  const ua = unb64u(p256dh), sec = unb64u(authSecret);
  if (ua.length !== 65 || sec.length !== 16) throw new Error('Khóa đăng ký không hợp lệ');
  const ec = crypto.createECDH('prime256v1');
  if (t.asPrivate) ec.setPrivateKey(unb64u(t.asPrivate)); else ec.generateKeys();
  const as = ec.getPublicKey(), shared = ec.computeSecret(ua), salt = t.salt ? unb64u(t.salt) : crypto.randomBytes(16);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, sec, Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const head = Buffer.alloc(21); salt.copy(head, 0); head.writeUInt32BE(4096, 16); head[20] = 65;
  return Buffer.concat([head, as, body]);
}

const hostOk = ep => { try { const u = new URL(ep); return u.protocol === 'https:' && !u.port && PUSH_HOSTS.some(r => r.test(u.hostname)); } catch { return false; } };

/** Gửi một thông báo tới một thiết bị. Trả mã HTTP (0 = lỗi mạng). 404 / 410 = thiết bị đã gỡ đăng ký → xóa */
async function sendOne(s, msg) {
  let st = 0;
  try {
    const r = await fetch(s.endpoint, { method: 'POST', signal: AbortSignal.timeout(15e3), body: encrypt(JSON.stringify(msg), s.p256dh, s.auth),
      headers: { Authorization: vapidHeader(s.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(TTL), Urgency: msg.hi ? 'high' : 'normal' } });
    st = r.status;
  } catch { }
  if (st === 404 || st === 410) adb.prepare('DELETE FROM push_subs WHERE id = ?').run(s.id);
  else if (st >= 200 && st < 300) adb.prepare('UPDATE push_subs SET last_ok_at = ?, fails = 0 WHERE id = ?').run(Date.now(), s.id);
  else adb.prepare('UPDATE push_subs SET fails = fails + 1 WHERE id = ?').run(s.id), adb.prepare('DELETE FROM push_subs WHERE id = ? AND fails >= ?').run(s.id, MAX_FAIL);
  return st;
}

// ===== Thiết bị đang mở app: server.js báo mỗi lần phiên gọi API (chỉ trong bộ nhớ) =====
const seenAt = new Map();
const seen = sid => { if (sid) seenAt.set(sid, Date.now()); };
setInterval(() => { const old = Date.now() - ACTIVE_MS; for (const [k, t] of seenAt) if (t < old) seenAt.delete(k); }, 60e3).unref();

const prefsOf = uid => { try { return { ...DEFAULT_PREFS, ...JSON.parse((adb.prepare('SELECT prefs FROM push_prefs WHERE user_id = ?').get(uid) || {}).prefs || '{}') }; } catch { return { ...DEFAULT_PREFS }; } };
/** Thiết bị còn nhận được của một người: phiên đăng nhập còn hạn, tài khoản còn hoạt động */
const subsOf = uid => adb.prepare(`SELECT p.* FROM push_subs p JOIN sessions s ON s.id = p.session_id JOIN users u ON u.id = p.user_id
  WHERE p.user_id = ? AND s.expires_at > ? AND u.active = 1`).all(uid, Date.now());

/** Gửi cho một người theo nhóm (cat). msg = { t: tiêu đề, b: nội dung, u: trang mở khi bấm, g: tag (cùng tag → thay thông báo cũ) }. force: gửi thử (bỏ qua tùy chọn, thiết bị đang mở) */
async function toUser(uid, cat, msg, force = false) {
  const pr = prefsOf(uid);
  if (!force && cat && pr[cat] === false) return [];
  const list = subsOf(uid).filter(s => force || !(Date.now() - (seenAt.get(s.session_id) || 0) < ACTIVE_MS));
  return Promise.all(list.map(s => sendOne(s, { ...msg, s: pr.sound ? 0 : 1 })));
}

const cut = (s, n = 120) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const NOTICE_CAT = { todo: 'todo', task: 'task', soon: 'task', proposal: 'proposal', meeting: 'meeting', meetings: 'meeting' };
/** chat.js gọi sau khi lưu một tin: chat = { id, kind, title }, m = { id, userId (người gửi, null = hệ thống), kind, body, link }, members = id người nhận */
function onMessage(chat, m, members) {
  if (!members.length || m.kind === 'event') return;
  let cat, msg;
  if (chat.kind === 'notice') { cat = NOTICE_CAT[m.kind] || 'system'; msg = { t: m.kind === 'todo' ? 'Nhắc việc' : 'Thông báo', b: m.kind === 'todo' ? 'Bạn có một nhắc việc' : cut(m.body), u: m.link || `messages.html#c=${chat.id}`, g: 'n' + m.id }; }
  else if (chat.kind === 'ticket') { cat = 'approval'; msg = { t: 'Ticket phản ánh mới', b: cut(m.body), u: `messages.html#c=${chat.id}`, g: 't' + m.id, hi: 1 }; }   // Lần 322: root nhận phiếu phản ánh
  else if (chat.kind === 'fb') { cat = 'system'; msg = { t: 'BIT - Phản ánh', b: cut(m.body), u: `messages.html#c=${chat.id}`, g: 'f' + m.id }; }   // người gửi nhận xác nhận / kết quả
  else if (chat.kind === 'hr') { cat = 'approval'; msg = { t: 'BIT - Nhân sự', b: cut(m.body), u: `messages.html#c=${chat.id}`, g: 'h' + m.id }; }   // Lần 366: kết quả duyệt đơn từ
  else if (chat.kind === 'approval') { cat = 'approval'; msg = { t: 'Yêu cầu cần phê duyệt', b: cut(m.body), u: `messages.html#c=${chat.id}`, g: 'a' + m.id, hi: 1 }; }
  else {
    const who = (adb.prepare('SELECT full_name, username FROM users WHERE id = ?').get(m.userId) || {});
    const name = who.full_name || who.username || 'Một người';
    cat = 'msg'; msg = { t: 'Tin nhắn mới', b: chat.kind === 'group' ? `${name} đã nhắn trong nhóm ${cut(chat.title, 60)}` : `${name} đã gửi tin nhắn cho bạn`, u: `messages.html#c=${chat.id}`, g: 'c' + chat.id, hi: 1 };
  }
  for (const uid of members) toUser(uid, cat, m.kind === 'todo' && chat.kind === 'notice' && prefsOf(uid).todoTitle ? { ...msg, b: cut(m.body) } : msg).catch(() => {});   // nhắc việc: người dùng bật "hiện tiêu đề" mới kèm nội dung
}

/** /api/push/*: khóa công khai, đăng ký / hủy thiết bị, tùy chọn, gửi thử */
async function handle(req, res, p, u, { readBody, send }) {
  if (!p.startsWith('/api/push/')) return false;
  const m = req.method;
  if (p === '/api/push/state' && m === 'GET')
    return send(res, 200, { key: keys().pub, prefs: prefsOf(u.id), devices: subsOf(u.id).length }), true;
  if (p === '/api/push/subscribe' && m === 'POST') {
    const d = await readBody(req), ep = String(d.endpoint || ''), k = d.keys || {};
    if (ep.length > 1000 || !hostOk(ep)) return send(res, 400, { error: 'Máy chủ thông báo của trình duyệt này không được hỗ trợ' }), true;
    if (unb64u(k.p256dh).length !== 65 || unb64u(k.auth).length !== 16) return send(res, 400, { error: 'Khóa đăng ký không hợp lệ' }), true;
    // cùng endpoint (thiết bị đăng nhập lại / tài khoản khác trên cùng máy) → gắn sang người + phiên hiện tại
    adb.prepare(`INSERT INTO push_subs (user_id, session_id, endpoint, p256dh, auth, user_agent, created_at) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, session_id = excluded.session_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent, fails = 0`)
      .run(u.id, u.sid, ep, String(k.p256dh), String(k.auth), String(req.headers['user-agent'] || '').slice(0, 300), Date.now());
    return send(res, 200, { ok: true, devices: subsOf(u.id).length }), true;
  }
  if (p === '/api/push/unsubscribe' && m === 'POST') {
    const d = await readBody(req);
    adb.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').run(String(d.endpoint || ''), u.id);
    return send(res, 200, { ok: true, devices: subsOf(u.id).length }), true;
  }
  if (p === '/api/push/prefs' && m === 'PUT') {
    const d = await readBody(req), cur = prefsOf(u.id);
    for (const k of Object.keys(DEFAULT_PREFS)) if (k in d) cur[k] = !!d[k];
    adb.prepare('INSERT INTO push_prefs (user_id, prefs) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET prefs = excluded.prefs').run(u.id, JSON.stringify(cur));
    return send(res, 200, { prefs: cur }), true;
  }
  if (p === '/api/push/test' && m === 'POST') {
    const r = await toUser(u.id, null, { t: 'Thông báo thử', b: 'Thiết bị này đã nhận được thông báo. Bấm để mở Cài đặt thông báo.', u: 'settings.html#notify', g: 'test' }, true);
    return send(res, 200, { sent: r.length, ok: r.filter(s => s >= 200 && s < 300).length }), true;
  }
  return send(res, 404, { error: 'Không tìm thấy' }), true;
}

module.exports = { handle, onMessage, seen, encrypt, hostOk, CATS };
