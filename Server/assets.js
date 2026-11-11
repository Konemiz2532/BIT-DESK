// server/assets.js — QLTS: Quản lý tài sản (Lần 195, đợt A bước 3). API /api/assets/* — chỉ hoạt động khi cfg.QLTS bật (khi đó bảng cts đã chuyển sang assets, xem migrate-qlts.js).
// Thiết kế: project note/DESIGN-qlts.md (mục 2, 10, 13b, 13c). Ba nhóm: cks (chứng thư chữ ký số), device (thiết bị điện tử), other (tài sản khác).
// QUYỀN (hàm access):
//   root: mọi nhóm, mọi sở (theo sở đang xem).
//   cks = nhóm NHẠY CẢM: chỉ người có dòng ở user_asset_groups (KỂ CẢ quản trị viên — không được phân thì không thấy).
//   device / other: quản trị viên thấy trong phạm vi quản trị (cấp sở: cả sở; phòng: tài sản do phòng mình + phòng con giữ); người được phân nhóm: cả sở.
//   Được phân = xem + quản lý đầy đủ (một mức). Lãnh đạo cấp tỉnh, tài khoản chỉ-QLCT: server.js đã chặn trước khi tới đây.
//   MẬT KHẨU thiết bị CKS (xem / đặt / sửa), XUẤT BIÊN BẢN CKS, IMPORT file Cục CTS (chứa mật khẩu): chỉ root (phiên token) và người được phân nhóm đã nhập admin_key.
//   Quản trị viên (không phải root) KHÔNG BAO GIỜ — kể cả khi được phân nhóm cks (người dùng xác nhận 11/11/2026).
//   Phân nhóm: root (mọi người) và quản trị viên cấp sở (người trong sở mình, chỉ nhóm chính mình có).
// CÔ LẬP SỞ: mọi truy vấn lọc org.only / org.ok (bắt buộc). Phiên OTP của quản trị viên: tier.js ALLOW (xem + thêm / sửa, không xóa / import / biên bản / phân nhóm).
const cfg = require('./config-server'), auth = require('./auth'), tier = require('./tier'), org = require('./org'), orgcfg = require('./orgcfg');
const { readXlsx } = require('./xlsx-read'), { writeXlsx } = require('./xlsx-write');
const { db, FIELDS, tx } = require('./db'), mig = require('./migrate-qlts'), minutesDoc = require('./minutes-doc'), ctsImport = require('./cts-import');
const adb = auth.adb, ON = !!cfg.QLTS;
const log = (...a) => console.log(new Date().toLocaleString('vi-VN'), ...a);
if (ON) mig.migrate(log);   // lần khởi động đầu sau khi bật: chuyển dữ liệu (một giao dịch); lỗi → máy chủ dừng hẳn, không chạy nửa vời

const GROUPS = ['cks', 'device', 'other'];
const LABEL = { cks: 'Chứng thư chữ ký số', device: 'Thiết bị điện tử', other: 'Tài sản khác' };
const err = (msg, code = 400) => Object.assign(new Error(msg), { expose: true, code });
const pad = n => String(n).padStart(2, '0');
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const sqlNow = () => new Date().toISOString().replace('T', ' ').slice(0, 19);   // cùng dạng CURRENT_TIMESTAMP (UTC) như dữ liệu cts cũ
const nkey = s => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
const txt = (v, max = 500) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// ===== Quyền =====
const grantsOf = uid => new Set(adb.prepare('SELECT group_key FROM user_asset_groups WHERE user_id = ?').all(uid).map(r => r.group_key));
/** { cks, device, other: true/false, scope: { device, other: null (cả sở) | [id phòng] } } */
function access(u) {
  const none = { cks: false, device: false, other: false, scope: {} };
  if (!u || u.finOnly || u.role === 'prov_lead') return none;
  if (u.role === 'root') return { cks: true, device: true, other: true, scope: {} };
  const g = grantsOf(u.id), adm = u.role === 'admin', so = adm && auth.isSoAdmin(u), out = { cks: g.has('cks'), scope: {} };
  for (const k of ['device', 'other']) {
    out[k] = g.has(k) || adm;
    if (!g.has(k) && adm && !so) out.scope[k] = auth.adminScope(u) || [];   // quản trị viên phòng chưa được phân: chỉ tài sản do phòng mình + phòng con giữ
  }
  return out;
}
const any = a => GROUPS.some(k => a[k]);
/** Mật khẩu thiết bị / biên bản / import CKS: root (không phải phiên OTP) hoặc người đã mở khóa bằng admin_key — quản trị viên KHÔNG BAO GIỜ */
const secretOk = u => u.role === 'root' ? !tier.restricted(u) : u.role !== 'admin' && auth.unlocked(u);
const SECRET_ADMIN = { code: 'ADMIN_NO_SECRET', error: 'Quản trị viên không xem / sửa được mật khẩu chứng thư, không import và không xuất được biên bản chữ ký số.' };
const secretErr = u => u.role === 'admin' ? SECRET_ADMIN : tier.restricted(u) ? tier.NEED_TOKEN : auth.KEY_REQUIRED;
/** Phân nhóm: root, quản trị viên cấp sở */
const canAssign = u => u.role === 'root' || auth.isSoAdmin(u);
/** Thấy được tài sản `row` (có org_id, group_key, dept_id) */
const sees = (u, a, row) => !!row && org.ok(u, row) && !!a[row.group_key] && (!a.scope[row.group_key] || a.scope[row.group_key].includes(row.dept_id));
const scopeSql = (a, g, col = 'a.dept_id') => a.scope[g] ? (a.scope[g].length ? ` AND ${col} IN (${a.scope[g].map(Number).join(',')})` : ' AND 0') : '';

// ===== Chứng thư chữ ký số: giữ đúng hình dạng dòng của API /api/cts cũ (giao diện CTS hiện tại dùng lại) =====
const CKS_SELECT = `SELECT a.id, a.name, a.code AS device, c.code, c.password, c.issuer, c.doc, c.received, c.handover, c.manager, c.type, c.state, c.hstate,
  a.note, c.legacy_minutes, a.created_at, a.updated_at, a.org_id, a.group_key, a.dept_id FROM assets a JOIN asset_cks c ON c.asset_id = a.id WHERE a.group_key = 'cks'`;
const getCks = id => db.prepare(CKS_SELECT + ' AND a.id = ?').get(id);
const mask = (r, u) => { const { group_key, dept_id, ...x } = r; return secretOk(u) ? x : { ...x, password: '', hasPassword: !!r.password }; };
const cleanCks = d => Object.fromEntries(FIELDS.filter(k => k in d).map(k => { const v = String(d[k] ?? '').trim(); return [k, k === 'manager' ? v.replace(/\s+/g, ' ') : v]; }));
const CKS_LABEL = { name: 'Tên', device: 'Mã thiết bị', code: 'Mã CTS', password: 'Mật khẩu', issuer: 'Đơn vị cấp', doc: 'Số văn bản đề nghị', received: 'Thời gian nhận', handover: 'Thời gian bàn giao',
  manager: 'Đơn vị quản lý', type: 'Loại thiết bị', state: 'Tình trạng', hstate: 'Thay đổi về bàn giao', note: 'Ghi chú' };
/** Ghi một chứng thư (đã kiểm quyền): chia trường vào assets / asset_cks, đồng bộ status, ghi sự kiện (mật khẩu: chỉ ghi "đổi", không ghi giá trị) */
function saveCks(u, id, set, kind = 'update') {
  const old = getCks(id), ks = Object.keys(set).filter(k => (set[k] ?? '') !== (old[k] ?? ''));
  if (!ks.length) return;
  const nx = { ...old, ...set }, A = {}, C = {};
  for (const k of ks) { if (k === 'device') A.code = set[k]; else if (k === 'name' || k === 'note') A[k] = set[k]; else C[k] = set[k]; }
  A.status = nx.hstate || nx.state || ''; A.updated_at = sqlNow();
  try { db.prepare(`UPDATE assets SET ${Object.keys(A).map(k => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...A, id }); }
  catch (e) { if (/UNIQUE/.test(e.message)) throw err(`Mã thiết bị "${set.device}" đã có ở chứng thư khác của sở.`, 409); throw e; }
  if (Object.keys(C).length) db.prepare(`UPDATE asset_cks SET ${Object.keys(C).map(k => `${k} = @${k}`).join(', ')} WHERE asset_id = @id`).run({ ...C, id });
  const note = ks.map(k => k === 'password' ? 'Mật khẩu: đổi' : `${CKS_LABEL[k] || k}: ${old[k] || '(trống)'} → ${set[k] || '(trống)'}`).join('; ').slice(0, 1000);
  db.prepare('INSERT INTO asset_events (asset_id, org_id, at, kind, from_text, to_text, by_user, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, old.org_id, Date.now(), kind, old.hstate || old.state || '', A.status, u ? u.id : null, note);
}
function createCks(u, d, orgId) {
  const now = sqlNow(), st = d.hstate || d.state || '';
  let id;
  try { id = Number(db.prepare("INSERT INTO assets (group_key, org_id, code, name, status, note, created_at, updated_at, created_by) VALUES ('cks', ?, ?, ?, ?, ?, ?, ?, ?)").run(orgId, d.device || '', d.name, st, d.note || '', now, now, u.id).lastInsertRowid); }
  catch (e) { if (/UNIQUE/.test(e.message)) throw err(`Mã thiết bị "${d.device}" đã có ở chứng thư khác của sở.`, 409); throw e; }
  const C = mig.CKS_COLS.filter(k => k !== 'legacy_minutes');
  db.prepare(`INSERT INTO asset_cks (asset_id, ${C.join(', ')}) VALUES (?, ${C.map(() => '?').join(', ')})`).run(id, ...C.map(k => d[k] || ''));
  db.prepare("INSERT INTO asset_events (asset_id, org_id, at, kind, to_text, by_user, note) VALUES (?, ?, ?, 'create', ?, ?, 'Thêm chứng thư')").run(id, orgId, Date.now(), st, u.id);
  return id;
}
/** Đơn vị quản lý gõ tự do: chưa có trong danh mục của sở thì tự thêm */
const ensureUnit = (name, orgId) => {
  if (name && !db.prepare('SELECT name FROM units WHERE org_id IS ?').all(orgId).some(x => nkey(x.name) === nkey(name))) { try { db.prepare('INSERT INTO units (name, org_id) VALUES (?, ?)').run(name, orgId); } catch { /* trùng */ } }
};

// ===== Thiết bị / tài sản khác =====
const DETAIL = {
  device: { table: 'asset_device', cols: ['kind', 'brand', 'model', 'serial', 'bought', 'supplier', 'warranty_until', 'ip', 'mac', 'config'] },
  other: { table: 'asset_other', cols: ['kind', 'price', 'in_use_from', 'location'] }
};
const START = { device: 'TRONG KHO', other: 'TRONG KHO' };
const DISPOSED = 'ĐÃ THANH LÝ';
// Sự kiện → trạng thái mới, chỉ hợp lệ từ các trạng thái liệt kê (vòng đời DESIGN-qlts.md mục 4; đợt B / C có thể tinh chỉnh). '*' = mọi trạng thái trừ đã thanh lý
const FLOW = {
  device: {
    issue: ['ĐÃ CẤP PHÁT', ['TRONG KHO', 'ĐÃ THU HỒI']], recall: ['ĐÃ THU HỒI', ['ĐÃ CẤP PHÁT', 'ĐANG SỬA / BẢO HÀNH', 'HỎNG']],
    repair: ['ĐANG SỬA / BẢO HÀNH', ['ĐÃ CẤP PHÁT', 'HỎNG', 'TRONG KHO', 'ĐÃ THU HỒI']], broken: ['HỎNG', ['ĐÃ CẤP PHÁT', 'TRONG KHO', 'ĐÃ THU HỒI', 'ĐANG SỬA / BẢO HÀNH']],
    stock: ['TRONG KHO', ['ĐÃ THU HỒI', 'ĐANG SỬA / BẢO HÀNH', 'HỎNG']], dispose: [DISPOSED, '*']
  },
  other: { issue: ['ĐANG SỬ DỤNG', ['TRONG KHO', 'CẦN SỬA']], needfix: ['CẦN SỬA', ['ĐANG SỬ DỤNG', 'TRONG KHO']], stock: ['TRONG KHO', ['ĐANG SỬ DỤNG', 'CẦN SỬA']], dispose: [DISPOSED, '*'] }
};
const EVENT_LABEL = { create: 'Nhập', import: 'Chuyển dữ liệu cũ', update: 'Sửa', issue: 'Cấp phát', recall: 'Thu hồi', repair: 'Gửi sửa / bảo hành', broken: 'Báo hỏng', stock: 'Nhập lại kho', needfix: 'Cần sửa', dispose: 'Thanh lý', minutes: 'Xuất biên bản', note: 'Ghi chú' };
const deptName = id => id ? (adb.prepare('SELECT name FROM departments WHERE id = ?').get(id) || {}).name || '' : '';
const userName = id => id ? (r => r ? r.full_name || r.username : '')(adb.prepare('SELECT full_name, username FROM users WHERE id = ?').get(id)) : '';
const holderText = (dept, user) => [deptName(dept), userName(user)].filter(Boolean).join(' · ');
/** Người / phòng nhận: phải thuộc sở của tài sản; quản trị viên phòng (phạm vi hẹp) chỉ giao trong phạm vi mình */
function checkHolder(a, g, orgId, deptId, userId) {
  if (deptId != null) {
    const d = adb.prepare('SELECT id, org_id, level FROM departments WHERE id = ?').get(deptId);
    if (!d || d.level < 3 || d.org_id !== orgId) throw err('Phòng / đơn vị nhận không thuộc sở này.');
    if (a.scope[g] && !a.scope[g].includes(deptId)) throw err('Phòng / đơn vị nằm ngoài phạm vi quản trị của bạn.', 403);
  } else if (a.scope[g]) throw err('Hãy chọn phòng / đơn vị trong phạm vi quản trị của bạn.');
  if (userId != null) {
    const x = adb.prepare('SELECT id, org_id, active, fin_only, role, department_id FROM users WHERE id = ?').get(userId);
    if (!x || !x.active || x.fin_only || ['root', 'prov_lead'].includes(x.role) || x.org_id !== orgId) throw err('Người nhận không hợp lệ (phải là tài khoản đang hoạt động của sở này).');
    if (deptId != null && x.department_id !== deptId && !auth.deptSubtree(deptId).includes(x.department_id)) throw err('Người nhận không thuộc phòng / đơn vị đã chọn.');
  }
}
const intOrNull = v => v === '' || v == null ? null : Number.isInteger(+v) && +v > 0 ? +v : NaN;
function cleanDetail(g, d) {
  const out = {};
  for (const k of DETAIL[g].cols) if (k in d) {
    if (k === 'price') { const v = d[k] === '' || d[k] == null ? null : Math.round(+d[k]); if (v != null && !(v >= 0 && v < 1e13)) throw err('Nguyên giá không hợp lệ.'); out[k] = v; }
    else if (['bought', 'warranty_until', 'in_use_from'].includes(k)) { const v = txt(d[k], 10); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw err('Ngày phải có dạng yyyy-mm-dd.'); out[k] = v; }
    else out[k] = txt(d[k], k === 'config' ? 2000 : 200);
  }
  return out;
}
/** Cấp n mã liên tiếp cho sở (gọi TRONG giao dịch thêm tài sản): <mã sở>-<d><m><yy>-<số 4 chữ số> */
function nextCodes(orgId, n, when = new Date()) {
  const ac = (adb.prepare('SELECT asset_code FROM departments WHERE id = ? AND level = 2').get(orgId) || {}).asset_code;
  if (!ac) throw err('Sở chưa có "mã tài sản" (Quản trị → Cơ cấu tổ chức → sửa sở). Cần có mã này trước khi thêm thiết bị / tài sản.');
  db.prepare('INSERT OR IGNORE INTO asset_counters (org_id, next) VALUES (?, 0)').run(orgId);
  const start = db.prepare('SELECT next FROM asset_counters WHERE org_id = ?').get(orgId).next;
  db.prepare('UPDATE asset_counters SET next = next + ? WHERE org_id = ?').run(n, orgId);
  const ds = `${when.getDate()}${when.getMonth() + 1}${String(when.getFullYear()).slice(-2)}`;
  return Array.from({ length: n }, (_, i) => `${ac}-${ds}-${String(start + i + 1).padStart(4, '0')}`);
}
const assetRow = r => r && ({ ...r, holder: holderText(r.dept_id, r.holder_id), groupLabel: LABEL[r.group_key] });
function detailOf(r) {
  if (r.group_key === 'cks') return null;
  const t = DETAIL[r.group_key]; return db.prepare(`SELECT ${t.cols.join(', ')} FROM ${t.table} WHERE asset_id = ?`).get(r.id) || {};
}
const eventsOf = id => db.prepare('SELECT id, at, kind, from_text, to_text, minutes_code, by_user, note FROM asset_events WHERE asset_id = ? ORDER BY at DESC, id DESC LIMIT 200').all(id)
  .map(e => ({ ...e, kindLabel: EVENT_LABEL[e.kind] || e.kind, byName: e.by_user ? userName(e.by_user) : 'Hệ thống' }));

/** Cây tổ chức (cơ quan cấp 1 → sở → phòng / đơn vị → phòng con) trong phạm vi người xem: [{ id, name, level, parent }] — nút của sở khác không lọt vào (non-root: chỉ sở mình + tổ tiên) */
function orgTree(u) {
  const all = adb.prepare('SELECT id, name, level, parent_id, org_id, sort_order FROM departments ORDER BY sort_order, id').all(), by = new Map(all.map(d => [d.id, d]));
  const own = u.role === 'root' ? (u.activeOrg ?? null) : org.mine(u), par = d => d.level >= 3 ? (by.has(d.parent_id) ? d.parent_id : d.org_id) : d.parent_id;
  const keep = new Set();
  for (const d of all) if (own == null ? true : (d.level >= 2 && d.org_id === own) || d.id === own) for (let x = d; x && !keep.has(x.id); x = by.get(par(x))) keep.add(x.id);
  return all.filter(d => keep.has(d.id)).map(d => ({ id: d.id, name: d.name, level: d.level, parent: by.has(par(d)) ? par(d) : null }));
}
/** Thêm n tài sản cùng loại (một giao dịch; o.noTx: đang nằm trong giao dịch lớn — import). Ném lỗi (exposed) nếu sai */
function createBatch(u, a, g, d, o = {}) {
  const name = txt(d.name, 300); if (!name) throw err('Thiếu tên tài sản.');
  const n = d.quantity == null || d.quantity === '' ? 1 : +d.quantity; if (!Number.isInteger(n) || n < 1 || n > 500) throw err('Số lượng phải từ 1 đến 500.');
  const oid = org.mine(u), dept = intOrNull(d.dept_id), holder = intOrNull(d.holder_id);
  if (Number.isNaN(dept) || Number.isNaN(holder)) throw err('Người / phòng giữ không hợp lệ.');
  checkHolder(a, g, oid, dept, holder);
  const det = cleanDetail(g, d), note = txt(d.note, 1000), now = sqlNow(), at = Date.now(), status = holder || dept ? FLOW[g].issue[0] : START[g], ids = [];
  (o.noTx ? f => f() : tx)(() => {
    const codes = nextCodes(oid, n), insA = db.prepare('INSERT INTO assets (group_key, org_id, code, name, status, dept_id, holder_id, note, created_at, updated_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const cols = Object.keys(det), insD = db.prepare(`INSERT INTO ${DETAIL[g].table} (asset_id${cols.map(c => ', ' + c).join('')}) VALUES (?${cols.map(() => ', ?').join('')})`);
    const insE = db.prepare("INSERT INTO asset_events (asset_id, org_id, at, kind, to_text, by_user, note) VALUES (?, ?, ?, 'create', ?, ?, ?)"), ht = holderText(dept, holder);
    for (const code of codes) {
      const id = Number(insA.run(g, oid, code, name, status, dept, holder, note, now, now, u.id).lastInsertRowid); ids.push(id);
      insD.run(id, ...cols.map(c => det[c])); insE.run(id, oid, at, status + (ht ? ' · ' + ht : ''), u.id, o.noTx ? 'Nhập từ Excel' : n > 1 ? `Nhập ${n} cái cùng lúc` : '');
    }
  });
  return { ids, n, name };
}

// ===== Excel: cột mẫu [khóa, tiêu đề, độ rộng] =====
const XL = {
  device: [['name', 'Tên *', 30], ['quantity', 'Số lượng', 10], ['kind', 'Loại', 16], ['brand', 'Hãng', 14], ['model', 'Model', 18], ['serial', 'Số serial', 18], ['bought', 'Ngày mua', 14], ['supplier', 'Nhà cung cấp', 22],
    ['warranty_until', 'Bảo hành đến', 14], ['ip', 'Địa chỉ IP', 16], ['mac', 'Địa chỉ MAC', 18], ['config', 'Cấu hình', 30], ['note', 'Ghi chú', 24], ['dept', 'Phòng / đơn vị giữ', 28]],
  other: [['name', 'Tên *', 30], ['quantity', 'Số lượng', 10], ['kind', 'Loại', 16], ['price', 'Nguyên giá (đồng)', 18], ['in_use_from', 'Đưa vào sử dụng từ', 18], ['location', 'Vị trí / Phòng', 22], ['note', 'Ghi chú', 24], ['dept', 'Phòng / đơn vị giữ', 28]]
};
const XL_SAMPLE = {
  device: ['Laptop Dell Latitude 5440', 1, 'Laptop', 'Dell', 'Latitude 5440', 'ABC1234', '15/03/2026', 'Công ty ABC', '15/03/2029', '', '', 'Core i5, 16GB, 512GB SSD', '', ''],
  other: ['Ghế xoay văn phòng', 20, 'Ghế', 1200000, '01/04/2026', 'Phòng 204', '', '']
};
const sendXlsx = (res, name, buf) => { res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}` }); res.end(buf); };
const plainTxt = s => nkey(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[*()]/g, '').trim();
function ymd(y, mo, d) { const t = new Date(y, mo - 1, d); return t.getFullYear() === y && t.getMonth() === mo - 1 && t.getDate() === d ? `${y}-${pad(mo)}-${pad(d)}` : null; }
/** Ngày trong ô Excel → yyyy-mm-dd ('' nếu trống; null nếu sai). Nhận dd/mm/yyyy, yyyy-mm-dd, số ngày của Excel */
function xlDate(v) {
  v = String(v ?? '').trim(); if (!v) return ''; let m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v))) return ymd(+m[1], +m[2], +m[3]);
  if ((m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(v))) return ymd(+m[3], +m[2], +m[1]);
  if (/^\d{4,6}(\.\d+)?$/.test(v) && +v > 20000 && +v < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(+v) * 864e5); return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); }
  return null;
}
/** Đọc file import: { total, ready: [{ line, name, qty, dept, data }], skipped: [{ line, name, reason }] } — kiểm từng dòng, dòng lỗi không chặn dòng khác (khi GHI thì phải hết lỗi) */
function parseImport(g, buf, a, u) {
  const rows = readXlsx(buf), T = XL[g], H = new Map(T.map(c => [plainTxt(c[1]), c[0]]));
  const head = rows.findIndex(r => r.some(c => plainTxt(c) === 'ten'));
  if (head < 0) throw new Error('Không thấy dòng tiêu đề. Hãy dùng file mẫu (nút "Tải file mẫu"): cột đầu là "Tên *".');
  const idx = rows[head].map(c => H.get(plainTxt(c)) || null);
  const oid = org.mine(u), depts = adb.prepare('SELECT id, name FROM departments WHERE org_id = ? AND level >= 3').all(oid).filter(d => !a.scope[g] || a.scope[g].includes(d.id));
  const ready = [], skipped = []; let total = 0, qtySum = 0;
  for (let i = head + 1; i < rows.length; i++) {
    const r = rows[i], d = {}; idx.forEach((k, c) => { if (k) d[k] = String(r[c] ?? '').trim(); });
    if (!Object.values(d).some(Boolean)) continue; total++;
    const line = i + 1, skip = reason => skipped.push({ line, name: d.name || '', reason });
    if (!d.name) { skip('Thiếu tên'); continue; }
    const q = d.quantity === '' || d.quantity == null ? 1 : Number(d.quantity); if (!Number.isInteger(q) || q < 1 || q > 500) { skip('Số lượng phải là số nguyên từ 1 đến 500'); continue; }
    let bad = '';
    for (const k of ['bought', 'warranty_until', 'in_use_from']) if (k in d) { const v = xlDate(d[k]); if (v === null) bad = `Ngày "${d[k]}" sai (dùng dd/mm/yyyy)`; else d[k] = v; }
    if (bad) { skip(bad); continue; }
    if ('price' in d) { const v = d.price.replace(/[.\s₫đ]/g, '').replace(',', '.'); if (v && !(Number(v) >= 0)) { skip(`Nguyên giá "${d.price}" không phải số`); continue; } d.price = v ? Math.round(Number(v)) : ''; }
    let dept = null; if (d.dept) { const f = depts.filter(x => nkey(x.name) === nkey(d.dept)); if (f.length !== 1) { skip(f.length ? `Có ${f.length} phòng trùng tên "${d.dept}"` : `Không có phòng / đơn vị "${d.dept}" trong phạm vi của bạn`); continue; } dept = f[0].id; }
    else if (a.scope[g]) { skip('Quản trị viên phòng phải ghi phòng / đơn vị giữ trong phạm vi của mình'); continue; }
    qtySum += q; if (qtySum > 2000) { skip('Vượt 2000 tài sản mỗi lần nhập — tách file'); continue; }
    ready.push({ line, name: d.name, qty: q, dept: d.dept || '', data: { ...d, quantity: q, dept_id: dept } });
  }
  if (!total) throw new Error('File không có dòng dữ liệu nào.');
  return { total, ready, skipped };
}

// ===== Bảo hành sắp hết (nhóm thiết bị) =====
const WARN_DAYS = 60, NOTIFY_AT = [30, 14, 7, 3, 1, 0];
const vnDate = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const daysTo = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); if (!m) return null; const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((new Date(+m[1], +m[2] - 1, +m[3]) - t) / 864e5); };
const warrantyRows = (where, args = []) => db.prepare(`SELECT a.id, a.code, a.name, a.org_id, a.dept_id, d.warranty_until FROM assets a JOIN asset_device d ON d.asset_id = a.id WHERE a.group_key = 'device' AND a.status <> '${DISPOSED}' AND d.warranty_until <> '' ${where} ORDER BY d.warranty_until`).all(...args)
  .map(r => ({ ...r, days: daysTo(r.warranty_until) })).filter(r => r.days != null);

/** Mỗi ngày một lần (sau 07:30): báo người quản lý thiết bị của từng sở các thiết bị còn đúng 30 / 14 / 7 / 3 / 1 / 0 ngày bảo hành (kênh Thông báo hệ thống) */
function startAlerts(log = console.log) {
  if (!ON) return;
  const chat = require('./chat'), { setMeta } = require('./db');
  const tick = () => {
    try {
      const now = new Date(); if (now.getHours() * 60 + now.getMinutes() < 450) return;
      const last = db.prepare("SELECT value FROM meta WHERE key = 'assets_alert_date'").get(); if (last && last.value === today()) return;
      setMeta('assets_alert_date', today()); let sent = 0;
      const byOrg = new Map(); for (const r of warrantyRows('')) if (NOTIFY_AT.includes(r.days)) (byOrg.get(r.org_id) || byOrg.set(r.org_id, []).get(r.org_id)).push(r);
      for (const [oid, list] of byOrg) {
        const ids = new Set([...adb.prepare("SELECT user_id FROM user_asset_groups WHERE group_key = 'device'").all().map(x => x.user_id), ...adb.prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all().map(x => x.id)]);
        const to = [...ids].filter(id => { const x = adb.prepare('SELECT org_id, active, fin_only FROM users WHERE id = ?').get(id); return x && x.active && !x.fin_only && x.org_id === oid; });
        const text = `Thiết bị sắp hết bảo hành (${list.length}):\n` + list.slice(0, 15).map(r => `• ${r.code} ${txt(r.name, 60)} — ${r.days === 0 ? 'hết hạn hôm nay' : `còn ${r.days} ngày`} (${vnDate(r.warranty_until)})`).join('\n') + (list.length > 15 ? `\n  … và ${list.length - 15} thiết bị khác` : '');
        for (const id of to) { chat.notify(id, text, 'text', 0); sent++; }
      }
      if (sent) log(`Bảo hành thiết bị: đã nhắc ${sent} người`);
    } catch (e) { log('Lỗi nhắc bảo hành:', e.message); }
  };
  tick(); setInterval(tick, 60000);
}

// ===== API =====
async function handle(req, res, p, u, { readBody, readRaw, send }) {
  if (!p.startsWith('/api/assets')) return false;
  if (!ON) { send(res, 404, { error: 'Chức năng Quản lý tài sản chưa được bật.' }); return true; }
  const m = req.method, a = access(u), q = new URL(req.url, 'http://x').searchParams;
  const no = (code, error) => (send(res, code, { error }), true);
  if (p === '/api/assets/me' && m === 'GET') {
    send(res, 200, { groups: { cks: a.cks, device: a.device, other: a.other }, scoped: Object.keys(a.scope), secret: secretOk(u), adminNoSecret: u.role === 'admin', canAssign: canAssign(u),
      assetCode: (adb.prepare('SELECT asset_code FROM departments WHERE id = ?').get(org.mine(u)) || {}).asset_code || '' });
    return true;
  }
  if (!any(a)) return no(403, 'Bạn chưa được phân nhóm tài sản nào.');

  // ---- Tổng quan: chỉ số liệu của nhóm được xem
  if (p === '/api/assets/summary' && m === 'GET') {
    const groups = {};
    for (const g of GROUPS) if (a[g]) groups[g] = db.prepare(`SELECT status, COUNT(*) AS n FROM assets a WHERE a.group_key = ?${org.only(u, 'a.org_id')}${scopeSql(a, g)} GROUP BY status`).all(g);
    const vis = GROUPS.filter(g => a[g]).map(g => `(a.group_key = '${g}'${scopeSql(a, g)})`).join(' OR ');
    const recent = db.prepare(`SELECT e.id, e.at, e.kind, e.from_text, e.to_text, e.by_user, e.note, a.id AS asset_id, a.name, a.code, a.group_key FROM asset_events e JOIN assets a ON a.id = e.asset_id
      WHERE e.kind <> 'import' AND (${vis})${org.only(u, 'a.org_id')} ORDER BY e.at DESC, e.id DESC LIMIT 20`).all()
      .map(e => ({ ...e, note: e.group_key === 'cks' ? e.note.replace(/Mật khẩu: [^;]*/g, 'Mật khẩu: đổi') : e.note, kindLabel: EVENT_LABEL[e.kind] || e.kind, byName: e.by_user ? userName(e.by_user) : 'Hệ thống' }));
    const wsql = org.only(u, 'a.org_id') + scopeSql(a, 'device');
    const warranty = a.device ? warrantyRows(wsql).filter(r => r.days <= WARN_DAYS).slice(0, 12) : [];
    send(res, 200, { groups, recent, warranty }); return true;
  }

  // ---- Danh bạ để chọn người / phòng giữ tài sản (theo nhóm đang thao tác; quản trị viên phòng chỉ thấy phạm vi mình)
  if (p === '/api/assets/people' && m === 'GET') {
    const g = GROUPS.includes(q.get('group')) && q.get('group') !== 'cks' ? q.get('group') : 'device', oid = org.mine(u);
    if (!a[g]) return no(403, `Bạn không quản lý nhóm ${LABEL[g]}.`);
    let depts = adb.prepare('SELECT id, name FROM departments WHERE org_id = ? AND level >= 3 ORDER BY name').all(oid);
    if (a.scope[g]) depts = depts.filter(d => a.scope[g].includes(d.id));
    const ids = new Set(depts.map(d => d.id));
    const users = adb.prepare("SELECT id, full_name, username, department_id FROM users WHERE active = 1 AND fin_only = 0 AND org_id = ? AND role NOT IN ('root', 'prov_lead') ORDER BY full_name").all(oid)
      .filter(x => !a.scope[g] || ids.has(x.department_id)).map(x => ({ id: x.id, name: x.full_name || x.username, dept_id: x.department_id }));
    send(res, 200, { depts, users }); return true;
  }

  // ---- Phân nhóm tài sản
  if (p === '/api/assets/access') {
    if (!canAssign(u)) return no(403, 'Chỉ root và quản trị viên cấp sở phân nhóm tài sản được.');
    if (m === 'GET') {
      const rows = adb.prepare(`SELECT id, username, full_name, role, department_id, org_id, position FROM users WHERE active = 1 AND fin_only = 0 AND role NOT IN ('root', 'prov_lead')${org.only(u)} ORDER BY full_name`).all();
      const atSo = new Set(adb.prepare('SELECT name FROM positions WHERE at_so = 1').all().map(x => x.name.trim().toLowerCase()));   // chức vụ cấp sở (giống nhóm "Lãnh đạo cấp sở" của Quản trị → Tài khoản)
      const g = new Map(); for (const r of adb.prepare('SELECT user_id, group_key, granted_by, granted_at FROM user_asset_groups').all()) (g.get(r.user_id) || g.set(r.user_id, {}).get(r.user_id))[r.group_key] = { by: r.granted_by ? userName(r.granted_by) : 'Hệ thống chuyển đổi', at: r.granted_at };
      send(res, 200, { depts: orgTree(u), assignable: GROUPS.filter(k => a[k] && !a.scope[k]), users: rows.map(r => ({ id: r.id, name: r.full_name || r.username, username: r.username, role: r.role, dept: auth.deptLabel(r.department_id), deptId: r.department_id || null, orgId: r.org_id || null, atSo: r.role === 'unit_lead' || (!r.department_id && atSo.has(String(r.position || '').trim().toLowerCase())), groups: g.get(r.id) || {} })) });
      return true;
    }
    if (m === 'PUT') {
      const d = await readBody(req), uid = +d.userId, gk = String(d.group || '');
      if (!GROUPS.includes(gk)) return no(400, 'Nhóm tài sản không hợp lệ.');
      if (!a[gk] || a.scope[gk]) return no(403, 'Bạn chỉ phân được nhóm mà chính mình đang quản lý.');
      const t = adb.prepare('SELECT id, full_name, username, role, org_id, active, fin_only FROM users WHERE id = ?').get(uid);
      if (!t || !t.active || t.fin_only || ['root', 'prov_lead'].includes(t.role) || !org.ok(u, t)) return no(404, 'Không tìm thấy tài khoản.');
      if (d.on) adb.prepare('INSERT OR IGNORE INTO user_asset_groups (user_id, group_key, granted_by, granted_at) VALUES (?, ?, ?, ?)').run(uid, gk, u.id, Date.now());
      else adb.prepare('DELETE FROM user_asset_groups WHERE user_id = ? AND group_key = ?').run(uid, gk);
      auth.audit(u, d.on ? 'asset_grant' : 'asset_revoke', `${LABEL[gk]} ${d.on ? '→' : '✕'} ${t.full_name || t.username}`, req);
      send(res, 200, { ok: true }); return true;
    }
    return no(404, 'Không có API này');
  }

  // ---- Chứng thư chữ ký số (nhóm cks): danh sách, thêm / sửa / xóa, import file Cục CTS, xuất biên bản, đơn vị quản lý
  if (p.startsWith('/api/assets/cks') || p.startsWith('/api/assets/units')) {
    if (!a.cks) return no(403, 'Nhóm Chứng thư chữ ký số chỉ dành cho người được phân nhóm này.');
    if (p === '/api/assets/cks' && m === 'GET') { send(res, 200, db.prepare(`${CKS_SELECT}${org.only(u, 'a.org_id')} ORDER BY a.id`).all().map(r => mask(r, u))); return true; }
    if (p === '/api/assets/cks' && m === 'POST') {
      const d = cleanCks(await readBody(req)); if (!d.name) return no(400, 'Thiếu tên chứng thư số');
      if (d.password && !secretOk(u)) { send(res, 403, secretErr(u)); return true; }
      const oid = org.mine(u); let id; tx(() => { id = createCks(u, d, oid); ensureUnit(d.manager, oid); });
      auth.audit(u, 'cks_create', `#${id} "${d.name}"${d.password ? ' (có đặt mật khẩu)' : ''}`, req);
      send(res, 201, mask(getCks(id), u)); return true;
    }
    const cm = p.match(/^\/api\/assets\/cks\/(\d+)$/);
    if (cm && ['PATCH', 'DELETE'].includes(m)) {
      const id = +cm[1], old = getCks(id);
      if (!old || !sees(u, a, old)) return no(404, 'Không tìm thấy chứng thư');
      if (m === 'DELETE') {
        tx(() => { db.prepare('DELETE FROM asset_events WHERE asset_id = ?').run(id); db.prepare('DELETE FROM asset_cks WHERE asset_id = ?').run(id); db.prepare('DELETE FROM assets WHERE id = ?').run(id); });
        auth.audit(u, 'cks_delete', `#${id} "${old.name}"${old.device ? ` (${old.device})` : ''}`, req);
        send(res, 200, { deleted: id }); return true;
      }
      const d = cleanCks(await readBody(req));
      if (!Object.keys(d).length) return no(400, 'Không có trường nào để cập nhật');
      if ('name' in d && !d.name) return no(400, 'Tên chứng thư số không được để trống');
      if ('password' in d && d.password !== old.password && !secretOk(u)) { send(res, 403, secretErr(u)); return true; }
      if ('password' in d && d.password === old.password) delete d.password;
      // Mã thiết bị do Cục CTS cấp: đã có thì khóa (chỉ root sửa được, để chữa nhập nhầm); chưa có thì nhập một lần
      if ('device' in d && old.device && d.device !== old.device && u.role !== 'root') return no(400, 'Mã thiết bị đã có thì không sửa được (chỉ root sửa khi nhập nhầm).');
      tx(() => { saveCks(u, id, d); if (d.manager) ensureUnit(d.manager, old.org_id); });
      if ('password' in d) auth.audit(u, 'cts_password', `Sửa mật khẩu chứng thư #${id} "${old.name}"`, req);
      send(res, 200, mask(getCks(id), u)); return true;
    }
    if (p === '/api/assets/cks/import' && m === 'POST') {   // file Excel của Cục CTS: bổ sung mã token / mã CTS / mật khẩu cho chứng thư chờ cấp phát
      if (!secretOk(u)) { send(res, 403, secretErr(u)); return true; }
      const apply = q.get('mode') === 'apply'; let fileRows;
      try { fileRows = ctsImport.parse(await readRaw(req)); } catch (e) { return no(400, e.message); }
      const result = ctsImport.plan(fileRows, db.prepare(`${CKS_SELECT}${org.only(u, 'a.org_id')} ORDER BY a.id`).all(), today());
      if (apply) {
        tx(() => result.ready.forEach(x => saveCks(u, x.id, x.set, 'update')));
        auth.audit(u, 'cts_import', `${result.ready.length} chứng thư`, req);
      }
      send(res, 200, { mode: apply ? 'apply' : 'preview', total: fileRows.length, ...result }); return true;
    }
    if (p === '/api/assets/cks/minutes' && m === 'POST') {   // xuất biên bản .docx theo mẫu của sở (có mật khẩu thiết bị)
      if (!secretOk(u)) { send(res, 403, secretErr(u)); return true; }
      const d = await readBody(req), ids = [...new Set((Array.isArray(d.ids) ? d.ids : []).map(Number).filter(Number.isInteger))];
      if (!ids.length || ids.length > 500) return no(400, 'Chưa chọn thiết bị nào');
      const got = new Map(db.prepare(`${CKS_SELECT} AND a.id IN (${ids.map(() => '?').join(',')})${org.only(u, 'a.org_id')}`).all(...ids).map(r => [r.id, r]));
      if (got.size !== ids.length) return no(404, 'Có thiết bị không còn trong danh sách (đã bị xóa?). Hãy tải lại trang.');
      const chosen = ids.map(id => got.get(id)), now = new Date(), day = today(now), blank = chosen.filter(r => !r.handover);
      if (new Set(chosen.map(r => r.org_id)).size > 1) return no(400, 'Biên bản chỉ gồm chứng thư của một sở.');
      if (blank.length) tx(() => blank.forEach(r => { saveCks(u, r.id, { handover: day }); r.handover = day; }));   // chưa có ngày bàn giao: lấy hôm nay, ghi luôn
      const oid = chosen[0].org_id, tf = orgcfg.templateFile(oid, ({ TOKEN: 'token', MAT: 'mat', SIMPKI: 'simpki' })[minutesDoc.kindOf(chosen[0].type)], org.defaultOrgId()), onode = adb.prepare('SELECT name FROM departments WHERE id = ?').get(oid);
      let out; try { out = minutesDoc.build(String(d.code || ''), chosen, now, { file: tf ? tf.file : null, orgName: onode ? onode.name : '' }); } catch (e) { throw err(e.message); }
      const code = txt(d.code, 60), ins = db.prepare("INSERT INTO asset_events (asset_id, org_id, at, kind, minutes_code, by_user, note) VALUES (?, ?, ?, 'minutes', ?, ?, ?)");
      tx(() => chosen.forEach(r => ins.run(r.id, r.org_id, Date.now(), code, u.id, `Xuất biên bản ${out.filename}`)));
      auth.audit(u, 'minutes_export', `${out.filename} (${out.count} thiết bị)`, req);
      res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Cache-Control': 'no-store', 'X-Handover-Filled': String(blank.length),
        'Content-Disposition': `attachment; filename="${out.filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(out.filename)}` });
      res.end(out.buffer); return true;
    }
    // Đơn vị quản lý chứng thư (bảng units, riêng từng sở): xem / thêm / sửa (đổi tên → cập nhật chứng thư) / xóa (root, quản trị viên được phân nhóm)
    const um = p.match(/^\/api\/assets\/units(?:\/(\d+))?$/);
    if (um) {
      const id = um[1] && +um[1];
      if (m === 'GET' && !id) { send(res, 200, db.prepare(`SELECT x.id, x.name, x.org_id, (SELECT COUNT(*) FROM asset_cks c JOIN assets a ON a.id = c.asset_id WHERE c.manager = x.name AND a.org_id IS x.org_id) AS used FROM units x WHERE 1 = 1${org.only(u, 'x.org_id')} ORDER BY x.id`).all()); return true; }
      const cur = id ? db.prepare('SELECT * FROM units WHERE id = ?').get(id) : null;
      if (id ? !cur || !org.ok(u, cur) : m !== 'POST') return no(404, 'Không tìm thấy đơn vị');
      if (m === 'DELETE') {
        if (!(u.role === 'root' || u.role === 'admin')) return no(403, 'Chỉ quản trị viên mới được xóa.');
        db.prepare('DELETE FROM units WHERE id = ?').run(id); auth.audit(u, 'unit_delete', cur.name, req); send(res, 200, { deleted: id }); return true;
      }
      if (!['POST', 'PATCH'].includes(m)) return no(404, 'Không có API này');
      const d = await readBody(req), name = txt(d.name, 200), oid = cur ? cur.org_id : org.mine(u);
      if (!name) return no(400, 'Tên đơn vị không được để trống');
      if (db.prepare('SELECT id, name FROM units WHERE org_id IS ?').all(oid).some(r => r.id !== id && nkey(r.name) === nkey(name))) return no(409, `Đã có đơn vị trùng tên "${name}"`);
      if (m === 'POST') { const nid = db.prepare('INSERT INTO units (name, org_id) VALUES (?, ?)').run(name, oid).lastInsertRowid; send(res, 201, db.prepare('SELECT * FROM units WHERE id = ?').get(nid)); return true; }
      tx(() => {
        if (name !== cur.name) db.prepare('UPDATE asset_cks SET manager = ? WHERE manager = ? AND asset_id IN (SELECT id FROM assets WHERE org_id IS ?)').run(name, cur.name, cur.org_id);
        db.prepare('UPDATE units SET name = ? WHERE id = ?').run(name, id);
      });
      send(res, 200, db.prepare('SELECT * FROM units WHERE id = ?').get(id)); return true;
    }
    return no(404, 'Không có API này');
  }

  // ---- Thiết bị / tài sản khác (chung)
  if (p === '/api/assets' && m === 'GET') {
    const g = q.get('group'); if (!DETAIL[g]) return no(400, 'Nhóm tài sản không hợp lệ.'); if (!a[g]) return no(403, `Bạn không quản lý nhóm ${LABEL[g]}.`);
    const t = DETAIL[g], args = [], where = [`a.group_key = '${g}'${org.only(u, 'a.org_id')}${scopeSql(a, g)}`];
    const s = txt(q.get('q'), 100).toLowerCase(); if (s) { where.push(`(lower(a.name) LIKE ? OR lower(a.code) LIKE ? ${g === 'device' ? 'OR lower(d.serial) LIKE ? OR lower(d.model) LIKE ?' : 'OR lower(d.location) LIKE ?'})`); const like = `%${s}%`; args.push(like, like, like, ...(g === 'device' ? [like] : [])); }
    const st = q.get('status'); if (st) { where.push('a.status = ?'); args.push(st); }
    if (g === 'device' && q.get('warranty')) { const dt = new Date(); dt.setDate(dt.getDate() + WARN_DAYS); const exp = q.get('warranty') === 'expired'; where.push(exp ? "d.warranty_until <> '' AND d.warranty_until < ?" : "d.warranty_until <> '' AND d.warranty_until <= ?"); args.push(exp ? today() : today(dt)); where.push(`a.status <> '${DISPOSED}'`); }
    const size = Math.min(200, Math.max(1, +q.get('size') || 50)), from = `FROM assets a LEFT JOIN ${t.table} d ON d.asset_id = a.id WHERE ${where.join(' AND ')}`;
    const total = db.prepare(`SELECT COUNT(*) AS c ${from}`).get(...args).c, pages = Math.max(1, Math.ceil(total / size)), page = Math.min(pages, Math.max(1, +q.get('page') || 1));
    const items = db.prepare(`SELECT a.*, ${t.cols.map(c => 'd.' + c).join(', ')} ${from} ORDER BY a.id DESC LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size).map(assetRow);
    send(res, 200, { items, total, page, pages, statuses: [START[g], ...new Set(Object.values(FLOW[g]).map(f => f[0]))] }); return true;
  }
  if (p === '/api/assets' && m === 'POST') {
    const d = await readBody(req), g = String(d.group || '');
    if (!DETAIL[g]) return no(400, 'Nhóm tài sản không hợp lệ (chứng thư chữ ký số thêm ở mục riêng).'); if (!a[g]) return no(403, `Bạn không quản lý nhóm ${LABEL[g]}.`);
    const r = createBatch(u, a, g, d);
    auth.audit(u, 'asset_create', `${LABEL[g]}: ${r.n} × "${r.name}"`, req);
    send(res, 201, { ids: r.ids, items: r.ids.map(id => assetRow(db.prepare('SELECT * FROM assets WHERE id = ?').get(id))) }); return true;
  }
  // ---- Excel: tải mẫu, xuất danh sách, import (xem trước → ghi)
  if (p === '/api/assets/import-template' && m === 'GET') {
    const g = q.get('group'); if (!DETAIL[g]) return no(400, 'Nhóm tài sản không hợp lệ.'); if (!a[g]) return no(403, `Bạn không quản lý nhóm ${LABEL[g]}.`);
    const T = XL[g]; sendXlsx(res, `Mau-nhap-${g === 'device' ? 'thiet-bi' : 'tai-san-khac'}.xlsx`, writeXlsx({ name: LABEL[g], head: T.map(c => c[1]), widths: T.map(c => c[2]), rows: [XL_SAMPLE[g]] })); return true;
  }
  if (p === '/api/assets/export' && m === 'GET') {
    const g = q.get('group'); if (!DETAIL[g]) return no(400, 'Nhóm tài sản không hợp lệ.'); if (!a[g]) return no(403, `Bạn không quản lý nhóm ${LABEL[g]}.`);
    const t = DETAIL[g], args = [], where = [`a.group_key = '${g}'${org.only(u, 'a.org_id')}${scopeSql(a, g)}`], s = txt(q.get('q'), 100).toLowerCase();
    if (s) { where.push('(lower(a.name) LIKE ? OR lower(a.code) LIKE ?)'); args.push(`%${s}%`, `%${s}%`); } if (q.get('status')) { where.push('a.status = ?'); args.push(q.get('status')); }
    const rows = db.prepare(`SELECT a.*, ${t.cols.map(c => 'd.' + c).join(', ')} FROM assets a LEFT JOIN ${t.table} d ON d.asset_id = a.id WHERE ${where.join(' AND ')} ORDER BY a.id LIMIT 20000`).all(...args).map(assetRow);
    const cols = ['code', 'name', 'status', 'holder', ...t.cols, 'note'], head = ['Mã tài sản', 'Tên', 'Trạng thái', 'Đang giữ', ...XL[g].filter(c => t.cols.includes(c[0])).map(c => c[1]), 'Ghi chú'];
    sendXlsx(res, `${g === 'device' ? 'Thiet-bi' : 'Tai-san-khac'}-${today()}.xlsx`, writeXlsx({ name: LABEL[g], head, widths: head.map(() => 18), rows: rows.map(r => cols.map(c => typeof r[c] === 'number' ? r[c] : r[c] ?? '')) }));
    auth.audit(u, 'asset_export', `${LABEL[g]}: ${rows.length} dòng`, req); return true;
  }
  if (p === '/api/assets/import' && m === 'POST') {
    const g = q.get('group'); if (!DETAIL[g]) return no(400, 'Nhóm tài sản không hợp lệ.'); if (!a[g]) return no(403, `Bạn không quản lý nhóm ${LABEL[g]}.`);
    let parsed; try { parsed = parseImport(g, await readRaw(req), a, u); } catch (e) { return no(400, e.message); }
    const apply = q.get('mode') === 'apply', ready = parsed.ready;
    if (apply) {
      if (!ready.length) return no(400, 'Không có dòng hợp lệ để ghi.');
      if (parsed.skipped.length) return no(400, 'File còn dòng lỗi — sửa hoặc xóa các dòng đó rồi nhập lại (không ghi nửa chừng).');
      let total = 0; tx(() => ready.forEach(r => { total += createBatch(u, a, g, r.data, { noTx: true }).n; }));
      auth.audit(u, 'asset_import', `${LABEL[g]}: ${ready.length} dòng, ${total} tài sản`, req); parsed.created = total;
    }
    send(res, 200, { mode: apply ? 'apply' : 'preview', total: parsed.total, created: parsed.created, ready: ready.map(({ data, ...x }) => x), skipped: parsed.skipped }); return true;
  }
  const im = p.match(/^\/api\/assets\/(\d+)(\/events)?$/);
  if (im) {
    const id = +im[1], row = db.prepare('SELECT * FROM assets WHERE id = ?').get(id);
    if (!row || !sees(u, a, row)) return no(404, 'Không tìm thấy tài sản');
    if (row.group_key === 'cks') return no(400, 'Chứng thư chữ ký số dùng mục riêng (/api/assets/cks).');
    const g = row.group_key, t = DETAIL[g];
    if (!im[2] && m === 'GET') { send(res, 200, { asset: assetRow(row), detail: detailOf(row), events: eventsOf(id), actions: Object.entries(FLOW[g]).filter(([, [, from]]) => row.status !== DISPOSED && (from === '*' || from.includes(row.status))).map(([k]) => ({ kind: k, label: EVENT_LABEL[k] })) }); return true; }
    if (!im[2] && m === 'PATCH') {   // trường thông tin (không đổi mã, trạng thái, người giữ — những việc đó đi qua sự kiện)
      const d = await readBody(req);
      if (['code', 'status', 'dept_id', 'holder_id', 'group', 'group_key', 'org_id'].some(k => k in d)) return no(400, 'Mã tài sản không sửa được; trạng thái và người giữ đổi bằng thao tác (cấp phát, thu hồi…).');
      if (row.status === DISPOSED) return no(400, 'Tài sản đã thanh lý, không sửa được.');
      const set = {}; if ('name' in d) { set.name = txt(d.name, 300); if (!set.name) return no(400, 'Tên không được để trống.'); } if ('note' in d) set.note = txt(d.note, 1000);
      const det = cleanDetail(g, d);
      if (!Object.keys(set).length && !Object.keys(det).length) return no(400, 'Không có trường nào để cập nhật');
      tx(() => {
        set.updated_at = sqlNow(); db.prepare(`UPDATE assets SET ${Object.keys(set).map(k => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...set, id });
        if (Object.keys(det).length) { db.prepare(`INSERT OR IGNORE INTO ${t.table} (asset_id) VALUES (?)`).run(id); db.prepare(`UPDATE ${t.table} SET ${Object.keys(det).map(k => `${k} = @${k}`).join(', ')} WHERE asset_id = @id`).run({ ...det, id }); }
        db.prepare("INSERT INTO asset_events (asset_id, org_id, at, kind, by_user, note) VALUES (?, ?, ?, 'update', ?, ?)").run(id, row.org_id, Date.now(), u.id, 'Sửa: ' + [...Object.keys(set).filter(k => k !== 'updated_at'), ...Object.keys(det)].join(', '));
      });
      send(res, 200, { asset: assetRow(db.prepare('SELECT * FROM assets WHERE id = ?').get(id)), detail: detailOf(row) }); return true;
    }
    if (!im[2] && m === 'DELETE') {   // chỉ khi chưa có thao tác nào ngoài "nhập" (nhập nhầm); còn lại phải thanh lý — mã đã cấp không tái sử dụng
      if (db.prepare("SELECT 1 FROM asset_events WHERE asset_id = ? AND kind NOT IN ('create', 'update')").get(id)) return no(400, 'Tài sản đã có lịch sử cấp phát / thu hồi: không xóa được, hãy dùng "Thanh lý".');
      tx(() => { db.prepare('DELETE FROM asset_events WHERE asset_id = ?').run(id); db.prepare(`DELETE FROM ${t.table} WHERE asset_id = ?`).run(id); db.prepare('DELETE FROM assets WHERE id = ?').run(id); });
      auth.audit(u, 'asset_delete', `${LABEL[g]}: ${row.code} "${row.name}"`, req);
      send(res, 200, { deleted: id }); return true;
    }
    if (im[2] && m === 'POST') {   // sự kiện vòng đời: đổi trạng thái / người giữ
      const d = await readBody(req), kind = String(d.kind || ''), f = FLOW[g][kind];
      if (!f) return no(400, 'Thao tác không hợp lệ với nhóm tài sản này.');
      if (row.status === DISPOSED || (f[1] !== '*' && !f[1].includes(row.status))) return no(400, `Không ${EVENT_LABEL[kind].toLowerCase()} được khi tài sản đang "${row.status}".`);
      let dept = row.dept_id, holder = row.holder_id;
      if (kind === 'issue') {
        dept = intOrNull(d.dept_id); holder = intOrNull(d.holder_id);
        if (Number.isNaN(dept) || Number.isNaN(holder) || (dept == null && holder == null)) return no(400, 'Hãy chọn phòng / người nhận.');
        checkHolder(a, g, row.org_id, dept, holder);
      } else if (['recall', 'stock', 'dispose'].includes(kind)) { dept = null; holder = null; }   // về kho / thanh lý: không còn người giữ (quản trị viên phòng thu hồi xong thì tài sản ra khỏi phạm vi của họ — đúng nghiệp vụ)
      const before = row.status + (holderText(row.dept_id, row.holder_id) ? ' · ' + holderText(row.dept_id, row.holder_id) : ''), after = f[0] + (holderText(dept, holder) ? ' · ' + holderText(dept, holder) : '');
      tx(() => {
        db.prepare('UPDATE assets SET status = ?, dept_id = ?, holder_id = ?, updated_at = ? WHERE id = ?').run(f[0], dept, holder, sqlNow(), id);
        db.prepare('INSERT INTO asset_events (asset_id, org_id, at, kind, from_text, to_text, minutes_code, by_user, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, row.org_id, Date.now(), kind, before, after, txt(d.minutes_code, 60), u.id, txt(d.note, 1000));
      });
      auth.audit(u, 'asset_' + kind, `${row.code} "${row.name}": ${before} → ${after}`, req);
      send(res, 200, { asset: assetRow(db.prepare('SELECT * FROM assets WHERE id = ?').get(id)), events: eventsOf(id) }); return true;
    }
  }
  return no(404, 'Không có API này');
}

/** Thiết bị hết bảo hành trong [from, to] mà người u quản lý (lịch hợp nhất) */
const warrantyBetween = (u, from, to) => { if (!ON) return []; const a = access(u); if (!a.device) return []; return db.prepare(`SELECT a.id, a.code, a.name, d.warranty_until FROM assets a JOIN asset_device d ON d.asset_id = a.id WHERE a.group_key = 'device' AND a.status <> '${DISPOSED}' AND d.warranty_until BETWEEN ? AND ?${org.only(u, 'a.org_id')}${scopeSql(a, 'device')}`).all(from, to); };
module.exports = { ON, startAlerts, warrantyBetween, handle, access, anyAccess: u => ON && any(access(u)), secretOk, canAssign, nextCodes, GROUPS, LABEL };
