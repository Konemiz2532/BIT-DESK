// js/app.js — dùng chung cho mọi trang; tự nhận biết trang đang mở qua các phần tử có trong HTML
document.addEventListener('DOMContentLoaded', () => {
  const $ = id => document.getElementById(id);
  const api = new Api();
  const tracker = new TaskTracker(api), cts = new CTSManager(api);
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
  loadAll();
  setInterval(loadAll, CONFIG.REFRESH_INTERVAL);
  // Nút làm mới (chỉ admin thấy): trang nhiệm vụ yêu cầu server cập nhật nhiệm vụ trước. Người khác: dữ liệu tự tải lại định kỳ.
  // Trang riêng (Quản trị, Tin nhắn) thêm việc tải lại vào window.RefreshHooks. Đang chạy: nút xoay, "Ngày cập nhật" → "Đang cập nhật…"; xong / lỗi: thông báo nổi
  window.addEventListener('cts-changed', loadAll); // sau khi import chứng thư
  window.RefreshHooks = window.RefreshHooks || [];
  let refreshing = false;
  $('btnRefresh').addEventListener('click', async () => {
    if (refreshing) return; refreshing = true;
    const upd = document.querySelector('.app-header .updated'), wait = document.createElement('span'), done = Utils.busy($('btnRefresh'));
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

  // Điện thoại: menu là thanh biểu tượng dưới đáy, cuộn ngang khi nhiều mục → đưa mục đang mở vào giữa
  const nav = document.querySelector('.app-sidebar nav');
  const centerActive = () => { const a = nav && nav.querySelector('a.active'); if (a && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = a.offsetLeft - (nav.clientWidth - a.offsetWidth) / 2; };
  centerActive(); window.addEventListener('account-ready', centerActive); // mục Quản trị được thêm sau khi biết quyền

  // Điện thoại: đổi chỗ avatar (thanh tiêu đề) với nút Kích hoạt SIMPKI (thanh logo); về máy tính thì trả lại chỗ cũ
  const acc = document.querySelector('.app-header .header-right'), sim = document.querySelector('.sidebar-bottom a.sidebar-cta');
  if (acc && sim) {
    const accHome = new Comment('avatar'), simHome = new Comment('simpki'), mq = matchMedia('(max-width: 860px)');
    acc.after(accHome); sim.after(simHome);
    const place = () => { if (mq.matches) { simHome.before(acc); accHome.before(sim); } else { accHome.before(acc); simHome.before(sim); } };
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
