// js/settings-embed.js — trang Cài đặt TÀI KHOẢN (bảo mật, thông báo, giao diện, cá nhân hóa, giới thiệu) hiện ngay trong khung của QLTS / QLHTTT / QLCT (Lần 342).
// Trước đây "Cài đặt" ở menu tài khoản của các chức năng này chuyển sang settings.html — trang nằm trong khung Quản lý công việc. Nay là một màn hình của CHÍNH chức năng đang dùng:
// thanh bên / thanh trên giữ nguyên, địa chỉ #account (các mục: #account/security, #account/notify…).
// Cách làm: lấy "mảnh" trang Cài đặt của QLCV (cùng cổng quyền như mở trang thường), thay vào vùng nội dung, nạp js/settings.js (+ twofa-ui, webauthn, qrcode) rồi chạy window.PageInit
// với tiền tố địa chỉ SET_BASE; rời màn hình thì gỡ mọi sự kiện / bộ đếm giờ của trang (giống app.js của QLCV).
window.SettingsEmbed = (() => {
  'use strict';
  const BASE = 'account', loaded = {};
  const scope = { on: false, undo: [] };
  let patched = false, cur = null;

  const loadScript = src => loaded[src] || (loaded[src] = new Promise((ok, no) => {
    if (document.querySelector(`script[src^="${src}"]`)) return ok();
    const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Không tải được ' + src)); document.head.append(s);
  }));

  /** Trong lúc PageInit chạy: ghi lại mọi addEventListener (window / document) + setInterval để rời trang thì gỡ hết (vào lại không bị nhân đôi) */
  function patch() {
    if (patched) return; patched = true;
    const wAdd = window.addEventListener, dAdd = document.addEventListener, wRem = window.removeEventListener, dRem = document.removeEventListener, sI = window.setInterval;
    // người đăng ký 'account-ready' khi tài khoản đã biết (sự kiện chỉ phát một lần lúc mở trang, twofa-ui.js / settings.js nạp muộn) được gọi bù ngay — như app.js của QLCV
    window.addEventListener = function (t, f, o) { if (t === 'account-ready' && window.__user && typeof f === 'function') setTimeout(() => f.call(window, new CustomEvent('account-ready', { detail: window.__user })), 0); if (scope.on) scope.undo.push(() => wRem.call(window, t, f, o)); return wAdd.call(this, t, f, o); };
    document.addEventListener = function (t, f, o) { if (scope.on) scope.undo.push(() => dRem.call(document, t, f, o)); return dAdd.call(this, t, f, o); };
    window.setInterval = function (...a) { const id = sI.apply(window, a); if (scope.on) scope.undo.push(() => clearInterval(id)); return id; };
  }

  const mounted = () => !!cur;

  /** Hiện trang Cài đặt vào phần tử host */
  async function mount(host, alive = () => true) {   // alive(): người dùng đã bấm sang màn hình khác trong lúc tải thì bỏ
    dispose(); patch();
    const res = await fetch('settings.html', { headers: { 'X-Requested-With': 'qlcv' }, cache: 'no-store' });
    if (res.status === 401) { location.href = 'login.html?expired=1'; return; }
    if (!res.ok) throw new Error('Không mở được trang Cài đặt (' + res.status + ')');
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html'), main = doc.querySelector('main');
    if (!main) throw new Error('Trang Cài đặt không hợp lệ');
    if (!alive()) return;
    host.innerHTML = main.innerHTML; host.classList.add('set-embed');
    // liên kết nội bộ #mục → #account/mục (nút quay lại "#" → #account); liên kết đổi mật khẩu quay về đúng màn hình này
    host.querySelectorAll('a[href^="#"]').forEach(a => { const h = a.getAttribute('href').slice(1); a.setAttribute('href', '#' + BASE + (h ? '/' + h : '')); });
    host.querySelectorAll('a[href^="change-password.html"]').forEach(a => { a.setAttribute('href', 'change-password.html?next=' + encodeURIComponent((location.pathname.split('/').pop() || 'index.html') + '#' + BASE)); });
    window.SET_BASE = BASE;
    await Promise.all(['js/qrcode.js', 'js/webauthn.js', 'js/twofa-ui.js'].map(loadScript));
    window.PageInit = undefined; await loadScript('js/settings.js');   // lần đầu: script đặt window.PageInit; lần sau script đã nạp nên dùng bản đã nhớ
    if (window.PageInit) { mount.init = window.PageInit; window.PageInit = undefined; }
    if (!alive()) return;
    const init = mount.init; if (!init) throw new Error('Không khởi động được trang Cài đặt');
    const undo = []; scope.undo = undo; scope.on = true;
    let res2; try { res2 = init(new Api()); } catch (e) { console.error(e); }
    const stop = () => { if (scope.undo === undo) scope.on = false; };
    if (res2 && res2.then) { res2.then(stop, stop); setTimeout(stop, 8000); } else stop();
    window.dispatchEvent(new Event('spa:page'));   // ô chọn Sáng / Tối / Theo máy tự vẽ
    document.querySelectorAll('.app-version').forEach(x => { x.textContent = 'v' + CONFIG.VERSION; }); document.querySelectorAll('.author').forEach(x => { x.textContent = CONFIG.AUTHOR; });
    document.body.classList.add('set-acct');   // CSS: ẩn nút + nổi / nút Thêm của chức năng (không có nghĩa ở trang Cài đặt)
    cur = { host, dispose() { document.body.classList.remove('set-acct'); scope.on = false; undo.forEach(f => { try { f(); } catch { /* đã gỡ */ } }); document.body.classList.remove('set-home'); host.classList.remove('set-embed'); } };
  }
  function dispose() { if (cur) { const c = cur; cur = null; c.dispose(); } }
  /** Địa chỉ có thuộc màn hình Cài đặt tài khoản không (#account hoặc #account/…) */
  const isRoute = h => h === BASE || String(h).startsWith(BASE + '/');

  return { mount, dispose, mounted, isRoute, BASE };
})();
