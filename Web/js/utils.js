// js/utils.js
const Utils = {
  /** Khung chờ (Lần 127): n dòng kiểu danh sách trò chuyện / thông báo (vòng tròn + 2 dòng xám lấp lánh), dùng cho vùng sẽ được ghi đè khi dữ liệu về */
  skChats(n = 5) {
    const w = [['48%', '72%'], ['38%', '64%'], ['56%', '80%'], ['44%', '58%'], ['52%', '70%'], ['34%', '76%']];
    return Array.from({ length: n }, (_, i) => `<div class="sk-chat" data-sk><span class="sk-circle"></span><div><div class="sk-ln" style="width:${w[i % 6][0]}"></div><div class="sk-ln s" style="width:${w[i % 6][1]}"></div></div></div>`).join('');
  },
  /** Khung chờ (Lần 127): điền các hàng xám vào mọi thân bảng còn trống trong vùng root (cột = số ô ở hàng tiêu đề); dữ liệu về, trang ghi đè innerHTML là hết */
  skTables(root = document, n = 5) {
    const w = [['34%', '78%'], ['46%', '66%'], ['28%', '84%'], ['40%', '72%'], ['52%', '60%']];
    root.querySelectorAll('.table-wrap tbody:empty').forEach(tb => {
      const t = tb.closest('table'), c = (t.querySelector('thead tr') || { children: [1] }).children.length;
      tb.innerHTML = Array.from({ length: n }, (_, i) => `<tr class="sk-row" data-sk><td colspan="${c}"><div class="sk-ln" style="width:${w[i % 5][0]}"></div><div class="sk-ln s" style="width:${w[i % 5][1]}"></div></td></tr>`).join('');
    });
    setTimeout(() => root.querySelectorAll('tr[data-sk]').forEach(x => x.remove()), 20000);   // tải treo / lỗi: gỡ khung chờ, khỏi xám mãi
  },
  esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  },

  /** Khổ điện thoại (cùng mốc 860px với layout.css) */
  isMobile() { return matchMedia('(max-width: 860px)').matches; },

  formatDate(d) {
    if (!d) return '';
    return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
  },

  /** Hỗ trợ dd/mm/yyyy (locale Việt Nam) và yyyy-mm-dd */
  parseDate(s) {
    if (!s) return null;
    s = String(s).trim();
    let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    const d = new Date(s);
    return isNaN(d) ? null : d;
  },

  /** Date hoặc chuỗi → 'YYYY-MM-DD' (dùng cho input type=date và lưu SQL) */
  iso(d) {
    if (!d) return '';
    if (typeof d === 'string') return d.slice(0, 10);
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  },

  daysLeft(deadline) {
    if (!deadline) return null;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const dl = new Date(deadline); dl.setHours(0, 0, 0, 0);
    return Math.round((dl - today) / 86400000);
  },

  /** Trạng thái nhiệm vụ — server có bản giống hệt (taskStatus, Server/server.js) để lọc trang Nhiệm vụ: sửa một bên thì sửa cả hai */
  calcStatus(t) {
    if (t.source === 'web') { if (t.done) return 'Hoàn thành'; if (t.review === 'pending') return 'Chờ xác nhận'; }   // nhiệm vụ web: chỉ cấp trên xác nhận mới hoàn thành (giống taskStatus ở server)
    else if (t.done || t.progress >= 1) return 'Hoàn thành';
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (t.start && t.start > today) return 'Lên lịch';
    if (!t.deadline) return 'Thường xuyên';
    const dl = new Date(t.deadline); dl.setHours(t.dlHour, 0, 0, 0);
    return dl >= new Date() ? 'Mở' : 'Trễ';
  },

  /** "Ngày còn lại": Quá hạn / Trễ 2h / Còn 3h / 5 ngày */
  remaining(t) {
    if (t.status === 'Hoàn thành' || t.status === 'Chờ xác nhận' || !t.deadline) return '';
    const now = new Date(), today = new Date(); today.setHours(0, 0, 0, 0);
    const dl = new Date(t.deadline); dl.setHours(0, 0, 0, 0);
    if (dl < today) return 'Quá hạn';
    if (dl.getTime() === today.getTime()) return t.dlHour <= now.getHours() ? `Trễ ${now.getHours() - t.dlHour}h` : `Còn ${t.dlHour - now.getHours()}h`;
    return Math.round((dl - today) / 86400000) + ' ngày';
  },

  /** Cột "Số ngày thực hiện": từ ngày bắt đầu đến ngày kết thúc (hoặc đến hôm nay nếu chưa có) */
  workDays(t) {
    if (!t.start) return '';
    const a = new Date(t.start); a.setHours(0, 0, 0, 0);
    const b = t.deadline ? new Date(t.deadline) : new Date(); b.setHours(0, 0, 0, 0);
    return Math.round((b - a) / 86400000) + 1;
  },

  PRIORITY_NUM: { 'Rất cao': 4, 'Cao': 3, 'Thường': 2, 'Thấp': 1 },

  /** Chuẩn hóa họ tên để so khớp (giống server) */
  nameKey: s => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase(),

  /** Ô dropdown sửa trực tiếp. Đã chọn: mỗi giá trị 1 màu riêng (CONFIG.TONES); chưa chọn: viền cam */
  select(field, cur, list, disabled = false) {
    const opts = list.slice(); if (cur && !opts.includes(cur)) opts.push(cur);
    return `<select class="cell-select ${cur ? 'tone' : 'unset'}"${cur ? Utils.tone(field, cur) : ''} data-field="${field}" aria-label="${field}"${disabled ? ' disabled title="Chỉ người chủ trì sửa được"' : ''}><option value=""></option>` +
      opts.map(o => `<option${o === cur ? ' selected' : ''}>${Utils.esc(o)}</option>`).join('') + '</select>';
  },

  /** Thuộc tính style màu cho giá trị của 1 danh mục (giá trị lạ → xám) */
  tone(field, value) {
    const t = (CONFIG.TONES[field] || {})[value];
    return typeof t === 'number' ? ` style="--h:${Math.round(t)}"` : ' style="--h:0;--s:0%"';
  },

  /** Bỏ dấu + hạ chữ thường: so khớp gợi ý không phân biệt hoa/thường, có dấu hay không */
  fold: s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().trim(),

  /** Gợi ý khi gõ: hiện các mục BẮT ĐẦU bằng chữ đã gõ (không phân biệt hoa/thường). Vẫn cho gõ tự do. */
  suggest(input, getList, onChange) {
    const box = document.createElement('div'); box.className = 'suggest'; box.hidden = true; input.parentNode.appendChild(box);
    input.autocomplete = 'off';
    let items = [], on = -1;
    const draw = () => { box.innerHTML = items.map((n, i) => `<div class="opt${i === on ? ' on' : ''}" data-i="${i}">${Utils.esc(n)}</div>`).join(''); box.hidden = !items.length; };
    const pick = i => { input.value = items[i]; box.hidden = true; onChange && onChange(); };
    input.addEventListener('input', () => {
      const q = Utils.fold(input.value);
      items = q ? getList().filter(n => Utils.fold(n).startsWith(q)).slice(0, 8) : []; on = -1; draw(); onChange && onChange();
    });
    input.addEventListener('keydown', e => {
      if (box.hidden) return;
      if (e.key === 'ArrowDown') { on = Math.min(on + 1, items.length - 1); draw(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { on = Math.max(on - 1, 0); draw(); e.preventDefault(); }
      else if (e.key === 'Enter' && on >= 0) { pick(on); e.preventDefault(); }
      else if (e.key === 'Escape') { box.hidden = true; e.preventDefault(); }
    });
    box.addEventListener('mousedown', e => { const o = e.target.closest('.opt'); if (o) { e.preventDefault(); pick(+o.dataset.i); } });
    input.addEventListener('blur', () => { box.hidden = true; });
  },

  /** Số dòng mỗi trang: 20 / 50 / 100, nhớ lựa chọn lần trước (mặc định 20) */
  pageSize() { if (this.isMobile()) return 20; try { const n = +localStorage.getItem('pageSize'); return CONFIG.PAGE_SIZES.includes(n) ? n : 20; } catch { return 20; } }, // điện thoại: luôn 20 dòng, không có ô chọn (layout.css ẩn .page-size)
  setPageSize(n) { try { localStorage.setItem('pageSize', n); } catch { /* bỏ qua */ } },

  /** Cắt trang: trả về {items, page, pages} */
  paginate(arr, page, size) {
    const pages = Math.max(1, Math.ceil(arr.length / size)), p = Math.min(Math.max(1, page || 1), pages);
    return { items: arr.slice((p - 1) * size, p * size), page: p, pages };
  },

  /** Vẽ thanh phân trang « ‹ 1 2 3 … n › » vào thẻ <nav> (có nút về trang đầu / trang cuối) */
  pager(nav, page, pages, go) {
    if (pages <= 1) { nav.innerHTML = ''; return; }
    const set = pages <= 7 ? Array.from({ length: pages }, (_, i) => i + 1)
      : [...new Set([1, 2, page - 1, page, page + 1, pages - 1, pages])].filter(n => n >= 1 && n <= pages).sort((a, b) => a - b);
    const btn = (p, label, aria, off) => `<button data-p="${p}" aria-label="${aria}"${off ? ' disabled' : ''}>${label}</button>`;
    let html = btn(1, '«', 'Trang đầu', page === 1) + btn(page - 1, '‹', 'Trang trước', page === 1), prev = 0;
    for (const n of set) {
      if (n - prev > 1) html += '<span class="dots">…</span>';
      html += `<button data-p="${n}"${n === page ? ' class="active" aria-current="page"' : ''}>${n}</button>`; prev = n;
    }
    nav.innerHTML = html + btn(page + 1, '›', 'Trang sau', page === pages) + btn(pages, '»', 'Trang cuối', page === pages);
    nav.onclick = e => { const b = e.target.closest('button[data-p]'); if (b && !b.disabled) go(+b.dataset.p); };
  },

  count: (arr, fn) => arr.filter(fn).length,

  groupBy(arr, fn) {
    return arr.reduce((a, x) => { const k = fn(x) || 'Khác'; a[k] = (a[k] || 0) + 1; return a; }, {});
  },

  kpiCard(label, value, cls = '') {
    return `<div class="kpi-card ${cls}"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div></div>`;
  },

  /** Thông báo ngắn (xanh) ở giữa phía dưới, tự tắt sau vài giây */
  /** Thông báo nổi ở dưới màn hình. kind = 'err': nền đỏ (lỗi) */
  /** Màn hình trống có hướng dẫn (Lần 115): biểu tượng + tiêu đề + lời giải thích + nút hành động.
   *  o = { icon: 'inbox', title, text, compact, actions: [{ label, click: '#idNút' | clear: true, ghost: true }] }
   *  click: bấm giúp nút đã có trên trang (không hiện nếu nút đó không có / đang ẩn → người không có quyền không thấy nút thừa); clear: xóa các ô tìm / lọc của trang. */
  empty(o) {
    const e = Utils.esc, acts = (o.actions || []).filter(a => !a.click || (() => { const b = document.querySelector(a.click); return b && !b.hidden && b.offsetParent !== null; })());
    return `<div class="es${o.compact ? ' compact' : ''}"><span class="es-ic"><i class="fa-solid fa-${e(o.icon || 'inbox')}" aria-hidden="true"></i></span><b class="es-t">${e(o.title)}</b>${o.text ? `<p>${e(o.text)}</p>` : ''}${acts.length ? `<div class="es-acts">${acts.map(a => `<button type="button" class="btn${a.ghost ? ' ghost' : ''}" ${a.click ? `data-es-click="${e(a.click)}"` : 'data-es-clear'}>${e(a.label)}</button>`).join('')}</div>` : ''}</div>`;
  },
  toast(msg, kind) {
    const t = document.createElement('div'); t.className = 'toast' + (kind ? ' ' + kind : ''); t.textContent = msg; document.body.appendChild(t);
    setTimeout(() => t.remove(), kind === 'err' ? 7000 : 4500);
  },
  /** Nút đang chạy việc lâu (làm mới, đồng bộ, gửi…): khóa nút, biểu tượng xoay; text = đổi chữ trên nút trong lúc chạy.
   *  Trả hàm trả nút về như cũ (gọi khi xong, kể cả lỗi) */
  busy(btn, text) {
    if (!btn) return () => {};
    const html = btn.innerHTML;
    btn.disabled = true; btn.classList.add('is-busy');
    if (text) btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${text}`;
    else { const i = btn.querySelector('i'); if (i) i.classList.add('fa-spin'); }
    return () => { btn.disabled = false; btn.classList.remove('is-busy'); btn.innerHTML = html; };
  },

  showError(msg) {
    const b = document.getElementById('errBanner');
    b.textContent = msg; b.hidden = !msg;
  }
};

/** Quyền theo vị trí trong cây (Lần 266, bước 2): root | admin | lead | staff. Mã cũ (unit_lead / dept_lead / sub_lead / prov_lead / specialist) vẫn hiểu được trong giai đoạn chuyển.
 *  Lãnh đạo đứng đầu tổ chức = lãnh đạo không thuộc phòng, không có nhánh; lãnh đạo cấp 1 = có nhánh (branchId), không thuộc phòng; lãnh đạo phòng = thuộc một phòng. KHÔNG so mã quyền trực tiếp — dùng Role.* */
const Role = {
  dep: u => (u && (u.departmentId ?? u.department_id)) ?? null, bra: u => (u && (u.branchId ?? u.branch_id)) ?? null,
  isProv(u) { return !!u && (u.role === 'prov_lead' || (u.role === 'lead' && this.dep(u) == null && this.bra(u) != null)); },
  isUnit(u) { return !!u && (u.role === 'unit_lead' || (u.role === 'lead' && this.dep(u) == null && this.bra(u) == null)); },
  isDeptLead(u) { return !!u && (u.role === 'dept_lead' || u.role === 'sub_lead' || (u.role === 'lead' && this.dep(u) != null)); },
  isLead(u) { return this.isUnit(u) || this.isDeptLead(u); },
  isStaff(u) { return !!u && (u.role === 'specialist' || u.role === 'staff'); },
  /** mã quyền chuẩn (root | admin | lead | staff) của một mã bất kỳ */
  norm(r) { return { unit_lead: 'lead', dept_lead: 'lead', sub_lead: 'lead', prov_lead: 'lead', specialist: 'staff' }[r] || r; },
  /** mã cũ tương đương: dùng cho CSS [data-role], bảng nhãn ROLE_NAMES, màu huy hiệu */
  legacy(u) { if (!u) return ''; if (u.role === 'lead') return this.isProv(u) ? 'prov_lead' : this.isUnit(u) ? 'unit_lead' : 'dept_lead'; return u.role === 'staff' ? 'specialist' : u.role; },
  label(u) { return typeof ROLE_NAMES !== 'undefined' ? ROLE_NAMES[this.legacy(u)] || u.role : u.role; }
};

/** Thuật ngữ theo LOẠI TỔ CHỨC (Lần 256): phần mềm phục vụ cả cơ quan nhà nước ('nn': Sở…) lẫn doanh nghiệp ('dn': Công ty…). Chỉ đổi cách gọi, không đổi quyền.
 *  Terms.me() = theo tổ chức của người đang đăng nhập; Terms.of(loại); Terms.forOrg(id sở) tra theo cây tổ chức đã tải (window.__orgTypes). */
const Terms = {
  T: { nn: { org: 'Sở', orgLc: 'sở', lead: 'Lãnh đạo Sở', leadGroup: 'Lãnh đạo cấp sở', staff: 'Chuyên viên', top: 'Cấp Sở', topLc: 'cấp sở', admin: 'Quản trị viên cấp sở' },
       dn: { org: 'Công ty', orgLc: 'công ty', lead: 'Ban Giám đốc', leadGroup: 'Ban Giám đốc', staff: 'Nhân viên', top: 'Cấp công ty', topLc: 'cấp công ty', admin: 'Quản trị viên công ty' } },
  of(t) { return this.T[t === 'dn' ? 'dn' : 'nn']; },
  me() { return this.of((window.__user || (window.Account && Account.user) || {}).orgType); },
  forOrg(id) { return this.of(id != null && window.__orgTypes ? window.__orgTypes[id] : null); },
  /** Doanh nghiệp: đổi cách gọi của cơ quan nhà nước trong MỌI chữ hiển thị (kể cả câu lỗi do máy chủ trả về). Cơ quan nhà nước: giữ nguyên. Không đụng "cơ sở", "sở hữu"… */
  RULES: (() => {
    const W = (s, f = 'u') => new RegExp('(?<![\\p{L}])' + s + '(?![\\p{L}])', 'g' + f), SO = '(?<![\\p{L}])(?<![Cc]ơ\\s)sở(?![\\p{L}])(?!\\s+(?:hữu|dĩ|trường|thích|tại|cứ|làm|thú))';
    return [[W('Lãnh đạo cấp sở'), 'Ban Giám đốc'], [W('lãnh đạo cấp sở'), 'Ban Giám đốc'], [W('Lãnh đạo Sở'), 'Ban Giám đốc'], [W('lãnh đạo Sở'), 'Ban Giám đốc'], [W('lãnh đạo sở'), 'Ban Giám đốc'], [W('Chuyên viên'), 'Nhân viên'], [W('chuyên viên'), 'nhân viên'], [W('Quản trị viên cấp sở'), 'Quản trị viên công ty'], [W('quản trị viên cấp sở'), 'quản trị viên công ty'],
      [W('Giám đốc, Phó Giám đốc Sở'), 'Giám đốc, Phó Giám đốc'], [W('cơ quan ngang sở'), 'tổ chức cùng cấp'], [W('Cấp Sở'), 'Cấp công ty'], [W('cấp [Ss]ở'), 'cấp công ty'],
      [new RegExp(SO.replace('sở', 'Sở'), 'gu'), 'Công ty'], [new RegExp(SO, 'gu'), 'công ty'], [W('SỞ'), 'CÔNG TY']];
  })(),
  text(s) { if (typeof s !== 'string' || !s || this.me() !== this.T.dn) return s; for (const [re, to] of this.RULES) s = s.replace(re, to); return s; },
  /** Đổi chữ trong cây DOM (chữ, title, placeholder, aria-label) — chỉ chạy với tổ chức doanh nghiệp; không đụng ô nhập / script / style */
  dom(root) {
    if (this.me() !== this.T.dn || !root) return;
    const SKIP = /^(SCRIPT|STYLE|TEXTAREA|INPUT|CODE)$/, ATTR = ['title', 'placeholder', 'aria-label'];
    const el = n => { if (n.nodeType !== 1 || SKIP.test(n.tagName) || n.closest('[data-nolocal]')) return; for (const a of ATTR) { const v = n.getAttribute(a); if (v) { const t = this.text(v); if (t !== v) n.setAttribute(a, t); } } };
    if (root.nodeType === 3) { if (root.parentElement && !SKIP.test(root.parentElement.tagName) && !root.parentElement.closest('[data-nolocal]')) { const t = this.text(root.nodeValue); if (t !== root.nodeValue) root.nodeValue = t; } return; }
    if (root.nodeType !== 1) return; el(root);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) { if (n.nodeType === 3) this.dom(n); else el(n); }
  },
  /** Bật cho tài khoản thuộc doanh nghiệp: đổi chữ hiện có + theo dõi chữ mới vẽ ra (idempotent) */
  start() {
    if (this.me() !== this.T.dn || this._ob) return;
    this.dom(document.body);
    this._ob = new MutationObserver(ms => { for (const m of ms) { if (m.type === 'characterData') this.dom(m.target); else m.addedNodes.forEach(n => this.dom(n)); } });
    this._ob.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
};

/** Hộp thoại giữa màn hình thay cho confirm / alert / prompt của trình duyệt. Trả về Promise:
 *  Dlg.confirm(msg) → true / false, Dlg.alert(msg) → khi đóng, Dlg.prompt(msg) → chuỗi đã nhập hoặc null nếu hủy.
 *  opts: { title, ok, cancel, danger, placeholder, value }. Câu hỏi xóa / thu hồi / vô hiệu hóa... tự dùng nút đỏ */
const Dlg = {
  open(kind, msg, o = {}) {
    return new Promise(resolve => {
      const e = Utils.esc, d = document.createElement('dialog'); msg = Terms.text(msg); if (o.title) o = { ...o, title: Terms.text(o.title) };
      const danger = o.danger ?? (kind === 'confirm' && /^\s*(xóa|thu hồi|vô hiệu|rời|mời .* ra|đăng xuất|cấp lại)/i.test(msg));
      const title = o.title || (kind === 'alert' ? 'Thông báo' : kind === 'prompt' ? 'Nhập thông tin' : 'Xác nhận');
      const icon = kind === 'alert' ? 'fa-circle-info' : danger ? 'fa-triangle-exclamation' : kind === 'prompt' ? 'fa-pen' : 'fa-circle-question';
      d.className = 'ui-dlg' + (danger ? ' danger' : '');
      d.innerHTML = `<form method="dialog"><div class="ui-dlg-body"><span class="ui-dlg-ic"><i class="fa-solid ${icon}"></i></span>
        <div class="ui-dlg-main"><h3>${e(title)}</h3><p>${e(msg)}</p>
        ${kind === 'prompt' ? `<textarea rows="2" maxlength="500" placeholder="${e(o.placeholder || '')}">${e(o.value || '')}</textarea>` : ''}</div></div>
        <div class="ui-dlg-acts">${kind === 'alert' ? '' : `<button type="button" class="btn ghost" data-no>${e(o.cancel || 'Hủy')}</button>`}
        <button class="btn${danger ? ' danger' : ''}" data-yes>${e(o.ok || (kind === 'alert' ? 'Đóng' : 'Đồng ý'))}</button></div></form>`;
      document.body.append(d);
      let result = kind === 'confirm' ? false : kind === 'prompt' ? null : undefined;
      const ta = d.querySelector('textarea');
      d.querySelector('[data-no]')?.addEventListener('click', () => d.close());
      d.querySelector('form').addEventListener('submit', () => { result = kind === 'confirm' ? true : kind === 'prompt' ? ta.value.trim() : undefined; });
      if (ta) ta.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); d.querySelector('form').requestSubmit(); } });
      d.addEventListener('close', () => { d.remove(); resolve(result); });
      d.showModal();
      (ta || d.querySelector('[data-yes]')).focus();
    });
  },
  confirm(msg, o) { return this.open('confirm', msg, o); },
  alert(msg, o) { return this.open('alert', msg, o); },
  prompt(msg, o) { return this.open('prompt', msg, o); }
};

/** Ô chọn file đính kèm trong form tạo mới (phiếu đề nghị, cuộc họp): file chờ gửi, kiểm tra loại / dung lượng ngay khi chọn.
 *  upload(id, file) gọi sau khi đối tượng đã có id. Trả về { save(id) → [lỗi] } */
Utils.filePicker = (box, upload) => {
  const files = [], tt = TaskTracker, e = Utils.esc, EXT = ['doc', 'docx', 'xls', 'xlsx', 'pdf', 'zip', 'jpg', 'jpeg', 'png', 'gif', 'webp'];
  if (!box) return { save: async () => [] };
  const draw = () => {
    box.innerHTML = files.map((x, i) => `<span class="att-file new"><i class="fa-solid ${tt.fileIcon(x.name)}"></i>${e(x.name)} <small>${tt.fileSize(x.size)} · chờ gửi</small><button type="button" data-unadd="${i}" aria-label="Bỏ file">&times;</button></span>`).join('')
      + `<label class="btn ghost small att-add"><i class="fa-solid fa-paperclip"></i> Đính kèm file<input type="file" multiple hidden accept="${EXT.map(x => '.' + x).join(',')}"></label>`;
  };
  box.addEventListener('click', ev => { const b = ev.target.closest('[data-unadd]'); if (b) { files.splice(+b.dataset.unadd, 1); draw(); } });
  box.addEventListener('change', ev => {
    const errs = [];
    for (const file of ev.target.files) {
      if (!EXT.includes(file.name.split('.').pop().toLowerCase())) errs.push(`${file.name}: chỉ nhận Word, Excel, PDF, zip và ảnh (không nhận PowerPoint)`);
      else if (file.size > 20 * 1048576) errs.push(`${file.name}: lớn hơn 20 MB`);
      else if (!file.size) errs.push(`${file.name}: file rỗng`);
      else if (files.length >= 10) errs.push(`${file.name}: tối đa 10 file`);
      else files.push(file);
    }
    draw(); if (errs.length) Dlg.alert('Không đính kèm được:\n' + errs.join('\n'));
  });
  draw();
  return { save: async id => { const bad = []; for (const file of files) { try { await upload(id, file); } catch (err) { bad.push(`${file.name}: ${err.message}`); } } return bad; } };
};

/** Các <option> phòng / đơn vị theo cây tổ chức. list = [{ id, name, depth }] theo thứ tự cây (GET /api/admin/departments, /api/packages/meta);
 *  phòng của đơn vị trực thuộc (depth 1) thụt vào dưới đơn vị. sel = id đang chọn */
Utils.deptOptions = (list, sel) => (list || []).map(d => `<option value="${d.id}"${d.id === sel ? ' selected' : ''}>${d.depth ? '\u00a0\u00a0\u00a0\u00a0└\u00a0' : ''}${Utils.esc(d.name)}</option>`).join('');

/** Ô chọn chức vụ. list = [{ name, at_so, department_ids }] (GET /api/positions, quản trị viên thêm / bớt ở trang Quản trị → Chức vụ).
 *  data-depts: id các phòng, data-so: dùng ở cấp Sở; cả hai trống = dùng chung. cur không có trong danh sách (chức vụ đã bị xóa) → vẫn giữ làm một lựa chọn */
Utils.positionOptions = (cur, list = []) => {
  const e = Utils.esc, std = list.find(x => x.name.toLowerCase() === String(cur || '').toLowerCase());
  return `<option value="">— Chưa chọn —</option>${cur && !std ? `<option value="${e(cur)}" selected>${e(cur)} (chức vụ cũ)</option>` : ''}`
    + list.map(x => `<option data-depts="${(x.department_ids || []).join(',')}" data-so="${x.at_so ? 1 : ''}"${x === std ? ' selected' : ''}>${e(x.name)}</option>`).join('');
};
