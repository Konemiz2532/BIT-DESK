// js/hr-req.js — đơn từ QLNS dùng chung (Lần 366, đợt 1a): thẻ yêu cầu trong tin nhắn, hộp "Xin nghỉ phép", hộp chi tiết, duyệt / từ chối / ký số / huỷ / thu hồi.
// Một nơi duy nhất gọi API duyệt (POST /api/hr/requests/:id/decide) cho cả ba chỗ: tin nhắn hệ thống, trang QLCV › Đơn từ, tab QLNS › Đơn từ. Quy tắc nằm ở Server/hr-req.js.
// Tải ở mọi khung có tin nhắn (QLCV, QLCT, QLTS, QLHTTT, QLNS). Màu chỉ dùng biến theme (--sk-*, --l-/--b-/--t-); kiểu .hq-* nằm ở css/feedback.css.
(() => {
  if (window.HrReq) return;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const HDR = { 'X-Requested-With': 'qlcv' }, J = { ...HDR, 'Content-Type': 'application/json' };
  const call = async (method, url, body) => {
    const r = await fetch(url, { method, credentials: 'same-origin', headers: J, body: body === undefined ? undefined : JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || (r.status === 401 ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' : 'Không thực hiện được. Vui lòng thử lại.')), { status: r.status, data: d });
    return d;
  };
  const fmtD = iso => iso ? iso.split('-').reverse().join('/') : '';
  const fmtN = n => String(Math.round(n * 10) / 10).replace('.', ',');
  const DOW = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const dowOf = iso => DOW[new Date(iso + 'T00:00:00').getDay()];
  const ST_CLS = { pending: 'warn', approved: 'ok', rejected: 'bad', cancelled: 'off', cancel_pending: 'warn', revoked: 'bad' };
  const badge = c => `<span class="hq-st ${ST_CLS[c.status] || 'off'}">${esc(c.state_label)}</span>`;
  const span = c => c.from_day === c.to_day ? `${dowOf(c.from_day)} ${fmtD(c.from_day)}` : `${dowOf(c.from_day)} ${fmtD(c.from_day)} – ${dowOf(c.to_day)} ${fmtD(c.to_day)}`;
  const PART = { full: '', am: ' (buổi sáng)', pm: ' (buổi chiều)' };
  const partNote = c => c.from_day === c.to_day ? PART[c.part_from] || '' : `${c.part_from === 'pm' ? ' · ngày đầu chỉ buổi chiều' : ''}${c.part_to === 'am' ? ' · ngày cuối chỉ buổi sáng' : ''}`;

  const HrReq = {
    call, esc, fmtD, fmtN, badge, span,
    /** Thẻ yêu cầu (kind 'hrreq') trong tin nhắn / danh sách */
    card(c, text, opt = {}) {
      if (!c) return `<div class="hq-card gone"><i class="fa-solid fa-calendar-check" aria-hidden="true"></i> ${esc(text || 'Đơn từ')} <small>(không còn / bạn không xem được)</small></div>`;
      const acts = c.canAct ? (c.status === 'cancel_pending'
        ? '<button type="button" class="hq-btn ghost" data-hq="reject">Không đồng ý huỷ</button><button type="button" class="hq-btn" data-hq="approve"><i class="fa-solid fa-check" aria-hidden="true"></i> Đồng ý huỷ</button>'
        : '<button type="button" class="hq-btn ghost" data-hq="reject">Từ chối</button>' + (c.sign_mode !== 'required' ? '<button type="button" class="hq-btn" data-hq="approve"><i class="fa-solid fa-check" aria-hidden="true"></i> Đồng ý</button>' : '')
          + (c.sign_mode !== 'off' ? '<button type="button" class="hq-btn sign" data-hq="sign"><i class="fa-solid fa-signature" aria-hidden="true"></i> Ký số và đồng ý</button>' : '')) : '';
      const more = opt.open ? `<button type="button" class="hq-btn ghost lv-open" data-open="${c.id}"><i class="fa-regular fa-eye" aria-hidden="true"></i> Chi tiết</button>` : '';
      const trip = c.kind === 'trip', ot = c.kind === 'ot', ex = c.kind === 'explain', head = ex
        ? `<div class="hq-who"><b>${esc(c.subject.name)}</b>${c.subject.unit ? ` <small>· ${esc(c.subject.unit)}</small>` : ''}${c.proxy ? ` <small>· nhập hộ bởi ${esc(c.by_name)}</small>` : ''}</div>
        <div class="hq-line"><i class="fa-regular fa-calendar" aria-hidden="true"></i> ${esc(span(c))}</div>
        <div class="hq-line"><i class="fa-regular fa-clock" aria-hidden="true"></i> ${c.explain_in ? 'Vào <b>' + esc(c.explain_in) + '</b>' : ''}${c.explain_in && c.explain_out ? ' · ' : ''}${c.explain_out ? 'Ra <b>' + esc(c.explain_out) + '</b>' : ''} <small>(${esc(c.type_label)})</small></div>
        ${c.reason ? `<div class="hq-line"><i class="fa-regular fa-comment" aria-hidden="true"></i> ${esc(c.reason)}</div>` : ''}`
        : ot
        ? `<div class="hq-who"><b>${esc(c.subject.name)}</b>${c.subject.unit ? ` <small>· ${esc(c.subject.unit)}</small>` : ''}${c.proxy ? ` <small>· nhập hộ bởi ${esc(c.by_name)}</small>` : ''}</div>
        <div class="hq-line"><i class="fa-regular fa-calendar" aria-hidden="true"></i> ${esc(span(c))}${c.after_the_fact ? ' <span class="hq-flag">Xin duyệt bổ sung</span>' : ''}</div>
        <div class="hq-line"><i class="fa-regular fa-clock" aria-hidden="true"></i> ${esc(c.ot_from)} – ${esc(c.ot_to)} <b>· ${fmtN(c.ot_hours)} giờ</b> <small>(${esc(c.ot_type_label)})</small></div>
        ${c.reason ? `<div class="hq-line"><i class="fa-regular fa-comment" aria-hidden="true"></i> ${esc(c.reason)}</div>` : ''}`
        : trip
        ? `<div class="hq-who"><b>${esc(c.by_name)}</b> <small>đề nghị cho ${c.people.length} người đi công tác</small></div>
        <div class="hq-line"><i class="fa-solid fa-location-dot" aria-hidden="true"></i> <b>${esc(c.place)}</b></div>
        <div class="hq-line"><i class="fa-regular fa-calendar" aria-hidden="true"></i> ${esc(span(c))} <b>· ${fmtN(c.days)} ngày làm việc</b>${c.include_off_days ? ' <small>(gồm ngày nghỉ)</small>' : ''}${c.after_the_fact ? ' <span class="hq-flag">Xin duyệt bổ sung</span>' : ''}</div>
        <div class="hq-line"><i class="fa-solid fa-users" aria-hidden="true"></i> <span>${c.people.map(p => `${esc(p.name)}${p.leader ? ' <small>(trưởng đoàn)</small>' : ''}`).join(', ')}</span></div>
        ${c.purpose ? `<div class="hq-line"><i class="fa-regular fa-comment" aria-hidden="true"></i> ${esc(c.purpose)}</div>` : ''}
        ${c.task ? `<div class="hq-line"><i class="fa-solid fa-clipboard-check" aria-hidden="true"></i> <span>Nhiệm vụ: <a href="tasks.html?task=${c.task.id}">${esc(c.task.title)}</a></span></div>` : ''}`
        : `<div class="hq-who"><b>${esc(c.subject.name)}</b>${c.subject.unit ? ` <small>· ${esc(c.subject.unit)}</small>` : ''}${c.proxy ? ` <small>· nhập hộ bởi ${esc(c.by_name)}</small>` : ''}</div>
        <div class="hq-line"><i class="fa-regular fa-calendar" aria-hidden="true"></i> ${esc(span(c))}${esc(partNote(c))} <b>· ${fmtN(c.days)} ngày</b></div>
        <div class="hq-line"><i class="fa-solid fa-tag" aria-hidden="true"></i> ${esc(c.type_label)}${c.after_the_fact ? ' <span class="hq-flag">Xin duyệt bổ sung</span>' : ''}</div>
        ${c.reason ? `<div class="hq-line"><i class="fa-regular fa-comment" aria-hidden="true"></i> ${esc(c.reason)}</div>` : c.reason_hidden ? '<div class="hq-line muted"><i class="fa-solid fa-lock" aria-hidden="true"></i> Lý do chỉ người duyệt và Nhân sự xem được</div>' : ''}`;
      return `<div class="hq-card ${esc(c.status)}${trip ? ' trip' : ''}" data-hid="${c.id}">
        <div class="hq-head"><i class="fa-solid ${trip ? 'fa-plane-departure' : ot ? 'fa-business-time' : ex ? 'fa-user-clock' : 'fa-calendar-check'}" aria-hidden="true"></i> ${esc(c.kind_label)} #${c.id} ${badge(c)}</div>
        ${head}
        ${c.balance_after != null && c.status === 'pending' ? `<div class="hq-line muted"><i class="fa-solid fa-scale-balanced" aria-hidden="true"></i> Quỹ phép còn ${fmtN(c.balance_after)} ngày (đã trừ đơn chờ duyệt)</div>` : ''}
        ${c.status === 'rejected' || c.status === 'revoked' ? `<div class="hq-note"><b>${c.status === 'revoked' ? 'Thu hồi' : 'Từ chối'}${c.decided_by ? ' bởi ' + esc(c.decided_by) : ''}:</b> ${esc(c.decide_reason || '')}</div>` : ''}
        ${c.status === 'approved' && c.decided_by ? `<div class="hq-note ok"><i class="fa-solid fa-circle-check" aria-hidden="true"></i> ${esc(c.decided_by)} đã duyệt${c.signed ? ' · có ký số' : ''}</div>` : ''}
        ${c.level_note ? `<div class="hq-note"><i class="fa-solid fa-layer-group" aria-hidden="true"></i> ${esc(c.level_note)}</div>` : ''}
        ${c.status === 'cancel_pending' ? `<div class="hq-note"><b>Xin huỷ:</b> ${esc(c.cancel_reason)}</div>` : ''}
        ${acts || more ? `<div class="hq-acts">${acts}${more}</div>` : ''}</div>`;
    },
    /** Bấm nút trên thẻ / hộp chi tiết. Trả yêu cầu mới (hoặc null nếu hủy) */
    async act(btn) {
      const id = +btn.closest('[data-hid]').dataset.hid, a = btn.dataset.hq;
      if (a === 'edit') { const cur = await call('GET', `/api/hr/requests/${id}`); return new Promise(res => this.tripForm({ req: cur, onSaved: r => res(r), onCancel: () => res(null) })); }
      if (a === 'approve') return this.decide(id, 'approve');
      if (a === 'sign') return this.decide(id, 'approve', '', true);
      if (a === 'reject') { const reason = await Dlg.prompt('Nhập lý do. Người xin sẽ nhận lý do này qua tin nhắn của bot BIT - Nhân sự.', { title: `Không đồng ý đơn #${id}`, ok: 'Xác nhận' }); if (reason === null) return null; return this.decide(id, 'reject', reason); }
      if (a === 'cancel') { const cur = await call('GET', `/api/hr/requests/${id}`), need = cur.status === 'approved'; const reason = await Dlg.prompt(need ? 'Đơn đã được duyệt nên cần người duyệt đồng ý huỷ. Nhập lý do xin huỷ:' : 'Huỷ đơn này? Có thể ghi lý do (không bắt buộc).', { title: `Huỷ đơn #${id}`, ok: need ? 'Gửi xin huỷ' : 'Huỷ đơn' }); if (reason === null) return null; return call('POST', `/api/hr/requests/${id}/cancel`, { reason }); }
      if (a === 'revoke') { const reason = await Dlg.prompt('Thu hồi đơn đã duyệt: dấu ngày bị gỡ, quỹ phép được hoàn. Nhập lý do (bắt buộc):', { title: `Thu hồi đơn #${id}`, ok: 'Thu hồi' }); if (reason === null) return null; if (!reason) throw new Error('Hãy ghi lý do thu hồi.'); return call('POST', `/api/hr/requests/${id}/revoke`, { reason }); }
      return null;
    },
    /** Duyệt / từ chối; sign = ký số bằng token VGCA (lệnh SignMsg / SignHash chưa chắc → lỗi "Chữ ký" thì thử lệnh còn lại một lần, như phiếu đề nghị) */
    async decide(id, decision, reason = '', sign = false) {
      if (!sign) {
        try { return await call('POST', `/api/hr/requests/${id}/decide`, { decision, reason }); }
        catch (e) { if (e.status === 428 || (e.data && e.data.signRequired)) return this.decide(id, decision, reason, true); throw e; }
      }
      if (!window.VGCA || !await VGCA.available()) { await Dlg.alert('Không kết nối được phần mềm ký số VGCA SignService trên máy này. Mở phần mềm, cắm token rồi thử lại. Đơn vẫn chờ duyệt, bạn có thể ký lại.'); return null; }
      const first = VGCA.pref();
      for (const cmd of [first, first === 'SignMsg' ? 'SignHash' : 'SignMsg']) {
        const c = await call('POST', `/api/hr/requests/${id}/sign-challenge`, {});
        Utils.toast && Utils.toast('Nhập PIN token để ký…');
        let sig; try { sig = await VGCA.sign(c.hash, cmd); } catch (e) { await Dlg.alert(e.message + '\nĐơn vẫn chờ duyệt, bạn có thể ký lại.'); return null; }
        try { const r = await call('POST', `/api/hr/requests/${id}/decide`, { decision, reason, sign: sig }); VGCA.remember(cmd); return r; }
        catch (e) { if (cmd !== first || !/Chữ ký/.test(e.message)) throw e; }
      }
      return null;
    },
    /** Hộp chi tiết một yêu cầu (lịch sử quyết định, chữ ký) */
    async open(id, onChange) {
      const c = await call('GET', `/api/hr/requests/${id}`); const d = document.createElement('dialog'); d.className = 'hq-dlg';
      const render = c => {
        const extra = [c.kind === 'trip' && c.canEdit ? '<button type="button" class="hq-btn ghost" data-hq="edit"><i class="fa-solid fa-pen" aria-hidden="true"></i> Sửa</button>' : '', c.canCancel ? '<button type="button" class="hq-btn ghost" data-hq="cancel">Huỷ đơn</button>' : '', c.canRevoke ? '<button type="button" class="hq-btn ghost danger" data-hq="revoke">Thu hồi</button>' : ''].join('');
        d.innerHTML = `<div class="hq-dh"><h3>Đơn #${c.id}</h3><button type="button" class="hq-x" aria-label="Đóng" data-x><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
          <div class="hq-db">${this.card(c)}${c.handover ? `<p class="hq-line"><i class="fa-solid fa-handshake" aria-hidden="true"></i> Bàn giao việc cho <b>${esc(c.handover)}</b></p>` : ''}
          ${c.approvers.length ? `<p class="hq-line muted"><i class="fa-solid fa-user-check" aria-hidden="true"></i> Người duyệt: ${esc(c.approvers.join(', '))}</p>` : '<p class="hq-line muted"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Chưa có lãnh đạo duyệt — liên hệ bộ phận Nhân sự.</p>'}
          <h4>Lịch sử</h4><ol class="hq-log">${c.log.map(l => `<li><time>${new Date(l.at).toLocaleString('vi-VN')}</time> <b>${esc(l.user)}</b> — ${esc(ACT[l.action] || l.action)}${l.how === 'sign' ? ' (ký số)' : ''}${l.note ? `: ${esc(l.note)}` : ''}</li>`).join('')}</ol>
          ${c.signs.length ? `<p class="hq-line muted"><i class="fa-solid fa-signature" aria-hidden="true"></i> Chữ ký số: ${c.signs.map(s => esc(s.user) + ' (serial ' + esc(s.serial) + ')').join('; ')}</p>` : ''}
          ${extra ? `<div class="hq-acts" data-hid="${c.id}">${extra}</div>` : ''}</div>`;
      };
      render(c); document.body.appendChild(d);
      const shut = () => { if (d.open) d.close(); };
      d.addEventListener('close', () => d.remove()); d.addEventListener('click', async ev => {
        if (ev.target === d || ev.target.closest('[data-x]')) return shut();
        const b = ev.target.closest('[data-hq]'); if (!b) return; b.disabled = true;
        try { const n = await this.act(b); if (n) { render(n); onChange && onChange(n); } else b.disabled = false; } catch (e) { b.disabled = false; Utils.showError && Utils.showError(e.message); await Dlg.alert(e.message); }
      });
      d.showModal();
    },

    /** Ô nhập đoàn công tác (Lần 367, đợt 1b) — dùng ở form Nhiệm vụ (tick "Đi công tác") và hộp "Đăng ký công tác". Ô không có thuộc tính name để FormData của form chứa nó bỏ qua; trả về HTML */
    tripFields() {
      return `<div class="hq-trip" data-trip>
        <div class="hq-row"><label class="hq-l">Ngày đi<input type="date" class="hq-in" data-t="from" required></label><label class="hq-l">Ngày về<input type="date" class="hq-in" data-t="to" required></label></div>
        <label class="hq-l">Nơi đến<input type="text" class="hq-in" data-t="place" maxlength="200" required placeholder="Ví dụ: Sở Khoa học và Công nghệ — Hà Nội"></label>
        <label class="hq-l">Mục đích <small>(bỏ trống = lấy nội dung nhiệm vụ)</small><textarea class="hq-in" data-t="purpose" rows="2" maxlength="1000"></textarea></label>
        <div class="hq-l">Người đi công tác <small>(cả đoàn chỉ cần một lần duyệt)</small><div class="hq-chips" data-chips></div>
          <select class="hq-in" data-t="add" aria-label="Thêm người vào đoàn"><option value="">+ Thêm người vào đoàn…</option></select></div>
        <label class="hq-l">Trưởng đoàn <small>(không bắt buộc)</small><select class="hq-in" data-t="leader"><option value="">— Không —</option></select></label>
        <label class="hq-chk"><input type="checkbox" data-t="off"> <span>Tính cả thứ bảy, chủ nhật, ngày lễ <small>(đoàn thật sự làm việc những ngày đó)</small></span></label>
        <p class="hq-hint"><i class="fa-solid fa-circle-info" aria-hidden="true"></i> Đi công tác tính như ngày đi làm, không trừ phép. Lãnh đạo duyệt trong tin nhắn; duyệt xong lịch công tác và chấm công tự cập nhật.</p>
      </div>`;
    },
    /** Gắn hành vi cho ô đoàn công tác: init = { from_day, to_day, place, purpose, people:[{id,name,leader}], include_off_days }. Trả { get(), set(from, to), on(bool) } */
    tripBind(root, init = {}) {
      const q = k => root.querySelector(`[data-t="${k}"]`), chipsEl = root.querySelector('[data-chips]'), me = window.__user || {};
      let chosen = (init.people && init.people.length ? init.people : me.id ? [{ id: me.id, name: me.fullName || me.username || 'Tôi' }] : []).map(x => ({ id: x.id, name: x.name, leader: !!x.leader })), all = [];
      q('from').value = init.from_day || ''; q('to').value = init.to_day || ''; q('place').value = init.place || ''; q('purpose').value = init.purpose || ''; q('off').checked = !!init.include_off_days;
      const draw = () => {
        chipsEl.innerHTML = chosen.map(x => `<span class="hq-chip" data-pid="${x.id}">${esc(x.name)}<button type="button" class="hq-chip-x" data-rm="${x.id}" aria-label="Bỏ ${esc(x.name)} khỏi đoàn"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></span>`).join('') || '<span class="hq-empty">Chưa có ai trong đoàn</span>';
        const left = all.filter(p => !chosen.some(c => c.id === p.id)); q('add').innerHTML = '<option value="">+ Thêm người vào đoàn…</option>' + left.map(p => `<option value="${p.id}">${esc(p.fullName)}${p.dept ? ' — ' + esc(p.dept) : ''}</option>`).join('');
        const lead = (chosen.find(x => x.leader) || {}).id || ''; q('leader').innerHTML = '<option value="">— Không —</option>' + chosen.map(x => `<option value="${x.id}"${x.id === lead ? ' selected' : ''}>${esc(x.name)}</option>`).join('');
      };
      draw();
      call('GET', '/api/chat/people').then(r => { all = (Array.isArray(r) ? r : []).filter(x => x.active); draw(); }).catch(() => {});
      root.addEventListener('change', ev => { if (ev.target === q('add') && q('add').value) { const p = all.find(x => x.id === +q('add').value); if (p) chosen.push({ id: p.id, name: p.fullName }); draw(); } else if (ev.target === q('leader')) chosen.forEach(x => { x.leader = x.id === +q('leader').value; }); });
      root.addEventListener('click', ev => { const b = ev.target.closest('[data-rm]'); if (b) { chosen = chosen.filter(x => x.id !== +b.dataset.rm); draw(); } });
      return {
        get: () => ({ from_day: q('from').value, to_day: q('to').value || q('from').value, place: q('place').value.trim(), purpose: q('purpose').value.trim(), people_ids: chosen.map(x => x.id), leader_id: +q('leader').value || 0, include_off_days: q('off').checked }),
        set(from, to) { if (from && !q('from').value) q('from').value = from; if (to && !q('to').value) q('to').value = to; },
        on(v) { root.hidden = !v; root.querySelectorAll('input, select, textarea').forEach(i => { i.disabled = !v; }); }
      };
    },
    /** Hộp "Đăng ký công tác" (không qua nhiệm vụ) hoặc sửa yêu cầu công tác đã có (req = chi tiết từ API) */
    tripForm({ req = null, onSaved = null, onCancel = null } = {}) {
      const d = document.createElement('dialog'); d.className = 'hq-dlg hq-form';
      d.innerHTML = `<form><div class="hq-dh"><h3>${req ? 'Sửa yêu cầu công tác #' + req.id : 'Đăng ký đi công tác'}</h3><button type="button" class="hq-x" aria-label="Đóng" data-x><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
        <div class="hq-db">${req && req.status === 'approved' ? '<p class="hq-line muted"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> Yêu cầu đã duyệt: đổi ngày hoặc danh sách đoàn thì phải duyệt lại; chỉ sửa nơi đến / mục đích thì giữ nguyên.</p>' : ''}${this.tripFields()}<div class="hq-err" role="alert" hidden></div></div>
        <div class="hq-df"><button type="button" class="hq-btn ghost" data-x>Hủy</button><button type="submit" class="hq-btn" data-ok><i class="fa-solid fa-paper-plane" aria-hidden="true"></i> ${req ? 'Lưu' : 'Gửi duyệt'}</button></div></form>`;
      document.body.appendChild(d);
      const f = d.querySelector('form'), err = d.querySelector('.hq-err'), warn = m => { err.textContent = m; err.hidden = !m; }, t = this.tripBind(d.querySelector('[data-trip]'), req ? { ...req, people: req.people } : {});
      let closing = false, saved = false; const shut = () => { if (closing) return; closing = true; if (d.open) d.close(); };
      d.addEventListener('close', () => { d.remove(); if (!saved && onCancel) onCancel(); }); d.addEventListener('click', ev => { if (ev.target === d || ev.target.closest('[data-x]')) shut(); });
      f.addEventListener('submit', async ev => {
        ev.preventDefault(); warn(''); const ok = d.querySelector('[data-ok]'); ok.disabled = true;
        try { const body = t.get(), r = req ? await call('POST', `/api/hr/requests/${req.id}/edit`, body) : await call('POST', '/api/hr/requests', { kind: 'trip', ...body }); saved = true; shut(); Utils.toast && Utils.toast(req ? 'Đã lưu yêu cầu công tác' : 'Đã gửi yêu cầu công tác — chờ lãnh đạo duyệt'); onSaved && onSaved(r); }
        catch (e) { warn(e.message); ok.disabled = false; }
      });
      d.showModal(); d.querySelector('[data-t="from"]').focus();
    },

    /** Hộp "Đăng ký làm thêm giờ" (Lần 368, đợt 1c): xem trước số giờ + loại ngày + tổng tháng / năm theo Điều 107 */
    async otForm({ forUser = null, people = null, onSaved = null } = {}) {
      const meta = await call('GET', '/api/hr/requests/meta'), d = document.createElement('dialog'); d.className = 'hq-dlg hq-form'; const L = meta.otLimits || {};
      const today = new Date(), p2 = n => String(n).padStart(2, '0'), iso = `${today.getFullYear()}-${p2(today.getMonth() + 1)}-${p2(today.getDate())}`;
      d.innerHTML = `<form><div class="hq-dh"><h3>${forUser ? 'Nhập hộ đơn làm thêm giờ' : 'Đăng ký làm thêm giờ'}</h3><button type="button" class="hq-x" aria-label="Đóng" data-x><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
        <div class="hq-db">
          ${forUser ? `<p class="hq-line"><i class="fa-solid fa-user" aria-hidden="true"></i> Cho <b>${esc(forUser.name)}</b> (vẫn phải qua duyệt)</p>` : ''}
          ${people ? `<label class="hq-l">Nhập hộ cho<select name="subject" class="hq-in" required><option value="">— Chọn người —</option>${people.map(x => `<option value="${x.id}">${esc(x.name)}${x.up ? ' — ' + esc(x.up) : ''}</option>`).join('')}</select></label>` : ''}
          <label class="hq-l">Ngày làm thêm<input type="date" name="ot_day" class="hq-in" value="${iso}" required></label>
          <div class="hq-row"><label class="hq-l">Từ giờ<input type="time" name="ot_from" class="hq-in" value="17:00" required></label><label class="hq-l">Đến giờ<input type="time" name="ot_to" class="hq-in" value="19:00" required></label></div>
          <label class="hq-l">Loại ngày <small>(hệ thống tự nhận theo lịch, đổi được)</small><select name="ot_day_type" class="hq-in"><option value="">Tự nhận</option>${Object.entries(meta.otTypes || {}).map(([k, v]) => `<option value="${k}">${esc(v.charAt(0).toUpperCase() + v.slice(1))}</option>`).join('')}</select></label>
          <label class="hq-l">Công việc / lý do *<textarea name="reason" class="hq-in" rows="2" maxlength="500" required placeholder="Ví dụ: hoàn thiện báo cáo gửi Sở trước hạn"></textarea></label>
          <div class="hq-pv" aria-live="polite"></div><div class="hq-err" role="alert" hidden></div>
          <p class="hq-hint"><i class="fa-solid fa-circle-info" aria-hidden="true"></i> Giới hạn (Điều 107 Bộ luật Lao động 2019): ngày thường tối đa ${fmtN(L.day ? L.day.normal : 4)} giờ, ngày nghỉ / lễ tối đa ${fmtN(L.day ? L.day.weekend : 8)} giờ, ${L.month || 40} giờ/tháng, ${L.year || 200} giờ/năm. ${L.block ? 'Vượt giới hạn thì không gửi được.' : 'Vượt giới hạn chỉ hiện cảnh báo.'} Chỉ giờ làm thêm đã duyệt mới được tính lương.</p>
        </div>
        <div class="hq-df"><button type="button" class="hq-btn ghost" data-x>Hủy</button><button type="submit" class="hq-btn" data-ok><i class="fa-solid fa-paper-plane" aria-hidden="true"></i> Gửi duyệt</button></div></form>`;
      document.body.appendChild(d);
      const f = d.querySelector('form'), el = n => f.elements[n], pv = d.querySelector('.hq-pv'), err = d.querySelector('.hq-err'), warn = m => { err.textContent = m; err.hidden = !m; };
      const subj = () => forUser ? forUser.id : people ? +el('subject').value || 0 : 0;
      const body = () => ({ ot_day: el('ot_day').value, from_day: el('ot_day').value, ot_from: el('ot_from').value, ot_to: el('ot_to').value, ot_day_type: el('ot_day_type').value, reason: el('reason').value, ...(subj() ? { subject_user_id: subj(), user_id: subj() } : {}) });
      let seq = 0;
      const sync = async () => {
        const my = ++seq; if (!el('ot_day').value || !el('ot_from').value || !el('ot_to').value || (people && !subj())) { pv.innerHTML = ''; return; }
        try {
          const r = await call('POST', '/api/hr/requests/preview', { kind: 'ot', ...body() }); if (my !== seq) return;
          pv.innerHTML = `<div><b>${fmtN(r.hours)} giờ</b> · ${esc(r.type_label)}${el('ot_day_type').value === '' ? ' <small>(tự nhận)</small>' : ''}${r.after_the_fact ? ' · <span class="hq-flag">xin duyệt bổ sung</span>' : ''}</div><small>Cộng dồn tháng này: ${fmtN(r.month)} giờ · năm nay: ${fmtN(r.year)} giờ (tính cả đơn đang chờ duyệt)</small>${r.warns.map(w => `<div class="${r.block ? 'bad' : 'hq-warnline'}">${esc(w)}</div>`).join('')}`;
        } catch (e) { if (my === seq) pv.innerHTML = `<span class="bad">${esc(e.message)}</span>`; }
      };
      f.addEventListener('input', sync); sync();
      let closing = false; const shut = () => { if (closing) return; closing = true; if (d.open) d.close(); };
      d.addEventListener('close', () => d.remove()); d.addEventListener('click', ev => { if (ev.target === d || ev.target.closest('[data-x]')) shut(); });
      f.addEventListener('submit', async ev => {
        ev.preventDefault(); warn(''); const ok = d.querySelector('[data-ok]'); ok.disabled = true;
        try { const r = await call('POST', '/api/hr/requests', { kind: 'ot', ...body() }); shut(); Utils.toast && Utils.toast('Đã gửi đơn làm thêm giờ — chờ lãnh đạo duyệt'); onSaved && onSaved(r); }
        catch (e) { warn(e.message); ok.disabled = false; }
      });
      d.showModal(); el('ot_from').focus();
    },

    /** Hộp "Xin nghỉ phép" (người dùng tự xin; Nhân sự nhập hộ khi truyền forUser = { id, name }) */
    async leaveForm({ forUser = null, people = null, onSaved = null } = {}) {
      const meta = await call('GET', '/api/hr/requests/meta'), d = document.createElement('dialog'); d.className = 'hq-dlg hq-form';
      const today = new Date(), p2 = n => String(n).padStart(2, '0'), iso = `${today.getFullYear()}-${p2(today.getMonth() + 1)}-${p2(today.getDate())}`;
      d.innerHTML = `<form><div class="hq-dh"><h3>${forUser ? 'Nhập hộ đơn nghỉ phép' : 'Xin nghỉ phép'}</h3><button type="button" class="hq-x" aria-label="Đóng" data-x><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
        <div class="hq-db">
          ${forUser ? `<p class="hq-line"><i class="fa-solid fa-user" aria-hidden="true"></i> Cho <b>${esc(forUser.name)}</b> (vẫn phải qua duyệt)</p>` : ''}
          ${people ? `<label class="hq-l">Nhập hộ cho<select name="subject" class="hq-in" required><option value="">— Chọn người —</option>${people.map(x => `<option value="${x.id}">${esc(x.name)}${x.up ? ' — ' + esc(x.up) : ''}</option>`).join('')}</select></label>` : ''}
          <label class="hq-l">Loại nghỉ<select name="leave_type" class="hq-in">${meta.leaveTypes.map(t => `<option value="${t.key}">${esc(t.label)}</option>`).join('')}</select></label>
          <div class="hq-row"><label class="hq-l">Từ ngày<input type="date" name="from_day" class="hq-in" value="${iso}" required></label><label class="hq-l">Đến ngày<input type="date" name="to_day" class="hq-in" value="${iso}" required></label></div>
          <div class="hq-row hq-parts"><label class="hq-l" data-pf>Buổi (ngày đầu)<select name="part_from" class="hq-in"><option value="full">Cả ngày</option><option value="am">Chỉ buổi sáng</option><option value="pm">Chỉ buổi chiều</option></select></label>
            <label class="hq-l" data-pt hidden>Buổi (ngày cuối)<select name="part_to" class="hq-in"><option value="full">Cả ngày</option><option value="am">Chỉ buổi sáng</option></select></label></div>
          <label class="hq-l">Lý do<textarea name="reason" class="hq-in" rows="2" maxlength="500" placeholder="Ví dụ: việc gia đình, khám bệnh… (nghỉ ốm / việc riêng: chỉ người duyệt và Nhân sự xem được)"></textarea></label>
          <label class="hq-l">Người nhận bàn giao việc <small>(không bắt buộc)</small><select name="handover_id" class="hq-in"><option value="">— Không —</option></select></label>
          <div class="hq-pv" aria-live="polite"></div><div class="hq-err" role="alert" hidden></div>
        </div>
        <div class="hq-df"><button type="button" class="hq-btn ghost" data-x>Hủy</button><button type="submit" class="hq-btn" data-ok><i class="fa-solid fa-paper-plane" aria-hidden="true"></i> Gửi duyệt</button></div></form>`;
      document.body.appendChild(d);
      const f = d.querySelector('form'), el = n => f.elements[n], pv = d.querySelector('.hq-pv'), err = d.querySelector('.hq-err'), warn = m => { err.textContent = m; err.hidden = !m; };
      call('GET', '/api/chat/people').then(r => { const sel = el('handover_id'); (Array.isArray(r) ? r : []).filter(x => x.active && x.id !== (forUser ? forUser.id : (window.__user || {}).id)).forEach(x => sel.insertAdjacentHTML('beforeend', `<option value="${x.id}">${esc(x.fullName)}${x.dept ? ' — ' + esc(x.dept) : ''}</option>`)); }).catch(() => {});
      const subj = () => forUser ? forUser.id : people ? +el('subject').value || 0 : 0;
      const body = () => ({ leave_type: el('leave_type').value, from_day: el('from_day').value, to_day: el('to_day').value || el('from_day').value, part_from: el('part_from').value, part_to: el('part_to').value, reason: el('reason').value, handover_id: el('handover_id').value ? +el('handover_id').value : null, ...(subj() ? { subject_user_id: subj(), user_id: subj() } : {}) });
      let seq = 0;
      const sync = async () => {
        const multi = el('from_day').value && el('to_day').value && el('to_day').value > el('from_day').value;
        d.querySelector('[data-pt]').hidden = !multi; el('part_from').querySelector('[value=am]').hidden = !!multi; if (multi && el('part_from').value === 'am') el('part_from').value = 'full';
        d.querySelector('[data-pf] ').firstChild.textContent = multi ? 'Buổi (ngày đầu)' : 'Buổi'; if (!multi) el('part_to').value = 'full';
        const my = ++seq; if (!el('from_day').value || !el('to_day').value || (people && !subj())) { pv.innerHTML = ''; return; }
        if (el('to_day').value < el('from_day').value) { pv.innerHTML = '<span class="bad">Ngày kết thúc trước ngày bắt đầu.</span>'; return; }
        try {
          const r = await call('POST', '/api/hr/requests/preview', body()); if (my !== seq) return; warn('');
          const offs = r.offs.length ? `<small>Không tính: ${r.offs.map(o => `${fmtD(o.day).slice(0, 5)} (${o.why})`).join(', ')}</small>` : '';
          const q = r.available != null ? `<div>Quỹ phép còn <b>${fmtN(r.available - r.pending)}</b> ngày${r.pending ? ` <small>(đã trừ ${fmtN(r.pending)} ngày đang chờ duyệt)</small>` : ''}${r.short > 0 ? ` — <span class="bad">thiếu ${fmtN(r.short)} ngày, hãy tách phần thiếu thành "Nghỉ không lương"</span>` : ''}</div>` : '';
          pv.innerHTML = r.days ? `<div><b>${fmtN(r.days)} ngày</b> nghỉ thực tế${r.after_the_fact ? ' · <span class="hq-flag">xin duyệt bổ sung</span>' : ''}</div>${offs}${q}` : '<span class="bad">Khoảng ngày này toàn là ngày nghỉ tuần / ngày lễ — không cần xin nghỉ.</span>';
        } catch (e) { if (my === seq) pv.innerHTML = `<span class="bad">${esc(e.message)}</span>`; }
      };
      f.addEventListener('input', sync); sync();
      let closing = false; const shut = () => { if (closing) return; closing = true; if (d.open) d.close(); };
      d.addEventListener('close', () => d.remove()); d.addEventListener('click', ev => { if (ev.target === d || ev.target.closest('[data-x]')) shut(); });
      f.addEventListener('submit', async ev => {
        ev.preventDefault(); warn(''); const ok = d.querySelector('[data-ok]'); ok.disabled = true;
        try { const r = await call('POST', '/api/hr/requests', { kind: 'leave', ...body() }); shut(); Utils.toast && Utils.toast('Đã gửi đơn — chờ lãnh đạo duyệt'); onSaved && onSaved(r); }
        catch (e) { warn(e.message); ok.disabled = false; }
      });
      d.showModal(); el('from_day').focus();
    }
  };
  const ACT = { create: 'tạo đơn', create_proxy: 'nhập hộ đơn', approve: 'duyệt', reject: 'từ chối', cancel: 'huỷ đơn', cancel_request: 'xin huỷ đơn đã duyệt', cancel_approve: 'đồng ý huỷ', cancel_reject: 'không đồng ý huỷ', revoke: 'thu hồi', edit: 'sửa nơi đến / mục đích', remind: 'nhắc duyệt', edit_schedule: 'sửa ngày / danh sách đoàn', no_approver: 'chưa có người duyệt' };
  window.HrReq = HrReq;
})();
