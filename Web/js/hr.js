// js/hr.js — QLNS: Quản lý nhân sự (nhansu.html, Lần 354, đợt 0: nền). Ứng dụng riêng giống QLHTTT (khung .fx-* + thành phần ats-ui.js + lớp hts-*), màu ĐỎ (css/hr.css).
// Màn hình theo địa chỉ #: overview · employees · employee/<id> · holidays · roles · log · account. Dữ liệu qua /api/hr/* (Server/hr.js). Quyền do máy chủ quyết; giao diện chỉ ẩn / khóa nút cho gọn.
// Không có số liệu cố định: mỗi công ty / cơ quan là một "ngăn" (cơ quan pháp nhân) riêng, tự nhập hồ sơ. Không KPI, không xếp hạng.
(() => {
  'use strict';
  const { $, esc, req, toast, openDlg, dlg, ask, enhance, opts, dateField, dateInit, readDates, vn, num, when } = UI;
  const view = $('fxView'), e = esc;
  const TITLES = { overview: 'Tổng quan', employees: 'Nhân sự', employee: 'Hồ sơ nhân viên', holidays: 'Ngày lễ', roles: 'Phân quyền', log: 'Nhật ký xem', account: 'Cài đặt' };
  const TONE_S = { 'Đang làm': 'ok', 'Tạm nghỉ': 'warn', 'Đã nghỉ': 'grey' };
  const chip = (t, tone) => `<span class="as-st ${tone || 'grey'}">${e(t)}</span>`, st = s => s ? chip(s, TONE_S[s]) : chip('Chưa có hồ sơ', 'info');
  const empty = (icon, t, sub) => `<div class="fx-empty as-empty"><i class="fa-solid fa-${icon}" aria-hidden="true"></i><b>${e(t)}</b>${sub ? `<p>${e(sub)}</p>` : ''}</div>`;
  const guardErr = x => `<div class="fx-empty"><i class="fa-solid fa-triangle-exclamation"></i>${e(x.message)}</div>`;
  const initials = n => String(n || '?').trim().split(/\s+/).slice(-2).map(w => w[0]).join('').toUpperCase().slice(0, 2) || '?';
  const DOW = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'], dow = iso => DOW[new Date(iso + 'T00:00:00').getDay()];
  const toMonth = v => { v = String(v || '').trim(); const a = /^(\d{1,2})\/(\d{4})$/.exec(v), b = /^(\d{4})-(\d{2})$/.exec(v); return a ? `${a[2]}-${a[1].padStart(2, '0')}` : b ? v : ''; }, fromMonth = v => { const m = /^(\d{4})-(\d{2})$/.exec(v || ''); return m ? `${m[2]}/${m[1]}` : ''; };
  let ME = null, M = null;
  const EMP = { q: '', status: '', legal: '', coll: new Set() }, HOL = { year: new Date().getFullYear(), legal: 0 };
  const hasList = () => !!(M.canSeeAll || M.isLead);

  // ============ Khung ============
  function buildNav() {
    const a = (v, icon, t) => `<a href="#${v}" data-v="${v}"><i class="fa-solid ${icon}"></i> ${t}</a>`;
    $('fxNav').innerHTML = a('overview', 'fa-table-cells-large', 'Tổng quan') + '<div class="as-sep">Nhân sự</div>' + a('employee/' + M.myId, 'fa-id-card', 'Hồ sơ của tôi') + (hasList() ? a('employees', 'fa-users', 'Nhân sự') : '')
      + '<div class="as-sep">Cấu hình</div>' + a('holidays', 'fa-calendar-day', 'Ngày lễ') + (M.canGrant ? a('roles', 'fa-user-shield', 'Phân quyền') : '') + (M.root ? a('log', 'fa-eye', 'Nhật ký xem') : '');
    const MAIN = ['overview', hasList() ? 'employees' : 'employee/' + M.myId, 'holidays'];
    const b = (v, i, t) => `<a href="#${v}" data-v="${v}"><i class="fa-solid ${i}"></i>${t}</a>`;
    $('fxBnav').innerHTML = b('overview', 'fa-table-cells-large', 'Tổng quan') + (hasList() ? b('employees', 'fa-users', 'Nhân sự') : b('employee/' + M.myId, 'fa-id-card', 'Hồ sơ')) + b('holidays', 'fa-calendar-day', 'Ngày lễ')
      + '<button type="button" class="fx-more-b" id="htsMoreB" aria-expanded="false" aria-haspopup="menu"><i class="fa-solid fa-ellipsis"></i>Thêm</button>';
    const rest = [...$('fxNav').querySelectorAll('a')].filter(x => !MAIN.includes(x.dataset.v));
    const sheet = document.createElement('div'); sheet.id = 'htsMore'; sheet.className = 'hts-more'; sheet.setAttribute('role', 'menu');
    sheet.innerHTML = `<div class="hts-more-scrim"></div><div class="hts-more-list">${rest.map(x => `<a href="${x.getAttribute('href')}" data-v="${x.dataset.v}" role="menuitem">${x.innerHTML}</a>`).join('')}</div>`;
    document.body.append(sheet);
    const setMore = on => { sheet.classList.toggle('open', on); $('htsMoreB').setAttribute('aria-expanded', on); };
    $('htsMoreB').onclick = () => setMore(!sheet.classList.contains('open'));
    sheet.querySelector('.hts-more-scrim').onclick = () => setMore(false);
    sheet.querySelectorAll('a').forEach(x => x.addEventListener('click', () => setMore(false)));
    addEventListener('hashchange', () => setMore(false));
  }
  function header() {
    const n = ME.fullName || ME.username; $('fxAv').textContent = initials(n); if (window.Switcher) Switcher.mount('qlns', ME); $('fxName').textContent = n; $('fxSub').textContent = M.legalName || '';
    $('fxDate').textContent = new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
    const tb = document.createElement('button'); tb.type = 'button'; tb.id = 'btnTheme'; tb.className = 'hdr-icon as-ic';
    tb.innerHTML = '<span class="bit-tg" aria-hidden="true"><span class="bit-knob"><svg viewBox="0 0 24 24"><path d="M12 3.5 L14.4 9.6 L20.5 12 L14.4 14.4 L12 20.5 L9.6 14.4 L3.5 12 L9.6 9.6 Z" fill="#FAF9F5"/></svg></span><span class="bit-bar"></span></span><span class="bit-ic" aria-hidden="true">' + (typeof Bit !== 'undefined' ? Bit.statusIcon() : '') + '</span>';
    const paint = () => { const d = Theme.isDark(); tb.dataset.mode = d ? 'dark' : 'light'; tb.title = d ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'; tb.setAttribute('aria-label', tb.title); };
    tb.onclick = () => Theme.set(Theme.isDark() ? 'light' : 'dark', tb); window.addEventListener('themechange', paint); paint(); $('asThemeHost').replaceWith(tb);
    Account.init(new Api());
    const f = $('fxFind'); if (!hasList()) f.closest('label').hidden = true;
    f.addEventListener('keydown', ev => { if (ev.key !== 'Enter') return; EMP.q = ev.target.value.trim(); if (location.hash.slice(1) === 'employees') render(); else location.hash = 'employees'; });
  }

  // ============ Ô gõ + gợi ý chọn một người (chỉ nhận người trong danh sách; id ở ô ẩn) ============
  const fold = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase();
  function pickBox(id, list, ph) {
    return `<div class="fx-combo" id="${id}"><input class="fx-in" data-pq autocomplete="off" role="combobox" aria-expanded="false" placeholder="${e(ph)}"><input type="hidden" data-pid><div class="fx-combo-m" role="listbox" hidden></div></div>`;
  }
  function pickInit(box, list) {
    const inp = box.querySelector('[data-pq]'), hid = box.querySelector('[data-pid]'), m = box.querySelector('.fx-combo-m'); let items = [], cur = -1;
    const hide = () => { m.hidden = true; inp.setAttribute('aria-expanded', 'false'); };
    const show = all => {
      const k = all ? '' : fold(inp.value).trim(); items = list().filter(x => !k || fold(x.name + ' ' + x.username + ' ' + x.up).includes(k)).slice(0, 40);
      if (!items.length) { m.innerHTML = '<small class="mut" style="display:block;padding:10px 12px">Không có ai khớp.</small>'; m.hidden = false; return; }
      m.innerHTML = items.map((x, i) => `<button type="button" role="option" data-i="${i}"${i === cur ? ' class="on"' : ''}><i class="fa-solid fa-user"></i><span>${e(x.name)}<small class="cm-sub">${e(x.up || x.username)}</small></span></button>`).join(''); m.hidden = false; inp.setAttribute('aria-expanded', 'true');
    };
    const pick = i => { const x = items[i]; if (!x) return; inp.value = x.name; hid.value = x.id; hide(); };
    inp.addEventListener('focus', () => { cur = -1; show(true); }); inp.addEventListener('input', () => { hid.value = ''; cur = -1; show(false); }); inp.addEventListener('blur', () => { hide(); if (!hid.value) inp.value = ''; });
    inp.addEventListener('keydown', ev => {
      if (m.hidden) { if (ev.key === 'ArrowDown') { ev.preventDefault(); show(true); } return; }
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); cur = (cur + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; m.querySelectorAll('button').forEach((b, j) => b.classList.toggle('on', j === cur)); const on = m.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' }); }
      else if (ev.key === 'Enter') { const on = m.querySelector('.on'); if (on) { ev.preventDefault(); pick(+on.dataset.i); } } else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); hide(); }
    });
    m.addEventListener('mousedown', ev => { ev.preventDefault(); const b = ev.target.closest('button[data-i]'); if (b) pick(+b.dataset.i); });
    return { value: () => +hid.value || 0, clear: () => { inp.value = ''; hid.value = ''; } };
  }

  // ============ Tổng quan ============
  async function vOverview() {
    const d = await req('GET', '/api/hr/summary'), stat = (icon, n, t, cls, href) => `<a class="fx-card hts-stat ${cls || ''}" href="${href}"><span class="hts-sic"><i class="fa-solid ${icon}"></i></span><b>${num(n)}</b><small>${t}</small></a>`;
    let h = '';
    if (hasList() && d.total != null) {
      h += `<div class="hts-stats">${stat('fa-users', d.total, M.canSeeAll ? 'Nhân sự' : 'Cấp dưới', '', '#employees')}${stat('fa-user-check', d.working, 'Đang làm việc', 'ok', '#employees')}${stat('fa-user-plus', d.noProfile, 'Chưa có hồ sơ', d.noProfile ? 'warn' : '', '#employees')}${M.canSeeAll ? stat('fa-file-contract', (d.expiring || []).length, 'Hợp đồng sắp / đã hết hạn (30 ngày)', (d.expiring || []).some(x => x.late) ? 'bad' : (d.expiring || []).length ? 'warn' : '', '#employees') : ''}</div>`;
    }
    const me = d.self ? `<section class="fx-card"><h2 class="as-h2">Hồ sơ của tôi</h2><div class="hr-me"><span class="hr-ava">${e(initials(ME.fullName || ME.username))}</span><div><b>${e(ME.fullName || ME.username)}</b><div>${st(d.self.status)}${d.self.emp_code ? ` <span class="hr-tag">Mã ${e(d.self.emp_code)}</span>` : ''}</div>
      <small class="mut">${d.self.has_profile ? (d.self.contract ? e(d.self.contract.kind) + (d.self.contract.end_day ? ' · đến ' + vn(d.self.contract.end_day) : '') : 'Chưa có hợp đồng ghi nhận') : 'Bộ phận Nhân sự chưa lập hồ sơ cho bạn.'}</small></div><a class="fx-btn" href="#employee/${M.myId}" style="margin-left:auto">Xem hồ sơ</a></div></section>` : '';
    const exp = (d.expiring || []).map(x => `<a class="hts-li link" href="#employee/${x.user_id}"><span class="n"><b>${e(x.name)}</b><small>${e(x.kind)}</small></span>${chip(vn(x.end_day), x.late ? 'bad' : 'warn')}</a>`).join('');
    const hol = d.holidays.map(x => `<div class="hts-li"><span class="n"><b>${e(x.name)}</b><small>${dow(x.day)}</small></span>${chip(vn(x.day), 'info')}</div>`).join('') || '<p class="mut">Chưa có ngày lễ nào sắp tới. Bộ phận Nhân sự nhập ở mục Ngày lễ.</p>';
    h += `<div class="as-cols">${me}<section class="fx-card"><h2 class="as-h2">Ngày lễ sắp tới</h2>${hol}</section></div>`;
    if (exp) h += `<section class="fx-card" style="margin-top:16px"><h2 class="as-h2">Hợp đồng sắp / đã hết hạn (30 ngày)</h2>${exp}</section>`;
    if (M.canGrant && !M.root && !M.isHr) h += `<p class="hr-note" style="margin-top:16px"><i class="fa-solid fa-circle-info"></i> Đơn vị chưa có ai giữ vai trò <b>Nhân sự</b>? Vào <a href="#roles">Phân quyền</a> để giao vai trò cho một người, người đó sẽ lập hồ sơ nhân viên.</p>`;
    if (M.root) h += `<p class="hr-note" style="margin-top:16px"><i class="fa-solid fa-circle-info"></i> Bạn là quản trị hệ thống: xem được mọi đơn vị. Vào <a href="#roles">Phân quyền</a> để giao vai trò <b>Nhân sự</b> cho từng công ty / cơ quan; mỗi đơn vị tự nhập hồ sơ và ngày lễ của mình.</p>`;
    return h || empty('user-group', 'Chưa có gì để hiển thị', 'Hãy mở mục Hồ sơ của tôi.');
  }

  // ============ Danh sách nhân viên ============
  async function vEmployees() {
    const d = await req('GET', '/api/hr/employees?' + new URLSearchParams({ q: EMP.q, status: EMP.status, legal: EMP.legal }));
    const full = M.canSeeAll, multi = M.root;
    const bar = `<div class="hts-bar"><label class="fx-search hts-q"><i class="fa-solid fa-magnifying-glass"></i><input class="fx-in" id="empQ" type="search" value="${e(EMP.q)}" placeholder="Tìm tên, mã nhân viên, đơn vị…" aria-label="Tìm nhân viên" autocomplete="off"></label>
      <select class="fx-in" id="empSt" aria-label="Trạng thái">${[['', 'Mọi trạng thái'], ...M.statuses.map(s => [s, s]), ['__none', 'Chưa có hồ sơ']].map(([v, l]) => `<option value="${e(v)}"${v === EMP.status ? ' selected' : ''}>${e(l)}</option>`).join('')}</select>
      ${multi ? `<select class="fx-in" id="empLg" aria-label="Đơn vị">${[{ id: '', name: 'Mọi đơn vị' }, ...M.legals].map(l => `<option value="${l.id}"${String(l.id) === String(EMP.legal) ? ' selected' : ''}>${e(l.name)}</option>`).join('')}</select>` : ''}</div>`;
    const nCols = full ? 5 : 4, cnt = new Map(); d.items.forEach(x => (x.path || []).forEach(p => cnt.set(p.id, (cnt.get(p.id) || 0) + 1)));
    let prev = [];
    const rows = d.items.map((x, i) => { const P = x.path || [], anc = P.map(p => p.id); let h = '', k = 0; while (k < prev.length && k < P.length && prev[k] === P[k].id) k++;
      for (let j = k; j < P.length; j++) h += `<tr class="hr-grp hr-grp-${j ? 'u' : 'l'}" data-grp="${P[j].id}" data-anc="${anc.slice(0, j).join(',')}"><td colspan="${nCols}" style="padding-left:${14 + j * 20}px"><button type="button" class="hr-tg" aria-expanded="true"><i class="fa-solid fa-chevron-down hr-ch"></i><i class="fa-solid ${j ? 'fa-sitemap' : 'fa-building'}"></i> ${e(P[j].name)}<span class="hr-n">${cnt.get(P[j].id)}</span></button></td></tr>`;
      prev = anc; return h + `<tr data-emp="${x.user_id}" data-anc="${anc.join(',')}" tabindex="0"><td class="hr-stt" data-label="STT">${i + 1}</td><td data-label="Nhân viên"><b>${e(x.name)}</b><small class="hts-sub">${e(x.username)}${x.position ? ' · ' + e(x.position) : ''}</small></td><td data-label="Mã">${e(x.emp_code) || '<span class="mut">—</span>'}</td>
      <td data-label="Trạng thái">${st(x.status)}</td>${full ? `<td data-label="Hợp đồng">${x.contract ? e(x.contract.kind) + (x.contract.end_day ? `<small class="hts-sub">đến ${vn(x.contract.end_day)}</small>` : '') : '<span class="mut">—</span>'}</td>` : ''}</tr>`; }).join('');
    return bar + `<p class="hts-count">${num(d.total)} người</p>` + (d.items.length ? `<div class="fx-card as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th class="hr-stt">STT</th><th>Họ tên</th><th>Mã</th><th>Trạng thái</th>${full ? '<th>Hợp đồng</th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>` : empty('users', 'Không có ai khớp', 'Thử bỏ bớt điều kiện lọc.'));
  }
  function bindEmployees() {
    const q = $('empQ'); let t = 0;
    if (q) q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { EMP.q = q.value.trim(); const pos = q.selectionStart; render(true).then(() => { const n = $('empQ'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }); }, 250); });
    const s = $('empSt'); if (s) s.onchange = () => { EMP.status = s.value; render(true); };
    const l = $('empLg'); if (l) l.onchange = () => { EMP.legal = l.value; render(true); };
    const fold = () => view.querySelectorAll('tr[data-anc]').forEach(r => { const anc = r.dataset.anc ? r.dataset.anc.split(',') : []; r.classList.toggle('hr-hide', anc.some(id => EMP.coll.has(id))); if (r.dataset.grp) { const bt = r.querySelector('.hr-tg'), c = EMP.coll.has(r.dataset.grp); bt.setAttribute('aria-expanded', c ? 'false' : 'true'); bt.classList.toggle('shut', c); } });
    view.querySelectorAll('.hr-tg').forEach(bt => bt.onclick = () => { const id = bt.closest('tr').dataset.grp; EMP.coll.has(id) ? EMP.coll.delete(id) : EMP.coll.add(id); fold(); }); fold();
    view.querySelectorAll('tr[data-emp]').forEach(r => { const go = () => { location.hash = 'employee/' + r.dataset.emp; }; r.onclick = go; r.onkeydown = ev => { if (ev.key === 'Enter') go(); }; });
  }

  // ============ Hồ sơ một người ============
  async function vEmployee(id) {
    const x = await req('GET', '/api/hr/employees/' + id); CUR = x; const full = x.view === 'full', dl = (k, v) => v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : '';
    const acts = x.can_edit ? `<button type="button" class="fx-btn" data-prof><i class="fa-solid fa-pen"></i> ${x.has_profile ? 'Sửa hồ sơ' : 'Lập hồ sơ'}</button>` : '';
    let h = `<div class="hts-head"><a class="fx-btn sm" href="#${hasList() ? 'employees' : 'overview'}"><i class="fa-solid fa-chevron-left"></i> ${hasList() ? 'Nhân sự' : 'Tổng quan'}</a>${st(x.status)}${x.self ? '<span class="hr-tag">Hồ sơ của bạn</span>' : ''}</div>
      <div class="hts-title"><div class="hr-me"><span class="hr-ava">${e(initials(x.name))}</span><h2>${e(x.name)}</h2></div><div class="hts-acts" data-uid="${x.user_id}">${acts}</div></div>`;
    if (!x.has_profile) h += `<p class="hr-note"><i class="fa-solid fa-circle-info"></i> ${x.can_edit ? 'Chưa có hồ sơ nhân sự cho người này. Bấm "Lập hồ sơ" để nhập mã nhân viên, ngày vào làm, hợp đồng…' : x.self ? 'Bộ phận Nhân sự chưa lập hồ sơ cho bạn.' : 'Chưa có hồ sơ nhân sự.'}</p>`;
    h += `<section class="fx-card"><h2 class="as-h2">Thông tin chung</h2><dl class="hts-dl">${dl('Họ và tên', e(x.name))}${dl('Tài khoản', e(x.username))}${dl('Chức vụ', e(x.position))}${dl('Đơn vị', e(x.unit))}${x.legal && x.legal !== x.unit ? dl('Cơ quan / công ty', e(x.legal)) : ''}${dl('Mã nhân viên', e(x.emp_code))}${dl('Mã chấm công', e(x.att_code))}${dl('Ngày vào làm', vn(x.join_day))}${dl('Ngày nghỉ việc', vn(x.leave_day))}${full ? dl('Mã số thuế', x.tax_code ? `<span class="hr-sens">${e(x.tax_code)}</span>` : '') + dl('Số CCCD', x.id_no ? `<span class="hr-sens">${e(x.id_no)}</span>` : '') + dl('Ghi chú', e(x.note).replace(/\n/g, '<br>')) : ''}</dl>${full ? '' : '<p class="mut" style="margin:12px 0 0;font-size:13px"><i class="fa-solid fa-lock"></i> Bạn xem được thông tin cơ bản của cấp dưới. Số CCCD, mã số thuế và hợp đồng chỉ Nhân sự và chính người đó xem được.</p>'}</section>`;
    if (full && x.has_profile) {
      const con = x.contracts.length ? `<div class="as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Loại</th><th>Số</th><th>Từ ngày</th><th>Đến ngày</th><th>Ghi chú</th>${x.can_edit ? '<th></th>' : ''}</tr></thead><tbody>${x.contracts.map(c => `<tr><td data-label="Loại"><b>${e(c.kind)}</b></td><td data-label="Số">${e(c.no)}</td><td data-label="Từ ngày">${vn(c.start_day)}</td><td data-label="Đến ngày">${c.end_day ? vn(c.end_day) : '<span class="mut">không thời hạn</span>'}</td><td data-label="Ghi chú">${e(c.note)}</td>${x.can_edit ? `<td class="as-acts"><button type="button" class="fx-ibtn" data-del-c="${c.id}" aria-label="Xóa hợp đồng"><i class="fa-solid fa-trash"></i></button></td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<p class="mut">Chưa có hợp đồng nào.</p>';
      const dep = x.dependents.length ? `<div class="as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Họ tên</th><th>Quan hệ</th><th>Mã số thuế</th><th>Từ tháng</th><th>Đến tháng</th>${x.can_edit ? '<th></th>' : ''}</tr></thead><tbody>${x.dependents.map(d => `<tr><td data-label="Họ tên"><b>${e(d.name)}</b></td><td data-label="Quan hệ">${e(d.relation)}</td><td data-label="Mã số thuế"><span class="hr-sens">${e(d.tax_code)}</span></td><td data-label="Từ tháng">${fromMonth(d.from_month)}</td><td data-label="Đến tháng">${fromMonth(d.to_month) || '<span class="mut">còn hiệu lực</span>'}</td>${x.can_edit ? `<td class="as-acts"><button type="button" class="fx-ibtn" data-del-d="${d.id}" aria-label="Xóa"><i class="fa-solid fa-trash"></i></button></td>` : ''}</tr>`).join('')}</tbody></table></div>` : '<p class="mut">Chưa ghi người phụ thuộc.</p>';
      h += `<section class="fx-card"><div class="hts-title" style="margin-bottom:8px"><h2 class="as-h2" style="margin:0">Hợp đồng lao động</h2>${x.can_edit ? '<button type="button" class="fx-btn sm" data-add-c><i class="fa-solid fa-plus"></i> Thêm hợp đồng</button>' : ''}</div>${con}</section>
        <section class="fx-card"><div class="hts-title" style="margin-bottom:8px"><h2 class="as-h2" style="margin:0">Người phụ thuộc (giảm trừ gia cảnh)</h2>${x.can_edit ? '<button type="button" class="fx-btn sm" data-add-d><i class="fa-solid fa-plus"></i> Thêm người</button>' : ''}</div>${dep}</section>`;
    }
    return h;
  }
  function profForm(x) {
    const b = openDlg(x.has_profile ? 'Sửa hồ sơ nhân sự' : 'Lập hồ sơ nhân sự', `<form class="as-fg hts-form" novalidate>
      <p class="as-hint wide"><i class="fa-solid fa-user"></i> ${e(x.name)} · ${e(x.unit)}</p>
      <label class="as-f"><span class="fx-lbl">Mã nhân viên</span><input class="fx-in" name="emp_code" maxlength="30" value="${e(x.emp_code || '')}" placeholder="VD: NV001"></label>
      <label class="as-f"><span class="fx-lbl">Mã chấm công</span><input class="fx-in" name="att_code" maxlength="30" value="${e(x.att_code || '')}" placeholder="Mã trên máy chấm công (nếu có)"></label>
      <label class="as-f"><span class="fx-lbl">Trạng thái</span><select class="fx-in" name="status">${opts(M.statuses, x.status || 'Đang làm')}</select></label><span></span>
      ${dateField('join_day', x.join_day, 'Ngày vào làm')}${dateField('leave_day', x.leave_day, 'Ngày nghỉ việc')}
      <label class="as-f"><span class="fx-lbl">Mã số thuế cá nhân</span><input class="fx-in" name="tax_code" maxlength="20" inputmode="numeric" value="${e(x.tax_code || '')}"></label>
      <label class="as-f"><span class="fx-lbl">Số CCCD</span><input class="fx-in" name="id_no" maxlength="20" inputmode="numeric" value="${e(x.id_no || '')}"></label>
      <label class="as-f wide"><span class="fx-lbl">Ghi chú</span><textarea class="fx-in as-ta" name="note" rows="2" maxlength="500">${e(x.note || '')}</textarea></label>
      <div class="fx-err wide" id="profErr" role="alert"></div><div class="fx-form-acts wide"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Lưu</button></div></form>`, { wide: true });
    dateInit(b); b.querySelectorAll('[data-close]').forEach(z => { z.onclick = () => dlg.close(); });
    b.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); const f = ev.target, go = f.querySelector('.pri'), err = b.querySelector('#profErr'); err.textContent = '';
      try { const data = Object.fromEntries(new FormData(f)); readDates(f, data); go.disabled = true; await req('PUT', '/api/hr/employees/' + x.user_id, data); dlg.close(); toast('Đã lưu hồ sơ'); render(true); } catch (z) { err.textContent = z.message; go.disabled = false; }
    };
  }
  function simpleForm(title, html, onSave) {
    const b = openDlg(title, `<form class="as-fg hts-form" novalidate>${html}<div class="fx-err wide" id="sfErr" role="alert"></div><div class="fx-form-acts wide"><button type="button" class="fx-btn big" data-close>Hủy</button><button class="fx-btn big pri">Lưu</button></div></form>`);
    dateInit(b); b.querySelectorAll('[data-close]').forEach(z => { z.onclick = () => dlg.close(); });
    b.querySelector('form').onsubmit = async ev => { ev.preventDefault(); const f = ev.target, go = f.querySelector('.pri'), err = b.querySelector('#sfErr'); err.textContent = ''; try { go.disabled = true; await onSave(f); dlg.close(); render(true); } catch (z) { err.textContent = z.message; go.disabled = false; } };
  }
  const contractForm = uid => simpleForm('Thêm hợp đồng lao động', `<label class="as-f wide"><span class="fx-lbl">Loại hợp đồng *</span><select class="fx-in" name="kind">${opts(M.contractKinds, '', '— Chọn —')}</select></label>
    <label class="as-f wide"><span class="fx-lbl">Số hợp đồng</span><input class="fx-in" name="no" maxlength="60"></label>${dateField('start_day', '', 'Từ ngày')}${dateField('end_day', '', 'Đến ngày (bỏ trống nếu không thời hạn)')}
    <label class="as-f wide"><span class="fx-lbl">Ghi chú</span><input class="fx-in" name="note" maxlength="300"></label>`, async f => { const d = Object.fromEntries(new FormData(f)); readDates(f, d); await req('POST', `/api/hr/employees/${uid}/contracts`, d); toast('Đã thêm hợp đồng'); });
  const depForm = uid => simpleForm('Thêm người phụ thuộc', `<label class="as-f wide"><span class="fx-lbl">Họ và tên *</span><input class="fx-in" name="name" maxlength="120"></label>
    <label class="as-f"><span class="fx-lbl">Quan hệ</span><input class="fx-in" name="relation" maxlength="40" placeholder="VD: Con, Vợ / chồng, Cha / mẹ"></label><label class="as-f"><span class="fx-lbl">Mã số thuế</span><input class="fx-in" name="tax_code" maxlength="20"></label>
    <label class="as-f"><span class="fx-lbl">Từ tháng (mm/yyyy)</span><input class="fx-in" name="from_month" maxlength="7" placeholder="01/2026"></label><label class="as-f"><span class="fx-lbl">Đến tháng (bỏ trống nếu còn)</span><input class="fx-in" name="to_month" maxlength="7"></label>`,
    async f => { const d = Object.fromEntries(new FormData(f)); d.from_month = toMonth(d.from_month); d.to_month = toMonth(d.to_month); await req('POST', `/api/hr/employees/${uid}/dependents`, d); toast('Đã thêm người phụ thuộc'); });
  let CUR = null;
  function bindEmployee(id) {
    view.querySelectorAll('[data-prof]').forEach(b => { b.onclick = () => profForm(CUR); });
    view.querySelectorAll('[data-add-c]').forEach(b => { b.onclick = () => contractForm(id); }); view.querySelectorAll('[data-add-d]').forEach(b => { b.onclick = () => depForm(id); });
    view.querySelectorAll('[data-del-c]').forEach(b => { b.onclick = async () => { if (await ask('Xóa hợp đồng này?', { danger: true, ok: 'Xóa' })) { try { await req('DELETE', '/api/hr/contracts/' + b.dataset.delC); toast('Đã xóa'); render(true); } catch (z) { toast(z.message, 'err'); } } }; });
    view.querySelectorAll('[data-del-d]').forEach(b => { b.onclick = async () => { if (await ask('Xóa người phụ thuộc này?', { danger: true, ok: 'Xóa' })) { try { await req('DELETE', '/api/hr/dependents/' + b.dataset.delD); toast('Đã xóa'); render(true); } catch (z) { toast(z.message, 'err'); } } }; });
  }

  // ============ Ngày lễ ============
  async function vHolidays() {
    if (M.root && !HOL.legal && M.legals.length) HOL.legal = M.legals[0].id;
    const d = await req('GET', '/api/hr/holidays?' + new URLSearchParams({ year: HOL.year, legal: M.root ? HOL.legal : '' })), y0 = new Date().getFullYear();
    const bar = `<div class="hr-yr"><select class="fx-in" id="holYr" aria-label="Năm" style="width:auto">${[y0 - 1, y0, y0 + 1, y0 + 2].map(y => `<option${y === HOL.year ? ' selected' : ''}>${y}</option>`).join('')}</select>
      ${M.root ? `<select class="fx-in" id="holLg" aria-label="Đơn vị" style="width:auto;max-width:320px">${M.legals.map(l => `<option value="${l.id}"${l.id === HOL.legal ? ' selected' : ''}>${e(l.name)}</option>`).join('')}</select>` : ''}
      ${M.isHr ? '<button type="button" class="fx-btn pri" data-hol-new><i class="fa-solid fa-plus"></i> Thêm ngày lễ</button><button type="button" class="fx-btn" data-hol-seed><i class="fa-solid fa-wand-magic-sparkles"></i> Nạp ngày lễ cố định</button>' : ''}</div>`;
    const note = M.isHr ? `<p class="hr-note"><i class="fa-solid fa-circle-info"></i> "Nạp ngày lễ cố định" thêm 4 ngày theo dương lịch: 01/01, 30/04, 01/05, 02/09. <b>Tết Âm lịch, Giỗ Tổ Hùng Vương và ngày nghỉ liền kề Quốc khánh thay đổi theo năm</b> — hãy nhập thêm theo thông báo của nhà nước.</p>` : '';
    const rows = d.items.map(h => `<tr><td data-label="Ngày"><b>${vn(h.day)}</b></td><td data-label="Thứ">${dow(h.day)}</td><td data-label="Tên ngày lễ">${e(h.name)}</td>${M.isHr ? `<td class="as-acts"><button type="button" class="fx-ibtn" data-hol-del="${h.id}" aria-label="Xóa"><i class="fa-solid fa-trash"></i></button></td>` : ''}</tr>`).join('');
    return bar + note + (d.items.length ? `<div class="fx-card as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Ngày</th><th>Thứ</th><th>Tên ngày lễ</th>${M.isHr ? '<th></th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>` : empty('calendar-day', `Chưa có ngày lễ nào năm ${HOL.year}`, M.isHr ? 'Bấm "Nạp ngày lễ cố định" hoặc "Thêm ngày lễ".' : 'Bộ phận Nhân sự sẽ nhập ngày lễ.'));
  }
  function bindHolidays() {
    const yr = $('holYr'); if (yr) yr.onchange = () => { HOL.year = +yr.value; render(true); }; const lg = $('holLg'); if (lg) lg.onchange = () => { HOL.legal = +lg.value; render(true); };
    view.querySelectorAll('[data-hol-seed]').forEach(b => { b.onclick = async () => { try { const r = await req('POST', '/api/hr/holidays/seed', { year: HOL.year, legal: HOL.legal }); toast(r.added ? `Đã thêm ${r.added} ngày lễ` : 'Các ngày lễ cố định đã có đủ'); render(true); } catch (z) { toast(z.message, 'err'); } }; });
    view.querySelectorAll('[data-hol-new]').forEach(b => { b.onclick = () => simpleForm('Thêm ngày lễ', `${dateField('day', `${HOL.year}-01-01`, 'Ngày')}<label class="as-f"><span class="fx-lbl">Tên ngày lễ *</span><input class="fx-in" name="name" maxlength="100" placeholder="VD: Tết Âm lịch (mùng 1)"></label>`, async f => { const d = Object.fromEntries(new FormData(f)); readDates(f, d); d.legal = HOL.legal; await req('POST', '/api/hr/holidays', d); toast('Đã lưu ngày lễ'); }); });
    view.querySelectorAll('[data-hol-del]').forEach(b => { b.onclick = async () => { if (await ask('Xóa ngày lễ này?', { danger: true, ok: 'Xóa' })) { try { await req('DELETE', '/api/hr/holidays/' + b.dataset.holDel); toast('Đã xóa'); render(true); } catch (z) { toast(z.message, 'err'); } } }; });
  }

  // ============ Phân quyền ============
  let ROLEDATA = null;
  async function vRoles() {
    ROLEDATA = await req('GET', '/api/hr/roles');
    return `<p class="hr-note"><i class="fa-solid fa-shield-halved"></i> Mỗi vai trò gắn với <b>đơn vị (cơ quan / công ty) của người được giao</b>. Người giữ vai trò <b>Nhân sự</b> lập hồ sơ nhân viên; <b>Kế toán lương</b> và <b>Duyệt lương</b> dùng ở phần Tiền lương (sắp có).</p>`
      + ROLEDATA.roles.map(r => `<section class="fx-card hr-role" data-role="${r.key}"><div><h3>${e(r.label)}</h3><p>${e(r.desc)}</p></div>
      <div class="hr-chips">${r.holders.map(h => `<span class="hr-ch">${e(h.name)}${M.root && h.legal ? ` · ${e(h.legal)}` : ''}<button type="button" data-rm="${h.user_id}" aria-label="Bỏ vai trò"><i class="fa-solid fa-xmark"></i></button></span>`).join('') || '<span class="mut">Chưa có ai.</span>'}</div>
      <div class="hr-add">${pickBox('pk-' + r.key, [], 'Gõ tên người để thêm…')}<button type="button" class="fx-btn pri" data-add="${r.key}"><i class="fa-solid fa-plus"></i> Thêm</button></div></section>`).join('');
  }
  function bindRoles() {
    view.querySelectorAll('[data-role]').forEach(sec => {
      const key = sec.dataset.role, pk = pickInit(sec.querySelector('.fx-combo'), () => ROLEDATA.candidates);
      sec.querySelector('[data-add]').onclick = async () => { const id = pk.value(); if (!id) return toast('Hãy chọn một người trong danh sách gợi ý.', 'err'); try { await req('PUT', '/api/hr/roles', { user_id: id, role: key, on: true }); toast('Đã giao vai trò'); render(true); } catch (z) { toast(z.message, 'err'); } };
      sec.querySelectorAll('[data-rm]').forEach(b => { b.onclick = async () => { if (await ask('Bỏ vai trò này của người đó?', { danger: true, ok: 'Bỏ' })) { try { await req('PUT', '/api/hr/roles', { user_id: +b.dataset.rm, role: key, on: false }); toast('Đã bỏ vai trò'); render(true); } catch (z) { toast(z.message, 'err'); } } }; });
    });
  }

  // ============ Nhật ký xem (root) ============
  async function vLog() {
    const d = await req('GET', '/api/hr/access-log?limit=200');
    return `<p class="hr-note"><i class="fa-solid fa-eye"></i> Mỗi lần người có quyền mở hồ sơ <b>đầy đủ</b> của người khác đều được ghi lại ở đây. Chỉ quản trị hệ thống xem được.</p>` + (d.items.length ? `<div class="fx-card as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Lúc</th><th>Người xem</th><th>Xem của</th><th>Nội dung</th></tr></thead><tbody>${d.items.map(x => `<tr><td data-label="Lúc">${when(x.at)}</td><td data-label="Người xem">${e(x.viewer)}</td><td data-label="Xem của">${e(x.target)}</td><td data-label="Nội dung">${e(x.what)}</td></tr>`).join('')}</tbody></table></div>` : empty('eye-slash', 'Chưa có lượt xem nào', 'Chỉ ghi khi Nhân sự / Kế toán / quản trị mở hồ sơ của người khác.'));
  }

  // ============ Điều hướng ============
  let busy = 0;
  async function renderAccount() {
    if (SettingsEmbed.mounted() && view.dataset.v === 'account') return;
    $('fxTitle').textContent = SettingsEmbed.title(); document.title = SettingsEmbed.title() + ' · Quản lý nhân sự';
    document.querySelectorAll('#fxNav a, #fxBnav a, #htsMore a').forEach(a => a.classList.remove('on')); const mb = $('htsMoreB'); if (mb) mb.classList.remove('on'); $('fxNav').classList.remove('ind');
    const my = ++busy; view.innerHTML = '<div class="fx-loading"><i class="fa-solid fa-spinner fa-spin"></i> Đang tải…</div>'; view.dataset.v = 'account';
    try { await SettingsEmbed.mount(view, () => my === busy); if (my === busy) { view.classList.remove('fx-enter'); if (!UI.REDUCE) { void view.offsetWidth; view.classList.add('fx-enter'); } view.scrollTop = 0; } }
    catch (x) { if (my === busy) view.innerHTML = guardErr(x); }
  }
  async function render(keep) {
    const [v0, sub] = (location.hash.slice(1) || 'overview').split('/'); let v = TITLES[v0] ? v0 : 'overview';
    if (window.SettingsEmbed) { if (SettingsEmbed.isRoute(v0)) return renderAccount(); SettingsEmbed.dispose(); }
    if (v === 'employees' && !hasList()) v = 'overview'; if (v === 'roles' && !M.canGrant) v = 'overview'; if (v === 'log' && !M.root) v = 'overview';
    if (v === 'employee' && !+sub) v = 'overview';
    const tab = v === 'employee' ? (+sub === M.myId ? 'employee/' + M.myId : hasList() ? 'employees' : 'employee/' + M.myId) : v;
    $('fxTitle').textContent = TITLES[v]; document.title = TITLES[v] + ' · Quản lý nhân sự';
    document.querySelectorAll('#fxNav a, #fxBnav a, #htsMore a').forEach(a => a.classList.toggle('on', a.dataset.v === tab)); const mb = $('htsMoreB'); if (mb) mb.classList.toggle('on', !!$('htsMore').querySelector('a.on')); moveInd();
    const my = ++busy, y = view.scrollTop, key = v + (sub || '');
    if (!keep && view.dataset.v !== key) view.innerHTML = '<div class="fx-loading"><i class="fa-solid fa-spinner fa-spin"></i> Đang tải…</div>';
    try {
      let html;
      if (v === 'employee') html = await vEmployee(+sub); else html = await ({ overview: vOverview, employees: vEmployees, holidays: vHolidays, roles: vRoles, log: vLog }[v] || vOverview)();
      if (my !== busy) return; view.innerHTML = html; view.dataset.v = key; enhance(view); dateInit(view);
      view.classList.remove('fx-enter'); if (!UI.REDUCE && !keep) { void view.offsetWidth; view.classList.add('fx-enter'); } view.scrollTop = keep ? y : 0;
      if (v === 'employees') bindEmployees(); if (v === 'employee') bindEmployee(+sub); if (v === 'holidays') bindHolidays(); if (v === 'roles') bindRoles();
    } catch (x) { if (my === busy) view.innerHTML = guardErr(x); }
  }
  function moveInd() {
    const nav = $('fxNav'), a = nav.querySelector('a.on'); if (!a || !a.offsetHeight) return;
    nav.style.setProperty('--ind-t', a.offsetTop + 'px'); nav.style.setProperty('--ind-h', a.offsetHeight + 'px'); nav.classList.add('ind');
    if (!nav.classList.contains('ready')) requestAnimationFrame(() => requestAnimationFrame(() => nav.classList.add('ready')));
  }
  addEventListener('resize', moveInd); addEventListener('hashchange', () => render());

  (async () => {
    try { ME = (await req('GET', '/api/auth/me')).user; M = await req('GET', '/api/hr/meta'); } catch (x) { view.innerHTML = guardErr(x); return; }
    buildNav(); header(); render();
  })();
})();
