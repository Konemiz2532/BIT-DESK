// js/profile.js — trang "Thông tin tài khoản" (profile.html): hồ sơ, ảnh đại diện, xin quyền xem lĩnh vực. admin_key, mật khẩu, 2 lớp, phiên đăng nhập: trang Cài đặt (settings.js, Lần 83)
/** Thu nhỏ ảnh ở trình duyệt (cắt vuông giữa, 256px, JPEG) → data URL nhỏ gọn để lưu */
function shrinkImage(file, size = 256) {
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(img.width, img.height), c = document.createElement('canvas'); c.width = c.height = size;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);
      g.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url);
      let q = .88, out = c.toDataURL('image/jpeg', q);
      while (out.length > 85000 && q > .4) out = c.toDataURL('image/jpeg', q -= .12);
      ok(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error('Không đọc được file ảnh')); };
    img.src = url;
  });
}

/** Cắt giữa theo tỉ lệ 1200×420, thu nhỏ, nén JPEG ≤ ~190KB → data URL (ảnh bìa trang hồ sơ, Lần 111) */
function shrinkCover(file, w = 1200, h = 420) {
  return new Promise((ok, no) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.max(w / img.width, h / img.height), sw = w / k, sh = h / k, c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'); g.fillStyle = '#0f172a'; g.fillRect(0, 0, w, h);
      g.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, w, h);
      URL.revokeObjectURL(url);
      let q = .82, out = c.toDataURL('image/jpeg', q);
      while (out.length > 190000 && q > .35) out = c.toDataURL('image/jpeg', q -= .08);
      ok(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error('Không đọc được file ảnh')); };
    img.src = url;
  });
}

window.PageInit = api => {
  const $ = id => document.getElementById(id), e = Utils.esc, form = $('profileForm');
  let me = null, positions = [];

  const render = u => {
    me = u; Account.set(u);
    $('pAvatar').replaceChildren(Account.avatar(u, 132)); // cỡ thật do CSS (.pf-avwrap) quyết định, theo máy tính / điện thoại
    $('pName').textContent = u.fullName;
    $('pSub').textContent = ROLE_NAMES[u.role] || u.role;
    // thông tin ngắn dưới tên (kiểu hồ sơ mạng xã hội): chức vụ, đơn vị, email, số điện thoại — dòng nào trống thì bỏ
    $('pInfo').innerHTML = [['briefcase', u.position], ['building', u.departmentName || u.department], ['envelope', u.email], ['phone', u.phone]]
      .filter(x => x[1]).map(([ic, v]) => `<li><i class="fa-solid fa-${ic}"></i><span>${e(v)}</span></li>`).join('');
    $('avatarDel').hidden = !u.avatar;
    $('pCover').style.backgroundImage = `url("${u.hasCover ? '/api/auth/cover?v=' + (u.coverV || 0) : 'asset/cover-default.svg'}")`; // chưa đặt → ảnh bìa mặc định (Lần 181: BIT trên nền mạch điện tử, SVG)
    $('coverDel').hidden = !u.hasCover;
    $('fUser').value = u.username;
    for (const k of ['fullName', 'email', 'phone', 'department']) form.elements[k].value = u[k] || '';
    form.elements.position.innerHTML = u.role === 'root' ? `<option>${e(u.position)}</option>` : Utils.positionOptions(u.position, positions); // danh sách chức vụ do quản trị viên quản lý; root: cố định
    form.elements.position.disabled = !isAdminRole(u.role) || u.role === 'root'; form.elements.position.title = isAdminRole(u.role) ? '' : 'Chỉ quản trị viên đổi được chức vụ';
    form.elements.fullName.readOnly = !isAdminRole(u.role); // họ tên gắn với danh sách nhiệm vụ: chỉ quản trị viên đổi
    $('fDept').value = u.departmentName || 'Chưa thuộc phòng';
    $('pMeta').innerHTML = [['Thuộc', '<span id="pPath" class="muted-s">…</span>'], ['Quyền', e(ROLE_NAMES[u.role] || u.role)],
      ['Lĩnh vực', (u.duties || []).length ? u.duties.map(d => `<span class="badge duty" title="${e(d.code)}">${e(d.name)}</span>`).join(' ') : 'Chưa được phân'],
      // Lãnh đạo: các lĩnh vực tự xem được gom thành một dòng (tên đơn vị + số lĩnh vực), bấm để xổ danh sách. Quyền xem tạm thời: liệt kê kèm hạn
      ...(() => {
        const vd = u.viewDuties || [], lead = vd.filter(d => d.via === 'lead'), grant = vd.filter(d => d.via !== 'lead'), out = [];
        const chip = d => `<span class="badge s-info" title="${e(d.code)}${d.until ? ' · đến ' + e(Fmt.time(d.until)) : ''}">${e(d.name)}</span>`;
        if (lead.length) out.push(['Được xem', `<details class="vd-drop"><summary title="${e(u.role === 'unit_lead' ? CONFIG.ORG_NAME : u.departmentName)}"><b>${e(u.role === 'unit_lead' ? 'Toàn Sở' : u.departmentShort || u.departmentName || 'Phòng của bạn')}</b>
          <span class="vd-n" title="${lead.length} lĩnh vực">(${lead.length})</span><i class="fa-solid fa-chevron-down"></i></summary><div class="vd-list">${lead.map(chip).join(' ')}</div></details>`]);
        if (grant.length) out.push([lead.length ? 'Xem tạm thời' : 'Được xem', grant.map(chip).join(' ')]);
        return out;
      })(),
      ['Tạo lúc', e(Fmt.time(u.createdAt))], ['Đăng nhập gần nhất', e(Fmt.time(u.lastLoginAt))]]
      .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    // Lần 137: đường từ gốc tới nút của mình trong cây tổ chức (UBND tỉnh › Sở › Phòng…)
    api.req('GET', '/api/org/tree').then(nodes => {
      const by = new Map(nodes.map(n => [n.id, n]));
      let n = u.departmentId ? by.get(u.departmentId) : nodes.find(x => x.level === (u.role === 'root' ? 1 : 2));
      const path = []; for (let g = 0; n && g < 8; n = by.get(n.parent_id), g++) path.unshift(n.short_name || n.name);
      const el = $('pPath'); if (el) { el.textContent = path.join(' › ') || '—'; el.classList.remove('muted-s'); }
    }).catch(() => { const el = $('pPath'); if (el) el.textContent = '—'; });
    // ô "Được xem" của lãnh đạo: thu nhỏ chữ tới khi vừa một dòng
    const sm = $('pMeta').querySelector('.vd-drop summary');
    if (sm) for (let fs = 12; sm.scrollWidth > sm.clientWidth && fs > 8.5; fs -= .5) sm.style.fontSize = fs - .5 + 'px';
  };

  // ===== Xin quyền xem tạm thời lĩnh vực mình không phụ trách (chỉ xem). Người duyệt nhận yêu cầu trong trang Tin nhắn =====
  const loadReq = async () => {
    const r = await api.req('GET', '/api/duty-requests'), body = $('reqBody');
    $('reqPanel').hidden = !r.options.length && !r.mine.length;
    const busy = new Map(r.mine.filter(x => x.state === 'pending' || x.state === 'active').map(x => [x.dutyCode, x.state]));
    const form = r.options.length ? `<form id="reqForm" class="req-form">
      <fieldset class="duty-pick"><legend>Lĩnh vực muốn xem</legend>${r.options.map(o => `<label class="chk"${busy.has(o.code) ? ' title="Đã có yêu cầu đang chờ duyệt hoặc đang được xem"' : ''}>
        <input type="checkbox" name="duty" value="${o.id}"${busy.has(o.code) ? ' disabled' : ''}> <b>${e(o.code)}</b> ${e(o.name)}
        <span class="muted-s">· ${e(o.dept || 'Sở')}${busy.has(o.code) ? ' · ' + (busy.get(o.code) === 'pending' ? 'chờ duyệt' : 'đang được xem') : ''}</span></label>`).join('')}</fieldset>
      <div class="form-grid req-grid"><label>Thời hạn<select name="hours">${r.hours.map(h => `<option value="${h}">${DutyReq.hours(h)}</option>`).join('')}</select></label>
        <label class="wide">Lý do *<textarea name="reason" rows="2" maxlength="500" required placeholder="Cần xem để làm gì"></textarea></label></div>
      <div class="form-actions">${r.approvers.length ? `<span class="muted-s req-to">Gửi tới: ${r.approvers.map(e).join(', ')}</span>` : ''}
        <button class="btn"><i class="fa-solid fa-paper-plane"></i> Xin cấp quyền tạm thời</button></div></form>` : '';
    const list = r.mine.length ? `<h4 class="req-h">Yêu cầu của bạn</h4><div class="table-wrap"><table class="req-table"><thead><tr><th>Lĩnh vực</th><th>Thời hạn</th><th>Trạng thái</th><th>Gửi lúc</th><th></th></tr></thead><tbody>
      ${r.mine.map(x => `<tr data-id="${x.id}"><td><b>${e(x.dutyCode)}</b> ${e(x.dutyName)}</td><td>${DutyReq.hours(x.hours)}${x.state === 'active' ? `<div class="muted-s">đến ${Fmt.time(x.expiresAt)}</div>` : ''}</td>
        <td>${DutyReq.badge(x.state)}${x.state === 'rejected' && x.note ? `<div class="muted-s">${e(x.note)}</div>` : ''}</td><td>${Fmt.time(x.createdAt)}</td>
        <td class="actions">${x.state === 'pending' ? '<button type="button" class="btn ghost small" data-cancel="pending">Hủy</button>' : x.state === 'active' ? '<button type="button" class="btn ghost small" data-cancel="active">Thôi xem</button>' : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '';
    body.innerHTML = form + list;
    const f = $('reqForm');
    if (f) f.onsubmit = async ev => {
      ev.preventDefault();
      const ids = [...f.querySelectorAll('[name=duty]:checked')].map(i => +i.value);
      if (!ids.length) return Utils.showError('Hãy chọn ít nhất một lĩnh vực muốn xem');
      const b = f.querySelector('.btn'); b.disabled = true;
      try {
        const x = await api.req('POST', '/api/duty-requests', { duty_ids: ids, hours: +f.hours.value, reason: f.reason.value });
        Utils.showError(''); Utils.toast(`Đã gửi yêu cầu tới ${x.approvers.join(', ')}`); await loadReq();
      } catch (err) { Utils.showError(err.message); b.disabled = false; }
    };
  };
  $('reqBody').addEventListener('click', async ev => {
    const b = ev.target.closest('[data-cancel]'); if (!b) return;
    const active = b.dataset.cancel === 'active';
    if (!await Dlg.confirm(active ? 'Thôi xem lĩnh vực này ngay bây giờ?' : 'Hủy yêu cầu này?')) return;
    try { await api.req('POST', `/api/duty-requests/${b.closest('tr').dataset.id}/cancel`); await loadReq(); if (active) api.me().then(render); } catch (err) { Utils.showError(err.message); }
  });
  // Có thông báo MỚI (được duyệt / từ chối) → cập nhật trạng thái. Lần đếm đầu tiên khi mở trang không tính (đã tải ở dưới)
  let seen = null;
  window.addEventListener('inbox', ev => { const n = ev.detail.notice + ev.detail.approval; if (seen !== null && n > seen) loadReq().catch(() => {}); seen = n; });

  // auth/me: dùng chung lần gọi của account.js
  Promise.all([Account.ready || api.me(), api.req('GET', '/api/positions').catch(() => [])]).then(([u, list]) => { positions = list; render(u); }).catch(err => Utils.showError(err.message));
  loadReq().catch(err => Utils.showError(err.message));

  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const d = Object.fromEntries(new FormData(form));
    if (!d.fullName.trim()) return Utils.showError('Họ và tên không được để trống');
    const b = $('profileSave'); b.disabled = true;
    try { const r = await api.req('PATCH', '/api/auth/profile', d); render({ ...me, ...r.user }); Utils.showError(''); Utils.toast('Đã lưu thông tin tài khoản'); }
    catch (err) { Utils.showError(err.message); }
    b.disabled = false;
  });

  $('avatarFile').addEventListener('change', async ev => {
    const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return Utils.showError('Chỉ nhận ảnh PNG, JPEG hoặc WEBP');
    if (f.size > 15e6) return Utils.showError('Ảnh quá lớn (tối đa 15MB)');
    try { const r = await api.req('PUT', '/api/auth/avatar', { avatar: await shrinkImage(f) }); render({ ...me, avatar: r.avatar }); Utils.showError(''); Utils.toast('Đã cập nhật ảnh đại diện'); }
    catch (err) { Utils.showError('Không cập nhật được ảnh: ' + err.message); }
  });
  $('coverFile').addEventListener('change', async ev => {
    const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) return Utils.showError('Chỉ nhận ảnh PNG, JPEG hoặc WEBP');
    if (f.size > 25e6) return Utils.showError('Ảnh quá lớn (tối đa 25MB)');
    try { const r = await api.req('PUT', '/api/auth/cover', { cover: await shrinkCover(f) }); render({ ...me, hasCover: r.hasCover, coverV: r.coverV }); Utils.showError(''); Utils.toast('Đã cập nhật ảnh bìa'); }
    catch (err) { Utils.showError('Không cập nhật được ảnh bìa: ' + err.message); }
  });
  document.querySelector('.pf-covbtn').addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); $('coverFile').click(); } });
  $('coverDel').addEventListener('click', async () => {
    if (!await Dlg.confirm('Về ảnh bìa mặc định?')) return;
    try { const r = await api.req('DELETE', '/api/auth/cover'); render({ ...me, hasCover: false, coverV: r.coverV }); Utils.toast('Đã về ảnh bìa mặc định'); } catch (err) { Utils.showError(err.message); }
  });
  $('pfEdit').addEventListener('click', () => { // cuộn tới khung thông tin cá nhân, đưa con trỏ vào ô đầu tiên sửa được
    $('pfFormPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    const first = [...form.elements].find(x => x.name && !x.disabled && !x.readOnly && x.tagName !== 'BUTTON'); if (first) setTimeout(() => first.focus({ preventScroll: true }), 350);
  });
  document.querySelector('.p-actions label').addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); $('avatarFile').click(); } });
  $('avatarDel').addEventListener('click', async () => {
    if (!await Dlg.confirm('Xóa ảnh đại diện?')) return;
    try { await api.req('DELETE', '/api/auth/avatar'); render({ ...me, avatar: '' }); } catch (err) { Utils.showError(err.message); }
  });

};
