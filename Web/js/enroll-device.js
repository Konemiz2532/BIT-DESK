// js/enroll-device.js — trang /enroll-device.html (Lần 216): mở từ mã QR tạo trên máy tính (Cài đặt → Xác thực 2 lớp), KHÔNG cần đăng nhập ở trang này.
// Chỉ làm được MỘT việc: đăng ký passkey của chính thiết bị đang mở trang (Face ID / vân tay) cho đúng tài khoản đã tạo mã, dùng đúng mã một-lần trong địa chỉ.
const $ = id => document.getElementById(id);
const api = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'qlcv' }, body: JSON.stringify(body) })
  .then(async r => ({ ok: r.ok, status: r.status, d: await r.json().catch(() => ({})) }));
function show(text, kind) { const m = $('msg'); m.textContent = text; m.className = 'msg' + (kind ? ' ' + kind : ''); }

if (typeof CONFIG !== 'undefined') $('foot').textContent = `© ${new Date().getFullYear()} Bản quyền thuộc về ${CONFIG.AUTHOR}`;

const token = new URLSearchParams(location.search).get('t') || '';

(async () => {
  if (location.protocol === 'file:') return show('Trang này cần chạy qua máy chủ.', 'info');
  if (!token) { $('sub').textContent = 'Thiếu mã'; return show('Địa chỉ không có mã — hãy quét lại mã QR trên máy tính (Cài đặt → Xác thực 2 lớp).'); }
  if (!Passkey.supported()) { $('sub').textContent = 'Không hỗ trợ'; return show('Trình duyệt này chưa hỗ trợ Face ID / vân tay (passkey). Hãy dùng Safari (iPhone) hoặc Chrome (Android) bản mới.'); }
  const r = await api('/api/auth/device-enroll/info', { token });
  if (!r.ok) { $('sub').textContent = 'Mã không còn dùng được'; return show(r.d.error || 'Lỗi ' + r.status); }
  $('sub').textContent = `Thêm thiết bị này cho tài khoản ${r.d.fullName || r.d.username}`;
  $('body').innerHTML = `<button class="btn" type="button" id="go">Xác thực bằng Face ID / vân tay</button>`;
  $('go').onclick = async () => {
    const b = $('go'); b.disabled = true; b.textContent = 'Đang xác thực…'; show('');
    try {
      const c = await api('/api/auth/device-enroll/challenge', { token });
      if (!c.ok) throw new Error(c.d.error || 'Lỗi ' + c.status);
      const reg = await Passkey.register(c.d.challenge, c.d.rpId, c.d.userId, c.d.userName, c.d.displayName, c.d.exclude);
      const label = /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Điện thoại Android' : 'Thiết bị';
      const done = await api('/api/auth/device-enroll/register', { token, label, ...reg });
      if (!done.ok) throw new Error(done.d.error || 'Lỗi ' + done.status);
      $('body').innerHTML = ''; show('Đã thêm thiết bị. Lần đăng nhập sau trên máy này, trang Đăng nhập sẽ tự mời xác thực bằng Face ID / vân tay.', 'ok');
    } catch (e) { show(e.message); b.disabled = false; b.textContent = 'Xác thực bằng Face ID / vân tay'; }
  };
})();
