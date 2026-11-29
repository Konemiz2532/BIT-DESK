// js/tasktracker.js
class TaskTracker {
  constructor(api) {
    this.api = api; this.all = []; this.tasks = []; this.people = new Map(); this.charts = {}; this.page = 1; this.filter = {}; this.bound = false; this.noOf = new Map();
    try { this.scope = JSON.parse(sessionStorage.getItem('taskScope')) || {}; } catch { this.scope = {}; } // phòng / cá nhân đang lọc, nhớ qua các trang
  }

  /** openId: nhiệm vụ cần lấy lại sau khi sửa (trang Nhiệm vụ: có thể không nằm trong trang đang xem) → this.opened */
  async load(openId) {
    try {
      // Lần 316: danh mục gọi SONG SONG với phần còn lại (trước: chờ danh mục xong mới gọi tiếp → thêm 1 lượt đi-về mạng, điện thoại qua 4G ~0,2 giây)
      const fieldsP = this.api.loadFields(); // danh mục nhiệm vụ được thấy (mã, tên, màu)
      const onTasks = !!document.getElementById('taskTable'), due = !onTasks && !!document.getElementById('soonTable'), dash = !onTasks && !due && !!document.getElementById('kpiGrid');
      this.paged = onTasks && !CONFIG.DEMO; // trang Nhiệm vụ: server lọc, sắp xếp, phân trang — chỉ tải trang đang xem
      const want = onTasks && !this.taskOpened && +new URLSearchParams(location.search).get('task'); // đến từ thông báo
      // Tổng quan chỉ đếm / vẽ biểu đồ → bản gọn (vài KB); Tới hạn → chỉ nhiệm vụ sắp đến hạn / quá hạn; trang Nhiệm vụ → một trang
      const [raw, people, meta] = await Promise.all([this.paged ? this.fetchPage(openId || want) : dash ? this.api.getTaskSummary() : this.api.getTaskTracker(due),
        this.api.taskPeople(), onTasks ? this.api.taskMeta().catch(() => null) : null, fieldsP]);
      this.people = new Map(people.map(p => [p.key, p]));
      if (onTasks) this.applyMeta(meta || { canCreate: false, assignees: [] });
      if (this.paged) {
        const before = JSON.stringify(this.scope);
        this.renderScope();
        if (JSON.stringify(this.scope) !== before) await this.fetchPage(openId || want); // phòng / người đang lọc không còn trong danh sách → đã bỏ lọc, tải lại
        this.bindTasks(); this.drawTasks(); this.fillFieldFilter();
      } else {
        this.all = raw.map(t => this.enrich(t));
        this.renderScope();
        this.applyScope();
      }
      if (want) { this.taskOpened = true; const t = this.paged ? this.opened : this.tasks.find(x => x.id === want) || this.all.find(x => x.id === want);
        if (t) this.openDetail(t); else Dlg.alert('Không tìm thấy nhiệm vụ này (đã bị xóa, hoặc bạn không còn quyền xem).'); }
      document.getElementById('updatedAt').textContent = Utils.formatDate(new Date());
      Utils.showError('');
    } catch (err) {
      console.error(err);
      Utils.showError('Lỗi tải Task Tracker: ' + err.message);
    }
  }

  enrich(t) { return { ...t, ownerKey: Utils.nameKey(t.owner), daysLeft: Utils.daysLeft(t.deadline), status: Utils.calcStatus(t) }; }
  /** Trang Nhiệm vụ: hỏi server trang đang xem theo phạm vi + bộ lọc hiện tại. Trả false nếu đã có yêu cầu mới hơn (gõ tìm kiếm nhanh) */
  async fetchPage(openId) {
    const seq = this.seq = (this.seq || 0) + 1, f = this.filter, s = this.scope;
    const r = await this.api.taskPage({ page: this.page, size: Utils.pageSize(), q: f.search || '', field: f.field || '', status: f.status || '', dept: s.dept || '', owner: s.owner || '', task: openId || '' });
    if (seq !== this.seq) return false;
    this.pg = r; this.page = r.page; this.tasks = this.all = r.items.map(t => this.enrich(t)); this.opened = r.open && this.enrich(r.open);
    this.noOf = r.noOf; this.multi = r.multi; this.mixed = r.mixed; this.scopeDepts = r.depts;
    return true;
  }
  async reload() {
    try { if (await this.fetchPage()) this.drawTasks(); Utils.showError(''); }
    catch (err) { Utils.showError('Lỗi tải nhiệm vụ: ' + err.message); }
  }

  // ===== Phạm vi xem: admin lọc theo phòng + cá nhân, lãnh đạo lọc theo cá nhân trong phòng (server đã giới hạn ai được xem gì) =====
  // Nhiệm vụ nhập trên web thuộc phòng lúc tạo; nhiệm vụ Google Sheet theo phòng hiện tại của người chủ trì
  deptOf(t) { if (t.departmentId) return String(t.departmentId); const p = this.people.get(t.ownerKey); return p && p.departmentId ? String(p.departmentId) : '0'; }
  // Ô lọc: trang Nhiệm vụ có sẵn trong thanh công cụ; trang Tổng quan / Tới hạn thì chèn thanh riêng. Chỉ admin + lãnh đạo thấy (CSS .lead-only)
  renderScope() {
    const host = document.querySelector('main section.page.active'); if (!host) return;
    if (!document.getElementById('scopePerson')) {
      const bar = document.createElement('div'); bar.id = 'scopeBar'; bar.className = 'toolbar scope-bar lead-only';
      bar.innerHTML = `<span class="scope-lbl"><i class="fa-solid fa-users"></i>Xem nhiệm vụ của</span>
        <select id="scopeDept" class="admin-only" aria-label="Lọc theo phòng"></select><select id="scopePerson" aria-label="Lọc theo người chủ trì"></select><span class="muted-s" id="scopeInfo"></span>`;
      host.prepend(bar);
    }
    if (!this.scopeBound) {
      this.scopeBound = true;
      ['scopeDept', 'scopePerson'].forEach(id => document.getElementById(id).addEventListener('change', ev => {
        this.scope = id === 'scopeDept' ? { dept: ev.target.value } : { ...this.scope, owner: ev.target.value };
        try { sessionStorage.setItem('taskScope', JSON.stringify(this.scope)); } catch {}
        this.renderScope(); this.page = 1; this.applyScope();
      }));
    }
    const depts = new Map(this.paged ? this.scopeDepts || [] : []); // trang Nhiệm vụ: server gửi sẵn (tính trên mọi nhiệm vụ xem được, không chỉ trang đang xem)
    if (!this.paged) {
      this.people.forEach(p => depts.set(p.departmentId ? String(p.departmentId) : '0', p.departmentName || '(Chưa thuộc phòng)'));
      this.all.forEach(t => { if (t.departmentId && !depts.has(String(t.departmentId))) depts.set(String(t.departmentId), t.departmentName); });
    }
    if (this.scope.dept && !depts.has(this.scope.dept)) this.scope = {};
    const ds = document.getElementById('scopeDept'), ps = document.getElementById('scopePerson'), e = Utils.esc;
    ds.innerHTML = '<option value="">Tất cả phòng</option>' + [...depts].map(([id, n]) => `<option value="${id}">${e(n)}</option>`).join('');
    ds.value = this.scope.dept || '';
    const list = [...this.people.values()].filter(p => !this.scope.dept || (p.departmentId ? String(p.departmentId) : '0') === this.scope.dept);
    if (this.scope.owner && !list.some(p => p.key === this.scope.owner)) delete this.scope.owner;
    ps.innerHTML = `<option value="">Tất cả người dùng (${list.length})</option>` + list.map(p => `<option value="${e(p.key)}">${e(p.name)}</option>`).join('');
    ps.value = this.scope.owner || '';
  }
  applyScope() {
    if (this.paged) return this.reload();
    const { dept, owner } = this.scope;
    this.tasks = this.all.filter(t => (!owner || t.ownerKey === owner) && (!dept || this.deptOf(t) === dept));
    this.multi = new Set(this.tasks.map(t => t.ownerKey)).size > 1; // đang xem nhiều người → hiện tên người chủ trì
    this.mixed = new Set(this.tasks.map(t => t.source)).size > 1;    // có cả nhiệm vụ Google Sheet lẫn nhập trên web → gắn nhãn nguồn
    const info = document.getElementById('scopeInfo'); if (info) info.textContent = `${this.tasks.length} nhiệm vụ`;
    // STT hiển thị: 1 = nhiệm vụ mới nhất (STT gốc lớn nhất). STT gốc chỉ dùng làm khóa sắp xếp.
    this.noOf = new Map([...this.tasks].sort((a, b) => (+b.stt || 0) - (+a.stt || 0)).map((t, i) => [t.id, i + 1]));
    this.renderAll();
  }
  ownerTag(t) { // bảng tới hạn (không có cột Chủ trì): người chủ trì + phòng (tên viết tắt, rê chuột xem tên đầy đủ)
    if (!this.multi) return '';
    const p = this.people.get(t.ownerKey), dep = p && (p.departmentShort || p.departmentName);
    return `<small class="owner-tag"><i class="fa-solid fa-user"></i> ${Utils.esc(t.owner)}${dep ? ` <span class="owner-dept" title="${Utils.esc(p.departmentName)}"><i class="fa-solid fa-building"></i> ${Utils.esc(dep)}</span>` : ''}</small>`;
  }

  /** Mục II / III của DASHBOARD: thống kê theo người chủ trì (admin, lãnh đạo).
   *  Root và lãnh đạo tổ chức (Lần 119): nhóm theo phòng, mỗi phòng một dòng tổng bấm để gập / mở; quản trị viên (phòng) và lãnh đạo phòng chỉ thấy phòng mình nên giữ danh sách phẳng. */
  renderPersonTable() {
    const groups = new Map();
    this.tasks.forEach(t => { if (!groups.has(t.ownerKey)) groups.set(t.ownerKey, []); groups.get(t.ownerKey).push(t); });
    const sum = { t: 0, o: 0, d: 0, s: 0, r: 0, so: 0, l: 0 }, e = Utils.esc, byDept = ['root', 'unit_lead'].includes(document.body.dataset.role);
    const people = [...groups].sort((a, b) => (a[1][0].owner || '').localeCompare(b[1][0].owner || '', 'vi')).map(([key, f]) => {
      const p = this.people.get(key) || {}, n = fn => Utils.count(f, fn);
      return { f, dept: p.departmentName || '', v: { t: f.length, o: n(x => x.status === 'Mở'), d: n(x => x.status === 'Hoàn thành'), s: n(x => x.status === 'Lên lịch'),
        r: n(x => x.reject), so: n(x => this.isSoon(x)), l: n(x => x.status === 'Trễ') } };
    });
    const cells = v => `<td>${v.t}</td><td>${v.o}</td><td>${v.d}</td><td>${v.s}</td><td>${v.r}</td><td>${v.so}</td><td>${v.l}</td>`;
    const add = (a, v) => Object.keys(a).forEach(k => a[k] += v[k]);
    let i = 0; const row = x => `<tr${byDept ? ` data-dept="${e(x.dept || '(Chưa có phòng)')}"` : ''}><td>${++i}</td><td><b>${e(x.f[0].owner || '(Không rõ)')}</b></td><td>${e(x.dept || '—')}</td>${cells(x.v)}</tr>`;
    const rows = [];
    if (byDept) {
      const depts = new Map(); people.forEach(x => { const k = x.dept || '(Chưa có phòng)'; if (!depts.has(k)) depts.set(k, []); depts.get(k).push(x); });
      [...depts].sort((a, b) => (a[0].startsWith('(') - b[0].startsWith('(')) || a[0].localeCompare(b[0], 'vi')).forEach(([name, list]) => {
        const gs = { t: 0, o: 0, d: 0, s: 0, r: 0, so: 0, l: 0 }; list.forEach(x => add(gs, x.v)); add(sum, gs);
        rows.push(`<tr class="pgrp-row" data-g="${e(name)}" tabindex="0" role="button" aria-expanded="true"><td colspan="3"><i class="fa-solid fa-chevron-down pgrp-ic" aria-hidden="true"></i> ${e(name)} <span class="pgrp-n">${list.length} người</span></td>${cells(gs)}</tr>`);
        list.forEach(x => rows.push(row(x)));
      });
    } else people.forEach(x => { add(sum, x.v); rows.push(row(x)); });
    rows.push(`<tr class="total-row"><td colspan="3">TỔNG CỘNG</td><td>${sum.t}</td><td>${sum.o}</td><td>${sum.d}</td>
      <td>${sum.s}</td><td>${sum.r}</td><td>${sum.so}</td><td>${sum.l}</td></tr>`);
    const tb = document.querySelector('#personTable tbody'); tb.innerHTML = rows.join('');
    if (byDept && !tb.dataset.bound) {
      tb.dataset.bound = '1';
      const flip = tr => { const open = tr.getAttribute('aria-expanded') !== 'true'; tr.setAttribute('aria-expanded', open); tr.classList.toggle('shut', !open);
        tb.querySelectorAll('tr[data-dept]').forEach(r => { if (r.dataset.dept === tr.dataset.g) r.hidden = !open; }); };
      tb.addEventListener('click', ev => { const tr = ev.target.closest('.pgrp-row'); if (tr) flip(tr); });
      tb.addEventListener('keydown', ev => { const tr = ev.target.closest('.pgrp-row'); if (tr && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); flip(tr); } });
    }
  }

  isSoon(t) { return t.status === 'Mở' && t.daysLeft >= 0 && t.daysLeft <= 3; }

  stats() {
    const t = this.tasks, n = f => Utils.count(t, f);
    return {
      total: t.length,
      frequent: n(x => x.status === 'Thường xuyên'),
      open: n(x => x.status === 'Mở'),
      ontime: n(x => x.status === 'Hoàn thành'),
      soon: n(x => this.isSoon(x)),
      reject: n(x => x.reject),
      late: n(x => x.status === 'Trễ'),
      byPriority: Object.fromEntries(CONFIG.PRIORITIES.map(p => [p, n(x => x.priority === p)])),
      byField: Utils.groupBy(t.filter(x => x.source !== 'web'), x => x.field),   // nhiệm vụ nhập trên web không có danh mục
      byStatus: Utils.groupBy(t, x => x.status)
    };
  }

  renderAll() {
    const has = id => document.getElementById(id), s = this.stats();
    if (has('kpiGrid')) { this.renderKPIs(s); this.renderCharts(s); this.renderFieldTable(); if (has('personTable')) this.renderPersonTable(); } // index.html
    if (has('taskTable')) { this.bindTasks(); this.renderTasks(); this.fillFieldFilter(); }                       // tasks.html
    if (has('soonTable')) this.renderDue();                                                       // soon.html
  }

  renderKPIs(s) {
    const k = Utils.kpiCard;
    document.getElementById('kpiGrid').innerHTML =
      k('TỔNG SỐ NHIỆM VỤ', s.total) + k('THƯỜNG XUYÊN', s.frequent, 'success') +
      k('ĐANG THỰC HIỆN', s.open, 'highlight') + k('HT TRONG HẠN', s.ontime, 'success') +
      k('SẮP ĐẾN HẠN<span class="m-hide"> (≤3 ngày)</span>', s.soon, 'warning') + k('TỪ CHỐI HỒ SƠ', s.reject, 'warning') +
      k('TRỄ HẠN', s.late, 'danger');
    const cls = { 'Rất cao': 'danger', 'Cao': 'warning', 'Thường': 'highlight', 'Thấp': '' };
    document.getElementById('priorityCards').innerHTML =
      CONFIG.PRIORITIES.map(p => k(p.toUpperCase(), s.byPriority[p], cls[p])).join('');
  }

  renderCharts(s) {
    Object.values(this.charts).forEach(c => c.destroy());
    const palette = ['#3c78d8', '#e67e22', '#27ae60', '#c0392b', '#8e44ad', '#16a085', '#f39c12', '#95a5a6'];
    const mk = (id, type, d, colors) => new Chart(document.getElementById(id), {
      type,
      data: { labels: Object.keys(d), datasets: [{ label: 'Số lượng', data: Object.values(d), backgroundColor: colors }] },
      // Lần 316: điện thoại không chạy hiệu ứng "mọc" biểu đồ (Chart.js vẽ lại cả 3 biểu đồ mỗi khung hình suốt 1 giây → máy yếu giật ngay lúc vừa mở trang)
      options: { responsive: true, maintainAspectRatio: false, animation: matchMedia('(max-width: 860px)').matches ? false : undefined,
        plugins: { legend: { display: type !== 'bar', labels: { boxWidth: 12, boxHeight: 12, padding: 8, font: { size: 11 } } } } }
    });
    // Danh mục nhiệm vụ: nhiều danh mục thì chú thích vỡ khung → chỉ vẽ 7 danh mục nhiều nhất, còn lại gộp (đủ số liệu ở bảng bên dưới)
    const top = (d, n) => {
      const e = Object.entries(d).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
      if (e.length <= n + 1) return Object.fromEntries(e);
      const rest = e.slice(n);
      return { ...Object.fromEntries(e.slice(0, n)), [`${rest.length} danh mục khác`]: rest.reduce((t, [, v]) => t + v, 0) };
    };
    this.charts = {
      p: mk('chartPriority', 'bar', s.byPriority, '#3c78d8'),
      f: mk('chartField', 'doughnut', top(s.byField, 7), palette),
      s: mk('chartStatus', 'doughnut', s.byStatus, palette)
    };
    { const cf = document.getElementById('chartField'), box = cf && cf.closest('.chart-box'); if (box) box.hidden = !Object.keys(s.byField).length; }   // chỉ có nhiệm vụ web → không có biểu đồ danh mục
  }

  /** Mục II của DASHBOARD: thống kê theo từng danh mục nhiệm vụ */
  renderFieldTable() {
    const sum = { t: 0, o: 0, d: 0, s: 0, r: 0, so: 0, l: 0 };
    // danh mục được thấy + danh mục có trong nhiệm vụ đang xem (nhiệm vụ của đồng nghiệp có thể thuộc lĩnh vực khác)
    const known = new Set(CONFIG.FIELDS.map(f => f[0]));
    const extra = [...new Set(this.tasks.map(t => t.field).filter(c => c && !known.has(c)))].sort().map(c => [c, '', '']);
    const rows = CONFIG.FIELDS.concat(extra).map(([code, name, desc], i) => {
      const f = this.tasks.filter(t => t.field === code), n = fn => Utils.count(f, fn);
      const v = { t: f.length, o: n(x => x.status === 'Mở'), d: n(x => x.status === 'Hoàn thành'),
        s: n(x => x.status === 'Lên lịch'), r: n(x => x.reject),
        so: n(x => this.isSoon(x)), l: n(x => x.status === 'Trễ') };
      Object.keys(sum).forEach(k => sum[k] += v[k]);
      return `<tr><td>${i + 1}</td><td><b>${Utils.esc(code)}</b></td><td>${Utils.esc(name)}${desc ? `<br><small class="muted">${Utils.esc(desc)}</small>` : ''}</td>
        <td>${v.t}</td><td>${v.o}</td><td>${v.d}</td><td>${v.s}</td><td>${v.r}</td><td>${v.so}</td><td>${v.l}</td></tr>`;
    });
    rows.push(`<tr class="total-row"><td colspan="2">TỔNG CỘNG</td><td></td><td>${sum.t}</td><td>${sum.o}</td><td>${sum.d}</td>
      <td>${sum.s}</td><td>${sum.r}</td><td>${sum.so}</td><td>${sum.l}</td></tr>`); // ô trống dưới Diễn giải: giữ đúng cột khi điện thoại ẩn cột này
    document.querySelector('#fieldTable tbody').innerHTML = rows.join('');
  }

  /** Bảng Task Tracker: STT lớn nhất (mới nhất) lên đầu, có phân trang.
   *  Ưu tiên, Lĩnh vực, Reject sửa trực tiếp, tự lưu; các cột còn lại cập nhật tự động. */
  renderTasks(filter, resetPage = false) {
    if (filter) this.filter = filter;
    if (resetPage) this.page = 1;
    if (this.paged) { // server lọc + phân trang; đang gõ tìm kiếm / đổi bộ lọc → đợi 300 ms rồi mới hỏi
      clearTimeout(this.typing); this.typing = setTimeout(() => this.reload(), filter ? 300 : 0);
      return;
    }
    const f = this.filter, q = (f.search || '').toLowerCase();
    const rows = this.tasks.filter(t =>
      (!q || t.task.toLowerCase().includes(q)) &&
      (!f.field || (f.field === '__none__' ? !t.field : t.field === f.field)) && (!f.status || t.status === f.status))
      .sort((a, b) => (+b.stt || 0) - (+a.stt || 0));
    const pg = Utils.paginate(rows, this.page, Utils.pageSize()); this.page = pg.page;
    this.drawRows(pg.items, rows.length, this.tasks.length, pg.page, pg.pages);
  }
  /** Trang Nhiệm vụ (phân trang ở server): vẽ trang vừa tải */
  drawTasks() {
    const r = this.pg; if (!r) return;
    const info = document.getElementById('scopeInfo'); if (info) info.textContent = `${r.scopeTotal} nhiệm vụ`;
    this.drawRows(this.tasks, r.total, r.scopeTotal, r.page, r.pages);
  }
  /** Vẽ bảng: items = các dòng của trang, total = số dòng sau lọc, scopeTotal = số nhiệm vụ trong phạm vi xem */
  drawRows(items, total, scopeTotal, page, pages) {
    const fd = d => Utils.formatDate(d), e = Utils.esc, fields = CONFIG.FIELDS.map(x => x[0]);
    if (!this.sel) this.sel = new Set();
    const here = new Set(items.filter(t => t.editable).map(t => t.id)); this.sel = new Set([...this.sel].filter(id => here.has(id)));   // chỉ giữ dòng đang hiện (đổi trang / lọc → bỏ chọn)
    // Nhiệm vụ nhập trên web không có Danh mục (Lần 254): chỉ còn nhiệm vụ web trong phạm vi xem → ẩn cột + ô lọc; lẫn nhiệm vụ Sheet → giữ cột, dòng web để trống
    const noField = !this.mixed && items.length > 0 && items.every(t => t.source === 'web'), ff = document.getElementById('filterField');
    document.getElementById('taskTable').classList.toggle('no-field', noField); if (ff) ff.hidden = noField;
    document.querySelector('#taskTable tbody').innerHTML = items.length ? items.map(t => `
      <tr data-id="${t.id}">
        <td class="stk-l1"><label class="bk"><input type="checkbox" class="bk-cb" data-id="${t.id}" aria-label="Chọn nhiệm vụ ${this.noOf.get(t.id)}"${this.sel.has(t.id) ? ' checked' : ''}${t.editable ? '' : ' disabled'}></label><span class="bk-no">${this.noOf.get(t.id)}</span></td><td class="stk-l2 col-task">${e(t.task)}${this.mixed && t.source === 'sheet' ? ' <span class="src-tag" title="Lấy từ Google Sheet">Sheet</span>' : ''}</td><td class="lead-only owner-cell">${e(t.owner)}</td>
        <td>${Utils.select('priority', t.priority, CONFIG.PRIORITIES, !t.editable)}</td>
        <td>${t.source === 'web' ? '' : Utils.select('field', t.field, fields, !t.editable)}</td>
        <td>${e(t.basis)}</td><td>${e(t.result)}${this.clip(t, 'result')}</td>
        <td class="c"><input type="checkbox" class="reject-cb" aria-label="Reject"${t.reject ? ' checked' : ''}${t.editable ? '' : ' disabled'}></td>
        <td>${fd(t.deadline)}</td><td>${Utils.remaining(t)}</td>
        <td class="c"><button type="button" class="badge status-btn status-${this.statusClass(this.statusText(t))}" data-act="detail" title="Xem chi tiết nhiệm vụ">${this.statusText(t)}</button></td></tr>`).join('')
      : '<tr><td colspan="11" class="empty">Không có nhiệm vụ phù hợp</td></tr>';
    document.getElementById('taskTotal').textContent = `Tổng: ${total}` + (total !== scopeTotal ? ` (lọc từ ${scopeTotal})` : '');
    Utils.pager(document.getElementById('taskPager'), page, pages, p => { this.page = p; this.sel.clear(); this.renderTasks(); });
    this.bulkSync();
  }

  /** Sửa Ưu tiên / Lĩnh vực / Reject trực tiếp trong bảng, đổi là lưu ngay */
  /** Hộp thoại chi tiết nhiệm vụ (chỉ xem): chia nhóm tiến độ / thời gian / căn cứ – kết quả, không kẻ bảng */
  /** Việc con (checklist) trong hộp chi tiết nhiệm vụ — Lần 207. Tick / thêm / xóa lưu ngay; chỉ người sửa được nhiệm vụ mới thao tác */
  async loadChecklist(t, d) {
    const host = d.querySelector('[data-ck]'); if (!host || CONFIG.DEMO) return;
    const e = Utils.esc, can = !!t.editable, api = this.api;
    let items = []; try { items = await api.req('GET', `/api/tasks/${t.id}/checklist`); } catch { return; }
    if (!items.length && !can) return;
    const draw = () => {
      const done = items.filter(x => x.done).length;
      host.innerHTML = `<div class="ck-head"><b><i class="fa-solid fa-list-check"></i> Việc con</b>${items.length ? `<span class="ck-count">${done}/${items.length}</span><span class="ck-bar"><i style="width:${Math.round(done / items.length * 100)}%"></i></span>` : ''}</div>
        <ul class="ck-list">${items.map(x => `<li data-id="${x.id}"><label><input type="checkbox"${x.done ? ' checked' : ''}${can ? '' : ' disabled'}><span class="${x.done ? 'done' : ''}">${e(x.text)}</span></label>${can ? '<button type="button" class="ck-del" aria-label="Xóa việc con"><i class="fa-solid fa-xmark"></i></button>' : ''}</li>`).join('') || '<li class="td-muted">Chưa có việc con.</li>'}</ul>
        ${can ? '<form class="ck-add"><input type="text" maxlength="200" placeholder="Thêm việc con rồi Enter…" aria-label="Thêm việc con"><button class="btn small">Thêm</button></form>' : ''}`;
      host.querySelectorAll('li[data-id] input').forEach(cb => { cb.onchange = async () => { const x = items.find(i => i.id === +cb.closest('li').dataset.id); try { await api.req('PATCH', `/api/tasks/${t.id}/checklist/${x.id}`, { done: cb.checked }); x.done = cb.checked; draw(); } catch (er) { Utils.toast(er.message, 'err'); cb.checked = !cb.checked; } }; });
      host.querySelectorAll('.ck-del').forEach(b => { b.onclick = async () => { const id = +b.closest('li').dataset.id; try { await api.req('DELETE', `/api/tasks/${t.id}/checklist/${id}`); items = items.filter(i => i.id !== id); draw(); } catch (er) { Utils.toast(er.message, 'err'); } }; });
      const f = host.querySelector('.ck-add'); if (f) f.onsubmit = async ev => { ev.preventDefault(); const i = f.querySelector('input'), v = i.value.trim(); if (!v) return; try { items.push(await api.req('POST', `/api/tasks/${t.id}/checklist`, { text: v })); draw(); host.querySelector('.ck-add input').focus(); } catch (er) { Utils.toast(er.message, 'err'); } };
    };
    draw();
  }
  /** Dòng mô tả luồng hoàn thành trong hộp chi tiết nhiệm vụ web (Lần 253) */
  flowNote(t) {
    const e = Utils.esc, KT = k => k === 'late' ? 'quá hạn' : 'trong hạn', who = t.reviewers && t.reviewers.length ? (t.reviewers.length > 2 ? 'lãnh đạo phòng' : e(t.reviewers.join(', '))) : 'cấp trên';
    const note = t.reviewNote ? `<small class="td-rnote">${e(t.reviewNote)}</small>` : '';
    if (t.done) return `<p class="td-done yes"><i class="fa-solid fa-check"></i> Đã hoàn thành ${t.doneKind ? KT(t.doneKind) : ''}${t.confirmedBy ? ` · xác nhận bởi ${e(t.confirmedBy)}` : ''}${t.claimKind && t.doneKind && t.claimKind !== t.doneKind ? ` · nhân viên báo ${KT(t.claimKind)}, cấp trên chỉnh lại` : ''}${note}</p>`;
    if (t.review === 'pending') return `<p class="td-done pend"><i class="fa-solid fa-hourglass-half"></i> Nhân viên báo hoàn thành ${KT(t.claimKind)} — chờ ${who} xác nhận${t.doneAt ? ' · ' + new Date(t.doneAt).toLocaleString('vi-VN') : ''}</p>`;
    return `<p class="td-done">Chưa hoàn thành${t.reviewNote ? ` · cấp trên đã trả lại: <b>${e(t.reviewNote)}</b>` : ''}</p>`;
  }
  /** Nút hoàn thành theo vai trò: chủ trì báo / thu hồi; cấp trên gần nhất chấp nhận / chỉnh / trả lại / mở lại */
  flowButtons(t) {
    const b = (k, ico, txt, cls = 'btn ghost') => `<button type="button" class="${cls}" data-flow="${k}"><i class="fa-solid ${ico}"></i> ${txt}</button>`, other = t.claimKind === 'late' ? 'trong hạn' : 'quá hạn';
    return [t.canReport ? b('report', 'fa-flag-checkered', 'Báo hoàn thành', 'btn') : '', t.canWithdraw ? b('withdraw', 'fa-rotate-left', 'Thu hồi báo cáo') : '',
      t.canReview ? b('accept', 'fa-circle-check', 'Chấp nhận', 'btn') + b('adjust', 'fa-pen-to-square', 'Chỉnh thành ' + other) + b('return', 'fa-reply', 'Trả lại', 'btn ghost danger-text') : '', t.canReopen ? b('reopen', 'fa-lock-open', 'Mở lại') : ''].join('');
  }
  /** Hộp hỏi nhỏ: chọn trong hạn / quá hạn (kinds) và / hoặc ghi chú. Trả về { kind, note } hoặc null nếu hủy */
  flowAsk({ title, msg, kinds, kind, note, noteLabel, ok }) {
    return new Promise(resolve => {
      const e = Utils.esc, d = document.createElement('dialog'); let res = null;
      d.className = 'ui-dlg';
      d.innerHTML = `<form method="dialog"><div class="ui-dlg-body"><span class="ui-dlg-ic"><i class="fa-solid fa-flag-checkered"></i></span><div class="ui-dlg-main"><h3>${e(title)}</h3><p>${e(msg)}</p>
        ${kinds ? `<div class="flow-kinds" role="radiogroup" aria-label="Hoàn thành trong hạn hay quá hạn">${[['ontime', 'Hoàn thành trong hạn'], ['late', 'Hoàn thành quá hạn']].map(([v, l]) => `<label><input type="radio" name="kind" value="${v}"${v === kind ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div>` : ''}
        ${noteLabel ? `<textarea rows="2" maxlength="500" placeholder="${e(noteLabel)}">${e(note || '')}</textarea>` : ''}</div></div>
        <div class="ui-dlg-acts"><button type="button" class="btn ghost" data-no>Hủy</button><button class="btn" data-yes>${e(ok || 'Đồng ý')}</button></div></form>`;
      document.body.append(d);
      const ta = d.querySelector('textarea');
      d.querySelector('[data-no]').onclick = () => d.close();
      d.querySelector('form').addEventListener('submit', () => { const r = d.querySelector('input[name="kind"]:checked'); res = { kind: r ? r.value : '', note: ta ? ta.value.trim() : '' }; });
      d.addEventListener('close', () => { d.remove(); resolve(res); });
      d.showModal(); (ta || d.querySelector('input:checked') || d.querySelector('[data-yes]')).focus();
    });
  }
  async flow(t, step) {
    const days = Utils.daysLeft(t.deadline), late = t.deadline && (days < 0 || (days === 0 && t.dlHour <= new Date().getHours())), api = this.api;
    let call;
    if (step === 'report') {
      if (!t.result && !this.files(t, 'result')) { Dlg.alert('Cần minh chứng trước khi báo hoàn thành: bấm Sửa, ghi nội dung ở mục Kết quả hoặc đính kèm file vào mục Kết quả.'); return; }
      const r = await this.flowAsk({ title: 'Báo hoàn thành', msg: 'Cấp trên gần nhất sẽ xem minh chứng ở mục Kết quả rồi xác nhận hoặc chỉnh lại.', kinds: true, kind: late ? 'late' : 'ontime', ok: 'Gửi báo cáo' }); if (!r) return;
      call = () => api.taskFlow(t.id, 'report', { kind: r.kind });
    } else if (step === 'withdraw') { if (!await Dlg.confirm('Thu hồi báo cáo hoàn thành? Nhiệm vụ trở lại trạng thái đang thực hiện.', { ok: 'Thu hồi', danger: false })) return; call = () => api.taskFlow(t.id, 'withdraw'); }
    else if (step === 'accept') { const r = await this.flowAsk({ title: 'Chấp nhận hoàn thành ' + (t.claimKind === 'late' ? 'quá hạn' : 'trong hạn'), msg: 'Nhiệm vụ chuyển sang Hoàn thành đúng như nhân viên báo.', noteLabel: 'Ghi chú (không bắt buộc)', ok: 'Chấp nhận' }); if (!r) return; call = () => api.taskFlow(t.id, 'review', { action: 'accept', note: r.note }); }
    else if (step === 'adjust') { const k = t.claimKind === 'late' ? 'ontime' : 'late', r = await this.flowAsk({ title: 'Chỉnh kết quả hoàn thành', msg: `Nhân viên báo ${t.claimKind === 'late' ? 'quá hạn' : 'trong hạn'}. Chọn kết quả đúng:`, kinds: true, kind: k, noteLabel: 'Lý do chỉnh (không bắt buộc)', ok: 'Xác nhận' }); if (!r) return; call = () => api.taskFlow(t.id, 'review', { action: 'adjust', kind: r.kind, note: r.note }); }
    else if (step === 'return') { const r = await this.flowAsk({ title: 'Trả lại nhiệm vụ', msg: 'Nhiệm vụ trở lại trạng thái đang thực hiện; nhân viên sẽ nhận được lý do.', noteLabel: 'Lý do trả lại (bắt buộc)', ok: 'Trả lại' }); if (!r) return; if (!r.note) { Dlg.alert('Hãy ghi lý do trả lại.'); return; } call = () => api.taskFlow(t.id, 'review', { action: 'return', note: r.note }); }
    else if (step === 'reopen') { const r = await this.flowAsk({ title: 'Mở lại nhiệm vụ', msg: 'Nhiệm vụ bỏ trạng thái hoàn thành.', noteLabel: 'Lý do (không bắt buộc)', ok: 'Mở lại' }); if (!r) return; call = () => api.taskFlow(t.id, 'review', { action: 'reopen', note: r.note }); }
    try { await call(); Utils.toast('Đã cập nhật'); await this.load(t.id); const n = this.opened || this.all.find(x => x.id === t.id); if (n) this.openDetail(n); }
    catch (err) { Dlg.alert(err.message); }
  }
  openDetail(t) {
    const d = document.getElementById('taskDialog'), e = Utils.esc, fd = x => Utils.formatDate(x) || '—';
    const f = CONFIG.FIELDS.find(x => x[0] === t.field), num = Utils.PRIORITY_NUM[t.priority];
    const ST = { 'Hoàn thành': t.doneKind === 'late' ? ['st-donelate', 'fa-circle-check'] : ['st-done', 'fa-circle-check'], 'Chờ xác nhận': ['st-review', 'fa-hourglass-half'], 'Mở': ['st-open', 'fa-circle-dot'], 'Trễ': ['st-late', 'fa-triangle-exclamation'],
      'Lên lịch': ['st-sched', 'fa-calendar-check'], 'Thường xuyên': ['st-freq', 'fa-rotate'] }[t.status] || ['st-open', 'fa-circle-dot'];
    const pcls = { 'Rất cao': 'red', 'Cao': 'orange', 'Thường': 'blue', 'Thấp': 'gray' }[t.priority] || 'gray';
    const pct = Math.round((t.progress || 0) * 100), left = Utils.remaining(t);
    const refs = String(t.basis || '').split(/[;\n]+/).map(x => x.trim()).filter(Boolean);
    // Điện thoại: bảng thẻ ẩn 3 cột sửa nhanh (Ưu tiên, Danh mục, Reject) → sửa ngay trong hộp chi tiết, tự lưu như ở bảng máy tính
    const quick = Utils.isMobile() && t.editable;
    const chips = quick ? '' : [
      t.priority ? `<span class="chip ${pcls}"><i class="fa-solid fa-fire"></i>Ưu tiên: ${num ? num + ' – ' : ''}${e(t.priority)}</span>` : '',
      t.field && t.source !== 'web' ? `<span class="chip blue"><i class="fa-solid fa-building-columns"></i>${e(t.field)}${f && f[1] ? ' – ' + e(f[1]) : ''}</span>` : '',
      `<span class="chip ${t.reject ? 'red' : 'gray'}">Reject: ${t.reject ? 'Có' : 'Không'}</span>`
    ].join('');
    const card = (ico, k, v) => `<div class="td-card"><p class="td-k"><i class="fa-regular ${ico}"></i>${k}</p><p class="td-v">${v}</p></div>`;
    d.className = 'td-dlg';
    d.innerHTML = `
      <div class="dlg-head">
        <div class="dlg-ico"><i class="fa-solid fa-clipboard-check"></i></div>
        <div class="grow"><h3>Chi tiết nhiệm vụ</h3><p>Nhiệm vụ #${this.noOf.get(t.id)}${t.owner ? ' · Chủ trì: ' + e(t.owner) : ''}${t.assignedBy ? ' · Giao bởi: ' + e(t.assignedBy) : ''}${t.source === 'web' ? '' : ' · Nguồn: Google Sheet'}</p></div>
        <span class="st-pill ${ST[0]}"><i class="fa-solid ${ST[1]}"></i>${e(this.statusText(t))}</span>
        <button type="button" class="dlg-x" data-close aria-label="Đóng"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="dlg-scroll">
        <div class="td-body"><p class="td-lbl">Nhiệm vụ / văn bản chỉ đạo</p><p class="td-title">${e(t.task)}</p>${chips ? `<div class="td-chips">${chips}</div>` : ''}</div>
        ${quick ? `<div class="td-quick"><label>Ưu tiên${Utils.select('priority', t.priority, CONFIG.PRIORITIES)}</label>
          ${t.source === 'web' ? '' : `<label>Danh mục${Utils.select('field', t.field, CONFIG.FIELDS.map(x => x[0]))}</label>`}
          <label class="td-rej"><input type="checkbox" class="reject-cb"${t.reject ? ' checked' : ''}> Từ chối hồ sơ <small>(chọn là lưu ngay)</small></label></div>` : ''}
        <div class="td-prog"><div class="td-card">
          <div class="td-prow"><span>Nhập tiến độ${t.source === 'web' && t.editable ? ' <small>(kéo để sửa, tự lưu)</small>' : ''}</span><span class="td-pct">${pct}%</span></div>
          ${t.source === 'web' && t.editable // nhiệm vụ web: sửa tiến độ ngay tại đây (form thêm / sửa không có ô tiến độ)
            ? `<input type="range" class="td-range" min="50" max="95" step="5" value="${Math.min(95, Math.max(50, pct))}" aria-label="Tiến độ (%)" style="--p:${(Math.min(95, Math.max(50, pct)) - 50) * 100 / 45}%">`
            : `<div class="td-bar"><div style="width:${Math.min(100, pct)}%"></div></div>`}
          ${t.source === 'web' ? this.flowNote(t) : `<p class="td-done${t.done ? ' yes' : ''}">${t.done ? '<i class="fa-solid fa-check"></i> ' : ''}Đã đánh dấu Done: ${t.done ? 'Có' : 'Không'}</p>`}
        </div></div>
        <div class="td-info">
          ${card('fa-calendar', 'Bắt đầu', fd(t.start))}
          ${card('fa-calendar-check', 'Kết thúc', fd(t.deadline))}
          ${card('fa-clock', 'Giờ DL', t.deadline ? String(t.dlHour).padStart(2, '0') + ':00' : '—')}
          ${card('fa-hourglass', 'Số ngày thực hiện', `${Utils.workDays(t) ? Utils.workDays(t) + ' ngày' : '—'} <small>· còn lại ${e(left || '—')}</small>`)}
        </div>
        <div class="td-rows">
          <span class="k"><i class="fa-regular fa-file-lines"></i>Căn cứ</span>
          <span class="v">${refs.length ? refs.map(x => `<span class="ref">${e(x)}</span>`).join('') : '<span class="td-muted">Chưa có căn cứ</span>'}</span>
          <span class="k"><i class="fa-solid fa-bullseye"></i>Kết quả</span>
          <span class="v">${t.result ? e(t.result) : this.files(t, 'result') ? '' : '<span class="td-muted">Chưa có kết quả</span>'}${this.fileLinks(t, 'result')}</span>
          <span class="k"><i class="fa-regular fa-note-sticky"></i>Ghi chú</span>
          <span class="v">${t.note ? e(t.note) : this.files(t, 'note') ? '' : '<span class="td-muted">Chưa có ghi chú</span>'}${this.fileLinks(t, 'note')}</span>
          ${t.trip ? `<span class="k"><i class="fa-solid fa-plane-departure"></i>Công tác</span>
          <span class="v"><a class="hq-tasklink ${e(t.trip.status)}" href="leaves.html?id=${t.trip.id}">${e(t.trip.state_label)}</a> ${e(t.trip.place)} <small>· ${t.trip.from_day.split('-').reverse().join('/')}${t.trip.to_day !== t.trip.from_day ? ' – ' + t.trip.to_day.split('-').reverse().join('/') : ''}</small></span>` : ''}
        </div>
        <div class="td-ck" data-ck></div>
      </div>
      <div class="dlg-foot">${t.source === 'web' ? this.flowButtons(t) : ''}${t.source === 'web' && t.deletable ? '<button type="button" class="btn ghost danger-text" data-del><i class="fa-solid fa-trash"></i> Xóa</button>' : ''}
        ${t.source === 'web' && t.editable ? '<button type="button" class="btn ghost" data-edit><i class="fa-solid fa-pen"></i> Sửa</button>' : ''}
        <button type="button" class="b-primary" data-close>Đóng</button></div>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    this.loadChecklist(t, d);
    d.querySelectorAll('[data-flow]').forEach(b => { b.onclick = () => this.flow(t, b.dataset.flow); });
    const ed = d.querySelector('[data-edit]'), del = d.querySelector('[data-del]');
    if (ed) ed.onclick = () => this.openForm(t);
    if (del) del.onclick = () => this.remove(t);
    const qk = d.querySelector('.td-quick');
    if (qk) qk.addEventListener('change', async ev => {
      const el = ev.target.closest('.cell-select, .reject-cb'); if (!el) return;
      const data = el.classList.contains('reject-cb') ? { reject: el.checked } : { [el.dataset.field]: el.value };
      try {
        await this.api.updateTask(t.id, data); Object.assign(t, data); Utils.toast('Đã lưu');
        if (!el.classList.contains('reject-cb'))   // vẽ lại ô chọn để đổi màu theo giá trị mới
          el.outerHTML = Utils.select(el.dataset.field, el.value, el.dataset.field === 'priority' ? CONFIG.PRIORITIES : CONFIG.FIELDS.map(x => x[0]));
        this.fillFieldFilter(); this.renderTasks();
      } catch (err) { Dlg.alert('Không lưu được: ' + err.message); }
    });
    const rg = d.querySelector('.td-range');
    if (rg) {
      rg.oninput = () => { d.querySelector('.td-pct').textContent = rg.value + '%'; rg.style.setProperty('--p', (rg.value - 50) * 100 / 45 + '%'); }; // thanh kéo 50–95% (hoàn thành do cấp trên xác nhận)
      rg.onchange = async () => { // thả chuột → lưu
        try { await this.api.updateTask(t.id, { progress: +rg.value }); Utils.toast(`Đã lưu tiến độ ${rg.value}%`); await this.load(t.id);
          const n = this.opened || this.all.find(x => x.id === t.id); if (n && d.open) this.openDetail(n); }
        catch (err) { Dlg.alert(err.message); }
      };
    }
    d.showModal();
  }

  // ===== Nhiệm vụ nhập trên web (phòng không dùng Google Sheet) =====
  /** Quyền thêm nhiệm vụ của tài khoản đang dùng: hiện nút Thêm / Thùng rác, đổi dòng hướng dẫn */
  applyMeta(meta) {
    this.meta = meta; window.__canCreate = !!meta.canCreate;   // nút cộng nổi (Mobile.fab) dùng khi đã rời trang Nhiệm vụ (SPA)
    const add = document.getElementById('taskAdd'), trash = document.getElementById('taskTrashBtn'), note = document.getElementById('taskNote');
    add.hidden = trash.hidden = !meta.canCreate;
    if (meta.canCreate && meta.source === 'web' && !meta.seesAll) note.innerHTML = '<i class="fa-solid fa-circle-info"></i> Nhiệm vụ của phòng bạn <b>nhập trực tiếp trên web</b>: bấm <b>Thêm nhiệm vụ</b>; bấm vào ô <b>Trạng thái</b> để xem, sửa, xóa. Ưu tiên, Danh mục, Reject sửa ngay trong bảng. Nhiệm vụ đã xóa nằm trong <b>Thùng rác</b>, khôi phục được.';
    else if (meta.canCreate) note.innerHTML = '<i class="fa-solid fa-circle-info"></i> Nhiệm vụ <b>Google Sheet</b> (nhãn "Sheet") cập nhật tự động, chỉ sửa được Ưu tiên, Danh mục, Reject. Phòng nhập trên web: bấm <b>Thêm nhiệm vụ</b>; bấm vào ô <b>Trạng thái</b> để xem, sửa, xóa.';
    if (!this.formBound) {
      this.formBound = true;
      add.addEventListener('click', () => this.openForm(null));
      trash.addEventListener('click', () => this.openTrash());
      const q = new URLSearchParams(location.search); // đến từ nút "Thêm nhiệm vụ" trên thanh trên cùng → mở form, bỏ ?add khỏi địa chỉ
      if (q.has('add')) { q.delete('add'); history.replaceState(null, '', location.pathname + (q.size ? '?' + q : '') + location.hash); if (meta.canCreate) this.openForm(null); }
    }
  }
  /** Form thêm / sửa nhiệm vụ web: đủ các trường như Google Sheet; lãnh đạo có ô "Giao cho" */
  openForm(t) {
    const d = document.getElementById('taskDialog'), e = Utils.esc, m = this.meta || { assignees: [] };
    const ppl = m.assignees.slice();
    if (t && t.ownerId && !ppl.some(x => x.id === t.ownerId)) ppl.unshift({ id: t.ownerId, name: t.owner, departmentName: t.departmentName }); // người chủ trì hiện tại (ngoài phạm vi giao) vẫn hiện
    const owner = t ? t.ownerId : (Account.user && Account.user.id), one = ppl.length < 2;
    const opt = (list, cur) => '<option value="">— Chưa chọn —</option>' + list.map(v => `<option${v === cur ? ' selected' : ''}>${e(v)}</option>`).join('');
    const hours = Array.from({ length: 24 }, (_, h) => `<option value="${h}"${(t ? t.dlHour : 17) === h ? ' selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('');
    d.className = 'task-form';
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button>
      <form><h3>${t ? 'Sửa nhiệm vụ' : 'Thêm nhiệm vụ'}</h3><div class="form-grid">
        <label class="wide">Nội dung nhiệm vụ / văn bản chỉ đạo *<textarea name="task" rows="3" maxlength="2000" required>${e(t ? t.task : '')}</textarea></label>
        <label class="wide"${one ? ' hidden' : ''}>Giao cho (người chủ trì)<select name="owner_id">${ppl.map(x => `<option value="${x.id}"${x.id === owner ? ' selected' : ''}>${e(x.name)}${x.departmentName ? ' — ' + e(x.departmentName) : ''}</option>`).join('')}</select></label>
        <label>Ưu tiên<select name="priority">${opt(CONFIG.PRIORITIES, t && t.priority)}</select></label>
        <label>Ngày bắt đầu<input type="date" name="start_date" value="${e(t ? t.startRaw : '')}"></label>
        <label>Ngày kết thúc (hạn)<input type="date" name="deadline" value="${e(t ? t.deadlineRaw : '')}"></label>
        <label>Giờ hạn<select name="dl_hour">${hours}</select></label>
        <label class="wide">Căn cứ<textarea name="basis" rows="2" maxlength="5000">${e(t ? t.basis : '')}</textarea></label>
        <label class="wide">Kết quả<textarea name="result" rows="2" maxlength="5000">${e(t ? t.result : '')}</textarea></label>
        <div class="wide att-box" data-slot="result"></div>
        <label class="wide">Ghi chú<textarea name="note" rows="2" maxlength="5000">${e(t ? t.note : '')}</textarea></label>
        <div class="wide att-box" data-slot="note"></div>
        <div class="wide st-toggles">
          <label class="st-toggle reject"><input type="checkbox" name="reject"${t && t.reject ? ' checked' : ''}><i class="fa-solid fa-ban"></i><span>Từ chối hồ sơ</span></label>
        </div>
        ${!t && m.hrTrip && window.HrReq ? `<div class="wide hq-tripbox"><label class="st-toggle trip"><input type="checkbox" name="trip_on"><i class="fa-solid fa-plane-departure"></i><span>Đi công tác — tạo lịch công tác và gửi lãnh đạo duyệt</span></label>${HrReq.tripFields()}</div>` : ''}
      </div>
      <p class="hint"><i class="fa-solid fa-circle-info"></i> Không có ngày kết thúc = nhiệm vụ thường xuyên. Ngày bắt đầu sau hôm nay = lên lịch. File đính kèm: Word, Excel, PDF, zip, ảnh; tối đa 20 MB mỗi file, 10 file mỗi mục.</p>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn">${t ? 'Lưu' : 'Thêm nhiệm vụ'}</button></div></form>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    const f = d.querySelector('form'), att = this.attachForm(d, t);
    // Lần 367 (QLNS 1b): tick "Đi công tác" → hiện ô đoàn; ngày đi / về lấy sẵn từ ngày bắt đầu / hạn của nhiệm vụ
    const tripBox = d.querySelector('.hq-tripbox'), tripOn = tripBox && f.elements.trip_on, trip = tripBox ? HrReq.tripBind(tripBox.querySelector('[data-trip]'), {}) : null;
    if (trip) { trip.on(false); tripOn.onchange = () => { trip.on(tripOn.checked); if (tripOn.checked) trip.set(f.elements.start_date.value, f.elements.deadline.value || f.elements.start_date.value); }; }
    f.onsubmit = async ev => {
      ev.preventDefault();
      const v = Object.fromEntries(new FormData(f)), b = f.querySelector('button:not([type=button])');
      v.reject = f.elements.reject.checked; v.owner_id = +v.owner_id; v.dl_hour = +v.dl_hour; // tiến độ không nhập trên web: tạo mới mặc định 60% (máy chủ), sửa thì giữ nguyên
      delete v.trip_on; if (trip && tripOn.checked) v.trip = trip.get();
      b.disabled = true;
      try {
        const r = t ? await this.api.updateTask(t.id, v) : await this.api.createTask(v);
        const bad = await att.save(t ? t.id : r.id); // file: xóa file đã bỏ, tải lên file mới — sau khi đã lưu nhiệm vụ (nhiệm vụ mới mới có id)
        d.close(); Utils.toast(t ? 'Đã lưu nhiệm vụ' : r.trip ? 'Đã thêm nhiệm vụ và gửi yêu cầu công tác cho lãnh đạo duyệt' : 'Đã thêm nhiệm vụ'); await this.load();
        if (r.trip_error) Dlg.alert(r.trip_error);
        if (bad.length) Dlg.alert('Nhiệm vụ đã lưu, nhưng có file chưa xử lý được:\n' + bad.join('\n'));
      } catch (err) { Dlg.alert(err.message); }
      b.disabled = false;
    };
    if (!d.open) d.showModal();
  }
  // ===== File đính kèm (Ghi chú / Kết quả của nhiệm vụ web) =====
  files(t, slot) { return (t.files || []).filter(x => x.slot === slot).length; }
  /** Biểu tượng kẹp giấy trong bảng: có file đính kèm */
  clip(t, slot) { const n = this.files(t, slot); return n ? ` <span class="att-clip" title="${n} file đính kèm (bấm Trạng thái để xem)"><i class="fa-solid fa-paperclip"></i>${n > 1 ? n : ''}</span>` : ''; }
  /** Danh sách file trong hộp chi tiết: bấm để tải xuống */
  fileLinks(t, slot) {
    const list = (t.files || []).filter(x => x.slot === slot), e = Utils.esc; if (!list.length) return '';
    return '<span class="att-list">' + list.map(x => `<a class="att-file" href="${CONFIG.API_BASE}/api/files/${x.id}" download title="Tải xuống — ${e(x.uploaded_by_name)}, ${new Date(x.uploaded_at).toLocaleString('vi-VN')}">`
      + `<i class="fa-solid ${TaskTracker.fileIcon(x.name)}"></i>${e(x.name)} <small>${TaskTracker.fileSize(x.size)}</small></a>`).join('') + '</span>';
  }
  static fileSize(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  static fileIcon(name) {
    const x = name.split('.').pop().toLowerCase();
    return { pdf: 'fa-file-pdf', doc: 'fa-file-word', docx: 'fa-file-word', xls: 'fa-file-excel', xlsx: 'fa-file-excel', zip: 'fa-file-zipper' }[x] || 'fa-file-image';
  }
  /** Ô đính kèm trong form: file đang có (bấm × để bỏ), file mới chọn (chờ lưu). Kiểm tra loại / dung lượng ngay khi chọn.
   *  Trả về { save(taskId) } — gọi sau khi lưu nhiệm vụ; trả về danh sách lỗi (nếu có) */
  attachForm(d, t) {
    const e = Utils.esc, EXT = ['doc', 'docx', 'xls', 'xlsx', 'pdf', 'zip', 'jpg', 'jpeg', 'png', 'gif', 'webp'], MAX = 20, PER = 10;
    const keep = new Map((t && t.files || []).map(x => [x.id, x])), drop = new Set(), add = { note: [], result: [] };
    const draw = box => {
      const slot = box.dataset.slot, old = [...keep.values()].filter(x => x.slot === slot && !drop.has(x.id));
      box.innerHTML = old.map(x => `<span class="att-file"><i class="fa-solid ${TaskTracker.fileIcon(x.name)}"></i>${e(x.name)} <small>${TaskTracker.fileSize(x.size)}</small><button type="button" data-drop="${x.id}" title="Bỏ file này" aria-label="Bỏ file">&times;</button></span>`).join('')
        + add[slot].map((x, i) => `<span class="att-file new"><i class="fa-solid ${TaskTracker.fileIcon(x.name)}"></i>${e(x.name)} <small>${TaskTracker.fileSize(x.size)} · chờ lưu</small><button type="button" data-unadd="${i}" title="Bỏ file này" aria-label="Bỏ file">&times;</button></span>`).join('')
        + `<label class="btn ghost small att-add"><i class="fa-solid fa-paperclip"></i> Đính kèm file vào ${slot === 'note' ? 'Ghi chú' : 'Kết quả'}<input type="file" multiple hidden accept="${EXT.map(x => '.' + x).join(',')}"></label>`;
    };
    d.querySelectorAll('.att-box').forEach(box => {
      draw(box);
      box.addEventListener('click', ev => {
        const a = ev.target.closest('[data-drop]'), b = ev.target.closest('[data-unadd]');
        if (a) drop.add(+a.dataset.drop); else if (b) add[box.dataset.slot].splice(+b.dataset.unadd, 1); else return;
        draw(box);
      });
      box.addEventListener('change', ev => {
        const slot = box.dataset.slot, errs = [];
        for (const file of ev.target.files) {
          const n = [...keep.values()].filter(x => x.slot === slot && !drop.has(x.id)).length + add[slot].length;
          if (!EXT.includes(file.name.split('.').pop().toLowerCase())) errs.push(`${file.name}: chỉ nhận Word, Excel, PDF, zip và ảnh (không nhận PowerPoint)`);
          else if (file.size > MAX * 1048576) errs.push(`${file.name}: lớn hơn ${MAX} MB`);
          else if (!file.size) errs.push(`${file.name}: file rỗng`);
          else if (n >= PER) errs.push(`${file.name}: mỗi mục tối đa ${PER} file`);
          else add[slot].push(file);
        }
        draw(box);
        if (errs.length) Dlg.alert('Không đính kèm được:\n' + errs.join('\n'));
      });
    });
    return {
      save: async id => {
        const bad = [];
        for (const fid of drop) { try { await this.api.deleteFile(fid); } catch (err) { bad.push(`${keep.get(fid).name}: ${err.message}`); } }
        for (const slot of ['result', 'note']) for (const file of add[slot]) {
          try { await this.api.uploadTaskFile(id, slot, file); } catch (err) { bad.push(`${file.name}: ${err.message}`); }
        }
        return bad;
      }
    };
  }
  async remove(t) {
    if (!await Dlg.confirm(`Xóa nhiệm vụ "${t.task.slice(0, 120)}"?\nNhiệm vụ được chuyển vào Thùng rác, khôi phục được.`, { title: 'Xóa nhiệm vụ', ok: 'Xóa' })) return;
    try { await this.api.deleteTask(t.id); document.getElementById('taskDialog').close(); Utils.toast('Đã chuyển vào Thùng rác'); await this.load(); }
    catch (err) { Dlg.alert(err.message); }
  }
  /** Thùng rác: nhiệm vụ web đã xóa mà mình được khôi phục */
  async openTrash() {
    const d = document.getElementById('taskDialog'), e = Utils.esc;
    let list; try { list = await this.api.taskTrash(); } catch (err) { return Dlg.alert(err.message); }
    const when = x => new Date(x).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' });
    d.className = 'task-form task-trash';
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button><h3><i class="fa-solid fa-trash-can"></i> Thùng rác nhiệm vụ</h3>
      <div class="table-wrap"><table><thead><tr><th>Nhiệm vụ</th><th>Chủ trì</th><th>Xóa bởi</th><th>Lúc</th><th></th></tr></thead><tbody>${list.length ? list.map(x => `<tr data-id="${x.id}">
        <td>${e(x.task)}</td><td>${e(x.owner)}</td><td>${e(x.deleted_by_name)}</td><td>${when(x.deleted_at)}</td>
        <td><button type="button" class="btn small" data-restore><i class="fa-solid fa-rotate-left"></i> Khôi phục</button></td></tr>`).join('')
        : '<tr><td colspan="5" class="empty">Thùng rác trống</td></tr>'}</tbody></table></div>
      <div class="form-actions"><button type="button" class="btn" data-close>Đóng</button></div>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    d.querySelector('tbody').onclick = async ev => {
      const b = ev.target.closest('[data-restore]'); if (!b) return;
      b.disabled = true;
      try { await this.api.restoreTask(+b.closest('tr').dataset.id); b.closest('tr').remove(); Utils.toast('Đã khôi phục nhiệm vụ'); await this.load(); }
      catch (err) { b.disabled = false; Dlg.alert(err.message); }
    };
    if (!d.open) d.showModal();
  }

  // ===== Sửa hàng loạt Ưu tiên / Danh mục (Lần 413): tick dòng → thanh dưới trang → Áp dụng; có Hoàn tác 10 giây. Gọi lại PATCH từng nhiệm vụ nên quyền / nhật ký / ghi ngược Sheet đúng như sửa từng ô.
  bulkSync() {
    const $ = id => document.getElementById(id), bar = $('bulkBar'); if (!bar) return;
    const cbs = [...document.querySelectorAll('#taskTable .bk-cb:not(:disabled)')], n = this.sel.size, all = $('bulkAll');
    if (all) { all.checked = !!cbs.length && cbs.every(c => c.checked); all.indeterminate = n > 0 && !all.checked; all.disabled = !cbs.length; }
    bar.hidden = !n; if (!n) return;
    $('bulkN').textContent = `Đã chọn ${n} nhiệm vụ`;
    const keep = (id, vals) => { const el = $(id), v = el.value; el.innerHTML = '<option value="">— giữ nguyên —</option>' + vals.map(x => `<option>${Utils.esc(x)}</option>`).join(''); el.value = vals.includes(v) ? v : ''; };
    keep('bulkPri', CONFIG.PRIORITIES); keep('bulkField', CONFIG.FIELDS.map(x => x[0]));
    $('bulkFieldBox').hidden = $('taskTable').classList.contains('no-field');
  }
  bulkRead() { this.sel = new Set([...document.querySelectorAll('#taskTable .bk-cb:checked')].map(c => +c.dataset.id)); this.bulkSync(); }
  /** Chạy các lệnh PATCH song song 4 luồng; trả { ok: [job], fail: [{ job, msg }] } */
  async bulkRun(jobs, pick) {
    const ok = [], fail = []; let i = 0;
    const worker = async () => { while (i < jobs.length) { const j = jobs[i++]; try { await this.api.updateTask(j.t.id, pick(j)); ok.push(j); } catch (err) { fail.push({ job: j, msg: err.message }); } } };
    await Promise.all(Array.from({ length: Math.min(4, jobs.length) }, worker));
    return { ok, fail };
  }
  async bulkApply() {
    const $ = id => document.getElementById(id), pri = $('bulkPri').value, fld = $('bulkFieldBox').hidden ? '' : $('bulkField').value;
    if (!pri && !fld) { Utils.toast('Chọn Ưu tiên hoặc Danh mục mới để áp dụng.', 'err'); return; }
    const jobs = this.tasks.filter(t => this.sel.has(t.id)).map(t => {
      const d = {}, was = {};
      if (pri && (t.priority || '') !== pri) { d.priority = pri; was.priority = t.priority || ''; }
      if (fld && t.source !== 'web' && (t.field || '') !== fld) { d.field = fld; was.field = t.field || ''; }   // nhiệm vụ nhập trên web không có Danh mục
      return Object.keys(d).length ? { t, d, was } : null;
    }).filter(Boolean);
    if (!jobs.length) { Utils.toast('Các nhiệm vụ đã chọn đã đúng giá trị này rồi.'); return; }
    const what = [pri && `Ưu tiên → ${pri}`, fld && `Danh mục → ${fld}`].filter(Boolean).join(', ');
    if (!await Dlg.confirm(`Đổi ${what} cho ${jobs.length} nhiệm vụ?`, { ok: 'Áp dụng', danger: false })) return;
    const done = Utils.busy($('bulkApply'), 'Đang lưu…');
    const r = await this.bulkRun(jobs, j => j.d); done();
    r.ok.forEach(j => Object.assign(j.t, j.d));
    this.sel.clear(); this.fillFieldFilter(); this.renderTasks();
    if (r.fail.length) Dlg.alert(`Đã đổi ${r.ok.length}/${jobs.length} nhiệm vụ. ${r.fail.length} nhiệm vụ không đổi được: ${r.fail[0].msg}`);
    if (r.ok.length) this.bulkUndoShow(r.ok, `Đã cập nhật ${r.ok.length} nhiệm vụ (${what})`);
  }
  bulkUndoShow(jobs, msg) {
    const box = document.getElementById('bulkUndo'), btn = document.getElementById('bulkUndoBtn'); if (!box) return;
    clearTimeout(this._undoT); document.getElementById('bulkUndoMsg').textContent = msg; box.hidden = false;
    const hide = () => { clearTimeout(this._undoT); box.hidden = true; };
    this._undoT = setTimeout(hide, 10000);
    btn.onclick = async () => {
      hide(); const rb = await this.bulkRun(jobs, j => j.was);
      jobs.filter(j => rb.ok.includes(j)).forEach(j => Object.assign(j.t, j.was));
      this.fillFieldFilter(); this.renderTasks();
      Utils.toast(rb.fail.length ? `Hoàn tác được ${rb.ok.length}/${jobs.length} nhiệm vụ.` : `Đã hoàn tác ${rb.ok.length} nhiệm vụ.`, rb.fail.length ? 'err' : '');
    };
  }
  bindTasks() {
    if (this.bound) return; this.bound = true;
    if (!this.sel) this.sel = new Set();
    const tt = document.getElementById('taskTable');
    tt.addEventListener('click', ev => {   // Shift + tick: chọn cả dải dòng từ ô tick trước
      const cb = ev.target.closest('.bk-cb'); if (!cb) return;
      const all = [...document.querySelectorAll('#taskTable .bk-cb:not(:disabled)')], i = all.indexOf(cb);
      if (ev.shiftKey && this._bkLast != null && all[this._bkLast]) { const [a, b] = [this._bkLast, i].sort((x, y) => x - y); for (let k = a; k <= b; k++) all[k].checked = cb.checked; }
      this._bkLast = i;
    });
    tt.addEventListener('change', ev => {
      if (ev.target.closest('#bulkAll')) { document.querySelectorAll('#taskTable .bk-cb:not(:disabled)').forEach(c => { c.checked = ev.target.checked; }); this.bulkRead(); }
      else if (ev.target.closest('.bk-cb')) this.bulkRead();
    });
    document.getElementById('bulkApply').onclick = () => this.bulkApply();
    document.getElementById('bulkClear').onclick = () => { this.sel.clear(); document.querySelectorAll('#taskTable .bk-cb').forEach(c => { c.checked = false; }); this.bulkSync(); };
    document.querySelector('#taskTable tbody').addEventListener('click', ev => {
      // Bấm ô Trạng thái hoặc tên nhiệm vụ = xem chi tiết (máy tính: trừ khi đang bôi đen chữ trong ô tên để sao chép)
      const b = ev.target.closest('[data-act="detail"]') || (ev.target.closest('td.col-task') && !String(getSelection()).trim() ? ev.target : null); if (!b) return;
      this.openDetail(this.tasks.find(x => x.id === +b.closest('tr').dataset.id));
    });
    document.querySelector('#taskTable tbody').addEventListener('change', async ev => {
      const el = ev.target.closest('.cell-select, .reject-cb'); if (!el) return;
      const t = this.tasks.find(x => x.id === +el.closest('tr').dataset.id);
      const data = el.classList.contains('reject-cb') ? { reject: el.checked } : { [el.dataset.field]: el.value };
      try { await this.api.updateTask(t.id, data); Object.assign(t, data); Utils.showError(''); }
      catch (err) { Utils.showError('Không lưu được: ' + err.message); }
      this.fillFieldFilter(); this.renderTasks();
    });
  }

  renderDue() {
    const fill = (id, list, suffix, empty) => {
      document.querySelector(id + ' tbody').innerHTML = list.length ? list.map((t, i) => `
        <tr data-id="${t.id}"><td>${i + 1}</td><td class="col-task" title="Bấm để xem chi tiết nhiệm vụ">${Utils.esc(t.task)}${this.ownerTag(t)}</td><td>${Utils.esc(t.basis)}</td>
        <td>${Utils.esc(t.priority)}</td><td>${Utils.esc(t.field)}</td>
        <td>${Math.abs(t.daysLeft)} ngày</td><td>${Utils.formatDate(t.deadline)}</td></tr>`).join('')
        : `<tr><td colspan="7" class="empty">${empty}</td></tr>`;
    };
    // Bấm tên nhiệm vụ = mở hộp chi tiết (như trang Nhiệm vụ; trừ khi đang bôi đen chữ để sao chép)
    for (const id of ['#soonTable', '#lateTable']) {
      const tb = document.querySelector(id + ' tbody'); if (tb.dataset.bound) continue; tb.dataset.bound = '1';
      tb.addEventListener('click', ev => { const td = ev.target.closest('td.col-task'); if (!td || String(getSelection()).trim()) return; const t = this.tasks.find(x => x.id === +td.closest('tr').dataset.id); if (t) this.openDetail(t); });
    }
    fill('#soonTable', this.tasks.filter(t => this.isSoon(t)).sort((a, b) => a.daysLeft - b.daysLeft), '', 'Không có nhiệm vụ sắp đến hạn');
    fill('#lateTable', this.tasks.filter(t => t.status === 'Trễ').sort((a, b) => a.daysLeft - b.daysLeft), '', 'Không có nhiệm vụ quá hạn');
  }

  fillFieldFilter() {
    const sel = document.getElementById('filterField'), cur = sel.value;
    sel.length = 1; // giữ option "Tất cả", tránh nhân đôi mỗi lần refresh
    sel.add(new Option('(Chưa chọn)', '__none__')); // để tìm nhiệm vụ chưa phân loại
    CONFIG.FIELDS.forEach(f => sel.add(new Option(f[0], f[0])));
    sel.value = cur;
  }

  statusClass(s) { return { 'Mở': 'open', 'Hoàn thành': 'done', 'Chờ xác nhận': 'review', 'Hoàn thành quá hạn': 'donelate', 'Trễ': 'late', 'Lên lịch': 'sched', 'Thường xuyên': 'freq' }[s] || 'open'; }
  /** Chữ trạng thái hiện cho người dùng: hoàn thành quá hạn tách riêng (Lần 253) */
  statusText(t) { return t.status === 'Hoàn thành' && t.doneKind === 'late' ? 'Hoàn thành quá hạn' : t.status; }
  priorityClass(p) { return { 'Rất cao': 'very-high', 'Cao': 'high', 'Thường': 'normal', 'Thấp': 'low' }[p] || 'normal'; }
}
