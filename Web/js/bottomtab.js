// js/bottomtab.js — Lần 304: thanh dưới ĐIỆN THOẠI kiểu "khuyết lõm + bong bóng" (mẫu Lucian UX #041): mục đang mở nổi lên trong bong bóng, nền thanh khuyết một vòng tròn ôm lấy bong bóng,
// bong bóng trượt sang mục mới theo lò xo; chỉ mục đang mở hiện chữ. Áp cho QLCV (nav.m-tabbar do mobile.js dựng), QLTS và QLHTTT (#fxBnav). KHÔNG áp cho QLCT (đã có nút giữa lớn).
// Không đổi HTML các thanh: nền + bong bóng nằm ở một lớp riêng (.bt-layer, position:fixed, ngay dưới thanh) nên cuộn ngang của thanh QLCV vẫn đúng. CSS: css/bottomtab.css.
(() => {
  const mq = matchMedia('(max-width: 860px)'), rm = matchMedia('(prefers-reduced-motion: reduce)');
  const R = document.documentElement;
  const find = () => { const fb = document.getElementById('fxBnav'); if (fb) return document.body.classList.contains('ats') ? fb : null; return document.querySelector('.m-tabbar'); };
  let started = false;
  function start() {
    const bar = find(); if (!bar || started) return; started = true;
    const layer = document.createElement('div'); layer.className = 'bt-layer'; layer.setAttribute('aria-hidden', 'true'); layer.innerHTML = '<span class="bt-sh"></span><span class="bt-plate"></span><span class="bt-bg"></span><span class="bt-bub"></span>'; document.body.append(layer);
    let x = -200, v = 0, target = -200, raf = 0, shown = false;
    const items = () => [...bar.querySelectorAll(':scope > a, :scope > button')].filter(e => e.offsetWidth > 0);
    const setX = n => layer.style.setProperty('--x', n.toFixed(2) + 'px');
    function step() {
      const a = (target - x) * 0.16 - v * 0.42; v += a; x += v; setX(x);
      if (Math.abs(target - x) > 0.3 || Math.abs(v) > 0.3) raf = requestAnimationFrame(step); else { x = target; v = 0; setX(x); raf = 0; }
    }
    function go(t, instant) { target = t; if (rm.matches || instant) { cancelAnimationFrame(raf); raf = 0; x = t; v = 0; setX(x); } else if (!raf) raf = requestAnimationFrame(step); }
    function sync() {
      const cs = getComputedStyle(bar), vis = mq.matches && cs.display !== 'none' && bar.getBoundingClientRect().height > 0;
      R.classList.toggle('bt-on', vis); if (!vis) { shown = false; return; }
      const br = bar.getBoundingClientRect(), list = items(), act = bar.querySelector('a.active, a.on, button.on, .on'), z = parseInt(cs.zIndex, 10);
      layer.style.height = br.height + 'px'; if (z) layer.style.zIndex = z - 1;
      // độ nâng của biểu tượng: từ tâm biểu tượng lúc nghỉ lên tâm bong bóng (4px phía trên mép thanh)
      const rest = list.find(e => e !== act), ic = rest && rest.querySelector('i, svg');
      if (ic) { const r = ic.getBoundingClientRect(), lift = Math.max(18, Math.round(r.top + r.height / 2 - br.top + 4)) + 'px'; R.style.setProperty('--bt-lift', lift); }
      layer.classList.toggle('bt-none', !act);
      if (act) { const r = act.getBoundingClientRect(); go(r.left + r.width / 2, !shown); shown = true; }
    }
    let t = 0; const later = () => { cancelAnimationFrame(t); t = requestAnimationFrame(sync); };
    new MutationObserver(later).observe(bar, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'style'] });
    bar.addEventListener('scroll', later, { passive: true }); addEventListener('resize', later); addEventListener('orientationchange', later); addEventListener('themechange', later);
    mq.addEventListener('change', later); addEventListener('load', later); setTimeout(later, 400); setTimeout(later, 1500); later();
  }
  // QLCV: thanh .m-tabbar do mobile.js dựng muộn (sau khi biết tài khoản) → chờ nó xuất hiện
  const boot = () => { start(); if (!started && !document.getElementById('fxBnav')) { const mo = new MutationObserver(() => { start(); if (started) mo.disconnect(); }); mo.observe(document.body, { childList: true }); setTimeout(() => mo.disconnect(), 20000); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
