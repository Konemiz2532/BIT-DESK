// server/features.js — bật / tắt CHỨC NĂNG theo tổ chức (Lần 155, giai đoạn 4B). Không phải tổ chức nào cũng cần mọi chức năng (vd Chứng thư số).
// Chỉ root bật / tắt (Quản trị → "Chức năng theo tổ chức"). Nhiệm vụ (bản chất hệ thống), Tin nhắn, Tài khoản, Cài đặt, Tổng quan: luôn có, không nằm trong danh sách này (root cũng không tắt được).
// Mặc định khi chưa có dòng riêng: tổ chức mặc định = bật hết; tổ chức khác = chỉ bật các chức năng def:true (Nhiệm vụ, Phiếu đề nghị, Lịch họp).
// root không bị chặn (xem mọi tổ chức). Máy chủ chặn API (403) — menu chỉ là ẩn cho gọn.
const { db } = require('./db');

db.exec('CREATE TABLE IF NOT EXISTS org_features (org_id INTEGER NOT NULL, feature TEXT NOT NULL, enabled INTEGER NOT NULL, PRIMARY KEY (org_id, feature))');

const FEATURES = [
  { key: 'proposals', label: 'Phiếu đề nghị', def: true, pages: ['proposals.html'], api: ['/api/proposals'] },
  { key: 'meetings', label: 'Lịch họp (đặt họp, phòng họp trên Lịch công tác)', def: true, pages: [], api: ['/api/meetings'] },
  { key: 'todo', label: 'Nhắc việc cá nhân', def: true, pages: ['reminders.html'], api: ['/api/todos'] },
  { key: 'qlhttt', label: 'Quản lý hệ thống thông tin (HTTT, sự cố)', def: false, pages: ['qlhttt.html'], api: ['/api/hts'] },
  // Lần 354: QLNS (chức năng lớn thứ 5) — 3 phần bật riêng: hồ sơ + đơn từ (hr), chấm công (hr_att), tiền lương (hr_pay). Mặc định tắt
  { key: 'hr', label: 'Quản lý nhân sự: hồ sơ, hợp đồng, ngày lễ (đơn nghỉ phép, quỹ phép; QLCV có thêm trang Đơn từ)', def: false, strict: true, pages: ['nhansu.html', 'leaves.html'], api: ['/api/hr'] },
  { key: 'hr_att', label: 'Quản lý nhân sự: chấm công, ca làm, bảng công tháng', def: false, strict: true, pages: [], api: [] },
  { key: 'hr_pay', label: 'Quản lý nhân sự: tiền lương, kỳ lương, phiếu lương', def: false, strict: true, pages: [], api: [] },
  { key: 'propsign', label: 'Ký số phiếu đề nghị (người trình + trưởng phòng, token VGCA)', def: false, pages: [], api: [] },
  { key: 'pkg', label: 'Gói thầu (đấu thầu)', def: false, pages: ['packages.html'], api: ['/api/packages'] },
  // Lần 195: bật QLTS (cfg.QLTS) → "Chứng thư số" thay bằng "Quản lý tài sản" (migrate-qlts.js chép bật / tắt của từng tổ chức từ cts sang qlts)
  require('./config-server').QLTS
    ? { key: 'qlts', label: 'Quản lý tài sản (chữ ký số, thiết bị, tài sản khác)', def: false, pages: ['taisan.html'], api: ['/api/assets'] }
    : { key: 'cts', label: 'Chứng thư số (thống kê, chứng thư, biên bản, đơn vị)', def: false, pages: ['ca.html', 'certs.html', 'minutes.html', 'units.html'], api: ['/api/cts', '/api/import/cts', '/api/minutes'] }
];
const byKey = Object.fromEntries(FEATURES.map(f => [f.key, f]));

/** Chức năng `key` có bật cho tổ chức `orgId` không (defId = id tổ chức mặc định) */
function on(orgId, key, defId) {
  const f = byKey[key]; if (!f) return true;
  const r = orgId == null ? null : db.prepare('SELECT enabled FROM org_features WHERE org_id = ? AND feature = ?').get(orgId, key);
  if (r) return !!r.enabled;
  if (f.strict) return orgId == null ? true : f.def;   // Lần 354: chức năng mới (QLNS) KHÔNG tự bật cho tổ chức mặc định — root bật từng tổ chức
  return orgId == null || orgId === defId ? true : f.def;
}
/** { key: true/false } cho một tổ chức */
function map(orgId, defId) { return Object.fromEntries(FEATURES.map(f => [f.key, on(orgId, f.key, defId)])); }
/** Đặt bật / tắt (root) */
function set(orgId, key, enabled) {
  if (!byKey[key]) { const e = new Error('Chức năng không hợp lệ'); e.expose = true; e.code = 400; throw e; }
  db.prepare('INSERT OR REPLACE INTO org_features (org_id, feature, enabled) VALUES (?, ?, ?)').run(orgId, key, enabled ? 1 : 0);
}
/** Đường dẫn API → khóa chức năng (null = không thuộc chức năng nào) */
function keyOfApi(p) {
  for (const f of FEATURES) for (const a of f.api) if (p === a || p.startsWith(a + '/')) return f.key;
  return null;
}
const forget = orgId => db.prepare('DELETE FROM org_features WHERE org_id = ?').run(orgId);

module.exports = { FEATURES, on, map, set, keyOfApi, forget };
