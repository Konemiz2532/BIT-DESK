-- snapshot-hr.sql — cấu trúc hr.db xuất bằng "node export-schema.js" (Lần 350). KHÔNG sửa tay; chỉ nạp khi CSDL còn trống.

CREATE TABLE IF NOT EXISTS at_adjust (user_id INTEGER NOT NULL, day TEXT NOT NULL, legal_id INTEGER NOT NULL, code TEXT NOT NULL, work REAL NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', by_user INTEGER, at INTEGER NOT NULL, PRIMARY KEY (user_id, day));

CREATE TABLE IF NOT EXISTS at_confirm (user_id INTEGER NOT NULL, month TEXT NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL, resolved_by INTEGER, resolved_at INTEGER, PRIMARY KEY (user_id, month));

CREATE TABLE IF NOT EXISTS at_locks (legal_id INTEGER NOT NULL, month TEXT NOT NULL, locked_by INTEGER, locked_at INTEGER NOT NULL, PRIMARY KEY (legal_id, month));

CREATE TABLE IF NOT EXISTS at_punches (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL, day TEXT NOT NULL, source TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', created_by INTEGER, note TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS at_settings (legal_id INTEGER PRIMARY KEY, web_on INTEGER NOT NULL DEFAULT 1, qr_on INTEGER NOT NULL DEFAULT 0, gps_on INTEGER NOT NULL DEFAULT 0, lat REAL NOT NULL DEFAULT 0, lng REAL NOT NULL DEFAULT 0, radius INTEGER NOT NULL DEFAULT 200,
  sat_work INTEGER NOT NULL DEFAULT 0, qr_secret TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0, imp_map TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS at_shift_plan (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, user_id INTEGER NOT NULL DEFAULT 0, shift_id INTEGER NOT NULL, from_day TEXT NOT NULL, to_day TEXT NOT NULL DEFAULT '', dows TEXT NOT NULL DEFAULT '12345', created_by INTEGER, created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS at_shifts (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, name TEXT NOT NULL, start_t TEXT NOT NULL, end_t TEXT NOT NULL, break_from TEXT NOT NULL DEFAULT '', break_to TEXT NOT NULL DEFAULT '',
  grace_late INTEGER NOT NULL DEFAULT 5, grace_early INTEGER NOT NULL DEFAULT 5, def INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);

CREATE TABLE IF NOT EXISTS hr_access_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, viewer_id INTEGER NOT NULL, target_id INTEGER, what TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS hr_contracts (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL, no TEXT NOT NULL DEFAULT '', start_day TEXT NOT NULL DEFAULT '', end_day TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS hr_day_marks (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, user_id INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, part TEXT NOT NULL DEFAULT 'full', hours REAL NOT NULL DEFAULT 0,
  ot_day_type TEXT NOT NULL DEFAULT '', sub TEXT NOT NULL DEFAULT '', place TEXT NOT NULL DEFAULT '', nights INTEGER NOT NULL DEFAULT 0, request_id INTEGER NOT NULL, created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS hr_dependents (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, relation TEXT NOT NULL DEFAULT '', tax_code TEXT NOT NULL DEFAULT '', from_month TEXT NOT NULL DEFAULT '', to_month TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS hr_employees (user_id INTEGER PRIMARY KEY, legal_id INTEGER NOT NULL, emp_code TEXT NOT NULL DEFAULT '', att_code TEXT NOT NULL DEFAULT '', join_day TEXT NOT NULL DEFAULT '', leave_day TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Đang làm', tax_code TEXT NOT NULL DEFAULT '', id_no TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS hr_holidays (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, day TEXT NOT NULL, name TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS hr_leave_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, user_id INTEGER NOT NULL, year INTEGER NOT NULL, kind TEXT NOT NULL, days REAL NOT NULL, request_id INTEGER, note TEXT NOT NULL DEFAULT '', by_user INTEGER, at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS hr_remind_sent (k TEXT PRIMARY KEY, at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS hr_request_log (id INTEGER PRIMARY KEY AUTOINCREMENT, request_id INTEGER NOT NULL, at INTEGER NOT NULL, user_id INTEGER, action TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', how TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS hr_request_people (request_id INTEGER NOT NULL, user_id INTEGER NOT NULL, role TEXT NOT NULL DEFAULT 'member', PRIMARY KEY (request_id, user_id));

CREATE TABLE IF NOT EXISTS hr_request_signs (id INTEGER PRIMARY KEY AUTOINCREMENT, request_id INTEGER NOT NULL, user_id INTEGER NOT NULL, at INTEGER NOT NULL, doc TEXT NOT NULL, signature TEXT NOT NULL, cert TEXT NOT NULL, serial TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL DEFAULT '', how TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS hr_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, created_by INTEGER NOT NULL, subject_user_id INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '', from_day TEXT NOT NULL DEFAULT '', to_day TEXT NOT NULL DEFAULT '', part_from TEXT NOT NULL DEFAULT 'full', part_to TEXT NOT NULL DEFAULT 'full', days REAL NOT NULL DEFAULT 0,
  place TEXT NOT NULL DEFAULT '', purpose TEXT NOT NULL DEFAULT '', leave_type TEXT NOT NULL DEFAULT '', handover_id INTEGER, ot_hours REAL NOT NULL DEFAULT 0, ot_from TEXT NOT NULL DEFAULT '', ot_to TEXT NOT NULL DEFAULT '', ot_day_type TEXT NOT NULL DEFAULT '',
  include_off_days INTEGER NOT NULL DEFAULT 0, after_the_fact INTEGER NOT NULL DEFAULT 0, task_id INTEGER, meeting_id INTEGER, approver_id INTEGER, version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, decided_at INTEGER, decided_by INTEGER, reason TEXT NOT NULL DEFAULT '', cancel_reason TEXT NOT NULL DEFAULT '', signed INTEGER NOT NULL DEFAULT 0);

CREATE TABLE IF NOT EXISTS hr_roles (user_id INTEGER NOT NULL, legal_id INTEGER NOT NULL, role TEXT NOT NULL, granted_by INTEGER, granted_at INTEGER NOT NULL, PRIMARY KEY (user_id, legal_id, role));

CREATE TABLE IF NOT EXISTS hr_settings (legal_id INTEGER PRIMARY KEY, sign_mode TEXT NOT NULL DEFAULT 'off', ot_block INTEGER NOT NULL DEFAULT 1, ot_year_cap INTEGER NOT NULL DEFAULT 200, backdate_days INTEGER NOT NULL DEFAULT 30,
  remind_days INTEGER NOT NULL DEFAULT 2, allow_negative_leave INTEGER NOT NULL DEFAULT 0, old_leave_until TEXT NOT NULL DEFAULT '03-31', updated_at INTEGER NOT NULL DEFAULT 0);

CREATE INDEX IF NOT EXISTS at_plan_legal ON at_shift_plan (legal_id);

CREATE INDEX IF NOT EXISTS at_punch_legal ON at_punches (legal_id, day);

CREATE INDEX IF NOT EXISTS at_punch_user ON at_punches (user_id, day);

CREATE INDEX IF NOT EXISTS at_shift_legal ON at_shifts (legal_id);

CREATE INDEX IF NOT EXISTS hr_con_user ON hr_contracts (user_id);

CREATE INDEX IF NOT EXISTS hr_dep_user ON hr_dependents (user_id);

CREATE UNIQUE INDEX IF NOT EXISTS hr_emp_code ON hr_employees (legal_id, emp_code) WHERE emp_code <> '';

CREATE UNIQUE INDEX IF NOT EXISTS hr_hol_u ON hr_holidays (legal_id, day);

CREATE UNIQUE INDEX IF NOT EXISTS hr_ledger_grant ON hr_leave_ledger (legal_id, user_id, year) WHERE kind = 'grant';

CREATE INDEX IF NOT EXISTS hr_ledger_user ON hr_leave_ledger (user_id, year);

CREATE INDEX IF NOT EXISTS hr_log_at ON hr_access_log (at);

CREATE INDEX IF NOT EXISTS hr_mark_legal ON hr_day_marks (legal_id, day);

CREATE INDEX IF NOT EXISTS hr_mark_req ON hr_day_marks (request_id);

CREATE INDEX IF NOT EXISTS hr_mark_user ON hr_day_marks (user_id, day);

CREATE INDEX IF NOT EXISTS hr_req_legal ON hr_requests (legal_id, status, from_day);

CREATE INDEX IF NOT EXISTS hr_req_subject ON hr_requests (subject_user_id, status);

CREATE INDEX IF NOT EXISTS hr_req_task ON hr_requests (task_id);

CREATE INDEX IF NOT EXISTS hr_reqlog_req ON hr_request_log (request_id);

CREATE INDEX IF NOT EXISTS hr_reqsign_req ON hr_request_signs (request_id);
