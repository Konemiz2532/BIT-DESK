// server/hts.js — QLHTTT: Quản lý hệ thống thông tin (Lần 288, đợt 1: danh mục hệ thống + sự cố). Thiết kế: project note/DESIGN-qlhttt.md.
// API /api/hts/*, bảng hts_* trong data.db. Phạm vi nhìn / quản lý theo legal.js (cơ quan pháp nhân + nhánh được giao). Chức năng chỉ dùng khi tổ chức bật khóa 'qlhttt' (features.js).
// Mức quyền trên MỘT hệ thống:  manage = root | (quản trị viên hoặc người được phân "Phụ trách HTTT" trong cây con cơ quan pháp nhân) | đơn vị được giao nhánh;
//   full = manage | lãnh đạo trong phạm vi | cán bộ được gán vào hệ thống (xem đủ, ghi sự cố); basic = còn lại trong phạm vi (danh mục cơ bản + báo sự cố + sự cố mình báo).
// KHÔNG lưu mật khẩu / tài khoản quản trị của hệ thống. Không chấm điểm cá nhân.
const auth = require('./auth'), { adb } = auth, { db } = require('./db'), legal = require('./legal'), features = require('./features'), org = require('./org'), chat = require('./chat'), attachments = require('./attachments');

db.exec(`
CREATE TABLE IF NOT EXISTS hts_systems (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, short_name TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'Phần mềm',
  purpose TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', owner_node_id INTEGER NOT NULL, operator_node_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'Vận hành', go_live TEXT NOT NULL DEFAULT '', retired TEXT NOT NULL DEFAULT '',
  hosting TEXT NOT NULL DEFAULT '', users_scope TEXT NOT NULL DEFAULT '', attt_level INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER);
CREATE TABLE IF NOT EXISTS hts_people (id INTEGER PRIMARY KEY AUTOINCREMENT, system_id INTEGER NOT NULL, user_id INTEGER, name TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS hts_vendors (id INTEGER PRIMARY KEY AUTOINCREMENT, system_id INTEGER NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', contract_no TEXT NOT NULL DEFAULT '', contract_end TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS hts_assets (system_id INTEGER NOT NULL, asset_id INTEGER NOT NULL, PRIMARY KEY (system_id, asset_id));
CREATE TABLE IF NOT EXISTS hts_grants (user_id INTEGER PRIMARY KEY, granted_by INTEGER, granted_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hts_incidents (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, system_id INTEGER NOT NULL, title TEXT NOT NULL, level TEXT NOT NULL DEFAULT 'Trung bình', kind TEXT NOT NULL DEFAULT 'Khác',
  started_at INTEGER, detected_at INTEGER, resolved_at INTEGER, impact TEXT NOT NULL DEFAULT '', cause TEXT NOT NULL DEFAULT '', solution TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'Mới',
  reported_by INTEGER, assignee_id INTEGER, task_id INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hts_incident_log (id INTEGER PRIMARY KEY AUTOINCREMENT, incident_id INTEGER NOT NULL, at INTEGER NOT NULL, user_id INTEGER, text TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS hts_inc_sys ON hts_incidents (system_id); CREATE INDEX IF NOT EXISTS hts_people_sys ON hts_people (system_id); CREATE INDEX IF NOT EXISTS hts_vendor_sys ON hts_vendors (system_id);`);

try { db.exec('ALTER TABLE hts_systems ADD COLUMN maint_every INTEGER NOT NULL DEFAULT 0'); } catch { /* đã có */ }   // Lần 290: bảo trì định kỳ (số tháng; 0 = không)
try { db.exec("ALTER TABLE hts_systems ADD COLUMN maint_next TEXT NOT NULL DEFAULT ''"); } catch { /* đã có */ }
// Lần 351: hình thức có hệ thống (phần lớn phần mềm là THUÊ dịch vụ) + nhà cung cấp chính, nhập ngay ở phần đầu hộp (bảng hts_vendors vẫn giữ cho hợp đồng chi tiết)
try { db.exec("ALTER TABLE hts_systems ADD COLUMN supply TEXT NOT NULL DEFAULT ''"); } catch { /* đã có */ }
try { db.exec("ALTER TABLE hts_systems ADD COLUMN supplier TEXT NOT NULL DEFAULT ''"); } catch { /* đã có */ }
// Lần 352: danh sách gợi ý TỰ NHỚ theo cơ quan pháp nhân (nhà cung cấp, nơi đặt): gõ tên mới một lần, lần sau tự hiện trong gợi ý (kể cả khi hệ thống đó bị xoá)
db.exec('CREATE TABLE IF NOT EXISTS hts_lists (legal_id INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, created_at INTEGER NOT NULL)');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS hts_lists_u ON hts_lists (legal_id, kind, name COLLATE NOCASE)');
db.exec(`
CREATE TABLE IF NOT EXISTS hts_events (id INTEGER PRIMARY KEY AUTOINCREMENT, system_id INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'Khác', text TEXT NOT NULL DEFAULT '', user_id INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hts_links (id INTEGER PRIMARY KEY AUTOINCREMENT, from_system_id INTEGER NOT NULL, to_system_id INTEGER, to_external TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'API', direction TEXT NOT NULL DEFAULT 'Cung cấp', data TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'Đang hoạt động', note TEXT NOT NULL DEFAULT '', created_by INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS hts_ev_sys ON hts_events (system_id); CREATE INDEX IF NOT EXISTS hts_link_from ON hts_links (from_system_id); CREATE INDEX IF NOT EXISTS hts_link_to ON hts_links (to_system_id);`);

const KINDS = ['Phần mềm', 'Cổng / trang thông tin', 'Cơ sở dữ liệu', 'Nền tảng số', 'Ứng dụng nội bộ', 'Dịch vụ công trực tuyến', 'Khác'];
const STATUS = ['Kế hoạch', 'Đang xây dựng', 'Vận hành thử', 'Vận hành', 'Đang nâng cấp', 'Tạm dừng', 'Ngừng vận hành'];
const HOSTING = ['Trung tâm dữ liệu tỉnh', 'Tại đơn vị', 'Thuê dịch vụ đám mây', 'Nhà cung cấp', 'Khác'];
const SCOPES = ['Nội bộ', 'Nội tỉnh', 'Liên thông', 'Công cộng', 'Người dân – doanh nghiệp'];
const SUPPLY = ['Thuê dịch vụ', 'Đầu tư / mua sắm', 'Tự xây dựng', 'Được cấp / dùng chung'];
const IN_KINDS = ['Mất kết nối', 'Lỗi chức năng', 'Chậm / quá tải', 'Mất dữ liệu', 'Tấn công / mã độc', 'Khác'];
const IN_LEVEL = ['Thấp', 'Trung bình', 'Cao', 'Nghiêm trọng'], IN_STATUS = ['Mới', 'Đang xử lý', 'Đã khắc phục', 'Đóng'];
const EV_KINDS = ['Triển khai', 'Nâng cấp', 'Bảo trì', 'Chuyển hạ tầng', 'Tạm dừng', 'Ngừng vận hành', 'Khác'], LINK_KINDS = ['API', 'LGSP', 'NDXP', 'Đồng bộ CSDL', 'Tệp', 'Khác'], LINK_DIR = ['Cung cấp', 'Sử dụng', 'Hai chiều'], LINK_ST = ['Đang hoạt động', 'Đang xây dựng', 'Tạm ngừng', 'Đã ngừng'], MAINT = [0, 1, 3, 6, 12];
const PEOPLE_ROLES = ['Phụ trách chính', 'Quản trị kỹ thuật', 'Đầu mối hỗ trợ'], VENDOR_ROLES = ['Cho thuê dịch vụ', 'Phát triển', 'Bảo trì', 'Hạ tầng', 'Khác'];
const fail = (msg, code = 400) => Object.assign(new Error(msg), { expose: true, code });
const txt = (v, max = 500) => String(v ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').trim().slice(0, max);
const pick = (v, list, def) => list.includes(v) ? v : def;
const DAY = /^\d{4}-\d{2}-\d{2}$/, day = v => DAY.test(String(v || '')) ? String(v) : '';

// ===== Quyền =====
const enabledFor = u => u.role === 'root' || features.on(org.of(u), 'qlhttt', org.defaultOrgId());
const nameOfNode = id => (adb.prepare('SELECT name FROM departments WHERE id = ?').get(id) || {}).name || '';
const granted = uid => !!db.prepare('SELECT 1 FROM hts_grants WHERE user_id = ?').get(uid);
/** Tập nút người này QUẢN LÝ được: root = null (tất cả); quản trị viên / người được phân = cây con cơ quan pháp nhân của họ; + nhánh được giao */
function mgmtSet(u, sc) {
  if (u.role === 'root') return null;
  const out = new Set(sc.branch || []);
  const h = home(u);
  if (u.role === 'admin' && h) legal.subtree(auth.isSoAdmin(u) && sc.legal ? sc.legal.id : h.id).forEach(i => out.add(i));   // quản trị viên cấp tổ chức: cả cơ quan pháp nhân; quản trị viên phòng: phòng mình + con
  else if (granted(u.id) && sc.legal) legal.subtree(sc.legal.id).forEach(i => out.add(i));   // người được phân Phụ trách HTTT: cả cơ quan pháp nhân
  return out;
}
/** Quyền của u trên hệ thống s: { see, manage, full } (sc = legal.scope(u) tính sẵn khi duyệt danh sách) */
function permOf(u, s, sc = legal.scope(u), ms = mgmtSet(u, sc)) {
  const see = legal.sees(sc, s.owner_node_id) || legal.sees(sc, s.operator_node_id); if (!see) return { see: false, manage: false, full: false };
  const manage = u.role === 'root' || (!!ms && (ms.has(s.owner_node_id) || ms.has(s.operator_node_id)));
  const full = manage || u.role === 'lead' || !!db.prepare('SELECT 1 FROM hts_people WHERE system_id = ? AND user_id = ?').get(s.id, u.id);
  return { see, manage, full };
}
const getSys = id => db.prepare('SELECT * FROM hts_systems WHERE id = ? AND deleted_at IS NULL').get(id);
const canCreate = (u, sc = legal.scope(u)) => u.role === 'root' || !!(mgmtSet(u, sc) && mgmtSet(u, sc).size);

const nextCode = (table, prefix) => { const y = new Date().getFullYear(), p = `${prefix}-${y}-`, r = db.prepare(`SELECT code FROM ${table} WHERE code LIKE ? ORDER BY id DESC LIMIT 1`).get(p + '%'); return p + String(r ? +r.code.slice(p.length) + 1 : 1).padStart(4, '0'); };
const userName = id => { const r = id && adb.prepare('SELECT full_name, username FROM users WHERE id = ?').get(id); return r ? r.full_name || r.username : ''; };
const home = u => legal.homeNode ? legal.homeNode(u) : auth.homeNode(u);

// ===== Thông báo =====
/** Báo cho người có thể xử lý: quản trị viên / lãnh đạo / người được phân / cán bộ được gán vào hệ thống, trong phạm vi nhìn hệ thống đó (trừ người gửi) */
function tell(s, text, refId, exceptId) {
  const ids = new Set(db.prepare('SELECT user_id AS id FROM hts_people WHERE system_id = ? AND user_id IS NOT NULL').all(s.id).map(r => r.id));
  for (const r of adb.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin', 'lead')").all()) ids.add(r.id);
  for (const r of db.prepare('SELECT user_id AS id FROM hts_grants').all()) ids.add(r.id);
  let n = 0;
  for (const id of ids) {
    if (id === exceptId || n >= 40) continue;
    const row = adb.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(id); if (!row) continue;
    if (!permOf(row, s).full) continue;
    chat.notify(id, text, 'hts', refId); n++;
  }
}

// ===== Hiển thị =====
const sysRow = (s, p, names) => ({ id: s.id, code: s.code, name: s.name, short_name: s.short_name, kind: s.kind, status: s.status, owner_node_id: s.owner_node_id, owner: nameOfNode(s.owner_node_id), operator_node_id: s.operator_node_id, operator: nameOfNode(s.operator_node_id),
  url: s.url, attt_level: s.attt_level, canManage: p.manage, full: p.full, open: names ? names.get(s.id) || 0 : undefined });
const incView = (r, sys) => ({ ...r, system_name: sys ? sys.name : '', system_code: sys ? sys.code : '', reporter: userName(r.reported_by), assignee: userName(r.assignee_id), minutes: r.resolved_at && r.started_at ? Math.round((r.resolved_at - r.started_at) / 6e4) : null });
const NAMES = () => new Map(adb.prepare('SELECT id, full_name, username FROM users').all().map(x => [x.id, x.full_name || x.username]));

function detail(u, s, p) {
  const names = NAMES(), out = { ...sysRow(s, p), short_name: s.short_name, purpose: s.purpose, hosting: s.hosting, users_scope: s.users_scope, supply: s.supply, supplier: s.supplier, go_live: s.go_live, retired: s.retired, note: p.full ? s.note : '', created_by: names.get(s.created_by) || '', created_at: s.created_at, updated_at: s.updated_at, can: { manage: p.manage, full: p.full } };
  out.people = db.prepare('SELECT * FROM hts_people WHERE system_id = ? ORDER BY id').all(s.id).map(x => ({ id: x.id, user_id: x.user_id, name: x.user_id ? names.get(x.user_id) || x.name : x.name, role: x.role, phone: x.phone }));
  out.maint_every = s.maint_every; out.maint_next = s.maint_next;
  if (p.full) {
    out.events = db.prepare('SELECT * FROM hts_events WHERE system_id = ? ORDER BY day DESC, id DESC LIMIT 100').all(s.id).map(e => ({ ...e, user: names.get(e.user_id) || '' }));
    out.links = linksFor(u).filter(l => l.from_system_id === s.id || l.to_system_id === s.id);
    out.attt = atttDetail(s);
    out.vendors = db.prepare('SELECT * FROM hts_vendors WHERE system_id = ? ORDER BY id').all(s.id);
    out.assets = db.prepare('SELECT a.id, a.code, a.name, a.group_key FROM hts_assets h JOIN assets a ON a.id = h.asset_id WHERE h.system_id = ?').all(s.id);
    out.files = [...(attachments.listFor('hts', [s.id]).get(s.id) || [])];
    out.incidents = db.prepare('SELECT * FROM hts_incidents WHERE system_id = ? ORDER BY id DESC LIMIT 50').all(s.id).map(r => incView(r));
  } else out.incidents = db.prepare('SELECT * FROM hts_incidents WHERE system_id = ? AND reported_by = ? ORDER BY id DESC LIMIT 20').all(s.id, u.id).map(r => incView(r));
  return out;
}

/** Danh sách hệ thống người này thấy (kèm quyền từng cái) */
function visibleSystems(u) {
  const sc = legal.scope(u), ms = mgmtSet(u, sc), out = [];
  for (const s of db.prepare('SELECT * FROM hts_systems WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE').all()) { const p = permOf(u, s, sc, ms); if (p.see) out.push([s, p]); }
  return out;
}

// ===== Ghi dữ liệu hệ thống =====
// Lần 352: nhớ tên nhà cung cấp / nơi đặt đã gõ (theo cơ quan pháp nhân của người nhập) để gợi ý lần sau
const legalKey = u => { const h = home(u); return h ? (legal.legalOf(h.id) || h).id : 0; };
function remember(u, kind, name) { name = txt(name, 200); if (!name) return; try { db.prepare('INSERT OR IGNORE INTO hts_lists (legal_id, kind, name, created_at) VALUES (?,?,?,?)').run(legalKey(u), kind, name, Date.now()); } catch { /* bỏ qua */ } }
/** Gợi ý theo loại: mặc định + đã nhớ + đang dùng ở các hệ thống người này thấy (n = số hệ thống đang dùng) */
function lookup(u, kind, defaults = []) {
  const m = new Map(), add = (n, c) => { n = String(n || '').trim(); if (!n) return; const k = n.toLowerCase(), x = m.get(k); if (x) x.n += c; else m.set(k, { name: n, n: c }); };
  defaults.forEach(n => add(n, 0));
  db.prepare('SELECT name FROM hts_lists WHERE legal_id = ? AND kind = ?').all(legalKey(u), kind).forEach(r => add(r.name, 0));
  for (const [s] of visibleSystems(u)) { add(kind === 'supplier' ? s.supplier : s.hosting, 1); if (kind === 'supplier') for (const v of db.prepare('SELECT name FROM hts_vendors WHERE system_id = ?').all(s.id)) add(v.name, 1); }
  return [...m.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, 'vi')).slice(0, 300);
}
const ownerOk = (u, id) => legal.ownerChoices(u).some(n => n.id === +id);
const nodeInScope = (u, id) => u.role === 'root' ? !!adb.prepare('SELECT 1 FROM departments WHERE id = ?').get(+id) : legal.sees(legal.scope(u), +id);
function cleanSys(u, d, cur) {
  const v = {
    name: txt(d.name, 200), short_name: txt(d.short_name, 60), kind: pick(d.kind, KINDS, cur ? cur.kind : KINDS[0]), purpose: txt(d.purpose, 1000), url: txt(d.url, 500), status: pick(d.status, STATUS, cur ? cur.status : 'Vận hành'),
    go_live: day(d.go_live), retired: day(d.retired), hosting: d.hosting !== undefined ? txt(d.hosting, 100) : (cur ? cur.hosting : ''), users_scope: pick(d.users_scope, SCOPES, ''), note: txt(d.note, 2000),
    supply: d.supply !== undefined ? pick(d.supply, SUPPLY, '') : (cur ? cur.supply : ''), supplier: d.supplier !== undefined ? txt(d.supplier, 200) : (cur ? cur.supplier : '') };
  if (!v.name) throw fail('Hãy nhập tên hệ thống.');
  v.maint_every = d.maint_every !== undefined ? (MAINT.includes(+d.maint_every) ? +d.maint_every : 0) : (cur ? cur.maint_every : 0);
  v.maint_next = v.maint_every ? (day(d.maint_next) || (cur && cur.maint_next) || addMonths(todayIso(), v.maint_every)) : '';
  const h = home(u);
  v.owner_node_id = +d.owner_node_id || (cur ? cur.owner_node_id : (legal.legalOf(h.id) || h).id); v.operator_node_id = +d.operator_node_id || (cur ? cur.operator_node_id : h.id);
  if (!cur || v.owner_node_id !== cur.owner_node_id) if (!ownerOk(u, v.owner_node_id) && !(cur && u.role === 'root')) throw fail('Chủ quản phải là cơ quan pháp nhân trên đường đi lên của đơn vị bạn, hoặc nút cấp 1.');
  if (!cur || v.operator_node_id !== cur.operator_node_id) if (!nodeInScope(u, v.operator_node_id)) throw fail('Đơn vị vận hành không thuộc phạm vi của bạn.');
  return v;
}
const SYS_COLS = ['supply', 'supplier', 'maint_every', 'maint_next', 'name', 'short_name', 'kind', 'purpose', 'url', 'status', 'go_live', 'retired', 'hosting', 'users_scope', 'note', 'owner_node_id', 'operator_node_id'];
function savePeople(id, list) {
  db.prepare('DELETE FROM hts_people WHERE system_id = ?').run(id);
  for (const x of (Array.isArray(list) ? list : []).slice(0, 30)) { const uid = +x.user_id || null; if (!uid && !txt(x.name)) continue; db.prepare('INSERT INTO hts_people (system_id, user_id, name, role, phone) VALUES (?,?,?,?,?)').run(id, uid, txt(x.name, 120), pick(x.role, PEOPLE_ROLES, PEOPLE_ROLES[0]), txt(x.phone, 30)); }
}
function saveVendors(id, list) {
  db.prepare('DELETE FROM hts_vendors WHERE system_id = ?').run(id);
  for (const x of (Array.isArray(list) ? list : []).slice(0, 30)) { if (!txt(x.name)) continue; db.prepare('INSERT INTO hts_vendors (system_id, name, role, contract_no, contract_end, contact, phone) VALUES (?,?,?,?,?,?,?)').run(id, txt(x.name, 200), pick(x.role, VENDOR_ROLES, 'Khác'), txt(x.contract_no, 80), day(x.contract_end), txt(x.contact, 120), txt(x.phone, 30)); }
}
/** Liên kết tài sản QLTS: chỉ tài sản người này xem được (assets.pick) */
function saveAssets(u, id, ids) {
  const ok = new Set(require('./assets').pickIds(u, (Array.isArray(ids) ? ids : []).map(Number).filter(Boolean)));
  db.prepare('DELETE FROM hts_assets WHERE system_id = ?').run(id); for (const a of ok) db.prepare('INSERT OR IGNORE INTO hts_assets (system_id, asset_id) VALUES (?, ?)').run(id, a);
}
/** Khi đổi chủ quản lên cấp trên: báo lãnh đạo / quản trị viên của nút chủ quản mới */
function tellOwner(s, u) {
  const rows = adb.prepare("SELECT id FROM users WHERE active = 1 AND role IN ('admin', 'lead') AND (department_id = ? OR (department_id IS NULL AND org_id = ?) OR branch_id = ?)").all(s.owner_node_id, s.owner_node_id, s.owner_node_id);
  rows.filter(r => r.id !== u.id).slice(0, 30).forEach(r => chat.notify(r.id, `${u.fullName || u.username} đã đặt ${nameOfNode(s.owner_node_id)} làm chủ quản hệ thống "${s.name}" (${s.code}). Nếu không phải, mở hệ thống và bấm "Trả lại".`, 'hts-sys', s.id));
}

attachments.register('hts', { canView: (u, id) => { const s = getSys(id); return !!s && permOf(u, s).full; }, canEdit: (u, id) => { const s = getSys(id); return !!s && auth.canWrite(u) && permOf(u, s).manage; }, label: id => { const s = getSys(id); return s ? `hệ thống ${s.code}` : `hệ thống #${id}`; } });

/** Tổng quan */
function summary(u) {
  const vs = visibleSystems(u), ids = new Set(vs.map(([s]) => s.id)), byStatus = {}, byKind = {}, byLevel = {};
  vs.forEach(([s]) => { byStatus[s.status] = (byStatus[s.status] || 0) + 1; byKind[s.kind] = (byKind[s.kind] || 0) + 1; byLevel[s.attt_level || 0] = (byLevel[s.attt_level || 0] || 0) + 1; });
  const full = new Set(vs.filter(([, p]) => p.full).map(([s]) => s.id)), inc = db.prepare("SELECT * FROM hts_incidents WHERE status IN ('Mới', 'Đang xử lý') ORDER BY id DESC").all().filter(r => ids.has(r.system_id) && (full.has(r.system_id) || r.reported_by === u.id));
  const sysBy = new Map(vs.map(([s]) => [s.id, s]));
  const hot = inc.filter(r => r.level === 'Cao' || r.level === 'Nghiêm trọng').length;
  const soon = []; const lim = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10), td = new Date().toISOString().slice(0, 10);
  for (const [s, p] of vs) if (p.full) for (const v of db.prepare("SELECT * FROM hts_vendors WHERE system_id = ? AND contract_end <> '' AND contract_end <= ?").all(s.id, lim)) soon.push({ system_id: s.id, system: s.name, vendor: v.name, contract_end: v.contract_end, late: v.contract_end < td });
  const maint = vs.filter(([x, p]) => p.full && x.maint_every && x.maint_next && x.maint_next <= lim).map(([x]) => ({ system_id: x.id, system: x.name, date: x.maint_next, late: x.maint_next < td })).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 8);
  return { maint, total: vs.length, byStatus, byKind, byLevel, openIncidents: inc.length, hotIncidents: hot, recent: inc.slice(0, 8).map(r => incView(r, sysBy.get(r.system_id))), contracts: soon.sort((a, b) => a.contract_end.localeCompare(b.contract_end)).slice(0, 8) };
}

// ===== Đợt 2 (Lần 290): bảo trì, kết nối, nhập Excel, lịch =====
const todayIso = () => new Date().toISOString().slice(0, 10);
/** Cộng n tháng vào ngày yyyy-mm-dd (ngày cuối tháng giữ trong tháng đích) */
function addMonths(iso, n) { const [y, mo, d] = iso.split('-').map(Number), t = new Date(Date.UTC(y, mo - 1 + n, 1)), last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate(); t.setUTCDate(Math.min(d, last)); return t.toISOString().slice(0, 10); }
/** Kết nối người xem u thấy được: nguồn phải ở mức ĐẦY ĐỦ; đầu kia hiện tên nếu u thấy hệ thống đó, không thì "Hệ thống ngoài phạm vi xem" (không lộ tên) */
function linksFor(u, sc = legal.scope(u)) {
  const ms = mgmtSet(u, sc), vis = new Map(); for (const s of db.prepare('SELECT * FROM hts_systems WHERE deleted_at IS NULL').all()) { const p = permOf(u, s, sc, ms); if (p.see) vis.set(s.id, [s, p]); }
  const label = id => { const x = vis.get(id); return x ? { id, name: x[0].name, code: x[0].code } : { id: null, name: 'Hệ thống ngoài phạm vi xem', code: '' }; };
  const out = [];
  for (const l of db.prepare('SELECT * FROM hts_links ORDER BY id DESC LIMIT 2000').all()) {
    const a = vis.get(l.from_system_id), b = l.to_system_id ? vis.get(l.to_system_id) : null;
    if (!(a && a[1].full) && !(b && b[1].full)) continue;   // chỉ người xem ĐẦY ĐỦ ít nhất một đầu mới thấy kết nối
    out.push({ id: l.id, from: label(l.from_system_id), to: l.to_system_id ? label(l.to_system_id) : { id: null, name: l.to_external, code: '', external: true }, kind: l.kind, direction: l.direction, data: l.data, status: l.status, note: l.note, canManage: !!(a && a[1].manage), from_system_id: l.from_system_id, to_system_id: l.to_system_id, to_external: l.to_external });
  }
  return out;
}
function cleanLink(u, d, s, sc, cur) {
  const v = { kind: pick(d.kind, LINK_KINDS, cur ? cur.kind : 'API'), direction: pick(d.direction, LINK_DIR, cur ? cur.direction : 'Cung cấp'), data: txt(d.data, 500), status: pick(d.status, LINK_ST, cur ? cur.status : 'Đang hoạt động'), note: txt(d.note, 500), to_system_id: null, to_external: '' };
  const to = +d.to_system_id || 0;
  if (to) { const t = getSys(to); if (!t || !permOf(u, t, sc).see) throw fail('Hệ thống đích không thuộc phạm vi bạn xem được.'); if (t.id === s.id) throw fail('Không nối một hệ thống với chính nó.'); v.to_system_id = t.id; }
  else { v.to_external = txt(d.to_external, 200); if (!v.to_external) throw fail('Hãy chọn hệ thống đích hoặc nhập tên hệ thống ngoài (VD: CSDL quốc gia về dân cư).'); }
  return v;
}
// Nhập Excel
const IMP_HEAD = ['Tên hệ thống *', 'Tên viết tắt', 'Loại', 'Chức năng chính', 'Địa chỉ truy cập', 'Trạng thái', 'Nơi đặt', 'Đối tượng sử dụng', 'Ngày đưa vào vận hành (dd/mm/yyyy)', 'Ghi chú', 'Hình thức', 'Nhà cung cấp'];
const impDay = s => { const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(String(s || '').trim()); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : DAY.test(String(s || '').trim()) ? String(s).trim() : ''; };
function parseImport(u, rows) {
  const h = home(u), L = legal.legalOf(h.id) || h, ready = [], skipped = [], seen = new Set(db.prepare('SELECT name, operator_node_id FROM hts_systems WHERE deleted_at IS NULL').all().map(r => r.name.toLowerCase() + '|' + r.operator_node_id));
  const body = rows.slice(1).map((r, i) => [i + 2, r]).filter(([, r]) => r.some(c => String(c).trim())).slice(0, 500);
  for (const [line, r] of body) {
    const [name, short, kind, purpose, url, status, hosting, usersScope, golive, note, supply = '', supplier = ''] = r.map(c => String(c ?? '').trim());
    if (!name) { skipped.push({ line, reason: 'Thiếu tên hệ thống' }); continue; }
    const bad = (val, list, label) => val && !list.includes(val) ? `${label} "${val}" không có trong danh mục` : '';
    const err = bad(kind, KINDS, 'Loại') || bad(status, STATUS, 'Trạng thái') || bad(usersScope, SCOPES, 'Đối tượng') || bad(supply, SUPPLY, 'Hình thức'); if (err) { skipped.push({ line, name, reason: err }); continue; }
    const key = name.toLowerCase() + '|' + h.id; if (seen.has(key)) { skipped.push({ line, name, reason: 'Đã có hệ thống cùng tên ở đơn vị này' }); continue; } seen.add(key);
    ready.push({ line, v: { name: name.slice(0, 200), short_name: short.slice(0, 60), kind: kind || KINDS[0], purpose: purpose.slice(0, 1000), url: url.slice(0, 500), status: status || 'Vận hành', go_live: impDay(golive), retired: '', hosting, users_scope: usersScope, note: note.slice(0, 2000), supply, supplier: supplier.slice(0, 200), maint_every: 0, maint_next: '', owner_node_id: L.id, operator_node_id: h.id } });
  }
  return { ready, skipped, total: body.length };
}
/** Sự kiện cho Lịch công tác: bảo trì định kỳ sắp tới + hạn hợp đồng nhà cung cấp — chỉ hệ thống người xem thấy ĐẦY ĐỦ */
function calendarEvents(u, from, to) {
  if (!enabledFor(u) || u.finOnly) return [];
  const out = [], td = todayIso();
  for (const [s, p] of visibleSystems(u)) {
    if (!p.full) continue;
    if (s.maint_next && s.maint_every && s.maint_next >= from && s.maint_next <= to) out.push({ kind: 'hts', id: s.id, title: `Bảo trì: ${s.name}`, date: s.maint_next, late: s.maint_next < td, link: `qlhttt.html#system/${s.id}` });
    const at = atttRow(s.id), last = (db.prepare('SELECT MAX(day) AS d FROM hts_audits WHERE system_id = ?').get(s.id) || {}).d || '', nx = s.status !== 'Ngừng vận hành' ? nextAudit(at, last) : '';
    if (nx && nx >= from && nx <= to) out.push({ kind: 'hts', id: s.id, title: `Kiểm tra, đánh giá ATTT: ${s.name}`, date: nx, late: nx < td, link: `qlhttt.html#system/${s.id}` });
    for (const v of db.prepare("SELECT * FROM hts_vulns WHERE system_id = ? AND due_day >= ? AND due_day <= ? AND due_day <> '' AND status NOT IN ('Đã khắc phục', 'Chấp nhận rủi ro')").all(s.id, from, to)) out.push({ kind: 'hts', id: s.id, title: `Hạn khắc phục lỗ hổng: ${v.title} (${s.name})`, date: v.due_day, late: v.due_day < td, link: `qlhttt.html#system/${s.id}` });
    for (const v of db.prepare("SELECT * FROM hts_vendors WHERE system_id = ? AND contract_end >= ? AND contract_end <= ? AND contract_end <> ''").all(s.id, from, to)) out.push({ kind: 'hts', id: s.id, title: `Hết hạn hợp đồng: ${v.name} (${s.name})`, date: v.contract_end, late: v.contract_end < td, link: `qlhttt.html#system/${s.id}` });
  }
  return out;
}

// ===== Đợt 3 (Lần 291): AN TOÀN THÔNG TIN theo cấp độ (Luật ATTT mạng 2015, NĐ 85/2016/NĐ-CP, TT 12/2022/TT-BTTTT) =====
// Chu kỳ kiểm tra, đánh giá là CẤU HÌNH (root đặt, theo văn bản còn hiệu lực), KHÔNG viết cứng quy định. Mặc định theo tài liệu tra cứu 18/11/2026: cấp 1-2 tối thiểu 24 tháng, cấp 3-4 tối thiểu 12 tháng;
// cấp 5 đặt tạm 12 tháng — CẦN ĐỐI CHIẾU văn bản gốc. Dữ liệu ATTT: chỉ người xem ĐẦY ĐỦ hệ thống (quản lý / lãnh đạo / cán bộ được gán) thấy; ghi cần quyền quản lý.
db.exec(`
CREATE TABLE IF NOT EXISTS hts_attt (system_id INTEGER PRIMARY KEY, level_proposed INTEGER NOT NULL DEFAULT 0, level_approved INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'Chưa lập', decision_no TEXT NOT NULL DEFAULT '', decision_day TEXT NOT NULL DEFAULT '',
  appraiser TEXT NOT NULL DEFAULT '', approver TEXT NOT NULL DEFAULT '', reviewed_day TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS hts_audits (id INTEGER PRIMARY KEY AUTOINCREMENT, system_id INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'Định kỳ', executor TEXT NOT NULL DEFAULT '', scope TEXT NOT NULL DEFAULT '', result TEXT NOT NULL DEFAULT 'Đạt', note TEXT NOT NULL DEFAULT '', created_by INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hts_vulns (id INTEGER PRIMARY KEY AUTOINCREMENT, system_id INTEGER NOT NULL, title TEXT NOT NULL, cve TEXT NOT NULL DEFAULT '', level TEXT NOT NULL DEFAULT 'Trung bình', source TEXT NOT NULL DEFAULT 'Tự phát hiện', found_day TEXT NOT NULL DEFAULT '', due_day TEXT NOT NULL DEFAULT '', solution TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Mới', task_id INTEGER, closed_day TEXT NOT NULL DEFAULT '', created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS hts_cfg (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS hts_audit_sys ON hts_audits (system_id); CREATE INDEX IF NOT EXISTS hts_vuln_sys ON hts_vulns (system_id);`);
const AT_STATUS = ['Chưa lập', 'Đang lập', 'Đã trình thẩm định', 'Đã phê duyệt', 'Cần cập nhật'], AUDIT_KINDS = ['Định kỳ', 'Đột xuất'], AUDIT_RESULTS = ['Đạt', 'Đạt, có khuyến nghị', 'Chưa đạt'];
const V_SOURCES = ['Tự phát hiện', 'Kiểm tra – đánh giá', 'Cảnh báo của cơ quan chức năng', 'Khác'], V_STATUS = ['Mới', 'Đang khắc phục', 'Đã khắc phục', 'Chấp nhận rủi ro'];
const DEF_CYCLE = { 1: 24, 2: 24, 3: 12, 4: 12, 5: 12 };
/** Chu kỳ kiểm tra, đánh giá (tháng) theo cấp độ: cấu hình của root, thiếu thì dùng mặc định */
function cycles() { let c = {}; try { c = JSON.parse((db.prepare("SELECT value FROM hts_cfg WHERE key = 'audit_months'").get() || {}).value || '{}'); } catch { /* mặc định */ } const o = {}; for (const k of [1, 2, 3, 4, 5]) o[k] = Number.isInteger(+c[k]) && +c[k] >= 0 && +c[k] <= 120 ? +c[k] : DEF_CYCLE[k]; return o; }
const atttRow = id => db.prepare('SELECT * FROM hts_attt WHERE system_id = ?').get(id) || { system_id: id, level_proposed: 0, level_approved: 0, status: 'Chưa lập', decision_no: '', decision_day: '', appraiser: '', approver: '', reviewed_day: '', note: '' };
/** Hạn kiểm tra, đánh giá tới: từ lần kiểm tra gần nhất (hoặc ngày phê duyệt hồ sơ) + chu kỳ của cấp độ; '' nếu chưa xác định */
function nextAudit(a, lastDay, cyc = cycles()) { const m = cyc[a.level_approved] || 0; const base = lastDay || a.decision_day; return a.level_approved && m && base ? addMonths(base, m) : ''; }
function atttDetail(s) {
  const a = atttRow(s.id), audits = db.prepare('SELECT * FROM hts_audits WHERE system_id = ? ORDER BY day DESC, id DESC').all(s.id), cyc = cycles(), last = audits.length ? audits[0].day : '';
  return { ...a, audits, vulns: db.prepare('SELECT * FROM hts_vulns WHERE system_id = ? ORDER BY CASE status WHEN \'Đã khắc phục\' THEN 1 WHEN \'Chấp nhận rủi ro\' THEN 1 ELSE 0 END, id DESC').all(s.id).map(vulnView), cycle_months: cyc[a.level_approved] || 0, last_audit: last, next_audit: nextAudit(a, last, cyc) };
}
const vulnView = v => ({ ...v, overdue: !['Đã khắc phục', 'Chấp nhận rủi ro'].includes(v.status) && !!v.due_day && v.due_day < todayIso() });
/** Tổng hợp ATTT các hệ thống người xem thấy ĐẦY ĐỦ */
function atttSummary(u) {
  const sc0 = legal.scope(u), vs = visibleSystems(u).filter(([, p]) => p.full), cyc = cycles(), td = todayIso(), rows = [], byLevel = {}, byStatus = {};
  const vulns = db.prepare('SELECT * FROM hts_vulns').all(), au = db.prepare('SELECT system_id, MAX(day) AS d FROM hts_audits GROUP BY system_id').all(), lastBy = new Map(au.map(r => [r.system_id, r.d]));
  let noDossier = 0, overdueAudit = 0;
  for (const [s] of vs) {
    if (s.status === 'Ngừng vận hành') continue;
    const a = atttRow(s.id), last = lastBy.get(s.id) || '', next = nextAudit(a, last, cyc), mine = vulns.filter(v => v.system_id === s.id && !['Đã khắc phục', 'Chấp nhận rủi ro'].includes(v.status));
    byLevel[a.level_approved || 0] = (byLevel[a.level_approved || 0] || 0) + 1; byStatus[a.status] = (byStatus[a.status] || 0) + 1; if (a.status !== 'Đã phê duyệt') noDossier++; if (next && next < td) overdueAudit++;
    rows.push({ system_id: s.id, code: s.code, name: s.name, owner: nameOfNode(s.owner_node_id), level_approved: a.level_approved, level_proposed: a.level_proposed, status: a.status, decision_no: a.decision_no, decision_day: a.decision_day, last_audit: last, next_audit: next, audit_late: !!next && next < td,
      open_vulns: mine.length, hot_vulns: mine.filter(v => v.level === 'Cao' || v.level === 'Nghiêm trọng').length, canManage: sc0.all || permOf(u, s, sc0).manage });
  }
  const ids = new Set(vs.map(([s]) => s.id)), open = vulns.filter(v => ids.has(v.system_id) && !['Đã khắc phục', 'Chấp nhận rủi ro'].includes(v.status));
  return { total: rows.length, byLevel, byStatus, noDossier, overdueAudit, openVulns: open.length, hotVulns: open.filter(v => v.level === 'Cao' || v.level === 'Nghiêm trọng').length, overdueVulns: open.filter(v => v.due_day && v.due_day < td).length, rows: rows.sort((a, b) => (b.level_approved || 0) - (a.level_approved || 0) || a.name.localeCompare(b.name, 'vi')), cycles: cyc };
}
// ===== API =====
async function handle(req, res, p, u, { readBody, readRaw, send }) {
  if (p !== '/api/hts' && !p.startsWith('/api/hts/')) return false;
  const ok = (c, o) => (send(res, c, o), true), m = req.method, q = new URL(req.url, 'http://x').searchParams;
  if (!enabledFor(u)) return ok(403, { error: 'Chức năng Quản lý hệ thống thông tin chưa được bật cho đơn vị của bạn.' });
  try {
    if (m !== 'GET' && !auth.canWrite(u)) return ok(403, { error: 'Tài khoản của bạn chỉ có quyền xem.' });
    const sc = legal.scope(u);
    if (p === '/api/hts/meta' && m === 'GET') {
      const ms = mgmtSet(u, sc), nodes = u.role === 'root' ? adb.prepare('SELECT id, name, level FROM departments ORDER BY level, sort_order, id').all() : [...sc.see].map(i => ({ id: i, name: nameOfNode(i), level: (adb.prepare('SELECT level FROM departments WHERE id = ?').get(i) || {}).level })).filter(n => n.name);
      const users = adb.prepare('SELECT id, full_name, username, department_id, org_id FROM users WHERE active = 1 ORDER BY full_name').all().filter(r => u.role === 'root' || legal.sees(sc, r.department_id ?? r.org_id)).map(r => ({ id: r.id, name: r.full_name || r.username, username: r.username }));
      const upOf = id => { const r = adb.prepare('SELECT parent_id FROM departments WHERE id = ?').get(id); return r && r.parent_id ? nameOfNode(r.parent_id) : ''; }, withUp = list => list.map(n => ({ ...n, up: upOf(n.id) }));
      const suppliers = lookup(u, 'supplier'), hostings = lookup(u, 'hosting', HOSTING);
      return ok(200, { supplies: SUPPLY, suppliers, hostings, kinds: KINDS, statuses: STATUS, hosting: HOSTING, scopes: SCOPES, atStatuses: AT_STATUS, auditKinds: AUDIT_KINDS, auditResults: AUDIT_RESULTS, vSources: V_SOURCES, vStatuses: V_STATUS, cycles: cycles(), canConfig: u.role === 'root', inKinds: IN_KINDS, evKinds: EV_KINDS, linkKinds: LINK_KINDS, linkDirs: LINK_DIR, linkStatuses: LINK_ST, maintOptions: MAINT, inLevels: IN_LEVEL, inStatuses: IN_STATUS, peopleRoles: PEOPLE_ROLES, vendorRoles: VENDOR_ROLES,
        canCreate: canCreate(u, sc), isManager: !!(u.role === 'root' || (ms && ms.size)), canGrant: u.role === 'root' || u.role === 'admin', owners: withUp(legal.ownerChoices(u)), nodes: withUp(nodes), users, home: (home(u) || {}).id || null, homeName: (home(u) || {}).name || '',
        legalName: u.role === 'root' ? 'Toàn hệ thống' : (sc.legal ? sc.legal.name : '') });
    }
    if (p === '/api/hts/summary' && m === 'GET') return ok(200, summary(u));
    if (p === '/api/hts/systems' && m === 'GET') {
      const k = txt(q.get('q'), 100).toLowerCase(), st = q.get('status') || '', kd = q.get('kind') || '', on = +q.get('owner') || 0;
      const open = new Map(db.prepare("SELECT system_id, COUNT(*) c FROM hts_incidents WHERE status IN ('Mới', 'Đang xử lý') GROUP BY system_id").all().map(r => [r.system_id, r.c]));
      const items = visibleSystems(u).filter(([s]) => (!k || `${s.name} ${s.short_name} ${s.code} ${s.purpose}`.toLowerCase().includes(k)) && (!st || s.status === st) && (!kd || s.kind === kd) && (!on || s.owner_node_id === on)).map(([s, pm]) => sysRow(s, pm, open));
      return ok(200, { total: items.length, items });
    }
    if (p === '/api/hts/systems' && m === 'POST') {
      if (!canCreate(u, sc)) return ok(403, { error: 'Bạn chưa được giao quản lý hệ thống thông tin. Nhờ quản trị viên phân quyền "Phụ trách HTTT".' });
      const d = await readBody(req), v = cleanSys(u, d, null), now = Date.now(); let id;
      db.exec('BEGIN'); try {
        id = Number(db.prepare(`INSERT INTO hts_systems (code, ${SYS_COLS.join(', ')}, created_by, created_at, updated_at) VALUES (?, ${SYS_COLS.map(() => '?').join(', ')}, ?, ?, ?)`).run(nextCode('hts_systems', 'HT'), ...SYS_COLS.map(c => v[c]), u.id, now, now).lastInsertRowid);
        savePeople(id, d.people); saveVendors(id, d.vendors); saveAssets(u, id, d.assets); db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      remember(u, 'supplier', v.supplier); remember(u, 'hosting', v.hosting);
      const s = getSys(id); if (s.owner_node_id !== s.operator_node_id && !legal.subtree(s.operator_node_id).includes(s.owner_node_id)) tellOwner(s, u);
      auth.audit(u, 'hts_create', `${s.code} ${s.name}`, req); return ok(201, detail(u, s, permOf(u, s)));
    }
    const ms_ = p.match(/^\/api\/hts\/systems\/(\d+)(?:\/(return|files))?$/);
    if (ms_) {
      const s = getSys(+ms_[1]), pm = s && permOf(u, s, sc); if (!s || !pm.see) return ok(404, { error: 'Không tìm thấy hệ thống' });
      if (!ms_[2] && m === 'GET') return ok(200, detail(u, s, pm));
      if (ms_[2] === 'files' && m === 'POST') { try { const f = await attachments.upload(req, u, 'hts', s.id, readRaw); return ok(201, f); } catch (e) { return ok(e.code || 400, { error: e.message }); } }
      if (!pm.manage) return ok(403, { error: 'Bạn không có quyền sửa hệ thống này.' });
      if (ms_[2] === 'return' && m === 'POST') {   // trả lại: chủ quản về lại đơn vị vận hành
        if (s.owner_node_id === s.operator_node_id) return ok(400, { error: 'Hệ thống đã thuộc đơn vị vận hành.' });
        db.prepare('UPDATE hts_systems SET owner_node_id = operator_node_id, updated_at = ? WHERE id = ?').run(Date.now(), s.id); auth.audit(u, 'hts_return', `${s.code} trả lại chủ quản`, req);
        const n = getSys(s.id); return ok(200, detail(u, n, permOf(u, n)));
      }
      if (m === 'PATCH') {
        const d = await readBody(req), v = cleanSys(u, d, s); db.exec('BEGIN');
        try { db.prepare(`UPDATE hts_systems SET ${SYS_COLS.map(c => c + ' = ?').join(', ')}, updated_at = ? WHERE id = ?`).run(...SYS_COLS.map(c => v[c]), Date.now(), s.id);
          if (Array.isArray(d.people)) savePeople(s.id, d.people); if (Array.isArray(d.vendors)) saveVendors(s.id, d.vendors); if (Array.isArray(d.assets)) saveAssets(u, s.id, d.assets); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
        remember(u, 'supplier', v.supplier); remember(u, 'hosting', v.hosting);
        const n = getSys(s.id); if (n.owner_node_id !== s.owner_node_id) tellOwner(n, u);
        if (n.status !== s.status) db.prepare('INSERT INTO hts_events (system_id, day, kind, text, user_id, created_at) VALUES (?,?,?,?,?,?)').run(s.id, todayIso(), { 'Tạm dừng': 'Tạm dừng', 'Ngừng vận hành': 'Ngừng vận hành', 'Đang nâng cấp': 'Nâng cấp', 'Vận hành': 'Triển khai' }[n.status] || 'Khác', `Đổi trạng thái: ${s.status} → ${n.status}`, u.id, Date.now());
        auth.audit(u, 'hts_update', `${n.code} ${n.name}`, req); return ok(200, detail(u, n, permOf(u, n)));
      }
      if (m === 'DELETE') { db.prepare('UPDATE hts_systems SET deleted_at = ? WHERE id = ?').run(Date.now(), s.id); auth.audit(u, 'hts_delete', `${s.code} ${s.name}`, req); return ok(200, { deleted: s.id }); }
    }
    if (p === '/api/hts/asset-pick' && m === 'GET') return ok(200, require('./assets').pick(u, txt(q.get('q'), 60)));
    // ----- Vòng đời, bảo trì, kết nối, nhập Excel (Lần 290, đợt 2) -----
    const mev = p.match(/^\/api\/hts\/systems\/(\d+)\/(events|maint-done)$/);
    if (mev && m === 'POST') {
      const s = getSys(+mev[1]), pm = s && permOf(u, s, sc); if (!s || !pm.see) return ok(404, { error: 'Không tìm thấy hệ thống' }); if (!pm.manage) return ok(403, { error: 'Bạn không có quyền sửa hệ thống này.' });
      const d = await readBody(req) || {}, td = new Date().toISOString().slice(0, 10);
      if (mev[2] === 'events') {
        const text = txt(d.text, 1000); if (!text) throw fail('Hãy nhập nội dung sự kiện.');
        db.prepare('INSERT INTO hts_events (system_id, day, kind, text, user_id, created_at) VALUES (?,?,?,?,?,?)').run(s.id, day(d.day) || td, pick(d.kind, EV_KINDS, 'Khác'), text, u.id, Date.now());
      } else {   // đã bảo trì: ghi sự kiện, lùi lần tới theo chu kỳ
        db.prepare('INSERT INTO hts_events (system_id, day, kind, text, user_id, created_at) VALUES (?,?,?,?,?,?)').run(s.id, day(d.day) || td, 'Bảo trì', txt(d.text, 1000) || 'Bảo trì định kỳ', u.id, Date.now());
        if (s.maint_every) db.prepare('UPDATE hts_systems SET maint_next = ?, updated_at = ? WHERE id = ?').run(addMonths(day(d.day) || td, s.maint_every), Date.now(), s.id);
      }
      const n = getSys(s.id); return ok(200, detail(u, n, permOf(u, n)));
    }
    const mevd = p.match(/^\/api\/hts\/events\/(\d+)$/);
    if (mevd && m === 'DELETE') {
      const e = db.prepare('SELECT * FROM hts_events WHERE id = ?').get(+mevd[1]), s = e && getSys(e.system_id); if (!s || !permOf(u, s, sc).manage) return ok(404, { error: 'Không tìm thấy sự kiện' });
      db.prepare('DELETE FROM hts_events WHERE id = ?').run(e.id); return ok(200, { deleted: e.id });
    }
    // Kết nối: ghi trên hệ thống NGUỒN (cần quyền quản lý); đầu kia chỉ hiện tên nếu người xem thấy hệ thống đó
    if (p === '/api/hts/links' && m === 'GET') return ok(200, { items: linksFor(u, sc) });
    if (p === '/api/hts/links' && m === 'POST') {
      const d = await readBody(req) || {}, s = getSys(+d.from_system_id), pm = s && permOf(u, s, sc); if (!s || !pm.see) return ok(404, { error: 'Không tìm thấy hệ thống' }); if (!pm.manage) return ok(403, { error: 'Bạn không có quyền sửa hệ thống này.' });
      const v = cleanLink(u, d, s, sc); const id = Number(db.prepare('INSERT INTO hts_links (from_system_id, to_system_id, to_external, kind, direction, data, status, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(s.id, v.to_system_id, v.to_external, v.kind, v.direction, v.data, v.status, v.note, u.id, Date.now()).lastInsertRowid);
      auth.audit(u, 'hts_link_add', `${s.code} → ${v.to_system_id ? 'HT#' + v.to_system_id : v.to_external}`, req); return ok(201, linksFor(u, sc).find(x => x.id === id));
    }
    const ml = p.match(/^\/api\/hts\/links\/(\d+)$/);
    if (ml) {
      const l = db.prepare('SELECT * FROM hts_links WHERE id = ?').get(+ml[1]), s = l && getSys(l.from_system_id), pm = s && permOf(u, s, sc); if (!s || !pm.see) return ok(404, { error: 'Không tìm thấy kết nối' }); if (!pm.manage) return ok(403, { error: 'Bạn không có quyền sửa kết nối này.' });
      if (m === 'DELETE') { db.prepare('DELETE FROM hts_links WHERE id = ?').run(l.id); return ok(200, { deleted: l.id }); }
      if (m === 'PATCH') { const v = cleanLink(u, await readBody(req) || {}, s, sc, l); db.prepare('UPDATE hts_links SET to_system_id = ?, to_external = ?, kind = ?, direction = ?, data = ?, status = ?, note = ? WHERE id = ?').run(v.to_system_id, v.to_external, v.kind, v.direction, v.data, v.status, v.note, l.id); return ok(200, linksFor(u, sc).find(x => x.id === l.id)); }
    }
    // Nhập Excel: GET mẫu · POST /api/hts/import (thân = file .xlsx) → xem trước; ?apply=1 → ghi các dòng hợp lệ
    if (p === '/api/hts/import/template' && m === 'GET') {
      const buf = require('./xlsx-write').writeXlsx({ name: 'Hệ thống', head: IMP_HEAD, widths: [34, 16, 22, 36, 36, 16, 24, 22, 16, 30, 20, 30], rows: [['Cổng thông tin điện tử Sở', 'CTTĐT', 'Cổng / trang thông tin', 'Đăng tải tin tức, thủ tục', 'https://example.gov.vn', 'Vận hành', 'Trung tâm dữ liệu tỉnh', 'Người dân – doanh nghiệp', '01/01/2024', 'Mật khẩu quản trị cất ở két phòng CĐS (không ghi mật khẩu vào đây)', 'Thuê dịch vụ', 'Công ty Cổ phần ABC']] });
      res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="Mau-nhap-he-thong-thong-tin.xlsx"', 'Cache-Control': 'no-store' }); res.end(buf); return true;
    }
    if (p === '/api/hts/import' && m === 'POST') {
      if (!canCreate(u, sc)) return ok(403, { error: 'Bạn chưa được giao quản lý hệ thống thông tin.' });
      let rows; try { rows = require('./xlsx-read').readXlsx(await readRaw(req, 8 * 1048576)); } catch { return ok(400, { error: 'Không đọc được file. Hãy dùng file .xlsx theo mẫu.' }); }
      const r = parseImport(u, rows), apply = q.get('apply') === '1';
      if (apply) { for (const x of r.ready) { remember(u, 'supplier', x.v.supplier); remember(u, 'hosting', x.v.hosting); } const now = Date.now(); db.exec('BEGIN'); try { for (const x of r.ready) db.prepare(`INSERT INTO hts_systems (code, ${SYS_COLS.join(', ')}, created_by, created_at, updated_at) VALUES (?, ${SYS_COLS.map(() => '?').join(', ')}, ?, ?, ?)`).run(nextCode('hts_systems', 'HT'), ...SYS_COLS.map(c => x.v[c]), u.id, now, now); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } auth.audit(u, 'hts_import', `${r.ready.length} hệ thống`, req); }
      return ok(200, { applied: apply, ready: r.ready.map(x => ({ line: x.line, name: x.v.name, kind: x.v.kind, status: x.v.status, owner: nameOfNode(x.v.owner_node_id), operator: nameOfNode(x.v.operator_node_id) })), skipped: r.skipped, total: r.total });
    }
    // ----- An toàn thông tin theo cấp độ (Lần 291, đợt 3) -----
    const fullSys = id => { const s = getSys(+id), pm = s && permOf(u, s, sc); return s && pm.see && pm.full ? [s, pm] : null; };
    if (p === '/api/hts/attt' && m === 'GET') return ok(200, atttSummary(u));
    if (p === '/api/hts/config' && m === 'PUT') {
      if (u.role !== 'root') return ok(403, { error: 'Chỉ quản trị hệ thống đặt chu kỳ kiểm tra, đánh giá (theo văn bản còn hiệu lực).' });
      const d = await readBody(req) || {}, c = d.audit_months || {}, out = {}; for (const k of [1, 2, 3, 4, 5]) { const n = +c[k]; if (!Number.isInteger(n) || n < 0 || n > 120) throw fail(`Chu kỳ cấp độ ${k} phải là số tháng từ 0 đến 120 (0 = không nhắc).`); out[k] = n; }
      db.prepare("INSERT OR REPLACE INTO hts_cfg (key, value) VALUES ('audit_months', ?)").run(JSON.stringify(out)); auth.audit(u, 'hts_config', 'Chu kỳ kiểm tra, đánh giá ATTT: ' + JSON.stringify(out), req); return ok(200, { cycles: cycles() });
    }
    const ma = p.match(/^\/api\/hts\/systems\/(\d+)\/(attt|audits|vulns)$/);
    if (ma) {
      const x = fullSys(ma[1]); if (!x) return ok(404, { error: 'Không tìm thấy hệ thống' }); const [s, pm] = x;
      if (!pm.manage && m !== 'GET') return ok(403, { error: 'Bạn không có quyền sửa hồ sơ an toàn thông tin của hệ thống này.' });
      if (ma[2] === 'attt' && m === 'GET') return ok(200, atttDetail(s));
      if (ma[2] === 'attt' && m === 'PUT') {
        const d = await readBody(req) || {}, lvl = v => Number.isInteger(+v) && +v >= 0 && +v <= 5 ? +v : 0, st_ = pick(d.status, AT_STATUS, 'Chưa lập'), approved = lvl(d.level_approved);
        if (st_ === 'Đã phê duyệt' && !approved) throw fail('Hồ sơ đã phê duyệt thì phải chọn cấp độ được phê duyệt (1–5).');
        db.prepare('INSERT OR REPLACE INTO hts_attt (system_id, level_proposed, level_approved, status, decision_no, decision_day, appraiser, approver, reviewed_day, note, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
          .run(s.id, lvl(d.level_proposed), approved, st_, txt(d.decision_no, 120), day(d.decision_day), txt(d.appraiser, 200), txt(d.approver, 200), day(d.reviewed_day), txt(d.note, 1000), Date.now());
        db.prepare('UPDATE hts_systems SET attt_level = ?, updated_at = ? WHERE id = ?').run(approved, Date.now(), s.id); auth.audit(u, 'hts_attt', `${s.code}: cấp độ ${approved || '—'} · ${st_}`, req);
        return ok(200, atttDetail(s));
      }
      if (ma[2] === 'audits' && m === 'POST') {
        const d = await readBody(req) || {}, dy = day(d.day); if (!dy) throw fail('Hãy chọn ngày kiểm tra, đánh giá.');
        db.prepare('INSERT INTO hts_audits (system_id, day, kind, executor, scope, result, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)').run(s.id, dy, pick(d.kind, AUDIT_KINDS, 'Định kỳ'), txt(d.executor, 200), txt(d.scope, 500), pick(d.result, AUDIT_RESULTS, 'Đạt'), txt(d.note, 1000), u.id, Date.now());
        return ok(201, atttDetail(s));
      }
      if (ma[2] === 'vulns' && m === 'POST') {
        const d = await readBody(req) || {}, title = txt(d.title, 300); if (!title) throw fail('Hãy nhập mô tả lỗ hổng / điểm yếu.'); const now = Date.now(), lv = pick(d.level, IN_LEVEL, 'Trung bình');
        const id = Number(db.prepare('INSERT INTO hts_vulns (system_id, title, cve, level, source, found_day, due_day, solution, status, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(s.id, title, txt(d.cve, 40), lv, pick(d.source, V_SOURCES, 'Tự phát hiện'), day(d.found_day) || todayIso(), day(d.due_day), txt(d.solution, 1000), 'Mới', u.id, now, now).lastInsertRowid);
        if (lv === 'Cao' || lv === 'Nghiêm trọng') tell(s, `⚠ Lỗ hổng ${lv} — ${s.name}: ${title}`, s.id, u.id);
        auth.audit(u, 'hts_vuln_add', `${s.code}: ${lv}`, req); return ok(201, vulnView(db.prepare('SELECT * FROM hts_vulns WHERE id = ?').get(id)));
      }
    }
    const mad = p.match(/^\/api\/hts\/audits\/(\d+)$/);
    if (mad && m === 'DELETE') {
      const r = db.prepare('SELECT * FROM hts_audits WHERE id = ?').get(+mad[1]), s = r && getSys(r.system_id); if (!s || !permOf(u, s, sc).manage) return ok(404, { error: 'Không tìm thấy bản ghi' });
      db.prepare('DELETE FROM hts_audits WHERE id = ?').run(r.id); return ok(200, { deleted: r.id });
    }
    if (p === '/api/hts/vulns' && m === 'GET') {
      const st_ = q.get('status') || '', lv = q.get('level') || '', vs = new Map(visibleSystems(u).filter(([, pm]) => pm.full).map(([s, pm]) => [s.id, [s, pm]]));
      const items = db.prepare('SELECT * FROM hts_vulns ORDER BY id DESC LIMIT 2000').all().filter(v => vs.has(v.system_id) && (!st_ || (st_ === 'open' ? !['Đã khắc phục', 'Chấp nhận rủi ro'].includes(v.status) : v.status === st_)) && (!lv || v.level === lv)).map(v => ({ ...vulnView(v), system_name: vs.get(v.system_id)[0].name, system_code: vs.get(v.system_id)[0].code, canManage: vs.get(v.system_id)[1].manage }));
      return ok(200, { total: items.length, items });
    }
    const mv = p.match(/^\/api\/hts\/vulns\/(\d+)(?:\/(to-task))?$/);
    if (mv) {
      const v = db.prepare('SELECT * FROM hts_vulns WHERE id = ?').get(+mv[1]), x = v && fullSys(v.system_id); if (!x) return ok(404, { error: 'Không tìm thấy lỗ hổng' }); const [s, pm] = x;
      if (!pm.manage) return ok(403, { error: 'Bạn không có quyền sửa hồ sơ an toàn thông tin của hệ thống này.' });
      if (m === 'DELETE') { db.prepare('DELETE FROM hts_vulns WHERE id = ?').run(v.id); return ok(200, { deleted: v.id }); }
      if (mv[2] === 'to-task' && m === 'POST') {
        const d = await readBody(req) || {}, tid = Number.isInteger(+d.task_id) ? +d.task_id : 0, t = tid && db.prepare('SELECT id, created_by, created_at, source, deleted_at FROM tasks WHERE id = ?').get(tid);
        if (!t || t.deleted_at || t.source !== 'web' || t.created_by !== u.id || Date.now() - t.created_at > 15 * 60e3) return ok(400, { error: 'Nhiệm vụ không hợp lệ: chỉ nhận nhiệm vụ web do chính bạn vừa tạo (trong 15 phút).' });
        if (db.prepare('SELECT 1 FROM hts_vulns WHERE task_id = ?').get(tid)) return ok(400, { error: 'Nhiệm vụ này đã gắn với một lỗ hổng khác.' });
        db.prepare('UPDATE hts_vulns SET task_id = ?, updated_at = ? WHERE id = ?').run(tid, Date.now(), v.id); return ok(200, { task_id: tid });
      }
      if (m === 'PATCH') {
        const d = await readBody(req) || {}, st_ = pick(d.status, V_STATUS, v.status), closed = ['Đã khắc phục', 'Chấp nhận rủi ro'].includes(st_) ? (v.closed_day || todayIso()) : '';
        db.prepare('UPDATE hts_vulns SET title = ?, cve = ?, level = ?, source = ?, due_day = ?, solution = ?, status = ?, closed_day = ?, updated_at = ? WHERE id = ?')
          .run(txt(d.title, 300) || v.title, 'cve' in d ? txt(d.cve, 40) : v.cve, pick(d.level, IN_LEVEL, v.level), pick(d.source, V_SOURCES, v.source), 'due_day' in d ? day(d.due_day) : v.due_day, 'solution' in d ? txt(d.solution, 1000) : v.solution, st_, closed, Date.now(), v.id);
        return ok(200, vulnView(db.prepare('SELECT * FROM hts_vulns WHERE id = ?').get(v.id)));
      }
    }
    // Xuất Excel: ?kind=systems (danh mục + hồ sơ cấp độ) | vulns | incidents — theo phạm vi người xem thấy ĐẦY ĐỦ
    if (p === '/api/hts/export' && m === 'GET') {
      const kind = q.get('kind') || 'systems', vs = visibleSystems(u).filter(([, pm]) => pm.full), ids = new Map(vs.map(([s]) => [s.id, s])), dm = s => s ? s.split('-').reverse().join('/') : '', dtm = ms => ms ? new Date(ms).toLocaleString('vi-VN') : '';
      let head, rows, widths, name;
      if (kind === 'vulns') { name = 'Lỗ hổng'; head = ['Hệ thống', 'Mã', 'Lỗ hổng / điểm yếu', 'CVE', 'Mức độ', 'Nguồn', 'Ngày phát hiện', 'Hạn khắc phục', 'Trạng thái', 'Phương án', 'Ngày đóng']; widths = [30, 12, 44, 16, 14, 26, 14, 14, 16, 40, 14];
        rows = db.prepare('SELECT * FROM hts_vulns ORDER BY id DESC').all().filter(v => ids.has(v.system_id)).map(v => [ids.get(v.system_id).name, ids.get(v.system_id).code, v.title, v.cve, v.level, v.source, dm(v.found_day), dm(v.due_day), v.status, v.solution, dm(v.closed_day)]); }
      else if (kind === 'incidents') { name = 'Sự cố'; head = ['Mã', 'Hệ thống', 'Tiêu đề', 'Mức độ', 'Loại', 'Trạng thái', 'Phát sinh', 'Khắc phục xong', 'Thời gian khắc phục (phút)', 'Nguyên nhân', 'Phương án']; widths = [14, 30, 44, 14, 20, 16, 20, 20, 14, 36, 36];
        rows = db.prepare('SELECT * FROM hts_incidents ORDER BY id DESC').all().filter(r => ids.has(r.system_id)).map(r => [r.code, ids.get(r.system_id).name, r.title, r.level, r.kind, r.status, dtm(r.started_at), dtm(r.resolved_at), r.resolved_at && r.started_at ? Math.round((r.resolved_at - r.started_at) / 6e4) : '', r.cause, r.solution]); }
      else { name = 'Hệ thống'; head = ['Mã', 'Hệ thống', 'Loại', 'Trạng thái', 'Chủ quản', 'Đơn vị vận hành', 'Cấp độ được phê duyệt', 'Trạng thái hồ sơ cấp độ', 'Số quyết định', 'Ngày quyết định', 'Kiểm tra gần nhất', 'Hạn kiểm tra tới', 'Lỗ hổng chưa khắc phục']; widths = [14, 36, 22, 16, 28, 28, 14, 20, 20, 14, 14, 14, 14];
        const sm = atttSummary(u).rows; rows = vs.map(([s]) => { const r = sm.find(x => x.system_id === s.id) || {}; return [s.code, s.name, s.kind, s.status, nameOfNode(s.owner_node_id), nameOfNode(s.operator_node_id), r.level_approved || '', r.status || 'Chưa lập', r.decision_no || '', dm(r.decision_day), dm(r.last_audit), dm(r.next_audit), r.open_vulns || 0]; }); }
      const buf = require('./xlsx-write').writeXlsx({ name, head, widths, rows });
      res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="HTTT-${kind}-${todayIso()}.xlsx"`, 'Cache-Control': 'no-store' }); res.end(buf); return true;
    }
    // ----- Sự cố -----
    if (p === '/api/hts/incidents' && m === 'GET') {
      const st = q.get('status') || '', lv = q.get('level') || '', sid = +q.get('system') || 0, vs = new Map(visibleSystems(u).map(([s, pm]) => [s.id, [s, pm]]));
      const items = db.prepare('SELECT * FROM hts_incidents ORDER BY id DESC LIMIT 1000').all().filter(r => { const x = vs.get(r.system_id); return x && (x[1].full || r.reported_by === u.id) && (!st || (st === 'open' ? ['Mới', 'Đang xử lý'].includes(r.status) : r.status === st)) && (!lv || r.level === lv) && (!sid || r.system_id === sid); }).map(r => incView(r, vs.get(r.system_id)[0]));
      return ok(200, { total: items.length, items });
    }
    if (p === '/api/hts/incidents' && m === 'POST') {
      const d = await readBody(req), s = getSys(+d.system_id), pm = s && permOf(u, s, sc); if (!s || !pm.see) return ok(404, { error: 'Không tìm thấy hệ thống' });
      const title = txt(d.title, 200); if (!title) throw fail('Hãy nhập tiêu đề sự cố.');
      const now = Date.now(), at = x => { const n = +x; return Number.isFinite(n) && n > 0 && n < now + 864e5 ? Math.round(n) : null; }, lv = pick(d.level, IN_LEVEL, 'Trung bình');
      const id = Number(db.prepare('INSERT INTO hts_incidents (code, system_id, title, level, kind, started_at, detected_at, impact, status, reported_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(nextCode('hts_incidents', 'SC'), s.id, title, lv, pick(d.kind, IN_KINDS, 'Khác'), at(d.started_at) || now, now, txt(d.impact, 1000), 'Mới', u.id, now, now).lastInsertRowid);
      db.prepare('INSERT INTO hts_incident_log (incident_id, at, user_id, text, status) VALUES (?,?,?,?,?)').run(id, now, u.id, 'Báo sự cố', 'Mới');
      const r = db.prepare('SELECT * FROM hts_incidents WHERE id = ?').get(id);
      tell(s, `${lv === 'Cao' || lv === 'Nghiêm trọng' ? '⚠ ' : ''}Sự cố ${r.code} (${lv}) — ${s.name}: ${title}`, id, u.id);
      return ok(201, incView(r, s));
    }
    const mi = p.match(/^\/api\/hts\/incidents\/(\d+)(?:\/(log|to-task))?$/);
    if (mi) {
      const r = db.prepare('SELECT * FROM hts_incidents WHERE id = ?').get(+mi[1]), s = r && getSys(r.system_id), pm = s && permOf(u, s, sc);
      if (!r || !pm || !pm.see || !(pm.full || r.reported_by === u.id)) return ok(404, { error: 'Không tìm thấy sự cố' });
      const canWork = pm.manage || r.assignee_id === u.id || !!db.prepare('SELECT 1 FROM hts_people WHERE system_id = ? AND user_id = ?').get(s.id, u.id);
      if (m === 'GET' && !mi[2]) return ok(200, { ...incView(r, s), log: db.prepare('SELECT * FROM hts_incident_log WHERE incident_id = ? ORDER BY id').all(r.id).map(x => ({ ...x, user: userName(x.user_id) })), canWork, canManage: pm.manage });
      if (mi[2] === 'log' && m === 'POST') {
        const d = await readBody(req), t = txt(d.text, 1000); if (!t) throw fail('Hãy nhập nội dung.'); if (!(canWork || r.reported_by === u.id)) return ok(403, { error: 'Bạn không được ghi nhật ký sự cố này.' });
        db.prepare('INSERT INTO hts_incident_log (incident_id, at, user_id, text, status) VALUES (?,?,?,?,?)').run(r.id, Date.now(), u.id, t, ''); db.prepare('UPDATE hts_incidents SET updated_at = ? WHERE id = ?').run(Date.now(), r.id); return ok(200, { ok: true });
      }
      if (!canWork) return ok(403, { error: 'Bạn không được xử lý sự cố này (chỉ người phụ trách / được gán).' });
      if (mi[2] === 'to-task' && m === 'POST') {
        const d = await readBody(req), tid = Number.isInteger(+d.task_id) ? +d.task_id : 0, t = tid && db.prepare('SELECT id, created_by, created_at, source, deleted_at FROM tasks WHERE id = ?').get(tid);
        if (!t || t.deleted_at || t.source !== 'web' || t.created_by !== u.id || Date.now() - t.created_at > 15 * 60e3) return ok(400, { error: 'Nhiệm vụ không hợp lệ: chỉ nhận nhiệm vụ web do chính bạn vừa tạo (trong 15 phút).' });
        if (db.prepare('SELECT 1 FROM hts_incidents WHERE task_id = ?').get(tid)) return ok(400, { error: 'Nhiệm vụ này đã gắn với một sự cố khác.' });
        db.prepare('UPDATE hts_incidents SET task_id = ?, updated_at = ? WHERE id = ?').run(tid, Date.now(), r.id); db.prepare('INSERT INTO hts_incident_log (incident_id, at, user_id, text, status) VALUES (?,?,?,?,?)').run(r.id, Date.now(), u.id, `Đã chuyển thành nhiệm vụ #${tid}`, ''); return ok(200, { task_id: tid });
      }
      if (m === 'PATCH') {
        const d = await readBody(req), now = Date.now(), st = pick(d.status, IN_STATUS, r.status), lv = pick(d.level, IN_LEVEL, r.level);
        let asg = r.assignee_id; if ('assignee_id' in d) { const a = +d.assignee_id || null; if (a && !permOf(adb.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(a) || { role: 'x' }, s).see) throw fail('Người được giao không thuộc phạm vi của hệ thống.'); asg = a; }
        const resolved = ['Đã khắc phục', 'Đóng'].includes(st) ? (r.resolved_at || now) : null;
        db.prepare('UPDATE hts_incidents SET title = ?, level = ?, kind = ?, impact = ?, cause = ?, solution = ?, status = ?, assignee_id = ?, resolved_at = ?, updated_at = ? WHERE id = ?')
          .run(txt(d.title, 200) || r.title, lv, pick(d.kind, IN_KINDS, r.kind), 'impact' in d ? txt(d.impact, 1000) : r.impact, 'cause' in d ? txt(d.cause, 1000) : r.cause, 'solution' in d ? txt(d.solution, 1000) : r.solution, st, asg, resolved, now, r.id);
        if (st !== r.status) db.prepare('INSERT INTO hts_incident_log (incident_id, at, user_id, text, status) VALUES (?,?,?,?,?)').run(r.id, now, u.id, `Đổi trạng thái: ${r.status} → ${st}`, st);
        if (asg && asg !== r.assignee_id && asg !== u.id) chat.notify(asg, `Bạn được giao xử lý sự cố ${r.code} — ${s.name}: ${r.title}`, 'hts', r.id);
        return ok(200, incView(db.prepare('SELECT * FROM hts_incidents WHERE id = ?').get(r.id), s));
      }
    }
    // ----- Phân quyền "Phụ trách HTTT" (root, quản trị viên) -----
    if (p === '/api/hts/access' && m === 'GET') {   // trang Phân quyền: người được phân (kèm tên đăng nhập, đơn vị, ai phân, ngày) + quản trị viên mặc định có quyền
      if (!(u.role === 'root' || u.role === 'admin')) return ok(403, { error: 'Chỉ quản trị viên xem được phân quyền Phụ trách HTTT.' });
      const mine = row => !!row && (u.role === 'root' || legal.sees(sc, row.department_id ?? row.org_id));
      const who = row => ({ id: row.id, name: row.full_name || row.username, username: row.username, unit: nameOfNode(row.department_id ?? row.org_id) });
      const grants = db.prepare('SELECT user_id, granted_by, granted_at FROM hts_grants ORDER BY granted_at DESC').all().map(g => ({ g, row: adb.prepare('SELECT id, full_name, username, department_id, org_id FROM users WHERE id = ? AND active = 1').get(g.user_id) })).filter(x => mine(x.row))
        .map(x => ({ ...who(x.row), user_id: x.g.user_id, granted_at: x.g.granted_at, by: userName(x.g.granted_by) }));
      const admins = adb.prepare("SELECT id, full_name, username, department_id, org_id FROM users WHERE active = 1 AND role = 'admin' ORDER BY full_name, username LIMIT 200").all().filter(mine).slice(0, 60).map(who);
      return ok(200, { grants, admins });
    }
    if (p === '/api/hts/grants') {
      if (!(u.role === 'root' || u.role === 'admin')) return ok(403, { error: 'Chỉ quản trị viên được phân quyền Phụ trách HTTT.' });
      const inMine = uid => { const row = adb.prepare('SELECT department_id, org_id FROM users WHERE id = ? AND active = 1').get(uid); return !!row && (u.role === 'root' || legal.sees(sc, row.department_id ?? row.org_id)); };
      if (m === 'GET') return ok(200, db.prepare('SELECT user_id, granted_at FROM hts_grants').all().filter(g => inMine(g.user_id)).map(g => ({ ...g, name: userName(g.user_id) })));
      if (m === 'PUT') {
        const d = await readBody(req), uid = +d.user_id; if (!uid || !inMine(uid)) return ok(400, { error: 'Người này không thuộc phạm vi của bạn.' });
        if (d.on === false) db.prepare('DELETE FROM hts_grants WHERE user_id = ?').run(uid); else db.prepare('INSERT OR REPLACE INTO hts_grants (user_id, granted_by, granted_at) VALUES (?,?,?)').run(uid, u.id, Date.now());
        auth.audit(u, 'hts_grant', `${userName(uid)}: ${d.on === false ? 'thu hồi' : 'phân'} Phụ trách HTTT`, req); return ok(200, { ok: true });
      }
    }
    return ok(404, { error: 'Không có API này' });
  } catch (e) { if (e.expose) return ok(e.code || 400, { error: e.message }); throw e; }
}
/** Trang qlhttt.html mở được không: tổ chức bật chức năng + có phạm vi nhìn (hoặc root) */
const pageOk = u => !!u && !u.finOnly && enabledFor(u) && (u.role === 'root' || legal.scope(u).see.size > 0);

/** Tìm kiếm toàn cục: hệ thống + sự cố người này thấy, khớp match(text) */
const searchOf = (u, match) => {
  if (!enabledFor(u)) return [];
  const out = [], vs = visibleSystems(u);
  for (const [s] of vs) if (match(`${s.name} ${s.short_name} ${s.code} ${s.purpose}`)) out.push({ group: 'hts', title: s.name, sub: `${s.code} · ${s.status} · ${nameOfNode(s.owner_node_id)}`, link: `qlhttt.html#system/${s.id}` });
  return out.slice(0, 20);
};

module.exports = { handle, pageOk, searchOf, enabledFor, permOf, STATUS, calendarEvents };
