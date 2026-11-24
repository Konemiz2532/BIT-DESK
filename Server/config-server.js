// server/config-server.js — cấu hình của SERVER (mật khẩu admin, ID Google Sheet, cổng...)
const path = require('path'), fs = require('fs');
// Thư mục chứa DỮ LIỆU (data.db, accounts.db, mẫu biên bản, cấu hình riêng). Tách khỏi Server/ để chép/ghi đè code không ảnh hưởng dữ liệu; không đưa lên git.
// Mặc định: thư mục Data/ nằm cạnh Server/ và Web/. Muốn đặt chỗ khác: biến môi trường DATA_DIR.
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'Data');
// Thông tin riêng (mã Google Sheet...) để trong Data/config.json, không ghi trong code:
// { "SHEET_ID": "...", "LEGACY_TASK_OWNER": "...", "SHEET_WRITE_URL": "<URL ứng dụng web Apps Script>", "SHEET_WRITE_TOKEN": "<mã bí mật>",
//   "TRUST_PROXY": true, "PUBLIC_ORIGINS": ["https://ten-may.ten-tailnet.ts.net"], "DEBUG_HEADERS": false }   (3 mục cuối: đưa ra Internet qua Tailscale Funnel)
const LOCAL = (() => { try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'config.json'), 'utf8')); } catch { return {}; } })();
module.exports = {
  DATA_DIR,
  TEMPLATES_DIR: path.join(DATA_DIR, 'templates'),   // mẫu biên bản .docx (có thông tin người bàn giao)

  SHEET_ID: process.env.SHEET_ID || LOCAL.SHEET_ID || '',
  // Ghi ngược Ưu tiên / Danh mục / Reject vào sheet qua Apps Script ("Host config/apps-script/Code.gs" — chạy trên Google, không trong git; Server/sheet-write.js). Để trống = tắt
  SHEET_WRITE_URL: LOCAL.SHEET_WRITE_URL || '',
  SHEET_WRITE_TOKEN: LOCAL.SHEET_WRITE_TOKEN || '',
  // Nhiệm vụ: mỗi người một trang tính, TÊN TRANG TÍNH = HỌ VÀ TÊN tài khoản (không phân biệt hoa thường / khoảng trắng thừa).
  // Server chỉ đọc các trang tính trùng tên một tài khoản đang hoạt động; mỗi tài khoản chỉ xem nhiệm vụ của trang tính mang tên mình.
  // Chứng thư số KHÔNG đọc từ sheet nữa (lưu offline trong SQL).
  LEGACY_TASK_OWNER: LOCAL.LEGACY_TASK_OWNER || '',   // nhiệm vụ đã có từ trước (sheet "Task Tracker" cũ) được gán cho trang tính này — MỘT lần khi nâng cấp

  PORT: process.env.PORT || 3000,
  HOST: process.env.HOST || '127.0.0.1',   // chỉ máy này truy cập được. Muốn cho máy khác trong mạng vào: đặt '0.0.0.0'
  SYNC_MINUTES: 5,
  // Nhắc việc hằng ngày (🔔 Thông báo hệ thống): giờ gửi, các ngày gửi (0 = Chủ nhật ... 6 = Thứ bảy), "sắp đến hạn" = còn ≤ SOON_DAYS ngày
  DIGEST_TIME: LOCAL.DIGEST_TIME || '07:30',
  DIGEST_DAYS: LOCAL.DIGEST_DAYS || [1, 2, 3, 4, 5],
  SOON_DAYS: 3,

  // ===== Đăng nhập & tài khoản =====
  // CSDL tài khoản (users, sessions, login_log) là file RIÊNG, nằm trong Data/ cạnh data.db. Đổi chỗ: biến môi trường ACCOUNTS_DB.
  ACCOUNTS_DB: process.env.ACCOUNTS_DB || path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'Data'), 'accounts.db'),
  // Phiên đăng nhập: dài tối đa SESSION_MAX_HOURS giờ kể từ lúc đăng nhập (đang thao tác trong SESSION_GRACE_MIN phút cuối thì gia hạn thêm
  // SESSION_GRACE_MIN phút, một lần); không thao tác SESSION_IDLE_MIN phút thì tự đăng xuất. Tự làm mới dữ liệu định kỳ không tính là thao tác.
  SESSION_MAX_HOURS: +process.env.SESSION_MAX_HOURS || 3,
  SESSION_GRACE_MIN: +process.env.SESSION_GRACE_MIN || 15,
  SESSION_IDLE_MIN: +process.env.SESSION_IDLE_MIN || 60,
  // Khóa TÀI KHOẢN khi sai mật khẩu (thử bằng email tính chung với tên đăng nhập): sai LOGIN_MAX_FAILS lần → khóa LOGIN_LOCK_MIN phút;
  // sau đó mỗi lần sai thêm → khóa gấp đôi lần trước (15' → 30' → 1 giờ → 2 giờ …, tối đa LOGIN_LOCK_MAX_DAYS ngày).
  // Đăng nhập đúng / quản trị gỡ khóa / không sai thêm trong LOGIN_RESET_HOURS giờ sau khi hết khóa → đếm lại từ đầu
  LOGIN_MAX_FAILS: 5,
  LOGIN_LOCK_MIN: 15,
  LOGIN_LOCK_MAX_DAYS: 30,
  LOGIN_RESET_HOURS: 24,
  LOGIN_ALERT_MIN: 60,        // tài khoản bị khóa từ số phút này trở lên → báo mọi quản trị viên (🔔 Thông báo hệ thống)
  LOGIN_WINDOW_MIN: 15,       // khóa MÁY: một IP sai LOGIN_MAX_FAILS × 6 lần (mọi tên) trong số phút này → khóa máy đến hết cửa sổ
  TEMP_PASSWORD_HOURS: 5,     // mật khẩu tạm (quản trị cấp / tạo tài khoản) chỉ dùng được trong số giờ này; quá hạn → quản trị cấp lại (không khóa tài khoản)
  // Đứng sau proxy HTTPS chạy trên CHÍNH máy này (Tailscale Funnel / serve, nginx, IIS): bật để lấy IP thật (phần tử CUỐI của X-Forwarded-For, do proxy ghi)
  // và nhận biết HTTPS (X-Forwarded-Proto, hoặc Host trùng PUBLIC_ORIGINS) → cookie có Secure. Chỉ tin header khi kết nối đến từ loopback (127.0.0.1 / ::1)
  TRUST_PROXY: process.env.TRUST_PROXY === '1' || LOCAL.TRUST_PROXY === true,
  // Địa chỉ công khai của web (VD: https://ten-may.ten-tailnet.ts.net): được chấp nhận ở kiểm tra Origin chống CSRF. Biến môi trường: phân cách bằng dấu phẩy
  PUBLIC_ORIGINS: [...new Set(String(process.env.PUBLIC_ORIGINS || '').split(',').concat(LOCAL.PUBLIC_ORIGINS || []).map(s => String(s).trim().replace(/\/+$/, '')).filter(Boolean))],
  // RP ID passkey dùng chung (Lần 390): VD "tail592487.ts.net" → một passkey dùng được cho mọi máy trong tailnet, đổi tên máy không mất passkey.
  // Để trống = RP ID theo Host của từng lần truy cập (như trước). ĐỔI giá trị này là mọi passkey đã đăng ký đều mất hiệu lực — phải đăng ký lại.
  PASSKEY_RP_ID: String(process.env.PASSKEY_RP_ID || LOCAL.PASSKEY_RP_ID || '').trim().toLowerCase(),
  // In header proxy của mỗi lần mở trang / gọi /api/auth (để xem proxy gửi gì). Chỉ bật tạm khi cài đặt, xong thì tắt
  DEBUG_HEADERS: process.env.DEBUG_HEADERS === '1' || LOCAL.DEBUG_HEADERS === true,
  // Quyền: admin = quản trị viên (toàn quyền + trang Quản trị); unit_lead = lãnh đạo Sở; dept_lead = lãnh đạo phòng / đơn vị (phòng thuộc Sở, Chi cục, Trung tâm);
  // sub_lead = lãnh đạo phòng sự nghiệp (phòng của đơn vị trực thuộc); specialist = chuyên viên
  // (ngoài admin: xem + thêm/sửa/xóa + import + xuất biên bản, không có quyền quản trị). Nhiệm vụ phân công (duty) quản lý ở trang Quản trị.
  // Xem nhiệm vụ: admin, lãnh đạo Sở = của mọi người; lãnh đạo phòng / đơn vị, phòng sự nghiệp = mọi người cùng phòng (đơn vị trực thuộc: cả phòng con);
  // chuyên viên = chỉ của mình. Chỉ người chủ trì (và admin) sửa được Ưu tiên / Danh mục / Reject. Họ tên tài khoản chỉ admin đổi.
  // Mật khẩu thiết bị: mặc định hiện ******. Muốn xem/sửa mật khẩu, xuất biên bản, import phải nhập admin_key (admin cấp riêng cho từng tài khoản ở trang Quản trị).
  // Key của tài khoản thường cố định (dùng lại được đến khi bị cấp lại/thu hồi); key của tài khoản admin chỉ dùng được MỘT lần.
  KEY_UNLOCK_MIN: 15,         // nhập đúng admin_key → phiên đó được mở khóa trong số phút này
  // Xác thực 2 lớp cho quản trị viên (Lần 71): mật khẩu rồi mã Google Authenticator (phiên hạn chế, tier.js) hoặc token VGCA (toàn quyền).
  // Đăng ký / gỡ trên máy chủ: node users.js totp <tên> | node users.js 2fa-off <tên>
  TWOFA_KEY_FILE: process.env.TWOFA_KEY_FILE || path.join(__dirname, '..', 'Host config', '2fa.key'),   // khóa mã hóa khóa TOTP (twofa.js), ngoài Data/ và ngoài git
  TWOFA_ISSUER: 'QLCV Ninh Binh',   // tên hiện trong Google Authenticator
  TWOFA_PENDING_MIN: 5,       // đúng mật khẩu → có bấy nhiêu phút để nhập mã bước 2
  TWOFA_MAX_TRIES: 5,
  TOKEN_WATCH_HOURS: 6,       // tokenwatch.js: mỗi bấy nhiêu giờ kiểm thu hồi (CRL) + nhắc hạn token (CRL của Ban Cơ yếu cập nhật 2 ngày / lần, tải lại khi tới hạn)
  TOKEN_CRL_STALE_DAYS: 3,    // không tải được CRL quá bấy nhiêu ngày → báo quản trị viên (đăng nhập bằng token vẫn cho, không khóa admin ngoài)
  // CA gốc được tin cho token VGCA: vân tay SHA-256 của "RootCA chuyên dùng Chính phủ G2" (Ban Cơ yếu Chính phủ, hạn 2048) — đối chiếu 05/11/2026 giữa
  // http://ca.gov.vn/pki/pub/crt/rootcag2.crt và kho chứng thư gốc của Windows trên máy chủ (bộ cài VGCA). Chuỗi tin cậy phải kết thúc ĐÚNG ở CA gốc này
  // (không thì chứng thư tự ký bất kỳ cũng thành "gốc"). Thử nghiệm: biến môi trường TOKEN_ROOTS (thêm, cách nhau dấu phẩy)
  TOKEN_ROOTS: ['F04BA4B459A7C9A1B971AD9B1CB833E695A80C79AEA63B174B66A70EDFE2FDB8', ...String(process.env.TOKEN_ROOTS || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean)],         // sai mã bước 2 bấy nhiêu lần trong một lượt → phải nhập lại mật khẩu (còn khóa tăng dần theo tài khoản như mật khẩu)
  REQUEST_HOURS: [4, 24, 72, 168], // các mốc thời hạn khi xin quyền xem tạm thời một lĩnh vực (giờ)
  // Chức vụ nạp lần đầu nếu bảng positions còn trống: [tên, dùng ở cấp Sở], theo thứ tự trên → dưới. Sau đó quản lý ở trang Quản trị → Chức vụ (tick phòng).
  // Các sở / cơ quan ngang sở của tỉnh (Lần 140, người dùng duyệt 08/11/2026): [tên, tên viết tắt]. Nút "Tạo các sở còn thiếu" ở Quản trị → Cơ cấu tổ chức tạo những sở chưa có
  ORG_SEED: [['Văn phòng UBND tỉnh', 'VP UBND TỈNH'], ['Sở Nông nghiệp và Môi trường', 'SỞ NN&MT'], ['Sở Y tế', 'SỞ Y TẾ'], ['Sở Tài chính', 'SỞ TÀI CHÍNH'], ['Sở Văn hóa, Thể thao và Du lịch', 'SỞ VH,TT&DL'],
    ['Sở Tư pháp', 'SỞ TƯ PHÁP'], ['Sở Công Thương', 'SỞ CÔNG THƯƠNG'], ['Sở Khoa học và Công nghệ', 'SỞ KH&CN'], ['Sở Xây dựng', 'SỞ XÂY DỰNG'], ['Sở Nội vụ', 'SỞ NỘI VỤ'],
    ['Sở Giáo dục và Đào tạo', 'SỞ GD&ĐT'], ['Sở Dân tộc và Tôn giáo', 'SỞ DT&TG'], ['Thanh tra tỉnh', 'THANH TRA TỈNH']],
  POSITION_SEED: [['Giám đốc', 1], ['Phó Giám đốc', 1], ['Chánh Văn phòng', 0], ['Chi cục trưởng', 0], ['Trưởng phòng', 0], ['Phó Chánh Văn phòng', 0],
    ['Phó Chi cục trưởng', 0], ['Phó Trưởng phòng', 0], ['Chuyên viên', 0], ['Kế toán', 0]],
  PKG_DUTIES: ['KT', 'ĐT'],   // mã lĩnh vực được dùng trang Gói thầu (Kế toán, Đấu thầu); admin và lãnh đạo (phòng / đơn vị) luôn được
  // QLTS (Lần 195, đợt A): bật = chuyển bảng cts → assets / asset_cks (MỘT lần, migrate-qlts.js) + API /api/assets/*; các API /api/cts, /api/units, /api/minutes, /api/import/cts thôi phục vụ.
  // Lần 196 (v11.0.0): MẶC ĐỊNH BẬT. Tắt: biến môi trường QLTS=0 hoặc Data/config.json "QLTS": false (chỉ dùng được khi CHƯA chuyển dữ liệu — sau khi chuyển, bảng cts đã thành cts_legacy; quay lui = khôi phục bản predeploy).
  QLTS: process.env.QLTS != null && process.env.QLTS !== '' ? process.env.QLTS === '1' : LOCAL.QLTS !== false,
  CTS_DUTY: 'CTS',            // mã lĩnh vực "Chứng thư số": chỉ admin và người phụ trách lĩnh vực này thấy các chức năng chứng thư số (luôn thấy mật khẩu thiết bị)
  // Lĩnh vực (duty) nạp lần đầu nếu chưa có: [mã, tên]. Sau đó quản lý ở trang Quản trị → Lĩnh vực.
  DUTY_SEED: [['CTS', 'Chứng thư số'], ['BMNN', 'Bí mật nhà nước'], ['NBS', 'Ninhbinh-S'], ['EPAY', 'Giao dịch điện tử'], ['IOC', 'IOC'], ['TiCu', 'Tỉnh cũ']],
  // Gắn danh mục nhiệm vụ có sẵn vào lĩnh vực (chạy MỘT lần). Danh mục không có ở đây (PGĐ, QLNN, TH, GPY) là chung cho mọi lĩnh vực.
  DEFAULT_FIELDS: ['PGĐ', 'QLNN', 'TH', 'GPY'],   // danh mục nhiệm vụ mặc định của MỌI lĩnh vực (bật cờ một lần; sau đó admin bật/tắt ở trang Danh mục nhiệm vụ)
  MAX_LEVEL: Math.max(4, Math.min(8, +process.env.MAX_LEVEL || 4)),   // Lần 265: cây tổ chức sâu tối đa mấy cấp (hôm nay 4; đặt 5–6 khi cần — không gắn cứng trong mã). Cấp là SỐ độ sâu, tên nút không gắn với cấp
  DEPARTMENT_SEED: 'Phòng Chuyển đổi số',
  // Tên viết tắt của phòng (hiện ở thanh bên, trên dòng "Sở Khoa học và Công nghệ"): điền MỘT lần khi thêm cột, theo tên phòng; sau đó sửa ở Quản trị → Cơ cấu tổ chức
  DEPARTMENT_SHORT_SEED: { 'Văn phòng Sở': 'VĂN PHÒNG', 'Phòng Khoa Học': 'KHOA HỌC NB', 'Phòng Chuyển đổi số': 'CHUYỂN ĐỔI SỐ NB',
    'Phòng Kế hoạch - Tài chính': 'KH-TC', 'Phòng Công nghệ - Chuyên ngành': 'CN-CN', 'Phòng Đổi mới sáng tạo': 'ĐMST NB',
    'Phòng Hạ tầng Khoa học công nghệ - Thông tin': 'HẠ TẦNG NB', 'Chi cục Tiêu chuẩn, Đo lường và Chất lượng': 'CHI CỤC TĐC',
    'Trung tâm Khoa học công nghệ, Đổi mới sáng tạo và Chuyển đổi số': 'TT KĐC' },   // phòng nạp lần đầu; các lĩnh vực chưa thuộc phòng nào được gán vào đây (một lần)
  FIELD_DUTY_SEED: { CKS: 'CTS', CKSTT: 'CTS', MKTB: 'CTS', CKSCC: 'CTS', PhD: 'CTS', BMNN: 'BMNN', 'NB-S': 'NBS', EPAY: 'EPAY', IOC: 'IOC', HNM: 'TiCu' },

  // Mốc snapshot: nhiệm vụ có "Bắt đầu" từ mốc này trở về trước → Ưu tiên, Lĩnh vực, Reject lấy từ sheet MỘT LẦN (lần đầu nhiệm vụ vào DB).
  // Sau mốc: để trống, nhập trên web. Từ đó 3 trường này chỉ do web ghi, đồng bộ không bao giờ ghi đè.
  SNAPSHOT_UNTIL: '2026-10-24',
  PRIORITIES: ['Rất cao', 'Cao', 'Thường', 'Thấp'],
  // Danh mục lĩnh vực nạp lần đầu (sau đó quản lý trên web, trang "Danh mục nhiệm vụ"): [mã, tên, mô tả]
  FIELDS_SEED: [
    ['CKS', 'Chữ ký số', ''], ['CKSTT', 'Chữ ký số thủ tục', ''], ['BMNN', 'Bí mật nhà nước', ''], ['MKTB', 'Mở khóa thiết bị', ''],
    ['HNM', 'Hà Nam', ''], ['PGĐ', 'Phó Giám đốc', ''], ['CKSCC', 'Chữ ký số Công cộng', ''], ['QLNN', 'Quản lý nhà nước', ''],
    ['IOC', 'IOC', ''], ['NB-S', 'Ninhbinh-S', ''], ['TH', 'Tổng hợp', ''], ['PhD', 'Phê duyệt', ''],
    ['EPAY', 'Giao dịch điện tử', ''], ['GPY', 'Góp ý', '']
  ],

  // Cột của trang tính nhiệm vụ (giống nhau ở mọi trang tính; 0-indexed: A=0)
  COL: { STT: 0, TASK: 1, PRIORITY: 3, FIELD: 4, BASIS: 5, RESULT: 6, NOTE: 7,
         REJECT: 8, DONE: 9, PROGRESS: 10, START: 12, DEADLINE: 13, DEADLINE_HOUR: 14 }
};
