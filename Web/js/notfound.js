// js/notfound.js — trang 404: số phiên bản ở chân trang, nút "Quay lại trang trước" (CSP không cho script viết thẳng trong HTML)
(function () {
  var v = document.getElementById('nfVer'); if (v && typeof CONFIG !== 'undefined') v.textContent = 'Phiên bản v' + CONFIG.VERSION + ' • ' + new Date().getFullYear();
  var b = document.getElementById('nfBack'); if (!b) return;
  if (history.length < 2) b.hidden = true;   // mở thẳng từ đường dẫn: không có trang trước để quay lại
  b.addEventListener('click', function () { history.back(); });
})();
