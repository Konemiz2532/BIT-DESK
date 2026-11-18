// js/spa.js — chuyển trang QLCV KHÔNG tải lại (Lần 211, SPA đợt 1). Từ Lần 241 nạp thẳng từ khung tĩnh Web/index/shell.html (không còn shell.js / document.write).
// Cách làm: bấm liên kết sang trang trong danh sách SPA_PAGES → xin máy chủ CHÍNH địa chỉ đó (đi qua đúng các cổng kiểm quyền như mở trang thường: đăng nhập,
// đổi mật khẩu, chức năng bật / tắt theo tổ chức, quyền Đấu thầu, hạn chế phiên quản trị viên…; kèm X-Requested-With: qlcv nên máy chủ chỉ trả "mảnh" Web/index/views/<tên>.html), lấy phần <main> + danh sách script, thay vào khung hiện có rồi gọi PageMount.mount() (app.js).
// BẢO MẬT: không có đường dẫn "lấy mảnh trang" riêng nào để lách quyền; máy chủ trả chuyển hướng / lỗi (khác 200 HTML) → làm đúng như bấm liên kết thường (tải trang đầy đủ, để máy chủ quyết định);
// dữ liệu vẫn chỉ đi qua API có kiểm quyền từng mục; không lưu đệm HTML (no-store); chỉ nạp script cùng nguồn (js/…) hoặc CDN trong danh sách cho phép; 401 / hết phiên do SessionGuard + api.js xử lý như cũ.
// Trang ngoài SPA_PAGES (đăng nhập, đổi mật khẩu, QLTS, QLCT…) vẫn mở bằng tải trang đầy đủ.
(() => {
  const SPA_PAGES = ['index.html', 'soon.html', 'tasks.html', 'proposals.html', 'packages.html', 'fields.html', 'calendar.html', 'reminders.html', 'reports.html', 'profile.html', 'settings.html', 'admin.html', 'messages.html'];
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
    const t0 = performance.now(); while (performance.now() - t0 < 450 && document.body.classList.contains('sk-loading')) await new Promise(r => setTimeout(r, 25));
  }


  // Lần 315: vạch "đang chọn" ở thanh bên là MỘT phần tử riêng (.nav-ind, view-transition-name: nav-active — skin.css). Trước đây tên đó gắn vào chính liên kết
  // đang chọn nên khi chuyển trang cả CHỮ của mục bị kéo trượt theo (thấy 2 chữ chồng nhau). Giờ chữ đứng yên, chỉ vạch trượt — giống QLTS / QLCT (moveInd).
  function moveNavInd() {
    const nav = document.querySelector('.app-sidebar nav'); if (!nav) return;
    let ind = nav.querySelector(':scope > .nav-ind'); if (!ind) { ind = document.createElement('span'); ind.className = 'nav-ind'; ind.setAttribute('aria-hidden', 'true'); nav.prepend(ind); }
    const a = nav.querySelector('a.sidebar-link.active');
    if (!a || !a.offsetHeight || matchMedia('(max-width: 860px)').matches) { nav.classList.remove('has-ind'); return; }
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

  async function go(url, push) {
    const u = new URL(url, location.href), file = fileOf(u), my = ++seq;
    if (busy) { /* bấm liên tiếp: lần sau thắng, lần trước bỏ kết quả */ }
    busy = true; document.body.classList.add('spa-busy');
    try {
      const r = await fetch(u.pathname + u.search, { credentials: 'same-origin', redirect: 'manual', cache: 'no-store', headers: { 'X-Requested-With': 'qlcv' } });
      if (my !== seq) return;
      if (r.type === 'opaqueredirect' || r.status !== 200 || !/text\/html/i.test(r.headers.get('content-type') || '')) return hard(u.href);
      const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
      if (my !== seq) return;
      const main = doc.querySelector('main'), page = doc.body && doc.body.dataset.page;
      if (!main || !page || !(doc.body.hasAttribute('data-qlcv-view') || doc.querySelector('.app-sidebar'))) return hard(u.href);   // không đúng dạng trang QLCV → để trình duyệt tải thường
      const scripts = [...doc.querySelectorAll('script[src]')].map(s => s.getAttribute('src')).filter(src => !SKIP_SCRIPTS.includes(bare(src).split('/').pop()));
      if (scripts.some(src => !scriptOk(src))) return hard(u.href);   // script lạ: không tự nạp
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
        // tải trước (vào bộ nhớ đệm) các script lần đầu dùng: bước đổi nội dung trong View Transition chỉ có 4 giây, không được chờ mạng
        await Promise.all(scripts.filter(src => !loaded(src)).map(src => fetch(src, { mode: new URL(src, location.href).origin === location.origin ? 'same-origin' : 'no-cors' }).catch(() => {})));
        if (my !== seq) return;
        const vt = document.startViewTransition(apply); vt.ready.catch(() => {}); vt.finished.catch(() => {}); await vt.updateCallbackDone.catch(() => {});
      } else await apply();
    } catch (e) { console.error('SPA:', e); hard(u.href); }
    finally { if (my === seq) { busy = false; document.body.classList.remove('spa-busy'); } }
  }

  document.addEventListener('click', ev => {
    if (ev.defaultPrevented || ev.button !== 0 || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    const a = ev.target.closest && ev.target.closest('a[href]');
    if (!a || a.target || a.hasAttribute('download') || !window.PageMount || !window.PageMount.canLeave()) return;
    let u; try { u = new URL(a.href, location.href); } catch { return; }
    if (u.origin !== location.origin || !SPA_PAGES.includes(fileOf(u)) || !SPA_PAGES.includes(fileOf(location))) return;
    if (u.pathname === location.pathname && u.search === location.search && u.hash && !u.hash.startsWith('#!')) return;   // neo trong trang: để trình duyệt xử lý
    ev.preventDefault(); go(u.href, true);
  });
  window.addEventListener('popstate', () => { if (SPA_PAGES.includes(fileOf(location)) && document.body.dataset.page && window.PageMount.canLeave()) go(location.href, false); else location.reload(); });
})();
