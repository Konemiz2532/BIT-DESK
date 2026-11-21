// js/calendar-layers.js — các "lớp" ngoài cuộc họp của trang Lịch công tác (Lần 278, gộp lịch đợt 2).
// Lấy GET /api/calendar?nomeet=1 (nhiệm vụ có hạn, gói thầu, bảo hành thiết bị, nhắc việc cá nhân; cuộc họp đã có /api/meetings) và đưa cho MeetingPage vẽ.
// Quyền xem do máy chủ lo (đúng quy tắc từng chức năng). Lớp nào tắt: nhớ trong trình duyệt (khóa calOff). Họp + nhắc việc có giờ nằm trên lưới giờ; còn lại ở hàng "Cả ngày".
class CalLayers {
  static KINDS = { meeting: ['Họp', 'fa-calendar-days'], task: ['Nhiệm vụ', 'fa-list-check'], package: ['Gói thầu', 'fa-gavel'], asset: ['Bảo hành', 'fa-laptop'], todo: ['Nhắc việc', 'fa-bell'], hts: ['Hệ thống', 'fa-server'], leave: ['Nghỉ phép', 'fa-umbrella-beach'], trip: ['Công tác', 'fa-plane-departure'] };
  static COLOR = { task: 'var(--t-b9770e)', package: 'var(--t-15803d)', asset: 'var(--t-5b21b6)', todo: 'var(--t-0f766e)', hts: 'var(--t-6d28d9)', leave: 'var(--t-be185d)', trip: 'var(--t-0e7490)', meeting: 'var(--t-2563eb)' };
  constructor(api) {
    this.api = api; this.events = []; this.err = ''; this.off = new Set();
    try { this.off = new Set(JSON.parse(localStorage.getItem('calOff') || '[]')); } catch { /* bỏ qua */ }
  }
  /** Lấy các lớp ngoài họp trong [from, to] (yyyy-mm-dd); lỗi → không có lớp, báo ở this.err */
  async fetch(from, to) {
    if (!from) { this.events = []; this.err = ''; return; }
    try { this.events = (await this.api.req('GET', `/api/calendar?from=${from}&to=${to}&nomeet=1`)).events || []; this.err = ''; }
    catch (err) { this.events = []; this.err = err.message; }
  }
  toggle(k) { this.off.has(k) ? this.off.delete(k) : this.off.add(k); try { localStorage.setItem('calOff', JSON.stringify([...this.off])); } catch { /* bỏ qua */ } }
  on(k) { return !this.off.has(k); }
  /** Việc nằm trên lưới giờ (nhắc việc có giờ) hay ở hàng "Cả ngày" */
  static timed(x) { return x.kind === 'todo' && !x.allDay && !!x.time; }
  /** Các mục đang hiện (lớp bật + khớp ô tìm) */
  shown(fold) { return this.events.map((x, i) => (x._i = i, x)).filter(x => this.on(x.kind) && (!fold || Utils.fold([x.title, x.note, x.who].join(' ')).includes(fold))); }
  /** Nút lọc lớp: họp (đếm bởi trang) + các lớp còn lại; lớp gói thầu / bảo hành chỉ hiện khi có dữ liệu; lớp tắt bởi tổ chức thì ẩn */
  chips(counts, meetOn) {
    const f = (window.__user && window.__user.features) || {};
    return Object.entries(CalLayers.KINDS).filter(([k]) => (k === 'meeting' ? meetOn : k === 'todo' ? f.todo !== false : k === 'task' || (counts[k] || 0) > 0))
      .map(([k, [n, ic]]) => `<button type="button" class="uc-chip ${k}${this.on(k) ? ' on' : ''}" data-layer="${k}" aria-pressed="${this.on(k)}"><i class="fa-solid ${ic}" aria-hidden="true"></i> ${n} <b>${counts[k] || 0}</b></button>`).join('');
  }
  /** Viên nhỏ của một mục (hàng "Cả ngày", ngày trong tháng...) */
  pill(x) {
    const e = Utils.esc;
    return `<button type="button" class="uc-ev ${x.kind}${x.late ? ' late' : ''}" data-ex="${x._i}" title="${e(x.title)}"><i class="fa-solid ${CalLayers.KINDS[x.kind][1]}" aria-hidden="true"></i><span>${x.time ? x.time + ' ' : ''}${e(x.title)}</span></button>`;
  }
  /** Hộp chi tiết gọn của một mục + nút Mở (tới nhiệm vụ / gói thầu / tài sản / nhắc việc) */
  open(i) {
    const x = this.events[i]; if (!x) return;
    const d = document.getElementById('calDialog'), [name, ic] = CalLayers.KINDS[x.kind], e = Utils.esc, dmy = s => s.split('-').reverse().join('/');
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button><h3><i class="fa-solid ${ic}"></i> ${name}</h3>
      <dl class="detail-grid"><dt>Nội dung</dt><dd>${e(x.title)}</dd><dt>${x.kind === 'todo' ? 'Nhắc lúc' : 'Ngày'}</dt><dd>${dmy(x.date)}${x.time ? ' ' + x.time + (x.end ? '–' + x.end : '') : ''}${x.allDay ? ' · cả ngày' : ''}</dd>${x.repeat ? `<dt>Lặp lại</dt><dd>${e(x.repeat)}${x.later ? ' <small>(lần lặp kế tiếp)</small>' : ''}</dd>` : ''}${x.note ? `<dt>Ghi chú</dt><dd style="white-space:pre-wrap">${e(x.note)}</dd>` : ''}${x.who ? `<dt>Người phụ trách</dt><dd>${e(x.who)}</dd>` : ''}${x.late ? '<dt>Tình trạng</dt><dd><b style="color:var(--t-c0392b)">Đã quá hạn</b></dd>' : ''}</dl>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Đóng</button><a class="btn" href="${e(x.link)}">Mở</a></div>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); }); d.showModal();
  }
  /** Mục của ngày ds đã sắp: cả ngày trước, rồi theo giờ */
  static byTime(a, b) { return String(a.time || '').localeCompare(String(b.time || '')); }
}
