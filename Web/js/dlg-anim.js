// js/dlg-anim.js — hiệu ứng ĐÓNG hộp thoại (<dialog>) cho các trang QLCV (Lần 127). Hiệu ứng MỞ có sẵn trong layout.css (mo-pop / m-sheet-up).
// Cách làm: bọc HTMLDialogElement.close() — thêm lớp "dlg-closing" (CSS mờ dần + thu nhỏ / trượt xuống), đóng thật sau ~170ms.
// Esc (sự kiện cancel) đi qua cùng đường đó. Gọi close() lần nữa khi đang chạy hiệu ứng → bỏ qua; gọi show()/showModal() khi đang chạy hiệu ứng → đóng thật ngay rồi mở.
// Không làm gì nếu người dùng bật "giảm chuyển động". Form method="dialog" (nút trong <form>) đóng bằng cơ chế gốc của trình duyệt → không có hiệu ứng.
// QLCT (chitieu.html) có cơ chế riêng trong fin.js → không nạp tệp này.
(() => {
  if (window.__dlgAnim || !window.HTMLDialogElement) return; window.__dlgAnim = 1;
  const MS = 170, reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const css = document.createElement('style');
  css.textContent = `
@keyframes dlg-out { to { opacity: 0; transform: scale(.96); } }
@keyframes dlg-sheet-out { to { opacity: 0; transform: translateY(56px); } }
@keyframes dlg-bd-out { to { opacity: 0; } }
@media (prefers-reduced-motion: no-preference) {
  dialog.dlg-closing, dialog.dlg-closing[open] { animation: dlg-out ${MS}ms ease-in forwards !important; pointer-events: none; }
  dialog.dlg-closing::backdrop { animation: dlg-bd-out ${MS}ms ease-in forwards !important; }
}
@media (prefers-reduced-motion: no-preference) and (max-width: 860px) {
  dialog.dlg-closing:not(.ui-dlg), dialog.dlg-closing:not(.ui-dlg)[open] { animation: dlg-sheet-out ${MS}ms ease-in forwards !important; }
}`;
  document.head.appendChild(css);

  const P = HTMLDialogElement.prototype, nativeClose = P.close, nativeShow = P.show, nativeModal = P.showModal;
  const finish = d => { if (!d._dlgT) return; clearTimeout(d._dlgT); d._dlgT = 0; d.classList.remove('dlg-closing'); const v = d._dlgRet; d._dlgRet = undefined; nativeClose.call(d, v); };
  P.close = function (ret) {
    const d = this;
    if (!d.open) return;
    if (d._dlgT) return;                                   // đang đóng rồi
    if (reduce()) return nativeClose.call(d, ret);
    d._dlgRet = ret; d.classList.add('dlg-closing');
    d._dlgT = setTimeout(() => finish(d), MS);
  };
  P.show = function () { finish(this); return nativeShow.apply(this, arguments); };
  P.showModal = function () { finish(this); return nativeModal.apply(this, arguments); };
  // Esc: chặn việc đóng ngay của trình duyệt, cho đi qua close() có hiệu ứng (nếu trang đã tự chặn cancel thì giữ nguyên)
  // Nghe ở giai đoạn bắt (capture) chỉ để gắn thêm một bộ nghe cuối cùng lên chính hộp thoại — chạy SAU các bộ nghe của trang, nên trang chặn Esc vẫn được tôn trọng.
  document.addEventListener('cancel', ev => {
    const d = ev.target; if (!(d instanceof HTMLDialogElement) || reduce()) return;
    d.addEventListener('cancel', e2 => { if (e2 === ev && !e2.defaultPrevented) { e2.preventDefault(); d.close(); } }, { once: true });
  }, true);
})();
