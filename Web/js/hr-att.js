// js/hr-att.js — QLNS đợt 2: chấm công (Lần 369). Giao diện cho Server/hr-att.js; nạp sau js/hr.js, hr.js gọi HrAtt(env) để lấy các màn hình.
// Màn hình: attend (Chấm công của tôi) · timesheet (Bảng công tháng) · attcfg (ca làm, lịch ca, cách chấm) · qrscreen (màn hình mã QR cho văn phòng).
// Quyền do máy chủ quyết; giao diện chỉ ẩn / khóa nút cho gọn. Màu chỉ dùng biến theme. Không KPI, không xếp hạng.
window.HrAtt = env => {
  'use strict';
  const { $, esc: e, req, toast, openDlg, dlg, ask, dateField, readDates, vn } = UI;
  const M = () => env.M(), view = () => env.view(), ST = { month: new Date().toISOString().slice(0, 7) }, CFG = { legal: 0 };
  const pad = n => String(n).padStart(2, '0'), mt = n => n == null ? '' : pad(Math.floor(((n % 1440) + 1440) % 1440 / 60)) + ':' + pad(((n % 60) + 60) % 60);
  const tm = ms => { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const f1 = n => String(Math.round(n * 100) / 100).replace('.', ',');
  const z = n => n ? f1(n) : '<span class="mut">—</span>';
  const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const SRC = { web: 'Nút chấm', qr: 'Mã QR', gps: 'Vị trí', manual: 'Nhập tay', import: 'File máy chấm công', explain: 'Giải trình' };
  const CODE_CLS = { X: 'ok', L: 'info', CT: 'ok', P: 'info', 'Ô': 'warn', KL: 'warn', V: 'bad', '?': 'bad', NB: 'info' };
  const codeChip = (c, w) => c ? `<span class="as-st ${CODE_CLS[c.split('/')[0]] || 'grey'}" title="${e(codeTip(c))}">${e(c)}${c === 'X' && w != null && w < 1 ? ' ' + f1(w) : ''}</span>` : '';
  const codeTip = c => c.split('/').map(x => ({ X: 'Làm việc', L: 'Nghỉ lễ', CT: 'Công tác', P: 'Phép năm', 'Ô': 'Nghỉ ốm', KL: 'Nghỉ không lương', V: 'Vắng không lý do', '?': 'Thiếu một lần chấm (chưa có giờ ra)', NB: 'Nghỉ bù' }[x] || x)).join(' + ');
  const legend = '<p class="hr-note"><i class="fa-solid fa-circle-info"></i> Mã công: <b>X</b> làm việc · <b>L</b> lễ · <b>CT</b> công tác · <b>P</b> phép năm · <b>Ô</b> ốm · <b>KL</b> không lương · <b>V</b> vắng · <b>?</b> thiếu một lần chấm. Số công = (thời gian làm − đi muộn − về sớm) / thời gian ca; đi muộn / về sớm trong thời gian cho phép của ca thì không bị trừ.</p>';
  const monthBar = (extra = '') => env.monthBar(ST, 'atM', extra), bindMonth = () => env.bindMonth(ST, 'atM');

  // ============ Chấm công của tôi ============
  async function vAttend() {
    const m = await req('GET', '/api/hr/att/me');
    if (!m.available) return env.empty('fingerprint', 'Tài khoản này không chấm công', m.reason || '');
    const d = await req('GET', `/api/hr/att/timesheet?month=${ST.month}&user_id=${M().myId}`), me = d.items[0], n = m.today.length;
    const btns = [];
    const ipBad = m.ip && !m.ip.ok;
    if (m.methods.web) btns.push(`<button type="button" class="fx-btn pri big" data-at-punch${ipBad ? ' disabled title="Chỉ dùng được khi nối mạng văn phòng"' : ''}><i class="fa-solid fa-fingerprint"></i> ${n % 2 ? 'Ra ca' : 'Vào ca'}</button>`);
    if (m.methods.gps) btns.push(`<button type="button" class="fx-btn ${m.methods.web ? '' : 'pri'} big" data-at-gps><i class="fa-solid fa-location-dot"></i> Chấm bằng vị trí</button>`);
    if (m.methods.qr) btns.push(`<button type="button" class="fx-btn ${m.methods.web || m.methods.gps ? '' : 'pri'} big" data-at-qr><i class="fa-solid fa-qrcode"></i> Quét mã QR</button>`);
    const today = m.today.length ? m.today.map(p => `<li>${chip(tm(p.at))} <small class="mut">${e(SRC[p.source] || p.source)}</small>${p.out ? ' <span class="as-st warn">ngoài điểm</span>' : ''}</li>`).join('') : '<li class="mut">Hôm nay bạn chưa chấm công.</li>';
    const hero = `<section class="fx-card at-hero"><div><b class="at-clock" id="atClock">${tm(Date.now())}</b><small class="mut">${DOW[new Date().getDay()]} ${vn(m.day)}</small></div>
      <div class="at-info">${m.shift ? `Ca <b>${e(m.shift.name)}</b>: ${e(m.shift.start)} – ${e(mt(m.shift.end))}` : '<b>Hôm nay không có ca</b> (ngày nghỉ)'}${m.locked ? ' · <span class="as-st warn">tháng đã chốt công</span>' : ''}</div>
      ${ipBad ? `<p class="hr-note bad"><i class="fa-solid fa-wifi"></i> Nút chấm công chỉ dùng được khi nối <b>mạng văn phòng</b>. Địa chỉ mạng của bạn lúc này: <b>${e(m.ip.mine || 'không rõ')}</b>.${m.methods.qr || m.methods.gps ? ' Bạn vẫn chấm được bằng ' + [m.methods.qr ? 'mã QR' : '', m.methods.gps ? 'vị trí' : ''].filter(Boolean).join(' hoặc ') + '.' : ''}</p>` : ''}
      <ul class="at-today">${today}</ul>
      <div class="at-acts">${btns.join('') || '<span class="mut">Đơn vị chưa bật cách chấm công nào.</span>'}</div></section>`;
    LAST = { me, locked: d.locked };
    return hero + monthBar() + (me ? confirmBar(me, d) + sumTiles(me.sum, d.locked) + dayTable(me.days, false, me.user_id, !d.locked) : '') + legend;
  }
  let LAST = null, EXT = null;
  const CF = { ok: ['Bạn đã xác nhận bảng công tháng này', 'ok'], dispute: ['Bạn đã khiếu nại — chờ Nhân sự xử lý', 'warn'], resolved: ['Nhân sự đã xử lý khiếu nại của bạn', 'info'] };
  function confirmBar(me, d) {
    if (ST.month > new Date().toISOString().slice(0, 7) || d.locked) return d.locked ? '<p class="hr-note"><i class="fa-solid fa-lock"></i> Tháng này Nhân sự đã chốt công.</p>' : '';
    const c = me.confirm, cf = c && CF[c.status];
    return `<div class="fx-card at-confirm"><div>${cf ? `<span class="as-st ${cf[1]}">${e(cf[0])}</span>${c.note ? ` <small class="mut">${e(c.note)}</small>` : ''}` : '<b>Bảng công tháng này đúng chưa?</b> <small class="mut">Hãy xem lại các ngày bên dưới, rồi xác nhận hoặc khiếu nại trước khi Nhân sự chốt công.</small>'}</div>
      <div class="at-acts"><button type="button" class="fx-btn pri" data-at-cf="ok"><i class="fa-solid fa-circle-check"></i> Tôi xác nhận</button><button type="button" class="fx-btn" data-at-cf="dispute"><i class="fa-solid fa-flag"></i> Khiếu nại</button></div></div>`;
  }
  const chip = (t, tone) => `<span class="as-st ${tone || 'grey'}">${e(t)}</span>`;
  const sumTiles = (s, locked) => `<div class="hts-stats at-stats"><div class="fx-card hts-stat ok"><b>${f1(s.work)}</b><small>Tổng công / ${f1(s.std)}</small></div><div class="fx-card hts-stat"><b>${f1(s.leave_annual + s.leave_paid_other + s.leave_unpaid)}</b><small>Ngày nghỉ</small></div><div class="fx-card hts-stat"><b>${s.late_count}</b><small>Lần đi muộn</small></div><div class="fx-card hts-stat ${s.missing || s.absent ? 'bad' : ''}"><b>${f1(s.missing + s.absent)}</b><small>Ngày thiếu / vắng</small></div><div class="fx-card hts-stat"><b>${f1(s.ot_counted)}</b><small>Giờ làm thêm tính lương</small></div>${locked ? '<div class="fx-card hts-stat"><b><i class="fa-solid fa-lock"></i></b><small>Đã chốt công</small></div>' : ''}</div>`;
  /** Bảng ngày của một người; hrActs = có nút nhập tay / điều chỉnh (Nhân sự) */
  function dayTable(days, hrActs, uid, selfEx) {
    const rows = days.filter(x => !x.out).map(x => {
      const pun = (x.punches || []).map(p => `${tm(p.at)}${p.source !== 'web' ? ` <small class="mut">${e(SRC[p.source] || p.source)}</small>` : ''}${p.out ? ' <small class="at-out">ngoài điểm</small>' : ''}`).join(' · ');
      const notes = [x.holiday ? e(x.holiday) : '', x.late ? 'muộn ' + x.late + ' phút' : '', x.early ? 'sớm ' + x.early + ' phút' : '', x.flags.includes('missing') ? 'thiếu giờ ra / vào' : '', x.flags.includes('absent') ? 'chưa có chấm công' : '', x.ot ? `làm thêm: duyệt ${f1(x.ot.approved)}g · thực tế ${f1(x.ot.actual)}g${x.flags.includes('ot_no_request') ? ' (chưa có đơn)' : ''}` : '', x.adjusted ? `điều chỉnh${x.adjusted.note ? ': ' + e(x.adjusted.note) : ''}${x.adjusted.by ? ' (' + e(x.adjusted.by) + ')' : ''}` : '', x.explain ? `giải trình: ${x.explain.status === 'pending' ? 'chờ duyệt' : 'đã duyệt'}` : ''].filter(Boolean).join(' · ');
      const needEx = selfEx && (x.flags.includes('missing') || x.flags.includes('absent')) && !x.explain;
      const ac = selfEx ? `<td class="as-acts">${needEx ? `<button type="button" class="fx-btn" data-at-ex="${x.day}"><i class="fa-solid fa-pen-to-square"></i> Giải trình</button>` : ''}</td>` : hrActs ? `<td class="as-acts"><button type="button" class="fx-ibtn" data-at-man="${x.day}" title="Nhập lần chấm" aria-label="Nhập lần chấm ngày ${x.day}"><i class="fa-solid fa-clock"></i></button><button type="button" class="fx-ibtn" data-at-adj="${x.day}" title="Điều chỉnh" aria-label="Điều chỉnh ngày ${x.day}"><i class="fa-solid fa-pen"></i></button></td>` : '';
      return `<tr class="${x.rest || x.dow === 0 || x.dow === 6 ? 'hr-off' : ''}"><td data-label="Ngày"><b>${DOW[x.dow]} ${vn(x.day).slice(0, 5)}</b></td><td data-label="Ca">${e(x.shift || '—')}</td><td data-label="Chấm công">${pun || '<span class="mut">—</span>'}</td><td data-label="Mã">${codeChip(x.code, x.work) || '<span class="mut">—</span>'}</td><td data-label="Công">${x.work ? f1(x.work) : '<span class="mut">—</span>'}</td><td data-label="Ghi chú" class="at-note">${notes || ''}</td>${ac}</tr>`;
    }).join('');
    return `<div class="fx-card as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Ngày</th><th>Ca</th><th>Chấm công</th><th>Mã</th><th>Công</th><th>Ghi chú</th>${hrActs || selfEx ? '<th></th>' : ''}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }
  function bindAttend() {
    bindMonth();
    const go = async body => { try { const r = await req('POST', '/api/hr/att/punch', body); toast('Đã ghi ' + tm(r.at) + (r.out ? ' — ngoài điểm làm việc' : '')); env.render(true); } catch (x) { toast(x.message, 'err'); } };
    const p = view().querySelector('[data-at-punch]'); if (p) p.onclick = () => go({});
    const g = view().querySelector('[data-at-gps]'); if (g) g.onclick = () => {
      if (!navigator.geolocation) return toast('Trình duyệt không lấy được vị trí.', 'err'); g.disabled = true;
      navigator.geolocation.getCurrentPosition(pos => { g.disabled = false; go({ lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy }); }, err => { g.disabled = false; toast(err.code === 1 ? 'Bạn chưa cho phép lấy vị trí. Hãy cấp quyền vị trí cho trang này.' : 'Không lấy được vị trí. Hãy thử lại.', 'err'); }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    };
    const qr = view().querySelector('[data-at-qr]'); if (qr) qr.onclick = () => scanQr(go);
    view().querySelectorAll('[data-at-cf]').forEach(b => { b.onclick = async () => {
      if (b.dataset.atCf === 'ok') { try { await req('POST', '/api/hr/att/confirm', { month: ST.month, status: 'ok' }); toast('Đã xác nhận bảng công'); env.render(true); } catch (x) { toast(x.message, 'err'); } return; }
      env.simpleForm('Khiếu nại bảng công tháng ' + ST.month.slice(5) + '/' + ST.month.slice(0, 4), '<label class="as-f wide"><span class="fx-lbl">Nội dung khiếu nại * (ngày nào, sai thế nào)</span><input class="fx-in" name="note" maxlength="500"></label><p class="mut wide">Nhân sự sẽ nhận được khiếu nại này. Ngày thiếu chấm công thì dùng nút "Giải trình" ở từng ngày.</p>', async f => { await req('POST', '/api/hr/att/confirm', { month: ST.month, status: 'dispute', note: f.elements.note.value }); toast('Đã gửi khiếu nại'); });
    }; });
    view().querySelectorAll('[data-at-ex]').forEach(b => { b.onclick = async () => {
      try { EXT = EXT || (await req('GET', '/api/hr/requests/meta')).explainTypes || {}; } catch (x) { return toast(x.message, 'err'); }
      const row = LAST && LAST.me.days.find(q => q.day === b.dataset.atEx), ps = (row && row.punches) || [], tin = ps.length ? tm(ps[0].at) : '', tout = ps.length > 1 ? tm(ps[ps.length - 1].at) : '';
      env.simpleForm('Giải trình chấm công — ' + vn(b.dataset.atEx), `<p class="mut wide">Nhập giờ vào / ra THỰC TẾ. Lãnh đạo trực tiếp duyệt xong thì bảng công tự cập nhật.</p><label class="as-f wide"><span class="fx-lbl">Lý do giải trình *</span><select class="fx-in" name="explain_type">${Object.entries(EXT).map(([k, v]) => `<option value="${k}">${e(v)}</option>`).join('')}</select></label>
        <label class="as-f"><span class="fx-lbl">Giờ vào thực tế</span><input class="fx-in" name="time_in" placeholder="08:00" maxlength="5" value="${tin}"></label><label class="as-f"><span class="fx-lbl">Giờ ra thực tế</span><input class="fx-in" name="time_out" placeholder="17:00" maxlength="5" value="${tin && !tout ? '' : tout}"></label>
        <label class="as-f wide"><span class="fx-lbl">Giải thích chi tiết *</span><input class="fx-in" name="reason" maxlength="500"></label>`, async f => { const el = f.elements; await req('POST', '/api/hr/requests', { kind: 'explain', day: b.dataset.atEx, explain_type: el.explain_type.value, time_in: el.time_in.value, time_out: el.time_out.value, reason: el.reason.value }); toast('Đã gửi giải trình — chờ lãnh đạo duyệt'); });
    }; });
    const clk = $('atClock'); if (clk) { const t = setInterval(() => { if (!document.body.contains(clk)) return clearInterval(t); clk.textContent = tm(Date.now()); }, 20000); }
  }
  /** Quét mã QR trên màn hình văn phòng: BarcodeDetector nếu có, không thì jsQR (nạp khi cần) */
  async function scanQr(go) {
    const b = openDlg('Quét mã QR chấm công', '<div class="as-cam"><video playsinline muted autoplay></video><p class="as-cam-msg" role="status" aria-live="polite">Đang mở camera…</p><p class="mut as-cam-tip">Đưa mã QR đang hiện trên màn hình văn phòng vào khung hình. Mã đổi mỗi 30 giây nên ảnh chụp gửi người khác không dùng được.</p></div>');
    const vid = b.querySelector('video'), msg = b.querySelector('.as-cam-msg'); let stream = null, alive = true;
    const stop = () => { alive = false; if (stream) stream.getTracks().forEach(t => t.stop()); dlg.removeEventListener('close', stop); }; dlg.addEventListener('close', stop);
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Trình duyệt không cho dùng camera (cần mở bằng địa chỉ https).');
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (!alive) { stream.getTracks().forEach(t => t.stop()); return; } vid.srcObject = stream; await vid.play(); msg.textContent = 'Sẵn sàng — hãy đưa mã QR vào khung hình.';
    } catch (x) { msg.textContent = x && x.name === 'NotAllowedError' ? 'Chưa cho phép dùng camera. Hãy cấp quyền camera cho trang này rồi mở lại.' : (x.message || 'Không mở được camera.'); return; }
    const det = 'BarcodeDetector' in window ? new BarcodeDetector({ formats: ['qr_code'] }) : null;
    if (!det && !window.jsQR) await new Promise(r => { const sc = document.createElement('script'); sc.src = 'js/jsqr.js'; sc.onload = sc.onerror = r; document.head.append(sc); });
    const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
    const read = async () => { if (det) { const r = await det.detect(vid).catch(() => []); return r[0] ? r[0].rawValue : ''; } if (!window.jsQR || !vid.videoWidth) return ''; const sc = Math.min(1, 640 / vid.videoWidth); cv.width = Math.round(vid.videoWidth * sc); cv.height = Math.round(vid.videoHeight * sc); cx.drawImage(vid, 0, 0, cv.width, cv.height); const im = cx.getImageData(0, 0, cv.width, cv.height), r = jsQR(im.data, im.width, im.height, { inversionAttempts: 'dontInvert' }); return r ? r.data : ''; };
    const loop = async () => { if (!alive) return; const raw = await read(); if (raw && /^BITATT\|/.test(raw)) { stop(); dlg.close(); await go({ qr: raw }); return; } setTimeout(loop, 180); };
    loop();
  }

  // ============ Bảng công tháng ============
  async function vTimesheet() {
    const d = await req('GET', '/api/hr/att/timesheet?month=' + ST.month), t = d.totals, f = f1;
    const xls = d.seeAll ? `<a class="fx-btn" href="/api/hr/att/timesheet?month=${ST.month}&format=xlsx" download><i class="fa-solid fa-file-excel"></i> Xuất Excel</a>` : '';
    const lock = d.canEdit ? (d.locked ? '<button type="button" class="fx-btn" data-at-unlock><i class="fa-solid fa-lock-open"></i> Mở lại công</button>' : '<button type="button" class="fx-btn pri" data-at-lock><i class="fa-solid fa-lock"></i> Chốt công tháng này</button>') : '';
    const imp = d.canEdit ? '<button type="button" class="fx-btn" data-at-imp><i class="fa-solid fa-file-import"></i> Nhập file máy chấm công</button>' : '';
    const bar = monthBar(xls + imp + lock + (d.locked ? ' <span class="as-st ok"><i class="fa-solid fa-lock"></i> Đã chốt</span>' : ''));
    const rows = d.items.map((x, i) => { const s = x.sum; return `<tr data-ts="${x.user_id}" tabindex="0"><td class="hr-stt" data-label="STT">${i + 1}</td><td data-label="Người"><b>${e(x.name)}</b><small class="hts-sub">${e(x.unit)}${x.code ? ' · ' + e(x.code) : ''}</small></td><td data-label="Công chuẩn">${f(s.std)}</td><td data-label="Tổng công"><b>${f(s.work)}</b></td><td data-label="Phép năm">${z(s.leave_annual)}</td><td data-label="Nghỉ không lương">${z(s.leave_unpaid)}</td><td data-label="Công tác">${z(s.trip)}</td><td data-label="Vắng">${z(s.absent)}</td><td data-label="Thiếu chấm">${s.missing ? `<span class="as-st bad">${s.missing}</span>` : '<span class="mut">—</span>'}</td><td data-label="Đi muộn">${s.late_count ? s.late_count + ' lần · ' + s.late_min + ' phút' : '<span class="mut">—</span>'}</td><td data-label="Làm thêm tính lương">${z(s.ot_counted)}</td><td data-label="Xác nhận">${x.confirm ? `<span class="as-st ${CF[x.confirm.status][1]}" title="${e(x.confirm.note)}">${{ ok: 'Đã xác nhận', dispute: 'Khiếu nại', resolved: 'Đã xử lý' }[x.confirm.status]}</span>` : '<span class="mut">—</span>'}</td></tr>`; }).join('');
    const tr = `<tr class="hr-tot"><td></td><td><b>Cộng</b></td><td></td><td>${f(t.work || 0)}</td><td>${f(t.leave_annual || 0)}</td><td>${f(t.leave_unpaid || 0)}</td><td>${f(t.trip || 0)}</td><td>${f(t.absent || 0)}</td><td>${f(t.missing || 0)}</td><td></td><td>${f(t.ot_counted || 0)}</td><td></td></tr>`;
    const dsp = d.disputes ? `<p class="hr-note bad"><i class="fa-solid fa-flag"></i> Có <b>${d.disputes}</b> nhân viên khiếu nại bảng công tháng này — bấm vào dòng của họ để xem và đánh dấu đã xử lý.</p>` : '', ldn = d.lead ? '<p class="hr-note"><i class="fa-solid fa-circle-info"></i> Bạn đang xem bảng công của nhân viên trong đơn vị mình (lý do nghỉ ốm hiện là "không lương").</p>' : '';
    return bar + dsp + ldn + legend + (d.items.length ? `<div class="fx-card as-tw as-scroll"><table class="as-table as-cards hr-click"><thead><tr><th class="hr-stt">STT</th><th>Người</th><th>Công chuẩn</th><th>Tổng công</th><th>Phép năm</th><th>Không lương</th><th>Công tác</th><th>Vắng</th><th>Thiếu chấm</th><th>Đi muộn</th><th>LT tính lương (giờ)</th><th>Xác nhận</th></tr></thead><tbody>${rows}${d.seeAll ? tr : ''}</tbody></table></div>` : env.empty('table-list', 'Chưa có nhân viên', ''))
      + '<p class="hr-note"><i class="fa-solid fa-circle-info"></i> Làm thêm tính lương = số nhỏ hơn giữa giờ đã duyệt (đơn làm thêm) và giờ thực tế theo chấm công; chấm ra muộn mà không có đơn thì không thành làm thêm. Đơn vị không dùng chấm công thì lấy theo giờ đã duyệt. Bấm vào một dòng để xem từng ngày.</p>';
  }
  function bindTimesheet() {
    bindMonth(); const mo = ST.month;
    const lk = view().querySelector('[data-at-lock]'); if (lk) lk.onclick = async () => { if (!await ask(`Chốt công tháng ${mo.slice(5)}/${mo.slice(0, 4)}? Sau khi chốt không nhập thêm lần chấm hoặc điều chỉnh được nữa (mở lại phải ghi lý do).`, { ok: 'Chốt công' })) return;
      const go = async force => { try { await req('POST', '/api/hr/att/lock', { month: mo, on: 1, force: force ? 1 : undefined, legal: CFG.legal || undefined }); toast('Đã chốt công'); env.render(true); } catch (x) { if (x.status === 409 || /khiếu nại/.test(x.message)) { if (await ask(x.message, { ok: 'Vẫn chốt' })) go(true); } else toast(x.message, 'err'); } }; go(false); };
    const im = view().querySelector('[data-at-imp]'); if (im) im.onclick = importDlg;
    const ul = view().querySelector('[data-at-unlock]'); if (ul) ul.onclick = () => env.simpleForm('Mở lại công tháng ' + mo.slice(5) + '/' + mo.slice(0, 4), '<label class="as-f wide"><span class="fx-lbl">Lý do mở lại * (ghi vào nhật ký)</span><input class="fx-in" name="note" maxlength="300"></label>', async f => { await req('POST', '/api/hr/att/lock', { month: mo, on: 0, note: f.elements.note.value, legal: CFG.legal || undefined }); toast('Đã mở lại công'); });
    view().querySelectorAll('tr[data-ts]').forEach(r => { const go = () => openUser(+r.dataset.ts); r.onclick = go; r.onkeydown = ev => { if (ev.key === 'Enter') go(); }; });
  }
  async function openUser(uid) {
    try {
      const d = await req('GET', `/api/hr/att/timesheet?month=${ST.month}&user_id=${uid}`), x = d.items[0], hr = d.canEdit && !d.locked;
      const body = openDlg('Bảng công — ' + x.name, (x.confirm && x.confirm.status === 'dispute' ? `<div class="hr-note bad"><i class="fa-solid fa-flag"></i> <span><b>Khiếu nại:</b> ${e(x.confirm.note)}${d.canEdit ? ' <button type="button" class="fx-btn" data-at-res>Đánh dấu đã xử lý</button>' : ''}</span></div>` : '') + sumTiles(x.sum, d.locked) + dayTable(x.days, hr, uid) + (d.locked ? '<p class="hr-note"><i class="fa-solid fa-lock"></i> Tháng đã chốt: mở lại công mới sửa được.</p>' : ''));
      const rs = body.querySelector('[data-at-res]'); if (rs) rs.onclick = async () => { try { await req('POST', '/api/hr/att/confirm/resolve', { user_id: uid, month: ST.month, legal: CFG.legal || undefined }); toast('Đã đánh dấu xử lý'); dlg.close(); env.render(true); } catch (z) { toast(z.message, 'err'); } };
      body.querySelectorAll('[data-at-man]').forEach(b => { b.onclick = () => env.simpleForm('Nhập lần chấm công — ' + x.name, `<p class="mut wide">Ngày ${vn(b.dataset.atMan)}. Lần chấm nhập tay được ghi kèm tên bạn và lý do; không sửa / xoá được.</p><label class="as-f"><span class="fx-lbl">Giờ (HH:MM) *</span><input class="fx-in" name="time" placeholder="08:00" maxlength="5"></label><label class="as-f wide"><span class="fx-lbl">Lý do * (VD: quên chấm, máy lỗi)</span><input class="fx-in" name="note" maxlength="200"></label>`, async f => { await req('POST', '/api/hr/att/manual', { user_id: uid, day: b.dataset.atMan, time: f.elements.time.value, note: f.elements.note.value, legal: CFG.legal || undefined }); toast('Đã ghi lần chấm'); }); });
      body.querySelectorAll('[data-at-adj]').forEach(b => { const cur = x.days.find(q => q.day === b.dataset.atAdj); b.onclick = () => env.simpleForm('Điều chỉnh công — ' + x.name, `<p class="mut wide">Ngày ${vn(b.dataset.atAdj)}. Ghi đè mã công và số công của ngày này; lý do bắt buộc và được lưu.</p><label class="as-f"><span class="fx-lbl">Mã công *</span><select class="fx-in" name="code">${['X', 'L', 'CT', 'P', 'Ô', 'KL', 'V', 'NB'].map(c => `<option${cur && cur.code === c ? ' selected' : ''}>${c}</option>`).join('')}</select></label><label class="as-f"><span class="fx-lbl">Số công (0 – 1) *</span><input class="fx-in" name="work" inputmode="decimal" value="${cur ? cur.work : 1}"></label><label class="as-f wide"><span class="fx-lbl">Lý do *</span><input class="fx-in" name="note" maxlength="300"></label>${cur && cur.adjusted ? '<label class="as-f wide"><span class="fx-chk"><input type="checkbox" name="clear"> Bỏ điều chỉnh, trả về số liệu máy tính</span></label>' : ''}`, async f => { const d2 = { user_id: uid, day: b.dataset.atAdj, code: f.elements.code.value, work: f.elements.work.value, note: f.elements.note.value, legal: CFG.legal || undefined }; if (f.elements.clear && f.elements.clear.checked) { d2.clear = 1; } await req('POST', '/api/hr/att/adjust', d2); toast('Đã ghi điều chỉnh'); }); });
    } catch (x) { toast(x.message, 'err'); }
  }

  // ============ Nhập file máy chấm công ============
  function importDlg() {
    const body = openDlg('Nhập file máy chấm công', `<p class="hr-note"><i class="fa-solid fa-circle-info"></i> Chọn file .xlsx hoặc .csv xuất từ máy chấm công (vân tay / khuôn mặt). Mỗi dòng gồm <b>mã chấm công</b> của nhân viên và <b>thời điểm</b> chấm; mã được ghép với ô "Mã chấm công" trong hồ sơ nhân viên. Dòng trùng lần chấm đã có sẽ bỏ qua. <a href="/api/hr/att/import/template" download>Tải file mẫu</a>.</p>
      <label class="as-f wide"><span class="fx-lbl">File</span><input type="file" id="atImpFile" accept=".xlsx,.csv,.txt"></label><div id="atImpOut"></div>`);
    const out = body.querySelector('#atImpOut'); let file = null, map = null;
    const call = async apply => {
      const qs = new URLSearchParams({ apply: apply ? '1' : '0', name: file.name }); if (CFG.legal) qs.set('legal', CFG.legal); if (map) { qs.set('code', map.code); qs.set('date', map.date); qs.set('time', map.time); qs.set('header', map.header ? '1' : '0'); }
      const r = await fetch('/api/hr/att/import?' + qs, { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'qlcv', 'Content-Type': 'application/octet-stream' }, body: await file.arrayBuffer() }), j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Không đọc được file.'); return j;
    };
    const colSel = (id, v, none) => `<select class="fx-in" id="${id}">${none ? '<option value="-1"' + (v < 0 ? ' selected' : '') + '>(không có — ngày giờ cùng một cột)</option>' : ''}${LASTH.map((h, i) => `<option value="${i}"${i === v ? ' selected' : ''}>${e(h)}</option>`).join('')}</select>`;
    let LASTH = [];
    const show = r => {
      LASTH = r.headers; map = r.map;
      const bad = r.errorCount ? `<p class="hr-note bad"><i class="fa-solid fa-triangle-exclamation"></i> ${r.errorCount} dòng lỗi: ${r.errors.slice(0, 5).map(x => 'dòng ' + x.row + ' — ' + e(x.msg)).join('; ')}${r.errorCount > 5 ? '…' : ''}</p>` : '', unk = r.unknownCount ? `<p class="hr-note"><i class="fa-solid fa-circle-info"></i> ${r.unknownCount} mã chưa ghép được với nhân viên nào (kiểm tra ô "Mã chấm công" trong hồ sơ): <b>${r.unknown.slice(0, 8).map(x => e(x.code) + ' (' + x.n + ')').join(', ')}</b>${r.unknownCount > 8 ? '…' : ''}</p>` : '';
      out.innerHTML = `<div class="as-fg hts-form" style="margin-top:10px"><label class="as-f"><span class="fx-lbl">Cột mã chấm công</span>${colSel('imC', map.code)}</label><label class="as-f"><span class="fx-lbl">Cột ngày giờ</span>${colSel('imT', map.time)}</label><label class="as-f"><span class="fx-lbl">Cột ngày (nếu tách riêng)</span>${colSel('imD', map.date, true)}</label><label class="as-f"><span class="fx-lbl">Dòng đầu là tiêu đề</span><select class="fx-in" id="imH"><option value="1"${map.header ? ' selected' : ''}>Có</option><option value="0"${map.header ? '' : ' selected'}>Không</option></select></label></div>
        <div class="as-tw as-scroll"><table class="as-table"><tbody>${r.sample.map(row => `<tr>${row.slice(0, 6).map(c => `<td>${e(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
        <p style="margin:10px 0"><b>${r.ready}</b> lần chấm hợp lệ của <b>${r.people}</b> người${r.from ? ` (${vn(r.from)} → ${vn(r.to)})` : ''}; ${r.dup} dòng trùng bỏ qua; tổng ${r.total} dòng.</p>${bad}${unk}
        <div class="fx-form-acts wide"><button type="button" class="fx-btn" id="imRe">Xem lại với cột đã chọn</button><button type="button" class="fx-btn pri" id="imGo"${r.ready ? '' : ' disabled'}><i class="fa-solid fa-file-import"></i> Nhập ${r.ready} lần chấm</button></div>`;
      const pick = () => { map = { code: +out.querySelector('#imC').value, time: +out.querySelector('#imT').value, date: +out.querySelector('#imD').value, header: out.querySelector('#imH').value === '1' }; };
      out.querySelector('#imRe').onclick = async () => { pick(); try { show(await call(false)); } catch (x) { out.insertAdjacentHTML('afterbegin', `<p class="fx-err">${e(x.message)}</p>`); } };
      out.querySelector('#imGo').onclick = async ev => { pick(); ev.target.disabled = true; try { const j = await call(true); toast('Đã nhập ' + j.ready + ' lần chấm'); dlg.close(); env.render(true); } catch (x) { ev.target.disabled = false; toast(x.message, 'err'); } };
    };
    body.querySelector('#atImpFile').onchange = async ev => { file = ev.target.files[0]; map = null; if (!file) return; out.innerHTML = '<p class="mut">Đang đọc file…</p>'; try { show(await call(false)); } catch (x) { out.innerHTML = `<p class="fx-err">${e(x.message)}</p>`; } };
  }

  // ============ Cấu hình chấm công ============
  async function vAttCfg() {
    if (M().root && !CFG.legal && M().legals.length) CFG.legal = M().legals[0].id;
    const c = await req('GET', '/api/hr/att/config' + (M().root ? '?legal=' + CFG.legal : '')), s = c.settings;
    const lg = M().root ? `<select class="fx-sel" id="acLg" aria-label="Đơn vị">${M().legals.map(l => `<option value="${l.id}"${l.id === CFG.legal ? ' selected' : ''}>${e(l.name)}</option>`).join('')}</select>` : '';
    const yn = (n, v, l) => `<label class="as-f"><span class="fx-lbl">${l}</span><select class="fx-in" name="${n}"><option value="1"${v ? ' selected' : ''}>Bật</option><option value="0"${v ? '' : ' selected'}>Tắt</option></select></label>`;
    const form = `<section class="fx-card" style="margin-top:12px"><h3 class="as-h2">Cách chấm công</h3><form class="as-fg hts-form" id="acForm" novalidate>${yn('web_on', s.web_on, 'Nút "Vào ca / Ra ca" trên web')}${yn('qr_on', s.qr_on, 'Mã QR động (màn hình văn phòng)')}${yn('gps_on', s.gps_on, 'Chấm bằng vị trí')}${yn('sat_work', s.sat_work, 'Thứ bảy là ngày làm việc')}
      <label class="as-f"><span class="fx-lbl">Vĩ độ điểm làm việc</span><input class="fx-in" name="lat" inputmode="decimal" value="${s.lat || ''}"></label><label class="as-f"><span class="fx-lbl">Kinh độ</span><input class="fx-in" name="lng" inputmode="decimal" value="${s.lng || ''}"></label><label class="as-f"><span class="fx-lbl">Bán kính cho phép (mét)</span><input class="fx-in" name="radius" type="number" min="20" max="5000" value="${s.radius}"></label>
      <label class="as-f wide"><span class="fx-lbl">Chỉ cho nút chấm công trên web khi nối mạng văn phòng (địa chỉ IP / dải IP, IPv4 hoặc IPv6, mỗi mục một dòng hoặc cách nhau dấu phẩy; để trống = không giới hạn)</span><textarea class="fx-in" name="ip_list" rows="2" placeholder="203.0.113.10, 198.51.100.0/24, 2001:db8:abcd::/48">${e((s.ip_list || '').split(',').join('\n'))}</textarea><small class="mut">Địa chỉ mạng của bạn lúc này: <b>${e(s.my_ip || 'không rõ')}</b> (dùng để điền nhanh). Nếu nhân viên ở văn phòng vẫn bị chặn, máy họ có thể đang ra mạng bằng IPv6: thêm dải IPv6 của văn phòng (thường ghi dạng 2001:db8:abcd::/48, lấy phần đầu của địa chỉ bên trên). Mã QR và vị trí không bị giới hạn thêm.</small></label>
      <div class="fx-form-acts wide"><button type="button" class="fx-btn" id="acHere"><i class="fa-solid fa-crosshairs"></i> Lấy vị trí hiện tại</button><button type="submit" class="fx-btn pri"><i class="fa-solid fa-floppy-disk"></i> Lưu</button></div><div class="fx-err wide" id="acErr" role="alert"></div></form>
      <p class="hr-note"><i class="fa-solid fa-circle-info"></i> Nhiều cách bật cùng lúc: nhân viên dùng cách nào cũng được; chỉ bật mã QR (tắt nút chấm) thì bắt buộc phải quét mã tại văn phòng. Ngoài bán kính, lần chấm vẫn được ghi nhưng đánh dấu "ngoài điểm" để Nhân sự xem. Màn hình mã QR mở ở mục <a href="#qrscreen">Màn hình mã QR</a>.</p></section>`;
    const sRows = c.shifts.map(x => `<tr><td data-label="Ca"><b>${e(x.name)}</b>${x.def ? ' <span class="as-st info">mặc định</span>' : ''}</td><td data-label="Giờ">${e(x.start_t)} – ${e(x.end_t)}${x.break_from ? `<small class="hts-sub">nghỉ ${e(x.break_from)}–${e(x.break_to)}</small>` : ''}</td><td data-label="Làm thực">${f1(x.info.net / 60)} giờ${x.info.net > 480 ? ' <span class="as-st warn">&gt; 8 giờ</span>' : ''}</td><td data-label="Cho phép">muộn ${x.grace_late}' · sớm ${x.grace_early}'</td><td class="as-acts"><button type="button" class="fx-ibtn" data-sh-edit="${x.id}" aria-label="Sửa ca"><i class="fa-solid fa-pen"></i></button>${x.def ? '' : `<button type="button" class="fx-ibtn bad" data-sh-del="${x.id}" aria-label="Xoá ca"><i class="fa-solid fa-trash"></i></button>`}</td></tr>`).join('');
    const DN = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'], pRows = c.plans.map(x => { const sh = c.shifts.find(q => q.id === x.shift_id), nm = id => id ? e((c.shifts.find(q => q.id === id) || {}).name || '#' + id) : 'Nghỉ'; return `<tr><td data-label="Áp cho"><b>${e(x.who)}</b></td><td data-label="Ca">${x.rot && x.rot.length ? '<span class="as-st info">xoay theo tuần</span> ' + x.rot.map(nm).join(' → ') : e(sh ? sh.name : '#' + x.shift_id)}</td><td data-label="Thời gian">${vn(x.from_day)} → ${x.to_day ? vn(x.to_day) : 'không hạn'}</td><td data-label="Thứ">${x.dows.split('').map(d => DN[+d]).join(' ')}</td><td class="as-acts"><button type="button" class="fx-ibtn bad" data-pl-del="${x.id}" aria-label="Xoá lịch ca"><i class="fa-solid fa-trash"></i></button></td></tr>`; }).join('');
    return lg + form + `<section class="fx-card" style="margin-top:12px"><div class="hts-bar"><h3 class="as-h2">Ca làm</h3><button type="button" class="fx-btn pri" id="shNew"><i class="fa-solid fa-plus"></i> Thêm ca</button></div><div class="as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Ca</th><th>Giờ</th><th>Làm thực</th><th>Thời gian cho phép</th><th></th></tr></thead><tbody>${sRows}</tbody></table></div></section>`
      + `<section class="fx-card" style="margin-top:12px"><div class="hts-bar"><h3 class="as-h2">Lịch ca</h3><button type="button" class="fx-btn pri" id="plNew"><i class="fa-solid fa-plus"></i> Xếp lịch ca</button></div>${c.plans.length ? `<div class="as-tw as-scroll"><table class="as-table as-cards"><thead><tr><th>Áp cho</th><th>Ca</th><th>Thời gian</th><th>Thứ</th><th></th></tr></thead><tbody>${pRows}</tbody></table></div>` : '<p class="mut" style="padding:8px 4px">Chưa có lịch ca riêng: mọi người theo ca hành chính (thứ 2 – thứ 6). Lịch riêng của một người được ưu tiên hơn lịch chung; lịch mới hơn được ưu tiên hơn lịch cũ.</p>'}</section>`
      + '<p class="hr-note"><i class="fa-solid fa-triangle-exclamation"></i> Giờ làm bình thường không quá 8 giờ/ngày và 48 giờ/tuần (Bộ luật Lao động 2019, Điều 105): ca hoặc lịch vượt mức sẽ được cảnh báo; phần vượt chỉ tính là làm thêm giờ khi có đơn. Đổi ca giữa tháng: thêm lịch ca mới có ngày bắt đầu mới, bảng công tính đúng theo từng ngày.</p>';
  }
  const shiftFields = x => `<label class="as-f wide"><span class="fx-lbl">Tên ca *</span><input class="fx-in" name="name" maxlength="60" value="${e(x ? x.name : '')}"></label><label class="as-f"><span class="fx-lbl">Giờ vào *</span><input class="fx-in" name="start_t" placeholder="08:00" maxlength="5" value="${e(x ? x.start_t : '')}"></label><label class="as-f"><span class="fx-lbl">Giờ ra * (nhỏ hơn giờ vào = ca qua nửa đêm)</span><input class="fx-in" name="end_t" placeholder="17:00" maxlength="5" value="${e(x ? x.end_t : '')}"></label><label class="as-f"><span class="fx-lbl">Nghỉ giữa ca từ</span><input class="fx-in" name="break_from" placeholder="12:00" maxlength="5" value="${e(x ? x.break_from : '')}"></label><label class="as-f"><span class="fx-lbl">đến</span><input class="fx-in" name="break_to" placeholder="13:00" maxlength="5" value="${e(x ? x.break_to : '')}"></label><label class="as-f"><span class="fx-lbl">Cho phép vào muộn (phút)</span><input class="fx-in" name="grace_late" type="number" min="0" max="60" value="${x ? x.grace_late : 5}"></label><label class="as-f"><span class="fx-lbl">Cho phép ra sớm (phút)</span><input class="fx-in" name="grace_early" type="number" min="0" max="60" value="${x ? x.grace_early : 5}"></label>`;
  function bindAttCfg(c) {
    const lg = $('acLg'); if (lg) lg.onchange = () => { CFG.legal = +lg.value; env.render(true); };
    const f = $('acForm'), A = '/api/hr/att/';
    if (f) { f.onsubmit = async ev => { ev.preventDefault(); const d = Object.fromEntries(new FormData(f)); d.legal = CFG.legal || undefined; try { await req('PUT', A + 'config', d); toast('Đã lưu cấu hình chấm công'); env.render(true); } catch (x) { $('acErr').textContent = x.message; } };
      $('acHere').onclick = () => { if (!navigator.geolocation) return toast('Trình duyệt không lấy được vị trí.', 'err'); navigator.geolocation.getCurrentPosition(p => { f.elements.lat.value = p.coords.latitude.toFixed(6); f.elements.lng.value = p.coords.longitude.toFixed(6); toast('Đã lấy vị trí hiện tại — nhớ bấm Lưu'); }, () => toast('Không lấy được vị trí (chưa cho phép?).', 'err'), { enableHighAccuracy: true, timeout: 15000 }); }; }
    const warn = r => { if (r && r.warn && r.warn.length) toast(r.warn.join(' '), 'warn'); };
    const sn = $('shNew'); if (sn) sn.onclick = () => env.simpleForm('Thêm ca làm', shiftFields(null), async fm => { warn(await req('POST', A + 'shifts', { ...Object.fromEntries(new FormData(fm)), legal: CFG.legal || undefined })); toast('Đã thêm ca'); });
    view().querySelectorAll('[data-sh-edit]').forEach(b => { b.onclick = () => env.simpleForm('Sửa ca làm', shiftFields(c.shifts.find(x => x.id === +b.dataset.shEdit)), async fm => { warn(await req('PUT', A + 'shifts/' + b.dataset.shEdit, Object.fromEntries(new FormData(fm)))); toast('Đã lưu ca'); }); });
    view().querySelectorAll('[data-sh-del]').forEach(b => { b.onclick = async () => { if (!await ask('Xoá ca này?', { ok: 'Xoá' })) return; try { await req('DELETE', A + 'shifts/' + b.dataset.shDel); toast('Đã xoá ca'); env.render(true); } catch (x) { toast(x.message, 'err'); } }; });
    view().querySelectorAll('[data-pl-del]').forEach(b => { b.onclick = async () => { if (!await ask('Xoá lịch ca này?', { ok: 'Xoá' })) return; try { await req('DELETE', A + 'plans/' + b.dataset.plDel); toast('Đã xoá'); env.render(true); } catch (x) { toast(x.message, 'err'); } }; });
    const pn = $('plNew'); if (pn) pn.onclick = async () => {
      const emps = await req('GET', '/api/hr/employees' + (M().root ? '?legal=' + CFG.legal : '')).catch(() => ({ items: [] })), DN = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
      env.simpleForm('Xếp lịch ca', `<label class="as-f wide"><span class="fx-lbl">Áp cho</span><select class="fx-in" name="user_id"><option value="0">Cả đơn vị</option>${emps.items.map(x => `<option value="${x.user_id}">${e(x.name)}${x.unit ? ' — ' + e(x.unit) : ''}</option>`).join('')}</select></label><label class="as-f wide"><span class="fx-lbl">Ca *</span><select class="fx-in" name="shift_id">${c.shifts.map(x => `<option value="${x.id}">${e(x.name)} (${e(x.start_t)}–${e(x.end_t)})</option>`).join('')}</select></label>${dateField('from_day', '', 'Từ ngày *')}${dateField('to_day', '', 'Đến ngày (bỏ trống = không hạn)')}
        <div class="as-f wide"><span class="fx-lbl">Xoay ca theo tuần (bỏ trống nếu không xoay)</span><div class="at-rot">${[1, 2, 3, 4].map(i => `<label class="at-rot-i"><small>Tuần ${i}</small><select class="fx-in" name="rot${i}"><option value="">—</option><option value="0">Nghỉ cả tuần</option>${c.shifts.map(x => `<option value="${x.id}">${e(x.name)}</option>`).join('')}</select></label>`).join('')}</div><small class="mut">Ví dụ: Tuần 1 = ca sáng, Tuần 2 = ca chiều, Tuần 3 = ca đêm → lặp lại mãi từ ngày bắt đầu. Cần ít nhất 2 tuần, đánh theo thứ tự từ Tuần 1.</small></div>
        <div class="as-f wide"><span class="fx-lbl">Các thứ trong tuần *</span><div class="at-dows">${[1, 2, 3, 4, 5, 6, 0].map(d => `<label class="fx-chk"><input type="checkbox" name="dow${d}"${d >= 1 && d <= 5 ? ' checked' : ''}> ${DN[d]}</label>`).join('')}</div></div>`,
      async fm => { const d = Object.fromEntries(new FormData(fm)); readDates(fm, d); d.dows = [0, 1, 2, 3, 4, 5, 6].filter(k => d['dow' + k]).join(''); d.legal = CFG.legal || undefined;
        const rot = []; for (let i = 1; i <= 4; i++) { if (d['rot' + i] === '' || d['rot' + i] === undefined) break; rot.push(+d['rot' + i]); } if (rot.length) d.rotation = rot; warn(await req('POST', A + 'plans', d)); toast('Đã xếp lịch ca'); });
    };
  }

  // ============ Màn hình mã QR (đặt ở văn phòng / lễ tân) ============
  let qrTimer = 0;
  async function vQr() {
    if (M().root && !CFG.legal && M().legals.length) CFG.legal = M().legals[0].id;
    return `<section class="fx-card at-qr"><h3 class="as-h2">Mã QR chấm công</h3><div id="atQr" class="at-qr-box" aria-live="polite"></div><p class="mut" id="atQrTtl"></p><p class="hr-note"><i class="fa-solid fa-circle-info"></i> Mở trang này trên màn hình đặt ở văn phòng. Mã tự đổi mỗi 30 giây; nhân viên bấm "Quét mã QR" trong trang Chấm công của họ rồi quét mã đang hiện. Ảnh chụp mã gửi cho người khác hết hạn sau tối đa 1 phút.</p></section>`;
  }
  async function bindQr() {
    clearInterval(qrTimer); const box = $('atQr'), ttl = $('atQrTtl'); if (!box) return; let until = 0;
    const draw = async () => {
      try {
        const r = await req('GET', '/api/hr/att/qr' + (M().root ? '?legal=' + CFG.legal : '')); until = Date.now() + r.ttl;
        const q = qrcode(0, 'M'); q.addData(r.text); q.make(); box.innerHTML = q.createSvgTag({ cellSize: 1, margin: 0, scalable: true });
      } catch (x) { box.innerHTML = `<p class="fx-empty">${e(x.message)}</p>`; clearInterval(qrTimer); }
    };
    await draw();
    qrTimer = setInterval(() => { if (!document.body.contains(box)) return clearInterval(qrTimer); const left = Math.max(0, Math.ceil((until - Date.now()) / 1000)); ttl.textContent = `Mã đổi sau ${left} giây`; if (left <= 0) draw(); }, 1000);
  }
  return { vAttend, bindAttend, vTimesheet, bindTimesheet, vAttCfg, bindAttCfg: async () => { const c = await req('GET', '/api/hr/att/config' + (M().root ? '?legal=' + CFG.legal : '')); bindAttCfg(c); }, vQr, bindQr };
};
