// js/landing.js — trang chủ (chưa đăng nhập): nút sáng / tối, chuyển tab "Lợi ích", số phiên bản (CSP: không viết script thẳng trong HTML)
(function () {
  var th = document.getElementById('th');
  if (th) th.addEventListener('click', function () { if (window.Theme) Theme.set(Theme.isDark() ? 'light' : 'dark', th); });
  var tabs = document.querySelectorAll('.tabs button'), panes = document.querySelectorAll('.pane');
  tabs.forEach(function (b) { b.addEventListener('click', function () {
    tabs.forEach(function (x) { x.setAttribute('aria-selected', x === b ? 'true' : 'false'); });
    panes.forEach(function (p) { p.classList.toggle('on', p.dataset.p === b.dataset.t); });
  }); });
  var v = document.getElementById('lpVer'); if (v && typeof CONFIG !== 'undefined') v.textContent = 'Phiên bản v' + CONFIG.VERSION;
})();
