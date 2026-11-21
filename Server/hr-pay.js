// server/hr-pay.js — QLNS đợt 3: TIỀN LƯƠNG. Thiết kế: project note/DESIGN-nhan-su.md mục 6, 7, 10. API /api/hr/pay/* (khoá hr_pay của tổ chức).
// Hồ sơ lương + mức lương có hiệu lực theo ngày + khoản lương + bảng tỷ lệ / mức có hiệu lực theo ngày (pr_rates) + kỳ lương (Nháp → Đã tính → Chờ duyệt → Đã duyệt = KHOÁ → Đã chi trả) + phiếu lương + bảng lương Excel + file chuyển khoản.
// Phép tính nằm ở hr-pay-calc.js (hàm thuần, kiểm bằng bộ phiếu mẫu tính tay). Đầu vào công lấy từ bảng công (hr-att.js: ca + lần chấm + dấu ngày của đơn đã duyệt).
// Quyền: Kế toán lương ('payroll') tính + sửa hồ sơ lương; Duyệt lương ('approver') duyệt / trả lại; NGƯỜI TÍNH ≠ NGƯỜI DUYỆT; Nhân sự KHÔNG xem số tiền; nhân viên xem phiếu của mình; root xem (không sửa số). Mỗi lần xem lương người khác ghi nhật ký xem.
// Không "phạt tiền" (Điều 127): chỉ trừ theo công thực tế, thưởng có điều kiện, bồi thường thiệt hại ≤ 30 % (Điều 102). Không KPI, không xếp hạng.
'use strict';
const HR = require('./hr'), auth = require('./auth'), { adb } = auth, calc = require('./hr-pay-calc');
const { hdb, fail, txt, day, todayIso } = HR;

hdb.exec(`
CREATE TABLE IF NOT EXISTS pr_settings (legal_id INTEGER PRIMARY KEY, region INTEGER NOT NULL DEFAULT 2, std_mode TEXT NOT NULL DEFAULT 'calendar', std_fixed REAL NOT NULL DEFAULT 26, ot_normal INTEGER NOT NULL DEFAULT 150, ot_weekend INTEGER NOT NULL DEFAULT 200, ot_holiday INTEGER NOT NULL DEFAULT 300,
  night_add INTEGER NOT NULL DEFAULT 30, night_ot_add INTEGER NOT NULL DEFAULT 20, comp_cap INTEGER NOT NULL DEFAULT 30, ins_skip_days INTEGER NOT NULL DEFAULT 14, work_source TEXT NOT NULL DEFAULT 'auto', bank_cols TEXT NOT NULL DEFAULT 'stt,account,name,bank,amount,memo', updated_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS pr_rates (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL DEFAULT 0, key TEXT NOT NULL, valid_from TEXT NOT NULL, value TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_by INTEGER, created_at INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS pr_rates_u ON pr_rates (legal_id, key, valid_from);
CREATE TABLE IF NOT EXISTS pr_profile (user_id INTEGER PRIMARY KEY, legal_id INTEGER NOT NULL, bank_name TEXT NOT NULL DEFAULT '', bank_account TEXT NOT NULL DEFAULT '', bank_holder TEXT NOT NULL DEFAULT '', insured TEXT NOT NULL DEFAULT 'auto', tax_mode TEXT NOT NULL DEFAULT 'auto', commit08 INTEGER NOT NULL DEFAULT 0, updated_by INTEGER, updated_at INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS pr_salary (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, legal_id INTEGER NOT NULL, effective_from TEXT NOT NULL, base INTEGER NOT NULL, insurance_base INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'month', note TEXT NOT NULL DEFAULT '', created_by INTEGER, created_at INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS pr_salary_u ON pr_salary (user_id, effective_from);
CREATE TABLE IF NOT EXISTS pr_items (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, code TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'income', calc TEXT NOT NULL DEFAULT 'fixed', amount INTEGER NOT NULL DEFAULT 0, pct REAL NOT NULL DEFAULT 0,
  taxable TEXT NOT NULL DEFAULT 'yes', exempt_cap INTEGER NOT NULL DEFAULT 0, in_ins INTEGER NOT NULL DEFAULT 0, comp INTEGER NOT NULL DEFAULT 0, cond_absent_max INTEGER, cond_late_max INTEGER, cond_unpaid_max INTEGER, from_month TEXT NOT NULL DEFAULT '', to_month TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT 'assigned', active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0, system INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS pr_items_u ON pr_items (legal_id, code);
CREATE TABLE IF NOT EXISTS pr_emp_items (user_id INTEGER NOT NULL, item_id INTEGER NOT NULL, amount INTEGER, excluded INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, item_id));
CREATE TABLE IF NOT EXISTS pr_inputs (legal_id INTEGER NOT NULL, month TEXT NOT NULL, user_id INTEGER NOT NULL, item_id INTEGER NOT NULL, amount INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', by_user INTEGER, at INTEGER NOT NULL, PRIMARY KEY (legal_id, month, user_id, item_id));
CREATE TABLE IF NOT EXISTS pr_periods (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, month TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft', calc_no INTEGER NOT NULL DEFAULT 0, calc_by INTEGER, calc_at INTEGER, submitted_by INTEGER, submitted_at INTEGER,
  approved_by INTEGER, approved_at INTEGER, paid_by INTEGER, paid_at INTEGER, return_note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS pr_periods_u ON pr_periods (legal_id, month);
CREATE TABLE IF NOT EXISTS pr_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, period_id INTEGER NOT NULL, calc_no INTEGER NOT NULL, user_id INTEGER NOT NULL, gross INTEGER NOT NULL, ins_emp INTEGER NOT NULL, tax INTEGER NOT NULL, deduct INTEGER NOT NULL, net INTEGER NOT NULL, ins_er INTEGER NOT NULL, cost INTEGER NOT NULL, work REAL NOT NULL DEFAULT 0, std REAL NOT NULL DEFAULT 0, warns INTEGER NOT NULL DEFAULT 0, detail TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS pr_lines_p ON pr_lines (period_id, calc_no);
CREATE INDEX IF NOT EXISTS pr_lines_u ON pr_lines (user_id);
CREATE TABLE IF NOT EXISTS pr_fin_link (user_id INTEGER NOT NULL, period_id INTEGER NOT NULL, tx_id INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, period_id));
CREATE TABLE IF NOT EXISTS pr_adjustments (id INTEGER PRIMARY KEY AUTOINCREMENT, legal_id INTEGER NOT NULL, user_id INTEGER NOT NULL, apply_month TEXT NOT NULL, amount INTEGER NOT NULL, taxable INTEGER NOT NULL DEFAULT 1, reason TEXT NOT NULL, created_by INTEGER, created_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', applied_period INTEGER);
`);

// ===== Bảng tỷ lệ và mức có hiệu lực theo ngày (nạp sẵn theo văn bản đang hiệu lực 21/11/2026; kế toán đối chiếu và thêm dòng mới khi luật đổi — kỳ cũ giữ đúng số cũ) =====
const B5 = JSON.stringify([{ upto: 10e6, bp: 500 }, { upto: 30e6, bp: 1000 }, { upto: 60e6, bp: 2000 }, { upto: 100e6, bp: 3000 }, { upto: null, bp: 3500 }]);
const B7 = JSON.stringify([{ upto: 5e6, bp: 500 }, { upto: 10e6, bp: 1000 }, { upto: 18e6, bp: 1500 }, { upto: 32e6, bp: 2000 }, { upto: 52e6, bp: 2500 }, { upto: 80e6, bp: 3000 }, { upto: null, bp: 3500 }]);
const SEED = [
  ['emp_bhxh_bp', '2020-01-01', 800, 'BHXH người lao động 8%'], ['emp_bhyt_bp', '2020-01-01', 150, 'BHYT người lao động 1,5%'], ['emp_bhtn_bp', '2020-01-01', 100, 'BHTN người lao động 1%'],
  ['er_bhxh_bp', '2020-01-01', 1750, 'BHXH doanh nghiệp 17,5% (gồm hưu trí – tử tuất 14%, ốm đau – thai sản 3%, …)'], ['er_bhyt_bp', '2020-01-01', 300, 'BHYT doanh nghiệp 3%'], ['er_bhtn_bp', '2020-01-01', 100, 'BHTN doanh nghiệp 1%'], ['er_tnld_bp', '2020-01-01', 50, 'BH tai nạn lao động – bệnh nghề nghiệp 0,5%'],
  ['union_bp', '2020-01-01', 200, 'Kinh phí công đoàn doanh nghiệp 2% (trên quỹ lương đóng BHXH)'],
  ['base_salary', '2023-07-01', 1800000, 'Lương cơ sở'], ['base_salary', '2024-07-01', 2340000, 'Lương cơ sở (Nghị định 73/2024)'], ['base_salary', '2026-07-01', 2530000, 'Lương cơ sở từ 01/07/2026 (Nghị định 161/2026/NĐ-CP) — cần kế toán đối chiếu'],
  ['min_wage_1', '2022-07-01', 4680000, 'Lương tối thiểu vùng I'], ['min_wage_2', '2022-07-01', 4160000, 'Vùng II'], ['min_wage_3', '2022-07-01', 3640000, 'Vùng III'], ['min_wage_4', '2022-07-01', 3250000, 'Vùng IV'],
  ['min_wage_1', '2024-07-01', 4960000, 'Lương tối thiểu vùng I (Nghị định 74/2024)'], ['min_wage_2', '2024-07-01', 4410000, 'Vùng II'], ['min_wage_3', '2024-07-01', 3860000, 'Vùng III'], ['min_wage_4', '2024-07-01', 3450000, 'Vùng IV'],
  ['min_wage_1', '2026-01-01', 5310000, 'Lương tối thiểu vùng I từ 01/01/2026 (Nghị định 293/2025/NĐ-CP) — cần kế toán đối chiếu'], ['min_wage_2', '2026-01-01', 4730000, 'Vùng II'], ['min_wage_3', '2026-01-01', 4140000, 'Vùng III'], ['min_wage_4', '2026-01-01', 3700000, 'Vùng IV'],
  ['tax_brackets', '2020-07-01', B7, 'Biểu thuế luỹ tiến 7 bậc (đến hết kỳ tính thuế 2025)'], ['ded_self', '2020-07-01', 11000000, 'Giảm trừ bản thân 11 triệu / tháng'], ['ded_dep', '2020-07-01', 4400000, 'Giảm trừ mỗi người phụ thuộc 4,4 triệu / tháng'],
  ['tax_brackets', '2026-01-01', B5, 'Biểu thuế luỹ tiến 5 bậc (Luật Thuế TNCN số 109/2025/QH15, áp dụng thu nhập tiền lương từ kỳ tính thuế 2026) — cần kế toán đối chiếu'], ['ded_self', '2026-01-01', 15500000, 'Giảm trừ bản thân 15,5 triệu / tháng (Nghị quyết 110/2025/UBTVQH15)'], ['ded_dep', '2026-01-01', 6200000, 'Giảm trừ mỗi người phụ thuộc 6,2 triệu / tháng'],
  ['trip_day', '2020-01-01', 0, 'Công tác phí: phụ cấp lưu trú mỗi ngày công tác — theo quy chế của đơn vị (0 = không chi). Đơn vị đặt mức riêng ở Cấu hình lương'], ['trip_night', '2020-01-01', 0, 'Công tác phí: tiền chỗ ở khoán mỗi đêm — theo quy chế của đơn vị (0 = không chi)'],
  ['flat_bp', '2020-01-01', 1000, 'Khấu trừ thời vụ / cộng tác viên 10%'], ['flat_threshold', '2020-01-01', 2000000, 'Ngưỡng khấu trừ mỗi lần chi trả: từ 2.000.000 đồng']
];
function seedRates() { const ins = hdb.prepare("INSERT OR IGNORE INTO pr_rates (legal_id, key, valid_from, value, note, created_at) VALUES (0,?,?,?,?,?)"); const now = Date.now(); for (const [k, d, v, n] of SEED) ins.run(k, d, String(v), n, now); }
seedRates();
const RATE_KEYS = [...new Set(SEED.map(x => x[0]))];
const RATE_LABEL = { emp_bhxh_bp: 'BHXH – người lao động (điểm cơ bản, 800 = 8%)', emp_bhyt_bp: 'BHYT – người lao động', emp_bhtn_bp: 'BHTN – người lao động', er_bhxh_bp: 'BHXH – doanh nghiệp', er_bhyt_bp: 'BHYT – doanh nghiệp', er_bhtn_bp: 'BHTN – doanh nghiệp', er_tnld_bp: 'BH tai nạn lao động – doanh nghiệp', union_bp: 'Kinh phí công đoàn – doanh nghiệp',
  base_salary: 'Lương cơ sở (trần BHXH / BHYT = 20 lần)', min_wage_1: 'Lương tối thiểu vùng I (sàn BH; trần BHTN = 20 lần)', min_wage_2: 'Lương tối thiểu vùng II', min_wage_3: 'Lương tối thiểu vùng III', min_wage_4: 'Lương tối thiểu vùng IV', tax_brackets: 'Biểu thuế luỹ tiến (JSON)', ded_self: 'Giảm trừ bản thân / tháng', ded_dep: 'Giảm trừ mỗi người phụ thuộc / tháng', trip_day: 'Công tác phí: phụ cấp lưu trú / ngày (đồng)', trip_night: 'Công tác phí: chỗ ở khoán / đêm (đồng)', flat_bp: 'Khấu trừ thuế thời vụ (điểm cơ bản)', flat_threshold: 'Ngưỡng khấu trừ thời vụ' };
/** Giá trị của mức `key` có hiệu lực vào ngày `date` cho pháp nhân L: dòng có ngày hiệu lực mới nhất (≤ date), cùng ngày thì dòng riêng của pháp nhân thắng dòng chung hệ thống */
function rateAt(L, key, date) { const r = hdb.prepare('SELECT value FROM pr_rates WHERE key = ? AND valid_from <= ? AND legal_id IN (?, 0) ORDER BY valid_from DESC, legal_id DESC LIMIT 1').get(key, date, L); return r ? r.value : null; }
function ratesFor(L, month, region) {
  const d = month + '-01', n = k => { const v = rateAt(L, k, d); if (v == null) throw fail(`Thiếu mức "${RATE_LABEL[k] || k}" có hiệu lực từ trước ${month}. Hãy thêm ở Cấu hình lương › Mức luật.`); return +v; };
  return { ins_emp: { xh: n('emp_bhxh_bp'), yt: n('emp_bhyt_bp'), tn: n('emp_bhtn_bp') }, ins_er: { xh: n('er_bhxh_bp'), yt: n('er_bhyt_bp'), tn: n('er_bhtn_bp'), tnld: n('er_tnld_bp') }, union: n('union_bp'), base_salary: n('base_salary'), min_wage: n('min_wage_' + region),
    ded_self: n('ded_self'), ded_dep: n('ded_dep'), brackets: JSON.parse(rateAt(L, 'tax_brackets', d) || '[]'), flat: { bp: n('flat_bp'), threshold: n('flat_threshold') } };
}

// ===== Cấu hình theo pháp nhân =====
const SET_DEFAULT = { region: 2, std_mode: 'calendar', std_fixed: 26, ot_normal: 150, ot_weekend: 200, ot_holiday: 300, night_add: 30, night_ot_add: 20, comp_cap: 30, ins_skip_days: 14, work_source: 'auto', bank_cols: 'stt,account,name,bank,amount,memo' };
const settingsOf = L => ({ ...SET_DEFAULT, ...(hdb.prepare('SELECT * FROM pr_settings WHERE legal_id = ?').get(L) || {}) });
const BANK_COLS = { stt: 'STT', code: 'Mã nhân viên', account: 'Số tài khoản', name: 'Tên người thụ hưởng', bank: 'Ngân hàng', amount: 'Số tiền', memo: 'Nội dung' };
function putSettings(L, d) {
  const s = settingsOf(L), int = (v, lo, hi, def) => Math.max(lo, Math.min(hi, Math.floor(+v) || def));
  if (d.region !== undefined) s.region = int(d.region, 1, 4, 2); if (d.std_mode !== undefined) s.std_mode = d.std_mode === 'fixed' ? 'fixed' : 'calendar'; if (d.std_fixed !== undefined) s.std_fixed = Math.max(1, Math.min(31, +String(d.std_fixed).replace(',', '.') || 26));
  for (const k of ['ot_normal', 'ot_weekend', 'ot_holiday']) if (d[k] !== undefined) s[k] = int(d[k], 100, 1000, SET_DEFAULT[k]);
  if (d.night_add !== undefined) s.night_add = int(d.night_add, 0, 200, 30); if (d.night_ot_add !== undefined) s.night_ot_add = int(d.night_ot_add, 0, 200, 20); if (d.comp_cap !== undefined) s.comp_cap = int(d.comp_cap, 0, 30, 30); if (d.ins_skip_days !== undefined) s.ins_skip_days = int(d.ins_skip_days, 0, 31, 14);
  if (d.work_source !== undefined) s.work_source = ['auto', 'attendance', 'assume'].includes(d.work_source) ? d.work_source : 'auto';
  if (d.bank_cols !== undefined) { const cols = String(d.bank_cols).split(',').map(x => x.trim()).filter(x => BANK_COLS[x]); if (!cols.length) throw fail('Chọn ít nhất một cột cho file ngân hàng.'); s.bank_cols = cols.join(','); }
  if (s.ot_normal < 150 || s.ot_weekend < 200 || s.ot_holiday < 300) throw fail('Hệ số làm thêm giờ không được thấp hơn mức tối thiểu của Bộ luật Lao động (150% / 200% / 300%).');
  hdb.prepare(`INSERT INTO pr_settings (legal_id, region, std_mode, std_fixed, ot_normal, ot_weekend, ot_holiday, night_add, night_ot_add, comp_cap, ins_skip_days, work_source, bank_cols, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (legal_id) DO UPDATE SET region = excluded.region, std_mode = excluded.std_mode, std_fixed = excluded.std_fixed, ot_normal = excluded.ot_normal, ot_weekend = excluded.ot_weekend, ot_holiday = excluded.ot_holiday, night_add = excluded.night_add, night_ot_add = excluded.night_ot_add, comp_cap = excluded.comp_cap, ins_skip_days = excluded.ins_skip_days, work_source = excluded.work_source, bank_cols = excluded.bank_cols, updated_at = excluded.updated_at`)
    .run(L, s.region, s.std_mode, s.std_fixed, s.ot_normal, s.ot_weekend, s.ot_holiday, s.night_add, s.night_ot_add, s.comp_cap, s.ins_skip_days, s.work_source, s.bank_cols, Date.now());
  return settingsOf(L);
}

// ===== Khoản lương dựng sẵn (kế toán sửa tên / mức / tắt) =====
const ITEM_SEED = [
  ['AN', 'Phụ cấp ăn ca', 'income', 'fixed', 0, 0, 'cap', 730000, 0, 0, null, null, 'assigned'], ['XE', 'Phụ cấp xăng xe', 'income', 'fixed', 0, 0, 'yes', 0, 0, 0, null, null, 'assigned'], ['DT', 'Phụ cấp điện thoại', 'income', 'fixed', 0, 0, 'yes', 0, 0, 0, null, null, 'assigned'],
  ['TN', 'Phụ cấp trách nhiệm', 'income', 'fixed', 0, 0, 'yes', 0, 1, 0, null, null, 'assigned'], ['TNIEN', 'Phụ cấp thâm niên (% lương)', 'income', 'pct_base', 0, 0, 'yes', 0, 1, 0, null, null, 'assigned'],
  ['CC', 'Thưởng chuyên cần', 'income', 'fixed', 0, 0, 'yes', 0, 0, 0, 0, 2, 'assigned'], ['LT', 'Thưởng lễ, tết', 'income', 'manual', 0, 0, 'yes', 0, 0, 0, null, null, 'assigned'],
  ['TU', 'Tạm ứng', 'deduct', 'manual', 0, 0, 'no', 0, 0, 0, null, null, 'assigned'], ['BT', 'Bồi thường thiệt hại (có biên bản, tối đa 30%)', 'deduct', 'manual', 0, 0, 'no', 0, 0, 1, null, null, 'assigned']
];
function ensureItems(L) {
  if (hdb.prepare('SELECT 1 FROM pr_items WHERE legal_id = ? LIMIT 1').get(L)) return;
  const ins = hdb.prepare("INSERT OR IGNORE INTO pr_items (legal_id, code, name, type, calc, amount, pct, taxable, exempt_cap, in_ins, comp, cond_absent_max, cond_late_max, scope, sort, system) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)");
  ITEM_SEED.forEach((x, i) => ins.run(L, x[0], x[1], x[2], x[3], x[4], x[5], x[6], x[7], x[8], x[9], x[10], x[11], x[12], i));
}
function itemBody(d, cur) {
  const name = txt(d.name ?? (cur && cur.name), 80); if (!name) throw fail('Hãy nhập tên khoản.');
  const code = cur ? cur.code : txt(d.code, 12).toUpperCase().replace(/[^A-Z0-9_]/g, ''); if (!code) throw fail('Hãy nhập mã khoản (chữ in hoa / số).');
  const type = (d.type ?? (cur && cur.type)) === 'deduct' ? 'deduct' : 'income', calcK = ['fixed', 'by_work', 'pct_base', 'manual'].includes(d.calc ?? (cur && cur.calc)) ? (d.calc ?? cur.calc) : 'fixed';
  const taxable = ['yes', 'no', 'cap'].includes(d.taxable ?? (cur && cur.taxable)) ? (d.taxable ?? cur.taxable) : 'yes', num = (v, def = 0) => Math.max(0, Math.round(+String(v ?? def).replace(/[.\s]/g, '').replace(',', '.') || 0));
  const mo = v => { v = String(v ?? '').trim(); return /^\d{4}-\d{2}$/.test(v) ? v : ''; }, cap = v => v === '' || v == null ? null : Math.max(0, Math.floor(+v) || 0);
  const comp = type === 'deduct' && (d.comp ?? (cur && cur.comp)) ? 1 : 0;
  return { code, name, type, calc: calcK, amount: num(d.amount ?? (cur && cur.amount)), pct: Math.max(0, Math.min(1000, +String(d.pct ?? (cur && cur.pct) ?? 0).replace(',', '.') || 0)), taxable: type === 'deduct' ? 'no' : taxable, exempt_cap: num(d.exempt_cap ?? (cur && cur.exempt_cap)), in_ins: type === 'income' && (d.in_ins ?? (cur && cur.in_ins)) ? 1 : 0, comp,
    cond_absent_max: type === 'income' ? cap(d.cond_absent_max ?? (cur && cur.cond_absent_max)) : null, cond_late_max: type === 'income' ? cap(d.cond_late_max ?? (cur && cur.cond_late_max)) : null, cond_unpaid_max: type === 'income' ? cap(d.cond_unpaid_max ?? (cur && cur.cond_unpaid_max)) : null,
    from_month: mo(d.from_month ?? (cur && cur.from_month)), to_month: mo(d.to_month ?? (cur && cur.to_month)), scope: (d.scope ?? (cur && cur.scope)) === 'all' ? 'all' : 'assigned', active: (d.active ?? (cur ? cur.active : 1)) ? 1 : 0 };
}

// ===== Đầu vào của một người cho một tháng =====
const monthRange = mo => [mo + '-01', calc.lastDay(mo)];
const userRow = id => adb.prepare('SELECT id, username, full_name, position, role, active, department_id, org_id FROM users WHERE id = ?').get(id) || null;
const nameOf = id => { const r = userRow(id); return r ? r.full_name || r.username : '#' + id; };
const fmtM = mo => mo.slice(5) + '/' + mo.slice(0, 4);
const salariesOf = uid => hdb.prepare('SELECT effective_from AS "from", base, insurance_base AS ins_base, kind FROM pr_salary WHERE user_id = ? ORDER BY effective_from').all(uid).map(s => ({ ...s, ins_base: s.ins_base || s.base }));
const profileOf = uid => hdb.prepare('SELECT * FROM pr_profile WHERE user_id = ?').get(uid) || { insured: 'auto', tax_mode: 'auto', commit08: 0, bank_name: '', bank_account: '', bank_holder: '' };
function contractAt(uid, end) { return hdb.prepare("SELECT * FROM hr_contracts WHERE user_id = ? AND (start_day = '' OR start_day <= ?) ORDER BY CASE WHEN start_day = '' THEN 1 ELSE 0 END, start_day DESC, id DESC LIMIT 1").get(uid, end) || null; }
const dependentsAt = (uid, mo) => hdb.prepare("SELECT COUNT(*) AS c FROM hr_dependents WHERE user_id = ? AND (from_month = '' OR from_month <= ?) AND (to_month = '' OR to_month >= ?)").get(uid, mo, mo).c;
const INSURED_KINDS = ['Không xác định thời hạn', 'Xác định thời hạn'], FLAT_KINDS = ['Thời vụ', 'Cộng tác viên'];

/** Tính cả kỳ: trả { lines: [{ emp, result }], skipped: [{ user_id, name, why }] } — không ghi gì vào CSDL */
function computeAll(L, month) {
  const att = require('./hr-att'), st = settingsOf(L), rates = ratesFor(L, month, st.region), [from, to] = monthRange(month);
  const emps = hdb.prepare('SELECT * FROM hr_employees WHERE legal_id = ?').all(L).filter(e => (!e.join_day || e.join_day <= to) && (e.status !== 'Đã nghỉ' || (e.leave_day && e.leave_day >= from)) && (!e.leave_day || e.leave_day >= from));
  const sheet = att.buildSheet(L, month, emps.map(e => ({ id: e.user_id, prof: e })));
  const byUser = new Map(sheet.items.map(i => [i.user_id, i])), hasPunch = !!hdb.prepare('SELECT 1 FROM at_punches WHERE legal_id = ? AND day >= ? AND day <= ? LIMIT 1').get(L, from, to);
  const assume = st.work_source === 'assume' || (st.work_source === 'auto' && !hasPunch);
  ensureItems(L);
  const items = hdb.prepare("SELECT * FROM pr_items WHERE legal_id = ? AND active = 1 AND (from_month = '' OR from_month <= ?) AND (to_month = '' OR to_month >= ?) ORDER BY sort, id").all(L, month, month);
  const lines = [], skipped = [], warnAll = [];
  if (!sheet.locked) warnAll.push(`Bảng công tháng ${fmtM(month)} chưa chốt: số công có thể còn thay đổi.`);
  if (assume) warnAll.push('Đơn vị không dùng chấm công trong tháng này: coi như đi làm đủ các ngày làm việc, trừ ngày có đơn nghỉ.');
  for (const e of emps) {
    const u = userRow(e.user_id), name = u ? u.full_name || u.username : '#' + e.user_id, sal = salariesOf(e.user_id), it = byUser.get(e.user_id);
    if (!sal.length || sal[0].from > to) { skipped.push({ user_id: e.user_id, name, why: 'Chưa có mức lương' }); continue; }
    const days = it.days.filter(d => !d.out).map(d => ({ day: d.day, work: assume && d.flags.includes('absent') ? 1 : d.work })), s = it.sum;
    const std = st.std_mode === 'fixed' ? st.std_fixed : s.std_full; if (!(std > 0)) { skipped.push({ user_id: e.user_id, name, why: 'Không có ngày làm việc trong tháng (kiểm tra lịch ca)' }); continue; }
    const ct = contractAt(e.user_id, to), pf = profileOf(e.user_id), extra = [];
    const insured = pf.insured === 'yes' ? true : pf.insured === 'no' ? false : (ct ? INSURED_KINDS.includes(ct.kind) : true), mode = pf.tax_mode !== 'auto' ? pf.tax_mode : (ct && FLAT_KINDS.includes(ct.kind) ? 'flat' : 'progressive');
    if (!ct) extra.push('Chưa có hợp đồng: coi như hợp đồng lao động, có đóng bảo hiểm và tính thuế luỹ tiến.');
    const asg = new Map(hdb.prepare('SELECT * FROM pr_emp_items WHERE user_id = ?').all(e.user_id).map(x => [x.item_id, x])), inp = new Map(hdb.prepare('SELECT item_id, amount FROM pr_inputs WHERE legal_id = ? AND month = ? AND user_id = ?').all(L, month, e.user_id).map(x => [x.item_id, x.amount]));
    const mine = [];
    for (const x of items) {
      const a = asg.get(x.id); if (a && a.excluded) continue; if (!a && x.scope !== 'all' && !(x.calc === 'manual' && inp.has(x.id))) continue;   // khoản nhập tay có số của kỳ này thì tính dù chưa gán trước
      const amount = x.calc === 'manual' ? (inp.has(x.id) ? inp.get(x.id) : 0) : (a && a.amount != null ? a.amount : x.amount);
      mine.push({ code: x.code, name: x.name, type: x.type, calc: x.calc, amount, pct: x.calc === 'pct_base' ? (a && a.amount != null ? a.amount / 100 : x.pct) : 0, taxable: x.taxable, cap: x.exempt_cap, in_ins: x.in_ins, comp: x.comp, cond: { absent_max: x.cond_absent_max, late_max: x.cond_late_max, unpaid_max: x.cond_unpaid_max } });
    }
    // công tác phí: ngày công tác (dấu "trip" đã duyệt) × phụ cấp lưu trú + số đêm trong tháng × chỗ ở khoán; không chịu thuế (theo quy chế đơn vị)
    { const dRate = +(rateAt(L, 'trip_day', month + '-01') || 0), nRate = +(rateAt(L, 'trip_night', month + '-01') || 0);
      if (dRate > 0 || nRate > 0) {
        const tr = hdb.prepare("SELECT m.day, r.from_day, r.to_day, r.id AS rid FROM hr_day_marks m JOIN hr_requests r ON r.id = m.request_id WHERE m.user_id = ? AND m.kind = 'trip' AND m.day >= ? AND m.day <= ?").all(e.user_id, from, to), tdays = tr.length, seen = new Set(); let nights = 0;
        for (const x of tr) { if (seen.has(x.rid)) continue; seen.add(x.rid); for (let d = x.from_day, g = 0; d < x.to_day && g < 400; d = HR.addDays(d, 1), g++) if (d >= from && d <= to) nights++; }
        const amt = tdays * dRate + nights * nRate; if (amt > 0) mine.push({ code: 'CTP', name: `Công tác phí (${tdays} ngày, ${nights} đêm)`, type: 'income', calc: 'fixed', amount: amt, taxable: 'no', cap: 0, in_ins: 0, comp: 0, cond: {} });
      } }
    const ot = days.length ? it.days.filter(d => d.ot && d.ot.counted > 0).map(d => ({ day: d.day, type: d.ot.type, hours: d.ot.counted, night: d.ot.night || 0 })) : [];
    const adj = hdb.prepare("SELECT id, amount, taxable, reason FROM pr_adjustments WHERE legal_id = ? AND user_id = ? AND apply_month <= ? AND status = 'pending'").all(L, e.user_id, month);
    let res; try {
      res = calc.calcPayslip({ month, std, days, salaries: sal, items: mine, ot, adjustments: adj, stats: { absent: s.absent, late_count: s.late_count, unpaid: s.leave_unpaid }, person: { insured, tax_mode: mode, dependents: dependentsAt(e.user_id, month), commit08: !!pf.commit08 },
        cfg: { ot_normal: st.ot_normal, ot_weekend: st.ot_weekend, ot_holiday: st.ot_holiday, night_add: st.night_add, night_ot_add: st.night_ot_add, comp_cap: st.comp_cap, ins_skip_unpaid_days: st.ins_skip_days }, rates });
    } catch (err) { skipped.push({ user_id: e.user_id, name, why: 'Lỗi tính: ' + err.message }); continue; }
    if (res.error) { skipped.push({ user_id: e.user_id, name, why: res.error }); continue; }
    res.warnings.push(...extra); if (s.missing) res.warnings.push(`${s.missing} ngày thiếu một lần chấm công (chưa giải trình) — công đang tính 0 cho các ngày đó.`);
    res.timesheet = { std_full: s.std_full, work: s.work, absent: s.absent, missing: s.missing, late_count: s.late_count, late_min: s.late_min, leave_annual: s.leave_annual, leave_unpaid: s.leave_unpaid, trip: s.trip, ot_counted: s.ot_counted };
    res.adj_ids = adj.map(x => x.id); res.contract = ct ? ct.kind : ''; res.insured = insured;
    lines.push({ emp: e, name, unit: u ? HR.tree().name(u.department_id ?? u.org_id) : '', result: res });
  }
  return { lines, skipped, warnAll, rates, settings: st, locked: sheet.locked };
}

// ===== Kỳ lương =====
const STATUS = { draft: 'Nháp', calculated: 'Đã tính', pending: 'Chờ duyệt', approved: 'Đã duyệt', paid: 'Đã chi trả' };
const getPeriod = id => hdb.prepare('SELECT * FROM pr_periods WHERE id = ?').get(id) || null;
const lastLines = per => hdb.prepare('SELECT * FROM pr_lines WHERE period_id = ? AND calc_no = ? ORDER BY id').all(per.id, per.calc_no);
const tx = fn => { hdb.exec('BEGIN'); try { const r = fn(); hdb.exec('COMMIT'); return r; } catch (e) { try { hdb.exec('ROLLBACK'); } catch { /* đã hoàn */ } throw e; } };
function runCalc(per, u) {
  if (per.status !== 'draft' && per.status !== 'calculated') throw fail('Kỳ lương này đã gửi duyệt hoặc đã khoá, không tính lại được.', 409);
  const all = computeAll(per.legal_id, per.month), no = per.calc_no + 1, now = Date.now();
  tx(() => {
    const ins = hdb.prepare('INSERT INTO pr_lines (period_id, calc_no, user_id, gross, ins_emp, tax, deduct, net, ins_er, cost, work, std, warns, detail) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    for (const l of all.lines) { const r = l.result; ins.run(per.id, no, l.emp.user_id, r.gross, r.ins_emp.total, r.tax, r.deduct_other, r.net, r.ins_er.total, r.cost, r.work, r.std, r.warnings.length, JSON.stringify(r)); }
    hdb.prepare("UPDATE pr_periods SET status = 'calculated', calc_no = ?, calc_by = ?, calc_at = ?, return_note = '' WHERE id = ?").run(no, u.id, now, per.id);
    hdb.prepare('DELETE FROM pr_lines WHERE period_id = ? AND calc_no <= ?').run(per.id, no - 5);   // giữ 5 lần tính gần nhất để so sánh
  });
  return all;
}
/** So sánh lần tính hiện tại với lần trước: những người có thực lĩnh khác */
function compare(per) {
  if (per.calc_no < 2) return { prev: 0, changed: [] };
  const cur = new Map(lastLines(per).map(l => [l.user_id, l])), prev = new Map(hdb.prepare('SELECT * FROM pr_lines WHERE period_id = ? AND calc_no = ?').all(per.id, per.calc_no - 1).map(l => [l.user_id, l])), changed = [];
  for (const id of new Set([...cur.keys(), ...prev.keys()])) { const a = cur.get(id), b = prev.get(id); if (!a || !b || a.net !== b.net || a.gross !== b.gross || a.tax !== b.tax || a.ins_emp !== b.ins_emp) changed.push({ user_id: id, name: nameOf(id), prev: b ? b.net : null, now: a ? a.net : null }); }
  return { prev: per.calc_no - 1, changed };
}
function periodView(c, u, per, full = true) {
  const ls = lastLines(per), tot = ls.reduce((t, l) => ({ gross: t.gross + l.gross, ins_emp: t.ins_emp + l.ins_emp, tax: t.tax + l.tax, deduct: t.deduct + l.deduct, net: t.net + l.net, ins_er: t.ins_er + l.ins_er, cost: t.cost + l.cost }), { gross: 0, ins_emp: 0, tax: 0, deduct: 0, net: 0, ins_er: 0, cost: 0 });
  const o = { id: per.id, legal_id: per.legal_id, month: per.month, status: per.status, status_label: STATUS[per.status], calc_no: per.calc_no, calc_by: per.calc_by ? nameOf(per.calc_by) : '', calc_at: per.calc_at, submitted_by: per.submitted_by ? nameOf(per.submitted_by) : '', submitted_at: per.submitted_at, approved_by: per.approved_by ? nameOf(per.approved_by) : '', approved_at: per.approved_at,
    paid_at: per.paid_at, return_note: per.return_note, people: ls.length, totals: tot, locked: per.status === 'approved' || per.status === 'paid' };
  if (full) {
    const L = c.t ? c.t : HR.tree(); o.lines = ls.map(l => { const d = JSON.parse(l.detail), r = userRow(l.user_id); return { user_id: l.user_id, name: nameOf(l.user_id), unit: r ? L.name(r.department_id ?? r.org_id) : '', code: (hdb.prepare('SELECT emp_code FROM hr_employees WHERE user_id = ?').get(l.user_id) || {}).emp_code || '', work: l.work, std: l.std, gross: l.gross, ins_emp: l.ins_emp, tax: l.tax, deduct: l.deduct, net: l.net, ins_er: l.ins_er, cost: l.cost, warns: l.warns, contract: d.contract, insured: d.insured }; })
      .sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    o.diff = compare(per);
  }
  return o;
}
const logView = (viewer, target, what) => { try { hdb.prepare('INSERT INTO hr_access_log (at, viewer_id, target_id, what) VALUES (?,?,?,?)').run(Date.now(), viewer, target, what); } catch { /* không để lỗi nhật ký chặn việc xem */ } };

// ===== Tổng hợp năm / quyết toán thuế TNCN (Lần 376) =====
/** Từ các kỳ ĐÃ DUYỆT của năm: mỗi người — số tháng, thu nhập, chịu thuế, bảo hiểm, giảm trừ, thuế đã khấu trừ, và quyết toán ước tính (biểu thuế năm = biểu tháng × 12; còn phải nộp / được hoàn). Người khấu trừ cố định 10% (thời vụ) chỉ có số đã khấu trừ */
function yearReport(L, year) {
  const rows = hdb.prepare("SELECT l.*, p.month FROM pr_lines l JOIN pr_periods p ON p.id = l.period_id AND p.calc_no = l.calc_no WHERE p.legal_id = ? AND p.month LIKE ? AND p.status IN ('approved','paid') ORDER BY p.month").all(L, year + '-%');
  const st = settingsOf(L), rates = ratesFor(L, year + '-12', st.region), yb = rates.brackets.map(b => ({ upto: b.upto == null ? null : b.upto * 12, bp: b.bp })), by = new Map();
  for (const l of rows) {
    const d = JSON.parse(l.detail); if (!by.has(l.user_id)) by.set(l.user_id, { user_id: l.user_id, months: 0, gross: 0, taxable: 0, ins_emp: 0, ded: 0, withheld: 0, net: 0, flat: false, dep_months: 0 }); const a = by.get(l.user_id);
    a.months++; a.gross += l.gross; a.taxable += d.taxable; a.ins_emp += l.ins_emp; a.ded += (d.ded_self || 0) + (d.ded_dep || 0); a.withheld += l.tax; a.net += l.net; a.dep_months += d.dependents || 0; if (d.tax_mode === 'flat') a.flat = true;
  }
  const items = [...by.values()].map(a => {
    const emp = hdb.prepare('SELECT emp_code, tax_code FROM hr_employees WHERE user_id = ?').get(a.user_id) || {}, ti = a.flat ? 0 : Math.max(0, a.taxable - a.ins_emp - a.ded), tax = a.flat ? a.withheld : calc.progressiveTax(ti, yb);
    return { ...a, name: nameOf(a.user_id), code: emp.emp_code || '', tax_code: emp.tax_code || '', tax_base: ti, tax_year: tax, settle: a.flat ? 0 : tax - a.withheld };
  }).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  const totals = items.reduce((t, x) => { for (const k of ['gross', 'taxable', 'ins_emp', 'ded', 'withheld', 'tax_year']) t[k] = (t[k] || 0) + x[k]; t.pay = (t.pay || 0) + Math.max(0, x.settle); t.refund = (t.refund || 0) + Math.max(0, -x.settle); return t; }, {});
  return { year, months: [...new Set(rows.map(r => r.month))], items, totals };
}
function yearSheet(rep) {
  const head = ['STT', 'Họ tên', 'Mã NV', 'Mã số thuế', 'Số tháng có lương', 'Tổng thu nhập', 'Thu nhập chịu thuế', 'Bảo hiểm bắt buộc', 'Giảm trừ gia cảnh', 'Thu nhập tính thuế', 'Thuế phải nộp cả năm', 'Thuế đã khấu trừ', 'Còn phải nộp', 'Được hoàn'];
  const rows = rep.items.map((x, i) => [i + 1, x.name, x.code, x.tax_code, x.months, x.gross, x.taxable, x.ins_emp, x.ded, x.tax_base, x.tax_year, x.withheld, Math.max(0, x.settle), Math.max(0, -x.settle)]), t = rep.totals;
  return { name: 'Quyết toán ' + rep.year, head, widths: [6, 24, 12, 14, 10, ...Array(9).fill(16)], rows: [...rows, ['', 'Cộng', '', '', '', t.gross || 0, t.taxable || 0, t.ins_emp || 0, t.ded || 0, '', t.tax_year || 0, t.withheld || 0, t.pay || 0, t.refund || 0]] };
}

// ===== File xuất =====
function sheetOf(per, st) {
  const ls = lastLines(per), codes = new Map(); for (const l of ls) for (const x of JSON.parse(l.detail).lines) if (x.type === 'income' && !['BASE', 'OT', 'ADJ'].includes(x.code) && !codes.has(x.code)) codes.set(x.code, x.name);
  const head = ['STT', 'Họ tên', 'Mã NV', 'Công thực tế', 'Công chuẩn', 'Lương theo công', ...codes.values(), 'Làm thêm giờ', 'Điều chỉnh', 'Tổng thu nhập', 'BHXH', 'BHYT', 'BHTN', 'Thu nhập tính thuế', 'Thuế TNCN', 'Khấu trừ khác', 'Thực lĩnh', 'Doanh nghiệp đóng BH + KPCĐ', 'Chi phí doanh nghiệp'];
  const rows = ls.map((l, i) => { const d = JSON.parse(l.detail), by = code => d.lines.filter(x => x.code === code && x.type === 'income').reduce((s, x) => s + x.amount, 0);
    return [i + 1, nameOf(l.user_id), (hdb.prepare('SELECT emp_code FROM hr_employees WHERE user_id = ?').get(l.user_id) || {}).emp_code || '', d.work, d.std, d.base_pay, ...[...codes.keys()].map(by), d.ot_pay, by('ADJ'), l.gross, d.ins_emp.xh, d.ins_emp.yt, d.ins_emp.tn, d.tax_base, l.tax, l.deduct, l.net, d.ins_er.total, l.cost]; });
  const tot = head.map((h, i) => i < 3 ? (i === 1 ? 'Cộng' : '') : i === 3 || i === 4 ? '' : rows.reduce((s, r) => s + (+r[i] || 0), 0));
  return { name: 'Bảng lương ' + per.month, head, widths: [6, 24, 12, 10, 10, ...head.slice(5).map(() => 16)], rows: [...rows, tot] };
}
function bankSheet(per, st) {
  const cols = st.bank_cols.split(',').filter(x => BANK_COLS[x]), ls = lastLines(per).filter(l => l.net > 0), memo = 'Luong thang ' + fmtM(per.month);
  const rows = ls.map((l, i) => { const pf = profileOf(l.user_id), emp = hdb.prepare('SELECT emp_code FROM hr_employees WHERE user_id = ?').get(l.user_id) || {};
    const v = { stt: i + 1, code: emp.emp_code || '', account: pf.bank_account, name: (pf.bank_holder || nameOf(l.user_id)).toUpperCase(), bank: pf.bank_name, amount: l.net, memo }; return cols.map(k => v[k]); });
  return { name: 'Chuyển khoản ' + per.month, head: cols.map(k => BANK_COLS[k]), widths: cols.map(k => k === 'name' || k === 'memo' ? 28 : 16), rows };
}
function sendXlsx(res, name, sheet) { const buf = require('./xlsx-write').writeXlsx(sheet); res.writeHead(200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}.xlsx"`, 'Cache-Control': 'no-store' }); res.end(buf); return true; }

// ===== API =====
async function handle(c, u, req, p, m, q, ok, readBody, res) {
  const pay = c.root || c.roles.has('payroll'), apr = c.root || c.roles.has('approver'), full = pay || apr;
  const legalFor = d => { const L = c.root ? (+(d && d.legal) || +q.get('legal') || 0) : c.L; if (!L) throw fail('Hãy chọn đơn vị (cơ quan pháp nhân).'); return L; };
  const chat = () => require('./chat'), notify = (id, text) => { try { chat().notify(id, text); } catch { /* bỏ qua */ } };
  const inLegal = (r, L) => r && r.role !== 'root' && HR.rowInfo(c, r).legal === L;
  const needPay = () => { if (!pay) throw fail('Chỉ vai trò Kế toán lương thực hiện được việc này.', 403); };

  if (p === '/api/hr/pay/meta' && m === 'GET') {
    const L = c.root ? (+q.get('legal') || 0) : c.L, st = L ? settingsOf(L) : { ...SET_DEFAULT };
    return ok(200, { payroll: pay, approver: apr, canSee: full, statuses: STATUS, settings: st, rateLabels: RATE_LABEL, bankCols: BANK_COLS, regions: { 1: 'Vùng I', 2: 'Vùng II', 3: 'Vùng III', 4: 'Vùng IV' }, itemCalcs: { fixed: 'Cố định mỗi tháng', by_work: 'Theo công thực tế (số tiền × công / công chuẩn)', pct_base: '% của lương theo công', manual: 'Nhập tay mỗi kỳ' }, taxables: { yes: 'Chịu thuế', no: 'Miễn thuế', cap: 'Miễn thuế đến mức…' } });
  }
  // ----- Phiếu lương của tôi (mọi nhân viên) -----
  if (p === '/api/hr/pay/slips' && m === 'GET') {
    if (c.root) return ok(200, { items: [] });
    const rows = hdb.prepare("SELECT l.*, p.month, p.status, p.approved_at, p.id AS pid FROM pr_lines l JOIN pr_periods p ON p.id = l.period_id AND p.calc_no = l.calc_no WHERE l.user_id = ? AND p.status IN ('approved','paid') ORDER BY p.month DESC LIMIT 36").all(u.id);
    return ok(200, { items: rows.map(l => ({ period_id: l.pid, month: l.month, status: l.status, status_label: STATUS[l.status], net: l.net, gross: l.gross, approved_at: l.approved_at })) });
  }
  // ----- Ghi phiếu lương của chính mình vào Quản lý chi tiêu cá nhân (người dùng tự chọn; chỉ ghi vào sổ của CHÍNH họ) -----
  if (p === '/api/hr/pay/fin-options' && m === 'GET') {
    const fin = require('./finance'); if (c.root || !fin.allowed(u)) return ok(200, { allowed: false }); return ok(200, { allowed: true, ...fin.incomeOptions(u.id) });
  }
  const mtf = p.match(/^\/api\/hr\/pay\/slips\/(\d+)\/to-fin$/);
  if (mtf && m === 'POST') {
    const per = getPeriod(+mtf[1]); if (c.root || !per || per.legal_id !== c.L || !(per.status === 'approved' || per.status === 'paid')) return ok(404, { error: 'Không tìm thấy phiếu lương.' });
    const fin = require('./finance'); if (!fin.allowed(u)) throw fail('Bạn chưa dùng chức năng Quản lý chi tiêu cá nhân (bật ở Cài đặt › Cá nhân hóa).', 403);
    const l = hdb.prepare('SELECT * FROM pr_lines WHERE period_id = ? AND calc_no = ? AND user_id = ?').get(per.id, per.calc_no, u.id); if (!l) return ok(404, { error: 'Không tìm thấy phiếu lương.' });
    if (hdb.prepare('SELECT 1 FROM pr_fin_link WHERE user_id = ? AND period_id = ?').get(u.id, per.id)) throw fail('Phiếu lương tháng này đã được ghi vào Quản lý chi tiêu rồi.', 409);
    if (!(l.net > 0)) throw fail('Thực lĩnh không dương, không có gì để ghi.');
    const d = await readBody(req), when = per.approved_at ? new Date(per.approved_at) : new Date(), pad = n => String(n).padStart(2, '0');
    const id = fin.addIncome(u.id, { account_id: +d.account_id, source_id: +d.source_id || 0, amount: l.net, day: day(d.day) || `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`, note: 'Lương tháng ' + fmtM(per.month) });
    hdb.prepare('INSERT INTO pr_fin_link (user_id, period_id, tx_id, at) VALUES (?,?,?,?)').run(u.id, per.id, id, Date.now()); auth.audit(u, 'hr_pay_to_fin', 'ghi lương ' + per.month + ' vào QLCT của mình', req); return ok(201, { ok: true, tx_id: id });
  }
  if (p === '/api/hr/pay/year/mine' && m === 'GET') {
    if (c.root) return ok(200, { year: 0, item: null }); const y = String(+q.get('year') || new Date().getFullYear()), rep = yearReport(c.L, y), it = rep.items.find(x => x.user_id === u.id) || null;
    const months = hdb.prepare("SELECT l.net, l.gross, l.tax, l.ins_emp, p.month FROM pr_lines l JOIN pr_periods p ON p.id = l.period_id AND p.calc_no = l.calc_no WHERE l.user_id = ? AND p.month LIKE ? AND p.status IN ('approved','paid') ORDER BY p.month").all(u.id, y + '-%');
    return ok(200, { year: +y, item: it, months });
  }
  const ms = p.match(/^\/api\/hr\/pay\/slips\/(\d+)(?:\/(\d+))?$/);
  if (ms && m === 'GET') {
    const per = getPeriod(+ms[1]); if (!per || (!c.root && per.legal_id !== c.L)) return ok(404, { error: 'Không tìm thấy phiếu lương.' });
    const uid = ms[2] ? +ms[2] : u.id, other = uid !== u.id; if (other && !full) return ok(404, { error: 'Không tìm thấy phiếu lương.' });
    if (!other && !(per.status === 'approved' || per.status === 'paid')) return ok(404, { error: 'Không tìm thấy phiếu lương.' });
    const l = hdb.prepare('SELECT * FROM pr_lines WHERE period_id = ? AND calc_no = ? AND user_id = ?').get(per.id, per.calc_no, uid); if (!l) return ok(404, { error: 'Không tìm thấy phiếu lương.' });
    if (other) logView(u.id, uid, 'phiếu lương ' + per.month);
    const d = JSON.parse(l.detail), pf = profileOf(uid); return ok(200, { period: { id: per.id, month: per.month, status: per.status, status_label: STATUS[per.status], approved_at: per.approved_at }, user: { id: uid, name: nameOf(uid) }, net: l.net, gross: l.gross, detail: d, bank: { name: pf.bank_name, account: pf.bank_account.replace(/.(?=.{4})/g, '•'), holder: pf.bank_holder }, fin_linked: !other && !!hdb.prepare('SELECT 1 FROM pr_fin_link WHERE user_id = ? AND period_id = ?').get(uid, per.id) });
  }
  if (!full && !p.startsWith('/api/hr/pay/slips')) return ok(404, { error: 'Không tìm thấy.' });

  // ----- Cấu hình: thiết lập, mức luật, khoản lương -----
  if (p === '/api/hr/pay/settings' && (m === 'GET' || m === 'PUT')) {
    if (m === 'PUT') { needPay(); const d = await readBody(req), L = legalFor(d), s = putSettings(L, d); auth.audit(u, 'hr_pay_settings', `vùng ${s.region}, công chuẩn ${s.std_mode}`, req); return ok(200, s); }
    return ok(200, settingsOf(legalFor()));
  }
  if (p === '/api/hr/pay/rates' && m === 'GET') {
    const L = legalFor(), td = todayIso(), rows = hdb.prepare('SELECT * FROM pr_rates WHERE legal_id IN (?, 0) ORDER BY key, valid_from DESC, legal_id DESC').all(L);
    const keys = RATE_KEYS.map(k => ({ key: k, label: RATE_LABEL[k], current: rateAt(L, k, td), rows: rows.filter(x => x.key === k).map(x => ({ id: x.id, valid_from: x.valid_from, value: x.value, note: x.note, own: x.legal_id !== 0 })) }));
    return ok(200, { items: keys });
  }
  if (p === '/api/hr/pay/rates' && m === 'POST') {
    needPay(); const d = await readBody(req), L = legalFor(d), key = String(d.key || ''), from = day(d.valid_from); if (!RATE_KEYS.includes(key)) throw fail('Mức không hợp lệ.'); if (!from) throw fail('Hãy nhập ngày bắt đầu hiệu lực.');
    let val = String(d.value ?? '').trim();
    if (key === 'tax_brackets') { let a; try { a = JSON.parse(val); } catch { throw fail('Biểu thuế phải là JSON: [{"upto":10000000,"bp":500}, …, {"upto":null,"bp":3500}].'); } if (!Array.isArray(a) || !a.length || a[a.length - 1].upto !== null || a.some((x, i) => !(x.bp >= 0) || (i < a.length - 1 && !(x.upto > (i ? a[i - 1].upto : 0))))) throw fail('Biểu thuế không hợp lệ: các bậc phải tăng dần, bậc cuối "upto": null.'); val = JSON.stringify(a); }
    else { val = String(Math.round(+val.replace(/[.\s]/g, '').replace(',', '.'))); if (!/^\d+$/.test(val)) throw fail('Giá trị phải là số không âm.'); }
    hdb.prepare('INSERT INTO pr_rates (legal_id, key, valid_from, value, note, created_by, created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT (legal_id, key, valid_from) DO UPDATE SET value = excluded.value, note = excluded.note, created_by = excluded.created_by').run(L, key, from, val, txt(d.note, 200), u.id, Date.now());
    auth.audit(u, 'hr_pay_rate', `${key} từ ${from} = ${key === 'tax_brackets' ? 'biểu thuế mới' : val}`, req); return ok(201, { ok: true });
  }
  const mrate = p.match(/^\/api\/hr\/pay\/rates\/(\d+)$/);
  if (mrate && m === 'DELETE') { needPay(); const r = hdb.prepare('SELECT * FROM pr_rates WHERE id = ?').get(+mrate[1]); if (!r || r.legal_id === 0 || (!c.root && r.legal_id !== c.L)) return ok(404, { error: 'Không tìm thấy dòng mức riêng của đơn vị.' }); hdb.prepare('DELETE FROM pr_rates WHERE id = ?').run(r.id); auth.audit(u, 'hr_pay_rate', `xoá ${r.key} từ ${r.valid_from}`, req); return ok(200, { ok: true }); }

  if (p === '/api/hr/pay/items' && m === 'GET') { const L = legalFor(); ensureItems(L); return ok(200, { items: hdb.prepare('SELECT * FROM pr_items WHERE legal_id = ? ORDER BY sort, id').all(L).map(x => ({ ...x, assigned: hdb.prepare('SELECT COUNT(*) AS c FROM pr_emp_items WHERE item_id = ? AND excluded = 0').get(x.id).c })) }); }
  if (p === '/api/hr/pay/items' && m === 'POST') {
    needPay(); const d = await readBody(req), L = legalFor(d); ensureItems(L); const b = itemBody(d, null); if (hdb.prepare('SELECT 1 FROM pr_items WHERE legal_id = ? AND code = ?').get(L, b.code)) throw fail('Mã khoản đã có.');
    const sort = (hdb.prepare('SELECT MAX(sort) AS s FROM pr_items WHERE legal_id = ?').get(L).s || 0) + 1;
    const r = hdb.prepare('INSERT INTO pr_items (legal_id, code, name, type, calc, amount, pct, taxable, exempt_cap, in_ins, comp, cond_absent_max, cond_late_max, cond_unpaid_max, from_month, to_month, scope, active, sort) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(L, b.code, b.name, b.type, b.calc, b.amount, b.pct, b.taxable, b.exempt_cap, b.in_ins, b.comp, b.cond_absent_max, b.cond_late_max, b.cond_unpaid_max, b.from_month, b.to_month, b.scope, b.active, sort);
    auth.audit(u, 'hr_pay_item', 'tạo khoản ' + b.code, req); return ok(201, { id: +r.lastInsertRowid });
  }
  const mi = p.match(/^\/api\/hr\/pay\/items\/(\d+)$/);
  if (mi) {
    needPay(); const it = hdb.prepare('SELECT * FROM pr_items WHERE id = ?').get(+mi[1]); if (!it || (!c.root && it.legal_id !== c.L)) return ok(404, { error: 'Không tìm thấy khoản.' });
    if (m === 'PUT') { const b = itemBody(await readBody(req), it); hdb.prepare('UPDATE pr_items SET name = ?, type = ?, calc = ?, amount = ?, pct = ?, taxable = ?, exempt_cap = ?, in_ins = ?, comp = ?, cond_absent_max = ?, cond_late_max = ?, cond_unpaid_max = ?, from_month = ?, to_month = ?, scope = ?, active = ? WHERE id = ?').run(b.name, b.type, b.calc, b.amount, b.pct, b.taxable, b.exempt_cap, b.in_ins, b.comp, b.cond_absent_max, b.cond_late_max, b.cond_unpaid_max, b.from_month, b.to_month, b.scope, b.active, it.id); auth.audit(u, 'hr_pay_item', 'sửa khoản ' + it.code, req); return ok(200, { ok: true }); }
    if (m === 'DELETE') {
      const used = hdb.prepare('SELECT 1 FROM pr_lines WHERE detail LIKE ? LIMIT 1').get('%"code":"' + it.code + '"%') || hdb.prepare('SELECT 1 FROM pr_inputs WHERE item_id = ? LIMIT 1').get(it.id);
      if (it.system || used) { hdb.prepare('UPDATE pr_items SET active = 0 WHERE id = ?').run(it.id); auth.audit(u, 'hr_pay_item', 'tắt khoản ' + it.code, req); return ok(200, { ok: true, disabled: true }); }
      hdb.prepare('DELETE FROM pr_emp_items WHERE item_id = ?').run(it.id); hdb.prepare('DELETE FROM pr_items WHERE id = ?').run(it.id); auth.audit(u, 'hr_pay_item', 'xoá khoản ' + it.code, req); return ok(200, { ok: true });
    }
  }

  // ----- Hồ sơ lương từng người -----
  if (p === '/api/hr/pay/people' && m === 'GET') {
    const L = legalFor(), k = txt(q.get('q'), 80).toLowerCase(), td = todayIso(), out = [];
    for (const r of adb.prepare("SELECT id, username, full_name, position, role, active, department_id, org_id FROM users WHERE role <> 'root'").all()) {
      if (!inLegal(r, L)) continue; const emp = hdb.prepare('SELECT * FROM hr_employees WHERE user_id = ?').get(r.id); if (!emp && !r.active) continue;
      const sal = salariesOf(r.id).filter(s => s.from <= td).pop() || null, pf = profileOf(r.id), ct = contractAt(r.id, td);
      const row = { user_id: r.id, name: r.full_name || r.username, username: r.username, unit: c.t.name(r.department_id ?? r.org_id), ord: c.t.ord(r.department_id ?? r.org_id), emp_code: emp ? emp.emp_code : '', status: emp ? emp.status : '', has_profile: !!emp, salary: sal ? { base: sal.base, ins_base: sal.ins_base, kind: sal.kind, from: sal.from } : null, contract: ct ? ct.kind : '', bank_ok: !!pf.bank_account, dependents: dependentsAt(r.id, td.slice(0, 7)) };
      if (k && !`${row.name} ${row.username} ${row.emp_code} ${row.unit}`.toLowerCase().includes(k)) continue; out.push(row);
    }
    out.sort((a, b) => a.ord - b.ord || a.name.localeCompare(b.name, 'vi')); return ok(200, { items: out });
  }
  const mp = p.match(/^\/api\/hr\/pay\/people\/(\d+)(?:\/(profile|salary|items))?$/);
  if (mp) {
    const r = userRow(+mp[1]), L = r && HR.rowInfo(c, r).legal; if (!r || r.role === 'root' || (!c.root && L !== c.L)) return ok(404, { error: 'Không tìm thấy nhân viên.' });
    if (!mp[2] && m === 'GET') {
      logView(u.id, r.id, 'hồ sơ lương'); ensureItems(L); const pf = profileOf(r.id), asg = new Map(hdb.prepare('SELECT * FROM pr_emp_items WHERE user_id = ?').all(r.id).map(x => [x.item_id, x])), td = todayIso();
      return ok(200, { user: { id: r.id, name: r.full_name || r.username, username: r.username, unit: c.t.name(r.department_id ?? r.org_id) }, profile: { ...pf, bank_account: pf.bank_account }, salaries: salariesOf(r.id).map(s => ({ ...s, id: hdb.prepare('SELECT id FROM pr_salary WHERE user_id = ? AND effective_from = ?').get(r.id, s.from).id, note: (hdb.prepare('SELECT note FROM pr_salary WHERE user_id = ? AND effective_from = ?').get(r.id, s.from) || {}).note })).reverse(),
        items: hdb.prepare('SELECT * FROM pr_items WHERE legal_id = ? AND active = 1 ORDER BY sort, id').all(L).map(x => { const a = asg.get(x.id); return { item_id: x.id, code: x.code, name: x.name, type: x.type, calc: x.calc, scope: x.scope, default_amount: x.amount, amount: a && a.amount != null ? a.amount : null, assigned: !!a && !a.excluded, excluded: !!(a && a.excluded) }; }),
        dependents: hdb.prepare("SELECT * FROM hr_dependents WHERE user_id = ? ORDER BY id").all(r.id), contract: (contractAt(r.id, td) || {}).kind || '', emp: hdb.prepare('SELECT emp_code, join_day, leave_day, status, tax_code FROM hr_employees WHERE user_id = ?').get(r.id) || null });
    }
    needPay();
    if (mp[2] === 'profile' && m === 'PUT') {
      const d = await readBody(req), pf = profileOf(r.id), ins = ['auto', 'yes', 'no'].includes(d.insured) ? d.insured : pf.insured, tm = ['auto', 'progressive', 'flat', 'none'].includes(d.tax_mode) ? d.tax_mode : pf.tax_mode;
      hdb.prepare(`INSERT INTO pr_profile (user_id, legal_id, bank_name, bank_account, bank_holder, insured, tax_mode, commit08, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT (user_id) DO UPDATE SET bank_name = excluded.bank_name, bank_account = excluded.bank_account, bank_holder = excluded.bank_holder, insured = excluded.insured, tax_mode = excluded.tax_mode, commit08 = excluded.commit08, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
        .run(r.id, L, txt(d.bank_name ?? pf.bank_name, 80), txt(d.bank_account ?? pf.bank_account, 40), txt(d.bank_holder ?? pf.bank_holder, 80), ins, tm, d.commit08 === undefined ? pf.commit08 : d.commit08 ? 1 : 0, u.id, Date.now());
      auth.audit(u, 'hr_pay_profile', `${r.username}: sửa hồ sơ lương`, req); return ok(200, { ok: true });
    }
    if (mp[2] === 'salary' && m === 'POST') {
      const d = await readBody(req), from = day(d.effective_from), num = v => Math.round(+String(v ?? '').replace(/[.\s]/g, '').replace(',', '.')), base = num(d.base), ib = d.insurance_base === undefined || d.insurance_base === '' ? 0 : num(d.insurance_base);
      if (!from) throw fail('Hãy nhập ngày có hiệu lực.'); if (!(base > 0)) throw fail('Mức lương phải lớn hơn 0.'); if (!(ib >= 0)) throw fail('Lương đóng bảo hiểm không hợp lệ.'); const kind = ['month', 'day', 'hour'].includes(d.kind) ? d.kind : 'month';
      const locked = hdb.prepare("SELECT month FROM pr_periods WHERE legal_id = ? AND status IN ('approved','paid') ORDER BY month DESC LIMIT 1").get(L);
      if (locked && from.slice(0, 7) <= locked.month) throw fail(`Kỳ lương ${fmtM(locked.month)} đã khoá: mức lương mới phải có hiệu lực từ tháng sau. Sai sót kỳ cũ xử lý bằng khoản điều chỉnh.`);
      hdb.prepare('INSERT INTO pr_salary (user_id, legal_id, effective_from, base, insurance_base, kind, note, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT (user_id, effective_from) DO UPDATE SET base = excluded.base, insurance_base = excluded.insurance_base, kind = excluded.kind, note = excluded.note, created_by = excluded.created_by').run(r.id, L, from, base, ib, kind, txt(d.note, 200), u.id, Date.now());
      auth.audit(u, 'hr_pay_salary', `${r.username}: lương ${base} từ ${from}`, req); return ok(201, { ok: true });
    }
    if (mp[2] === 'items' && m === 'PUT') {
      const d = await readBody(req), list = Array.isArray(d.items) ? d.items : []; ensureItems(L);
      tx(() => { for (const x of list) { const it = hdb.prepare('SELECT * FROM pr_items WHERE id = ? AND legal_id = ?').get(+x.item_id, L); if (!it) continue; if (!x.assigned && !x.excluded) { hdb.prepare('DELETE FROM pr_emp_items WHERE user_id = ? AND item_id = ?').run(r.id, it.id); continue; }
        const amt = x.amount === null || x.amount === '' || x.amount === undefined ? null : Math.max(0, Math.round(+String(x.amount).replace(/[.\s]/g, '').replace(',', '.')) || 0);
        hdb.prepare('INSERT INTO pr_emp_items (user_id, item_id, amount, excluded) VALUES (?,?,?,?) ON CONFLICT (user_id, item_id) DO UPDATE SET amount = excluded.amount, excluded = excluded.excluded').run(r.id, it.id, amt, x.excluded ? 1 : 0); } });
      auth.audit(u, 'hr_pay_items', `${r.username}: gán khoản lương`, req); return ok(200, { ok: true });
    }
    return ok(405, { error: 'Không hỗ trợ' });
  }
  const msd = p.match(/^\/api\/hr\/pay\/salary\/(\d+)$/);
  if (msd && m === 'DELETE') {
    needPay(); const s = hdb.prepare('SELECT * FROM pr_salary WHERE id = ?').get(+msd[1]); if (!s || (!c.root && s.legal_id !== c.L)) return ok(404, { error: 'Không tìm thấy.' });
    const locked = hdb.prepare("SELECT month FROM pr_periods WHERE legal_id = ? AND status IN ('approved','paid') ORDER BY month DESC LIMIT 1").get(s.legal_id); if (locked && s.effective_from.slice(0, 7) <= locked.month) throw fail('Mức lương này thuộc kỳ đã khoá, không xoá được.');
    hdb.prepare('DELETE FROM pr_salary WHERE id = ?').run(s.id); auth.audit(u, 'hr_pay_salary', `xoá mức lương ${s.effective_from}`, req); return ok(200, { ok: true });
  }

  // ----- Kỳ lương -----
  if (p === '/api/hr/pay/periods' && m === 'GET') {
    const L = legalFor(), y = q.get('year') || String(new Date().getFullYear());
    return ok(200, { items: hdb.prepare('SELECT * FROM pr_periods WHERE legal_id = ? AND month LIKE ? ORDER BY month DESC').all(L, y + '-%').map(x => periodView(c, u, x, false)) });
  }
  if (p === '/api/hr/pay/periods' && m === 'POST') {
    needPay(); const d = await readBody(req), L = legalFor(d), mo = /^\d{4}-\d{2}$/.test(String(d.month || '')) ? d.month : ''; if (!mo) throw fail('Tháng không hợp lệ.');
    if (mo > todayIso().slice(0, 7)) throw fail('Chưa tới tháng này.');
    const cur = hdb.prepare('SELECT * FROM pr_periods WHERE legal_id = ? AND month = ?').get(L, mo); if (cur) return ok(200, periodView(c, u, cur, false));
    const r = hdb.prepare('INSERT INTO pr_periods (legal_id, month, status, created_at) VALUES (?,?,?,?)').run(L, mo, 'draft', Date.now()); auth.audit(u, 'hr_pay_period', `mở kỳ lương ${mo}`, req); return ok(201, periodView(c, u, getPeriod(+r.lastInsertRowid), false));
  }
  const mpr = p.match(/^\/api\/hr\/pay\/periods\/(\d+)(?:\/(calc|submit|approve|return|paid|inputs|export|lines))?(?:\/(\d+))?$/);
  if (mpr) {
    const per = getPeriod(+mpr[1]); if (!per || (!c.root && per.legal_id !== c.L)) return ok(404, { error: 'Không tìm thấy kỳ lương.' }); const act = mpr[2], L = per.legal_id;
    if (!act && m === 'GET') { logView(u.id, 0, 'bảng lương ' + per.month); return ok(200, periodView(c, u, per)); }
    if (act === 'lines' && m === 'GET') { const l = hdb.prepare('SELECT * FROM pr_lines WHERE period_id = ? AND calc_no = ? AND user_id = ?').get(per.id, per.calc_no, +mpr[3]); if (!l) return ok(404, { error: 'Không có dòng lương này.' }); logView(u.id, l.user_id, 'phiếu lương ' + per.month); const pf = profileOf(l.user_id); return ok(200, { period: periodView(c, u, per, false), user: { id: l.user_id, name: nameOf(l.user_id) }, net: l.net, gross: l.gross, detail: JSON.parse(l.detail), bank: { name: pf.bank_name, account: pf.bank_account, holder: pf.bank_holder } }); }
    if (act === 'inputs' && m === 'GET') {
      ensureItems(L); const items = hdb.prepare("SELECT * FROM pr_items WHERE legal_id = ? AND active = 1 AND calc = 'manual' ORDER BY sort, id").all(L), rows = hdb.prepare('SELECT * FROM pr_inputs WHERE legal_id = ? AND month = ?').all(L, per.month);
      return ok(200, { items: items.map(x => ({ id: x.id, code: x.code, name: x.name, type: x.type, comp: !!x.comp })), values: rows.map(x => ({ user_id: x.user_id, name: nameOf(x.user_id), item_id: x.item_id, amount: x.amount, note: x.note })) });
    }
    if (act === 'export' && m === 'GET') {
      if (!(per.calc_no > 0)) throw fail('Kỳ này chưa tính lương.'); logView(u.id, 0, 'xuất bảng lương ' + per.month); const st = settingsOf(L);
      if (q.get('format') === 'bank') { if (per.status !== 'approved' && per.status !== 'paid') throw fail('Chỉ xuất file chuyển khoản khi kỳ lương đã được duyệt.'); return sendXlsx(res, 'Chuyen-khoan-' + per.month, bankSheet(per, st)); }
      return sendXlsx(res, 'Bang-luong-' + per.month, sheetOf(per, st));
    }
    if (m !== 'POST' && m !== 'PUT') return ok(405, { error: 'Không hỗ trợ' });
    if (act === 'inputs' && m === 'PUT') {
      needPay(); if (per.status !== 'draft' && per.status !== 'calculated') throw fail('Kỳ lương đã gửi duyệt hoặc khoá: không sửa số nhập tay.', 409);
      const d = await readBody(req), r = userRow(+d.user_id), it = hdb.prepare("SELECT * FROM pr_items WHERE id = ? AND legal_id = ? AND calc = 'manual'").get(+d.item_id, L); if (!inLegal(r, L) || !it) throw fail('Người hoặc khoản không hợp lệ.');
      const amt = Math.max(0, Math.round(+String(d.amount ?? '').replace(/[.\s]/g, '').replace(',', '.')) || 0), note = txt(d.note, 300); if (it.comp && amt > 0 && !note) throw fail('Bồi thường thiệt hại phải ghi số / ngày biên bản vào ô ghi chú (Điều 102 Bộ luật Lao động).');
      if (amt === 0) hdb.prepare('DELETE FROM pr_inputs WHERE legal_id = ? AND month = ? AND user_id = ? AND item_id = ?').run(L, per.month, r.id, it.id);
      else hdb.prepare('INSERT INTO pr_inputs (legal_id, month, user_id, item_id, amount, note, by_user, at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (legal_id, month, user_id, item_id) DO UPDATE SET amount = excluded.amount, note = excluded.note, by_user = excluded.by_user, at = excluded.at').run(L, per.month, r.id, it.id, amt, note, u.id, Date.now());
      auth.audit(u, 'hr_pay_input', `${r.username} ${per.month} ${it.code}=${amt}`, req); return ok(200, { ok: true });
    }
    if (m !== 'POST') return ok(405, { error: 'Không hỗ trợ' });
    if (act === 'calc') {
      needPay(); const all = runCalc(per, u); auth.audit(u, 'hr_pay_calc', `tính lương ${per.month} lần ${per.calc_no + 1}`, req);
      return ok(200, { ...periodView(c, u, getPeriod(per.id)), skipped: all.skipped, warnings: all.warnAll });
    }
    if (act === 'submit') {
      needPay(); if (per.status !== 'calculated') throw fail('Hãy tính lương trước khi gửi duyệt.', 409); if (!(per.calc_no > 0)) throw fail('Kỳ này chưa tính lương.');
      const approvers = hdb.prepare("SELECT user_id FROM hr_roles WHERE legal_id = ? AND role = 'approver'").all(L).map(x => x.user_id).filter(id => id !== u.id && (userRow(id) || {}).active); if (!approvers.length && !c.root) throw fail('Chưa có ai giữ vai trò Duyệt lương trong đơn vị. Hãy gán ở Phân quyền.');
      hdb.prepare("UPDATE pr_periods SET status = 'pending', submitted_by = ?, submitted_at = ? WHERE id = ?").run(u.id, Date.now(), per.id); auth.audit(u, 'hr_pay_submit', per.month, req);
      for (const id of approvers) notify(id, `💰 ${nameOf(u.id)} gửi duyệt kỳ lương tháng ${fmtM(per.month)} (${lastLines(per).length} người). Vào QLNS › Kỳ lương để duyệt hoặc trả lại.`); return ok(200, periodView(c, u, getPeriod(per.id)));
    }
    if (act === 'approve' || act === 'return') {
      if (!apr) throw fail('Chỉ vai trò Duyệt lương thực hiện được việc này.', 403); if (per.status !== 'pending') throw fail('Kỳ lương không ở trạng thái chờ duyệt.', 409);
      if (per.calc_by === u.id || per.submitted_by === u.id) throw fail('Người tính / gửi duyệt không được tự duyệt kỳ lương của mình (tách người tính và người duyệt).', 403);
      const d = await readBody(req), now = Date.now();
      if (act === 'return') { const note = txt(d.note, 300); if (!note) throw fail('Hãy ghi lý do trả lại.'); hdb.prepare("UPDATE pr_periods SET status = 'calculated', return_note = ? WHERE id = ?").run(note, per.id); auth.audit(u, 'hr_pay_return', `${per.month}: ${note}`, req); if (per.calc_by) notify(per.calc_by, `↩️ ${nameOf(u.id)} trả lại kỳ lương ${fmtM(per.month)}: ${note}`); return ok(200, periodView(c, u, getPeriod(per.id))); }
      tx(() => { hdb.prepare("UPDATE pr_periods SET status = 'approved', approved_by = ?, approved_at = ? WHERE id = ?").run(u.id, now, per.id); for (const l of lastLines(per)) { const ids = JSON.parse(l.detail).adj_ids || []; for (const id of ids) hdb.prepare("UPDATE pr_adjustments SET status = 'applied', applied_period = ? WHERE id = ? AND status = 'pending'").run(per.id, id); } });
      auth.audit(u, 'hr_pay_approve', per.month, req);
      if (per.calc_by) notify(per.calc_by, `✅ ${nameOf(u.id)} đã duyệt kỳ lương ${fmtM(per.month)} — kỳ đã khoá.`); for (const l of lastLines(per)) notify(l.user_id, `💰 Đã có phiếu lương tháng ${fmtM(per.month)}. Vào QLNS › Phiếu lương để xem.`);
      return ok(200, periodView(c, u, getPeriod(per.id)));
    }
    if (act === 'paid') { needPay(); if (per.status !== 'approved') throw fail('Chỉ đánh dấu đã chi trả khi kỳ lương đã được duyệt.', 409); hdb.prepare("UPDATE pr_periods SET status = 'paid', paid_by = ?, paid_at = ? WHERE id = ?").run(u.id, Date.now(), per.id); auth.audit(u, 'hr_pay_paid', per.month, req); return ok(200, periodView(c, u, getPeriod(per.id))); }
    return ok(405, { error: 'Không hỗ trợ' });
  }

  if (p === '/api/hr/pay/year' && m === 'GET') {
    const L = legalFor(), y = String(+q.get('year') || new Date().getFullYear()), rep = yearReport(L, y); logView(u.id, 0, 'tổng hợp năm ' + y);
    if (q.get('format') === 'xlsx') return sendXlsx(res, 'Quyet-toan-TNCN-' + y, yearSheet(rep)); return ok(200, rep);
  }
  // ----- Khoản điều chỉnh (sai sót kỳ đã khoá → kỳ sau) -----
  if (p === '/api/hr/pay/adjustments' && m === 'GET') {
    const L = legalFor(); return ok(200, { items: hdb.prepare('SELECT * FROM pr_adjustments WHERE legal_id = ? ORDER BY id DESC LIMIT 200').all(L).map(x => ({ ...x, name: nameOf(x.user_id), by: nameOf(x.created_by) })) });
  }
  if (p === '/api/hr/pay/adjustments' && m === 'POST') {
    needPay(); const d = await readBody(req), L = legalFor(d), r = userRow(+d.user_id); if (!inLegal(r, L)) throw fail('Người này không thuộc đơn vị.');
    const amt = Math.round(+String(d.amount ?? '').replace(/[.\s]/g, '').replace(',', '.')), mo = /^\d{4}-\d{2}$/.test(String(d.apply_month || '')) ? d.apply_month : '', reason = txt(d.reason, 300); if (!amt) throw fail('Số tiền phải khác 0 (dương: trả thêm, âm: thu hồi).'); if (!mo) throw fail('Hãy chọn tháng áp dụng.'); if (!reason) throw fail('Hãy ghi lý do điều chỉnh.');
    const lk = hdb.prepare("SELECT status FROM pr_periods WHERE legal_id = ? AND month = ?").get(L, mo); if (lk && (lk.status === 'approved' || lk.status === 'paid')) throw fail(`Kỳ ${fmtM(mo)} đã khoá: hãy chọn tháng sau.`);
    const x = hdb.prepare('INSERT INTO pr_adjustments (legal_id, user_id, apply_month, amount, taxable, reason, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)').run(L, r.id, mo, amt, d.taxable === false || d.taxable === 0 || d.taxable === '0' ? 0 : 1, reason, u.id, Date.now()); auth.audit(u, 'hr_pay_adjust', `${r.username} ${amt} áp tháng ${mo}: ${reason}`, req); return ok(201, { id: +x.lastInsertRowid });
  }
  const mad = p.match(/^\/api\/hr\/pay\/adjustments\/(\d+)$/);
  if (mad && m === 'DELETE') { needPay(); const x = hdb.prepare('SELECT * FROM pr_adjustments WHERE id = ?').get(+mad[1]); if (!x || (!c.root && x.legal_id !== c.L)) return ok(404, { error: 'Không tìm thấy.' }); if (x.status !== 'pending') throw fail('Khoản này đã được tính vào kỳ lương.', 409); hdb.prepare("UPDATE pr_adjustments SET status = 'void' WHERE id = ?").run(x.id); auth.audit(u, 'hr_pay_adjust', 'huỷ điều chỉnh #' + x.id, req); return ok(200, { ok: true }); }
  return false;
}
module.exports = { yearReport, handle, computeAll, ratesFor, rateAt, settingsOf, seedRates, runCalc, STATUS };
