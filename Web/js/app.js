// js/app.js — dùng chung cho mọi trang; tự nhận biết trang đang mở qua các phần tử có trong HTML
document.addEventListener('DOMContentLoaded', () => {
  const $ = id => document.getElementById(id);
  const api = new Api();

  // Chuyển động (Lần 112): lúc mới mở trang bật body.mo-boot ~2,6 giây (CSS cho thẻ / bảng trồi lên lần lượt) và số liệu KPI chạy từ 0 lên;
  // sau đó gỡ ra để lần tự làm mới dữ liệu về sau không nhấp nháy. Máy đặt "giảm chuyển động" thì bỏ qua hết
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.body.classList.add('mo-boot');
    const countUp = el => { // giữ đúng kiểu hiển thị gốc (có / không dấu chấm nghìn)
      if (el.dataset.cu || el.children.length) return;
      const n = /^\d{1,3}(?:[.,]\d{3})*$|^\d+$/.test(el.textContent.trim()) ? +el.textContent.replace(/\D/g, '') : NaN;
      el.dataset.cu = 1; if (!(n >= 2)) return;
      const t0 = performance.now(), ms = 700;
      const step = now => { const k = Math.min((now - t0) / ms, 1), v = Math.round(n * (1 - Math.pow(1 - k, 3))); el.textContent = k < 1 ? (/[.,]/.test(el.dataset.full) ? v.toLocaleString('vi-VN') : String(v)) : el.dataset.full; if (k < 1) requestAnimationFrame(step); };
      el.dataset.full = el.textContent.trim(); requestAnimationFrame(step);
    };
    const scan = root => root.querySelectorAll && root.querySelectorAll('.kpi-value').forEach(countUp);
    const mo = new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) { if (n.matches('.kpi-value')) countUp(n); else scan(n); } })));
    mo.observe(document.body, { childList: true, subtree: true }); scan(document);
    setTimeout(() => { document.body.classList.remove('mo-boot'); mo.disconnect(); }, 2600);
  }
  const tracker = new TaskTracker(api), cts = new CTSManager(api);
  window.addEventListener('userchange', () => { if (document.getElementById('personTable') && tracker.tasks) { const tb = document.querySelector('#personTable tbody'); delete tb.dataset.bound; tracker.renderPersonTable(); } }); // biết vai trò sau khi bảng đã vẽ → vẽ lại (nhóm theo phòng cho root / lãnh đạo Sở)
  window.__tracker = tracker; window.__cts = cts; // debug

  // Phiên bản và tác giả lấy từ CONFIG (js/config-web.js), HTML chỉ để ô trống
  document.querySelectorAll('.app-version').forEach(x => { x.textContent = 'v' + CONFIG.VERSION; });
  document.querySelectorAll('.author').forEach(x => { x.textContent = CONFIG.AUTHOR; });
  if (CONFIG.DEMO) document.querySelector('.sidebar-footer').textContent = 'Chế độ dữ liệu mẫu (mở bằng file, chưa có server)'; // bình thường: dòng "Phát triển bởi" có sẵn trong HTML
  $('footerYear').textContent = new Date().getFullYear();

  const needTasks = $('kpiGrid') || $('taskTable') || $('soonTable');
  const needCTS = $('ctsKpis') || $('ctsTable') || $('minTable');
  const catalog = $('catTable') ? new CatalogPage(api, Catalogs[document.body.dataset.page]) : null; // trang danh mục
  const pkgs = $('pkgTable') ? new PackagePage(api) : null; // trang Quản lý gói thầu
  const props = $('propTable') ? new ProposalPage(api) : null; // trang Phiếu đề nghị
  const meets = $('meetWeek') ? new MeetingPage(api) : null; // trang Lịch họp
  const loadAll = async () => {
    await Promise.all([needTasks && tracker.load(), needCTS && cts.load(), catalog && catalog.load(), pkgs && pkgs.load(), props && props.load(), meets && meets.load()]);
    $('updatedAt').textContent = Utils.formatDate(new Date());
  };
  // Khung chờ (Lần 113): lúc dữ liệu đang tải, bảng / thẻ số liệu / biểu đồ / lịch tuần hiện các khối xám lấp lánh (như phần bình luận Facebook) để người dùng biết đang tải.
  // Chèn vào vùng còn trống; dữ liệu về là phần hiển thị ghi đè lên, còn sót thì gỡ ở cuối lần tải đầu (hoặc sau 20 giây nếu tải treo)
  if (needTasks || needCTS || catalog || pkgs || props || meets) {
    document.body.classList.add('sk-loading');
    const ln = (w, c = '') => `<div class="sk-ln ${c}" style="width:${w}"></div>`;
    document.querySelectorAll('.table-wrap tbody:empty').forEach(tb => {
      const n = (tb.closest('table').querySelector('thead tr') || { children: [1] }).children.length, row = (a, b) => `<tr class="sk-row" data-sk><td colspan="${n}">${ln(a)}${ln(b, 's')}</td></tr>`;
      tb.innerHTML = [['34%', '78%'], ['46%', '66%'], ['28%', '84%'], ['40%', '72%'], ['52%', '60%'], ['32%', '80%']].map(x => row(...x)).join('');
    });
    document.querySelectorAll('.kpi-grid:empty, .pkg-kpis:empty, .stat-grid:empty').forEach(g => {
      g.innerHTML = Array.from({ length: 6 }, () => `<div class="kpi-card sk" data-sk>${ln('55%', 'k')}${ln('34%', 'v')}</div>`).join('');
    });
    document.querySelectorAll('.meet-week:empty').forEach(g => { g.innerHTML = Array.from({ length: 7 }, () => '<div class="sk-ln blk" data-sk></div>').join(''); });
    const skDone = () => { document.body.classList.remove('sk-loading'); document.querySelectorAll('[data-sk]').forEach(x => x.remove()); };
    setTimeout(skDone, 20000);
    window.__skDone = skDone;
  }
  loadAll().catch(() => {}).finally(() => window.__skDone && window.__skDone());
  setInterval(loadAll, CONFIG.REFRESH_INTERVAL);
  // Nút làm mới (chỉ admin thấy): trang nhiệm vụ yêu cầu server cập nhật nhiệm vụ trước. Người khác: dữ liệu tự tải lại định kỳ.
  // Trang riêng (Quản trị, Tin nhắn) thêm việc tải lại vào window.RefreshHooks. Đang chạy: nút xoay, "Ngày cập nhật" → "Đang cập nhật…"; xong / lỗi: thông báo nổi
  window.addEventListener('cts-changed', loadAll); // sau khi import chứng thư
  window.RefreshHooks = window.RefreshHooks || [];
  let refreshing = false;
  $('btnRefresh').addEventListener('click', async () => {
    if (refreshing) return; refreshing = true;
    const upd = document.querySelector('.app-header .updated'), wait = document.createElement('span'), done = Utils.busy($('btnRefresh'));
    // Lần 185: đang làm mới → biểu tượng "Trạng thái tải" của BIT (vòng tròn kem, tia sáng cam) có hiệu ứng, thay biểu tượng xoay mặc định; done() trả lại biểu tượng cũ
    $('btnRefresh').innerHTML = '<svg class="bit-ld" viewBox="0 0 56 56" aria-hidden="true"><circle cx="28" cy="28" r="26" fill="#F0EEE6" stroke="#D97757" stroke-opacity=".28" stroke-width="2"/><circle class="bit-ld-ring" cx="28" cy="28" r="26" fill="none" stroke="#D97757" stroke-width="3" stroke-linecap="round" stroke-dasharray="46 118"/><path class="bit-ld-star" d="M28 14 L31 22 L39 25 L31 28 L28 36 L25 28 L17 25 L25 22 Z" fill="#D97757"/></svg>';
    wait.className = 'updated upd-busy'; wait.textContent = 'Đang cập nhật…';
    if (upd) { upd.hidden = true; upd.after(wait); }
    let msg = 'Đã cập nhật dữ liệu', err = null;
    try {
      if (needTasks && document.body.classList.contains('is-admin')) { const r = await api.syncTasks(); if (r && r.tasks != null) msg = `Đã đồng bộ ${r.tasks} nhiệm vụ từ Google Sheet`; }
    } catch (e) { err = e; }
    try { await Promise.all([loadAll(), ...window.RefreshHooks.map(f => f())]); } catch (e) { err = err || e; }
    wait.remove(); if (upd) upd.hidden = false; done(); refreshing = false;
    if (err) Utils.toast(/^Chưa/.test(err.message) ? err.message : 'Chưa cập nhật được: ' + err.message, 'err'); else Utils.toast(msg);
  });

  // Tài khoản: avatar + tên, menu (thông tin tài khoản, quản trị, đổi mật khẩu, đăng xuất). (Server đã kiểm tra đăng nhập trước khi trả trang này.)
  Account.init(api);
  // admin_key mở/khóa → tải lại chứng thư (mật khẩu thiết bị hiện / ẩn)
  window.addEventListener('key-change', () => { if (needCTS) cts.load(); });
  window.addEventListener('account-ready', () => { if ($('ctsTable')) cts.renderPwHead(); if (catalog) catalog.render(); }); // biết quyền / lĩnh vực → vẽ lại phần phụ thuộc
  if (window.PageInit) window.PageInit(api); // trang riêng: Thông tin tài khoản, Quản trị

  // Lần 174: đo chiều cao chân trang → biến --ft; hộp chat nhỏ (.chat-dock) đặt đáy đúng mép trên chân trang
  const footEl = document.querySelector('.app-footer');
  if (footEl) { const setFt = () => document.documentElement.style.setProperty('--ft', footEl.offsetHeight + 'px'); setFt(); window.addEventListener('resize', setFt); }

  // Nút Sáng / Tối trên thanh đầu trang (Lần 164): giữa nút Thông báo và avatar; bấm = đổi qua lại, lưu như công tắc ở Cài đặt
  const themeHost = document.querySelector('.app-header .header-right'), accBtn = document.getElementById('btnAccount');
  if (themeHost && accBtn && window.Theme) {
    const tb = document.createElement('button');
    tb.type = 'button'; tb.id = 'btnTheme'; tb.className = 'hdr-icon';
    // Huy hiệu BIT (Lần 169): viên thuốc, núm tròn cam có tia sáng trượt sang phải khi tối (xem .bit-tg trong layout.css)
    tb.innerHTML = '<span class="bit-tg" aria-hidden="true"><span class="bit-knob"><svg viewBox="0 0 24 24"><path d="M12 3.5 L14.4 9.6 L20.5 12 L14.4 14.4 L12 20.5 L9.6 14.4 L3.5 12 L9.6 9.6 Z" fill="#FAF9F5"/></svg></span><span class="bit-bar"></span></span>';
    const paint = () => { const d = Theme.isDark(); tb.dataset.mode = d ? 'dark' : 'light'; tb.title = d ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'; tb.setAttribute('aria-label', tb.title); };
    tb.addEventListener('click', () => Theme.set(Theme.isDark() ? 'light' : 'dark'));
    window.addEventListener('themechange', paint); paint();
    themeHost.insertBefore(tb, accBtn);
  }

  // Điện thoại: menu là thanh biểu tượng dưới đáy, cuộn ngang khi nhiều mục → đưa mục đang mở vào giữa
  const nav = document.querySelector('.app-sidebar nav');
  const centerActive = () => { const a = nav && nav.querySelector('a.active'); if (a && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = a.offsetLeft - (nav.clientWidth - a.offsetWidth) / 2; };
  centerActive(); window.addEventListener('account-ready', centerActive); // mục Quản trị được thêm sau khi biết quyền

  // Điện thoại: đổi chỗ avatar (thanh tiêu đề) với nút Kích hoạt SIMPKI (thanh logo); về máy tính thì trả lại chỗ cũ
  const acc = document.querySelector('.app-header .header-right'), sim = document.querySelector('.sidebar-bottom a.sidebar-cta');
  if (acc && sim) {
    const accHome = new Comment('avatar'), simHome = new Comment('simpki'), gsHome = new Comment('search'), mq = matchMedia('(max-width: 860px)'), gs = document.getElementById('btnSearch');
    acc.after(accHome); sim.after(simHome); if (gs) gs.after(gsHome);
    // Lần 208: thanh tìm toàn cục ở giữa thanh trên (máy tính); điện thoại thành nút kính lúp cạnh avatar trên thanh logo
    const place = () => { if (mq.matches) { simHome.before(acc); accHome.before(sim); if (gs) { acc.before(gs); gs.classList.add('hdr-icon'); } } else { accHome.before(acc); simHome.before(sim); if (gs) { gsHome.before(gs); gs.classList.remove('hdr-icon'); } } };
    place(); mq.addEventListener('change', place);
  }

  // Số dòng mỗi trang (20 / 50 / 100)
  document.querySelectorAll('.size-sel').forEach(sel => {
    sel.value = Utils.pageSize();
    sel.addEventListener('change', () => {
      Utils.setPageSize(+sel.value);
      if ($('taskTable')) tracker.renderTasks(undefined, true);
      if ($('ctsTable')) cts.renderTable(true);
      if ($('minTable')) cts.renderMinutes(true);
      if (catalog) catalog.render(true);
      if (pkgs) pkgs.render(true);
      if (props) props.render(true);
    });
  });

  // Nút lên đầu trang (trang Nhiệm vụ và Chứng Thư Số): hiện khi đã cuộn xuống
  if ($('taskTable') || $('ctsTable')) {
    const main = document.querySelector('main'), btn = document.createElement('button');
    btn.className = 'to-top'; btn.hidden = true; btn.title = 'Lên đầu trang'; btn.setAttribute('aria-label', 'Lên đầu trang');
    btn.innerHTML = '<i class="fa-solid fa-chevron-up"></i>'; document.body.appendChild(btn);
    const update = () => { btn.hidden = Math.max(main.scrollTop || 0, window.scrollY || 0) < 300; };
    main.addEventListener('scroll', update); window.addEventListener('scroll', update);
    btn.addEventListener('click', () => { main.scrollTo({ top: 0, behavior: 'smooth' }); window.scrollTo({ top: 0, behavior: 'smooth' }); });
  }

  const on = (ids, fn) => ids.forEach(id => { $(id).addEventListener('input', fn); $(id).addEventListener('change', fn); });
  if ($('taskTable')) on(['searchTask', 'filterField', 'filterStatus'], () => tracker.renderTasks(
    { search: $('searchTask').value, field: $('filterField').value, status: $('filterStatus').value }, true));
  if ($('ctsTable')) on(['ctsSearch', 'ctsState', 'ctsHState', 'ctsType', 'ctsManager'], () => cts.renderTable(true));
  if ($('minTable')) on(['minSearch'], () => cts.renderMinutes(true));
});
