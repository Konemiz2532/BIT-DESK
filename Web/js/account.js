// js/account.js — ô tài khoản trên thanh trên cùng (avatar + tên, menu theo quyền) và hộp nhập admin_key (KeyGate) dùng chung mọi trang
// Thứ tự = thứ tự trong ô chọn quyền. root = quản trị hệ thống (một, toàn quyền); admin = quản trị viên phòng / đơn vị (cán bộ kiêm quản trị, chỉ trong phòng mình — Lần 80);
// unit_lead = lãnh đạo tổ chức; dept_lead = lãnh đạo phòng thuộc Tổ chức / Chi cục / Trung tâm; sub_lead = lãnh đạo phòng của đơn vị trực thuộc
// Tên quyền KHÔNG gắn cấp / loại tổ chức (Lần 267, bước 4): quyền chỉ là Quản trị viên / Lãnh đạo / Nhân viên; tên cụ thể (Giám đốc, Trưởng phòng…) là CHỨC VỤ của người đó
const ROLE_NAMES = { root: 'Quản trị hệ thống', admin: 'Quản trị viên', lead: 'Lãnh đạo', staff: 'Nhân viên', prov_lead: 'Lãnh đạo cấp 1', unit_lead: 'Lãnh đạo tổ chức', dept_lead: 'Lãnh đạo', sub_lead: 'Lãnh đạo', specialist: 'Nhân viên' };
/** Có trang Quản trị + đăng nhập 2 lớp: root hoặc quản trị viên phòng */
const isAdminRole = r => r === 'root' || r === 'admin';
const Fmt = {
  time: t => t ? new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—',
  /** "Chrome trên Windows" từ chuỗi User-Agent */
  ua(s) {
    s = String(s || ''); if (!s) return 'Không rõ';
    const b = /Edg\//.test(s) ? 'Edge' : /OPR\//.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'Trình duyệt khác';
    const o = /Windows/.test(s) ? 'Windows' : /Android/.test(s) ? 'Android' : /iPhone|iPad/.test(s) ? 'iOS' : /Mac OS/.test(s) ? 'macOS' : /Linux/.test(s) ? 'Linux' : '';
    return b + (o ? ' trên ' + o : '');
  }
};

/** Nhóm mục trên thanh bên (chỉ admin và lãnh đạo, xem Account.navGroups). Lần 412: bỏ nhóm "Đấu thầu" (chỉ có 1 mục) — Gói thầu hiện thẳng ngoài thanh bên */
const NAV_GROUPS = [
  { key: 'cat', label: 'Danh mục', icon: 'fa-folder-tree', pages: ['fields.html', 'units.html'] }   // nằm dưới tiêu đề "Danh mục" như cũ
];

const Account = {
  user: null,
  /** Quản trị viên phiên hạn chế (đăng nhập bằng mã OTP, chưa phải token). Chỉ để ẩn nút — server tự chặn (tier.js) */
  limited: u => !!u && u.role === 'root' && !!u.tier && u.tier !== 'token', // chỉ root; quản trị viên phòng / đơn vị chỉ có mã OTP nên phiên OTP là phiên đầy đủ
  /** Nhãn hạng phiên: token = toàn quyền, otp = hạn chế (đọc từ hạng server lưu, không đoán theo thiết bị) */
  tierBadge(t) {
    const b = document.createElement('span');
    b.className = 'badge ' + (t === 'token' ? 's-ok' : 's-warn') + ' tier-badge';
    b.innerHTML = t === 'token' ? '<i class="fa-solid fa-key"></i> Token · Toàn quyền' : '<i class="fa-solid fa-mobile-screen"></i> OTP · Hạn chế';
    return b;
  },
  /** Avatar: ảnh đã tải lên, không có thì chữ cái đầu của họ tên trên nền màu cố định theo tên đăng nhập */
  avatar(u, size = 32) {
    const box = document.createElement('span');
    box.className = 'avatar'; box.style.width = box.style.height = size + 'px'; box.style.fontSize = Math.round(size * .42) + 'px';
    if (u && u.avatar) { const img = document.createElement('img'); img.src = u.avatar; img.alt = ''; box.append(img); return box; }
    const name = String((u && (u.fullName || u.username)) || '?').trim(), words = name.split(/\s+/);
    box.textContent = (words.length > 1 ? words[0][0] + words[words.length - 1][0] : name.slice(0, 2)).toUpperCase();
    let h = 0; for (const c of String(u && u.username || name)) h = (h * 31 + c.charCodeAt(0)) % 360;
    box.style.background = `hsl(${h} 55% 36%)`;   // Lần 116: tối hơn chút (45% → 36%) để chữ trắng đạt tương phản ≥ 4,5:1
    return box;
  },

  /** Thanh bên: tên viết tắt phòng của tài khoản (không có thì tên phòng, chưa thuộc phòng thì tên Tổ chức). Nhớ lần trước để không nháy chữ khi tải trang */
  brand(u) {
    const t = u ? (u.departmentShort || (u.departmentName ? u.departmentName.toUpperCase() : CONFIG.ORG_SHORT)) : (() => { try { return localStorage.getItem('brand'); } catch { return null; } })();
    document.querySelectorAll('.brand-logo').forEach(i => { if (!i.dataset.def) i.dataset.def = i.getAttribute('src'); const want = u && u.orgLogo ? '/api/org/logo?v=' + u.orgLogo : i.dataset.def; if (i.getAttribute('src') !== want) i.src = want; });   // Lần 146: logo riêng của tổ chức (không có thì logo mặc định)
    if (u && u.orgName) document.querySelectorAll('.brand-dept + span').forEach(el => { el.textContent = u.orgName; }); // Lần 136: tên tổ chức lấy từ cây tổ chức (dòng dưới), không còn gắn cứng ở 16 trang HTML
    if (!t) return this.fitBrand(); // lần đầu (chưa nhớ tên): vẫn thu nhỏ chữ mặc định trong HTML cho vừa một dòng
    document.querySelectorAll('.brand-dept').forEach(el => { el.textContent = t; el.title = u && u.departmentName || ''; });
    this.fitBrand();
    if (u) try { localStorage.setItem('brand', t); } catch { /* bỏ qua */ }
    if (!this.fitBound && window.ResizeObserver) { // chỗ trống đổi (máy tính ↔ điện thoại, thanh bên hiện thanh cuộn...) → tính lại cỡ chữ
      this.fitBound = true; const ro = new ResizeObserver(() => this.fitBrand()); document.querySelectorAll('.brand-dept').forEach(el => ro.observe(el));
    }
  },
  /** Tên dài: thu nhỏ cỡ chữ cho vừa thanh bên (không cắt chữ); nhỏ tới 10px vẫn không vừa (tên phòng đầy đủ, chưa có tên viết tắt) thì cho xuống dòng */
  fitBrand() {
    document.querySelectorAll('.brand-dept').forEach(el => {
      el.style.fontSize = el.style.whiteSpace = el.style.lineHeight = '';
      const over = () => el.scrollWidth > el.clientWidth;
      for (let fs = parseFloat(getComputedStyle(el).fontSize); over() && fs > 10; fs -= 0.5) el.style.fontSize = fs - 0.5 + 'px';
      if (over()) { el.style.whiteSpace = 'normal'; el.style.fontSize = '11px'; el.style.lineHeight = '1.2'; }
    });
  },
  /** Thanh bên của admin và lãnh đạo (nhiều mục): gom các mục cùng chức năng thành nhóm, bấm tiêu đề nhóm để mở / thu.
   *  Nhóm đang chứa trang mở thì luôn mở; còn lại nhớ trạng thái lần trước. Người khác giữ thanh bên như cũ */
  navGroups(u) {
    const nav = document.querySelector('.app-sidebar nav'); if (!nav) return;
    const want = isAdminRole(u.role) || Role.isLead(u);
    for (const g of NAV_GROUPS) {
      let box = nav.querySelector(`.nav-group[data-group="${g.key}"]`);
      if (!want) { if (box) { box.replaceWith(...box.querySelector('.nav-sub').children); } continue; }
      if (box) continue;
      const links = g.pages.map(h => nav.querySelector(`a[href="${h}"]`)).filter(Boolean);
      if (!links.length) continue;
      const store = 'nav:' + g.key, active = links.some(a => a.classList.contains('active'));
      let open = active; try { open = open || localStorage.getItem(store) === '1'; } catch { /* bỏ qua */ }
      box = document.createElement('div'); box.className = 'nav-group' + (active ? ' has-active' : ''); box.dataset.group = g.key;
      if (g.duty) box.dataset.duty = g.duty;
      const btn = document.createElement('button'), sub = document.createElement('div');
      btn.type = 'button'; btn.className = 'nav-group-btn'; btn.setAttribute('aria-expanded', open);
      btn.innerHTML = `<i class="fa-solid ${g.icon}"></i> <span></span><i class="fa-regular nav-tog ${open ? 'fa-square-minus' : 'fa-square-plus'}"></i>`;
      btn.querySelector('span').textContent = g.label;
      sub.className = 'nav-sub'; sub.hidden = !open;
      const setOpen = (sb, bt, key, on) => { // mở / đóng một nhóm + nhớ trạng thái
        sb.hidden = !on; bt.setAttribute('aria-expanded', on);
        bt.querySelector('.nav-tog').className = `fa-regular nav-tog ${on ? 'fa-square-minus' : 'fa-square-plus'}`;
        try { localStorage.setItem('nav:' + key, on ? '1' : '0'); } catch { /* bỏ qua */ }
      };
      btn.addEventListener('click', () => {
        const on = sub.hidden; setOpen(sub, btn, g.key, on);
        if (on) nav.querySelectorAll('.nav-group').forEach(o => { if (o !== box) setOpen(o.querySelector('.nav-sub'), o.querySelector('.nav-group-btn'), o.dataset.group, false); }); // Lần 118: mở nhóm này thì tự đóng các nhóm khác
      });
      links[0].before(box); box.append(btn, sub); links.forEach(a => sub.append(a));
    }
  },
  /** Lấy lại tài khoản từ server rồi vẽ lại (sau khi admin đổi phòng / tên viết tắt) */
  async refresh() { try { this.set(await this.api.me()); } catch { /* bỏ qua */ } },

  init(api) {
    this.api = api; this.brand();
    const $ = id => document.getElementById(id), btn = $('btnAccount'), menu = $('accountMenu');
    btn.addEventListener('click', ev => {
      ev.stopPropagation(); menu.hidden = !menu.hidden;
      ['noticeMenu', 'chatMenu'].forEach(id => { const m = $(id); if (m) m.hidden = true; }); window.Switcher && Switcher.close(); // chỉ mở một bảng xổ xuống
    });
    document.addEventListener('click', ev => { if (!menu.contains(ev.target)) menu.hidden = true; });
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape') menu.hidden = true; });
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
    if (CONFIG.DEMO) { document.body.dataset.role = 'root'; document.body.classList.add('is-admin', 'is-root'); menu.replaceChildren(el('div', '', 'Chế độ dữ liệu mẫu'), el('div', 'muted', 'Mở qua máy chủ (node server.js) để đăng nhập.')); return; }
    // Gọi cùng lúc với auth/me (không đợi biết tài khoản): số tin chưa đọc, quyền thêm nhiệm vụ (nút trên thanh trên cùng; trang Nhiệm vụ tự hỏi riêng)
    Inbox.start();
    if (!document.getElementById('taskAdd')) this.taskMeta = api.req('GET', '/api/tasks/meta').catch(() => null);
    this.ready = api.me(); // trang riêng (Thông tin tài khoản...) dùng chung kết quả, không gọi auth/me lần nữa
    this.ready.then(u => {
      this.set(u); KeyGate.sync(u.unlockMs || 0);
      const page = location.pathname.split('/').pop() || 'index.html';
      const item = (icon, text, href, onClick) => {
        const a = el(href ? 'a' : 'button', 'acc-item'); if (href) a.href = href; else a.type = 'button';
        a.innerHTML = `<i class="fa-solid ${icon}"></i> `; a.append(text);
        if (onClick) a.addEventListener('click', onClick);
        return a;
      };
      const head = el('div', 'acc-head'), info = el('div', 'acc-info');
      info.append(el('div', 'acc-name', u.fullName), el('div', 'muted', u.username + ' • ' + Role.title(u)));
      if (u.role === 'root') info.append(Account.tierBadge(u.tier)); // hạng phiên quản trị viên (xác thực 2 lớp)
      head.append(this.avatar(u, 40), info);
      menu.replaceChildren(head, el('hr', 'acc-sep'),
        item('fa-id-card', 'Trang cá nhân', 'profile.html'),
        ...(isAdminRole(u.role) ? [item('fa-screwdriver-wrench', 'Quản trị', 'admin.html')] : []),
        item('fa-gear', 'Cài đặt', 'settings.html', ev => { if (!document.querySelector('.app-sidebar') && window.SettingsEmbed) { ev.preventDefault(); location.hash = '#account'; } }), // Lần 342: ngoài khung QLCV (QLTS / QLHTTT / QLCT) mở màn hình Cài đặt ngay trong khung đó (#account), không nhảy sang QLCV; bảo mật (đổi mật khẩu, 2 lớp, phiên đăng nhập) + thông báo + cá nhân hóa — Lần 83, 92
        el('hr', 'acc-sep'),
        item('fa-right-from-bracket', 'Đăng xuất', null, () => api.logout()));
      menu.lastChild.classList.add('danger');
      // Lần 140: root chọn SỞ ĐANG XEM (nhiều tổ chức) — dữ liệu mọi trang theo tổ chức này; "Tất cả các tổ chức" xem gộp. Đổi xong tải lại trang
      if (u.role === 'root' || Role.isProv(u)) api.req('GET', '/api/org/list').then(r => {   // Lần 159: lãnh đạo cấp 1 chọn tổ chức trong nhánh của mình (không có "tất cả")
        if (!r.orgs || r.orgs.length < 2) return;
        const wrap = el('label', 'acc-org'); wrap.append(el('span', '', 'Đang xem tổ chức'));
        const sel = document.createElement('select'); sel.setAttribute('aria-label', 'Tổ chức đang xem');
        sel.innerHTML = r.orgs.map(o => `<option value="${o.id}"${o.id === r.active ? ' selected' : ''}>${Utils.esc(o.name)}</option>`).join('') + (r.noAll ? '' : `<option value="0"${r.active === 0 ? ' selected' : ''}>— Tất cả các tổ chức —</option>`);
        sel.addEventListener('change', async () => { try { await api.req('POST', '/api/org/active', { orgId: +sel.value }); location.reload(); } catch (e) { alert(e.message); } });
        wrap.append(sel); menu.insertBefore(wrap, menu.children[2] || null); // sau khối thông tin + đường kẻ
      }).catch(() => { });
      // Thanh bên: thêm mục Quản trị cho quản trị viên phòng. Lần 418: root KHÔNG thêm — nút to ở chân thanh bên (js/feedback.js) đã là "Quản trị" của root, tránh 2 nút trùng
      const nav = document.querySelector('.app-sidebar nav');
      if (isAdminRole(u.role) && u.role !== 'root' && nav && !nav.querySelector('a[href="admin.html"]')) {
        const a = el('a', 'sidebar-link' + (page === 'admin.html' ? ' active' : '')); a.href = 'admin.html';
        a.innerHTML = '<i class="fa-solid fa-screwdriver-wrench"></i> '; a.append('Quản trị');
        nav.append(el('div', 'sidebar-sep', 'Hệ thống'), a);
      }
      SessionGuard.start(api, u.session);
      if (typeof MiniChat !== 'undefined' && !Role.isProv(u)) MiniChat.start(u);   // lãnh đạo cấp 1 không dùng Tin nhắn
      window.dispatchEvent(new CustomEvent('account-ready', { detail: u }));
    });
  },

  /** Thanh trên cùng của người không phải admin: thay ngày cập nhật + nút làm mới (ẩn bằng CSS) bằng nút "Thêm nhiệm vụ" —
   *  chỉ khi được thêm nhiệm vụ trên web (phòng dùng Google Sheet không có). Bấm: sang trang Nhiệm vụ và mở form thêm.
   *  Điện thoại (thanh trên không có chỗ): nút tròn dấu cộng trôi nổi (mobile.js Mobile.fab) — bấm bung "Thêm nhiệm vụ" / "Nhắn tin cho…" */
  addTaskButton(u) {
    const host = document.querySelector('.app-header .header-left');
    if (!host || CONFIG.DEMO || this.addTaskAsked) return;
    this.addTaskAsked = true;
    const fab = can => { if (typeof Mobile !== 'undefined') Mobile.fab(can); };
    if (Role.isProv(u)) return fab(false);   // Lần 159: lãnh đạo cấp 1 chỉ xem
    if (document.getElementById('taskAdd')) return fab(null);   // trang Nhiệm vụ: có nút Thêm riêng, quyền thêm xét lúc bấm nút cộng (nút Thêm đang hiện hay ẩn)
    (this.taskMeta || this.api.req('GET', '/api/tasks/meta')).then(m => {
      const can = !!(m && m.canCreate);
      // Lần 208: nút "Thêm nhiệm vụ" ở thanh trên bỏ — thay bằng nút tròn dấu cộng góc dưới (cả máy tính, như điện thoại)
      fab(can);
    }).catch(() => { this.addTaskAsked = false; fab(false); });
  },

  /** Lần 159: lãnh đạo cấp 1 CHỈ XEM nhiệm vụ / họp / đấu thầu → ẩn các mục menu khác (máy chủ chặn thật: PROV_READONLY) và đưa về Tổng quan nếu mở trang khác */
  PROV_PAGES: ['index.html', 'tasks.html', 'soon.html', 'calendar.html', 'packages.html', 'profile.html', 'settings.html', 'change-password.html', 'login.html'],
  applyProv(u) {
    const prov = !!u && Role.isProv(u); document.body.classList.toggle('is-prov', prov);
    if (!prov) return;
    document.querySelectorAll('.app-sidebar a[href]').forEach(a => { const h = a.getAttribute('href'); if (/^[\w-]+\.html$/.test(h) && !this.PROV_PAGES.includes(h)) { a.dataset.off = '1'; a.style.display = 'none'; } });
    document.querySelectorAll('.sidebar-cta').forEach(b => { b.style.display = 'none'; });
    const here = location.pathname.split('/').pop();
    if (/\.html$/.test(here) && !this.PROV_PAGES.includes(here) && !/chitieu|fin/i.test(here)) location.replace('index.html');
  },

  /** Lần 155: chức năng root tắt cho tổ chức của người dùng → ẩn mục menu (data-off, mobile.js đọc) và đưa về Tổng quan nếu đang mở trang đó. Máy chủ vẫn chặn API thật (403) */
  FEATURE_PAGES: { proposals: ['proposals.html'], todo: ['reminders.html'], hr: ['leaves.html'], pkg: ['packages.html'], cts: ['ca.html', 'certs.html', 'minutes.html', 'units.html'], qlts: ['taisan.html'] },
  applyFeatures(u) {
    const f = u && u.features; if (!f) return;   // root: null = không hạn chế
    const here = location.pathname.split('/').pop();
    for (const [k, pages] of Object.entries(this.FEATURE_PAGES)) {
      if (f[k] !== false) continue;
      pages.forEach(pg => document.querySelectorAll(`a[href="${pg}"]`).forEach(a => { a.dataset.off = '1'; a.style.display = 'none'; }));
      if (pages.includes(here)) { location.replace('index.html'); return; }
    }
  },

  /** Lần 368 (QLNS 1c): số đơn đang chờ MÌNH duyệt hiện trên mục "Đơn từ" của thanh bên; làm mới mỗi phút và khi trang Đơn từ vừa xử lý xong (sự kiện hr-todo); 403 (chưa bật QLNS) thì thôi hỏi */
  hrBadge(u) {
    const a = document.querySelector('.app-sidebar a[href="leaves.html"]'); if (!a || this._hrBadge || (u.features && u.features.hr === false) || u.role === 'root') return;
    const b = this._hrBadge = document.createElement('span'); b.className = 'nav-count'; b.hidden = true; b.setAttribute('aria-label', 'Đơn chờ bạn duyệt'); a.append(b);
    let timer = 0; const poll = () => fetch('/api/hr/requests/meta', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Requested-With': 'qlcv' } }).then(r => { if (!r.ok) { clearInterval(timer); return null; } return r.json(); }).then(m => { if (m) { b.textContent = m.todo > 99 ? '99+' : m.todo; b.hidden = !m.todo; } }).catch(() => { });
    poll(); timer = setInterval(() => { if (!document.hidden) poll(); }, 60000); window.addEventListener('hr-todo', poll);
  },

  /** Cập nhật ô tài khoản trên thanh trên cùng (gọi lại sau khi đổi tên / avatar) */
  /** Lần 196: QLTS bật → gỡ các mục chứng thư cũ (đã chuyển sang Quản lý tài sản); mục "Quản lý tài sản" chỉ hiện với người có quyền (root, quản trị viên, người được phân nhóm) */
  qlts(u) {
    if (u.qltsOn) document.querySelectorAll('[data-cts-old]').forEach(a => a.remove());
    const n = document.querySelector('a[data-qlts]'); if (!n) return;
    const show = !!u.qltsOn && !!u.qlts; n.style.display = show ? '' : 'none'; if (show) delete n.dataset.off; else n.dataset.off = '1';
  },
  set(u) {
    this.user = window.__user = u; document.body.dataset.role = Role.legacy(u); window.dispatchEvent(new Event('userchange')); this.brand(u); this.qlts(u); this.navGroups(u); if (window.Switcher && !document.querySelector('.fx-side')) Switcher.mount('qlcv', u);   // QLTS cũng nạp account.js → nó tự gọi mount('qlts')   // Lần 228: nút chuyển chức năng
    document.body.classList.toggle('is-admin', isAdminRole(u.role)); document.body.classList.toggle('is-root', u.role === 'root'); document.body.classList.toggle('is-so-admin', u.role === 'admin' && !u.departmentId); // layout.css
    // Ẩn/hiện chức năng theo lĩnh vực: phần tử có data-duty="cts" chỉ hiện khi <body> có lớp duty-cts (admin thấy tất cả, xem layout.css).
    // Lĩnh vực chỉ được xem (lãnh đạo, quyền xem tạm thời): thêm lớp ro-<mã> để ẩn nút thêm / sửa / xóa
    const cl = document.body.classList, see = [...(u.duties || []), ...(u.viewDuties || [])];
    [...cl].filter(c => c.startsWith('duty-') || c.startsWith('ro-')).forEach(c => cl.remove(c));
    see.forEach(d => cl.add('duty-' + d.code.toLowerCase()));
    (u.viewDuties || []).forEach(d => cl.add('ro-' + d.code.toLowerCase()));
    // Gói thầu: admin, lãnh đạo, hoặc phụ trách / được xem lĩnh vực Kế toán / Đấu thầu → hiện mục có data-duty="pkg"
    // Quản trị viên đăng nhập bằng mã OTP: quyền hạn chế (server chặn thật — tier.js), lớp tier-otp ẩn các nút bị cấm (layout.css), Đấu thầu ẩn hẳn
    const otp = Account.limited(u);
    document.body.classList.toggle('tier-otp', otp);
    const pkg = !otp && (isAdminRole(u.role) || Role.isLead(u) || Role.isProv(u) || see.some(d => CONFIG.PKG_DUTIES.some(c => c.toLowerCase() === d.code.toLowerCase())));
    document.body.classList.toggle('duty-pkg', pkg);
    this.applyFeatures(u); this.applyProv(u); this.hrBadge(u);
    this.addTaskButton(u);
    const btn = document.getElementById('btnAccount'), name = document.createElement('span');
    name.className = 'acc-btn-name'; name.textContent = u.fullName;
    btn.replaceChildren(this.avatar(u, 28), name);
    btn.title = u.fullName + ' (' + u.username + ')';
    const head = document.querySelector('#accountMenu .acc-head');
    if (head) { head.firstChild.replaceWith(this.avatar(u, 40)); head.querySelector('.acc-name').textContent = u.fullName; }
  }
};

/** admin_key: mở khóa mật khẩu thiết bị cho phiên hiện tại trong vài phút (server quyết định thời hạn).
 *  Phát sự kiện 'key-change' (detail: true = đang mở khóa) để các trang tải lại dữ liệu. */
const KeyGate = {
  until: 0, timer: null,
  /** Root hoặc được phân lĩnh vực Chứng thư số (quản trị viên phòng: phòng có lĩnh vực này) — phiên OTP thì không: mật khẩu thiết bị luôn hiện, không cần admin_key */
  byDuty() { const u = Account.user; return !!u && !Account.limited(u) && (u.role === 'root' || (u.duties || []).some(d => d.code.toLowerCase() === CONFIG.CTS_DUTY.toLowerCase())); },
  unlocked() { return CONFIG.DEMO || this.byDuty() || this.until > Date.now(); },
  remainText() { const s = Math.max(0, Math.round((this.until - Date.now()) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; },
  sync(ms) {
    const was = this.unlocked();
    this.until = ms > 0 ? Date.now() + ms : 0;
    clearTimeout(this.timer);
    if (ms > 0) this.timer = setTimeout(() => this.sync(0), ms + 500);
    if (was !== this.unlocked()) window.dispatchEvent(new CustomEvent('key-change', { detail: this.unlocked() }));
  },
  async lock() { await Account.api.req('POST', '/api/auth/lock', {}); this.sync(0); },

  /** Hiện hộp nhập admin_key. Trả về true nếu mở khóa thành công, false nếu người dùng hủy. */
  prompt(reason) {
    if (CONFIG.DEMO) return Promise.resolve(true);
    if (Account.limited(Account.user)) { Utils.toast('Việc này cần đăng nhập bằng token trên máy tính (phiên OTP chỉ có quyền hạn chế).'); return Promise.resolve(false); } // quản trị viên không có admin_key
    return new Promise(resolve => {
      const d = document.createElement('dialog'); d.className = 'key-dlg';
      d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button>
        <form><h3><i class="fa-solid fa-user-shield"></i> Nhập admin_key</h3>
        <p class="hint"></p>
        <label class="key-field">admin_key<input name="key" type="password" autocomplete="off" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX" maxlength="40" required></label>
        <p class="key-err" role="alert" hidden></p>
        <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn"><i class="fa-solid fa-lock-open"></i> Mở khóa</button></div></form>`;
      d.querySelector('.hint').textContent = (reason ? reason + ' ' : '') + 'admin_key do quản trị viên cấp riêng cho tài khoản của bạn, chỉ dùng được một lần.'
        + ' Sau khi mở khóa, mật khẩu thiết bị hiện trong một khoảng thời gian rồi tự khóa lại.';
      document.body.append(d);
      let ok = false;
      const done = () => { d.close(); };
      d.addEventListener('close', () => { d.remove(); resolve(ok); });
      d.querySelectorAll('[data-close]').forEach(b => { b.onclick = done; });
      const err = d.querySelector('.key-err'), input = d.querySelector('input'), submit = d.querySelector('form .btn:not(.ghost)');
      d.querySelector('form').onsubmit = async ev => {
        ev.preventDefault(); err.hidden = true; submit.disabled = true;
        try {
          const r = await Account.api.req('POST', '/api/auth/unlock', { key: input.value });
          ok = true; this.sync(r.unlockMs); done();
          Utils.toast(`Đã mở khóa mật khẩu thiết bị trong ${Math.round(r.unlockMs / 60000)} phút`);
        } catch (e) { err.textContent = e.message; err.hidden = false; input.select(); submit.disabled = false; }
      };
      d.showModal(); input.focus();
    });
  }
};

/** Phiên đăng nhập: tối đa 3 giờ (đang thao tác ở cuối thì server gia hạn thêm 15 phút, một lần), không thao tác 60 phút thì tự đăng xuất (thời lượng do server gửi).
 *  Thao tác = bấm, gõ, cuộn, rê chuột; dùng chung giữa các tab qua localStorage. Báo trước 5 phút bằng thanh nhắc ở dưới màn hình. */
const SessionGuard = {
  KEY: 'qlcv:lastAct', WARN_MS: 5 * 60e3, lastAct: Date.now(), lastPing: Date.now(), s: null, at: 0, leaving: false,
  start(api, s) {
    if (this.s || !s || s.unlimited) return; // phiên quản trị viên (đã qua 2 lớp): không giới hạn, không đếm giờ
    this.api = api; this.set(s); this.mark(true);
    ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'].forEach(ev => document.addEventListener(ev, () => this.mark(), { passive: true, capture: true }));
    document.addEventListener('scroll', () => this.mark(), { passive: true, capture: true });
    setInterval(() => this.tick(), 1000);
  },
  /** s: thông tin phiên server gửi (thời gian còn lại tính bằng ms) */
  set(s) { this.s = s; this.at = Date.now(); },
  endAt() { return this.at + this.s.endsInMs; },
  hardAt() { return this.at + this.s.hardInMs + (this.s.extended ? this.s.graceMs : 0); },
  mark(force) {
    const n = Date.now(); if (!force && n - this.lastAct < 5000) return;
    this.lastAct = n; try { localStorage.setItem(this.KEY, String(n)); } catch { /* bỏ qua */ }
  },
  last() { let t = this.lastAct; try { t = Math.max(t, +localStorage.getItem(this.KEY) || 0); } catch { /* bỏ qua */ } return t; },
  /** Vừa thao tác trong 1 phút → yêu cầu gửi kèm X-Activity */
  active() { return Date.now() - this.last() < 60e3; },
  async ping() {
    this.lastPing = Date.now();
    try {
      const r = await fetch('/api/auth/ping', { method: 'POST', cache: 'no-store', headers: { 'X-Requested-With': 'qlcv', 'Content-Type': 'application/json', ...(this.active() ? { 'X-Activity': '1' } : {}) }, body: '{}' });
      if (r.status === 401) return this.out(Date.now() - this.last() >= this.s.idleMs ? 'idle' : 'timeout', true);
      if (r.ok) this.set((await r.json()).session);
    } catch { /* mất mạng: thử lại lần sau */ }
  },
  out(why, gone) {
    if (this.leaving) return; this.leaving = true;
    const page = location.pathname.split('/').pop() || 'index.html', go = () => location.replace(`login.html?${why}=1`); // đăng nhập lại thì về Tổng quan
    if (gone) return go();
    fetch('/api/auth/logout', { method: 'POST', headers: { 'X-Requested-With': 'qlcv', 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {}).finally(go);
  },
  tick() {
    if (!this.s || this.leaving) return;
    const n = Date.now(), idleLeft = this.last() + this.s.idleMs - n, hardLeft = this.hardAt() - n;
    if (idleLeft <= 0) return this.out('idle');
    if (n >= this.endAt() - 1000) { if (n - this.lastPing > 3000) this.ping(); return; } // hết giờ theo tính toán: hỏi lại server (có thể vừa được gia hạn)
    if (this.last() > this.lastPing && n - this.lastPing > 120e3) this.ping(); // đang thao tác → báo server mỗi 2 phút (để tính gia hạn, giữ phiên)
    const mm = ms => { const sec = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
    let msg = '';
    if (hardLeft <= this.WARN_MS && hardLeft <= idleLeft) msg = `Phiên đăng nhập sẽ kết thúc sau <b>${mm(hardLeft)}</b>. Hãy lưu lại việc đang làm.`;
    else if (idleLeft <= this.WARN_MS) msg = `Bạn sẽ tự động đăng xuất sau <b>${mm(idleLeft)}</b> vì không thao tác. <button type="button" class="btn small" data-stay>Tôi vẫn đang làm</button>`;
    this.warn(msg);
  },
  warn(html) {
    let bar = document.getElementById('sessWarn');
    if (!html) { if (bar) bar.hidden = true; return; }
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'sessWarn'; bar.className = 'sess-warn'; bar.setAttribute('role', 'status'); document.body.append(bar);
      bar.addEventListener('click', ev => { if (ev.target.closest('[data-stay]')) { this.mark(true); this.ping(); } });
    }
    const body = `<i class="fa-solid fa-clock"></i><span>${html}</span>`;
    if (bar.dataset.html !== body) { bar.innerHTML = body; bar.dataset.html = body; }
    bar.hidden = false;
  }
};

/** Thanh trên cùng: nút Tin nhắn (số tin 1–1 / nhóm chưa đọc) và nút Thông báo (thông báo hệ thống + yêu cầu cần phê duyệt, bấm mở danh sách).
 *  Hỏi server định kỳ (không tính là thao tác, không gia hạn phiên).
 *  Có thông báo hệ thống mới (vd yêu cầu xem lĩnh vực vừa được duyệt / thu hồi) → lấy lại tài khoản để hiện / ẩn chức năng ngay */
const Inbox = {
  last: null, timer: null,
  start() {
    if (this.timer || CONFIG.DEMO) return;
    this.check(); this.timer = setInterval(() => { if (!document.hidden) this.check(); }, 30e3);
    this.live();   // Lần 373: đẩy thời gian thực (SSE); vòng hỏi 30 giây ở trên là dự phòng
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.check(); });
    const btn = document.getElementById('btnNotice'), menu = document.getElementById('noticeMenu');
    if (!btn || !menu) return;
    // Lần 320: bảng Thông báo / Đoạn chat mở ra TỪ nút của nó trên thanh trên (và đóng thu về đúng nút): đặt điểm gốc hiệu ứng (--mo-x / --mo-y) theo vị trí nút, đo lúc bấm (pha bắt — trước khi bảng đổi trạng thái)
    const origin = (b, m) => {
      if (!m) return; const br = b.getBoundingClientRect(), cx = br.left + br.width / 2, cy = br.top + br.height / 2, cs = getComputedStyle(m);
      if (cs.position === 'fixed') { const L = parseFloat(cs.left) || 8, T = parseFloat(cs.top) || 56; m.style.setProperty('--mo-x', Math.round(cx - L) + 'px'); m.style.setProperty('--mo-y', Math.round(cy - T) + 'px'); return; }
      let p = m.parentElement; while (p && p !== document.body && getComputedStyle(p).position === 'static') p = p.parentElement;   // khung chứa định vị (bảng đang ẩn nên không có offsetParent)
      const pr = (p || document.body).getBoundingClientRect(), w = Math.min(parseFloat(cs.width) || 360, innerWidth - 24), top = pr.bottom + 10;   // bảng bám mép phải của khung chứa, cách đáy 10px
      m.style.setProperty('--mo-x', Math.round(cx - (pr.right - w)) + 'px'); m.style.setProperty('--mo-y', Math.round(cy - top) + 'px');
    };
    ['btnNotice', 'btnChat'].forEach(id => { const b = document.getElementById(id); if (b) b.addEventListener('click', () => origin(b, document.getElementById(id === 'btnNotice' ? 'noticeMenu' : 'chatMenu')), true); });
    btn.addEventListener('click', ev => {
      ev.stopPropagation();
      ['chatMenu', 'accountMenu'].forEach(id => { const m = document.getElementById(id); if (m) m.hidden = true; }); window.Switcher && Switcher.close();
      if (menu.hidden) this.openMenu(); else menu.hidden = true;
    });
    document.addEventListener('click', ev => { if (!menu.contains(ev.target)) menu.hidden = true; });
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !menu.hidden) { menu.hidden = true; btn.focus(); } });
    // Lần 310 (mẫu Lucian #074): mở bảng không tự đánh dấu đã đọc — chấm nhấn còn đó cho tới khi bấm "Đánh dấu đã đọc", hoặc khi đóng bảng / bấm vào một thông báo
    menu.addEventListener('click', ev => {
      const t = ev.target.closest('[data-nt]'); if (t) return this.tab(menu, t.dataset.nt);
      if (ev.target.closest('.nm-all')) return this.markAll(menu);
      if (ev.target.closest('.nm-item')) this.flush();
    });
    new MutationObserver(() => { if (menu.hidden) this.flush(); }).observe(menu, { attributes: true, attributeFilter: ['hidden'] });
    btn.addEventListener('animationend', ev => { if (ev.animationName === 'mc-ring') btn.classList.remove('ring'); });
  },
  /** Báo server: mọi thông báo đã xem (keepalive: vẫn gửi được khi vừa bấm sang trang khác) */
  flush() {
    if (!this.pend) return; this.pend = false;
    fetch(CONFIG.API_BASE + '/api/chat/notices/read', { method: 'POST', keepalive: true, cache: 'no-store', headers: { 'X-Requested-With': 'qlcv', 'Content-Type': 'application/json' }, body: '{}' })
      .then(() => this.check()).catch(() => { this.pend = true; });
  },
  /** Chuyển mục Tất cả / Chưa đọc */
  tab(menu, k) {
    menu.querySelectorAll('[data-nt]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.nt === k)));
    let shown = 0;
    menu.querySelectorAll('.nm-item').forEach(x => { const hide = k === 'unread' && !x.classList.contains('unread'); x.classList.toggle('hide', hide); if (!hide) shown++; });
    const none = menu.querySelector('.nm-none'); if (none) none.hidden = shown > 0;
    menu.dataset.tab = k;
  },
  /** Đánh dấu đã đọc: chấm tắt lần lượt từng dòng rồi báo server */
  markAll(menu) {
    const rows = [...menu.querySelectorAll('.nm-item.unread')], cnt = menu.querySelector('.nm-tabs i'), btn = menu.querySelector('.nm-all'), rm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    btn.disabled = true; this.flush();
    rows.forEach((x, i) => setTimeout(() => {
      if (!menu.isConnected) return; x.classList.remove('unread');
      const left = menu.querySelectorAll('.nm-item.unread').length; if (cnt) { cnt.textContent = left; cnt.hidden = !left; }
      if (!left && menu.dataset.tab === 'unread') this.tab(menu, 'unread');
    }, rm ? 0 : i * Math.min(110, 700 / rows.length)));
  },
  async get(method, url) {
    const r = await fetch(CONFIG.API_BASE + url, { method, cache: 'no-store', headers: { 'X-Requested-With': 'qlcv', 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : undefined });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Lỗi máy chủ (${r.status})`);
    return r.json();
  },
  /** Kết nối SSE tới /api/chat/stream: có tin mới / đã đọc → hỏi lại số ngay (và làm mới ô đếm Đơn từ). Đứt thì trình duyệt tự nối lại; không hỗ trợ SSE thì chỉ còn vòng hỏi 30 giây */
  live() {
    if (this.es || !window.EventSource || Role.isProv(window.__user)) return;
    let t = 0; const ping = () => { clearTimeout(t); t = setTimeout(() => { this.check(); window.dispatchEvent(new Event('hr-todo')); }, 150); };   // gộp nhiều tín hiệu sát nhau thành một lần hỏi
    try { this.es = new EventSource(CONFIG.API_BASE + '/api/chat/stream'); } catch { return; }
    this.es.addEventListener('inbox', ping);
    this.es.onerror = () => { if (this.es && this.es.readyState === 2) { this.es = null; setTimeout(() => this.live(), 15000); } };   // bị đóng hẳn (vd hết phiên): thử nối lại sau 15 giây
  },
  async check() { if (Role.isProv(window.__user)) return; try { this.show(await this.get('GET', '/api/chat/unread')); } catch { /* mất mạng: thử lại lần sau */ } },
  show(d) {
    if (this.last && d.notice > this.last.notice) Account.refresh();
    const more = this.last && d.notice + d.approval > this.last.notice + this.last.approval;
    this.last = d;
    const set = (id, n, up) => {
      const b = document.querySelector(`#${id} .hdr-badge`); if (!b) return; b.textContent = n > 99 ? '99+' : n; b.hidden = !n;
      if (up && n) { b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }   // số đỏ nảy lên khi có tin mới
    };
    set('btnChat', d.total - d.notice - d.approval); set('btnNotice', d.notice + d.approval, more);
    const bell = document.getElementById('btnNotice'); if (more && bell) { bell.classList.remove('ring'); void bell.offsetWidth; bell.classList.add('ring'); }   // chuông lắc
    window.dispatchEvent(new CustomEvent('inbox', { detail: d }));
  },
  /** Danh sách thông báo gần nhất; mở ra là coi như đã đọc */
  async openMenu() {
    const menu = document.getElementById('noticeMenu'), e = Utils.esc;
    menu.innerHTML = '<div class="nm-head"><b>Thông báo</b></div>' + Utils.skChats(4); menu.hidden = false;
    try {
      const r = await this.get('GET', '/api/chat/notices'), all = r.chats.notice;
      const when = t => { const d = new Date(t), same = d.toDateString() === new Date().toDateString();
        return same ? d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : Fmt.time(t); };
      const n = r.items.filter(x => x.unread).length; this.pend = n > 0; menu.dataset.tab = 'all';
      menu.innerHTML = `<div class="nm-head"><div class="nm-tabs" role="tablist" aria-label="Loại thông báo">
          <button type="button" role="tab" data-nt="all" aria-selected="true">Tất cả</button><button type="button" role="tab" data-nt="unread" aria-selected="false">Chưa đọc<i${n ? '' : ' hidden'}>${n}</i></button></div>
          <button type="button" class="nm-all"${n ? '' : ' disabled'}>Đánh dấu đã đọc</button></div>
        <div class="nm-list">${r.items.map(x => `<a class="nm-item${x.unread ? ' unread' : ''}" href="${x.link || 'messages.html#c=' + x.chatId}">
          <span class="avatar chat-ic ${x.kind === 'approval' ? 'bot' : x.kind}">${x.kind === 'approval' ? '<img src="asset/bot-tro-ly.svg" alt="BIT - Trợ lý" width="100%" height="100%">' : '<img src="asset/logo-bit.svg" alt="BIT" width="100%" height="100%">'}</span>
          <span class="nm-main"><span class="nm-text">${e(x.body)}</span><small>${when(x.at)}${x.state && x.state !== 'gone' ? ' · ' + DutyReq.badge(x.state) : ''}</small></span><span class="nm-dot" aria-hidden="true"></span></a>`).join('')
          || `<div class="nm-empty">${Utils.empty({ icon: 'bell', title: 'Chưa có thông báo nào', text: 'Thông báo mới sẽ hiện ở đây.', compact: true })}</div>`}
          ${r.items.length ? `<div class="nm-empty nm-none" hidden>${Utils.empty({ icon: 'bell', title: 'Không có thông báo chưa đọc', compact: true })}</div>` : ''}</div>
        <div class="nm-foot">${r.chats.approval ? `<a href="messages.html#c=${r.chats.approval}">Yêu cầu cần duyệt</a>` : '<span></span>'}<a href="messages.html${all ? '#c=' + all : ''}">Xem tất cả</a></div>`;
    } catch (err) { menu.innerHTML = `<div class="nm-empty">${e(err.message)}</div>`; }
  }
};

/** Yêu cầu xem lĩnh vực tạm thời: nhãn trạng thái, thời hạn, thẻ hiện trong tin nhắn (chat.js) */
const DutyReq = {
  ST: { pending: ['Chờ duyệt', 's-warn'], active: ['Đang được xem', 's-ok'], expired: ['Đã hết hạn', 's-info'], rejected: ['Bị từ chối', 's-bad'],
    cancelled: ['Đã hủy', 's-info'], revoked: ['Đã thu hồi', 's-bad'] },
  hours: h => h % 24 ? `${h} giờ` : `${h / 24} ngày`,
  badge(st) { const [t, c] = this.ST[st] || [st, 's-info']; return `<span class="badge ${c}">${t}</span>`; },
  /** Thẻ yêu cầu: c = dữ liệu từ server (null: yêu cầu không còn), text = nội dung tin nhắn dự phòng */
  card(c, text) {
    const e = Utils.esc;
    if (!c) return `<div class="req-card gone"><i class="fa-solid fa-clipboard-check"></i> ${e(text || 'Yêu cầu')} <small>(yêu cầu không còn)</small></div>`;
    const done = c.state === 'rejected' ? `Từ chối bởi ${e(c.decidedName)} lúc ${Fmt.time(c.decidedAt)}${c.note ? ': ' + e(c.note) : ''}`
      : c.decidedAt ? `Duyệt bởi ${e(c.decidedName)} lúc ${Fmt.time(c.decidedAt)}` : '';
    const rows = [['Người xin', `${e(c.userName)}${c.userDept ? ` <span class="muted-s">· ${e(c.userDept)}</span>` : ''}`],
      ['Lĩnh vực', `<b>${e(c.dutyCode)}</b> – ${e(c.dutyName)} <span class="muted-s">· ${e(c.dutyDept)}</span>`],
      ['Thời hạn', this.hours(c.hours) + (c.state === 'active' ? ` · đến ${Fmt.time(c.expiresAt)}` : '')], ['Lý do', e(c.reason)], ['Gửi lúc', Fmt.time(c.createdAt)],
      ...(done ? [['Xử lý', done]] : []), ...(c.state === 'revoked' || (c.state === 'cancelled' && c.decidedAt) ? [['Kết thúc', Fmt.time(c.endedAt) + (c.state === 'revoked' && c.note ? ': ' + e(c.note) : '')]] : [])];
    const acts = c.canDecide ? '<button type="button" class="btn ghost small" data-req="reject">Từ chối</button><button type="button" class="btn small" data-req="approve"><i class="fa-solid fa-check"></i> Duyệt</button>'
      : c.canRevoke ? '<button type="button" class="btn danger small" data-req="revoke"><i class="fa-solid fa-ban"></i> Thu hồi</button>' : '';
    return `<div class="req-card ${c.state}" data-rid="${c.id}"><div class="rc-head"><i class="fa-solid fa-clipboard-check"></i> Yêu cầu xem lĩnh vực ${this.badge(c.state)}</div>
      <dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>${acts ? `<div class="rc-acts">${acts}</div>` : ''}</div>`;
  }
};

/** Thẻ "xin dùng chức năng cá nhân hóa" trong tin nhắn hệ thống của root (Lần 373): Duyệt / Từ chối / Thu hồi ngay tại đây (cùng API với Cài đặt → Cá nhân hóa) */
const FinReq = {
  ST: { pending: ['Chờ duyệt', 's-warn'], active: ['Đang được dùng', 's-ok'], rejected: ['Bị từ chối', 's-bad'], revoked: ['Đã thu hồi', 's-bad'], off: ['Đã tắt', 's-info'], none: ['Chưa xin', 's-info'] },
  card(c, text) {
    const e = Utils.esc;
    if (!c) return `<div class="req-card gone"><i class="fa-solid fa-user-shield"></i> ${e(text || 'Yêu cầu cá nhân hóa')} <small>(không còn)</small></div>`;
    const [lb, cl] = this.ST[c.state] || [c.state, 's-info'];
    const rows = [['Người xin', `${e(c.name)} <span class="muted-s">· ${e(c.dept)}</span>`], ['Chức năng', 'Quản lý chi tiêu cá nhân <span class="muted-s">· dữ liệu chỉ chủ tài khoản xem, kể cả root</span>'], ...(c.requestedAt ? [['Gửi lúc', Fmt.time(c.requestedAt)]] : []),
      ...(c.decidedAt && c.state !== 'pending' ? [['Xử lý', `${c.state === 'rejected' ? 'Từ chối' : c.state === 'revoked' ? 'Thu hồi' : 'Duyệt'}${c.decidedBy ? ' bởi ' + e(c.decidedBy) : ''} lúc ${Fmt.time(c.decidedAt)}`]] : [])];
    const acts = c.canAct ? '<button type="button" class="btn ghost small" data-fr="reject">Từ chối</button><button type="button" class="btn small" data-fr="approve"><i class="fa-solid fa-check"></i> Duyệt</button>'
      : c.canRevoke ? '<button type="button" class="btn danger small" data-fr="revoke"><i class="fa-solid fa-ban"></i> Thu hồi</button>' : '';
    return `<div class="req-card ${c.state}" data-fid="${c.id}"><div class="rc-head"><i class="fa-solid fa-user-shield"></i> Xin dùng chức năng cá nhân hóa <span class="badge ${cl}">${lb}</span></div>
      <dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>${acts ? `<div class="rc-acts">${acts}</div>` : ''}</div>`;
  }
};

/** Thông báo đẩy trên thiết bị (Lần 83): đăng ký service worker (sw.js) + máy chủ đẩy của trình duyệt, gửi đăng ký lên server (Server/push.js).
 *  Bật / tắt ở Cài đặt → Cài đặt thông báo. Mỗi lần mở trang: thiết bị đã bật thì báo lại server (gắn vào phiên đăng nhập hiện tại — đăng nhập lại vẫn nhận) */
const PushClient = {
  supported: () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
  /** iPhone / iPad: chỉ nhận thông báo khi mở từ biểu tượng trên màn hình chính (iOS 16.4+) */
  iosBrowser: () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !(matchMedia('(display-mode: standalone)').matches || navigator.standalone),
  async current() { const r = await navigator.serviceWorker.getRegistration(); return r ? r.pushManager.getSubscription() : null; },
  async enable(api) {
    if (await Notification.requestPermission() !== 'granted') throw new Error('Bạn chưa cho phép thông báo. Hãy cho phép trong cài đặt trình duyệt / điện thoại rồi thử lại.');
    const reg = await navigator.serviceWorker.register('sw.js'); await navigator.serviceWorker.ready;
    const key = (await api.req('GET', '/api/push/state')).key, raw = atob(key.replace(/-/g, '+').replace(/_/g, '/'));
    let s = await reg.pushManager.getSubscription();
    if (s && btoa(String.fromCharCode(...new Uint8Array(s.options.applicationServerKey || []))).replace(/=+$/, '') !== btoa(raw).replace(/=+$/, '')) { await s.unsubscribe(); s = null; } // server đổi khóa
    if (!s) s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0)) });
    return api.req('POST', '/api/push/subscribe', s.toJSON());
  },
  async disable(api) {
    const s = await this.current(); if (!s) return;
    await api.req('POST', '/api/push/unsubscribe', { endpoint: s.endpoint }).catch(() => {});
    await s.unsubscribe();
  },
  sync(api) {
    if (!this.supported() || Notification.permission !== 'granted') return;
    this.current().then(s => s && api.req('POST', '/api/push/subscribe', s.toJSON())).catch(() => {});
  }
};
window.addEventListener('account-ready', () => { if (!CONFIG.DEMO) PushClient.sync(Account.api); }, { once: true });

/** Rà soát UI/UX (Lần 114): biểu tượng Font Awesome chỉ để trang trí → ẩn khỏi trình đọc màn hình (nút chỉ có biểu tượng đã có aria-label / title);
 *  thêm liên kết "Bỏ qua điều hướng" (Tab lần đầu) nhảy thẳng tới nội dung chính */
(() => {
  const hide = root => (root.querySelectorAll ? root.querySelectorAll('i.fa-solid:not([aria-hidden]), i.fa-regular:not([aria-hidden]), i.fa-brands:not([aria-hidden])') : []).forEach(i => i.setAttribute('aria-hidden', 'true'));
  const start = () => {
    const main = document.querySelector('main');
    if (main && !document.querySelector('.skip-link')) { main.id = main.id || 'main'; main.tabIndex = -1; const a = document.createElement('a'); a.className = 'skip-link'; a.href = '#' + main.id; a.textContent = 'Bỏ qua điều hướng'; a.addEventListener('click', ev => { ev.preventDefault(); main.focus(); }); document.body.prepend(a); }
    hide(document); let t = 0;
    new MutationObserver(() => { if (!t) t = setTimeout(() => { t = 0; hide(document); }, 200); }).observe(document.body, { childList: true, subtree: true });
  };
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', start) : start();
})();

/** Màn hình trống (Lần 115): ô "Không có … / Chưa có …" của mọi bảng (td.empty) tự đổi thành khối có biểu tượng + lời giải thích; ô "không tìm thấy / không phù hợp" có nút Xóa bộ lọc.
 *  Nút trong khối: data-es-click bấm giúp nút có sẵn của trang, data-es-clear xóa các ô tìm / lọc. */
(() => {
  const clear = () => {
    document.querySelectorAll('main input[type="search"], main input[type="text"], main .toolbar input:not([type]), main select').forEach(el => {
      if (el.closest('dialog') || el.disabled) return;
      if (el.tagName === 'SELECT') { if (el.selectedIndex !== 0) { el.selectedIndex = 0; el.dispatchEvent(new Event('change', { bubbles: true })); } }
      else if (el.value) { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); }
    });
  };
  const up = () => document.querySelectorAll('td.empty:not([data-es])').forEach(td => {
    td.dataset.es = '1'; if (td.querySelector('.es')) return;
    const raw = td.textContent.trim(), [title, ...rest] = raw.split(/\s+[—–]\s+/), filt = /phù hợp|tìm thấy/i.test(title);
    td.innerHTML = Utils.empty({ icon: filt ? 'magnifying-glass' : 'inbox', title, text: rest.join(' — ').replace(/^bấm\s+/i, 'Bấm ') || (filt ? 'Thử đổi từ khóa hoặc bỏ bớt bộ lọc.' : ''), compact: true, actions: filt ? [{ label: 'Xóa bộ lọc', clear: true }] : [] });
  });
  document.addEventListener('click', ev => {
    const c = ev.target.closest('[data-es-click]'); if (c) { document.querySelector(c.dataset.esClick)?.click(); return; }
    if (ev.target.closest('[data-es-clear]')) clear();
  });
  const start = () => { up(); let t = 0; new MutationObserver(() => { if (!t) t = setTimeout(() => { t = 0; up(); }, 60); }).observe(document.body, { childList: true, subtree: true }); };
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', start) : start();
})();
