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
  const TITLES = { overview: 'Tổng quan', cks: 'Chữ ký số', device: 'Thiết bị điện tử', other: 'Tài sản khác', import: 'Nhập từ Excel', units: 'Đơn vị quản lý CTS', access: 'Phân quyền nhóm' };
  const CKS_FORM = [['name', 'Tên chứng thư số *', 'text'], ['device', 'Mã thiết bị', 'text'], ['code', 'Mã CTS', 'text'], ['issuer', 'Đơn vị cấp', 'select'], ['doc', 'Số văn bản đề nghị', 'text'],
    ['received', 'Thời gian nhận', 'date'], ['handover', 'Thời gian bàn giao', 'date'], ['manager', 'Đơn vị quản lý CTS', 'manager'], ['type', 'Loại thiết bị', 'select'],
    ['state', 'Tình trạng', 'select'], ['hstate', 'Thay đổi về bàn giao', 'select'], ['password', 'Mật khẩu thiết bị', 'password'], ['note', 'Ghi chú', 'textarea']];
  let ME = null, A = null;   // tài khoản; quyền QLTS (/api/assets/me)
  const groups = () => ['cks', 'device', 'other'].filter(g => A.groups[g]);
  const fd = s => vn(s);

  // ============ Khung: menu, tiêu đề, đầu trang ============
  function buildNav() {
    const gs = groups(), a = (v, icon, t, lock) => `<a href="#${v}" data-v="${v}"><i class="fa-solid ${icon}"></i> ${t}${lock ? ' <i class="fa-solid fa-lock lk" title="Nhóm nhạy cảm: chỉ người được phân"></i>' : ''}</a>`;
    $('fxNav').innerHTML = a('overview', 'fa-table-cells-large', 'Tổng quan') + '<div class="as-sep">Tài sản</div>' + gs.map(g => a(g, G[g].icon, G[g].label, G[g].sec)).join('')
      + '<div class="as-sep">Quản lý</div>' + a('import', 'fa-file-import', 'Nhập Excel') + (A.groups.cks ? a('units', 'fa-building', 'Đơn vị quản lý CTS') : '') + (A.canAssign ? a('access', 'fa-user-shield', 'Phân quyền') : '');
    const more = [['overview', 'fa-table-cells-large', 'Tổng quan'], ...gs.slice(0, 3).map(g => [g, G[g].icon, G[g].label]), ['more', 'fa-ellipsis', 'Thêm']];
    $('fxBnav').innerHTML = more.map(([v, i, t]) => v === 'more' ? `<button type="button" data-more class="as-bn"><i class="fa-solid ${i}"></i>${t}</button>` : `<a href="#${v}" data-v="${v}"><i class="fa-solid ${i}"></i>${t.replace('Thiết bị điện tử', 'Thiết bị').replace('Tài sản khác', 'Khác')}</a>`).join('');
    $('fxBnav').querySelector('[data-more]').onclick = () => {
      const b = openDlg('Thêm', `<div class="as-more">${[['import', 'fa-file-import', 'Nhập Excel'], A.groups.cks && ['units', 'fa-building', 'Đơn vị quản lý CTS'], A.canAssign && ['access', 'fa-user-shield', 'Phân quyền']].filter(Boolean)
        .map(([v, i, t]) => `<a class="fx-btn big" href="#${v}" data-close><i class="fa-solid ${i}"></i> ${t}</a>`).join('')}${A.groups.cks ? '<a class="fx-btn big" href="https://docs.google.com/forms/d/e/1FAIpQLSet0KrDj5kRnZjHsn-5sVIKjzSzAsixzJ8F2P4EEGyWp2X98A/viewform" target="_blank" rel="noopener"><i class="fa-solid fa-sim-card"></i> Kích hoạt SIMPKI</a>' : ''}<a class="fx-btn big" href="index.html"><i class="fa-solid fa-arrow-left"></i> Về Quản lý công việc</a></div>`);
      b.querySelectorAll('[data-close]').forEach(x => x.addEventListener('click', () => dlg.close()));
    };
    $('asSimpki').hidden = !A.groups.cks;
  }
  const initials = n => String(n || '?').trim().split(/\s+/).slice(-2).map(w => w[0]).join('').toUpperCase().slice(0, 2) || '?';
  function header() {
    const n = ME.fullName || ME.username; $('fxAv').textContent = initials(n); if (window.Switcher) Switcher.mount('qlts', ME); $('fxName').textContent = n;
    $('fxSub').textContent = A.assetCode ? `Mã tài sản: ${A.assetCode}` : ''; $('fxDate').textContent = new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
    // Sáng / Tối: cùng nút huy hiệu BIT như QLCV (app.js); Tin nhắn + Thông báo: dùng lại Inbox (account.js) và MiniChat (minichat.js)
    const tb = document.createElement('button'); tb.type = 'button'; tb.id = 'btnTheme'; tb.className = 'hdr-icon as-ic';
    tb.innerHTML = '<span class="bit-tg" aria-hidden="true"><span class="bit-knob"><svg viewBox="0 0 24 24"><path d="M12 3.5 L14.4 9.6 L20.5 12 L14.4 14.4 L12 20.5 L9.6 14.4 L3.5 12 L9.6 9.6 Z" fill="#FAF9F5"/></svg></span><span class="bit-bar"></span></span>';
    const paint = () => { const d = Theme.isDark(); tb.dataset.mode = d ? 'dark' : 'light'; tb.title = d ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'; tb.setAttribute('aria-label', tb.title); };
    tb.onclick = () => Theme.set(Theme.isDark() ? 'light' : 'dark'); window.addEventListener('themechange', paint); paint(); $('asThemeHost').replaceWith(tb);
    Account.init(new Api());   // ảnh đại diện + menu tài khoản + Thông báo + Tin nhắn + phiên đăng nhập: đúng mã của QLCV
    $('fxFind').addEventListener('keydown', ev => {
      if (ev.key !== 'Enter') return; const q = ev.target.value.trim(), g = ['device', 'other', 'cks'].find(x => A.groups[x]);
      if (!g) return; if (g === 'cks') { C.q = q; C.page = 1; } else { L[g].q = q; L[g].page = 1; }
      const target = g === 'cks' ? 'cks/list' : g; if (location.hash.slice(1) === target) render(); else location.hash = target;
    });
  }
  const guardErr = e => `<div class="fx-empty"><i class="fa-solid fa-triangle-exclamation"></i>${esc(e.message)}</div>`;
  const empty = (icon, t, sub) => `<div class="fx-empty as-empty"><i class="fa-solid ${icon}"></i><b>${esc(t)}</b>${sub ? `<p>${esc(sub)}</p>` : ''}</div>`;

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
        ${A.groups.device || A.groups.other ? `<p><i class="fa-solid fa-hashtag"></i> Mã tài sản tự sinh: <span class="as-code">${esc(A.assetCode || 'mã sở') }-ngày tháng năm-số thứ tự</span>.</p>` : ''}
        ${A.canAssign ? '<p><i class="fa-solid fa-user-shield"></i> Vào <a href="#access">Phân quyền</a> để giao nhóm tài sản cho người trong sở.</p>' : ''}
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
    if (!A.groups.cks) return empty('lock', 'Nhóm chữ ký số chỉ dành cho người được phân', 'Liên hệ quản trị viên cấp sở để được phân nhóm.');
    sub = ['stats', 'list', 'min'].includes(sub) ? sub : 'stats';
    await loadCks();
    const tab = (k, t) => `<a href="#cks/${k}" class="${sub === k ? 'on' : ''}">${t}</a>`;
    const body = sub === 'stats' ? ctsStats() : sub === 'list' ? ctsList() : ctsMinutes();
    setTimeout(() => ({ stats: () => {}, list: bindCtsList, min: bindMinutes })[sub](), 0);
    return `<div class="as-tabs">${tab('stats', 'Thống kê')}${tab('list', 'Chứng thư')}${tab('min', 'Biên bản bàn giao')}</div>${body}`;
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
        <div class="fx-card"><h3 class="as-h3">10 đơn vị quản lý nhiều CTS nhất</h3><ul class="as-hb">${top.map(([k, v]) => `<li><span title="${e(k)}">${e(k)}</span><div class="fx-bar"><i style="width:${Math.round(v / max * 100)}%"></i></div><b>${v}</b></li>`).join('') || '<li class="mut">Chưa có dữ liệu</li>'}</ul></div></div>
      <h2 class="as-sh">II. Danh mục chứng thư chờ thu hồi</h2>${list(r.filter(x => x.hstate === 'CHỜ THU HỒI'), [['Tên chứng thư số', x => x.name], ['Mã thiết bị', x => x.device], ['Loại TB', x => x.type], ['Văn bản đề nghị', x => x.doc], ['Ngày nhận', x => fd(x.received)]]) || '<p class="mut">Không có chứng thư chờ thu hồi.</p>'}
      <h2 class="as-sh">III. Danh mục chứng thư chờ cấp phát</h2>${list(r.filter(x => x.state === 'CHỜ CẤP PHÁT'), [['Tên chứng thư số', x => x.name], ['Đơn vị yêu cầu', x => x.manager], ['Loại TB', x => x.type], ['Văn bản đề nghị', x => x.doc], ['Đơn vị cấp phát', x => x.issuer]]) || '<p class="mut">Không có chứng thư chờ cấp phát.</p>'}`;
  }
  const filterRows = () => {
    const q = C.q.toLowerCase().trim();
    return C.rows.filter(x => (!q || [x.name, x.device, x.code, x.doc, x.minutes, x.manager].some(s => (s || '').toLowerCase().includes(q))) && (!C.state || x.state === C.state) && (!C.hstate || x.hstate === C.hstate)
      && (!C.type || x.type === C.type) && (!C.manager || x.manager === C.manager)).sort((a, b) => b.id - a.id);
  };
  const uniq = fn => [...new Set(C.rows.map(fn).filter(Boolean))].sort();
  const filt = (id, label, list, cur) => `<select class="fx-sel" id="${id}" aria-label="${label}"><option value="">${label}</option>${list.map(v => `<option${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
  function ctsList() {
    const noSec = A.adminNoSecret, exp = noSec ? ' disabled title="Quản trị viên (trừ root) không xuất được biên bản chữ ký số"' : '';
    return `<div class="as-toolbar"><label class="as-search"><i class="fa-solid fa-magnifying-glass"></i><input type="text" id="ctsQ" value="${esc(C.q)}" placeholder="Tìm theo tên, mã thiết bị, mã CTS, văn bản, biên bản..." aria-label="Tìm chứng thư" autocomplete="off"></label>
      ${filt('fState', 'Tất cả tình trạng', uniq(x => x.state), C.state)}${filt('fHState', 'Tất cả bàn giao', uniq(x => x.hstate), C.hstate)}${filt('fType', 'Tất cả loại TB', uniq(x => x.type), C.type)}${filt('fMgr', 'Tất cả đơn vị quản lý', uniq(x => x.manager), C.manager)}</div>
      <div class="as-toolbar"><button type="button" class="fx-btn pri" id="ctsAdd"><i class="fa-solid fa-plus"></i> Thêm chứng thư</button>
        <button type="button" class="fx-btn" id="ctsImp"${noSec ? ' disabled title="Quản trị viên (trừ root) không import được file Cục CTS (có mật khẩu)"' : ''}><i class="fa-solid fa-file-import"></i> Import chứng thư</button>
        <button type="button" class="fx-btn" id="ctsExp" disabled${exp}><i class="fa-solid fa-file-word"></i> Xuất biên bản</button><button type="button" class="fx-btn" id="ctsClr" hidden>Bỏ chọn</button></div>
      <div class="fx-card as-tw"><table class="as-table as-cards" id="ctsTable"><colgroup><col style="width:2.5%"><col style="width:3%"><col style="width:9%"><col style="width:6%"><col style="width:9.5%"><col style="width:9%"><col style="width:8.5%"><col style="width:6%"><col style="width:6%"><col style="width:8%"><col style="width:6.5%"><col style="width:10.5%"><col style="width:10.5%"><col style="width:124px"></colgroup><thead><tr><th></th><th>TT</th><th>Tên chứng thư số</th><th>Mã TB</th><th>Loại TB</th><th>Đơn vị quản lý</th><th>Văn bản đề nghị</th><th>Ngày nhận</th><th>Ngày bàn giao</th><th>Mã biên bản</th>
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
      return `<tr data-id="${x.id}"${on ? ' class="sel"' : ''}><td class="as-c"><input type="checkbox" class="as-cb row-cb" aria-label="Chọn chứng thư"${on ? ' checked' : ''}${x.minutes ? '' : ' disabled title="Chưa có mã biên bản (thiếu số văn bản, đơn vị quản lý, loại thiết bị, hoặc thiết bị đang chờ / đã thu hồi)"'}></td>
        <td data-l="TT">${C.noOf.get(x.id)}</td><td class="as-name" data-l="Tên" data-open tabindex="0" role="button" title="Xem chi tiết">${e(x.name)}</td><td data-l="Mã TB" class="as-code">${e(x.device)}</td><td data-l="Loại">${cell('type', x.type, D.type)}</td>
        <td data-l="Đơn vị" data-open tabindex="0" role="button" title="Xem chi tiết">${e(x.manager)}</td><td data-l="Văn bản" data-open tabindex="0" role="button" title="Xem chi tiết">${e(x.doc)}</td><td data-l="Ngày nhận">${fd(x.received)}</td><td data-l="Ngày bàn giao">${fd(x.handover)}</td>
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
    [['fState', 'state'], ['fHState', 'hstate'], ['fType', 'type'], ['fMgr', 'manager']].forEach(([id, k]) => { $(id).onchange = ev => { C[k] = ev.target.value; C.page = 1; drawCts(); }; });
    $('ctsSize').onchange = ev => { C.size = +ev.target.value; C.page = 1; drawCts(); };
    const tb = $('ctsTable').querySelector('tbody'), rowOf = el => C.rows.find(r => r.id === +el.closest('tr').dataset.id);
    tb.addEventListener('change', ev => {
      const cb = ev.target.closest('.row-cb');
      if (cb) { const r = rowOf(cb); C.sel.clear(); if (cb.checked && r.minutes) C.rows.filter(x => x.minutes === r.minutes).forEach(x => C.sel.add(x.id)); drawCts(); return; }   // chỉ MỘT nhóm mã biên bản mỗi lần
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
      const name = m ? decodeURIComponent(m[1]) : `BB_${code}.docx`, a = document.createElement('a'), filled = +res.headers.get('X-Handover-Filled') || 0;
      a.href = URL.createObjectURL(await res.blob()); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      toast(`Đã xuất ${name} (${rows.length} thiết bị)` + (filled ? ` · đã điền ngày bàn giao hôm nay cho ${filled} thiết bị` : ''));
      if (filled) { await loadCks(); if ($('ctsTable')) drawCts(); else if ($('minTable')) drawMin(); }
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
        ${sec('Đơn vị', f('Đơn vị cấp', row.issuer) + f('Đơn vị quản lý CTS', row.manager))}
        ${sec('Văn bản &amp; biên bản', f('Số văn bản đề nghị', row.doc) + f('Mã biên bản', row.minutes))}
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
    const b = openDlg(row ? 'Sửa chứng thư số' : 'Thêm chứng thư số', `<form class="as-fg" novalidate>${CKS_FORM.map(input).join('')}<p class="as-hint wide"><i class="fa-solid fa-circle-info"></i> Mã biên bản bàn giao tự sinh từ số văn bản, ngày bàn giao (chưa có thì lấy hôm nay, tự điền khi xuất biên bản) và đơn vị quản lý.${lockDev ? ' Mã thiết bị đã có nên khóa.' : ''}</p>
      <div class="fx-form-acts wide"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Lưu</button></div></form>`, { wide: true });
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
  function importDlg() {
    let buf = null, plan = null;
    const b = openDlg('Import chứng thư chờ cấp phát', `<div class="as-imp"><p class="as-sub">File Excel (.xlsx) do Cục Chứng thực số trả về</p><div id="impMain"></div>
      <div class="fx-err" id="impErr" role="alert"></div><div class="fx-form-acts"><button type="button" class="fx-btn big" data-close>Đóng</button><button type="button" class="fx-btn big pri" id="impApply" disabled><i class="fa-solid fa-floppy-disk"></i> Ghi vào danh sách</button></div></div>`, { wide: true });
    b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); });
    const main = b.querySelector('#impMain'), apply = b.querySelector('#impApply'), err = b.querySelector('#impErr');
    const kb = f => f.size < 1048576 ? Math.max(1, Math.round(f.size / 1024)) + ' KB' : (f.size / 1048576).toFixed(1) + ' MB';
    const reset = () => {
      buf = plan = null; apply.disabled = true; apply.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Ghi vào danh sách'; err.textContent = '';
      main.innerHTML = `<div class="as-drop" id="impDrop"><span class="cloud"><i class="fa-solid fa-cloud-arrow-up"></i></span><h4>Kéo thả file Excel vào đây</h4><p>hoặc bấm nút bên dưới để chọn từ máy</p><button type="button" class="fx-btn" data-choose><i class="fa-regular fa-folder-open"></i> Chọn tệp</button><small>Chỉ nhận định dạng .xlsx</small></div>
        <div class="as-how"><h5>Cách web xử lý file</h5><div><i class="fa-solid fa-link"></i><span>Ghép theo <b>tên chứng thư</b> với các chứng thư đang ở tình trạng <em>CHỜ CẤP PHÁT</em></span></div>
        <div><i class="fa-solid fa-pen"></i><span>Bổ sung <b>mã thiết bị (token)</b>, <b>mã CTS</b>, <b>mật khẩu</b>; ghi <b>ngày nhận</b> là hôm nay nếu chưa có</span></div>
        <div><i class="fa-solid fa-arrows-rotate"></i><span>Đổi tình trạng thành <b>ĐÃ NHẬN VỀ</b>; bàn giao đang trống chuyển thành <b>ĐANG LƯU TRỮ</b></span></div>
        <div><i class="fa-solid fa-shield-halved ok"></i><span>Không thêm chứng thư mới, không ghi đè mã đã có</span></div></div>`;
      dropZone(main.querySelector('#impDrop'), load, '.xlsx');
    };
    const fileCard = (f, ok, msg) => `<div class="as-file${ok ? '' : ' bad'}"><span class="fi"><i class="fa-solid ${ok ? 'fa-file-excel' : 'fa-triangle-exclamation'}"></i></span><div><b>${esc(f.name)}</b><small>${msg}</small></div><button type="button" class="fx-btn sm" data-reset>Đổi file</button></div>`;
    const lists = p => [p.ready.length ? `<div class="as-coll on"><button type="button" class="as-collh"><i class="fa-solid fa-chevron-down"></i> ${p.ready.length} dòng sẽ được ghi</button><div class="as-collb"><div class="as-tw as-scroll"><table class="as-table"><thead><tr><th>Dòng</th><th>Tên chứng thư</th><th>Đơn vị</th><th>Mã thiết bị</th><th>Mã CTS</th><th>Mật khẩu</th></tr></thead><tbody>${p.ready.map(x => `<tr><td>${x.line}</td><td>${esc(x.name)}</td><td>${esc(x.unit)}</td><td>${esc(x.set.device || '')}</td><td>${esc(x.set.code || '')}</td><td class="as-pw">${esc(x.set.password || '')}</td></tr>`).join('')}</tbody></table></div></div></div>` : '',
      p.skipped.length ? `<div class="as-coll"><button type="button" class="as-collh"><i class="fa-solid fa-chevron-down"></i> ${p.skipped.length} dòng bị bỏ qua (xem lý do)</button><div class="as-collb"><div class="as-tw as-scroll"><table class="as-table"><thead><tr><th>Dòng</th><th>Tên</th><th>Lý do</th></tr></thead><tbody>${p.skipped.map(x => `<tr><td>${x.line}</td><td>${esc(x.name)}</td><td>${esc(x.reason)}</td></tr>`).join('')}</tbody></table></div></div></div>` : ''].join('');
    async function load(f) {
      err.textContent = '';
      if (!/\.xlsx$/i.test(f.name)) { main.innerHTML = fileCard(f, false, 'Chỉ nhận file .xlsx'); main.querySelector('[data-reset]').onclick = reset; apply.disabled = true; return; }
      main.innerHTML = fileCard(f, true, '<i class="fa-solid fa-spinner fa-spin"></i> Đang đọc file...'); apply.disabled = true;
      try {
        buf = await f.arrayBuffer(); plan = await req('POST', '/api/assets/cks/import?mode=preview', buf);
        main.innerHTML = fileCard(f, true, `<i class="fa-solid fa-circle-check"></i> Đã đọc xong · ${kb(f)}`) + `<div class="as-istats"><div class="fx-card as-kpi"><small>Dòng trong file</small><b>${plan.total}</b></div><div class="fx-card as-kpi s"><small>Khớp chứng thư</small><b>${plan.ready.length}</b></div><div class="fx-card as-kpi w"><small>Không khớp</small><b>${plan.skipped.length}</b></div></div>${lists(plan)}`
          + (plan.ready.length ? '<p class="as-hint"><i class="fa-solid fa-circle-info"></i> Khi ghi: tình trạng → <b>ĐÃ NHẬN VỀ</b>, ngày nhận → hôm nay (nếu chưa có), bàn giao trống → <b>ĐANG LƯU TRỮ</b>.</p>' : '');
        main.querySelector('[data-reset]').onclick = reset; apply.disabled = !plan.ready.length; apply.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> Ghi vào danh sách${plan.ready.length ? ` (${plan.ready.length})` : ''}`;
        main.querySelectorAll('.as-collh').forEach(h => { h.onclick = () => h.parentNode.classList.toggle('on'); });
      } catch (e) { main.innerHTML = fileCard(f, false, esc(e.message)); main.querySelector('[data-reset]').onclick = reset; apply.disabled = true; }
    }
    apply.onclick = async () => {
      apply.disabled = true;
      try { const r = await req('POST', '/api/assets/cks/import?mode=apply', buf); dlg.close(); toast(`Đã nhận về ${r.ready.length} chứng thư`); if (location.hash.startsWith('#cks')) { await loadCks(); render(); } }
      catch (e) { err.textContent = e.message; apply.disabled = false; }
    };
    reset();
  }

  // ============ Thiết bị điện tử / Tài sản khác ============
  const L = { device: { q: '', status: '', warranty: '', page: 1, size: 20, data: null }, other: { q: '', status: '', page: 1, size: 20, data: null } };
  const money = n => n == null || n === '' ? '' : num(n);
  async function vAsset(g) {
    if (!A.groups[g]) return empty('lock', `Bạn không quản lý nhóm ${G[g].label}`);
    const s = L[g], qs = new URLSearchParams({ group: g, q: s.q, status: s.status, page: s.page, size: s.size, warranty: g === 'device' ? s.warranty || '' : '' });
    const d = await req('GET', '/api/assets?' + qs); s.data = d; s.page = d.page;
    setTimeout(() => bindAsset(g), 0);
    return `<div class="as-toolbar"><label class="as-search"><i class="fa-solid fa-magnifying-glass"></i><input type="text" id="aQ" value="${esc(s.q)}" placeholder="${g === 'device' ? 'Tìm mã, tên, model, serial…' : 'Tìm mã, tên, vị trí…'}" aria-label="Tìm tài sản" autocomplete="off"></label>
      <select class="fx-sel" id="aSt" aria-label="Lọc trạng thái"><option value="">Mọi trạng thái</option>${d.statuses.map(x => `<option${x === s.status ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
      ${g === 'device' ? `<select class="fx-sel" id="aWr" aria-label="Lọc bảo hành"><option value="">Bảo hành: tất cả</option><option value="soon"${s.warranty === 'soon' ? ' selected' : ''}>Sắp hết (≤ 60 ngày)</option><option value="expired"${s.warranty === 'expired' ? ' selected' : ''}>Đã hết</option></select>` : ''}
      <button type="button" class="fx-btn" id="aXls"><i class="fa-solid fa-file-excel"></i> Tải Excel</button>
      <button type="button" class="fx-btn pri" id="aAdd"><i class="fa-solid fa-plus"></i> Thêm ${g === 'device' ? 'thiết bị' : 'tài sản'}</button></div>
      <div class="fx-card as-tw"><table class="as-table as-cards"><thead><tr>${g === 'device' ? '<th>Mã tài sản</th><th>Tên / Model</th><th>Loại</th><th>Serial</th><th>Đang giữ</th><th>Trạng thái</th><th>Bảo hành</th>'
        : '<th>Mã tài sản</th><th>Tên</th><th>Loại</th><th>Vị trí</th><th>Đang giữ</th><th>Nguyên giá</th><th>Trạng thái</th>'}</tr></thead><tbody>
      ${d.items.length ? d.items.map(x => g === 'device' ? `<tr class="row" data-id="${x.id}" tabindex="0"><td data-l="Mã" class="as-code">${esc(x.code)}</td><td data-l="Tên">${esc(x.name)}${x.model ? ` <small class="mut">${esc(x.model)}</small>` : ''}</td><td data-l="Loại">${esc(x.kind || '')}</td><td data-l="Serial" class="as-code">${esc(x.serial || '')}</td><td data-l="Đang giữ">${esc(x.holder || 'Kho')}</td><td data-l="Trạng thái">${pill(x.status)}</td><td data-l="Bảo hành">${warrantyCell(x.warranty_until, x.status)}</td></tr>`
        : `<tr class="row" data-id="${x.id}" tabindex="0"><td data-l="Mã" class="as-code">${esc(x.code)}</td><td data-l="Tên">${esc(x.name)}</td><td data-l="Loại">${esc(x.kind || '')}</td><td data-l="Vị trí">${esc(x.location || '')}</td><td data-l="Đang giữ">${esc(x.holder || 'Kho')}</td><td data-l="Nguyên giá" class="as-r">${money(x.price)}</td><td data-l="Trạng thái">${pill(x.status)}</td></tr>`).join('')
        : `<tr><td colspan="7">${empty(G[g].icon, `Chưa có ${g === 'device' ? 'thiết bị' : 'tài sản'} nào`, s.q || s.status ? 'Thử bỏ bộ lọc.' : 'Bấm "Thêm" để nhập; nhập nhiều cái cùng lúc bằng ô Số lượng.')}</td></tr>`}</tbody></table></div>
      <div class="as-foot"><label>Hiển thị <select class="fx-sel" id="aSize" aria-label="Số dòng mỗi trang">${[20, 50, 100].map(n => `<option${n === s.size ? ' selected' : ''}>${n}</option>`).join('')}</select> dòng</label><span>Tổng: ${d.total}</span><nav class="as-pager" id="aPager" aria-label="Phân trang"></nav></div>`;
  }
  function bindAsset(g) {
    const s = L[g]; enhance(view); pager($('aPager'), s.data.page, s.data.pages, p => { s.page = p; render(); });
    let t; $('aQ').oninput = ev => { clearTimeout(t); t = setTimeout(async () => { s.q = ev.target.value; s.page = 1; const pos = ev.target.selectionStart; await render(); const i = $('aQ'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }, 300); };
    $('aSt').onchange = ev => { s.status = ev.target.value; s.page = 1; render(); }; $('aSize').onchange = ev => { s.size = +ev.target.value; s.page = 1; render(); };
    $('aAdd').onclick = () => assetForm(g);
    if ($('aWr')) $('aWr').onchange = ev => { s.warranty = ev.target.value; s.page = 1; render(); };
    $('aXls').onclick = () => download(`/api/assets/export?${new URLSearchParams({ group: g, q: s.q, status: s.status })}`).catch(e => toast(e.message, 'err'));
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
      ['warranty_until', 'Bảo hành đến', 'date'], ['ip', 'Địa chỉ IP', 'text'], ['mac', 'Địa chỉ MAC', 'text'], ['config', 'Cấu hình', 'textarea']],
    other: [['kind', 'Loại (Ghế, Bàn, Tủ…)', 'text'], ['price', 'Nguyên giá (đồng)', 'num'], ['in_use_from', 'Đưa vào sử dụng từ', 'date'], ['location', 'Vị trí / Phòng', 'text']]
  };
  const fieldHtml = (g, v) => FIELDS[g].map(([k, l, t]) => t === 'date' ? dateField(k, v[k], l) : t === 'textarea' ? `<label class="as-f wide"><span class="fx-lbl">${l}</span><textarea class="fx-in as-ta" name="${k}" rows="2">${esc(v[k] || '')}</textarea></label>`
    : `<label class="as-f"><span class="fx-lbl">${l}</span><input class="fx-in" name="${k}" type="text"${t === 'num' ? ' inputmode="numeric"' : ''} value="${esc(v[k] ?? '')}" autocomplete="off"></label>`).join('');
  async function assetForm(g, cur) {   // cur = { asset, detail } khi sửa
    const v = cur ? { ...cur.detail, name: cur.asset.name, note: cur.asset.note } : {};
    let hp = ''; try { if (!cur) hp = await holderPick(g); } catch (e) { return toast(e.message, 'err'); }
    const b = openDlg(cur ? `Sửa ${G[g].label.toLowerCase()}` : `Thêm ${G[g].label.toLowerCase()}`, `<form class="as-fg" novalidate>
      <label class="as-f wide"><span class="fx-lbl">Tên *</span><input class="fx-in" name="name" type="text" value="${esc(v.name || '')}" required autocomplete="off"></label>
      ${cur ? '' : `<label class="as-f"><span class="fx-lbl">Số lượng (1–500)</span><input class="fx-in" name="quantity" type="text" inputmode="numeric" value="1" autocomplete="off"></label>`}${fieldHtml(g, v)}${hp}
      <label class="as-f wide"><span class="fx-lbl">Ghi chú</span><textarea class="fx-in as-ta" name="note" rows="2">${esc(v.note || '')}</textarea></label>
      <p class="as-hint wide"><i class="fa-solid fa-hashtag"></i> ${cur ? `Mã tài sản <b class="as-code">${esc(cur.asset.code)}</b> gắn suốt vòng đời, không sửa được. Trạng thái và người giữ đổi bằng thao tác (cấp phát, thu hồi…).` : `Mã tự sinh dạng <b class="as-code">${esc(A.assetCode || 'mã-sở')}-ngày tháng năm-số thứ tự</b>; nhập 20 cái thì tạo 20 dòng, mỗi dòng một mã. Chọn phòng / người giữ thì trạng thái là "${g === 'device' ? 'đã cấp phát' : 'đang sử dụng'}".`}</p>
      <div class="fx-form-acts wide"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Lưu</button></div></form>`, { wide: true });
    dateInit(b); b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); }); if (!cur) wireHolder(b, g);
    b.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); const f = ev.target, data = Object.fromEntries(new FormData(f)), go = f.querySelector('.pri');
      try {
        readDates(f, data); data.name = (data.name || '').trim(); if (!data.name) throw new Error('Tên không được để trống.');
        if ('price' in data) data.price = String(data.price).replace(/[^\d]/g, '');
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
    const a = d.asset, det = d.detail || {}, e = esc, rows = [['Mã tài sản', a.code], ['Trạng thái', null], ['Đang giữ', a.holder || 'Kho'], ...FIELDS[g].map(([k, l, t]) => [l.replace(/ \(.*\)/, ''), t === 'date' ? vn(det[k]) : k === 'price' ? money(det[k]) : det[k]]), ['Ghi chú', a.note]];
    const info = `<dl class="as-dl">${rows.map(([k, v]) => k === 'Trạng thái' ? `<dt>${k}</dt><dd>${pill(a.status)}</dd>` : k === 'Mã tài sản' ? `<dt>${k}</dt><dd><span class="as-code">${e(v)}</span> <button type="button" class="as-ia" data-copy title="Chép mã" aria-label="Chép mã"><i class="fa-regular fa-copy"></i></button></dd>` : `<dt>${e(k)}</dt><dd>${v ? e(v) : '<span class="mut">—</span>'}</dd>`).join('')}</dl>`;
    const hist = `<div class="as-tl">${d.events.map(x => `<div><b>${e(x.kindLabel)}</b>${x.from_text || x.to_text ? `<br><small>${e(x.from_text || '')}${x.from_text && x.to_text ? ' → ' : ''}${e(x.to_text || '')}</small>` : ''}<br><small class="mut">${when(x.at)} · ${e(x.byName)}${x.note ? ' · ' + e(x.note) : ''}</small></div>`).join('') || '<p class="mut">Chưa có lịch sử.</p>'}</div>`;
    const b = openDlg(a.name, `<div class="as-tabs sm"><button type="button" data-t="info" class="${tab === 'info' ? 'on' : ''}">Thông tin</button><button type="button" data-t="hist" class="${tab === 'hist' ? 'on' : ''}">Lịch sử (${d.events.length})</button></div>
      <div>${tab === 'info' ? info : hist}</div><div class="as-dacts">${d.actions.map(x => `<button type="button" class="fx-btn" data-ev="${x.kind}">${e(x.label)}</button>`).join('')}
      ${a.status !== 'ĐÃ THANH LÝ' ? '<button type="button" class="fx-btn" data-edit><i class="fa-solid fa-pen"></i> Sửa</button>' : ''}<button type="button" class="fx-btn danger" data-del><i class="fa-solid fa-trash"></i> Xóa</button></div>`, { wide: true });
    b.querySelectorAll('[data-t]').forEach(x => { x.onclick = () => assetDetail(g, id, x.dataset.t); });
    const cp = b.querySelector('[data-copy]'); if (cp) cp.onclick = () => { navigator.clipboard && navigator.clipboard.writeText(a.code).then(() => toast('Đã chép mã ' + a.code)); };
    b.querySelector('[data-edit]')?.addEventListener('click', () => assetForm(g, d));
    b.querySelector('[data-del]').onclick = async () => {
      if (!await ask(`Xóa "${a.name}" (${a.code})?\nChỉ xóa được khi chưa có thao tác cấp phát / thu hồi nào (nhập nhầm). Mã đã cấp không dùng lại.`, { danger: true, ok: 'Xóa' })) return;
      try { await req('DELETE', '/api/assets/' + id); dlg.close(); toast('Đã xóa'); render(); } catch (er) { toast(er.message, 'err'); }
    };
    b.querySelectorAll('[data-ev]').forEach(x => { x.onclick = () => doEvent(g, id, a, x.dataset.ev, x.textContent.trim()); });
  }
  async function doEvent(g, id, a, kind, label) {
    if (kind === 'issue') {
      let hp; try { hp = await holderPick(g, {}, true); } catch (e) { return toast(e.message, 'err'); }
      const b = openDlg(`${label}: ${a.name}`, `<form class="as-fg" novalidate>${hp}<label class="as-f wide"><span class="fx-lbl">Ghi chú / mã biên bản (không bắt buộc)</span><input class="fx-in" name="note" type="text" autocomplete="off"></label>
        <div class="fx-form-acts wide"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">${esc(label)}</button></div></form>`, { wide: true });
      b.querySelectorAll('[data-close]').forEach(x => { x.onclick = () => dlg.close(); }); wireHolder(b, g);
      b.querySelector('form').onsubmit = async ev => {
        ev.preventDefault(); const f = Object.fromEntries(new FormData(ev.target));
        try { await req('POST', `/api/assets/${id}/events`, { kind, dept_id: f.dept_id || null, holder_id: f.holder_id || null, note: f.note }); dlg.close(); toast('Đã cấp phát'); render(); } catch (e) { toast(e.message, 'err'); }
      };
      return;
    }
    const note = await ask(`${label}: ${a.name} (${a.code})`, { prompt: true, placeholder: 'Ghi chú (không bắt buộc)', ok: label, danger: kind === 'dispose' }); if (note === null) return;
    try { await req('POST', `/api/assets/${id}/events`, { kind, note }); toast(`Đã ${label.toLowerCase()}`); await assetDetail(g, id, 'hist'); render(); } catch (e) { toast(e.message, 'err'); }
  }

  // ============ Nhập Excel ============
  function vImport() {
    const noSec = A.adminNoSecret;
    setTimeout(() => {
      const b = $('impCks'); if (b) b.onclick = importDlg;
      view.querySelectorAll('[data-tpl]').forEach(x => { x.onclick = () => download('/api/assets/import-template?group=' + x.dataset.tpl).catch(e => toast(e.message, 'err')); });
      view.querySelectorAll('[data-xl]').forEach(z => dropZone(z, f => xlImport(z.dataset.xl, f), '.xlsx'));
    }, 0);
    return `<div class="as-imps">${A.groups.cks ? `<div class="fx-card"><h3 class="as-h3"><i class="fa-solid fa-certificate"></i> Chữ ký số — Import chứng thư chờ cấp phát</h3><p class="mut as-p">File Excel (.xlsx) do Cục Chứng thực số trả về: chỉ bổ sung mã thiết bị, mã CTS, mật khẩu cho chứng thư đang CHỜ CẤP PHÁT (không thêm chứng thư mới).${noSec ? ' <b>Quản trị viên (trừ root) không import được.</b>' : ''}</p>
        <button type="button" class="fx-btn pri" id="impCks"${noSec ? ' disabled' : ''}><i class="fa-solid fa-file-import"></i> Mở Import chứng thư</button></div>` : ''}
      ${['device', 'other'].filter(g => A.groups[g]).map(g => `<div class="fx-card"><h3 class="as-h3"><i class="fa-solid ${G[g].icon}"></i> ${G[g].label} — nhập từ Excel</h3><p class="mut as-p">Tải file mẫu, điền (mỗi dòng một loại, cột <b>Số lượng</b> tạo nhiều tài sản cùng lúc, mỗi cái một mã), rồi thả file vào đây. Có xem trước từng dòng; dòng lỗi được liệt kê lý do, phải sửa hết mới ghi.</p><div class="as-toolbar"><button type="button" class="fx-btn" data-tpl="${g}"><i class="fa-solid fa-download"></i> Tải file Excel mẫu</button></div><div class="as-drop" data-xl="${g}"><span class="cloud"><i class="fa-solid fa-cloud-arrow-up"></i></span><h4>Kéo thả file Excel vào đây</h4><p>hoặc bấm nút bên dưới để chọn từ máy</p><button type="button" class="fx-btn" data-choose><i class="fa-regular fa-folder-open"></i> Chọn tệp</button><small>Chỉ nhận định dạng .xlsx</small></div></div>`).join('')}</div>`;
  }

  /** Import Excel thiết bị / tài sản khác: xem trước → ghi (một giao dịch; còn dòng lỗi thì không ghi) */
  async function xlImport(g, f) {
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

  // ============ Đơn vị quản lý CTS ============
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
      <p class="as-note top"><i class="fa-solid fa-circle-info"></i> Danh mục dùng để gợi ý khi nhập "Đơn vị quản lý CTS" (gõ chữ đầu là hiện gợi ý, không phân biệt hoa thường). Vẫn có thể gõ tên mới khi nhập chứng thư.</p>
      <div class="fx-card as-tw"><table class="as-table as-cards"><thead><tr><th>STT</th><th>Tên đơn vị</th><th>Số chứng thư</th><th>Thao tác</th></tr></thead><tbody id="uBody"></tbody></table></div>`;
  }
  function unitDlg(x) {
    const b = openDlg(x ? 'Sửa đơn vị' : 'Thêm đơn vị', `<form novalidate><label class="fx-lbl" for="uName">Tên đơn vị</label><input class="fx-in" id="uName" value="${esc(x ? x.name : '')}" autocomplete="off" required>${x ? '<p class="as-hint">Đổi tên sẽ cập nhật tên đơn vị quản lý trên mọi chứng thư đang dùng.</p>' : ''}
      <div class="fx-form-acts"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Lưu</button></div></form>`);
    b.querySelectorAll('[data-close]').forEach(y => { y.onclick = () => dlg.close(); }); b.querySelector('input').focus();
    b.querySelector('form').onsubmit = async ev => { ev.preventDefault(); try { await req(x ? 'PATCH' : 'POST', '/api/assets/units' + (x ? '/' + x.id : ''), { name: $('uName').value }); dlg.close(); toast('Đã lưu đơn vị'); render(); } catch (e) { toast(e.message, 'err'); } };
  }
  async function delUnit(x) { if (!await ask(`Xóa đơn vị "${x.name}"?`, { danger: true, ok: 'Xóa' })) return; try { await req('DELETE', '/api/assets/units/' + x.id); toast('Đã xóa'); render(); } catch (e) { toast(e.message, 'err'); } }

  // ============ Phân quyền nhóm ============
  /** Hàng người dùng gom theo CÂY TỔ CHỨC (cơ quan → sở → đơn vị / phòng → phòng con), thu / phóng từng nút; người chưa có phòng ở nhóm cuối */
  const accShut = new Set(); let accInit = false, ACC = null;
  function accRows(d) {
    const e = esc, cols = d.assignable.length + 3, by = new Map(), kids = new Map(), add = (m, k, v) => (m.get(k) || m.set(k, []).get(k)).push(v);
    // Cùng cách chia như Quản trị → Tài khoản: lãnh đạo cấp sở (chức vụ cấp sở, không thuộc phòng) → các phòng / đơn vị → "Chưa thuộc phòng"
    d.users.forEach(u => add(by, u.atSo ? 'so' + u.orgId : u.deptId ? String(u.deptId) : 'none' + u.orgId, u));
    d.depts.forEach(x => add(kids, x.parent ? String(x.parent) : '0', x));
    const cnt = new Map(), count = x => { const k = String(x.id); if (!cnt.has(k)) cnt.set(k, (by.get(k) || []).length + (x.level === 2 ? (by.get('so' + k) || []).length + (by.get('none' + k) || []).length : 0) + (kids.get(k) || []).reduce((s, c) => s + count(c), 0)); return cnt.get(k); };
    if (!accInit) { accInit = true; d.depts.filter(x => x.level >= 3).forEach(x => accShut.add(String(x.id))); }   // lần đầu: mở tới cấp sở, phòng đóng
    const urow = (u, depth) => `<tr class="as-urow"><td data-l="" class="as-un" style="padding-left:${12 + depth * 22}px"><b>${e(u.name)}</b> <small class="mut">${e(u.username)}</small></td><td data-l="Phòng" class="as-hide-m">${e(u.dept)}</td>${d.assignable.map(g => `<td data-l="${G[g].label}"><button type="button" class="as-sw" role="switch" aria-checked="${!!u.groups[g]}" data-sw="${g}" data-u="${u.id}" aria-label="${G[g].label} cho ${e(u.name)}"><i></i></button></td>`).join('')}<td data-l="Phân bởi" class="mut">${e([...new Set(Object.values(u.groups).map(x => x.by))].join(', '))}</td></tr>`;
    const out = [];
    const head = (key, depth, cls, icon, name, n) => { const shut = accShut.has(key); out.push(`<tr class="as-grp ${cls}" data-g="${key}" tabindex="0" role="button" aria-expanded="${!shut}"><td colspan="${cols}" style="padding-left:${10 + depth * 22}px"><i class="fa-solid fa-chevron-down as-chev${shut ? ' shut' : ''}"></i> <i class="fa-solid ${icon}"></i> ${e(name)} <em>${n}</em></td></tr>`); return !shut; };
    const leaf = (key, depth, icon, name) => { const us = by.get(key) || []; if (us.length && head(key, depth, 'l3', icon, name, us.length)) us.forEach(u => out.push(urow(u, depth + 1))); };
    const walk = (x, depth) => {
      const k = String(x.id), n = count(x); if (!n) return;
      if (!head(k, depth, 'l' + Math.min(x.level, 4), x.level <= 2 ? 'fa-sitemap' : 'fa-people-group', x.name, n)) return;
      if (x.level === 2) leaf('so' + k, depth + 1, 'fa-landmark', 'Lãnh đạo cấp sở'); else (by.get(k) || []).forEach(u => out.push(urow(u, depth + 1)));
      (kids.get(k) || []).forEach(c => walk(c, depth + 1));
      if (x.level === 2) leaf('none' + k, depth + 1, 'fa-circle-question', 'Chưa thuộc phòng');
    };
    (kids.get('0') || []).forEach(x => walk(x, 0));
    return out.join('') || `<tr><td colspan="${cols}">${empty('users', 'Chưa có người dùng nào trong sở')}</td></tr>`;
  }
  async function vAccess() {
    if (!A.canAssign) return empty('lock', 'Chỉ root và quản trị viên cấp sở phân nhóm được');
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
    return `<p class="as-note top"><i class="fa-solid fa-circle-info"></i> Chỉ phân được nhóm mà chính bạn đang quản lý, cho người trong sở của bạn. Mỗi lần phân có ghi người phân và thời điểm. Nhóm Chữ ký số là nhóm nhạy cảm: quản trị viên không được phân thì không thấy.</p>
      <div class="as-toolbar"><button type="button" class="fx-btn" id="acAll"><i class="fa-solid fa-angles-down"></i> Mở hết</button><button type="button" class="fx-btn" id="acNone"><i class="fa-solid fa-angles-up"></i> Thu hết</button></div>
      <div class="fx-card as-tw"><table class="as-table as-cards"><thead><tr><th>Người dùng</th><th>Phòng</th>${d.assignable.map(g => `<th>${G[g].label}${G[g].sec ? ' <i class="fa-solid fa-lock"></i>' : ''}</th>`).join('')}<th>Phân bởi</th></tr></thead><tbody id="acBody">
      ${accRows(d)}</tbody></table></div>`;
  }

  // ============ Định tuyến ============
  let busy = 0;
  async function render(keep) {
    const [v0, sub] = (location.hash.slice(1) || 'overview').split('/'); let v = TITLES[v0] ? v0 : 'overview';
    if (['cks', 'device', 'other'].includes(v) && !A.groups[v]) v = 'overview';
    if (v === 'units' && !A.groups.cks) v = 'overview'; if (v === 'access' && !A.canAssign) v = 'overview';
    $('fxTitle').textContent = TITLES[v]; document.title = TITLES[v] + ' · Quản lý tài sản';
    document.querySelectorAll('#fxNav a, #fxBnav a').forEach(a => a.classList.toggle('on', a.dataset.v === v)); moveInd();
    const my = ++busy, y = view.scrollTop;
    if (!keep && view.dataset.v !== v + (sub || '')) view.innerHTML = '<div class="fx-loading"><i class="fa-solid fa-spinner fa-spin"></i> Đang tải…</div>';
    try {
      const html = await ({ overview: vOverview, cks: () => vCks(sub), device: () => vAsset('device'), other: () => vAsset('other'), import: vImport, units: vUnits, access: vAccess }[v])();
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
      ME = (await req('GET', '/api/auth/me')).user; A = await req('GET', '/api/assets/me'); A.restricted = !!(ME.tier && ME.tier !== 'token' && ME.role === 'admin'); Gate.sync(ME.unlockMs || 0);
    } catch (e) { view.innerHTML = guardErr(e); return; }
    if (!groups().length) { view.innerHTML = empty('lock', 'Bạn chưa được phân nhóm tài sản nào', 'Liên hệ quản trị viên cấp sở để được phân nhóm.'); $('fxNav').innerHTML = ''; return; }
    buildNav(); header(); render();
  })();
})();
