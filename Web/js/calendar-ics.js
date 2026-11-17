// js/calendar-ics.js — nút "Đăng ký vào Lịch iPhone" của trang Lịch công tác (Lần 276, tách từ js/calendar.js cũ).
// Địa chỉ iCal riêng: GET /api/calendar/feed (Server/calendar.js); chỉ gồm lịch của CHÍNH mình (nhiệm vụ mình chủ trì, họp mình dự, nhắc việc nếu bật).
(() => {
  const $ = id => document.getElementById(id), e = s => Utils.esc(s);
  async function openIcs() {
    const d = $('icsDialog'), api = new Api();
    d.innerHTML = '<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button><h3><i class="fa-solid fa-calendar-plus"></i> Đăng ký vào Lịch iPhone</h3><div id="icsBox"><div class="muted-s">Đang lấy địa chỉ…</div></div>';
    d.querySelector('[data-close]').onclick = () => d.close(); d.showModal();
    const show = async reset => {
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
  function init() { const b = $('meetIcs'); if (!b || b.dataset.init) return; b.dataset.init = 1; b.onclick = openIcs; }
  document.addEventListener('DOMContentLoaded', init); window.addEventListener('spa:page', init);
})();
