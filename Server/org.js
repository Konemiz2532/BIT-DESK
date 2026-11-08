// server/org.js — cô lập dữ liệu theo SỞ (Lần 139, giai đoạn 2A). Sở = nút cấp 2 của cây tổ chức (bảng departments, level 2).
// Mỗi dòng dữ liệu của một sở mang org_id = id nút sở. Người dùng thường chỉ thấy / sửa dữ liệu của sở mình (users.org_id); root thấy mọi sở
// (giai đoạn 2B: root chọn "đang xem sở nào"). Dùng ở MỌI truy vấn liệt kê / đọc / sửa / xóa theo id — thêm chức năng mới phải lọc bằng các hàm dưới đây.
//   of(u)      → id sở của người dùng (null = mọi sở: root)
//   only(u)    → đoạn SQL " AND org_id = N" ('' với root): nối vào WHERE; col = tên cột / alias.cột
//   ok(u, row) → dòng (có row.org_id) có thuộc phạm vi sở của u không
//   mine(u)    → org_id gán cho dữ liệu MỚI tạo (root: sở mặc định)
const auth = require('./auth'), { db } = require('./db'), adb = auth.adb;

/** Bảng của data.db có cột org_id */
const DATA_TABLES = ['tasks', 'fields', 'units', 'cts', 'packages', 'proposals', 'proposal_types', 'meeting_rooms', 'meetings'];
const defaultOrgId = () => (auth.defaultOrg() || {}).id ?? null;
const of = u => !u ? null : u.role === 'root' ? (u.activeOrg ?? null) : (u.orgId ?? u.org_id ?? defaultOrgId());   // root: theo sở đang xem (null = mọi sở)
const only = (u, col = 'org_id') => { const o = of(u); return o == null ? '' : ` AND ${col} = ${+o}`; };
const ok = (u, row) => {
  const o = of(u); if (o == null) return true;
  if (!row) return false;
  if (!('org_id' in row)) throw new Error('org.ok: dòng không có cột org_id (câu SELECT thiếu org_id)');   // lỗi lập trình: báo to thay vì lặng lẽ coi là sở mặc định
  return (row.org_id ?? defaultOrgId()) === o;
};
const mine = u => of(u) ?? defaultOrgId();

const hasCol = (d, t, c) => d.prepare(`PRAGMA table_info(${t})`).all().some(x => x.name === c);
/** Thêm cột org_id cho bảng dữ liệu (một lần) + điền dòng chưa có sở = sở mặc định. Gọi khi khởi động, SAU khi mọi module đã tạo bảng */
function migrate() {
  for (const t of DATA_TABLES) {
    if (!hasCol(db, t, 'org_id')) db.exec(`ALTER TABLE ${t} ADD COLUMN org_id INTEGER`);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_${t}_org ON ${t}(org_id)`);
  }
  repair();
  // Lần 140: mã / tên riêng theo SỞ (bỏ UNIQUE toàn cục viết trong cột; chỉ mục duy nhất theo (sở, mã / tên))
  auth.dropUnique(db, 'fields', 'CREATE UNIQUE INDEX IF NOT EXISTS ux_fields_org_code ON fields(COALESCE(org_id, 0), code)');
  auth.dropUnique(db, 'units', 'CREATE UNIQUE INDEX IF NOT EXISTS ux_units_org_name ON units(COALESCE(org_id, 0), name)');
  auth.dropUnique(db, 'proposal_types', 'CREATE UNIQUE INDEX IF NOT EXISTS ux_ptypes_org_name ON proposal_types(COALESCE(org_id, 0), name)');
  auth.dropUnique(db, 'meeting_rooms', 'CREATE UNIQUE INDEX IF NOT EXISTS ux_rooms_org_name ON meeting_rooms(COALESCE(org_id, 0), name)');
}
/** Dòng chưa có sở (dữ liệu cũ, hoặc hạt giống nạp lúc khởi động) → sở mặc định. Chạy lúc khởi động, không chạy theo yêu cầu */
function repair() {
  auth.repairOrgIds();   // phía accounts.db (phòng, tài khoản, lĩnh vực, chức vụ)
  const so = defaultOrgId(); if (so == null) return;
  for (const t of DATA_TABLES) db.prepare(`UPDATE ${t} SET org_id = ? WHERE org_id IS NULL`).run(so);
}

/** Các sở (nút cấp 2) theo thứ tự: [{ id, name, short_name }] */
const list = () => adb.prepare('SELECT id, name, short_name FROM departments WHERE level = 2 ORDER BY sort_order, id').all();
/** Sở mới: nhân bộ mẫu từ sở nguồn — chức vụ dùng chung / cấp Sở (không gắn phòng) và các loại phiếu đề nghị (chưa gắn lĩnh vực: quản trị sở mới gắn sau). Chưa có phòng, tài khoản, lĩnh vực, danh mục */
function cloneTemplate(newOrg, fromOrg) {
  const now = Date.now();
  for (const p of adb.prepare('SELECT * FROM positions WHERE org_id IS ? AND name <> ? COLLATE NOCASE AND NOT EXISTS (SELECT 1 FROM position_departments d WHERE d.position_id = positions.id) ORDER BY sort_order, id').all(fromOrg, auth.SYS_POSITION))
    adb.prepare('INSERT INTO positions (name, at_so, sort_order, created_at, org_id) VALUES (?, ?, ?, ?, ?)').run(p.name, p.at_so, p.sort_order, now, newOrg);
  for (const t of db.prepare('SELECT * FROM proposal_types WHERE org_id IS ? ORDER BY sort_order, id').all(fromOrg))
    db.prepare('INSERT INTO proposal_types (name, form, duty_id, sort_order, active, org_id) VALUES (?, ?, NULL, ?, ?, ?)').run(t.name, t.form, t.sort_order, t.active, newOrg);
}
/** Sở chưa có dữ liệu nào (phòng, tài khoản, lĩnh vực, nhiệm vụ…; bộ mẫu chức vụ / loại phiếu không tính) → xóa được. Trả lý do nếu chưa rỗng, '' nếu rỗng */
function notEmpty(id) {
  const n = (d, sql) => d.prepare(sql).get(id).c;
  if (n(adb, 'SELECT COUNT(*) AS c FROM departments WHERE org_id = ? AND level >= 3')) return 'còn phòng / đơn vị';
  if (n(adb, 'SELECT COUNT(*) AS c FROM users WHERE org_id = ?')) return 'còn tài khoản';
  if (n(adb, 'SELECT COUNT(*) AS c FROM duties WHERE org_id = ?')) return 'còn lĩnh vực';
  for (const t of ['tasks', 'fields', 'units', 'cts', 'packages', 'proposals', 'meeting_rooms', 'meetings']) if (n(db, `SELECT COUNT(*) AS c FROM ${t} WHERE org_id = ?`)) return 'còn dữ liệu (' + t + ')';
  return '';
}
function dropTemplate(id) { adb.prepare('DELETE FROM positions WHERE org_id = ?').run(id); db.prepare('DELETE FROM proposal_types WHERE org_id = ?').run(id); }

module.exports = { DATA_TABLES, of, only, ok, mine, migrate, repair, defaultOrgId, list, cloneTemplate, notEmpty, dropTemplate };
