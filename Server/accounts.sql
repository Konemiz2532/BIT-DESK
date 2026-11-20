-- server/accounts.sql — cấu trúc CSDL TÀI KHOẢN (file riêng accounts.db trong thư mục Data/). Server tự chạy file này khi khởi động.
-- Thời điểm dùng để tính toán (phiên, khóa đăng nhập) lưu dạng số mili-giây (epoch ms).

-- Khoá - giá trị nhỏ: đánh dấu các bước nâng cấp chỉ chạy MỘT lần (roles_v2, roles_check4, legal_v1...). Lần 350: trước đây bảng này chưa được tạo ở đâu → máy mới cài (CSDL trống) bị lỗi "no such table: kv" ngay khi khởi động.
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);

-- Tài khoản. Mật khẩu KHÔNG lưu thẳng: chỉ lưu băm scrypt (kèm salt riêng) dạng "scrypt$N$r$p$salt$hash".
-- role: root = quản trị hệ thống (đúng một, toàn quyền) | admin = quản trị viên phòng / đơn vị (cán bộ kiêm quản trị, mỗi phòng tối đa một, chỉ trong phòng mình) | unit_lead = lãnh đạo Sở | dept_lead = lãnh đạo phòng / đơn vị (phòng thuộc Sở, Chi cục, Trung tâm)
--       | sub_lead = lãnh đạo phòng sự nghiệp (phòng của đơn vị trực thuộc) | specialist = chuyên viên.
--       Hiện tại 3 quyền ngoài admin như nhau: xem + thêm/sửa/xóa, không có quyền quản trị. Chức năng theo lĩnh vực phụ trách: bảng duties / user_duties.
CREATE TABLE IF NOT EXISTS users (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  username             TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email                TEXT UNIQUE COLLATE NOCASE,            -- có thể để trống (NULL); đăng nhập được bằng tên đăng nhập hoặc email
  full_name            TEXT NOT NULL DEFAULT '',
  password_hash        TEXT NOT NULL,
  role                 TEXT NOT NULL DEFAULT 'specialist' CHECK (role IN ('root', 'admin', 'specialist', 'dept_lead', 'unit_lead', 'sub_lead', 'prov_lead')),
  active               INTEGER NOT NULL DEFAULT 1,            -- 0 = vô hiệu hóa (không đăng nhập được, phiên đang mở mất hiệu lực)
  must_change_password INTEGER NOT NULL DEFAULT 0,            -- 1 = bắt buộc đổi mật khẩu ở lần đăng nhập kế tiếp
  password_changed_at  INTEGER,
  last_login_at        INTEGER,
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
);
-- Các cột thêm sau (auth.js tự ALTER TABLE cho CSDL cũ): fin_only (Lần 135: 1 = tài khoản CHỈ dùng Quản lý chi tiêu, chặn khỏi mọi trang / API QLCV — chỉ root tạo), phone, position (chức vụ), department (phòng/đơn vị),
-- avatar (ảnh đại diện dạng data:image/...;base64, đã thu nhỏ ở trình duyệt),
-- admin_key_hash (SHA-256 của admin_key — khóa ngẫu nhiên quản trị viên cấp cho từng tài khoản để xem/sửa mật khẩu thiết bị, xuất biên bản),
-- admin_key_at, admin_key_by (ai cấp), admin_key_used_at. Bảng sessions có thêm unlock_until: phiên đã nhập đúng admin_key đến thời điểm này.
-- Xác thực 2 lớp (quản trị viên, Lần 71): totp_secret (khóa Google Authenticator, đã mã hóa — twofa.js), totp_at (lúc đăng ký), totp_last (bước thời gian
-- của mã đúng gần nhất, chống dùng lại), totp_backup (JSON băm SHA-256 các mã dự phòng còn lại). sessions.tier: 'pw' (mật khẩu — người không phải admin),
-- 'otp' (mật khẩu + mã Google Authenticator: quyền hạn chế, tier.js), 'token' (mật khẩu + token VGCA: toàn quyền). audit_log.tier: hạng phiên lúc thao tác.

-- Phiên đăng nhập. Trình duyệt giữ mã ngẫu nhiên trong cookie HttpOnly; ở đây chỉ lưu băm SHA-256 của mã đó.
CREATE TABLE IF NOT EXISTS sessions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  remember   INTEGER NOT NULL DEFAULT 0,
  ip         TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Token VGCA được phép đăng nhập TOÀN QUYỀN (danh sách trắng, Lần 76): mỗi tài khoản nhiều token (nên ≥ 2 phòng mất / hỏng). cert = chứng thư base64 DER,
-- fp = vân tay SHA-256 (đối chiếu khi đăng nhập), valid_to = hết hạn (ms). Thêm: Quản trị → Token (file chứng thư / token đang cắm) hoặc node users.js token
CREATE TABLE IF NOT EXISTS user_tokens (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cert         TEXT NOT NULL,
  fp           TEXT NOT NULL,
  subject      TEXT NOT NULL,
  serial       TEXT NOT NULL,
  issuer       TEXT NOT NULL DEFAULT '',
  valid_from   INTEGER NOT NULL,
  valid_to     INTEGER NOT NULL,
  added_at     INTEGER NOT NULL,
  added_by     TEXT,
  via          TEXT,                 -- 'file' (nhập file chứng thư) | 'sign' (ký bằng token đang cắm) | 'cli' (lệnh trên máy chủ)
  last_used_at INTEGER,
  UNIQUE (user_id, fp)
);

-- Passkey (Lần 215): "token" gắn với MỘT THIẾT BỊ cụ thể (Face ID / vân tay / Windows Hello) thay cho token VGCA khi không cắm được token (điện thoại).
-- Đăng ký chỉ làm được trong phiên token (toàn quyền) thật — xem server/webauthn.js. pub_jwk = khóa công khai (JSON, không phải bí mật); mất máy thì gỡ
-- đúng dòng đó (sessions đăng nhập bằng nó bị đóng theo), không ảnh hưởng thiết bị khác. sign_count: đa số thiết bị hiện đại luôn báo 0 (khóa đồng bộ qua
-- iCloud/Google) nên không dùng để phát hiện sao chép được — chỉ đối chiếu khi cả hai > 0 (auth.js removePasskey/passkeysOf).
CREATE TABLE IF NOT EXISTS user_passkeys (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cred_id      TEXT NOT NULL UNIQUE,   -- id khóa (base64url) — gắn với tài khoản + thiết bị, không phải mật khẩu
  pub_jwk      TEXT NOT NULL,          -- khóa CÔNG KHAI (JWK) — khóa riêng không rời thiết bị
  alg          INTEGER NOT NULL,       -- -7 = ES256, -257 = RS256
  sign_count   INTEGER NOT NULL DEFAULT 0,
  label        TEXT NOT NULL DEFAULT '',
  added_at     INTEGER NOT NULL,
  added_by     INTEGER,
  last_used_at INTEGER,
  revoked_at   INTEGER
);

-- Đăng nhập dở (quản trị viên): đã đúng mật khẩu, chờ bước 2 (mã OTP / token). Cookie HttpOnly riêng giữ mã ngẫu nhiên, ở đây lưu băm; sống vài phút
CREATE TABLE IF NOT EXISTS login_pending (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  ip         TEXT
);

-- Nhật ký đăng nhập: vừa để tra cứu, vừa để chặn dò mật khẩu. ok: 1 = thành công, 0 = thất bại, -1 = bị chặn do thử quá nhiều
CREATE TABLE IF NOT EXISTS login_log (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  at       INTEGER NOT NULL,
  username TEXT,
  ip       TEXT,
  ok       INTEGER NOT NULL,
  reason   TEXT
);
CREATE INDEX IF NOT EXISTS idx_login_log_at ON login_log(at);
CREATE INDEX IF NOT EXISTS idx_login_log_user ON login_log(username, at);   -- khóa tài khoản tăng dần (auth.js lockState)

-- Nhật ký hoạt động: mở khóa admin_key, xuất biên bản, sửa mật khẩu thiết bị, thao tác quản trị tài khoản...
CREATE TABLE IF NOT EXISTS audit_log (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  at       INTEGER NOT NULL,
  user_id  INTEGER,
  username TEXT,
  action   TEXT NOT NULL,
  detail   TEXT,
  ip       TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);

-- Lĩnh vực (duty): do quản trị viên quản lý; một người phụ trách được nhiều lĩnh vực.
-- Mỗi chức năng gắn với lĩnh vực: tài khoản chỉ thấy các chức năng / danh mục nhiệm vụ thuộc lĩnh vực mình phụ trách.
CREATE TABLE IF NOT EXISTS duties (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS user_duties (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  duty_id INTEGER NOT NULL REFERENCES duties(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, duty_id)
);
CREATE INDEX IF NOT EXISTS idx_user_duties_duty ON user_duties(duty_id);

-- Cây tổ chức: Sở (gốc, không có dòng) → phòng / đơn vị trực thuộc (parent_id NULL) → phòng của đơn vị (parent_id = id đơn vị).
-- Cột thêm sau (auth.js tự ALTER): parent_id, kind ('phong' = phòng / văn phòng; 'donvi' = đơn vị trực thuộc như Chi cục, Trung tâm — chỉ đơn vị mới có phòng con).
-- Phòng (đơn vị trực thuộc Sở): mỗi lĩnh vực thuộc một phòng (cột duties.department_id, auth.js tự ALTER); department_id NULL = thuộc Sở, mọi phòng dùng chung. Nạp lần đầu: Phòng Chuyển đổi số
-- Tên không trùng trong cùng một cấp cha (kiểm tra ở admin.js) — phòng của hai đơn vị khác nhau được trùng tên. Bản cũ có UNIQUE(name): auth.js tự dựng lại bảng.
CREATE TABLE IF NOT EXISTS departments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL COLLATE NOCASE,
  created_at INTEGER NOT NULL
);

-- Xin quyền XEM tạm thời một lĩnh vực mình không phụ trách (Server/requests.js): chỉ xem, không sửa; mật khẩu thiết bị vẫn cần admin_key.
-- status: pending (chờ duyệt) | approved (hiệu lực đến expires_at) | rejected | cancelled (người xin hủy / tự kết thúc sớm) | revoked (người duyệt thu hồi)
CREATE TABLE IF NOT EXISTS duty_requests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  duty_id      INTEGER NOT NULL REFERENCES duties(id) ON DELETE CASCADE,
  hours        INTEGER NOT NULL,
  reason       TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'pending',
  created_at   INTEGER NOT NULL,
  decided_at   INTEGER,
  decided_by   INTEGER,
  decided_name TEXT NOT NULL DEFAULT '',
  note         TEXT NOT NULL DEFAULT '',
  expires_at   INTEGER,
  ended_at     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_duty_requests_user ON duty_requests(user_id, status);

-- Chức vụ: quản trị viên thêm / bớt ở trang Quản trị → Chức vụ. Tài khoản lưu TÊN chức vụ (cột users.position); đổi tên chức vụ thì đổi theo.
-- sort_order: thứ tự trong danh sách chọn và thứ tự xếp tài khoản trong mỗi nhóm (chức vụ trên → dưới).
-- at_so = 1: dùng được ở CẤP SỞ, tức cho người không thuộc phòng nào (VD: Giám đốc, Phó Giám đốc Sở) — họ được xếp vào nhóm Sở ở trang Quản trị.
-- Cùng một chức vụ có thể vừa cấp Sở vừa thuộc phòng (VD: Giám đốc — Giám đốc Sở và Giám đốc Trung tâm). Bản cũ tên cột là is_leader (auth.js tự đổi tên).
-- Nạp lần đầu từ cfg.POSITION_SEED (auth.js).
CREATE TABLE IF NOT EXISTS positions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  at_so      INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
-- Chức vụ thuộc phòng nào. Chức vụ không có dòng nào ở đây = dùng chung, phòng nào (và người chưa thuộc phòng) cũng chọn được
CREATE TABLE IF NOT EXISTS position_departments (
  position_id   INTEGER NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  PRIMARY KEY (position_id, department_id)
);
