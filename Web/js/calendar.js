// js/calendar.js — trang Lịch công tác hợp nhất (Lần 204). GET /api/calendar?from=&to= (Server/calendar.js): nhiệm vụ (hạn), cuộc họp, gói thầu, thiết bị hết bảo hành — mỗi loại một màu + biểu tượng.
// Xem: Tháng (lưới 6 tuần) · Tuần · Danh sách (30 ngày từ ngày đang chọn). Bộ lọc loại nhớ trong trình duyệt. "Đăng ký vào Lịch iPhone": địa chỉ iCal riêng (chỉ lịch của CHÍNH mình: nhiệm vụ mình chủ trì + họp mình dự).
(() => {
  const KINDS = { task: ['Nhiệm vụ', 'fa-list-check'], meeting: ['Họp', 'fa-calendar-days'], package: ['Gói thầu', 'fa-gavel'], asset: ['Bảo hành', 'fa-laptop'], todo: ['Nhắc việc', 'fa-bell'] };
  const DOW = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'], p2 = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, parse = s => new Date(s + 'T00:00:00');
  const add = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const monday = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const dmy = s => s.split('-').reverse().join('/');
  let view = 'month', anchor = new Date(), events = [], off = new Set(), api = null, e = s => s;
  anchor.setHours(0, 0, 0, 0);
  try { const v = localStorage.getItem('ucalView'); if (['month', 'week', 'list'].includes(v)) view = v; off = new Set(JSON.parse(localStorage.getItem('ucalOff') || '[]')); } catch { /* bỏ qua */ }
  const span = () => {
    if (view === 'month') { const s = monday(new Date(anchor.getFullYear(), anchor.getMonth(), 1)); return [s, add(s, 41)]; }
    if (view === 'week') { const s = monday(anchor); return [s, add(s, 6)]; }
    return [anchor, add(anchor, 29)];
  };
  const $ = id => document.getElementById(id);
  const title = () => {
    const [s, t] = span();
    $('ucTitle').textContent = view === 'month' ? `Tháng ${anchor.getMonth() + 1}, ${anchor.getFullYear()}` : `${dmy(iso(s))} – ${dmy(iso(t))}`;
  };
  async function load() {
    const [s, t] = span(); title();
    try { events = (await api.req('GET', `/api/calendar?from=${iso(s)}&to=${iso(t)}`)).events; Utils.showError(''); }
    catch (err) { $('ucBody').innerHTML = `<div class="muted-s" style="padding:30px;text-align:center">${e(err.message)}</div>`; return; }
    draw();
  }
  const shown = () => events.filter(x => !off.has(x.kind));
  const pill = x => `<button type="button" class="uc-ev ${x.kind}${x.late ? ' late' : ''}" data-ev="${events.indexOf(x)}" title="${e(x.title)}"><i class="fa-solid ${KINDS[x.kind][1]}" aria-hidden="true"></i><span>${x.time && (x.kind === 'meeting' || x.kind === 'todo') ? x.time + ' ' : ''}${e(x.title)}</span></button>`;
  function draw() {
    const chips = Object.entries(KINDS).map(([k, [n, ic]]) => `<button type="button" class="uc-chip ${k}${off.has(k) ? '' : ' on'}" data-k="${k}" aria-pressed="${!off.has(k)}"><i class="fa-solid ${ic}"></i> ${n} <b>${events.filter(x => x.kind === k).length}</b></button>`).join('');
    $('ucChips').innerHTML = chips;
    const by = new Map(); shown().forEach(x => (by.get(x.date) || by.set(x.date, []).get(x.date)).push(x));
    const [s] = span(), today = iso(new Date());
    if (view === 'list') {
      const days = [...by.keys()].sort();
      $('ucBody').innerHTML = days.length ? days.map(d => `<section class="uc-day${d === today ? ' today' : ''}"><h3>${['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'][parse(d).getDay()]}, ${dmy(d)}${d === today ? ' <em>Hôm nay</em>' : ''}</h3>${by.get(d).map(pill).join('')}</section>`).join('')
        : '<div class="uc-empty"><i class="fa-regular fa-calendar-check"></i><b>Không có sự kiện nào trong 30 ngày tới</b><p>Nhiệm vụ có hạn, cuộc họp, hạn gói thầu, bảo hành thiết bị và nhắc việc của bạn sẽ hiện ở đây.</p></div>';
      return;
    }
    const n = view === 'month' ? 42 : 7, cur = anchor.getMonth();
    $('ucBody').innerHTML = `<div class="uc-grid ${view}">${DOW.map(d => `<div class="uc-dow">${d}</div>`).join('')}${Array.from({ length: n }, (_, i) => {
      const d = add(s, i), k = iso(d), list = by.get(k) || [], max = view === 'month' ? 3 : 99;
      return `<div class="uc-cell${k === today ? ' today' : ''}${view === 'month' && d.getMonth() !== cur ? ' out' : ''}" data-day="${k}"><div class="uc-num">${d.getDate()}${view === 'week' ? ` <small>${p2(d.getMonth() + 1)}</small>` : ''}</div>${list.slice(0, max).map(pill).join('')}${list.length > max ? `<button type="button" class="uc-more" data-more="${k}">+${list.length - max} nữa</button>` : ''}</div>`;
    }).join('')}</div>`;
  }
  function openEvent(x) {
    const d = $('ucDialog'), [name, ic] = KINDS[x.kind];
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button><h3><i class="fa-solid ${ic}"></i> ${name}</h3>
      <dl class="detail-grid"><dt>Nội dung</dt><dd>${e(x.title)}</dd><dt>${x.kind === 'todo' ? 'Nhắc lúc' : 'Ngày'}</dt><dd>${dmy(x.date)}${x.time ? ' ' + x.time + (x.end ? '–' + x.end : '') : ''}${x.allDay ? ' · cả ngày' : ''}</dd>${x.repeat ? `<dt>Lặp lại</dt><dd>${e(x.repeat)}${x.later ? ' <small>(lần lặp kế tiếp)</small>' : ''}</dd>` : ''}${x.note ? `<dt>Ghi chú</dt><dd style="white-space:pre-wrap">${e(x.note)}</dd>` : ''}${x.who ? `<dt>${x.kind === 'meeting' ? 'Chủ trì' : 'Người phụ trách'}</dt><dd>${e(x.who)}</dd>` : ''}${x.place ? `<dt>Địa điểm</dt><dd>${e(x.place)}</dd>` : ''}${x.late ? '<dt>Tình trạng</dt><dd><b style="color:var(--t-c0392b)">Đã quá hạn</b></dd>' : ''}</dl>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Đóng</button><a class="btn" href="${e(x.link)}">Mở</a></div>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); }); d.showModal();
  }
  function openDay(k) {
    const d = $('ucDialog'), list = shown().filter(x => x.date === k);
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button><h3>${dmy(k)}</h3><div class="uc-day">${list.map(pill).join('')}</div>`;
    d.querySelector('[data-close]').onclick = () => d.close(); d.showModal();
  }
  async function openIcs() {
    const d = $('ucDialog');
    d.innerHTML = '<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button><h3><i class="fa-solid fa-calendar-plus"></i> Đăng ký vào Lịch iPhone</h3><div id="icsBox"><div class="muted-s">Đang lấy địa chỉ…</div></div>';
    d.querySelector('[data-close]').onclick = () => d.close(); d.showModal();
    const show = async (reset) => {
      try {
        const r = await api.req(reset ? 'POST' : 'GET', '/api/calendar/feed' + (reset ? '/reset' : ''), reset ? {} : undefined), https = `${location.origin}${r.path}`, web = https.replace(/^https?:/, 'webcal:');
        $('icsBox').innerHTML = `<p>Lịch này chỉ gồm <b>việc của riêng bạn</b>: hạn nhiệm vụ bạn chủ trì, cuộc họp bạn chủ trì / tham dự và (nếu bật) nhắc việc cá nhân. Lịch trên iPhone tự cập nhật khoảng mỗi giờ.</p>
          <ol class="uc-steps"><li><b>Trên iPhone:</b> mở trang này bằng Safari, bấm nút bên dưới → <b>Đăng ký</b>.</li><li><b>Hoặc thủ công:</b> Cài đặt → Lịch → Tài khoản → Thêm tài khoản → Khác → <b>Thêm lịch đăng ký</b> → dán địa chỉ dưới đây.</li></ol>
          <label class="uc-chk"><input type="checkbox" id="icsTodos"${r.todos === false ? '' : ' checked'}> <span>Gồm cả <b>nhắc việc cá nhân</b> (kèm chuông nhắc trên iPhone)</span></label>
          <label class="uc-url"><input type="text" id="icsUrl" readonly value="${e(https)}" aria-label="Địa chỉ lịch"></label>
          <div class="form-actions" style="flex-wrap:wrap"><button type="button" class="btn ghost" id="icsReset" title="Đổi địa chỉ: địa chỉ cũ ngừng hoạt động"><i class="fa-solid fa-rotate"></i> Đặt lại địa chỉ</button><button type="button" class="btn ghost" id="icsCopy"><i class="fa-regular fa-copy"></i> Chép</button><a class="btn" href="${e(web)}"><i class="fa-solid fa-calendar-plus"></i> Đăng ký</a></div>
          <p class="muted-s">Địa chỉ này là bí mật: ai có nó xem được lịch của bạn. Lộ địa chỉ thì bấm "Đặt lại địa chỉ".</p>`;
        $('icsTodos').onchange = async ev => { try { await api.req('POST', '/api/calendar/feed/prefs', { todos: ev.target.checked }); Utils.toast(ev.target.checked ? 'Lịch iPhone sẽ gồm nhắc việc (cập nhật trong khoảng một giờ)' : 'Lịch iPhone sẽ không gồm nhắc việc nữa'); } catch (err) { ev.target.checked = !ev.target.checked; Dlg.alert(err.message); } };
        $('icsCopy').onclick = () => { $('icsUrl').select(); (navigator.clipboard ? navigator.clipboard.writeText(https) : Promise.reject()).then(() => Utils.toast('Đã chép địa chỉ lịch')).catch(() => document.execCommand('copy')); };
        $('icsReset').onclick = async () => { if (await Dlg.confirm('Đặt lại địa chỉ? Lịch đã đăng ký ở thiết bị khác sẽ ngừng cập nhật cho tới khi bạn đăng ký lại bằng địa chỉ mới.', { ok: 'Đặt lại' })) show(true); };
      } catch (err) { $('icsBox').innerHTML = `<div class="muted-s">${e(err.message)}</div>`; }
    };
    show(false);
  }
  function init() {
    if (!$('ucBody') || $('ucBody').dataset.init) return; $('ucBody').dataset.init = 1;   // chạy một lần cho mỗi lần trang được dựng (mở trang / đổi trang không tải lại)
    api = new Api(); e = Utils.esc;
    document.querySelectorAll('.ucal-views button').forEach(b => b.classList.toggle('on', b.dataset.v === view));
    const go = n => { if (view === 'month') anchor = new Date(anchor.getFullYear(), anchor.getMonth() + n, 1); else anchor = add(anchor, n * (view === 'week' ? 7 : 30)); load(); };
    $('ucPrev').onclick = () => go(-1); $('ucNext').onclick = () => go(1); $('ucToday').onclick = () => { anchor = new Date(); anchor.setHours(0, 0, 0, 0); load(); };
    document.querySelector('.ucal-views').onclick = ev => { const b = ev.target.closest('button[data-v]'); if (!b) return; view = b.dataset.v; try { localStorage.setItem('ucalView', view); } catch { /* bỏ qua */ } document.querySelectorAll('.ucal-views button').forEach(x => x.classList.toggle('on', x === b)); load(); };
    $('ucChips').onclick = ev => { const b = ev.target.closest('[data-k]'); if (!b) return; off.has(b.dataset.k) ? off.delete(b.dataset.k) : off.add(b.dataset.k); try { localStorage.setItem('ucalOff', JSON.stringify([...off])); } catch { /* bỏ qua */ } draw(); };
    $('ucBody').onclick = ev => { const m = ev.target.closest('[data-more]'); if (m) return openDay(m.dataset.more); const p = ev.target.closest('[data-ev]'); if (p) openEvent(events[+p.dataset.ev]); else { const c = ev.target.closest('.uc-cell'); if (c && view === 'month' && Utils.isMobile()) openDay(c.dataset.day); } };
    $('ucIcs').onclick = openIcs; load();
  }
  document.addEventListener('DOMContentLoaded', init); window.addEventListener('spa:page', init);
})();
