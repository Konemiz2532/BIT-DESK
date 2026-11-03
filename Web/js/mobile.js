// js/mobile.js — giao diện điện thoại (≤ 860px) kiểu app: thanh 5 mục dưới đáy theo quyền, bảng "Thêm" trượt từ dưới lên,
// tên trang trên thanh trên cùng, bảng → thẻ (gắn nhãn cột cho từng ô). Máy tính: không vẽ gì (CSS ẩn .m-only), menu trái giữ nguyên.
const Mobile = {
  mq: matchMedia('(max-width: 860px)'),
  page: (location.pathname.split('/').pop() || 'index.html').toLowerCase(),
  /** Mục cố định của thanh dưới; mục thứ 4: Chứng thư nếu tài khoản thấy trang CTS, không thì Lịch họp */
  fixed() {
    const cts = this.visible('certs.html');
    return ['index.html', 'tasks.html', 'proposals.html', cts ? 'certs.html' : 'meetings.html'];
  },
  LABEL: { 'index.html': 'Tổng quan', 'tasks.html': 'Nhiệm vụ', 'proposals.html': 'Phiếu', 'meetings.html': 'Lịch họp', 'certs.html': 'Chứng thư',
    'soon.html': 'Tới hạn', 'ca.html': 'Thống kê CTS', 'minutes.html': 'Biên bản', 'packages.html': 'Gói thầu', 'fields.html': 'Danh mục nhiệm vụ',
    'units.html': 'Đơn vị CTS', 'admin.html': 'Quản trị', 'messages.html': 'Tin nhắn', 'profile.html': 'Tài khoản' },
  /** Mục menu trái (đã ẩn / hiện theo quyền bằng CSS data-duty) */
  link(href) { return document.querySelector(`.app-sidebar nav a[href="${href}"]`); },
  visible(href) { const a = this.link(href); return !!a && this.dutyOk(a); },
  /** Trên điện thoại menu trái bị ẩn cả khối → tự xét data-duty giống layout.css (cts: admin luôn thấy; pkg: theo lớp duty-pkg do account.js gắn) */
  dutyOk(a) {
    const d = a.dataset.duty, b = document.body;
    return !d || b.classList.contains('duty-' + d) || (d === 'cts' && b.dataset.role === 'admin');
  },
  iconOf(a) { const i = a && a.querySelector('i:not(.ext)'); return i ? i.className : 'fa-solid fa-circle'; },

  init() {
    if (!document.querySelector('.app-sidebar')) return;
    document.body.classList.add('has-m');
    this.title(); this.tabbar(); this.cards(); this.backdrop();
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
    const fixed = this.fixed(), more = this.moreItems(fixed), inMore = more.some(x => x.href === this.page);
    const item = (href, label, icon, on) => `<a href="${href}" class="m-tab${on ? ' on' : ''}"${on ? ' aria-current="page"' : ''}><i class="${icon}"></i><span>${label}</span></a>`;
    bar.innerHTML = fixed.map(h => item(h, this.LABEL[h], this.iconOf(this.link(h)), h === this.page)).join('')
      + `<button type="button" class="m-tab${inMore ? ' on' : ''}" data-more><i class="fa-solid fa-bars"></i><span>Thêm</span></button>`;
    bar.querySelector('[data-more]').onclick = () => this.sheet(more);
  },
  /** Mục cho bảng "Thêm": các trang còn lại tài khoản được xem + Tin nhắn, Tài khoản, Quản trị (admin), Import / SIMPKI (CTS) */
  moreItems(fixed) {
    const out = [];
    document.querySelectorAll('.app-sidebar nav a[href]').forEach(a => {
      const href = a.getAttribute('href');
      if (fixed.includes(href) || !this.dutyOk(a)) return;
      out.push({ href, label: this.LABEL[href] || a.textContent.trim(), icon: this.iconOf(a), ext: a.target === '_blank' });
    });
    out.push({ href: 'messages.html', label: 'Tin nhắn', icon: 'fa-solid fa-comment' }, { href: 'profile.html', label: 'Tài khoản', icon: 'fa-solid fa-circle-user' });
    if (document.body.dataset.role === 'admin' && !out.some(x => x.href === 'admin.html')) out.push({ href: 'admin.html', label: 'Quản trị', icon: 'fa-solid fa-screwdriver-wrench' });
    const imp = document.getElementById('btnImport'), sim = document.querySelector('a.sidebar-cta[href*="forms"]');
    if (imp && this.dutyOk(imp) && !document.body.className.includes('ro-cts')) out.push({ action: 'import', label: 'Import chứng thư', icon: 'fa-solid fa-file-import' });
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
    document.body.append(wrap);
    requestAnimationFrame(() => wrap.classList.add('open'));
    const close = () => { wrap.classList.remove('open'); setTimeout(() => wrap.remove(), 220); document.removeEventListener('keydown', esc); };
    const esc = ev => { if (ev.key === 'Escape') close(); };
    document.addEventListener('keydown', esc);
    wrap.addEventListener('click', ev => {
      if (ev.target === wrap) return close();
      const b = ev.target.closest('button.m-cell');
      if (b && items[+b.dataset.i].action === 'import') { close(); document.getElementById('btnImport').click(); }
    });
    // Vuốt xuống để đóng
    const sh = wrap.querySelector('.m-sheet'); let y0 = null;
    sh.addEventListener('touchstart', ev => { y0 = ev.touches[0].clientY; }, { passive: true });
    sh.addEventListener('touchmove', ev => { if (y0 != null && ev.touches[0].clientY - y0 > 60) { y0 = null; close(); } }, { passive: true });
  },

  /** Chạm ra ngoài hộp thoại (vùng nền tối) = đóng, như bấm X — CHỈ điện thoại (máy tính dễ bấm trượt mất dữ liệu đang nhập).
   *  Phải chạm xuống VÀ nhấc tay đều ngoài hộp (kéo bôi chữ trong hộp rồi thả ra ngoài không đóng). Có nút X (.dialog-x) thì bấm nút đó
   *  để chạy đúng đường đóng của hộp; không thì dialog.close() (các hộp đều xử lý kết quả "hủy" ở sự kiện close) */
  backdrop() {
    const outside = (d, ev) => { const r = d.getBoundingClientRect(); return ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom; };
    let downOn = null;
    document.addEventListener('pointerdown', ev => {
      downOn = this.mq.matches && ev.target.matches && ev.target.matches('dialog[open]') && outside(ev.target, ev) ? ev.target : null;
    }, true);
    document.addEventListener('click', ev => {
      const d = downOn; downOn = null;
      if (!d || ev.target !== d || !this.mq.matches || !outside(d, ev)) return;
      const x = d.querySelector('.dialog-x');
      if (x && x.closest('dialog') === d) x.click(); else d.close();
    }, true);
  },

  /** Bảng → thẻ: gắn data-label (tên cột) cho từng ô để CSS điện thoại hiện "Tên cột: giá trị". Theo dõi bảng vẽ lại (MutationObserver) */
  cards() {
    // Ô tiêu đề thẻ (m-head): cột đầu tiên đang hiện, bỏ cột STT / ô chọn; ô thao tác (m-acts): cột "Thao tác" hoặc chỉ chứa nút
    const SKIP = /^(STT|TT|#|)$/;
    const label = table => {
      const heads = [...table.querySelectorAll('thead th')].map(th => th.textContent.trim());
      if (!heads.length) return;
      let headCol = -1;
      table.querySelectorAll('tbody tr').forEach(tr => {
        if (tr.children.length < 2) return;                                         // dòng gộp (trống, tiêu đề nhóm)
        if (headCol < 0 && this.mq.matches)
          headCol = [...tr.children].findIndex((td, i) => !SKIP.test(heads[i] || '') && getComputedStyle(td).display !== 'none' && !td.querySelector('input[type="checkbox"]'));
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
    all(); this.mq.addEventListener('change', all);
    let pend = false;
    new MutationObserver(() => { if (pend || !this.mq.matches) return; pend = true; requestAnimationFrame(() => { pend = false; all(); }); })
      .observe(document.querySelector('main') || document.body, { childList: true, subtree: true });
  }
};
document.addEventListener('DOMContentLoaded', () => Mobile.init());
