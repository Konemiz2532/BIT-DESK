// js/catalog.js — trang "Danh mục nhiệm vụ" (mỗi danh mục thuộc một lĩnh vực) và "Danh mục đơn vị CTS": xem / thêm / sửa; xóa chỉ quản trị viên
const Catalogs = {
  fields: {
    kind: 'fields', noun: 'danh mục nhiệm vụ', cols: 7,
    form: [['code', 'Mã danh mục *', 'text'], ['name', 'Tên danh mục', 'text'], ['duty_ids', 'Lĩnh vực *', 'duty'], ['description', 'Mô tả', 'textarea']],
    sort: (a, b) => a.id - b.id,
    text: x => `${x.code} ${x.name} ${x.description} ${x.is_default ? 'mặc định' : ''} ${(x.duties || []).map(d => d.code + ' ' + d.name).join(' ')}`,
    cells: x => `<td><span class="badge tone"${Utils.tone('field', x.code)}>${Utils.esc(x.code)}</span></td><td>${Utils.esc(x.name)}</td>
      <td>${x.is_default ? '<span class="badge s-ok" title="Lĩnh vực nào cũng có">Mặc định — mọi lĩnh vực</span>' : (x.duties || []).length ? x.duties.map(d => `<span class="badge duty" title="${Utils.esc(d.name)}">${Utils.esc(d.code)}</span>`).join(' ') : '<span class="badge s-warn" title="Chỉ quản trị viên thấy">Chưa gắn lĩnh vực</span>'}</td>
      <td>${Utils.esc(x.description)}</td>`,
    confirmDelete: x => x.used
      ? `Có ${x.used} nhiệm vụ đang dùng danh mục "${x.code}".\nXóa sẽ chuyển các nhiệm vụ đó về "Chưa chọn". Tiếp tục?`
      : `Xóa danh mục nhiệm vụ "${x.code}"?`,
    hint: () => 'Đổi mã sẽ cập nhật luôn các nhiệm vụ đang dùng danh mục này. Một danh mục có thể thuộc nhiều lĩnh vực; danh mục mặc định (lĩnh vực nào cũng có) và danh mục dùng chung với lĩnh vực bạn không phụ trách thì chỉ quản trị viên sửa được.'
  },
  units: {
    kind: 'units', noun: 'đơn vị', cols: 4,
    form: [['name', 'Tên đơn vị *', 'text']],
    sort: (a, b) => a.name.localeCompare(b.name, 'vi'),
    text: x => x.name,
    cells: x => `<td>${Utils.esc(x.name)}</td>`,
    confirmDelete: x => x.used
      ? `Có ${x.used} chứng thư đang thuộc "${x.name}".\nXóa chỉ bỏ đơn vị khỏi danh mục gợi ý, các chứng thư vẫn giữ nguyên tên đơn vị. Tiếp tục?`
      : `Xóa đơn vị "${x.name}" khỏi danh mục?`,
    hint: x => x && x.used ? `Đổi tên sẽ cập nhật tên đơn vị trên ${x.used} chứng thư đang dùng.` : 'Đơn vị gõ mới khi thêm chứng thư cũng tự được thêm vào đây.'
  }
};

class CatalogPage {
  constructor(api, c) { this.api = api; this.c = c; this.rows = []; this.page = 1; this.bound = false; }

  async load() {
    try {
      this.rows = (await this.api.list(this.c.kind)).sort(this.c.sort);
      if (this.c.kind === 'fields') this.duties = await this.api.list('duties'); // lĩnh vực được chọn: admin = tất cả, người khác = lĩnh vực mình phụ trách
      if (this.c.kind === 'fields') this.api.applyFields(this.rows); // cập nhật màu/danh sách dùng chung
      this.render(); this.bind(); Utils.showError('');
    } catch (err) {
      console.error(err);
      Utils.showError('Lỗi tải danh mục: ' + err.message);
    }
  }

  render(resetPage = false) {
    if (resetPage) this.page = 1;
    const $ = id => document.getElementById(id), q = Utils.fold($('catSearch').value);
    const f = this.rows.filter(x => !q || Utils.fold(this.c.text(x)).includes(q)), pg = Utils.paginate(f, this.page, Utils.pageSize());
    this.page = pg.page;
    const no = new Map(this.rows.map((x, i) => [x.id, i + 1]));
    document.querySelector('#catTable tbody').innerHTML = pg.items.length ? pg.items.map(x => `
      <tr data-id="${x.id}"><td>${no.get(x.id)}</td>${this.c.cells(x)}<td class="c">${x.used}</td>
      <td class="actions">${x.editable === false ? '' : '<button class="icon-act" data-act="edit" title="Sửa"><i class="fa-solid fa-pen"></i></button>'}
        <button class="icon-act danger admin-only" data-act="del" title="Xóa (chỉ quản trị viên)"><i class="fa-solid fa-trash"></i></button></td></tr>`).join('')
      : `<tr><td colspan="${this.c.cols}" class="empty">Không có ${this.c.noun} nào</td></tr>`;
    $('catTotal').textContent = `Tổng: ${f.length}` + (f.length !== this.rows.length ? ` (lọc từ ${this.rows.length})` : '');
    Utils.pager($('catPager'), pg.page, pg.pages, p => { this.page = p; this.render(); });
  }

  bind() {
    if (this.bound) return; this.bound = true;
    const $ = id => document.getElementById(id);
    document.querySelector('#catTable tbody').addEventListener('click', ev => {
      const b = ev.target.closest('[data-act]'); if (!b) return;
      const x = this.rows.find(r => r.id === +b.closest('tr').dataset.id);
      if (b.dataset.act === 'edit') this.open(x); else this.remove(x);
    });
    $('catAdd').addEventListener('click', () => this.open());
    $('catSearch').addEventListener('input', () => this.render(true));
  }

  open(x) {
    const d = document.getElementById('catDialog'), v = x || {}, e = Utils.esc;
    const admin = document.body.classList.contains('is-root') || CONFIG.DEMO, duties = this.duties || []; // danh mục mặc định: chỉ quản trị hệ thống
    const mine = new Set(x ? (x.duties || []).map(d => d.id) : duties.length === 1 ? [duties[0].id] : []);
    const input = ([k, label, type]) => type === 'duty'
      ? `${admin ? `<label class="wide def-chk"><input type="checkbox" name="is_default"${x && x.is_default ? ' checked' : ''}>
        <span><b>Dùng cho mọi lĩnh vực (danh mục mặc định)</b><small>Lĩnh vực nào cũng có, kể cả lĩnh vực tạo sau — bật thì không cần chọn lĩnh vực bên dưới</small></span></label>` : ''}
        <fieldset class="wide duty-pick"><legend>${label}</legend>${duties.map(d => `<label class="chk" title="${e(d.name)}"><input type="checkbox" name="${k}" value="${d.id}"${mine.has(d.id) ? ' checked' : ''}>
          <b>${e(d.code)}</b> ${e(d.name)}</label>`).join('') || `<span class="muted-s">${admin ? 'Chưa có lĩnh vực nào (tạo ở Quản trị → Lĩnh vực).' : 'Bạn chưa được phân lĩnh vực nào nên chưa thêm được danh mục.'}</span>`}</fieldset>`
      : type === 'textarea'
      ? `<label class="wide">${label}<textarea name="${k}" rows="3">${e(v[k] || '')}</textarea></label>`
      : `<label class="wide">${label}<input name="${k}" type="text" value="${e(v[k] || '')}"${label.includes('*') ? ' required' : ''}></label>`;
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button>
      <form><h3>${x ? 'Sửa' : 'Thêm'} ${this.c.noun}</h3><div class="form-grid">${this.c.form.map(input).join('')}</div>
      <p class="hint"><i class="fa-solid fa-circle-info"></i> ${e(this.c.hint(x))}</p>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn">Lưu</button></div></form>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    const def = d.querySelector('[name="is_default"]'), pick = d.querySelector('.duty-pick');
    if (def && pick) { const sync = () => { pick.disabled = def.checked; pick.style.opacity = def.checked ? .5 : 1; }; def.onchange = sync; sync(); }
    d.querySelector('form').onsubmit = async ev => {
      ev.preventDefault();
      const fd = new FormData(ev.target), data = Object.fromEntries(fd);
      if (this.c.kind === 'fields') {
        data.duty_ids = fd.getAll('duty_ids').map(Number);
        if (admin) data.is_default = fd.has('is_default'); else delete data.is_default;
        if (!data.duty_ids.length && !data.is_default && !CONFIG.DEMO) return Dlg.alert('Hãy tick ít nhất một lĩnh vực (hoặc đánh dấu Mặc định cho mọi lĩnh vực).');
        if (data.is_default) delete data.duty_ids; // mặc định: giữ nguyên các lĩnh vực đã tick trước đó (bỏ đánh dấu mặc định thì dùng lại)
      }
      try { await this.api.save(this.c.kind, x ? x.id : null, data); d.close(); await this.load(); }
      catch (err) { Dlg.alert('Không lưu được: ' + err.message); }
    };
    d.showModal();
  }

  async remove(x) {
    if (!await Dlg.confirm(this.c.confirmDelete(x))) return;
    try { await this.api.remove(this.c.kind, x.id); await this.load(); }
    catch (err) { Utils.showError('Không xóa được: ' + err.message); }
  }
}
