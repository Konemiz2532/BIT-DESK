// server/hr.js — QLNS: Quản lý nhân sự (Lần 354, đợt 0: nền). Thiết kế: project note/DESIGN-nhan-su.md.
// API /api/hr/*, CSDL riêng Data/hr.db (cấu trúc: snapshot-hr.sql, xuất bằng export-schema.js). Chức năng bật theo tổ chức bằng khóa 'hr' (features.js; 'hr_att', 'hr_pay' để dành cho chấm công / tiền lương).
// Dữ liệu thuộc về CƠ QUAN PHÁP NHÂN (legalOf của đơn vị người đó; không có nút pháp nhân thì lấy nút gốc của nhánh) — mỗi công ty / cơ quan là một "ngăn" riêng, không có số liệu cố định nào.
// Quyền:  root = mọi ngăn · "Nhân sự" (hr_roles.role = 'hr') = sửa hồ sơ / hợp đồng / ngày lễ, xem đủ trong ngăn mình · "Kế toán lương" ('payroll') và "Duyệt lương" ('approver') = xem đủ (dùng ở đợt tính lương)
//   · lãnh đạo (role 'lead') xem THÔNG TIN CƠ BẢN của cấp dưới trong đơn vị mình (không có số CCCD / mã số thuế / hợp đồng) · mọi người xem hồ sơ CỦA MÌNH · còn lại: 404.
//   Gán vai trò: root và quản trị viên cấp tổ chức (trong ngăn của họ). Mỗi lần người có quyền mở hồ sơ ĐẦY ĐỦ của người khác đều ghi nhật ký (chỉ root xem).
// Không KPI, không chấm điểm cá nhân.
const path = require('path'), cfg = require('./config-server'), open = require('./opendb'), auth = require('./auth'), { adb } = auth, features = require('./features'), org = require('./org');

const hdb = open(path.join(cfg.DATA_DIR, 'hr.db'), 'snapshot-hr.sql');
hdb.exec(`
CREATE TABLE IF NOT EXISTS hr_roles (user_id INTEGER NOT NULL, legal_id INTEGER NOT NULL, role TEXT NOT NULL, granted_by INTEGER, granted_at INTEGER NOT NULL, PRIMARY KEY (user_id, legal_id, role));
CREATE TABLE IF NOT EXISTS hr_employees (user_id INTEGER PRIMARY KEY, legal_id INTEGER NOT NULL, emp_code TEXT NOT NULL DEFAULT '', att_code TEXT NOT NULL DEFAULT '', join_day TEXT NOT NULL DEFAULT '', leave_day TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Đang làm', tax_code TEXT NOT NULL DEFAULT '', id_no TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS hr_emp_code ON hr_employees (legal_id, emp_code) WHERE emp_code <> '';
CREATE TABLE IF NOT EXISTS hr_contracts (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL, no TEXT NOT NULL DEFAULT '', start_day TEXT NOT NULL DEFAULT '', end_day TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS hr_con_user ON hr_contracts (user_id);
CREATE TABLE IF NOT EXISTS hr_dependents (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, relation TEXT NOT NULL DEFAULT '', tax_code TEXT NOT NULL DEFAULT '', from_month TEXT NOT NULL DEFAULT '', to_month TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS hr_dep_user ON hr_dependents (user_id);
CREATE TABLE IF NOT EXISTS hr_holidays (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, day TEXT NOT NULL, name TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS hr_hol_u ON hr_holidays (legal_id, day);
CREATE TABLE IF NOT EXISTS hr_access_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, viewer_id INTEGER NOT NULL, target_id INTEGER, what TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS hr_log_at ON hr_access_log (at);
`);

const STATUSES = ['Đang làm', 'Tạm nghỉ', 'Đã nghỉ'];
const CONTRACT_KINDS = ['Không xác định thời hạn', 'Xác định thời hạn', 'Thử việc', 'Thời vụ', 'Cộng tác viên'];
const ROLES = [
  { key: 'hr', label: 'Nhân sự', desc: 'Quản lý hồ sơ nhân viên, hợp đồng, ngày lễ; xem đầy đủ hồ sơ trong đơn vị.' },
  { key: 'payroll', label: 'Kế toán lương', desc: 'Xem đầy đủ hồ sơ để tính lương (dùng ở phần Tiền lương).' },
  { key: 'approver', label: 'Duyệt lương', desc: 'Giám đốc hoặc người được ủy quyền duyệt kỳ lương (dùng ở phần Tiền lương).' },
];
const ROLE_KEYS = ROLES.map(r => r.key);
// Ngày lễ cố định theo dương lịch (Bộ luật Lao động 2019, Điều 112). Tết Âm lịch, Giỗ Tổ Hùng Vương và ngày liền kề Quốc khánh thay đổi theo năm → Nhân sự tự nhập.
const FIXED_HOLIDAYS = [['01-01', 'Tết Dương lịch'], ['04-30', 'Ngày Giải phóng miền Nam'], ['05-01', 'Ngày Quốc tế Lao động'], ['09-02', 'Quốc khánh']];

const fail = (msg, code = 400) => Object.assign(new Error(msg), { expose: true, code });
const txt = (v, max = 200) => String(v ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').trim().slice(0, max);
const DAY = /^\d{4}-\d{2}-\d{2}$/, day = v => DAY.test(String(v || '')) ? String(v) : '', MONTH = /^\d{4}-\d{2}$/, month = v => MONTH.test(String(v || '')) ? String(v) : '';
const todayIso = () => { if (/^\d{4}-\d\d-\d\d$/.test(process.env.HR_TODAY || '')) return process.env.HR_TODAY; /* chỉ cổng kiểm tra đặt: cố định 'hôm nay' cho các bài test gắn ngày */ const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); const p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

// ===== Cây tổ chức → "ngăn" (cơ quan pháp nhân) =====
/** Bản đồ nút + hàm legalId(nodeId): nút pháp nhân gần nhất; không có thì nút gốc của nhánh (luôn có giá trị cho mọi người có đơn vị) */
function tree() {
  const all = adb.prepare('SELECT id, parent_id, level, legal, name, sort_order FROM departments').all(), by = new Map(all.map(n => [n.id, n])), memo = new Map();
  const legalId = id => {
    if (id == null) return 0; if (memo.has(id)) return memo.get(id);
    let n = by.get(id), top = 0, r = 0; for (let g = 0; n && g < 12; n = by.get(n.parent_id), g++) { top = n.id; if (n.legal) { r = n.id; break; } }
    r = r || top; memo.set(id, r); return r;
  };
  const sub = id => { const out = [+id]; for (let i = 0; i < out.length; i++) for (const k of all) if (k.parent_id === out[i]) out.push(k.id); return new Set(out); };
  const kids = new Map(); all.forEach(n => { const k = n.parent_id == null || !by.has(n.parent_id) ? 0 : n.parent_id; (kids.get(k) || kids.set(k, []).get(k)).push(n); });
  const ordm = new Map(); let seq = 0; const walk = (k, g) => { if (g > 12) return; for (const n of (kids.get(k) || []).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0) || a.id - b.id)) { ordm.set(n.id, seq++); walk(n.id, g + 1); } }; walk(0, 0);   // thứ tự duyệt cây tổ chức
  const path = (id, legal) => { const out = []; for (let n = by.get(id), g = 0; n && g < 12; n = by.get(n.parent_id), g++) { out.unshift({ id: n.id, name: n.name }); } return out; };
  return { by, legalId, sub, ord: id => ordm.has(id) ? ordm.get(id) : 1e9, path, name: id => (by.get(id) || {}).name || '' };
}
const nodeIdOf = u => { const h = auth.homeNode(u); return h ? h.id : null; };
const userLegal = (u, t = tree()) => u.role === 'root' ? 0 : t.legalId(nodeIdOf(u));
const enabledFor = u => u.role === 'root' || features.on(org.of(u), 'hr', org.defaultOrgId());
const pageOk = u => !!u && !u.finOnly && enabledFor(u) && (u.role === 'root' || userLegal(u) > 0);

/** Ngữ cảnh quyền của u */
function ctxOf(u) {
  const t = tree(), root = u.role === 'root', L = userLegal(u, t);
  const roles = root ? new Set(ROLE_KEYS) : new Set(hdb.prepare('SELECT role FROM hr_roles WHERE user_id = ? AND legal_id = ?').all(u.id, L).map(r => r.role));
  const lead = !root && u.role === 'lead', myNode = nodeIdOf(u), leadSet = lead && myNode ? t.sub(myNode) : new Set();
  return { t, root, L, roles, hr: root || roles.has('hr'), full: root || roles.has('hr') || roles.has('payroll') || roles.has('approver'), lead, leadSet, canGrant: root || auth.isSoAdmin(u) };
}
/** Người dùng (hàng users) này thuộc ngăn nào / ở nút nào */
function rowInfo(c, r) { const node = r.department_id ?? r.org_id ?? null; return { node, legal: c.t.legalId(node) }; }
/** Mức nhìn của c trên người dùng r: 'full' (đủ, kể cả CCCD / mã số thuế / hợp đồng) | 'basic' (cơ bản) | null (không thấy → 404) */
function viewOf(c, u, r) {
  if (!r || r.role === 'root') return null;
  const { node, legal } = rowInfo(c, r);
  if (r.id === u.id) return 'full';
  if (!c.root && legal !== c.L) return null;
  if (c.full) return 'full';
  if (c.lead && node != null && c.leadSet.has(node)) return 'basic';
  return null;
}
const logView = (viewer, target, what) => { try { hdb.prepare('INSERT INTO hr_access_log (at, viewer_id, target_id, what) VALUES (?,?,?,?)').run(Date.now(), viewer, target, what); } catch { /* không để lỗi nhật ký chặn việc xem */ } };

// ===== Dữ liệu hiển thị =====
const userRows = () => adb.prepare("SELECT id, username, full_name, position, role, active, department_id, org_id FROM users WHERE role <> 'root'").all();
const baseOf = (c, r, prof) => ({ user_id: r.id, name: r.full_name || r.username, username: r.username, position: r.position || '', unit: c.t.name(r.department_id ?? r.org_id), unit_id: r.department_id ?? r.org_id ?? null, ord: c.t.ord(r.department_id ?? r.org_id), path: c.t.path(r.department_id ?? r.org_id, rowInfo(c, r).legal), legal_id: rowInfo(c, r).legal, legal: c.t.name(rowInfo(c, r).legal), active: !!r.active,
  has_profile: !!prof, emp_code: prof ? prof.emp_code : '', status: prof ? prof.status : (r.active ? '' : 'Đã nghỉ') });
function latestContract(uid) { return hdb.prepare('SELECT * FROM hr_contracts WHERE user_id = ? ORDER BY CASE WHEN start_day = \'\' THEN 1 ELSE 0 END, start_day DESC, id DESC LIMIT 1').get(uid) || null; }
function profileOf(uid) { return hdb.prepare('SELECT * FROM hr_employees WHERE user_id = ?').get(uid) || null; }
/** Danh sách người c được thấy (kèm mức nhìn) */
function visible(c, u) {
  const out = [];
  for (const r of userRows()) {
    const v = viewOf(c, u, r); if (!v) continue;
    if (!r.active && !profileOf(r.id)) continue;
    out.push({ r, v });
  }
  return out;
}

function detail(c, u, r, v) {
  const prof = profileOf(r.id), out = { ...baseOf(c, r, prof), view: v, can_edit: c.hr && (c.root || rowInfo(c, r).legal === c.L), self: r.id === u.id };
  if (prof) Object.assign(out, { att_code: prof.att_code, join_day: prof.join_day, leave_day: prof.leave_day, status: prof.status, note: v === 'full' ? prof.note : '' });
  if (v === 'full') {
    if (prof) Object.assign(out, { tax_code: prof.tax_code, id_no: prof.id_no });
    out.contracts = hdb.prepare('SELECT * FROM hr_contracts WHERE user_id = ? ORDER BY start_day DESC, id DESC').all(r.id);
    out.dependents = hdb.prepare('SELECT * FROM hr_dependents WHERE user_id = ? ORDER BY id').all(r.id);
  }
  return out;
}

// ===== Nhập Excel hồ sơ nhân viên =====
const IMP_HEAD = ['Tên đăng nhập', 'Mã nhân viên', 'Mã chấm công', 'Ngày vào làm (dd/mm/yyyy)', 'Trạng thái', 'Mã số thuế', 'Số CCCD', 'Ghi chú'];
/** Ngày từ ô Excel: dd/mm/yyyy, yyyy-mm-dd hoặc số ngày của Excel → yyyy-mm-dd ('' nếu trống, null nếu sai) */
function impDay(v) {
  v = String(v ?? '').trim(); if (!v) return '';
  let m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(v); if (m) { const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])); return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[1] ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null; }
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return isNaN(Date.parse(v)) ? null : v;
  if (/^\d{5}$/.test(v)) return new Date(Date.UTC(1899, 11, 30) + +v * 864e5).toISOString().slice(0, 10);
  return null;
}
function importPlan(c, rows) {
  const ready = [], errors = [], seenUser = new Set(), seenCode = new Map();
  if (!rows.length || String(rows[0][0] || '').trim() !== IMP_HEAD[0]) return { ready, errors: [{ row: 1, msg: 'Dòng đầu phải là tiêu đề đúng theo mẫu (cột A: "Tên đăng nhập"). Hãy tải mẫu.' }] };
  rows.slice(1).forEach((r, i) => {
    const n = i + 2; if (!r.some(x => String(x || '').trim())) return;
    const un = txt(r[0], 60).toLowerCase(), ur = un && adb.prepare("SELECT id, username, full_name, position, role, active, department_id, org_id FROM users WHERE lower(username) = ? AND role <> 'root'").get(un);
    if (!ur) return errors.push({ row: n, msg: `Không có tài khoản "${r[0] || ''}".` });
    const legal = rowInfo(c, ur).legal; if (!c.root && legal !== c.L) return errors.push({ row: n, msg: `"${un}" không thuộc đơn vị của bạn.` });
    if (!legal) return errors.push({ row: n, msg: `"${un}" chưa thuộc đơn vị pháp nhân nào.` });
    if (seenUser.has(ur.id)) return errors.push({ row: n, msg: `"${un}" xuất hiện hai lần trong file.` }); seenUser.add(ur.id);
    const jd = impDay(r[3]); if (jd === null) return errors.push({ row: n, msg: 'Ngày vào làm không hợp lệ (dùng dd/mm/yyyy).' });
    const status = txt(r[4], 20) || 'Đang làm'; if (!STATUSES.includes(status)) return errors.push({ row: n, msg: `Trạng thái phải là: ${STATUSES.join(' / ')}.` });
    const code = txt(r[1], 30); if (code) { const k = legal + ':' + code; if (seenCode.has(k)) return errors.push({ row: n, msg: `Mã nhân viên "${code}" trùng dòng ${seenCode.get(k)}.` }); seenCode.set(k, n); if (hdb.prepare('SELECT 1 FROM hr_employees WHERE legal_id = ? AND emp_code = ? AND user_id <> ?').get(legal, code, ur.id)) return errors.push({ row: n, msg: `Mã nhân viên "${code}" đã có người dùng trong đơn vị.` }); }
    ready.push({ row: n, user_id: ur.id, legal, username: ur.username, name: ur.full_name || ur.username, update: !!profileOf(ur.id), v: { emp_code: code, att_code: txt(r[2], 30), join_day: jd, status, tax_code: txt(r[5], 20), id_no: txt(r[6], 20), note: txt(r[7], 500) } });
  });
  return { ready, errors };
}

// ===== API =====
async function handle(req, res, p, u, { readBody, readRaw, send }) {
  if (p !== '/api/hr' && !p.startsWith('/api/hr/')) return false;
  const ok = (code, o) => (send(res, code, o), true), m = req.method, q = new URL(req.url, 'http://x').searchParams;
  if (!enabledFor(u)) return ok(403, { error: 'Chức năng Quản lý nhân sự chưa được bật cho đơn vị của bạn.' });
  try {
    if (u.finOnly) return ok(403, { error: 'Tài khoản này chỉ dùng Quản lý chi tiêu.' });
    if (m !== 'GET' && !auth.canWrite(u)) return ok(403, { error: 'Tài khoản của bạn chỉ có quyền xem.' });
    const c = ctxOf(u); if (!c.root && c.L === 0) return ok(403, { error: 'Tài khoản chưa thuộc đơn vị nào nên chưa dùng được Quản lý nhân sự.' });
    const ft = features.map(org.of(u), org.defaultOrgId());
    const mine = legalIdFor => (c.root ? legalIdFor : c.L);
    if (p.startsWith('/api/hr/requests') || p.startsWith('/api/hr/leave/') || p === '/api/hr/settings' || p === '/api/hr/marks') { if (await require('./hr-req').handle(c, u, req, p, m, q, ok, readBody, res)) return true; }   // Lần 366: đơn từ + quỹ phép (hr-req.js)

    if (p.startsWith('/api/hr/att/') && !c.root && !ft.hr_att) return ok(403, { error: 'Chức năng chấm công chưa được bật cho đơn vị của bạn.' });
    if (p.startsWith('/api/hr/pay/') && !c.root && !ft.hr_pay) return ok(403, { error: 'Chức năng tiền lương chưa được bật cho đơn vị của bạn.' });
    if (p.startsWith('/api/hr/pay/')) { if (await require('./hr-pay').handle(c, u, req, p, m, q, ok, readBody, res)) return true; }   // Lần 374: tiền lương (hr-pay.js)
    if (p.startsWith('/api/hr/att/')) { if (await require('./hr-att').handle(c, u, req, p, m, q, ok, readBody, res, readRaw)) return true; }   // Lần 369: chấm công (hr-att.js)

    if (p === '/api/hr/meta' && m === 'GET') {
      const legals = c.root ? [...c.t.by.values()].filter(n => n.legal || n.level === 1).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name, 'vi')).map(n => ({ id: n.id, name: n.name })) : [];
      return ok(200, { parts: { hr: !!ft.hr, att: !!ft.hr_att, pay: !!ft.hr_pay }, root: c.root, isHr: c.hr, canSeeAll: c.full, isLead: c.lead, canGrant: c.canGrant, myRoles: [...c.roles], roles: ROLES, statuses: STATUSES, contractKinds: CONTRACT_KINDS, legals,
        legalName: c.root ? 'Toàn hệ thống' : c.t.name(c.L), legalId: c.L, myId: u.id });
    }

    if (p === '/api/hr/summary' && m === 'GET') {
      const list = visible(c, u), td = todayIso(), lim = addDays(td, 30), mineRow = userRows().find(r => r.id === u.id) || null;
      const self = u.role === 'root' ? null : (() => { const prof = profileOf(u.id); return { has_profile: !!prof, status: prof ? prof.status : '', emp_code: prof ? prof.emp_code : '', contract: latestContract(u.id) }; })();
      const out = { self, holidays: hdb.prepare('SELECT day, name FROM hr_holidays WHERE legal_id = ? AND day >= ? ORDER BY day LIMIT 5').all(mineRow ? c.L : 0, td) };
      if (c.full || c.lead) {
        const people = list.filter(x => x.r.id !== u.id || c.full), working = people.filter(x => { const pr = profileOf(x.r.id); return pr ? pr.status === 'Đang làm' : x.r.active; }).length;
        out.total = people.length; out.working = working; out.noProfile = people.filter(x => !profileOf(x.r.id) && x.r.active).length;
        if (c.full) {
          const exp = [];
          for (const x of people) { const k = latestContract(x.r.id); if (k && k.end_day && k.end_day <= lim) { const pr = profileOf(x.r.id); if (!pr || pr.status !== 'Đã nghỉ') exp.push({ user_id: x.r.id, name: x.r.full_name || x.r.username, kind: k.kind, end_day: k.end_day, late: k.end_day < td }); } }
          out.expiring = exp.sort((a, b) => a.end_day.localeCompare(b.end_day)).slice(0, 20);
        }
      }
      return ok(200, out);
    }

    if (p === '/api/hr/employees' && m === 'GET') {
      const k = txt(q.get('q'), 100).toLowerCase(), st = q.get('status') || '', lg = +q.get('legal') || 0;
      const items = visible(c, u).filter(({ r }) => !lg || rowInfo(c, r).legal === lg).map(({ r, v }) => { const pr = profileOf(r.id), b = baseOf(c, r, pr), k2 = v === 'full' ? latestContract(r.id) : null; return { ...b, view: v, contract: k2 ? { kind: k2.kind, end_day: k2.end_day } : null }; })
        .filter(x => (!k || `${x.name} ${x.username} ${x.emp_code} ${x.unit}`.toLowerCase().includes(k)) && (!st || (st === '__none' ? !x.has_profile : x.status === st)))
        .sort((a, b) => a.ord - b.ord || a.name.localeCompare(b.name, 'vi'));   // gom theo cơ quan → đơn vị → tên
      return ok(200, { total: items.length, items });
    }

    // ----- Nhập hồ sơ nhân viên từ Excel (Lần 368): mẫu → xem trước → ghi (chỉ Nhân sự; người thuộc pháp nhân mình, khớp theo tên đăng nhập) -----
    if (p === '/api/hr/import/template' && m === 'GET') {
      if (!c.hr) return ok(403, { error: 'Chỉ vai trò Nhân sự nhập được hồ sơ từ Excel.' });
      const buf = require('./xlsx-write').writeXlsx({ name: 'Hồ sơ nhân viên', head: IMP_HEAD, widths: [22, 16, 16, 18, 14, 16, 18, 30], rows: [['nguyenvana', 'NV001', '0001', '01/03/2024', 'Đang làm', '', '', 'Ví dụ — xoá dòng này trước khi nhập']] });
      res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="Mau-ho-so-nhan-vien.xlsx"', 'Cache-Control': 'no-store' }); res.end(buf); return true;
    }
    if (p === '/api/hr/import' && m === 'POST') {
      if (!c.hr) return ok(403, { error: 'Chỉ vai trò Nhân sự nhập được hồ sơ từ Excel.' });
      let rows; try { rows = require('./xlsx-read').readXlsx(await readRaw(req, 8 * 1048576)); } catch { return ok(400, { error: 'Không đọc được file. Hãy dùng file .xlsx theo mẫu.' }); }
      const r = importPlan(c, rows), apply = q.get('apply') === '1';
      if (apply) {
        const now = Date.now(); hdb.exec('BEGIN');
        try { for (const x of r.ready) { const cur = profileOf(x.user_id), v = x.v;
          if (cur) hdb.prepare('UPDATE hr_employees SET emp_code = ?, att_code = ?, join_day = ?, status = ?, tax_code = ?, id_no = ?, note = ?, updated_at = ? WHERE user_id = ?').run(v.emp_code, v.att_code, v.join_day, v.status, v.tax_code, v.id_no, v.note, now, x.user_id);
          else hdb.prepare('INSERT INTO hr_employees (user_id, legal_id, emp_code, att_code, join_day, leave_day, status, tax_code, id_no, note, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(x.user_id, x.legal, v.emp_code, v.att_code, v.join_day, '', v.status, v.tax_code, v.id_no, v.note, now, now); }
          hdb.exec('COMMIT'); } catch (e) { hdb.exec('ROLLBACK'); throw e; }
        auth.audit(u, 'hr_import', r.ready.length + ' hồ sơ nhân viên', req);
      }
      return ok(200, { applied: apply, ready: r.ready.map(x => ({ row: x.row, username: x.username, name: x.name, update: x.update, ...x.v })), errors: r.errors, total: r.ready.length + r.errors.length });
    }

    const me = p.match(/^\/api\/hr\/employees\/(\d+)(?:\/(contracts|dependents))?$/);
    if (me) {
      const r = adb.prepare("SELECT id, username, full_name, position, role, active, department_id, org_id FROM users WHERE id = ?").get(+me[1]), v = viewOf(c, u, r);
      if (!v) return ok(404, { error: 'Không tìm thấy nhân viên' });
      const canEdit = c.hr && (c.root || rowInfo(c, r).legal === c.L);
      if (!me[2] && m === 'GET') { if (v === 'full' && r.id !== u.id) logView(u.id, r.id, 'hồ sơ'); return ok(200, detail(c, u, r, v)); }
      if (!canEdit) return ok(403, { error: 'Bạn chưa có vai trò Nhân sự nên chưa sửa được hồ sơ.' });
      if (!me[2] && m === 'PUT') {
        const d = await readBody(req), now = Date.now(), cur = profileOf(r.id), legal = rowInfo(c, r).legal;
        const status = STATUSES.includes(d.status) ? d.status : (cur ? cur.status : 'Đang làm'), emp = txt(d.emp_code, 30);
        if (emp && hdb.prepare('SELECT 1 FROM hr_employees WHERE legal_id = ? AND emp_code = ? AND user_id <> ?').get(legal, emp, r.id)) throw fail(`Mã nhân viên "${emp}" đã có người dùng trong đơn vị.`);
        const v2 = { att_code: txt(d.att_code, 30), join_day: day(d.join_day), leave_day: day(d.leave_day), tax_code: txt(d.tax_code, 20), id_no: txt(d.id_no, 20), note: txt(d.note, 500) };
        if (v2.join_day && v2.leave_day && v2.leave_day < v2.join_day) throw fail('Ngày nghỉ việc không thể trước ngày vào làm.');
        if (cur) hdb.prepare('UPDATE hr_employees SET legal_id = ?, emp_code = ?, att_code = ?, join_day = ?, leave_day = ?, status = ?, tax_code = ?, id_no = ?, note = ?, updated_at = ? WHERE user_id = ?').run(legal, emp, v2.att_code, v2.join_day, v2.leave_day, status, v2.tax_code, v2.id_no, v2.note, now, r.id);
        else hdb.prepare('INSERT INTO hr_employees (user_id, legal_id, emp_code, att_code, join_day, leave_day, status, tax_code, id_no, note, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(r.id, legal, emp, v2.att_code, v2.join_day, v2.leave_day, status, v2.tax_code, v2.id_no, v2.note, now, now);
        auth.audit(u, 'hr_profile', `${r.username}: ${cur ? 'sửa' : 'lập'} hồ sơ nhân sự`, req);
        return ok(200, detail(c, u, r, 'full'));
      }
      if (me[2] === 'contracts' && m === 'POST') {
        if (!profileOf(r.id)) throw fail('Hãy lập hồ sơ nhân sự trước khi thêm hợp đồng.');
        const d = await readBody(req), kind = CONTRACT_KINDS.includes(d.kind) ? d.kind : '', s = day(d.start_day), e = day(d.end_day);
        if (!kind) throw fail('Hãy chọn loại hợp đồng.'); if (s && e && e < s) throw fail('Ngày kết thúc không thể trước ngày bắt đầu.');
        hdb.prepare('INSERT INTO hr_contracts (user_id, kind, no, start_day, end_day, note, created_at) VALUES (?,?,?,?,?,?,?)').run(r.id, kind, txt(d.no, 60), s, e, txt(d.note, 300), Date.now());
        auth.audit(u, 'hr_contract', `${r.username}: thêm hợp đồng ${kind}`, req); return ok(201, detail(c, u, r, 'full'));
      }
      if (me[2] === 'dependents' && m === 'POST') {
        if (!profileOf(r.id)) throw fail('Hãy lập hồ sơ nhân sự trước khi thêm người phụ thuộc.');
        const d = await readBody(req), name = txt(d.name, 120); if (!name) throw fail('Hãy nhập tên người phụ thuộc.');
        hdb.prepare('INSERT INTO hr_dependents (user_id, name, relation, tax_code, from_month, to_month) VALUES (?,?,?,?,?,?)').run(r.id, name, txt(d.relation, 40), txt(d.tax_code, 20), month(d.from_month), month(d.to_month));
        auth.audit(u, 'hr_dependent', `${r.username}: thêm người phụ thuộc`, req); return ok(201, detail(c, u, r, 'full'));
      }
      return ok(405, { error: 'Không hỗ trợ' });
    }
    const md = p.match(/^\/api\/hr\/(contracts|dependents)\/(\d+)$/);
    if (md && m === 'DELETE') {
      const tb = md[1] === 'contracts' ? 'hr_contracts' : 'hr_dependents', row = hdb.prepare(`SELECT * FROM ${tb} WHERE id = ?`).get(+md[2]), r = row && adb.prepare('SELECT id, username, full_name, position, role, active, department_id, org_id FROM users WHERE id = ?').get(row.user_id);
      if (!row || !viewOf(c, u, r)) return ok(404, { error: 'Không tìm thấy' });
      if (!(c.hr && (c.root || rowInfo(c, r).legal === c.L))) return ok(403, { error: 'Bạn chưa có vai trò Nhân sự.' });
      hdb.prepare(`DELETE FROM ${tb} WHERE id = ?`).run(row.id); auth.audit(u, 'hr_' + md[1], `${r.username}: xóa ${md[1] === 'contracts' ? 'hợp đồng' : 'người phụ thuộc'}`, req); return ok(200, detail(c, u, r, 'full'));
    }

    // ----- Ngày lễ -----
    if (p === '/api/hr/holidays' && m === 'GET') {
      const y = +q.get('year') || new Date().getFullYear(), lg = c.root ? (+q.get('legal') || 0) : c.L;
      const rows = (lg ? hdb.prepare('SELECT * FROM hr_holidays WHERE legal_id = ? AND day >= ? AND day <= ? ORDER BY day').all(lg, `${y}-01-01`, `${y}-12-31`) : hdb.prepare('SELECT * FROM hr_holidays WHERE day >= ? AND day <= ? ORDER BY day, legal_id').all(`${y}-01-01`, `${y}-12-31`)).map(h => ({ ...h, legal: c.t.name(h.legal_id) }));
      return ok(200, { year: y, items: rows });
    }
    if (p === '/api/hr/holidays' && m === 'POST' || p === '/api/hr/holidays/seed' && m === 'POST') {
      if (!c.hr) return ok(403, { error: 'Bạn chưa có vai trò Nhân sự.' });
      const d = await readBody(req), lg = mine(+d.legal || 0); if (!lg) throw fail('Hãy chọn đơn vị (cơ quan pháp nhân) cho ngày lễ.');
      if (p.endsWith('/seed')) {
        const y = +d.year || new Date().getFullYear(); let n = 0;
        for (const [md2, name] of FIXED_HOLIDAYS) n += hdb.prepare('INSERT OR IGNORE INTO hr_holidays (legal_id, day, name) VALUES (?,?,?)').run(lg, `${y}-${md2}`, name).changes;
        auth.audit(u, 'hr_holiday', `nạp ngày lễ cố định năm ${y} (${n} ngày mới)`, req); return ok(200, { added: n });
      }
      const dy = day(d.day), name = txt(d.name, 100); if (!dy || !name) throw fail('Hãy nhập ngày và tên ngày lễ.');
      hdb.prepare('INSERT INTO hr_holidays (legal_id, day, name) VALUES (?,?,?) ON CONFLICT (legal_id, day) DO UPDATE SET name = excluded.name').run(lg, dy, name);
      auth.audit(u, 'hr_holiday', `${dy} ${name}`, req); return ok(201, { ok: true });
    }
    const mh = p.match(/^\/api\/hr\/holidays\/(\d+)$/);
    if (mh && m === 'DELETE') {
      if (!c.hr) return ok(403, { error: 'Bạn chưa có vai trò Nhân sự.' });
      const h = hdb.prepare('SELECT * FROM hr_holidays WHERE id = ?').get(+mh[1]); if (!h || (!c.root && h.legal_id !== c.L)) return ok(404, { error: 'Không tìm thấy' });
      hdb.prepare('DELETE FROM hr_holidays WHERE id = ?').run(h.id); auth.audit(u, 'hr_holiday', `xóa ngày lễ ${h.day}`, req); return ok(200, { ok: true });
    }

    // ----- Vai trò (root + quản trị viên cấp tổ chức) -----
    if (p === '/api/hr/roles' && m === 'GET') {
      if (!c.canGrant) return ok(403, { error: 'Chỉ quản trị hệ thống hoặc quản trị viên tổ chức gán được vai trò.' });
      const names = new Map(userRows().map(r => [r.id, r])), rows = c.root ? hdb.prepare('SELECT * FROM hr_roles').all() : hdb.prepare('SELECT * FROM hr_roles WHERE legal_id = ?').all(c.L);
      const roles = ROLES.map(ro => ({ ...ro, holders: rows.filter(x => x.role === ro.key).map(x => { const r = names.get(x.user_id); return { user_id: x.user_id, name: r ? r.full_name || r.username : '#' + x.user_id, legal: c.t.name(x.legal_id), legal_id: x.legal_id }; }) }));
      const candidates = userRows().filter(r => r.active && (c.root || rowInfo(c, r).legal === c.L)).map(r => ({ id: r.id, name: r.full_name || r.username, username: r.username, up: c.t.name(r.department_id ?? r.org_id) })).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
      return ok(200, { roles, candidates });
    }
    if (p === '/api/hr/roles' && m === 'PUT') {
      if (!c.canGrant) return ok(403, { error: 'Chỉ quản trị hệ thống hoặc quản trị viên tổ chức gán được vai trò.' });
      const d = await readBody(req), r = adb.prepare('SELECT id, username, full_name, position, role, active, department_id, org_id FROM users WHERE id = ?').get(+d.user_id);
      if (!r || r.role === 'root' || !ROLE_KEYS.includes(d.role)) throw fail('Người hoặc vai trò không hợp lệ.');
      const lg = rowInfo(c, r).legal; if (!c.root && lg !== c.L) return ok(404, { error: 'Không tìm thấy người này trong đơn vị của bạn.' });
      if (d.on) hdb.prepare('INSERT OR IGNORE INTO hr_roles (user_id, legal_id, role, granted_by, granted_at) VALUES (?,?,?,?,?)').run(r.id, lg, d.role, u.id, Date.now());
      else hdb.prepare('DELETE FROM hr_roles WHERE user_id = ? AND legal_id = ? AND role = ?').run(r.id, lg, d.role);
      auth.audit(u, 'hr_role', `${d.on ? 'gán' : 'bỏ'} vai trò ${d.role} của ${r.username}`, req); return ok(200, { ok: true });
    }

    // ----- Nhật ký xem (chỉ root) -----
    if (p === '/api/hr/access-log' && m === 'GET') {
      if (!c.root) return ok(403, { error: 'Chỉ quản trị hệ thống xem được nhật ký này.' });
      const names = new Map(userRows().map(r => [r.id, r.full_name || r.username])), lim = Math.min(500, +q.get('limit') || 100);
      return ok(200, { items: hdb.prepare('SELECT * FROM hr_access_log ORDER BY id DESC LIMIT ?').all(lim).map(x => ({ at: x.at, viewer: names.get(x.viewer_id) || '#' + x.viewer_id, target: names.get(x.target_id) || (x.target_id ? '#' + x.target_id : ''), what: x.what })) });
    }
    return ok(404, { error: 'Không có API này' });
  } catch (e) {
    if (e && e.expose) return ok(e.code || 400, { error: e.message });
    console.error('hr:', e); return ok(500, { error: 'Lỗi máy chủ' });
  }
}

module.exports = { handle, pageOk, enabledFor, STATUSES, CONTRACT_KINDS, hdb, tree, ctxOf, userLegal, rowInfo, viewOf, visible, fail, txt, day, todayIso, addDays };
