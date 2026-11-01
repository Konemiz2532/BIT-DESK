// js/tasktracker.js
class TaskTracker {
  constructor(api) {
    this.api = api; this.all = []; this.tasks = []; this.people = new Map(); this.charts = {}; this.page = 1; this.filter = {}; this.bound = false; this.noOf = new Map();
    try { this.scope = JSON.parse(sessionStorage.getItem('taskScope')) || {}; } catch { this.scope = {}; } // phòng / cá nhân đang lọc, nhớ qua các trang
  }

  async load() {
    try {
      await this.api.loadFields(); // danh mục nhiệm vụ được thấy (mã, tên, màu)
      const [raw, people] = await Promise.all([this.api.getTaskTracker(), this.api.taskPeople()]);
      this.people = new Map(people.map(p => [p.key, p]));
      this.all = raw.map(t => ({ ...t, ownerKey: Utils.nameKey(t.owner), daysLeft: Utils.daysLeft(t.deadline), status: Utils.calcStatus(t) }));
      this.renderScope();
      this.applyScope();
      document.getElementById('updatedAt').textContent = Utils.formatDate(new Date());
      Utils.showError('');
    } catch (err) {
      console.error(err);
      Utils.showError('Lỗi tải Task Tracker: ' + err.message);
    }
  }

  // ===== Phạm vi xem: admin lọc theo phòng + cá nhân, lãnh đạo lọc theo cá nhân trong phòng (server đã giới hạn ai được xem gì) =====
  deptOf(t) { const p = this.people.get(t.ownerKey); return p && p.departmentId ? String(p.departmentId) : '0'; }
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
    const depts = new Map(); this.people.forEach(p => depts.set(p.departmentId ? String(p.departmentId) : '0', p.departmentName || '(Chưa thuộc phòng)'));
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
    const { dept, owner } = this.scope;
    this.tasks = this.all.filter(t => (!owner || t.ownerKey === owner) && (!dept || this.deptOf(t) === dept));
    this.multi = new Set(this.tasks.map(t => t.ownerKey)).size > 1; // đang xem nhiều người → hiện tên người chủ trì
    const info = document.getElementById('scopeInfo'); if (info) info.textContent = `${this.tasks.length} nhiệm vụ`;
    // STT hiển thị: 1 = nhiệm vụ mới nhất (STT sheet lớn nhất). STT của sheet chỉ dùng làm khóa sắp xếp.
    this.noOf = new Map([...this.tasks].sort((a, b) => (+b.stt || 0) - (+a.stt || 0)).map((t, i) => [t.id, i + 1]));
    this.renderAll();
  }
  ownerTag(t) { // bảng tới hạn (không có cột Chủ trì): người chủ trì + phòng (tên viết tắt, rê chuột xem tên đầy đủ)
    if (!this.multi) return '';
    const p = this.people.get(t.ownerKey), dep = p && (p.departmentShort || p.departmentName);
    return `<small class="owner-tag"><i class="fa-solid fa-user"></i> ${Utils.esc(t.owner)}${dep ? ` <span class="owner-dept" title="${Utils.esc(p.departmentName)}"><i class="fa-solid fa-building"></i> ${Utils.esc(dep)}</span>` : ''}</small>`;
  }

  /** Mục III của DASHBOARD: thống kê theo người chủ trì (admin, lãnh đạo) */
  renderPersonTable() {
    const groups = new Map();
    this.tasks.forEach(t => { if (!groups.has(t.ownerKey)) groups.set(t.ownerKey, []); groups.get(t.ownerKey).push(t); });
    const sum = { t: 0, o: 0, d: 0, s: 0, r: 0, so: 0, l: 0 }, e = Utils.esc;
    const rows = [...groups].sort((a, b) => (a[1][0].owner || '').localeCompare(b[1][0].owner || '', 'vi')).map(([key, f], i) => {
      const p = this.people.get(key) || {}, n = fn => Utils.count(f, fn);
      const v = { t: f.length, o: n(x => x.status === 'Mở'), d: n(x => x.status === 'Hoàn thành'), s: n(x => x.status === 'Lên lịch'),
        r: n(x => x.reject), so: n(x => this.isSoon(x)), l: n(x => x.status === 'Trễ') };
      Object.keys(sum).forEach(k => sum[k] += v[k]);
      return `<tr><td>${i + 1}</td><td><b>${e(f[0].owner || '(Không rõ)')}</b></td><td>${e(p.departmentName || '—')}</td>
        <td>${v.t}</td><td>${v.o}</td><td>${v.d}</td><td>${v.s}</td><td>${v.r}</td><td>${v.so}</td><td>${v.l}</td></tr>`;
    });
    rows.push(`<tr class="total-row"><td colspan="3">TỔNG CỘNG</td><td>${sum.t}</td><td>${sum.o}</td><td>${sum.d}</td>
      <td>${sum.s}</td><td>${sum.r}</td><td>${sum.so}</td><td>${sum.l}</td></tr>`);
    document.querySelector('#personTable tbody').innerHTML = rows.join('');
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
      byField: Utils.groupBy(t, x => x.field),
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
      k('SẮP ĐẾN HẠN (≤3 ngày)', s.soon, 'warning') + k('TỪ CHỐI HỒ SƠ', s.reject, 'warning') +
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
      options: { responsive: true, maintainAspectRatio: false,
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
   *  Ưu tiên, Lĩnh vực, Reject là dữ liệu của web (sửa trực tiếp, tự lưu); các cột còn lại đồng bộ từ sheet. */
  renderTasks(filter, resetPage = false) {
    if (filter) this.filter = filter;
    if (resetPage) this.page = 1;
    const f = this.filter, q = (f.search || '').toLowerCase();
    const rows = this.tasks.filter(t =>
      (!q || t.task.toLowerCase().includes(q)) &&
      (!f.field || (f.field === '__none__' ? !t.field : t.field === f.field)) && (!f.status || t.status === f.status))
      .sort((a, b) => (+b.stt || 0) - (+a.stt || 0));
    const pg = Utils.paginate(rows, this.page, Utils.pageSize()); this.page = pg.page;
    const fd = d => Utils.formatDate(d), e = Utils.esc, fields = CONFIG.FIELDS.map(x => x[0]);
    document.querySelector('#taskTable tbody').innerHTML = pg.items.length ? pg.items.map(t => `
      <tr data-id="${t.id}">
        <td class="stk-l1">${this.noOf.get(t.id)}</td><td class="stk-l2 col-task">${e(t.task)}</td><td class="lead-only owner-cell">${e(t.owner)}</td>
        <td>${Utils.select('priority', t.priority, CONFIG.PRIORITIES, !t.editable)}</td>
        <td>${Utils.select('field', t.field, fields, !t.editable)}</td>
        <td>${e(t.basis)}</td><td>${e(t.result)}</td><td>${e(t.note)}</td>
        <td class="c"><input type="checkbox" class="reject-cb" aria-label="Reject"${t.reject ? ' checked' : ''}${t.editable ? '' : ' disabled'}></td>
        <td>${fd(t.deadline)}</td><td>${Utils.remaining(t)}</td>
        <td class="c"><button type="button" class="badge status-btn status-${this.statusClass(t.status)}" data-act="detail" title="Xem chi tiết nhiệm vụ">${t.status}</button></td></tr>`).join('')
      : '<tr><td colspan="12" class="empty">Không có nhiệm vụ phù hợp</td></tr>';
    document.getElementById('taskTotal').textContent = `Tổng: ${rows.length}` + (rows.length !== this.tasks.length ? ` (lọc từ ${this.tasks.length})` : '');
    Utils.pager(document.getElementById('taskPager'), pg.page, pg.pages, p => { this.page = p; this.renderTasks(); });
  }

  /** Sửa Ưu tiên / Lĩnh vực / Reject trực tiếp trong bảng, đổi là lưu ngay */
  /** Hộp thoại chi tiết nhiệm vụ (chỉ xem): chia nhóm tiến độ / thời gian / căn cứ – kết quả, không kẻ bảng */
  openDetail(t) {
    const d = document.getElementById('taskDialog'), e = Utils.esc, fd = x => Utils.formatDate(x) || '—';
    const f = CONFIG.FIELDS.find(x => x[0] === t.field), num = Utils.PRIORITY_NUM[t.priority];
    const ST = { 'Hoàn thành': ['st-done', 'fa-circle-check'], 'Mở': ['st-open', 'fa-circle-dot'], 'Trễ': ['st-late', 'fa-triangle-exclamation'],
      'Lên lịch': ['st-sched', 'fa-calendar-check'], 'Thường xuyên': ['st-freq', 'fa-rotate'] }[t.status] || ['st-open', 'fa-circle-dot'];
    const pcls = { 'Rất cao': 'red', 'Cao': 'orange', 'Thường': 'blue', 'Thấp': 'gray' }[t.priority] || 'gray';
    const pct = Math.round((t.progress || 0) * 100), left = Utils.remaining(t);
    const refs = String(t.basis || '').split(/[;\n]+/).map(x => x.trim()).filter(Boolean);
    const chips = [
      t.priority ? `<span class="chip ${pcls}"><i class="fa-solid fa-fire"></i>Ưu tiên: ${num ? num + ' – ' : ''}${e(t.priority)}</span>` : '',
      t.field ? `<span class="chip blue"><i class="fa-solid fa-building-columns"></i>${e(t.field)}${f && f[1] ? ' – ' + e(f[1]) : ''}</span>` : '',
      `<span class="chip ${t.reject ? 'red' : 'gray'}">Reject: ${t.reject ? 'Có' : 'Không'}</span>`
    ].join('');
    const card = (ico, k, v) => `<div class="td-card"><p class="td-k"><i class="fa-regular ${ico}"></i>${k}</p><p class="td-v">${v}</p></div>`;
    d.className = 'td-dlg';
    d.innerHTML = `
      <div class="dlg-head">
        <div class="dlg-ico"><i class="fa-solid fa-clipboard-check"></i></div>
        <div class="grow"><h3>Chi tiết nhiệm vụ</h3><p>Nhiệm vụ #${this.noOf.get(t.id)} · STT trong sheet ${e(t.stt)}${t.owner ? ' · Chủ trì: ' + e(t.owner) : ''}</p></div>
        <span class="st-pill ${ST[0]}"><i class="fa-solid ${ST[1]}"></i>${e(t.status)}</span>
        <button type="button" class="dlg-x" data-close aria-label="Đóng"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="dlg-scroll">
        <div class="td-body"><p class="td-lbl">Nhiệm vụ / văn bản chỉ đạo</p><p class="td-title">${e(t.task)}</p><div class="td-chips">${chips}</div></div>
        <div class="td-prog"><div class="td-card">
          <div class="td-prow"><span>Nhập tiến độ</span><span class="td-pct">${pct}%</span></div>
          <div class="td-bar"><div style="width:${Math.min(100, pct)}%"></div></div>
          <p class="td-done${t.done ? ' yes' : ''}">${t.done ? '<i class="fa-solid fa-check"></i> ' : ''}Đã đánh dấu Done: ${t.done ? 'Có' : 'Không'}</p>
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
          <span class="v">${t.result ? e(t.result) : '<span class="td-muted">Chưa có kết quả</span>'}</span>
          <span class="k"><i class="fa-regular fa-note-sticky"></i>Ghi chú</span>
          <span class="v">${t.note ? e(t.note) : '<span class="td-muted">Chưa có ghi chú</span>'}</span>
        </div>
      </div>
      <div class="dlg-foot"><button type="button" class="b-primary" data-close>Đóng</button></div>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    d.showModal();
  }

  bindTasks() {
    if (this.bound) return; this.bound = true;
    document.querySelector('#taskTable tbody').addEventListener('click', ev => {
      const b = ev.target.closest('[data-act="detail"]') || (Utils.isMobile() && ev.target.closest('td.col-task')); if (!b) return; // điện thoại: bấm tên = xem chi tiết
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
        <tr><td>${i + 1}</td><td>${Utils.esc(t.task)}${this.ownerTag(t)}</td><td>${Utils.esc(t.basis)}</td>
        <td>${Utils.esc(t.priority)}</td><td>${Utils.esc(t.field)}</td>
        <td>${Math.abs(t.daysLeft)} ngày</td><td>${Utils.formatDate(t.deadline)}</td></tr>`).join('')
        : `<tr><td colspan="7" class="empty">${empty}</td></tr>`;
    };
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

  statusClass(s) { return { 'Mở': 'open', 'Hoàn thành': 'done', 'Trễ': 'late', 'Lên lịch': 'sched', 'Thường xuyên': 'freq' }[s] || 'open'; }
  priorityClass(p) { return { 'Rất cao': 'very-high', 'Cao': 'high', 'Thường': 'normal', 'Thấp': 'low' }[p] || 'normal'; }
}
