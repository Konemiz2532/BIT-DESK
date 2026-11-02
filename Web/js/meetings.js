// js/meetings.js — trang Lịch họp: lịch tuần / danh sách, đăng ký cuộc họp (đặt phòng họp, chọn chủ trì, thành phần), sửa / dời / hủy,
// đề nghị chuẩn bị họp (mở phiếu đề nghị đã điền sẵn). Quy tắc (trùng phòng, họp riêng tư, quyền) nằm ở server/meetings.js.
const MEET_COLORS = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#db2777', '#0891b2']; // màu theo phòng họp (thứ tự trong danh mục)
const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

class MeetingPage {
  constructor(api) {
    this.api = api; this.rows = []; this.meta = null; this.bound = false;
    let v = 'week'; try { v = localStorage.getItem('meetView') || 'week'; } catch { /* bỏ qua */ }
    this.view = v; this.week = MeetingPage.monday(new Date()); this.range = 'next';
  }
  static iso(d) { return Utils.iso(d); }
  static monday(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
  static add(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
  static dmy(s) { return s.split('-').reverse().join('/'); }

  async load() {
    try {
      this.meta = this.meta || await this.api.req('GET', '/api/meetings/meta');
      const today = new Date(), [from, to] = this.view === 'week' ? [this.week, MeetingPage.add(this.week, 6)]
        : this.range === 'past' ? [MeetingPage.add(today, -365), MeetingPage.add(today, -1)] : [today, MeetingPage.add(today, 365)];
      this.rows = await this.api.req('GET', `/api/meetings?from=${MeetingPage.iso(from)}&to=${MeetingPage.iso(to)}`);
      this.fillRooms(); this.render(); this.bind(); Utils.showError('');
      const q = new URLSearchParams(location.search); // đến từ thông báo: meetings.html?id=12
      if (q.has('id') && !this.opened) { this.opened = true; this.openDetail(+q.get('id')); }
    } catch (err) { console.error(err); Utils.showError('Lỗi tải lịch họp: ' + err.message); }
  }
  color(x) { const i = this.meta.rooms.findIndex(r => r.id === x.room_id); return x.location_kind === 'room' && i >= 0 ? MEET_COLORS[i % MEET_COLORS.length] : '#64748b'; }
  fillRooms() {
    const sel = document.getElementById('meetRoom'), cur = sel.value;
    sel.innerHTML = '<option value="">Mọi địa điểm</option>' + this.meta.rooms.map(r => `<option value="${r.id}"${String(r.id) === cur ? ' selected' : ''}>${Utils.esc(r.name)}</option>`).join('')
      + `<option value="online"${cur === 'online' ? ' selected' : ''}>Trực tuyến</option><option value="other"${cur === 'other' ? ' selected' : ''}>Địa điểm khác</option>`;
    document.getElementById('meetRooms').hidden = !this.meta.admin;
  }
  filtered() {
    const $ = id => document.getElementById(id), room = $('meetRoom').value, mine = $('meetWho').value === 'mine', q = Utils.fold($('meetSearch').value);
    return this.rows.filter(x => (!room || (room === 'online' || room === 'other' ? x.location_kind === room : String(x.room_id) === room && x.location_kind === 'room'))
      && (!mine || x.mine) && (this.view === 'week' ? x.status === 'active' : this.range === 'cancelled' ? x.status === 'cancelled' : x.status === 'active')
      && (!q || Utils.fold([x.title, x.place, x.chair_name, (x.people_names || []).join(' ')].join(' ')).includes(q)));
  }
  /** Sắp tới / Đang họp / Đã qua / Đã hủy */
  stateOf(x) {
    if (x.status === 'cancelled') return ['Đã hủy', 'st-cancel'];
    const now = new Date(), d = MeetingPage.iso(now), t = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (x.day < d || (x.day === d && x.end <= t)) return ['Đã qua', 'st-prep'];
    if (x.day === d && x.start <= t) return ['Đang họp', 'st-run'];
    return ['Sắp tới', 'st-open'];
  }
  pill(x) { const [t, c] = this.stateOf(x); return `<span class="st-pill sm ${c}">${t}</span>`; }

  render() {
    const $ = id => document.getElementById(id), e = Utils.esc, list = this.filtered(), week = this.view === 'week';
    $('meetWeekNav').hidden = !week; $('meetRange').hidden = week;
    document.querySelectorAll('#meetViews [data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === this.view));
    $('meetWeekLabel').textContent = `${Utils.formatDate(this.week)} – ${Utils.formatDate(MeetingPage.add(this.week, 6))}`;
    $('meetWeek').hidden = !week; $('meetListWrap').hidden = week;
    if (week) {
      const today = MeetingPage.iso(new Date());
      $('meetWeek').innerHTML = [0, 1, 2, 3, 4, 5, 6].map(i => {
        const d = MeetingPage.add(this.week, i), ds = MeetingPage.iso(d), items = list.filter(x => x.day === ds);
        return `<div class="mw-day${ds === today ? ' today' : ''}${i > 4 ? ' weekend' : ''}"><div class="mw-head"><b>${DOW[d.getDay()]}</b> ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}</div>
          ${items.map(x => `<button type="button" class="mw-item${x.full ? '' : ' masked'}" data-id="${x.id}" style="--c:${this.color(x)}">
            <span class="t">${x.start}–${x.end}</span><b>${e(x.title)}</b><span class="p"><i class="fa-solid fa-location-dot"></i> ${e(x.place)}</span>${x.chair_name ? `<span class="p"><i class="fa-solid fa-user-tie"></i> ${e(x.chair_name)}</span>` : ''}</button>`).join('')
          || '<span class="mw-empty">—</span>'}</div>`;
      }).join('');
    } else {
      document.querySelector('#meetTable tbody').innerHTML = list.length ? list.map(x => `<tr data-id="${x.id}">
        <td>${DOW[Utils.parseDate(x.day).getDay()]}, ${MeetingPage.dmy(x.day)}</td><td>${x.start}–${x.end}</td>
        <td class="pkg-name meet-title"><b>${e(x.title)}</b>${x.private ? ' <span class="badge s-info"><i class="fa-solid fa-lock"></i> Riêng tư</span>' : ''}${x.cancel_note ? `<span class="pkg-sub">Lý do hủy: ${e(x.cancel_note)}</span>` : ''}</td>
        <td><span class="meet-dot" style="--c:${this.color(x)}"></span>${e(x.place)}</td><td>${e(x.chair_name || '—')}</td><td>${this.pill(x)}</td></tr>`).join('')
        : `<tr><td colspan="6" class="empty">Không có cuộc họp nào</td></tr>`;
    }
    $('meetTotal').textContent = `${list.length} cuộc họp`;
  }
  bind() {
    if (this.bound) return; this.bound = true;
    const $ = id => document.getElementById(id), reload = () => this.load();
    ['meetRoom', 'meetWho', 'meetSearch'].forEach(id => $(id).addEventListener('input', () => this.render()));
    $('meetViews').addEventListener('click', ev => { const b = ev.target.closest('[data-view]'); if (!b) return; this.view = b.dataset.view; try { localStorage.setItem('meetView', this.view); } catch { /* bỏ qua */ } reload(); });
    $('meetRange').addEventListener('input', () => { this.range = $('meetRange').value; reload(); });
    $('meetPrev').onclick = () => { this.week = MeetingPage.add(this.week, -7); reload(); };
    $('meetNext').onclick = () => { this.week = MeetingPage.add(this.week, 7); reload(); };
    $('meetToday').onclick = () => { this.week = MeetingPage.monday(new Date()); reload(); };
    $('meetWeek').addEventListener('click', ev => { const b = ev.target.closest('[data-id]'); if (b) this.openDetail(+b.dataset.id); });
    document.querySelector('#meetTable tbody').addEventListener('click', ev => { const tr = ev.target.closest('tr[data-id]'); if (tr) this.openDetail(+tr.dataset.id); });
    $('meetAdd').onclick = () => this.openForm(null);
    $('meetRooms').onclick = () => this.openRooms();
  }

  // ===== Chi tiết =====
  async openDetail(id) {
    const d = document.getElementById('meetDialog'), e = Utils.esc;
    let x; try { x = await this.api.req('GET', `/api/meetings/${id}`); } catch (err) { return Dlg.alert(err.message); }
    const card = (ico, k, v) => `<div class="td-card"><p class="td-k"><i class="fa-solid ${ico}"></i>${k}</p><p class="td-v">${v}</p></div>`, [st, sc] = this.stateOf(x);
    const future = x.status === 'active' && st !== 'Đã qua';
    d.className = 'td-dlg meet-dlg';
    d.innerHTML = `
      <div class="dlg-head">
        <div class="dlg-ico" style="background:${this.color(x)}1a;color:${this.color(x)}"><i class="fa-solid fa-calendar-days"></i></div>
        <div class="grow"><h3>${e(x.title)}</h3><p>${DOW[Utils.parseDate(x.day).getDay()]}, ${MeetingPage.dmy(x.day)} · ${x.start}–${x.end}${x.private ? ' · <i class="fa-solid fa-lock"></i> Họp riêng tư' : ''}</p></div>
        <span class="st-pill ${sc}">${st}</span>
        <button type="button" class="dlg-x" data-close aria-label="Đóng"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="dlg-scroll">
        ${x.status === 'cancelled' ? `<p class="prop-note"><i class="fa-solid fa-ban"></i> Cuộc họp đã hủy${x.cancel_note ? '. Lý do: ' + e(x.cancel_note) : ''}.</p>` : ''}
        <div class="td-info">
          ${card('fa-clock', 'Thời gian', `${x.start}–${x.end}<small> · ${MeetingPage.dmy(x.day)}</small>`)}
          ${card('fa-location-dot', 'Địa điểm', e(x.place))}
          ${x.full ? card('fa-user-tie', 'Chủ trì', e(x.chair_name || '—')) + card('fa-users', 'Số người dự kiến', x.people || '—') : ''}
        </div>
        ${x.full ? `<div class="td-rows">
          <span class="k"><i class="fa-solid fa-user-group"></i>Thành phần</span><span class="v">${x.people_names.length ? x.people_names.map(n => `<span class="ref">${e(n)}</span>`).join('') : '<span class="td-muted">—</span>'}</span>
          <span class="k"><i class="fa-solid fa-user-plus"></i>Khách mời</span><span class="v">${x.guests ? e(x.guests) : '<span class="td-muted">—</span>'}</span>
          <span class="k"><i class="fa-regular fa-file-lines"></i>Nội dung</span><span class="v">${x.content ? e(x.content) : '<span class="td-muted">—</span>'}</span>
          <span class="k"><i class="fa-solid fa-paperclip"></i>File</span><span class="v">${TaskTracker.prototype.fileLinks({ files: x.files }, '') || '<span class="td-muted">Không có</span>'}<span class="att-box meet-more"></span></span>
          <span class="k"><i class="fa-solid fa-file-pen"></i>Chuẩn bị</span><span class="v">${x.proposals.length ? x.proposals.map(q => `<a class="meet-prop" href="proposals.html?id=${q.id}">Phiếu #${q.id} · ${e(q.status_name)}</a>`).join('') : '<span class="td-muted">Chưa có phiếu đề nghị chuẩn bị</span>'}</span>
        </div>
        <p class="pkg-meta">Đăng ký bởi ${e(x.created_by_name)} · ${new Date(x.created_at).toLocaleString('vi-VN')}</p>`
        : '<p class="prop-note"><i class="fa-solid fa-lock"></i> Họp riêng tư: chỉ người trong cuộc xem được nội dung. Phòng / địa điểm đang bận trong khung giờ này.</p>'}
      </div>
      <div class="dlg-foot">
        ${x.editable ? '<button type="button" class="b-ghost danger-text" data-cancel><i class="fa-solid fa-ban"></i> Hủy họp</button><button type="button" class="b-ghost" data-edit><i class="fa-solid fa-pen"></i> Sửa / dời lịch</button>' : ''}
        ${x.full && future ? '<a class="b-primary" href="proposals.html?meeting=' + x.id + '"><i class="fa-solid fa-file-pen"></i> Đề nghị chuẩn bị họp</a>' : ''}
        <button type="button" class="b-ghost" data-close>Đóng</button></div>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    const ed = d.querySelector('[data-edit]'); if (ed) ed.onclick = () => { d.close(); this.openForm(x); };
    const cc = d.querySelector('[data-cancel]'); if (cc) cc.onclick = () => this.cancel(x, d);
    const more = d.querySelector('.meet-more');
    if (more && x.status === 'active' && (x.mine || x.editable)) {
      more.innerHTML = '<label class="btn ghost small att-add"><i class="fa-solid fa-paperclip"></i> Thêm file<input type="file" multiple hidden accept=".doc,.docx,.xls,.xlsx,.pdf,.zip,.jpg,.jpeg,.png,.gif,.webp"></label>';
      more.addEventListener('change', async ev => {
        const bad = []; for (const f of ev.target.files) { try { await this.upload(x.id, f); } catch (err) { bad.push(`${f.name}: ${err.message}`); } }
        if (bad.length) Dlg.alert('Không tải lên được:\n' + bad.join('\n'));
        this.openDetail(x.id);
      });
    } else if (more) more.remove();
    if (!d.open) d.showModal();
  }
  upload(id, file) { return file.arrayBuffer().then(buf => this.api.req('POST', `/api/meetings/${id}/files?slot=&name=${encodeURIComponent(file.name)}`, buf)); }
  async cancel(x, d) {
    const note = await Dlg.prompt(`Hủy cuộc họp "${x.title}" (${x.start}–${x.end} ${MeetingPage.dmy(x.day)})? Người trong cuộc và người đang chuẩn bị họp sẽ được báo. Lý do (không bắt buộc):`,
      { title: 'Hủy họp', ok: 'Hủy họp', danger: true });
    if (note === null) return;
    try { await this.api.req('POST', `/api/meetings/${x.id}/cancel`, { note }); d.close(); Utils.toast('Đã hủy cuộc họp'); await this.load(); } catch (err) { Dlg.alert(err.message); }
  }

  // ===== Đăng ký / sửa =====
  openForm(x) {
    const d = document.getElementById('meetForm'), e = Utils.esc, M = this.meta, users = M.users, roomCap = id => (M.rooms.find(r => r.id === id) || {}).capacity || 0;
    const sel = new Set(x ? x.people_ids : []), groups = [...new Set(users.map(u => u.dept))];
    const loc = x ? (x.location_kind === 'room' ? String(x.room_id) : x.location_kind) : String((M.rooms[0] || {}).id || 'online');
    const chairOpts = '<option value="">— Chọn người chủ trì —</option>' + groups.map(g => `<optgroup label="${e(g)}">${users.filter(u => u.dept === g)
      .map(u => `<option value="${u.id}"${x && x.chair_id === u.id ? ' selected' : ''}>${e(u.name)}</option>`).join('')}</optgroup>`).join('');
    d.className = 'task-form meet-form';
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button>
      <form><h3><i class="fa-solid fa-calendar-plus"></i> ${x ? 'Sửa / dời lịch họp' : 'Đăng ký lịch họp'}</h3><div class="form-grid">
        <label class="wide">Tên cuộc họp / hội nghị<input name="title" maxlength="300" value="${e(x ? x.raw_title || '' : '')}" placeholder="VD: Họp giao ban tháng 11; Hội nghị sơ kết 6 tháng"></label>
        <label class="chk-line wide"><input type="checkbox" name="private"${x && x.private ? ' checked' : ''}> Họp riêng tư — người ngoài chỉ thấy phòng bận, không thấy tên, chủ trì, thành phần, nội dung (không cần ghi tên)</label>
        <label>Ngày họp *<input type="date" name="day" required value="${x ? x.day : MeetingPage.iso(new Date())}"></label>
        <label>Từ giờ *<input type="time" name="start" required value="${x ? x.start : '08:00'}"></label>
        <label>Đến giờ *<input type="time" name="end" required value="${x ? x.end : '10:00'}"></label>
        <label>Địa điểm *<select name="loc">${M.rooms.map(r => `<option value="${r.id}"${loc === String(r.id) ? ' selected' : ''}>${e(r.name)}${r.capacity ? ` (${r.capacity} chỗ)` : ''}</option>`).join('')}
          <option value="online"${loc === 'online' ? ' selected' : ''}>Trực tuyến</option><option value="other"${loc === 'other' ? ' selected' : ''}>Địa điểm khác…</option></select></label>
        <label class="meet-other">Ghi địa điểm *<input name="location_text" maxlength="200" value="${e(x ? x.location_text || '' : '')}" placeholder="VD: UBND huyện Gia Viễn"></label>
        <label>Chủ trì *<select name="chair_id" required>${chairOpts}</select></label>
        <div class="wide meet-pick"><div class="meet-pick-head"><span>Thành phần tham dự <b class="meet-count"></b></span><input type="search" placeholder="Tìm người..." aria-label="Tìm người"></div>
          <div class="meet-pick-list">${groups.map(g => `<div class="mp-group"><div class="mp-gh">${e(g)} <a href="#" data-all>chọn cả</a></div>
            ${users.filter(u => u.dept === g).map(u => `<label class="mp-u" data-n="${e(Utils.fold(u.name))}"><input type="checkbox" value="${u.id}"${sel.has(u.id) ? ' checked' : ''}> ${e(u.name)}</label>`).join('')}</div>`).join('')}</div></div>
        <label class="wide">Khách mời ngoài cơ quan<textarea name="guests" rows="2" maxlength="2000" placeholder="VD: Đại diện Sở Tài chính; Lãnh đạo UBND huyện...">${e(x ? x.guests || '' : '')}</textarea></label>
        <label>Số người dự kiến<input type="number" name="people" min="0" max="5000" value="${x ? x.people : 0}"></label>
        <p class="meet-cap"></p>
        <label class="wide">Nội dung / ghi chú<textarea name="content" rows="3" maxlength="5000">${e(x ? x.content || '' : '')}</textarea></label>
        ${x ? '' : '<div class="wide att-box"></div>'}
      </div>
      <p class="hint"><i class="fa-solid fa-circle-info"></i> Phòng họp đã có người đặt trùng giờ thì không đăng ký được. Người chủ trì và thành phần tham dự được báo qua 🔔; đổi giờ / địa điểm, hủy họp cũng được báo.</p>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn"><i class="fa-solid fa-floppy-disk"></i> ${x ? 'Lưu' : 'Đăng ký'}</button></div></form>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    const f = d.querySelector('form'), list = d.querySelector('.meet-pick-list'), att = x ? null : Utils.filePicker(d.querySelector('.att-box'), (id, file) => this.upload(id, file));
    let manual = !!(x && x.people); // đã tự sửa số người thì không tự tính nữa
    const picked = () => [...list.querySelectorAll('input:checked')].map(i => +i.value);
    const sync = () => { // số người: thành phần + chủ trì + số dòng khách mời; cảnh báo vượt sức chứa
      const ids = new Set(picked()); if (+f.elements.chair_id.value) ids.add(+f.elements.chair_id.value);
      const guests = f.elements.guests.value.split(/[\n;]+/).filter(s => s.trim()).length;
      d.querySelector('.meet-count').textContent = picked().length ? `(${picked().length} người)` : '';
      if (!manual) f.elements.people.value = ids.size + guests;
      const cap = f.elements.loc.value && /^\d+$/.test(f.elements.loc.value) ? roomCap(+f.elements.loc.value) : 0, n = +f.elements.people.value;
      const w = d.querySelector('.meet-cap'); w.textContent = cap && n > cap ? `⚠ ${n} người, vượt sức chứa phòng (${cap} chỗ)` : ''; w.hidden = !w.textContent;
      d.querySelector('.meet-other').hidden = f.elements.loc.value !== 'other';
      f.elements.title.required = !f.elements.private.checked;
    };
    list.addEventListener('change', sync); ['chair_id', 'guests', 'loc', 'private'].forEach(n => f.elements[n].addEventListener('input', sync));
    f.elements.people.addEventListener('input', () => { manual = true; sync(); });
    list.addEventListener('click', ev => { const a = ev.target.closest('[data-all]'); if (!a) return; ev.preventDefault();
      const boxes = [...a.closest('.mp-group').querySelectorAll('.mp-u:not([hidden]) input')], on = boxes.some(b => !b.checked); boxes.forEach(b => { b.checked = on; }); sync(); });
    d.querySelector('.meet-pick-head input').addEventListener('input', ev => { const q = Utils.fold(ev.target.value);
      list.querySelectorAll('.mp-u').forEach(l => { l.hidden = !!q && !l.dataset.n.includes(q); });
      list.querySelectorAll('.mp-group').forEach(g => { g.hidden = ![...g.querySelectorAll('.mp-u')].some(l => !l.hidden); }); });
    sync();
    f.onsubmit = async ev => {
      ev.preventDefault();
      const v = Object.fromEntries(new FormData(f)), b = f.querySelector('button:not([type=button])'), loc2 = v.loc;
      const body = { title: v.title, private: f.elements.private.checked, day: v.day, start: v.start, end: v.end, chair_id: +v.chair_id || null,
        location_kind: /^\d+$/.test(loc2) ? 'room' : loc2, room_id: /^\d+$/.test(loc2) ? +loc2 : null, location_text: v.location_text, people_ids: picked(), guests: v.guests, people: +v.people, content: v.content };
      b.disabled = true;
      try {
        const r = await this.api.req(x ? 'PATCH' : 'POST', '/api/meetings' + (x ? '/' + x.id : ''), body), bad = att ? await att.save(r.id) : [];
        d.close(); Utils.toast(x ? 'Đã lưu cuộc họp' : 'Đã đăng ký lịch họp');
        if (this.view === 'week') this.week = MeetingPage.monday(Utils.parseDate(r.day));
        await this.load();
        if (bad.length) Dlg.alert('Đã đăng ký, nhưng có file chưa tải lên được:\n' + bad.join('\n'));
      } catch (err) { Dlg.alert(err.message); }
      b.disabled = false;
    };
    d.showModal();
  }

  // ===== Phòng họp (admin) =====
  async openRooms() {
    const d = document.getElementById('meetForm'), e = Utils.esc;
    let list; try { list = await this.api.req('GET', '/api/meeting-rooms'); } catch (err) { return Dlg.alert(err.message); }
    d.className = 'task-form';
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button><h3><i class="fa-solid fa-door-open"></i> Phòng họp</h3>
      <p class="hint"><i class="fa-solid fa-circle-info"></i> Sức chứa = 0: không cảnh báo vượt chỗ. Phòng đã có cuộc họp thì không xóa được, chỉ ẩn (bỏ "Dùng").</p>
      <div class="table-wrap"><table><thead><tr><th>Tên phòng</th><th>Sức chứa</th><th>Dùng</th><th></th></tr></thead><tbody>
        ${list.map(r => `<tr data-id="${r.id}"><td><input name="name" value="${e(r.name)}" maxlength="100"></td><td><input name="capacity" type="number" min="0" value="${r.capacity}" style="width:90px"></td>
          <td class="c"><input type="checkbox" name="active"${r.active ? ' checked' : ''}></td>
          <td class="actions"><button type="button" class="icon-act" data-save title="Lưu"><i class="fa-solid fa-floppy-disk"></i></button><button type="button" class="icon-act danger" data-del title="Xóa"><i class="fa-solid fa-trash"></i></button></td></tr>`).join('')}
        <tr><td><input name="name" maxlength="100" placeholder="Thêm phòng mới..."></td><td><input name="capacity" type="number" min="0" value="0" style="width:90px"></td><td class="c"><input type="checkbox" name="active" checked></td>
          <td class="actions"><button type="button" class="icon-act" data-save title="Thêm"><i class="fa-solid fa-plus"></i></button></td></tr>
      </tbody></table></div><div class="form-actions"><button type="button" class="btn" data-close>Đóng</button></div>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    d.querySelector('tbody').onclick = async ev => {
      const b = ev.target.closest('[data-save], [data-del]'); if (!b) return;
      const tr = b.closest('tr'), id = tr.dataset.id, g = n => tr.querySelector(`[name="${n}"]`);
      try {
        if (b.hasAttribute('data-del')) { if (!await Dlg.confirm(`Xóa phòng "${g('name').value}"? (Đã có cuộc họp thì chỉ ẩn.)`, { title: 'Phòng họp' })) return; await this.api.req('DELETE', `/api/meeting-rooms/${id}`); }
        else await this.api.req(id ? 'PATCH' : 'POST', '/api/meeting-rooms' + (id ? '/' + id : ''), { name: g('name').value, capacity: +g('capacity').value, active: g('active').checked });
        Utils.toast('Đã lưu phòng họp'); this.meta = null; await this.load(); this.openRooms();
      } catch (err) { Dlg.alert(err.message); }
    };
    if (!d.open) d.showModal();
  }
}
