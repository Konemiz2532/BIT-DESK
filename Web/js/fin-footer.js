// js/fin-footer.js — chân trang Quản lý chi tiêu (Lần 171): số phiên bản + năm, như chân trang QLCV (app.js). Nạp sau config-web.js.
document.querySelectorAll('.app-version').forEach(x => { x.textContent = 'v' + CONFIG.VERSION; });
const fy = document.getElementById('footerYear'); if (fy) fy.textContent = new Date().getFullYear();
