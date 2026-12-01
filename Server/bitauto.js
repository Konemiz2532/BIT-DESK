// server/bitauto.js — Lần 422: phát bản cập nhật tự động cho app BIT Auto DLA (file tĩnh, KHÔNG đăng nhập) tại tên miền riêng.
// Trang /download (HTML, ghép từ version.json) + /icon.svg, /logo.svg (Server/bitauto-assets) và đúng 3 loại file: /version.json, /version.json.p7s, /BIT-Auto-DLA-<x.y.z>.exe. Mọi đường dẫn khác → 404. Máy chủ KHÔNG chạy / mở / giải nén file .exe.
// Thư mục: <gốc dự án>/BitAuto/{incoming (khu nhận, không công khai), files (các .exe), current (version.json + .p7s hiện hành), releases, publish.log}
// Công bố bản mới bằng Deploy\bitauto-publish.ps1 (kiểm tra rồi mới ghi vào files/ và current/).
const fs = require('fs'), path = require('path');
const HOST = (process.env.BITAUTO_HOST || 'bitautodla.bitdxstudio.com').toLowerCase();
const DIR = process.env.BITAUTO_DIR || path.join(__dirname, '..', '..', 'BitAuto');
const EXE = /^\/BIT-Auto-DLA-\d+\.\d+\.\d+\.exe$/;
const BASE = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'" };

/** Yêu cầu này gửi tới tên miền cập nhật? (Cloudflare giữ nguyên Host) */
const isHost = req => String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '') === HOST;

function plain(res, code, msg) { res.writeHead(code, { ...BASE, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(msg); }

const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CSS = `:root{--tx:#fff;--mu:rgba(255,255,255,.78);--ln:rgba(255,255,255,.2);--ac:#e11d2e;--acx:#fff}
*{box-sizing:border-box}html{background:#070607}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;color:var(--tx);font:16px/1.5 system-ui,"Segoe UI",Roboto,sans-serif;background:radial-gradient(900px 600px at 92% 95%,rgba(255,38,52,.85),transparent 70%),radial-gradient(700px 500px at 5% 105%,rgba(190,18,30,.55),transparent 70%),linear-gradient(160deg,#050505 0%,#14090b 45%,#3b0a10 100%);background-attachment:fixed}
header{background:rgba(0,0,0,.35);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border-bottom:1px solid var(--ln)}
.hd{display:flex;align-items:center;gap:12px;padding:12px 24px;font-weight:700;letter-spacing:.08em;font-size:1rem}.hd img{width:40px;height:auto;display:block}
.wrap{flex:1;display:flex;flex-direction:column;align-items:center;gap:24px;padding:24px 16px}
@media (min-width:1000px){.wrap{flex-direction:row;align-items:flex-start;justify-content:center;gap:28px;padding:32px 24px}.wrap a.gl{display:none}.wrap main{order:2;flex:0 0 460px;width:460px;position:sticky;top:24px}.wrap .guide{order:1;flex:1 1 0;min-width:0}}
footer{padding:20px 16px;text-align:center;color:var(--mu);font-size:.85rem;border-top:1px solid var(--ln);background:rgba(0,0,0,.25)}
main{width:100%;max-width:520px;background:rgba(255,255,255,.09);backdrop-filter:blur(22px) saturate(140%);-webkit-backdrop-filter:blur(22px) saturate(140%);border:1px solid rgba(255,255,255,.22);border-radius:20px;padding:32px 28px;box-shadow:0 20px 60px rgba(0,0,0,.45),inset 0 1px 0 rgba(255,255,255,.18)}
.app{display:flex;align-items:center;gap:16px;margin:0 0 24px}.app img{width:64px;height:64px;flex:none;border-radius:16px;box-shadow:0 6px 18px rgba(0,0,0,.4)}.app h1{margin:0}.app .sub{margin:2px 0 0}
h1{margin:0;font-size:1.6rem;line-height:1.25}.sub{margin:0;color:var(--mu)}
.ver{display:flex;flex-wrap:wrap;gap:6px 16px;margin:0 0 20px;padding:14px 16px;border:1px solid var(--ln);border-radius:12px;background:rgba(0,0,0,.2);color:var(--mu);font-size:.95rem}
.ver b{color:var(--tx);font-size:1.05rem}
a.dl{display:flex;align-items:center;justify-content:center;gap:10px;min-height:52px;padding:12px 20px;border-radius:12px;background:linear-gradient(180deg,#ff3b47,#d41426);color:var(--acx);font-weight:600;font-size:1.05rem;text-decoration:none;box-shadow:0 8px 24px rgba(225,29,46,.45);transition:filter .15s,transform .15s}
a.dl:hover{filter:brightness(1.1)}a.dl:active{transform:translateY(1px)}a.dl:focus-visible{outline:3px solid #fff;outline-offset:3px}
.note{margin:20px 0 0;color:var(--mu);font-size:.92rem}.note b{color:var(--tx)}
details{margin-top:16px;color:var(--mu);font-size:.88rem}summary{cursor:pointer;min-height:32px}summary:focus-visible{outline:2px solid #fff;outline-offset:2px}
code{display:block;margin-top:6px;padding:8px 10px;border-radius:8px;background:rgba(0,0,0,.35);color:var(--tx);font:.8rem/1.4 ui-monospace,Consolas,monospace;word-break:break-all}
.empty{padding:18px;border:1px dashed var(--ln);border-radius:12px;color:var(--mu);text-align:center}
.guide{width:100%;max-width:760px;background:rgba(255,255,255,.07);backdrop-filter:blur(22px) saturate(140%);-webkit-backdrop-filter:blur(22px) saturate(140%);border:1px solid rgba(255,255,255,.2);border-radius:20px;padding:28px;box-shadow:0 20px 60px rgba(0,0,0,.4),inset 0 1px 0 rgba(255,255,255,.15);scroll-margin-top:16px}
.guide .gt{margin:0 0 18px;padding-bottom:14px;border-bottom:2px solid;border-image:linear-gradient(90deg,#ff3b47,rgba(255,59,71,0)) 1;font-size:2.1rem;font-weight:800;letter-spacing:.02em;line-height:1.15;background:linear-gradient(90deg,#fff 20%,#ff8a92);-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent}.guide .gh{margin:0 0 6px;font-size:1.4rem;line-height:1.25}.guide .gs{margin:0 0 18px;color:var(--mu);font-size:.95rem}
.guide details{margin:0;border-top:1px solid var(--ln);font-size:.95rem;color:var(--tx)}.guide details:last-child{border-bottom:1px solid var(--ln)}
.guide summary{display:flex;align-items:center;gap:10px;padding:12px 4px;min-height:44px;cursor:pointer;font-weight:600;font-size:1rem;list-style:none}.guide summary::-webkit-details-marker{display:none}
.guide summary::after{content:"";margin-left:auto;width:8px;height:8px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg);transition:transform .15s;flex:none}
.guide details[open]>summary::after{transform:rotate(225deg)}
.guide details>:not(summary){margin-left:4px;margin-right:4px}.guide details>:last-child{margin-bottom:16px}
.guide h3{margin:16px 0 6px;font-size:.95rem;color:var(--mu);text-transform:none}
.guide p{margin:8px 0;color:var(--mu)}.guide ul,.guide ol{margin:8px 0;padding-left:22px;color:var(--mu)}.guide li{margin:4px 0}.guide b{color:var(--tx)}
.guide a{color:#ffb3b8;text-underline-offset:3px}.guide a:hover{color:#fff}.guide a:focus-visible{outline:2px solid #fff;outline-offset:2px;border-radius:3px}
.guide tt{padding:1px 6px;border-radius:6px;background:rgba(0,0,0,.35);color:var(--tx);font:.85em ui-monospace,Consolas,monospace;word-break:break-word}
.guide pre{margin:8px 0;padding:10px 12px;border-radius:8px;background:rgba(0,0,0,.35);color:var(--tx);font:.8rem/1.45 ui-monospace,Consolas,monospace;overflow-x:auto}
.guide .tip{padding:10px 12px;border-left:3px solid var(--ac);border-radius:6px;background:rgba(0,0,0,.25)}
.guide .tb{overflow-x:auto;margin:8px 0}.guide table{border-collapse:collapse;width:100%;min-width:480px;font-size:.88rem}.guide th,.guide td{padding:8px 10px;border:1px solid var(--ln);text-align:left;vertical-align:top;color:var(--mu)}.guide th{color:var(--tx);background:rgba(0,0,0,.25)}.guide td:first-child{color:var(--tx)}
a.gl{display:block;margin-top:14px;text-align:center;color:var(--mu);font-size:.92rem;text-underline-offset:3px}a.gl:hover{color:#fff}a.gl:focus-visible{outline:2px solid #fff;outline-offset:3px;border-radius:3px}
@media (max-width:480px){.guide{padding:20px 16px}}
@media (prefers-reduced-motion:reduce){a.dl,.guide summary::after{transition:none}}`;
let GUIDE = ''; try { GUIDE = fs.readFileSync(path.join(__dirname, 'bitauto-assets', 'guide.html'), 'utf8'); } catch { }
const ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m0 0 5-5m-5 5-5-5M5 21h14"/></svg>';
function downloadPage(req, res) {
  let m = null; try { m = JSON.parse(fs.readFileSync(path.join(DIR, 'current', 'version.json'), 'utf8')); } catch { }
  const ok = m && /^\d+\.\d+\.\d+$/.test(String(m.version)) && fs.existsSync(path.join(DIR, 'files', 'BIT-Auto-DLA-' + m.version + '.exe'));
  let body;
  if (ok) {
    const mb = (Number(m.size) / 1048576).toFixed(1).replace('.', ','), d = m.publishedAt ? new Date(m.publishedAt) : null;
    const when = d && !isNaN(d) ? new Date(d.getTime() + 7 * 3600e3).toISOString().slice(0, 10).split('-').reverse().join('/') : '';
    body = `<div class="ver"><span>Phiên bản <b>${esc(m.version)}</b></span><span>${esc(mb)} MB</span>${when ? `<span>Phát hành ${when}</span>` : ''}</div>
<a class="dl" href="/BIT-Auto-DLA-${esc(m.version)}.exe" download>${ICON}<span>Tải BIT Auto DLA ${esc(m.version)}</span></a>
<p class="note">Dành cho <b>Windows</b>. Tải về rồi bấm đúp để chạy, không cần cài đặt. Các lần sau, app tự báo khi có bản mới.</p>
<details><summary>Windows báo "đã bảo vệ PC của bạn"?</summary><p>Đây là cảnh báo chung với phần mềm mới. Chọn <b>Thông tin khác</b> rồi <b>Vẫn chạy</b>.</p></details>
<details><summary>Mã kiểm tra SHA-256</summary><code>${esc(m.sha256)}</code></details>
<a class="gl" href="#huong-dan">Xem hướng dẫn sử dụng ↓</a>`;
  } else body = '<div class="empty">Chưa có bản phát hành. Vui lòng quay lại sau.</div>';
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Tải BIT Auto DLA</title><link rel="icon" type="image/svg+xml" href="/icon.svg?v=2"><link rel="icon" type="image/png" sizes="32x32" href="/icon-32.png?v=2"><link rel="shortcut icon" href="/favicon.ico?v=2"><link rel="apple-touch-icon" href="/icon-180.png?v=2"><meta name="theme-color" content="#14090b"><style>${CSS}</style></head><body><header><div class="hd"><img src="/logo.svg" alt="" width="40" height="37"><span>BIT DX STUDIO</span></div></header><div class="wrap"><main><div class="app"><img src="/icon.svg?v=2" alt="" width="64" height="64"><div><h1>BIT Auto DLA</h1><p class="sub">Tải bản mới nhất cho máy tính Windows.</p></div></div>${body}</main>${GUIDE ? '<section class="guide" id="huong-dan">' + GUIDE + '</section>' : ''}</div><footer>© ${new Date().getFullYear()} BIT DX STUDIO</footer></body></html>`;
  const b = Buffer.from(html, 'utf8');
  res.writeHead(200, { ...BASE, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': b.length, 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : b);
}

const ASSET = { '/icon.svg': 'image/svg+xml', '/logo.svg': 'image/svg+xml', '/icon-32.png': 'image/png', '/icon-180.png': 'image/png', '/favicon.ico': 'image/x-icon' };
function serve(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, HEAD'); return plain(res, 405, 'Method Not Allowed'); }
  const p = new URL(req.url, 'http://x').pathname;
  try {
    if (p === '/') { res.writeHead(302, { ...BASE, Location: '/download', 'Cache-Control': 'no-store' }); return res.end(); }
    if (ASSET[p]) {
      const b = fs.readFileSync(path.join(__dirname, 'bitauto-assets', p.slice(1)));
      res.writeHead(200, { ...BASE, 'Content-Type': ASSET[p], 'Content-Length': b.length, 'Cache-Control': 'public, max-age=3600' });
      return res.end(req.method === 'HEAD' ? undefined : b);
    }
    if (p === '/download' || p === '/download/') return downloadPage(req, res);
    if (p === '/version.json' || p === '/version.json.p7s') {   // manifest nhỏ: đọc mỗi lần (luôn mới), không cache
      const b = fs.readFileSync(path.join(DIR, 'current', p.slice(1)));
      res.writeHead(200, { ...BASE, 'Content-Type': p.endsWith('.json') ? 'application/json; charset=utf-8' : 'application/octet-stream', 'Content-Length': b.length, 'Cache-Control': 'no-store' });
      return res.end(req.method === 'HEAD' ? undefined : b);
    }
    if (EXE.test(p)) {
      const f = path.join(DIR, 'files', p.slice(1)), st = fs.statSync(f);
      const h = { ...BASE, 'Content-Type': 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Disposition': 'attachment; filename="' + p.slice(1) + '"' };
      let a = 0, z = st.size - 1, code = 200;
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));   // tải tiếp khi đứt mạng
      if (m && (m[1] || m[2])) {
        if (m[1]) { a = +m[1]; if (m[2]) z = Math.min(z, +m[2]); } else { a = Math.max(0, st.size - +m[2]); }
        if (a > z || a >= st.size) { res.writeHead(416, { ...BASE, 'Content-Range': 'bytes */' + st.size }); return res.end(); }
        code = 206; h['Content-Range'] = `bytes ${a}-${z}/${st.size}`;
      }
      h['Content-Length'] = z - a + 1;
      res.writeHead(code, h);
      if (req.method === 'HEAD') return res.end();
      const rs = fs.createReadStream(f, { start: a, end: z });
      rs.on('error', () => res.destroy()); res.on('close', () => rs.destroy()); return rs.pipe(res);
    }
  } catch (e) { if (e.code !== 'ENOENT') console.log('[bitauto]', e.message); }
  return plain(res, 404, 'Not Found');
}

module.exports = { isHost, serve, DIR, HOST };
