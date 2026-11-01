// js/cts.js — CA Dashboard (thống kê), Chứng Thư Số (bảng + thêm/sửa/xóa + dropdown sửa trực tiếp), Biên bản bàn giao
const CTS_FORM = [ // [trường, nhãn, kiểu]. Mã biên bản không nhập: tự sinh (minutes.js)
  ['name', 'Tên chứng thư số *', 'text'], ['device', 'Mã thiết bị', 'text'], ['code', 'Mã CTS', 'text'],
  ['issuer', 'Đơn vị cấp', 'select'], ['doc', 'Số văn bản đề nghị', 'text'],
  ['received', 'Thời gian nhận', 'date'], ['handover', 'Thời gian bàn giao', 'date'],
  ['manager', 'Đơn vị quản lý CTS', 'manager'], ['type', 'Loại thiết bị', 'select'],
  ['state', 'Tình trạng', 'select'], ['hstate', 'Thay đổi về bàn giao', 'select'], ['password', 'Mật khẩu thiết bị', 'text'], ['note', 'Ghi chú', 'textarea']
];

class CTSManager {
  constructor(api) { this.api = api; this.rows = []; this.charts = {}; this.page = 1; this.minPage = 1; this.sel = new Set(); this.units = []; this.noOf = new Map(); this.bound = false; this.minBound = false; }

  async load() {
    try {
      this.rows = Minutes.fill(await this.api.getCTS(), Utils.iso(new Date())); this.rank();
      const has = id => document.getElementById(id);
      if (has('ctsKpis')) { this.renderStats(); this.renderLists(); }                       // ca.html
      if (has('ctsTable')) { this.units = await this.api.list('units'); this.fillFilters(); this.renderTable(); this.bind(); }          // certs.html
      if (has('minTable')) { this.renderMinutes(); this.bindMinutes(); }                     // minutes.html
      Utils.showError('');
    } catch (err) {
      console.error(err);
      Utils.showError('Lỗi tải dữ liệu CTS: ' + err.message);
    }
  }

  /** STT hiển thị: 1 = chứng thư mới nhất (id lớn nhất). id (STT sheet) chỉ dùng làm khóa. */
  rank() { this.noOf = new Map([...this.rows].sort((a, b) => b.id - a.id).map((r, i) => [r.id, i + 1])); }

  fd(s) { return Utils.formatDate(Utils.parseDate(s)); }

  // ===== Thống kê (ca.html) =====
  renderStats() {
    const r = this.rows, n = f => Utils.count(r, f), k = Utils.kpiCard;
    document.getElementById('ctsKpis').innerHTML =
      k('TỔNG SỐ CTS', r.length) + k('ĐÃ ĐỀ NGHỊ', n(x => x.state === 'ĐÃ ĐỀ NGHỊ')) +
      k('ĐÃ NHẬN VỀ', n(x => x.state === 'ĐÃ NHẬN VỀ'), 'highlight') +
      k('ĐÃ BÀN GIAO', n(x => x.hstate === 'ĐÃ BÀN GIAO'), 'success') +
      k('ĐANG LƯU TRỮ', n(x => x.hstate === 'ĐANG LƯU TRỮ')) +
      k('CHỜ THU HỒI', n(x => x.hstate === 'CHỜ THU HỒI'), 'warning') +
      k('ĐÃ THU HỒI', n(x => x.hstate === 'ĐÃ THU HỒI'), 'danger');

    const group = x => x.type.includes('MẬT') ? 'CTS mã hóa' : x.type === 'SIMPKI' ? 'SIMPKI'
      : x.type === 'CTS CÁ NHÂN' ? 'CTS cá nhân' : x.type === 'CTS TỔ CHỨC' ? 'CTS tổ chức' : 'Khác';
    const byType = Utils.groupBy(r, group);
    document.getElementById('ctsTypeCards').innerHTML =
      ['CTS mã hóa', 'SIMPKI', 'CTS cá nhân', 'CTS tổ chức'].map(t => k(t.toUpperCase(), byType[t] || 0)).join('');

    Object.values(this.charts).forEach(c => c.destroy());
    const byH = Utils.groupBy(r, x => x.hstate);
    this.charts.h = new Chart(document.getElementById('chartCtsState'), {
      type: 'doughnut',
      data: { labels: Object.keys(byH), datasets: [{ data: Object.values(byH), backgroundColor: ['#27ae60', '#3c78d8', '#f39c12', '#c0392b', '#95a5a6'] }] },
      options: { responsive: true, maintainAspectRatio: false }
    });
    const byM = Utils.groupBy(r, x => x.manager.replace('ỦY BAN NHÂN DÂN ', 'UBND '));
    const top = Object.entries(byM).sort((a, b) => b[1] - a[1]).slice(0, 10);
    this.charts.m = new Chart(document.getElementById('chartCtsManager'), {
      type: 'bar',
      data: { labels: top.map(x => x[0]), datasets: [{ label: 'Số CTS', data: top.map(x => x[1]), backgroundColor: '#3c78d8' }] },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
        scales: { y: { ticks: { callback(v) { const t = this.getLabelForValue(v); return t.length > 30 ? t.slice(0, 29) + '…' : t; } } } } } // tên dài: rút gọn, rê chuột xem đủ
    });
  }

  renderLists() {
    const list = (id, rows, cols, empty) => {
      document.querySelector(id + ' tbody').innerHTML = rows.length
        ? rows.map((x, i) => `<tr><td>${i + 1}</td>${cols.map(c => `<td>${Utils.esc(c(x))}</td>`).join('')}</tr>`).join('')
        : `<tr><td colspan="${cols.length + 1}" class="empty">${empty}</td></tr>`;
    };
    list('#revokeTable', this.rows.filter(x => x.hstate === 'CHỜ THU HỒI'),
      [x => x.name, x => x.device, x => x.type, x => x.doc, x => this.fd(x.received)], 'Không có chứng thư chờ thu hồi');
    list('#pendingTable', this.rows.filter(x => x.state === 'CHỜ CẤP PHÁT'),
      [x => x.name, x => x.manager, x => x.type, x => x.doc, x => x.issuer], 'Không có chứng thư chờ cấp phát');
  }

  // ===== Bảng chứng thư (certs.html) =====
  fillFilters() {
    const opts = (id, fn) => {
      const sel = document.getElementById(id), cur = sel.value;
      sel.length = 1;
      [...new Set(this.rows.map(fn).filter(Boolean))].sort().forEach(v => sel.add(new Option(v, v)));
      sel.value = cur;
    };
    opts('ctsState', x => x.state); opts('ctsHState', x => x.hstate);
    opts('ctsType', x => x.type); opts('ctsManager', x => x.manager);
  }

  filtered() {
    const v = id => document.getElementById(id).value, q = v('ctsSearch').toLowerCase().trim();
    return this.rows.filter(x =>
      (!q || [x.name, x.device, x.code, x.doc, x.minutes, x.manager].some(s => (s || '').toLowerCase().includes(q))) &&
      (!v('ctsState') || x.state === v('ctsState')) && (!v('ctsHState') || x.hstate === v('ctsHState')) &&
      (!v('ctsType') || x.type === v('ctsType')) && (!v('ctsManager') || x.manager === v('ctsManager')))
      .sort((a, b) => b.id - a.id); // mới nhất lên đầu
  }

  renderTable(resetPage = false) {
    if (resetPage) this.page = 1;
    const f = this.filtered(), pg = Utils.paginate(f, this.page, Utils.pageSize()), e = Utils.esc, sel = Utils.select;
    this.page = pg.page;
    document.querySelector('#ctsTable tbody').innerHTML = pg.items.length ? pg.items.map(x => {
      const on = this.sel.has(x.id);
      return `<tr data-id="${x.id}"${on ? ' class="selected"' : ''}>
      <td class="c"><input type="checkbox" class="row-cb" aria-label="Chọn thiết bị"${on ? ' checked' : ''}${x.minutes ? '' : ' disabled title="Chưa có mã biên bản (thiếu số văn bản, đơn vị quản lý, loại thiết bị, hoặc thiết bị đang chờ/đã thu hồi)"'}></td>
      <td>${this.noOf.get(x.id)}</td><td class="cts-name">${e(x.name)}</td><td>${e(x.device)}</td>
      <td>${sel('type', x.type, CONFIG.DROPDOWNS.type)}</td><td>${e(x.manager)}</td><td>${e(x.doc)}</td>
      <td>${this.fd(x.received)}</td><td>${this.fd(x.handover)}</td><td${x.pending ? ' class="pend" title="Mã tạm theo ngày hôm nay: thiết bị chưa có ngày bàn giao, sẽ tự điền khi xuất biên bản"' : ''}>${e(x.minutes)}</td>${this.pwCell(x)}
      <td>${sel('state', x.state, CONFIG.DROPDOWNS.state)}</td><td>${sel('hstate', x.hstate, CONFIG.DROPDOWNS.hstate)}</td>
      <td class="actions stk-r">
        <button class="icon-act" data-act="detail" title="Xem chi tiết"><i class="fa-solid fa-eye"></i></button>
        <button class="icon-act" data-act="export" title="${x.minutes ? 'Xuất biên bản ' + e(x.minutes) + ' (chọn cả nhóm)' : 'Chưa có mã biên bản'}"${x.minutes ? '' : ' disabled'}><i class="fa-solid fa-file-word"></i></button>
        <button class="icon-act" data-act="edit" title="Sửa"><i class="fa-solid fa-pen"></i></button>
        <button class="icon-act danger" data-act="del" title="Xóa"><i class="fa-solid fa-trash"></i></button></td></tr>`;
    }).join('') : '<tr><td colspan="14" class="empty">Không tìm thấy chứng thư phù hợp</td></tr>';
    document.getElementById('ctsTotal').textContent = `Tổng: ${f.length}` + (f.length !== this.rows.length ? ` (lọc từ ${this.rows.length})` : '');
    Utils.pager(document.getElementById('ctsPager'), pg.page, pg.pages, p => { this.page = p; this.renderTable(); });
    this.updateSelBar(); this.renderPwHead();
  }

  // ===== Mật khẩu thiết bị: admin / người phụ trách lĩnh vực Chứng thư số luôn thấy; người khác hiện ******, nhập admin_key (bấm tiêu đề cột "Mật khẩu") mới hiện =====
  pwCell(x) { // server chỉ gửi mật khẩu thật khi được xem
    if (x.password) return `<td class="pw">${Utils.esc(x.password)}</td>`;
    return `<td class="pw masked">${x.hasPassword ? '******' : ''}</td>`;
  }

  renderPwHead() {
    const b = document.getElementById('pwToggle'); if (!b) return;
    const duty = KeyGate.byDuty(), on = KeyGate.unlocked(), timed = on && !duty && !CONFIG.DEMO;
    b.classList.toggle('on', on && !duty); b.classList.toggle('duty', duty);
    b.innerHTML = duty ? 'Mật khẩu' : `<i class="fa-solid ${on ? 'fa-lock-open' : 'fa-lock'}"></i> Mật khẩu${timed ? ` <small>${KeyGate.remainText()}</small>` : ''}`;
    b.title = duty ? 'Bạn là quản trị viên hoặc phụ trách lĩnh vực Chứng thư số: mật khẩu thiết bị luôn hiện'
      : on ? 'Đang hiện mật khẩu thiết bị — bấm để khóa lại' : 'Bấm và nhập admin_key để xem mật khẩu thiết bị';
    clearInterval(this.pwTick);
    if (timed) this.pwTick = setInterval(() => { const s = b.querySelector('small'); if (s) s.textContent = KeyGate.remainText(); }, 1000);
  }

  // ===== Chọn thiết bị để xuất biên bản =====
  /** Giống onEdit của sheet cũ: chỉ chọn được MỘT nhóm mã biên bản tại một thời điểm.
   *  Tick 1 thiết bị → bỏ chọn mọi nhóm cũ, chọn cả nhóm cùng mã (kể cả ở trang khác/đang bị lọc ẩn).
   *  Bỏ tick 1 thiết bị → bỏ chọn hết. Thiết bị chưa có mã biên bản không chọn được. Lưu theo ID nên không mất khi chuyển trang. */
  toggle(id, on) {
    const r = this.rows.find(x => x.id === id);
    this.sel.clear();
    if (on && r.minutes) this.rows.filter(x => x.minutes === r.minutes).forEach(x => this.sel.add(x.id));
    this.renderTable();
  }

  updateSelBar() {
    const n = this.sel.size, b = document.getElementById('ctsExport');
    b.disabled = !n; b.innerHTML = `<i class="fa-solid fa-file-word"></i> Xuất biên bản${n ? ` (${n})` : ''}`;
    document.getElementById('ctsClear').hidden = !n;
  }

  exportSelected() {
    const rows = this.rows.filter(r => this.sel.has(r.id));
    if (!rows.length) return Utils.showError('Chưa chọn thiết bị nào: tick vào một thiết bị của biên bản cần xuất.');
    return this.exportDocFor(rows[0].minutes, rows);
  }

  // ===== Biên bản bàn giao (minutes.html) =====
  renderMinutes(resetPage = false) {
    if (resetPage) this.minPage = 1;
    const q = document.getElementById('minSearch').value.toLowerCase().trim(), all = Minutes.group(this.rows).filter(g => g.rows.some(r => r.handover)); // chưa có ngày bàn giao = chưa xuất biên bản, không đưa vào thư mục
    const rankOf = new Map(all.map((g, i) => [g.code, i + 1])); // STT cố định: 1 = biên bản mới nhất
    const g = all.filter(x => !q || x.code.toLowerCase().includes(q) || x.manager.toLowerCase().includes(q));
    const pg = Utils.paginate(g, this.minPage, Utils.pageSize()), e = Utils.esc;
    this.minPage = pg.page;
    document.querySelector('#minTable tbody').innerHTML = pg.items.length ? pg.items.map(x => `
      <tr data-code="${e(x.code)}"><td>${rankOf.get(x.code)}</td><td><b>${e(x.code)}</b></td><td>${e(x.manager)}</td>
      <td>${e(x.types.join(', '))}</td><td class="c">${x.rows.length}</td><td>${this.fd(x.date)}</td>
      <td class="actions"><button class="btn small" data-act="export"><i class="fa-solid fa-file-word"></i> Xuất biên bản</button></td></tr>`).join('')
      : '<tr><td colspan="7" class="empty">Không có biên bản phù hợp</td></tr>';
    document.getElementById('minTotal').textContent = `Tổng: ${g.length}` + (g.length !== all.length ? ` (lọc từ ${all.length})` : '');
    Utils.pager(document.getElementById('minPager'), pg.page, pg.pages, p => { this.minPage = p; this.renderMinutes(); });
  }

  bindMinutes() {
    if (this.minBound) return; this.minBound = true;
    document.querySelector('#minTable tbody').addEventListener('click', ev => {
      const b = ev.target.closest('[data-act="export"]'); if (b) this.exportMinutes(b.closest('tr').dataset.code);
    });
  }

  async exportDocFor(code, rows) {
    try {
      const { name, filled } = await this.api.exportMinutes(code, rows);
      Utils.showError(''); Utils.toast(`Đã xuất ${name} (${rows.length} thiết bị)` + (filled ? ` · đã điền ngày bàn giao hôm nay cho ${filled} thiết bị` : ''));
      if (filled) await this.load(); // lấy lại dữ liệu: ngày bàn giao mới điền
    } catch (err) { Utils.showError('Không xuất được biên bản: ' + err.message); }
  }

  exportMinutes(code) { this.exportDocFor(code, this.rows.filter(r => r.minutes === code)); } // trang Biên bản: xuất cả nhóm

  // ===== Thêm / sửa / xóa =====
  bind() {
    if (this.bound) return; this.bound = true;
    const tb = document.querySelector('#ctsTable tbody'), $ = id => document.getElementById(id);
    tb.addEventListener('change', ev => {
      const cb = ev.target.closest('.row-cb');
      if (cb) { this.toggle(+cb.closest('tr').dataset.id, cb.checked); return; }
      const s = ev.target.closest('.cell-select'); if (!s) return;   // sửa trực tiếp bằng dropdown
      this.patch(+s.closest('tr').dataset.id, { [s.dataset.field]: s.value });
    });
    tb.addEventListener('click', ev => {
      if (Utils.isMobile() && ev.target.closest('td.cts-name')) return this.openDetail(this.rows.find(r => r.id === +ev.target.closest('tr').dataset.id)); // điện thoại: bấm tên = xem chi tiết
      const b = ev.target.closest('[data-act]'); if (!b) return;
      const row = this.rows.find(r => r.id === +b.closest('tr').dataset.id);
      if (b.dataset.act === 'detail') this.openDetail(row);
      else if (b.dataset.act === 'edit') this.openForm(row);
      else if (b.dataset.act === 'del') this.remove(row);
      else { this.sel = new Set(this.rows.filter(r => r.minutes === row.minutes).map(r => r.id)); this.renderTable(); this.exportSelected(); } // chọn cả nhóm rồi xuất
    });
    $('ctsAdd').addEventListener('click', () => this.openForm());
    $('pwToggle').addEventListener('click', async () => {
      if (KeyGate.byDuty()) return; // luôn hiện, không có gì để khóa/mở
      try { if (KeyGate.unlocked()) await KeyGate.lock(); else await KeyGate.prompt(); }
      catch (err) { Utils.showError(err.message); }
    });
    $('ctsExport').addEventListener('click', () => this.exportSelected());
    $('ctsClear').addEventListener('click', () => { this.sel.clear(); this.renderTable(); });
  }

  refreshAfterChange(resetPage) { Minutes.fill(this.rows, Utils.iso(new Date())); this.rank(); this.fillFilters(); this.renderTable(resetPage); } // mã biên bản phụ thuộc cả lô → sinh lại

  async patch(id, data) {
    try {
      await this.api.updateCTS(id, data);
      Object.assign(this.rows.find(r => r.id === id), data);
      this.refreshAfterChange(); Utils.showError('');
    } catch (err) { Utils.showError('Không lưu được: ' + err.message); this.renderTable(); } // trả dropdown về giá trị cũ
  }

  async remove(row) {
    if (!await Dlg.confirm(`Xóa chứng thư "${row.name}" (${row.device || 'không có mã TB'})?\nThao tác này không hoàn tác được.`)) return;
    try {
      await this.api.deleteCTS(row.id);
      this.rows = this.rows.filter(r => r.id !== row.id); this.sel.delete(row.id);
      this.refreshAfterChange(); Utils.showError('');
    } catch (err) { Utils.showError('Không xóa được: ' + err.message); }
  }

  /** Xem chi tiết một chứng thư (chỉ đọc); nút Sửa mở form sửa */
  openDetail(row) {
    const d = document.getElementById('ctsDialog'), e = Utils.esc;
    const val = ([k, , type]) => k === 'password' ? (row.password || (row.hasPassword ? '******' : '')) : type === 'date' ? this.fd(row[k]) : row[k];
    const items = [['_no', 'TT'], ...CTS_FORM.slice(0, 7), ['minutes', 'Mã biên bản'], ...CTS_FORM.slice(7)]
      .map(f => [f[1].replace(' *', ''), f[0] === '_no' ? this.noOf.get(row.id) : val(f)]);
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button>
      <h3>Chi tiết chứng thư số</h3>
      <dl class="detail-grid">${items.map(([k, v]) => `<dt>${e(k)}</dt><dd>${v ? e(v) : '<span class="muted">—</span>'}</dd>`).join('')}</dl>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Đóng</button><button type="button" class="btn" data-edit><i class="fa-solid fa-pen"></i> Sửa</button></div>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    d.querySelector('[data-edit]').onclick = () => { d.close(); this.openForm(row); };
    d.showModal();
  }

  openForm(row) {
    const d = document.getElementById('ctsDialog'), v = row || {};
    const input = ([k, label, type]) => {
      if (type === 'select') return `<label>${label}<select name="${k}"><option value=""></option>${[...new Set([...CONFIG.DROPDOWNS[k], v[k]].filter(Boolean))]
        .map(o => `<option${o === v[k] ? ' selected' : ''}>${Utils.esc(o)}</option>`).join('')}</select></label>`;
      if (type === 'textarea') return `<label class="wide">${label}<textarea name="${k}" rows="2">${Utils.esc(v[k] || '')}</textarea></label>`;
      if (type === 'manager') return `<label>${label}<input name="manager" type="text" value="${Utils.esc(v.manager || '')}" placeholder="Gõ tên đơn vị, gợi ý hiện theo chữ đã gõ">
        <small class="hint-new" hidden>Đơn vị mới: sẽ tự thêm vào danh mục khi lưu</small></label>`;
      if (k === 'password' && !KeyGate.unlocked()) return `<label>${label}<span class="pw-locked"><input name="password" type="text" value="${v.hasPassword ? '******' : ''}" disabled>
        <button type="button" class="btn ghost small" data-unlock title="Nhập admin_key để xem và sửa mật khẩu"><i class="fa-solid fa-lock"></i> Mở khóa</button></span></label>`;
      const val = type === 'date' ? Utils.iso(v[k]) : (v[k] || '');
      return `<label>${label}<input name="${k}" type="${type}" value="${Utils.esc(val)}"${k === 'name' ? ' required' : ''}></label>`;
    };
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button>
      <form><h3>${row ? 'Sửa chứng thư số' : 'Thêm chứng thư số'}</h3>
      <div class="form-grid">${CTS_FORM.map(input).join('')}</div>
      <p class="hint"><i class="fa-solid fa-circle-info"></i> Mã biên bản bàn giao tự sinh từ số văn bản, ngày bàn giao (chưa có thì lấy ngày hôm nay, tự điền khi xuất biên bản) và đơn vị quản lý.</p>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn">Lưu</button></div></form>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    const mi = d.querySelector('[name="manager"]'), hint = d.querySelector('.hint-new'), lc = x => x.normalize('NFC').toLowerCase();
    const isNew = () => { const t = mi.value.trim().replace(/\s+/g, ' '); return !!t && !this.units.some(u => lc(u.name) === lc(t)); };
    Utils.suggest(mi, () => this.units.map(u => u.name), () => { hint.hidden = !isNew(); });
    hint.hidden = !isNew();
    const ub = d.querySelector('[data-unlock]');
    if (ub) ub.onclick = async () => { // mở khóa ngay trong hộp sửa: lấy mật khẩu thật của chứng thư này, không mất chỗ đang gõ
      if (!KeyGate.unlocked() && !await KeyGate.prompt()) return;
      try {
        const cur = row ? (await this.api.getCTS()).find(r => r.id === row.id) : null;
        const pi = d.querySelector('[name="password"]');
        pi.value = cur ? cur.password || '' : ''; pi.disabled = false; ub.remove(); pi.focus();
        if (cur) row.password = cur.password;
      } catch (err) { Dlg.alert('Không lấy được mật khẩu: ' + err.message); }
    };
    d.querySelector('form').onsubmit = async ev => {
      ev.preventDefault();
      const data = Object.fromEntries(new FormData(ev.target)); data.name = data.name.trim(); // chưa mở khóa: ô mật khẩu bị khóa nên không gửi, server giữ nguyên
      data.manager = (data.manager || '').replace(/\s+/g, ' ').trim(); // gộp khoảng trắng thừa trong tên đơn vị
      try {
        if (row) { await this.api.updateCTS(row.id, data); Object.assign(row, data); }
        else this.rows.push(await this.api.createCTS(data));
        this.units = await this.api.list('units');
        d.close(); this.refreshAfterChange(!row); Utils.showError('');
      } catch (err) { Dlg.alert('Không lưu được: ' + err.message); }
    };
    d.showModal();
  }
}
