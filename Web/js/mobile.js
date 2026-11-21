// js/mobile.js — giao diện điện thoại (≤ 860px) kiểu app: thanh dưới (Tổng quan, Nhiệm vụ, Tới hạn, Văn bản, Thêm), bảng "Thêm" trượt từ dưới lên,
// tên trang trên thanh trên cùng, bảng → thẻ (gắn nhãn cột cho từng ô). Máy tính: không vẽ gì (CSS ẩn .m-only), menu trái giữ nguyên.
const Mobile = {
  mq: matchMedia('(max-width: 860px)'),
  page: (location.pathname.split('/').pop() || 'index.html').toLowerCase(),
  /** Đang chạy như app đã cài (PWA): iPhone báo qua navigator.standalone, có máy không khớp @media display-mode → CSS dùng lớp html.m-app */
  app: matchMedia('(display-mode: standalone)').matches || !!navigator.standalone,
  /** Mục cố định của thanh dưới: 4 chức năng ai cũng có, dùng nhiều nhất (Tổng quan, Nhiệm vụ, Tới hạn, Quản lý văn bản — trang ngoài), mục 5 là "Thêm" */
  fixed() {
    const vb = this.qlvb();
    return ['index.html', 'tasks.html', 'soon.html', 'calendar.html'];   // Lần 307: Lịch công tác thay QLVB ở thanh dưới (QLVB chuyển vào mục Thêm)
  },
  qlvb() { return document.querySelector('.app-sidebar nav a[href*="qlvb"]'); },
  LABEL: { 'index.html': 'Tổng quan', 'tasks.html': 'Nhiệm vụ', 'proposals.html': 'Phiếu', 'certs.html': 'Chứng thư',
    'soon.html': 'Tới hạn', 'ca.html': 'Thống kê CTS', 'minutes.html': 'Biên bản', 'packages.html': 'Gói thầu', 'fields.html': 'Danh mục nhiệm vụ',
    'units.html': 'Đơn vị CTS', 'admin.html': 'Quản trị', 'messages.html': 'Tin nhắn', 'profile.html': 'Tài khoản', 'settings.html': 'Cài đặt', 'taisan.html': 'Tài sản', 'calendar.html': 'Lịch công tác', 'reminders.html': 'Nhắc việc', 'leaves.html': 'Đơn từ', 'reports.html': 'Báo cáo' },
  LABEL_SHORT: { 'calendar.html': 'Lịch' },                          // nhãn ngắn riêng cho thanh dưới (ô hẹp)
  LABEL_QLVB: 'Văn bản',                                            // nhãn ngắn của Quản lý văn bản trên thanh dưới
  /** Mục menu trái (đã ẩn / hiện theo quyền bằng CSS data-duty) */
  link(href) { return document.querySelector(`.app-sidebar nav a[href="${href}"]`); },
  visible(href) { const a = this.link(href); return !!a && this.dutyOk(a); },
  /** Trên điện thoại menu trái bị ẩn cả khối → tự xét data-duty giống layout.css (cts: admin luôn thấy; pkg: theo lớp duty-pkg do account.js gắn) */
  dutyOk(a) {
    const d = a.dataset.duty, b = document.body;
    if (a.dataset.off) return false;   // Lần 155: chức năng bị tắt cho tổ chức
    return !d || b.classList.contains('duty-' + d) || (d === 'cts' && b.classList.contains('is-root'));
  },
  iconOf(a) { const i = a && a.querySelector('i:not(.ext)'); return i ? i.className : 'fa-solid fa-circle'; },

  init() {
    if (!document.querySelector('.app-sidebar')) return;
    document.body.classList.add('has-m');
    this.title(); this.tabbar(); this.cards(); this.backdrop(); this.pull();
    window.addEventListener('account-ready', () => this.tabbar());
  },

  /** Tên trang ngắn (thẻ <title>) trên thanh trên cùng, cạnh logo */
  title() {
    const brand = document.querySelector('.app-sidebar .brand'); if (!brand || brand.querySelector('.m-title')) return;
    const t = document.createElement('span'); t.className = 'm-title m-only'; t.textContent = document.title;
    brand.append(t);
  },

  /** Thanh dưới: phần tử riêng gắn thẳng vào <body> (không nằm trong menu trái) — tránh nhấp nháy khi cuộn trên iPhone Safari */
  tabbar() {
    let bar = document.querySelector('.m-tabbar');
    if (!bar) { bar = document.createElement('nav'); bar.className = 'm-tabbar m-only'; bar.setAttribute('aria-label', 'Menu chính'); document.body.append(bar); }
    const fixed = this.fixed(), more = this.moreItems(fixed), inMore = ['profile.html', 'settings.html'].includes(this.page) || more.some(x => x.href === this.page);
    const item = (href, label, icon, on, ext) => `<a href="${Utils.esc(href)}" class="m-tab${on ? ' on' : ''}"${on ? ' aria-current="page"' : ''}${ext ? ' target="_blank" rel="noopener"' : ''}><i class="${icon}"></i><span>${label}</span></a>`;
    bar.innerHTML = fixed.map(h => { const a = this.link(h), ext = !!a && a.target === '_blank';
      return item(h, this.LABEL_SHORT[h] || this.LABEL[h] || this.LABEL_QLVB, this.iconOf(a), h === this.page, ext); }).join('')
      + `<button type="button" class="m-tab${inMore ? ' on' : ''}" data-more><i class="fa-solid fa-bars"></i><span>Thêm</span></button>`;
    bar.querySelector('[data-more]').onclick = () => this.sheet(more);
    // Lần 214: vạch báo mục đang mở TRƯỢT sang mục mới khi đổi trang (SPA) — giữ nguyên một phần tử qua các lần dựng lại thanh dưới để có chuyển động
    const ind = this._ind || (this._ind = Object.assign(document.createElement('div'), { className: 'm-tab-ind', ariaHidden: 'true' }));
    bar.append(ind);
    const place = () => { const on = bar.querySelector('.m-tab.on'); if (!on || !on.offsetWidth) { ind.style.opacity = '0'; return; } ind.style.opacity = '1'; ind.style.width = Math.round(on.offsetWidth * .48) + 'px'; ind.style.transform = `translateX(${Math.round(on.offsetLeft + on.offsetWidth * .26)}px)`; };
    this._place = place;
    if (!this._indInit) { this._indInit = true; ind.style.transition = 'none'; place(); void ind.offsetWidth; ind.style.transition = ''; window.addEventListener('resize', () => { ind.style.transition = 'none'; this._place(); void ind.offsetWidth; ind.style.transition = ''; }); }
    else place();
  },
  /** Mục cho bảng "Thêm": các trang còn lại tài khoản được xem + Quản trị (Tin nhắn có nút ở thanh trên, Tài sản ở nút chuyển chức năng) (admin), Import / SIMPKI (CTS) */
  moreItems(fixed) {
    const out = [];
    document.querySelectorAll('.app-sidebar nav a[href]').forEach(a => {
      const href = a.getAttribute('href');
      if (fixed.includes(href) || href === 'taisan.html' || /qlvb/.test(href) || !this.dutyOk(a)) return;   // Lần 322: bỏ nút Quản lý văn bản khỏi giao diện điện thoại   // Lần 244: Tài sản vào bằng nút chuyển chức năng (lưới 9 chấm)
      out.push({ href, label: this.LABEL[href] || a.textContent.trim(), icon: this.iconOf(a), ext: a.target === '_blank' });
    });
    if (document.body.classList.contains('is-admin') && !out.some(x => x.href === 'admin.html')) out.push({ href: 'admin.html', label: 'Quản trị', icon: 'fa-solid fa-screwdriver-wrench' });
    out.push({ href: 'settings.html', label: 'Cài đặt', icon: 'fa-solid fa-gear' });   // bảo mật + thông báo (Lần 83)
    const sim = document.querySelector('a.sidebar-cta[href*="forms"]');
    if (sim && this.dutyOk(sim)) out.push({ href: sim.href, label: 'Kích hoạt SIMPKI', icon: 'fa-solid fa-sim-card', ext: true });
    return out;
  },
  /** Bảng trượt từ dưới lên (bottom sheet): lưới biểu tượng; bấm nền / vuốt xuống / Esc để đóng */
  sheet(items) {
    const e = Utils.esc, wrap = document.createElement('div');
    wrap.className = 'm-sheet-wrap';
    wrap.innerHTML = `<div class="m-sheet" role="dialog" aria-label="Thêm"><div class="m-grip"></div><div class="m-grid">${items.map((x, i) => x.action
      ? `<button type="button" class="m-cell" data-i="${i}"><i class="${e(x.icon)}"></i><span>${e(x.label)}</span></button>`
      : `<a class="m-cell${x.href === this.page ? ' on' : ''}" href="${e(x.href)}"${x.ext ? ' target="_blank" rel="noopener"' : ''}><i class="${e(x.icon)}"></i><span>${e(x.label)}${x.ext ? ' <i class="fa-solid fa-arrow-up-right-from-square ext"></i>' : ''}</span></a>`).join('')}</div></div>`;
    // Tài khoản: hàng trên cùng, cả chiều ngang (avatar, họ tên, tên đăng nhập • vai trò) → trang Thông tin tài khoản
    const u = typeof Account !== 'undefined' && Account.user;
    if (u) {
      const acc = document.createElement('a'); acc.href = 'profile.html'; acc.className = 'm-acc' + (this.page === 'profile.html' ? ' on' : '');
      const info = document.createElement('span'), name = document.createElement('b'), sub = document.createElement('small');
      name.textContent = u.fullName || u.username;
      sub.textContent = u.username + (typeof ROLE_NAMES !== 'undefined' && Role.title(u) ? ' • ' + Role.title(u) : '');
      info.append(name, sub);
      const go = document.createElement('i'); go.className = 'fa-solid fa-chevron-right';
      acc.append(Account.avatar(u, 42), info, go);
      wrap.querySelector('.m-grip').after(acc);
    }
    document.body.append(wrap);
    requestAnimationFrame(() => wrap.classList.add('open'));
    const close = () => { wrap.classList.remove('open'); setTimeout(() => wrap.remove(), 220); document.removeEventListener('keydown', esc); };
    const esc = ev => { if (ev.key === 'Escape') close(); };
    document.addEventListener('keydown', esc);
    wrap.addEventListener('click', ev => {
      if (ev.target === wrap) return close();
    });
    // Vuốt xuống để đóng
    const sh = wrap.querySelector('.m-sheet'); let y0 = null;
    sh.addEventListener('touchstart', ev => { y0 = ev.touches[0].clientY; }, { passive: true });
    sh.addEventListener('touchmove', ev => { if (y0 != null && ev.touches[0].clientY - y0 > 60) { y0 = null; close(); } }, { passive: true });
  },

  /** Lần 292: bấm ra ngoài hộp thoại = đóng — chuyển sang js/dlg-outside.js (dùng chung MỌI trang, cả máy tính lẫn điện thoại). */
  backdrop() { /* xem dlg-outside.js */ },

  /** Bảng → thẻ: gắn data-label (tên cột) cho từng ô để CSS điện thoại hiện "Tên cột: giá trị". Theo dõi bảng vẽ lại (MutationObserver) */
  cards() {
    // Ô tiêu đề thẻ (m-head): cột đầu tiên đang hiện, bỏ cột STT / ô chọn; ô thao tác (m-acts): cột "Thao tác" hoặc chỉ chứa nút
    const SKIP = /^(STT|TT|#|)$/, hc = new Map();
    // Lần 316: ĐỌC trước (cột tiêu đề thẻ: xét kiểu hiển thị của dòng đầu, một lần cho cả bảng) rồi mới GHI nhãn / lớp cho mọi dòng. Trước đây getComputedStyle nằm xen giữa các lần ghi
    // → trình duyệt tính lại bố cục liên tục (đo trên điện thoại giả lập: ~0,55 giây CPU mỗi lần mở Tổng quan)
    const label = table => {
      const heads = [...table.querySelectorAll('thead th')].map(th => th.textContent.trim());
      if (!heads.length) return;
      const rows = [...table.querySelectorAll('tbody tr')].filter(tr => tr.children.length >= 2);   // bỏ dòng gộp (trống, tiêu đề nhóm)
      if (!rows.length) return;
      // nhớ theo bảng (mã bảng + dòng tiêu đề): vẽ lại / quay lại trang bằng SPA không phải đo lại (mỗi lần đo ép tính lại CSS cả trang); đổi khổ màn hình thì xóa (all bên dưới)
      const hk = (table.id || '') + '|' + heads.join('|');
      let headCol = hc.get(hk);
      if (headCol === undefined) { headCol = [...rows[0].children].findIndex((td, i) => !SKIP.test(heads[i] || '') && !td.querySelector('input[type="checkbox"]') && getComputedStyle(td).display !== 'none'); if (table.id) hc.set(hk, headCol); }
      rows.forEach(tr => {
        let c = 0;
        [...tr.children].forEach((td, i) => {
          const h = heads[c] || ''; if (td.dataset.label !== h) td.dataset.label = h;
          td.classList.toggle('m-head', i === headCol);
          td.classList.toggle('m-acts', /^Thao tác$/i.test(h) || (!!td.querySelector('button, .row-actions') && !td.textContent.trim()));
          c += +(td.getAttribute('colspan') || 1);
        });
      });
    };
    // Chạm vào thẻ (chỗ không phải nút / ô nhập) = mở chi tiết, nếu dòng có nút [data-act="detail"]. Trang Nhiệm vụ tự xử lý khi chạm ô tên (td.col-task)
    document.addEventListener('click', ev => {
      if (!this.mq.matches) return;
      const tr = ev.target.closest('.table-wrap tbody tr');
      if (!tr || ev.target.closest('button, a, select, input, textarea, label, td.col-task')) return;
      const d = tr.querySelector('[data-act="detail"]'); if (d) d.click();
    });
    // Chỉ làm khi đang ở khổ điện thoại (máy tính không cần nhãn); xoay / kéo cửa sổ qua ngưỡng 860px thì gắn lại
    const all = () => { if (this.mq.matches) document.querySelectorAll('.table-wrap table').forEach(label); };
    all(); this.mq.addEventListener('change', () => { hc.clear(); all(); });
    addEventListener('orientationchange', () => hc.clear());
    // Lần 316: chỉ gắn lại nhãn cho BẢNG VỪA ĐỔI (trước: mọi thay đổi trong <main> — kể cả số đếm chạy ở Tổng quan, mỗi khung hình — đều gắn lại toàn bộ các bảng).
    // Làm ngay trong lượt theo dõi (không chờ requestAnimationFrame): lúc chuyển trang SPA trình duyệt ngừng vẽ, chờ khung hình thì thẻ trang mới hiện ra thiếu nhãn rồi mới "nhảy"
    const TB = '.table-wrap table';
    new MutationObserver(ms => {
      if (!this.mq.matches) return;
      const dirty = new Set();
      for (const m of ms) {
        const el = m.target.nodeType === 1 ? m.target : m.target.parentElement, t = el && el.closest(TB);
        if (t) { dirty.add(t); continue; }
        m.addedNodes.forEach(n => { if (n.nodeType !== 1) return; if (n.matches(TB)) dirty.add(n); else n.querySelectorAll(TB).forEach(x => dirty.add(x)); });
      }
      dirty.forEach(t => { if (t.isConnected) label(t); });
    }).observe(document.querySelector('main') || document.body, { childList: true, subtree: true });
  },

  /** Nút tròn dấu cộng trôi nổi góc dưới phải (kiểu NinhbinhWork): bấm → bung "Thêm nhiệm vụ" (trên) và "Nhắn tin cho…" (dưới), dấu cộng xoay thành X;
   *  chạm ra ngoài / chọn mục / Esc → thu lại. can: được thêm nhiệm vụ trên web (null = trang Nhiệm vụ: xét nút #taskAdd lúc bấm). Không có ở trang Tin nhắn */
  fab(can) {
    if (document.querySelector('.m-fab-wrap') || this.page === 'messages.html') return;
    const wrap = document.createElement('div'); wrap.className = 'm-fab-wrap m-only d-fab';   // d-fab: máy tính cũng hiện (Lần 208)
    wrap.innerHTML = `<div class="m-fab-scrim"></div><div class="m-fab-menu">
        <a class="m-fab-act task" href="tasks.html?add=1"><i class="fa-solid fa-clipboard-check"></i><span>Thêm nhiệm vụ</span></a>
        <a class="m-fab-act todo" href="reminders.html?add=1"><i class="fa-solid fa-bell"></i><span>Thêm nhắc việc</span></a>
        <a class="m-fab-act msg" href="messages.html?new=1"><i class="fa-solid fa-pen-to-square"></i><span>Nhắn tin cho…</span></a></div>
      <button type="button" class="m-fab" aria-label="Thêm" aria-expanded="false"><i class="fa-solid fa-plus"></i></button>`;
    document.body.append(wrap);
    const btn = wrap.querySelector('.m-fab'), task = wrap.querySelector('.task'), todo = wrap.querySelector('.todo');
    const set = on => { wrap.classList.toggle('open', on); btn.setAttribute('aria-expanded', on); };
    btn.addEventListener('click', () => {
      const add = document.getElementById('taskAdd');
      todo.hidden = !!(window.__user && window.__user.features && window.__user.features.todo === false);   // tổ chức tắt Nhắc việc: ẩn lựa chọn
      task.hidden = !(can === null ? (add ? !add.hidden : !!window.__canCreate) : can);
      set(!wrap.classList.contains('open'));
    });
    wrap.querySelector('.m-fab-scrim').addEventListener('click', () => set(false));
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape') set(false); });
    todo.addEventListener('click', ev => {   // đang ở trang Nhắc việc: mở hộp thêm ngay, không tải lại trang
      const add = document.getElementById('rmAdd');
      if (add) { ev.preventDefault(); set(false); add.click(); }
    });
    task.addEventListener('click', ev => {   // đang ở trang Nhiệm vụ: mở form ngay, không tải lại trang
      const add = document.getElementById('taskAdd');
      if (add) { ev.preventDefault(); set(false); add.click(); }
    });
  },

  /** Kéo xuống ở đầu trang = tải lại trang — CHỈ app đã cài (PWA): Safari / Chrome trên điện thoại đã có sẵn, app cài trên iPhone thì không.
   *  Không chặn cuộn (passive); app đã tắt nảy (CSS html.m-app overscroll-behavior) → trang đứng yên, chỉ vòng tròn dưới thanh trên trượt xuống theo tay. Bỏ qua khi đang mở hộp thoại / bảng "Thêm",
   *  trang Tin nhắn (khung cuộn riêng) và khi ngón tay đặt trong vùng tự cuộn chưa về đầu (danh sách, bảng cuộn) */
  PULL: 80,                                                          // kéo quá bao nhiêu px thì tải lại
  pull() {
    if (!this.app || document.body.dataset.page === 'messages') return;
    const ring = document.createElement('div'); ring.className = 'm-ptr m-only'; ring.innerHTML = '<i class="fa-solid fa-arrow-down"></i>';
    document.body.append(ring);
    const scrolled = el => { for (; el && el !== document.body; el = el.parentElement) if (el.scrollTop > 0) return true; return false; };
    let y0 = null, dy = 0;
    const reset = () => { y0 = null; dy = 0; ring.style.transform = ''; ring.style.opacity = ''; ring.classList.remove('ready'); };
    document.addEventListener('touchstart', ev => {
      y0 = null;
      if (!this.mq.matches || ev.touches.length !== 1 || window.scrollY > 0 || document.querySelector('dialog[open], .m-sheet-wrap') || scrolled(ev.target)) return;
      y0 = ev.touches[0].clientY;
    }, { passive: true });
    document.addEventListener('touchmove', ev => {
      if (y0 === null || ring.classList.contains('busy')) return;
      dy = ev.touches[0].clientY - y0;
      if (dy <= 0) { ring.style.opacity = ''; return; }
      const k = Math.min(dy / this.PULL, 1);
      ring.style.opacity = k; ring.style.transform = `translate(-50%, ${Math.min(dy, this.PULL) * .6}px) rotate(${k * 180}deg)`;
      ring.classList.toggle('ready', dy >= this.PULL);
    }, { passive: true });
    const end = () => {
      if (y0 === null || ring.classList.contains('busy')) return;
      if (dy < this.PULL) return reset();
      ring.classList.add('busy'); ring.style.transform = `translate(-50%, ${this.PULL * .6}px)`;
      ring.innerHTML = '<i class="fa-solid fa-rotate fa-spin"></i>';
      location.reload();
    };
    document.addEventListener('touchend', end); document.addEventListener('touchcancel', reset);
  }
};
if (Mobile.app) document.documentElement.classList.add('m-app');   // gắn ngay, trước khi vẽ trang
document.addEventListener('DOMContentLoaded', () => Mobile.init());

/** Tờ bộ lọc trên điện thoại (Lần 115): thanh công cụ có từ 3 ô chọn trở lên (Nhiệm vụ, Gói thầu, Quản trị…) → trên điện thoại các ô chọn được ẩn, thay bằng một nút lọc có số đếm
 *  + các thẻ "bộ lọc đang bật" (bấm × để bỏ). Bấm nút lọc → tờ từ dưới lên, mỗi ô chọn thành một nhóm nút chọn; "Áp dụng" gán lại giá trị cho chính các ô chọn đó rồi phát sự kiện change,
 *  nên mọi mã lọc có sẵn của từng trang chạy nguyên như cũ (không đổi dữ liệu / API). Máy tính: không thay đổi gì (CSS ẩn nút lọc). */
(() => {
  const label = s => (s.getAttribute('aria-label') || s.title || (s.options[0] ? s.options[0].text.replace(/^Tất cả\s+/i, '') : '')).replace(/^Lọc\s+(theo\s+)?/i, '').replace(/^./, c => c.toUpperCase());
  const usable = c => [...c.querySelectorAll('select')].filter(s => !s.hidden && !s.closest('[hidden]') && s.style.display !== 'none' && !s.disabled);
  const active = c => usable(c).filter(s => s.selectedIndex > 0);
  const setup = c => {
    if (c.dataset.flt) return; c.dataset.flt = '1'; c.classList.add('flt-on');
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'flt-btn'; btn.setAttribute('aria-label', 'Mở bộ lọc'); btn.dataset.n = '0'; btn.innerHTML = '<i class="fa-solid fa-filter" aria-hidden="true"></i>';
    const chips = document.createElement('div'); chips.className = 'flt-act';
    const sb = c.querySelector('input:not([type="checkbox"])'); sb ? sb.after(btn) : c.prepend(btn); c.after(chips);
    c.querySelectorAll('select').forEach(x => x.classList.add('flt-hid'));
    const refresh = () => {
      const on = active(c); btn.dataset.n = on.length;
      chips.innerHTML = on.map((x, i) => `<button type="button" class="flt-chip" data-i="${i}" aria-label="Bỏ lọc ${Utils.esc(x.options[x.selectedIndex].text)}">${Utils.esc(x.options[x.selectedIndex].text)}<i aria-hidden="true">×</i></button>`).join('');
      chips.hidden = !on.length;
    };
    chips.addEventListener('click', ev => { const b = ev.target.closest('.flt-chip'); if (!b) return; const x = active(c)[+b.dataset.i]; if (x) { x.selectedIndex = 0; x.dispatchEvent(new Event('change', { bubbles: true })); } });
    c.addEventListener('change', refresh); setTimeout(refresh, 900); setTimeout(refresh, 3000);
    c.querySelectorAll('select').forEach(x => new MutationObserver(refresh).observe(x, { childList: true }));
    btn.addEventListener('click', () => {
      const sels = usable(c), draft = sels.map(x => x.selectedIndex), d = document.createElement('dialog'); d.className = 'flt-sheet';
      const body = () => sels.map((x, g) => `<div class="flt-grp"><span>${Utils.esc(label(x))}</span><div class="flt-opts">${[...x.options].map((o, k) => `<button type="button" class="flt-opt" data-g="${g}" data-k="${k}" aria-pressed="${draft[g] === k}">${Utils.esc(o.text)}</button>`).join('')}</div></div>`).join('');
      d.innerHTML = `<div class="flt-grip"></div><div class="flt-h"><b>Bộ lọc</b><button type="button" class="flt-x" data-x>Xong</button></div><div class="flt-b">${body()}</div><div class="flt-f"><button type="button" class="btn ghost" data-clr>Xóa lọc</button><button type="button" class="btn" data-ok>Áp dụng</button></div>`;
      document.body.append(d);
      const redraw = () => { const b = d.querySelector('.flt-b'), st = b.scrollTop; b.innerHTML = body(); b.scrollTop = st; };
      d.addEventListener('click', ev => {
        if (ev.target === d || ev.target.closest('[data-x]')) return d.close();
        const o = ev.target.closest('.flt-opt'); if (o) { draft[+o.dataset.g] = +o.dataset.k; redraw(); return; }
        if (ev.target.closest('[data-clr]')) { draft.fill(0); redraw(); return; }
        if (ev.target.closest('[data-ok]')) { sels.forEach((x, g) => { if (x.selectedIndex !== draft[g]) { x.selectedIndex = draft[g]; x.dispatchEvent(new Event('change', { bubbles: true })); } }); refresh(); d.close(); }
      });
      d.addEventListener('close', () => d.remove()); d.showModal(); d.querySelector('[data-ok]').focus();
    });
    refresh();
  };
  const start = () => document.querySelectorAll('main .toolbar, main .filters, main .scope-bar').forEach(c => { if (c.querySelectorAll('select').length >= 3) setup(c); });
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', start) : start();
})();
