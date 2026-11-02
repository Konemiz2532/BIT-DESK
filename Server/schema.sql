-- server/schema.sql — cấu trúc cơ sở dữ liệu (SQLite). Server tự chạy file này khi khởi động.
-- Ngày lưu dạng văn bản ISO: YYYY-MM-DD.

-- Nhiệm vụ: kế thừa từ Google Sheet, mỗi người một trang tính (tên trang tính = họ tên tài khoản), server tự đồng bộ định kỳ.
-- owner = tên trang tính nguồn; khóa đồng bộ: (owner, stt) — chỉ mục duy nhất idx_tasks_sheet_key do db.js tạo.
-- Nhiệm vụ NHẬP TRÊN WEB (phòng có nguồn nhiệm vụ = web, xem departments.task_source): source = 'web', các cột thêm sau do db.js ALTER
-- (department_id = phòng lúc tạo, owner_id / assigned_by / created_by = id tài khoản, deleted_at = xóa mềm). Đồng bộ sheet không bao giờ đụng tới.
-- priority, field, reject là dữ liệu ĐỘC LẬP (chỉ có ở web): lấy từ sheet một lần cho nhiệm vụ đến mốc SNAPSHOT_UNTIL,
-- sau đó chỉ web ghi. Các cột còn lại luôn được đồng bộ từ sheet.
CREATE TABLE IF NOT EXISTS tasks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  stt         TEXT NOT NULL,
  owner       TEXT NOT NULL DEFAULT '',         -- tên trang tính nguồn (= họ tên người chủ trì)
  task        TEXT NOT NULL,
  priority    TEXT NOT NULL DEFAULT '',
  field       TEXT NOT NULL DEFAULT '',
  basis       TEXT,
  result      TEXT,
  note        TEXT,
  reject      INTEGER NOT NULL DEFAULT 0,
  done        INTEGER NOT NULL DEFAULT 0,
  progress    REAL    NOT NULL DEFAULT 0,       -- 0..1 (cột "Nhập" của sheet; chỉ dùng để tính trạng thái, không hiển thị)
  start_date  TEXT,
  deadline    TEXT,
  dl_hour     INTEGER NOT NULL DEFAULT 17
);

-- Chứng thư số: lưu OFFLINE trong file này, thêm/sửa/xóa trực tiếp trên web.
-- Mã biên bản KHÔNG lưu: web tự sinh theo công thức (web/js/minutes.js).
-- Ngoại lệ legacy_minutes: mã biên bản cũ đã phát hành (NULL = tự sinh, giữ nguyên khi không NULL).
CREATE TABLE IF NOT EXISTS cts (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT NOT NULL,                 -- Tên chứng thư số
  device         TEXT NOT NULL DEFAULT '',      -- Mã thiết bị
  code           TEXT NOT NULL DEFAULT '',      -- Mã CTS
  password       TEXT NOT NULL DEFAULT '',      -- Mật khẩu thiết bị (MK TOKEN)
  issuer         TEXT NOT NULL DEFAULT '',      -- Đơn vị cấp
  doc            TEXT NOT NULL DEFAULT '',      -- Số văn bản đề nghị
  received       TEXT NOT NULL DEFAULT '',      -- Thời gian nhận
  handover       TEXT NOT NULL DEFAULT '',      -- Thời gian bàn giao
  manager        TEXT NOT NULL DEFAULT '',      -- Đơn vị quản lý CTS
  type           TEXT NOT NULL DEFAULT '',      -- Loại thiết bị
  state          TEXT NOT NULL DEFAULT '',      -- Tình trạng
  hstate         TEXT NOT NULL DEFAULT '',      -- Thay đổi về bàn giao
  note           TEXT NOT NULL DEFAULT '',
  legacy_minutes TEXT,
  created_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_cts_device  ON cts(device);
CREATE INDEX IF NOT EXISTS idx_cts_hstate  ON cts(hstate);
CREATE INDEX IF NOT EXISTS idx_cts_manager ON cts(manager);

-- Thông tin phụ (thời điểm đồng bộ gần nhất...)
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

-- Danh mục nhiệm vụ (trước gọi là "lĩnh vực", quản lý trên web). tasks.field lưu theo "code".
-- Cột duty_id (db.js tự ALTER) là cách gắn cũ (một lĩnh vực / NULL = chung), nay chỉ giữ lại, không dùng nữa: xem bảng field_duties.
-- Cột is_default (db.js tự ALTER): 1 = danh mục mặc định, lĩnh vực nào (kể cả lĩnh vực tạo sau) cũng có, ai cũng thấy; chỉ admin bật/tắt và sửa.
CREATE TABLE IF NOT EXISTS fields (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL UNIQUE,             -- Mã danh mục
  name        TEXT NOT NULL DEFAULT '',         -- Tên danh mục
  description TEXT NOT NULL DEFAULT ''          -- Mô tả
);

-- Danh mục đơn vị quản lý chứng thư số: gợi ý khi nhập. cts.manager lưu theo tên (đổi tên ở đây sẽ cập nhật mọi chứng thư).
CREATE TABLE IF NOT EXISTS units (
  id    INTEGER PRIMARY KEY AUTOINCREMENT,
  name  TEXT NOT NULL UNIQUE
);

-- Danh mục nhiệm vụ ↔ lĩnh vực (nhiều–nhiều): admin tick thêm / bớt ở trang Quản trị → Lĩnh vực.
-- duty_id = id bảng duties trong accounts.db (CSDL khác nên không khai báo khóa ngoại). Người dùng thấy danh mục thuộc ít nhất một lĩnh vực mình phụ trách.
CREATE TABLE IF NOT EXISTS field_duties (
  field_id INTEGER NOT NULL,
  duty_id  INTEGER NOT NULL,
  PRIMARY KEY (field_id, duty_id)
);

-- Gói thầu (trang Quản lý gói thầu): dùng chung cho nhiều phòng. department_id = phòng quản lý gói thầu (bảng departments trong accounts.db,
-- CSDL khác nên không khai báo khóa ngoại). Số tiền lưu số nguyên (đồng), NULL = chưa có. Ngày dạng YYYY-MM-DD, '' = chưa có.
-- Giai đoạn KHÔNG lưu: web tự tính từ các mốc ngày (KHLCNT → phát hành HSMT → đóng thầu → KQLCNT → ký HĐ → nghiệm thu → thanh lý) và cờ cancelled.
CREATE TABLE IF NOT EXISTS packages (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id  INTEGER,
  year           INTEGER,                       -- Năm kế hoạch
  name           TEXT NOT NULL,                 -- Tên gói thầu
  project        TEXT NOT NULL DEFAULT '',      -- Dự án / dự toán mua sắm
  category       TEXT NOT NULL DEFAULT '',      -- Lĩnh vực: Hàng hóa, Xây lắp, Tư vấn, Phi tư vấn, Hỗn hợp
  method         TEXT NOT NULL DEFAULT '',      -- Hình thức lựa chọn nhà thầu
  mode           TEXT NOT NULL DEFAULT '',      -- Phương thức lựa chọn nhà thầu
  contract_type  TEXT NOT NULL DEFAULT '',      -- Loại hợp đồng
  funding        TEXT NOT NULL DEFAULT '',      -- Nguồn vốn
  online         INTEGER NOT NULL DEFAULT 0,    -- 1 = đấu thầu qua mạng
  price          INTEGER,                       -- Giá gói thầu
  est_start      TEXT NOT NULL DEFAULT '',      -- Thời gian bắt đầu tổ chức LCNT (theo KHLCNT, vd "Quý II/2026")
  duration       TEXT NOT NULL DEFAULT '',      -- Thời gian thực hiện hợp đồng (vd "90 ngày")
  owner          TEXT NOT NULL DEFAULT '',      -- Người phụ trách
  code           TEXT NOT NULL DEFAULT '',      -- Mã TBMT (Hệ thống mạng đấu thầu quốc gia)
  plan_doc       TEXT NOT NULL DEFAULT '',      -- Số QĐ phê duyệt KHLCNT
  plan_date      TEXT NOT NULL DEFAULT '',      -- Ngày phê duyệt KHLCNT
  issue_date     TEXT NOT NULL DEFAULT '',      -- Ngày phát hành HSMT / HSYC
  close_date     TEXT NOT NULL DEFAULT '',      -- Ngày đóng thầu
  result_doc     TEXT NOT NULL DEFAULT '',      -- Số QĐ phê duyệt KQLCNT
  result_date    TEXT NOT NULL DEFAULT '',      -- Ngày phê duyệt KQLCNT
  winner         TEXT NOT NULL DEFAULT '',      -- Nhà thầu trúng thầu
  win_price      INTEGER,                       -- Giá trúng thầu
  contract_no    TEXT NOT NULL DEFAULT '',      -- Số hợp đồng
  contract_date  TEXT NOT NULL DEFAULT '',      -- Ngày ký hợp đồng
  contract_value INTEGER,                       -- Giá trị hợp đồng
  contract_end   TEXT NOT NULL DEFAULT '',      -- Hạn hoàn thành hợp đồng
  guarantee_end  TEXT NOT NULL DEFAULT '',      -- Hạn bảo lãnh thực hiện hợp đồng
  accept_date    TEXT NOT NULL DEFAULT '',      -- Ngày nghiệm thu
  liquidate_date TEXT NOT NULL DEFAULT '',      -- Ngày thanh lý hợp đồng
  cancelled      INTEGER NOT NULL DEFAULT 0,    -- 1 = hủy thầu
  note           TEXT NOT NULL DEFAULT '',
  created_by     INTEGER,                       -- id tài khoản tạo (accounts.db)
  created_name   TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_packages_dept ON packages(department_id);

-- Các đợt tạm ứng / thanh toán của gói thầu. paid_date = '' → chưa chi (dự kiến chi vào plan_date)
CREATE TABLE IF NOT EXISTS package_payments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  package_id INTEGER NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL DEFAULT '',          -- Tạm ứng / Thanh toán / Quyết toán / Thu hồi tạm ứng
  amount     INTEGER NOT NULL DEFAULT 0,
  plan_date  TEXT NOT NULL DEFAULT '',
  paid_date  TEXT NOT NULL DEFAULT '',
  note       TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_package_payments_pkg ON package_payments(package_id);

-- ===== Tin nhắn (Server/chat.js): 1–1, nhóm, kênh hệ thống. user_id = id tài khoản trong accounts.db (CSDL khác nên không khai báo khóa ngoại) =====
-- kind: direct | group | notice (Thông báo hệ thống, mỗi người một kênh) | approval (Yêu cầu cần phê duyệt, mỗi người duyệt một kênh)
-- key: direct 'd:<id nhỏ>:<id lớn>', notice 'n:<id>', approval 'a:<id>'; nhóm để NULL
CREATE TABLE IF NOT EXISTS chats (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,
  key        TEXT UNIQUE,
  title      TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  last_at    INTEGER NOT NULL
);
-- last_read = id tin nhắn cuối đã đọc; admin = 1: quản lý nhóm (đổi tên, thêm / bớt người)
CREATE TABLE IF NOT EXISTS chat_members (
  chat_id   INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL,
  admin     INTEGER NOT NULL DEFAULT 0,
  last_read INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (chat_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_members_user ON chat_members(user_id);
-- user_id NULL = hệ thống. kind: text | event (tạo nhóm, thêm / rời nhóm...) | request (thẻ yêu cầu cần phê duyệt, ref_id = duty_requests.id)
CREATE TABLE IF NOT EXISTS chat_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id    INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id    INTEGER,
  kind       TEXT NOT NULL DEFAULT 'text',
  body       TEXT NOT NULL DEFAULT '',
  ref_id     INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_chat ON chat_messages(chat_id, id);
-- Cột thêm sau (chat.js tự ALTER cho CSDL cũ): reply_to (trả lời tin nào), fwd (1 = chuyển tiếp), recalled_at (thu hồi: nội dung vẫn lưu, không gửi cho ai),
-- updated_at (lần đổi gần nhất: thu hồi, cảm xúc, ghim — để web lấy lại tin đã đổi)
-- Cảm xúc: mỗi người một cảm xúc cho mỗi tin
CREATE TABLE IF NOT EXISTS chat_reactions (
  message_id INTEGER NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL,
  emoji      TEXT NOT NULL,
  at         INTEGER NOT NULL,
  PRIMARY KEY (message_id, user_id)
);
-- Tin được ghim trong cuộc trò chuyện
CREATE TABLE IF NOT EXISTS chat_pins (
  chat_id    INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL,
  at         INTEGER NOT NULL,
  PRIMARY KEY (chat_id, message_id)
);

-- Hàng đợi ghi NGƯỢC Ưu tiên / Danh mục / Reject lên Google Sheet (Server/sheet-write.js). Mỗi nhiệm vụ một dòng, ghi xong thì xóa.
-- failed = 1: đã thử nhiều lần mà không khớp dòng trên sheet (hiện ở Quản trị › Hệ thống)
CREATE TABLE IF NOT EXISTS sheet_outbox (
  task_id    INTEGER PRIMARY KEY,
  queued_at  INTEGER NOT NULL,
  next_at    INTEGER NOT NULL,
  tries      INTEGER NOT NULL DEFAULT 0,
  failed     INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT ''
);
