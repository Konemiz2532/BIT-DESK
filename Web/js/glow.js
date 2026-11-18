// js/glow.js — Lần 302: viền thẻ sáng theo con trỏ (mẫu Lucian UX #228). Rê chuột vào thẻ → viền + ánh sáng nhẹ quanh con trỏ, rời đi thì mờ dần (css/glow.css).
// Một bộ nghe ủy quyền duy nhất trên document (thẻ vẽ lại / tải qua SPA vẫn có hiệu ứng, không cần gắn từng thẻ). Chỉ máy có chuột; không chạy trên điện thoại cảm ứng.
(() => {
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  // Thẻ có khung riêng (nền + bo góc). KHÔNG đưa `.table-wrap` vào: bảng cuộn ngang, lớp viền sẽ trôi theo nội dung cuộn.
  const SEL = ['.fx-card:not(.as-tw)', '.fx-panel', '.fx-acc', '.fx-cat', '.fx-balcard', '.fx-donutcard', '.as-kpi', '.as-gcard', '.kpi-card', '.panel', '.req-card', '.td-card', '.of-org', '.chart-box', '.mcal', '.rm-item'].join(', ');
  let cur = null, raf = 0, px = 0, py = 0;
  const paint = () => {
    raf = 0; if (!cur) return; const r = cur.getBoundingClientRect();
    cur.style.setProperty('--gx', (px - r.left).toFixed(1) + 'px'); cur.style.setProperty('--gy', (py - r.top).toFixed(1) + 'px');
  };
  const leave = el => { if (el) el.style.setProperty('--go', '0'); };
  document.addEventListener('pointermove', ev => {
    if (ev.pointerType && ev.pointerType !== 'mouse') return;
    const el = ev.target.closest && ev.target.closest(SEL);
    if (el !== cur) { leave(cur); cur = el; if (el) { if (!el.classList.contains('glow')) { el.classList.add('glow'); if (getComputedStyle(el).position === 'static') el.classList.add('glow-rel'); } el.style.setProperty('--go', '1'); } }
    if (!cur) return; px = ev.clientX; py = ev.clientY; if (!raf) raf = requestAnimationFrame(paint);
  }, { passive: true });
  document.addEventListener('pointerleave', () => { leave(cur); cur = null; }, true);
  document.documentElement.addEventListener('mouseleave', () => { leave(cur); cur = null; });
})();
