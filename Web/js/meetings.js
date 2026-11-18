// js/meetings.js — trang Lịch công tác (nền Lịch họp): lịch Ngày / Tuần / Tháng (lưới giờ kiểu HanoiWork, Lần 86) + Danh sách, đăng ký cuộc họp (đặt phòng họp, chọn chủ trì, thành phần),
// sửa / dời / hủy, đề nghị chuẩn bị họp (mở phiếu đề nghị đã điền sẵn). Quy tắc (trùng phòng, họp riêng tư, quyền) nằm ở server/meetings.js.
// Bấm ô trống trên lưới giờ = đăng ký cuộc họp đúng ngày / giờ đó. Điện thoại: chế độ Tuần hiện dạng danh sách theo ngày (7 cột quá hẹp).
const MEET_COLORS = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#db2777', '#0891b2']; // màu theo phòng họp (thứ tự trong danh mục)
const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const DOW_LONG = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const HOUR_PX = 56; // chiều cao 1 giờ trên lưới

class MeetingPage {
  /** Lần 211 (SPA): rời trang → dừng bộ đếm, bỏ qua sự kiện cũ (không vẽ vào trang khác) */
  dispose() { this.dead = true; clearInterval(this._iv); this.closeAsk(); }
  /** Tổ chức tắt Lịch họp: chỉ ẩn lớp Họp (đọc lúc dùng vì thông tin tài khoản về sau khi trang dựng) */
  get meetOn() { const f = window.__user && window.__user.features; return !(f && f.meetings === false); }
  constructor(api) {
    this.api = api; this.rows = []; this.meta = null; this.bound = false; this.L = new CalLayers(api);
    let v = 'week'; try { v = localStorage.getItem('meetView') || 'week'; } catch { /* bỏ qua */ }
    this.view = ['day', 'week', 'month', 'list'].includes(v) ? v : 'week'; this.date = new Date(); this.date.setHours(0, 0, 0, 0); this.range = 'next';
    this.mini = new Date(this.date.getFullYear(), this.date.getMonth(), 1); // tháng đang xem ở lịch nhỏ
  }
  static isChair = u => Role.isLead(u); // được chủ trì họp = lãnh đạo (khớp Server/meetings.js)
  static iso(d) { return Utils.iso(d); }
  static monday(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
  static add(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
  static dmy(s) { return s.split('-').reverse().join('/'); }
  static mins(t) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }
  /** Tuần ISO (thứ hai đầu tuần) */
  static weekNo(d) { const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())), n = x.getUTCDay() || 7; x.setUTCDate(x.getUTCDate() + 4 - n); return Math.ceil(((x - Date.UTC(x.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7); }
  /** Khoảng ngày đang xem: [từ, đến] */
  span() {
    const d = this.date;
    if (this.view === 'day') return [d, d];
    if (this.view === 'month') { const s = MeetingPage.monday(new Date(d.getFullYear(), d.getMonth(), 1)); return [s, MeetingPage.add(s, 41)]; }
    const m = MeetingPage.monday(d); return [m, MeetingPage.add(m, 6)];
  }

  async load() {
    if (!window.__user) await new Promise(r => { const f = () => { window.removeEventListener('userchange', f); r(); }; window.addEventListener('userchange', f); setTimeout(f, 4000); });   // chờ biết tổ chức có bật Lịch họp không
    try {
      const today = new Date(), [from, to] = this.view !== 'list' ? this.span()
        : this.range === 'past' ? [MeetingPage.add(today, -365), MeetingPage.add(today, -1)] : [today, MeetingPage.add(today, 365)];
      const f = MeetingPage.iso(from), t = MeetingPage.iso(to), lf = this.view === 'list' ? (this.range === 'next' ? [MeetingPage.iso(today), MeetingPage.iso(MeetingPage.add(today, 90))] : null) : [f, t];   // Danh sách: lớp khác chỉ cho 'Sắp tới' (90 ngày)
      if (this.meetOn) this.meta = this.meta || await this.api.req('GET', '/api/meetings/meta'); else this.meta = { rooms: [], admin: false };
      const [rows] = await Promise.all([this.meetOn ? this.api.req('GET', `/api/meetings?from=${f}&to=${t}`) : [], this.L.fetch(...(lf || ['', '']))]);
      this.rows = rows;
      this.fillRooms(); this.render(); this.bind(); Utils.showError('');
      const q = new URLSearchParams(location.search); // đến từ thông báo: calendar.html?id=12
      if (q.has('id') && !this.opened) { this.opened = true; this.openDetail(+q.get('id')); }
      if (q.get('add') && !this.opened && this.meetOn) { this.opened = true; try { history.replaceState(null, '', location.pathname); } catch { /* bỏ qua */ } if (q.get('add') === 'meeting') this.openForm(null); else this.addReminder(); }   // Lần 286: Menu lớn → Tạo nhanh (calendar.html?add=meeting | todo)
    } catch (err) { console.error(err); Utils.showError('Lỗi tải lịch họp: ' + err.message); }
  }
  color(x) { const i = this.meta.rooms.findIndex(r => r.id === x.room_id); return x.location_kind === 'room' && i >= 0 ? MEET_COLORS[i % MEET_COLORS.length] : '#64748b'; }
  fillRooms() {
    const sel = document.getElementById('meetRoom'), cur = sel.value, e = Utils.esc;
    sel.innerHTML = '<option value="">Mọi địa điểm</option>' + this.meta.rooms.map(r => `<option value="${r.id}"${String(r.id) === cur ? ' selected' : ''}>${e(r.name)}</option>`).join('')
      + `<option value="online"${cur === 'online' ? ' selected' : ''}>Trực tuyến</option><option value="other"${cur === 'other' ? ' selected' : ''}>Địa điểm khác</option>`;
    document.getElementById('meetRooms').hidden = !this.meta.admin;
    document.getElementById('meetLegend').innerHTML = this.meta.rooms.map((r, i) => `<span><i style="--c:${MEET_COLORS[i % MEET_COLORS.length]}"></i>${e(r.name)}</span>`).join('')
      + '<span><i style="--c:#64748b"></i>Trực tuyến / nơi khác</span>';
  }
  filtered() {
    const $ = id => document.getElementById(id), room = $('meetRoom').value, mine = $('meetWho').value === 'mine', q = Utils.fold($('meetSearch').value);
    if (!this.meetOn || !this.L.on('meeting')) return [];
    return this.rows.filter(x => (!room || (room === 'online' || room === 'other' ? x.location_kind === room : String(x.room_id) === room && x.location_kind === 'room'))
      && (!mine || x.mine) && (this.view !== 'list' ? x.status === 'active' : this.range === 'cancelled' ? x.status === 'cancelled' : x.status === 'active')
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

  // ===== Vẽ =====
  render() {
    const $ = id => document.getElementById(id), list = this.filtered(), v = this.view, d = this.date;
    const ex = this.L.shown(Utils.fold($('meetSearch').value)), cnt = { meeting: this.meetOn ? this.rows.filter(x => x.status === 'active').length : 0 };
    this.L.events.forEach(x => { cnt[x.kind] = (cnt[x.kind] || 0) + 1; });
    $('calLayers').innerHTML = this.L.chips(cnt, this.meetOn);
    ['meetWho', 'meetRoom', 'meetLegend'].forEach(id => { $(id).hidden = !this.meetOn; }); $('meetAdd').hidden = !(this.meetOn || (window.__user && window.__user.features && window.__user.features.todo) !== false);
    this._ex = ex;
    $('meetViews').value = v; $('meetRange').hidden = v !== 'list'; $('meetWeekNav').hidden = v === 'list';
    $('meetWeekLabel').innerHTML = v === 'week' ? `Tuần ${MeetingPage.weekNo(MeetingPage.monday(d))} <small>Tháng ${MeetingPage.monday(d).getMonth() + 1}, ${MeetingPage.monday(d).getFullYear()}</small>`
      : v === 'day' ? `${DOW_LONG[d.getDay()]} <small>${Utils.formatDate(d)}</small>` : v === 'month' ? `Tháng ${d.getMonth() + 1} <small>${d.getFullYear()}</small>` : 'Danh sách cuộc họp';
    $('meetWeek').hidden = v === 'list'; $('meetListWrap').hidden = v !== 'list';
    if (v === 'list') this.renderList(list, ex);
    else if (v === 'month') this.renderMonth(list, ex);
    else if (v === 'week' && Utils.isMobile()) this.renderAgenda(list, ex);
    else this.renderGrid(list, v === 'day' ? [d] : [0, 1, 2, 3, 4, 5, 6].map(i => MeetingPage.add(MeetingPage.monday(d), i)), ex);
    this.renderMini();
    $('meetTotal').textContent = `${list.length} cuộc họp` + (ex.length ? ` · ${ex.length} việc khác` : '') + (this.L.err ? ' · (không tải được các lớp khác)' : '');
  }
  /** Lưới giờ (Ngày / Tuần): khung 7h–18h, nới ra nếu có cuộc họp / nhắc việc ngoài khung; mục chồng giờ chia làn.
   *  Cuộc họp + nhắc việc có giờ nằm trên lưới; nhiệm vụ, gói thầu, bảo hành, nhắc việc cả ngày nằm ở hàng "Cả ngày" phía trên (Lần 278). */
  renderGrid(list, days, ex = []) {
    const e = Utils.esc, today = MeetingPage.iso(new Date()), ds = days.map(MeetingPage.iso), P = n => String(n).padStart(2, '0');
    const endOf = t => { const m = Math.min(MeetingPage.mins(t) + 30, 24 * 60 - 1); return `${P(Math.floor(m / 60))}:${P(m % 60)}`; };   // nhắc việc: khối 30 phút
    const items = list.filter(x => ds.includes(x.day)).map(x => ({ k: 'm', x, day: x.day, start: x.start, end: x.end }))
      .concat(ex.filter(x => CalLayers.timed(x) && ds.includes(x.date)).map(x => ({ k: 'e', x, day: x.date, start: x.time, end: endOf(x.time) })));
    const allday = ex.filter(x => !CalLayers.timed(x) && ds.includes(x.date));
    let h0 = 7, h1 = 18;
    items.forEach(x => { h0 = Math.min(h0, Math.floor(MeetingPage.mins(x.start) / 60)); h1 = Math.max(h1, Math.ceil(MeetingPage.mins(x.end) / 60)); });
    const hours = []; for (let h = h0; h < h1; h++) hours.push(h);
    const col = (day, i) => {
      const its = items.filter(x => x.day === day).sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end)), lanes = [];
      its.forEach(x => { let l = lanes.findIndex(end => end <= x.start); if (l < 0) { l = lanes.length; lanes.push(''); } lanes[l] = x.end; x._lane = l; });
      its.forEach(x => { x._n = Math.max(1, ...its.filter(y => y.start < x.end && y.end > x.start).map(y => y._lane + 1)); });
      const now = new Date(), nowM = now.getHours() * 60 + now.getMinutes();
      return `<div class="mg-col${day === today ? ' today' : ''}${days[i].getDay() % 6 === 0 ? ' weekend' : ''}" data-day="${day}">
        ${hours.map(h => `<div class="mg-slot" data-h="${h}"></div>`).join('')}
        ${day === today && nowM >= h0 * 60 && nowM <= h1 * 60 ? `<div class="mg-now" style="top:${(nowM - h0 * 60) / 60 * HOUR_PX}px"></div>` : ''}
        ${its.map(o => { const x = o.x, top = (MeetingPage.mins(o.start) - h0 * 60) / 60 * HOUR_PX, ht = Math.max(22, (MeetingPage.mins(o.end) - MeetingPage.mins(o.start)) / 60 * HOUR_PX - 2),
            pos = `top:${top}px;height:${ht}px;left:calc(${o._lane / o._n * 100}% + 2px);width:calc(${100 / o._n}% - 4px)`;
          if (o.k === 'e') return `<button type="button" class="mg-ev short todo${x.late ? ' late' : ''}" data-ex="${x._i}" style="--c:${CalLayers.COLOR.todo};${pos}" title="${e(x.title)} · nhắc lúc ${x.time}"><i class="fa-solid fa-bell" aria-hidden="true"></i><b>${x.time} ${e(x.title)}</b></button>`;
          return `<button type="button" class="mg-ev${x.full ? '' : ' masked'}${ht < 44 ? ' short' : ''}" data-id="${x.id}" style="--c:${this.color(x)};${pos}"
            title="${e(x.title)} · ${x.start}–${x.end} · ${e(x.place)}"><b>${e(x.title)}</b><span>${x.start} – ${x.end}</span><span class="p">${e(x.place)}</span></button>`; }).join('')}</div>`;
    };
    const adCell = day => { const l = allday.filter(x => x.date === day).sort(CalLayers.byTime), max = 3;
      return `<div class="mg-adc" data-day="${day}">${l.slice(0, max).map(x => this.L.pill(x)).join('')}${l.length > max ? `<button type="button" class="uc-more" data-goday="${day}">+${l.length - max} nữa</button>` : ''}</div>`; };
    document.getElementById('meetWeek').innerHTML = `<div class="mgrid" style="--cols:${days.length}">
      <div class="mg-head"><div class="mg-gmt">GMT+07</div>${days.map((d, i) => `<div class="mg-dh${ds[i] === today ? ' today' : ''}"><small>${DOW[d.getDay()] === 'CN' ? 'CN' : 'Th' + (d.getDay() + 1)}</small><b>${d.getDate()}</b></div>`).join('')}</div>
      ${allday.length ? `<div class="mg-allday"><div class="mg-adl">Cả ngày</div>${ds.map(adCell).join('')}</div>` : ''}
      <div class="mg-scroll"><div class="mg-body"><div class="mg-hours">${hours.map(h => `<div>${String(h).padStart(2, '0')}:00</div>`).join('')}</div>${ds.map(col).join('')}</div></div></div>`;
    const sc = document.querySelector('#meetWeek .mg-scroll'), first = items.length ? Math.min(...items.map(x => MeetingPage.mins(x.start))) : 8 * 60;
    if (sc) sc.scrollTop = Math.max(0, (first - h0 * 60) / 60 * HOUR_PX - 20); // cuộn tới mục sớm nhất
  }
  /** Mục của một ngày (họp + lớp khác) gộp một danh sách, sắp: cả ngày trước, rồi theo giờ */
  dayItems(list, ex, ds) {
    const a = list.filter(x => x.day === ds).map(x => ({ k: 'm', x, t: x.start })), b = ex.filter(x => x.date === ds).map(x => ({ k: 'e', x, t: x.time || '' }));
    return a.concat(b).sort((p, q) => p.t.localeCompare(q.t));
  }
  /** Tháng: 6 tuần × 7 ngày, mỗi ô tối đa 3 mục + "+n" */
  renderMonth(list, ex = []) {
    const e = Utils.esc, [s] = this.span(), today = MeetingPage.iso(new Date()), m = this.date.getMonth();
    const one = o => o.k === 'm' ? `<button type="button" class="mm-ev${o.x.full ? '' : ' masked'}" data-id="${o.x.id}" style="--c:${this.color(o.x)}" title="${e(o.x.title)} · ${e(o.x.place)}"><i></i>${o.x.start} ${e(o.x.title)}</button>`
      : `<button type="button" class="mm-ev ex${o.x.late ? ' late' : ''}" data-ex="${o.x._i}" style="--c:${CalLayers.COLOR[o.x.kind]}" title="${e(o.x.title)}"><i></i>${o.x.time ? o.x.time + ' ' : ''}${e(o.x.title)}</button>`;
    document.getElementById('meetWeek').innerHTML = `<div class="mmonth"><div class="mm-head">${['Th2', 'Th3', 'Th4', 'Th5', 'Th6', 'Th7', 'CN'].map(x => `<div>${x}</div>`).join('')}</div><div class="mm-grid">
      ${Array.from({ length: 42 }, (_, i) => { const d = MeetingPage.add(s, i), ds = MeetingPage.iso(d), its = this.dayItems(list, ex, ds);
        return `<div class="mm-cell${d.getMonth() !== m ? ' out' : ''}${ds === today ? ' today' : ''}" data-day="${ds}"><span class="mm-d">${d.getDate()}</span>
          ${its.slice(0, 3).map(one).join('')}
          ${its.length > 3 ? `<button type="button" class="mm-more" data-goday="${ds}">+${its.length - 3} mục</button>` : ''}</div>`; }).join('')}</div></div>`;
  }
  /** Điện thoại, chế độ Tuần: các ngày có mục, xếp dọc */
  renderAgenda(list, ex = []) {
    const e = Utils.esc, today = MeetingPage.iso(new Date()), m = MeetingPage.monday(this.date);
    const html = [0, 1, 2, 3, 4, 5, 6].map(i => {
      const d = MeetingPage.add(m, i), ds = MeetingPage.iso(d), items = this.dayItems(list, ex, ds);
      return items.length ? `<div class="mw-day${ds === today ? ' today' : ''}"><div class="mw-head"><b>${DOW[d.getDay()]}</b> ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}</div>
        ${items.map(o => { const x = o.x; return o.k === 'e'
          ? `<button type="button" class="mw-item ex${x.late ? ' late' : ''}" data-ex="${x._i}" style="--c:${CalLayers.COLOR[x.kind]}"><span class="t">${x.time || 'Cả ngày'}</span><b>${e(x.title)}</b><span class="p"><i class="fa-solid ${CalLayers.KINDS[x.kind][1]}"></i> ${CalLayers.KINDS[x.kind][0]}${x.late ? ' · quá hạn' : ''}${x.who ? ' · ' + e(x.who) : ''}</span></button>`
          : `<button type="button" class="mw-item${x.full ? '' : ' masked'}" data-id="${x.id}" style="--c:${this.color(x)}">
          <span class="t">${x.start}–${x.end}</span><b>${e(x.title)}</b><span class="p"><i class="fa-solid fa-location-dot"></i> ${e(x.place)}</span>${x.chair_name ? `<span class="p"><i class="fa-solid fa-user-tie"></i> ${e(x.chair_name)}</span>` : ''}</button>`; }).join('')}</div>` : '';
    }).join('');
    document.getElementById('meetWeek').innerHTML = `<div class="meet-week${html ? '' : ' none'}">${html || Utils.empty({ icon: 'calendar-day', title: 'Tuần này chưa có lịch nào', text: 'Bấm Lên lịch để thêm cuộc họp mới, hoặc xem tuần sau.', actions: [{ label: 'Lên lịch', click: '#meetAdd' }, { label: 'Xem tuần sau', click: '#meetNext', ghost: true }] })}</div>`;
  }
  renderList(list, ex = []) {
    const e = Utils.esc;
    const rows = list.map(x => ({ d: x.day, t: x.start, html: `<tr data-id="${x.id}">
      <td>${DOW[Utils.parseDate(x.day).getDay()]}, ${MeetingPage.dmy(x.day)}</td><td>${x.start}–${x.end}</td>
      <td class="pkg-name meet-title"><b>${e(x.title)}</b>${x.private ? ' <span class="badge s-info"><i class="fa-solid fa-lock"></i> Riêng tư</span>' : ''}${x.cancel_note ? `<span class="pkg-sub">Lý do hủy: ${e(x.cancel_note)}</span>` : ''}</td>
      <td><span class="meet-dot" style="--c:${this.color(x)}"></span>${e(x.place)}</td><td>${e(x.chair_name || '—')}</td><td>${this.pill(x)}</td></tr>` }))
      .concat(this.range === 'next' ? ex.map(x => ({ d: x.date, t: x.time || '', html: `<tr data-ex="${x._i}">
      <td>${DOW[Utils.parseDate(x.date).getDay()]}, ${MeetingPage.dmy(x.date)}</td><td>${x.time || 'Cả ngày'}</td>
      <td class="pkg-name meet-title"><b><i class="fa-solid ${CalLayers.KINDS[x.kind][1]}" style="color:${CalLayers.COLOR[x.kind]}" aria-hidden="true"></i> ${e(x.title)}</b></td>
      <td>—</td><td>${e(x.who || '—')}</td><td><span class="st-pill sm ${x.late ? 'st-cancel' : 'st-open'}">${x.late ? 'Quá hạn' : CalLayers.KINDS[x.kind][0]}</span></td></tr>` })) : [])
      .sort((a, b) => a.d.localeCompare(b.d) || a.t.localeCompare(b.t));
    document.querySelector('#meetTable tbody').innerHTML = rows.length ? rows.map(r => r.html).join('') : `<tr><td colspan="6" class="empty">Không có lịch nào</td></tr>`;
  }
  /** Lịch tháng nhỏ bên trái: bấm ngày → nhảy tới ngày đó (giữ chế độ xem; Danh sách → Ngày) */
  renderMini() {
    const box = document.getElementById('meetMini'), mm = this.mini, s = MeetingPage.monday(mm), today = MeetingPage.iso(new Date());
    const [a, b] = this.view === 'list' ? ['', ''] : this.span().map(MeetingPage.iso), sel = MeetingPage.iso(this.date);
    box.innerHTML = `<div class="mc-head"><b>Tháng ${mm.getMonth() + 1} ${mm.getFullYear()}</b><button type="button" data-mm="-1" aria-label="Tháng trước"><i class="fa-solid fa-chevron-left"></i></button><button type="button" data-mm="1" aria-label="Tháng sau"><i class="fa-solid fa-chevron-right"></i></button></div>
      <div class="mc-grid">${['Th2', 'Th3', 'Th4', 'Th5', 'Th6', 'Th7', 'CN'].map(x => `<small>${x}</small>`).join('')}
      ${Array.from({ length: 42 }, (_, i) => { const d = MeetingPage.add(s, i), ds = MeetingPage.iso(d);
        return `<button type="button" data-go="${ds}" class="${d.getMonth() !== mm.getMonth() ? 'out' : ''}${ds === today ? ' today' : ''}${ds === sel ? ' sel' : ''}${this.view === 'week' && ds >= a && ds <= b ? ' inweek' : ''}">${d.getDate()}</button>`; }).join('')}</div>`;
  }
  go(d) { this.date = d; this.mini = new Date(d.getFullYear(), d.getMonth(), 1); return this.load(); }
  bind() {
    if (this.bound) return; this.bound = true;
    const $ = id => document.getElementById(id), reload = () => this.load();
    ['meetRoom', 'meetWho', 'meetSearch'].forEach(id => $(id).addEventListener('input', () => this.render()));
    $('meetViews').addEventListener('change', () => { this.view = $('meetViews').value; try { localStorage.setItem('meetView', this.view); } catch { /* bỏ qua */ } reload(); });
    $('meetRange').addEventListener('input', () => { this.range = $('meetRange').value; reload(); });
    const step = n => { const d = new Date(this.date); if (this.view === 'month') d.setMonth(d.getMonth() + n, 1); else d.setDate(d.getDate() + n * (this.view === 'day' ? 1 : 7)); this.go(d); };
    $('meetPrev').onclick = () => step(-1);
    $('meetNext').onclick = () => step(1);
    $('meetToday').onclick = () => { const d = new Date(); d.setHours(0, 0, 0, 0); this.go(d); };
    $('meetMini').addEventListener('click', ev => {
      const n = ev.target.closest('[data-mm]'); if (n) { this.mini.setMonth(this.mini.getMonth() + +n.dataset.mm); return this.renderMini(); }
      const g = ev.target.closest('[data-go]'); if (!g) return;
      if (this.view === 'list') { this.view = 'day'; }
      this.go(Utils.parseDate(g.dataset.go));
    });
    $('meetWeek').addEventListener('click', ev => {
      const x = ev.target.closest('[data-ex]'); if (x) return this.L.open(+x.dataset.ex);
      const b = ev.target.closest('[data-id]'); if (b) return this.openDetail(+b.dataset.id);
      const gd = ev.target.closest('[data-goday]'); if (gd) { this.view = 'day'; return this.go(Utils.parseDate(gd.dataset.goday)); }
      const slot = ev.target.closest('.mg-slot'); // ô trống trên lưới giờ → đăng ký đúng ngày / giờ
      if (slot) return this.askType({ slot: { day: slot.parentElement.dataset.day, h: +slot.dataset.h }, at: { x: ev.clientX, y: ev.clientY } });   // ô trống: hỏi Cuộc họp / Nhắc việc đúng giờ đó
      const cell = ev.target.closest('.mm-cell'); if (cell && ev.target.classList.contains('mm-d')) { this.view = 'day'; this.go(Utils.parseDate(cell.dataset.day)); }
    });
    document.querySelector('#meetTable tbody').addEventListener('click', ev => { const tr = ev.target.closest('tr[data-id]'); if (tr) return this.openDetail(+tr.dataset.id); const ex = ev.target.closest('tr[data-ex]'); if (ex) this.L.open(+ex.dataset.ex); });
    $('calLayers').addEventListener('click', ev => { const c = ev.target.closest('[data-layer]'); if (c) { this.L.toggle(c.dataset.layer); this.render(); } });
    $('meetAdd').onclick = () => this.askType();
    $('meetRooms').onclick = () => this.openRooms();
    matchMedia('(max-width: 860px)').addEventListener('change', () => { if (!this.dead) this.render(); });
    this._iv = setInterval(() => { if (!this.dead && !document.hidden && (this.view === 'week' || this.view === 'day')) { const n = document.querySelector('.mg-now'); if (n) this.render(); } }, 60e3); // vạch giờ hiện tại
  }

  // ===== Lên lịch (Lần 279, gộp lịch đợt 3): menu chọn loại — Cuộc họp / Nhắc việc / Nhiệm vụ; bấm ô trống trên lưới giờ → hỏi Cuộc họp / Nhắc việc đúng giờ đó =====
  /** Người này có quyền tạo nhiệm vụ không (hỏi một lần) */
  async canAddTask() {
    if (this._canTask === undefined) { try { this._canTask = !!((await this.api.req('GET', '/api/tasks/meta')) || {}).canCreate; } catch { this._canTask = false; } }
    return this._canTask;
  }
  closeAsk() { if (this._ask) { this._ask.remove(); this._ask = null; } document.removeEventListener('pointerdown', this._askDown, true); document.removeEventListener('keydown', this._askKey, true); }
  /** Mở hộp thêm nhắc việc (dùng chung mã với trang Nhắc việc); due = giờ điền sẵn (ms) hoặc undefined */
  addReminder(due) {
    if (typeof ReminderPage === 'undefined') return Dlg.alert('Chưa tải được hộp nhắc việc, hãy tải lại trang.');
    if (!this.rm) { this.rm = new ReminderPage(this.api); this.rm.refresh = async () => { if (!this.dead) await this.load(); }; }
    this.rm.openForm(null, due != null ? { due } : null);
  }
  /** Chọn loại rồi thêm. opt.slot = { day, h } khi bấm ô trống (không có Nhiệm vụ: nhiệm vụ không gắn giờ); opt.at = { x, y } toạ độ bấm; mặc định: dưới nút Lên lịch */
  async askType(opt = {}) {
    this.closeAsk();
    const slot = opt.slot, f = (window.__user && window.__user.features) || {}, P = n => String(n).padStart(2, '0');
    const items = [];
    if (this.meetOn) items.push(['meeting', 'fa-calendar-days', 'Cuộc họp', 'Đặt phòng, chọn chủ trì và thành phần']);
    if (f.todo !== false) items.push(['todo', 'fa-bell', 'Nhắc việc', 'Việc riêng của bạn, nhắc đúng giờ']);
    if (!slot && await this.canAddTask()) items.push(['task', 'fa-list-check', 'Nhiệm vụ', 'Giao việc, theo dõi tiến độ']);
    if (!items.length) return;
    const day = slot ? slot.day : (this.view === 'day' ? MeetingPage.iso(this.date) : ''), hh = slot ? `${P(slot.h)}:00` : '';
    const run = k => {
      this.closeAsk();
      if (k === 'meeting') this.openForm(null, slot ? { day: slot.day, start: hh, end: `${P(Math.min(slot.h + 1, 23))}:00` } : (day ? { day } : null));
      else if (k === 'todo') this.addReminder(slot ? new Date(`${slot.day}T${hh}`).getTime() : (day ? new Date(`${day}T08:00`).getTime() : undefined));
      else { const a = document.createElement('a'); a.href = 'tasks.html?add=1'; document.body.appendChild(a); a.click(); a.remove(); }   // trang Nhiệm vụ mở sẵn hộp thêm (đường dẫn của nút "+" nổi)
    };
    if (items.length === 1) return run(items[0][0]);   // chỉ một lựa chọn: không cần hỏi
    const m = document.createElement('div'); m.className = 'cal-menu'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', 'Chọn loại để lên lịch');
    m.innerHTML = (slot ? `<p class="cal-menu-h"><i class="fa-regular fa-clock" aria-hidden="true"></i> ${hh} · ${MeetingPage.dmy(slot.day)}</p>` : '')
      + items.map(([k, ic, t, s]) => `<button type="button" role="menuitem" data-k="${k}"><i class="fa-solid ${ic}" aria-hidden="true"></i><span><b>${t}</b><small>${s}</small></span></button>`).join('');
    document.body.appendChild(m); this._ask = m;
    const r = opt.at ? null : document.getElementById('meetAdd').getBoundingClientRect(), W = m.offsetWidth, H = m.offsetHeight, vw = innerWidth, vh = innerHeight;
    const left = Math.max(8, Math.min(opt.at ? opt.at.x : r.right - W, vw - W - 8)), top = Math.max(8, Math.min(opt.at ? opt.at.y : r.bottom + 6, vh - H - 8));
    m.style.left = left + 'px'; m.style.top = top + 'px';
    m.addEventListener('click', ev => { const b = ev.target.closest('[data-k]'); if (b) run(b.dataset.k); });
    this._askDown = ev => { if (!m.contains(ev.target)) this.closeAsk(); };
    this._askKey = ev => {
      const bs = [...m.querySelectorAll('button')], i = bs.indexOf(document.activeElement);
      if (ev.key === 'Escape') { ev.stopPropagation(); this.closeAsk(); } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); bs[(i + (ev.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length].focus(); }
    };
    document.addEventListener('pointerdown', this._askDown, true); document.addEventListener('keydown', this._askKey, true);
    m.querySelector('button').focus();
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
        <p class="pkg-meta">${x.calendar_name ? 'Lịch: ' + e(x.calendar_name) + ' · ' : ''}Đăng ký bởi ${e(x.created_by_name)} · ${new Date(x.created_at).toLocaleString('vi-VN')}</p>`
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
  /** pre = { day, start, end }: điền sẵn khi bấm ô trống trên lưới giờ / Lên lịch ở chế độ Ngày */
  openForm(x, pre) {
    const d = document.getElementById('meetForm'), e = Utils.esc, M = this.meta, users = M.users, roomCap = id => (M.rooms.find(r => r.id === id) || {}).capacity || 0;
    const sel = new Set(x ? x.people_ids : []), cals = M.calendars || [];
    const loc = x ? (x.location_kind === 'room' ? String(x.room_id) : x.location_kind) : String((M.rooms[0] || {}).id || 'online');
    // Lần 89: ô Chủ trì chỉ liệt kê lãnh đạo tổ chức / lãnh đạo phòng, đơn vị (sửa cuộc họp cũ: giữ người chủ trì hiện tại)
    // Lần 268: cả chủ trì lẫn thành phần chỉ gồm người thuộc nhánh của LỊCH đang chọn (tạo mới); sửa cuộc họp cũ thì không lọc
    const inCal = (u, cal) => !!x || !cal || (u.nodes || []).includes(cal);
    const chairHtml = (cal, cur) => '<option value="">— Chọn người chủ trì —</option>' + (cs => [...new Set(cs.map(u => u.dept))].map(g => `<optgroup label="${e(g)}">${cs.filter(u => u.dept === g)
      .map(u => `<option value="${u.id}"${cur === u.id ? ' selected' : ''}>${e(u.name)}</option>`).join('')}</optgroup>`).join(''))(users.filter(u => inCal(u, cal) && (MeetingPage.isChair(u) || (x && x.chair_id === u.id))));
    const pickHtml = (cal, on) => (us => [...new Set(us.map(u => u.dept))].map(g => `<div class="mp-group"><div class="mp-gh">${e(g)} <a href="#" data-all>chọn cả</a></div>
      ${us.filter(u => u.dept === g).map(u => `<label class="mp-u" data-n="${e(Utils.fold(u.name))}"><input type="checkbox" value="${u.id}"${on.has(u.id) ? ' checked' : ''}> ${e(u.name)}</label>`).join('')}</div>`).join(''))(users.filter(u => inCal(u, cal)));
    const cal0 = (cals.find(c => c.default) || cals[0] || {}).id || 0;
    d.className = 'task-form meet-form';
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button>
      <form><h3><i class="fa-solid fa-calendar-plus"></i> ${x ? 'Sửa / dời lịch họp' : 'Đăng ký lịch họp'}</h3><div class="form-grid">
        <label class="wide">Tên cuộc họp / hội nghị<input name="title" maxlength="300" value="${e(x ? x.raw_title || '' : '')}" placeholder="VD: Họp giao ban tháng 11; Hội nghị sơ kết 6 tháng"></label>
        <label class="chk-line wide"><input type="checkbox" name="private"${x && x.private ? ' checked' : ''}> Họp riêng tư — người ngoài chỉ thấy phòng bận, không thấy tên, chủ trì, thành phần, nội dung (không cần ghi tên)</label>
        <label>Ngày họp *<input type="date" name="day" required value="${x ? x.day : (pre && pre.day) || MeetingPage.iso(new Date())}"></label>
        <label>Từ giờ *<input type="time" name="start" required value="${x ? x.start : (pre && pre.start) || '08:00'}"></label>
        <label>Đến giờ *<input type="time" name="end" required value="${x ? x.end : (pre && pre.end) || '10:00'}"></label>
        <label>Địa điểm *<select name="loc">${M.rooms.map(r => `<option value="${r.id}"${loc === String(r.id) ? ' selected' : ''}>${e(r.name)}${r.capacity ? ` (${r.capacity} chỗ)` : ''}</option>`).join('')}
          <option value="online"${loc === 'online' ? ' selected' : ''}>Trực tuyến</option><option value="other"${loc === 'other' ? ' selected' : ''}>Địa điểm khác…</option></select></label>
        <label class="meet-other">Ghi địa điểm *<input name="location_text" maxlength="200" value="${e(x ? x.location_text || '' : '')}" placeholder="VD: UBND huyện Gia Viễn"></label>
        ${!x && (M.calendars || []).length > 1 ? `<label class="wide">Đăng lên lịch của<select name="calendar_node_id">${M.calendars.map(c => `<option value="${c.id}"${c.default ? ' selected' : ''}>${e(c.name)} (Cấp ${c.level})${c.default ? '' : ' — được cấp quyền'}</option>`).join('')}</select></label>` : ''}
        <label>Chủ trì *<select name="chair_id" required>${chairHtml(cal0, x && x.chair_id)}</select></label>
        <div class="wide meet-pick"><div class="meet-pick-head"><span>Thành phần tham dự <b class="meet-count"></b></span><input type="search" placeholder="Tìm người..." aria-label="Tìm người"></div>
          <div class="meet-pick-list">${pickHtml(cal0, sel)}</div></div>
        <label class="wide">Khách mời ngoài cơ quan<textarea name="guests" rows="2" maxlength="2000" placeholder="VD: Đại diện đơn vị phối hợp; Lãnh đạo cơ quan bạn...">${e(x ? x.guests || '' : '')}</textarea></label>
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
    if (f.elements.calendar_node_id) f.elements.calendar_node_id.addEventListener('change', () => { // đổi lịch → chủ trì / thành phần theo nhánh của lịch mới (giữ người đang chọn nếu còn trong danh sách)
      const cal = +f.elements.calendar_node_id.value, keep = new Set(picked()), ch = +f.elements.chair_id.value;
      f.elements.chair_id.innerHTML = chairHtml(cal, ch); list.innerHTML = pickHtml(cal, keep); sync(); });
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
        location_kind: /^\d+$/.test(loc2) ? 'room' : loc2, room_id: /^\d+$/.test(loc2) ? +loc2 : null, location_text: v.location_text, people_ids: picked(), guests: v.guests, people: +v.people, content: v.content, ...(v.calendar_node_id ? { calendar_node_id: +v.calendar_node_id } : {}) };
      b.disabled = true;
      try {
        const r = await this.api.req(x ? 'PATCH' : 'POST', '/api/meetings' + (x ? '/' + x.id : ''), body), bad = att ? await att.save(r.id) : [];
        d.close(); Utils.toast(x ? 'Đã lưu cuộc họp' : 'Đã đăng ký lịch họp');
        if (this.view !== 'list') { this.date = Utils.parseDate(r.day); this.mini = new Date(this.date.getFullYear(), this.date.getMonth(), 1); }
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
    // Lần 90: ô nhập kiểu form của trang, "Dùng" là công tắc, các nút tách rời nhau
    const sw = on => `<label class="switch" title="Đang dùng"><input type="checkbox" name="active"${on ? ' checked' : ''}><span></span></label>`;
    d.className = 'task-form meet-rooms';
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button><h3><i class="fa-solid fa-door-open"></i> Phòng họp</h3>
      <p class="hint"><i class="fa-solid fa-circle-info"></i> Sức chứa = 0: không cảnh báo vượt chỗ. Phòng đã có cuộc họp thì không xóa được, chỉ ẩn (bỏ "Dùng").</p>
      <div class="table-wrap"><table><thead><tr><th>Tên phòng</th><th>Sức chứa</th><th>Dùng</th><th></th></tr></thead><tbody>
        ${list.map(r => `<tr data-id="${r.id}"><td><input name="name" value="${e(r.name)}" maxlength="100" aria-label="Tên phòng"></td><td><input name="capacity" type="number" min="0" value="${r.capacity}" aria-label="Sức chứa"></td>
          <td class="c">${sw(r.active)}</td>
          <td class="mr-acts"><button type="button" class="mr-btn" data-save title="Lưu"><i class="fa-solid fa-floppy-disk"></i></button><button type="button" class="mr-btn danger" data-del title="Xóa"><i class="fa-solid fa-trash"></i></button></td></tr>`).join('')}
        <tr class="mr-new"><td><input name="name" maxlength="100" placeholder="Thêm phòng mới..." aria-label="Tên phòng mới"></td><td><input name="capacity" type="number" min="0" value="0" aria-label="Sức chứa"></td><td class="c">${sw(true)}</td>
          <td class="mr-acts"><button type="button" class="mr-btn add" data-save title="Thêm"><i class="fa-solid fa-plus"></i></button></td></tr>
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
