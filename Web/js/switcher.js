// Lần 285: trên MÁY TÍNH (>= 861px) bấm lưới 9 chấm (nút trên thanh trên) mở MENU LỚN kiểu Facebook (hàm toggleBig / buildBig); khối logo thanh bên (A) và điện thoại giữ menu nhỏ cũ (Lần 289).
// js/switcher.js — nút chuyển chức năng dùng chung 3 giao diện QLCV / QLTS / QLCT (Lần 228, theo mẫu thiết kế "Nút chuyển chức năng").
// Cách dùng: sau khi biết người dùng (kết quả /api/auth/me), gọi  Switcher.mount('qlcv' | 'qlts' | 'qlct', user).
// Hiện 2 lối vào cùng lúc: A = menu thả ở đầu thanh bên (máy tính), B = lưới 9 chấm ở thanh trên (mọi màn hình). Chỉ liệt kê chức năng người dùng được dùng;
// còn một chức năng thì không dựng gì (giữ nguyên giao diện cũ). Phím tắt Alt+1 / Alt+2 / Alt+3. Thêm chức năng mới: thêm một dòng vào FEATURES (+ màu ở switcher.css).
(() => {
  const SV = {
    qlts: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    qlcv: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6h12M9 12h12M9 18h12M3 6h2M3 12h2M3 18h2"/></svg>',
    qlct: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="13" rx="3"/><path d="M16 12.5h2"/></svg>',
    search: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
    qlhttt: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><path d="M7 7h.01M7 17h.01"/></svg>',
    qlns: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16.5 11l2 2 3.5-4"/></svg>',
    grid: '<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="5" cy="5" r="2"/><circle cx="5" cy="12" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="19" cy="12" r="2"/><circle cx="19" cy="19" r="2"/></svg>',
    chev: '<svg class="sw-chev" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M6 15l6-6 6 6"/></svg>',
    ck: '<svg class="sw-ck" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>',
  };
  const FEATURES = [
    { id: 'qlcv', name: 'Quản lý công việc', sub: 'Nhiệm vụ, họp, đấu thầu', desc: 'Nhiệm vụ, phiếu đề nghị, lịch công tác, nhắc việc, đấu thầu và báo cáo.', href: 'index.html', key: '1', ok: u => !u.finOnly },
    { id: 'qlts', name: 'Quản lý tài sản', sub: 'Chữ ký số, thiết bị, tài sản', desc: 'Chữ ký số, thiết bị, tài sản khác, kiểm kê, khấu hao và in nhãn QR.', href: 'taisan.html', key: '2', ok: u => !!u.qlts && u.qltsOn !== false && !u.finOnly },
    { id: 'qlhttt', name: 'Quản lý hệ thống thông tin', sub: 'Hệ thống, sự cố, an toàn thông tin', desc: 'Danh mục hệ thống thông tin, chủ quản, sự cố và nhật ký xử lý.', href: 'qlhttt.html', key: '4', ok: u => !!u.hts && !u.finOnly },
    { id: 'qlns', name: 'Quản lý nhân sự', sub: 'Hồ sơ, hợp đồng, ngày lễ', desc: 'Hồ sơ nhân sự, hợp đồng lao động, ngày lễ; sau này có đơn từ, chấm công và tiền lương.', href: 'nhansu.html', key: '5', ok: u => !!u.hr && !u.finOnly },
    { id: 'qlct', name: 'Quản lý chi tiêu', sub: 'Thu chi, ngân sách, tiết kiệm', desc: 'Thu chi cá nhân, ngân sách, tiết kiệm, khoản vay. Chỉ mình bạn xem được.', href: 'chitieu.html', key: '3', ok: u => !!u.fin },
  ];
  const SOON_ALL = [{ id: 'qlhttt', name: 'Quản lý hệ thống thông tin', desc: 'Hệ thống, kết nối, sự cố và an toàn thông tin.' }];   // chức năng sắp có: hiện mờ trong menu lớn (thêm chức năng mới: thêm vào FEATURES, bỏ khỏi SOON)
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  let user = {}, list = [], cur = null, A = null, B = null, pop = null, hooked = false;

  function css() {
    if (document.querySelector('link[data-sw]')) return;
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'css/switcher.css'; l.dataset.sw = '1'; document.head.append(l);
  }
  function close() {
    if (A) { A.classList.remove('open'); A.firstElementChild.setAttribute('aria-expanded', 'false'); }
    if (B) { B.classList.remove('open'); B.firstElementChild.setAttribute('aria-expanded', 'false'); }
    if (pop) pop.classList.remove('open');
    if (big) { big.classList.remove('open'); if (bigFrom) bigFrom.setAttribute('aria-expanded', 'false'); bigFrom = null; }
  }
  const go = f => { if (f.id !== cur) location.href = f.href; else close(); };

  function mountA() {
    const brand = document.querySelector('.app-sidebar a.brand, .fx-side a.fx-brand'); if (!brand) return; const side = brand.parentElement;
    const cl = brand.cloneNode(true), sub = cl.querySelector('h1 span');   // QLCV: dòng nhỏ dưới tên → "Chuyển chức năng"; QLCT / QLTS: thêm dòng đó dưới tên
    if (sub) sub.textContent = 'Chuyển chức năng'; else { const t = cl.querySelector('b'); if (t) t.outerHTML = '<span class="sw-tx">' + t.outerHTML + '<small>Chuyển chức năng</small></span>'; }
    const inner = cl.innerHTML;
    A = document.createElement('div'); A.className = 'sw-a sw-f-' + cur; A.dataset.cur = cur;   // màu theo chế độ sáng / tối như QLCT và QLTS
    A.innerHTML = `<button type="button" class="sw-a-btn ${esc(brand.className.split(' ').filter(c => c !== 'sw-brand-off').join(' '))}" aria-haspopup="menu" aria-expanded="false" aria-label="Chuyển chức năng">${inner}${SV.chev}</button>
      <div class="sw-a-pop" role="menu">${list.map(f => `<a class="sw-a-it sw-f-${f.id}${f.id === cur ? ' cur' : ''}" role="menuitem" href="${f.href}" data-f="${f.id}"${f.id === cur ? ' aria-current="page"' : ''}><span class="sw-tile">${SV[f.id]}</span><span class="sw-tx"><b>${esc(f.name)}</b><small>${esc(f.sub)}</small></span>${f.id === cur ? SV.ck : `<kbd>Alt ${f.key}</kbd>`}</a>`).join('')}
        ${list.some(x => x.id === 'qlhttt') ? '' : '<div class="sw-a-soon">Sắp có: Quản lý hệ thống thông tin</div>'}</div>`;
    brand.after(A); brand.classList.add('sw-brand-off');   // khối logo + tên CHÍNH LÀ nút chuyển chức năng: bản sao của nó nằm trong nút, bản gốc ẩn đi (điện thoại hiện lại)
    const btn = A.firstElementChild;   // Lần 289: khối logo thanh bên = MENU NHỎ thả xuống như cũ; chỉ nút 9 chấm mở menu lớn
    btn.onclick = ev => { ev.stopPropagation(); const on = !A.classList.contains('open'); close(); A.classList.toggle('open', on); btn.setAttribute('aria-expanded', on); if (on) A.querySelector('.cur, .sw-a-it').focus(); };
    A.querySelector('.sw-a-pop').addEventListener('click', ev => { const a = ev.target.closest('.sw-a-it'); if (!a) return; ev.preventDefault(); go(list.find(f => f.id === a.dataset.f)); });
    A.addEventListener('keydown', ev => {   // ↑ ↓ di chuyển giữa các mục, Esc đóng
      if (!A.classList.contains('open') || !['ArrowDown', 'ArrowUp'].includes(ev.key)) return; ev.preventDefault();
      const its = [...A.querySelectorAll('.sw-a-it')], i = its.indexOf(document.activeElement); its[(i + (ev.key === 'ArrowDown' ? 1 : -1) + its.length) % its.length].focus();
    });
  }

  function mountB() {
    const bar = document.querySelector('.header-right, .fx-top-r'); if (!bar) return;
    B = document.createElement('div'); B.className = 'sw-b sw-f-' + cur;
    B.innerHTML = `<button type="button" class="sw-b-btn" title="Chuyển chức năng" aria-label="Chuyển chức năng" aria-haspopup="menu" aria-expanded="false">${SV.grid}</button>`;
    // vị trí: trước ô Tin nhắn nếu có; QLCT: trước nút bánh răng điện thoại; không thì đầu nhóm nút bên phải
    const before = bar.querySelector('#btnChat') || bar.querySelector('#fxGearWrap');
    before ? before.before(B) : bar.prepend(B);
    pop = document.createElement('div'); pop.className = 'sw-b-pop sw-f-' + cur; pop.dataset.cur = cur;   // popup nằm ngoài khung topbar → tự mang màu chức năng đang mở pop.setAttribute('role', 'menu'); pop.style.setProperty('--n', Math.min(3, list.length));
    pop.innerHTML = list.map(f => `<a class="sw-b-it sw-f-${f.id}${f.id === cur ? ' cur' : ''}" role="menuitem" href="${f.href}" data-f="${f.id}"${f.id === cur ? ' aria-current="page"' : ''}><span class="sw-tile">${SV[f.id]}</span>${esc(f.name)}</a>`).join('');
    document.body.append(pop);
    const btn = B.firstElementChild;
    btn.onclick = ev => {
      ev.stopPropagation(); if (toggleBig(btn)) return; const on = !pop.classList.contains('open'); close(); if (!on) return;
      ['chatMenu', 'noticeMenu', 'accountMenu'].forEach(id => { const m = document.getElementById(id); if (m) m.hidden = true; });   // chỉ mở một bảng xổ xuống
      const r = btn.getBoundingClientRect(), w = Math.min(300, innerWidth - 24);
      pop.style.top = r.bottom + 8 + 'px'; pop.style.left = Math.max(12, Math.min(r.right - w, innerWidth - w - 12)) + 'px';
      pop.classList.add('open'); B.classList.add('open'); btn.setAttribute('aria-expanded', 'true'); (pop.querySelector('.cur') || pop.firstElementChild).focus();
    };
    pop.addEventListener('click', ev => { const a = ev.target.closest('.sw-b-it'); if (!a) return; ev.preventDefault(); go(list.find(f => f.id === a.dataset.f)); });
    pop.addEventListener('keydown', ev => {
      if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(ev.key)) return; ev.preventDefault();
      const its = [...pop.querySelectorAll('.sw-b-it')], i = its.indexOf(document.activeElement), d = ev.key === 'ArrowRight' || ev.key === 'ArrowDown' ? 1 : -1; its[(i + d + its.length) % its.length].focus();
    });
  }

  // ===== Menu LỚN kiểu Facebook (Lần 285, mở rộng Lần 286) — CHỈ máy tính (≥ 861px); điện thoại giữ nguyên menu nhỏ (A ẩn, B là lưới 9 chấm nhỏ) =====
  // Bấm lưới 9 chấm (B) → MỘT KHUNG LỚN gần hết chiều cao màn hình, hai cột như Facebook:
  //   trái = tiêu đề "Menu", ô tìm trong menu, danh sách chức năng có mô tả + mục "Sắp có"; phải = "Tạo nhanh" (thêm nhiệm vụ / nhắc việc / họp / phiếu / khoản chi...).
  // Tạo nhanh mở trang tương ứng với hộp thêm đã mở sẵn (?add=…); chỉ hiện việc người dùng làm được (quyền + chức năng bật cho tổ chức).
  const mq = window.matchMedia('(min-width: 861px)');
  const fold = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase();
  let big = null, bigFrom = null, canTask = null;
  const bigRow = f => `<a class="sw-big-it sw-f-${f.id}${f.id === cur ? ' cur' : ''}" role="menuitem" href="${f.href}" data-f="${f.id}" data-q="${esc(fold(f.name + ' ' + f.desc))}"${f.id === cur ? ' aria-current="page"' : ''}><span class="sw-tile">${SV[f.id]}</span><span class="sw-tx"><b>${esc(f.name)}</b><small>${esc(f.desc)}</small></span>${f.id === cur ? '<span class="sw-big-cur">Đang mở</span>' : `<kbd>Alt+${f.key}</kbd>`}</a>`;
  const soonRow = f => `<div class="sw-big-it soon sw-f-${f.id}" role="menuitem" aria-disabled="true" data-q="${esc(fold(f.name + ' ' + f.desc))}"><span class="sw-tile">${SV[f.id]}</span><span class="sw-tx"><b>${esc(f.name)}</b><small>${esc(f.desc)}</small></span><span class="sw-big-cur soon">Sắp có</span></div>`;
  /** Tạo nhanh: nhóm theo chức năng; ok(u, f) = người dùng làm được (f = features của tổ chức) */
  const QUICK = [
    { id: 'qlcv', name: 'Công việc', ok: u => !u.finOnly && !(window.Role && Role.isProv(u)), items: [
      { k: 'task', ic: 'fa-list-check', t: 'Thêm nhiệm vụ', href: 'tasks.html?add=1', need: 'task' },
      { k: 'todo', ic: 'fa-bell', t: 'Thêm nhắc việc', href: 'reminders.html?add=1', ok: (u, f) => f.todo !== false },
      { k: 'meet', ic: 'fa-calendar-days', t: 'Lên lịch họp', href: 'calendar.html?add=meeting', ok: (u, f) => f.meetings !== false },
      { k: 'prop', ic: 'fa-file-pen', t: 'Tạo phiếu đề nghị', href: 'proposals.html?add=1', ok: (u, f) => f.proposals !== false },
    ] },
    { id: 'qlhttt', name: 'Hệ thống thông tin', ok: u => !!u.hts && !u.finOnly, items: [
      { k: 'sys', ic: 'fa-server', t: 'Thêm hệ thống', href: 'qlhttt.html#new' },
      { k: 'inc', ic: 'fa-triangle-exclamation', t: 'Báo sự cố', href: 'qlhttt.html#incident-new' },
    ] },
    { id: 'qlct', name: 'Chi tiêu', ok: u => !!u.fin, items: [
      { k: 'out', ic: 'fa-arrow-down', t: 'Thêm khoản chi', href: 'chitieu.html?add=out' },
      { k: 'in', ic: 'fa-arrow-up', t: 'Thêm khoản thu', href: 'chitieu.html?add=in' },
    ] },
  ];
  function quickHtml() {
    const f = user.features || {};
    const groups = QUICK.filter(g => g.ok(user)).map(g => ({ g, its: g.items.filter(i => !i.ok || i.ok(user, f)) })).filter(x => x.its.length);
    if (!groups.length) return '';
    return `<aside class="sw-big-r" aria-label="Tạo nhanh"><h3>Tạo nhanh</h3>${groups.map((x, n) => `${n ? '<hr>' : ''}<p class="sw-big-k">${x.g.name}</p>${x.its.map(i => `<a class="sw-quick sw-f-${x.g.id}" href="${i.href}" data-k="${i.k}"${i.need ? ' hidden data-need="' + i.need + '"' : ''}><span class="sw-qi"><i class="fa-solid ${i.ic}" aria-hidden="true"></i></span><span>${i.t}</span></a>`).join('')}`).join('')}</aside>`;
  }
  function buildBig() {
    if (big) big.remove();
    big = document.createElement('div'); big.className = 'sw-big sw-f-' + cur; big.dataset.cur = cur; big.setAttribute('role', 'dialog'); big.setAttribute('aria-label', 'Menu chức năng');
    const q = quickHtml(), soon = SOON_ALL.filter(f => !list.some(x => x.id === f.id));
    big.innerHTML = `<h2 class="sw-big-h">Menu</h2><div class="sw-big-cols${q ? '' : ' one'}"><div class="sw-big-l">
      <label class="sw-big-s">${SV.search}<input type="search" placeholder="Tìm kiếm trong menu" aria-label="Tìm kiếm trong menu" autocomplete="off" spellcheck="false"></label>
      <div class="sw-big-box" role="menu"><p class="sw-big-k">Chức năng</p>${list.map(bigRow).join('')}${soon.length ? '<p class="sw-big-k sw-big-ks">Sắp có</p>' + soon.map(soonRow).join('') : ''}<p class="sw-big-none" hidden>Không có mục nào khớp.</p></div></div>${q}</div>`;
    document.body.append(big);
    const inp = big.querySelector('input'), links = () => [...big.querySelectorAll('a.sw-big-it:not([hidden]), a.sw-quick:not([hidden])')];
    inp.addEventListener('input', () => {
      const v = fold(inp.value.trim()); let n = 0, s = 0;
      big.querySelectorAll('.sw-big-it').forEach(r => { const ok = !v || r.dataset.q.includes(v); r.hidden = !ok; if (ok) { n++; if (r.classList.contains('soon')) s++; } });
      const ks = big.querySelector('.sw-big-ks'); if (ks) ks.hidden = !s; big.querySelector('.sw-big-none').hidden = n > 0;
    });
    big.addEventListener('click', ev => {
      const a = ev.target.closest('a.sw-big-it'); if (a) { ev.preventDefault(); return go(list.find(f => f.id === a.dataset.f)); }
      if (ev.target.closest('a.sw-quick')) setTimeout(close, 0);   // để trình duyệt / SPA chuyển trang theo liên kết, rồi đóng bảng
    });
    big.addEventListener('keydown', ev => {
      const nav = [inp, ...links()], i = nav.indexOf(document.activeElement);
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); nav[(i + (ev.key === 'ArrowDown' ? 1 : -1) + nav.length) % nav.length].focus(); }
      else if (ev.key === 'Enter' && document.activeElement === inp && nav[1]) { ev.preventDefault(); nav[1].click(); }
    });
    // "Thêm nhiệm vụ" chỉ hiện khi có quyền tạo nhiệm vụ (hỏi một lần)
    const need = big.querySelector('[data-need="task"]');
    if (need) (canTask || (canTask = fetch('/api/tasks/meta', { cache: 'no-store', headers: { 'X-Requested-With': 'qlcv' } }).then(r => r.ok ? r.json() : {}).then(m => !!m.canCreate).catch(() => false))).then(ok => { if (ok && big && big.contains(need)) need.hidden = false; });
    return big;
  }
  /** Mở / đóng khung lớn dưới nút `from` (A hoặc B); trả về true nếu đang xử lý theo kiểu lớn (máy tính) */
  function toggleBig(from) {
    if (!mq.matches) return false;
    const was = big && big.classList.contains('open') && bigFrom === from; close();
    if (was) return true;
    ['chatMenu', 'noticeMenu', 'accountMenu'].forEach(id => { const m = document.getElementById(id); if (m) m.hidden = true; });   // chỉ mở một bảng xổ xuống
    buildBig(); bigFrom = from;
    const r = from.getBoundingClientRect(), hasQ = !!big.querySelector('.sw-big-r'), w = Math.min(hasQ ? 780 : 480, innerWidth - 24), top = Math.max(8, r.bottom + 8);
    big.style.width = w + 'px'; big.style.top = top + 'px'; big.style.height = Math.min(820, Math.max(320, innerHeight - top - 12)) + 'px';
    big.style.left = (from.closest('.sw-a') ? Math.max(12, Math.min(r.left, innerWidth - w - 12)) : Math.max(12, innerWidth - w - 12)) + 'px';   // lưới 9 chấm: sát lề phải như Facebook; khối logo: sát thanh bên
    big.classList.add('open'); from.setAttribute('aria-expanded', 'true'); const bx = from.closest('.sw-b'); if (bx) bx.classList.add('open'); big.querySelector('input').focus();
    return true;
  }

  function hook() {
    if (hooked) return; hooked = true;
    document.addEventListener('click', ev => { if (!ev.target.closest('.sw-a, .sw-b-pop, .sw-b, .sw-big')) close(); });
    window.addEventListener('resize', close); window.addEventListener('scroll', ev => { if (big && ev.target instanceof Node && big.contains(ev.target)) return; close(); }, true); mq.addEventListener('change', close);
    document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') { close(); return; }
      if (ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && /^[1-9]$/.test(ev.key)) { const f = list.find(x => x.key === ev.key); if (f && f.id !== cur) { ev.preventDefault(); location.href = f.href; } }
    });
  }

  window.Switcher = {
    close,
    /** cur = chức năng đang mở; u = user của /api/auth/me (fin, qlts, qltsOn, finOnly). Gọi lại được: dựng lại từ đầu */
    mount(c, u) {
      u = u || {}; cur = c; user = u;
      [A, B, pop].forEach(x => x && x.remove()); A = B = pop = null;
      list = FEATURES.filter(f => f.id === c || f.ok(u));
      const restore = () => document.querySelectorAll('.sw-brand-off').forEach(b => b.classList.remove('sw-brand-off'));   // Lần 293: luôn trả lại khối logo gốc nếu không dựng được nút chuyển (tránh mất cả khối đầu thanh bên)
      if (list.length < 2) { restore(); window.dispatchEvent(new Event('switcher-ready')); return; }   // chỉ một chức năng: không cần nút chuyển
      try { css(); mountA(); mountB(); hook(); } catch (err) { console.error('Switcher.mount', err); [A, B, pop].forEach(x => x && x.remove()); A = B = pop = null; restore(); }
      window.dispatchEvent(new Event('switcher-ready'));
    },
  };
})();
