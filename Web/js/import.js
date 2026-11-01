// js/import.js — nút "Import chứng thư" ở sidebar: nạp file Excel của Cục Chứng thực số, xem trước, rồi BỔ SUNG
// mã thiết bị (token), mã CTS, mật khẩu cho các chứng thư đang "CHỜ CẤP PHÁT" đã có sẵn (không thêm chứng thư mới).
const ImportCTS = {
  /** Hai danh sách thu gọn: dòng khớp (sẽ được ghi) và dòng bị bỏ qua (kèm lý do) */
  renderLists(plan) {
    const e = Utils.esc;
    const ready = plan.ready.length ? `<details open><summary>${plan.ready.length} dòng sẽ được ghi</summary><div class="imp-scroll"><table><thead><tr><th>Dòng</th><th>Tên chứng thư</th><th>Đơn vị</th><th>Mã thiết bị</th><th>Mã CTS</th><th>Mật khẩu</th></tr></thead><tbody>${
      plan.ready.map(x => `<tr><td>${x.line}</td><td>${e(x.name)}</td><td>${e(x.unit)}</td><td>${e(x.set.device || '')}</td><td>${e(x.set.code || '')}</td><td class="pw">${e(x.set.password || '')}</td></tr>`).join('')}</tbody></table></div></details>` : '';
    const skipped = plan.skipped.length ? `<details><summary>${plan.skipped.length} dòng bị bỏ qua (xem lý do)</summary><div class="imp-scroll"><table><thead><tr><th>Dòng</th><th>Tên</th><th>Lý do</th></tr></thead><tbody>${
      plan.skipped.map(x => `<tr><td>${x.line}</td><td>${e(x.name)}</td><td>${e(x.reason)}</td></tr>`).join('')}</tbody></table></div></details>` : '';
    return ready + skipped;
  },

  open() {
    const api = new Api(); let buf = null, plan = null, dlg = document.getElementById('importDialog');
    if (!dlg) { dlg = document.createElement('dialog'); dlg.id = 'importDialog'; document.body.appendChild(dlg); }
    dlg.className = 'imp-dlg';
    const e = Utils.esc;
    dlg.innerHTML = `
      <div class="dlg-head">
        <div class="dlg-ico"><i class="fa-solid fa-file-import"></i></div>
        <div class="grow"><h3>Import chứng thư chờ cấp phát</h3><p>File Excel (.xlsx) do Cục Chứng thực số trả về</p></div>
        <button type="button" class="dlg-x" data-close aria-label="Đóng"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="dlg-scroll"><div id="impMain"></div></div>
      <div class="dlg-foot"><button type="button" class="b-ghost" data-close>Đóng</button><button type="button" class="b-primary" id="impApply" disabled><i class="fa-solid fa-floppy-disk"></i> Ghi vào danh sách</button></div>
      <input type="file" id="impFile" accept=".xlsx" hidden>`;
    const $ = id => dlg.querySelector('#' + id), main = $('impMain'), apply = $('impApply'), input = $('impFile');
    dlg.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => dlg.close(); });

    const empty = () => {
      buf = null; plan = null; apply.disabled = true; apply.innerHTML = '<i class="fa-solid fa-floppy-disk"></i> Ghi vào danh sách'; input.value = '';
      main.innerHTML = `
        <div class="imp-body"><div class="imp-drop" id="impDrop">
          <div class="cloud"><i class="fa-solid fa-cloud-arrow-up"></i></div>
          <h4>Kéo thả file Excel vào đây</h4><p>hoặc bấm nút bên dưới để chọn từ máy</p>
          <button type="button" class="btn-choose" id="impChoose"><i class="fa-regular fa-folder-open"></i> Chọn tệp</button>
          <small>Chỉ nhận định dạng .xlsx</small></div></div>
        <div class="imp-how"><h5>Cách web xử lý file</h5>
          <div class="row"><i class="fa-solid fa-link"></i><span>Ghép theo <b>tên chứng thư</b> với các chứng thư đang ở tình trạng <span class="tag-wait">CHỜ CẤP PHÁT</span></span></div>
          <div class="row"><i class="fa-solid fa-pen"></i><span>Bổ sung <b>mã thiết bị (token)</b>, <b>mã CTS</b>, <b>mật khẩu</b>; ghi <b>ngày nhận</b> là hôm nay nếu chưa có</span></div>
          <div class="row"><i class="fa-solid fa-arrows-rotate"></i><span>Đổi tình trạng thành <b>ĐÃ NHẬN VỀ</b>; bàn giao đang trống chuyển thành <b>ĐANG LƯU TRỮ</b></span></div>
          <div class="row"><i class="fa-solid fa-shield-halved ok"></i><span>Không thêm chứng thư mới, không ghi đè mã đã có</span></div></div>`;
      const drop = $('impDrop');
      $('impChoose').onclick = () => input.click();
      ['dragenter', 'dragover'].forEach(n => drop.addEventListener(n, ev => { ev.preventDefault(); drop.classList.add('over'); }));
      ['dragleave', 'drop'].forEach(n => drop.addEventListener(n, ev => { ev.preventDefault(); drop.classList.remove('over'); }));
      drop.addEventListener('drop', ev => { const f = ev.dataTransfer.files[0]; if (f) load(f); });
    };

    const fileCard = (f, ok, msg) => `<div class="imp-body"><div class="imp-file${ok ? '' : ' err'}">
        <div class="fi"><i class="fa-solid ${ok ? 'fa-file-excel' : 'fa-triangle-exclamation'}"></i></div>
        <div class="fmeta"><p class="fn">${e(f.name)}</p><p class="fs">${msg}</p></div>
        <button type="button" class="btn-sm" id="impChange">Đổi file</button>
        <button type="button" class="btn-icon" id="impDrop2" aria-label="Bỏ file"><i class="fa-regular fa-trash-can"></i></button></div></div>`;
    const bindCard = () => { $('impChange').onclick = () => input.click(); $('impDrop2').onclick = empty; };
    const kb = f => f.size < 1024 * 1024 ? Math.max(1, Math.round(f.size / 1024)) + ' KB' : (f.size / 1048576).toFixed(1) + ' MB';

    const load = async f => {
      if (!/\.xlsx$/i.test(f.name)) { main.innerHTML = fileCard(f, false, 'Chỉ nhận file .xlsx'); bindCard(); apply.disabled = true; return; }
      main.innerHTML = fileCard(f, true, '<i class="fa-solid fa-spinner fa-spin"></i> Đang đọc file...'); bindCard(); apply.disabled = true;
      try {
        buf = await f.arrayBuffer(); plan = await api.importCTS(buf, 'preview');
        main.innerHTML = fileCard(f, true, `<i class="fa-solid fa-circle-check"></i> Đã đọc xong · ${kb(f)}`) + `
          <div class="imp-stats">
            <div class="td-card"><p class="td-k">Dòng trong file</p><p class="td-v">${plan.total}</p></div>
            <div class="td-card"><p class="td-k">Khớp chứng thư</p><p class="td-v ok">${plan.ready.length}</p></div>
            <div class="td-card"><p class="td-k">Không khớp</p><p class="td-v warn">${plan.skipped.length}</p></div></div>
          <div class="imp-lists">${this.renderLists(plan)}</div>
          ${plan.ready.length ? '<p class="imp-after"><i class="fa-solid fa-circle-info"></i> Khi ghi: tình trạng → <b>ĐÃ NHẬN VỀ</b>, ngày nhận → hôm nay (nếu chưa có), bàn giao trống → <b>ĐANG LƯU TRỮ</b>.</p>' : ''}`;
        bindCard(); apply.disabled = !plan.ready.length; apply.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> Ghi vào danh sách${plan.ready.length ? ` (${plan.ready.length})` : ''}`;
      } catch (err) { main.innerHTML = fileCard(f, false, e(err.message)); bindCard(); apply.disabled = true; }
    };

    input.onchange = () => { const f = input.files[0]; if (f) load(f); };
    apply.onclick = async () => {
      apply.disabled = true;
      try {
        const r = await api.importCTS(buf, 'apply'); dlg.close();
        Utils.toast(`Đã nhận về ${r.ready.length} chứng thư`); window.dispatchEvent(new Event('cts-changed'));
      } catch (err) { main.insertAdjacentHTML('afterbegin', `<p class="imp-err" style="padding:12px 24px 0">${e(err.message)}</p>`); apply.disabled = false; }
    };
    empty(); dlg.showModal();
  }
};

document.addEventListener('DOMContentLoaded', () => {
  const b = document.getElementById('btnImport');
  if (b) b.addEventListener('click', () => ImportCTS.open());
});
