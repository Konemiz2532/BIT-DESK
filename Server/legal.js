// server/legal.js — CƠ QUAN PHÁP NHÂN + GIAO QUẢN LÝ HTTT TOÀN NHÁNH (Lần 287, QLHTTT đợt 0; thiết kế: project note/DESIGN-qlhttt.md mục 2).
// - departments.legal = 1: nút là cơ quan có pháp nhân (CHỈ root bật / tắt). Chuyển dữ liệu lần đầu: mọi nút cấp 2 = pháp nhân; nút cấp 2 thêm mới tự là pháp nhân.
// - hts_branch_grants (node_id, scope_id): root giao cho ĐƠN VỊ node_id quyền xem + quản lý mọi HTTT thuộc nút scope_id (cấp 1) và toàn bộ cây con.
//   Mọi tài khoản thuộc đơn vị đó (và nút con của nó) dùng được quyền này.
// - Phạm vi nhìn QLHTTT (scope): cây con của cơ quan pháp nhân của người dùng ∪ các nhánh được giao. Root: tất cả. Chỉ QLHTTT dùng; chức năng cũ không đổi.
const auth = require('./auth'), { adb } = auth;

try { adb.exec('ALTER TABLE departments ADD COLUMN legal INTEGER NOT NULL DEFAULT 0'); } catch { /* đã có cột */ }
adb.exec(`CREATE TABLE IF NOT EXISTS hts_branch_grants (node_id INTEGER NOT NULL, scope_id INTEGER NOT NULL, granted_by INTEGER, granted_at INTEGER NOT NULL, PRIMARY KEY (node_id, scope_id));
  CREATE TRIGGER IF NOT EXISTS dep_legal_l2 AFTER INSERT ON departments WHEN NEW.level = 2 BEGIN UPDATE departments SET legal = 1 WHERE id = NEW.id; END;`);
if (!adb.prepare("SELECT 1 FROM kv WHERE key = 'legal_v1'").get()) {
  adb.prepare('UPDATE departments SET legal = 1 WHERE level = 2').run();
  adb.prepare("INSERT INTO kv(key, value) VALUES ('legal_v1', '1')").run();
}

const nodes = () => adb.prepare('SELECT id, name, parent_id, level, legal FROM departments').all();
/** Đường từ gốc tới nút id (gồm cả nút id) */
function pathOf(id, by) { by = by || new Map(nodes().map(n => [n.id, n])); const out = []; for (let n = by.get(+id), g = 0; n && g < 12; n = by.get(n.parent_id), g++) out.unshift(n); return out; }
/** id nút + mọi nút con cháu */
function subtree(id, all) {
  all = all || nodes(); const out = [+id];
  for (let i = 0; i < out.length; i++) for (const k of all) if (k.parent_id === out[i]) out.push(k.id);
  return out;
}
/** Cơ quan pháp nhân gần nhất của nút (kể cả chính nó); null nếu cả đường lên không có nút pháp nhân */
const legalOf = id => pathOf(id).reverse().find(n => n.legal) || null;
/** Nút "nhà" của người dùng (phòng / tổ chức / nút cấp 1 của lãnh đạo cấp 1) */
const homeOf = u => auth.homeNode ? auth.homeNode(u) : auth.nodeOf(u);
/** Nhánh được giao quản lý HTTT cho người dùng: các scope_id giao cho nút của họ hoặc nút tổ tiên của nút đó */
function branchesOf(u) {
  const h = homeOf(u); if (!h) return [];
  const up = pathOf(h.id).map(n => n.id); if (!up.length) return [];
  return adb.prepare(`SELECT DISTINCT scope_id FROM hts_branch_grants WHERE node_id IN (${up.map(() => '?').join(',')})`).all(...up).map(r => r.scope_id);
}
/** Phạm vi QLHTTT: { all } cho root; còn lại { legal: nút pháp nhân | null, see: Set(nút), branch: Set(nút thuộc nhánh được giao — quản lý được) } */
function scope(u) {
  if (!u) return { all: false, legal: null, see: new Set(), branch: new Set() };
  if (u.role === 'root') return { all: true, legal: null, see: null, branch: null };
  const all = nodes(), h = homeOf(u), L = h ? legalOf(h.id) : null, see = new Set(L ? subtree(L.id, all) : []), branch = new Set();
  for (const s of branchesOf(u)) subtree(s, all).forEach(i => { branch.add(i); see.add(i); });
  return { all: false, legal: L, see, branch };
}
const sees = (sc, nodeId) => sc.all || (nodeId != null && sc.see.has(+nodeId));
/** Nút được chọn làm CHỦ QUẢN khi tạo / sửa hệ thống: mọi nút pháp nhân trên đường đi lên + LUÔN có nút cấp 1 (không bắt buộc gần nhất);
 *  người được giao nhánh: thêm mọi nút pháp nhân trong nhánh; root: mọi nút pháp nhân + mọi nút cấp 1. Trả [{ id, name, level }] */
function ownerChoices(u) {
  const all = nodes(), by = new Map(all.map(n => [n.id, n])), pick = new Map(), add = n => n && pick.set(n.id, { id: n.id, name: n.name, level: n.level });
  if (u && u.role === 'root') all.filter(n => n.legal || n.level === 1).forEach(add);
  else {
    const h = homeOf(u); if (h) pathOf(h.id, by).filter(n => n.legal || n.level === 1).forEach(add);
    for (const s of branchesOf(u)) subtree(s, all).map(i => by.get(i)).filter(n => n && (n.legal || n.level === 1)).forEach(add);
  }
  return [...pick.values()].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name, 'vi'));
}

/** API (chỉ root): GET /api/admin/legal · PUT /api/admin/legal/:id { legal, scopes: [id nút cấp 1] } */
async function handle(req, res, p, u, { send, readBody }) {
  if (p !== '/api/admin/legal' && !p.startsWith('/api/admin/legal/')) return false;
  const ok = (c, o) => (send(res, c, o), true);
  if (!auth.isRoot(u)) return ok(403, { error: 'Chỉ quản trị hệ thống được đặt cơ quan pháp nhân và giao quản lý HTTT.' });
  if (p === '/api/admin/legal' && req.method === 'GET') {
    return ok(200, { nodes: adb.prepare('SELECT id, legal FROM departments').all().map(r => ({ id: r.id, legal: !!r.legal })),
      grants: adb.prepare('SELECT node_id, scope_id FROM hts_branch_grants').all(), level1: adb.prepare('SELECT id, name FROM departments WHERE level = 1 ORDER BY sort_order, id').all() });
  }
  const m = /^\/api\/admin\/legal\/(\d+)$/.exec(p);
  if (m && req.method === 'PUT') {
    const id = +m[1], n = adb.prepare('SELECT id, name, level FROM departments WHERE id = ?').get(id); if (!n) return ok(404, { error: 'Không có nút này' });
    const d = await readBody(req) || {}, l1 = new Set(adb.prepare('SELECT id FROM departments WHERE level = 1').all().map(r => r.id));
    const scopes = [...new Set((Array.isArray(d.scopes) ? d.scopes : []).map(Number))];
    if (scopes.some(s => !l1.has(s))) return ok(400, { error: 'Chỉ giao được nhánh của nút cấp 1.' });
    const now = Date.now();
    adb.exec('BEGIN');
    try {
      if (typeof d.legal === 'boolean') adb.prepare('UPDATE departments SET legal = ? WHERE id = ?').run(d.legal ? 1 : 0, id);
      if (Array.isArray(d.scopes)) {
        adb.prepare('DELETE FROM hts_branch_grants WHERE node_id = ?').run(id);
        for (const s of scopes) adb.prepare('INSERT INTO hts_branch_grants (node_id, scope_id, granted_by, granted_at) VALUES (?, ?, ?, ?)').run(id, s, u.id, now);
      }
      adb.exec('COMMIT');
    } catch (e) { adb.exec('ROLLBACK'); throw e; }
    const names = scopes.map(s => (adb.prepare('SELECT name FROM departments WHERE id = ?').get(s) || {}).name).filter(Boolean);
    auth.audit(u, 'legal_set', `${n.name}: ${typeof d.legal === 'boolean' ? (d.legal ? 'pháp nhân' : 'không pháp nhân') : ''}${Array.isArray(d.scopes) ? ` · quản lý HTTT toàn nhánh: ${names.join(', ') || 'không'}` : ''}`, req);
    return ok(200, { id, legal: !!(adb.prepare('SELECT legal FROM departments WHERE id = ?').get(id) || {}).legal, scopes });
  }
  return ok(404, { error: 'Không có API này' });
}

module.exports = { handle, legalOf, scope, sees, ownerChoices, branchesOf, subtree };
