// js/tasktpl.js — "Mẫu & lặp lại" trên trang Nhiệm vụ (Lần 207). Mẫu CÁ NHÂN: dùng ngay (tạo nhiệm vụ của mình) hoặc đặt lặp hằng tuần / hằng tháng (máy chủ tự tạo, báo qua Thông báo). API: /api/task-templates (Server/taskx.js).
(() => {
  const DOW = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
  let api, e = s => s, dlg, list = [];
  const when = t => t.repeat === 'weekly' ? `Hằng tuần · ${DOW[t.dow]}` : t.repeat === 'monthly' ? `Hằng tháng · ngày ${t.dom}` : 'Không lặp (chỉ dùng thủ công)';
  const nextTxt = t => t.repeat === 'none' || !t.active ? '' : t.next_run ? ` · lần tới ${t.next_run.split('-').reverse().join('/')}` : '';
  async function reload() { list = await api.req('GET', '/api/task-templates'); }
  function main() {
    dlg.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button><h3><i class="fa-solid fa-clone"></i> Mẫu &amp; nhiệm vụ lặp lại</h3>
      <p class="muted-s">Mẫu của riêng bạn. "Tạo ngay" tạo một nhiệm vụ mới từ mẫu; mẫu đặt lặp thì máy chủ tự tạo đúng kỳ (kèm việc con) và báo cho bạn.</p>
      <div class="tp-list">${list.map(t => `<div class="tp-item" data-id="${t.id}"><div class="grow"><b>${e(t.name)}</b>${t.active ? '' : ' <span class="muted-s">(tạm dừng)</span>'}<small>${e(when(t))}${nextTxt(t)} · hạn sau ${t.offset_days} ngày${t.checklist.length ? ` · ${t.checklist.length} việc con` : ''}</small></div>
        <button type="button" class="btn small" data-use>Tạo ngay</button><button type="button" class="btn ghost small" data-edit aria-label="Sửa mẫu"><i class="fa-solid fa-pen"></i></button><button type="button" class="btn ghost small" data-del aria-label="Xóa mẫu"><i class="fa-solid fa-trash"></i></button></div>`).join('') || '<p class="muted-s">Chưa có mẫu nào.</p>'}</div>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Đóng</button><button type="button" class="btn" data-new><i class="fa-solid fa-plus"></i> Thêm mẫu</button></div>`;
    dlg.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => dlg.close(); });
    dlg.querySelector('[data-new]').onclick = () => form(null);
    dlg.querySelectorAll('.tp-item').forEach(row => {
      const t = list.find(x => x.id === +row.dataset.id);
      row.querySelector('[data-edit]').onclick = () => form(t);
      row.querySelector('[data-del]').onclick = async () => { if (!await Dlg.confirm(`Xóa mẫu "${t.name}"? Nhiệm vụ đã tạo từ mẫu vẫn giữ nguyên.`, { ok: 'Xóa' })) return; try { await api.req('DELETE', '/api/task-templates/' + t.id); await reload(); main(); } catch (er) { Utils.toast(er.message, 'err'); } };
      row.querySelector('[data-use]').onclick = async () => { try { const r = await api.req('POST', `/api/task-templates/${t.id}/use`, {}); Utils.toast('Đã tạo nhiệm vụ từ mẫu'); dlg.close(); location.href = `tasks.html?task=${r.taskId}`; } catch (er) { Dlg.alert(er.message); } };
    });
  }
  function form(t) {
    const v = t || { name: '', task: '', priority: '', field: '', basis: '', note: '', checklist: [], offset_days: 7, repeat: 'none', dow: 1, dom: 1, active: true }, opt = (arr, cur) => arr.map(([k, l]) => `<option value="${k}"${String(k) === String(cur) ? ' selected' : ''}>${e(l)}</option>`).join('');
    dlg.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button><h3>${t ? 'Sửa mẫu' : 'Thêm mẫu'}</h3>
      <form class="tp-form" novalidate>
        <label class="wide">Tên mẫu *<input name="name" value="${e(v.name)}" maxlength="120" required></label>
        <label class="wide">Nội dung nhiệm vụ *<textarea name="task" rows="2" maxlength="500" required>${e(v.task)}</textarea></label>
        <label>Mức ưu tiên<select name="priority"><option value=""></option>${opt(CONFIG.PRIORITIES.map(x => [x, x]), v.priority)}</select></label>
        <label>Danh mục<input name="field" value="${e(v.field)}" maxlength="40" placeholder="Mã danh mục, vd PhD"></label>
        <label>Hạn = ngày tạo + (ngày)<input name="offset_days" type="number" min="0" max="365" value="${v.offset_days}"></label>
        <label>Lặp lại<select name="repeat">${opt([['none', 'Không lặp'], ['weekly', 'Hằng tuần'], ['monthly', 'Hằng tháng']], v.repeat)}</select></label>
        <label data-w>Vào thứ<select name="dow">${opt(DOW.map((d, i) => [i, d]), v.dow ?? 1)}</select></label>
        <label data-m>Vào ngày (1–31)<input name="dom" type="number" min="1" max="31" value="${v.dom ?? 1}"></label>
        <label class="wide">Căn cứ<input name="basis" value="${e(v.basis)}" maxlength="500"></label>
        <label class="wide">Ghi chú<input name="note" value="${e(v.note)}" maxlength="1000"></label>
        <label class="wide">Việc con (mỗi dòng một việc)<textarea name="checklist" rows="4">${e((v.checklist || []).join('\n'))}</textarea></label>
        <label class="wide" style="grid-auto-flow:column;justify-content:start;align-items:center;gap:8px"><input type="checkbox" name="active"${v.active ? ' checked' : ''} style="min-height:20px;width:20px"> Đang bật lặp lại</label>
        <div class="form-actions wide"><button type="button" class="btn ghost" data-back>Quay lại</button><button class="btn">Lưu</button></div></form>`;
    dlg.querySelector('.dialog-x').onclick = () => dlg.close();
    dlg.querySelector('[data-back]').onclick = main;
    const f = dlg.querySelector('form'), sync = () => { f.querySelector('[data-w]').hidden = f.repeat.value !== 'weekly'; f.querySelector('[data-m]').hidden = f.repeat.value !== 'monthly'; };
    f.repeat.onchange = sync; sync();
    f.onsubmit = async ev => {
      ev.preventDefault(); const d = Object.fromEntries(new FormData(f)); d.active = f.active.checked; d.offset_days = +d.offset_days; d.dow = +d.dow; d.dom = +d.dom;
      try { await api.req(t ? 'PATCH' : 'POST', '/api/task-templates' + (t ? '/' + t.id : ''), d); await reload(); main(); Utils.toast('Đã lưu mẫu'); } catch (er) { Dlg.alert(er.message); }
    };
  }
  const bind = () => {   // chạy lúc mở trang và mỗi lần đổi trang không tải lại (spa.js: sự kiện spa:page); nút mới thì gắn lại
    const b = document.getElementById('taskTpl'); if (!b || b.dataset.bound) return; b.dataset.bound = 1; api = api || new Api(); e = Utils.esc;
    if (!dlg || !dlg.isConnected) { dlg = document.createElement('dialog'); dlg.id = 'tplDialog'; document.body.append(dlg); }
    b.addEventListener('click', async () => { try { await reload(); } catch (er) { return Dlg.alert(er.message); } main(); dlg.showModal(); });
  };
  document.addEventListener('DOMContentLoaded', bind); window.addEventListener('spa:page', bind);
})();
