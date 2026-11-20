-- snapshot-accounts.sql — cấu trúc accounts.db xuất bằng "node export-schema.js" (Lần 350). KHÔNG sửa tay; chỉ nạp khi CSDL còn trống.

CREATE TABLE IF NOT EXISTS audit_log (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  at       INTEGER NOT NULL,
  user_id  INTEGER,
  username TEXT,
  action   TEXT NOT NULL,
  detail   TEXT,
  ip       TEXT
, tier TEXT);

CREATE TABLE IF NOT EXISTS cal_tokens (user_id INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, todos INTEGER NOT NULL DEFAULT 1);

CREATE TABLE IF NOT EXISTS calendar_grants (user_id INTEGER NOT NULL, node_id INTEGER NOT NULL, granted_by INTEGER, granted_at INTEGER, PRIMARY KEY (user_id, node_id));

CREATE TABLE IF NOT EXISTS "departments" (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL COLLATE NOCASE, created_at INTEGER NOT NULL,
        short_name TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'phong', parent_id INTEGER REFERENCES departments(id), task_source TEXT, level INTEGER, org_id INTEGER, asset_code TEXT NOT NULL DEFAULT '', org_type TEXT NOT NULL DEFAULT 'nn', legal INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS "duties" (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL COLLATE NOCASE,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
, department_id INTEGER, org_id INTEGER);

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

CREATE TABLE IF NOT EXISTS hts_branch_grants (node_id INTEGER NOT NULL, scope_id INTEGER NOT NULL, granted_by INTEGER, granted_at INTEGER NOT NULL, PRIMARY KEY (node_id, scope_id));

CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS login_log (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  at       INTEGER NOT NULL,
  username TEXT,
  ip       TEXT,
  ok       INTEGER NOT NULL,
  reason   TEXT
);

CREATE TABLE IF NOT EXISTS login_pending (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  ip         TEXT
, challenge TEXT);

CREATE TABLE IF NOT EXISTS position_departments (
  position_id   INTEGER NOT NULL REFERENCES positions(id) ON DELETE CASCADE,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  PRIMARY KEY (position_id, department_id)
);

CREATE TABLE IF NOT EXISTS "positions" (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL COLLATE NOCASE,
  at_so  INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
, org_id INTEGER, branch_id INTEGER);

CREATE TABLE IF NOT EXISTS push_prefs (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, prefs TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS push_subs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, session_id INTEGER NOT NULL,
  endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, user_agent TEXT, created_at INTEGER NOT NULL, last_ok_at INTEGER, fails INTEGER NOT NULL DEFAULT 0);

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
, unlock_until INTEGER NOT NULL DEFAULT 0, tier TEXT NOT NULL DEFAULT 'pw', token_id INTEGER, active_org INTEGER, passkey_id INTEGER);

CREATE TABLE IF NOT EXISTS todo_prefs (user_id INTEGER PRIMARY KEY, quiet_on INTEGER NOT NULL DEFAULT 0, quiet_from TEXT NOT NULL DEFAULT '22:00', quiet_to TEXT NOT NULL DEFAULT '07:00');

CREATE TABLE IF NOT EXISTS user_asset_groups (user_id INTEGER NOT NULL, group_key TEXT NOT NULL, granted_by INTEGER, granted_at INTEGER NOT NULL, PRIMARY KEY (user_id, group_key));

CREATE TABLE IF NOT EXISTS user_duties (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  duty_id INTEGER NOT NULL REFERENCES duties(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, duty_id)
);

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
  last_used_at INTEGER, revoked_at INTEGER, crl_checked_at INTEGER, alert_days INTEGER,
  UNIQUE (user_id, fp)
);

CREATE TABLE IF NOT EXISTS "users" (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  username             TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email                TEXT UNIQUE COLLATE NOCASE,            -- có thể để trống (NULL); đăng nhập được bằng tên đăng nhập hoặc email
  full_name            TEXT NOT NULL DEFAULT '',
  password_hash        TEXT NOT NULL,
  role                 TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('root', 'admin', 'lead', 'staff')),
  active               INTEGER NOT NULL DEFAULT 1,            -- 0 = vô hiệu hóa (không đăng nhập được, phiên đang mở mất hiệu lực)
  must_change_password INTEGER NOT NULL DEFAULT 0,            -- 1 = bắt buộc đổi mật khẩu ở lần đăng nhập kế tiếp
  password_changed_at  INTEGER,
  last_login_at        INTEGER,
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
, phone TEXT NOT NULL DEFAULT '', position TEXT NOT NULL DEFAULT '', department TEXT NOT NULL DEFAULT '', avatar TEXT, admin_key_hash TEXT, admin_key_at INTEGER, admin_key_by TEXT, admin_key_used_at INTEGER, department_id INTEGER, temp_password_at INTEGER, totp_secret TEXT, totp_at INTEGER, totp_last INTEGER, totp_backup TEXT, token_cert TEXT, token_fp TEXT, token_subject TEXT, token_until INTEGER, token_at INTEGER, temp_password_until INTEGER, cover TEXT, fin_only INTEGER NOT NULL DEFAULT 0, org_id INTEGER, transfer_to_org INTEGER, transferred_at INTEGER, transferred_by TEXT, fin_moved_to INTEGER, branch_id INTEGER);

CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);

CREATE INDEX IF NOT EXISTS idx_duty_requests_user ON duty_requests(user_id, status);

CREATE INDEX IF NOT EXISTS idx_login_log_at ON login_log(at);

CREATE INDEX IF NOT EXISTS idx_login_log_user ON login_log(username, at);

CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subs(user_id);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE INDEX IF NOT EXISTS idx_user_duties_duty ON user_duties(duty_id);

CREATE UNIQUE INDEX IF NOT EXISTS ux_dept_asset_code ON departments(asset_code) WHERE asset_code <> '';

CREATE UNIQUE INDEX IF NOT EXISTS ux_duties_org_code ON duties(COALESCE(org_id, 0), code COLLATE NOCASE);

CREATE UNIQUE INDEX IF NOT EXISTS ux_positions_org_name ON positions(COALESCE(org_id, 0), name COLLATE NOCASE);

CREATE UNIQUE INDEX IF NOT EXISTS ux_users_dept_admin ON users(department_id) WHERE role = 'admin';

CREATE UNIQUE INDEX IF NOT EXISTS ux_users_root ON users(role) WHERE role = 'root';

CREATE UNIQUE INDEX IF NOT EXISTS ux_users_so_admin ON users(org_id) WHERE role = 'admin' AND department_id IS NULL;

CREATE TRIGGER IF NOT EXISTS dep_legal_l2 AFTER INSERT ON departments WHEN NEW.level = 2 BEGIN UPDATE departments SET legal = 1 WHERE id = NEW.id; END;
