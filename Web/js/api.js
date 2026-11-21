// js/api.js — gọi API của server (server/server.js). Mở bằng file:// thì dùng dữ liệu mẫu trong bộ nhớ.
class Api {
  constructor() { this._demo = null; }

  async req(method, url, body, raw, retried) {
    const bin = !!body && body.byteLength !== undefined; // file nhị phân (Excel) hoặc JSON
    // X-Requested-With: server dùng để chặn yêu cầu giả mạo từ trang web khác (CSRF). Đăng nhập bằng cookie phiên (HttpOnly), không còn mật khẩu quản trị
    const headers = { 'Content-Type': bin ? 'application/octet-stream' : 'application/json', 'X-Requested-With': 'qlcv' };
    if (typeof SessionGuard !== 'undefined' && SessionGuard.active()) headers['X-Activity'] = '1'; // vừa thao tác → server gia hạn phiên (tự làm mới định kỳ thì không)
    // Lần 318: chỉ các trang DỮ LIỆU (app.js đưa cho chúng bản api có swr = true) mới dùng bản nhớ; trang Cài đặt / Quản trị / Tin nhắn… gọi như cũ
    const swr = method === 'GET' && !raw && !!this.swr && Api.cacheable(url);
    if (method === 'GET') { if (this.swr) Api.note(url); } else Api.clear();   // ghi / sửa dữ liệu: bỏ mọi bản tải trước + bản nhớ (có thể đã cũ)
    if (swr) {   // đã có bản nhớ: trang dựng NGAY bằng dữ liệu lần trước, bản mới hỏi ngầm; có khác thì trang tự làm mới (xem Api.revalidate)
      const h = Api.hit(url);
      if (h) { if (h.stale) Api.revalidate(url, document.body.dataset.page); try { return JSON.parse(h.text); } catch { /* bản nhớ hỏng: hỏi lại bên dưới */ } }
    }
    const res = await (method === 'GET' && Api.take(url) || fetch(CONFIG.API_BASE + url, { method, headers, cache: 'no-store', body: bin ? body : body ? JSON.stringify(body) : undefined }));
    if (method !== 'GET') Api.clear();   // xong thao tác ghi: bỏ lần nữa (một yêu cầu GET chạy song song lúc đang ghi có thể vừa nhớ dữ liệu cũ)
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
    const text = await res.text().catch(() => ''); let data = {}; try { data = JSON.parse(text); } catch { /* không phải JSON: như cũ → {} */ }
    if (swr && res.ok) Api.store(url, text);
    if (!res.ok) throw new Error(data.error || `Lỗi máy chủ (${res.status})`);
    return data;
  }

  // ===== Lần 316: TẢI TRƯỚC dữ liệu khi chuyển trang (SPA) =====
  // Mỗi trang QLCV nhớ các API GET nó gọi trong ~2 giây đầu sau khi dựng (Api.watch — app.js gọi lúc mount). Lần sau ngón tay vừa CHẠM xuống mục menu / thanh tab của trang đó,
  // spa.js gọi Api.prefetch(trang) → các API đó được hỏi ngay, trước cả lúc nhả tay; trang mới dựng xong gọi đúng địa chỉ đó thì dùng luôn kết quả đang về (Api.take).
  // Kết quả tải trước chỉ dùng MỘT lần và trong 8 giây (không phải bộ nhớ đệm dữ liệu); có thao tác ghi (POST / PATCH / DELETE) thì bỏ hết. Không tải trước tin nhắn (/api/chat/).
  static pre = new Map();          // url → { at, p: Promise<Response> }
  static learned = (() => { try { return new Map(Object.entries(JSON.parse(localStorage.getItem('qlcv_api_learn')) || {})); } catch { return new Map(); } })();   // trang → [url] (nhớ cả qua các lần mở app)
  static rec = null;               // { page, until, list }
  static HDR = { 'Content-Type': 'application/json', 'X-Requested-With': 'qlcv' };
  static note(url) {
    const r = Api.rec; if (r && performance.now() < r.until && Api.cacheable(url) && !r.list.includes(url)) r.list.push(url);
  }
  static watch(page) {
    const r = Api.rec = { page, until: performance.now() + 2000, list: [] };
    setTimeout(() => { if (!r.list.length) return; Api.learned.set(r.page, r.list.slice(0, 8)); try { localStorage.setItem('qlcv_api_learn', JSON.stringify(Object.fromEntries(Api.learned))); } catch { /* chế độ riêng tư: bỏ qua */ } }, 2100);
  }
  static take(url) { const x = Api.pre.get(url); if (!x) return null; Api.pre.delete(url); return performance.now() - x.at < 8000 ? x.p : null; }
  static prefetch(page) {   // chạm xuống mục menu / tab: hỏi trước dữ liệu trang đó (kết quả dùng đúng 1 lần, xem take)
    if (CONFIG.DEMO) return;
    Api.urls(page).forEach(url => {
      const x = Api.pre.get(url); if (x && performance.now() - x.at < 3000) return;
      const p = fetch(CONFIG.API_BASE + url, { headers: Api.HDR, cache: 'no-store' });
      p.catch(() => {}); Api.pre.set(url, { at: performance.now(), p });
    });
  }

  // ===== Lần 318: BẢN NHỚ DỮ LIỆU — chuyển tab hiện NGAY dữ liệu lần trước, bản mới hỏi ngầm (như app gốc; QLTS / QLCT / QLHTTT vốn một trang nên không phải hỏi lại) =====
  // Chỉ các trang dữ liệu (nhiệm vụ, tổng quan, tới hạn, lịch, nhắc việc, gói thầu, phiếu, danh mục) và chỉ trong ~4 giây đầu sau khi chuyển tab bằng SPA (Api.begin, app.js):
  // yêu cầu GET nào đã có bản nhớ (dưới 10 phút) → trả luôn bản nhớ, đồng thời hỏi bản mới; bản mới KHÁC thì phát làm mới trang (PageMount.refresh) — trang dựng bằng code bình thường nên mọi nút
  // vẫn chạy đúng, không có khối giao diện "đông cứng". Mỗi địa chỉ chỉ được trả bản cũ MỘT lần mỗi lần chuyển tab; lần mở trang đầy đủ, tự làm mới định kỳ, nút Làm mới → luôn hỏi mới.
  // Bản nhớ chỉ nằm trong bộ nhớ của tab (đóng / tải lại là mất); không lưu tin nhắn / tài khoản; có thao tác ghi (POST / PATCH / DELETE) thì xóa sạch.
  static cache = new Map();        // url → { at, text }
  static swrUntil = 0; static swrSeen = new Set(); static dirty = false; static dirtyT = 0;
  static cacheable(url) { return !/^\/api\/(chat|auth)\//.test(url); }
  static begin() { Api.swrUntil = performance.now() + 4000; Api.swrSeen = new Set(); }   // app.js: vừa dựng trang bằng SPA
  static clear() { Api.cache.clear(); Api.pre.clear(); Api.dirty = false; }
  static store(url, text) {
    if (!Api.cacheable(url)) return;
    Api.cache.delete(url); Api.cache.set(url, { at: performance.now(), text });
    if (Api.cache.size > 80) Api.cache.delete(Api.cache.keys().next().value);
  }
  /** { text, stale } hoặc null. Dưới 1,5 giây = vừa lấy xong (không hỏi lại); cũ hơn: chỉ trả trong cửa sổ chuyển tab, 1 lần / địa chỉ */
  static hit(url) {
    const c = Api.cache.get(url); if (!c) return null;
    const age = performance.now() - c.at;
    if (age < 1500) return { text: c.text, stale: false };
    if (performance.now() < Api.swrUntil && !Api.swrSeen.has(url) && age < 600000) { Api.swrSeen.add(url); return { text: c.text, stale: true }; }
    return null;
  }
  /** Hỏi bản mới ngầm; khác bản nhớ thì (sau 150 ms gom các địa chỉ cùng về) làm mới trang đang mở — nếu người dùng chưa sang trang khác */
  static async revalidate(url, page) {
    try {
      const res = await (Api.take(url) || fetch(CONFIG.API_BASE + url, { headers: Api.HDR, cache: 'no-store' }));
      if (!res.ok) return;
      const text = await res.text(), old = Api.cache.get(url);
      Api.store(url, text);
      if (old && old.text === text) return;
      Api.dirty = true; clearTimeout(Api.dirtyT);
      Api.dirtyT = setTimeout(() => { if (!Api.dirty) return; Api.dirty = false; if (document.body.dataset.page === page && window.PageMount) window.PageMount.refresh(); }, 150);
    } catch { /* mất mạng: trang đã hiện bản nhớ, lần tự làm mới sau sẽ cập nhật */ }
  }
  /** Địa chỉ API của một trang: đã học (lần mở trước) hoặc mặc định cho 3 trang dùng TaskTracker — để lần đầu mở app cũng tải sẵn được */
  static urls(page) {
    const l = Api.learned.get(page); if (l && l.length) return l;
    let s = {}; try { s = JSON.parse(sessionStorage.getItem('taskScope')) || {}; } catch { /* mặc định */ }
    const base = ['/api/fields', '/api/tasks/people'];
    if (page === 'index.html') return [...base, '/api/tasks/summary'];
    if (page === 'soon.html') return [...base, '/api/tasks/due'];
    if (page === 'tasks.html') {
      const qs = new URLSearchParams(Object.entries({ page: 1, size: typeof Utils !== 'undefined' ? Utils.pageSize() : 20, dept: s.dept || '', owner: s.owner || '' }).filter(([, v]) => v !== '' && v != null)).toString();
      return [...base, '/api/tasks/page?' + qs, '/api/tasks/meta'];
    }
    return [];
  }
  /** Lúc rảnh: tải sẵn dữ liệu của các trang khác vào bản nhớ → lần đầu bấm sang cũng hiện ngay (spa.js gọi sau khi mở trang ~3 giây, và khi quay lại app) */
  static warm(page) {
    if (CONFIG.DEMO) return;
    Api.urls(page).forEach(url => {
      const c = Api.cache.get(url); if (c && performance.now() - c.at < 20000) return;
      fetch(CONFIG.API_BASE + url, { headers: Api.HDR, cache: 'no-store' }).then(r => r.ok ? r.text() : null).then(t => { if (t != null) Api.store(url, t); }).catch(() => {});
    });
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
      departmentId: r.department_id || null, departmentName: r.department_name || '', assignedBy: r.assigned_by_name || '', trip: r.trip || null, startRaw: r.start_date || '', deadlineRaw: r.deadline || '', task: r.task, priority: r.priority, field: r.field, basis: r.basis || '', result: r.result || '', note: r.note || '',
      reject: !!r.reject, done: !!r.done, progress: r.progress || 0, files: r.files || [],
      review: r.review || '', claimKind: r.claim_kind || '', doneKind: r.done_kind || '', reviewNote: r.review_note || '', confirmedBy: r.confirmed_by_name || '', doneAt: r.done_at || 0, reviewers: r.reviewers || [],
      canReport: !!r.can_report, canReview: !!r.can_review, canReopen: !!r.can_reopen, canWithdraw: !!r.can_withdraw,   // Lần 253: báo hoàn thành → cấp trên gần nhất xác nhận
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
        reject: !!reject, done: done === 1 || done === 2, doneKind: done === 2 ? 'late' : done === 1 ? 'ontime' : '', review: done === 3 ? 'pending' : '', progress: progress || 0, startRaw: s, deadlineRaw: d, start: Utils.parseDate(s), deadline: Utils.parseDate(d), dlHour: h || 17 };
      for (let i = 0; i < n; i++) out.push({ ...t, id: -(out.length + 1) });
    }
    return out;
  }
  /** Những người có nhiệm vụ trong phạm vi xem: [{ key, name, departmentId, departmentName }] (cho bộ lọc phòng / cá nhân) */
  async taskPeople() { return CONFIG.DEMO ? [] : this.req('GET', '/api/tasks/people'); }
  /** Thêm nhiệm vụ trên web: { canCreate, assignees: [{ id, name, departmentName }], source: 'sheet' | 'web' } */
  async taskMeta() { return CONFIG.DEMO ? { canCreate: false, assignees: [] } : this.req('GET', '/api/tasks/meta'); }
  async createTask(d) { return this.req('POST', '/api/tasks', d); }
  /** Hoàn thành nhiệm vụ web: report {kind} (chủ trì) · withdraw · review {action: accept | adjust {kind} | return {note} | reopen {note}} (cấp trên gần nhất) → dòng nhiệm vụ mới */
  async taskFlow(id, step, body = {}) { return this.req('POST', `/api/tasks/${id}/${step}`, body); }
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
}
