// server/tier.js — hạng phiên của quản trị viên (xác thực 2 lớp, Lần 71). sessions.tier do server đặt lúc đăng nhập (auth.js), không nằm trong cookie:
//   'token' = mật khẩu + token VGCA → toàn quyền; 'otp' = mật khẩu + mã Google Authenticator → HẠN CHẾ theo danh sách cho phép dưới đây.
// Phiên 'otp' chỉ gọi được các API trong ALLOW; còn lại (kể cả chức năng thêm sau này) → 403 NEED_TOKEN. Ẩn nút trên web chỉ để đỡ bấm nhầm.
// Người không phải admin không bị ảnh hưởng (quyền theo vai trò như cũ).

/** Phiên quản trị viên hạng hạn chế (không phải token) */
const restricted = u => !!u && u.role === 'root' && u.tier !== 'token'; // CHỈ root. Quản trị viên phòng / đơn vị chỉ có mã OTP (không token / passkey) → phiên OTP là phiên đầy đủ của họ (quyền đã giới hạn theo vai trò + phạm vi, admin.js)
const NEED_TOKEN = { code: 'NEED_TOKEN', error: 'Việc này cần đăng nhập bằng token trên máy tính (phiên đăng nhập bằng mã OTP chỉ có quyền hạn chế).' };
const RECENT_MS = 10 * 60e3; // đính kèm file: chỉ cho nhiệm vụ / phiếu chính mình vừa tạo (form thêm mới tải file lên ngay sau khi tạo)

// [phương thức, đường dẫn, (tùy chọn) kiểm tra thêm (u, khớp, ctx) → true/false]. '*' = mọi phương thức
const ALLOW = [
  // Tổng quan, Nhiệm vụ, Nhiệm vụ tới hạn: xem; Nhiệm vụ: thêm (không sửa, xóa, khôi phục)
  ['GET', /^\/api\/tasks(\/[\w-]+)?$/],
  ['POST', /^\/api\/tasks$/],
  ['POST', /^\/api\/tasks\/(\d+)\/files$/, (u, m, c) => c.recent('task', +m[1], u)],
  ['POST', /^\/api\/sync\/tasks$/],
  ['GET', /^\/api\/(duties|positions)$/],
  // Phiếu đề nghị: xem, tạo
  ['GET', /^\/api\/(proposals|proposal-types)(\/[\w-]+)?$/],
  ['POST', /^\/api\/proposals$/],
  ['POST', /^\/api\/proposals\/(\d+)\/files$/, (u, m, c) => c.recent('proposal', +m[1], u)],
  // Tin nhắn, thông báo: đầy đủ; thông báo đẩy trên thiết bị (Lần 83)
  ['*', /^\/api\/chat\//],
  ['*', /^\/api\/push\//],
  // Phản ánh (Lần 321): gửi; root xem / xử lý
  ['POST', /^\/api\/feedback(\/\d+\/(files|send|accept|decline|resolve))?$/], ['GET', /^\/api\/feedback$/],
  // Cây tổ chức (Lần 136): chỉ xem phần mình được nhìn thấy
  ['GET', /^\/api\/org\/(tree|list)$/], ['POST', /^\/api\/org\/active$/],
  // Quản lý chi tiêu cá nhân (Lần 92): dữ liệu riêng của chính người đăng nhập + root duyệt quyền
  ['*', /^\/api\/fin\//],
  // File đính kèm: chỉ tải về (không xóa)
  ['GET', /^\/api\/files\/\d+$/],
  // Chứng thư số, danh mục đơn vị CTS, biên bản: xem, thêm, sửa (không xóa, không import, không xuất biên bản; mật khẩu thiết bị ẩn — server.js keyed)
  ['GET', /^\/api\/(cts|units|minutes)(\/[\w-]+)?$/],
  ['POST', /^\/api\/(cts|units)$/],
  ['PATCH', /^\/api\/(cts|units)\/\d+$/],
  // QLTS (Lần 195): xem; thêm / sửa tài sản, chứng thư, đơn vị; cấp phát / thu hồi (sự kiện). KHÔNG: xóa, import, xuất biên bản, phân nhóm (mật khẩu CKS: assets.js secretOk)
  ['GET', /^\/api\/assets(\/[\w-]+)*$/],
  ['GET', /^\/api\/calendar(\/feed)?$/],
  ['GET', /^\/api\/reports\/(summary|export)$/],
  ['GET', /^\/api\/search$/],
  ['GET', /^\/api\/(tasks\/\d+\/checklist|task-templates)$/],   // Lần 204: lịch hợp nhất (đọc)
  ['POST', /^\/api\/assets(\/cks|\/units)?$/],
  ['PATCH', /^\/api\/assets\/(cks\/|units\/)?\d+$/],
  ['POST', /^\/api\/assets\/\d+\/events$/],
  ['POST', /^\/api\/assets\/handover$/],   // Lần 398: cấp phát / thu hồi nhiều tài sản + biên bản (thiết bị, tài sản khác — không có mật khẩu)
  ['POST', /^\/api\/assets\/stocktakes(\/\d+\/(scan|close))?$/],   // Lần 248: kiểm kê — tạo đợt, quét mã, đóng đợt (KHÔNG xóa đợt)
  ['PUT', /^\/api\/assets\/stocktakes\/\d+\/items\/\d+$/],
  // Lịch họp: xem, thêm, sửa (không hủy họp, không xóa phòng họp)
  ['GET', /^\/api\/(meetings|meeting-rooms)(\/[\w-]+)?$/],
  ['POST', /^\/api\/(meetings|meeting-rooms)$/],
  ['PATCH', /^\/api\/(meetings|meeting-rooms)\/\d+$/],
  ['POST', /^\/api\/meetings\/\d+\/files$/],
  // Danh mục nhiệm vụ: xem, thêm
  ['GET', /^\/api\/fields(\/\d+)?$/],
  ['POST', /^\/api\/fields$/],
  // Xin quyền xem lĩnh vực: xem, duyệt / thu hồi
  ['GET', /^\/api\/duty-requests(\/[\w-]+)?$/],
  ['POST', /^\/api\/duty-requests\/\d+\/(decide|revoke)$/],
  // Quản trị: xem Tài khoản, Chức vụ, Lĩnh vực, Cơ cấu tổ chức (+ thêm), Phiên, Nhật ký, Hệ thống; nút Đồng bộ, Gửi nhắc việc, Ghi lên sheet.
  // Không: thêm / sửa / xóa tài khoản, chức vụ, lĩnh vực; admin_key; đóng phiên; sao lưu
  ['GET', /^\/api\/admin\/(users|duties|positions|departments|sessions|login-log|audit|system)$/],
  ['POST', /^\/api\/admin\/departments$/],
  ['POST', /^\/api\/admin\/(sync|digest|sheet-write)$/],
  // Thử token VGCA (giai đoạn 2 — chỉ đọc chữ ký, không đổi dữ liệu): mọi phiên admin hiện đều là OTP nên phải mở
  ['POST', /^\/api\/token-test\/(challenge|result)$/]
];
/** Phiên u có được gọi API (method, path) không. ctx = { recent(kind, id, u) } (server.js cung cấp: bản ghi do u tạo trong RECENT_MS) */
function allowed(u, method, p, ctx) {
  if (!restricted(u)) return true;
  for (const [m, re, extra] of ALLOW) {
    if (m !== '*' && m !== method) continue;
    const hit = p.match(re); if (!hit) continue;
    return !extra || !!extra(u, hit, ctx);
  }
  return false;
}
/** Trang web phiên hạn chế không mở được (server không trả HTML) */
const BLOCKED_PAGES = ['/packages.html'];
const pageAllowed = (u, rel) => !restricted(u) || !BLOCKED_PAGES.includes(rel);

module.exports = { restricted, allowed, pageAllowed, NEED_TOKEN, RECENT_MS };
