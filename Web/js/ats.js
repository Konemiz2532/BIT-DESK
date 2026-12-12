// js/ats.js — Quản lý tài sản (taisan.html, Lần 196). Ứng dụng riêng giống QLCT (không dùng script QLCV): khung .fx-* + thành phần tự vẽ ở ats-ui.js. Dữ liệu qua /api/assets/* (Server/assets.js).
// Màn hình theo địa chỉ #: overview · cks[/stats|list|min] · device · other · import · units · access.
// Quyền do máy chủ quyết (assets.access); giao diện chỉ ẩn / khóa nút cho gọn. Mật khẩu chứng thư chỉ root và người đã nhập admin_key; quản trị viên (trừ root) không bao giờ.
(() => {
  'use strict';
  const { $, esc, req, toast, openDlg, dlg, ask, Gate, enhance, refresh, opts, dateField, dateInit, readDates, vn, suggest, dropZone, pill, tone, when, num, pager } = UI;
  const view = $('fxView');
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${UI.two(d.getMonth() + 1)}-${UI.two(d.getDate())}`; };
  const G = {
    cks: { label: 'Chữ ký số', full: 'Chứng thư chữ ký số', icon: 'fa-certificate', sec: true },
    device: { label: 'Thiết bị điện tử', full: 'Thiết bị điện tử', icon: 'fa-laptop' },
    other: { label: 'Tài sản khác', full: 'Tài sản khác', icon: 'fa-chair' }
  };
  const TITLES = { overview: 'Tổng quan', cks: 'Chữ ký số', device: 'Thiết bị điện tử', other: 'Tài sản khác', stock: 'Kiểm kê', depr: 'Khấu hao', import: 'Nhập từ Excel', units: 'Cơ quan quản lý trực tiếp', access: 'Phân quyền nhóm', account: 'Cài đặt' };
  const CKS_FORM = [['name', 'Tên chứng thư số *', 'text'], ['device', 'Mã thiết bị', 'text'], ['code', 'Mã CTS', 'text'], ['issuer', 'Đơn vị cấp', 'select'], ['doc', 'Số văn bản đề nghị', 'text'], ['doc_date', 'Ngày văn bản đề nghị', 'date'],
    ['received', 'Thời gian nhận', 'date'], ['handover', 'Thời gian bàn giao', 'date'], ['manager', 'Cơ quan quản lý trực tiếp', 'manager'], ['type', 'Loại thiết bị', 'select'],
    ['state', 'Tình trạng', 'select'], ['hstate', 'Thay đổi về bàn giao', 'select'], ['password', 'Mật khẩu thiết bị', 'password'], ['note', 'Ghi chú', 'textarea']];
  let ME = null, A = null;   // tài khoản; quyền QLTS (/api/assets/me)
  const groups = () => ['cks', 'device', 'other'].filter(g => A.groups[g]);
  const fd = s => vn(s);
  const docText = x => [x.doc, x.doc_date ? 'ngày ' + fd(x.doc_date) : ''].filter(Boolean).join(' ');   // "<số> ngày <dd/mm/yyyy>" — một cột văn bản đề nghị ở danh sách

  // ============ Khung: menu, tiêu đề, đầu trang ============
  function buildNav() {
    const gs = groups(), a = (v, icon, t, lock) => `<a href="#${v}" data-v="${v}"><i class="fa-solid ${icon}"></i> ${t}${lock ? ' <i class="fa-solid fa-lock lk" title="Nhóm nhạy cảm: chỉ người được phân"></i>' : ''}</a>`;
    $('fxNav').innerHTML = a('overview', 'fa-table-cells-large', 'Tổng quan') + '<div class="as-sep">Tài sản</div>' + gs.map(g => a(g, G[g].icon, G[g].label, G[g].sec)).join('')
      + (A.groups.device || A.groups.other ? '<div class="as-sep">Nghiệp vụ</div>' + a('stock', 'fa-clipboard-check', 'Kiểm kê') + a('depr', 'fa-chart-line', 'Khấu hao') : '') + '<div class="as-sep">Quản lý</div>' + a('import', 'fa-file-import', 'Nhập Excel') + (A.groups.cks ? a('units', 'fa-building', 'Cơ quan quản lý trực tiếp') : '') + (A.canAssign ? a('access', 'fa-user-shield', 'Phân quyền') : '');
    const more = [['overview', 'fa-table-cells-large', 'Tổng quan'], ...gs.slice(0, 3).map(g => [g, G[g].icon, G[g].label]), ['more', 'fa-ellipsis', 'Thêm']];
    $('fxBnav').innerHTML = more.map(([v, i, t]) => v === 'more' ? `<button type="button" data-more class="as-bn"><i class="fa-solid ${i}"></i>${t}</button>` : `<a href="#${v}" data-v="${v}"><i class="fa-solid ${i}"></i>${t.replace('Thiết bị điện tử', 'Thiết bị').replace('Tài sản khác', 'Khác')}</a>`).join('');
    $('fxBnav').querySelector('[data-more]').onclick = () => {
      const b = openDlg('Thêm', `<div class="as-more">${[(A.groups.device || A.groups.other) && ['stock', 'fa-clipboard-check', 'Kiểm kê'], (A.groups.device || A.groups.other) && ['depr', 'fa-chart-line', 'Khấu hao'], ['import', 'fa-file-import', 'Nhập Excel'], A.groups.cks && ['units', 'fa-building', 'Cơ quan quản lý trực tiếp'], A.canAssign && ['access', 'fa-user-shield', 'Phân quyền']].filter(Boolean)
        .map(([v, i, t]) => `<a class="fx-btn big" href="#${v}" data-close><i class="fa-solid ${i}"></i> ${t}</a>`).join('')}${A.groups.cks ? '<a class="fx-btn big" href="https://docs.google.com/forms/d/e/1FAIpQLSet0KrDj5kRnZjHsn-5sVIKjzSzAsixzJ8F2P4EEGyWp2X98A/viewform" target="_blank" rel="noopener"><i class="fa-solid fa-sim-card"></i> Kích hoạt SIMPKI</a>' : ''}<a class="fx-btn big" href="index.html"><i class="fa-solid fa-arrow-left"></i> Về Quản lý công việc</a></div>`);
      b.querySelectorAll('[data-close]').forEach(x => x.addEventListener('click', () => dlg.close()));
    };
    $('asSimpki').hidden = !A.groups.cks;
  }
  const initials = n => String(n || '?').trim().split(/\s+/).slice(-2).map(w => w[0]).join('').toUpperCase().slice(0, 2) || '?';
  // ============ Nút cộng nổi góc dưới bên phải (tròn, như QLCV / QLHTTT): Thêm chứng thư · thiết bị · tài sản khác ============
  function buildFab() {
    if ($('htsFab')) return;
    const it = [A.groups.cks && ['cks', 'fa-certificate', 'Thêm chứng thư số'], A.groups.device && ['device', 'fa-laptop', 'Thêm thiết bị'], A.groups.other && ['other', 'fa-chair', 'Thêm tài sản khác']].filter(Boolean);
    if (!it.length) return;
    const w = document.createElement('div'); w.id = 'htsFab'; w.className = 'hts-fab';
    w.innerHTML = '<div class="hts-fab-scrim"></div><div class="hts-fab-menu" role="menu">' + it.map(([k, i, t]) => `<button type="button" class="hts-fab-act" data-fab="${k}" role="menuitem"><i class="fa-solid ${i}"></i><span>${t}</span></button>`).join('')
      + '</div><button type="button" class="hts-fab-btn" aria-label="Thêm nhanh" aria-expanded="false" aria-haspopup="menu"><i class="fa-solid fa-plus"></i></button>';
    document.body.append(w);
    const set = on => { w.classList.toggle('open', on); w.querySelector('.hts-fab-btn').setAttribute('aria-expanded', on); };
    w.querySelector('.hts-fab-btn').onclick = () => set(!w.classList.contains('open')); w.querySelector('.hts-fab-scrim').onclick = () => set(false);
    w.querySelectorAll('[data-fab]').forEach(b => { b.onclick = () => { set(false); if (b.dataset.fab === 'cks') ctsForm(); else assetForm(b.dataset.fab); }; });
    addEventListener('hashchange', () => set(false)); document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && w.classList.contains('open')) set(false); });
  }
  function header() {
    const n = ME.fullName || ME.username; $('fxAv').textContent = initials(n); if (window.Switcher) Switcher.mount('qlts', ME); $('fxName').textContent = n;
    $('fxSub').textContent = A.assetCode ? `Mã tài sản: ${A.assetCode}` : ''; $('fxDate').textContent = new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
    // Sáng / Tối: cùng nút huy hiệu BIT như QLCV (app.js); Tin nhắn + Thông báo: dùng lại Inbox (account.js) và MiniChat (minichat.js)
    const tb = document.createElement('button'); tb.type = 'button'; tb.id = 'btnTheme'; tb.className = 'hdr-icon as-ic';
    tb.innerHTML = '<span class="bit-tg" aria-hidden="true"><span class="bit-knob"><svg viewBox="0 0 24 24"><path d="M12 3.5 L14.4 9.6 L20.5 12 L14.4 14.4 L12 20.5 L9.6 14.4 L3.5 12 L9.6 9.6 Z" fill="#FAF9F5"/></svg></span><span class="bit-bar"></span></span><span class="bit-ic" aria-hidden="true">' + (typeof Bit !== 'undefined' ? Bit.statusIcon() : '') + '</span>';
    const paint = () => { const d = Theme.isDark(); tb.dataset.mode = d ? 'dark' : 'light'; tb.title = d ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'; tb.setAttribute('aria-label', tb.title); };
    tb.onclick = () => Theme.set(Theme.isDark() ? 'light' : 'dark', tb); window.addEventListener('themechange', paint); paint(); $('asThemeHost').replaceWith(tb);
    buildFab();
    Account.init(new Api());   // ảnh đại diện + menu tài khoản + Thông báo + Tin nhắn + phiên đăng nhập: đúng mã của QLCV
    $('fxFind').addEventListener('keydown', ev => {
      if (ev.key !== 'Enter') return; const q = ev.target.value.trim(), g = ['device', 'other', 'cks'].find(x => A.groups[x]);
      if (!g) return; if (g === 'cks') { C.q = q; C.page = 1; } else { L[g].q = q; L[g].page = 1; }
      const target = g === 'cks' ? 'cks/list' : g; if (location.hash.slice(1) === target) render(); else location.hash = target;
    });
  }
  const guardErr = e => `<div class="fx-empty"><i class="fa-solid fa-triangle-exclamation"></i>${esc(e.message)}</div>`;
  const empty = (icon, t, sub) => `<div class="fx-empty as-empty"><i class="fa-solid ${String(icon).split(' ').map(c => (c.startsWith('fa-') ? c : 'fa-' + c)).join(' ')}" aria-hidden="true"></i><b>${esc(t)}</b>${sub ? `<p>${esc(sub)}</p>` : ''}</div>`;

  // ============ Tổng quan ============
  async function vOverview() {
    const d = await req('GET', '/api/assets/summary'), e = esc;
    const sum = g => (d.groups[g] || []).reduce((s, x) => s + x.n, 0), cnt = (g, ...st) => (d.groups[g] || []).filter(x => st.includes(String(x.status || '').toUpperCase())).reduce((s, x) => s + x.n, 0);
    const card = g => {
      const t = sum(g), main = { cks: ['Đã bàn giao', cnt('cks', 'ĐÃ BÀN GIAO')], device: ['Đã cấp phát', cnt('device', 'ĐÃ CẤP PHÁT')], other: ['Đang sử dụng', cnt('other', 'ĐANG SỬ DỤNG')] }[g];
      const alert = { cks: [cnt('cks', 'CHỜ THU HỒI'), 'chờ thu hồi'], device: [cnt('device', 'HỎNG', 'ĐANG SỬA / BẢO HÀNH'), 'hỏng / đang sửa'], other: [cnt('other', 'CẦN SỬA'), 'cần sửa'] }[g];
      const top = [...(d.groups[g] || [])].sort((a, b) => b.n - a.n).slice(0, 3);
      return `<a class="fx-card as-gcard" href="#${g}"><div class="as-gh"><span class="as-gic ${g}"><i class="fa-solid ${G[g].icon}"></i></span><div><b>${G[g].full}</b><small>${num(t)} ${g === 'cks' ? 'chứng thư' : 'tài sản'}</small></div></div>
        <div class="as-prog"><p>${main[0]}: <b>${num(main[1])}</b> / ${num(t)}</p><div class="fx-bar"><i style="width:${t ? Math.round(main[1] / t * 100) : 0}%"></i></div></div>
        <div class="as-tags">${top.map(x => `${pill(x.status || 'CHƯA CÓ')}<em>${num(x.n)}</em>`).join('') || '<span class="mut">Chưa có dữ liệu</span>'}</div>
        ${alert[0] ? `<div class="as-alert"><i class="fa-solid fa-circle-exclamation"></i> ${num(alert[0])} ${alert[1]}</div>` : ''}</a>`;
    };
    const rec = d.recent.map(r => `<div class="as-li"><span class="n"><b>${e(r.kindLabel)}</b> ${r.code ? `<span class="as-code">${e(r.code)}</span>` : ''} ${e(r.name)}${r.to_text ? ` <small>→ ${e(r.to_text)}</small>` : ''}</span><small>${when(r.at)}</small></div>`).join('');
    return `<div class="as-groups">${groups().map(card).join('')}</div>
      <div class="as-cols"><section class="fx-card"><h2 class="as-h2">Hoạt động gần đây</h2>${rec || '<p class="mut">Chưa có hoạt động nào.</p>'}</section>
      <div class="as-stack">${warrantyCard(d.warranty)}<section class="fx-card"><h2 class="as-h2">Gợi ý</h2><div class="as-tips">
        ${A.groups.cks ? '<p><i class="fa-solid fa-lock"></i> Mật khẩu chứng thư chỉ root và người nhập admin_key xem được; quản trị viên (trừ root) không xem, không xuất biên bản.</p>' : ''}
        ${A.groups.device || A.groups.other ? `<p><i class="fa-solid fa-hashtag"></i> Mã tài sản tự sinh: <span class="as-code">${esc(A.assetCode || 'mã tổ chức') }-ngày tháng năm-số thứ tự</span>.</p>` : ''}
        ${A.canAssign ? '<p><i class="fa-solid fa-user-shield"></i> Vào <a href="#access">Phân quyền</a> để giao nhóm tài sản cho người trong tổ chức.</p>' : ''}
        ${A.groups.device || A.groups.other ? '<p><i class="fa-solid fa-clipboard-check"></i> Vào <a href="#stock">Kiểm kê</a> để lập đợt kiểm kê định kỳ (nên 12 tháng một lần), <a href="#depr">Khấu hao</a> để xem giá trị còn lại, và in nhãn QR dán lên tài sản ở danh sách Thiết bị / Tài sản khác.</p>' : ''}
        ${A.groups.device ? '<p><i class="fa-solid fa-calendar-check"></i> Thiết bị sắp hết bảo hành được nhắc qua Thông báo vào 07:30 khi còn 30, 14, 7, 3, 1 và 0 ngày.</p>' : ''}</div></section></div></div>`;
  }

  /** Khối "Bảo hành sắp hết" ở Tổng quan (chỉ người quản lý nhóm thiết bị): còn ≤ 60 ngày hoặc đã hết */
  function warrantyCard(list) {
    if (!A.groups.device) return '';
    const e = esc, row = r => `<a class="as-li as-wl" href="#device" data-wr="${r.days < 0 ? 'expired' : 'soon'}"><span class="n"><span class="as-code">${e(r.code)}</span> ${e(r.name)}</span><span class="as-st ${r.days < 0 ? 'bad' : r.days <= 14 ? 'warn' : 'info'}">${r.days < 0 ? `Hết ${-r.days} ngày` : r.days === 0 ? 'Hôm nay' : `Còn ${r.days} ngày`}</span></a>`;
    return `<section class="fx-card"><h2 class="as-h2">Bảo hành sắp hết</h2>${(list || []).map(row).join('') || '<p class="mut">Không có thiết bị nào sắp hết bảo hành trong 60 ngày tới.</p>'}</section>`;
  }

  // ============ Chữ ký số ============
  const C = { rows: [], units: [], q: '', state: '', hstate: '', type: '', manager: '', page: 1, size: 20, mpage: 1, mq: '', sel: new Set(), noOf: new Map() };
  const secretUI = () => A.secret;   // thấy mật khẩu thật
  async function loadCks() {
    const rows = await req('GET', '/api/assets/cks'); Minutes.fill(rows, today()); C.rows = rows;
    C.noOf = new Map([...rows].sort((a, b) => b.id - a.id).map((r, i) => [r.id, i + 1]));
    C.units = await req('GET', '/api/assets/units');
  }
  const refit = () => { Minutes.fill(C.rows, today()); C.noOf = new Map([...C.rows].sort((a, b) => b.id - a.id).map((r, i) => [r.id, i + 1])); };
  const kpi = (l, v, cls = '') => `<div class="fx-card as-kpi ${cls}"><small>${l}</small><b>${num(v)}</b></div>`;
  async function vCks(sub) {
    if (!A.groups.cks) return empty('lock', 'Nhóm chữ ký số chỉ dành cho người được phân', 'Liên hệ quản trị viên tổ chức để được phân nhóm.');
    sub = ['stats', 'list', 'min', 'recall'].includes(sub) ? sub : 'stats';
    await loadCks(); if (sub === 'recall') await loadRecall();
    const tab = (k, t) => `<a href="#cks/${k}" class="${sub === k ? 'on' : ''}">${t}</a>`;
    const body = sub === 'stats' ? ctsStats() : sub === 'list' ? ctsList() : sub === 'recall' ? ctsRecall() : ctsMinutes();
    setTimeout(() => ({ stats: () => {}, list: bindCtsList, min: bindMinutes, recall: bindRecall })[sub](), 0);
    return `<div class="as-tabs">${tab('stats', 'Thống kê')}${tab('list', 'Chứng thư')}${tab('recall', 'Thu hồi')}${tab('min', 'Biên bản bàn giao')}</div>${body}`;
  }
  function ctsStats() {
    const r = C.rows, n = f => r.filter(f).length, e = esc;
    const grp = x => x.type.includes('MẬT') ? 'CTS mã hóa' : x.type === 'SIMPKI' ? 'SIMPKI' : x.type === 'CTS CÁ NHÂN' ? 'CTS cá nhân' : x.type === 'CTS TỔ CHỨC' ? 'CTS tổ chức' : 'Khác';
    const by = {}; r.forEach(x => { const k = grp(x); by[k] = (by[k] || 0) + 1; });
    const h = {}; r.forEach(x => { const k = x.hstate || 'CHƯA CÓ'; h[k] = (h[k] || 0) + 1; });
    const colour = k => `var(--as-${tone(k)})`, tot = r.length || 1; let acc = 0;
    const stops = Object.entries(h).map(([k, v]) => { const a = acc / tot * 100; acc += v; return `${colour(k)} ${a}% ${acc / tot * 100}%`; }).join(',');
    const mg = {}; r.forEach(x => { const k = x.manager.replace('ỦY BAN NHÂN DÂN ', 'UBND ') || '(chưa có)'; mg[k] = (mg[k] || 0) + 1; });
    const top = Object.entries(mg).sort((a, b) => b[1] - a[1]).slice(0, 10), max = top.length ? top[0][1] : 1;
    const list = (rows, cols) => rows.length ? `<div class="fx-card as-tw as-scroll"><table class="as-table"><thead><tr><th>STT</th>${cols.map(c => `<th>${c[0]}</th>`).join('')}</tr></thead><tbody>${rows.map((x, i) => `<tr><td>${i + 1}</td>${cols.map(c => `<td>${e(c[1](x))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : null;
    return `<div class="as-kpis">${kpi('Tổng số CTS', r.length)}${kpi('Đã đề nghị', n(x => x.state === 'ĐÃ ĐỀ NGHỊ'))}${kpi('Đã nhận về', n(x => x.state === 'ĐÃ NHẬN VỀ'), 'h')}${kpi('Đã bàn giao', n(x => x.hstate === 'ĐÃ BÀN GIAO'), 's')}
      ${kpi('Đang lưu trữ', n(x => x.hstate === 'ĐANG LƯU TRỮ'))}${kpi('Chờ thu hồi', n(x => x.hstate === 'CHỜ THU HỒI'), 'w')}${kpi('Đã thu hồi', n(x => x.hstate === 'ĐÃ THU HỒI'), 'd')}</div>
      <h2 class="as-sh">I. Thống kê tổng hợp theo loại CTS</h2>
      <div class="as-kpis">${['CTS mã hóa', 'SIMPKI', 'CTS cá nhân', 'CTS tổ chức'].map(t => kpi(t, by[t] || 0)).join('')}</div>
      <div class="as-two"><div class="fx-card"><h3 class="as-h3">Tình trạng bàn giao</h3><div class="as-donutwrap"><div class="as-donut" style="background:conic-gradient(${stops || 'var(--as-grey) 0 100%'})" role="img" aria-label="Biểu đồ tình trạng bàn giao"></div>
        <ul class="as-lg">${Object.entries(h).map(([k, v]) => `<li><i style="background:${colour(k)}"></i>${e(k)} · ${num(v)}</li>`).join('')}</ul></div></div>
        <div class="fx-card"><h3 class="as-h3">10 cơ quan quản lý trực tiếp nhiều CTS nhất</h3><ul class="as-hb">${top.map(([k, v]) => `<li><span title="${e(k)}">${e(k)}</span><div class="fx-bar"><i style="width:${Math.round(v / max * 100)}%"></i></div><b>${v}</b></li>`).join('') || '<li class="mut">Chưa có dữ liệu</li>'}</ul></div></div>
      <h2 class="as-sh">II. Danh mục chứng thư chờ thu hồi</h2>${list(r.filter(x => x.hstate === 'CHỜ THU HỒI'), [['Tên chứng thư số', x => x.name], ['Mã thiết bị', x => x.device], ['Loại TB', x => x.type], ['Văn bản đề nghị', x => docText(x)], ['Ngày nhận', x => fd(x.received)]]) || '<p class="mut">Không có chứng thư chờ thu hồi.</p>'}
      <h2 class="as-sh">III. Danh mục chứng thư chờ cấp phát</h2>${list(r.filter(x => x.state === 'CHỜ CẤP PHÁT'), [['Tên chứng thư số', x => x.name], ['Đơn vị yêu cầu', x => x.manager], ['Loại TB', x => x.type], ['Văn bản đề nghị', x => docText(x)], ['Đơn vị cấp phát', x => x.issuer]]) || '<p class="mut">Không có chứng thư chờ cấp phát.</p>'}`;
  }
  const filterRows = () => {
    const q = C.q.toLowerCase().trim();
    return C.rows.filter(x => (!q || [x.name, x.device, x.code, docText(x), x.minutes, x.manager].some(s => (s || '').toLowerCase().includes(q))) && (!C.state || x.state === C.state) && (!C.hstate || x.hstate === C.hstate)
      && (!C.type || x.type === C.type) && (!C.manager.trim() || fold(x.manager).includes(fold(C.manager.trim())))).sort((a, b) => b.id - a.id);
  };
  const uniq = fn => [...new Set(C.rows.map(fn).filter(Boolean))].sort();
  const filt = (id, label, list, cur) => `<select class="fx-sel" id="${id}" aria-label="${label}"><option value="">${label}</option>${list.map(v => `<option${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
  function ctsList() {
    const noSec = A.adminNoSecret, exp = noSec ? ' disabled title="Quản trị viên (trừ root) không xuất được biên bản chữ ký số"' : '';
    return `<div class="as-toolbar"><label class="as-search"><i class="fa-solid fa-magnifying-glass"></i><input type="text" id="ctsQ" value="${esc(C.q)}" placeholder="Tìm theo tên, mã thiết bị, mã CTS, văn bản, biên bản..." aria-label="Tìm chứng thư" autocomplete="off"></label>
      ${filt('fState', 'Tất cả tình trạng', uniq(x => x.state), C.state)}${filt('fHState', 'Tất cả bàn giao', uniq(x => x.hstate), C.hstate)}${filt('fType', 'Tất cả loại TB', uniq(x => x.type), C.type)}${mgrBox('fMgr', C.manager)}</div>
      <div class="as-toolbar"><button type="button" class="fx-btn pri" id="ctsAdd"><i class="fa-solid fa-plus"></i> Thêm chứng thư</button>
        <button type="button" class="fx-btn" id="ctsImp"${noSec ? ' disabled title="Quản trị viên (trừ root) không import được file Cục CTS (có mật khẩu)"' : ''}><i class="fa-solid fa-file-import"></i> Import chứng thư</button>
        <button type="button" class="fx-btn" id="ctsExp" disabled${exp}><i class="fa-solid fa-file-word"></i> Xuất biên bản</button><button type="button" class="fx-btn" id="ctsClr" hidden>Bỏ chọn</button></div>
      <div class="fx-card as-tw"><table class="as-table as-cards" id="ctsTable"><colgroup><col style="width:2.5%"><col style="width:3%"><col style="width:9%"><col style="width:6%"><col style="width:9.5%"><col style="width:9%"><col style="width:8.5%"><col style="width:6%"><col style="width:6%"><col style="width:8%"><col style="width:6.5%"><col style="width:10.5%"><col style="width:10.5%"><col style="width:124px"></colgroup><thead><tr><th></th><th>TT</th><th>Tên chứng thư số</th><th>Mã TB</th><th>Loại TB</th><th>Cơ quan quản lý trực tiếp</th><th>Văn bản đề nghị</th><th>Ngày nhận</th><th>Ngày bàn giao</th><th>Mã biên bản</th>
        <th><button type="button" class="as-pwh" id="pwHead"></button></th><th>Tình trạng</th><th>Bàn giao</th><th class="as-act-h">Thao tác</th></tr></thead><tbody></tbody></table></div>
      <div class="as-foot"><label>Hiển thị <select class="fx-sel" id="ctsSize" aria-label="Số dòng mỗi trang">${[20, 50, 100].map(n => `<option${n === C.size ? ' selected' : ''}>${n}</option>`).join('')}</select> dòng</label><span id="ctsTotal"></span><nav class="as-pager" id="ctsPager" aria-label="Phân trang"></nav></div>
      <p class="as-note">${noSec ? 'Quản trị viên (không phải root) xem được danh sách nhưng không xem mật khẩu và không xuất biên bản chữ ký số. ' : ''}Mã thiết bị / mã CTS do người dùng nhập khi nhận bàn giao từ Cục Chứng thực số.</p>`;
  }
  const selTone = (f, v) => f === 'type' ? 'info' : tone(v);
  const cell = (f, v, list) => `<select class="as-cell" data-f="${f}" data-tone="${selTone(f, v)}" aria-label="${f === 'type' ? 'Loại thiết bị' : f === 'state' ? 'Tình trạng' : 'Bàn giao'}">${opts(list, v, '')}</select>`;
  function drawCts() {
    const f = filterRows(), pages = Math.max(1, Math.ceil(f.length / C.size)); C.page = Math.min(C.page, pages);
    const items = f.slice((C.page - 1) * C.size, C.page * C.size), e = esc, D = CONFIG.DROPDOWNS;
    $('ctsTable').querySelector('tbody').innerHTML = items.length ? items.map(x => {
      const on = C.sel.has(x.id), pw = x.password ? `<td class="as-pw" data-l="Mật khẩu">${e(x.password)}</td>` : `<td class="as-pw masked" data-l="Mật khẩu">${x.hasPassword ? '******' : ''}</td>`;
      return `<tr data-id="${x.id}"${on ? ' class="sel"' : ''}><td class="as-c"><input type="checkbox" class="as-cb row-cb" aria-label="Chọn chứng thư"${on ? ' checked' : ''}${x.minutes ? '' : ' disabled title="Chưa có mã biên bản (thiếu số văn bản, cơ quan quản lý trực tiếp, loại thiết bị, hoặc thiết bị đang chờ / đã thu hồi)"'}></td>
        <td data-l="TT">${C.noOf.get(x.id)}</td><td class="as-name" data-l="Tên" data-open tabindex="0" role="button" title="Xem chi tiết">${e(x.name)}</td><td data-l="Mã TB" class="as-code">${e(x.device)}</td><td data-l="Loại">${cell('type', x.type, D.type)}</td>
        <td data-l="Đơn vị" data-open tabindex="0" role="button" title="Xem chi tiết">${e(x.manager)}</td><td data-l="Văn bản" data-open tabindex="0" role="button" title="Xem chi tiết">${e(docText(x))}</td><td data-l="Ngày nhận">${fd(x.received)}</td><td data-l="Ngày bàn giao">${fd(x.handover)}</td>
        <td data-l="Mã biên bản"${x.pending ? ' class="pend" title="Mã tạm theo ngày hôm nay: chưa có ngày bàn giao, sẽ tự điền khi xuất biên bản"' : ''}>${e(x.minutes)}</td>${pw}
        <td data-l="Tình trạng">${cell('state', x.state, D.state)}</td><td data-l="Bàn giao">${cell('hstate', x.hstate, D.hstate)}</td>
        <td class="as-acts" data-l=""><button type="button" class="as-ia" data-act="edit" title="Sửa" aria-label="Sửa"><i class="fa-solid fa-pen"></i></button><button type="button" class="as-ia d" data-act="del" title="Xóa" aria-label="Xóa"><i class="fa-solid fa-trash"></i></button></td></tr>`;
    }).join('') : `<tr><td colspan="14">${empty('magnifying-glass', 'Không tìm thấy chứng thư phù hợp', C.rows.length ? 'Thử bỏ bớt bộ lọc.' : 'Bấm "Thêm chứng thư" để nhập chứng thư đầu tiên.')}</td></tr>`;
    enhance($('ctsTable')); $('ctsTotal').textContent = `Tổng: ${f.length}` + (f.length !== C.rows.length ? ` (lọc từ ${C.rows.length})` : '');
    pager($('ctsPager'), C.page, pages, p => { C.page = p; drawCts(); });
    const n = C.sel.size, b = $('ctsExp'); if (!A.adminNoSecret) b.disabled = !n; b.innerHTML = `<i class="fa-solid fa-file-word"></i> Xuất biên bản${n ? ` (${n})` : ''}`; $('ctsClr').hidden = !n; pwHead();
  }
  function pwHead() {
    const b = $('pwHead'); if (!b) return; clearInterval(pwHead.t);
    if (A.adminNoSecret) { b.innerHTML = '<i class="fa-solid fa-lock"></i> Mật khẩu'; b.title = 'Quản trị viên (trừ root) không xem được mật khẩu chứng thư'; b.disabled = true; return; }
    const root = ME.role === 'root' && !A.restricted; b.disabled = root;
    if (root) { b.innerHTML = 'Mật khẩu'; b.title = 'Root: mật khẩu thiết bị luôn hiện'; return; }
    const on = A.secret; b.innerHTML = `<i class="fa-solid ${on ? 'fa-lock-open' : 'fa-lock'}"></i> Mật khẩu${on && Gate.until ? ` <small>${Gate.remain()}</small>` : ''}`;
    b.title = on ? 'Đang hiện mật khẩu thiết bị — bấm để khóa lại' : 'Bấm và nhập admin_key để xem mật khẩu thiết bị';
    if (on && Gate.until) pwHead.t = setInterval(() => { const s = b.querySelector('small'); if (s) s.textContent = Gate.remain(); }, 1000);
  }
  async function reloadSecret() { A = { ...A, ...(await req('GET', '/api/assets/me')) }; await loadCks(); if (location.hash.startsWith('#cks/list') && $('ctsTable')) drawCts(); }
  window.addEventListener('gate-change', () => { if ($('ctsTable')) reloadSecret().catch(() => {}); else req('GET', '/api/assets/me').then(r => { A = { ...A, ...r }; }).catch(() => {}); });

  function bindCtsList() {
    const $$ = id => $(id); enhance(view); drawCts();
    let t; $('ctsQ').oninput = ev => { clearTimeout(t); t = setTimeout(() => { C.q = ev.target.value; C.page = 1; drawCts(); }, 200); };
    [['fState', 'state'], ['fHState', 'hstate'], ['fType', 'type']].forEach(([id, k]) => { $(id).onchange = ev => { C[k] = ev.target.value; C.page = 1; drawCts(); }; });
    mgrBind('fMgr', () => C.rows, v => { C.manager = v; C.page = 1; drawCts(); });
    $('ctsSize').onchange = ev => { C.size = +ev.target.value; C.page = 1; drawCts(); };
    const tb = $('ctsTable').querySelector('tbody'), rowOf = el => C.rows.find(r => r.id === +el.closest('tr').dataset.id);
    tb.addEventListener('change', ev => {
      const cb = ev.target.closest('.row-cb');
      if (cb) { const r = rowOf(cb); C.sel.clear(); if (cb.checked && r.minutes) { const mk = s => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toUpperCase(); C.rows.filter(x => x.minutes === r.minutes && mk(x.manager) === mk(r.manager)).forEach(x => C.sel.add(x.id)); } drawCts(); return; }   // chỉ MỘT nhóm mỗi lần: cùng mã biên bản VÀ cùng cơ quan quản lý trực tiếp
      const s = ev.target.closest('.as-cell'); if (s) patchCks(rowOf(s), { [s.dataset.f]: s.value });
    });
    tb.addEventListener('click', ev => {
      const o = ev.target.closest('td[data-open]'); if (o) return ctsDetail(rowOf(o));
      const b = ev.target.closest('[data-act]'); if (!b || b.disabled) return; const r = rowOf(b);
      if (b.dataset.act === 'edit') ctsForm(r); else if (b.dataset.act === 'del') delCks(r);
    });
    tb.addEventListener('keydown', ev => { const o = ev.target.closest && ev.target.closest('td[data-open]'); if (o && o === ev.target && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); ctsDetail(rowOf(o)); } });
    $('ctsAdd').onclick = () => ctsForm(); $('ctsImp').onclick = () => importDlg(); $('ctsExp').onclick = exportSel; $('ctsClr').onclick = () => { C.sel.clear(); drawCts(); };
    $('pwHead').onclick = async () => { try { if (A.secret) await Gate.lock(); else await Gate.prompt(); } catch (e) { toast(e.message, 'err'); } };
  }
  async function patchCks(row, data) {
    try { await req('PATCH', `/api/assets/cks/${row.id}`, data); Object.assign(row, data); refit(); toast('Đã lưu'); }
    catch (e) { toast('Không lưu được: ' + e.message, 'err'); }
    drawCts();
  }
  async function delCks(r) {
    if (!await ask(`Xóa chứng thư "${r.name}" (${r.device || 'không có mã TB'})?\nThao tác này không hoàn tác được.`, { danger: true, ok: 'Xóa' })) return;
    try { await req('DELETE', `/api/assets/cks/${r.id}`); C.rows = C.rows.filter(x => x.id !== r.id); C.sel.delete(r.id); refit(); drawCts(); toast('Đã xóa chứng thư'); } catch (e) { toast('Không xóa được: ' + e.message, 'err'); }
  }
  async function exportDoc(code, rows) {
    try {
      const res = await req('POST', '/api/assets/cks/minutes', { code, ids: rows.map(r => r.id) }, true), m = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get('Content-Disposition') || '');
      const name = m ? decodeURIComponent(m[1]) : `BB_${code}.docx`, a = document.createElement('a'), filled = +res.headers.get('X-Handover-Filled') || 0, handed = +res.headers.get('X-Handed-Over') || 0;
      a.href = URL.createObjectURL(await res.blob()); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast(`Đã xuất ${name} (${rows.length} thiết bị)` + (filled ? ` · đã điền ngày bàn giao hôm nay cho ${filled} thiết bị` : '') + (handed ? ` · ${handed} thiết bị chuyển sang ĐÃ BÀN GIAO` : ''));
      if (filled || handed) { await loadCks(); if ($('ctsTable')) drawCts(); else if ($('minTable')) drawMin(); }
    } catch (e) { toast('Không xuất được biên bản: ' + e.message, 'err'); }
  }
  function exportSel() { const rows = C.rows.filter(r => C.sel.has(r.id)); if (!rows.length) return toast('Chưa chọn thiết bị nào: tick vào một thiết bị của biên bản cần xuất.', 'err'); exportDoc(rows[0].minutes, rows); }

  /** Chi tiết chứng thư số (Lần 227, theo mẫu thiết kế người dùng gửi): đầu hộp thoại = tên + tình trạng + loại thiết bị, thân = 4 khối thông tin + ghi chú */
  function ctsDetail(row) {
    const no = C.noOf.get(row.id), pw = row.password || (row.hasPassword ? '******' : '');
    const f = (label, v) => `<div class="as-cd-f"><span class="as-cd-l">${label}</span>${v ? `<span class="as-cd-v">${typeof v === 'object' ? v.html : esc(v)}</span>` : '<span class="as-cd-v empty">Chưa cập nhật</span>'}</div>`;
    const sec = (title, body, cls = '') => `<section class="as-cd-s${cls}"><h2>${title}</h2><div class="as-cd-sg">${body}</div></section>`;
    const b = openDlg(row.name, `<div class="as-cd-g">
        ${sec('Định danh', f('Mã CTS', row.code) + f('Mã thiết bị', row.device) + f('Loại thiết bị', row.type))}
        ${sec('Đơn vị', f('Đơn vị cấp', row.issuer) + f('Cơ quan quản lý trực tiếp', row.manager))}
        ${sec('Văn bản &amp; biên bản', f('Số văn bản đề nghị', row.doc) + f('Ngày văn bản đề nghị', fd(row.doc_date)) + f('Mã biên bản', row.minutes))}
        ${sec('Bàn giao', f('Thời gian nhận', fd(row.received)) + f('Thời gian bàn giao', fd(row.handover)) + f('Thay đổi về bàn giao', row.hstate ? { html: pill(row.hstate) } : '') + f('Mật khẩu thiết bị', pw))}
        ${sec('Ghi chú', f('Nội dung ghi chú', row.note), ' full')}
      </div><div class="fx-form-acts"><button type="button" class="fx-btn big" data-close>Đóng</button><button type="button" class="fx-btn big pri" data-edit><i class="fa-solid fa-pen"></i> Sửa</button></div>`, { wide: true, cls: 'as-cd-dlg' });
    dlg.querySelector('.fx-dlg-h h3').innerHTML = `<span class="as-cd-eb">Chi tiết chứng thư số · TT ${no}</span><span class="as-cd-t">${esc(row.name)}</span><span class="as-cd-chips">${row.state ? pill(row.state) : ''}${row.type ? `<span class="as-chip">${esc(row.type)}</span>` : ''}</span>`;
    b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); }); b.querySelector('[data-edit]').onclick = () => ctsForm(row);
  }
  function ctsForm(row) {
    const v = row || {}, D = CONFIG.DROPDOWNS, lockDev = row && v.device && ME.role !== 'root';
    const input = ([k, label, type]) => {
      if (type === 'select') return `<label class="as-f"><span class="fx-lbl">${label}</span><select class="fx-in" name="${k}" aria-label="${label}">${opts(D[k], v[k], '')}</select></label>`;
      if (type === 'textarea') return `<label class="as-f wide"><span class="fx-lbl">${label}</span><textarea class="fx-in as-ta" name="${k}" rows="2">${esc(v[k] || '')}</textarea></label>`;
      if (type === 'date') return dateField(k, v[k], label);
      if (type === 'manager') return `<label class="as-f"><span class="fx-lbl">${label}</span><input class="fx-in" name="manager" type="text" value="${esc(v.manager || '')}" placeholder="Gõ tên đơn vị, gợi ý hiện theo chữ đã gõ" autocomplete="off"><small class="as-hint" data-newunit hidden>Đơn vị mới: sẽ tự thêm vào danh mục khi lưu</small></label>`;
      if (k === 'password') {
        if (A.secret) return `<label class="as-f"><span class="fx-lbl">${label}</span><input class="fx-in" name="password" type="text" value="${esc(v.password || '')}" autocomplete="off"></label>`;
        return `<div class="as-f"><span class="fx-lbl">${label}</span><span class="as-pwl"><input class="fx-in" type="text" value="${v.hasPassword ? '******' : ''}" disabled aria-label="${label} (đang khóa)">${A.adminNoSecret ? '<small class="as-hint">Quản trị viên không xem / sửa được mật khẩu.</small>' : '<button type="button" class="fx-btn" data-unlock><i class="fa-solid fa-lock"></i> Mở khóa</button>'}</span></div>`;
      }
      return `<label class="as-f"><span class="fx-lbl">${label}</span><input class="fx-in" name="${k}" type="text" value="${esc(v[k] || '')}"${k === 'name' ? ' required' : ''}${k === 'device' && lockDev ? ' readonly title="Mã thiết bị đã có thì khóa (chỉ root sửa)"' : ''}></label>`;
    };
    const b = openDlg(row ? 'Sửa chứng thư số' : 'Thêm chứng thư số', `<form class="as-fg" novalidate>${CKS_FORM.map(input).join('')}<p class="as-hint wide"><i class="fa-solid fa-circle-info"></i> Mã biên bản bàn giao tự sinh từ số văn bản, ngày bàn giao (chưa có thì lấy hôm nay, tự điền khi xuất biên bản) và cơ quan quản lý trực tiếp.${lockDev ? ' Mã thiết bị đã có nên khóa.' : ''}</p>
      <div class="fx-form-acts wide"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Lưu</button></div></form>`, { wide: true });
    const tSel = b.querySelector('select[name="type"]'), iSel = b.querySelector('select[name="issuer"]');
    const issuerOf = t => !t ? '' : /(^|\s)MẬT(\s|$)/i.test(t.normalize('NFC')) ? D.issuer[0] : D.issuer[1];   // loại có chữ "MẬT" → Văn phòng Tỉnh ủy cấp; còn lại → Cục cấp
    const autoIssuer = () => { const v = issuerOf(tSel.value); if (v) iSel.value = v; };
    tSel.addEventListener('change', autoIssuer); if (!row || !v.issuer) autoIssuer();
    dateInit(b); b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    const mi = b.querySelector('[name="manager"]'), hint = b.querySelector('[data-newunit]'), lc = s => s.normalize('NFC').toLowerCase();
    const isNew = () => { const t = mi.value.trim().replace(/\s+/g, ' '); return !!t && !C.units.some(u => lc(u.name) === lc(t)); };
    suggest(mi, () => C.units.map(u => u.name), () => { hint.hidden = !isNew(); }); mi.addEventListener('input', () => { hint.hidden = !isNew(); }); hint.hidden = !isNew();
    const ub = b.querySelector('[data-unlock]');
    if (ub) ub.onclick = async () => {
      if (!await Gate.prompt()) return;
      try {
        A = { ...A, ...(await req('GET', '/api/assets/me')) }; const cur = row ? (await req('GET', '/api/assets/cks')).find(r => r.id === row.id) : null;   // đã mở khóa: lấy mật khẩu thật rồi mở lại hộp sửa
        dlg.close(); setTimeout(() => ctsForm(cur ? Object.assign(row, { password: cur.password, hasPassword: cur.hasPassword }) : row), 200);
      } catch (e) { toast(e.message, 'err'); }
    };
    b.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); const f = ev.target, data = Object.fromEntries(new FormData(f)), go = f.querySelector('.pri');
      try {
        readDates(f, data); data.name = (data.name || '').trim(); if (!data.name) throw new Error('Tên chứng thư số không được để trống.'); data.manager = (data.manager || '').replace(/\s+/g, ' ').trim();
        go.disabled = true;
        if (row) { await req('PATCH', `/api/assets/cks/${row.id}`, data); Object.assign(row, data); } else C.rows.push(await req('POST', '/api/assets/cks', data));
        C.units = await req('GET', '/api/assets/units'); if (!row) C.page = 1; refit(); dlg.close(); toast(row ? 'Đã lưu chứng thư' : 'Đã thêm chứng thư'); if ($('ctsTable')) drawCts();
      } catch (e) { go.disabled = false; toast(e.message, 'err'); }
    };
  }

  // ----- Thu hồi (Lần 333): chọn TỪNG chứng thư (không theo lô), nhiều cái chung một biên bản; mỗi cái một lý do (mặc định "Không còn sử dụng", lý do tự gõ được nhớ để gợi ý); biên bản in ra ký tay
  const RC_DEFAULT = 'Không còn sử dụng', RECALLED = 'ĐÃ THU HỒI';
  const R = { q: '', h: '', t: '', m: '', page: 1, size: 20, sel: new Set(), reasons: [], log: [] };
  const rcRows = () => C.rows.filter(x => String(x.hstate || '').toUpperCase() !== RECALLED);
  const rcFilter = () => {
    const q = fold(R.q.trim()).replace(/\s+/g, ' ');   // bỏ dấu + hoa thường: gõ "chau son" vẫn ra "CHÂU SƠN"
    return rcRows().filter(x => (!q || [x.name, x.device, x.code, docText(x), x.manager].some(s => fold(s || '').includes(q))) && (!R.h || x.hstate === R.h) && (!R.t || x.type === R.t) && (!R.m.trim() || fold(x.manager).includes(fold(R.m.trim())))).sort((a, b) => b.id - a.id);
  };
  async function loadRecall() {
    const [reasons, log] = await Promise.all([req('GET', '/api/assets/cks/recall-reasons').catch(() => []), req('GET', '/api/assets/cks/recalls').catch(() => [])]);
    R.reasons = reasons; R.log = log;
    const live = new Set(rcRows().map(x => x.id)); R.sel.forEach(id => { if (!live.has(id)) R.sel.delete(id); });   // chứng thư đã thu hồi / bị xóa thì bỏ khỏi phần đã chọn
  }
  function ctsRecall() {
    const off = A.adminNoSecret, dis = off ? ' disabled title="Quản trị viên (trừ root) không lập được biên bản thu hồi chữ ký số"' : '';
    const rf = (id, label, list, cur) => filt(id, label, list, cur);
    return `<div class="as-toolbar"><label class="as-search"><i class="fa-solid fa-magnifying-glass"></i><input type="text" id="rcQ" value="${esc(R.q)}" placeholder="Tìm theo tên, mã thiết bị, mã CTS, văn bản, đơn vị..." aria-label="Tìm chứng thư cần thu hồi" autocomplete="off"></label>
      ${rf('rcH', 'Tất cả bàn giao', [...new Set(rcRows().map(x => x.hstate).filter(Boolean))].sort(), R.h)}${rf('rcT', 'Tất cả loại TB', [...new Set(rcRows().map(x => x.type).filter(Boolean))].sort(), R.t)}${mgrBox('rcM', R.m)}</div>
      <div class="as-toolbar"><button type="button" class="fx-btn pri" id="rcGo" disabled${dis}><i class="fa-solid fa-rotate-left"></i> Thu hồi</button><button type="button" class="fx-btn" id="rcClr" hidden>Bỏ chọn</button><span class="as-sel" id="rcSel" aria-live="polite"></span></div>
      <div class="fx-card as-tw"><table class="as-table as-cards" id="rcTable"><thead><tr><th class="as-c"><input type="checkbox" class="as-cb" id="rcAll" aria-label="Chọn tất cả chứng thư đang lọc"></th><th>TT</th><th>Tên chứng thư số</th><th>Mã thiết bị</th><th>Loại</th><th>Cơ quan quản lý trực tiếp</th><th>Ngày bàn giao</th><th>Bàn giao</th></tr></thead><tbody></tbody></table></div>
      <div class="as-foot"><label>Hiển thị <select class="fx-sel" id="rcSize" aria-label="Số dòng mỗi trang">${[20, 50, 100].map(n => `<option${n === R.size ? ' selected' : ''}>${n}</option>`).join('')}</select> dòng</label><span id="rcTotal"></span><nav class="as-pager" id="rcPager" aria-label="Phân trang"></nav></div>
      <h2 class="as-sh">Biên bản thu hồi đã lập</h2><div id="rcLog"></div>
      <p class="as-note">Chọn từng chứng thư cần thu hồi (có thể chọn nhiều chứng thư cho một biên bản), bấm "Thu hồi" để nhập lý do. Biên bản tải về dạng Word để in ra và ký tay; chứng thư chuyển sang "ĐÃ THU HỒI".</p>`;
  }
  function drawRecall() {
    const f = rcFilter(), pages = Math.max(1, Math.ceil(f.length / R.size)); R.page = Math.min(R.page, pages);
    const items = f.slice((R.page - 1) * R.size, R.page * R.size), e = esc;
    $('rcTable').querySelector('tbody').innerHTML = items.length ? items.map(x => {
      const on = R.sel.has(x.id);
      return `<tr data-id="${x.id}"${on ? ' class="sel"' : ''}><td class="as-c"><input type="checkbox" class="as-cb row-cb" aria-label="Chọn ${e(x.name)}"${on ? ' checked' : ''}></td><td data-l="TT">${C.noOf.get(x.id)}</td><td class="as-name" data-l="Tên">${e(x.name)}</td><td data-l="Mã TB" class="as-code">${e(x.device)}</td>
        <td data-l="Loại">${e(x.type)}</td><td data-l="Đơn vị">${e(x.manager)}</td><td data-l="Ngày bàn giao">${fd(x.handover)}</td><td data-l="Bàn giao">${pill(x.hstate)}</td></tr>`;
    }).join('') : `<tr><td colspan="8">${empty('magnifying-glass', 'Không có chứng thư phù hợp', rcRows().length ? 'Thử bỏ bớt bộ lọc.' : 'Không còn chứng thư nào chưa thu hồi.')}</td></tr>`;
    $('rcTotal').textContent = `Tổng: ${f.length}` + (f.length !== rcRows().length ? ` (lọc từ ${rcRows().length})` : '');
    pager($('rcPager'), R.page, pages, p => { R.page = p; drawRecall(); });
    const n = R.sel.size, all = $('rcAll'), inF = f.filter(x => R.sel.has(x.id)).length;
    all.checked = !!f.length && inF === f.length; all.indeterminate = inF > 0 && inF < f.length;
    if (!A.adminNoSecret) $('rcGo').disabled = !n; $('rcGo').innerHTML = `<i class="fa-solid fa-rotate-left"></i> Thu hồi${n ? ` (${n})` : ''}`; $('rcClr').hidden = !n; $('rcSel').textContent = n ? `Đã chọn ${n} chứng thư` : '';
  }
  function drawRecallLog() {
    const box = $('rcLog'); if (!box) return; const e = esc;
    box.innerHTML = R.log.length ? `<div class="fx-card as-tw"><table class="as-table as-cards"><thead><tr><th>Mã biên bản</th><th>Ngày lập</th><th>Số CTS</th><th>Mã thiết bị</th><th>Người lập</th><th>Thao tác</th></tr></thead><tbody>${R.log.map(x => {
      const devs = x.items.map(i => i.device || i.name), shown = devs.slice(0, 3).join(', ') + (devs.length > 3 ? ` +${devs.length - 3}` : '');
      return `<tr data-id="${x.id}" data-code="${e(x.code)}"><td data-l="Mã"><b>${e(x.code)}</b></td><td data-l="Ngày lập">${when(x.at)}</td><td data-l="Số CTS">${x.items.length}</td><td data-l="Mã thiết bị" class="as-code" title="${e(devs.join(', '))}">${e(shown)}</td><td data-l="Người lập">${e(x.byName)}</td>
        <td data-l=""><button type="button" class="fx-btn sm" data-reprint${A.adminNoSecret ? ' disabled title="Quản trị viên (trừ root) không xuất được biên bản"' : ''}><i class="fa-solid fa-file-word"></i> In lại</button></td></tr>`; }).join('')}</tbody></table></div>`
      : `<div class="fx-card">${empty('file-signature', 'Chưa có biên bản thu hồi nào', 'Biên bản sẽ hiện ở đây sau khi bạn thu hồi chứng thư.')}</div>`;
  }
  async function dlDoc(res, fallback) {
    const m = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get('Content-Disposition') || ''), name = m ? decodeURIComponent(m[1]) : fallback, a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob()); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); return name;
  }
  function bindRecall() {
    drawRecall(); drawRecallLog(); let t;
    $('rcQ').oninput = ev => { clearTimeout(t); t = setTimeout(() => { R.q = ev.target.value; R.page = 1; drawRecall(); }, 200); };
    [['rcH', 'h'], ['rcT', 't']].forEach(([id, k]) => { $(id).onchange = ev => { R[k] = ev.target.value; R.page = 1; drawRecall(); }; });
    mgrBind('rcM', rcRows, v => { R.m = v; R.page = 1; drawRecall(); });
    $('rcSize').onchange = ev => { R.size = +ev.target.value; R.page = 1; drawRecall(); };
    const sameOrg = (list) => { const first = R.sel.size ? C.rows.find(r => R.sel.has(r.id)) : list[0]; return first ? list.filter(r => r.org_id === first.org_id) : []; };
    $('rcTable').querySelector('tbody').addEventListener('change', ev => {
      const cb = ev.target.closest('.row-cb'); if (!cb) return; const r = C.rows.find(x => x.id === +cb.closest('tr').dataset.id);
      if (cb.checked) { if (!sameOrg([r]).length) { cb.checked = false; return toast('Biên bản chỉ gồm chứng thư của một tổ chức.', 'err'); } R.sel.add(r.id); } else R.sel.delete(r.id);
      drawRecall();
    });
    $('rcAll').onchange = ev => {
      const f = rcFilter();
      if (ev.target.checked) { const ok = sameOrg(f).slice(0, 300 - R.sel.size); ok.forEach(r => R.sel.add(r.id)); if (ok.length < f.length) toast(ok.length < f.length && R.sel.size >= 300 ? 'Mỗi biên bản tối đa 300 chứng thư.' : 'Chỉ chọn các chứng thư cùng một tổ chức.', 'err'); }
      else f.forEach(r => R.sel.delete(r.id));
      drawRecall();
    };
    $('rcClr').onclick = () => { R.sel.clear(); drawRecall(); };
    $('rcGo').onclick = () => { const rows = C.rows.filter(r => R.sel.has(r.id)).sort((a, b) => a.id - b.id); if (rows.length) recallDlg(rows); };
    $('rcLog').addEventListener('click', async ev => {
      const b = ev.target.closest('[data-reprint]'); if (!b || b.disabled) return; const id = b.closest('tr').dataset.id; b.disabled = true;
      try { const res = await req('GET', `/api/assets/cks/recalls/${id}/doc`, null, true); toast('Đã tải ' + await dlDoc(res, 'BB_THUHOI.docx')); } catch (e) { toast('Không in lại được: ' + e.message, 'err'); }
      b.disabled = false;
    });
  }
  /** Ô nhập lý do có gợi ý xổ xuống (giống ô "Nơi mua" bên QLCT): bỏ dấu + hoa thường, mọi từ gõ vào phải có trong lý do; lý do mặc định luôn có sẵn */
  const fold = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
  function comboAttach(inp, m, getList, icon, onPick, max = 6) {
    let items = [], cur = -1, allMode = false;
    const list = getList;
    const hide = () => { m.hidden = true; cur = -1; };
    const show = () => {   // all: vừa bấm vào ô → hiện hết các lý do đã lưu (ô đang chứa lý do mặc định nên chưa lọc); gõ chữ → lọc theo chữ đã gõ
      const key = allMode ? '' : fold(inp.value).replace(/\s+/g, ' ').trim(), toks = key ? key.split(' ') : [];
      items = list().filter(r => fold(r.text) !== fold(inp.value).replace(/\s+/g, ' ').trim() && toks.every(t => fold(r.text).includes(t))).slice(0, max);
      if (!items.length) return hide();
      m.innerHTML = items.map((r, i) => `<button type="button" role="option" data-i="${i}"${i === cur ? ' class="on"' : ''}><i class="fa-solid fa-${icon}"></i><span>${esc(r.text)}</span>${r.n ? `<small>${r.n} lần</small>` : ''}</button>`).join(''); m.hidden = false;
    };
    const pick = i => { inp.value = items[i].text; hide(); inp.focus(); if (onPick) onPick(); };
    inp.addEventListener('focus', () => { cur = -1; inp.select(); allMode = true; show(); }); inp.addEventListener("input", () => { cur = -1; allMode = false; show(); }); inp.addEventListener('blur', hide);
    inp.addEventListener('keydown', ev => {
      if (m.hidden) { if (ev.key === 'ArrowDown') { ev.preventDefault(); allMode = true; show(); } return; }
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); cur = (cur + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; show(); }
      else if (ev.key === 'Enter' && cur >= 0) { ev.preventDefault(); pick(cur); } else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); hide(); }
    });
    m.addEventListener('mousedown', ev => { ev.preventDefault(); const b = ev.target.closest('button[data-i]'); if (b) pick(+b.dataset.i); });
  }
  const reasonList = () => [{ text: RC_DEFAULT, n: 0 }, ...R.reasons.filter(r => r.text !== RC_DEFAULT)];
  /** Ô lọc cơ quan quản lý trực tiếp: gõ để lọc VÀ bấm chọn từ gợi ý (kiểu ô "Nơi mua" bên QLCT); rỗng = tất cả */
  const mgrList = rows => () => { const n = new Map(); rows().forEach(x => { if (x.manager) n.set(x.manager, (n.get(x.manager) || 0) + 1); }); return [...n].sort((a, b) => a[0].localeCompare(b[0], 'vi')).map(([text, c]) => ({ text, n: c })); };
  const mgrBox = (id, cur) => `<div class="fx-combo as-mgr"><input class="fx-in" id="${id}" value="${esc(cur)}" placeholder="Tất cả cơ quan quản lý trực tiếp" autocomplete="off" role="combobox" aria-autocomplete="list" aria-label="Lọc theo cơ quan quản lý trực tiếp"><div class="fx-combo-m" role="listbox" hidden></div></div>`;
  function mgrBind(id, rows, set) { const i = $(id); let t; comboAttach(i, i.nextElementSibling, mgrList(rows), 'building', () => set(i.value), 40); i.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => set(i.value), 150); }); }
  function recallDlg(rows) {
    const e = esc, line = r => `<div class="rc-row" data-id="${r.id}"><div class="rc-i"><b>${e(r.name)}</b><small>${e([r.device && 'Số hiệu ' + r.device, r.manager].filter(Boolean).join(' · ') || 'Chưa có mã thiết bị')}</small></div>
      <div class="fx-combo"><input class="fx-in" name="reason" maxlength="200" value="${e(RC_DEFAULT)}" autocomplete="off" aria-label="Lý do thu hồi ${e(r.name)}" placeholder="Lý do thu hồi"><div class="fx-combo-m" role="listbox" hidden></div></div></div>`;
    const b = openDlg(`Thu hồi ${rows.length} chứng thư số`, `<form class="rc-form" novalidate>
      <p class="as-hint"><i class="fa-solid fa-circle-info"></i> Nhập lý do thu hồi cho từng chứng thư (mặc định "${e(RC_DEFAULT)}"). Lý do tự gõ được lưu lại để gợi ý lần sau. Các chứng thư này sẽ chuyển sang "ĐÃ THU HỒI" và biên bản Word được tải về để in, ký tay.</p>
      ${rows.length > 1 ? `<div class="rc-all"><span class="fx-lbl">Lý do chung cho tất cả</span><div class="rc-all-r"><div class="fx-combo"><input class="fx-in" id="rcAllIn" maxlength="200" autocomplete="off" placeholder="Gõ rồi bấm Áp dụng" aria-label="Lý do chung"><div class="fx-combo-m" role="listbox" hidden></div></div><button type="button" class="fx-btn" id="rcAllBtn">Áp dụng</button></div></div>` : ''}
      <div class="rc-list">${rows.map(line).join('')}</div>
      <div class="fx-form-acts"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big danger" id="rcOk"><i class="fa-solid fa-rotate-left"></i> Thu hồi và tải biên bản</button></div></form>`, { wide: true });
    b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    b.querySelectorAll('.fx-combo').forEach(c => comboAttach(c.querySelector('input'), c.querySelector('.fx-combo-m'), reasonList, 'comment-dots'));
    const allIn = b.querySelector('#rcAllIn'); if (allIn) b.querySelector('#rcAllBtn').onclick = () => { const v = allIn.value.trim(); if (!v) return allIn.focus(); b.querySelectorAll('.rc-row input').forEach(i => { i.value = v; }); };
    b.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); const go = $('rcOk'); if (go.disabled) return; go.disabled = true;
      const items = [...b.querySelectorAll('.rc-row')].map(r => ({ id: +r.dataset.id, reason: r.querySelector('input').value.trim() || RC_DEFAULT }));
      try {
        const res = await req('POST', '/api/assets/cks/recall', { items }, true), name = await dlDoc(res, 'BB_THUHOI.docx');
        R.sel.clear(); dlg.close(); toast(`Đã thu hồi ${items.length} chứng thư · ${name}`);
        await loadCks(); await loadRecall(); if ($('rcTable')) { drawRecall(); drawRecallLog(); }
      } catch (er) { go.disabled = false; toast('Không thu hồi được: ' + er.message, 'err'); }
    };
  }

  // ----- Biên bản bàn giao
  function ctsMinutes() {
    return `<div class="as-toolbar"><label class="as-search"><i class="fa-solid fa-magnifying-glass"></i><input type="text" id="minQ" value="${esc(C.mq)}" placeholder="Tìm theo mã biên bản hoặc đơn vị nhận..." aria-label="Tìm biên bản" autocomplete="off"></label></div>
      <div class="fx-card as-tw"><table class="as-table as-cards" id="minTable"><thead><tr><th>STT</th><th>Mã biên bản</th><th>Đơn vị nhận</th><th>Loại thiết bị</th><th>Số CTS</th><th>Ngày bàn giao</th><th>Thao tác</th></tr></thead><tbody></tbody></table></div>
      <div class="as-foot"><span id="minTotal"></span><nav class="as-pager" id="minPager" aria-label="Phân trang"></nav></div>${A.adminNoSecret ? '<p class="as-note">Quản trị viên (không phải root) không xuất được biên bản chữ ký số.</p>' : ''}`;
  }
  function drawMin() {
    const q = C.mq.toLowerCase().trim(), all = Minutes.group(C.rows).filter(g => g.rows.some(r => r.handover)), rank = new Map(all.map((g, i) => [g.code, i + 1]));
    const g = all.filter(x => !q || x.code.toLowerCase().includes(q) || x.manager.toLowerCase().includes(q)), pages = Math.max(1, Math.ceil(g.length / 20)); C.mpage = Math.min(C.mpage, pages);
    const items = g.slice((C.mpage - 1) * 20, C.mpage * 20), e = esc;
    $('minTable').querySelector('tbody').innerHTML = items.length ? items.map(x => `<tr data-code="${e(x.code)}"><td data-l="STT">${rank.get(x.code)}</td><td data-l="Mã"><b>${e(x.code)}</b></td><td data-l="Đơn vị nhận">${e(x.manager)}</td><td data-l="Loại">${e(x.types.join(', '))}</td>
      <td data-l="Số CTS">${x.rows.length}</td><td data-l="Ngày bàn giao">${fd(x.date)}</td><td data-l=""><button type="button" class="fx-btn sm" data-export${A.adminNoSecret ? ' disabled title="Quản trị viên (trừ root) không xuất được biên bản"' : ''}><i class="fa-solid fa-file-word"></i> Xuất biên bản</button></td></tr>`).join('')
      : `<tr><td colspan="7">${empty('file-signature', 'Không có biên bản phù hợp')}</td></tr>`;
    $('minTotal').textContent = `Tổng: ${g.length}` + (g.length !== all.length ? ` (lọc từ ${all.length})` : ''); pager($('minPager'), C.mpage, pages, p => { C.mpage = p; drawMin(); });
  }
  function bindMinutes() {
    drawMin(); let t; $('minQ').oninput = ev => { clearTimeout(t); t = setTimeout(() => { C.mq = ev.target.value; C.mpage = 1; drawMin(); }, 200); };
    $('minTable').querySelector('tbody').addEventListener('click', ev => { const b = ev.target.closest('[data-export]'); if (b && !b.disabled) { const code = b.closest('tr').dataset.code; exportDoc(code, C.rows.filter(r => r.minutes === code)); } });
  }

  // ----- Import file Cục CTS (mẫu: import.js cũ; chỉ bổ sung mã thiết bị / mã CTS / mật khẩu cho chứng thư CHỜ CẤP PHÁT)
  function importDlg(first) {   // first: file đã thả sẵn ở trang Nhập Excel → mở hộp và đọc luôn
    let buf = null, plan = null;
    const b = openDlg('Import chứng thư số', `<div class="as-imp"><p class="as-sub">File Excel (.xlsx): file Cục Chứng thực số trả về hoặc file mẫu đủ các trường</p><div id="impMain"></div>
      <div class="fx-err" id="impErr" role="alert"></div><div class="fx-form-acts"><button type="button" class="fx-btn big" data-close>Đóng</button><button type="button" class="fx-btn big pri" id="impApply" disabled><i class="fa-solid fa-floppy-disk"></i> Ghi vào danh sách</button></div></div>`, { wide: true });
    b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    const main = b.querySelector('#impMain'), apply = b.querySelector('#impApply'), err = b.querySelector('#impErr');
    const kb = f => f.size < 1048576 ? Math.max(1, Math.round(f.size / 1024)) + ' KB' : (f.size / 1048576).toFixed(1) + ' MB';
    const reset = () => {
      buf = plan = null; apply.disabled = true; apply.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Ghi vào danh sách'; err.textContent = '';
      main.innerHTML = `<div class="as-toolbar"><button type="button" class="fx-btn" data-tpl="cks"><i class="fa-solid fa-download"></i> Tải file Excel mẫu</button></div><div class="as-drop" id="impDrop"><span class="cloud"><i class="fa-solid fa-cloud-arrow-up"></i></span><h4>Kéo thả file Excel vào đây</h4><p>hoặc bấm nút bên dưới để chọn từ máy</p><button type="button" class="fx-btn" data-choose><i class="fa-regular fa-folder-open"></i> Chọn tệp</button><small>Chỉ nhận định dạng .xlsx</small></div>
        <div class="as-how"><h5>Cách web xử lý file</h5><div><i class="fa-solid fa-link"></i><span>Ghép theo <b>tên chứng thư</b> với chứng thư đang <em>CHỜ CẤP PHÁT</em> để bổ sung; <b>tên chưa có thì thêm mới</b></span></div>
        <div><i class="fa-solid fa-pen"></i><span>Nhận đủ trường: mã thiết bị, mã CTS, mật khẩu, loại, đơn vị cấp, số văn bản, ngày nhận / bàn giao, tình trạng, ghi chú; ngày nhận mặc định là hôm nay</span></div>
        <div><i class="fa-solid fa-arrows-rotate"></i><span>Đổi tình trạng thành <b>ĐÃ NHẬN VỀ</b>; bàn giao đang trống chuyển thành <b>ĐANG LƯU TRỮ</b></span></div>
        <div><i class="fa-solid fa-shield-halved ok"></i><span>Không ghi đè dữ liệu đã có; tên đã có nhưng không còn chờ cấp phát thì bỏ qua (tránh nhân đôi)</span></div></div>`;
      dropZone(main.querySelector('#impDrop'), load, '.xlsx');
      main.querySelector('[data-tpl]').onclick = () => download('/api/assets/import-template?group=cks').catch(e => toast(e.message, 'err'));
    };
    const fileCard = (f, ok, msg) => `<div class="as-file${ok ? '' : ' bad'}"><span class="fi"><i class="fa-solid ${ok ? 'fa-file-excel' : 'fa-triangle-exclamation'}"></i></span><div><b>${esc(f.name)}</b><small>${msg}</small></div><button type="button" class="fx-btn sm" data-reset>Đổi file</button></div>`;
    const lists = p => [(p.created || []).length ? `<div class="as-coll on"><button type="button" class="as-collh"><i class="fa-solid fa-chevron-down"></i> ${p.created.length} chứng thư sẽ được THÊM MỚI</button><div class="as-collb"><div class="as-tw as-scroll"><table class="as-table"><thead><tr><th>Dòng</th><th>Tên chứng thư</th><th>Loại</th><th>Đơn vị cấp</th><th>Cơ quan quản lý trực tiếp</th><th>Mã thiết bị</th></tr></thead><tbody>${p.created.map(x => `<tr><td>${x.line}</td><td>${esc(x.name)}</td><td>${esc(x.data.type)}</td><td>${esc(x.data.issuer)}</td><td>${esc(x.unit)}</td><td>${esc(x.data.device)}</td></tr>`).join('')}</tbody></table></div></div></div>` : '',
      p.ready.length ? `<div class="as-coll on"><button type="button" class="as-collh"><i class="fa-solid fa-chevron-down"></i> ${p.ready.length} chứng thư chờ cấp phát sẽ được BỔ SUNG</button><div class="as-collb"><div class="as-tw as-scroll"><table class="as-table"><thead><tr><th>Dòng</th><th>Tên chứng thư</th><th>Đơn vị</th><th>Mã thiết bị</th><th>Mã CTS</th><th>Mật khẩu</th></tr></thead><tbody>${p.ready.map(x => `<tr><td>${x.line}</td><td>${esc(x.name)}</td><td>${esc(x.unit)}</td><td>${esc(x.set.device || '')}</td><td>${esc(x.set.code || '')}</td><td class="as-pw">${esc(x.set.password || '')}</td></tr>`).join('')}</tbody></table></div></div></div>` : '',
      p.skipped.length ? `<div class="as-coll"><button type="button" class="as-collh"><i class="fa-solid fa-chevron-down"></i> ${p.skipped.length} dòng bị bỏ qua (xem lý do)</button><div class="as-collb"><div class="as-tw as-scroll"><table class="as-table"><thead><tr><th>Dòng</th><th>Tên</th><th>Lý do</th></tr></thead><tbody>${p.skipped.map(x => `<tr><td>${x.line}</td><td>${esc(x.name)}</td><td>${esc(x.reason)}</td></tr>`).join('')}</tbody></table></div></div></div>` : ''].join('');
    async function load(f) {
      err.textContent = '';
      if (!/\.xlsx$/i.test(f.name)) { main.innerHTML = fileCard(f, false, 'Chỉ nhận file .xlsx'); main.querySelector('[data-reset]').onclick = reset; apply.disabled = true; return; }
      main.innerHTML = fileCard(f, true, '<i class="fa-solid fa-spinner fa-spin"></i> Đang đọc file...'); apply.disabled = true;
      try {
        buf = await f.arrayBuffer(); plan = await req('POST', '/api/assets/cks/import?mode=preview', buf);
        main.innerHTML = fileCard(f, true, `<i class="fa-solid fa-circle-check"></i> Đã đọc xong · ${kb(f)}`) + `<div class="as-istats"><div class="fx-card as-kpi"><small>Dòng trong file</small><b>${plan.total}</b></div><div class="fx-card as-kpi s"><small>Bổ sung</small><b>${plan.ready.length}</b></div><div class="fx-card as-kpi s"><small>Thêm mới</small><b>${plan.created.length}</b></div><div class="fx-card as-kpi w"><small>Bỏ qua</small><b>${plan.skipped.length}</b></div></div>${lists(plan)}`
          + (plan.ready.length || plan.created.length ? '<p class="as-hint"><i class="fa-solid fa-circle-info"></i> Khi ghi: tình trạng → <b>ĐÃ NHẬN VỀ</b>, ngày nhận → hôm nay (nếu chưa có), <b>chưa có ngày bàn giao</b>, thay đổi về bàn giao → <b>ĐANG LƯU TRỮ</b>; đơn vị cấp tự điền theo loại thiết bị (có chữ MẬT → Văn phòng Tỉnh ủy, còn lại → Cục).</p>' : '');
        main.querySelector('[data-reset]').onclick = reset; const nOk = plan.ready.length + plan.created.length; apply.disabled = !nOk; apply.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> Ghi vào danh sách${nOk ? ` (${nOk})` : ''}`;
        main.querySelectorAll('.as-collh').forEach(h => { h.onclick = () => h.parentNode.classList.toggle('on'); });
      } catch (e) { main.innerHTML = fileCard(f, false, esc(e.message)); main.querySelector('[data-reset]').onclick = reset; apply.disabled = true; }
    }
    apply.onclick = async () => {
      apply.disabled = true;
      try { const r = await req('POST', '/api/assets/cks/import?mode=apply', buf); dlg.close(); toast(`Đã nhận về ${r.ready.length + r.created.length} chứng thư (${r.ready.length} bổ sung, ${r.created.length} thêm mới)`); if (location.hash.startsWith('#cks')) { await loadCks(); render(); } }
      catch (e) { err.textContent = e.message; apply.disabled = false; }
    };
    reset(); if (first) load(first);
  }

  // ============ Thiết bị điện tử / Tài sản khác ============
  const L = { device: { q: '', status: '', warranty: '', page: 1, size: 20, data: null, sel: new Map() }, other: { q: '', status: '', page: 1, size: 20, data: null, sel: new Map() } };
  const money = n => n == null || n === '' ? '' : num(n);
  async function vAsset(g) {
    if (!A.groups[g]) return empty('lock', `Bạn không quản lý nhóm ${G[g].label}`);
    const s = L[g], qs = new URLSearchParams({ group: g, q: s.q, status: s.status, page: s.page, size: s.size, warranty: g === 'device' ? s.warranty || '' : '' });
    const d = await req('GET', '/api/assets?' + qs); s.data = d; s.page = d.page;
    setTimeout(() => bindAsset(g), 0);
    return `<div class="as-toolbar"><label class="as-search"><i class="fa-solid fa-magnifying-glass"></i><input type="text" id="aQ" value="${esc(s.q)}" placeholder="${g === 'device' ? 'Tìm mã, tên, model, serial…' : 'Tìm mã, tên, vị trí…'}" aria-label="Tìm tài sản" autocomplete="off"></label>
      <select class="fx-sel" id="aSt" aria-label="Lọc trạng thái"><option value="">Mọi trạng thái</option>${d.statuses.map(x => `<option${x === s.status ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
      ${g === 'device' ? `<select class="fx-sel" id="aWr" aria-label="Lọc bảo hành"><option value="">Bảo hành: tất cả</option><option value="soon"${s.warranty === 'soon' ? ' selected' : ''}>Sắp hết (≤ 60 ngày)</option><option value="expired"${s.warranty === 'expired' ? ' selected' : ''}>Đã hết</option></select>` : ''}
      <button type="button" class="fx-btn" id="aLab" title="In nhãn có mã QR dán lên tài sản"><i class="fa-solid fa-qrcode"></i> In nhãn QR<span id="aLabN"></span></button>
      <button type="button" class="fx-btn" id="aIss" hidden title="Cấp phát các tài sản đã chọn cho một phòng / người, kèm biên bản bàn giao"><i class="fa-solid fa-hand-holding"></i> Cấp phát<span data-n></span></button>
      <button type="button" class="fx-btn" id="aRec" hidden title="Thu hồi các tài sản đã chọn về kho, kèm biên bản thu hồi"><i class="fa-solid fa-rotate-left"></i> Thu hồi<span data-n></span></button>
      <button type="button" class="fx-btn" id="aMin" title="Các biên bản bàn giao / thu hồi đã lập"><i class="fa-solid fa-file-signature"></i> Biên bản</button>
      <button type="button" class="fx-btn" id="aXls"><i class="fa-solid fa-file-excel"></i> Tải Excel</button>
      <button type="button" class="fx-btn pri" id="aAdd"><i class="fa-solid fa-plus"></i> Thêm ${g === 'device' ? 'thiết bị' : 'tài sản'}</button></div>
      <div class="fx-card as-tw"><table class="as-table as-cards"><thead><tr><th class="as-c"><input type="checkbox" class="as-cb" id="aAll" aria-label="Chọn cả trang"></th>${g === 'device' ? '<th>Mã tài sản</th><th>Tên / Model</th><th>Loại</th><th>Serial</th><th>Đang giữ</th><th>Trạng thái</th><th>Bảo hành</th>'
        : '<th>Mã tài sản</th><th>Tên</th><th>Loại</th><th>Vị trí</th><th>Đang giữ</th><th>Nguyên giá</th><th>Trạng thái</th>'}</tr></thead><tbody>
      ${d.items.length ? d.items.map(x => g === 'device' ? `<tr class="row" data-id="${x.id}" tabindex="0"><td class="as-c" data-l=""><input type="checkbox" class="as-cb row-cb" data-sel="${x.id}" aria-label="Chọn ${esc(x.code)}"${s.sel.has(x.id) ? ' checked' : ''}></td><td data-l="Mã" class="as-code">${esc(x.code)}</td><td data-l="Tên">${esc(x.name)}${x.model ? ` <small class="mut">${esc(x.model)}</small>` : ''}</td><td data-l="Loại">${esc(x.kind || '')}</td><td data-l="Serial" class="as-code">${esc(x.serial || '')}</td><td data-l="Đang giữ">${esc(x.holder || 'Kho')}</td><td data-l="Trạng thái">${pill(x.status)}</td><td data-l="Bảo hành">${warrantyCell(x.warranty_until, x.status)}</td></tr>`
        : `<tr class="row" data-id="${x.id}" tabindex="0"><td class="as-c" data-l=""><input type="checkbox" class="as-cb row-cb" data-sel="${x.id}" aria-label="Chọn ${esc(x.code)}"${s.sel.has(x.id) ? ' checked' : ''}></td><td data-l="Mã" class="as-code">${esc(x.code)}</td><td data-l="Tên">${esc(x.name)}</td><td data-l="Loại">${esc(x.kind || '')}</td><td data-l="Vị trí">${esc(x.location || '')}</td><td data-l="Đang giữ">${esc(x.holder || 'Kho')}</td><td data-l="Nguyên giá" class="as-r">${money(x.price)}</td><td data-l="Trạng thái">${pill(x.status)}</td></tr>`).join('')
        : `<tr><td colspan="8">${empty(G[g].icon, `Chưa có ${g === 'device' ? 'thiết bị' : 'tài sản'} nào`, s.q || s.status ? 'Thử bỏ bộ lọc.' : 'Bấm "Thêm" để nhập; nhập nhiều cái cùng lúc bằng ô Số lượng.')}</td></tr>`}</tbody></table></div>
      <div class="as-foot"><label>Hiển thị <select class="fx-sel" id="aSize" aria-label="Số dòng mỗi trang">${[20, 50, 100].map(n => `<option${n === s.size ? ' selected' : ''}>${n}</option>`).join('')}</select> dòng</label><span>Tổng: ${d.total}</span><nav class="as-pager" id="aPager" aria-label="Phân trang"></nav></div>`;
  }
  function bindAsset(g) {
    const s = L[g]; enhance(view); pager($('aPager'), s.data.page, s.data.pages, p => { s.page = p; render(); });
    let t; $('aQ').oninput = ev => { clearTimeout(t); t = setTimeout(async () => { s.q = ev.target.value; s.page = 1; const pos = ev.target.selectionStart; await render(); const i = $('aQ'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }, 300); };
    $('aSt').onchange = ev => { s.status = ev.target.value; s.page = 1; render(); }; $('aSize').onchange = ev => { s.size = +ev.target.value; s.page = 1; render(); };
    $('aAdd').onclick = () => assetForm(g);
    if ($('aWr')) $('aWr').onchange = ev => { s.warranty = ev.target.value; s.page = 1; render(); };
    $('aXls').onclick = () => download(`/api/assets/export?${new URLSearchParams({ group: g, q: s.q, status: s.status })}`).catch(e => toast(e.message, 'err'));
    const sel = s.sel, upd = () => { $('aLabN').textContent = sel.size ? ` (${sel.size})` : ''; for (const k of ['aIss', 'aRec']) { $(k).hidden = !sel.size; $(k).querySelector('[data-n]').textContent = sel.size ? ` (${sel.size})` : ''; } const bx = [...view.querySelectorAll('.row-cb')]; $('aAll').checked = bx.length > 0 && bx.every(b => b.checked); }, bxs = () => [...view.querySelectorAll('.row-cb')];
    view.querySelectorAll('td.as-c').forEach(td => { td.onclick = ev => ev.stopPropagation(); });
    bxs().forEach(b => { b.onchange = () => { const x = s.data.items.find(i => i.id === +b.dataset.sel); if (b.checked) sel.set(x.id, { id: x.id, code: x.code, name: x.name, status: x.status, holder: x.holder }); else sel.delete(x.id); upd(); }; });
    $('aAll').onchange = ev => { bxs().forEach(b => { if (b.checked !== ev.target.checked) { b.checked = ev.target.checked; b.onchange(); } }); }; $('aLab').onclick = () => printLabels(g); upd();
    $('aIss').onclick = () => handoverDlg(g, 'issue', [...sel.values()]); $('aRec').onclick = () => handoverDlg(g, 'recall', [...sel.values()]); $('aMin').onclick = () => minutesList(g);
    const open = tr => assetDetail(g, +tr.dataset.id);
    view.querySelectorAll('tr.row').forEach(tr => { tr.onclick = () => open(tr); tr.onkeydown = ev => { if (ev.key === 'Enter') open(tr); }; });
  }
  /** Ô bảo hành: ngày + nhãn khi còn ≤ 60 ngày / đã hết */
  function warrantyCell(iso, status) {
    if (!iso) return '—'; const t = new Date(); t.setHours(0, 0, 0, 0); const dd = Math.round((new Date(iso + 'T00:00') - t) / 864e5);
    if (status === 'ĐÃ THANH LÝ' || dd > 60) return vn(iso);
    return `${vn(iso)} <span class="as-st ${dd < 0 ? 'bad' : dd <= 14 ? 'warn' : 'info'}">${dd < 0 ? 'Hết hạn' : dd === 0 ? 'Hôm nay' : dd + ' ngày'}</span>`;
  }
  /** Tải tệp từ máy chủ (Excel mẫu / xuất danh sách) */
  async function download(url) {
    const res = await req('GET', url, null, true), m = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get('Content-Disposition') || ''), a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob()); a.download = m ? decodeURIComponent(m[1]) : 'tai-san.xlsx'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  let PEOPLE = {};
  async function people(g) { return PEOPLE[g] ||= await req('GET', '/api/assets/people?group=' + g); }
  /** Hai ô chọn: phòng / đơn vị + người (lọc theo phòng) */
  async function holderPick(g, cur = {}, required) {
    const p = await people(g), dOpt = p.depts.map(d => `<option value="${d.id}"${d.id === cur.dept_id ? ' selected' : ''}>${esc(d.name)}</option>`).join('');
    return `<div class="as-f"><span class="fx-lbl">Phòng / đơn vị${required ? ' *' : ''}</span><select class="fx-in" name="dept_id" aria-label="Phòng / đơn vị"><option value="">— Chưa chọn (trong kho) —</option>${dOpt}</select></div>
      <div class="as-f"><span class="fx-lbl">Người giữ</span><select class="fx-in" name="holder_id" aria-label="Người giữ"><option value="">— Không chọn —</option></select></div>`;
  }
  function wireHolder(b, g, cur = {}) {
    const p = PEOPLE[g], dep = b.querySelector('[name="dept_id"]'), usr = b.querySelector('[name="holder_id"]'); if (!dep || !usr) return;
    const fill = () => { const d = +dep.value; usr.innerHTML = '<option value="">— Không chọn —</option>' + p.users.filter(u => !d || u.dept_id === d).map(u => `<option value="${u.id}"${u.id === cur.holder_id ? ' selected' : ''}>${esc(u.name)}</option>`).join(''); refresh(usr); };
    dep.onchange = fill; fill();
  }
  const FIELDS = {
    device: [['kind', 'Loại (Laptop, Máy in, Switch…)', 'text'], ['brand', 'Hãng', 'text'], ['model', 'Model', 'text'], ['serial', 'Số serial', 'text'], ['bought', 'Ngày mua', 'date'], ['supplier', 'Nhà cung cấp', 'text'],
      ['warranty_until', 'Bảo hành đến', 'date'], ['ip', 'Địa chỉ IP', 'text'], ['mac', 'Địa chỉ MAC', 'text'], ['config', 'Cấu hình', 'textarea'],
      ['price', 'Nguyên giá (đồng)', 'num'], ['in_use_from', 'Đưa vào sử dụng từ', 'date'], ['dep_years', 'Số năm khấu hao (để trống = không khấu hao)', 'num'], ['salvage', 'Giá trị thu hồi ước tính (đồng)', 'num']],
    other: [['kind', 'Loại (Ghế, Bàn, Tủ…)', 'text'], ['price', 'Nguyên giá (đồng)', 'num'], ['in_use_from', 'Đưa vào sử dụng từ', 'date'], ['location', 'Vị trí / Phòng', 'text'],
      ['dep_years', 'Số năm khấu hao (để trống = không khấu hao)', 'num'], ['salvage', 'Giá trị thu hồi ước tính (đồng)', 'num']]
  };
  /** Lần 311: hộp Thêm / Sửa / Chi tiết thiết bị theo mẫu thiết kế người dùng gửi (cùng kiểu hộp Chi tiết chứng thư số): các khối có tiêu đề, 2 cột, chân hộp 2 nút lớn */
  const SECS = {
    device: [['Thông tin chung', ['kind', 'brand', 'model', 'serial']], ['Mua sắm & bảo hành', ['bought', 'supplier', 'warranty_until']], ['Kỹ thuật', ['ip', 'mac', 'config']], ['Tài chính & khấu hao', ['price', 'in_use_from', 'dep_years', 'salvage'], 'fin']],
    other: [['Thông tin chung', ['kind', 'location']], ['Tài chính & khấu hao', ['price', 'in_use_from', 'dep_years', 'salvage'], 'fin']]
  };
  const lab = l => l.replace(/ \(.*\)/, ''), hintOf = l => (/\((.*)\)/.exec(l) || [])[1] || '';
  const PH = { kind: { device: 'Laptop, Máy in, Switch…', other: 'Ghế, Bàn, Tủ…' }, brand: 'Dell, HP…', config: 'CPU, RAM, ổ cứng…', ip: '192.168.0.1', mac: 'AA:BB:CC:DD:EE:FF', dep_years: 'Ví dụ: 5', location: 'Phòng, tầng…' };
  const cdf = (label, v) => `<div class="as-cd-f"><span class="as-cd-l">${label}</span>${v ? `<span class="as-cd-v">${typeof v === 'object' ? v.html : esc(v)}</span>` : '<span class="as-cd-v empty">Chưa cập nhật</span>'}</div>`;
  const cdsec = (title, body, cls = '') => `<section class="as-cd-s${cls}"><h2>${title}</h2><div class="as-cd-sg">${body}</div></section>`;
  /** một ô nhập của khối (g = nhóm, k = tên trường) */
  function sfField(g, k, v) {
    const [, l, t] = FIELDS[g].find(x => x[0] === k), name = lab(l), ph = (PH[k] && (PH[k][g] || PH[k])) || '';
    if (t === 'date') return dateField(k, v[k], name);
    if (t === 'textarea') return `<label class="as-f wide"><span class="fx-lbl">${name}</span><textarea class="fx-in as-ta" name="${k}" rows="3" placeholder="${esc(ph)}">${esc(v[k] || '')}</textarea></label>`;
    const money = k === 'price' || k === 'salvage';
    return `<label class="as-f"><span class="fx-lbl">${name}</span>${money ? '<span class="as-sfx-w">' : ''}<input class="fx-in" name="${k}" type="text"${t === 'num' ? ' inputmode="numeric"' : ''} value="${esc(v[k] ?? '')}" placeholder="${money ? '0' : esc(ph)}" autocomplete="off">${money ? '<i class="as-sfx" aria-hidden="true">đ</i></span>' : ''}${k === 'dep_years' ? '<small class="as-hint">Để trống = không khấu hao</small>' : ''}</label>`;
  }
  async function assetForm(g, cur) {   // cur = { asset, detail } khi sửa
    const v = cur ? { ...cur.detail, name: cur.asset.name, note: cur.asset.note } : {}, lb = G[g].label.toLowerCase();
    let hp = ''; try { if (!cur) hp = await holderPick(g); } catch (e) { return toast(e.message, 'err'); }
    const nameF = `<label class="as-f wide"><span class="fx-lbl">Tên ${g === 'device' ? 'thiết bị' : 'tài sản'} <i class="as-req">*</i></span><input class="fx-in" name="name" type="text" value="${esc(v.name || '')}" required autocomplete="off"></label>`, qtyF = cur ? '' : `<label class="as-f"><span class="fx-lbl">Số lượng</span><input class="fx-in" name="quantity" type="text" inputmode="numeric" value="1" autocomplete="off"><small class="as-hint">Từ 1 đến 500 — mỗi cái một mã</small></label>`;
    const secs = SECS[g].map(([title, keys], i) => cdsec(title, `<div class="as-sg2">${i === 0 ? nameF : ''}${keys.map(k => sfField(g, k, v)).join('')}${i === 0 ? qtyF : ''}</div>`)).join('');
    const b = openDlg(cur ? `Sửa ${lb}` : `Thêm ${lb}`, `<form class="as-sf" novalidate>
      ${secs}
      ${cur ? '' : cdsec('Người giữ ban đầu', `<div class="as-sg2">${hp}</div>`)}
      ${cdsec('Ghi chú', `<div class="as-sg2"><label class="as-f wide"><span class="fx-lbl">Ghi chú</span><textarea class="fx-in as-ta" name="note" rows="3" placeholder="Thông tin thêm…">${esc(v.note || '')}</textarea></label></div>`)}
      <p class="as-hint"><i class="fa-solid fa-hashtag"></i> ${cur ? `Mã tài sản <b class="as-code">${esc(cur.asset.code)}</b> gắn suốt vòng đời, không sửa được. Trạng thái và người giữ đổi bằng thao tác (cấp phát, thu hồi…).` : `Mã tự sinh dạng <b class="as-code">${esc(A.assetCode || 'mã-tổ chức')}-ngày tháng năm-số thứ tự</b>. Chọn phòng / người giữ thì trạng thái là "${g === 'device' ? 'đã cấp phát' : 'đang sử dụng'}".`}</p>
      <div class="as-cd-foot"><div class="as-cd-two"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">${cur ? 'Lưu thay đổi' : 'Thêm ' + lb}</button></div></div></form>`, { wide: true, cls: 'as-cd-dlg as-sf-dlg' });
    dlg.querySelector('.fx-dlg-h h3').innerHTML = `<span class="as-cd-eb">${cur ? esc(cur.asset.code) : 'Tạo mới'}</span><span class="as-cd-t">${cur ? 'Sửa' : 'Thêm'} ${lb}</span>`;
    dateInit(b); b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); }); if (!cur) wireHolder(b, g);
    b.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); const f = ev.target, data = Object.fromEntries(new FormData(f)), go = f.querySelector('.pri');
      try {
        readDates(f, data); data.name = (data.name || '').trim(); if (!data.name) throw new Error('Tên không được để trống.');
        for (const k of ['price', 'salvage', 'dep_years']) if (k in data) data[k] = String(data[k]).replace(/[^\d]/g, '');
        go.disabled = true;
        if (cur) { await req('PATCH', `/api/assets/${cur.asset.id}`, data); dlg.close(); toast('Đã lưu'); render(); }
        else {
          const r = await req('POST', '/api/assets', { ...data, group: g, quantity: data.quantity || 1, dept_id: data.dept_id || null, holder_id: data.holder_id || null });
          dlg.close(); const n = r.items.length; toast(n > 1 ? `Đã thêm ${n}: ${r.items[0].code} … ${r.items[n - 1].code}` : `Đã thêm ${r.items[0].code}`); L[g].page = 1; render();
        }
      } catch (e) { go.disabled = false; toast(e.message, 'err'); }
    };
  }
  async function assetDetail(g, id, tab = 'info') {
    let d; try { d = await req('GET', '/api/assets/' + id); } catch (e) { return toast(e.message, 'err'); }
    const a = d.asset, det = d.detail || {}, e = esc, lb = G[g].label.toLowerCase();
    const fmt = (k, t) => t === 'date' ? vn(det[k]) : k === 'price' || k === 'salvage' ? money(det[k]) : k === 'dep_years' ? (det[k] ? det[k] + ' năm' : '') : det[k];
    const dp = d.depr, sk = d.stock;
    const deprHtml = !dp ? '' : dp.ok ? `<div class="as-depr"><div><small>Khấu hao / tháng</small><b>${num(dp.monthly)}</b></div><div><small>Đã khấu hao</small><b>${dp.months}/${dp.totalMonths} tháng</b></div><div><small>Hao mòn lũy kế</small><b>${num(dp.accumulated)}</b></div><div><small>Giá trị còn lại</small><b>${num(dp.remaining)}</b></div></div><div class="fx-bar"><i style="width:${dp.pct}%"></i></div>`
      : `<div class="as-cd-note"><b aria-hidden="true">!</b><span>Chưa tính khấu hao: ${e(dp.reason)}. Bấm Sửa thông tin để bổ sung.</span></div>`;
    const secs = SECS[g].map(([title, keys, kind]) => cdsec(title, (kind === 'fin' && dp && !dp.ok ? deprHtml : '') + keys.map(k => { const [, l, t] = FIELDS[g].find(x => x[0] === k); return cdf(lab(l), fmt(k, t)); }).join('') + (kind === 'fin' && dp && dp.ok ? deprHtml : ''))).join('')
      + cdsec('Ghi chú', cdf('Nội dung ghi chú', a.note), ' full');
    const hist = `<div class="as-tl">${d.events.map(x => `<div><b>${e(x.kindLabel)}</b>${x.from_text || x.to_text ? `<br><small>${e(x.from_text || '')}${x.from_text && x.to_text ? ' → ' : ''}${e(x.to_text || '')}</small>` : ''}<br><small class="mut">${when(x.at)} · ${e(x.byName)}${x.note ? ' · ' + e(x.note) : ''}</small>${x.minutes_id ? `<div class="as-mdoc"><button type="button" class="fx-btn sm" data-mdoc="${x.minutes_id}"><i class="fa-solid fa-file-word"></i> Tải biên bản ${e(x.minutes_code)}</button></div>` : ''}</div>`).join('') || '<p class="mut">Chưa có lịch sử.</p>'}</div>`;
    const stockBar = sk ? `<div class="as-skbar"><div><b><i class="fa-solid fa-clipboard-check"></i> Đang kiểm kê: ${e(sk.name)}</b><small>${sk.result ? 'Đã ghi: ' + RES[sk.result][0] : 'Chưa kiểm — chọn kết quả'}</small></div><div class="as-skbtns">${Object.entries(RES).map(([k, v]) => `<button type="button" class="fx-btn sm${sk.result === k ? ' pri' : ''}" data-sk="${k}"><i class="fa-solid ${v[2]}"></i> ${v[0]}</button>`).join('')}</div></div>` : '';
    const b = openDlg(a.name, `<div class="as-cd-tabs" role="tablist"><button type="button" role="tab" data-t="info" aria-selected="${tab === 'info'}">Thông tin</button><button type="button" role="tab" data-t="hist" aria-selected="${tab === 'hist'}">Lịch sử (${d.events.length})</button></div>
      ${stockBar}${tab === 'info' ? `<div class="as-cd-g">${secs}</div>` : hist}
      <div class="as-cd-foot"><div class="as-cd-acts"><button type="button" class="fx-btn" data-lab><i class="fa-solid fa-qrcode"></i> In nhãn</button>${d.actions.map(x => `<button type="button" class="fx-btn" data-ev="${x.kind}">${e(x.label)}</button>`).join('')}</div>
        <div class="as-cd-two"><button type="button" class="fx-btn big danger as-cd-del" data-del>Xóa</button>${a.status !== 'ĐÃ THANH LÝ' ? '<button type="button" class="fx-btn big pri" data-edit><i class="fa-solid fa-pen"></i> Sửa thông tin</button>' : '<button type="button" class="fx-btn big" data-close>Đóng</button>'}</div></div>`, { wide: true, cls: 'as-cd-dlg' });
    dlg.querySelector('.fx-dlg-h h3').innerHTML = `<span class="as-cd-eb">Chi tiết ${e(lb)}</span><span class="as-cd-t">${e(a.name)}</span><span class="as-cd-chips">${pill(a.status)}<span class="as-chip">Đang giữ: ${e(a.holder || 'Kho')}</span><span class="as-chip as-code">${e(a.code)} <button type="button" class="as-ia" data-copy title="Chép mã" aria-label="Chép mã"><i class="fa-regular fa-copy"></i></button></span></span>`;
    b.querySelectorAll('[data-t]').forEach(x => { x.onclick = () => assetDetail(g, id, x.dataset.t); });
    b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    const cp = dlg.querySelector('[data-copy]'); if (cp) cp.onclick = () => { navigator.clipboard && navigator.clipboard.writeText(a.code).then(() => toast('Đã chép mã ' + a.code)); };
    b.querySelector('[data-edit]')?.addEventListener('click', () => assetForm(g, d));
    b.querySelector('[data-lab]').onclick = () => labelDlg({ items: [{ code: a.code, name: a.name }], title: 'In nhãn: ' + a.code });
    b.querySelectorAll('[data-sk]').forEach(x => { x.onclick = async () => {
      let note = ''; if (x.dataset.sk !== 'found') { note = await ask(`Ghi chú cho kết quả "${RES[x.dataset.sk][0]}" (không bắt buộc)`, { prompt: true, placeholder: 'Ví dụ: để ở phòng 204', ok: 'Lưu' }); if (note === null) return; }
      try { await req('PUT', `/api/assets/stocktakes/${d.stock.id}/items/${d.stock.item_id}`, { result: x.dataset.sk, note }); toast('Đã ghi kết quả kiểm kê'); assetDetail(g, id, tab); } catch (er) { toast(er.message, 'err'); }
    }; });
    b.querySelector('[data-del]').onclick = async () => {
      if (!await ask(`Xóa "${a.name}" (${a.code})?\nChỉ xóa được khi chưa có thao tác cấp phát / thu hồi nào (nhập nhầm). Mã đã cấp không dùng lại.`, { danger: true, ok: 'Xóa' })) return;
      try { await req('DELETE', '/api/assets/' + id); dlg.close(); toast('Đã xóa'); render(); } catch (er) { toast(er.message, 'err'); }
    };
    b.querySelectorAll('[data-ev]').forEach(x => { x.onclick = () => doEvent(g, id, a, x.dataset.ev, x.textContent.trim()); });
    b.querySelectorAll('[data-mdoc]').forEach(x => { x.onclick = () => download(`/api/assets/handover/${x.dataset.mdoc}/doc`).catch(er => toast(er.message, 'err')); });
  }
  async function doEvent(g, id, a, kind, label) {
    // Lần 398: cấp phát / thu hồi (tài sản khác: nhập lại kho từ "đang sử dụng") đi qua hộp lập biên bản
    if (kind === 'issue' || kind === 'recall' || (g === 'other' && kind === 'stock' && a.status === 'ĐANG SỬ DỤNG')) return handoverDlg(g, kind === 'issue' ? 'issue' : 'recall', [{ id, code: a.code, name: a.name, status: a.status, holder: a.holder }]);
    const note = await ask(`${label}: ${a.name} (${a.code})`, { prompt: true, placeholder: 'Ghi chú (không bắt buộc)', ok: label, danger: kind === 'dispose' }); if (note === null) return;
    try { await req('POST', `/api/assets/${id}/events`, { kind, note }); toast(`Đã ${label.toLowerCase()}`); await assetDetail(g, id, 'hist'); render(); } catch (e) { toast(e.message, 'err'); }
  }

  /** Lần 398: cấp phát / thu hồi một hoặc nhiều tài sản + biên bản Word (mẫu của tổ chức hoặc mẫu có sẵn). items: [{ id, code, name, status, holder }] */
  async function handoverDlg(g, kind, items) {
    if (!items.length) return;
    const issue = kind === 'issue', verb = issue ? 'cấp phát' : 'thu hồi', lb = G[g].label.toLowerCase(), e = esc;
    let hp = ''; if (issue) { try { hp = await holderPick(g, {}, true); } catch (er) { return toast(er.message, 'err'); } }
    const inp = (name, label, ph, val = '') => `<label class="as-f"><span class="fx-lbl">${label}</span><input class="fx-in" name="${name}" type="text" value="${e(val)}" placeholder="${e(ph)}" autocomplete="off"></label>`;
    const list = `<div class="as-hov-list">${items.map(x => `<div><b class="as-code">${e(x.code)}</b><span>${e(x.name)}</span><small>${e(x.status || '')}${x.holder ? ' · ' + e(x.holder) : ''}</small></div>`).join('')}</div>`;
    const b = openDlg(`${issue ? 'Cấp phát' : 'Thu hồi'} ${lb}`, `<form class="as-sf" novalidate>
      ${cdsec(`${items.length} ${lb} sẽ ${verb}`, list)}
      ${issue ? cdsec('Bên nhận', `<div class="as-sg2">${hp}</div>`) : ''}
      ${cdsec('Đại diện hai bên trên biên bản', `<div class="as-sg2">
        ${inp('g_name', 'Đại diện bên giao', issue ? 'Để trống: bạn' : 'Để trống: người đang giữ')}${inp('g_pos', 'Chức vụ bên giao', 'Để trống: theo tài khoản')}
        ${inp('r_name', 'Đại diện bên nhận', issue ? 'Để trống: người nhận đã chọn' : 'Để trống: bạn')}${inp('r_pos', 'Chức vụ bên nhận', 'Để trống: theo tài khoản')}
        <p class="as-hint wide">Tên, chức vụ, phòng tự điền theo tài khoản. Người khác ký thay thì gõ vào đây.</p></div>`)}
      ${cdsec('Nội dung biên bản', `<div class="as-sg2">${inp('condition', `Tình trạng khi ${issue ? 'bàn giao' : 'thu hồi'}`, 'Bình thường', 'Bình thường')}${inp('note', 'Ghi chú', 'Không bắt buộc')}</div>`)}
      <p class="as-hint"><i class="fa-solid fa-file-word"></i> Bấm nút là ${verb} luôn và tải biên bản Word về. In lại được ở nút "Biên bản" hoặc tab Lịch sử của từng tài sản.</p>
      <div class="as-cd-foot"><div class="as-cd-two"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri"><i class="fa-solid fa-file-signature"></i> ${issue ? 'Cấp phát' : 'Thu hồi'} &amp; xuất biên bản</button></div></div></form>`, { wide: true, cls: 'as-cd-dlg as-sf-dlg' });
    dlg.querySelector('.fx-dlg-h h3').innerHTML = `<span class="as-cd-eb">Biên bản ${issue ? 'bàn giao' : 'thu hồi'}</span><span class="as-cd-t">${issue ? 'Cấp phát' : 'Thu hồi'} ${items.length > 1 ? items.length + ' ' : ''}${e(lb)}</span>`;
    b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); }); if (issue) wireHolder(b, g);
    b.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target)), go = ev.target.querySelector('.pri');
      if (issue && !f.dept_id && !f.holder_id) return toast('Hãy chọn phòng / người nhận.', 'err');
      go.disabled = true;
      try {
        const r = await req('POST', '/api/assets/handover', { group: g, kind, ids: items.map(x => x.id), dept_id: f.dept_id || null, holder_id: f.holder_id || null,
          giver: { name: f.g_name, position: f.g_pos }, receiver: { name: f.r_name, position: f.r_pos }, condition: f.condition, note: f.note });
        dlg.close(); L[g].sel.clear(); toast(`Đã ${verb} ${r.count} ${lb} · biên bản ${r.code}`);
        try { await download(`/api/assets/handover/${r.id}/doc`); } catch (er) { toast('Đã ghi nhưng chưa tải được biên bản: ' + er.message + ' (tải lại ở nút "Biên bản")', 'err'); }
        render();
      } catch (er) { go.disabled = false; toast(er.message, 'err'); }
    };
  }
  /** Danh sách biên bản bàn giao / thu hồi đã lập (tải lại file) */
  async function minutesList(g) {
    let rs; try { rs = await req('GET', '/api/assets/handover?group=' + g); } catch (er) { return toast(er.message, 'err'); }
    const e = esc, b = openDlg(`Biên bản ${G[g].label.toLowerCase()}`, rs.length ? `<div class="as-tw as-scroll"><table class="as-table as-cards as-mlist"><thead><tr><th>Mã biên bản</th><th>Loại</th><th>Ngày lập</th><th>Số tài sản</th><th>Bên giao → bên nhận</th><th>Người lập</th><th></th></tr></thead><tbody>
      ${rs.map(r => `<tr><td data-l="Mã" class="as-code"><b>${e(r.code)}</b></td><td data-l="Loại">${r.kind === 'issue' ? 'Bàn giao' : 'Thu hồi'}</td><td data-l="Ngày lập">${when(r.at)}</td><td data-l="Số tài sản">${r.count}</td><td data-l="Hai bên">${e(r.giver)} → ${e(r.receiver)}</td><td data-l="Người lập">${e(r.byName)}</td>
        <td><button type="button" class="fx-btn sm" data-mdoc="${r.id}"><i class="fa-solid fa-file-word"></i> Tải</button></td></tr>`).join('')}</tbody></table></div>`
      : empty('fa-file-signature', 'Chưa có biên bản nào', 'Chọn tài sản trong danh sách rồi bấm "Cấp phát" hoặc "Thu hồi" để lập biên bản.'), { wide: true });
    b.querySelectorAll('[data-mdoc]').forEach(x => { x.onclick = () => download(`/api/assets/handover/${x.dataset.mdoc}/doc`).catch(er => toast(er.message, 'err')); });
  }

  // ============ Nhập Excel ============
  function vImport() {
    const noSec = A.adminNoSecret;
    setTimeout(() => {
      view.querySelectorAll('[data-tpl]').forEach(x => { x.onclick = () => download('/api/assets/import-template?group=' + x.dataset.tpl).catch(e => toast(e.message, 'err')); });
      view.querySelectorAll('[data-xl]').forEach(z => dropZone(z, f => xlImport(z.dataset.xl, f), '.xlsx'));
    }, 0);
    return `<div class="as-imps">${A.groups.cks ? `<div class="fx-card"><h3 class="as-h3"><i class="fa-solid fa-certificate"></i> Chữ ký số — Import chứng thư</h3><p class="mut as-p">Tải file mẫu, điền (hoặc dùng file Excel do Cục Chứng thực số trả về), rồi thả file vào đây: chứng thư đang CHỜ CẤP PHÁT được bổ sung mã thiết bị, mã CTS, mật khẩu; tên chưa có thì thêm mới (không ghi đè dữ liệu đã có). Có xem trước từng dòng.${noSec ? ' <b>Quản trị viên (trừ root) không import được.</b>' : ''}</p>
        ${noSec ? '' : `<div class="as-toolbar"><button type="button" class="fx-btn" data-tpl="cks"><i class="fa-solid fa-download"></i> Tải file Excel mẫu</button></div><div class="as-drop" data-xl="cks"><span class="cloud"><i class="fa-solid fa-cloud-arrow-up"></i></span><h4>Kéo thả file Excel vào đây</h4><p>hoặc bấm nút bên dưới để chọn từ máy</p><button type="button" class="fx-btn" data-choose><i class="fa-regular fa-folder-open"></i> Chọn tệp</button><small>Chỉ nhận định dạng .xlsx</small></div>`}</div>` : ''}
      ${['device', 'other'].filter(g => A.groups[g]).map(g => `<div class="fx-card"><h3 class="as-h3"><i class="fa-solid ${G[g].icon}"></i> ${G[g].label} — nhập từ Excel</h3><p class="mut as-p">Tải file mẫu, điền (mỗi dòng một loại, cột <b>Số lượng</b> tạo nhiều tài sản cùng lúc, mỗi cái một mã), rồi thả file vào đây. Có xem trước từng dòng; dòng lỗi được liệt kê lý do, phải sửa hết mới ghi.</p><div class="as-toolbar"><button type="button" class="fx-btn" data-tpl="${g}"><i class="fa-solid fa-download"></i> Tải file Excel mẫu</button></div><div class="as-drop" data-xl="${g}"><span class="cloud"><i class="fa-solid fa-cloud-arrow-up"></i></span><h4>Kéo thả file Excel vào đây</h4><p>hoặc bấm nút bên dưới để chọn từ máy</p><button type="button" class="fx-btn" data-choose><i class="fa-regular fa-folder-open"></i> Chọn tệp</button><small>Chỉ nhận định dạng .xlsx</small></div></div>`).join('')}</div>`;
  }

  /** Import Excel thiết bị / tài sản khác: xem trước → ghi (một giao dịch; còn dòng lỗi thì không ghi) */
  async function xlImport(g, f) {
    if (g === 'cks') return importDlg(f);   // chữ ký số: file của Cục CTS có luồng riêng (ghép theo tên, bổ sung mã / mật khẩu)
    if (!/\.xlsx$/i.test(f.name)) return toast('Chỉ nhận file .xlsx', 'err');
    const b = openDlg(`Nhập ${G[g].label.toLowerCase()} từ Excel`, `<div class="as-imp"><div id="xlMain"><div class="fx-loading"><i class="fa-solid fa-spinner fa-spin"></i> Đang đọc file...</div></div><div class="fx-err" id="xlErr" role="alert"></div>
      <div class="fx-form-acts"><button type="button" class="fx-btn big" data-close>Đóng</button><button type="button" class="fx-btn big pri" id="xlGo" disabled><i class="fa-solid fa-floppy-disk"></i> Ghi vào danh sách</button></div></div>`, { wide: true });
    b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    const main = b.querySelector('#xlMain'), go = b.querySelector('#xlGo'), err = b.querySelector('#xlErr'), buf = await f.arrayBuffer(), e = esc;
    try {
      const p = await req('POST', `/api/assets/import?group=${g}&mode=preview`, buf), n = p.ready.reduce((s, x) => s + x.qty, 0);
      const tbl = (cols, rows) => `<div class="as-tw as-scroll"><table class="as-table"><thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
      main.innerHTML = `<div class="as-file"><span class="fi"><i class="fa-solid fa-file-excel"></i></span><div><b>${e(f.name)}</b><small>Đã đọc xong</small></div></div>
        <div class="as-istats"><div class="fx-card as-kpi"><small>Dòng trong file</small><b>${p.total}</b></div><div class="fx-card as-kpi s"><small>Hợp lệ (${num(n)} tài sản)</small><b>${p.ready.length}</b></div><div class="fx-card as-kpi ${p.skipped.length ? 'd' : ''}"><small>Lỗi</small><b>${p.skipped.length}</b></div></div>
        ${p.skipped.length ? `<div class="as-coll on"><button type="button" class="as-collh"><i class="fa-solid fa-chevron-down"></i> ${p.skipped.length} dòng lỗi — sửa file rồi nhập lại</button><div class="as-collb">${tbl(['Dòng', 'Tên', 'Lý do'], p.skipped.map(x => `<tr><td>${x.line}</td><td>${e(x.name)}</td><td>${e(x.reason)}</td></tr>`).join(''))}</div></div>` : ''}
        ${p.ready.length ? `<div class="as-coll${p.skipped.length ? '' : ' on'}"><button type="button" class="as-collh"><i class="fa-solid fa-chevron-down"></i> ${p.ready.length} dòng sẽ được ghi</button><div class="as-collb">${tbl(['Dòng', 'Tên', 'Số lượng', 'Phòng giữ'], p.ready.map(x => `<tr><td>${x.line}</td><td>${e(x.name)}</td><td>${x.qty}</td><td>${e(x.dept) || 'Kho'}</td></tr>`).join(''))}</div></div>` : ''}
        ${p.skipped.length ? '<p class="as-hint"><i class="fa-solid fa-circle-info"></i> Chỉ ghi được khi không còn dòng lỗi (tránh nhập thiếu một nửa).</p>' : ''}`;
      main.querySelectorAll('.as-collh').forEach(h => { h.onclick = () => h.parentNode.classList.toggle('on'); });
      go.disabled = !p.ready.length || !!p.skipped.length; go.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> Ghi vào danh sách${p.ready.length ? ` (${num(n)})` : ''}`;
    } catch (er) { main.innerHTML = `<div class="as-file bad"><span class="fi"><i class="fa-solid fa-triangle-exclamation"></i></span><div><b>${e(f.name)}</b><small>${e(er.message)}</small></div></div>`; }
    go.onclick = async () => {
      go.disabled = true; err.textContent = '';
      try { const r = await req('POST', `/api/assets/import?group=${g}&mode=apply`, buf); dlg.close(); toast(`Đã nhập ${num(r.created)} ${G[g].label.toLowerCase()}`); L[g].page = 1; location.hash = g; render(); }
      catch (er) { err.textContent = er.message; go.disabled = false; }
    };
  }

  // ============ Cơ quan quản lý trực tiếp ============
  const U = { q: '' };
  async function vUnits() {
    if (!A.groups.cks) return empty('lock', 'Chỉ người được phân nhóm chữ ký số xem được');
    const rows = await req('GET', '/api/assets/units'), can = ME.role === 'root' || ME.role === 'admin';
    setTimeout(() => {
      enhance(view); const draw = () => {
        const q = U.q.toLowerCase().trim(), f = rows.filter(x => !q || x.name.toLowerCase().includes(q));
        $('uBody').innerHTML = f.length ? f.map((x, i) => `<tr data-id="${x.id}"><td data-l="STT">${i + 1}</td><td data-l="Tên đơn vị">${esc(x.name)}</td><td data-l="Số chứng thư">${x.used}</td><td data-l=""><button type="button" class="fx-btn sm" data-edit>Sửa</button> ${can ? `<button type="button" class="fx-btn sm danger" data-del${x.used ? ` disabled title="Đang có ${x.used} chứng thư dùng"` : ''}>Xóa</button>` : ''}</td></tr>`).join('') : `<tr><td colspan="4">${empty('building', 'Không có đơn vị phù hợp')}</td></tr>`;
      };
      draw(); $('uQ').oninput = ev => { U.q = ev.target.value; draw(); };
      $('uAdd').onclick = () => unitDlg(null); $('uBody').onclick = ev => {
        const tr = ev.target.closest('tr[data-id]'); if (!tr) return; const x = rows.find(r => r.id === +tr.dataset.id);
        if (ev.target.closest('[data-edit]')) unitDlg(x); else if (ev.target.closest('[data-del]') && !ev.target.closest('[disabled]')) delUnit(x);
      };
    }, 0);
    return `<div class="as-toolbar"><label class="as-search"><i class="fa-solid fa-magnifying-glass"></i><input type="text" id="uQ" value="${esc(U.q)}" placeholder="Tìm tên đơn vị..." aria-label="Tìm đơn vị" autocomplete="off"></label><button type="button" class="fx-btn pri" id="uAdd"><i class="fa-solid fa-plus"></i> Thêm đơn vị</button></div>
      <p class="as-note top"><i class="fa-solid fa-circle-info"></i> Danh mục dùng để gợi ý khi nhập "Cơ quan quản lý trực tiếp" (gõ chữ đầu là hiện gợi ý, không phân biệt hoa thường). Vẫn có thể gõ tên mới khi nhập chứng thư.</p>
      <div class="fx-card as-tw"><table class="as-table as-cards"><thead><tr><th>STT</th><th>Tên đơn vị</th><th>Số chứng thư</th><th>Thao tác</th></tr></thead><tbody id="uBody"></tbody></table></div>`;
  }
  function unitDlg(x) {
    const b = openDlg(x ? 'Sửa đơn vị' : 'Thêm đơn vị', `<form novalidate><label class="fx-lbl" for="uName">Tên đơn vị</label><input class="fx-in" id="uName" value="${esc(x ? x.name : '')}" autocomplete="off" required>${x ? '<p class="as-hint">Đổi tên sẽ cập nhật tên cơ quan quản lý trực tiếp trên mọi chứng thư đang dùng.</p>' : ''}
      <div class="fx-form-acts"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Lưu</button></div></form>`);
    b.querySelectorAll('[data-close]').forEach(y => { y.onclick = () => dlg.close(); }); b.querySelector('input').focus();
    b.querySelector('form').onsubmit = async ev => { ev.preventDefault(); try { await req(x ? 'PATCH' : 'POST', '/api/assets/units' + (x ? '/' + x.id : ''), { name: $('uName').value }); dlg.close(); toast('Đã lưu đơn vị'); render(); } catch (e) { toast(e.message, 'err'); } };
  }
  async function delUnit(x) { if (!await ask(`Xóa đơn vị "${x.name}"?`, { danger: true, ok: 'Xóa' })) return; try { await req('DELETE', '/api/assets/units/' + x.id); toast('Đã xóa'); render(); } catch (e) { toast(e.message, 'err'); } }

  // ============ Phân quyền nhóm ============
  /** Hàng người dùng gom theo CÂY TỔ CHỨC (cơ quan → tổ chức → đơn vị / phòng → phòng con), thu / phóng từng nút; người chưa có phòng ở nhóm cuối */
  const accShut = new Set(); let accInit = false, ACC = null;
  function accRows(d) {
    const e = esc, cols = d.assignable.length + 3, by = new Map(), kids = new Map(), add = (m, k, v) => (m.get(k) || m.set(k, []).get(k)).push(v);
    // Cùng cách chia như Quản trị → Tài khoản: lãnh đạo tổ chức (chức vụ cấp tổ chức, không thuộc phòng) → các phòng / đơn vị → "Chưa thuộc phòng"
    d.users.forEach(u => add(by, u.atSo ? 'so' + u.orgId : u.deptId ? String(u.deptId) : 'none' + u.orgId, u));
    d.depts.forEach(x => add(kids, x.parent ? String(x.parent) : '0', x));
    const cnt = new Map(), count = x => { const k = String(x.id); if (!cnt.has(k)) cnt.set(k, (by.get(k) || []).length + (x.level === 2 ? (by.get('so' + k) || []).length + (by.get('none' + k) || []).length : 0) + (kids.get(k) || []).reduce((s, c) => s + count(c), 0)); return cnt.get(k); };
    if (!accInit) { accInit = true; d.depts.filter(x => x.level >= 3).forEach(x => accShut.add(String(x.id))); }   // lần đầu: mở tới cấp tổ chức, phòng đóng
    const urow = (u, depth) => `<tr class="as-urow"><td data-l="" class="as-un" style="padding-left:${12 + depth * 22}px"><b>${e(u.name)}</b> <small class="mut">${e(u.username)}</small></td><td data-l="Phòng" class="as-hide-m">${e(u.dept)}</td>${d.assignable.map(g => `<td data-l="${G[g].label}"><button type="button" class="as-sw" role="switch" aria-checked="${!!u.groups[g]}" data-sw="${g}" data-u="${u.id}" aria-label="${G[g].label} cho ${e(u.name)}"><i></i></button></td>`).join('')}<td data-l="Phân bởi" class="mut">${e([...new Set(Object.values(u.groups).map(x => x.by))].join(', '))}</td></tr>`;
    const out = [];
    const head = (key, depth, cls, icon, name, n) => { const shut = accShut.has(key); out.push(`<tr class="as-grp ${cls}" data-g="${key}" tabindex="0" role="button" aria-expanded="${!shut}"><td colspan="${cols}" style="padding-left:${10 + depth * 22}px"><i class="fa-solid fa-chevron-down as-chev${shut ? ' shut' : ''}"></i> <i class="fa-solid ${icon}"></i> ${e(name)} <em>${n}</em></td></tr>`); return !shut; };
    const leaf = (key, depth, icon, name) => { const us = by.get(key) || []; if (us.length && head(key, depth, 'l3', icon, name, us.length)) us.forEach(u => out.push(urow(u, depth + 1))); };
    const walk = (x, depth) => {
      const k = String(x.id), n = count(x); if (!n) return;
      if (!head(k, depth, 'l' + Math.min(x.level, 4), x.level <= 2 ? 'fa-sitemap' : 'fa-people-group', x.name, n)) return;
      if (x.level === 2) leaf('so' + k, depth + 1, 'fa-landmark', 'Lãnh đạo tổ chức'); else (by.get(k) || []).forEach(u => out.push(urow(u, depth + 1)));
      (kids.get(k) || []).forEach(c => walk(c, depth + 1));
      if (x.level === 2) leaf('none' + k, depth + 1, 'fa-circle-question', 'Chưa thuộc phòng');
    };
    (kids.get('0') || []).forEach(x => walk(x, 0));
    return out.join('') || `<tr><td colspan="${cols}">${empty('users', 'Chưa có người dùng nào trong tổ chức')}</td></tr>`;
  }
  async function vAccess() {
    if (!A.canAssign) return empty('lock', 'Chỉ root và quản trị viên tổ chức phân nhóm được');
    const d = await req('GET', '/api/assets/access'), e = esc; ACC = d;
    setTimeout(() => {
      const tog = g => { const id = g.dataset.g; if (accShut.has(id)) accShut.delete(id); else accShut.add(id); $('acBody').innerHTML = accRows(ACC); };
      $('acAll').onclick = () => { accShut.clear(); $('acBody').innerHTML = accRows(ACC); };
      $('acNone').onclick = () => { ACC.depts.forEach(x => { accShut.add(String(x.id)); if (x.level === 2) { accShut.add('so' + x.id); accShut.add('none' + x.id); } }); $('acBody').innerHTML = accRows(ACC); };
      $('acBody').onkeydown = ev => { const g = ev.target.closest('.as-grp'); if (g && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); tog(g); } };
      $('acBody').onclick = async ev => {
        const g = ev.target.closest('.as-grp'); if (g) return tog(g);
        const s = ev.target.closest('[data-sw]'); if (!s || s.disabled) return; const on = s.getAttribute('aria-checked') !== 'true';
        s.disabled = true;
        try { await req('PUT', '/api/assets/access', { userId: +s.dataset.u, group: s.dataset.sw, on }); s.setAttribute('aria-checked', on); toast(on ? 'Đã phân nhóm' : 'Đã thu hồi nhóm'); render(true); } catch (er) { toast(er.message, 'err'); s.disabled = false; }
      };
    }, 0);
    return `<p class="as-note top"><i class="fa-solid fa-circle-info"></i> Chỉ phân được nhóm mà chính bạn đang quản lý, cho người trong tổ chức của bạn. Mỗi lần phân có ghi người phân và thời điểm. Nhóm Chữ ký số là nhóm nhạy cảm: quản trị viên không được phân thì không thấy.</p>
      <div class="as-toolbar"><button type="button" class="fx-btn" id="acAll"><i class="fa-solid fa-angles-down"></i> Mở hết</button><button type="button" class="fx-btn" id="acNone"><i class="fa-solid fa-angles-up"></i> Thu hết</button></div>
      <div class="fx-card as-tw"><table class="as-table as-cards"><thead><tr><th>Người dùng</th><th>Phòng</th>${d.assignable.map(g => `<th>${G[g].label}${G[g].sec ? ' <i class="fa-solid fa-lock"></i>' : ''}</th>`).join('')}<th>Phân bởi</th></tr></thead><tbody id="acBody">
      ${accRows(d)}</tbody></table></div>`;
  }

  // ============ In nhãn / mã QR (Lần 248) ============
  // Nhãn = mã QR + mã tài sản + tên. QR chứa địa chỉ taisan.html#asset/<mã>: quét bằng điện thoại → mở đúng tài sản (phải đăng nhập, quyền như thường; đang có đợt kiểm kê mở thì bấm kết quả ngay trong hộp chi tiết).
  const LABELS = { a4_24: ['A4 · 24 nhãn/trang (63 × 35 mm)', 63, 35, 3], a4_40: ['A4 · 40 nhãn/trang (47 × 28 mm)', 47, 28, 4], roll: ['Tem cuộn 50 × 30 mm (mỗi nhãn một trang)', 50, 30, 1] };
  const qrSvg = text => { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 1, margin: 0, scalable: true }); };
  const labelUrl = code => `${location.origin}/taisan.html#asset/${encodeURIComponent(code)}`;
  const labelHtml = (it, p, withName) => `<div class="as-lab"><span class="as-lab-q">${qrSvg(labelUrl(it.code))}</span><div class="as-lab-t"><b>${esc(it.code)}</b>${withName ? `<span>${esc(it.name)}</span>` : ''}</div></div>`;
  /** o: { items: [{ code, name }], all: { n, load: async () => items } | null, title } */
  function labelDlg(o) {
    const e = esc, preset = (() => { try { return localStorage.getItem('qlts-label') || 'a4_24'; } catch { return 'a4_24'; } })();
    const b = openDlg(o.title || 'In nhãn tài sản', `<form class="as-fg" novalidate>
      ${o.all ? `<div class="as-f wide"><span class="fx-lbl">In cho</span><div class="as-rad"><label><input type="radio" name="src" value="sel"${o.items.length ? ' checked' : ' disabled'}> Các dòng đã chọn (${o.items.length})</label><label><input type="radio" name="src" value="all"${o.items.length ? '' : ' checked'}> Tất cả đang lọc (${num(o.all.n)})</label></div></div>` : ''}
      <label class="as-f wide"><span class="fx-lbl">Khổ giấy / tem</span><select class="fx-in" name="preset">${Object.entries(LABELS).map(([k, v]) => `<option value="${k}"${k === preset ? ' selected' : ''}>${v[0]}</option>`).join('')}</select></label>
      <label class="as-f wide as-inl"><input type="checkbox" class="as-cb" name="nm" checked> <span>In kèm tên tài sản</span></label>
      <div class="as-f wide"><span class="fx-lbl">Xem trước</span><div class="as-lab-pv" id="labPv"></div></div>
      <p class="as-hint wide"><i class="fa-solid fa-print"></i> Chọn "Lưu dạng PDF" hoặc máy in ở hộp thoại in. Nên đặt tỷ lệ in <b>100%</b> (không "Vừa trang") để nhãn đúng kích thước. <span id="labCount"></span></p>
      <div class="fx-form-acts wide"><button type="button" class="fx-btn big" data-close>Đóng</button><button class="fx-btn big pri" id="labGo"><i class="fa-solid fa-print"></i> In</button></div></form>`, { wide: true });
    b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    const f = b.querySelector('form'), pv = b.querySelector('#labPv'), cnt = b.querySelector('#labCount');
    const cur = () => LABELS[f.preset.value], count = () => f.src && f.src.value === 'all' ? o.all.n : o.items.length;
    const draw = () => {
      const [, w, h] = cur(), it = (f.src && f.src.value === 'all' ? [{ code: 'mã-sẽ-hiện-ở-đây', name: 'Tên tài sản' }] : o.items).slice(0, 3);
      pv.style.setProperty('--lw', w + 'mm'); pv.style.setProperty('--lh', h + 'mm'); pv.innerHTML = it.map(x => labelHtml(x, cur(), f.nm.checked)).join('');
      const per = f.preset.value === 'a4_24' ? 24 : f.preset.value === 'a4_40' ? 40 : 1; cnt.textContent = `${num(count())} nhãn · khoảng ${Math.ceil(count() / per)} trang.`;
    };
    f.addEventListener('change', draw); draw();
    f.onsubmit = async ev => {
      ev.preventDefault(); const go = b.querySelector('#labGo'); go.disabled = true;
      try {
        const items = f.src && f.src.value === 'all' ? await o.all.load() : o.items; if (!items.length) throw new Error('Không có tài sản nào để in.');
        try { localStorage.setItem('qlts-label', f.preset.value); } catch { /* bỏ qua */ }
        const [, w, h, cols] = cur(), roll = f.preset.value === 'roll', host = $('asPrint'), css = document.createElement('style'), withName = f.nm.checked;
        css.textContent = `@page { size: ${roll ? `${w}mm ${h}mm; margin: 0` : 'A4; margin: 8mm'}; }`;
        host.style.setProperty('--lw', w + 'mm'); host.style.setProperty('--lh', h + 'mm'); host.style.setProperty('--lc', cols); host.className = roll ? 'roll' : '';
        host.innerHTML = items.map(x => labelHtml(x, null, withName)).join(''); document.head.append(css); dlg.close(); document.body.classList.add('as-printing');
        const done = () => { document.body.classList.remove('as-printing'); css.remove(); host.innerHTML = ''; removeEventListener('afterprint', done); };
        addEventListener('afterprint', done); setTimeout(() => window.print(), 250); setTimeout(done, 120000);
      } catch (er) { go.disabled = false; toast(er.message, 'err'); }
    };
  }
  /** Nút "In nhãn QR" ở danh sách: có dòng đã chọn → in các dòng đó; không → in tất cả đang lọc (hỏi lại khi quá nhiều) */
  function printLabels(g) {
    const s = L[g], items = [...s.sel.values()], total = s.data ? s.data.total : 0;
    if (!items.length && !total) return toast('Chưa có tài sản nào để in.', 'err');
    const load = async () => {
      const out = []; for (let pg = 1; pg <= 25; pg++) { const r = await req('GET', '/api/assets?' + new URLSearchParams({ group: g, q: s.q, status: s.status, page: pg, size: 200, warranty: g === 'device' ? s.warranty || '' : '' })); out.push(...r.items.map(x => ({ code: x.code, name: x.name }))); if (pg >= r.pages) break; }
      return out;
    };
    labelDlg({ items, all: total ? { n: total, load } : null, title: `In nhãn ${G[g].label.toLowerCase()}` });
  }
  /** Mở tài sản theo mã (từ mã QR): đưa về danh sách của nhóm rồi mở hộp chi tiết */
  async function openByCode(code) {
    try { const r = await req('GET', '/api/assets/by-code?code=' + encodeURIComponent(code)); history.replaceState(null, '', '#' + r.group); await render(); assetDetail(r.group, r.id); }
    catch (e) { history.replaceState(null, '', '#overview'); await render(); toast(e.message, 'err'); }
  }

  // ============ Kiểm kê định kỳ (Lần 248) ============
  // Mỗi đợt chụp sẵn danh sách tài sản của một nhóm (hoặc một phòng / đơn vị, hoặc chỉ tài sản quá 12 tháng chưa kiểm) → đối chiếu từng cái: Có mặt / Không thấy / Hỏng / Sai vị trí.
  // Quét mã QR (điện thoại mở hộp chi tiết, hoặc máy quét mã vạch gõ vào ô "Quét / nhập mã") = Có mặt. Đóng đợt = bản ghi lịch sử; kết quả cũng ghi vào lịch sử từng tài sản.
  const RES = { found: ['Có mặt', 'ok', 'fa-circle-check'], missing: ['Không thấy', 'bad', 'fa-circle-question'], damaged: ['Hỏng / cần xử lý', 'warn', 'fa-triangle-exclamation'], moved: ['Sai vị trí / người giữ', 'info', 'fa-location-dot'], surplus: ['Thừa (ngoài danh sách)', 'warn', 'fa-circle-plus'] };
  const RES_PICK = Object.entries(RES).filter(([k]) => k !== 'surplus');   // 4 kết quả chọn tay; 'Thừa' chỉ do quét mã ngoài danh sách
  const resPill = r => r ? `<span class="as-st ${RES[r][1]}">${RES[r][0]}</span>` : '<span class="as-st grey">Chưa kiểm</span>';
  const ST = { page: 1, size: 50, result: '', q: '' };
  const dmy = t => t ? vn(new Date(t).toISOString().slice(0, 10)) : '';
  function vStock(sub) { return /^\d+$/.test(sub || '') ? vStockOne(+sub) : vStockList(); }
  async function vStockList() {
    const d = await req('GET', '/api/assets/stocktakes'), e = esc, gs = ['device', 'other'].filter(g => A.groups[g]);
    setTimeout(() => {
      view.querySelectorAll('[data-new]').forEach(x => { x.onclick = () => stockNew(x.dataset.new, x.dataset.overdue === '1'); });
      view.querySelectorAll('tr[data-st]').forEach(tr => { tr.onclick = () => { location.hash = 'stock/' + tr.dataset.st; }; tr.onkeydown = ev => { if (ev.key === 'Enter') location.hash = 'stock/' + tr.dataset.st; }; });
    }, 0);
    const card = g => { const c = d.cycle.groups[g]; return `<div class="fx-card as-gcard as-sc"><div class="as-gh"><span class="as-gic ${g}"><i class="fa-solid ${G[g].icon}"></i></span><div><b>${G[g].full}</b><small>${num(c.total)} tài sản đang quản lý</small></div></div>
      <p class="as-sc-l">${c.overdue ? `<span class="as-st warn">${num(c.overdue)} cái quá ${d.cycle.months} tháng chưa kiểm kê</span>` : `<span class="as-st ok">Không có tài sản nào quá hạn kiểm kê</span>`}</p>
      <p class="mut as-sc-l">Đợt kiểm kê gần nhất: <b>${c.last ? dmy(c.last) : 'chưa có'}</b></p>
      <div class="as-toolbar"><button type="button" class="fx-btn pri" data-new="${g}"><i class="fa-solid fa-plus"></i> Tạo đợt kiểm kê</button><button type="button" class="fx-btn" data-new="${g}" data-overdue="1"${c.overdue ? '' : ' disabled'}><i class="fa-solid fa-hourglass-half"></i> Chỉ tài sản đến hạn</button></div></div>`; };
    const row = s => `<tr class="row" data-st="${s.id}" tabindex="0"><td data-l="Tên đợt"><b>${e(s.name)}</b></td><td data-l="Nhóm">${e(s.groupLabel)}</td><td data-l="Phạm vi">${e(s.dept) || 'Cả tổ chức'}</td>
      <td data-l="Tiến độ"><div class="as-pg"><div class="fx-bar"><i style="width:${s.counts.total ? Math.round(s.counts.checked / s.counts.total * 100) : 0}%"></i></div><small>${num(s.counts.checked)} / ${num(s.counts.total)}</small></div></td>
      <td data-l="Kết quả"><small>${s.counts.missing ? `<span class="as-st bad">${s.counts.missing} không thấy</span> ` : ''}${s.counts.damaged ? `<span class="as-st warn">${s.counts.damaged} hỏng</span> ` : ''}${s.counts.moved ? `<span class="as-st info">${s.counts.moved} sai vị trí</span> ` : ''}${s.counts.surplus ? `<span class="as-st warn">${s.counts.surplus} thừa</span>` : ''}</small></td>
      <td data-l="Trạng thái">${s.status === 'open' ? '<span class="as-st info">Đang kiểm kê</span>' : '<span class="as-st ok">Đã đóng</span>'}</td><td data-l="Tạo">${dmy(s.created_at)} · ${e(s.createdBy)}</td></tr>`;
    return `<div class="as-groups as-sgroups">${gs.map(card).join('')}</div><h2 class="as-sh">Các đợt kiểm kê</h2>
      <div class="fx-card as-tw"><table class="as-table as-cards"><thead><tr><th>Tên đợt</th><th>Nhóm</th><th>Phạm vi</th><th>Tiến độ</th><th>Kết quả</th><th>Trạng thái</th><th>Tạo</th></tr></thead><tbody>
      ${d.items.length ? d.items.map(row).join('') : `<tr><td colspan="7">${empty('clipboard-check', 'Chưa có đợt kiểm kê nào', 'Bấm "Tạo đợt kiểm kê" ở trên. Danh sách tài sản được chụp sẵn lúc tạo đợt.')}</td></tr>`}</tbody></table></div>
      <p class="as-note"><i class="fa-solid fa-circle-info"></i> Chu kỳ kiểm kê: ${d.cycle.months} tháng. Một tài sản được coi là "đã kiểm kê" khi có kết quả trong một đợt; chưa từng kiểm thì tính từ ngày nhập.</p>`;
  }
  async function stockNew(g, overdue) {
    let hp; try { hp = await people(g); } catch (e) { return toast(e.message, 'err'); }
    const b = openDlg(`Tạo đợt kiểm kê — ${G[g].label}`, `<form class="as-fg" novalidate>
      <label class="as-f wide"><span class="fx-lbl">Tên đợt</span><input class="fx-in" name="name" type="text" value="Kiểm kê ${esc(G[g].label.toLowerCase())} ${UI.two(new Date().getMonth() + 1)}/${new Date().getFullYear()}" autocomplete="off"></label>
      <label class="as-f wide"><span class="fx-lbl">Phạm vi</span><select class="fx-in" name="dept_id"><option value="">${hp.depts.length && A.scoped && A.scoped.includes(g) ? '— Mọi phòng trong phạm vi của bạn —' : '— Cả tổ chức —'}</option>${hp.depts.map(d => `<option value="${d.id}">${esc(d.name)}</option>`).join('')}</select></label>
      <label class="as-f wide as-inl"><input type="checkbox" class="as-cb" name="overdue"${overdue ? ' checked' : ''}> <span>Chỉ tài sản quá ${12} tháng chưa kiểm kê</span></label>
      <label class="as-f wide"><span class="fx-lbl">Ghi chú</span><input class="fx-in" name="note" type="text" autocomplete="off" placeholder="Không bắt buộc"></label>
      <p class="as-hint wide"><i class="fa-solid fa-camera"></i> Danh sách được chụp ngay lúc tạo (không gồm tài sản đã thanh lý). Tài sản nhập sau đó không tự vào đợt này.</p>
      <div class="fx-form-acts wide"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Tạo đợt</button></div></form>`, { wide: true });
    b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    b.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); const f = ev.target, go = f.querySelector('.pri'); go.disabled = true;
      try { const r = await req('POST', '/api/assets/stocktakes', { group: g, name: f.elements.name.value, dept_id: f.dept_id.value || null, overdue: f.overdue.checked, note: f.note.value }); dlg.close(); toast(`Đã tạo đợt kiểm kê (${num(r.total)} tài sản)`); location.hash = 'stock/' + r.id; }
      catch (er) { go.disabled = false; toast(er.message, 'err'); }
    };
  }
  async function vStockOne(id) {
    const d = await req('GET', `/api/assets/stocktakes/${id}?` + new URLSearchParams({ result: ST.result, q: ST.q, page: ST.page, size: ST.size })), s = d.stocktake, c = d.counts, e = esc, open = s.status === 'open';
    ST.page = d.page;
    setTimeout(() => bindStockOne(id, d), 0);
    const chip = (k, t, n) => `<button type="button" class="as-chip${ST.result === k ? ' on' : ''}" data-rf="${k}">${t} <em>${num(n)}</em></button>`;
    const act = x => open && x.result === 'surplus' ? '<div class="as-racts"><button type="button" class="as-ia" data-del title="Bỏ dòng (ghi nhầm)" aria-label="Bỏ dòng"><i class="fa-solid fa-trash"></i></button></div>' : open ? `<div class="as-racts">${RES_PICK.map(([k, v]) => `<button type="button" class="as-ia as-r-${v[1]}${x.result === k ? ' on' : ''}" data-r="${k}" title="${v[0]}" aria-label="${v[0]}"><i class="fa-solid ${v[2]}"></i></button>`).join('')}${x.result ? '<button type="button" class="as-ia" data-r="" title="Bỏ kết quả" aria-label="Bỏ kết quả"><i class="fa-solid fa-rotate-left"></i></button>' : ''}</div>` : '';
    return `<div class="as-sthead"><a class="as-back" href="#stock"><i class="fa-solid fa-chevron-left"></i> Các đợt kiểm kê</a>
      <div class="fx-card as-stinfo"><div><h2 class="as-h2">${e(s.name)} ${open ? '<span class="as-st info">Đang kiểm kê</span>' : '<span class="as-st ok">Đã đóng</span>'}</h2>
        <p class="mut">${e(s.groupLabel)} · ${e(s.dept) || 'Cả tổ chức'} · tạo ${dmy(s.created_at)} bởi ${e(s.createdBy)}${s.closed_at ? ` · đóng ${dmy(s.closed_at)} bởi ${e(s.closedBy)}` : ''}${s.note ? ` · ${e(s.note)}` : ''}</p>
        <div class="as-pg wide"><div class="fx-bar"><i style="width:${c.total ? Math.round(c.checked / c.total * 100) : 0}%"></i></div><small>Đã kiểm ${num(c.checked)} / ${num(c.total)} (${c.total ? Math.round(c.checked / c.total * 100) : 0}%)</small></div></div>
        <div class="as-toolbar"><button type="button" class="fx-btn" id="stXls"><i class="fa-solid fa-file-excel"></i> Tải Excel</button>${open ? '<button type="button" class="fx-btn pri" id="stClose"><i class="fa-solid fa-lock"></i> Đóng đợt</button><button type="button" class="fx-btn danger" id="stDel"><i class="fa-solid fa-trash"></i> Xóa đợt</button>' : ''}</div></div></div>
      <div class="as-chips">${chip('', 'Tất cả', c.total)}${chip('pending', 'Chưa kiểm', c.total - c.checked)}${Object.entries(RES).map(([k, v]) => chip(k, v[0], c[k])).join('')}</div>
      <div class="as-toolbar">${open ? '<label class="as-search as-scan"><i class="fa-solid fa-qrcode"></i><input type="text" id="stScan" placeholder="Quét / nhập mã tài sản rồi Enter = Có mặt" aria-label="Quét hoặc nhập mã tài sản" autocomplete="off"></label><button type="button" class="fx-btn" id="stCam"><i class="fa-solid fa-camera"></i> Quét bằng camera</button>' : ''}
        <label class="as-search"><i class="fa-solid fa-magnifying-glass"></i><input type="text" id="stQ" value="${e(ST.q)}" placeholder="Tìm trong đợt theo mã / tên…" aria-label="Tìm trong đợt" autocomplete="off"></label></div>
      <div class="fx-card as-tw"><table class="as-table as-cards"><thead><tr><th>Mã tài sản</th><th>Tên</th><th>Lúc kiểm kê</th><th>Người giữ lúc đó</th><th>Kết quả</th><th>Ghi chú</th>${open ? '<th class="as-act-h">Đối chiếu</th>' : ''}</tr></thead><tbody>
      ${d.items.length ? d.items.map(x => `<tr data-it="${x.id}"><td data-l="Mã" class="as-code">${e(x.code)}</td><td data-l="Tên">${e(x.name)}</td><td data-l="Lúc kiểm kê">${pill(x.status_then)}</td><td data-l="Người giữ">${e(x.holder_then || 'Kho')}</td><td data-l="Kết quả">${resPill(x.result)}${x.checked_at ? `<br><small class="mut">${when(x.checked_at)} · ${e(x.checkedBy)}</small>` : ''}</td><td data-l="Ghi chú">${e(x.note)}</td>${open ? `<td data-l="">${act(x)}</td>` : ''}</tr>`).join('') : `<tr><td colspan="7">${empty('clipboard-check', 'Không có dòng nào', 'Thử bỏ bộ lọc.')}</td></tr>`}</tbody></table></div>
      <div class="as-foot"><span>Hiển thị ${d.items.length} / ${num(d.total)} dòng</span><nav class="as-pager" id="stPager" aria-label="Phân trang"></nav></div>`;
  }
  /** Quét mã QR bằng camera (điện thoại / máy có webcam). Dùng BarcodeDetector nếu trình duyệt có (Chrome), không thì thư viện jsQR (js/jsqr.js, nạp khi cần — iPhone Safari không có BarcodeDetector).
   *  Mã trong QR là địa chỉ nhãn (…/taisan.html#asset/<mã>) hoặc chính mã tài sản. handle(mã) trả dòng thông báo; quét liên tục tới khi đóng hộp. */
  async function camScan(handle, onDone) {
    const b = openDlg('Quét mã bằng camera', '<div class="as-cam"><video playsinline muted autoplay></video><p class="as-cam-msg" role="status" aria-live="polite">Đang mở camera…</p><p class="mut as-cam-tip">Đưa mã QR trên nhãn vào khung hình; quét xong tự ghi "Có mặt" và chờ mã tiếp theo.</p></div>'), vid = b.querySelector('video'), msg = b.querySelector('.as-cam-msg');
    let stream = null, alive = true, last = '', lastAt = 0, busy = false;
    const stop = () => { alive = false; if (stream) stream.getTracks().forEach(t => t.stop()); dlg.removeEventListener('close', stop); if (onDone) onDone(); };
    dlg.addEventListener('close', stop);
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Trình duyệt không cho dùng camera (cần mở bằng địa chỉ https).');
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (!alive) { stream.getTracks().forEach(t => t.stop()); return; }
      vid.srcObject = stream; await vid.play(); msg.textContent = 'Sẵn sàng — hãy đưa mã QR vào khung hình.';
    } catch (e) { msg.textContent = e && e.name === 'NotAllowedError' ? 'Chưa cho phép dùng camera. Hãy cấp quyền camera cho trang này rồi mở lại.' : (e.message || 'Không mở được camera.'); return; }
    const det = 'BarcodeDetector' in window ? new BarcodeDetector({ formats: ['qr_code'] }) : null;
    if (!det && !window.jsQR) await new Promise(r => { const sc = document.createElement('script'); sc.src = 'js/jsqr.js'; sc.onload = sc.onerror = r; document.head.append(sc); });
    const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
    const read = async () => {
      if (det) { const r = await det.detect(vid).catch(() => []); return r[0] ? r[0].rawValue : ''; }
      if (!window.jsQR || !vid.videoWidth) return '';
      const sc = Math.min(1, 640 / vid.videoWidth); cv.width = Math.round(vid.videoWidth * sc); cv.height = Math.round(vid.videoHeight * sc);
      cx.drawImage(vid, 0, 0, cv.width, cv.height); const im = cx.getImageData(0, 0, cv.width, cv.height), r = jsQR(im.data, im.width, im.height, { inversionAttempts: 'dontInvert' }); return r ? r.data : '';
    };
    const codeOf = t => { const m = String(t).match(/#asset\/([^#?\s]+)/); try { return m ? decodeURIComponent(m[1]) : String(t).trim(); } catch { return String(t).trim(); } };
    const loop = async () => {
      if (!alive) return;
      if (!busy) {
        const raw = await read(); const code = raw && codeOf(raw);
        if (code && !(code === last && Date.now() - lastAt < 4000)) {   // cùng mã trong 4 giây: bỏ qua (không quét đôi)
          busy = true; last = code; lastAt = Date.now(); msg.textContent = 'Đang ghi…'; if (navigator.vibrate) navigator.vibrate(60);
          msg.textContent = await handle(code); busy = false; lastAt = Date.now();
        }
      }
      setTimeout(loop, 180);
    };
    loop();
  }
  function bindStockOne(id, d) {
    enhance(view); pager($('stPager'), d.page, d.pages, p => { ST.page = p; render(true); });
    view.querySelectorAll('[data-rf]').forEach(x => { x.onclick = () => { ST.result = x.dataset.rf; ST.page = 1; render(true); }; });
    let t; $('stQ').oninput = ev => { clearTimeout(t); t = setTimeout(async () => { ST.q = ev.target.value; ST.page = 1; const pos = ev.target.selectionStart; await render(true); const i = $('stQ'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }, 300); };
    $('stXls').onclick = () => download(`/api/assets/stocktakes/${id}/export`).catch(e => toast(e.message, 'err'));
    // Ghi "Có mặt" theo mã. Mã ngoài danh sách chụp: hỏi có ghi "Thừa" không. Trả về dòng thông báo ngắn (camera hiện lại trong hộp quét)
    const doScan = async code => {
      try {
        let r = await req('POST', `/api/assets/stocktakes/${id}/scan`, { code });
        if (r.notIn) {
          if (!await ask(`${r.asset.code} · ${r.asset.name}
Tài sản này KHÔNG nằm trong danh sách của đợt kiểm kê. Ghi nhận là "Thừa" (có thật nhưng ngoài danh sách)?`, { ok: 'Ghi Thừa' })) return `${r.asset.code} — bỏ qua (ngoài danh sách)`;
          r = await req('POST', `/api/assets/stocktakes/${id}/scan`, { code, surplus: true });
          return `＋ ${r.item.code} · ghi Thừa`;
        }
        return r.already ? `${r.item.code} — đã kiểm trước đó` : `✓ ${r.item.code} · ${r.item.name}`;
      } catch (e) { return '✗ ' + e.message; }
    };
    const scan = $('stScan');
    if (scan) {
      scan.focus();
      scan.onkeydown = async ev => {
        if (ev.key !== 'Enter') return; const code = scan.value.trim(); if (!code) return; scan.value = '';
        const m = await doScan(code); toast(m, m.startsWith('✗') ? 'err' : undefined);
        await render(true); const i = $('stScan'); if (i) i.focus();
      };
    }
    if ($('stCam')) $('stCam').onclick = () => camScan(doScan, () => render(true));
    view.querySelectorAll('[data-del]').forEach(b => { b.onclick = async () => { try { await req('DELETE', `/api/assets/stocktakes/${id}/items/${b.closest('tr').dataset.it}`); render(true); } catch (e) { toast(e.message, 'err'); } }; });
    view.querySelectorAll('[data-r]').forEach(b => {
      b.onclick = async () => {
        const tr = b.closest('tr'), result = b.dataset.r; let note = '';
        if (result && result !== 'found') { note = await ask(`Ghi chú cho kết quả "${RES[result][0]}" (không bắt buộc)`, { prompt: true, placeholder: 'Ví dụ: để ở phòng 204, màn hình nứt…', ok: 'Lưu' }); if (note === null) return; }
        try { await req('PUT', `/api/assets/stocktakes/${id}/items/${tr.dataset.it}`, { result, note }); render(true); } catch (e) { toast(e.message, 'err'); }
      };
    });
    if ($('stClose')) $('stClose').onclick = async () => {
      const left = d.counts.total - d.counts.checked;
      if (!await ask(`Đóng đợt "${d.stocktake.name}"?${left ? `\nCòn ${num(left)} tài sản chưa kiểm — vẫn đóng được, các dòng đó giữ trạng thái "Chưa kiểm" và vẫn được tính là quá hạn.` : ''}\nĐã đóng thì không sửa kết quả được nữa.`, { ok: 'Đóng đợt' })) return;
      try { await req('POST', `/api/assets/stocktakes/${id}/close`, {}); toast('Đã đóng đợt kiểm kê'); render(); } catch (e) { toast(e.message, 'err'); }
    };
    if ($('stDel')) $('stDel').onclick = async () => {
      if (!await ask(`Xóa đợt "${d.stocktake.name}"? Kết quả đã ghi trong đợt này mất (lịch sử từng tài sản vẫn giữ dòng "Kiểm kê").`, { danger: true, ok: 'Xóa' })) return;
      try { await req('DELETE', '/api/assets/stocktakes/' + id); toast('Đã xóa đợt'); location.hash = 'stock'; } catch (e) { toast(e.message, 'err'); }
    };
  }

  // ============ Khấu hao (Lần 248) ============
  // Đường thẳng theo tháng: (nguyên giá − giá trị thu hồi) / (số năm × 12), tính từ tháng liền sau tháng đưa vào sử dụng, dừng khi hết hạn hoặc thanh lý. Không phải sổ kế toán — để theo dõi giá trị còn lại.
  const D = { group: '', asOf: '', disposed: false, missing: false, q: '', page: 1, size: 20 };
  async function vDepr() {
    if (!A.groups.device && !A.groups.other) return empty('lock', 'Bạn không quản lý nhóm nào có khấu hao');
    const asOf = D.asOf || today(), d = await req('GET', `/api/assets/depreciation?group=${D.group}&as_of=${asOf}&disposed=${D.disposed ? 1 : 0}`), e = esc, t = d.totals, q = D.q.toLowerCase().trim();
    const rows = d.rows.filter(r => (!D.missing || !r.ok) && (!q || (r.code + ' ' + r.name).toLowerCase().includes(q))), pages = Math.max(1, Math.ceil(rows.length / D.size)); D.page = Math.min(D.page, pages);
    const list = rows.slice((D.page - 1) * D.size, D.page * D.size);
    setTimeout(() => bindDepr(rows.length, pages), 0);
    return `<div class="as-kpis">${kpi('Tài sản tính khấu hao', t.count)}${kpi('Tổng nguyên giá', t.price)}${kpi('Hao mòn lũy kế', t.accumulated, 'w')}${kpi('Giá trị còn lại', t.remaining, 's')}${kpi('Chưa đủ thông tin', t.missing, t.missing ? 'd' : '')}</div>
      <div class="as-toolbar"><label class="as-search"><i class="fa-solid fa-magnifying-glass"></i><input type="text" id="dQ" value="${e(D.q)}" placeholder="Tìm mã, tên…" aria-label="Tìm tài sản" autocomplete="off"></label>
        <select class="fx-sel" id="dGroup" aria-label="Nhóm"><option value="">Mọi nhóm</option>${['device', 'other'].filter(g => A.groups[g]).map(g => `<option value="${g}"${D.group === g ? ' selected' : ''}>${G[g].label}</option>`).join('')}</select>
        ${dateField('asof', asOf, 'Tính đến ngày')}
        <button type="button" class="as-chip${D.missing ? ' on' : ''}" id="dMiss">Chỉ dòng chưa đủ thông tin</button><button type="button" class="as-chip${D.disposed ? ' on' : ''}" id="dDisp">Kể cả đã thanh lý</button>
        <button type="button" class="fx-btn" id="dXls"><i class="fa-solid fa-file-excel"></i> Tải Excel</button></div>
      <div class="fx-card as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Mã tài sản</th><th>Tên</th><th>Bắt đầu</th><th class="as-r">Nguyên giá</th><th class="as-r">KH / tháng</th><th>Đã KH</th><th class="as-r">Hao mòn lũy kế</th><th class="as-r">Còn lại</th></tr></thead><tbody>
      ${list.length ? list.map(r => r.ok ? `<tr><td data-l="Mã" class="as-code">${e(r.code)}</td><td data-l="Tên">${e(r.name)}${r.disposed ? ' <span class="as-st bad">Đã thanh lý</span>' : ''}<br><small class="mut">${e(G[r.group].label)}${r.kind ? ' · ' + e(r.kind) : ''}</small></td><td data-l="Bắt đầu">${vn(r.start)}</td><td data-l="Nguyên giá" class="as-r">${num(r.price)}</td><td data-l="KH / tháng" class="as-r">${num(r.monthly)}</td>
        <td data-l="Đã KH"><div class="as-pg"><div class="fx-bar"><i style="width:${r.pct}%"></i></div><small>${r.months}/${r.totalMonths} tháng · ${r.pct}%</small></div></td><td data-l="Hao mòn" class="as-r">${num(r.accumulated)}</td><td data-l="Còn lại" class="as-r"><b>${num(r.remaining)}</b></td></tr>`
        : `<tr><td data-l="Mã" class="as-code">${e(r.code)}</td><td data-l="Tên">${e(r.name)}<br><small class="mut">${e(G[r.group].label)}${r.kind ? ' · ' + e(r.kind) : ''}</small></td><td colspan="6" data-l="Khấu hao"><span class="as-st warn">Chưa đủ thông tin</span> <small class="mut">${e(r.reason)} — mở tài sản → Sửa để bổ sung</small></td></tr>`).join('')
        : `<tr><td colspan="8">${empty('chart-line', 'Không có dòng nào', D.q || D.missing ? 'Thử bỏ bộ lọc.' : 'Nhập nguyên giá, ngày đưa vào sử dụng và số năm khấu hao khi thêm / sửa tài sản (hoặc trong file Excel).')}</td></tr>`}</tbody></table></div>
      <div class="as-foot"><label>Hiển thị <select class="fx-sel" id="dSize" aria-label="Số dòng mỗi trang">${[20, 50, 100].map(n => `<option${n === D.size ? ' selected' : ''}>${n}</option>`).join('')}</select> dòng</label><span>Tổng: ${rows.length}</span><nav class="as-pager" id="dPager" aria-label="Phân trang"></nav></div>
      <p class="as-note"><i class="fa-solid fa-circle-info"></i> Khấu hao đường thẳng theo tháng, tính từ tháng liền sau tháng đưa vào sử dụng (thiết bị chưa có ngày này thì lấy ngày mua); dừng khi hết số năm hoặc khi thanh lý. Chỉ để theo dõi giá trị còn lại, không thay sổ kế toán.</p>`;
  }
  function bindDepr(n, pages) {
    enhance(view); dateInit(view); pager($('dPager'), D.page, pages, p => { D.page = p; render(true); });
    let t; $('dQ').oninput = ev => { clearTimeout(t); t = setTimeout(async () => { D.q = ev.target.value; D.page = 1; const pos = ev.target.selectionStart; await render(true); const i = $('dQ'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }, 300); };
    $('dGroup').onchange = ev => { D.group = ev.target.value; D.page = 1; render(true); }; $('dSize').onchange = ev => { D.size = +ev.target.value; D.page = 1; render(true); };
    $('dMiss').onclick = () => { D.missing = !D.missing; D.page = 1; render(true); }; $('dDisp').onclick = () => { D.disposed = !D.disposed; D.page = 1; render(true); };
    const dt = view.querySelector('input[name="asof"]'); dt.onchange = () => { const v = UI.toIso(dt.value); if (v) { D.asOf = v; D.page = 1; render(true); } else if (v === '') { D.asOf = ''; render(true); } };
    $('dXls').onclick = () => download(`/api/assets/depreciation-export?group=${D.group}&as_of=${D.asOf || today()}&disposed=${D.disposed ? 1 : 0}`).catch(e => toast(e.message, 'err'));
  }

  // ============ Định tuyến ============
  let busy = 0;
  async function renderAccount() {
    if (SettingsEmbed.mounted() && view.dataset.v === 'account') return;   // chỉ đổi mục bên trong (#account/notify…): trang Cài đặt tự xử lý
    $('fxTitle').textContent = SettingsEmbed.title(); document.title = SettingsEmbed.title() + ' · Quản lý tài sản';
    document.querySelectorAll('#fxNav a, #fxBnav a').forEach(a => a.classList.remove('on')); $('fxNav').classList.remove('ind');   // không mục nào được chọn: ẩn vạch đang chọn
    const my = ++busy; view.innerHTML = '<div class="fx-loading"><i class="fa-solid fa-spinner fa-spin"></i> Đang tải…</div>'; view.dataset.v = 'account';
    try { await SettingsEmbed.mount(view, () => my === busy); if (my === busy) { view.classList.remove('fx-enter'); if (!UI.REDUCE) { void view.offsetWidth; view.classList.add('fx-enter'); } view.scrollTop = 0; } }
    catch (e) { if (my === busy) view.innerHTML = guardErr(e); }
  }
  async function render(keep) {
    const [v0, sub] = (location.hash.slice(1) || 'overview').split('/'); let v = TITLES[v0] ? v0 : 'overview';
    if (window.SettingsEmbed) { if (SettingsEmbed.isRoute(v0)) return renderAccount(); SettingsEmbed.dispose(); }   // Lần 342: Cài đặt tài khoản là một màn hình của chính khung này
    if (v0 === 'asset' && sub) return openByCode(decodeURIComponent(sub));   // mã QR trên nhãn: taisan.html#asset/<mã>
    if (['cks', 'device', 'other'].includes(v) && !A.groups[v]) v = 'overview';
    if (v === 'units' && !A.groups.cks) v = 'overview'; if (v === 'access' && !A.canAssign) v = 'overview'; if (['stock', 'depr'].includes(v) && !(A.groups.device || A.groups.other)) v = 'overview';
    $('fxTitle').textContent = TITLES[v]; document.title = TITLES[v] + ' · Quản lý tài sản';
    document.querySelectorAll('#fxNav a, #fxBnav a').forEach(a => a.classList.toggle('on', a.dataset.v === v)); moveInd();
    const my = ++busy, y = view.scrollTop;
    if (!keep && view.dataset.v !== v + (sub || '')) view.innerHTML = '<div class="fx-loading"><i class="fa-solid fa-spinner fa-spin"></i> Đang tải…</div>';
    try {
      const html = await ({ overview: vOverview, cks: () => vCks(sub), device: () => vAsset('device'), other: () => vAsset('other'), stock: () => vStock(sub), depr: vDepr, import: vImport, units: vUnits, access: vAccess }[v])();
      if (my !== busy) return; view.innerHTML = html; view.dataset.v = v + (sub || ''); enhance(view); dateInit(view);
      view.classList.remove('fx-enter'); if (!UI.REDUCE && !keep) { void view.offsetWidth; view.classList.add('fx-enter'); } view.scrollTop = keep ? y : 0;
    } catch (e) { if (my === busy) view.innerHTML = guardErr(e); }
  }
  function moveInd() {
    const nav = $('fxNav'), a = nav.querySelector('a.on'); if (!a || !a.offsetHeight) return;
    nav.style.setProperty('--ind-t', a.offsetTop + 'px'); nav.style.setProperty('--ind-h', a.offsetHeight + 'px'); nav.classList.add('ind');
    if (!nav.classList.contains('ready')) requestAnimationFrame(() => requestAnimationFrame(() => nav.classList.add('ready')));
  }
  view.addEventListener('click', ev => { const w = ev.target.closest('[data-wr]'); if (w) { L.device.warranty = w.dataset.wr; L.device.page = 1; } });
  addEventListener('resize', moveInd); addEventListener('hashchange', () => render());

  (async () => {
    try {
      ME = (await req('GET', '/api/auth/me')).user; A = await req('GET', '/api/assets/me'); A.restricted = false; // quản trị viên phòng chỉ có OTP → phiên đầy đủ; hạn chế chỉ áp cho root Gate.sync(ME.unlockMs || 0);
    } catch (e) { view.innerHTML = guardErr(e); return; }
    if (!groups().length) { view.innerHTML = empty('lock', 'Bạn chưa được phân nhóm tài sản nào', 'Liên hệ quản trị viên tổ chức để được phân nhóm.'); $('fxNav').innerHTML = ''; return; }
    buildNav(); header(); render();
  })();

  // Nút xóa nhanh (×) cho mọi ô tìm kiếm: .as-search (trừ ô quét mã) và ô tìm ở thanh trên. Giao diện vẽ lại thường xuyên nên gắn nút bằng MutationObserver.
  (() => {
    const SEL = '.as-search:not(.as-scan), .fx-top .fx-search';
    const sync = inp => { const b = inp.parentNode.querySelector('.as-clr'); if (b) b.hidden = !inp.value; };
    const attach = () => document.querySelectorAll(SEL).forEach(lab => {
      const inp = lab.querySelector('input'); if (!inp || lab.querySelector('.as-clr')) return;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'as-clr'; b.title = 'Xóa nội dung tìm kiếm'; b.setAttribute('aria-label', 'Xóa nội dung tìm kiếm');
      b.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
      lab.appendChild(b); sync(inp);
    });
    document.addEventListener('input', ev => { if (ev.target.matches && ev.target.matches(SEL.split(',').map(s => s.trim() + ' input').join(','))) sync(ev.target); });
    document.addEventListener('click', ev => {
      const b = ev.target.closest && ev.target.closest('.as-clr'); if (!b) return;
      ev.preventDefault();
      const inp = b.parentNode.querySelector('input'); inp.value = '';
      inp.dispatchEvent(new Event('input', { bubbles: true })); inp.focus(); b.hidden = true;
    });
    new MutationObserver(attach).observe(document.body, { childList: true, subtree: true });
    attach();
  })();
})();
