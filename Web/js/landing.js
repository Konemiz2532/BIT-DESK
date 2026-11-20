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

// Dải kêu gọi cuối trang (mẫu Lucian UX #226): lưới nền + tia sáng chạy theo đường lưới; rê chuột thì lưới sáng theo con trỏ. Tắt chuyển động → vẽ một khung tĩnh.
(function () {
  var band = document.querySelector('.cta-band'); if (!band) return;
  var cv = band.querySelector('.cb-cv'); if (!cv || !cv.getContext) return;
  var cx = cv.getContext('2d'), rm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var C = 34, COL = ['129,140,248', '45,212,191', '244,114,182'], COLL = ['79,70,229', '13,148,136', '219,39,119'], W = 0, H = 0, dpr = 1, B = [], acc = 0, raf = 0, last = 0, vis = true;
  function pal() { return document.documentElement.dataset.theme === 'dark' ? COL : COLL; }
  function size() { var r = band.getBoundingClientRect(); W = r.width; H = r.height; dpr = Math.min(2, window.devicePixelRatio || 1); cv.width = W * dpr; cv.height = H * dpr; cx.setTransform(dpr, 0, 0, dpr, 0, 0); }
  function spawn() {
    var v = Math.random() < 0.5, n = Math.max(1, Math.floor((v ? W : H) / C) - 1), line = (1 + Math.floor(Math.random() * n)) * C - 1, dir = Math.random() < 0.5 ? 1 : -1;
    B.push({ v: v, l: line, p: dir > 0 ? -60 : (v ? H : W) + 60, d: dir, sp: 110 + Math.random() * 90, len: 50 + Math.random() * 40, c: Math.floor(Math.random() * 3) });
  }
  function draw() {
    cx.clearRect(0, 0, W, H);
    B.forEach(function (b) {
      var col = pal()[b.c], x0 = b.v ? b.l : b.p - b.d * b.len, y0 = b.v ? b.p - b.d * b.len : b.l, x1 = b.v ? b.l : b.p, y1 = b.v ? b.p : b.l;
      var g = cx.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, 'rgba(' + col + ',0)'); g.addColorStop(1, 'rgba(' + col + ',.95)');
      cx.strokeStyle = g; cx.lineWidth = 1.6; cx.beginPath(); cx.moveTo(x0 + 0.5, y0 + 0.5); cx.lineTo(x1 + 0.5, y1 + 0.5); cx.stroke();
      cx.fillStyle = 'rgba(' + col + ',1)'; cx.shadowColor = 'rgba(' + col + ',1)'; cx.shadowBlur = 8; cx.beginPath(); cx.arc(x1 + 0.5, y1 + 0.5, 1.8, 0, 6.2832); cx.fill(); cx.shadowBlur = 0;
    });
  }
  function frame(now) {
    raf = 0;
    if (!band.isConnected || !vis) return;
    var dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
    acc += dt; if (acc > 0.42 && B.length < 9) { acc = 0; spawn(); }
    B.forEach(function (b) { b.p += b.d * b.sp * dt; });
    B = B.filter(function (b) { var lim = (b.v ? H : W) + 70; return b.d > 0 ? b.p < lim : b.p > -70; });
    draw(); raf = requestAnimationFrame(frame);
  }
  function run() { if (!raf && vis && !rm) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  size();
  for (var i = 0; i < 4; i++) { spawn(); B[i].p = (B[i].v ? H : W) * (0.2 + i * 0.18); }
  draw(); run();
  if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { vis = es[0].isIntersecting; run(); }).observe(band);
  if ('ResizeObserver' in window) new ResizeObserver(function () { size(); draw(); }).observe(band);
  window.addEventListener('themechange', function () { if (rm) draw(); });
  band.addEventListener('pointermove', function (e) { var r = band.getBoundingClientRect(); band.style.setProperty('--mx', (e.clientX - r.left).toFixed(0) + 'px'); band.style.setProperty('--my', (e.clientY - r.top).toFixed(0) + 'px'); });
  band.addEventListener('pointerleave', function () { band.style.setProperty('--mx', '-200px'); band.style.setProperty('--my', '-200px'); });
})();

// Khối đầu trang chủ (mẫu Lucian UX #341): mạng điểm nối nhau theo khoảng cách; con trỏ kéo các điểm lại gần và nối sáng; bấm để nổ thêm điểm. Tắt chuyển động → vẽ một khung tĩnh.
(function () {
  var hero = document.querySelector('.hero'); var cv = hero && hero.querySelector('.hv-cv'); if (!cv || !cv.getContext) return;
  var cx = cv.getContext('2d'), rm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var W = 0, H = 0, dpr = 1, P = [], ptr = null, raf = 0, last = 0, vis = true, LINK = 72, PL = 120, MAX = 170;
  function add(x, y, vx, vy, born) { P.push({ x: x, y: y, vx: vx, vy: vy, b: born || 0 }); if (P.length > MAX) P.shift(); }
  function size() {
    var r = hero.getBoundingClientRect(); W = r.width; H = r.height; dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = W * dpr; cv.height = H * dpr; cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var n = Math.round(Math.min(120, Math.max(40, W * H / 11000)));
    while (P.length < n) add(Math.random() * W, Math.random() * H, (Math.random() - 0.5) * 22, (Math.random() - 0.5) * 22);
    if (P.length > n) P.length = n;
    P.forEach(function (p) { p.x = Math.min(p.x, W); p.y = Math.min(p.y, H); });
  }
  function draw(now) {
    var dk = document.documentElement.dataset.theme === 'dark';
    cx.clearRect(0, 0, W, H);
    for (var a = 0; a < P.length; a++) for (var b = a + 1; b < P.length; b++) {
      var dx = P[a].x - P[b].x, dy = P[a].y - P[b].y;
      if (Math.abs(dx) > LINK || Math.abs(dy) > LINK) continue;
      var d = Math.hypot(dx, dy); if (d > LINK) continue;
      var hue = 210 + (P[a].x / (W || 1)) * 90;
      cx.strokeStyle = dk ? 'hsla(' + hue.toFixed(0) + ',90%,75%,' + ((1 - d / LINK) * 0.45).toFixed(2) + ')' : 'hsla(' + hue.toFixed(0) + ',70%,45%,' + ((1 - d / LINK) * 0.42).toFixed(2) + ')'; cx.lineWidth = 1;
      cx.beginPath(); cx.moveTo(P[a].x, P[a].y); cx.lineTo(P[b].x, P[b].y); cx.stroke();
    }
    if (ptr) {
      P.forEach(function (p) {
        var d = Math.hypot(p.x - ptr.x, p.y - ptr.y); if (d > PL) return;
        cx.strokeStyle = (dk ? 'rgba(255,224,130,' : 'rgba(217,119,6,') + ((1 - d / PL) * 0.8).toFixed(2) + ')'; cx.lineWidth = 1.3;
        cx.beginPath(); cx.moveTo(ptr.x, ptr.y); cx.lineTo(p.x, p.y); cx.stroke();
      });
      cx.fillStyle = dk ? '#FFE082' : '#d97706'; cx.beginPath(); cx.arc(ptr.x, ptr.y, 3.5, 0, 6.2832); cx.fill();
    }
    P.forEach(function (p) {
      var age = (now - p.b) / 600, r = p.b && age < 1 ? 1.6 + (1 - age) * 2.4 : 1.6;
      cx.fillStyle = dk ? '#E7ECFF' : '#4a5bb0'; cx.beginPath(); cx.arc(p.x, p.y, r, 0, 6.2832); cx.fill();
    });
  }
  function frame(now) {
    raf = 0;
    if (!hero.isConnected || !vis) return;
    var dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
    P.forEach(function (p) {
      if (ptr) { var dx = ptr.x - p.x, dy = ptr.y - p.y, d = Math.hypot(dx, dy); if (d < PL && d > 12) { p.vx += dx / d * 28 * dt; p.vy += dy / d * 28 * dt; } }
      var sp = Math.hypot(p.vx, p.vy); if (sp > 30) { p.vx *= 1 - 1.5 * dt; p.vy *= 1 - 1.5 * dt; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.x < 0 || p.x > W) { p.vx *= -1; p.x = Math.max(0, Math.min(W, p.x)); }
      if (p.y < 0 || p.y > H) { p.vy *= -1; p.y = Math.max(0, Math.min(H, p.y)); }
    });
    draw(now); raf = requestAnimationFrame(frame);
  }
  function run() { if (rm) { draw(performance.now()); return; } if (!raf && vis) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function loc(e) { var r = hero.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  size(); draw(performance.now()); run();
  if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { vis = es[0].isIntersecting; run(); }).observe(hero);
  if ('ResizeObserver' in window) new ResizeObserver(function () { size(); if (rm) draw(performance.now()); }).observe(hero);
  window.addEventListener('themechange', function () { if (rm) draw(performance.now()); });
  hero.addEventListener('pointermove', function (e) { ptr = loc(e); if (rm) draw(performance.now()); });
  hero.addEventListener('pointerleave', function () { ptr = null; if (rm) draw(performance.now()); });
  hero.addEventListener('pointerdown', function (e) {
    var q = loc(e), now = performance.now();
    for (var k = 0; k < 9; k++) { var a = k / 9 * Math.PI * 2 + Math.random() * 0.4, s = 60 + Math.random() * 70; add(q.x, q.y, Math.cos(a) * s, Math.sin(a) * s, now); }
    if (rm) draw(now);
  });
})();
