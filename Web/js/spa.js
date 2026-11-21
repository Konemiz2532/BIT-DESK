// js/spa.js — chuyển trang QLCV KHÔNG tải lại (Lần 211, SPA đợt 1). Từ Lần 241 nạp thẳng từ khung tĩnh Web/index/shell.html (không còn shell.js / document.write).
// Cách làm: bấm liên kết sang trang trong danh sách SPA_PAGES → xin máy chủ CHÍNH địa chỉ đó (đi qua đúng các cổng kiểm quyền như mở trang thường: đăng nhập,
// đổi mật khẩu, chức năng bật / tắt theo tổ chức, quyền Đấu thầu, hạn chế phiên quản trị viên…; kèm X-Requested-With: qlcv nên máy chủ chỉ trả "mảnh" Web/index/views/<tên>.html), lấy phần <main> + danh sách script, thay vào khung hiện có rồi gọi PageMount.mount() (app.js).
// BẢO MẬT: không có đường dẫn "lấy mảnh trang" riêng nào để lách quyền; máy chủ trả chuyển hướng / lỗi (khác 200 HTML) → làm đúng như bấm liên kết thường (tải trang đầy đủ, để máy chủ quyết định);
// dữ liệu vẫn chỉ đi qua API có kiểm quyền từng mục; HTML không lưu đệm ở trình duyệt (no-store) — Lần 316: chỉ giữ khuôn trang tĩnh trong bộ nhớ của tab, có hỏi lại máy chủ ngầm (xem load / take); chỉ nạp script cùng nguồn (js/…) hoặc CDN trong danh sách cho phép; 401 / hết phiên do SessionGuard + api.js xử lý như cũ.
// Trang ngoài SPA_PAGES (đăng nhập, đổi mật khẩu, QLTS, QLCT…) vẫn mở bằng tải trang đầy đủ.
(() => {
  const SPA_PAGES = ['index.html', 'soon.html', 'tasks.html', 'proposals.html', 'packages.html', 'fields.html', 'calendar.html', 'reminders.html', 'leaves.html', 'reports.html', 'profile.html', 'settings.html', 'admin.html', 'messages.html'];
  const CDN_OK = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com'];
  const SKIP_SCRIPTS = [];   // (trước Lần 241: shell.js / shell-end.js — nay khung nằm sẵn trong shell.html)
  const fileOf = u => (u.pathname.split('/').pop() || 'index.html').toLowerCase();
  const hard = url => { location.href = url; };       // đường lui: tải trang đầy đủ (máy chủ quyết định mọi thứ)
  let seq = 0, busy = false;
  const REDUCE = matchMedia('(prefers-reduced-motion: reduce)');

  // Lần 314 — chuyển trang MƯỢT bằng View Transitions cùng trang (thay "bóng" của Lần 313): trình duyệt chụp trang cũ, GIỮ NGUYÊN hình đó trong lúc ta đổi nội dung + chờ dữ liệu lần đầu về
  // (tối đa 0,9 giây), rồi chụp trang mới và chuyển mờ. Thanh bên / thanh trên / chân trang có view-transition-name riêng (skin.css) nên đứng yên, vạch "đang chọn" trượt sang mục mới.
  // CHÚ Ý: trong lúc View Transition đổi nội dung, trình duyệt NGỪNG VẼ nên requestAnimationFrame không chạy — chỉ được chờ bằng setTimeout (Lần 315: lỗi treo 4 giây ở Lần 314)
  async function settled() {
    // Lần 316: tối đa 800 ms (trước 450): trên điện thoại thật qua 4G dữ liệu thường về sau ~0,5 giây → hết thời gian chờ, trình duyệt chụp "trang mới" còn khung xám rồi mới đổ số = nháy
    const t0 = performance.now(); while (performance.now() - t0 < 800 && document.body.classList.contains('sk-loading')) await new Promise(r => setTimeout(r, 25));
  }


  // Lần 315: vạch "đang chọn" ở thanh bên là MỘT phần tử riêng (.nav-ind, view-transition-name: nav-active — skin.css). Trước đây tên đó gắn vào chính liên kết
  // đang chọn nên khi chuyển trang cả CHỮ của mục bị kéo trượt theo (thấy 2 chữ chồng nhau). Giờ chữ đứng yên, chỉ vạch trượt — giống QLTS / QLCT (moveInd).
  function moveNavInd() {
    const nav = document.querySelector('.app-sidebar nav'); if (!nav) return;
    let ind = nav.querySelector(':scope > .nav-ind'); if (!ind) { ind = document.createElement('span'); ind.className = 'nav-ind'; ind.setAttribute('aria-hidden', 'true'); nav.prepend(ind); }
    const a = nav.querySelector('a.sidebar-link.active');
    // Lần 316: xét khổ điện thoại TRƯỚC khi đo (menu trái ẩn hẳn trên điện thoại; đo offsetHeight ép trình duyệt tính lại CSS cả trang ~60–90 ms trên máy yếu, mỗi lần chuyển tab 2 lần)
    if (!a || matchMedia('(max-width: 860px)').matches || !a.offsetHeight) { nav.classList.remove('has-ind'); return; }
    const nr = nav.getBoundingClientRect(), r = a.getBoundingClientRect();
    ind.style.cssText = `top:${r.top - nr.top + nav.scrollTop}px;left:${r.left - nr.left}px;width:${r.width}px;height:${r.height}px`; nav.classList.add('has-ind');
  }
  window.NavInd = moveNavInd;
  const indLater = () => setTimeout(moveNavInd, 0);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', indLater); else indLater();
  window.addEventListener('account-ready', indLater); window.addEventListener('load', indLater); window.addEventListener('resize', moveNavInd);
  document.addEventListener('click', ev => { if (ev.target.closest && ev.target.closest('.nav-group-btn')) indLater(); });   // mở / thu nhóm menu: vị trí mục đổi

  // Script nạp muộn đăng ký DOMContentLoaded sau khi sự kiện đã qua → chạy ngay (như lúc mở trang thường), để các tệp trang cũ không phải sửa
  const addEL = document.addEventListener;
  document.addEventListener = function (type, fn, opt) {
    if (type === 'DOMContentLoaded' && document.readyState !== 'loading') { setTimeout(() => { try { fn.call(document, new Event('DOMContentLoaded')); } catch (e) { console.error(e); } }, 0); return; }
    return addEL.call(this, type, fn, opt);
  };

  function loadScript(src) {
    return new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.async = false; s.onload = ok; s.onerror = () => no(new Error('Không nạp được ' + src)); document.head.append(s); });
  }
  const bare = src => { try { return new URL(src, location.href).pathname; } catch { return src; } };   // máy chủ gắn ?v=<băm> vào script: so theo đường dẫn
  const loaded = src => [...document.scripts].some(s => s.getAttribute('src') && bare(s.getAttribute('src')) === bare(src));
  const scriptOk = src => {
    try { const u = new URL(src, location.href); if (u.origin === location.origin) return /^\/js\/[\w.-]+\.js$/.test(u.pathname); return u.protocol === 'https:' && CDN_OK.includes(u.hostname); } catch { return false; }
  };

  // Lần 316: xin máy chủ "mảnh" trang + tải trước (vào bộ nhớ đệm trình duyệt, tệp có ?v= giữ 1 năm) các script lần đầu dùng. Trả { hard: true } khi phải tải trang đầy đủ.
  // Kết quả chỉ dùng lại trong 4 giây cho đúng lần bấm vừa chạm (không lưu đệm HTML lâu dài — máy chủ vẫn kiểm quyền mỗi lần chuyển trang)
  const warm = src => fetch(src, { mode: new URL(src, location.href).origin === location.origin ? 'same-origin' : 'no-cors' }).catch(() => {});
  // Mảnh trang (Web/index/views/<tên>.html) là khuôn TĨNH, không chứa dữ liệu người dùng → giữ trong bộ nhớ của tab: lần sau bấm sang dùng ngay, đồng thời hỏi lại máy chủ ngầm
  // (máy chủ vẫn kiểm quyền; nếu bị chuyển hướng / từ chối thì bỏ bản giữ → lần bấm sau tải trang đầy đủ để máy chủ quyết định). Dữ liệu vẫn chỉ qua API kiểm quyền từng mục.
  const frag = new Map();   // key → { at, r }
  async function load(key) {
    const hardOut = () => { frag.delete(key); return { hard: true }; };
    const r = await fetch(key, { credentials: 'same-origin', redirect: 'manual', cache: 'no-store', headers: { 'X-Requested-With': 'qlcv' } });
    if (r.type === 'opaqueredirect' || r.status !== 200 || !/text\/html/i.test(r.headers.get('content-type') || '')) return hardOut();
    const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    const main = doc.querySelector('main'), page = doc.body && doc.body.dataset.page;
    if (!main || !page || !(doc.body.hasAttribute('data-qlcv-view') || doc.querySelector('.app-sidebar'))) return hardOut();   // không đúng dạng trang QLCV → để trình duyệt tải thường
    const scripts = [...doc.querySelectorAll('script[src]')].map(s => s.getAttribute('src')).filter(src => !SKIP_SCRIPTS.includes(bare(src).split('/').pop()));
    if (scripts.some(src => !scriptOk(src))) return hardOut();   // script lạ: không tự nạp
    await Promise.all(scripts.filter(src => !loaded(src)).map(warm));
    const out = { doc, main, page, scripts }; frag.set(key, { at: performance.now(), r: out }); return out;
  }
  let pre = null;   // { key, at, p } — tải sẵn từ lúc ngón tay / chuột vừa chạm xuống liên kết (trước khi nhả = click ~0,1–0,3 giây)
  const keyOf = u => u.pathname + u.search;
  function prefetch(u) {
    const key = keyOf(u), c = frag.get(key); if (c && performance.now() - c.at < 30000) return;
    if (pre && pre.key === key && performance.now() - pre.at < 4000) return;
    pre = { key, at: performance.now(), p: load(key) }; pre.p.catch(() => {});
  }
  const take = key => {
    const c = frag.get(key), t = performance.now();
    if (c) { if (t - c.at > 30000 && !(pre && pre.key === key)) load(key).catch(() => frag.delete(key)); pre = null; return Promise.resolve(c.r); }   // đã có: dùng ngay; cũ hơn 30 giây thì hỏi lại ngầm
    const p = pre && pre.key === key && t - pre.at < 4000 ? pre.p : load(key); pre = null; return p;
  };

  // Lần 316: bấm là đánh dấu ngay mục mới ở thanh bên + thanh tab dưới (bong bóng trượt sang liền), không đợi tải xong trang mới thấy phản hồi
  function markActive(file) {
    document.querySelectorAll('.app-sidebar nav a.sidebar-link').forEach(a => a.classList.toggle('active', (a.getAttribute('href') || '').toLowerCase() === file));   // Lần 319: KHÔNG gọi moveNavInd ở đây — vạch phải còn ở chỗ cũ lúc trình duyệt chụp hình "trước", nếu không vạch không có gì để trượt (Lần 316 làm mất hiệu ứng thanh bên)
    if (typeof Mobile !== 'undefined' && Mobile.page !== file) { Mobile.page = file; try { Mobile.tabbar(); } catch { /* chưa dựng thanh */ } }
  }

  async function go(url, push) {
    const u = new URL(url, location.href), file = fileOf(u), my = ++seq;
    if (busy) { /* bấm liên tiếp: lần sau thắng, lần trước bỏ kết quả */ }
    busy = true; document.body.classList.add('spa-busy');
    try {
      preData(u); markActive(file);
      const res = await take(keyOf(u));
      if (my !== seq) return;
      if (res.hard) return hard(u.href);
      const { doc, main, page, scripts } = res;
      // --- bắt đầu đổi: dọn trang cũ rồi thay nội dung (trong View Transition: màn hình giữ hình trang cũ tới khi xong) ---
      const apply = async () => {
        const cur = document.querySelector('main');
        window.PageMount.dispose();
        cur.className = main.className; cur.innerHTML = main.innerHTML;
        document.body.dataset.page = page; document.body.dataset.title = doc.body.dataset.title || '';
        document.title = doc.title;
        const t = document.querySelector('.app-header .title'); if (t) t.textContent = doc.body.dataset.title || '';
        document.querySelectorAll('.app-sidebar nav a.sidebar-link').forEach(a => a.classList.toggle('active', (a.getAttribute('href') || '').toLowerCase() === file)); moveNavInd();
        if (push) history.pushState({ spa: 1 }, '', u.pathname + u.search + u.hash);
        window.PageInit = undefined;   // script trang riêng nạp lần đầu sẽ đặt lại; vào lại thì app.js dùng hàm đã nhớ
        for (const src of scripts) if (!loaded(src)) await loadScript(src);
        if (my !== seq) return;
        if (typeof Mobile !== 'undefined') { Mobile.page = file; const mt = document.querySelector('.m-title'); if (mt) mt.textContent = document.title; Mobile.tabbar(); }
        ['accountMenu', 'noticeMenu', 'chatMenu'].forEach(id => { const m = document.getElementById(id); if (m) m.hidden = true; });
        const fab = document.querySelector('.m-fab-wrap'); if (fab) fab.hidden = file === 'messages.html';   // trang Tin nhắn không có nút cộng nổi
        const bc = document.getElementById('btnChat'); if (bc) bc.classList.toggle('active', file === 'messages.html');
        if (window.Utils && Utils.showError) Utils.showError('');
        window.__spaNav = true; window.PageMount.mount();
        window.dispatchEvent(new Event('spa:page'));
        cur.scrollTop = 0; window.scrollTo(0, 0); cur.focus({ preventScroll: true });
        if (document.startViewTransition && !REDUCE.matches) await settled();
      };
      if (document.startViewTransition && !REDUCE.matches) {
        // script lần đầu dùng đã tải trước trong load() (bước đổi nội dung trong View Transition chỉ có 4 giây, không được chờ mạng)
        const vt = document.startViewTransition(apply); vt.ready.catch(() => {}); vt.finished.catch(() => {}); await vt.updateCallbackDone.catch(() => {});
      } else await apply();
    } catch (e) { console.error('SPA:', e); hard(u.href); }
    finally { if (my === seq) { busy = false; document.body.classList.remove('spa-busy'); } }
  }

  const spaUrl = a => {   // liên kết này có chuyển bằng SPA không → trả URL, không thì null
    if (!a || a.target || a.hasAttribute('download') || !window.PageMount || !window.PageMount.canLeave()) return null;
    let u; try { u = new URL(a.href, location.href); } catch { return null; }
    if (u.origin !== location.origin || !SPA_PAGES.includes(fileOf(u)) || !SPA_PAGES.includes(fileOf(location))) return null;
    if (u.pathname === location.pathname && u.search === location.search && u.hash && !u.hash.startsWith('#!')) return null;   // neo trong trang: để trình duyệt xử lý
    return u;
  };
  const linkOf = ev => ev.target.closest && ev.target.closest('a[href]');
  document.addEventListener('click', ev => {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    const u = spaUrl(linkOf(ev)); if (!u) return;
    ev.preventDefault(); go(u.href, true);
  });
  // Lần 316: chạm xuống (điện thoại) / nhấn chuột / rê chuột ~0,1 giây lên liên kết → bắt đầu tải trang mới ngay, tới lúc nhả tay (click) thường đã xong
  const preData = u => { if (typeof Api !== 'undefined' && Api.prefetch) Api.prefetch(fileOf(u)); };   // tải trước cả DỮ LIỆU trang (api.js, Lần 316)
  document.addEventListener('pointerdown', ev => { if (ev.button === 0 && !ev.ctrlKey && !ev.metaKey) { const u = spaUrl(linkOf(ev)); if (u && keyOf(u) !== keyOf(location)) { preData(u); prefetch(u); } } }, { passive: true, capture: true });
  let hov = 0;
  document.addEventListener('pointerover', ev => { if (ev.pointerType !== 'mouse') return; clearTimeout(hov); const a = linkOf(ev); if (a) hov = setTimeout(() => { const u = spaUrl(a); if (u && keyOf(u) !== keyOf(location)) prefetch(u); }, 110); }, { passive: true });
  document.addEventListener('pointerout', ev => { if (ev.pointerType === 'mouse') clearTimeout(hov); }, { passive: true });
  // Lần 316: lúc rảnh (sau khi mở trang ~3 giây) tải sẵn SCRIPT của các trang trên thanh tab dưới / thanh bên chưa dùng tới → lần đầu bấm sang không phải chờ tải script
  // (chỉ script — tệp tĩnh, giữ 1 năm; HTML trang thì không giữ). Mỗi lần mở trang đầy đủ làm một lần, tối đa 6 trang
  const idle = cb => (window.requestIdleCallback ? requestIdleCallback(cb, { timeout: 4000 }) : setTimeout(cb, 200));
  // Lần 318: cùng lúc tải sẵn DỮ LIỆU của các trang đó vào bản nhớ (api.js) → lần đầu bấm sang tab cũng hiện ngay; quay lại app sau khi để nền thì làm mới bản nhớ
  const siblings = () => [...new Set([...document.querySelectorAll('.m-tabbar a[href], .app-sidebar nav a.sidebar-link[href]')].filter(a => a.offsetParent).map(a => { try { return new URL(a.href, location.href); } catch { return null; } })
    .filter(u => u && u.origin === location.origin && SPA_PAGES.includes(fileOf(u)) && fileOf(u) !== fileOf(location)).map(u => u.pathname + u.search))].slice(0, 6);
  const warmData = () => { if (typeof Api === 'undefined' || !Api.warm || !SPA_PAGES.includes(fileOf(location)) || (navigator.connection && navigator.connection.saveData)) return; siblings().forEach(k => Api.warm(fileOf(new URL(k, location.href)))); };
  window.addEventListener('load', () => {
    setTimeout(warmData, 1200);   // dữ liệu: chỉ là vài yêu cầu API nhỏ, không cần chờ "rảnh" (tải xong là có sẵn trước khi người dùng kịp bấm tab)
    setTimeout(async () => {   // script + khuôn trang (tải lần lượt từng trang, không chạy mã trang): sau dữ liệu, không chờ "rảnh" (điện thoại yếu có thể không rảnh trong nhiều giây)
      if (!SPA_PAGES.includes(fileOf(location)) || (navigator.connection && navigator.connection.saveData)) return;
      for (const key of siblings()) { try { await load(key); } catch { /* bỏ qua */ } }
    }, 1800);
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(() => idle(warmData), 400); });
  window.addEventListener('popstate', () => { if (SPA_PAGES.includes(fileOf(location)) && document.body.dataset.page && window.PageMount.canLeave()) go(location.href, false); else location.reload(); });
})();
