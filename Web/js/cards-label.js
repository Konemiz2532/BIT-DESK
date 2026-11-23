// js/cards-label.js — bảng dạng thẻ trên điện thoại (Lần 379): ô nào chưa có nhãn thì lấy nhãn từ tiêu đề cột.
// Trên điện thoại bảng .as-cards hiện mỗi dòng là một thẻ, mỗi ô là "nhãn … giá trị" (nhãn đọc từ data-l). Các màn QLNS / QLHTTT dựng bảng không ghi data-l nên số liệu hiện trơn, không rõ là cột nào.
(function () {
  const view = document.getElementById('fxView'); if (!view) return;
  function label(tb) {
    const ths = [...tb.querySelectorAll('thead th')]; if (!ths.length) return;
    const names = ths.map(th => (th.textContent || '').trim());
    tb.querySelectorAll('tbody tr').forEach(tr => {
      const tds = [...tr.children].filter(c => c.tagName === 'TD');
      if (tds.length !== names.length || tds.some(td => td.colSpan > 1)) return; // dòng gộp nhóm: bỏ qua
      tds.forEach((td, i) => { if (!td.hasAttribute('data-l')) td.setAttribute('data-l', names[i]); });
    });
  }
  let busy = false;
  const run = () => { busy = false; view.querySelectorAll('table.as-cards').forEach(label); };
  new MutationObserver(() => { if (!busy) { busy = true; requestAnimationFrame(run); } }).observe(view, { childList: true, subtree: true });
  run();
})();
