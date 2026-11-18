// js/theme.js — chế độ Sáng / Tối / Theo máy (Lần 116). Nạp ở đầu <head> của mọi trang để không nháy sáng rồi mới tối.
// Lưu lựa chọn trong trình duyệt (localStorage 'qlcv_theme': light | dark | auto, mặc định auto = theo hệ điều hành). Đặt data-theme trên thẻ html;
// màu của từng chế độ nằm ở css/theme.css. Trang khác dùng: Theme.get() / Theme.set('dark') / Theme.isDark(); sự kiện 'themechange' khi đổi.
(() => {
  const KEY = 'qlcv_theme', mq = matchMedia('(prefers-color-scheme: dark)');
  const get = () => { try { const v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : 'auto'; } catch { return 'auto'; } };
  const isDark = () => document.documentElement.dataset.theme === 'dark';
  const sync = () => {
    const m = document.querySelector('meta[name="theme-color"]'); if (m) { if (!m.dataset.light) m.dataset.light = m.content; const bar = getComputedStyle(document.documentElement).getPropertyValue('--sk-solid').trim(); m.content = bar || (isDark() ? '#070d19' : m.dataset.light); }   /* Lần 179: màu vùng đồng hồ iPhone = màu nền thanh trên của skin (--sk-solid), không còn xanh đậm cũ → hết dải tối lệch màu ở nửa trên thanh trên */
    if (window.Chart) { Chart.defaults.color = isDark() ? '#c3cee2' : '#666'; Chart.defaults.borderColor = isDark() ? 'rgba(255,255,255,.1)' : 'rgba(0,0,0,.1)'; Chart.defaults.elements.arc.borderColor = getComputedStyle(document.documentElement).getPropertyValue('--sk-solid').trim() || '#fff';   /* đường cắt giữa các múi tròn = màu nền thẻ (Lần 167) */ Object.values(Chart.instances || {}).forEach(c => { try { c.update(); } catch { } }); }
  };
  const apply = () => { const t = get(), dark = t === 'dark' || (t === 'auto' && mq.matches); document.documentElement.dataset.theme = dark ? 'dark' : 'light'; sync(); window.dispatchEvent(new Event('themechange')); };
  // Lần 301: đổi sáng ↔ tối theo kiểu "mở vòng tròn" (mẫu Lucian UX #219): giao diện mới loe ra từ chính nút vừa bấm. Dùng View Transitions API
  // (Chrome / Edge / Safari mới); trình duyệt không có hoặc người dùng tắt chuyển động → đổi ngay như cũ. Theme.set('dark', phần-tử-nút).
  let sty = null;
  const css = () => { if (sty) return; sty = document.createElement('style'); sty.textContent = '::view-transition-old(root),::view-transition-new(root){animation:none;mix-blend-mode:normal}::view-transition-old(root){z-index:1}::view-transition-new(root){z-index:2}'; document.head.append(sty); };
  const willBeDark = t => t === 'dark' || (t !== 'light' && mq.matches);
  let busy = null;
  function set(t, from) {
    const v = t === 'light' || t === 'dark' ? t : 'auto', change = () => { try { localStorage.setItem(KEY, v); } catch { } apply(); };
    if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches || willBeDark(v) === isDark()) return change();
    if (busy) { try { busy.skipTransition(); } catch { } }
    const r = from && from.getBoundingClientRect ? from.getBoundingClientRect() : null, x = r ? r.left + r.width / 2 : innerWidth - 40, y = r ? r.top + r.height / 2 : 40;
    const rad = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    css(); const vt = busy = document.startViewTransition(change);
    vt.ready.then(() => document.documentElement.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${rad}px at ${x}px ${y}px)`] }, { duration: 700, easing: 'cubic-bezier(.65,0,.35,1)', pseudoElement: '::view-transition-new(root)' })).catch(() => { });
    vt.finished.finally(() => { if (busy === vt) busy = null; });
  }
  window.Theme = { get, isDark, apply, set };
  apply();
  if (mq.addEventListener) mq.addEventListener('change', () => { if (get() === 'auto') apply(); });
  document.addEventListener('DOMContentLoaded', sync);
  window.addEventListener('storage', e => { if (e.key === KEY) apply(); });   // đổi ở thẻ khác → các thẻ đang mở đổi theo
})();

// Che thanh bên + cụm nút bên phải thanh trên tới khi biết tài khoản (account-ready) VÀ nút chuyển chức năng đã dựng (switcher-ready) — trước đó các mục theo quyền / nút chuyển chức năng
// hiện thêm từng cái làm khung nhích ~0,5 giây khi mở / tải lại trang. Quá 1,8 giây (mạng lỗi…) thì cứ hiện. CSS: css/theme.css cuối file (html.chrome-wait).
(() => {
  const R = document.documentElement; let a = 0, s = 0; R.classList.add('chrome-wait');
  const done = () => requestAnimationFrame(() => R.classList.add('chrome-ready')), go = () => { if (a && s) done(); };
  window.addEventListener('account-ready', () => { a = 1; go(); }, { once: true }); window.addEventListener('switcher-ready', () => { s = 1; go(); }, { once: true });
  setTimeout(() => R.classList.add('chrome-ready'), 1800);
})();
