// js/dlg-outside.js — bấm RA NGOÀI hộp thoại (vùng nền tối) thì đóng hộp, ở MỌI trang (QLCV, QLCT, QLTS, QLHTTT) và cả máy tính lẫn điện thoại (Lần 292, theo yêu cầu người dùng).
// Phải bấm xuống VÀ nhấc tay đều ngoài hộp (kéo bôi chữ trong hộp rồi thả ra ngoài thì KHÔNG đóng). Có nút đóng (.dialog-x / .fx-x / [data-close]) thì bấm nút đó để chạy đúng đường đóng của hộp;
// không có thì dialog.close() (mọi hộp đều xử lý kết quả "hủy" ở sự kiện close). Menu thả / lịch chọn ngày tự vẽ nằm TRONG hộp nên không bị tính là "ngoài".
(() => {
  if (window.__dlgOutside) return; window.__dlgOutside = 1;
  const outside = (d, ev) => { const r = d.getBoundingClientRect(); return ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom; };
  let downOn = null;
  document.addEventListener('pointerdown', ev => { const t = ev.target; downOn = t && t.matches && t.matches('dialog[open]') && outside(t, ev) ? t : null; }, true);
  document.addEventListener('click', ev => {
    const d = downOn; downOn = null;
    if (!d || ev.target !== d || !outside(d, ev) || d.classList.contains('dlg-closing')) return;
    const x = [...d.querySelectorAll('.dialog-x, .fx-x, [data-close]')].find(b => b.closest('dialog') === d);
    if (x) x.click(); else d.close();
  }, true);
})();
