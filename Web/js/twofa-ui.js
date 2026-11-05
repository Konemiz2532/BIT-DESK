// js/twofa-ui.js — trang Thông tin tài khoản, mục "Đăng nhập 2 lớp" (chỉ quản trị viên, Lần 74): trạng thái token VGCA / Google Authenticator / mã dự phòng.
// Đăng ký lại Google Authenticator, tạo mã dự phòng mới: CHỈ trong phiên token (thêm / gỡ token: Quản trị → Token, Lần 76) (toàn quyền) — server tự chặn phiên OTP (auth.js /api/auth/2fa/*)
const TwofaUI = {
  init() {
    if (CONFIG.DEMO) return;
    // account.js phát 'account-ready' khi đã biết tài khoản (script này nạp trước app.js nên Account.ready chưa có lúc chạy)
    window.addEventListener('account-ready', e => { const u = e.detail; if (isAdminRole(u.role)) { this.u = u; document.getElementById('tfaPanel').hidden = false; this.load(); } }, { once: true });
  },
  async load() {
    try { this.render(await Account.api.req('GET', '/api/auth/2fa/status')); } catch (e) { Utils.showError(e.message); }
  },
  render(st) {
    const full = this.u.tier === 'token', el = document.getElementById('tfaBody'), esc = Utils.escape || (s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]));
    const day = t => t ? new Date(t).toLocaleDateString('vi-VN') : '—', cn = s => (String(s || '').split(', ').find(x => x.startsWith('CN=')) || '').slice(3) || s;
    const live = st.tokens.filter(t => t.until > Date.now() && !t.revoked), soon = live.length && live.every(t => t.until - Date.now() < 30 * 864e5);
    el.innerHTML = `
      <div class="tfa-tier">Phiên này: ${Account.tierBadge(this.u.tier).outerHTML} ${full ? '' : '<span class="muted-s">Đổi các mục dưới đây cần đăng nhập bằng <b>token</b> trên máy tính có phần mềm ký số VGCA.</span>'}</div>
      <div class="key-box">
        <div class="grow"><b><i class="fa-solid fa-key"></i> Token VGCA</b> ${live.length ? `<span class="badge ${live.length > 1 ? 's-ok' : 's-warn'}">${live.length} token còn hạn</span>` : '<span class="badge s-warn">Chưa có</span>'}
          <div class="muted-s">${st.tokens.length ? st.tokens.map(t => `${esc(cn(t.subject))} (serial ${esc(t.serial)}) — ${t.revoked ? `<b style="color:#dc2626">bị thu hồi ${day(t.revoked)}</b>` : `hạn ${t.until > Date.now() ? 'đến' : '<b style="color:#dc2626">đã hết</b>'} ${day(t.until)}`}`).join('<br>')
            + `${soon ? '<br><b style="color:#dc2626">Token sắp hết hạn: thêm token mới.</b>' : live.length === 1 ? '<br>Nên có ít nhất 2 token phòng mất / hỏng.' : ''}<br>Đăng nhập bằng token = toàn quyền.`
            : 'Chưa có token: chỉ đăng nhập được bằng Google Authenticator (quyền hạn chế). Thêm trên máy chủ: node users.js token &lt;tên&gt; &lt;file.crt&gt;.'}</div></div>
        ${full ? '<a class="btn ghost small" href="admin.html#tokens"><i class="fa-solid fa-gear"></i> Quản lý token</a>' : ''}
      </div>
      <div class="key-box" style="margin-top:10px">
        <div class="grow"><b><i class="fa-solid fa-mobile-screen"></i> Google Authenticator</b> ${st.totp ? '<span class="badge s-ok">Đã đăng ký</span>' : '<span class="badge s-warn">Chưa đăng ký</span>'}
          <div class="muted-s">${st.totp ? `Đăng ký ${day(st.totpAt)}. Mã dự phòng còn <b${st.backupLeft <= 2 ? ' style="color:#dc2626"' : ''}>${st.backupLeft}</b>/10. Đăng nhập bằng mã = quyền hạn chế (dùng trên điện thoại).` : 'Chưa đăng ký.'}</div></div>
        ${full ? `<button type="button" class="btn ghost small" data-tfa="totp"><i class="fa-solid fa-qrcode"></i> ${st.totp ? 'Đăng ký lại' : 'Đăng ký'}</button>
          ${st.totp ? '<button type="button" class="btn ghost small" data-tfa="backups"><i class="fa-solid fa-list-ol"></i> Mã dự phòng mới</button>' : ''}` : ''}
      </div>`;
    el.querySelectorAll('[data-tfa]').forEach(b => { b.onclick = () => this[b.dataset.tfa](b); });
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
  }
};
TwofaUI.init();
