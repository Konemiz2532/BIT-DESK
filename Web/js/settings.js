// js/settings.js — trang Cài đặt (settings.html, Lần 83), bố cục kiểu HanoiWork: "Cài đặt bảo mật" (xác thực 2 lớp — twofa-ui.js, admin_key, đổi mật khẩu,
// phiên đăng nhập; trước ở trang Thông tin tài khoản) và "Cài đặt thông báo" (thông báo đẩy trên thiết bị — PushClient trong account.js, chọn nhóm thông báo, âm thanh).
// Mục đang xem theo địa chỉ #: #security, #security/2fa, #security/key, #security/sessions, #notify. Điện thoại: không có # = danh sách mục.
window.PageInit = api => {
  const $ = id => document.getElementById(id), e = Utils.esc, mobile = matchMedia('(max-width: 860px)');
  let me = null;

  // ===== Chuyển mục =====
  const show = () => {
    let v = location.hash.slice(1);
    if (!document.querySelector(`[data-view="${CSS.escape(v)}"]`) || (v === 'security/2fa' && $('tfaPanel').hidden)) v = '';
    const home = !v; if (home && !mobile.matches) v = 'security';   // máy tính: mặc định mở Cài đặt bảo mật
    document.body.classList.toggle('set-home', home && mobile.matches);
    document.querySelectorAll('[data-view]').forEach(s => { s.hidden = s.dataset.view !== v; });
    const nav = v.split('/')[0];
    document.querySelectorAll('.set-nav-item').forEach(a => a.classList.toggle('on', a.dataset.nav === nav));
    if (v === 'security/sessions') loadSessions().catch(err => Utils.showError(err.message));
    if (v === 'notify') loadPush();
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
  const loadPush = async () => {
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

  (Account.ready || api.me()).then(render).catch(err => Utils.showError(err.message));
  loadSessions().catch(() => {});
  show();
};
