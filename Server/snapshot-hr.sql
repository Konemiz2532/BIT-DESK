-- snapshot-hr.sql — cấu trúc hr.db xuất bằng "node export-schema.js" (Lần 350). KHÔNG sửa tay; chỉ nạp khi CSDL còn trống.

CREATE TABLE IF NOT EXISTS hr_access_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, viewer_id INTEGER NOT NULL, target_id INTEGER, what TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS hr_contracts (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL, no TEXT NOT NULL DEFAULT '', start_day TEXT NOT NULL DEFAULT '', end_day TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS hr_dependents (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, relation TEXT NOT NULL DEFAULT '', tax_code TEXT NOT NULL DEFAULT '', from_month TEXT NOT NULL DEFAULT '', to_month TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS hr_employees (user_id INTEGER PRIMARY KEY, legal_id INTEGER NOT NULL, emp_code TEXT NOT NULL DEFAULT '', att_code TEXT NOT NULL DEFAULT '', join_day TEXT NOT NULL DEFAULT '', leave_day TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Đang làm', tax_code TEXT NOT NULL DEFAULT '', id_no TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS hr_holidays (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, day TEXT NOT NULL, name TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS hr_roles (user_id INTEGER NOT NULL, legal_id INTEGER NOT NULL, role TEXT NOT NULL, granted_by INTEGER, granted_at INTEGER NOT NULL, PRIMARY KEY (user_id, legal_id, role));

CREATE INDEX IF NOT EXISTS hr_con_user ON hr_contracts (user_id);

CREATE INDEX IF NOT EXISTS hr_dep_user ON hr_dependents (user_id);

CREATE UNIQUE INDEX IF NOT EXISTS hr_emp_code ON hr_employees (legal_id, emp_code) WHERE emp_code <> '';

CREATE UNIQUE INDEX IF NOT EXISTS hr_hol_u ON hr_holidays (legal_id, day);

CREATE INDEX IF NOT EXISTS hr_log_at ON hr_access_log (at);
