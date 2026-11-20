-- snapshot-finance.sql — cấu trúc finance.db xuất bằng "node export-schema.js" (Lần 350). KHÔNG sửa tay; chỉ nạp khi CSDL còn trống.

CREATE TABLE IF NOT EXISTS fin_access (
  user_id     INTEGER PRIMARY KEY,
  status      TEXT NOT NULL CHECK (status IN ('pending', 'active', 'rejected', 'off', 'revoked')),
  requested_at INTEGER, decided_at INTEGER, decided_by INTEGER, updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fin_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, last4 TEXT NOT NULL DEFAULT '', color TEXT NOT NULL,
  opening INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
, kind TEXT NOT NULL DEFAULT 'bank');

CREATE TABLE IF NOT EXISTS fin_budgets (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, category_id INTEGER NOT NULL, month TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL, UNIQUE (user_id, category_id, month));

CREATE TABLE IF NOT EXISTS fin_cat_accounts (category_id INTEGER NOT NULL, account_id INTEGER NOT NULL, PRIMARY KEY (category_id, account_id));

CREATE TABLE IF NOT EXISTS fin_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, account_id INTEGER NOT NULL, name TEXT NOT NULL, icon TEXT NOT NULL, color TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS fin_goals (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, target INTEGER NOT NULL, deadline TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS fin_invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, place TEXT NOT NULL DEFAULT '', day TEXT NOT NULL, tm TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fin_loan_pay (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, loan_id INTEGER NOT NULL, amount INTEGER NOT NULL, day TEXT NOT NULL, tx_id INTEGER, created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS fin_loans (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, dir TEXT NOT NULL CHECK (dir IN ('owe', 'owed')), person TEXT NOT NULL, principal INTEGER NOT NULL, day TEXT NOT NULL, due TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', tx_id INTEGER, created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS fin_profile (user_id INTEGER PRIMARY KEY, seeded_at INTEGER);

CREATE TABLE IF NOT EXISTS fin_recurring (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, amount INTEGER NOT NULL, account_id INTEGER NOT NULL, category_id INTEGER, place TEXT NOT NULL DEFAULT '',
  freq TEXT NOT NULL CHECK (freq IN ('week', 'month', 'year')), start_day TEXT NOT NULL, end_day TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT 'confirm', active INTEGER NOT NULL DEFAULT 1,
  last_done TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fin_save (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, account_id INTEGER NOT NULL, goal_id INTEGER, amount INTEGER NOT NULL, day TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS fin_sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, name TEXT NOT NULL, icon TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS fin_tx (
  id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('out', 'in', 'move', 'adjust')),
  amount INTEGER NOT NULL, day TEXT NOT NULL, account_id INTEGER NOT NULL, to_account_id INTEGER, category_id INTEGER, source_id INTEGER,
  note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
, quantity REAL NOT NULL DEFAULT 1, place TEXT NOT NULL DEFAULT '', tm TEXT NOT NULL DEFAULT '', invoice_id INTEGER);

CREATE INDEX IF NOT EXISTS fin_acc_user ON fin_accounts (user_id);

CREATE INDEX IF NOT EXISTS fin_inv_user_day ON fin_invoices (user_id, day);

CREATE INDEX IF NOT EXISTS fin_loan_user ON fin_loans (user_id);

CREATE INDEX IF NOT EXISTS fin_rec_user ON fin_recurring (user_id);

CREATE INDEX IF NOT EXISTS fin_save_user ON fin_save (user_id, account_id);

CREATE INDEX IF NOT EXISTS fin_tx_inv ON fin_tx (invoice_id);

CREATE INDEX IF NOT EXISTS fin_tx_user_day ON fin_tx (user_id, day);
