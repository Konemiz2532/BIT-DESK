// js/reminders.js — trang NHẮC VIỆC cá nhân (Lần 271; thiết kế lại UI/UX Lần 274). Dữ liệu: /api/todos (riêng tư tuyệt đối, chỉ chủ; quy tắc nằm ở Server/todos.js).
// Thanh công cụ: tìm + "Thêm nhắc việc" MỞ HỘP ĐẦY ĐỦ (như trang Nhiệm vụ). Hộp thêm / sửa: tiêu đề, ghi chú, giờ nhắc chọn nhanh NGAY TRONG HỘP (mặc định đã chọn giờ hợp lý) hoặc ngày + giờ riêng,
// "Nhắc trước & lặp lại" gập sẵn. Danh sách nhóm Quá hạn · Hôm nay · Sắp tới · Không hạn · (Đã xong gập lại); tick xong / mở lại, hoãn nhắc, chuyển thành nhiệm vụ, sửa, xóa.
// Mở từ thông báo: reminders.html?id=<việc> → cuộn tới + nháy sáng; ?add=1 (nút "+" nổi ở mọi trang) → mở hộp thêm. Không dùng hộp chọn mặc định của trình duyệt (NOTE mục 4).
const RM_DOW = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const RM_LEADS = [[0, 'Đúng giờ'], [10, '10 phút'], [30, '30 phút'], [60, '1 giờ'], [120, '2 giờ'], [1440, '1 ngày'], [2880, '2 ngày'], [10080, '1 tuần']];
const RM_REPEAT = [['none', 'Không lặp'], ['daily', 'Hằng ngày'], ['weekdays', 'Các ngày làm việc'], ['weekly', 'Hằng tuần'], ['monthly', 'Hằng tháng'], ['yearly', 'Hằng năm']];
const RM_UNIT = { daily: 'ngày', weekly: 'tuần', monthly: 'tháng', yearly: 'năm' };
const RM_FILTERS = [['open', 'Chưa xong', 'list-check'], ['all', 'Tất cả', 'inbox'], ['today', 'Hôm nay', 'sun'], ['soon', 'Sắp tới', 'calendar-days'], ['overdue', 'Quá hạn', 'triangle-exclamation'], ['none', 'Không hạn', 'infinity'], ['done', 'Đã xong', 'circle-check']];

class ReminderPage {
  constructor(api) {
    this.api = api; this.items = []; this.meta = null; this.bound = false; this.dead = false; this.q = ''; this.showDone = false; this.flash = null;
    let f = 'open'; try { f = localStorage.getItem('rmFilter') || 'open'; } catch { /* bỏ qua */ }
    this.filter = RM_FILTERS.some(x => x[0] === f) ? f : 'open';
  }
  /** Rời trang: dừng bộ đếm, đóng menu (không vẽ vào trang khác) */
  dispose() { this.dead = true; clearInterval(this._iv); clearTimeout(this._flt); this.closeMenu(); }

  // ===== Thời gian =====
  static p2(n) { return String(n).padStart(2, '0'); }
  static day0(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
  static at(d, h, m = 0) { const x = new Date(d); x.setHours(h, m, 0, 0); return x.getTime(); }
  static local(ms) { const d = new Date(ms), p = ReminderPage.p2; return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; }
  /** "Hôm nay · 17:00", "Ngày mai · cả ngày", "Thứ sáu 20/11 · 09:00", "03/02/2027 · 08:00" */
  static when(it) {
    const d = new Date(it.due_at), now = new Date(), p = ReminderPage.p2, diff = Math.round((ReminderPage.day0(d) - ReminderPage.day0(now)) / 864e5);
    const dm = `${p(d.getDate())}/${p(d.getMonth() + 1)}`;
    const day = diff === 0 ? 'Hôm nay' : diff === 1 ? 'Ngày mai' : diff === -1 ? 'Hôm qua' : diff > 1 && diff < 7 ? `${RM_DOW[d.getDay()]} ${dm}` : d.getFullYear() === now.getFullYear() ? dm : `${dm}/${d.getFullYear()}`;
    return it.all_day ? `${day} · cả ngày` : `${day} · ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  static late(it) {
    const ms = Date.now() - it.due_at, m = Math.round(ms / 6e4), h = Math.round(ms / 36e5), d = Math.round(ms / 864e5);
    return it.all_day || m >= 1440 ? `${Math.max(d, 1)} ngày` : m >= 60 ? `${h} giờ` : `${Math.max(m, 1)} phút`;
  }
  /** Nhóm của một việc: done | none | overdue | today | soon (việc cả ngày chỉ quá hạn khi sang ngày khác) */
  static group(it) {
    if (it.status === 'done') return 'done'; if (it.due_at == null) return 'none';
    const today = ReminderPage.day0(new Date()).getTime(), dd = ReminderPage.day0(new Date(it.due_at)).getTime();
    if (it.all_day ? dd < today : it.due_at < Date.now()) return 'overdue'; return dd === today ? 'today' : 'soon';
  }
  /** Giờ gợi ý: [mã, nhãn, ms] — Chiều nay 17:00 (trước 16:30) / Tối nay 20:00 (trước 20:00), Sáng mai 08:00, Tuần sau (thứ Hai) 08:00 */
  static slots() {
    const now = new Date(), tm = new Date(now), mon = new Date(now), h = now.getHours() + now.getMinutes() / 60, out = [];
    tm.setDate(tm.getDate() + 1); mon.setDate(mon.getDate() + ((8 - mon.getDay()) % 7 || 7));
    if (h < 16.5) out.push(['today', 'Chiều nay', ReminderPage.at(now, 17)]); else if (h < 20) out.push(['today', 'Tối nay', ReminderPage.at(now, 20)]);
    out.push(['tomorrow', 'Sáng mai', ReminderPage.at(tm, 8)], ['nextweek', 'Tuần sau', ReminderPage.at(mon, 8)]);
    return out;
  }
  static presets() { return ReminderPage.slots().map(([, t, ms]) => [t, ms]); }

  // ===== Tải + vẽ =====
  async load() {
    const rows = await this.api.req('GET', '/api/todos?status=all'); if (this.dead) return;
    this.items = rows; this.bind(); this.render(); this.deepLink();
    if (!this.meta) this.api.req('GET', '/api/tasks/meta').then(m => { if (this.dead) return; this.meta = m; this.render(); }).catch(() => { /* không có quyền tạo nhiệm vụ: ẩn nút chuyển */ });
    if (!this._addDone && new URLSearchParams(location.search).get('add')) { this._addDone = true; try { history.replaceState(null, '', location.pathname); } catch { /* bỏ qua */ } this.openForm(null); }   // nút "+" nổi ở trang khác
    if (!this._iv) this._iv = setInterval(() => { if (!this._menu && !document.getElementById('rmForm').open) this.render(); }, 60000);   // việc tự chuyển nhóm theo thời gian
  }
  counts() { const c = { all: this.items.length, open: 0, today: 0, soon: 0, overdue: 0, none: 0, done: 0 }; this.items.forEach(it => { const g = ReminderPage.group(it); c[g]++; if (g !== 'done') c.open++; }); return c; }
  /** Nhãn ngày của một mục: "Hôm nay · Thứ năm 19/11", "Ngày mai · …", "Hôm qua · …", "Thứ sáu 20/11", "03/02/2027" */
  static dayLabel(ms) {
    const d = new Date(ms), now = new Date(), p = ReminderPage.p2, diff = Math.round((ReminderPage.day0(d) - ReminderPage.day0(now)) / 864e5), dm = `${p(d.getDate())}/${p(d.getMonth() + 1)}`;
    const full = `${RM_DOW[d.getDay()]} ${dm}${d.getFullYear() === now.getFullYear() ? '' : '/' + d.getFullYear()}`;
    return diff === 0 ? `Hôm nay · ${full}` : diff === 1 ? `Ngày mai · ${full}` : diff === -1 ? `Hôm qua · ${full}` : full;
  }
  /** Đầu trang (mẫu #014): "Hôm nay" + vòng tiến độ xong / tổng số việc của HÔM NAY; xong hết thì chữ đổi sang "Xong hết việc hôm nay" */
  head() {
    const el = document.getElementById('rmHead'); if (!el) return;
    const today = ReminderPage.day0(new Date()).getTime(), mine = this.items.filter(it => it.due_at != null && ReminderPage.day0(new Date(it.due_at)).getTime() === today);
    const n = mine.filter(it => it.status === 'done').length, m = mine.length, all = m > 0 && n === m, late = this.items.filter(it => ReminderPage.group(it) === 'overdue').length;
    const dt = new Date(), p = ReminderPage.p2, date = `${RM_DOW[dt.getDay()]}, ${p(dt.getDate())}/${p(dt.getMonth() + 1)}/${dt.getFullYear()}`;
    const sub2 = m ? (all ? 'Xong hết việc hôm nay' : `Còn ${m - n} việc hôm nay`) : 'Hôm nay chưa có việc nào';
    const first = !el.firstChild; if (first) el.innerHTML = `<div class="rm-h-t"><b>Hôm nay</b><span class="rm-h-sub" aria-live="polite"><span class="s1"></span><span class="s2"></span></span><em class="rm-h-late" hidden></em></div>
      <div class="rm-ring" aria-hidden="true"><svg viewBox="0 0 48 48"><circle class="bg" cx="24" cy="24" r="20"/><circle class="fg" cx="24" cy="24" r="20"/></svg><span class="rm-num"></span><span class="rm-done"><svg viewBox="0 0 16 16"><path d="M3.5 8.4l3 3 6-6.4"/></svg></span></div>`;
    el.classList.toggle('is-all', all); el.classList.toggle('is-empty', !m); el.style.setProperty('--p', m ? (n / m).toFixed(3) : '0');
    el.querySelector('.s1').textContent = date; el.querySelector('.s2').textContent = sub2; el.querySelector('.rm-num').textContent = m ? n + '/' + m : '';
    const lt = el.querySelector('.rm-h-late'); lt.hidden = !late; lt.textContent = late ? `${late} việc quá hạn` : '';
  }
  render() {
    const $ = id => document.getElementById(id), c = this.counts(), q = Utils.fold(this.q.trim());
    $('rmFilters').innerHTML = RM_FILTERS.map(([k, t, ic]) => `<button type="button" class="rm-f${this.filter === k ? ' on' : ''}${k === 'overdue' && c.overdue ? ' warn' : ''}" data-f="${k}" aria-pressed="${this.filter === k}"><i class="fa-solid fa-${ic}" aria-hidden="true"></i><span>${t}</span><b>${c[k]}</b></button>`).join('');
    this.head();
    const hit = it => !q || Utils.fold(`${it.title} ${it.note || ''}`).includes(q), f = this.filter;
    const list = this.items.filter(it => hit(it) && (f === 'all' || (f === 'open' ? it.status !== 'done' : ReminderPage.group(it) === f)));
    // Xếp theo NGÀY, GẦN HIỆN TẠI NHẤT TRÊN CÙNG (cả giữa các ngày lẫn trong một ngày; việc đã xong / chưa xong nằm lẫn nhau); không hạn ở cuối. "Đã xong": theo ngày hoàn thành, mới nhất trước.
    const doneView = f === 'done', when = it => (doneView ? it.done_at : it.due_at), days = new Map();
    list.forEach(it => { const t = when(it), k = t == null ? 'none' : ReminderPage.day0(new Date(t)).getTime(); (days.get(k) || days.set(k, []).get(k)).push(it); });
    const today = ReminderPage.day0(new Date()).getTime(), now = Date.now(), near = v => Math.abs(v - today);   // Lần 410: càng GẦN hiện tại càng ở trên (ngày và giờ); cùng khoảng cách → tương lai trước quá khứ
    const keys = [...days.keys()].sort((x, y) => (x === 'none') - (y === 'none') || (doneView ? y - x : near(x) - near(y) || y - x));
    keys.forEach(k => days.get(k).sort((x, y) => (doneView ? y.done_at - x.done_at : Math.abs((x.due_at ?? 0) - now) - Math.abs((y.due_at ?? 0) - now) || x.id - y.id)));
    const html = keys.map(k => { const l = days.get(k), late = l.some(x => ReminderPage.group(x) === 'overdue'), title = k === 'none' ? 'Không có hạn' : ReminderPage.dayLabel(k);
      return `<section class="rm-grp${late ? ' late' : ''}${k === today ? ' today' : ''}" aria-label="${title}"><h3>${title} <span>${l.length}</span></h3><ul>${l.map(x => this.row(x)).join('')}</ul></section>`; }).join('');
    const empty = (ic, t, p, cta) => `<div class="rm-empty"><span class="rm-empty-ic"><i class="fa-solid fa-${ic}" aria-hidden="true"></i></span><b>${t}</b><p>${p}</p>${cta ? '<button type="button" class="btn" data-add><i class="fa-solid fa-plus" aria-hidden="true"></i> Thêm nhắc việc</button>' : ''}</div>`;
    $('rmList').innerHTML = html || (q ? empty('magnifying-glass', 'Không tìm thấy nhắc việc nào', 'Thử từ khóa khác hoặc xóa ô tìm kiếm.', false)
      : !this.items.length ? empty('bell', 'Chưa có nhắc việc nào', 'Ghi lại việc cần nhớ, đặt giờ, hệ thống sẽ nhắc bạn đúng lúc.', true)
      : f === 'open' ? empty('check-double', 'Bạn đã xong hết việc', 'Không còn việc nào chưa xong. Chọn "Tất cả" để xem lại hoặc thêm nhắc việc mới.', true)
      : empty(f === 'done' ? 'circle-check' : 'check-double', 'Không có việc trong nhóm này', 'Chọn nhóm khác hoặc thêm nhắc việc mới.', true));
    if (this._fl) { const li = document.querySelector(`#rmList .rm-item[data-id="${this._fl}"]`); if (li) li.classList.add('flash'); }   // đang nháy sáng: giữ hiệu ứng qua lần vẽ lại
  }
  row(it) {
    const e = Utils.esc, done = it.status === 'done', g = ReminderPage.group(it), rep = it.repeat !== 'none';
    const meta = [it.category ? `<span class="rm-tag cat" title="Danh mục"><i class="fa-solid fa-ticket" aria-hidden="true"></i> ${e(it.category)}</span>` : '', it.due_at != null ? `<span class="rm-when${g === 'overdue' ? ' late' : ''}"><i class="fa-regular fa-clock" aria-hidden="true"></i> ${e(ReminderPage.when(it))}${g === 'overdue' ? ` · quá hạn ${ReminderPage.late(it)}` : ''}</span>` : '',
      rep ? `<span class="rm-tag" title="Lặp lại"><i class="fa-solid fa-repeat" aria-hidden="true"></i> ${e((RM_REPEAT.find(x => x[0] === it.repeat) || [])[1] || '')}${it.rep_every > 1 && RM_UNIT[it.repeat] ? ` (mỗi ${it.rep_every} ${RM_UNIT[it.repeat]})` : ''}</span>` : '',
      it.priority === 'high' ? '<span class="rm-tag hi"><i class="fa-solid fa-flag" aria-hidden="true"></i> Ưu tiên cao</span>' : '',
      it.task_id ? `<a class="rm-tag lnk" href="tasks.html?task=${it.task_id}"><i class="fa-solid fa-link" aria-hidden="true"></i> Đã chuyển thành nhiệm vụ</a>` : ''].filter(Boolean).join('');
    return `<li class="rm-item${done ? ' is-done' : ''}${g === 'overdue' ? ' is-late' : ''}${it.priority === 'high' ? ' is-high' : ''}" data-id="${it.id}">
      <button type="button" class="rm-check" data-check role="checkbox" aria-checked="${done}" aria-label="${done ? 'Mở lại' : 'Đánh dấu xong'}: ${e(it.title)}"><span class="rm-box" aria-hidden="true"><svg viewBox="0 0 26 26"><path d="M7.5 13.5l3.8 3.8 7.4-8"/></svg></span></button>
      <div class="rm-body"><div class="rm-title">${e(it.title)}</div>${it.note ? `<div class="rm-note">${e(it.note)}</div>` : ''}${meta ? `<div class="rm-meta">${meta}</div>` : ''}</div>
      <div class="rm-acts">${!done && !rep && !it.task_id && this.meta && this.meta.canCreate ? `<button type="button" data-conv aria-label="Chuyển thành nhiệm vụ: ${e(it.title)}" title="Chuyển thành nhiệm vụ"><i class="fa-solid fa-list-check" aria-hidden="true"></i></button>` : ''}${done ? '' : `<button type="button" data-snooze aria-haspopup="menu" aria-label="Hoãn nhắc: ${e(it.title)}" title="Hoãn nhắc"><i class="fa-regular fa-bell-slash" aria-hidden="true"></i></button>`}
        <button type="button" data-edit aria-label="Sửa: ${e(it.title)}" title="Sửa"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>
        <button type="button" data-del class="danger" aria-label="Xóa: ${e(it.title)}" title="Xóa"><i class="fa-solid fa-trash" aria-hidden="true"></i></button></div></li>`;
  }

  // ===== Sự kiện =====
  bind() {
    if (this.bound) return; this.bound = true; const $ = id => document.getElementById(id);
    $('rmFilters').onclick = ev => { const b = ev.target.closest('[data-f]'); if (!b) return; this.filter = b.dataset.f; try { localStorage.setItem('rmFilter', this.filter); } catch { /* bỏ qua */ } this.render(); };
    $('rmAdd').onclick = () => this.openForm(null);
    $('rmSearch').oninput = ev => { this.q = ev.target.value; this.render(); };
    $('rmList').onclick = async ev => {
      if (ev.target.closest('[data-add]')) return this.openForm(null);
      const li = ev.target.closest('.rm-item'); if (!li) return; const id = +li.dataset.id, it = this.items.find(x => x.id === id); if (!it) return;
      if (ev.target.closest('[data-check]')) return this.toggle(it);
      if (ev.target.closest('[data-edit]')) return this.openForm(it);
      if (ev.target.closest('[data-conv]')) return this.openConvert(it);
      if (ev.target.closest('[data-snooze]')) return this.openMenu(ev.target.closest('[data-snooze]'), it);
      if (ev.target.closest('[data-del]')) {
        if (!await Dlg.confirm(`Xóa việc "${it.title}"? Không khôi phục được.`, { title: 'Xóa việc', danger: true })) return;
        try { await this.api.req('DELETE', `/api/todos/${id}`); await this.refresh(); Utils.toast('Đã xóa'); } catch (err) { Dlg.alert(err.message); }
      }
    };
  }
  async refresh() { this.items = await this.api.req('GET', '/api/todos?status=all'); if (this.dead) return; this.render(); if (this.flash) { this.flashRow(this.flash); this.flash = null; } }
  async toggle(it) {
    try {
      const li = document.querySelector(`#rmList .rm-item[data-id="${it.id}"]`), was = it.status === 'done';
      if (li) { li.classList.toggle('is-done', !was); const b = li.querySelector('[data-check]'); if (b) b.setAttribute('aria-checked', String(!was)); }   // đổi hình ngay: ô tick vẽ nét, gạch ngang chạy
      it.status = was ? 'open' : 'done'; this.head();
      const r = await this.api.req('POST', `/api/todos/${it.id}/${was ? 'reopen' : 'done'}`, {});
      if (li && !matchMedia('(prefers-reduced-motion: reduce)').matches) await new Promise(ok => setTimeout(ok, 650));   // cho hiệu ứng chạy hết rồi mới vẽ lại (việc xong biến mất khỏi "Chưa xong")
      await this.refresh();
      Utils.toast(was ? 'Đã mở lại việc' : r.next ? `Đã xong · lần kế tiếp: ${ReminderPage.when(r.next)}` : 'Đã xong');
    } catch (err) { this.refresh().catch(() => {}); Dlg.alert(err.message); }
  }
  flashRow(id) {
    const li = document.querySelector(`#rmList .rm-item[data-id="${id}"]`); if (!li) return;
    li.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); li.classList.add('flash'); this._fl = id; clearTimeout(this._flt);
    this._flt = setTimeout(() => { this._fl = null; document.querySelectorAll('#rmList .rm-item.flash').forEach(x => x.classList.remove('flash')); }, 2600);
  }
  /** ?id=<việc> (mở từ thông báo): chuyển sang "Tất cả", mở nhóm Đã xong nếu cần, cuộn tới + nháy sáng */
  deepLink() {
    if (this._deep) return; this._deep = true; const id = +new URLSearchParams(location.search).get('id'); if (!id) return;
    const it = this.items.find(x => x.id === id); if (!it) return Utils.toast('Không tìm thấy việc này (có thể đã xóa).', 'err');
    this.filter = 'all'; this.render(); this.flashRow(id);
  }

  // ===== Menu hoãn nhắc (hộp riêng, không dùng <select>) =====
  openMenu(btn, it) {
    this.closeMenu(); const m = document.createElement('div'); m.className = 'rm-menu'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', 'Hoãn nhắc đến');
    const now = Date.now(), opts = [['10 phút nữa', now + 10 * 6e4], ['1 giờ nữa', now + 36e5], ['3 giờ nữa', now + 3 * 36e5], ...ReminderPage.slots().filter(x => x[0] !== 'today').map(([, t, ms]) => [`${t} · ${ReminderPage.when({ due_at: ms })}`, ms])];
    m.innerHTML = opts.map(([t, ms]) => `<button type="button" role="menuitem" data-at="${ms}">${Utils.esc(t)}</button>`).join('');
    document.body.append(m); const r = btn.getBoundingClientRect(), w = m.offsetWidth; m.style.top = `${Math.round(r.bottom + 6 + scrollY)}px`; m.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + scrollX}px`;
    this._menu = m; m.querySelector('button').focus();
    m.onclick = async ev => { const b = ev.target.closest('[data-at]'); if (!b) return; this.closeMenu(); try { await this.api.req('POST', `/api/todos/${it.id}/snooze`, { until: +b.dataset.at }); Utils.toast(`Sẽ nhắc lại lúc ${ReminderPage.when({ due_at: +b.dataset.at })}`); } catch (err) { Dlg.alert(err.message); } };
    m.onkeydown = ev => { const bs = [...m.querySelectorAll('button')], i = bs.indexOf(document.activeElement);
      if (ev.key === 'Escape') { ev.preventDefault(); this.closeMenu(); btn.focus(); } else if (ev.key === 'ArrowDown') { ev.preventDefault(); bs[(i + 1) % bs.length].focus(); } else if (ev.key === 'ArrowUp') { ev.preventDefault(); bs[(i - 1 + bs.length) % bs.length].focus(); } };
    setTimeout(() => { this._off = ev => { if (!m.contains(ev.target)) this.closeMenu(); }; document.addEventListener('mousedown', this._off, true); }, 0);
  }
  closeMenu() { if (this._menu) { this._menu.remove(); this._menu = null; } if (this._off) { document.removeEventListener('mousedown', this._off, true); this._off = null; } }

  // ===== Chuyển thành nhiệm vụ (Lần 273) =====
  // Tạo nhiệm vụ qua API nhiệm vụ SẴN CÓ (đủ kiểm quyền giao việc), rồi đóng nhắc việc NGAY (máy chủ kiểm nhiệm vụ do chính mình vừa tạo) → chỉ nhiệm vụ còn nhắc.
  openConvert(it) {
    const d = document.getElementById('rmForm'), e = Utils.esc, ppl = (this.meta && this.meta.assignees) || [], me = window.__user && window.__user.id, due = it.due_at != null ? new Date(it.due_at) : null;
    const hour = due && !it.all_day ? due.getHours() : 17, dl = due ? ReminderPage.local(it.due_at).slice(0, 10) : '', pr = it.priority === 'high' ? 'Cao' : 'Thường';
    d.className = 'task-form rm-form';
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button>
      <form novalidate><h3><i class="fa-solid fa-list-check" aria-hidden="true"></i> Chuyển thành nhiệm vụ</h3>
        <p class="rm-help">Xem lại nội dung trước khi tạo. Nhiệm vụ được xem bởi người phụ trách và cấp trên theo quy định chung. <b>Tạo xong, nhắc việc này được đóng</b> và không nhắc nữa — nhiệm vụ sẽ nhắc theo quy định của hệ thống.</p>
        <div class="rm-fields">
          <label class="wide">Nội dung nhiệm vụ *<textarea name="task" rows="2" maxlength="2000" required>${e(it.title)}</textarea></label>
          <label class="wide">Ghi chú đưa vào nhiệm vụ<textarea name="note" rows="3" maxlength="5000" placeholder="Để trống nếu muốn giữ ghi chú riêng">${e(it.note || '')}</textarea><small class="rm-help">Phần này người được giao đọc được. Xóa trống nếu không muốn chia sẻ.</small></label>
          <label class="wide"><span>Người phụ trách</span><span class="rm-sel"><select name="owner">${ppl.map(p => `<option value="${p.id}"${p.id === me ? ' selected' : ''}>${e(p.name)}${p.departmentName ? ' — ' + e(p.departmentName) : ''}${p.id === me ? ' (tôi)' : ''}</option>`).join('')}</select></span></label>
          <label class="rm-dt"><span>Hạn hoàn thành</span><input name="deadline" type="date" value="${dl}"></label>
          <label class="rm-rep"><span>Giờ hạn</span><span class="rm-sel"><select name="hour">${Array.from({ length: 24 }, (_, h) => `<option value="${h}"${h === hour ? ' selected' : ''}>${ReminderPage.p2(h)}:00</option>`).join('')}</select></span></label>
          <label class="rm-rep"><span>Ưu tiên</span><span class="rm-sel"><select name="priority">${['Rất cao', 'Cao', 'Thường', 'Thấp'].map(p => `<option${p === pr ? ' selected' : ''}>${p}</option>`).join('')}</select></span></label>
        </div>
        <p class="rm-warn" role="status" hidden><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Người được giao sẽ nhận thông báo và đọc được nội dung + ghi chú ở trên.</p>
        <p class="rm-err" role="alert" hidden></p>
        <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn" type="submit"><i class="fa-solid fa-list-check" aria-hidden="true"></i> Tạo nhiệm vụ</button></div></form>`;
    const f = d.querySelector('form'), err = d.querySelector('.rm-err'), warn = d.querySelector('.rm-warn'); d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    const sync = () => { warn.hidden = +f.elements.owner.value === me; }; f.elements.owner.onchange = sync; sync();
    f.onsubmit = async ev => {
      ev.preventDefault(); err.hidden = true; const fail = m => { err.textContent = m; err.hidden = false; }, task = f.elements.task.value.trim();
      if (!task) { fail('Hãy nhập nội dung nhiệm vụ.'); return f.elements.task.focus(); }
      const done = Utils.busy ? Utils.busy(ev.submitter) : () => {}; let made = null;
      try {
        made = await this.api.req('POST', '/api/tasks', { task, note: f.elements.note.value.trim(), owner_id: +f.elements.owner.value, deadline: f.elements.deadline.value || '', dl_hour: +f.elements.hour.value, priority: f.elements.priority.value });
        await this.api.req('POST', `/api/todos/${it.id}/to-task`, { task_id: made.id }); d.close(); await this.refresh(); Utils.toast('Đã chuyển thành nhiệm vụ · nhắc việc đã được đóng');
      } catch (e2) {
        if (made) { d.close(); await this.refresh().catch(() => {}); Dlg.alert('Nhiệm vụ đã được tạo (xem ở trang Nhiệm vụ) nhưng chưa đóng được nhắc việc: ' + e2.message + '. Hãy bấm đánh dấu xong cho nhắc việc này để khỏi nhắc trùng.'); } else fail(e2.message);
      } finally { done(); }
    };
    if (!d.open) d.showModal(); f.elements.task.focus();
  }

  // ===== Hộp thêm / sửa nhắc việc =====
  /** it = việc cần sửa (null: thêm mới); pre = { due: ms } giờ điền sẵn khi thêm từ Lịch công tác (bấm ô trống trên lưới giờ) */
  openForm(it, pre) {
    const d = document.getElementById('rmForm'), e = Utils.esc, x = it || {}, P = ReminderPage, p2 = P.p2, slots = P.slots(), leads = new Set(x.lead_minutes || [0]), rep = x.repeat || 'none';
    const lead = [...RM_LEADS, ...[...leads].filter(v => !RM_LEADS.some(l => l[0] === v)).map(v => [v, `${v} phút`])];
    const pd = !it && pre && pre.due != null ? pre.due : null, due = it ? x.due_at : pd != null ? pd : slots[0][2], hhmm = ms => `${p2(new Date(ms).getHours())}:${p2(new Date(ms).getMinutes())}`;
    const mode0 = it ? (due == null ? 'none' : (slots.find(s => s[2] === due) || [])[0] || 'custom') : pd != null ? ((slots.find(s => s[2] === pd) || [])[0] || 'custom') : slots[0][0];   // việc mới: đã chọn sẵn giờ gợi ý đầu tiên
    const chip = (k, t, sub, ms) => `<button type="button" class="rm-chip" role="radio" data-slot="${k}"${ms ? ` data-ms="${ms}"` : ''} aria-checked="false">${e(t)}${sub ? ` <small>${sub}</small>` : ''}</button>`;
    d.className = 'task-form rm-form';
    d.innerHTML = `<form novalidate><div class="rm-head"><h3><i class="fa-regular fa-bell" aria-hidden="true"></i> ${it ? 'Sửa nhắc việc' : 'Thêm nhắc việc'}</h3><button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button></div>
        <div class="rm-fields">
          <div class="wide rm-titlebar">
            <label class="rm-tt"><span>Tiêu đề *</span><input name="title" maxlength="200" required value="${e(x.title || '')}" placeholder="VD: Nộp báo cáo tuần cho lãnh đạo" autocomplete="off"></label>
            <label class="rm-flag" title="Đánh dấu ưu tiên cao"><input type="checkbox" name="high"${x.priority === 'high' ? ' checked' : ''}><span><i class="fa-solid fa-flag" aria-hidden="true"></i> Ưu tiên</span></label>
          </div>
          <label class="wide"><span>Ghi chú</span><textarea name="note" rows="3" maxlength="2000" placeholder="Chi tiết cần nhớ (không bắt buộc)">${e(x.note || '')}</textarea></label>
          <fieldset class="wide rm-whenbox"><legend>Nhắc lúc</legend>
            <div class="rm-presets" role="radiogroup" aria-label="Chọn nhanh thời điểm nhắc">${slots.map(([k, t, ms]) => chip(k, t, hhmm(ms), ms)).join('')}${chip('custom', 'Chọn ngày giờ', '')}${chip('none', 'Không đặt giờ', '')}</div>
            <div class="rm-dtrow">
              <label class="rm-d"><span>Ngày</span><input name="date" type="date" value="${due != null ? P.local(due).slice(0, 10) : ''}"></label>
              <label class="rm-t"><span>Giờ</span><input name="time" type="time" value="${due != null && !x.all_day ? hhmm(due) : ''}"></label>
              <label class="rm-chk rm-allday"><input type="checkbox" name="all_day"${x.all_day ? ' checked' : ''}> Cả ngày <small>(nhắc 08:00)</small></label>
            </div>
            <p class="rm-whennote" aria-live="polite"></p>
          </fieldset>
          <details class="wide rm-adv"${it && (rep !== 'none' || leads.size !== 1 || !leads.has(0)) ? ' open' : ''}><summary><span>Nhắc trước &amp; lặp lại</span><b class="rm-advsum"></b></summary>
            <div class="rm-advbody">
              <fieldset class="rm-lead"><legend>Nhắc trước</legend>${lead.map(([v, t]) => `<label class="rm-pill"><input type="checkbox" name="lead" value="${v}"${leads.has(v) ? ' checked' : ''}><span>${e(t)}</span></label>`).join('')}</fieldset>
              <div class="rm-reprow">
                <label class="rm-rep"><span>Lặp lại</span><span class="rm-sel"><select name="repeat">${RM_REPEAT.map(([k, t]) => `<option value="${k}"${rep === k ? ' selected' : ''}>${t}</option>`).join('')}</select></span></label>
                <label class="rm-every"><span>Mỗi</span><span class="rm-ev"><input name="every" type="number" min="1" max="99" value="${x.rep_every || 1}"><b class="rm-unit"></b></span></label>
                <label class="rm-until"><span>Ngừng lặp sau ngày</span><input name="until" type="date" value="${x.rep_until ? P.local(x.rep_until).slice(0, 10) : ''}"></label>
              </div>
            </div>
          </details>
        </div>
        <p class="rm-err" role="alert" hidden></p>
        <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn" type="submit"><i class="fa-solid fa-floppy-disk" aria-hidden="true"></i> ${it ? 'Lưu' : 'Thêm nhắc việc'}</button></div></form>`;
    const f = d.querySelector('form'), err = d.querySelector('.rm-err'), el = n => f.elements[n], note = d.querySelector('.rm-whennote'), advSum = d.querySelector('.rm-advsum'), chips = [...d.querySelectorAll('.rm-chip')];
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    let mode = mode0;
    const dueMs = () => { const dt = el('date').value; if (!dt) return null; const ms = new Date(`${dt}T${el('all_day').checked ? '08:00' : el('time').value || '08:00'}`).getTime(); return Number.isFinite(ms) ? ms : null; };
    const paint = () => chips.forEach(c => { const on = c.dataset.slot === mode; c.setAttribute('aria-checked', on); c.classList.toggle('on', on); c.tabIndex = on || (!chips.some(k => k.classList.contains('on')) && c === chips[0]) ? 0 : -1; });
    const sync = () => {
      const has = !!el('date').value, r = el('repeat').value, ad = el('all_day').checked;
      d.querySelector('.rm-t').hidden = ad; el('time').disabled = ad;
      d.querySelector('.rm-lead').disabled = !has; el('repeat').disabled = !has; if (!has) el('repeat').value = 'none';
      const rr = el('repeat').value; d.querySelector('.rm-every').hidden = !RM_UNIT[rr]; d.querySelector('.rm-until').hidden = rr === 'none'; d.querySelector('.rm-unit').textContent = RM_UNIT[rr] || '';
      const ms = dueMs(), ls = [...f.querySelectorAll('[name=lead]:checked')].map(i => +i.value).sort((a, b) => a - b);
      note.innerHTML = has && ms != null ? `<i class="fa-regular fa-clock" aria-hidden="true"></i> Nhắc vào <b>${e(P.when({ due_at: ms, all_day: ad }))}</b>` : '<i class="fa-regular fa-bell-slash" aria-hidden="true"></i> Không đặt giờ — việc chỉ nằm trong danh sách, không nhắc.';
      advSum.textContent = has ? `${ls.map(v => (RM_LEADS.find(l => l[0] === v) || [, `${v} phút`])[1]).join(', ') || 'Đúng giờ'} · ${(RM_REPEAT.find(k => k[0] === rr) || [])[1]}` : 'Cần chọn ngày giờ';
      paint();
    };
    const fill = ms => { const s = P.local(ms); el('date').value = s.slice(0, 10); el('time').value = s.slice(11); el('all_day').checked = false; };
    d.querySelector('.rm-presets').onclick = ev => {
      const b = ev.target.closest('.rm-chip'); if (!b) return; mode = b.dataset.slot;
      if (mode === 'none') { el('date').value = ''; el('time').value = ''; el('all_day').checked = false; }
      else if (b.dataset.ms) fill(+b.dataset.ms);
      else { if (!el('date').value) fill(slots[0][2]); el('date').focus(); }   // "Chọn ngày giờ": điền sẵn giờ gợi ý rồi đưa con trỏ vào ô Ngày
      sync();
    };
    d.querySelector('.rm-presets').onkeydown = ev => {   // radiogroup: ← → đổi lựa chọn
      if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(ev.key)) return; ev.preventDefault();
      const i = chips.findIndex(c => c.classList.contains('on')), n = chips[(i + (ev.key === 'ArrowRight' || ev.key === 'ArrowDown' ? 1 : -1) + chips.length) % chips.length]; n.click(); n.focus();
    };
    ['date', 'time', 'all_day'].forEach(n => { el(n).addEventListener('input', () => { mode = el('date').value ? 'custom' : 'none'; if (el('date').value && !el('time').value && !el('all_day').checked) el('time').value = '08:00'; sync(); }); });
    el('repeat').onchange = sync; f.querySelectorAll('[name=lead]').forEach(i => { i.onchange = sync; });
    f.onsubmit = async ev => {
      ev.preventDefault(); err.hidden = true; const title = el('title').value.trim(), fail = m => { err.textContent = m; err.hidden = false; };
      if (!title) { fail('Hãy nhập tiêu đề.'); return el('title').focus(); }
      const has = !!el('date').value, ad = el('all_day').checked; if (has && !ad && !el('time').value) { fail('Hãy chọn giờ nhắc hoặc đánh dấu "Cả ngày".'); return el('time').focus(); }
      const rr = has ? el('repeat').value : 'none', body = { title, note: el('note').value, due_at: has ? (ad ? el('date').value : `${el('date').value}T${el('time').value}`) : null, all_day: ad && has, priority: el('high').checked ? 'high' : 'normal',
        lead_minutes: has ? [...f.querySelectorAll('[name=lead]:checked')].map(i => +i.value) : [0], repeat: rr, rep_every: +el('every').value || 1, rep_until: rr !== 'none' && el('until').value ? new Date(el('until').value + 'T23:59').getTime() : null };
      const done = Utils.busy ? Utils.busy(ev.submitter) : () => {};
      try { const r = await this.api.req(it ? 'PATCH' : 'POST', '/api/todos' + (it ? '/' + it.id : ''), body); d.close(); this.flash = r.id; await this.refresh(); Utils.toast(it ? 'Đã lưu' : 'Đã thêm nhắc việc'); }
      catch (e2) { fail(e2.message); } finally { done(); }
    };
    sync(); if (!d.open) d.showModal(); el('title').focus();
  }
}
