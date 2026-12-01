// server/bitdx.js — Lần 423: trang chủ công ty BIT DX STUDIO tại tên miền gốc bitdxstudio.com (HTML tĩnh, KHÔNG đăng nhập).
// Nội dung nằm ở Server/bitdx-assets/ (index.html + ảnh + phông Be Vietnam Pro tự lưu, không tải từ bên ngoài).
// www.bitdxstudio.com → 301 về tên miền gốc. Chỉ GET/HEAD; mọi đường dẫn ngoài danh sách → 404. Phần còn lại của ứng dụng KHÔNG truy cập được qua các tên miền này.
const fs = require('fs'), path = require('path');
const HOST = (process.env.BITDX_HOST || 'bitdxstudio.com').toLowerCase();
const DIR = path.join(__dirname, 'bitdx-assets');
const hostOf = req => String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
const isHost = req => { const h = hostOf(req); return h === HOST || h === 'www.' + HOST; };
const CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const BASE = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Content-Security-Policy': CSP };
const FILES = { '/logo.svg': 'image/svg+xml', '/favicon.svg': 'image/svg+xml', '/bit-desk.png': 'image/png', '/bit-auto-dla.png': 'image/png', '/apple-touch-icon.png': 'image/png' };
const FONT = /^\/fonts\/(bvp-\d{3}-[a-z-]+\.woff2)$/;
let INDEX = null;
const index = () => INDEX || (INDEX = fs.readFileSync(path.join(DIR, 'index.html')));

function plain(res, code, msg) { res.writeHead(code, { ...BASE, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(msg); }
function send(req, res, type, buf, cache) {
  res.writeHead(200, { ...BASE, 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': cache });
  res.end(req.method === 'HEAD' ? undefined : buf);
}

function serve(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, HEAD'); return plain(res, 405, 'Method Not Allowed'); }
  const u = new URL(req.url, 'http://x'), p = u.pathname;
  if (hostOf(req) !== HOST) { res.writeHead(301, { ...BASE, Location: 'https://' + HOST + p + u.search, 'Cache-Control': 'public, max-age=3600' }); return res.end(); }
  try {
    if (p === '/' || p === '/index.html') return send(req, res, 'text/html; charset=utf-8', index(), 'public, max-age=300');
    if (FILES[p]) return send(req, res, FILES[p], fs.readFileSync(path.join(DIR, p.slice(1))), 'public, max-age=3600');
    const f = FONT.exec(p);
    if (f) return send(req, res, 'font/woff2', fs.readFileSync(path.join(DIR, 'fonts', f[1])), 'public, max-age=31536000, immutable');
  } catch (e) { if (e.code !== 'ENOENT') console.log('[bitdx]', e.message); }
  return plain(res, 404, 'Not Found');
}

module.exports = { isHost, serve, HOST, DIR };
