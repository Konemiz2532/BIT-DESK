// js/api.js — gọi API của server (server/server.js). Mở bằng file:// thì dùng dữ liệu mẫu trong bộ nhớ.
class Api {
  constructor() { this._demo = null; }

  async req(method, url, body, raw, retried) {
    const bin = !!body && body.byteLength !== undefined; // file nhị phân (Excel) hoặc JSON
    // X-Requested-With: server dùng để chặn yêu cầu giả mạo từ trang web khác (CSRF). Đăng nhập bằng cookie phiên (HttpOnly), không còn mật khẩu quản trị
    const headers = { 'Content-Type': bin ? 'application/octet-stream' : 'application/json', 'X-Requested-With': 'qlcv' };
    if (typeof SessionGuard !== 'undefined' && SessionGuard.active()) headers['X-Activity'] = '1'; // vừa thao tác → server gia hạn phiên (tự làm mới định kỳ thì không)
    const res = await fetch(CONFIG.API_BASE + url, { method, headers, cache: 'no-store', body: bin ? body : body ? JSON.stringify(body) : undefined });
    if (res.status === 401) return this.toLogin('login.html?expired=1'); // hết phiên / chưa đăng nhập: đăng nhập lại thì về Tổng quan
    if (res.status === 403) { // tài khoản đang phải đổi mật khẩu → chuyển sang trang đổi; các 403 khác (không đủ quyền) hiện lỗi như bình thường
      const d = await res.clone().json().catch(() => ({}));
      if (d.code === 'MUST_CHANGE_PASSWORD') return this.toLogin('change-password.html?next=');
      if (d.code === 'KEY_REQUIRED' && !retried) { // cần admin_key (mật khẩu thiết bị, xuất biên bản, import) → hỏi rồi thử lại một lần
        if (await KeyGate.prompt()) return this.req(method, url, body, raw, true);
        throw new Error('Cần nhập admin_key để thực hiện thao tác này.');
      }
    }
    if (res.ok && raw) return res; // tải file (biên bản .docx)
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Lỗi máy chủ (${res.status})`);
    return data;
  }

  /** Chuyển sang trang đăng nhập / đổi mật khẩu rồi dừng thao tác đang làm */
  toLogin(prefix) {
    const page = location.pathname.split('/').pop() || 'index.html', url = prefix.endsWith('next=') ? prefix + encodeURIComponent(page) : prefix;
    if (!this._redirecting) { this._redirecting = true; location.replace(url); }
    return new Promise(() => {}); // không bao giờ trả về: trang đang được chuyển đi
  }
  /** Tài khoản đang đăng nhập: { id, username, fullName, email, role: admin|specialist|dept_lead|unit_lead|sub_lead, duties: [{ id, code, name }] } */
  async me() { return (await this.req('GET', '/api/auth/me')).user; }
  async logout() { try { await this.req('POST', '/api/auth/logout', {}); } catch {} location.replace('login.html?out=1'); }

  // ===== Nhiệm vụ: nội dung cập nhật tự động. Ưu tiên, Danh mục (field), Reject sửa được trên web =====
  /** due = true: chỉ nhiệm vụ chưa xong sắp đến hạn / quá hạn (trang Nhiệm vụ tới hạn) */
  async getTaskTracker(due = false) {
    if (CONFIG.DEMO) {
      this._tasks ||= Mock.tasks().map((t, i) => ({ ...t, id: i + 1 }));
      return this._tasks.map(t => ({ ...t }));
    }
    return (await this.req('GET', due ? '/api/tasks/due' : '/api/tasks')).map(Api.task);
  }
  /** Một dòng nhiệm vụ của server → dạng dùng trên web */
  static task(r) {
    return { id: r.id, stt: r.stt, owner: r.owner || '', editable: r.editable !== false, deletable: !!r.deletable, source: r.source || 'sheet', ownerId: r.owner_id || null,
      departmentId: r.department_id || null, departmentName: r.department_name || '', assignedBy: r.assigned_by_name || '', startRaw: r.start_date || '', deadlineRaw: r.deadline || '', task: r.task, priority: r.priority, field: r.field, basis: r.basis || '', result: r.result || '', note: r.note || '',
      reject: !!r.reject, done: !!r.done, progress: r.progress || 0, files: r.files || [],
      start: Utils.parseDate(r.start_date), deadline: Utils.parseDate(r.deadline), dlHour: r.dl_hour || 17 };
  }
  /** Trang Nhiệm vụ: một trang đã lọc / sắp xếp ở server. o = { page, size, q, field, status, dept, owner, task } →
   *  { items, total, scopeTotal, page, pages, noOf: Map(id → STT hiển thị), multi, mixed, depts: [[id, tên]], open } */
  async taskPage(o) {
    const qs = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)).toString(), r = await this.req('GET', '/api/tasks/page?' + qs);
    return { ...r, items: r.items.map(Api.task), open: r.open ? Api.task(r.open) : null, noOf: new Map(Object.entries(r.noOf).map(([k, v]) => [+k, v])) };
  }
  /** Trang Tổng quan: bản gọn (/api/tasks/summary — chỉ trường để đếm, dòng giống nhau gộp kèm số lượng) bung lại thành từng nhiệm vụ
   *  cùng dạng getTaskTracker (không có nội dung, căn cứ, kết quả, ghi chú, file) → thống kê, biểu đồ, bộ lọc phòng / người giữ nguyên cách tính */
  async getTaskSummary() {
    if (CONFIG.DEMO) return this.getTaskTracker();
    const { owners, depts, rows } = await this.req('GET', '/api/tasks/summary'), out = [];
    for (const [o, web, dep, priority, field, reject, done, progress, s, d, h, n] of rows) {
      const t = { owner: owners[o] || '', source: web ? 'web' : 'sheet', departmentId: dep || null, departmentName: dep ? depts[dep] || '' : '', priority, field,
        reject: !!reject, done: !!done, progress: progress || 0, startRaw: s, deadlineRaw: d, start: Utils.parseDate(s), deadline: Utils.parseDate(d), dlHour: h || 17 };
      for (let i = 0; i < n; i++) out.push({ ...t, id: -(out.length + 1) });
    }
    return out;
  }
  /** Những người có nhiệm vụ trong phạm vi xem: [{ key, name, departmentId, departmentName }] (cho bộ lọc phòng / cá nhân) */
  async taskPeople() { return CONFIG.DEMO ? [] : this.req('GET', '/api/tasks/people'); }
  /** Thêm nhiệm vụ trên web: { canCreate, assignees: [{ id, name, departmentName }], source: 'sheet' | 'web' } */
  async taskMeta() { return CONFIG.DEMO ? { canCreate: false, assignees: [] } : this.req('GET', '/api/tasks/meta'); }
  async createTask(d) { return this.req('POST', '/api/tasks', d); }
  async deleteTask(id) { return this.req('DELETE', `/api/tasks/${id}`); }
  async taskTrash() { return CONFIG.DEMO ? [] : this.req('GET', '/api/tasks/trash'); }
  async restoreTask(id) { return this.req('POST', `/api/tasks/${id}/restore`, {}); }
  /** Đính kèm một file (File của ô chọn file) vào Ghi chú / Kết quả của nhiệm vụ web */
  async uploadTaskFile(id, slot, file) { return this.req('POST', `/api/tasks/${id}/files?slot=${slot}&name=${encodeURIComponent(file.name)}`, await file.arrayBuffer()); }
  async deleteFile(id) { return this.req('DELETE', `/api/files/${id}`); }
  async updateTask(id, d) {
    if (!CONFIG.DEMO) return this.req('PATCH', `/api/tasks/${id}`, d);
    Object.assign(this._tasks.find(x => x.id === id), d); return {};
  }
  /** Nạp danh mục nhiệm vụ (chỉ những danh mục được thấy) vào CONFIG.FIELDS (+ màu theo id) */
  async loadFields() { this.applyFields(await this.list('fields')); }
  applyFields(list) {
    CONFIG.FIELDS = list.map(f => [f.code, f.name, f.description, f.id]);
    CONFIG.TONES.field = Object.fromEntries(list.map(f => [f.code, (f.id * 137.508) % 360])); // góc vàng: các màu luôn tách biệt, không đổi khi xóa mục khác
  }

  // ===== Danh mục: danh mục nhiệm vụ ('fields'), đơn vị quản lý CTS ('units'); lĩnh vực ('duties', chỉ đọc) =====
  async list(kind) {
    if (!CONFIG.DEMO) return this.req('GET', `/api/${kind}`);
    if (kind === 'duties') return []; // chế độ mẫu: không có lĩnh vực, danh mục nào cũng là chung
    const st = this._cat ||= { fields: CONFIG.FIELDS_DEMO.map(([code, name], i) => ({ id: i + 1, code, name, description: '' })), units: null };
    if (!st.units) st.units = [...new Set((await this.getCTS()).map(r => r.manager).filter(Boolean))].map((name, i) => ({ id: i + 1, name }));
    const tasks = kind === 'fields' ? await this.getTaskTracker() : [], cts = kind === 'units' ? await this.getCTS() : [];
    return st[kind].map(x => ({ ...x, used: kind === 'fields' ? tasks.filter(t => t.field === x.code).length : cts.filter(c => c.manager === x.name).length }));
  }
  async save(kind, id, d) { // id = null: thêm mới
    if (!CONFIG.DEMO) return id ? this.req('PATCH', `/api/${kind}/${id}`, d) : this.req('POST', `/api/${kind}`, d);
    await this.list(kind); const arr = this._cat[kind], key = kind === 'fields' ? 'code' : 'name', val = String(d[key] ?? '').trim();
    if (!val) throw new Error('Không được để trống');
    if (arr.some(x => x.id !== id && x[key].toLowerCase() === val.toLowerCase())) throw new Error('Đã có mục trùng: ' + val);
    d = { ...d, [key]: val };
    if (!id) { const x = { id: Math.max(0, ...arr.map(a => a.id)) + 1, ...d }; arr.push(x); return x; }
    const x = arr.find(a => a.id === id);
    if (kind === 'fields' && d.code !== x.code) (this._tasks || []).forEach(t => { if (t.field === x.code) t.field = d.code; });
    if (kind === 'units' && d.name !== x.name) (this._demo || []).forEach(r => { if (r.manager === x.name) r.manager = d.name; });
    return Object.assign(x, d);
  }
  async remove(kind, id) {
    if (!CONFIG.DEMO) return this.req('DELETE', `/api/${kind}/${id}`);
    await this.list(kind); const x = this._cat[kind].find(a => a.id === id);
    if (kind === 'fields') (this._tasks || []).forEach(t => { if (t.field === x.code) t.field = ''; });
    this._cat[kind] = this._cat[kind].filter(a => a.id !== id); return {};
  }
  _ensureUnit(m) { // giống server: gõ tự do đơn vị chưa có thì tự thêm vào danh mục
    const u = this._cat && this._cat.units;
    if (m && u && !u.some(x => x.name.toLowerCase() === m.toLowerCase())) u.push({ id: Math.max(0, ...u.map(a => a.id)) + 1, name: m });
  }

  async syncTasks() { return CONFIG.DEMO ? null : this.req('POST', '/api/sync/tasks'); } // { tasks: số nhiệm vụ }

  /** Xuất biên bản: server điền file mẫu .docx rồi trả về, trình duyệt tải xuống.
   *  Thiết bị chưa có ngày bàn giao được tự điền ngày hôm nay vào DB. Trả về { name, filled }. */
  async exportMinutes(code, rows) {
    if (CONFIG.DEMO) { // chế độ mẫu (mở file, chưa có server): bản .doc tạm
      const today = Utils.iso(new Date()), blank = rows.filter(r => !r.handover);
      await this.getCTS(); blank.forEach(r => { const x = this._demo.find(y => y.id === r.id); if (x) x.handover = today; });
      return { name: Minutes.exportDoc(code, rows), filled: blank.length };
    }
    const res = await this.req('POST', '/api/minutes/export', { code, ids: rows.map(r => r.id) }, true);
    const m = /filename\*=UTF-8''([^;]+)/i.exec(res.headers.get('Content-Disposition') || '');
    const name = m ? decodeURIComponent(m[1]) : `BB_${code}.docx`, a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob()); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    return { name, filled: +res.headers.get('X-Handover-Filled') || 0 };
  }

  /** Import file Excel (ArrayBuffer): mode 'preview' = xem trước, 'apply' = ghi vào danh sách chờ cấp phát */
  async importCTS(buf, mode) {
    if (CONFIG.DEMO) throw new Error('Cần chạy server (npm start) để import file Excel.');
    return this.req('POST', `/api/import/cts?mode=${mode}`, buf);
  }

  // ===== Gói thầu (trang Quản lý gói thầu): chỉ chạy khi có server =====
  async packagesMeta() { return CONFIG.DEMO ? { departments: [], seeAll: true, chooseDept: true, departmentId: null } : this.req('GET', '/api/packages/meta'); }
  async getPackages() { return CONFIG.DEMO ? [] : this.req('GET', '/api/packages'); }
  async savePackage(id, d) {
    if (CONFIG.DEMO) throw new Error('Cần chạy server (npm start) để lưu gói thầu.');
    return id ? this.req('PATCH', `/api/packages/${id}`, d) : this.req('POST', '/api/packages', d);
  }
  async deletePackage(id) { return this.req('DELETE', `/api/packages/${id}`); }
  /** Đợt thanh toán: pid = null → thêm mới; d = null → xóa. Trả về gói thầu sau khi sửa */
  async savePayment(id, pid, d) {
    const u = `/api/packages/${id}/payments` + (pid ? '/' + pid : '');
    return d ? this.req(pid ? 'PATCH' : 'POST', u, d) : this.req('DELETE', u);
  }

  // ===== Chứng thư số: thêm / sửa / xóa =====
  async getCTS() {
    if (!CONFIG.DEMO) return this.req('GET', '/api/cts');
    this._demo ||= Mock.cts().map((r, i) => ({ ...r, id: i + 1, received: Utils.iso(r.received), handover: Utils.iso(r.handover) }));
    return this._demo.map(r => ({ ...r }));
  }
  async createCTS(d) {
    if (!CONFIG.DEMO) return this.req('POST', '/api/cts', d);
    await this.getCTS();
    const r = { ...d, id: Math.max(0, ...this._demo.map(x => x.id)) + 1 };
    this._demo.push(r); this._ensureUnit(d.manager); return { ...r };
  }
  async updateCTS(id, d) {
    if (!CONFIG.DEMO) return this.req('PATCH', `/api/cts/${id}`, d);
    Object.assign(this._demo.find(x => x.id === id), d); this._ensureUnit(d.manager); return {};
  }
  async deleteCTS(id) {
    if (!CONFIG.DEMO) return this.req('DELETE', `/api/cts/${id}`);
    this._demo = this._demo.filter(x => x.id !== id); return {};
  }
}
