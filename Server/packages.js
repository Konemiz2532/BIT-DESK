// server/packages.js — API trang Quản lý gói thầu (/api/packages/*): gói thầu + các đợt tạm ứng / thanh toán. Dùng chung nhiều phòng:
// mỗi gói thầu thuộc một phòng; admin và lãnh đạo đơn vị xem tất cả, người khác xem gói thầu của phòng mình.
// Sửa: admin hoặc người cùng phòng. Xóa: admin, lãnh đạo phòng của phòng đó hoặc người tạo.
// Cả trang chỉ dành cho admin, lãnh đạo (phòng / đơn vị) và người phụ trách lĩnh vực trong cfg.PKG_DUTIES (Kế toán, Đấu thầu);
// người có quyền xem tạm thời lĩnh vực đó chỉ xem.
const auth = require('./auth'), cfg = require('./config-server'), org = require('./org'), { adb } = auth;
const pkgOk = u => !!u && (u.role === 'root' || auth.isProvLead(u) || auth.isLead(u) || cfg.PKG_DUTIES.some(c => auth.canSee(u, c)));
const pkgWrite = u => !!u && (u.role === 'root' || auth.isLead(u) || cfg.PKG_DUTIES.some(c => auth.hasDuty(u, c)));

const TEXT = ['name', 'project', 'category', 'method', 'mode', 'contract_type', 'funding', 'est_start', 'duration', 'owner', 'code',
  'plan_doc', 'result_doc', 'winner', 'contract_no', 'note'];
const DATE = ['plan_date', 'issue_date', 'close_date', 'result_date', 'contract_date', 'contract_end', 'guarantee_end', 'accept_date', 'liquidate_date'];
const MONEY = ['price', 'win_price', 'contract_value'];
const BOOL = ['online', 'cancelled'];
const MAX_MONEY = 1e15; // số nguyên an toàn (đồng)

const isAdmin = u => u.role === 'root'; // quản trị hệ thống: mọi phòng (quản trị viên phòng: như lãnh đạo phòng — auth.isDeptLead)
const soAdm = u => auth.isSoAdmin(u);   // Lần 159: quản trị viên tổ chức quản gói thầu của MỌI phòng trong tổ chức mình (org.ok vẫn giới hạn đúng tổ chức)
const chooser = u => isAdmin(u) || soAdm(u);   // chọn / đổi phòng của gói thầu
const seeAll = u => isAdmin(u) || auth.isUnitLead(u) || soAdm(u) || auth.isProvLead(u);   // prov_lead: chỉ xem (máy chủ chặn mọi thao tác ghi ở server.js)
const canView = (u, x) => org.ok(u, x) && (seeAll(u) || (!!u.departmentId && (x.department_id === u.departmentId || (auth.isDeptLead(u) && auth.deptSubtree(u.departmentId).includes(x.department_id)))));   // Lần 139: gói thầu riêng từng tổ chức
const canEdit = (u, x) => org.ok(u, x) && auth.canWrite(u) && pkgWrite(u) && (isAdmin(u) || soAdm(u) || (!!u.departmentId && x.department_id === u.departmentId));
const canDelete = (u, x) => isAdmin(u) || (soAdm(u) && org.ok(u, x)) || (canEdit(u, x) && (x.created_by === u.id || auth.isDeptLead(u)));
const deptNames = () => new Map(auth.deptTree().map(d => [d.id, d.label]));   // tra tên theo id (mọi tổ chức); danh sách liệt kê cho người dùng dùng auth.deptTree(u)

/** Kiểm tra & chuẩn hóa dữ liệu gói thầu gửi lên (chỉ các trường có mặt). Trả về { set } hoặc { error } */
function cleanPackage(d) {
  const set = {};
  for (const k of TEXT) if (k in d) set[k] = String(d[k] ?? '').replace(k === 'note' ? /[^\S\n]+/g : /\s+/g, ' ').trim().slice(0, k === 'note' ? 4000 : 500);
  for (const k of DATE) if (k in d) {
    const v = String(d[k] ?? '').trim();
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { error: 'Ngày không hợp lệ: ' + v };
    set[k] = v;
  }
  for (const k of MONEY) if (k in d) {
    const s = String(d[k] ?? '').replace(/[^\d]/g, '');
    if (s && +s > MAX_MONEY) return { error: 'Số tiền quá lớn' };
    set[k] = s ? +s : null;
  }
  for (const k of BOOL) if (k in d) set[k] = d[k] ? 1 : 0;
  if ('year' in d) { const y = +d.year; if (d.year !== '' && d.year != null && !(Number.isInteger(y) && y >= 2000 && y <= 2100)) return { error: 'Năm kế hoạch không hợp lệ' }; set.year = d.year === '' || d.year == null ? null : y; }
  if ('name' in set && !set.name) return { error: 'Tên gói thầu không được để trống' };
  return { set };
}
function cleanPayment(d) {
  const set = {};
  if ('kind' in d) set.kind = String(d.kind ?? '').trim().slice(0, 100);
  if ('note' in d) set.note = String(d.note ?? '').trim().slice(0, 1000);
  for (const k of ['plan_date', 'paid_date']) if (k in d) {
    const v = String(d[k] ?? '').trim();
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { error: 'Ngày không hợp lệ: ' + v };
    set[k] = v;
  }
  if ('amount' in d) {
    const s = String(d.amount ?? '').replace(/[^\d]/g, '');
    if (!s || +s <= 0) return { error: 'Số tiền phải lớn hơn 0' };
    if (+s > MAX_MONEY) return { error: 'Số tiền quá lớn' };
    set.amount = +s;
  }
  return { set };
}

/** Trả true nếu đã xử lý. u = người dùng đã đăng nhập (server.js đã kiểm tra đăng nhập + CSRF). db = data.db */
async function handle(req, res, p, u, { readBody, send, db, tx }) {
  if (p !== '/api/packages' && !p.startsWith('/api/packages/')) return false;
  if (!pkgOk(u)) return send(res, 403, { error: 'Chức năng gói thầu chỉ dành cho lãnh đạo và người phụ trách lĩnh vực Kế toán, Đấu thầu.' }), true;
  const m = req.method, ok = (code, obj) => (send(res, code, obj), true), A = (action, detail) => auth.audit(u, action, detail, req);
  const get = id => db.prepare('SELECT * FROM packages WHERE id = ?').get(id);
  const out = (x, names = deptNames()) => ({ ...x, online: !!x.online, cancelled: !!x.cancelled, department_name: names.get(x.department_id) || '',
    payments: db.prepare('SELECT * FROM package_payments WHERE package_id = ? ORDER BY COALESCE(NULLIF(paid_date, \'\'), NULLIF(plan_date, \'\'), \'9999\'), id').all(x.id),
    editable: canEdit(u, x), deletable: canDelete(u, x) });

  // Danh sách phòng (lọc / chọn phòng khi thêm) + phạm vi của người đang xem
  if (p === '/api/packages/meta' && m === 'GET')
    return ok(200, { departments: auth.deptTree(u).map(({ id, name, depth, parent_id, label }) => ({ id, name, depth, parent_id, label })), seeAll: seeAll(u), chooseDept: chooser(u), departmentId: u.departmentId || null, canWrite: pkgWrite(u) && auth.canWrite(u) });

  if (p === '/api/packages' && m === 'GET') {
    const names = deptNames();
    return ok(200, db.prepare(`SELECT * FROM packages WHERE 1 = 1${org.only(u)} ORDER BY id DESC`).all().filter(x => canView(u, x)).map(x => out(x, names)));
  }

  if (p === '/api/packages' && m === 'POST') {
    if (!auth.canWrite(u) || !pkgWrite(u)) return ok(403, { error: 'Bạn chỉ có quyền xem, không được chỉnh sửa.' });
    const d = await readBody(req), r = cleanPackage(d);
    if (r.error) return ok(400, { error: r.error });
    if (!r.set.name) return ok(400, { error: 'Thiếu tên gói thầu' });
    let dept = u.departmentId || null;
    if (chooser(u) && 'department_id' in d) dept = d.department_id === '' || d.department_id == null ? null : +d.department_id;
    if (dept && !auth.isDept(dept)) return ok(400, { error: 'Phòng không hợp lệ' });
    if (dept && soAdm(u) && (auth.orgOfDept(dept) || {}).id !== org.mine(u)) return ok(400, { error: 'Chỉ chọn được phòng thuộc tổ chức của bạn.' });
    if (!dept && !chooser(u)) return ok(403, { error: 'Tài khoản của bạn chưa thuộc phòng nào nên chưa thêm được gói thầu. Nhờ quản trị viên gán phòng.' });
    const v = { ...r.set, department_id: dept, org_id: dept ? (auth.orgOfDept(dept) || {}).id : org.mine(u), created_by: u.id, created_name: u.fullName }, ks = Object.keys(v);
    const id = db.prepare(`INSERT INTO packages (${ks.join(', ')}) VALUES (${ks.map(k => '@' + k).join(', ')})`).run(v).lastInsertRowid;
    A('package_create', `#${id} ${v.name}`);
    return ok(201, out(get(id)));
  }

  const pm = p.match(/^\/api\/packages\/(\d+)(?:\/payments(?:\/(\d+))?)?$/);
  if (!pm) return ok(404, { error: 'Không có API này' });
  const cur = get(+pm[1]);
  if (!cur || !canView(u, cur)) return ok(404, { error: 'Không tìm thấy gói thầu' });
  const isPay = p.includes('/payments');

  if (!isPay) {
    if (m === 'GET') return ok(200, out(cur));
    if (m === 'PATCH') {
      if (!canEdit(u, cur)) return ok(403, { error: 'Chỉ người cùng phòng quản lý gói thầu (hoặc quản trị viên) mới sửa được.' });
      const d = await readBody(req), r = cleanPackage(d);
      if (r.error) return ok(400, { error: r.error });
      if (chooser(u) && 'department_id' in d) {
        const dept = d.department_id === '' || d.department_id == null ? null : +d.department_id;
        if (dept && !auth.isDept(dept)) return ok(400, { error: 'Phòng không hợp lệ' });
        if (dept && soAdm(u) && (auth.orgOfDept(dept) || {}).id !== org.mine(u)) return ok(400, { error: 'Chỉ chọn được phòng thuộc tổ chức của bạn.' });
        r.set.department_id = dept; r.set.org_id = dept ? (auth.orgOfDept(dept) || {}).id : cur.org_id;
      }
      const ks = Object.keys(r.set);
      if (!ks.length) return ok(400, { error: 'Không có trường nào để cập nhật' });
      db.prepare(`UPDATE packages SET ${ks.map(k => `${k} = @${k}`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = @id`).run({ ...r.set, id: cur.id });
      A('package_update', `#${cur.id} ${r.set.name || cur.name}`);
      return ok(200, out(get(cur.id)));
    }
    if (m === 'DELETE') {
      if (!canDelete(u, cur)) return ok(403, { error: 'Chỉ quản trị viên, lãnh đạo phòng hoặc người tạo mới xóa được gói thầu.' });
      tx(() => { db.prepare('DELETE FROM package_payments WHERE package_id = ?').run(cur.id); db.prepare('DELETE FROM packages WHERE id = ?').run(cur.id); });
      A('package_delete', `#${cur.id} ${cur.name}`);
      return ok(200, { deleted: cur.id });
    }
    return ok(404, { error: 'Không có API này' });
  }

  // ===== Đợt tạm ứng / thanh toán =====
  if (!canEdit(u, cur)) return ok(403, { error: 'Chỉ người cùng phòng quản lý gói thầu (hoặc quản trị viên) mới sửa được.' });
  const pid = pm[2] && +pm[2], pay = pid ? db.prepare('SELECT * FROM package_payments WHERE id = ? AND package_id = ?').get(pid, cur.id) : null;
  if (pid && !pay) return ok(404, { error: 'Không tìm thấy đợt thanh toán' });
  const touch = () => db.prepare('UPDATE packages SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(cur.id);
  if (m === 'POST' && !pid) {
    const r = cleanPayment(await readBody(req));
    if (r.error) return ok(400, { error: r.error });
    if (!r.set.amount) return ok(400, { error: 'Thiếu số tiền' });
    const v = { kind: '', plan_date: '', paid_date: '', note: '', ...r.set, package_id: cur.id };
    db.prepare('INSERT INTO package_payments (package_id, kind, amount, plan_date, paid_date, note) VALUES (@package_id, @kind, @amount, @plan_date, @paid_date, @note)').run(v); touch();
    A('package_payment', `#${cur.id} ${cur.name}: thêm ${v.kind || 'đợt'} ${v.amount.toLocaleString('vi-VN')} đ`);
    return ok(201, out(get(cur.id)));
  }
  if (m === 'PATCH' && pid) {
    const r = cleanPayment(await readBody(req));
    if (r.error) return ok(400, { error: r.error });
    const ks = Object.keys(r.set);
    if (!ks.length) return ok(400, { error: 'Không có trường nào để cập nhật' });
    db.prepare(`UPDATE package_payments SET ${ks.map(k => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...r.set, id: pid }); touch();
    A('package_payment', `#${cur.id} ${cur.name}: sửa đợt #${pid}`);
    return ok(200, out(get(cur.id)));
  }
  if (m === 'DELETE' && pid) {
    db.prepare('DELETE FROM package_payments WHERE id = ?').run(pid); touch();
    A('package_payment', `#${cur.id} ${cur.name}: xóa ${pay.kind || 'đợt'} ${pay.amount.toLocaleString('vi-VN')} đ`);
    return ok(200, out(get(cur.id)));
  }
  return ok(404, { error: 'Không có API này' });
}

/** Gói thầu người u xem được (lịch hợp nhất dùng) */
const visible = (u, db) => db.prepare(`SELECT * FROM packages WHERE 1 = 1${org.only(u)} ORDER BY id DESC`).all().filter(x => canView(u, x));
module.exports = { handle, pkgOk, visible };
