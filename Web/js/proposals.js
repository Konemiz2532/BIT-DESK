// js/proposals.js — trang Phiếu đề nghị: tạo phiếu (hội nghị, sửa chữa, mua sắm...), theo dõi phiếu đang ở phòng nào / ai xử lý,
// tiếp nhận – giao việc – xử lý – hoàn thành. Quy tắc nằm ở server/proposals.js; web chỉ hiện nút theo danh sách actions server trả về.
const PROP_ST = { // trạng thái → [lớp màu, biểu tượng]
  draft: ['st-cancel', 'fa-signature'], approval: ['st-eval', 'fa-user-check'],
  sent: ['st-prep', 'fa-paper-plane'], received: ['st-sched', 'fa-inbox'], processing: ['st-run', 'fa-person-digging'], processed: ['st-eval', 'fa-clipboard-check'],
  done: ['st-done', 'fa-circle-check'], rejected: ['st-late', 'fa-ban'], cancelled: ['st-cancel', 'fa-xmark']
};
const PROP_FLOW = ['sent', 'received', 'processing', 'processed', 'done'];
const PROP_EXTRA = { // ô riêng theo mẫu phiếu: [khóa, nhãn, kiểu]
  meeting: [['time', 'Thời gian tổ chức', 'datetime-local'], ['place', 'Địa điểm', 'text'], ['people', 'Số người tham dự', 'number'], ['equipment', 'Thiết bị cần (máy chiếu, âm thanh...)', 'text']],
  repair: [['place', 'Vị trí / phòng', 'text'], ['asset', 'Tài sản, thiết bị hư hỏng', 'text']],
  general: []
};
const PROP_LOG = { sign_submit: 'Người trình ký số', sign_approve: 'Trưởng phòng ký duyệt', create: 'Tạo phiếu', receive: 'Tiếp nhận', assign: 'Giao xử lý', process: 'Đã xử lý', reject: 'Từ chối', cancel: 'Hủy phiếu', complete: 'Xác nhận hoàn thành',
  more: 'Đề nghị bổ sung', notyet: 'Báo chưa xong', remind: 'Nhắc xác nhận', auto_done: 'Tự hoàn thành' };

class ProposalPage {
  constructor(api) { this.api = api; this.rows = []; this.page = 1; this.tab = 'mine'; this.meta = null; this.bound = false; }

  async load() {
    try {
      [this.meta, this.rows] = await Promise.all([this.meta || this.api.req('GET', '/api/proposals/meta'), this.api.req('GET', '/api/proposals')]);
      this.prepTabs(); this.fillFilters(); this.render(); this.bind(); Utils.showError('');
      const q = new URLSearchParams(location.search); // đến từ thông báo: proposals.html?id=12 → mở phiếu đó
      if (q.has('id') && !this.opened) { this.opened = true; this.openDetail(+q.get('id')); }
      if (q.get('add') && !this.opened) { this.opened = true; try { history.replaceState(null, '', location.pathname); } catch { /* bỏ qua */ } this.openForm(); }   // Lần 286: Menu lớn → Tạo nhanh (proposals.html?add=1)
      if (q.has('meeting') && !this.opened) { // từ Lịch họp: "Đề nghị chuẩn bị họp" → form phiếu hội nghị đã gắn cuộc họp
        this.opened = true;
        try { this.openForm(await this.api.req('GET', `/api/meetings/${+q.get('meeting')}`)); } catch (err) { Dlg.alert(err.message); }
      }
    } catch (err) { console.error(err); Utils.showError('Lỗi tải phiếu đề nghị: ' + err.message); }
  }

  // ===== Danh sách =====
  /** Tab: Phiếu của tôi | Cần xử lý (người nhận phiếu / được giao) | Tất cả (phiếu của phòng mình và phòng xử lý) */
  prepTabs() {
    const n = { mine: this.rows.filter(x => x.mine).length, todo: this.rows.filter(x => x.todo).length, all: this.rows.length };
    const bar = document.getElementById('propTabs'), showTodo = this.meta.handler || n.todo > 0;
    if (!this.tabSet) { this.tabSet = true; if (n.todo) this.tab = 'todo'; else if (this.meta.admin) this.tab = 'all'; } // có việc cần xử lý: mở tab đó trước; admin: Tất cả
    bar.innerHTML = [['mine', 'Phiếu của tôi'], ...(showTodo ? [['todo', 'Cần xử lý']] : []), ['all', 'Tất cả']]
      .map(([k, t]) => `<button type="button" data-tab="${k}" class="${this.tab === k ? 'on' : ''}">${t} <span class="count${k === 'todo' && n.todo ? ' hot' : ''}">${n[k]}</span></button>`).join('');
    document.getElementById('propTypes').hidden = !(this.meta.admin || this.meta.typeAdmin);
  }
  fillFilters() {
    const sel = document.getElementById('propType'), cur = sel.value, names = [...new Set(this.rows.map(x => x.type_name))].sort((a, b) => a.localeCompare(b, 'vi'));
    sel.innerHTML = '<option value="">Tất cả loại phiếu</option>' + names.map(t => `<option${t === cur ? ' selected' : ''}>${Utils.esc(t)}</option>`).join('');
  }
  filtered() {
    const $ = id => document.getElementById(id), q = Utils.fold($('propSearch').value), st = $('propStatus').value, ty = $('propType').value;
    return this.rows.filter(x => (this.tab === 'all' || (this.tab === 'mine' ? x.mine : x.todo))
      && (!st || (st === 'open' ? !['done', 'rejected', 'cancelled'].includes(x.status) : x.status === st)) && (!ty || x.type_name === ty)
      && (!q || Utils.fold([x.id, x.title, x.content, x.created_by_name, x.assignee_name, x.handler_dept, x.creator_dept].join(' ')).includes(q)));
  }
  pill(x, sm) { const [c, i] = PROP_ST[x.status] || ['st-prep', 'fa-circle']; return `<span class="st-pill${sm ? ' sm' : ''} ${c}"><i class="fa-solid ${i}"></i>${Utils.esc(x.status_name)}</span>`; }
  /** "Đang ở": phòng xử lý + người đang giữ phiếu */
  where(x) {
    const e = Utils.esc;
    if (['done', 'cancelled'].includes(x.status)) return `<span class="muted-s">${e(x.handler_dept)}</span>`;
    const who = x.status === 'processing' ? x.assignee_name : x.status === 'processed' ? 'Chờ người đề nghị xác nhận' : x.handlers.join(', ');
    return `${e(x.handler_dept)}${who ? `<span class="pkg-sub">${e(who)}</span>` : ''}`;
  }
  render(resetPage = false) {
    if (resetPage) this.page = 1;
    const f = this.filtered(), pg = Utils.paginate(f, this.page, Utils.pageSize()), e = Utils.esc, fd = s => s ? Utils.formatDate(Utils.parseDate(s)) : '<span class="muted-s">—</span>';
    const today = Utils.iso(new Date()); this.page = pg.page;
    document.querySelector('#propTable tbody').innerHTML = pg.items.length ? pg.items.map(x => `<tr data-id="${x.id}"${x.todo ? ' class="prop-todo"' : ''}>
      <td>#${x.id}</td>
      <td class="pkg-name prop-title"><b>${e(x.title)}</b>${x.urgent ? ' <span class="badge s-bad">Khẩn</span>' : ''}${x.files.length ? ` <span class="att-clip" title="${x.files.length} file đính kèm"><i class="fa-solid fa-paperclip"></i>${x.files.length > 1 ? x.files.length : ''}</span>` : ''}
        <span class="pkg-sub">${e(x.type_name)}</span><span class="pkg-stage-m">${this.pill(x, true)}</span></td>
      <td>${e(x.created_by_name)}<span class="pkg-sub">${e(x.creator_dept)}</span></td>
      <td>${this.where(x)}</td>
      <td${x.want_date && x.want_date < today && !['done', 'rejected', 'cancelled'].includes(x.status) ? ' class="late-txt"' : ''}>${fd(x.want_date)}</td>
      <td>${Utils.formatDate(new Date(x.created_at))}</td>
      <td><button type="button" class="prop-st" data-act="detail" title="Xem chi tiết">${this.pill(x, true)}</button></td></tr>`).join('')
      : `<tr><td colspan="7" class="empty">${this.rows.length ? 'Không có phiếu phù hợp' : 'Chưa có phiếu đề nghị nào — bấm "Tạo phiếu" để gửi đề nghị'}</td></tr>`;
    document.getElementById('propTotal').textContent = `Tổng: ${f.length}`;
    Utils.pager(document.getElementById('propPager'), pg.page, pg.pages, p => { this.page = p; this.render(); });
  }
  bind() {
    if (this.bound) return; this.bound = true;
    const $ = id => document.getElementById(id);
    ['propSearch', 'propStatus', 'propType'].forEach(id => $(id).addEventListener('input', () => this.render(true)));
    $('propTabs').addEventListener('click', ev => { const b = ev.target.closest('[data-tab]'); if (!b) return; this.tab = b.dataset.tab; this.prepTabs(); this.render(true); });
    document.querySelector('#propTable tbody').addEventListener('click', ev => {
      const tr = ev.target.closest('tr[data-id]'); if (tr && (ev.target.closest('[data-act]') || ev.target.closest('td.prop-title'))) this.openDetail(+tr.dataset.id);
    });
    $('propAdd').addEventListener('click', () => this.openForm());
    $('propTypes').addEventListener('click', () => this.openTypes());
  }

  // ===== Tạo phiếu =====
  /** meeting: cuộc họp (Lịch họp) cần chuẩn bị — chọn sẵn loại phiếu mẫu hội nghị và gắn cuộc họp */
  openForm(meeting) {
    const d = document.getElementById('propForm'), e = Utils.esc, types = this.meta.types;
    if (!types.length) return Dlg.alert('Chưa có loại phiếu nào. Hãy báo quản trị viên.');
    d.className = 'task-form';
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button>
      <form><h3><i class="fa-solid fa-file-pen"></i> Tạo phiếu đề nghị</h3><div class="form-grid">
        <label>Loại phiếu *<select name="type_id" required>${types.map(t => `<option value="${t.id}">${e(t.name)}</option>`).join('')}</select></label>
        <label>Thời hạn mong muốn<input type="date" name="want_date"></label>
        <p class="wide prop-to"></p>
        <label class="wide prop-title-in">Tiêu đề *<input name="title" maxlength="300" required autocomplete="off" placeholder="VD: Tổ chức hội nghị sơ kết 6 tháng; Sửa điều hòa phòng 204"><div class="suggest" hidden></div></label>
        <p class="wide prop-meet" hidden></p>
        <div class="wide prop-extra form-grid"></div>
        <label class="wide">Nội dung đề nghị<textarea name="content" rows="4" maxlength="5000" placeholder="Mô tả cụ thể yêu cầu"></textarea></label>
        <div class="wide att-box" data-slot=""></div>
        <label class="chk-line"><input type="checkbox" name="urgent"> Khẩn</label>
      </div>
      <p class="hint"><i class="fa-solid fa-circle-info"></i> ${this.meta.sign ? 'Bạn <b>ký số bằng token</b> rồi trình trưởng phòng; trưởng phòng ký duyệt xong, phiếu mới chuyển sang văn phòng. <b>Đã ký thì không sửa được</b> — chỉ duyệt hoặc từ chối.' : 'Phiếu gửi thẳng tới lãnh đạo phụ trách, không cần lãnh đạo phòng bạn duyệt. Bạn hủy được phiếu khi chưa có ai xử lý.'}
        File đính kèm: Word, Excel, PDF, zip, ảnh; tối đa 20 MB mỗi file.</p>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn"><i class="fa-solid ${this.meta.sign ? 'fa-signature' : 'fa-paper-plane'}"></i> ${this.meta.sign ? 'Ký và trình' : 'Gửi phiếu'}</button></div></form>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    const f = d.querySelector('form'), att = this.attach(d), extra = d.querySelector('.prop-extra'), to = d.querySelector('.prop-to');
    const pick = () => { // đổi loại phiếu → ô riêng + người nhận
      const t = types.find(x => x.id === +f.elements.type_id.value), keep = Object.fromEntries([...extra.querySelectorAll('[name]')].map(i => [i.name, i.value]));
      extra.innerHTML = PROP_EXTRA[t.form].map(([k, l, ty]) => `<label${ty === 'text' ? ' class="wide"' : ''}>${l}<input name="x_${k}" type="${ty}" maxlength="500"${ty === 'number' ? ' min="0"' : ''} value="${e(keep['x_' + k] || '')}"></label>`).join('');
      extra.hidden = !PROP_EXTRA[t.form].length;
      to.innerHTML = t.handlers.length ? `<i class="fa-solid fa-share"></i> Gửi tới: <b>${e(t.handlers.join(', '))}</b>${t.handler_dept ? ' — ' + e(t.handler_dept) : ''}`
        : '<i class="fa-solid fa-triangle-exclamation"></i> Loại phiếu này chưa có người phụ trách, chưa gửi được. Hãy báo quản trị viên.';
      to.classList.toggle('warn', !t.handlers.length);
    };
    f.elements.type_id.onchange = pick;
    // Phiếu mẫu hội nghị: gõ tiêu đề → gợi ý cuộc họp sắp tới trùng một phần tên (Lịch họp); chọn → tự điền thời gian, địa điểm, số người và gắn cuộc họp
    let linked = null, upcoming = null;
    const chip = d.querySelector('.prop-meet'), sug = d.querySelector('.prop-title-in .suggest'), ti = f.elements.title;
    const form = () => (types.find(x => x.id === +f.elements.type_id.value) || {}).form;
    const link = m => {
      linked = m;
      if (m) {
        ti.value = m.raw_title || m.title; f.elements.want_date.value ||= m.day;
        const set = (k, v) => { const i = f.elements['x_' + k]; if (i && v != null) i.value = v; };
        set('time', `${m.day}T${m.start}`); set('place', m.place); set('people', m.people || (m.people_ids ? new Set([...m.people_ids, m.chair_id].filter(Boolean)).size : ''));
      }
      chip.hidden = !m;
      chip.innerHTML = m ? `<i class="fa-solid fa-calendar-check"></i> Chuẩn bị cho cuộc họp: <b>${e(m.title)}</b> — ${m.start}–${m.end} ${m.day.split('-').reverse().join('/')} · ${e(m.place)} <button type="button" data-unlink title="Bỏ gắn cuộc họp">&times;</button>` : '';
    };
    chip.addEventListener('click', ev => { if (ev.target.closest('[data-unlink]')) link(null); });
    let opts = [];
    const drawSug = () => { sug.innerHTML = opts.map((m, i) => `<div class="opt" data-i="${i}"><b>${e(m.title)}</b><small> · ${m.start} ${m.day.split('-').reverse().join('/')} · ${e(m.place)}</small></div>`).join(''); sug.hidden = !opts.length; };
    ti.addEventListener('input', async () => {
      const q = Utils.fold(ti.value);
      if (form() !== 'meeting' || q.length < 2) { opts = []; return drawSug(); }
      if (!upcoming) { const t = new Date(); try { upcoming = (await this.api.req('GET', `/api/meetings?from=${Utils.iso(t)}&to=${Utils.iso(new Date(t.getTime() + 365 * 864e5))}`)).filter(m => m.full && m.status === 'active'); } catch { upcoming = []; } }
      opts = upcoming.filter(m => Utils.fold(m.title).includes(q) && (!linked || m.id !== linked.id)).slice(0, 6); drawSug();
    });
    sug.addEventListener('mousedown', ev => { const o = ev.target.closest('.opt'); if (!o) return; ev.preventDefault(); link(opts[+o.dataset.i]); opts = []; drawSug(); });
    ti.addEventListener('blur', () => { sug.hidden = true; });
    if (meeting) { const t = types.find(x => x.form === 'meeting'); if (t) f.elements.type_id.value = t.id; }
    pick();
    if (meeting) link(meeting);
    f.onsubmit = async ev => {
      ev.preventDefault();
      const v = Object.fromEntries(new FormData(f)), b = f.querySelector('button:not([type=button])');
      const body = { type_id: +v.type_id, title: v.title, content: v.content, want_date: v.want_date, urgent: f.elements.urgent.checked,
        extra: Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith('x_')).map(([k, x]) => [k.slice(2), x])), meeting_id: linked && form() === 'meeting' ? linked.id : null };
      b.disabled = true;
      try {
        const r = await this.api.req('POST', '/api/proposals', body), bad = await att.save(r.id);
        d.close(); this.tab = 'mine';
        if (r.status === 'draft') { const okSign = await this.signFlow(r.id); if (!okSign) Utils.toast(`Phiếu #${r.id} chưa ký — mở phiếu để ký và trình`, 'err'); }
        else Utils.toast(`Đã gửi phiếu #${r.id}`);
        await this.load();
        if (bad.length) Dlg.alert('Phiếu đã gửi, nhưng có file chưa tải lên được:\n' + bad.join('\n'));
      } catch (err) { Dlg.alert(err.message); }
      b.disabled = false;
    };
    d.showModal();
  }
  /** Ô đính kèm: chọn file → tải lên sau khi có số phiếu (Utils.filePicker) */
  attach(d) { return Utils.filePicker(d.querySelector('.att-box'), (id, file) => this.upload(id, file)); }
  upload(id, file) { return file.arrayBuffer().then(buf => this.api.req('POST', `/api/proposals/${id}/files?slot=&name=${encodeURIComponent(file.name)}`, buf)); }

  // ===== Chi tiết + thao tác =====
  async openDetail(id) {
    const d = document.getElementById('propDialog'), e = Utils.esc;
    let x; try { x = await this.api.req('GET', `/api/proposals/${id}`); } catch (err) { return Dlg.alert(err.message); }
    const i = this.rows.findIndex(r => r.id === x.id); if (i >= 0 && this.rows[i].status !== x.status) { this.rows[i] = { ...this.rows[i], ...x }; this.prepTabs(); this.render(); } // vừa tiếp nhận
    const when = t => t ? new Date(t).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
    const card = (ico, k, v) => `<div class="td-card"><p class="td-k"><i class="fa-solid ${ico}"></i>${k}</p><p class="td-v">${v}</p></div>`;
    const early = x.status === 'draft' || x.status === 'approval', signed = early || (x.signs || []).length > 0;
    const flow = signed ? ['draft', 'approval', ...PROP_FLOW] : PROP_FLOW, cur = flow.indexOf(x.status), closed = ['rejected', 'cancelled'].includes(x.status);
    const ex = PROP_EXTRA[x.form].filter(([k]) => x.extra[k]).map(([k, l, ty]) => `<span class="k"><i class="fa-solid fa-angle-right"></i>${l.split(' (')[0]}</span><span class="v">${e(ty === 'datetime-local' ? when(Date.parse(x.extra[k])) : x.extra[k])}</span>`).join('');
    const A = x.actions, btn = (a, cls, ico, t) => A.includes(a) ? `<button type="button" class="${cls}" data-a="${a}"><i class="fa-solid ${ico}"></i> ${t}</button>` : '';
    d.className = 'td-dlg prop-dlg';
    d.innerHTML = `
      <div class="dlg-head">
        <div class="dlg-ico"><i class="fa-solid fa-file-pen"></i></div>
        <div class="grow"><h3>Phiếu đề nghị #${x.id}</h3><p>${e(x.type_name)} · ${e(x.created_by_name)}${x.creator_dept ? ' — ' + e(x.creator_dept) : ''}</p></div>
        ${this.pill(x)}
        <button type="button" class="dlg-x" data-close aria-label="Đóng"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="dlg-scroll">
        <div class="td-body"><p class="td-lbl">Tiêu đề</p><p class="td-title">${e(x.title)}${x.urgent ? ' <span class="badge s-bad">Khẩn</span>' : ''}</p>
          ${x.meeting ? `<a class="prop-meet-link" href="calendar.html?id=${x.meeting.id}"><i class="fa-solid fa-calendar-days"></i> Cuộc họp: ${e(x.meeting.title)} — ${x.meeting.start}–${x.meeting.end} ${x.meeting.day.split('-').reverse().join('/')} · ${e(x.meeting.place)}${x.meeting.status === 'cancelled' ? ' <b>(đã hủy)</b>' : ''}</a>` : ''}</div>
        <ol class="prop-flow${closed ? ' stop' : ''}">${flow.map((s, k) => `<li class="${closed ? '' : k < cur ? 'done' : k === cur ? 'now' : ''}">${e({ draft: 'Người trình ký', approval: 'Trưởng phòng duyệt', sent: 'Đã gửi', received: 'Đã tiếp nhận', processing: 'Đang xử lý', processed: 'Đã xử lý', done: 'Hoàn thành' }[s])}</li>`).join('')}
          ${closed ? `<li class="now bad">${e(x.status_name)}</li>` : ''}</ol>
        <div class="td-info">
          ${card('fa-building', 'Phòng xử lý', e(x.handler_dept))}
          ${card('fa-user-tie', 'Người nhận phiếu', e(x.handlers.join(', ') || '—'))}
          ${card('fa-user-gear', 'Người xử lý', e(x.assignee_name || '—'))}
          ${card('fa-calendar-day', 'Thời hạn mong muốn', x.want_date ? Utils.formatDate(Utils.parseDate(x.want_date)) : '—')}
        </div>
        <div class="td-rows">
          ${ex}
          <span class="k"><i class="fa-regular fa-file-lines"></i>Nội dung</span><span class="v">${x.content ? e(x.content) : '<span class="td-muted">—</span>'}</span>
          <span class="k"><i class="fa-solid fa-paperclip"></i>File</span><span class="v">${TaskTracker.prototype.fileLinks({ files: x.files }, '') || (x.files.length ? '' : '<span class="td-muted">Không có</span>')}<span class="att-box prop-more"></span></span>
        </div>
        ${x.close_at && x.status === 'processed' && x.mine ? `<p class="prop-note"><i class="fa-solid fa-bell"></i> Phiếu sẽ tự chuyển <b>Hoàn thành</b> lúc ${when(x.close_at)} nếu bạn không phản hồi.</p>` : ''}
        ${x.assignee_id && x.assign_note ? `<div class="prop-assign-note"><i class="fa-solid fa-user-gear"></i><div><b>Giao ${e(x.assignee_name)}:</b> ${e(x.assign_note)}</div></div>` : ''}
        ${signed ? `<h4 class="pkg-h"><i class="fa-solid fa-signature"></i> Chữ ký số</h4>
          <ul class="prop-sign">${['submit', 'approve'].map(r => { const g = (x.signs || []).find(z => z.role === r), nm = r === 'submit' ? 'Người trình' : 'Trưởng phòng';
            return g ? `<li class="ok"><i class="fa-solid fa-circle-check"></i><span><b>${nm}: ${e(g.user)}</b> đã ký lúc ${when(g.at)}<small>Chứng thư: ${e(g.subject)} · serial ${e(g.serial)}</small></span></li>`
              : `<li><i class="fa-regular fa-circle"></i><span><b>${nm}</b> — ${x.status === 'draft' && r === 'submit' ? 'chờ ký' : x.status === 'approval' && r === 'approve' ? `chờ ${e((x.approvers || []).join(', ') || 'trưởng phòng')} ký` : closed ? 'không ký' : 'chưa ký'}</span></li>`; }).join('')}</ul>
          ${(x.signs || []).length ? `<p class="muted-s"><a href="/api/proposals/${x.id}/proof" download><i class="fa-solid fa-download"></i> Tải bằng chứng chữ ký (nội dung đã ký + chữ ký + chứng thư)</a>. Đã ký thì phiếu không sửa được — chỉ duyệt hoặc từ chối.</p>` : ''}` : ''}
        <h4 class="pkg-h"><i class="fa-solid fa-clock-rotate-left"></i> Lịch sử</h4>
        <ul class="prop-log">${x.log.map(l => `<li><span class="t">${when(l.at)}</span><span><b>${e(PROP_LOG[l.action] || l.action)}</b> · ${e(l.user)}${l.note ? `<span class="n">${e(l.note)}</span>` : ''}</span></li>`).join('')}</ul>
      </div>
      <div class="dlg-foot">
        ${this.meta.admin ? '<button type="button" class="b-ghost danger-text" data-del><i class="fa-solid fa-trash"></i> Xóa phiếu</button>' : ''}
        ${btn('cancel', 'b-ghost danger-text', 'fa-xmark', 'Hủy phiếu')}${btn('reject', 'b-ghost danger-text', 'fa-ban', 'Từ chối')}
        ${btn('notyet', 'b-ghost', 'fa-hourglass-half', 'Chưa xong')}${btn('more', 'b-ghost', 'fa-reply', 'Đề nghị bổ sung')}
        ${btn('sign', 'b-primary', 'fa-signature', x.status === 'draft' ? 'Ký và trình' : 'Ký duyệt')}
        ${btn('assign', x.status === 'processing' ? 'b-ghost' : 'b-primary', 'fa-user-plus', x.status === 'processing' ? 'Giao lại' : 'Giao việc')}
        ${btn('process', 'b-primary', 'fa-clipboard-check', 'Đã xử lý')}${btn('complete', 'b-primary', 'fa-circle-check', 'Hoàn thành')}
        <button type="button" class="b-ghost" data-close>Đóng</button></div>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    // đính kèm thêm (người tạo, người nhận, người được giao — khi phiếu chưa đóng): tải lên ngay
    const more = d.querySelector('.prop-more');
    if (x.mine || x.todo || A.length) {
      more.innerHTML = '<label class="btn ghost small att-add"><i class="fa-solid fa-paperclip"></i> Thêm file<input type="file" multiple hidden accept=".doc,.docx,.xls,.xlsx,.pdf,.zip,.jpg,.jpeg,.png,.gif,.webp"></label>';
      more.hidden = ['done', 'rejected', 'cancelled'].includes(x.status);
      more.addEventListener('change', async ev => {
        const bad = []; for (const file of ev.target.files) { try { await this.upload(x.id, file); } catch (err) { bad.push(`${file.name}: ${err.message}`); } }
        if (bad.length) Dlg.alert('Không tải lên được:\n' + bad.join('\n'));
        await this.load(); this.openDetail(x.id);
      });
    } else more.remove();
    d.querySelectorAll('[data-a]').forEach(b => { b.onclick = () => this.act(x, b.dataset.a, d); });
    const del = d.querySelector('[data-del]'); if (del) del.onclick = () => this.remove(x, d);
    if (!d.open) d.showModal();
  }
  async act(x, a, d) {
    const ask = { // [câu hỏi, bắt buộc ghi?, kiểu hộp]
      cancel: ['Hủy phiếu này? Có thể ghi lý do (không bắt buộc).', false], reject: ['Lý do từ chối phiếu:', true], process: ['Đánh dấu Đã xử lý. Ghi kết quả xử lý (không bắt buộc):', false],
      more: ['Nội dung cần bổ sung:', true], complete: ['Xác nhận phiếu đã hoàn thành?', null], notyet: ['Báo việc chưa xong? Hệ thống sẽ nhắc lại sau 3 ngày.', null], assign: [null]
    }[a];
    const body = { action: a };
    if (a === 'sign') { if (await this.signFlow(x.id)) { await this.load(); this.openDetail(x.id); } return; }
    if (a === 'assign') { const v = await this.askAssign(x); if (!v) return; Object.assign(body, v); }
    else if (ask[1] === null) { if (!await Dlg.confirm(ask[0], { title: `Phiếu #${x.id}` })) return; }
    else {
      const note = await Dlg.prompt(ask[0], { title: `Phiếu #${x.id}`, ok: { cancel: 'Hủy phiếu', reject: 'Từ chối', process: 'Đã xử lý', more: 'Gửi đề nghị' }[a], danger: ['cancel', 'reject'].includes(a) });
      if (note === null) return;
      if (ask[1] && !note) return Dlg.alert('Hãy ghi nội dung.');
      body.note = note;
    }
    try {
      await this.api.req('POST', `/api/proposals/${x.id}/act`, body);
      Utils.toast({ assign: 'Đã giao việc', process: 'Đã chuyển Đã xử lý', reject: 'Đã từ chối phiếu', cancel: 'Đã hủy phiếu', complete: 'Phiếu đã hoàn thành', more: 'Đã gửi đề nghị bổ sung', notyet: 'Sẽ nhắc lại sau 3 ngày' }[a]);
      await this.load(); this.openDetail(x.id);
    } catch (err) { Dlg.alert(err.message); }
  }

  /** Ký số bằng token VGCA: xin chuỗi cần ký → token ký (nhập PIN) → máy chủ kiểm. Lệnh SignMsg / SignHash chưa chắc → lỗi "Chữ ký" thì thử lệnh còn lại một lần (như đăng nhập). true = đã ký */
  async signFlow(id) {
    if (!await VGCA.available()) { Dlg.alert('Không kết nối được phần mềm ký số VGCA SignService trên máy này. Mở phần mềm, cắm token rồi thử lại. Phiếu vẫn giữ nguyên, mở lại phiếu để ký sau.'); return false; }
    const first = VGCA.pref();
    for (const cmd of [first, first === 'SignMsg' ? 'SignHash' : 'SignMsg']) {
      let c; try { c = await this.api.req('POST', `/api/proposals/${id}/sign-challenge`, {}); } catch (err) { Dlg.alert(err.message); return false; }
      Utils.toast(`${c.role_name}: nhập PIN token để ký…`);
      let sig; try { sig = await VGCA.sign(c.hash, cmd); } catch (err) { Dlg.alert(err.message + '\nPhiếu vẫn giữ nguyên, mở lại phiếu để ký sau.'); return false; }
      try { await this.api.req('POST', `/api/proposals/${id}/sign`, sig); VGCA.remember(cmd); Utils.toast(c.role === 'submit' ? 'Đã ký và trình trưởng phòng' : 'Đã ký duyệt, phiếu chuyển sang văn phòng'); return true; }
      catch (err) { if (cmd !== first || !/Chữ ký/.test(err.message)) { Dlg.alert(err.message); return false; } }
    }
    return false;
  }

  /** Admin xóa hẳn phiếu (phiếu sai, gửi nhầm...) bất kể trạng thái: cả lịch sử và file đính kèm; báo người tạo / người đang giữ phiếu */
  async remove(x, d) {
    const note = await Dlg.prompt(`Xóa hẳn phiếu #${x.id} "${x.title}"? Xóa cả lịch sử và file đính kèm, không khôi phục được. Người tạo và người đang xử lý sẽ được báo. Lý do (không bắt buộc):`,
      { title: 'Xóa phiếu đề nghị', ok: 'Xóa phiếu', danger: true });
    if (note === null) return;
    try { await this.api.req('DELETE', `/api/proposals/${x.id}`, { note }); d.close(); Utils.toast(`Đã xóa phiếu #${x.id}`); await this.load(); }
    catch (err) { Dlg.alert(err.message); }
  }
  /** Hộp giao việc: chọn người (để trống sẵn) + nội dung giao việc (bắt buộc). Trả về { assignee_id, note } hoặc null */
  askAssign(x) {
    return new Promise(resolve => {
      const e = Utils.esc, d = document.createElement('dialog'), re = x.status === 'processing';
      d.className = 'ui-dlg';
      d.innerHTML = `<form method="dialog"><div class="ui-dlg-body"><span class="ui-dlg-ic"><i class="fa-solid fa-user-plus"></i></span><div class="ui-dlg-main prop-ask">
        <h3>${re ? 'Giao lại' : 'Giao việc'} — phiếu #${x.id}</h3>
        <p>${re ? `Đang giao: ${e(x.assignee_name)}. ` : ''}Giao xong, phiếu chuyển <b>Đang xử lý</b> và phần của bạn coi như xong; người được giao báo <b>Đã xử lý</b> khi làm xong.</p>
        <label>Giao cho *<select name="who" required><option value="">— Chọn người —</option>${x.staff.filter(s => s.id !== x.assignee_id).map(s => `<option value="${s.id}">${e(s.name)}</option>`).join('')}</select></label>
        <label>Nội dung giao việc *<textarea name="note" rows="3" maxlength="2000" required placeholder="VD: Liên hệ hội trường, chuẩn bị âm thanh, máy chiếu trước 7h30"></textarea></label>
      </div></div><div class="ui-dlg-acts"><button type="button" class="btn ghost" data-no>Hủy</button><button class="btn" data-yes><i class="fa-solid fa-user-plus"></i> ${re ? 'Giao lại' : 'Giao việc'}</button></div></form>`;
      document.body.append(d);
      let out = null; const f = d.querySelector('form');
      d.querySelector('[data-no]').onclick = () => d.close();
      f.addEventListener('submit', () => { out = { assignee_id: +f.elements.who.value, note: f.elements.note.value.trim() }; });
      d.addEventListener('close', () => { d.remove(); resolve(out && out.note ? out : null); });
      d.showModal(); f.elements.who.focus();
    });
  }

  // ===== Loại phiếu (admin) =====
  async openTypes() {
    const d = document.getElementById('propForm'), e = Utils.esc;
    let list, duties; try { [list, duties] = await Promise.all([this.api.req('GET', '/api/proposal-types'), this.api.req('GET', '/api/duties')]); } catch (err) { return Dlg.alert(err.message); }
    const FORMS = { meeting: 'Hội nghị (thời gian, địa điểm, số người, thiết bị)', repair: 'Sửa chữa (vị trí, tài sản hư hỏng)', general: 'Chung (chỉ tiêu đề, nội dung)' };
    const dutyOpts = cur => '<option value="">— Chưa gắn —</option>' + duties.map(x => `<option value="${x.id}"${x.id === cur ? ' selected' : ''}>${e(x.code)} — ${e(x.name)}</option>`).join('');
    d.className = 'task-form';
    const U = window.__user || {}, root = U.role === 'root', allOrgs = root && !U.activeOrg, ro = !root ? ' disabled' : '';   // Lần 144: loại phiếu là danh mục chung; quản trị viên tổ chức chỉ chọn người nhận + bật / tắt cho tổ chức mình
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button><h3><i class="fa-solid fa-sliders"></i> Loại phiếu đề nghị</h3>
      <p class="hint"><i class="fa-solid fa-circle-info"></i> Danh mục loại phiếu dùng chung cho mọi tổ chức${root ? ' (bạn quản tên, mẫu, thứ tự)' : ''}. Mỗi tổ chức chọn <b>lĩnh vực</b> của mình cho từng loại: phiếu gửi tới <b>lãnh đạo</b> được gán lĩnh vực đó (Quản trị → Tài khoản).
        ${allOrgs ? '<b>Đang xem tất cả các tổ chức:</b> chọn một tổ chức ở menu tài khoản (Đang xem tổ chức) để gắn người nhận; ô "Dùng" ở đây bật / tắt loại phiếu cho mọi tổ chức.' : ''}Loại đã có phiếu thì không xóa được, chỉ ẩn.</p>
      <div class="table-wrap"><table><thead><tr><th>Tên loại</th><th>Mẫu</th><th>Lĩnh vực → người nhận</th><th>Dùng</th><th></th></tr></thead><tbody>
        ${list.map(t => `<tr data-id="${t.id}"><td><input name="name" value="${e(t.name)}" maxlength="100"${ro}></td>
          <td><select name="form"${ro}>${Object.entries(FORMS).map(([k, v]) => `<option value="${k}"${k === t.form ? ' selected' : ''}>${e(v.split(' (')[0])}</option>`).join('')}</select></td>
          <td><select name="duty_id"${allOrgs ? ' disabled' : ''}>${dutyOpts(t.duty_id)}</select><span class="pkg-sub${t.handlers.length || allOrgs ? '' : ' warn-txt'}">${allOrgs ? '' : t.handlers.length ? e(t.handlers.join(', ')) + (t.handler_dept ? ' — ' + e(t.handler_dept) : '') : 'Chưa có lãnh đạo nào được gán'}</span></td>
          <td class="c"><input type="checkbox" name="active"${t.active ? ' checked' : ''}></td>
          <td class="actions"><button type="button" class="icon-act" data-save title="Lưu"><i class="fa-solid fa-floppy-disk"></i></button>${root ? '<button type="button" class="icon-act danger" data-del title="Xóa"><i class="fa-solid fa-trash"></i></button>' : ''}</td></tr>`).join('')}
        ${root ? `<tr class="new"><td><input name="name" maxlength="100" placeholder="Thêm loại mới..."></td><td><select name="form">${Object.entries(FORMS).map(([k, v]) => `<option value="${k}">${e(v.split(' (')[0])}</option>`).join('')}</select></td>
          <td><select name="duty_id">${dutyOpts(duties.find(x => x.code === 'CSVC')?.id)}</select></td><td class="c"><input type="checkbox" name="active" checked></td>
          <td class="actions"><button type="button" class="icon-act" data-save title="Thêm"><i class="fa-solid fa-plus"></i></button></td></tr>` : ''}
      </tbody></table></div>
      <div class="form-actions"><button type="button" class="btn" data-close>Đóng</button></div>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    d.querySelector('tbody').onclick = async ev => {
      const b = ev.target.closest('[data-save], [data-del]'); if (!b) return;
      const tr = b.closest('tr'), id = tr.dataset.id, g = n => tr.querySelector(`[name="${n}"]`);
      try {
        if (b.hasAttribute('data-del')) {
          if (!await Dlg.confirm(`Xóa loại phiếu "${g('name').value}"? (Đã có phiếu thì chỉ ẩn.)`, { title: 'Loại phiếu' })) return;
          await this.api.req('DELETE', `/api/proposal-types/${id}`);
        } else await this.api.req(id ? 'PATCH' : 'POST', '/api/proposal-types' + (id ? '/' + id : ''), { ...(root ? { name: g('name').value, form: g('form').value } : {}), ...(allOrgs ? {} : { duty_id: +g('duty_id').value || null }), active: g('active').checked });
        Utils.toast('Đã lưu loại phiếu'); this.meta = null; await this.load(); this.openTypes();
      } catch (err) { Dlg.alert(err.message); }
    };
    if (!d.open) d.showModal();
  }
}
