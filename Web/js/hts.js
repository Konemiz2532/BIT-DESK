// js/hts.js — QLHTTT: Quản lý hệ thống thông tin (qlhttt.html, Lần 288, đợt 1: danh mục hệ thống + sự cố). Ứng dụng riêng giống QLTS (khung .fx-* + thành phần ats-ui.js), màu tím.
// Màn hình theo địa chỉ #: overview · systems · system/<id> · incidents · incident/<id> · access · new (thêm hệ thống) · incident-new (báo sự cố). Dữ liệu qua /api/hts/* (Server/hts.js).
// Quyền do máy chủ quyết; giao diện chỉ ẩn / khóa nút cho gọn. Không lưu mật khẩu / tài khoản quản trị của hệ thống — chỉ ghi nơi cất giữ ở ô Ghi chú.
(() => {
  'use strict';
  const { $, esc, req, toast, openDlg, dlg, ask, enhance, opts, dateField, dateInit, readDates, vn, num, when, pager } = UI;
  const view = $('fxView'), e = esc;
  const TITLES = { overview: 'Tổng quan', systems: 'Hệ thống', system: 'Chi tiết hệ thống', incidents: 'Sự cố', links: 'Kết nối', import: 'Nhập Excel', attt: 'An toàn thông tin', vulns: 'Lỗ hổng', access: 'Phân quyền', new: 'Hệ thống', 'incident-new': 'Sự cố', account: 'Cài đặt' };
  const TONE_S = { 'Vận hành': 'ok', 'Vận hành thử': 'info', 'Đang xây dựng': 'info', 'Đang nâng cấp': 'info', 'Kế hoạch': 'grey', 'Tạm dừng': 'warn', 'Ngừng vận hành': 'bad' };
  const TONE_L = { 'Thấp': 'info', 'Trung bình': 'warn', 'Cao': 'bad', 'Nghiêm trọng': 'bad' }, TONE_I = { 'Mới': 'warn', 'Đang xử lý': 'info', 'Đã khắc phục': 'ok', 'Đóng': 'grey' };
  const chip = (t, tone) => `<span class="as-st ${tone || 'grey'}">${e(t)}</span>`, st = s => chip(s, TONE_S[s]), lv = s => chip(s, TONE_L[s]), ist = s => chip(s, TONE_I[s]);
  const faIc = ic => String(ic).split(' ').map(c => (c.startsWith('fa-') ? c : 'fa-' + c)).join(' ');
  const empty = (icon, t, sub) => `<div class="fx-empty as-empty"><i class="fa-solid ${faIc(icon)}" aria-hidden="true"></i><b>${e(t)}</b>${sub ? `<p>${e(sub)}</p>` : ''}</div>`;
  const guardErr = x => `<div class="fx-empty"><i class="fa-solid fa-triangle-exclamation"></i>${e(x.message)}</div>`;
  const dt = ms => ms ? when(ms) : '—', dur = m => m == null ? '' : m < 60 ? `${m} phút` : m < 1440 ? `${Math.round(m / 6) / 10} giờ` : `${Math.round(m / 144) / 10} ngày`;
  let ME = null, M = null;
  let HAVE = new Set();
  const SYS = { q: '', status: '', kind: '' }, INC = { status: 'open', level: '' };

  // ============ Khung ============
  function buildNav() {
    const a = (v, icon, t) => `<a href="#${v}" data-v="${v}"><i class="fa-solid ${icon}"></i> ${t}</a>`;
    $('fxNav').innerHTML = a('overview', 'fa-table-cells-large', 'Tổng quan') + '<div class="as-sep">Hệ thống</div>' + a('systems', 'fa-server', 'Danh mục hệ thống') + a('links', 'fa-diagram-project', 'Kết nối') + a('incidents', 'fa-triangle-exclamation', 'Sự cố') + '<div class="as-sep">An toàn thông tin</div>' + a('attt', 'fa-shield-halved', 'Cấp độ ATTT') + a('vulns', 'fa-bug', 'Lỗ hổng')
      + (M.canGrant || M.canCreate ? '<div class="as-sep">Quản lý</div>' + (M.canCreate ? a('import', 'fa-file-import', 'Nhập từ Excel') : '') + (M.canGrant ? a('access', 'fa-user-shield', 'Phân quyền') : '') : '');
    // Thanh dưới điện thoại: 4 mục chính + "Thêm" mở các mục còn lại (thanh bên bị ẩn trên điện thoại)
    const MAIN = ['overview', 'systems', 'incidents', 'vulns'];
    const b = (v, i, t) => `<a href="#${v}" data-v="${v}"><i class="fa-solid ${i}"></i>${t}</a>`;
    $('fxBnav').innerHTML = b('overview', 'fa-table-cells-large', 'Tổng quan') + b('systems', 'fa-server', 'Hệ thống') + b('incidents', 'fa-triangle-exclamation', 'Sự cố') + b('vulns', 'fa-bug', 'Lỗ hổng')
      + '<button type="button" class="fx-more-b" id="htsMoreB" aria-expanded="false" aria-haspopup="menu"><i class="fa-solid fa-ellipsis"></i>Thêm</button>';
    const rest = [...$('fxNav').querySelectorAll('a')].filter(a => !MAIN.includes(a.dataset.v));
    const sheet = document.createElement('div'); sheet.id = 'htsMore'; sheet.className = 'hts-more'; sheet.setAttribute('role', 'menu');
    sheet.innerHTML = `<div class="hts-more-scrim"></div><div class="hts-more-list">${rest.map(a => `<a href="${a.getAttribute('href')}" data-v="${a.dataset.v}" role="menuitem">${a.innerHTML}</a>`).join('')}</div>`;
    document.body.append(sheet);
    const setMore = on => { sheet.classList.toggle('open', on); $('htsMoreB').setAttribute('aria-expanded', on); };
    $('htsMoreB').onclick = () => setMore(!sheet.classList.contains('open'));
    sheet.querySelector('.hts-more-scrim').onclick = () => setMore(false);
    sheet.querySelectorAll('a').forEach(a => a.addEventListener('click', () => setMore(false)));
    addEventListener('hashchange', () => setMore(false));
  }
  const initials = n => String(n || '?').trim().split(/\s+/).slice(-2).map(w => w[0]).join('').toUpperCase().slice(0, 2) || '?';
  function header() {
    const n = ME.fullName || ME.username; $('fxAv').textContent = initials(n); if (window.Switcher) Switcher.mount('qlhttt', ME); $('fxName').textContent = n; $('fxSub').textContent = M.legalName || '';
    $('fxDate').textContent = new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
    const tb = document.createElement('button'); tb.type = 'button'; tb.id = 'btnTheme'; tb.className = 'hdr-icon as-ic';
    tb.innerHTML = '<span class="bit-tg" aria-hidden="true"><span class="bit-knob"><svg viewBox="0 0 24 24"><path d="M12 3.5 L14.4 9.6 L20.5 12 L14.4 14.4 L12 20.5 L9.6 14.4 L3.5 12 L9.6 9.6 Z" fill="#FAF9F5"/></svg></span><span class="bit-bar"></span></span><span class="bit-ic" aria-hidden="true">' + (typeof Bit !== 'undefined' ? Bit.statusIcon() : '') + '</span>';
    const paint = () => { const d = Theme.isDark(); tb.dataset.mode = d ? 'dark' : 'light'; tb.title = d ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'; tb.setAttribute('aria-label', tb.title); };
    tb.onclick = () => Theme.set(Theme.isDark() ? 'light' : 'dark', tb); window.addEventListener('themechange', paint); paint(); $('asThemeHost').replaceWith(tb);
    Account.init(new Api()); buildFab();
    $('fxFind').addEventListener('keydown', ev => { if (ev.key !== 'Enter') return; SYS.q = ev.target.value.trim(); if (location.hash.slice(1) === 'systems') render(); else location.hash = 'systems'; });
  }

  // ============ Nút cộng nổi góc dưới bên phải (như QLCV): Thêm hệ thống · Thêm sự cố ============
  function buildFab() {
    if ($('htsFab')) return;
    const w = document.createElement('div'); w.id = 'htsFab'; w.className = 'hts-fab';
    w.innerHTML = `<div class="hts-fab-scrim"></div><div class="hts-fab-menu" role="menu">${M.canCreate ? '<button type="button" class="hts-fab-act" data-fab="sys" role="menuitem"><i class="fa-solid fa-server"></i><span>Thêm hệ thống</span></button>' : ''}<button type="button" class="hts-fab-act inc" data-fab="inc" role="menuitem"><i class="fa-solid fa-triangle-exclamation"></i><span>Thêm sự cố</span></button></div><button type="button" class="hts-fab-btn" aria-label="Thêm nhanh" aria-expanded="false" aria-haspopup="menu"><i class="fa-solid fa-plus"></i></button>`;
    document.body.append(w);
    const set = on => { w.classList.toggle('open', on); if (on) w.classList.remove('away'); w.querySelector('.hts-fab-btn').setAttribute('aria-expanded', on); };
    w.querySelector('.hts-fab-btn').onclick = () => set(!w.classList.contains('open'));
    w.querySelector('.hts-fab-scrim').onclick = () => set(false);
    w.querySelectorAll('[data-fab]').forEach(b => { b.onclick = () => { set(false); if (b.dataset.fab === 'sys') sysForm(null); else incNew((view.dataset.v || '').startsWith('system') ? +(location.hash.split('/')[1] || 0) : 0); }; });
    // điện thoại: cuộn xuống thì nút cộng ẩn đi (khỏi che dòng cuối / nhãn bên phải), cuộn lên hoặc về đầu trang thì hiện lại
    let lastY = scrollY; addEventListener('scroll', () => { const y = scrollY, down = y > lastY + 6; if (down || y < lastY - 6 || y < 40) { w.classList.toggle('away', down && y > 80 && !w.classList.contains('open')); lastY = y; } }, { passive: true });
    addEventListener('hashchange', () => { set(false); w.classList.remove('away'); }); document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && w.classList.contains('open')) set(false); });
  }

  // ============ Tổng quan ============
  async function vOverview() {
    const d = await req('GET', '/api/hts/summary'), run = d.byStatus['Vận hành'] || 0;
    const card = (icon, n, t, cls, href) => `<a class="fx-card hts-stat ${cls || ''}" href="${href}"><span class="hts-sic"><i class="fa-solid ${icon}"></i></span><b>${num(n)}</b><small>${t}</small></a>`;
    const stat = Object.entries(d.byStatus).sort((a, b) => b[1] - a[1]).map(([s, n]) => `<div class="hts-li">${st(s)}<em>${num(n)}</em></div>`).join('') || '<p class="mut">Chưa có hệ thống nào.</p>';
    const rec = d.recent.map(r => `<a class="hts-li link" href="#incident/${r.id}"><span class="n"><b>${e(r.code)}</b> ${e(r.title)}<small>${e(r.system_name)}</small></span>${lv(r.level)}</a>`).join('') || '<p class="mut">Không có sự cố đang mở.</p>';
    const con = d.contracts.map(c => `<a class="hts-li link" href="#system/${c.system_id}"><span class="n"><b>${e(c.system)}</b><small>${e(c.vendor)}</small></span>${chip(vn(c.contract_end), c.late ? 'bad' : 'warn')}</a>`).join('');
    return `<div class="hts-stats">${card('fa-server', d.total, 'Hệ thống', '', '#systems')}${card('fa-circle-check', run, 'Đang vận hành', 'ok', '#systems')}${card('fa-triangle-exclamation', d.openIncidents, 'Sự cố đang mở', d.openIncidents ? 'warn' : '', '#incidents')}${card('fa-fire', d.hotIncidents, 'Sự cố mức Cao / Nghiêm trọng', d.hotIncidents ? 'bad' : '', '#incidents')}</div>
      <div class="as-cols"><section class="fx-card"><h2 class="as-h2">Sự cố đang mở</h2>${rec}</section><section class="fx-card"><h2 class="as-h2">Hệ thống theo trạng thái</h2>${stat}</section></div>
      ${d.maint && d.maint.length ? `<section class="fx-card" style="margin-top:16px"><h2 class="as-h2">Bảo trì sắp tới (60 ngày)</h2>${d.maint.map(x => `<a class="hts-li link" href="#system/${x.system_id}"><span class="n"><b>${e(x.system)}</b></span>${chip(vn(x.date), x.late ? 'bad' : 'info')}</a>`).join('')}</section>` : ''}
      ${con ? `<section class="fx-card" style="margin-top:16px"><h2 class="as-h2">Hợp đồng sắp / đã hết hạn (60 ngày)</h2>${con}</section>` : ''}
      ${d.total ? '' : empty('server', 'Chưa có hệ thống nào', M.canCreate ? 'Bấm "Thêm hệ thống" để bắt đầu.' : 'Quản trị viên sẽ thêm hệ thống, hoặc phân quyền Phụ trách HTTT cho bạn.')}`;
  }

  // ============ Danh mục hệ thống ============
  const sysFilters = () => `<div class="hts-bar"><label class="fx-search hts-q"><i class="fa-solid fa-magnifying-glass"></i><input class="fx-in" id="sysQ" type="search" value="${e(SYS.q)}" placeholder="Tìm tên, mã, chức năng…" aria-label="Tìm hệ thống" autocomplete="off"></label>
    <select class="fx-in" id="sysSt" aria-label="Trạng thái">${opts(M.statuses, SYS.status, 'Mọi trạng thái')}</select><select class="fx-in" id="sysKd" aria-label="Loại hệ thống">${opts(M.kinds, SYS.kind, 'Mọi loại')}</select>
    ${M.canCreate ? '<button type="button" class="fx-btn pri" data-new><i class="fa-solid fa-plus"></i> Thêm hệ thống</button>' : ''}</div>`;
  const sysTable = d => d.items.length ? `<div class="fx-card as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th class="hts-stt">STT</th><th>Mã</th><th>Hệ thống</th><th>Trạng thái</th><th>Chủ quản</th><th>Sự cố mở</th></tr></thead><tbody>${d.items.map((s, i) => `<tr data-sys="${s.id}" tabindex="0">
      <td class="hts-stt" data-label="STT">${i + 1}</td><td data-label="Mã"><span class="as-code">${e(s.code)}</span></td><td data-label="Hệ thống"><b>${e(s.name)}</b><small class="hts-sub">${e(s.kind)}${s.short_name ? ' · ' + e(s.short_name) : ''}</small></td><td data-label="Trạng thái">${st(s.status)}</td>
      <td data-label="Chủ quản">${e(s.owner)}</td><td data-label="Sự cố mở">${s.open ? chip(String(s.open), 'warn') : '<span class="mut">—</span>'}</td></tr>`).join('')}</tbody></table></div>`
    : empty('server', SYS.q || SYS.status || SYS.kind ? 'Không có hệ thống nào khớp' : 'Chưa có hệ thống nào', M.canCreate ? 'Bấm "Thêm hệ thống" để thêm hệ thống đầu tiên.' : '');
  async function drawSystems() {
    const qs = new URLSearchParams({ q: SYS.q, status: SYS.status, kind: SYS.kind }), d = await req('GET', '/api/hts/systems?' + qs); const box = $('sysList'); if (box) { box.innerHTML = sysTable(d); $('sysCount').textContent = `${num(d.total)} hệ thống`; }
  }
  async function vSystems() { return `${sysFilters()}<p class="hts-count" id="sysCount"></p><div id="sysList">${empty('spinner fa-spin', 'Đang tải…')}</div>`; }

  // ============ Chi tiết hệ thống ============
  async function vSystem(id) {
    const s = await req('GET', '/api/hts/systems/' + id), c = s.can;
    const dl = (k, v) => v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : '';
    const link = u => /^https?:\/\//i.test(u) ? `<a href="${e(u)}" target="_blank" rel="noopener noreferrer">${e(u)}</a>` : e(u);
    const people = s.people.length ? `<ul class="hts-ul">${s.people.map(p => `<li><b>${e(p.name)}</b> <small>${e(p.role)}${p.phone ? ' · ' + e(p.phone) : ''}</small></li>`).join('')}</ul>` : '<p class="mut">Chưa ghi cán bộ phụ trách.</p>';
    const acts = [c.manage ? '<button type="button" class="fx-btn" data-edit><i class="fa-solid fa-pen"></i> Sửa</button>' : '', c.manage && s.owner_node_id !== s.operator_node_id ? '<button type="button" class="fx-btn" data-return title="Chủ quản trở về đơn vị vận hành"><i class="fa-solid fa-rotate-left"></i> Trả lại chủ quản</button>' : '',
      '<button type="button" class="fx-btn pri" data-inc-new><i class="fa-solid fa-triangle-exclamation"></i> Báo sự cố</button>', c.manage ? '<button type="button" class="fx-btn danger" data-del><i class="fa-solid fa-trash"></i></button>' : ''].join('');
    let h = `<div class="hts-head"><a class="fx-btn sm" href="#systems"><i class="fa-solid fa-chevron-left"></i> Danh mục</a><span class="as-code">${e(s.code)}</span>${st(s.status)}</div>
      <div class="hts-title"><h2>${e(s.name)}</h2><div class="hts-acts" data-sid="${s.id}">${acts}</div></div>
      <section class="fx-card"><h2 class="as-h2">Thông tin chung</h2><dl class="hts-dl">${dl('Loại', e(s.kind))}${dl('Tên viết tắt', e(s.short_name))}${dl('Chức năng chính', e(s.purpose))}${dl('Địa chỉ truy cập', s.url.split(/\s+/).filter(Boolean).map(link).join('<br>'))}
        ${dl('Chủ quản', e(s.owner))}${dl('Hình thức', e(s.supply))}${dl('Nhà cung cấp', e(s.supplier))}${dl('Nơi đặt', e(s.hosting))}${dl('Đối tượng sử dụng', e(s.users_scope))}${dl('Đưa vào vận hành', vn(s.go_live))}${dl('Ngừng vận hành', vn(s.retired))}${dl('Ghi chú', e(s.note).replace(/\n/g, '<br>'))}</dl></section>
      <section class="fx-card"><h2 class="as-h2">Cán bộ phụ trách / đầu mối</h2>${people}</section>`;
    if (c.full) {
      h += `<section class="fx-card"><h2 class="as-h2">Hợp đồng nhà cung cấp</h2>${s.vendors.length ? `<div class="as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Đơn vị</th><th>Vai trò</th><th>Hợp đồng</th><th>Hạn</th><th>Đầu mối</th></tr></thead><tbody>${s.vendors.map(v => `<tr><td data-label="Đơn vị"><b>${e(v.name)}</b></td><td data-label="Vai trò">${e(v.role)}</td><td data-label="Hợp đồng">${e(v.contract_no)}</td><td data-label="Hạn">${v.contract_end ? chip(vn(v.contract_end), v.contract_end < new Date().toISOString().slice(0, 10) ? 'bad' : 'grey') : '—'}</td><td data-label="Đầu mối">${e(v.contact)}${v.phone ? ' · ' + e(v.phone) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">Chưa ghi nhà cung cấp.</p>'}</section>
        <section class="fx-card"><h2 class="as-h2">Chạy trên tài sản (Quản lý tài sản)</h2>${s.assets.length ? `<div class="hts-chips">${s.assets.map(a => `<a class="hts-ch" href="taisan.html#asset/${encodeURIComponent(a.code)}"><i class="fa-solid ${a.group_key === 'device' ? 'fa-laptop' : 'fa-chair'}"></i> ${e(a.code)} · ${e(a.name)}</a>`).join('')}</div>` : '<p class="mut">Chưa liên kết tài sản nào.</p>'}</section>
        <section class="fx-card"><h2 class="as-h2">Tệp đính kèm</h2>${s.files.length ? `<ul class="hts-ul">${s.files.map(f => `<li><a href="/api/files/${f.id}" download><i class="fa-solid fa-paperclip"></i> ${e(f.name)}</a> <small>${Math.round(f.size / 1024)} KB · ${e(f.uploaded_by_name)}</small>${c.manage ? ` <button type="button" class="fx-ibtn" data-fdel="${f.id}" aria-label="Xóa tệp"><i class="fa-solid fa-xmark"></i></button>` : ''}</li>`).join('')}</ul>` : '<p class="mut">Chưa có tệp.</p>'}
          ${c.manage ? '<label class="fx-btn sm hts-up"><i class="fa-solid fa-upload"></i> Tải tệp lên<input type="file" id="htsFile" hidden></label><small class="mut"> Word, Excel, PDF, zip, ảnh; ≤ 20 MB. Không đính kèm mật khẩu hay tài khoản quản trị.</small>' : ''}</section>`;
    }
    if (c.full) h += maintHtml(s) + eventsHtml(s) + linksHtml(s) + atttHtml(s);
    h += `<section class="fx-card"><h2 class="as-h2">Sự cố${c.full ? '' : ' (do bạn báo)'}</h2>${incList(s.incidents, false)}</section>`;
    return h;
  }
  const incList = (items, withSys) => items.length ? `<div class="as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Mã</th><th>Sự cố</th>${withSys ? '<th>Hệ thống</th>' : ''}<th>Mức độ</th><th>Trạng thái</th><th>Phát sinh</th></tr></thead><tbody>${items.map(r => `<tr data-inc="${r.id}" tabindex="0"><td data-label="Mã"><span class="as-code">${e(r.code)}</span></td><td data-label="Sự cố"><b>${e(r.title)}</b><small class="hts-sub">${e(r.kind)}${r.assignee ? ' · ' + e(r.assignee) : ''}</small></td>${withSys ? `<td data-label="Hệ thống">${e(r.system_name)}</td>` : ''}<td data-label="Mức độ">${lv(r.level)}</td><td data-label="Trạng thái">${ist(r.status)}</td><td data-label="Phát sinh">${dt(r.started_at)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">Chưa có sự cố.</p>';

  // ============ Đợt 2 (Lần 290): bảo trì · vòng đời · kết nối · nhập Excel ============
  const tdIso = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const EV_ICON = { 'Triển khai': 'fa-rocket', 'Nâng cấp': 'fa-arrow-up-right-dots', 'Bảo trì': 'fa-screwdriver-wrench', 'Chuyển hạ tầng': 'fa-truck-moving', 'Tạm dừng': 'fa-circle-pause', 'Ngừng vận hành': 'fa-ban', 'Khác': 'fa-circle-info' };
  const TONE_K = { 'Đang hoạt động': 'ok', 'Đang xây dựng': 'info', 'Tạm ngừng': 'warn', 'Đã ngừng': 'bad' };
  const DIR_ICON = { 'Cung cấp': 'fa-arrow-right', 'Sử dụng': 'fa-arrow-left', 'Hai chiều': 'fa-arrows-left-right' };
  function maintHtml(s) {
    const late = s.maint_next && s.maint_next < tdIso();
    return `<section class="fx-card"><h2 class="as-h2">Bảo trì định kỳ</h2>${s.maint_every ? `<p>Chu kỳ <b>${s.maint_every} tháng</b> · lần tới <b>${vn(s.maint_next)}</b> ${late ? chip('Quá hạn', 'bad') : ''}</p>${s.can.manage ? '<button type="button" class="fx-btn" data-maint-done><i class="fa-solid fa-screwdriver-wrench"></i> Đã bảo trì xong</button> <small class="mut">Ghi sự kiện và lùi lần bảo trì tiếp theo.</small>' : ''}` : `<p class="mut">Chưa đặt lịch bảo trì định kỳ.${s.can.manage ? ' Bấm Sửa để chọn chu kỳ.' : ''}</p>`}<small class="mut">Lần bảo trì tới hiện trên Lịch công tác.</small></section>`;
  }
  function eventsHtml(s) {
    return `<section class="fx-card"><div class="hts-secth"><h2 class="as-h2">Vòng đời &amp; lịch sử</h2>${s.can.manage ? '<button type="button" class="fx-btn sm" data-ev-new><i class="fa-solid fa-plus"></i> Ghi sự kiện</button>' : ''}</div>
      ${s.events.length ? `<ul class="hts-log hts-ev">${s.events.map(x => `<li><time>${vn(x.day)}</time><i class="fa-solid ${EV_ICON[x.kind] || EV_ICON['Khác']}" aria-hidden="true"></i> <b>${e(x.kind)}</b> ${e(x.text)}${x.user ? ` <small>· ${e(x.user)}</small>` : ''}${s.can.manage ? ` <button type="button" class="fx-ibtn" data-ev-del="${x.id}" aria-label="Xóa sự kiện"><i class="fa-solid fa-xmark"></i></button>` : ''}</li>`).join('')}</ul>` : '<p class="mut">Chưa có sự kiện nào. Đổi trạng thái hệ thống sẽ tự ghi một sự kiện.</p>'}</section>`;
  }
  /** Sơ đồ quanh một hệ thống: trái = nguồn cấp dữ liệu cho nó, phải = nơi nó cấp dữ liệu (tối đa 8 mỗi bên) */
  function diagram(s) {
    const left = [], right = [], add = (arr, n) => { if (arr.length < 8) arr.push(n); };
    for (const l of s.links) {
      const out = l.from.id === s.id, other = out ? l.to : l.from, nm = other.name || '?';
      const provides = out ? l.direction !== 'Sử dụng' : l.direction !== 'Cung cấp'; // s cấp cho other
      const takes = out ? l.direction !== 'Cung cấp' : l.direction !== 'Sử dụng';     // s nhận từ other
      if (takes) add(left, { n: nm, ext: other.external }); if (provides) add(right, { n: nm, ext: other.external });
    }
    if (!left.length && !right.length) return '';
    const rows = Math.max(left.length, right.length, 1), H = rows * 54 + 16, cy = H / 2, cut = t => (t.length > 22 ? t.slice(0, 21) + '…' : t);
    const node = (x, y, w, n, cls) => `<g class="${cls}"><rect x="${x}" y="${y - 20}" width="${w}" height="40" rx="10"/><text x="${x + w / 2}" y="${y + 5}" text-anchor="middle">${e(cut(n))}</text></g>`;
    const ys = (k, len) => Array.from({ length: len }, (_, i) => 8 + 27 + i * 54 + (rows - len) * 27);
    let g = `<svg class="hts-dg" viewBox="0 0 720 ${H}" role="img" aria-label="Sơ đồ kết nối của ${e(s.name)}"><defs><marker id="htsAr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="currentColor"/></marker></defs>`;
    g += node(270, cy, 180, s.name, 'c');
    left.forEach((n, i) => { const y = ys('l', left.length)[i]; g += `<path d="M190 ${y} C 230 ${y}, 230 ${cy}, 270 ${cy}" marker-end="url(#htsAr)"/>` + node(10, y, 180, n.n, n.ext ? 'n x' : 'n'); });
    right.forEach((n, i) => { const y = ys('r', right.length)[i]; g += `<path d="M450 ${cy} C 490 ${cy}, 490 ${y}, 530 ${y}" marker-end="url(#htsAr)"/>` + node(530, y, 180, n.n, n.ext ? 'n x' : 'n'); });
    return `<div class="hts-dgw">${g}</svg><small class="mut">Mũi tên chỉ chiều dữ liệu. Ô nét đứt = hệ thống ngoài danh mục.</small></div>`;
  }
  function linksHtml(s) {
    const rows = s.links.map(l => { const out = l.from.id === s.id, other = out ? l.to : l.from; return `<tr><td data-label="Hệ thống đối tác">${other.id ? `<a href="#system/${other.id}"><b>${e(other.name)}</b></a>` : `<b>${e(other.name)}</b>${other.external ? ' <small class="mut">(ngoài)</small>' : ''}`}</td><td data-label="Chiều"><i class="fa-solid ${DIR_ICON[l.direction]}"></i> ${out ? e(l.direction) : (l.direction === 'Cung cấp' ? 'Nhận từ đối tác' : l.direction === 'Sử dụng' ? 'Cấp cho đối tác' : 'Hai chiều')}</td><td data-label="Hình thức">${e(l.kind)}</td><td data-label="Dữ liệu">${e(l.data)}</td><td data-label="Trạng thái">${chip(l.status, TONE_K[l.status])}</td><td data-label="">${l.canManage ? `<button type="button" class="fx-ibtn" data-link-edit="${l.id}" aria-label="Sửa kết nối"><i class="fa-solid fa-pen"></i></button><button type="button" class="fx-ibtn" data-link-del="${l.id}" aria-label="Xóa kết nối"><i class="fa-solid fa-trash"></i></button>` : ''}</td></tr>`; }).join('');
    return `<section class="fx-card"><div class="hts-secth"><h2 class="as-h2">Kết nối – liên thông</h2>${s.can.manage ? '<button type="button" class="fx-btn sm" data-link-new><i class="fa-solid fa-plus"></i> Thêm kết nối</button>' : ''}</div>
      ${s.links.length ? `${diagram(s)}<div class="as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Hệ thống đối tác</th><th>Chiều</th><th>Hình thức</th><th>Dữ liệu trao đổi</th><th>Trạng thái</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p class="mut">Chưa có kết nối nào.</p>'}</section>`;
  }
  function eventForm(sid) {
    const b = openDlg('Ghi sự kiện', `<form class="as-fg hts-form" novalidate><label class="as-f"><span class="fx-lbl">Loại sự kiện</span><select class="fx-in" name="kind">${opts(M.evKinds, 'Nâng cấp')}</select></label>${dateField('day', tdIso(), 'Ngày')}
      <label class="as-f wide"><span class="fx-lbl">Nội dung *</span><textarea class="fx-in as-ta" name="text" rows="3" maxlength="1000" placeholder="VD: Nâng cấp lên phiên bản 2.1, thêm phân hệ báo cáo"></textarea></label><div class="fx-err wide" id="evErr" role="alert"></div>
      <div class="fx-form-acts wide"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Ghi</button></div></form>`, { wide: true });
    dateInit(b); b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    b.querySelector('form').onsubmit = async ev => { ev.preventDefault(); const f = ev.target, d = Object.fromEntries(new FormData(f)); readDates(f, d); try { await req('POST', `/api/hts/systems/${sid}/events`, d); dlg.close(); toast('Đã ghi sự kiện'); render(true); } catch (x) { b.querySelector('#evErr').textContent = x.message; } };
  }
  async function linkForm(sid, link) {
    let all = []; try { all = (await req('GET', '/api/hts/systems')).items; } catch (x) { return toast(x.message, 'err'); }
    const mine = all.filter(s => s.canManage), from = link ? link.from_system_id : +sid || 0; if (!mine.length) return ask('Bạn chưa quản lý hệ thống nào để thêm kết nối.', { alert: true });
    const v = link || {}, extMode = link ? !link.to_system_id : false;
    const b = openDlg(link ? 'Sửa kết nối' : 'Thêm kết nối', `<form class="as-fg hts-form" novalidate>
      <label class="as-f wide"><span class="fx-lbl">Hệ thống nguồn *</span><select class="fx-in" name="from_system_id"${link || sid ? ' disabled' : ''}>${mine.map(s => `<option value="${s.id}"${s.id === from ? ' selected' : ''}>${e(s.code)} · ${e(s.name)}</option>`).join('')}</select></label>
      <label class="as-f"><span class="fx-lbl">Chiều (so với hệ thống nguồn)</span><select class="fx-in" name="direction">${opts(M.linkDirs, v.direction || 'Cung cấp')}</select></label>
      <label class="as-f"><span class="fx-lbl">Hình thức</span><select class="fx-in" name="kind">${opts(M.linkKinds, v.kind)}</select></label>
      <label class="as-f wide"><span class="fx-lbl">Đối tác là</span><select class="fx-in" id="lkTo"><option value="in"${extMode ? '' : ' selected'}>Hệ thống trong danh mục</option><option value="ext"${extMode ? ' selected' : ''}>Hệ thống ngoài (CSDL quốc gia, Cổng DVC quốc gia…)</option></select></label>
      <label class="as-f wide" id="lkIn"><span class="fx-lbl">Hệ thống đích *</span><select class="fx-in" name="to_system_id"><option value="">— Chọn —</option>${all.filter(s => s.id !== from).map(s => `<option value="${s.id}"${s.id === v.to_system_id ? ' selected' : ''}>${e(s.code)} · ${e(s.name)}</option>`).join('')}</select></label>
      <label class="as-f wide" id="lkExt" hidden><span class="fx-lbl">Tên hệ thống ngoài *</span><input class="fx-in" name="to_external" maxlength="200" value="${e(v.to_external || '')}" placeholder="VD: Cơ sở dữ liệu quốc gia về dân cư"></label>
      <label class="as-f wide"><span class="fx-lbl">Dữ liệu trao đổi</span><input class="fx-in" name="data" maxlength="500" value="${e(v.data || '')}" placeholder="VD: thông tin công dân, hồ sơ thủ tục"></label>
      <label class="as-f"><span class="fx-lbl">Trạng thái</span><select class="fx-in" name="status">${opts(M.linkStatuses, v.status || 'Đang hoạt động')}</select></label><label class="as-f"><span class="fx-lbl">Ghi chú</span><input class="fx-in" name="note" maxlength="500" value="${e(v.note || '')}"></label>
      <div class="fx-err wide" id="lkErr" role="alert"></div><div class="fx-form-acts wide"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Lưu</button></div></form>`, { wide: true });
    b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    const sync = () => { const ext = b.querySelector('#lkTo').value === 'ext'; b.querySelector('#lkIn').hidden = ext; b.querySelector('#lkExt').hidden = !ext; }; b.querySelector('#lkTo').onchange = sync; sync();
    b.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); const f = ev.target, d = Object.fromEntries(new FormData(f)); d.from_system_id = from; if (b.querySelector('#lkTo').value === 'ext') d.to_system_id = ''; else d.to_external = '';
      try { link ? await req('PATCH', '/api/hts/links/' + link.id, d) : await req('POST', '/api/hts/links', d); dlg.close(); toast('Đã lưu kết nối'); render(true); } catch (x) { b.querySelector('#lkErr').textContent = x.message; }
    };
  }
  async function vLinks() {
    const d = await req('GET', '/api/hts/links'), nm = x => x.id ? `<a href="#system/${x.id}"><b>${e(x.name)}</b></a>` : `<b>${e(x.name)}</b>${x.external ? ' <small class="mut">(ngoài)</small>' : ''}`;
    return `<div class="hts-bar"><button type="button" class="fx-btn pri" data-link-new-all><i class="fa-solid fa-plus"></i> Thêm kết nối</button></div><p class="hts-count">${num(d.items.length)} kết nối</p>${d.items.length ? `<div class="fx-card as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Từ</th><th>Chiều</th><th>Đến</th><th>Hình thức</th><th>Dữ liệu</th><th>Trạng thái</th></tr></thead><tbody>${d.items.map(l => `<tr data-linkrow="${l.id}"><td data-label="Từ">${nm(l.from)}</td><td data-label="Chiều"><i class="fa-solid ${DIR_ICON[l.direction]}"></i> ${e(l.direction)}</td><td data-label="Đến">${nm(l.to)}</td><td data-label="Hình thức">${e(l.kind)}</td><td data-label="Dữ liệu">${e(l.data)}</td><td data-label="Trạng thái">${chip(l.status, TONE_K[l.status])}</td></tr>`).join('')}</tbody></table></div>` : empty('diagram-project', 'Chưa có kết nối nào', 'Mở một hệ thống và bấm "Thêm kết nối", hoặc bấm nút phía trên.')}`;
  }
  function vImport() {
    return `<div class="as-imps"><div class="fx-card"><h3 class="as-h3"><i class="fa-solid fa-server"></i> Danh mục hệ thống — nhập từ Excel</h3><p class="mut as-p">Tải file mẫu, điền mỗi hệ thống một dòng (chỉ cột <b>Tên</b> là bắt buộc), rồi thả file vào đây. Có xem trước từng dòng; chưa ghi gì cho tới khi bạn xác nhận.</p>
        <div class="as-toolbar"><a class="fx-btn" href="/api/hts/import/template" download><i class="fa-solid fa-download"></i> Tải file Excel mẫu</a></div>
        <div class="as-drop" data-xl><span class="cloud"><i class="fa-solid fa-cloud-arrow-up"></i></span><h4>Kéo thả file Excel vào đây</h4><p>hoặc bấm nút bên dưới để chọn từ máy</p><button type="button" class="fx-btn" data-choose><i class="fa-regular fa-folder-open"></i> Chọn tệp</button><small>Chỉ nhận định dạng .xlsx</small></div></div>
      <div class="fx-card"><h3 class="as-h3"><i class="fa-solid fa-circle-info"></i> Lưu ý khi điền</h3><div class="as-how">
        <div><i class="fa-solid fa-building"></i><span>Hệ thống mới thuộc <b>${e(M.homeName)}</b> (chủ quản: <b>${e(M.legalName)}</b>).</span></div>
        <div><i class="fa-solid fa-list-check"></i><span>Cột Loại, Trạng thái, Nơi đặt, Đối tượng phải đúng tên trong danh mục có sẵn.</span></div>
        <div><i class="fa-solid fa-clone"></i><span>Dòng trùng tên ở cùng đơn vị sẽ <em>bị bỏ qua</em>, không ghi đè.</span></div>
        <div><i class="fa-solid fa-shield-halved ok"></i><span>Không ghi mật khẩu hay tài khoản quản trị vào file — chỉ ghi nơi cất giữ ở cột Ghi chú.</span></div></div></div></div>`;
  }
  /** Nhập Excel: xem trước trong hộp thoại (như QLTS) → Ghi */
  async function impPreview(f) {
    if (!/\.xlsx$/i.test(f.name)) return toast('Chỉ nhận file .xlsx', 'err');
    const b = openDlg('Nhập hệ thống từ Excel', `<div class="as-imp"><div id="xlMain"><div class="fx-loading"><i class="fa-solid fa-spinner fa-spin"></i> Đang đọc file...</div></div><div class="fx-err" id="xlErr" role="alert"></div>
      <div class="fx-form-acts"><button type="button" class="fx-btn big" data-close>Đóng</button><button type="button" class="fx-btn big pri" id="xlGo" disabled><i class="fa-solid fa-floppy-disk"></i> Ghi vào danh mục</button></div></div>`, { wide: true });
    b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    const main = b.querySelector('#xlMain'), go = b.querySelector('#xlGo'), err = b.querySelector('#xlErr'), buf = await f.arrayBuffer(), post = q => fetch('/api/hts/import' + q, { method: 'POST', headers: { 'X-Requested-With': 'qlcv', 'Content-Type': 'application/octet-stream' }, body: buf }).then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Lỗi ' + r.status); return d; });
    const tbl = (cols, rows) => `<div class="as-tw as-scroll"><table class="as-table"><thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
    try {
      const d = await post('');
      main.innerHTML = `<div class="as-file"><span class="fi"><i class="fa-solid fa-file-excel"></i></span><div><b>${e(f.name)}</b><small>Đã đọc xong</small></div></div>
        <div class="as-istats"><div class="fx-card as-kpi"><small>Dòng trong file</small><b>${num(d.total)}</b></div><div class="fx-card as-kpi s"><small>Sẽ ghi</small><b>${num(d.ready.length)}</b></div><div class="fx-card as-kpi ${d.skipped.length ? 'd' : ''}"><small>Bỏ qua</small><b>${num(d.skipped.length)}</b></div></div>
        ${d.skipped.length ? `<div class="as-coll on"><button type="button" class="as-collh"><i class="fa-solid fa-chevron-down"></i> ${d.skipped.length} dòng bị bỏ qua</button><div class="as-collb">${tbl(['Dòng', 'Hệ thống', 'Lý do'], d.skipped.map(x => `<tr><td>${x.line}</td><td>${e(x.name)}</td><td>${e(x.reason)}</td></tr>`).join(''))}</div></div>` : ''}
        ${d.ready.length ? `<div class="as-coll${d.skipped.length ? '' : ' on'}"><button type="button" class="as-collh"><i class="fa-solid fa-chevron-down"></i> ${d.ready.length} dòng sẽ được ghi</button><div class="as-collb">${tbl(['Dòng', 'Hệ thống', 'Loại', 'Trạng thái'], d.ready.slice(0, 100).map(x => `<tr><td>${x.line}</td><td><b>${e(x.name)}</b></td><td>${e(x.kind)}</td><td>${st(x.status)}</td></tr>`).join(''))}</div></div>` : ''}
        ${d.skipped.length && d.ready.length ? '<p class="as-hint"><i class="fa-solid fa-circle-info"></i> Các dòng bị bỏ qua sẽ không được ghi; các dòng hợp lệ vẫn được ghi.</p>' : ''}`;
      main.querySelectorAll('.as-collh').forEach(h => { h.onclick = () => h.parentNode.classList.toggle('on'); });
      go.disabled = !d.ready.length; go.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> Ghi vào danh mục${d.ready.length ? ` (${num(d.ready.length)})` : ''}`;
    } catch (x) { main.innerHTML = `<div class="as-file bad"><span class="fi"><i class="fa-solid fa-triangle-exclamation"></i></span><div><b>${e(f.name)}</b><small>${e(x.message)}</small></div></div>`; }
    go.onclick = async () => { go.disabled = true; err.textContent = ''; try { const r = await post('?apply=1'); dlg.close(); toast(`Đã ghi ${num(r.ready.length)} hệ thống`); location.hash = 'systems'; if (location.hash === '#systems') render(true); } catch (x) { err.textContent = x.message; go.disabled = false; } };
  }

  // ============ Đợt 3 (Lần 291): An toàn thông tin theo cấp độ + lỗ hổng ============
  const TONE_AT = { 'Đã phê duyệt': 'ok', 'Đã trình thẩm định': 'info', 'Đang lập': 'info', 'Cần cập nhật': 'warn', 'Chưa lập': 'grey' }, TONE_V = { 'Mới': 'warn', 'Đang khắc phục': 'info', 'Đã khắc phục': 'ok', 'Chấp nhận rủi ro': 'grey' };
  const atst = s => chip(s, TONE_AT[s]), vst = s => chip(s, TONE_V[s]), lvl = n => n ? chip('Cấp ' + n, n >= 4 ? 'bad' : n === 3 ? 'warn' : 'info') : '<span class="mut">—</span>';
  const RESULT_TONE = { 'Đạt': 'ok', 'Đạt, có khuyến nghị': 'warn', 'Chưa đạt': 'bad' };
  function atttHtml(s) {
    const a = s.attt, m = s.can.manage; a.vulns.forEach(v => VMAP.set(v.id, { ...v, system_name: s.name }));
    const cyc = a.cycle_months ? `chu kỳ <b>${a.cycle_months} tháng</b>` : 'chưa có chu kỳ (chưa có cấp độ được phê duyệt)';
    const next = a.next_audit ? `${chip(vn(a.next_audit), a.next_audit < tdIso() ? 'bad' : 'info')}` : '<span class="mut">chưa xác định</span>';
    const audits = a.audits.length ? `<div class="as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Ngày</th><th>Loại</th><th>Đơn vị thực hiện</th><th>Phạm vi</th><th>Kết luận</th><th></th></tr></thead><tbody>${a.audits.map(x => `<tr><td data-label="Ngày">${vn(x.day)}</td><td data-label="Loại">${e(x.kind)}</td><td data-label="Đơn vị">${e(x.executor)}</td><td data-label="Phạm vi">${e(x.scope)}</td><td data-label="Kết luận">${chip(x.result, RESULT_TONE[x.result])}${x.note ? `<small class="hts-sub">${e(x.note)}</small>` : ''}</td><td data-label="">${m ? `<button type="button" class="fx-ibtn" data-audit-del="${x.id}" aria-label="Xóa"><i class="fa-solid fa-trash"></i></button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">Chưa ghi lần kiểm tra, đánh giá nào.</p>';
    const vulns = a.vulns.length ? `<div class="as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Lỗ hổng / điểm yếu</th><th>Mức độ</th><th>Hạn</th><th>Trạng thái</th></tr></thead><tbody>${a.vulns.map(v => `<tr data-vuln="${v.id}" tabindex="0"><td data-label="Lỗ hổng"><b>${e(v.title)}</b>${v.cve ? `<small class="hts-sub">${e(v.cve)}</small>` : ''}</td><td data-label="Mức độ">${lv(v.level)}</td><td data-label="Hạn">${v.due_day ? chip(vn(v.due_day), v.overdue ? 'bad' : 'grey') : '—'}</td><td data-label="Trạng thái">${vst(v.status)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="mut">Chưa ghi lỗ hổng nào.</p>';
    return `<section class="fx-card"><div class="hts-secth"><h2 class="as-h2"><i class="fa-solid fa-shield-halved"></i> An toàn thông tin theo cấp độ</h2>${m ? '<button type="button" class="fx-btn sm" data-attt-edit><i class="fa-solid fa-pen"></i> Cập nhật hồ sơ</button>' : ''}</div>
      <dl class="hts-dl"><div><dt>Cấp độ được phê duyệt</dt><dd>${lvl(a.level_approved)}${a.level_proposed && a.level_proposed !== a.level_approved ? ` <small class="mut">(đề xuất: cấp ${a.level_proposed})</small>` : ''}</dd></div><div><dt>Hồ sơ đề xuất cấp độ</dt><dd>${atst(a.status)}</dd></div>
        ${a.decision_no || a.decision_day ? `<div><dt>Quyết định phê duyệt</dt><dd>${e(a.decision_no)} ${a.decision_day ? '· ' + vn(a.decision_day) : ''}</dd></div>` : ''}${a.approver ? `<div><dt>Cơ quan phê duyệt</dt><dd>${e(a.approver)}</dd></div>` : ''}${a.appraiser ? `<div><dt>Cơ quan thẩm định</dt><dd>${e(a.appraiser)}</dd></div>` : ''}${a.reviewed_day ? `<div><dt>Rà soát gần nhất</dt><dd>${vn(a.reviewed_day)}</dd></div>` : ''}
        <div><dt>Kiểm tra, đánh giá tới</dt><dd>${next} <small class="mut">${cyc}</small></dd></div>${a.note ? `<div><dt>Ghi chú</dt><dd>${e(a.note)}</dd></div>` : ''}</dl></section>
      <section class="fx-card"><div class="hts-secth"><h2 class="as-h2">Kiểm tra, đánh giá ATTT</h2>${m ? '<button type="button" class="fx-btn sm" data-audit-new><i class="fa-solid fa-plus"></i> Ghi lần kiểm tra</button>' : ''}</div>${audits}</section>
      <section class="fx-card"><div class="hts-secth"><h2 class="as-h2">Lỗ hổng &amp; điểm yếu</h2>${m ? '<button type="button" class="fx-btn sm" data-vuln-new><i class="fa-solid fa-plus"></i> Thêm lỗ hổng</button>' : ''}</div>${vulns}</section>`;
  }
  function atttForm(s) {
    const a = s.attt, lv5 = (name, cur, blank) => `<select class="fx-in" name="${name}">${[0, 1, 2, 3, 4, 5].map(n => `<option value="${n}"${n === (cur || 0) ? ' selected' : ''}>${n ? 'Cấp độ ' + n : blank}</option>`).join('')}</select>`;
    const b = openDlg('Hồ sơ cấp độ an toàn thông tin', `<form class="as-fg hts-form" novalidate><p class="as-hint wide"><i class="fa-solid fa-scale-balanced"></i> Theo quy định về bảo đảm an toàn hệ thống thông tin theo cấp độ: lập hồ sơ đề xuất cấp độ, thẩm định, phê duyệt. Ghi lại để theo dõi và nhắc kiểm tra, đánh giá định kỳ.</p>
      <label class="as-f"><span class="fx-lbl">Cấp độ đề xuất</span>${lv5('level_proposed', a.level_proposed, '— Chưa đề xuất —')}</label><label class="as-f"><span class="fx-lbl">Cấp độ được phê duyệt</span>${lv5('level_approved', a.level_approved, '— Chưa được phê duyệt —')}</label>
      <label class="as-f wide"><span class="fx-lbl">Trạng thái hồ sơ</span><select class="fx-in" name="status">${opts(M.atStatuses, a.status)}</select></label>
      <label class="as-f"><span class="fx-lbl">Số quyết định phê duyệt</span><input class="fx-in" name="decision_no" maxlength="120" value="${e(a.decision_no)}"></label>${dateField('decision_day', a.decision_day, 'Ngày quyết định')}
      <label class="as-f"><span class="fx-lbl">Cơ quan thẩm định</span><input class="fx-in" name="appraiser" maxlength="200" value="${e(a.appraiser)}"></label><label class="as-f"><span class="fx-lbl">Cơ quan phê duyệt</span><input class="fx-in" name="approver" maxlength="200" value="${e(a.approver)}"></label>
      ${dateField('reviewed_day', a.reviewed_day, 'Rà soát hồ sơ gần nhất')}<label class="as-f wide"><span class="fx-lbl">Ghi chú</span><textarea class="fx-in as-ta" name="note" rows="2" maxlength="1000">${e(a.note)}</textarea></label>
      <div class="fx-err wide" id="atErr" role="alert"></div><div class="fx-form-acts wide"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Lưu</button></div></form>`, { wide: true });
    dateInit(b); b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    b.querySelector('form').onsubmit = async ev => { ev.preventDefault(); const f = ev.target, d = Object.fromEntries(new FormData(f)); readDates(f, d); try { await req('PUT', `/api/hts/systems/${s.id}/attt`, d); dlg.close(); toast('Đã lưu hồ sơ'); render(true); } catch (x) { b.querySelector('#atErr').textContent = x.message; } };
  }
  function auditForm(sid) {
    const b = openDlg('Ghi lần kiểm tra, đánh giá ATTT', `<form class="as-fg hts-form" novalidate>${dateField('day', tdIso(), 'Ngày kiểm tra *')}<label class="as-f"><span class="fx-lbl">Loại</span><select class="fx-in" name="kind">${opts(M.auditKinds, 'Định kỳ')}</select></label>
      <label class="as-f wide"><span class="fx-lbl">Đơn vị thực hiện</span><input class="fx-in" name="executor" maxlength="200" placeholder="VD: đơn vị chuyên trách ATTT được chỉ định"></label><label class="as-f wide"><span class="fx-lbl">Phạm vi</span><input class="fx-in" name="scope" maxlength="500"></label>
      <label class="as-f"><span class="fx-lbl">Kết luận</span><select class="fx-in" name="result">${opts(M.auditResults, 'Đạt')}</select></label><label class="as-f wide"><span class="fx-lbl">Ghi chú</span><textarea class="fx-in as-ta" name="note" rows="2" maxlength="1000"></textarea></label>
      <p class="as-hint wide"><i class="fa-solid fa-circle-info"></i> Hạn kiểm tra tới được tính từ ngày này theo chu kỳ của cấp độ và hiện trên Lịch công tác.</p><div class="fx-err wide" id="auErr" role="alert"></div>
      <div class="fx-form-acts wide"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Ghi</button></div></form>`, { wide: true });
    dateInit(b); b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    b.querySelector('form').onsubmit = async ev => { ev.preventDefault(); const f = ev.target, d = Object.fromEntries(new FormData(f)); readDates(f, d); try { await req('POST', `/api/hts/systems/${sid}/audits`, d); dlg.close(); toast('Đã ghi'); render(true); } catch (x) { b.querySelector('#auErr').textContent = x.message; } };
  }
  async function vulnForm(sid, v) {
    let sysSel = '';
    if (!sid && !v) { let items = []; try { items = (await req('GET', '/api/hts/systems')).items.filter(s => s.canManage); } catch (x) { return toast(x.message, 'err'); } if (!items.length) return ask('Bạn chưa quản lý hệ thống nào để ghi lỗ hổng.', { alert: true }); sysSel = `<label class="as-f wide"><span class="fx-lbl">Hệ thống *</span><select class="fx-in" name="system_id">${items.map(s => `<option value="${s.id}">${e(s.code)} · ${e(s.name)}</option>`).join('')}</select></label>`; }
    const x = v || {};
    const b = openDlg(v ? 'Lỗ hổng / điểm yếu' : 'Thêm lỗ hổng / điểm yếu', `<form class="as-fg hts-form" novalidate>${sysSel}<label class="as-f wide"><span class="fx-lbl">Mô tả *</span><textarea class="fx-in as-ta" name="title" rows="2" maxlength="300">${e(x.title || '')}</textarea></label>
      <label class="as-f"><span class="fx-lbl">Mức độ</span><select class="fx-in" name="level">${opts(M.inLevels, x.level || 'Trung bình')}</select></label><label class="as-f"><span class="fx-lbl">Mã CVE (nếu có)</span><input class="fx-in" name="cve" maxlength="40" value="${e(x.cve || '')}" placeholder="CVE-2024-0000"></label>
      <label class="as-f"><span class="fx-lbl">Nguồn</span><select class="fx-in" name="source">${opts(M.vSources, x.source)}</select></label>${dateField('due_day', x.due_day, 'Hạn khắc phục')}
      ${v ? `<label class="as-f"><span class="fx-lbl">Trạng thái</span><select class="fx-in" name="status">${opts(M.vStatuses, x.status)}</select></label>` : ''}<label class="as-f wide"><span class="fx-lbl">Phương án khắc phục</span><textarea class="fx-in as-ta" name="solution" rows="2" maxlength="1000">${e(x.solution || '')}</textarea></label>
      ${v && x.task_id ? `<p class="as-hint wide"><i class="fa-solid fa-list-check"></i> Đã chuyển thành <a href="tasks.html?task=${x.task_id}">nhiệm vụ #${x.task_id}</a>.</p>` : ''}<div class="fx-err wide" id="vuErr" role="alert"></div>
      <div class="fx-form-acts wide">${v ? '<button type="button" class="fx-btn danger" data-vdel><i class="fa-solid fa-trash"></i></button>' : ''}${v && !x.task_id ? '<button type="button" class="fx-btn" data-vtask><i class="fa-solid fa-list-check"></i> Chuyển thành nhiệm vụ</button>' : ''}<button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Lưu</button></div></form>`, { wide: true });
    dateInit(b); b.querySelectorAll('[data-close]').forEach(y => { y.onclick = () => dlg.close(); });
    b.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); const f = ev.target, d = Object.fromEntries(new FormData(f)); readDates(f, d);
      try { v ? await req('PATCH', '/api/hts/vulns/' + v.id, d) : await req('POST', `/api/hts/systems/${sid || d.system_id}/vulns`, d); dlg.close(); toast('Đã lưu'); render(true); } catch (y) { b.querySelector('#vuErr').textContent = y.message; }
    };
    const dl = b.querySelector('[data-vdel]'); if (dl) dl.onclick = async () => { if (await ask('Xóa lỗ hổng này?', { danger: true, ok: 'Xóa' })) { try { await req('DELETE', '/api/hts/vulns/' + v.id); dlg.close(); render(true); } catch (y) { toast(y.message, 'err'); } } };
    const tk = b.querySelector('[data-vtask]'); if (tk) tk.onclick = () => { dlg.close(); toTask({ id: v.id, code: 'lỗ hổng', system_name: v.system_name || '', title: v.title, level: v.level, _ep: `/api/hts/vulns/${v.id}/to-task`, _after: () => render(true) }); };
  }
  async function vAttt() {
    const d = await req('GET', '/api/hts/attt'), card = (icon, n, t, cls, href) => `<a class="fx-card hts-stat ${cls || ''}" href="${href}"><span class="hts-sic"><i class="fa-solid ${icon}"></i></span><b>${num(n)}</b><small>${t}</small></a>`;
    const lv = [5, 4, 3, 2, 1, 0].filter(n => d.byLevel[n]).map(n => `<div class="hts-li">${n ? lvl(n) : chip('Chưa có cấp độ', 'grey')}<em>${num(d.byLevel[n])}</em></div>`).join('') || '<p class="mut">Chưa có hệ thống nào.</p>';
    const tb = d.rows.length ? `<div class="fx-card as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Hệ thống</th><th>Cấp độ</th><th>Hồ sơ</th><th>Quyết định</th><th>Kiểm tra tới</th><th>Lỗ hổng mở</th></tr></thead><tbody>${d.rows.map(r => `<tr data-sys="${r.system_id}" tabindex="0"><td data-label="Hệ thống"><b>${e(r.name)}</b><small class="hts-sub">${e(r.code)} · ${e(r.owner)}</small></td><td data-label="Cấp độ">${lvl(r.level_approved)}</td><td data-label="Hồ sơ">${atst(r.status)}</td><td data-label="Quyết định">${e(r.decision_no)}${r.decision_day ? `<small class="hts-sub">${vn(r.decision_day)}</small>` : ''}</td><td data-label="Kiểm tra tới">${r.next_audit ? chip(vn(r.next_audit), r.audit_late ? 'bad' : 'grey') : '<span class="mut">—</span>'}</td><td data-label="Lỗ hổng mở">${r.open_vulns ? chip(String(r.open_vulns) + (r.hot_vulns ? ' (' + r.hot_vulns + ' cao)' : ''), r.hot_vulns ? 'bad' : 'warn') : '<span class="mut">—</span>'}</td></tr>`).join('')}</tbody></table></div>` : empty('shield-halved', 'Chưa có hệ thống nào bạn xem đầy đủ được');
    const cfg = M.canConfig ? `<section class="fx-card" style="margin-top:16px"><h2 class="as-h2">Chu kỳ kiểm tra, đánh giá (tháng) — quản trị hệ thống đặt theo văn bản còn hiệu lực</h2><form class="hts-cyc" id="cycForm">${[1, 2, 3, 4, 5].map(n => `<label class="as-f"><span class="fx-lbl">Cấp độ ${n}</span><input class="fx-in" name="c${n}" type="number" min="0" max="120" value="${d.cycles[n]}"></label>`).join('')}<button class="fx-btn pri">Lưu chu kỳ</button></form><p class="mut" style="margin:8px 0 0">0 = không nhắc. Giá trị mặc định tạm: cấp 1–2: 24, cấp 3–4: 12, cấp 5: 12 — <b>cần đối chiếu văn bản gốc</b> (Nghị định 85/2016/NĐ-CP, Thông tư 12/2022/TT-BTTTT hoặc văn bản thay thế).</p></section>` : '';
    return `<div class="hts-stats">${card('fa-shield-halved', d.total, 'Hệ thống đang theo dõi', '', '#systems')}${card('fa-file-circle-exclamation', d.noDossier, 'Chưa có hồ sơ cấp độ được phê duyệt', d.noDossier ? 'warn' : 'ok', '#attt')}${card('fa-clock', d.overdueAudit, 'Quá hạn kiểm tra, đánh giá', d.overdueAudit ? 'bad' : 'ok', '#attt')}${card('fa-bug', d.openVulns, 'Lỗ hổng chưa khắc phục' + (d.hotVulns ? ` (${d.hotVulns} cao)` : ''), d.hotVulns ? 'bad' : d.openVulns ? 'warn' : 'ok', '#vulns')}</div>
      <div class="hts-bar"><span class="hts-count" style="margin:0 auto 0 0">Xuất báo cáo (Excel):</span><a class="fx-btn" href="/api/hts/export?kind=systems" download><i class="fa-solid fa-file-excel"></i> Danh mục + cấp độ</a><a class="fx-btn" href="/api/hts/export?kind=vulns" download><i class="fa-solid fa-file-excel"></i> Lỗ hổng</a><a class="fx-btn" href="/api/hts/export?kind=incidents" download><i class="fa-solid fa-file-excel"></i> Sự cố</a></div>
      <div class="as-cols"><section class="fx-card"><h2 class="as-h2">Hệ thống theo cấp độ</h2>${lv}</section><section class="fx-card"><h2 class="as-h2">Hồ sơ cấp độ</h2>${Object.entries(d.byStatus).map(([s, n]) => `<div class="hts-li">${atst(s)}<em>${num(n)}</em></div>`).join('') || '<p class="mut">—</p>'}</section></div>
      <h2 class="as-h2" style="margin:18px 0 8px">Tình trạng từng hệ thống</h2>${tb}${cfg}`;
  }
  async function vVulns() {
    const d = await req('GET', '/api/hts/vulns?' + new URLSearchParams({ status: VU.status, level: VU.level })); d.items.forEach(v => VMAP.set(v.id, v));
    return `<div class="hts-bar"><select class="fx-in" id="vuSt" aria-label="Trạng thái">${[['open', 'Chưa khắc phục'], ['', 'Tất cả'], ...M.vStatuses.map(s => [s, s])].map(([val, l]) => `<option value="${val}"${val === VU.status ? ' selected' : ''}>${l}</option>`).join('')}</select><select class="fx-in" id="vuLv" aria-label="Mức độ">${opts(M.inLevels, VU.level, 'Mọi mức độ')}</select>${M.canCreate ? '<button type="button" class="fx-btn pri" data-vuln-new-all><i class="fa-solid fa-plus"></i> Thêm lỗ hổng</button>' : ''}</div>
      <p class="hts-count">${num(d.total)} lỗ hổng</p>${d.items.length ? `<div class="fx-card as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Lỗ hổng</th><th>Hệ thống</th><th>Mức độ</th><th>Hạn</th><th>Trạng thái</th></tr></thead><tbody>${d.items.map(v => `<tr data-vuln="${v.id}" tabindex="0"><td data-label="Lỗ hổng"><b>${e(v.title)}</b>${v.cve ? `<small class="hts-sub">${e(v.cve)}</small>` : ''}</td><td data-label="Hệ thống">${e(v.system_name)}</td><td data-label="Mức độ">${lv(v.level)}</td><td data-label="Hạn">${v.due_day ? chip(vn(v.due_day), v.overdue ? 'bad' : 'grey') : '—'}</td><td data-label="Trạng thái">${vst(v.status)}</td></tr>`).join('')}</tbody></table></div>` : empty('shield-heart', 'Không có lỗ hổng nào', 'Ghi lỗ hổng, điểm yếu từ kiểm tra, đánh giá hoặc cảnh báo của cơ quan chức năng để theo dõi khắc phục.')}`;
  }
  const VU = { status: 'open', level: '' }, VMAP = new Map();

  // ============ Ô chọn người có GÕ TÌM (Lần 293): gõ tên hoặc tên đăng nhập, không phải cuộn cả nghìn dòng ============
  const foldU = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase();
  const uLabel = u => u ? `${u.name} (${u.username})` : '';
  /** HTML ô chọn người: ô gõ + ô ẩn name=<name> giữ id người đã chọn (rỗng = chưa chọn) */
  const userPick = (name, id, ph = 'Gõ tên hoặc tên đăng nhập…') => `<span class="hts-up" data-up><input class="fx-in" data-upq type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" autocomplete="off" spellcheck="false" placeholder="${e(ph)}" value="${e(uLabel(M.users.find(x => x.id === +id)))}"><input type="hidden" name="${e(name)}" value="${id ? +id : ''}"><span class="hts-uplist" role="listbox" hidden></span></span>`;
  (function bindUserPick() {
    const close = root => { root.querySelectorAll('.hts-uplist').forEach(l => { l.hidden = true; }); root.querySelectorAll('[data-upq]').forEach(i => i.setAttribute('aria-expanded', 'false')); };
    const draw = box => {
      const inp = box.querySelector('[data-upq]'), list = box.querySelector('.hts-uplist'), k = foldU(inp.value.trim()), used = new Set([...(box.closest('form') || document).querySelectorAll('input[type=hidden]')].filter(h => h !== box.querySelector('input[type=hidden]') && /^p_user$/.test(h.name)).map(h => +h.value));
      const hit = (k ? M.users.filter(u => foldU(u.name + ' ' + u.username).includes(k)) : M.users).filter(u => !used.has(u.id)).slice(0, 8);
      list.innerHTML = hit.length ? hit.map((u, i) => `<button type="button" role="option" data-uid="${u.id}"${i === 0 ? ' class="on"' : ''}><b>${e(u.name)}</b><small>${e(u.username)}</small></button>`).join('') : '<small class="mut">Không có ai khớp.</small>';
      list.hidden = false; inp.setAttribute('aria-expanded', 'true');
    };
    const pick = (box, u) => { const inp = box.querySelector('[data-upq]'); box.querySelector('input[type=hidden]').value = u.id; inp.value = uLabel(u); box.querySelector('.hts-uplist').hidden = true; inp.setAttribute('aria-expanded', 'false'); inp.dispatchEvent(new Event('change', { bubbles: true })); };
    document.addEventListener('input', ev => { const inp = ev.target.closest && ev.target.closest('[data-upq]'); if (!inp) return; const box = inp.closest('[data-up]'); box.querySelector('input[type=hidden]').value = ''; draw(box); });
    document.addEventListener('focusin', ev => { const inp = ev.target.closest && ev.target.closest('[data-upq]'); if (inp && !inp.value) draw(inp.closest('[data-up]')); });
    document.addEventListener('pointerdown', ev => { const b = ev.target.closest && ev.target.closest('.hts-uplist button[data-uid]'); if (b) { ev.preventDefault(); const box = b.closest('[data-up]'); pick(box, M.users.find(u => u.id === +b.dataset.uid)); return; }
      document.querySelectorAll('.hts-uplist:not([hidden])').forEach(l => { if (!l.closest('[data-up]').contains(ev.target)) { l.hidden = true; l.parentNode.querySelector('[data-upq]').setAttribute('aria-expanded', 'false'); } }); }, true);
    document.addEventListener('focusout', ev => { const inp = ev.target.closest && ev.target.closest('[data-upq]'); if (!inp) return; setTimeout(() => { const box = inp.closest('[data-up]'); if (!box) return; const h = box.querySelector('input[type=hidden]'); if (!h.value) inp.value = ''; else inp.value = uLabel(M.users.find(u => u.id === +h.value)); box.querySelector('.hts-uplist').hidden = true; }, 160); });
    document.addEventListener('keydown', ev => {
      const inp = ev.target.closest && ev.target.closest('[data-upq]'); if (!inp) return; const box = inp.closest('[data-up]'), list = box.querySelector('.hts-uplist'), items = [...list.querySelectorAll('button[data-uid]')], i = items.findIndex(b => b.classList.contains('on'));
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); if (list.hidden) draw(box); const n = items.length ? (i + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length : -1; items.forEach((b, j) => b.classList.toggle('on', j === n)); if (items[n]) items[n].scrollIntoView({ block: 'nearest' }); }
      else if (ev.key === 'Enter' && !list.hidden && items.length) { ev.preventDefault(); ev.stopPropagation(); pick(box, M.users.find(u => u.id === +items[Math.max(i, 0)].dataset.uid)); }
      else if (ev.key === 'Escape' && !list.hidden) { ev.stopPropagation(); list.hidden = true; }
    }, true);
  })();

  // ============ Ô gõ + gợi ý xổ xuống (Lần 351, cùng kiểu ô "Nơi mua" của QLCT: css .fx-combo trong fin.css) ============
  // strict: chỉ nhận mục trong danh sách (chủ quản, đơn vị vận hành) — id nằm ở ô ẩn; gõ dở rồi rời ô thì trả lại mục đã chọn trước đó.
  // không strict: gõ tự do, danh sách chỉ là gợi ý (nhà cung cấp).
  const foldC = x => String(x ?? '').normalize('NFC').split('').map(c => c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().charAt(0) || c).join('');
  const markC = (name, q) => {
    const n = String(name).normalize('NFC'), fl = foldC(n), toks = foldC(q).split(/\s+/).filter(Boolean), on = new Array(n.length).fill(false);
    if (fl.length !== n.length || !toks.length) return e(n);
    toks.forEach(t => { for (let i = fl.indexOf(t); i >= 0; i = fl.indexOf(t, i + t.length)) for (let k = i; k < i + t.length; k++) on[k] = true; });
    let h = '', i = 0; while (i < n.length) { let j = i; while (j < n.length && on[j] === on[i]) j++; h += on[i] ? `<mark>${e(n.slice(i, j))}</mark>` : e(n.slice(i, j)); i = j; } return h;
  };
  function combo(inp, m, getList, o = {}) {
    let items = [], cur = -1; const hid = o.hidden;
    const hide = () => { m.hidden = true; cur = -1; inp.setAttribute('aria-expanded', 'false'); };
    const show = (open, all) => {
      const key = all ? '' : foldC(inp.value).replace(/\s+/g, ' ').trim(), toks = key.split(' ').filter(Boolean), out = [];
      getList().forEach((x, i) => { const fl = x._f || (x._f = foldC(x.name + ' ' + (x.up || ''))), fn = x._n || (x._n = foldC(x.name)); if (!toks.every(t => fl.includes(t))) return; out.push({ x, i, r: fn.startsWith(key) ? 0 : (' ' + fn).includes(' ' + key) ? 1 : 2 }); });
      items = out.sort((a, b) => a.r - b.r || a.i - b.i).map(z => z.x).filter(x => o.strict || foldC(x.name) !== key).slice(0, o.strict ? 80 : 8);
      if (!items.length) { if (o.strict && key) { m.innerHTML = '<small class="mut" style="display:block;padding:10px 12px">Không có đơn vị nào khớp.</small>'; m.hidden = false; } else hide(); return; }
      const selId = hid ? +hid.value : 0;
      m.innerHTML = items.map((x, i) => `<button type="button" role="option" data-i="${i}"${i === cur || (cur < 0 && selId && x.id === selId) ? ' class="on"' : ''}><i class="fa-solid fa-${o.icon || 'building'}"></i><span>${markC(x.name, all ? '' : inp.value)}${o.strict ? `<small class="cm-sub">${x.up ? e(x.up) : (x.level ? 'Cấp ' + x.level : '')}</small>` : ''}</span>${o.strict ? '' : `<small>${x.n ? x.n + ' hệ thống' : 'đã lưu'}</small>`}</button>`).join('');
      m.hidden = false; inp.setAttribute('aria-expanded', 'true'); if (open) m.scrollIntoView({ block: 'nearest' });
      const sel = m.querySelector('.on'); if (sel && all) sel.scrollIntoView({ block: 'nearest' });
    };
    const pick = i => { const x = items[i]; inp.value = x.name; if (hid) { hid.value = x.id; inp.dataset.lastId = x.id; inp.dataset.lastName = x.name; } hide(); inp.dispatchEvent(new Event('change', { bubbles: true })); };
    inp.addEventListener('focus', () => { cur = -1; if (o.strict) inp.select(); show(true, o.strict); });
    inp.addEventListener('input', () => { cur = -1; if (hid) hid.value = ''; show(true); });
    inp.addEventListener('blur', () => {
      hide(); if (!hid || hid.value) return;
      const k = foldC(inp.value).replace(/\s+/g, ' ').trim(), hit = k && getList().filter(x => foldC(x.name) === k);
      if (hit && hit.length === 1) { inp.value = hit[0].name; hid.value = hit[0].id; inp.dataset.lastId = hit[0].id; inp.dataset.lastName = hit[0].name; }
      else { inp.value = inp.dataset.lastName || ''; hid.value = inp.dataset.lastId || ''; }   // gõ dở / không khớp → giữ mục đã chọn trước
    });
    inp.addEventListener('keydown', ev => {
      if (m.hidden) { if (ev.key === 'ArrowDown') { ev.preventDefault(); show(true, o.strict); } return; }
      if (!items.length) { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); hide(); } return; }
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); const was = m.querySelector('.on'); cur = cur < 0 && was ? +was.dataset.i : cur; cur = (cur + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; m.querySelectorAll('button').forEach((x, j) => x.classList.toggle('on', j === cur)); m.querySelector('.on').scrollIntoView({ block: 'nearest' }); }
      else if (ev.key === 'Enter') { const on = m.querySelector('.on'); if (on) { ev.preventDefault(); pick(+on.dataset.i); } }
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); hide(); }
    });
    m.addEventListener('mousedown', ev => { ev.preventDefault(); const x = ev.target.closest('button[data-i]'); if (x) pick(+x.dataset.i); });
  }

  // ============ Hộp thêm / sửa hệ thống ============
  function sysForm(row) {
    const v = row || {}, ownerList = [...M.owners]; if (row && !ownerList.some(o => o.id === v.owner_node_id)) ownerList.push({ id: v.owner_node_id, name: v.owner, level: 0 });
    const nodeBox = (name, cur, list, label) => { const c = list.find(n => n.id === cur) || {}; return `<div class="as-f"><span class="fx-lbl">${label}</span><div class="fx-combo"><input class="fx-in" data-nc="${name}" value="${e(c.name || '')}" data-last-id="${c.id || ''}" data-last-name="${e(c.name || '')}" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" placeholder="Gõ tên đơn vị để tìm…"><input type="hidden" name="${name}" value="${c.id || ''}"><div class="fx-combo-m" role="listbox" hidden></div></div></div>`; };
    const pRow = p => `<div class="hts-prow">${userPick('p_user', p && p.user_id, 'Người trong hệ thống: gõ tên…')}
      <input class="fx-in" name="p_name" placeholder="Tên (nếu ngoài hệ thống)" value="${e(p && !p.user_id ? p.name : '')}" maxlength="120"><select class="fx-in" name="p_role" aria-label="Vai trò">${opts(M.peopleRoles, p && p.role)}</select><input class="fx-in" name="p_phone" placeholder="Điện thoại" value="${e(p ? p.phone : '')}" maxlength="30"><button type="button" class="fx-ibtn" data-rm aria-label="Bỏ dòng"><i class="fa-solid fa-xmark"></i></button></div>`;
    const vRow = x => `<div class="hts-prow v"><input class="fx-in" name="v_name" placeholder="Tên đơn vị *" value="${e(x ? x.name : '')}" maxlength="200"><select class="fx-in" name="v_role" aria-label="Vai trò">${opts(M.vendorRoles, x && x.role)}</select><input class="fx-in" name="v_no" placeholder="Số hợp đồng" value="${e(x ? x.contract_no : '')}" maxlength="80">
      <span class="as-dt hts-dt"><input class="fx-in" name="v_end" data-date inputmode="numeric" placeholder="Hạn HĐ" maxlength="10" autocomplete="off" value="${e(vn(x ? x.contract_end : ''))}"><button type="button" class="as-dt-b" aria-label="Chọn ngày hết hạn hợp đồng" tabindex="-1"><i class="fa-regular fa-calendar"></i></button></span><input class="fx-in" name="v_contact" placeholder="Đầu mối" value="${e(x ? x.contact : '')}" maxlength="120"><input class="fx-in" name="v_phone" placeholder="Điện thoại" value="${e(x ? x.phone : '')}" maxlength="30"><button type="button" class="fx-btn-x fx-ibtn" data-rm aria-label="Bỏ dòng"><i class="fa-solid fa-xmark"></i></button></div>`;
    const b = openDlg(row ? 'Sửa hệ thống' : 'Thêm hệ thống', `<form class="as-fg hts-form" novalidate>
      <label class="as-f wide"><span class="fx-lbl">Tên hệ thống *</span><input class="fx-in" name="name" required maxlength="200" value="${e(v.name || '')}" placeholder="VD: Cổng thông tin điện tử Sở"></label>
      <label class="as-f"><span class="fx-lbl">Tên viết tắt</span><input class="fx-in" name="short_name" maxlength="60" value="${e(v.short_name || '')}"></label>
      <label class="as-f"><span class="fx-lbl">Loại hệ thống</span><select class="fx-in" name="kind">${opts(M.kinds, v.kind)}</select></label>
      <label class="as-f"><span class="fx-lbl">Trạng thái</span><select class="fx-in" name="status">${opts(M.statuses, v.status || 'Vận hành')}</select></label>
      <label class="as-f"><span class="fx-lbl">Đối tượng sử dụng</span><select class="fx-in" name="users_scope">${opts(M.scopes, v.users_scope, '— Chưa chọn —')}</select></label>
      ${nodeBox('owner_node_id', v.owner_node_id || (M.owners.find(o => o.id === M.home) || M.owners[M.owners.length - 1] || {}).id, ownerList, 'Chủ quản <i class="fa-solid fa-circle-info" title="Cơ quan pháp nhân chủ sở hữu và vận hành hệ thống. Chọn cấp trên nếu muốn gán cho cấp trên."></i>')}
      <label class="as-f"><span class="fx-lbl">Hình thức</span><select class="fx-in" name="supply">${opts(M.supplies || [], v.supply, '— Chưa chọn —')}</select></label>
      <div class="as-f"><span class="fx-lbl">Nhà cung cấp</span><div class="fx-combo"><input class="fx-in" name="supplier" maxlength="200" autocomplete="off" value="${e(v.supplier || '')}" placeholder="VD: VNPT Ninh Bình — gõ mới sẽ được nhớ"><div class="fx-combo-m" role="listbox" hidden></div></div></div>
      <div class="as-f"><span class="fx-lbl">Nơi đặt</span><div class="fx-combo"><input class="fx-in" name="hosting" maxlength="100" autocomplete="off" value="${e(v.hosting || '')}" placeholder="VD: Trung tâm dữ liệu tỉnh — gõ mới sẽ được nhớ"><div class="fx-combo-m" role="listbox" hidden></div></div></div>
      ${dateField('go_live', v.go_live, 'Đưa vào vận hành')}${dateField('retired', v.retired, 'Ngừng vận hành')}
      <label class="as-f"><span class="fx-lbl">Bảo trì định kỳ</span><select class="fx-in" name="maint_every">${M.maintOptions.map(n => `<option value="${n}"${n === (v.maint_every || 0) ? ' selected' : ''}>${n ? 'Mỗi ' + n + ' tháng' : 'Không định kỳ'}</option>`).join('')}</select></label>${dateField('maint_next', v.maint_next, 'Lần bảo trì tới')}
      <label class="as-f wide"><span class="fx-lbl">Chức năng chính</span><textarea class="fx-in as-ta" name="purpose" rows="2" maxlength="1000">${e(v.purpose || '')}</textarea></label>
      <label class="as-f wide"><span class="fx-lbl">Địa chỉ truy cập (mỗi dòng một địa chỉ)</span><textarea class="fx-in as-ta" name="url" rows="2" maxlength="500">${e(v.url || '')}</textarea></label>
      <label class="as-f wide"><span class="fx-lbl">Ghi chú</span><textarea class="fx-in as-ta" name="note" rows="2" maxlength="2000" placeholder="VD: mật khẩu quản trị cất ở két phòng CĐS">${e(v.note || '')}</textarea></label>
      <p class="as-hint wide"><i class="fa-solid fa-shield-halved"></i> Không nhập mật khẩu hay tài khoản quản trị vào đây — chỉ ghi nơi cất giữ.</p>
      <fieldset class="hts-set wide"><legend>Cán bộ phụ trách / đầu mối</legend><div id="pBox">${(v.people || []).map(pRow).join('')}</div><button type="button" class="fx-btn sm" data-add-p><i class="fa-solid fa-plus"></i> Thêm người</button></fieldset>
      <fieldset class="hts-set wide"><legend>Hợp đồng với nhà cung cấp (chi tiết, nếu cần)</legend><div id="vBox">${(v.vendors || []).map(vRow).join('')}</div><button type="button" class="fx-btn sm" data-add-v><i class="fa-solid fa-plus"></i> Thêm nhà cung cấp</button></fieldset>
      <fieldset class="hts-set wide"><legend>Chạy trên tài sản (Quản lý tài sản)</legend><div class="hts-chips" id="aBox"></div><input class="fx-in" id="aQ" placeholder="Gõ mã hoặc tên tài sản để tìm…" autocomplete="off"><div class="hts-pick" id="aList" hidden></div></fieldset>
      <div class="fx-err wide" id="sysErr" role="alert"></div>
      <div class="fx-form-acts wide"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Lưu</button></div></form>`, { wide: true });
    const assets = new Map((v.assets || []).map(a => [a.id, a])), box = b.querySelector('#aBox'), paintA = () => { box.innerHTML = [...assets.values()].map(a => `<span class="hts-ch">${e(a.code)} · ${e(a.name)} <button type="button" class="fx-ibtn" data-arm="${a.id}" aria-label="Bỏ"><i class="fa-solid fa-xmark"></i></button></span>`).join('') || '<small class="mut">Chưa liên kết.</small>'; }; paintA();
    const dtInit = () => dateInit(b);   // ô ngày mới thêm (hạn hợp đồng của dòng nhà cung cấp) cũng được dựng lịch
    dtInit(); b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    b.querySelectorAll('[data-nc]').forEach(inp => combo(inp, inp.parentNode.querySelector('.fx-combo-m'), () => inp.dataset.nc === 'owner_node_id' ? ownerList : M.nodes, { strict: true, icon: 'building', hidden: inp.parentNode.querySelector('input[type=hidden]') }));
    { const sp = b.querySelector('[name=supplier]'); combo(sp, sp.parentNode.querySelector('.fx-combo-m'), () => M.suppliers || [], { icon: 'handshake' }); }
    { const hp = b.querySelector('[name=hosting]'); combo(hp, hp.parentNode.querySelector('.fx-combo-m'), () => M.hostings || [], { icon: 'server' }); }
    b.addEventListener('click', ev => {
      const t = ev.target.closest('button'); if (!t) return;
      if (t.matches('[data-add-p]')) { b.querySelector('#pBox').insertAdjacentHTML('beforeend', pRow(null)); enhance(b.querySelector('#pBox')); }
      else if (t.matches('[data-add-v]')) { b.querySelector('#vBox').insertAdjacentHTML('beforeend', vRow(null)); enhance(b.querySelector('#vBox')); dtInit(); }
      else if (t.matches('[data-rm]')) t.closest('.hts-prow').remove();
      else if (t.matches('[data-arm]')) { assets.delete(+t.dataset.arm); paintA(); }
      else if (t.matches('[data-pick]')) { const a = JSON.parse(t.dataset.pick); assets.set(a.id, a); paintA(); b.querySelector('#aList').hidden = true; b.querySelector('#aQ').value = ''; }
    });
    let tm = 0; b.querySelector('#aQ').addEventListener('input', ev => { clearTimeout(tm); tm = setTimeout(async () => { const q = ev.target.value.trim(), l = b.querySelector('#aList'); if (q.length < 2) { l.hidden = true; return; }
      try { const r = await req('GET', '/api/hts/asset-pick?q=' + encodeURIComponent(q)); l.innerHTML = r.length ? r.map(a => `<button type="button" data-pick='${e(JSON.stringify(a))}'><b>${e(a.code)}</b> ${e(a.name)}</button>`).join('') : '<small class="mut">Không có tài sản khớp (hoặc bạn chưa được phân nhóm tài sản).</small>'; l.hidden = false; } catch { l.hidden = true; } }, 250); });
    b.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); const f = ev.target, go = f.querySelector('.pri'), err = b.querySelector('#sysErr'); err.textContent = '';
      if (!f.elements.owner_node_id.value) { err.textContent = 'Hãy chọn chủ quản trong danh sách gợi ý.'; f.querySelector('[data-nc="owner_node_id"]').focus(); return; }
      const data = Object.fromEntries([...new FormData(f)].filter(([k]) => !/^(p|v)_/.test(k))); readDates(f, data);
      data.people = [...f.querySelectorAll('.hts-prow:not(.v)')].map(r => ({ user_id: +r.querySelector('[name=p_user]').value || null, name: r.querySelector('[name=p_name]').value, role: r.querySelector('[name=p_role]').value, phone: r.querySelector('[name=p_phone]').value }));
      data.vendors = [...f.querySelectorAll('.hts-prow.v')].map(r => { const o = readDates(r, {}); return { name: r.querySelector('[name=v_name]').value, role: r.querySelector('[name=v_role]').value, contract_no: r.querySelector('[name=v_no]').value, contract_end: o.v_end || '', contact: r.querySelector('[name=v_contact]').value, phone: r.querySelector('[name=v_phone]').value }; });
      data.assets = [...assets.keys()];
      try { go.disabled = true; const r = row ? await req('PATCH', '/api/hts/systems/' + row.id, data) : await req('POST', '/api/hts/systems', data); dlg.close(); toast(row ? 'Đã lưu hệ thống' : 'Đã thêm hệ thống'); try { const m2 = await req('GET', '/api/hts/meta'); M.suppliers = m2.suppliers; M.hostings = m2.hostings; } catch { /* gợi ý cũ vẫn dùng được */ } location.hash = 'system/' + r.id; if (row) render(true); }
      catch (x) { err.textContent = x.message; go.disabled = false; }
    };
  }

  // ============ Sự cố ============
  async function vIncidents() {
    const d = await req('GET', '/api/hts/incidents?' + new URLSearchParams({ status: INC.status, level: INC.level }));
    return `<div class="hts-bar"><select class="fx-in" id="incSt" aria-label="Trạng thái">${[['open', 'Đang mở'], ['', 'Tất cả'], ...M.inStatuses.map(s => [s, s])].map(([val, l]) => `<option value="${val}"${val === INC.status ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <select class="fx-in" id="incLv" aria-label="Mức độ">${opts(M.inLevels, INC.level, 'Mọi mức độ')}</select><button type="button" class="fx-btn pri" data-inc-new><i class="fa-solid fa-plus"></i> Báo sự cố</button></div>
      <p class="hts-count">${num(d.total)} sự cố</p>${d.items.length ? incList(d.items, true) : empty('shield-heart', INC.status === 'open' ? 'Không có sự cố đang mở' : 'Không có sự cố nào', 'Gặp sự cố ở hệ thống, bấm "Báo sự cố".')}`;
  }
  const dtLocal = ms => { const d = new Date(ms || Date.now()), p = n => String(n).padStart(2, '0'); return { day: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}:${p(d.getMinutes())}` }; };
  async function incNew(sysId) {
    let items = []; try { items = (await req('GET', '/api/hts/systems')).items; } catch (x) { return toast(x.message, 'err'); }
    if (!items.length) return ask('Chưa có hệ thống nào bạn thấy được để báo sự cố.', { alert: true });
    const now = dtLocal();
    const b = openDlg('Báo sự cố', `<form class="as-fg hts-form" novalidate>
      <label class="as-f wide"><span class="fx-lbl">Hệ thống *</span><select class="fx-in" name="system_id">${items.map(s => `<option value="${s.id}"${s.id === +sysId ? ' selected' : ''}>${e(s.code)} · ${e(s.name)}</option>`).join('')}</select></label>
      <label class="as-f wide"><span class="fx-lbl">Tiêu đề sự cố *</span><input class="fx-in" name="title" required maxlength="200" placeholder="VD: Cổng thông tin không truy cập được"></label>
      <label class="as-f"><span class="fx-lbl">Mức độ ảnh hưởng</span><select class="fx-in" name="level">${opts(M.inLevels, 'Trung bình')}</select></label>
      <label class="as-f"><span class="fx-lbl">Loại sự cố</span><select class="fx-in" name="kind">${opts(M.inKinds, 'Khác')}</select></label>
      ${dateField('day', now.day, 'Phát sinh ngày')}<label class="as-f"><span class="fx-lbl">Lúc</span><input class="fx-in" name="time" type="time" value="${now.time}"></label>
      <label class="as-f wide"><span class="fx-lbl">Ảnh hưởng (ai, bao nhiêu người)</span><textarea class="fx-in as-ta" name="impact" rows="2" maxlength="1000"></textarea></label>
      <div class="fx-err wide" id="incErr" role="alert"></div><div class="fx-form-acts wide"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Gửi báo cáo</button></div></form>`, { wide: true });
    dateInit(b); b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    b.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); const f = ev.target, d = Object.fromEntries(new FormData(f)), err = b.querySelector('#incErr'), go = f.querySelector('.pri'); readDates(f, d);
      d.started_at = d.day && d.time ? new Date(`${d.day}T${d.time}`).getTime() : null; delete d.day; delete d.time;
      try { go.disabled = true; const r = await req('POST', '/api/hts/incidents', d); dlg.close(); toast('Đã báo sự cố ' + r.code); location.hash = 'incident/' + r.id; if (location.hash === '#incident/' + r.id) openInc(r.id); } catch (x) { err.textContent = x.message; go.disabled = false; }
    };
  }
  async function openInc(id) {
    let r; try { r = await req('GET', '/api/hts/incidents/' + id); } catch (x) { return toast(x.message, 'err'); }
    const body = `<div class="hts-ihead">${lv(r.level)}${ist(r.status)}<span class="as-code">${e(r.code)}</span><a href="#system/${r.system_id}">${e(r.system_name)}</a></div>
      <dl class="hts-dl"><div><dt>Phát sinh</dt><dd>${dt(r.started_at)}</dd></div><div><dt>Phát hiện / báo</dt><dd>${dt(r.detected_at)} · ${e(r.reporter)}</dd></div>${r.resolved_at ? `<div><dt>Khắc phục xong</dt><dd>${dt(r.resolved_at)} <small>(${dur(r.minutes)})</small></dd></div>` : ''}<div><dt>Loại</dt><dd>${e(r.kind)}</dd></div>${r.assignee ? `<div><dt>Người xử lý</dt><dd>${e(r.assignee)}</dd></div>` : ''}${r.task_id ? `<div><dt>Nhiệm vụ</dt><dd><a href="tasks.html?task=${r.task_id}">Nhiệm vụ #${r.task_id}</a></dd></div>` : ''}</dl>
      ${r.canWork ? `<form class="as-fg hts-form" id="incForm" novalidate><label class="as-f"><span class="fx-lbl">Trạng thái</span><select class="fx-in" name="status">${opts(M.inStatuses, r.status)}</select></label><label class="as-f"><span class="fx-lbl">Mức độ</span><select class="fx-in" name="level">${opts(M.inLevels, r.level)}</select></label>
        <label class="as-f wide"><span class="fx-lbl">Người xử lý</span>${userPick('assignee_id', r.assignee_id, 'Chưa giao — gõ tên để chọn…')}</label>
        <label class="as-f wide"><span class="fx-lbl">Ảnh hưởng</span><textarea class="fx-in as-ta" name="impact" rows="2" maxlength="1000">${e(r.impact)}</textarea></label><label class="as-f wide"><span class="fx-lbl">Nguyên nhân</span><textarea class="fx-in as-ta" name="cause" rows="2" maxlength="1000">${e(r.cause)}</textarea></label>
        <label class="as-f wide"><span class="fx-lbl">Phương án / cách xử lý</span><textarea class="fx-in as-ta" name="solution" rows="2" maxlength="1000">${e(r.solution)}</textarea></label><div class="fx-form-acts wide">${r.task_id ? '' : '<button type="button" class="fx-btn" data-totask><i class="fa-solid fa-list-check"></i> Chuyển thành nhiệm vụ</button>'}<button class="fx-btn pri">Lưu</button></div></form>`
        : `<div class="hts-text"><h4>Ảnh hưởng</h4><p>${e(r.impact) || '—'}</p><h4>Nguyên nhân</h4><p>${e(r.cause) || '—'}</p><h4>Phương án xử lý</h4><p>${e(r.solution) || '—'}</p></div>`}
      <h3 class="hts-h3">Nhật ký xử lý</h3><ul class="hts-log">${r.log.map(l => `<li><time>${dt(l.at)}</time><b>${e(l.user)}</b> ${e(l.text)}</li>`).join('')}</ul>
      <form class="hts-logf" id="logForm"><input class="fx-in" name="text" maxlength="1000" placeholder="Ghi thêm một dòng vào nhật ký…" autocomplete="off"><button class="fx-btn pri">Ghi</button></form>
      <div class="fx-form-acts"><button type="button" class="fx-btn big" data-close>Đóng</button></div>`;
    const b = openDlg(r.title, body, { wide: true }); b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    const reload = () => { openInc(id); if (/^#(incidents|system)/.test(location.hash)) render(true); };
    const f = b.querySelector('#incForm'); if (f) f.onsubmit = async ev => { ev.preventDefault(); const d = Object.fromEntries(new FormData(f)); d.assignee_id = d.assignee_id || null; try { await req('PATCH', '/api/hts/incidents/' + id, d); toast('Đã lưu'); reload(); } catch (x) { toast(x.message, 'err'); } };
    b.querySelector('#logForm').onsubmit = async ev => { ev.preventDefault(); const t = ev.target.elements.text.value.trim(); if (!t) return; try { await req('POST', `/api/hts/incidents/${id}/log`, { text: t }); reload(); } catch (x) { toast(x.message, 'err'); } };
    const tt = b.querySelector('[data-totask]'); if (tt) tt.onclick = () => toTask(r);
  }
  async function toTask(r) {
    let meta; try { meta = await req('GET', '/api/tasks/meta'); } catch (x) { return toast(x.message, 'err'); }
    if (!meta.canCreate) return ask('Tài khoản của bạn chưa được tạo nhiệm vụ trên web.', { alert: true });
    const me = ME.id, ppl = meta.assignees || [], p2 = n => String(n).padStart(2, '0'), d7 = new Date(Date.now() + 7 * 864e5), dl = `${d7.getFullYear()}-${p2(d7.getMonth() + 1)}-${p2(d7.getDate())}`;
    const b = openDlg('Chuyển thành nhiệm vụ', `<form class="as-fg hts-form" novalidate><label class="as-f wide"><span class="fx-lbl">Nội dung nhiệm vụ *</span><textarea class="fx-in as-ta" name="task" rows="2" maxlength="2000">Xử lý ${r._ep ? 'lỗ hổng' : 'sự cố ' + e(r.code)} — ${e(r.system_name)}: ${e(r.title)}</textarea></label>
      <label class="as-f wide"><span class="fx-lbl">Người phụ trách</span><select class="fx-in" name="owner">${ppl.map(p => `<option value="${p.id}"${p.id === me ? ' selected' : ''}>${e(p.name)}${p.departmentName ? ' — ' + e(p.departmentName) : ''}</option>`).join('')}</select></label>
      ${dateField('deadline', dl, 'Hạn hoàn thành')}<label class="as-f"><span class="fx-lbl">Ưu tiên</span><select class="fx-in" name="priority">${opts(['Rất cao', 'Cao', 'Thường', 'Thấp'], r.level === 'Nghiêm trọng' ? 'Rất cao' : r.level === 'Cao' ? 'Cao' : 'Thường')}</select></label>
      <p class="as-hint wide"><i class="fa-solid fa-circle-info"></i> Nhiệm vụ được tạo ở Quản lý công việc và gắn với bản ghi này.</p><div class="fx-err wide" id="ttErr" role="alert"></div><div class="fx-form-acts wide"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Tạo nhiệm vụ</button></div></form>`, { wide: true });
    dateInit(b); b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    b.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); const f = ev.target, d = Object.fromEntries(new FormData(f)), err = b.querySelector('#ttErr'), go = f.querySelector('.pri'); readDates(f, d); let made = null;
      try { go.disabled = true; made = await req('POST', '/api/tasks', { task: d.task.trim(), owner_id: +d.owner, deadline: d.deadline || '', dl_hour: 17, priority: d.priority }); await req('POST', r._ep || `/api/hts/incidents/${r.id}/to-task`, { task_id: made.id }); dlg.close(); toast('Đã tạo nhiệm vụ'); r._after ? r._after() : openInc(r.id); }
      catch (x) { err.textContent = made ? 'Nhiệm vụ đã tạo (xem ở Quản lý công việc) nhưng chưa gắn được vào sự cố: ' + x.message : x.message; go.disabled = false; }
    };
  }

  // ============ Phân quyền Phụ trách HTTT ============
  const avatar = n => `<span class="hts-av" aria-hidden="true">${e(initials(n))}</span>`;
  async function vAccess() {
    const d = await req('GET', '/api/hts/access'), gs = d.grants, have = new Set(gs.map(g => g.user_id)); HAVE = have;
    const stat = (icon, n, t, cls) => `<div class="fx-card hts-stat ${cls || ''}"><span class="hts-sic"><i class="fa-solid ${icon}"></i></span><b>${n}</b><small>${t}</small></div>`;
    const row = g => `<li class="hts-who">${avatar(g.name)}<span class="n"><b>${e(g.name)}</b><small>${e(g.username)}${g.unit ? ' · ' + e(g.unit) : ''}</small><small>Phân ${g.by ? 'bởi ' + e(g.by) + ' · ' : ''}${vn(new Date(g.granted_at).toISOString().slice(0, 10))}</small></span><button type="button" class="fx-btn sm danger" data-revoke="${g.user_id}"><i class="fa-solid fa-user-minus"></i> Thu hồi</button></li>`;
    const lvl = (icon, t, who, can, cls) => `<div class="hts-lv ${cls || ''}"><span class="hts-sic"><i class="fa-solid ${icon}"></i></span><div><b>${t}</b><small class="hts-who-l">${who}</small><p>${can}</p></div></div>`;
    return `<div class="hts-stats hts-stats3">${stat('fa-user-shield', num(gs.length), 'Người được phân Phụ trách HTTT', gs.length ? 'ok' : '')}${stat('fa-user-tie', num(d.admins.length), 'Quản trị viên (mặc định có quyền)')}${stat('fa-building-shield', e(M.legalName || M.homeName || '—'), 'Phạm vi áp dụng', 'txt')}</div>
      <div class="hts-cols"><section class="fx-card"><h2 class="as-h2">Phụ trách HTTT</h2><p class="mut as-p">Người được phân sẽ thêm / sửa hệ thống, xử lý sự cố của cơ quan mình (và đơn vị trực thuộc). Gõ tên hoặc tên đăng nhập để tìm người.</p>
          <div class="hts-bar hts-grant">${userPick('grUser', 0, 'Gõ tên hoặc tên đăng nhập…')}<button type="button" class="fx-btn pri" data-grant><i class="fa-solid fa-user-plus"></i> Phân quyền</button></div>
          <h3 class="hts-h3">Danh sách được phân (${num(gs.length)})</h3>${gs.length ? `<ul class="hts-ul hts-wl">${gs.map(row).join('')}</ul>` : empty('user-shield', 'Chưa phân cho ai', 'Quản trị viên mặc định đã có quyền; phân thêm để người khác cùng quản lý hệ thống.')}</section>
        <div class="hts-side"><section class="fx-card"><h2 class="as-h2">Ai làm được gì</h2>
          ${lvl('fa-user-shield', 'Phụ trách HTTT / Quản trị viên', 'Được phân quyền', 'Thêm, sửa, xóa hệ thống; xử lý sự cố; ghi hồ sơ ATTT, lỗ hổng; nhập Excel.', 'ok')}
          ${lvl('fa-user-gear', 'Cán bộ phụ trách hệ thống', 'Được gán trong từng hệ thống', 'Xem đầy đủ thông tin hệ thống đó (nhà cung cấp, kết nối, ATTT, tệp đính kèm).', 'info')}
          ${lvl('fa-user', 'Người khác trong cơ quan', 'Còn lại', 'Xem thông tin cơ bản của hệ thống và báo sự cố.', '')}</section>
        <section class="fx-card"><h2 class="as-h2">Quản trị viên mặc định có quyền</h2>${d.admins.length ? `<div class="hts-chips">${d.admins.map(a => `<span class="hts-ch hts-chp" title="${e(a.unit)}">${avatar(a.name)}${e(a.name)}</span>`).join('')}</div>` : '<p class="mut">—</p>'}<small class="mut">Quyền theo vai trò quản trị, không cần phân.</small></section></div></div>`;
  }

  // ============ Điều khiển ============
  view.addEventListener('click', async ev => {
    const t = ev.target;
    const tr = t.closest('tr[data-sys]'); if (tr && !t.closest('a, button')) return void (location.hash = 'system/' + tr.dataset.sys);
    const ti = t.closest('tr[data-inc]'); if (ti && !t.closest('a, button')) return openInc(+ti.dataset.inc);
    if (t.closest('[data-new]')) return sysForm(null);
    if (t.closest('[data-inc-new]')) return incNew((view.dataset.v || '').startsWith('system') ? +(location.hash.split('/')[1] || 0) : 0);
    const sid = (location.hash.split('/')[1] || '');
    if (t.closest('[data-edit]')) return sysForm(await req('GET', '/api/hts/systems/' + sid));
    if (t.closest('[data-return]')) { if (await ask('Trả chủ quản về đơn vị vận hành của hệ thống này?', { ok: 'Trả lại' })) { try { await req('POST', `/api/hts/systems/${sid}/return`, {}); toast('Đã trả lại chủ quản'); render(true); } catch (x) { toast(x.message, 'err'); } } return; }
    if (t.closest('[data-del]')) { if (await ask('Xóa hệ thống này khỏi danh mục? (Sự cố cũ vẫn lưu trong CSDL.)', { danger: true, ok: 'Xóa' })) { try { await req('DELETE', '/api/hts/systems/' + sid); toast('Đã xóa'); location.hash = 'systems'; } catch (x) { toast(x.message, 'err'); } } return; }
    if (t.closest('[data-maint-done]')) { if (await ask('Ghi nhận đã bảo trì xong hôm nay và lùi lần bảo trì tiếp theo?', { ok: 'Đã bảo trì' })) { try { await req('POST', `/api/hts/systems/${sid}/maint-done`, {}); toast('Đã ghi bảo trì'); render(true); } catch (x) { toast(x.message, 'err'); } } return; }
    if (t.closest('[data-ev-new]')) return eventForm(sid);
    const ed = t.closest('[data-ev-del]'); if (ed) { if (await ask('Xóa sự kiện này khỏi lịch sử?', { danger: true, ok: 'Xóa' })) { try { await req('DELETE', '/api/hts/events/' + ed.dataset.evDel); render(true); } catch (x) { toast(x.message, 'err'); } } return; }
    if (t.closest('[data-link-new]')) return linkForm(sid);
    if (t.closest('[data-link-new-all]')) return linkForm(0);
    const le = t.closest('[data-link-edit]'); if (le) { const d = await req('GET', '/api/hts/links'); const l = d.items.find(x => x.id === +le.dataset.linkEdit); return l && linkForm(l.from_system_id, l); }
    const ld = t.closest('[data-link-del]'); if (ld) { if (await ask('Xóa kết nối này?', { danger: true, ok: 'Xóa' })) { try { await req('DELETE', '/api/hts/links/' + ld.dataset.linkDel); toast('Đã xóa kết nối'); render(true); } catch (x) { toast(x.message, 'err'); } } return; }
    if (t.closest('[data-attt-edit]')) return atttForm(await req('GET', '/api/hts/systems/' + sid));
    if (t.closest('[data-audit-new]')) return auditForm(sid);
    const adl = t.closest('[data-audit-del]'); if (adl) { if (await ask('Xóa lần kiểm tra này khỏi lịch sử?', { danger: true, ok: 'Xóa' })) { try { await req('DELETE', '/api/hts/audits/' + adl.dataset.auditDel); render(true); } catch (x) { toast(x.message, 'err'); } } return; }
    if (t.closest('[data-vuln-new]')) return vulnForm(sid);
    if (t.closest('[data-vuln-new-all]')) return vulnForm(0);
    const tv = t.closest('tr[data-vuln]'); if (tv) return vulnForm(0, VMAP.get(+tv.dataset.vuln));
    const fd = t.closest('[data-fdel]'); if (fd) { if (await ask('Xóa tệp này?', { danger: true, ok: 'Xóa' })) { try { await req('DELETE', '/api/files/' + fd.dataset.fdel); render(true); } catch (x) { toast(x.message, 'err'); } } return; }
    if (t.closest('[data-grant]')) { const u = +(view.querySelector('[name=grUser]') || {}).value; if (!u) return toast('Hãy gõ tên rồi chọn một người trong danh sách.', 'err'); if (HAVE.has(u)) return toast('Người này đã được phân quyền.', 'err'); try { await req('PUT', '/api/hts/grants', { user_id: u, on: true }); toast('Đã phân quyền'); render(true); } catch (x) { toast(x.message, 'err'); } return; }
    const rv = t.closest('[data-revoke]'); if (rv) { try { await req('PUT', '/api/hts/grants', { user_id: +rv.dataset.revoke, on: false }); toast('Đã thu hồi'); render(true); } catch (x) { toast(x.message, 'err'); } }
  });
  view.addEventListener('submit', async ev => { if (ev.target.id !== 'cycForm') return; ev.preventDefault(); const f = ev.target, c = {}; for (let n = 1; n <= 5; n++) c[n] = +f.elements['c' + n].value; try { await req('PUT', '/api/hts/config', { audit_months: c }); M.cycles = c; toast('Đã lưu chu kỳ'); render(true); } catch (x) { toast(x.message, 'err'); } });
  view.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.matches('tr[data-sys], tr[data-inc], tr[data-vuln]')) ev.target.click(); });
  view.addEventListener('input', ev => { if (ev.target.id === 'sysQ') { clearTimeout(view._t); view._t = setTimeout(() => { SYS.q = ev.target.value.trim(); drawSystems(); }, 250); } });
  view.addEventListener('change', async ev => {
    const t = ev.target;
    if (t.id === 'sysSt') { SYS.status = t.value; drawSystems(); } else if (t.id === 'sysKd') { SYS.kind = t.value; drawSystems(); } else if (t.id === 'incSt') { INC.status = t.value; render(true); } else if (t.id === 'incLv') { INC.level = t.value; render(true); } else if (t.id === 'vuSt') { VU.status = t.value; render(true); } else if (t.id === 'vuLv') { VU.level = t.value; render(true); }
    else if (t.id === 'htsFile' && t.files[0]) {
      const f = t.files[0], sid = location.hash.split('/')[1];
      try { const r = await fetch(`/api/hts/systems/${sid}/files?slot=&name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'X-Requested-With': 'qlcv', 'Content-Type': 'application/octet-stream' }, body: f }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Lỗi ' + r.status); toast('Đã tải tệp lên'); render(true); } catch (x) { toast(x.message, 'err'); }
    }
  });

  // ============ Điều hướng ============
  let busy = 0;
  async function renderAccount() {
    if (SettingsEmbed.mounted() && view.dataset.v === 'account') return;   // chỉ đổi mục bên trong (#account/notify…): trang Cài đặt tự xử lý
    $('fxTitle').textContent = SettingsEmbed.title(); document.title = SettingsEmbed.title() + ' · Quản lý hệ thống thông tin';
    document.querySelectorAll('#fxNav a, #fxBnav a, #htsMore a').forEach(a => a.classList.remove('on')); const mb = $('htsMoreB'); if (mb) mb.classList.remove('on'); $('fxNav').classList.remove('ind');   // không mục nào được chọn: ẩn vạch đang chọn
    const my = ++busy; view.innerHTML = '<div class="fx-loading"><i class="fa-solid fa-spinner fa-spin"></i> Đang tải…</div>'; view.dataset.v = 'account';
    try { await SettingsEmbed.mount(view, () => my === busy); if (my === busy) { view.classList.remove('fx-enter'); if (!UI.REDUCE) { void view.offsetWidth; view.classList.add('fx-enter'); } view.scrollTop = 0; } }
    catch (x) { if (my === busy) view.innerHTML = guardErr(x); }
  }
  async function render(keep) {
    const [v0, sub] = (location.hash.slice(1) || 'overview').split('/'); let v = TITLES[v0] ? v0 : 'overview';
    if (window.SettingsEmbed) { if (SettingsEmbed.isRoute(v0)) return renderAccount(); SettingsEmbed.dispose(); }   // Lần 342: Cài đặt tài khoản là một màn hình của chính khung này
    if (v === 'access' && !M.canGrant) v = 'overview'; if (v === 'import' && !M.canCreate) v = 'overview';
    if (v === 'new') { history.replaceState(null, '', '#systems'); v = 'systems'; if (M.canCreate) setTimeout(() => sysForm(null), 0); }
    if (v === 'incident-new') { history.replaceState(null, '', '#incidents'); v = 'incidents'; setTimeout(() => incNew(0), 0); }
    const tab = v === 'system' ? 'systems' : v;
    $('fxTitle').textContent = TITLES[v]; document.title = TITLES[v] + ' · Quản lý hệ thống thông tin';
    document.querySelectorAll('#fxNav a, #fxBnav a, #htsMore a').forEach(a => a.classList.toggle('on', a.dataset.v === tab)); const mb = $('htsMoreB'); if (mb) mb.classList.toggle('on', !['overview', 'systems', 'incidents', 'vulns'].includes(tab)); moveInd();
    const my = ++busy, y = view.scrollTop, key = v + (sub || '');
    if (!keep && view.dataset.v !== key) view.innerHTML = '<div class="fx-loading"><i class="fa-solid fa-spinner fa-spin"></i> Đang tải…</div>';
    try {
      const html = await ({ overview: vOverview, systems: vSystems, system: () => vSystem(+sub), links: vLinks, import: vImport, attt: vAttt, vulns: vVulns, incidents: vIncidents, incident: vIncidents, access: vAccess }[v === 'incident' ? 'incident' : v] || vOverview)();
      if (my !== busy) return; view.innerHTML = html; view.dataset.v = key; enhance(view); dateInit(view);
      view.classList.remove('fx-enter'); if (!UI.REDUCE && !keep) { void view.offsetWidth; view.classList.add('fx-enter'); } view.scrollTop = keep ? y : 0;
      if (v === 'systems') drawSystems();
      if (v === 'import') view.querySelectorAll('[data-xl]').forEach(z => UI.dropZone(z, impPreview, '.xlsx'));
    } catch (x) { if (my === busy) view.innerHTML = guardErr(x); }
  }
  function moveInd() {
    const nav = $('fxNav'), a = nav.querySelector('a.on'); if (!a || !a.offsetHeight) return;
    nav.style.setProperty('--ind-t', a.offsetTop + 'px'); nav.style.setProperty('--ind-h', a.offsetHeight + 'px'); nav.classList.add('ind');
    if (!nav.classList.contains('ready')) requestAnimationFrame(() => requestAnimationFrame(() => nav.classList.add('ready')));
  }
  addEventListener('resize', moveInd);
  addEventListener('hashchange', () => { const h = location.hash.slice(1); if (h.startsWith('incident/')) { const id = +h.split('/')[1]; if (id) { if (!/^incidents/.test(view.dataset.v || '')) { history.replaceState(null, '', '#incidents'); render().then(() => openInc(id)); } else openInc(id); return; } } render(); });

  (async () => {
    try { ME = (await req('GET', '/api/auth/me')).user; M = await req('GET', '/api/hts/meta'); } catch (x) { view.innerHTML = guardErr(x); return; }
    buildNav(); header();
    const h = location.hash.slice(1);
    if (h.startsWith('incident/')) { const id = +h.split('/')[1]; history.replaceState(null, '', '#incidents'); await render(); if (id) openInc(id); } else render();
  })();
})();
