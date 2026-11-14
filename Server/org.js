// server/org.js — cô lập dữ liệu theo TỔ CHỨC (Lần 139, giai đoạn 2A). Tổ chức = nút cấp 2 của cây tổ chức (bảng departments, level 2).
// Mỗi dòng dữ liệu của một tổ chức mang org_id = id nút tổ chức. Người dùng thường chỉ thấy / sửa dữ liệu của tổ chức mình (users.org_id); root thấy mọi tổ chức
// (giai đoạn 2B: root chọn "đang xem tổ chức nào"). Dùng ở MỌI truy vấn liệt kê / đọc / sửa / xóa theo id — thêm chức năng mới phải lọc bằng các hàm dưới đây.
//   of(u)      → id tổ chức của người dùng (null = mọi tổ chức: root)
//   only(u)    → đoạn SQL " AND org_id = N" ('' với root): nối vào WHERE; col = tên cột / alias.cột
//   ok(u, row) → dòng (có row.org_id) có thuộc phạm vi tổ chức của u không
//   mine(u)    → org_id gán cho dữ liệu MỚI tạo (root: tổ chức mặc định)
const auth = require('./auth'), { db } = require('./db'), adb = auth.adb;

/** Bảng của data.db có cột org_id */
// Lần 195: cts chỉ còn khi CHƯA chuyển sang QLTS (sau đó là cts_legacy, không dùng); assets có khi đã bật QLTS → lọc theo bảng đang tồn tại
const ALL_TABLES = ['tasks', 'fields', 'units', 'cts', 'assets', 'packages', 'proposals', 'proposal_types', 'meeting_rooms', 'meetings'];
const tables = () => ALL_TABLES.filter(t => require('./db').hasTable(t));
const DATA_TABLES = tables();
const defaultOrgId = () => (auth.defaultOrg() || {}).id ?? null;
const of = u => !u ? null : u.role === 'root' ? (u.activeOrg ?? null) : auth.isProvLead(u) ? (u.activeOrg ?? u.orgId ?? u.org_id ?? defaultOrgId()) : (u.orgId ?? u.org_id ?? defaultOrgId());   // prov_lead: tổ chức đang xem trong nhánh của mình   // root: theo tổ chức đang xem (null = mọi tổ chức)
const only = (u, col = 'org_id') => { const o = of(u); return o == null ? '' : ` AND ${col} = ${+o}`; };
const ok = (u, row) => {
  const o = of(u); if (o == null) return true;
  if (!row) return false;
  if (!('org_id' in row)) throw new Error('org.ok: dòng không có cột org_id (câu SELECT thiếu org_id)');   // lỗi lập trình: báo to thay vì lặng lẽ coi là tổ chức mặc định
  return (row.org_id ?? defaultOrgId()) === o;
};
const mine = u => of(u) ?? defaultOrgId();

const hasCol = (d, t, c) => d.prepare(`PRAGMA table_info(${t})`).all().some(x => x.name === c);
/** Thêm cột org_id cho bảng dữ liệu (một lần) + điền dòng chưa có tổ chức = tổ chức mặc định. Gọi khi khởi động, SAU khi mọi module đã tạo bảng */
function migrate() {
  for (const t of tables()) {
    if (!hasCol(db, t, 'org_id')) db.exec(`ALTER TABLE ${t} ADD COLUMN org_id INTEGER`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_${t}_org ON ${t}(org_id)`);
  }
  mergeProposalTypes();
  repair();
  // Lần 140: mã / tên riêng theo TỔ CHỨC (bỏ UNIQUE toàn cục viết trong cột; chỉ mục duy nhất theo (tổ chức, mã / tên))
  auth.dropUnique(db, 'fields', 'CREATE UNIQUE INDEX IF NOT EXISTS ux_fields_org_code ON fields(COALESCE(org_id, 0), code)');
  auth.dropUnique(db, 'units', 'CREATE UNIQUE INDEX IF NOT EXISTS ux_units_org_name ON units(COALESCE(org_id, 0), name)');
  auth.dropUnique(db, 'proposal_types', 'CREATE UNIQUE INDEX IF NOT EXISTS ux_ptypes_org_name ON proposal_types(COALESCE(org_id, 0), name)');
  auth.dropUnique(db, 'meeting_rooms', 'CREATE UNIQUE INDEX IF NOT EXISTS ux_rooms_org_name ON meeting_rooms(COALESCE(org_id, 0), name)');
}
/** Dòng chưa có tổ chức (dữ liệu cũ, hoặc hạt giống nạp lúc khởi động) → tổ chức mặc định. Chạy lúc khởi động, không chạy theo yêu cầu */
function repair() {
  auth.repairOrgIds();   // phía accounts.db (phòng, tài khoản, lĩnh vực, chức vụ)
  const so = defaultOrgId(); if (so == null) return;
  // Lần 195: đơn vị CTS chưa có tổ chức mà tổ chức mặc định đã có đơn vị CÙNG TÊN → bỏ bản thừa (danh mục nối theo tên, không mất gì). Trước đây UPDATE bên dưới vấp chỉ mục
  // duy nhất (org, tên) và làm máy chủ DỪNG lúc khởi động (gặp thật 11/11/2026: chứng thư thêm mới thiếu tổ chức → sửa → ensureUnit tạo đơn vị trùng tên không có tổ chức)
  if (tables().includes('units')) db.prepare('DELETE FROM units WHERE org_id IS NULL AND EXISTS (SELECT 1 FROM units x WHERE x.org_id = ? AND lower(trim(x.name)) = lower(trim(units.name)))').run(so);
  for (const t of tables()) if (t !== 'proposal_types') {   // loại phiếu: org_id NULL = danh mục chung
    try { db.prepare(`UPDATE ${t} SET org_id = ? WHERE org_id IS NULL`).run(so); }
    catch (e) { console.log(new Date().toLocaleString('vi-VN'), `org.repair: chưa gán được tổ chức mặc định cho bảng ${t} (${e.message}) — máy chủ vẫn chạy, cần xử lý tay`); }
  }
}
/** Lần 144: loại phiếu là DANH MỤC CHUNG (org_id NULL, root quản tên / mẫu / thứ tự); phần riêng từng tổ chức (lĩnh vực = người nhận phiếu, bật / tắt) ở proposal_type_orgs.
 *  Gộp các bản nhân theo tổ chức (cùng tên) về một bản; phiếu cũ trỏ về bản gộp. Chạy lại vẫn đúng. */
function mergeProposalTypes() {
  db.exec(`CREATE TABLE IF NOT EXISTS proposal_type_orgs (type_id INTEGER NOT NULL, org_id INTEGER NOT NULL, duty_id INTEGER, active INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (type_id, org_id))`);
  const rows = db.prepare('SELECT * FROM proposal_types WHERE org_id IS NOT NULL ORDER BY sort_order, id').all(); if (!rows.length) return;
  const canon = new Map();   // tên (không phân biệt hoa thường) → id bản gộp
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const k = r.name.toLowerCase(); let c = canon.get(k);
      if (!c) { const ex = db.prepare('SELECT id FROM proposal_types WHERE org_id IS NULL AND lower(name) = ?').get(k); c = ex ? ex.id : r.id; canon.set(k, c); }
      db.prepare('INSERT OR REPLACE INTO proposal_type_orgs (type_id, org_id, duty_id, active) VALUES (?, ?, ?, ?)').run(c, r.org_id, r.duty_id, r.active);
      if (r.id !== c) { db.prepare('UPDATE proposals SET type_id = ? WHERE type_id = ?').run(c, r.id); db.prepare('DELETE FROM proposal_types WHERE id = ?').run(r.id); }
    }
    for (const c of new Set(canon.values())) db.prepare('UPDATE proposal_types SET org_id = NULL, active = 1 WHERE id = ?').run(c);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

/** Các tổ chức (nút cấp 2) theo thứ tự: [{ id, name, short_name }] */
const list = () => adb.prepare('SELECT id, name, short_name FROM departments WHERE level = 2 ORDER BY sort_order, id').all();
/** Tổ chức mới: nhân bộ mẫu từ tổ chức nguồn — các loại phiếu đề nghị (chưa gắn lĩnh vực: quản trị tổ chức mới gắn sau). Chưa có phòng, tài khoản, lĩnh vực, danh mục */
function cloneTemplate(newOrg, fromOrg) {
  const now = Date.now();
  // Lần 142–144: chức vụ và loại phiếu là danh mục CHUNG (org_id NULL) — không nhân bản; tổ chức mới tự gắn người nhận phiếu cho từng loại
}
/** Tổ chức chưa có dữ liệu nào (phòng, tài khoản, lĩnh vực, nhiệm vụ…; bộ mẫu chức vụ / loại phiếu không tính) → xóa được. Trả lý do nếu chưa rỗng, '' nếu rỗng */
function notEmpty(id) {
  const n = (d, sql) => d.prepare(sql).get(id).c;
  if (n(adb, 'SELECT COUNT(*) AS c FROM departments WHERE org_id = ? AND level >= 3')) return 'còn phòng / đơn vị';
  if (n(adb, 'SELECT COUNT(*) AS c FROM users WHERE org_id = ?')) return 'còn tài khoản';
  if (n(adb, 'SELECT COUNT(*) AS c FROM duties WHERE org_id = ?')) return 'còn lĩnh vực';
  for (const t of tables().filter(t => t !== 'proposal_types')) if (n(db, `SELECT COUNT(*) AS c FROM ${t} WHERE org_id = ?`)) return 'còn dữ liệu (' + t + ')';
  return '';
}
function dropTemplate(id) { adb.prepare('DELETE FROM positions WHERE org_id = ?').run(id); db.prepare('DELETE FROM proposal_type_orgs WHERE org_id = ?').run(id); require('./features').forget(id); }

module.exports = { DATA_TABLES, of, only, ok, mine, migrate, repair, defaultOrgId, list, cloneTemplate, notEmpty, dropTemplate };
