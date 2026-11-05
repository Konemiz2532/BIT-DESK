// Trang Thử token VGCA (giai đoạn 2, chỉ quản trị viên): gọi VGCA SignService trên máy này (wss://127.0.0.1:8987/<lệnh>, gửi một chuỗi, nhận một trả lời —
// đúng giao thức của vgcaplugin.js của hãng, viết lại cho gọn và để CSP không phải mở thêm), ký mã thử thách theo vài cách, gửi về server phân tích (Server/vgca.js)
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const api = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'qlcv' }, body: JSON.stringify(body || {}) })
  .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Lỗi máy chủ ' + r.status); return d; });

const vgca = (cmd, payload, ms) => VGCA.call(cmd, payload, ms); // js/vgca.js

const STEPS = [
  { key: 'version', title: 'Kết nối VGCA SignService', cmd: 'GetVersion', payload: () => 'GetVersion', ms: 15000 },
  { key: 'certinfo', title: 'Đọc chứng thư trên token (GetCertInfo)', cmd: 'GetCertInfo', payload: () => 'get_cert_info', send: true },
  { key: 'msg-rsa', title: 'Ký: SignMsg, Encode = RSA', cmd: 'SignMsg', sign: 'RSA' },
  { key: 'msg-pkcs7', title: 'Ký: SignMsg, Encode = PKCS#7', cmd: 'SignMsg', sign: 'PKCS#7' },
  { key: 'hash-rsa', title: 'Ký: SignHash, Encode = RSA', cmd: 'SignHash', sign: 'RSA' }
];
const results = [];
const env = () => ({ ua: navigator.userAgent, origin: location.origin, secure: window.isSecureContext });

function render(i, state, html) {
  const el = $('s-' + i); el.className = 'step st-' + state; el.querySelector('.det').innerHTML = html || '';
}
const tag = (ok, yes, no) => `<span class="tag ${ok ? 't-ok' : 't-bad'}">${esc(ok ? yes : no)}</span>`;
/** Tóm tắt kết quả server phân tích một lần ký */
function describe(r) {
  if (r.error) return { state: 'bad', html: esc(r.error) };
  if (r.status !== 0 && r.status != null && !r.sigLen) return { state: 'bad', html: `SignService trả Status = ${esc(r.status)} ${esc(r.message)}<br>Trường: ${esc(r.fields.join(', '))}` };
  const parts = [], how = r.rsa && r.rsa.match || (r.pkcs7Sigs || []).map(x => x.match).find(Boolean);
  if (r.sigLen) parts.push(`Chữ ký ${r.sigLen} byte${r.isPkcs7 ? ' (gói PKCS#7)' : ''}.`);
  if (r.verifyStd != null) parts.push(tag(r.verifyStd, 'Kiểm chữ ký chuẩn: ĐẠT', 'Kiểm chữ ký chuẩn: không đạt'));
  if (how) parts.push(`Token đã ký: <b>${esc(how)}</b>.`);
  else if (r.rsa) parts.push(`Khối giải mã chưa khớp cách nào: <code>${esc(r.rsa.blockHex)}</code>`);
  if (r.isPkcs7) parts.push(tag(r.pkcs7HasDigest, 'Gói chứa đúng băm mã thử thách', 'Gói không chứa băm mã thử thách'));
  if (r.cert) parts.push(`<br>Chứng thư: <b>${esc(r.cert.subject)}</b> — serial <code>${esc(r.cert.serial)}</code>, hạn ${esc(r.cert.validTo)}.`);
  if (r.chain) parts.push(tag(r.chain.ok, 'Chuỗi tin cậy tới CA gốc: ĐẠT', 'Chuỗi tin cậy: ' + (r.chain.error || 'không đạt'))
    + ' ' + r.chain.steps.map(s => esc(s.subject.split(', ').find(x => x.startsWith('CN=')) || s.subject)).join(' → '));
  if (!r.sigLen && !r.cert) parts.push(`Trường trả về: ${esc((r.fields || []).join(', '))}`);
  return { state: r.verifyStd || how ? 'ok' : r.sigLen ? 'warn' : 'warn', html: parts.join(' ') };
}

async function runStep(i) {
  const s = STEPS[i]; render(i, 'run', 'Đang chạy…' + (s.sign ? ' (chọn chứng thư / nhập PIN trên hộp thoại của Ban Cơ yếu)' : ''));
  let ch = null, request = null;
  try {
    if (s.sign) {
      ch = await api('/api/token-test/challenge');
      request = JSON.stringify({ Encode: s.sign, HashAlg: 'SHA256', HashValue: ch.hash });
    }
    const raw = await vgca(s.cmd, request || s.payload(), s.ms);
    results.push({ step: s.key, raw: String(raw).slice(0, 4000) });
    if (s.key === 'version') { render(i, 'ok', `Kết nối được. Phiên bản: <code>${esc(String(raw).slice(0, 200))}</code>`); return true; }
    if (!s.sign) { // GetCertInfo: chỉ ghi lại để xem định dạng
      ch = await api('/api/token-test/challenge');
      const r = await api('/api/token-test/result', { id: ch.id, variant: s.key, request: s.payload(), response: raw, env: env() });
      results[results.length - 1].result = r;
      render(i, r.cert ? 'ok' : 'warn', r.cert ? `Chứng thư: <b>${esc(r.cert.subject)}</b>` : `Trả về (để mình xem định dạng): <code>${esc(String(raw).slice(0, 300))}</code>`);
      return true;
    }
    const r = await api('/api/token-test/result', { id: ch.id, variant: s.key, request, response: raw, env: env() });
    results[results.length - 1].result = r;
    const d = describe(r); render(i, d.state, d.html);
    return true;
  } catch (e) {
    results.push({ step: s.key, error: e.message });
    if (ch) api('/api/token-test/result', { id: ch.id, variant: s.key, request, error: e.message, env: env() }).catch(() => {});
    render(i, 'bad', esc(e.message) + (s.key === 'version' ? '<br>Kiểm tra: SignService đang chạy chưa? Thử mở <code>https://127.0.0.1:8987</code> trong tab mới — nếu trình duyệt báo chứng chỉ không an toàn thì chọn tiếp tục, rồi quay lại bấm thử lần nữa.' : ''));
    return s.key !== 'version';
  }
}

$('steps').innerHTML = STEPS.map((s, i) => `<div class="step st-wait" id="s-${i}"><span class="ico"></span><div><b>${esc(s.title)}</b><div class="det"></div></div></div>`).join('');
$('go').onclick = async () => {
  $('go').disabled = true; $('copy').hidden = true; results.length = 0; $('note').textContent = '';
  STEPS.forEach((_, i) => render(i, 'wait', ''));
  for (let i = 0; i < STEPS.length; i++) if (!await runStep(i)) break;
  $('go').disabled = false; $('go').textContent = 'Chạy lại'; $('copy').hidden = false;
  $('rawBox').hidden = false; $('raw').textContent = JSON.stringify({ env: env(), results }, null, 1);
};
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('raw').textContent); $('note').textContent = 'Đã sao chép.'; }
  catch { $('note').textContent = 'Không sao chép được — hãy bôi đen khung Chi tiết rồi Ctrl+C.'; }
};
