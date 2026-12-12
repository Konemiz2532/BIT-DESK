// server/assets.js — QLTS: Quản lý tài sản (Lần 195, đợt A bước 3). API /api/assets/* — chỉ hoạt động khi cfg.QLTS bật (khi đó bảng cts đã chuyển sang assets, xem migrate-qlts.js).
// Thiết kế: project note/DESIGN-qlts.md (mục 2, 10, 13b, 13c). Ba nhóm: cks (chứng thư chữ ký số), device (thiết bị điện tử), other (tài sản khác).
// QUYỀN (hàm access):
//   root: mọi nhóm, mọi tổ chức (theo tổ chức đang xem).
//   cks = nhóm NHẠY CẢM: chỉ người có dòng ở user_asset_groups (KỂ CẢ quản trị viên — không được phân thì không thấy).
//   device / other: quản trị viên thấy trong phạm vi quản trị (cấp tổ chức: cả tổ chức; phòng: tài sản do phòng mình + phòng con giữ); người được phân nhóm: cả tổ chức.
//   Được phân = xem + quản lý đầy đủ (một mức). Lãnh đạo cấp tỉnh, tài khoản chỉ-QLCT: server.js đã chặn trước khi tới đây.
//   MẬT KHẨU thiết bị CKS (xem / đặt / sửa), XUẤT BIÊN BẢN CKS, IMPORT file Cục CTS (chứa mật khẩu): chỉ root (phiên token) và người được phân nhóm đã nhập admin_key.
//   Quản trị viên (không phải root) KHÔNG BAO GIỜ — kể cả khi được phân nhóm cks (người dùng xác nhận 11/11/2026).
//   Phân nhóm: root (mọi người) và quản trị viên tổ chức (người trong tổ chức mình, chỉ nhóm chính mình có).
// CÔ LẬP TỔ CHỨC: mọi truy vấn lọc org.only / org.ok (bắt buộc). Phiên OTP của quản trị viên: tier.js ALLOW (xem + thêm / sửa, không xóa / import / biên bản / phân nhóm).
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
// Lần 398: biên bản bàn giao / thu hồi thiết bị + tài sản khác. data = ảnh chụp JSON lúc lập (in lại đúng nội dung cũ): { kind, at, orgName, giver, receiver, note, items }
db.exec(`CREATE TABLE IF NOT EXISTS asset_minutes (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, group_key TEXT NOT NULL, kind TEXT NOT NULL, code TEXT NOT NULL, at INTEGER NOT NULL, by_user INTEGER, data TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS asset_minutes_org ON asset_minutes (org_id, code);`);
const unmark = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');

// ===== Quyền =====
const grantsOf = uid => new Set(adb.prepare('SELECT group_key FROM user_asset_groups WHERE user_id = ?').all(uid).map(r => r.group_key));
/** { cks, device, other: true/false, scope: { device, other: null (cả tổ chức) | [id phòng] } } */
function access(u) {
  const none = { cks: false, device: false, other: false, scope: {} };
  if (!u || u.finOnly || auth.isProvLead(u)) return none;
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
/** Phân nhóm: root, quản trị viên tổ chức */
const canAssign = u => u.role === 'root' || auth.isSoAdmin(u);
/** Thấy được tài sản `row` (có org_id, group_key, dept_id) */
const sees = (u, a, row) => !!row && org.ok(u, row) && !!a[row.group_key] && (!a.scope[row.group_key] || a.scope[row.group_key].includes(row.dept_id));
const scopeSql = (a, g, col = 'a.dept_id') => a.scope[g] ? (a.scope[g].length ? ` AND ${col} IN (${a.scope[g].map(Number).join(',')})` : ' AND 0') : '';

// ===== Chứng thư chữ ký số: giữ đúng hình dạng dòng của API /api/cts cũ (giao diện CTS hiện tại dùng lại) =====
const CKS_SELECT = `SELECT a.id, a.name, a.code AS device, c.code, c.password, c.issuer, c.doc, c.doc_date, c.received, c.handover, c.manager, c.type, c.state, c.hstate,
  a.note, c.legacy_minutes, a.created_at, a.updated_at, a.org_id, a.group_key, a.dept_id FROM assets a JOIN asset_cks c ON c.asset_id = a.id WHERE a.group_key = 'cks'`;
const getCks = id => db.prepare(CKS_SELECT + ' AND a.id = ?').get(id);
const mask = (r, u) => { const { group_key, dept_id, ...x } = r; return secretOk(u) ? x : { ...x, password: '', hasPassword: !!r.password }; };
const cleanCks = d => Object.fromEntries([...FIELDS, 'doc_date'].filter(k => k in d).map(k => { const v = String(d[k] ?? '').trim(); return [k, k === 'manager' ? v.replace(/\s+/g, ' ') : v]; }));
const CKS_LABEL = { name: 'Tên', device: 'Mã thiết bị', code: 'Mã CTS', password: 'Mật khẩu', issuer: 'Đơn vị cấp', doc: 'Số văn bản đề nghị', doc_date: 'Ngày văn bản đề nghị', received: 'Thời gian nhận', handover: 'Thời gian bàn giao',
  manager: 'Cơ quan quản lý trực tiếp', type: 'Loại thiết bị', state: 'Tình trạng', hstate: 'Thay đổi về bàn giao', note: 'Ghi chú' };
/** Ghi một chứng thư (đã kiểm quyền): chia trường vào assets / asset_cks, đồng bộ status, ghi sự kiện (mật khẩu: chỉ ghi "đổi", không ghi giá trị) */
const SIM_PW = '123456', isSim = t => /SIMPKI/i.test(String(t || ''));   // SIMPKI luôn có mật khẩu ban đầu 123456 (đúng cột "Mật khẩu ban đầu" của biên bản)
function saveCks(u, id, set, kind = 'update') {
  const old = getCks(id), ks = Object.keys(set).filter(k => (set[k] ?? '') !== (old[k] ?? ''));
  if (!ks.length) return;
  const nx = { ...old, ...set }, A = {}, C = {};
  if (isSim(nx.type) && !nx.password) { set = { ...set, password: SIM_PW }; if (!ks.includes('password')) ks.push('password'); nx.password = SIM_PW; }   // SIMPKI: mật khẩu trống → tự đặt 123456
  for (const k of ks) { if (k === 'device') A.code = set[k]; else if (k === 'name' || k === 'note') A[k] = set[k]; else C[k] = set[k]; }
  A.status = nx.hstate || nx.state || ''; A.updated_at = sqlNow();
  try { db.prepare(`UPDATE assets SET ${Object.keys(A).map(k => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...A, id }); }
  catch (e) { if (/UNIQUE/.test(e.message)) throw err(`Mã thiết bị "${set.device}" đã có ở chứng thư khác của tổ chức.`, 409); throw e; }
  if (Object.keys(C).length) db.prepare(`UPDATE asset_cks SET ${Object.keys(C).map(k => `${k} = @${k}`).join(', ')} WHERE asset_id = @id`).run({ ...C, id });
  const note = ks.map(k => k === 'password' ? 'Mật khẩu: đổi' : `${CKS_LABEL[k] || k}: ${old[k] || '(trống)'} → ${set[k] || '(trống)'}`).join('; ').slice(0, 1000);
  db.prepare('INSERT INTO asset_events (asset_id, org_id, at, kind, from_text, to_text, by_user, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, old.org_id, Date.now(), kind, old.hstate || old.state || '', A.status, u ? u.id : null, note);
}
function createCks(u, d, orgId) {
  const now = sqlNow(), st = d.hstate || d.state || '';
  let id;
  try { id = Number(db.prepare("INSERT INTO assets (group_key, org_id, code, name, status, note, created_at, updated_at, created_by) VALUES ('cks', ?, ?, ?, ?, ?, ?, ?, ?)").run(orgId, d.device || '', d.name, st, d.note || '', now, now, u.id).lastInsertRowid); }
  catch (e) { if (/UNIQUE/.test(e.message)) throw err(`Mã thiết bị "${d.device}" đã có ở chứng thư khác của tổ chức.`, 409); throw e; }
  if (isSim(d.type) && !d.password) d.password = SIM_PW;
  const C = mig.CKS_COLS.filter(k => k !== 'legacy_minutes');
  db.prepare(`INSERT INTO asset_cks (asset_id, ${C.join(', ')}) VALUES (?, ${C.map(() => '?').join(', ')})`).run(id, ...C.map(k => d[k] || ''));
  db.prepare("INSERT INTO asset_events (asset_id, org_id, at, kind, to_text, by_user, note) VALUES (?, ?, ?, 'create', ?, ?, 'Thêm chứng thư')").run(id, orgId, Date.now(), st, u.id);
  return id;
}
try { const n = db.prepare("UPDATE asset_cks SET password = ? WHERE (password IS NULL OR password = '') AND UPPER(COALESCE(type, '')) LIKE '%SIMPKI%'").run(SIM_PW).changes; if (n) console.log(`[QLTS] SIMPKI: đặt mật khẩu ban đầu ${SIM_PW} cho ${n} chứng thư đang để trống`); } catch { /* bảng chưa có (chưa chuyển QLTS) */ }
/** Đơn vị quản lý gõ tự do: chưa có trong danh mục của tổ chức thì tự thêm */
const ensureUnit = (name, orgId) => {
  if (name && !db.prepare('SELECT name FROM units WHERE org_id IS ?').all(orgId).some(x => nkey(x.name) === nkey(name))) { try { db.prepare('INSERT INTO units (name, org_id) VALUES (?, ?)').run(name, orgId); } catch { /* trùng */ } }
};

// ===== Thiết bị / tài sản khác =====
const DETAIL = {
  device: { table: 'asset_device', cols: ['kind', 'brand', 'model', 'serial', 'bought', 'supplier', 'warranty_until', 'ip', 'mac', 'config', 'price', 'in_use_from', 'dep_years', 'salvage'] },
  other: { table: 'asset_other', cols: ['kind', 'price', 'in_use_from', 'location', 'dep_years', 'salvage'] }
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
const EVENT_LABEL = { create: 'Nhập', import: 'Chuyển dữ liệu cũ', update: 'Sửa', issue: 'Cấp phát', recall: 'Thu hồi', repair: 'Gửi sửa / bảo hành', broken: 'Báo hỏng', stock: 'Nhập lại kho', needfix: 'Cần sửa', dispose: 'Thanh lý', minutes: 'Xuất biên bản', note: 'Ghi chú', inventory: 'Kiểm kê' };
const deptName = id => id ? (adb.prepare('SELECT name FROM departments WHERE id = ?').get(id) || {}).name || '' : '';
const userName = id => id ? (r => r ? r.full_name || r.username : '')(adb.prepare('SELECT full_name, username FROM users WHERE id = ?').get(id)) : '';
const holderText = (dept, user) => [deptName(dept), userName(user)].filter(Boolean).join(' · ');
/** Người / phòng nhận: phải thuộc tổ chức của tài sản; quản trị viên phòng (phạm vi hẹp) chỉ giao trong phạm vi mình */
function checkHolder(a, g, orgId, deptId, userId) {
  if (deptId != null) {
    const d = adb.prepare('SELECT id, org_id, level FROM departments WHERE id = ?').get(deptId);
    if (!d || d.level < 3 || d.org_id !== orgId) throw err('Phòng / đơn vị nhận không thuộc tổ chức này.');
    if (a.scope[g] && !a.scope[g].includes(deptId)) throw err('Phòng / đơn vị nằm ngoài phạm vi quản trị của bạn.', 403);
  } else if (a.scope[g]) throw err('Hãy chọn phòng / đơn vị trong phạm vi quản trị của bạn.');
  if (userId != null) {
    const x = adb.prepare('SELECT id, org_id, active, fin_only, role, department_id FROM users WHERE id = ?').get(userId);
    if (!x || !x.active || x.fin_only || x.role === 'root' || auth.isProvLead(x) || x.org_id !== orgId) throw err('Người nhận không hợp lệ (phải là tài khoản đang hoạt động của tổ chức này).');
    if (deptId != null && x.department_id !== deptId && !auth.deptSubtree(deptId).includes(x.department_id)) throw err('Người nhận không thuộc phòng / đơn vị đã chọn.');
  }
}
const intOrNull = v => v === '' || v == null ? null : Number.isInteger(+v) && +v > 0 ? +v : NaN;
function cleanDetail(g, d) {
  const out = {};
  for (const k of DETAIL[g].cols) if (k in d) {
    if (k === 'price' || k === 'salvage') { const v = d[k] === '' || d[k] == null ? null : Math.round(+d[k]); if (v != null && !(v >= 0 && v < 1e13)) throw err(k === 'price' ? 'Nguyên giá không hợp lệ.' : 'Giá trị thu hồi không hợp lệ.'); out[k] = v; }
    else if (k === 'dep_years') { const v = d[k] === '' || d[k] == null ? null : +d[k]; if (v != null && !(Number.isInteger(v) && v >= 0 && v <= 100)) throw err('Số năm khấu hao phải là số nguyên từ 0 đến 100.'); out[k] = v; }
    else if (['bought', 'warranty_until', 'in_use_from'].includes(k)) { const v = txt(d[k], 10); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw err('Ngày phải có dạng yyyy-mm-dd.'); out[k] = v; }
    else out[k] = txt(d[k], k === 'config' ? 2000 : 200);
  }
  return out;
}
/** Cấp n mã liên tiếp cho tổ chức (gọi TRONG giao dịch thêm tài sản): <mã tổ chức>-<d><m><yy>-<số 4 chữ số> */
function nextCodes(orgId, n, when = new Date()) {
  const ac = (adb.prepare('SELECT asset_code FROM departments WHERE id = ? AND level = 2').get(orgId) || {}).asset_code;
  if (!ac) throw err('Tổ chức chưa có "mã tài sản" (Quản trị → Cơ cấu tổ chức → sửa tổ chức). Cần có mã này trước khi thêm thiết bị / tài sản.');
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
const eventsOf = id => db.prepare("SELECT e.id, e.at, e.kind, e.from_text, e.to_text, e.minutes_code, e.by_user, e.note, (SELECT m.id FROM asset_minutes m WHERE m.org_id = e.org_id AND m.code = e.minutes_code AND e.minutes_code <> '') AS minutes_id FROM asset_events e WHERE e.asset_id = ? ORDER BY e.at DESC, e.id DESC LIMIT 200").all(id)
  .map(e => ({ ...e, kindLabel: EVENT_LABEL[e.kind] || e.kind, byName: e.by_user ? userName(e.by_user) : 'Hệ thống' }));

/** Cây tổ chức (cơ quan cấp 1 → tổ chức → phòng / đơn vị → phòng con) trong phạm vi người xem: [{ id, name, level, parent }] — nút của tổ chức khác không lọt vào (non-root: chỉ tổ chức mình + tổ tiên) */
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
    ['warranty_until', 'Bảo hành đến', 14], ['ip', 'Địa chỉ IP', 16], ['mac', 'Địa chỉ MAC', 18], ['config', 'Cấu hình', 30], ['price', 'Nguyên giá (đồng)', 18], ['in_use_from', 'Đưa vào sử dụng từ', 18], ['dep_years', 'Số năm khấu hao', 14], ['salvage', 'Giá trị thu hồi (đồng)', 18],
    ['note', 'Ghi chú', 24], ['dept', 'Phòng / đơn vị giữ', 28]],
  other: [['name', 'Tên *', 30], ['quantity', 'Số lượng', 10], ['kind', 'Loại', 16], ['price', 'Nguyên giá (đồng)', 18], ['in_use_from', 'Đưa vào sử dụng từ', 18], ['location', 'Vị trí / Phòng', 22], ['dep_years', 'Số năm khấu hao', 14], ['salvage', 'Giá trị thu hồi (đồng)', 18], ['note', 'Ghi chú', 24], ['dept', 'Phòng / đơn vị giữ', 28]]
};
const XL_SAMPLE = {
  device: ['Laptop Dell Latitude 5440', 1, 'Laptop', 'Dell', 'Latitude 5440', 'ABC1234', '15/03/2026', 'Công ty ABC', '15/03/2029', '', '', 'Core i5, 16GB, 512GB SSD', 18500000, '01/04/2026', 5, 0, '', ''],
  other: ['Ghế xoay văn phòng', 20, 'Ghế', 1200000, '01/04/2026', 'Phòng 204', 5, 0, '', '']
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
    for (const k of ['price', 'salvage']) if (k in d && !bad) { const v = d[k].replace(/[.\s₫đ]/g, '').replace(',', '.'); if (v && !(Number(v) >= 0)) bad = `${k === 'price' ? 'Nguyên giá' : 'Giá trị thu hồi'} "${d[k]}" không phải số`; else d[k] = v ? Math.round(Number(v)) : ''; }
    if ('dep_years' in d && !bad && d.dep_years !== '') { if (!(Number.isInteger(Number(d.dep_years)) && Number(d.dep_years) >= 0 && Number(d.dep_years) <= 100)) bad = `Số năm khấu hao "${d.dep_years}" phải là số nguyên từ 0 đến 100`; else d.dep_years = Number(d.dep_years); }
    if (bad) { skip(bad); continue; }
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

/** Mỗi ngày một lần (sau 07:30): báo người quản lý thiết bị của từng tổ chức các thiết bị còn đúng 30 / 14 / 7 / 3 / 1 / 0 ngày bảo hành (kênh Thông báo hệ thống) */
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
      if (now.getDay() === 1) { const n = stockReminders(now); if (n) log(`Kiểm kê tài sản: đã nhắc ${n} người`); }   // sáng thứ Hai
    } catch (e) { log('Lỗi nhắc bảo hành:', e.message); }
  };
  tick(); setInterval(tick, 60000);
}

// ===== Khấu hao (Lần 248): đường thẳng theo THÁNG, chỉ nhóm thiết bị / tài sản khác =====
// Quy ước: tháng đưa vào sử dụng chưa tính; từ tháng liền sau, mỗi tháng trừ (nguyên giá − giá trị thu hồi) / (số năm × 12); dừng khi hết số tháng hoặc khi thanh lý.
// Ngày bắt đầu = "Đưa vào sử dụng từ" (thiết bị chưa có thì lấy "Ngày mua"). Thiếu nguyên giá / số năm / ngày bắt đầu → "chưa đủ thông tin", không tính.
const ymOf = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? +m[1] * 12 + (+m[2] - 1) : null; };
function deprOf(r, asOf) {
  const price = r.price == null || r.price === '' ? null : +r.price, years = r.dep_years == null || r.dep_years === '' ? null : +r.dep_years, miss = [];
  if (!(price > 0)) miss.push('nguyên giá'); if (!(years > 0)) miss.push('số năm khấu hao'); if (ymOf(r.start) == null) miss.push('ngày đưa vào sử dụng');
  if (miss.length) return { ok: false, reason: 'Thiếu ' + miss.join(', ') };
  const salvage = Math.min(Math.max(0, +r.salvage || 0), price), total = years * 12, base = price - salvage, cap = r.endIso && r.endIso < asOf ? r.endIso : asOf;
  const months = Math.max(0, Math.min(total, ymOf(cap) - ymOf(r.start))), acc = months >= total ? base : Math.round(base / total * months);
  return { ok: true, price, salvage, years, months, totalMonths: total, monthly: Math.round(base / total), accumulated: acc, remaining: price - acc, pct: base ? Math.round(acc / base * 100) : 100, start: r.start };
}
/** Ngày thanh lý (yyyy-mm-dd) của tài sản đã thanh lý; '' nếu chưa */
const endOf = (id, status) => { if (status !== DISPOSED) return ''; const e = db.prepare("SELECT MAX(at) AS at FROM asset_events WHERE asset_id = ? AND kind = 'dispose'").get(id); return e && e.at ? today(new Date(e.at)) : ''; };
function deprRows(u, a, g, asOf, withDisposed) {
  const out = [];
  for (const k of ['device', 'other']) {
    if (!a[k] || (g && g !== k)) continue; const t = DETAIL[k];
    const rows = db.prepare(`SELECT a.id, a.code, a.name, a.status, d.kind, d.price, d.dep_years, d.salvage, ${k === 'device' ? "COALESCE(NULLIF(d.in_use_from, ''), d.bought)" : 'd.in_use_from'} AS start,
      (SELECT MAX(e.at) FROM asset_events e WHERE e.asset_id = a.id AND e.kind = 'dispose') AS disposed_at FROM assets a LEFT JOIN ${t.table} d ON d.asset_id = a.id
      WHERE a.group_key = '${k}'${org.only(u, 'a.org_id')}${scopeSql(a, k)}${withDisposed ? '' : ` AND a.status <> '${DISPOSED}'`} ORDER BY a.id LIMIT 20000`).all();
    for (const r of rows) {
      const disposed = r.status === DISPOSED, dp = deprOf({ ...r, endIso: disposed && r.disposed_at ? today(new Date(r.disposed_at)) : '' }, asOf);
      out.push({ id: r.id, code: r.code, name: r.name, group: k, kind: r.kind || '', status: r.status, disposed, ...dp });
    }
  }
  return out;
}
const deprTotals = rows => rows.reduce((s, r) => { if (!r.ok) { s.missing++; return s; } if (r.disposed) return s; s.count++; s.price += r.price; s.accumulated += r.accumulated; s.remaining += r.remaining; return s; }, { count: 0, missing: 0, price: 0, accumulated: 0, remaining: 0 });
const validIso = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(Date.parse(s));

// ===== Kiểm kê định kỳ (Lần 248) =====
const RESULTS = { found: 'Có mặt', missing: 'Không thấy', damaged: 'Hỏng / cần xử lý', moved: 'Sai vị trí / người giữ' };
const RESULTS_ALL = { ...RESULTS, surplus: 'Thừa (ngoài danh sách)' };   // 'surplus' chỉ do quét mã ngoài danh sách tạo ra, không chọn tay
const CYCLE_MONTHS = 12;   // quá bấy nhiêu tháng chưa được kiểm kê thì coi là đến hạn
const stSees = (u, a, st) => !!st && st.group_key !== 'cks' && org.ok(u, st) && !!a[st.group_key] && (!a.scope[st.group_key] || st.created_by === u.id);   // quản trị viên phòng chỉ thấy đợt do mình tạo (danh sách chụp theo phạm vi của họ)
const stCounts = id => { const c = db.prepare("SELECT SUM(result <> 'surplus') AS total, SUM(result NOT IN ('', 'surplus')) AS checked, SUM(result = 'surplus') AS surplus, SUM(result = 'found') AS found, SUM(result = 'missing') AS missing, SUM(result = 'damaged') AS damaged, SUM(result = 'moved') AS moved FROM asset_stocktake_items WHERE stocktake_id = ?").get(id); return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v || 0])); };
const stRow = st => ({ id: st.id, name: st.name, group: st.group_key, groupLabel: LABEL[st.group_key], status: st.status, dept: deptName(st.dept_id), note: st.note, created_at: st.created_at, createdBy: userName(st.created_by), closed_at: st.closed_at, closedBy: userName(st.closed_by) });
const overdueSql = `COALESCE((SELECT MAX(i.checked_at) FROM asset_stocktake_items i WHERE i.asset_id = a.id AND i.result <> ''), CAST(strftime('%s', a.created_at) AS INTEGER) * 1000) < ?`;
const cutoff = (now = new Date()) => { const d = new Date(now); d.setMonth(d.getMonth() - CYCLE_MONTHS); return d.getTime(); };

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
      WHERE e.kind NOT IN ('import', 'inventory') AND (${vis})${org.only(u, 'a.org_id')} ORDER BY e.at DESC, e.id DESC LIMIT 20`).all()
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
    const users = adb.prepare(`SELECT id, full_name, username, department_id FROM users WHERE active = 1 AND fin_only = 0 AND org_id = ? AND role <> 'root' AND NOT ${auth.sqlProvLead()} ORDER BY full_name`).all(oid)
      .filter(x => !a.scope[g] || ids.has(x.department_id)).map(x => ({ id: x.id, name: x.full_name || x.username, dept_id: x.department_id }));
    send(res, 200, { depts, users }); return true;
  }

  // ---- Phân nhóm tài sản
  if (p === '/api/assets/access') {
    if (!canAssign(u)) return no(403, 'Chỉ root và quản trị viên tổ chức phân nhóm tài sản được.');
    if (m === 'GET') {
      const rows = adb.prepare(`SELECT id, username, full_name, role, department_id, org_id, position FROM users WHERE active = 1 AND fin_only = 0 AND role <> 'root' AND NOT ${auth.sqlProvLead()}${org.only(u)} ORDER BY full_name`).all();
      const atSo = new Set(adb.prepare('SELECT name FROM positions WHERE at_so = 1').all().map(x => x.name.trim().toLowerCase()));   // chức vụ cấp tổ chức (giống nhóm "Lãnh đạo tổ chức" của Quản trị → Tài khoản)
      const g = new Map(); for (const r of adb.prepare('SELECT user_id, group_key, granted_by, granted_at FROM user_asset_groups').all()) (g.get(r.user_id) || g.set(r.user_id, {}).get(r.user_id))[r.group_key] = { by: r.granted_by ? userName(r.granted_by) : 'Hệ thống chuyển đổi', at: r.granted_at };
      send(res, 200, { depts: orgTree(u), assignable: GROUPS.filter(k => a[k] && !a.scope[k]), users: rows.map(r => ({ id: r.id, name: r.full_name || r.username, username: r.username, role: r.role, dept: auth.deptLabel(r.department_id), deptId: r.department_id || null, orgId: r.org_id || null, atSo: r.role === 'unit_lead' || (!r.department_id && atSo.has(String(r.position || '').trim().toLowerCase())), groups: g.get(r.id) || {} })) });
      return true;
    }
    if (m === 'PUT') {
      const d = await readBody(req), uid = +d.userId, gk = String(d.group || '');
      if (!GROUPS.includes(gk)) return no(400, 'Nhóm tài sản không hợp lệ.');
      if (!a[gk] || a.scope[gk]) return no(403, 'Bạn chỉ phân được nhóm mà chính mình đang quản lý.');
      const t = adb.prepare('SELECT id, full_name, username, role, org_id, active, fin_only FROM users WHERE id = ?').get(uid);
      if (!t || !t.active || t.fin_only || t.role === 'root' || auth.isProvLead(t) || !org.ok(u, t)) return no(404, 'Không tìm thấy tài khoản.');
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
      if (!d.issuer && d.type) d.issuer = ctsImport.issuerOf(d.type);   // loại có chữ "MẬT" → Văn phòng Tỉnh ủy cấp; các loại còn lại → Cục cấp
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
      if ('type' in d && !('issuer' in d) && d.type !== old.type) d.issuer = ctsImport.issuerOf(d.type);   // đổi loại thiết bị → đơn vị cấp tự đổi theo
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
        const oid = org.mine(u);
        tx(() => { result.ready.forEach(x => saveCks(u, x.id, x.set, 'update')); result.created.forEach(x => { x.id = createCks(u, x.data, oid); ensureUnit(x.data.manager, oid); }); });
        auth.audit(u, 'cts_import', `${result.ready.length} bổ sung, ${result.created.length} thêm mới`, req);
      }
      send(res, 200, { mode: apply ? 'apply' : 'preview', total: fileRows.length, ...result }); return true;
    }
    if (p === '/api/assets/cks/minutes' && m === 'POST') {   // xuất biên bản .docx theo mẫu của tổ chức (có mật khẩu thiết bị)
      if (!secretOk(u)) { send(res, 403, secretErr(u)); return true; }
      const d = await readBody(req), ids = [...new Set((Array.isArray(d.ids) ? d.ids : []).map(Number).filter(Number.isInteger))];
      if (!ids.length || ids.length > 500) return no(400, 'Chưa chọn thiết bị nào');
      const got = new Map(db.prepare(`${CKS_SELECT} AND a.id IN (${ids.map(() => '?').join(',')})${org.only(u, 'a.org_id')}`).all(...ids).map(r => [r.id, r]));
      if (got.size !== ids.length) return no(404, 'Có thiết bị không còn trong danh sách (đã bị xóa?). Hãy tải lại trang.');
      const chosen = ids.map(id => got.get(id)), now = new Date(), day = today(now), blank = chosen.filter(r => !r.handover);
      if (new Set(chosen.map(r => r.org_id)).size > 1) return no(400, 'Biên bản chỉ gồm chứng thư của một tổ chức.');
      if (new Set(chosen.map(r => nkey(r.manager))).size > 1) return no(400, 'Biên bản bàn giao chỉ gồm chứng thư của CÙNG một cơ quan quản lý trực tiếp.');   // Lần 396
      d.code = String(d.code || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');   // mã biên bản không dấu
      if (blank.length) tx(() => blank.forEach(r => { saveCks(u, r.id, { handover: day }); r.handover = day; }));   // chưa có ngày bàn giao: lấy hôm nay, ghi luôn
      const oid = chosen[0].org_id, tf = orgcfg.templateFile(oid, ({ TOKEN: 'token', MAT: 'mat', SIMPKI: 'simpki' })[minutesDoc.kindOf(chosen[0].type)], org.defaultOrgId()), onode = adb.prepare('SELECT name FROM departments WHERE id = ?').get(oid);
      let out; try { out = minutesDoc.build(String(d.code || ''), chosen, now, { file: tf ? tf.file : null, orgName: onode ? onode.name : '' }); } catch (e) { throw err(e.message); }
      const code = txt(d.code, 60), ins = db.prepare("INSERT INTO asset_events (asset_id, org_id, at, kind, minutes_code, by_user, note) VALUES (?, ?, ?, 'minutes', ?, ?, ?)");
      const HANDED = 'ĐÃ BÀN GIAO', toHand = chosen.filter(r => !r.hstate || String(r.hstate).toUpperCase() === 'ĐANG LƯU TRỮ');   // xuất biên bản bàn giao xong: ĐANG LƯU TRỮ / chưa ghi → ĐÃ BÀN GIAO (không đụng chứng thư chờ / đã thu hồi)
      tx(() => {
        chosen.forEach(r => ins.run(r.id, r.org_id, Date.now(), code, u.id, `Xuất biên bản ${out.filename}`));
        toHand.forEach(r => saveCks(u, r.id, { hstate: HANDED }));
        if (code) chosen.forEach(r => db.prepare('UPDATE asset_cks SET legacy_minutes = ? WHERE asset_id = ? AND legacy_minutes IS NULL').run(code, r.id));   // Lần 399: khóa mã biên bản đã phát hành (không tính lại về sau)
      });
      auth.audit(u, 'minutes_export', `${out.filename} (${out.count} thiết bị)`, req);
      res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Cache-Control': 'no-store', 'X-Handover-Filled': String(blank.length), 'X-Handed-Over': String(toHand.length),
        'Content-Disposition': `attachment; filename="${out.filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(out.filename)}` });
      res.end(out.buffer); return true;
    }
    // ---- Lần 333: biên bản THU HỒI chứng thư số — chọn từng chứng thư (nhiều cái chung một biên bản), nhập lý do từng cái, in ra ký tay (không ký số)
    const RECALLED = 'ĐÃ THU HỒI', RECALL_DEFAULT = 'Không còn sử dụng';
    const recallDoc = (r, items) => {   // dựng file .docx từ ảnh chụp lúc lập biên bản
      const tf = orgcfg.templateFile(r.org_id, 'thuhoi', org.defaultOrgId()), onode = adb.prepare('SELECT name FROM departments WHERE id = ?').get(r.org_id);
      try { return minutesDoc.buildRecall(r.code, items, new Date(r.at), { file: tf ? tf.file : null, orgName: onode ? onode.name : '' }); } catch (e) { throw err(e.message); }
    };
    const sendDoc = (res, out, extra = {}) => {
      res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Cache-Control': 'no-store', ...extra,
        'Content-Disposition': `attachment; filename="${out.filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(out.filename)}` });
      res.end(out.buffer);
    };
    if (p === '/api/assets/cks/recall-reasons' && m === 'GET') {   // lý do đã từng nhập (gợi ý khi gõ): mới dùng gần đây nhất lên đầu, gộp trùng giữa các tổ chức (root)
      const seen = new Set(), list = db.prepare(`SELECT text, n FROM cks_recall_reasons WHERE 1 = 1${org.only(u, 'org_id')} ORDER BY last_at DESC LIMIT 200`).all().filter(r => !seen.has(r.text.toLowerCase()) && seen.add(r.text.toLowerCase()));
      send(res, 200, list.slice(0, 100)); return true;
    }
    if (p === '/api/assets/cks/recalls' && m === 'GET') {   // các biên bản thu hồi đã lập (mới nhất trước), kèm danh sách
      const rs = db.prepare(`SELECT id, org_id, code, at, by_user FROM cks_recalls WHERE 1 = 1${org.only(u, 'org_id')} ORDER BY id DESC LIMIT 200`).all();
      const it = db.prepare('SELECT asset_id, name, device, manager, reason FROM cks_recall_items WHERE recall_id = ? ORDER BY rowid');
      send(res, 200, rs.map(r => ({ id: r.id, code: r.code, at: r.at, byName: userName(r.by_user) || 'Hệ thống', items: it.all(r.id) }))); return true;
    }
    const rdoc = p.match(/^\/api\/assets\/cks\/recalls\/(\d+)\/doc$/);
    if (rdoc && m === 'GET') {   // in lại biên bản đã lập (đúng ngày và nội dung lúc lập)
      if (u.role === 'admin') return no(403, 'Quản trị viên (trừ root) không xuất được biên bản chữ ký số.');
      const r = db.prepare('SELECT * FROM cks_recalls WHERE id = ?').get(+rdoc[1]);
      if (!r || !org.ok(u, r)) return no(404, 'Không tìm thấy biên bản');
      sendDoc(res, recallDoc(r, db.prepare('SELECT manager, device, reason FROM cks_recall_items WHERE recall_id = ? ORDER BY rowid').all(r.id))); return true;
    }
    if (p === '/api/assets/cks/recall' && m === 'POST') {
      if (u.role === 'admin') return no(403, 'Quản trị viên (trừ root) không lập được biên bản thu hồi chữ ký số.');
      const d = await readBody(req), list = Array.isArray(d.items) ? d.items : [], ids = [...new Set(list.map(x => Number(x && x.id)).filter(Number.isInteger))];
      if (!ids.length) return no(400, 'Chưa chọn chứng thư nào');
      if (ids.length > 300) return no(400, 'Mỗi biên bản tối đa 300 chứng thư.');
      const reasonOf = new Map(list.map(x => [Number(x.id), txt(x.reason, 200) || RECALL_DEFAULT]));
      const got = new Map(db.prepare(`${CKS_SELECT} AND a.id IN (${ids.map(() => '?').join(',')})${org.only(u, 'a.org_id')}`).all(...ids).map(r => [r.id, r]));
      if (got.size !== ids.length) return no(404, 'Có chứng thư không còn trong danh sách (đã bị xóa?). Hãy tải lại trang.');
      const chosen = ids.map(id => got.get(id));
      if (new Set(chosen.map(r => r.org_id)).size > 1) return no(400, 'Biên bản chỉ gồm chứng thư của một tổ chức.');
      const done = chosen.filter(r => String(r.hstate || '').toUpperCase() === RECALLED);
      if (done.length) return no(409, `Đã thu hồi rồi: ${done.slice(0, 3).map(r => r.name).join('; ')}${done.length > 3 ? '…' : ''}. Hãy tải lại trang.`);
      const oid = chosen[0].org_id, tf = orgcfg.templateFile(oid, 'thuhoi', org.defaultOrgId());
      if (!tf) return no(400, 'Tổ chức của bạn chưa có file mẫu "thuhoi.docx": quản trị viên tổ chức tải lên ở Quản trị → Cấu hình tổ chức.');
      const now = new Date(), ymd = `${pad(now.getDate())}${pad(now.getMonth() + 1)}${String(now.getFullYear()).slice(2)}`;
      // dựng biên bản TRƯỚC khi ghi: lỗi mẫu thì chưa đổi gì
      const n0 = db.prepare('SELECT COUNT(*) AS c FROM cks_recalls WHERE org_id = ? AND code LIKE ?').get(oid, `TH-${ymd}-%`).c + 1, code = `TH-${ymd}-${pad(n0)}`;   // mã: TH-ddmmyy-số thứ tự trong ngày
      const out = recallDoc({ org_id: oid, code, at: now.getTime() }, chosen.map(r => ({ manager: r.manager, device: r.device, reason: reasonOf.get(r.id) }))); let rid;
      tx(() => {
        rid = Number(db.prepare('INSERT INTO cks_recalls (org_id, code, at, by_user) VALUES (?, ?, ?, ?)').run(oid, code, now.getTime(), u.id).lastInsertRowid);
        const insI = db.prepare('INSERT INTO cks_recall_items (recall_id, asset_id, name, device, manager, reason) VALUES (?, ?, ?, ?, ?, ?)');
        const upR = db.prepare('INSERT INTO cks_recall_reasons (org_id, text, n, last_at) VALUES (?, ?, 1, ?) ON CONFLICT(org_id, text) DO UPDATE SET n = n + 1, last_at = excluded.last_at');
        for (const r of chosen) {
          const reason = reasonOf.get(r.id);
          saveCks(u, r.id, { hstate: RECALLED }, 'recall');   // ghi sự kiện "Thu hồi" vào lịch sử chứng thư
          db.prepare("UPDATE asset_events SET minutes_code = ?, note = ? WHERE id = (SELECT MAX(id) FROM asset_events WHERE asset_id = ? AND kind = 'recall')").run(code, `Biên bản ${code} · Lý do: ${reason}`.slice(0, 1000), r.id);
          insI.run(rid, r.id, r.name, r.device || '', r.manager || '', reason);
          if (reason !== RECALL_DEFAULT) upR.run(oid, reason, Date.now());   // lý do tự gõ: nhớ lại để gợi ý lần sau (lý do mặc định luôn có sẵn)
        }
      });
      auth.audit(u, 'cks_recall', `${code} (${chosen.length} chứng thư)`, req);
      sendDoc(res, out, { 'X-Recall-Code': encodeURIComponent(code), 'X-Recall-Id': String(rid) }); return true;
    }
    // Đơn vị quản lý chứng thư (bảng units, riêng từng tổ chức): xem / thêm / sửa (đổi tên → cập nhật chứng thư) / xóa (root, quản trị viên được phân nhóm)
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

  // ---- Khấu hao (đọc): bảng + tổng; xuất Excel
  if ((p === '/api/assets/depreciation' || p === '/api/assets/depreciation-export') && m === 'GET') {
    if (!a.device && !a.other) return no(403, 'Chỉ nhóm Thiết bị điện tử và Tài sản khác có khấu hao.');
    const g = q.get('group') || '', asOf = q.get('as_of') || today();
    if (g && !(g === 'device' || g === 'other')) return no(400, 'Nhóm tài sản không hợp lệ.');
    if (!validIso(asOf)) return no(400, 'Ngày tính khấu hao phải có dạng yyyy-mm-dd.');
    const rows = deprRows(u, a, g, asOf, q.get('disposed') === '1');
    if (p.endsWith('-export')) {
      const head = ['Mã tài sản', 'Tên', 'Nhóm', 'Loại', 'Trạng thái', 'Ngày bắt đầu', 'Nguyên giá', 'Giá trị thu hồi', 'Số năm KH', 'Khấu hao / tháng', 'Số tháng đã KH', 'Hao mòn lũy kế', 'Giá trị còn lại', 'Ghi chú'];
      sendXlsx(res, `Khau-hao-${asOf}.xlsx`, writeXlsx({ name: 'Khấu hao', head, widths: [20, 30, 18, 16, 18, 14, 16, 16, 10, 16, 12, 16, 16, 28],
        rows: rows.map(r => [r.code, r.name, LABEL[r.group], r.kind, r.status, r.ok ? vnDate(r.start) : '', r.ok ? r.price : '', r.ok ? r.salvage : '', r.ok ? r.years : '', r.ok ? r.monthly : '', r.ok ? r.months : '', r.ok ? r.accumulated : '', r.ok ? r.remaining : '', r.ok ? (r.disposed ? 'Đã thanh lý' : '') : r.reason]) }));
      auth.audit(u, 'asset_export', `Khấu hao ${asOf}: ${rows.length} dòng`, req); return true;
    }
    send(res, 200, { asOf, rows, totals: deprTotals(rows) }); return true;
  }

  // ---- Tìm tài sản theo mã (mở từ mã QR trên nhãn)
  if (p === '/api/assets/by-code' && m === 'GET') {
    const code = txt(q.get('code'), 80).toLowerCase(); if (!code) return no(400, 'Thiếu mã tài sản.');
    const row = db.prepare("SELECT id, group_key, org_id, dept_id FROM assets WHERE lower(code) = ? AND group_key <> 'cks'" + org.only(u, 'org_id')).all(code).find(r => sees(u, a, r));
    if (!row) return no(404, 'Không tìm thấy tài sản có mã này (hoặc bạn không có quyền xem).');
    send(res, 200, { id: row.id, group: row.group_key }); return true;
  }

  // ---- Kiểm kê định kỳ
  if (p.startsWith('/api/assets/stocktakes')) {
    const gs = ['device', 'other'].filter(k => a[k]); if (!gs.length) return no(403, 'Kiểm kê chỉ có ở nhóm Thiết bị điện tử và Tài sản khác.');
    if (p === '/api/assets/stocktakes' && m === 'GET') {
      const vis = gs.map(k => `(s.group_key = '${k}'${a.scope[k] ? ` AND s.created_by = ${+u.id}` : ''})`).join(' OR ');
      const list = db.prepare(`SELECT s.* FROM asset_stocktakes s WHERE (${vis})${org.only(u, 's.org_id')} ORDER BY s.created_at DESC LIMIT 200`).all().map(s => ({ ...stRow(s), counts: stCounts(s.id) }));
      const cyc = {}, cut = cutoff();
      for (const k of gs) {
        const w = `a.group_key = '${k}' AND a.status <> '${DISPOSED}'${org.only(u, 'a.org_id')}${scopeSql(a, k)}`;
        cyc[k] = { total: db.prepare(`SELECT COUNT(*) AS c FROM assets a WHERE ${w}`).get().c, overdue: db.prepare(`SELECT COUNT(*) AS c FROM assets a WHERE ${w} AND ${overdueSql}`).get(cut).c,
          last: (list.filter(s => s.group === k && s.closed_at).sort((x, y) => y.closed_at - x.closed_at)[0] || {}).closed_at || null };
      }
      send(res, 200, { items: list, cycle: { months: CYCLE_MONTHS, groups: cyc }, results: RESULTS }); return true;
    }
    if (p === '/api/assets/stocktakes' && m === 'POST') {
      const d = await readBody(req), g = String(d.group || ''); if (!gs.includes(g)) return no(400, 'Hãy chọn nhóm Thiết bị điện tử hoặc Tài sản khác.');
      const oid = org.mine(u), dept = intOrNull(d.dept_id); if (Number.isNaN(dept)) return no(400, 'Phòng / đơn vị không hợp lệ.');
      let deptIds = null;
      if (dept != null) { const dd = adb.prepare('SELECT id, org_id, level FROM departments WHERE id = ?').get(dept); if (!dd || dd.level < 3 || dd.org_id !== oid) return no(400, 'Phòng / đơn vị không thuộc tổ chức này.'); if (a.scope[g] && !a.scope[g].includes(dept)) return no(403, 'Phòng / đơn vị nằm ngoài phạm vi quản trị của bạn.'); deptIds = auth.deptSubtree(dept); }
      const name = txt(d.name, 200) || `Kiểm kê ${LABEL[g].toLowerCase()} ${pad(new Date().getMonth() + 1)}/${new Date().getFullYear()}`;
      let where = `a.group_key = ? AND a.status <> ?${org.only(u, 'a.org_id')}${scopeSql(a, g)}`; const args = [g, DISPOSED];
      if (deptIds) where += ` AND a.dept_id IN (${deptIds.map(Number).join(',')})`;
      if (d.overdue) { where += ` AND ${overdueSql}`; args.push(cutoff()); }
      const items = db.prepare(`SELECT a.id, a.code, a.name, a.status, a.dept_id, a.holder_id FROM assets a WHERE ${where} ORDER BY a.code, a.id LIMIT 5001`).all(...args);
      if (!items.length) return no(400, 'Không có tài sản nào để kiểm kê theo lựa chọn này.');
      if (items.length > 5000) return no(400, 'Hơn 5000 tài sản trong một đợt — hãy chọn từng phòng / đơn vị.');
      let sid; tx(() => {
        sid = Number(db.prepare('INSERT INTO asset_stocktakes (org_id, group_key, name, dept_id, note, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)').run(oid, g, name, dept, txt(d.note, 500), Date.now(), u.id).lastInsertRowid);
        const ins = db.prepare('INSERT INTO asset_stocktake_items (stocktake_id, asset_id, code, name, status_then, holder_then) VALUES (?, ?, ?, ?, ?, ?)');
        for (const x of items) ins.run(sid, x.id, x.code, x.name, x.status, holderText(x.dept_id, x.holder_id));
      });
      auth.audit(u, 'stocktake_create', `${LABEL[g]}: "${name}" (${items.length} tài sản)`, req);
      send(res, 201, { id: sid, total: items.length }); return true;
    }
    const sm = p.match(/^\/api\/assets\/stocktakes\/(\d+)(?:\/(export|scan|close)|\/items\/(\d+))?$/);
    if (sm) {
      const sid = +sm[1], st = db.prepare('SELECT * FROM asset_stocktakes WHERE id = ?').get(sid);
      if (!stSees(u, a, st)) return no(404, 'Không tìm thấy đợt kiểm kê.');
      const open = st.status === 'open', sub = sm[2], iid = sm[3] && +sm[3];
      const itemOut = i => ({ id: i.id, asset_id: i.asset_id, code: i.code, name: i.name, status_then: i.status_then, holder_then: i.holder_then, result: i.result, resultLabel: RESULTS_ALL[i.result] || '', note: i.note, checkedBy: i.checked_by ? userName(i.checked_by) : '', checked_at: i.checked_at });
      const mark = (item, result, note) => {   // ghi kết quả một dòng + lịch sử tài sản
        const now = Date.now();
        tx(() => {
          db.prepare('UPDATE asset_stocktake_items SET result = ?, note = ?, checked_by = ?, checked_at = ? WHERE id = ?').run(result, note, result ? u.id : null, result ? now : null, item.id);
          if (result) db.prepare("INSERT INTO asset_events (asset_id, org_id, at, kind, to_text, by_user, note) VALUES (?, ?, ?, 'inventory', ?, ?, ?)").run(item.asset_id, st.org_id, now, RESULTS_ALL[result], u.id, txt(`Đợt "${st.name}"${note ? ': ' + note : ''}`, 500));
        });
        return db.prepare('SELECT * FROM asset_stocktake_items WHERE id = ?').get(item.id);
      };
      if (!sub && !iid && m === 'GET') {
        const size = Math.min(200, Math.max(10, +q.get('size') || 50)), rs = q.get('result') || '', s = txt(q.get('q'), 100).toLowerCase(), args = [sid]; let w = 'stocktake_id = ?';
        if (rs === 'pending') w += " AND result = ''"; else if (RESULTS_ALL[rs]) { w += ' AND result = ?'; args.push(rs); }
        if (s) { w += ' AND (lower(code) LIKE ? OR lower(name) LIKE ?)'; args.push(`%${s}%`, `%${s}%`); }
        const total = db.prepare(`SELECT COUNT(*) AS c FROM asset_stocktake_items WHERE ${w}`).get(...args).c, pages = Math.max(1, Math.ceil(total / size)), page = Math.min(pages, Math.max(1, +q.get('page') || 1));
        const items = db.prepare(`SELECT * FROM asset_stocktake_items WHERE ${w} ORDER BY (result <> ''), (result = 'surplus'), code, id LIMIT ? OFFSET ?`).all(...args, size, (page - 1) * size).map(itemOut);
        send(res, 200, { stocktake: stRow(st), counts: stCounts(sid), items, total, page, pages, results: RESULTS }); return true;
      }
      if (sub === 'export' && m === 'GET') {
        const rows = db.prepare('SELECT * FROM asset_stocktake_items WHERE stocktake_id = ? ORDER BY code, id').all(sid).map(itemOut), head = ['Mã tài sản', 'Tên', 'Trạng thái lúc kiểm kê', 'Người giữ lúc kiểm kê', 'Kết quả', 'Ghi chú', 'Người kiểm', 'Thời điểm'];
        sendXlsx(res, `Kiem-ke-${st.id}-${today()}.xlsx`, writeXlsx({ name: 'Kiểm kê', head, widths: [22, 32, 20, 28, 20, 28, 20, 18], rows: rows.map(r => [r.code, r.name, r.status_then, r.holder_then, r.resultLabel || 'Chưa kiểm', r.note, r.checkedBy, r.checked_at ? new Date(r.checked_at).toLocaleString('vi-VN') : '']) }));
        auth.audit(u, 'asset_export', `Kiểm kê "${st.name}": ${rows.length} dòng`, req); return true;
      }
      if (iid && m === 'PUT') {
        if (!open) return no(400, 'Đợt kiểm kê đã đóng, không sửa kết quả được.');
        const d = await readBody(req), result = String(d.result ?? ''); if (result && !RESULTS[result]) return no(400, 'Kết quả không hợp lệ.');
        const item = db.prepare('SELECT * FROM asset_stocktake_items WHERE id = ? AND stocktake_id = ?').get(iid, sid); if (!item) return no(404, 'Không tìm thấy dòng kiểm kê.');
        if (item.result === 'surplus') return no(400, 'Dòng "Thừa" không đổi kết quả được — bấm Bỏ dòng nếu ghi nhầm.');
        const out = mark(item, result, txt(d.note, 500)); send(res, 200, { item: itemOut(out), counts: stCounts(sid) }); return true;
      }
      if (iid && m === 'DELETE') {   // bỏ dòng "Thừa" ghi nhầm (dòng trong danh sách chụp sẵn thì không xóa)
        if (!open) return no(400, 'Đợt kiểm kê đã đóng.');
        const item = db.prepare('SELECT * FROM asset_stocktake_items WHERE id = ? AND stocktake_id = ?').get(iid, sid); if (!item) return no(404, 'Không tìm thấy dòng kiểm kê.');
        if (item.result !== 'surplus') return no(400, 'Chỉ bỏ được dòng "Thừa" do quét mã thêm vào.');
        db.prepare('DELETE FROM asset_stocktake_items WHERE id = ?').run(item.id); send(res, 200, { deleted: item.id, counts: stCounts(sid) }); return true;
      }
      if (sub === 'scan' && m === 'POST') {
        if (!open) return no(400, 'Đợt kiểm kê đã đóng.');
        const d = await readBody(req), code = txt(d.code, 120).toLowerCase(), item = code && db.prepare('SELECT * FROM asset_stocktake_items WHERE stocktake_id = ? AND lower(code) = ?').get(sid, code);
        if (!item) {   // ngoài danh sách chụp: nếu là tài sản của tổ chức (cùng nhóm, bạn được xem) thì hỏi có ghi "Thừa" không; chưa có trong hệ thống thì báo
          const row = code && db.prepare(`SELECT id, code, name, status, dept_id, holder_id, org_id, group_key FROM assets WHERE lower(code) = ? AND group_key = ?${org.only(u, 'org_id')}`).all(code, st.group_key).find(r => r.org_id === st.org_id && sees(u, a, r));
          if (!row) return no(404, `Mã "${code}" không có trong hệ thống (hoặc không thuộc nhóm ${LABEL[st.group_key].toLowerCase()} bạn được xem).`);
          if (!d.surplus) { send(res, 200, { notIn: true, asset: { id: row.id, code: row.code, name: row.name } }); return true; }
          const id = Number(db.prepare('INSERT INTO asset_stocktake_items (stocktake_id, asset_id, code, name, status_then, holder_then) VALUES (?, ?, ?, ?, ?, ?)').run(sid, row.id, row.code, row.name, row.status, holderText(row.dept_id, row.holder_id)).lastInsertRowid);
          const out = mark(db.prepare('SELECT * FROM asset_stocktake_items WHERE id = ?').get(id), 'surplus', 'Quét mã ngoài danh sách kiểm kê');
          send(res, 200, { item: itemOut(out), counts: stCounts(sid), surplus: true }); return true;
        }
        const was = item.result, out = was === 'found' || was === 'surplus' ? item : mark(item, 'found', '');
        send(res, 200, { item: itemOut(out), counts: stCounts(sid), already: was === 'found' || was === 'surplus' }); return true;
      }
      if (sub === 'close' && m === 'POST') {
        if (!open) return no(400, 'Đợt kiểm kê đã đóng.');
        db.prepare("UPDATE asset_stocktakes SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ?").run(Date.now(), u.id, sid);
        const c = stCounts(sid); auth.audit(u, 'stocktake_close', `"${st.name}": ${c.checked}/${c.total} đã kiểm, ${c.missing} không thấy, ${c.damaged} hỏng, ${c.moved} sai vị trí`, req);
        send(res, 200, { stocktake: stRow(db.prepare('SELECT * FROM asset_stocktakes WHERE id = ?').get(sid)), counts: c }); return true;
      }
      if (!sub && !iid && m === 'DELETE') {
        if (!open) return no(400, 'Đợt đã đóng là bản ghi lịch sử, không xóa.');
        tx(() => { db.prepare('DELETE FROM asset_stocktake_items WHERE stocktake_id = ?').run(sid); db.prepare('DELETE FROM asset_stocktakes WHERE id = ?').run(sid); });
        auth.audit(u, 'stocktake_delete', `"${st.name}"`, req); send(res, 200, { deleted: sid }); return true;
      }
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
  if (p === '/api/assets/import-template' && m === 'GET' && q.get('group') === 'cks') {   // Lần 334: file mẫu import chứng thư chờ cấp phát (đúng các cột cts-import.js đọc; không có cột Số định danh)
    if (!a.cks) return no(403, 'Nhóm Chứng thư chữ ký số chỉ dành cho người được phân nhóm này.');
    sendXlsx(res, 'Mau-import-chung-thu-so.xlsx', writeXlsx({ name: 'Chứng thư số', head: ['Tên chứng thư chữ ký số', 'Tổ chức', 'Số hiệu CTCKS', 'Số hiệu thiết bị', 'Mật khẩu thiết bị', 'Loại thiết bị', 'Đơn vị cấp', 'Số văn bản đề nghị', 'Ngày văn bản đề nghị', 'Thời gian nhận', 'Thời gian bàn giao', 'Tình trạng', 'Thay đổi về bàn giao', 'Ghi chú'],
      widths: [34, 34, 22, 22, 20, 22, 36, 22, 18, 16, 16, 16, 22, 28],
      rows: [['Nguyễn Văn A (ví dụ — xóa dòng này)', 'Ủy ban nhân dân phường ...', 'BIT2600000', 'TK2600000', 'Mật khẩu thiết bị', 'CTS TỔ CHỨC', '', '123/ĐN-VP', '', '', '', '', '', '']] })); return true;
  }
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
  // ---- Lần 398: biên bản BÀN GIAO (cấp phát) / THU HỒI thiết bị điện tử + tài sản khác: chọn nhiều tài sản → một lần đổi trạng thái + một biên bản .docx
  if (p === '/api/assets/handover/template' && m === 'GET') {   // mẫu có sẵn — tải về sửa rồi tải lên ở Quản trị → Cấu hình tổ chức
    res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Cache-Control': 'no-store', 'Content-Disposition': 'attachment; filename="taisan.docx"' });
    res.end(minutesDoc.defaultAssetTemplate()); return true;
  }
  if (p === '/api/assets/handover' && m === 'POST') {
    const d = await readBody(req), g = String(d.group || ''), kind = d.kind === 'recall' ? 'recall' : 'issue';
    if (!DETAIL[g]) return no(400, 'Nhóm tài sản không hợp lệ.'); if (!a[g]) return no(403, `Bạn không quản lý nhóm ${LABEL[g]}.`);
    const ids = [...new Set((Array.isArray(d.ids) ? d.ids : []).map(Number).filter(Number.isInteger))];
    if (!ids.length) return no(400, 'Chưa chọn tài sản nào.'); if (ids.length > 200) return no(400, 'Mỗi biên bản tối đa 200 tài sản.');
    const rows = ids.map(id => db.prepare('SELECT * FROM assets WHERE id = ?').get(id));
    if (rows.some(r => !r || r.group_key !== g || !sees(u, a, r))) return no(404, 'Có tài sản không còn trong danh sách (đã bị xóa?). Hãy tải lại trang.');
    if (new Set(rows.map(r => r.org_id)).size > 1) return no(400, 'Biên bản chỉ gồm tài sản của một tổ chức.');
    const ev = kind === 'issue' ? 'issue' : FLOW[g].recall ? 'recall' : 'stock', f = FLOW[g][ev], verb = kind === 'issue' ? 'cấp phát' : 'thu hồi';
    const bad = rows.filter(r => r.status === DISPOSED || (f[1] !== '*' && !f[1].includes(r.status)));
    if (bad.length) return no(400, `Không ${verb} được ${bad.length} tài sản: ${bad.slice(0, 3).map(r => `${r.code} (${r.status})`).join('; ')}${bad.length > 3 ? '…' : ''}`);
    let dept = null, holder = null;
    if (kind === 'issue') {
      dept = intOrNull(d.dept_id); holder = intOrNull(d.holder_id);
      if (Number.isNaN(dept) || Number.isNaN(holder) || (dept == null && holder == null)) return no(400, 'Hãy chọn phòng / người nhận.');
      checkHolder(a, g, rows[0].org_id, dept, holder);
    } else if (new Set(rows.map(r => `${r.dept_id || ''}:${r.holder_id || ''}`)).size > 1) return no(400, 'Biên bản thu hồi chỉ gồm tài sản đang do CÙNG một phòng / người giữ. Hãy lọc hoặc chọn lại.');
    const oid = rows[0].org_id, orgName = (adb.prepare('SELECT name FROM departments WHERE id = ?').get(oid) || {}).name || '';
    const person = id => id ? adb.prepare('SELECT full_name, username, position, department_id FROM users WHERE id = ?').get(id) || null : null;
    const side = (deptId, userId) => { const x = person(userId), dn = deptName(deptId || (x && x.department_id)); return { unit: dn ? `${dn} - ${orgName}` : orgName, name: x ? x.full_name || x.username : '', position: x ? x.position || '' : '' }; };
    const meSide = side(null, u.id);
    let giver = kind === 'issue' ? meSide : side(rows[0].dept_id, rows[0].holder_id), receiver = kind === 'issue' ? side(dept, holder) : meSide;
    const over = (s, o) => o && typeof o === 'object' ? { unit: txt(o.unit, 200) || s.unit, name: txt(o.name, 100) || s.name, position: txt(o.position, 100) || s.position } : s;   // người lập sửa được trước khi xuất
    giver = over(giver, d.giver); receiver = over(receiver, d.receiver);
    const now = new Date(), ymd = `${pad(now.getDate())}${pad(now.getMonth() + 1)}${String(now.getFullYear()).slice(2)}`;
    const ac = unmark((adb.prepare('SELECT asset_code FROM departments WHERE id = ?').get(oid) || {}).asset_code || 'TS').replace(/[^\w-]/g, '');
    const pre = `${ac}-${kind === 'issue' ? 'BG' : 'TH'}-${ymd}-`, n0 = db.prepare('SELECT COUNT(*) AS c FROM asset_minutes WHERE org_id = ? AND code LIKE ?').get(oid, pre + '%').c + 1, code = pre + pad(n0);   // <mã TC>-BG|TH-ddmmyy-số thứ tự trong ngày
    const condition = txt(d.condition, 100) || 'Bình thường', note = txt(d.note, 500);
    const items = rows.map(r => { const det = detailOf(r) || {}; return { id: r.id, code: r.code, name: r.name, model: g === 'device' ? [det.brand, det.model].filter(Boolean).join(' ') : det.kind || '', serial: g === 'device' ? det.serial || '' : '', condition, note: '' }; });
    const snap = { kind, at: now.getTime(), orgName, giver, receiver, note, items }, tf = orgcfg.templateFile(oid, 'taisan', org.defaultOrgId());
    let out; try { out = minutesDoc.buildAsset({ ...snap, code }, tf ? tf.file : null); } catch (e) { return no(400, e.message); }   // dựng TRƯỚC khi ghi: mẫu lỗi thì chưa đổi gì
    let mid;
    tx(() => {
      mid = Number(db.prepare('INSERT INTO asset_minutes (org_id, group_key, kind, code, at, by_user, data) VALUES (?, ?, ?, ?, ?, ?, ?)').run(oid, g, kind, code, now.getTime(), u.id, JSON.stringify(snap)).lastInsertRowid);
      for (const r of rows) {
        const nd = kind === 'issue' ? dept : null, nh = kind === 'issue' ? holder : null;
        const before = r.status + (holderText(r.dept_id, r.holder_id) ? ' · ' + holderText(r.dept_id, r.holder_id) : ''), after = f[0] + (holderText(nd, nh) ? ' · ' + holderText(nd, nh) : '');
        db.prepare('UPDATE assets SET status = ?, dept_id = ?, holder_id = ?, updated_at = ? WHERE id = ?').run(f[0], nd, nh, sqlNow(), r.id);
        db.prepare('INSERT INTO asset_events (asset_id, org_id, at, kind, from_text, to_text, minutes_code, by_user, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(r.id, r.org_id, now.getTime(), ev, before, after, code, u.id, `Biên bản ${code}${note ? ' · ' + note : ''}`.slice(0, 1000));
      }
    });
    auth.audit(u, 'asset_handover', `${code}: ${verb} ${rows.length} ${LABEL[g].toLowerCase()}`, req);
    send(res, 201, { id: mid, code, count: rows.length }); return true;
  }
  if (p === '/api/assets/handover' && m === 'GET') {   // các biên bản đã lập (mới nhất trước)
    const g = DETAIL[q.get('group')] ? q.get('group') : null, gs = (g ? [g] : ['device', 'other']).filter(k => a[k]);
    if (!gs.length) return no(403, 'Bạn không quản lý nhóm tài sản này.');
    const rs = db.prepare(`SELECT id, group_key, kind, code, at, by_user, data FROM asset_minutes WHERE group_key IN (${gs.map(() => '?').join(',')})${org.only(u, 'org_id')} ORDER BY id DESC LIMIT 200`).all(...gs);
    send(res, 200, rs.map(r => { const x = JSON.parse(r.data); return { id: r.id, group: r.group_key, kind: r.kind, code: r.code, at: r.at, byName: userName(r.by_user) || 'Hệ thống', count: x.items.length, giver: x.giver.unit, receiver: x.receiver.unit }; })); return true;
  }
  const hdm = p.match(/^\/api\/assets\/handover\/(\d+)\/doc$/);
  if (hdm && m === 'GET') {   // tải / in lại biên bản (đúng nội dung lúc lập, theo mẫu hiện tại của tổ chức)
    const r = db.prepare('SELECT * FROM asset_minutes WHERE id = ?').get(+hdm[1]);
    if (!r || !org.ok(u, r) || !a[r.group_key]) return no(404, 'Không tìm thấy biên bản');
    const tf = orgcfg.templateFile(r.org_id, 'taisan', org.defaultOrgId());
    let out; try { out = minutesDoc.buildAsset({ ...JSON.parse(r.data), code: r.code }, tf ? tf.file : null); } catch (e) { return no(400, e.message); }
    res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Cache-Control': 'no-store',
      'Content-Disposition': `attachment; filename="${out.filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(out.filename)}` });
    res.end(out.buffer); return true;
  }
  const im = p.match(/^\/api\/assets\/(\d+)(\/events)?$/);
  if (im) {
    const id = +im[1], row = db.prepare('SELECT * FROM assets WHERE id = ?').get(id);
    if (!row || !sees(u, a, row)) return no(404, 'Không tìm thấy tài sản');
    if (row.group_key === 'cks') return no(400, 'Chứng thư chữ ký số dùng mục riêng (/api/assets/cks).');
    const g = row.group_key, t = DETAIL[g];
    if (!im[2] && m === 'GET') { const det0 = detailOf(row) || {}, sk0 = db.prepare("SELECT s.*, i.id AS item_id, i.result FROM asset_stocktake_items i JOIN asset_stocktakes s ON s.id = i.stocktake_id WHERE i.asset_id = ? AND s.status = 'open' ORDER BY s.created_at DESC LIMIT 1").get(id); send(res, 200, { asset: assetRow(row), detail: det0, stock: sk0 && stSees(u, a, sk0) ? { id: sk0.id, name: sk0.name, item_id: sk0.item_id, result: sk0.result } : null, depr: deprOf({ ...det0, start: det0.in_use_from || det0.bought || '', endIso: endOf(id, row.status) }, today()), events: eventsOf(id), actions: Object.entries(FLOW[g]).filter(([, [, from]]) => row.status !== DISPOSED && (from === '*' || from.includes(row.status))).map(([k]) => ({ kind: k, label: EVENT_LABEL[k] })) }); return true; }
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
      tx(() => { db.prepare('DELETE FROM asset_events WHERE asset_id = ?').run(id); db.prepare('DELETE FROM asset_stocktake_items WHERE asset_id = ?').run(id); db.prepare(`DELETE FROM ${t.table} WHERE asset_id = ?`).run(id); db.prepare('DELETE FROM assets WHERE id = ?').run(id); });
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
/** Nhắc kiểm kê qua kênh Thông báo (reminders.sendDigest gọi vào sáng thứ Hai): mỗi người quản lý nhóm Thiết bị / Tài sản khác MỘT tin gộp — số tài sản quá 12 tháng chưa kiểm kê (trong phạm vi của họ)
 *  và các đợt kiểm kê mở quá 30 ngày chưa đóng (do chính họ tạo, hoặc mọi đợt của tổ chức với người không bị giới hạn phạm vi). Không có gì cần nhắc thì không gửi. Trả về số người nhận */
function stockReminders(now = new Date()) {
  const chat = require('./chat'), cut = cutoff(now), old = now.getTime() - 30 * 864e5; let sent = 0;
  const users = adb.prepare(`SELECT id, role, org_id, department_id, branch_id, fin_only FROM users WHERE active = 1 AND fin_only = 0 AND NOT ${auth.sqlProvLead()}`).all();
  for (const r of users) {
    const u = { id: r.id, role: r.role, org_id: r.org_id, orgId: r.org_id, department_id: r.department_id, departmentId: r.department_id, finOnly: false };
    if (u.role === 'root') continue;   // root xem mọi tổ chức: không gửi (tránh tin tổng hợp lẫn tổ chức)
    const a = access(u), gs = ['device', 'other'].filter(k => a[k]); if (!gs.length) continue;
    const lines = [];
    for (const g of gs) {
      const n = db.prepare(`SELECT COUNT(*) AS c FROM assets a WHERE a.group_key = ? AND a.status <> ?${org.only(u, 'a.org_id')}${scopeSql(a, g)} AND ${overdueSql}`).get(g, DISPOSED, cut).c;
      if (n) lines.push(`• ${LABEL[g]}: ${n} tài sản quá ${CYCLE_MONTHS} tháng chưa kiểm kê`);
      const o = db.prepare(`SELECT COUNT(*) AS c FROM asset_stocktakes s WHERE s.group_key = ? AND s.status = 'open' AND s.created_at < ?${org.only(u, 's.org_id')}${a.scope[g] ? ` AND s.created_by = ${+u.id}` : ''}`).get(g, old).c;
      if (o) lines.push(`• ${LABEL[g]}: ${o} đợt kiểm kê mở quá 30 ngày chưa đóng`);
    }
    if (!lines.length) continue;
    chat.notify(u.id, ['Nhắc kiểm kê tài sản:', ...lines, 'Bấm để mở trang Kiểm kê.'].join('\n'), 'stock', 0); sent++;
  }
  return sent;
}

/** Lần 288 (QLHTTT): tìm / kiểm tra tài sản (thiết bị, tài sản khác) mà người dùng XEM ĐƯỢC để gắn vào hệ thống thông tin */
function pickRows(u, where, args, lim) {
  const a = access(u), out = [];
  for (const g of ['device', 'other'].filter(k => a[k])) for (const r of db.prepare(`SELECT a.id, a.code, a.name, a.group_key, a.org_id, a.dept_id FROM assets a WHERE a.group_key = ?${scopeSql(a, g)}${where} ORDER BY a.name LIMIT 300`).all(g, ...args)) if (org.ok(u, r)) out.push({ id: r.id, code: r.code, name: r.name, group_key: r.group_key });
  return out.slice(0, lim);
}
const pick = (u, q) => ON ? pickRows(u, q ? ' AND (a.name LIKE ? OR a.code LIKE ?)' : '', q ? ['%' + q.replace(/[%_]/g, '') + '%', '%' + q.replace(/[%_]/g, '') + '%'] : [], 30) : [];
const pickIds = (u, ids) => ON && ids.length ? pickRows(u, ` AND a.id IN (${ids.map(() => '?').join(',')})`, ids, 60).map(r => r.id) : [];

module.exports = { pick, pickIds, ON, startAlerts, stockReminders, warrantyBetween, handle, access, anyAccess: u => ON && any(access(u)), secretOk, canAssign, nextCodes, GROUPS, LABEL };
