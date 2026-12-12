// js/twofa-ui.js — trang Thông tin tài khoản, mục "Đăng nhập 2 lớp" (chỉ quản trị viên, Lần 74): trạng thái token VGCA / Google Authenticator / mã dự phòng.
// Đăng ký lại Google Authenticator, tạo mã dự phòng mới: CHỈ trong phiên token (thêm / gỡ token: Quản trị → Token, Lần 76) (toàn quyền) — server tự chặn phiên OTP (auth.js /api/auth/2fa/*)
const TwofaUI = {
  init() {
    if (CONFIG.DEMO) return;
    // account.js phát 'account-ready' khi đã biết tài khoản (script này nạp trước app.js nên Account.ready chưa có lúc chạy)
    const p = document.getElementById('tfaPanel'); if (!p || p.dataset.init) return; p.dataset.init = 1;   // một lần cho mỗi lần dựng trang (SPA: chạy lại khi spa:page)
    window.addEventListener('account-ready', e => { const u = e.detail; if (isAdminRole(u.role)) { this.u = u; document.getElementById('tfaPanel').hidden = false; this.load(); } }, { once: true });
  },
  async load() {
    try { this.render(await Account.api.req('GET', '/api/auth/2fa/status')); } catch (e) { Utils.showError(e.message); }
  },
  render(st) {
    const full = this.u.tier === 'token' || this.u.role !== 'root', el = document.getElementById('tfaBody'), esc = Utils.escape || (s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]));
    const day = t => t ? new Date(t).toLocaleDateString('vi-VN') : '—', cn = s => (String(s || '').split(', ').find(x => x.startsWith('CN=')) || '').slice(3) || s;
    const live = st.tokens.filter(t => t.until > Date.now() && !t.revoked), soon = live.length && live.every(t => t.until - Date.now() < 30 * 864e5);
    el.innerHTML = `
      <div class="tfa-tier">${this.u.role === 'root' ? 'Phiên này: ' + Account.tierBadge(this.u.tier).outerHTML : ''} ${full ? '' : '<span class="muted-s">Đổi các mục dưới đây cần đăng nhập bằng <b>token</b> trên máy tính có phần mềm ký số VGCA.</span>'}</div>
      <div class="key-box">
        <div class="grow"><b><i class="fa-solid fa-key"></i> Token VGCA</b> ${live.length ? `<span class="badge ${live.length > 1 ? 's-ok' : 's-warn'}">${live.length} token còn hạn</span>` : '<span class="badge s-warn">Chưa có</span>'}
          <div class="muted-s">${st.tokens.length ? st.tokens.map(t => `${esc(cn(t.subject))} (serial ${esc(t.serial)}) — ${t.revoked ? `<b style="color:#dc2626">bị thu hồi ${day(t.revoked)}</b>` : `hạn ${t.until > Date.now() ? 'đến' : '<b style="color:#dc2626">đã hết</b>'} ${day(t.until)}`}`).join('<br>')
            + `${soon ? '<br><b style="color:#dc2626">Token sắp hết hạn: thêm token mới.</b>' : live.length === 1 ? '<br>Nên có ít nhất 2 token phòng mất / hỏng.' : ''}<br>Đăng nhập bằng token = toàn quyền.`
            : 'Chưa có token: chỉ đăng nhập được bằng Google Authenticator (quyền hạn chế). Thêm trên máy chủ: node users.js token &lt;tên&gt; &lt;file.crt&gt;.'}</div></div>
        ${full ? '<a class="btn ghost small" href="admin.html#tokens"><i class="fa-solid fa-gear"></i> Quản lý token</a>' : ''}
      </div>
      <div class="key-box" style="margin-top:10px; align-items:flex-start">
        <div class="grow"><b><i class="fa-solid fa-fingerprint"></i> Thiết bị (Face ID / vân tay)</b> ${st.passkeys.length ? `<span class="badge s-ok">${st.passkeys.length} thiết bị</span>` : '<span class="badge s-warn">Chưa có</span>'}
          <div class="muted-s">Dùng để đăng nhập toàn quyền trên máy không cắm được token (vd điện thoại) bằng Face ID / vân tay / mã PIN của chính máy đó. Thêm ngay trên điện thoại,
            hoặc bấm "Thêm thiết bị này" ở đây rồi chọn <b>Dùng thiết bị khác</b> → quét mã QR bằng điện thoại để đăng ký điện thoại từ máy đang mở trang này.</div>
          ${st.passkeys.length ? `<div class="pk-list">${st.passkeys.map(p => `<div class="pk-row" data-pk="${p.id}"><span><i class="fa-solid fa-mobile-screen-button"></i> ${esc(p.label || 'Thiết bị #' + p.id)}<small>Thêm ${day(p.addedAt)}${p.lastUsed ? ` · dùng gần nhất ${day(p.lastUsed)}` : ''}</small></span>${full ? '<button type="button" class="btn ghost small danger-text" data-pk-del><i class="fa-solid fa-trash"></i> Gỡ</button>' : ''}</div>`).join('')}</div>` : ''}</div>
        ${full ? '<button type="button" class="btn ghost small" data-tfa="passkey"><i class="fa-solid fa-plus"></i> Thêm thiết bị này</button><button type="button" class="btn ghost small" data-tfa="passkeyQr"><i class="fa-solid fa-qrcode"></i> Tạo mã QR cho thiết bị khác</button>' : ''}
      </div>
      <div class="key-box" style="margin-top:10px">
        <div class="grow"><b><i class="fa-solid fa-mobile-screen"></i> Google Authenticator</b> ${st.totp ? '<span class="badge s-ok">Đã đăng ký</span>' : '<span class="badge s-warn">Chưa đăng ký</span>'}
          <div class="muted-s">${st.totp ? `Đăng ký ${day(st.totpAt)}. Mã dự phòng còn <b${st.backupLeft <= 2 ? ' style="color:#dc2626"' : ''}>${st.backupLeft}</b>/10. Đăng nhập bằng mã = quyền hạn chế (dùng trên điện thoại).` : 'Chưa đăng ký.'}</div></div>
        ${full ? `<button type="button" class="btn ghost small" data-tfa="totp"><i class="fa-solid fa-qrcode"></i> ${st.totp ? 'Đăng ký lại' : 'Đăng ký'}</button>
          ${st.totp ? '<button type="button" class="btn ghost small" data-tfa="backups"><i class="fa-solid fa-list-ol"></i> Mã dự phòng mới</button>' : ''}` : ''}
      </div>`;
    el.querySelectorAll('[data-tfa]').forEach(b => { b.onclick = () => this[b.dataset.tfa](b); });
    el.querySelectorAll('[data-pk-del]').forEach(b => { b.onclick = () => this.removePasskey(+b.closest('[data-pk]').dataset.pk); });
  },
  /** Hộp thoại chung (kiểu hộp admin_key). html = nội dung; trả { d, body, close } */
  dialog(title, html) {
    const d = document.createElement('dialog'); d.className = 'key-dlg tfa-dlg';
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button><div class="tfa-dlg-in"><h3>${title}</h3><div class="tfa-dlg-body">${html}</div></div>`;
    document.body.append(d);
    const close = () => d.close();
    d.addEventListener('close', () => d.remove());
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = close; });
    d.showModal();
    return { d, body: d.querySelector('.tfa-dlg-body'), close };
  },
  showBackups(list, title) {
    const x = this.dialog(title, `<p class="hint">Mỗi mã dùng <b>một lần</b> thay cho mã 6 số khi mất / không mở được điện thoại. Chép ra giấy, cất kỹ — <b>chỉ hiện lần này</b>; các mã cũ đã hết hiệu lực.</p>
      <div class="tfa-codes">${list.map(c => `<code>${c}</code>`).join('')}</div>
      <div class="form-actions"><button type="button" class="btn ghost" data-copy><i class="fa-regular fa-copy"></i> Sao chép</button><button type="button" class="btn" data-close>Đã chép xong</button></div>`);
    x.d.querySelector('[data-close]:not(.dialog-x)').onclick = x.close;
    x.d.querySelector('[data-copy]').onclick = () => navigator.clipboard.writeText(list.join('\n')).then(() => Utils.toast('Đã sao chép mã dự phòng'), () => Utils.toast('Không sao chép được, hãy chép tay'));
  },
  async backups() {
    if (!await Dlg.confirm('Tạo 10 mã dự phòng mới? Các mã dự phòng cũ hết hiệu lực ngay.')) return;
    try { const r = await Account.api.req('POST', '/api/auth/2fa/backups', {}); this.render(r.status); this.showBackups(r.backups, 'Mã dự phòng mới'); } catch (e) { Utils.toast(e.message); }
  },
  async totp() {
    if (!await Dlg.confirm('Đăng ký lại Google Authenticator? Sau khi xác nhận, mã trên điện thoại cũ hết hiệu lực và 10 mã dự phòng mới được tạo.')) return;
    let s; try { s = await Account.api.req('POST', '/api/auth/2fa/totp/start', {}); } catch (e) { return Utils.toast(e.message); }
    const qr = qrcode(0, 'M'); qr.addData(s.uri); qr.make();
    const x = this.dialog('<i class="fa-solid fa-qrcode"></i> Đăng ký Google Authenticator', `
      <p class="hint">1. Google Authenticator → dấu <b>+</b> → <b>Quét mã QR</b>:</p>
      <div class="tfa-qr">${qr.createSvgTag(5, 2)}</div>
      <p class="hint">Không quét được: "Nhập khóa thiết lập", khóa <code>${s.b32.match(/.{1,4}/g).join(' ')}</code> (theo thời gian).</p>
      <form><label class="key-field">2. Nhập mã 6 số vừa hiện<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required></label>
      <p class="key-err" role="alert" hidden></p>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn"><i class="fa-solid fa-check"></i> Xác nhận</button></div></form>`);
    x.d.querySelectorAll('[data-close]').forEach(b => { b.onclick = x.close; });
    const err = x.d.querySelector('.key-err'), input = x.d.querySelector('input');
    x.d.querySelector('form').onsubmit = async ev => {
      ev.preventDefault(); err.hidden = true;
      try { const r = await Account.api.req('POST', '/api/auth/2fa/totp/confirm', { code: input.value }); x.close(); this.render(r.status); this.showBackups(r.backups, 'Đã đăng ký — mã dự phòng'); }
      catch (e) { err.textContent = e.message; err.hidden = false; input.select(); }
    };
    input.focus();
  },
  /** Thêm thiết bị ĐANG DÙNG (Lần 215): xin mã thử thách → navigator.credentials.create (Face ID / vân tay / mã PIN) → máy chủ kiểm rồi lưu. Đặt tên thiết bị trước (gợi ý theo trình duyệt) */
  async passkey() {
    if (typeof Passkey === 'undefined' || !Passkey.supported()) return Utils.toast('Trình duyệt này chưa hỗ trợ passkey.', 'err');
    const guess = /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Điện thoại Android' : /Mac/.test(navigator.userAgent) ? 'Máy Mac' : 'Máy tính';
    const label = await Dlg.prompt('Đặt tên cho thiết bị này (để dễ nhận ra khi cần gỡ):', { title: 'Thêm thiết bị', ok: 'Tiếp tục', value: guess });
    if (label === null) return; if (!label.trim()) return Utils.toast('Hãy đặt tên thiết bị.', 'err');
    let c; try { c = await Account.api.req('POST', '/api/auth/2fa/passkey/register-challenge', {}); } catch (e) { return Utils.toast(e.message, 'err'); }
    let reg; try { reg = await Passkey.register(c.challenge, c.rpId, c.userId, c.userName, c.displayName, c.exclude); } catch (e) { return Utils.toast(e.message, 'err'); }
    try { const r = await Account.api.req('POST', '/api/auth/2fa/passkey/register', { ...reg, label: label.trim() }); this.render(r.status); Utils.toast('Đã thêm thiết bị — lần sau đăng nhập trên máy này dùng được Face ID / vân tay.'); }
    catch (e) { Utils.toast(e.message, 'err'); }
  },
  async removePasskey(id) {
    if (!await Dlg.confirm('Gỡ thiết bị này? Máy đó sẽ không đăng nhập toàn quyền bằng Face ID / vân tay được nữa (vẫn đăng nhập bằng mã OTP nếu có, quyền hạn chế).', { title: 'Gỡ thiết bị', danger: true })) return;
    try { const r = await Account.api.req('DELETE', '/api/auth/2fa/passkey/' + id); this.render(r.status); Utils.toast('Đã gỡ thiết bị'); } catch (e) { Utils.toast(e.message, 'err'); }
  },
  /** Mã QR thêm thiết bị KHÁC (Lần 216): dùng khi máy đang mở trang này (vd Windows + Chrome) không tự hiện được lựa chọn "Dùng thiết bị khác" của passkey.
   *  Mở mã QR bằng camera điện thoại → trang riêng /enroll-device.html → Face ID / vân tay ngay trên điện thoại, không cần đăng nhập trên điện thoại */
  async passkeyQr() {
    let c; try { c = await Account.api.req('POST', '/api/auth/2fa/passkey/enroll-link', {}); } catch (e) { return Utils.toast(e.message, 'err'); }
    const qr = qrcode(0, 'M'); qr.addData(c.url); qr.make();
    const left = () => Math.max(0, Math.round((end - Date.now()) / 1000)), end = Date.now() + c.minutes * 60e3;
    const x = this.dialog('<i class="fa-solid fa-qrcode"></i> Thêm thiết bị bằng mã QR', `
      <p class="hint">Dùng CAMERA của điện thoại (không cần mở app) quét mã dưới đây, rồi xác thực Face ID / vân tay ngay trên điện thoại. Không cần đăng nhập trên điện thoại.</p>
      <div class="tfa-qr">${qr.createSvgTag(5, 2)}</div>
      <p class="hint muted-s" id="pkQrLeft"></p>
      <div class="form-actions"><button type="button" class="btn" data-close>Đã quét xong — Đóng</button></div>`);
    const upd = () => { const s = left(); x.body.querySelector('#pkQrLeft').textContent = s ? `Mã hết hạn sau ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} (dùng một lần).` : 'Mã đã hết hạn — đóng rồi tạo mã mới.'; };
    upd(); const iv = setInterval(upd, 1000);
    x.d.addEventListener('close', () => { clearInterval(iv); this.load(); }); // đóng dialog → tải lại danh sách (đã thêm xong thì thấy ngay)
  }
};
TwofaUI.init(); window.addEventListener('spa:page', () => TwofaUI.init());
