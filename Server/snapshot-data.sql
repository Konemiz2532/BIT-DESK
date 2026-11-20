-- snapshot-data.sql — cấu trúc data.db xuất bằng "node export-schema.js" (Lần 350). KHÔNG sửa tay; chỉ nạp khi CSDL còn trống.

CREATE TABLE IF NOT EXISTS asset_cks (
    asset_id INTEGER PRIMARY KEY, cts_id INTEGER, code TEXT NOT NULL DEFAULT '', password TEXT NOT NULL DEFAULT '', issuer TEXT NOT NULL DEFAULT '', doc TEXT NOT NULL DEFAULT '',
    received TEXT NOT NULL DEFAULT '', handover TEXT NOT NULL DEFAULT '', manager TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '',
    hstate TEXT NOT NULL DEFAULT '', legacy_minutes TEXT);

CREATE TABLE IF NOT EXISTS asset_counters (org_id INTEGER PRIMARY KEY, next INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS asset_device (
    asset_id INTEGER PRIMARY KEY, kind TEXT NOT NULL DEFAULT '', brand TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', serial TEXT NOT NULL DEFAULT '',
    bought TEXT NOT NULL DEFAULT '', supplier TEXT NOT NULL DEFAULT '', warranty_until TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '', mac TEXT NOT NULL DEFAULT '', config TEXT NOT NULL DEFAULT '', price INTEGER, in_use_from TEXT NOT NULL DEFAULT '', dep_years INTEGER, salvage INTEGER);

CREATE TABLE IF NOT EXISTS asset_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, asset_id INTEGER NOT NULL, org_id INTEGER NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL,
    from_text TEXT NOT NULL DEFAULT '', to_text TEXT NOT NULL DEFAULT '', minutes_code TEXT NOT NULL DEFAULT '', by_user INTEGER, note TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS asset_groups (key TEXT PRIMARY KEY, name TEXT NOT NULL, sort INTEGER NOT NULL, sensitive INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS asset_other (
    asset_id INTEGER PRIMARY KEY, kind TEXT NOT NULL DEFAULT '', price INTEGER, in_use_from TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', dep_years INTEGER, salvage INTEGER);

CREATE TABLE IF NOT EXISTS asset_stocktake_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, stocktake_id INTEGER NOT NULL, asset_id INTEGER NOT NULL, code TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '',
    status_then TEXT NOT NULL DEFAULT '', holder_then TEXT NOT NULL DEFAULT '', result TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', checked_by INTEGER, checked_at INTEGER);

CREATE TABLE IF NOT EXISTS asset_stocktakes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, group_key TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', dept_id INTEGER,
    note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, created_by INTEGER, closed_at INTEGER, closed_by INTEGER);

CREATE TABLE IF NOT EXISTS assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT, group_key TEXT NOT NULL, org_id INTEGER NOT NULL, code TEXT NOT NULL DEFAULT '', name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT '', dept_id INTEGER, holder_id INTEGER, note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, created_by INTEGER);

CREATE TABLE IF NOT EXISTS chat_members (
  chat_id   INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id   INTEGER NOT NULL,
  admin     INTEGER NOT NULL DEFAULT 0,
  last_read INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL, pinned_at INTEGER,
  PRIMARY KEY (chat_id, user_id)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id    INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id    INTEGER,
  kind       TEXT NOT NULL DEFAULT 'text',
  body       TEXT NOT NULL DEFAULT '',
  ref_id     INTEGER,
  created_at INTEGER NOT NULL
, reply_to INTEGER, fwd INTEGER NOT NULL DEFAULT 0, recalled_at INTEGER, updated_at INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS chat_pins (
  chat_id    INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  message_id INTEGER NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL,
  at         INTEGER NOT NULL,
  PRIMARY KEY (chat_id, message_id)
);

CREATE TABLE IF NOT EXISTS chat_reactions (
  message_id INTEGER NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL,
  emoji      TEXT NOT NULL,
  at         INTEGER NOT NULL,
  PRIMARY KEY (message_id, user_id)
);

CREATE TABLE IF NOT EXISTS chats (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,
  key        TEXT UNIQUE,
  title      TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  created_at INTEGER NOT NULL,
  last_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS cks_recall_items (recall_id INTEGER NOT NULL, asset_id INTEGER, name TEXT NOT NULL DEFAULT '', device TEXT NOT NULL DEFAULT '', manager TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS cks_recall_reasons (org_id INTEGER NOT NULL, text TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 1, last_at INTEGER NOT NULL, PRIMARY KEY (org_id, text));

CREATE TABLE IF NOT EXISTS cks_recalls (id INTEGER PRIMARY KEY AUTOINCREMENT, org_id INTEGER NOT NULL, code TEXT NOT NULL, at INTEGER NOT NULL, by_user INTEGER);

CREATE TABLE IF NOT EXISTS feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, org_id INTEGER,
  kind TEXT NOT NULL CHECK (kind IN ('idea', 'bug', 'feature')), body TEXT NOT NULL, page TEXT NOT NULL DEFAULT '', ver TEXT NOT NULL DEFAULT '', ua TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'new', 'doing', 'done', 'declined')), handler_id INTEGER, todo_id INTEGER,
  reason TEXT NOT NULL DEFAULT '', result TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, sent_at INTEGER, decided_at INTEGER
);

CREATE TABLE IF NOT EXISTS field_duties (
  field_id INTEGER NOT NULL,
  duty_id  INTEGER NOT NULL,
  PRIMARY KEY (field_id, duty_id)
);

CREATE TABLE IF NOT EXISTS "fields" (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL ,             -- Mã lĩnh vực
  name        TEXT NOT NULL DEFAULT '',         -- Tên lĩnh vực
  description TEXT NOT NULL DEFAULT ''          -- Mô tả
, duty_id INTEGER, is_default INTEGER NOT NULL DEFAULT 0, org_id INTEGER);

CREATE TABLE IF NOT EXISTS files (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL,                -- loại đối tượng: task | proposal
  owner_id    INTEGER NOT NULL,             -- id đối tượng (tasks.id ...)
  slot        TEXT NOT NULL DEFAULT '',     -- ô gắn file: note (Ghi chú) | result (Kết quả)
  name        TEXT NOT NULL,                -- tên file gốc (hiện cho người dùng)
  stored      TEXT NOT NULL UNIQUE,         -- tên file trong Data/attachments/
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  uploaded_by INTEGER,
  uploaded_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS hts_assets (system_id INTEGER NOT NULL, asset_id INTEGER NOT NULL, PRIMARY KEY (system_id, asset_id));

CREATE TABLE IF NOT EXISTS hts_attt (system_id INTEGER PRIMARY KEY, level_proposed INTEGER NOT NULL DEFAULT 0, level_approved INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'Chưa lập', decision_no TEXT NOT NULL DEFAULT '', decision_day TEXT NOT NULL DEFAULT '',
  appraiser TEXT NOT NULL DEFAULT '', approver TEXT NOT NULL DEFAULT '', reviewed_day TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS hts_audits (id INTEGER PRIMARY KEY AUTOINCREMENT, system_id INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'Định kỳ', executor TEXT NOT NULL DEFAULT '', scope TEXT NOT NULL DEFAULT '', result TEXT NOT NULL DEFAULT 'Đạt', note TEXT NOT NULL DEFAULT '', created_by INTEGER, created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS hts_cfg (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS hts_events (id INTEGER PRIMARY KEY AUTOINCREMENT, system_id INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'Khác', text TEXT NOT NULL DEFAULT '', user_id INTEGER, created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS hts_grants (user_id INTEGER PRIMARY KEY, granted_by INTEGER, granted_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS hts_incident_log (id INTEGER PRIMARY KEY AUTOINCREMENT, incident_id INTEGER NOT NULL, at INTEGER NOT NULL, user_id INTEGER, text TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS hts_incidents (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, system_id INTEGER NOT NULL, title TEXT NOT NULL, level TEXT NOT NULL DEFAULT 'Trung bình', kind TEXT NOT NULL DEFAULT 'Khác',
  started_at INTEGER, detected_at INTEGER, resolved_at INTEGER, impact TEXT NOT NULL DEFAULT '', cause TEXT NOT NULL DEFAULT '', solution TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'Mới',
  reported_by INTEGER, assignee_id INTEGER, task_id INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS hts_links (id INTEGER PRIMARY KEY AUTOINCREMENT, from_system_id INTEGER NOT NULL, to_system_id INTEGER, to_external TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'API', direction TEXT NOT NULL DEFAULT 'Cung cấp', data TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'Đang hoạt động', note TEXT NOT NULL DEFAULT '', created_by INTEGER, created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS hts_lists (legal_id INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS hts_people (id INTEGER PRIMARY KEY AUTOINCREMENT, system_id INTEGER NOT NULL, user_id INTEGER, name TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS hts_systems (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, short_name TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'Phần mềm',
  purpose TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', owner_node_id INTEGER NOT NULL, operator_node_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'Vận hành', go_live TEXT NOT NULL DEFAULT '', retired TEXT NOT NULL DEFAULT '',
  hosting TEXT NOT NULL DEFAULT '', users_scope TEXT NOT NULL DEFAULT '', attt_level INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER, maint_every INTEGER NOT NULL DEFAULT 0, maint_next TEXT NOT NULL DEFAULT '', supply TEXT NOT NULL DEFAULT '', supplier TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS hts_vendors (id INTEGER PRIMARY KEY AUTOINCREMENT, system_id INTEGER NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', contract_no TEXT NOT NULL DEFAULT '', contract_end TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS hts_vulns (id INTEGER PRIMARY KEY AUTOINCREMENT, system_id INTEGER NOT NULL, title TEXT NOT NULL, cve TEXT NOT NULL DEFAULT '', level TEXT NOT NULL DEFAULT 'Trung bình', source TEXT NOT NULL DEFAULT 'Tự phát hiện', found_day TEXT NOT NULL DEFAULT '', due_day TEXT NOT NULL DEFAULT '', solution TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Mới', task_id INTEGER, closed_day TEXT NOT NULL DEFAULT '', created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS meeting_people (
  meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL,
  PRIMARY KEY (meeting_id, user_id)
);

CREATE TABLE IF NOT EXISTS "meeting_rooms" (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL ,
  capacity   INTEGER NOT NULL DEFAULT 0,       -- 0 = không rõ
  sort_order INTEGER NOT NULL DEFAULT 0,
  active     INTEGER NOT NULL DEFAULT 1
, org_id INTEGER);

CREATE TABLE IF NOT EXISTS meetings (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL DEFAULT '',        -- họp riêng tư: có thể để trống
  private       INTEGER NOT NULL DEFAULT 0,
  chair_id      INTEGER,                         -- người chủ trì (tài khoản)
  location_kind TEXT NOT NULL DEFAULT 'room',    -- room | online | other
  room_id       INTEGER,
  location_text TEXT NOT NULL DEFAULT '',        -- địa điểm khác
  day           TEXT NOT NULL,                   -- YYYY-MM-DD
  start         TEXT NOT NULL,                   -- HH:MM
  end           TEXT NOT NULL,
  guests        TEXT NOT NULL DEFAULT '',        -- khách mời ngoài hệ thống
  people        INTEGER NOT NULL DEFAULT 0,      -- số người dự kiến
  content       TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'active',  -- active | cancelled
  cancel_note   TEXT NOT NULL DEFAULT '',
  created_by    INTEGER NOT NULL,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
, org_id INTEGER, calendar_node_id INTEGER);

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS org_features (org_id INTEGER NOT NULL, feature TEXT NOT NULL, enabled INTEGER NOT NULL, PRIMARY KEY (org_id, feature));

CREATE TABLE IF NOT EXISTS package_payments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  package_id INTEGER NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL DEFAULT '',          -- Tạm ứng / Thanh toán / Quyết toán / Thu hồi tạm ứng
  amount     INTEGER NOT NULL DEFAULT 0,
  plan_date  TEXT NOT NULL DEFAULT '',
  paid_date  TEXT NOT NULL DEFAULT '',
  note       TEXT NOT NULL DEFAULT ''
);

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
, org_id INTEGER);

CREATE TABLE IF NOT EXISTS proposal_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
  at          INTEGER NOT NULL,
  user_id     INTEGER,                          -- NULL = hệ thống
  action      TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS proposal_signs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
  role        TEXT NOT NULL,                    -- submit | approve
  user_id     INTEGER NOT NULL,
  at          INTEGER NOT NULL,
  doc         TEXT NOT NULL,
  signature   TEXT NOT NULL,                    -- base64 do token trả về
  cert        TEXT NOT NULL,                    -- chứng thư (base64 DER)
  serial      TEXT NOT NULL DEFAULT '',
  subject     TEXT NOT NULL DEFAULT '',
  how         TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS proposal_type_orgs (type_id INTEGER NOT NULL, org_id INTEGER NOT NULL, duty_id INTEGER, active INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (type_id, org_id));

CREATE TABLE IF NOT EXISTS "proposal_types" (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL ,
  form       TEXT NOT NULL DEFAULT 'general',   -- meeting | repair | general
  duty_id    INTEGER,                           -- lĩnh vực (accounts.db duties.id) → người nhận phiếu
  sort_order INTEGER NOT NULL DEFAULT 0,
  active     INTEGER NOT NULL DEFAULT 1
, org_id INTEGER);

CREATE TABLE IF NOT EXISTS proposals (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  type_id         INTEGER,
  type_name       TEXT NOT NULL,                -- tên loại lúc tạo (đổi tên / xóa loại không ảnh hưởng phiếu cũ)
  form            TEXT NOT NULL DEFAULT 'general',
  title           TEXT NOT NULL,
  content         TEXT NOT NULL DEFAULT '',
  urgent          INTEGER NOT NULL DEFAULT 0,
  want_date       TEXT NOT NULL DEFAULT '',     -- thời hạn mong muốn (YYYY-MM-DD)
  extra           TEXT NOT NULL DEFAULT '{}',   -- ô riêng theo mẫu (JSON)
  created_by      INTEGER NOT NULL,
  creator_dept_id INTEGER,
  duty_id         INTEGER,
  handler_dept_id INTEGER,                      -- phòng xử lý
  status          TEXT NOT NULL DEFAULT 'sent',
  assignee_id     INTEGER,                      -- chuyên viên được giao
  received_by     INTEGER,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  processed_at    INTEGER,
  closed_at       INTEGER,
  remind_at       INTEGER,                      -- lúc nhắc người tạo xác nhận (khi Đã xử lý)
  close_at        INTEGER                       -- đã nhắc: lúc tự chuyển Hoàn thành nếu không trả lời
, assign_note TEXT NOT NULL DEFAULT '', meeting_id INTEGER, org_id INTEGER, flow INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS sheet_outbox (
  task_id    INTEGER PRIMARY KEY,
  queued_at  INTEGER NOT NULL,
  next_at    INTEGER NOT NULL,
  tries      INTEGER NOT NULL DEFAULT 0,
  failed     INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS task_checklist (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS task_templates (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL, name TEXT NOT NULL, task TEXT NOT NULL, priority TEXT NOT NULL DEFAULT '', field TEXT NOT NULL DEFAULT '', basis TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  checklist TEXT NOT NULL DEFAULT '[]', offset_days INTEGER NOT NULL DEFAULT 7, repeat TEXT NOT NULL DEFAULT 'none', dow INTEGER, dom INTEGER, next_run TEXT, last_run TEXT, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS tasks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  stt         TEXT,
  task        TEXT NOT NULL,
  priority    TEXT,
  field       TEXT,
  basis       TEXT,
  result      TEXT,
  note        TEXT,
  reject      INTEGER NOT NULL DEFAULT 0,
  done        INTEGER NOT NULL DEFAULT 0,
  progress    REAL    NOT NULL DEFAULT 0,       -- 0..1
  start_date  TEXT,
  deadline    TEXT,
  dl_hour     INTEGER NOT NULL DEFAULT 17
, owner TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'sheet', department_id INTEGER, owner_id INTEGER, assigned_by INTEGER, created_by INTEGER, created_at INTEGER, updated_at INTEGER, deleted_at INTEGER, deleted_by INTEGER, org_id INTEGER, review TEXT NOT NULL DEFAULT '', claim_kind TEXT NOT NULL DEFAULT '', done_kind TEXT NOT NULL DEFAULT '', done_at INTEGER, confirmed_by INTEGER, confirmed_at INTEGER, review_note TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS todo_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, todo_id INTEGER NOT NULL REFERENCES todos(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
  fire_at INTEGER NOT NULL, sent_at INTEGER, snoozed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, org_id INTEGER, title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
  due_at INTEGER, all_day INTEGER NOT NULL DEFAULT 0, priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'high')),
  lead_minutes TEXT NOT NULL DEFAULT '[0]', repeat TEXT NOT NULL DEFAULT 'none' CHECK (repeat IN ('none', 'daily', 'weekdays', 'weekly', 'monthly', 'yearly')),
  rep_every INTEGER NOT NULL DEFAULT 1, rep_dom INTEGER, rep_until INTEGER, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')), done_at INTEGER,
  task_id INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
, category TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS "units" (
  id    INTEGER PRIMARY KEY AUTOINCREMENT,
  name  TEXT NOT NULL , org_id INTEGER);

CREATE INDEX IF NOT EXISTS feedback_status ON feedback (status, created_at DESC);

CREATE INDEX IF NOT EXISTS hts_audit_sys ON hts_audits (system_id);

CREATE INDEX IF NOT EXISTS hts_ev_sys ON hts_events (system_id);

CREATE INDEX IF NOT EXISTS hts_inc_sys ON hts_incidents (system_id);

CREATE INDEX IF NOT EXISTS hts_link_from ON hts_links (from_system_id);

CREATE INDEX IF NOT EXISTS hts_link_to ON hts_links (to_system_id);

CREATE UNIQUE INDEX IF NOT EXISTS hts_lists_u ON hts_lists (legal_id, kind, name COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS hts_people_sys ON hts_people (system_id);

CREATE INDEX IF NOT EXISTS hts_vendor_sys ON hts_vendors (system_id);

CREATE INDEX IF NOT EXISTS hts_vuln_sys ON hts_vulns (system_id);

CREATE INDEX IF NOT EXISTS idx_asset_cks_manager ON asset_cks(manager);

CREATE INDEX IF NOT EXISTS idx_asset_events_asset ON asset_events(asset_id, at);

CREATE INDEX IF NOT EXISTS idx_asset_events_org ON asset_events(org_id, at);

CREATE INDEX IF NOT EXISTS idx_assets_org ON assets(org_id);

CREATE INDEX IF NOT EXISTS idx_assets_org_group ON assets(org_id, group_key);

CREATE INDEX IF NOT EXISTS idx_chat_members_user ON chat_members(user_id);

CREATE INDEX IF NOT EXISTS idx_chat_messages_chat ON chat_messages(chat_id, id);

CREATE INDEX IF NOT EXISTS idx_chat_messages_upd ON chat_messages(chat_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_ck_task ON task_checklist(task_id);

CREATE INDEX IF NOT EXISTS idx_cks_recall_items ON cks_recall_items(recall_id);

CREATE INDEX IF NOT EXISTS idx_fields_org ON fields(org_id);

CREATE INDEX IF NOT EXISTS idx_files_owner ON files(kind, owner_id);

CREATE INDEX IF NOT EXISTS idx_meeting_rooms_org ON meeting_rooms(org_id);

CREATE INDEX IF NOT EXISTS idx_meetings_cal ON meetings(calendar_node_id);

CREATE INDEX IF NOT EXISTS idx_meetings_day ON meetings(day);

CREATE INDEX IF NOT EXISTS idx_meetings_org ON meetings(org_id);

CREATE INDEX IF NOT EXISTS idx_package_payments_pkg ON package_payments(package_id);

CREATE INDEX IF NOT EXISTS idx_packages_dept ON packages(department_id);

CREATE INDEX IF NOT EXISTS idx_packages_org ON packages(org_id);

CREATE INDEX IF NOT EXISTS idx_proposal_log ON proposal_log(proposal_id);

CREATE INDEX IF NOT EXISTS idx_proposal_signs ON proposal_signs(proposal_id);

CREATE INDEX IF NOT EXISTS idx_proposal_types_org ON proposal_types(org_id);

CREATE INDEX IF NOT EXISTS idx_proposals_org ON proposals(org_id);

CREATE INDEX IF NOT EXISTS idx_proposals_status ON proposals(status);

CREATE INDEX IF NOT EXISTS idx_stocktake_item_asset ON asset_stocktake_items(asset_id, checked_at);

CREATE INDEX IF NOT EXISTS idx_stocktakes_org ON asset_stocktakes(org_id, group_key, created_at);

CREATE INDEX IF NOT EXISTS idx_tasks_field ON tasks(field);

CREATE INDEX IF NOT EXISTS idx_tasks_org ON tasks(org_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_sheet_key ON tasks(owner, stt) WHERE source = 'sheet';

CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_web_key ON tasks(owner_id, stt) WHERE source = 'web';

CREATE INDEX IF NOT EXISTS idx_tpl_owner ON task_templates(owner_id);

CREATE INDEX IF NOT EXISTS idx_units_org ON units(org_id);

CREATE INDEX IF NOT EXISTS todo_alerts_due ON todo_alerts (sent_at, fire_at);

CREATE INDEX IF NOT EXISTS todos_user ON todos (user_id, status, due_at);

CREATE UNIQUE INDEX IF NOT EXISTS ux_assets_org_code ON assets(org_id, code) WHERE code <> '';

CREATE UNIQUE INDEX IF NOT EXISTS ux_fields_org_code ON fields(COALESCE(org_id, 0), code);

CREATE UNIQUE INDEX IF NOT EXISTS ux_ptypes_org_name ON proposal_types(COALESCE(org_id, 0), name);

CREATE UNIQUE INDEX IF NOT EXISTS ux_rooms_org_name ON meeting_rooms(COALESCE(org_id, 0), name);

CREATE UNIQUE INDEX IF NOT EXISTS ux_stocktake_item ON asset_stocktake_items(stocktake_id, asset_id);

CREATE UNIQUE INDEX IF NOT EXISTS ux_units_org_name ON units(COALESCE(org_id, 0), name);
