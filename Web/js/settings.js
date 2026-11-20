// js/settings.js — trang Cài đặt (settings.html, Lần 83), bố cục kiểu HanoiWork: "Cài đặt bảo mật" (xác thực 2 lớp — twofa-ui.js, admin_key, đổi mật khẩu,
// phiên đăng nhập; trước ở trang Thông tin tài khoản) và "Cài đặt thông báo" (thông báo đẩy trên thiết bị — PushClient trong account.js, chọn nhóm thông báo, âm thanh).
// Mục đang xem theo địa chỉ #: #security, #security/2fa, #security/key, #security/sessions, #notify. Điện thoại: không có # = danh sách mục.
window.PageInit = api => {
  const $ = id => document.getElementById(id), e = Utils.esc, mobile = matchMedia('(max-width: 860px)');
  let me = null;
  // Lần 342: trang Cài đặt nhúng trong khung QLTS / QLHTTT / QLCT (js/settings-embed.js đặt window.SET_BASE = 'account'): các mục nằm sau tiền tố, ví dụ #account/security
  const BASE = window.SET_BASE || '', hashV = () => { const h = location.hash.slice(1); if (!BASE) return h; if (h === BASE) return ''; return h.startsWith(BASE + '/') ? h.slice(BASE.length + 1) : ''; };

  // ===== Chuyển mục =====
  const show = () => {
    let v = hashV();
    if (!document.querySelector(`[data-view="${CSS.escape(v)}"]`) || (v === 'security/2fa' && $('tfaPanel').hidden)) v = '';
    const home = !v; if (home && !mobile.matches) v = 'security';   // máy tính: mặc định mở Cài đặt bảo mật
    document.body.classList.toggle('set-home', home && mobile.matches);
    document.querySelectorAll('[data-view]').forEach(s => { s.hidden = s.dataset.view !== v; });
    const nav = v.split('/')[0];
    document.querySelectorAll('.set-nav-item').forEach(a => a.classList.toggle('on', a.dataset.nav === nav));
    if (v === 'security/sessions') loadSessions().catch(err => Utils.showError(err.message));
    if (v === 'notify') loadPush();
    if (v === 'personal') loadFin();
  };
  window.addEventListener('hashchange', show);
  mobile.addEventListener('change', show);
  // TwofaUI hiện hàng "Xác thực 2 lớp" khi biết là quản trị viên → mở thẳng #security/2fa được
  window.addEventListener('account-ready', () => setTimeout(show), { once: true });

  // ===== Bảo mật: admin_key (mật khẩu thiết bị), đổi mật khẩu, phiên đăng nhập =====
  const render = u => {
    me = u;
    $('pwInfo').textContent = u.passwordChangedAt ? 'Đổi lần gần nhất: ' + Fmt.time(u.passwordChangedAt) : 'Chưa đổi mật khẩu kể từ khi được cấp';
    renderKey();
  };
  const renderKey = () => {
    const box = $('keyBox'), u = me, on = KeyGate.unlocked(), sum = $('keySum');
    if (Account.limited(u)) { // quản trị viên phiên OTP: không có admin_key, mật khẩu thiết bị ẩn
      sum.textContent = 'Phiên OTP: mật khẩu thiết bị bị ẩn';
      box.innerHTML = '<div class="grow"><b>Mật khẩu thiết bị</b><div class="muted-s"><i class="fa-solid fa-lock"></i> Phiên đăng nhập bằng mã OTP: mật khẩu thiết bị bị ẩn. Đăng nhập bằng token trên máy tính để xem.</div></div>';
      return;
    }
    if (KeyGate.byDuty()) { // root / phụ trách CTS: không cần key
      sum.textContent = 'Không cần admin_key';
      box.innerHTML = `<div class="grow"><b>admin_key</b><div class="muted-s"><i class="fa-solid fa-circle-check" style="color:#15803d"></i> ${u.role === 'root' ? 'Quản trị hệ thống' : 'Bạn phụ trách lĩnh vực Chứng thư số'}: trang Chứng thư số luôn hiện mật khẩu thiết bị, không cần admin_key.</div></div>`;
      return;
    }
    if (isAdminRole(u.role)) { // quản trị viên phòng mà phòng không có lĩnh vực Chứng thư số: không dùng admin_key
      sum.textContent = 'Quản trị viên không dùng admin_key';
      box.innerHTML = '<div class="grow"><b>admin_key</b><div class="muted-s">Quản trị viên không dùng admin_key. Chứng thư số không thuộc phòng / đơn vị bạn quản trị.</div></div>';
      return;
    }
    sum.textContent = on ? 'Phiên này đang mở khóa' : u.hasKey ? 'Đã được cấp, chưa dùng' : 'Chưa được cấp';
    const badge = u.hasKey ? '<span class="badge s-ok">Đã được cấp</span>' : u.keyUsedAt ? '<span class="badge s-warn">Đã dùng</span>' : '<span class="badge s-warn">Chưa được cấp</span>';
    const info = u.hasKey ? `Cấp lúc ${e(Fmt.time(u.keyAt))} • dùng được một lần`
      : (u.keyUsedAt ? `Đã dùng lúc ${e(Fmt.time(u.keyUsedAt))}. ` : '') + 'Cần xem mật khẩu thiết bị thì liên hệ quản trị viên để được cấp key.';
    box.innerHTML = `<div class="grow"><b>admin_key</b> ${badge}<div class="muted-s">${info}</div>
      ${u.hasKey || on ? `<div class="muted-s">${on ? `Phiên này đang mở khóa, còn <b id="keyRemain">${KeyGate.remainText()}</b>` : 'Phiên này đang khóa (mật khẩu thiết bị hiện ******)'}</div>` : ''}</div>
      ${on ? '<button type="button" class="btn ghost small" id="keyLock"><i class="fa-solid fa-lock"></i> Khóa lại</button>'
        : u.hasKey ? '<button type="button" class="btn small" id="keyUnlock"><i class="fa-solid fa-lock-open"></i> Mở khóa</button>' : ''}`;
    if ($('keyLock')) $('keyLock').onclick = () => KeyGate.lock().catch(err => Utils.showError(err.message));
    if ($('keyUnlock')) $('keyUnlock').onclick = () => KeyGate.prompt();
  };
  setInterval(() => { const r = $('keyRemain'); if (r) r.textContent = KeyGate.remainText(); }, 1000);
  window.addEventListener('key-change', () => { if (me) api.me().then(render).catch(() => renderKey()); }); // key admin vừa dùng → hết hiệu lực, lấy lại trạng thái

  const loadSessions = async () => {
    const list = await api.req('GET', '/api/auth/sessions');
    $('sessSum').textContent = `${list.length} phiên đang đăng nhập`;
    $('sessTable').querySelector('tbody').innerHTML = list.map(s => `<tr data-id="${s.id}">
      <td>${e(Fmt.ua(s.user_agent))}${s.current ? ' <span class="badge s-ok">Phiên này</span>' : ''}${s.remember ? ' <span class="badge s-info">Ghi nhớ</span>' : ''}${s.tier === 'token' || s.tier === 'otp' ? ' ' + Account.tierBadge(s.tier).outerHTML : ''}</td>
      <td>${e(s.ip)}</td><td>${Fmt.time(s.created_at)}</td><td>${Fmt.time(s.last_seen)}</td>
      <td class="actions">${s.current ? '' : '<button type="button" class="btn ghost small" data-out title="Đăng xuất phiên này"><i class="fa-solid fa-right-from-bracket"></i><span class="btn-txt"> Đăng xuất</span></button>'}</td></tr>`).join('')
      || '<tr><td colspan="5" class="empty">Không có phiên nào</td></tr>';
    $('logoutOthers').hidden = list.length < 2;
  };
  $('sessTable').addEventListener('click', async ev => {
    const b = ev.target.closest('[data-out]'); if (!b) return;
    try { await api.req('DELETE', '/api/auth/sessions/' + b.closest('tr').dataset.id); await loadSessions(); } catch (err) { Utils.showError(err.message); }
  });
  $('logoutOthers').addEventListener('click', async () => {
    if (!await Dlg.confirm('Đăng xuất tài khoản này khỏi mọi thiết bị khác?')) return;
    try { await api.req('DELETE', '/api/auth/sessions/others'); await loadSessions(); Utils.toast('Đã đăng xuất các thiết bị khác'); } catch (err) { Utils.showError(err.message); }
  });

  // ===== Thông báo đẩy =====
  const CATS = [
    ['msg', 'fa-comment', 'Tin nhắn', 'Khi có người nhắn cho bạn hoặc nhắn trong nhóm bạn tham gia. Màn hình khóa chỉ hiện người gửi, không hiện nội dung. Ví dụ: Nguyễn Văn A đã gửi tin nhắn cho bạn.'],
    ['task', 'fa-clipboard-list', 'Nhiệm vụ', 'Được giao nhiệm vụ, nhiệm vụ của bạn được sửa / chuyển người, nhắc nhiệm vụ sắp tới hạn, quá hạn.'],
    ['proposal', 'fa-file-pen', 'Phiếu đề nghị', 'Phiếu đề nghị gửi tới bạn, phiếu của bạn được duyệt / trả lại.'],
    ['meeting', 'fa-calendar-days', 'Lịch họp', 'Được mời họp / chủ trì, lịch họp đổi giờ hoặc địa điểm, nhắc lịch họp.'],
    ['approval', 'fa-clipboard-check', 'Yêu cầu cần phê duyệt', 'Yêu cầu xin quyền xem lĩnh vực gửi tới bạn duyệt.'],
    ['todo', 'fa-bell-concierge', 'Nhắc việc', 'Đến giờ việc cần làm bạn tự đặt ở mục Nhắc việc.'],
    ['todoTitle', 'fa-eye', 'Hiện tiêu đề việc trong thông báo đẩy', 'Mặc định tắt: màn hình khóa chỉ báo "Bạn có một nhắc việc". Chỉ bật nếu thiết bị của riêng bạn.'],
    ['system', 'fa-bell', 'Thông báo hệ thống', 'Các thông báo khác. Ví dụ: kết quả xin quyền xem lĩnh vực, cảnh báo tài khoản, token sắp hết hạn.'],
    ['sound', 'fa-volume-high', 'Phát âm thanh cho thông báo', '']];
  let prefs = null, busy = false;
  const sw = (k, on) => `<label class="switch"><input type="checkbox" data-pref="${k}"${on ? ' checked' : ''}><span></span></label>`;
  const renderPrefs = () => {
    $('pushPrefs').innerHTML = CATS.map(([k, ic, t, d]) => `<div class="set-row"><i class="fa-solid ${ic} set-ic"></i><span class="set-txt"><b>${t}</b>${d ? `<small>${d}</small>` : ''}</span>${sw(k, prefs[k] !== false)}</div>`).join('');
  };
  const devState = async () => {
    const box = $('pushDev'), info = $('pushInfo');
    box.disabled = true;
    if (!PushClient.supported()) {
      box.checked = false;
      info.innerHTML = PushClient.iosBrowser() ? 'iPhone / iPad: bấm <b>Chia sẻ → Thêm vào MH chính</b>, rồi mở app từ biểu tượng đó để bật thông báo (iOS 16.4 trở lên).'
        : 'Trình duyệt này không hỗ trợ thông báo đẩy.';
      return;
    }
    const s = await PushClient.current().catch(() => null);
    box.checked = !!s && Notification.permission === 'granted';
    if (Notification.permission === 'denied') { info.textContent = 'Trình duyệt đang chặn thông báo của trang này. Hãy cho phép trong cài đặt trình duyệt / điện thoại, rồi tải lại trang.'; return; }
    info.textContent = box.checked ? 'Đang bật: thiết bị này nhận thông báo kể cả khi đã đóng app.' : 'Đang tắt. Bật để nhận thông báo kể cả khi đã đóng app.';
    box.disabled = false;
  };
  // Giờ yên lặng của Nhắc việc (Lần 273): nhắc rơi trong khoảng này được dời tới hết khoảng, không bỏ
  const renderQuiet = q => {
    const t = (k, v, lb) => `<label class="set-time"><span>${lb}</span><input type="time" data-q="${k}" value="${Utils.esc(v)}"${q.quiet_on ? '' : ' disabled'}></label>`;
    $('todoQuiet').innerHTML = `<div class="set-row"><i class="fa-solid fa-moon set-ic"></i><span class="set-txt"><b>Giờ yên lặng</b><small>Nhắc việc đến trong khoảng này sẽ được báo ngay khi hết giờ yên lặng.</small></span>
      <label class="switch"><input type="checkbox" data-q="quiet_on"${q.quiet_on ? ' checked' : ''}><span></span></label></div>
      <div class="set-row set-quiet"><span class="set-txt">${t('quiet_from', q.quiet_from, 'Từ')}${t('quiet_to', q.quiet_to, 'Đến')}</span></div>`;
  };
  const loadQuiet = async () => {
    try { renderQuiet(await api.req('GET', '/api/todos/prefs')); $('todoQuietHead').hidden = false; }
    catch { $('todoQuiet').innerHTML = ''; $('todoQuietHead').hidden = true; }   // tổ chức tắt Nhắc việc / không có quyền: ẩn mục
  };
  $('todoQuiet').addEventListener('change', async ev => {
    const b = ev.target.closest('[data-q]'); if (!b) return; const k = b.dataset.q, v = b.type === 'checkbox' ? b.checked : b.value;
    try { renderQuiet(await api.req('PUT', '/api/todos/prefs', { [k]: v })); } catch (err) { Utils.showError(err.message); loadQuiet(); }
  });
  const loadPush = async () => {
    loadQuiet();
    if (prefs) return devState();
    try { prefs = (await api.req('GET', '/api/push/state')).prefs; renderPrefs(); } catch (err) { Utils.showError(err.message); }
    devState();
  };
  $('pushDev').addEventListener('change', async ev => {
    if (busy) return; busy = true; const on = ev.target.checked; ev.target.disabled = true;
    try { if (on) { await PushClient.enable(api); Utils.toast('Đã bật thông báo trên thiết bị này'); } else { await PushClient.disable(api); Utils.toast('Đã tắt thông báo trên thiết bị này'); } }
    catch (err) { Utils.showError(err.message); }
    busy = false; devState();
  });
  $('pushPrefs').addEventListener('change', async ev => {
    const b = ev.target.closest('[data-pref]'); if (!b) return;
    try { prefs = (await api.req('PUT', '/api/push/prefs', { [b.dataset.pref]: b.checked })).prefs; }
    catch (err) { b.checked = !b.checked; Utils.showError(err.message); }
  });
  $('pushTest').addEventListener('click', async ev => {
    const b = ev.currentTarget; b.disabled = true;
    try {
      const r = await api.req('POST', '/api/push/test');
      Utils.toast(!r.sent ? 'Chưa có thiết bị nào bật thông báo' : r.ok === r.sent ? `Đã gửi tới ${r.sent} thiết bị` : `Gửi được ${r.ok}/${r.sent} thiết bị`);
    } catch (err) { Utils.showError(err.message); }
    b.disabled = false;
  });

  // ===== Cá nhân hóa (Lần 92): Quản lý chi tiêu — người dùng bật (cảnh báo + xác nhận) → root duyệt. Dữ liệu chỉ chủ tài khoản xem được, kể cả root =====
  const FIN_ST = { none: ['Chưa bật', ''], pending: ['Đang chờ duyệt', 'wait'], active: ['Đang dùng', 'on'], rejected: ['Bị từ chối', 'no'], off: ['Đã tắt', ''], revoked: ['Bị thu hồi', 'no'] };
  const finPill = s => `<span class="fin-pill ${FIN_ST[s][1]}">${FIN_ST[s][0]}</span>`;
  const hm = t => new Date(t).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  /** Bảng cảnh báo trước khi bật: nêu rõ chức năng gồm gì, lưu những dữ liệu nào */
  const finWarn = () => new Promise(resolve => {
    const d = document.createElement('dialog'); d.className = 'ui-dlg warn fin-warn';
    d.innerHTML = `<form method="dialog"><div class="ui-dlg-body"><span class="ui-dlg-ic"><i class="fa-solid fa-triangle-exclamation"></i></span><div class="ui-dlg-main">
      <h3>Bật chức năng cá nhân hóa – Quản lý chi tiêu</h3>
      <p><b>Lưu ý:</b> bạn sắp bật chức năng cá nhân hóa <b>Quản lý chi tiêu</b> (ghi thu, chi, chuyển tiền giữa các tài khoản của bạn; tự tính số dư; thống kê theo tháng).
Chức năng này sẽ <b>thu thập các dữ liệu tài chính cá nhân do bạn tự nhập và lưu trên máy chủ</b> của phần mềm.</p>
      <ul class="fin-warn-list">
        <li><b>Dữ liệu lưu:</b> tên tài khoản (tối đa 3), 4 số cuối (không bắt buộc), số dư ban đầu, mục chi, nguồn thu, từng giao dịch (loại, số tiền, ngày, mục / nguồn, ghi chú).</li>
        <li>Chỉ bạn xem và sửa được. Quản trị viên và lãnh đạo đều không xem được.</li>
        <li>Phần mềm không liên kết với ngân hàng, mọi số liệu do bạn tự nhập.</li>
        <li>Cần quản trị hệ thống duyệt trước khi dùng.</li>
      </ul></div></div>
      <div class="ui-dlg-acts"><button type="button" class="btn ghost" data-no>Hủy</button><button class="btn" data-yes>Tôi đã hiểu, gửi yêu cầu</button></div></form>`;
    document.body.append(d); let yes = false;
    d.querySelector('[data-no]').onclick = () => d.close();
    d.querySelector('form').addEventListener('submit', () => { yes = true; });
    d.addEventListener('close', () => { d.remove(); resolve(yes); });
    d.showModal(); d.querySelector('[data-no]').focus();
  });
  let fin = null;
  const loadFin = async () => {
    try { fin = await api.req('GET', '/api/fin/access'); renderFin(); } catch (err) { $('finBox').innerHTML = `<div class="muted-s">${e(err.message)}</div>`; }
  };
  const renderFin = () => {
    const s = fin, box = $('finBox'), on = s.status === 'active', wait = s.status === 'pending';
    const sub = s.root ? 'Quản trị hệ thống luôn dùng được' : wait ? `Đã gửi yêu cầu lúc ${Fmt.time(s.requestedAt)}, đang chờ quản trị hệ thống duyệt`
      : s.retryAt ? `Yêu cầu trước bị từ chối — xin lại được sau ${hm(s.retryAt)}` : s.status === 'revoked' ? 'Quản trị hệ thống đã thu hồi quyền — bật lại để gửi yêu cầu mới'
      : on ? 'Đang dùng — dữ liệu chỉ mình bạn xem được' : 'Ghi thu chi cá nhân, chỉ mình bạn xem được. Bật cần quản trị hệ thống duyệt';
    let h = `<div class="set-list">
      <div class="set-row"><i class="fa-solid fa-sack-dollar set-ic"></i><span class="set-txt"><b>Chức năng cá nhân hóa: Quản lý chi tiêu ${finPill(s.status)}</b><small>${e(sub)}</small></span>
        ${s.root ? '' : `<label class="switch" title="Bật / tắt chức năng cá nhân hóa"><input type="checkbox" id="finSw"${on || wait ? ' checked' : ''}${s.retryAt ? ' disabled' : ''}><span></span></label>`}</div>
      ${on ? `<a class="set-row" href="chitieu.html"><i class="fa-solid fa-arrow-up-right-from-square set-ic"></i><span class="set-txt"><b>Mở Quản lý chi tiêu</b><small>Cũng mở được từ menu tài khoản (bấm vào tên của bạn ở góc trên)</small></span><i class="fa-solid fa-chevron-right set-go"></i></a>` : ''}
      ${s.hasData ? `<div class="set-row"><i class="fa-solid fa-trash-can set-ic" style="color:#dc2626"></i><span class="set-txt"><b>Xóa dữ liệu của tôi</b><small>Xóa vĩnh viễn toàn bộ tài khoản, mục chi, nguồn thu, giao dịch của bạn</small></span>
        <button type="button" class="btn danger small" id="finWipe">Xóa dữ liệu</button></div>` : ''}
    </div>`;
    if (s.root) {
      const ord = { pending: 0, active: 1 }, list = [...s.users].sort((a, b) => (ord[a.status] ?? 2) - (ord[b.status] ?? 2) || a.name.localeCompare(b.name, 'vi'));
      const acts = x => x.status === 'pending' ? `<button type="button" class="btn small" data-fin="approve">Duyệt</button> <button type="button" class="btn ghost small" data-fin="reject">Từ chối</button>`
        : x.status === 'active' ? `<button type="button" class="btn ghost small danger-t" data-fin="revoke">Thu hồi</button>` : `<button type="button" class="btn ghost small" data-fin="grant">Cấp quyền</button>`;
      h += `<div class="set-sub">Quyền dùng của người dùng <small>(chỉ trạng thái quyền — không ai, kể cả quản trị hệ thống, xem được số liệu của người khác)</small></div>
        <div class="toolbar fin-tool"><input type="search" id="finFind" placeholder="Tìm theo tên, phòng..." aria-label="Tìm người dùng"></div>
        <div class="table-wrap"><table id="finTable"><thead><tr><th>Người dùng</th><th>Phòng / đơn vị</th><th>Trạng thái</th><th>Thời điểm</th><th></th></tr></thead><tbody>
        ${list.map(x => `<tr data-uid="${x.id}" data-k="${e(Utils.fold(x.name + ' ' + x.username + ' ' + x.dept))}"><td><b>${e(x.name)}</b><div class="muted-s">${e(x.username)}</div></td><td>${e(x.dept)}</td>
          <td>${finPill(x.status)}</td><td class="muted-s">${x.status === 'pending' ? 'Xin lúc ' + Fmt.time(x.requestedAt) : x.decidedAt ? Fmt.time(x.decidedAt) : ''}</td><td class="actions">${acts(x)}</td></tr>`).join('')}
        </tbody></table></div>`;
    }
    box.innerHTML = h;
    const sw = $('finSw');
    if (sw) sw.onchange = async () => {
      const want = sw.checked; sw.checked = !want;
      if (want && !await finWarn()) return;
      if (!want && !await Dlg.confirm(wait ? 'Hủy yêu cầu dùng chức năng cá nhân hóa?' : 'Tắt chức năng cá nhân hóa?\nDữ liệu của bạn vẫn được giữ (không ai khác xem được). Muốn xóa hẳn, bấm "Xóa dữ liệu của tôi".', { title: 'Cá nhân hóa', ok: wait ? 'Hủy yêu cầu' : 'Tắt' })) return;
      try { fin = { ...fin, ...await api.req('POST', want ? '/api/fin/access/request' : '/api/fin/access/off') }; renderFin(); Utils.toast(want ? 'Đã gửi yêu cầu tới quản trị hệ thống' : 'Đã tắt'); }
      catch (err) { Dlg.alert(err.message); loadFin(); }
    };
    const wipe = $('finWipe');
    if (wipe) wipe.onclick = async () => {
      if (!await Dlg.confirm('Xóa toàn bộ dữ liệu Quản lý chi tiêu của bạn?\nTài khoản, mục chi, nguồn thu và mọi giao dịch sẽ bị xóa vĩnh viễn, không khôi phục được.', { title: 'Xóa dữ liệu của tôi', ok: 'Xóa vĩnh viễn', danger: true })) return;
      try { fin = { ...fin, ...await api.req('DELETE', '/api/fin/data') }; renderFin(); Utils.toast('Đã xóa toàn bộ dữ liệu chi tiêu của bạn'); } catch (err) { Dlg.alert(err.message); }
    };
    const find = $('finFind');
    if (find) find.oninput = () => { const k = Utils.fold(find.value.trim()); document.querySelectorAll('#finTable tbody tr').forEach(r => { r.hidden = !!k && !r.dataset.k.includes(k); }); };
    const tb = document.querySelector('#finTable tbody');
    if (tb) tb.onclick = async ev => {
      const b = ev.target.closest('[data-fin]'); if (!b) return;
      const act = b.dataset.fin, x = fin.users.find(u => u.id === +b.closest('tr').dataset.uid);
      const Q = { approve: `Duyệt cho ${x.name} dùng chức năng cá nhân hóa?`, reject: `Từ chối yêu cầu của ${x.name}? (Người dùng xin lại được sau 60 phút.)`, grant: `Cấp quyền dùng chức năng cá nhân hóa cho ${x.name}?`,
        revoke: `Thu hồi quyền dùng chức năng cá nhân hóa của ${x.name}?\nDữ liệu của họ vẫn được giữ; họ sẽ nhận thông báo kèm lựa chọn xóa dữ liệu.` };
      if (!await Dlg.confirm(Q[act], { title: 'Cá nhân hóa', danger: act === 'revoke' || act === 'reject' })) return;
      b.disabled = true;
      try { await api.req('POST', `/api/fin/access/${x.id}/${act}`); Utils.toast('Đã cập nhật'); await loadFin(); } catch (err) { Dlg.alert(err.message); loadFin(); }
    };
  };

  (Account.ready || api.me()).then(render).catch(err => Utils.showError(err.message));
  loadSessions().catch(() => {});
  show();
};

/** Giao diện (Lần 116): chọn Sáng / Tối / Theo máy (theme.js) */
(() => {
  const box = () => document.getElementById('themePick');
  const draw = () => { const b = box(); if (!b || !window.Theme) return; const cur = Theme.get(); b.innerHTML = [['light', 'sun', 'Sáng'], ['dark', 'moon', 'Tối'], ['auto', 'circle-half-stroke', 'Theo máy']].map(([k, ic, n]) => `<button type="button" role="radio" aria-checked="${cur === k}" data-theme-set="${k}"><i class="fa-solid fa-${ic}" aria-hidden="true"></i>${n}</button>`).join(''); };
  document.addEventListener('click', ev => { const b = ev.target.closest('[data-theme-set]'); if (!b) return; Theme.set(b.dataset.themeSet, b); draw(); });
  document.addEventListener('DOMContentLoaded', draw); window.addEventListener('spa:page', draw);
})();
