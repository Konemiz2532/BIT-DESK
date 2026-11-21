// server/hr-pay-calc.js — QLNS đợt 3: BỘ MÁY TÍNH PHIẾU LƯƠNG THUẦN (không đụng CSDL, không giờ hệ thống) — một người, một tháng.
// Mọi số tiền là ĐỒNG nguyên; chia / nhân dùng số nguyên (BigInt) rồi làm tròn nửa lên MỘT lần ở mỗi khoản → cùng đầu vào luôn ra cùng số, kiểm được bằng bộ phiếu mẫu tính tay (Deploy/tests/payroll).
// Trình tự (thiết kế mục 7.2): lương theo công → phụ cấp / thưởng → làm thêm giờ → tổng thu nhập → bảo hiểm NLĐ → thu nhập chịu thuế → thu nhập tính thuế → thuế TNCN → khấu trừ khác → thực lĩnh.
// Mức luật (tỷ lệ bảo hiểm, trần / sàn, giảm trừ gia cảnh, biểu thuế) KHÔNG nằm ở đây: truyền vào qua `rates` (bảng pr_rates có ngày hiệu lực). Không có "phạt tiền" (Điều 127 Bộ luật Lao động); bồi thường thiệt hại tối đa 30% (Điều 102).
'use strict';

/** a / b làm tròn nửa lên, a và b nguyên (a ≥ 0 hoặc < 0 đều được), b > 0 */
function divRound(a, b) {
  const A = BigInt(Math.trunc(a)), B = BigInt(Math.trunc(b)); if (B <= 0n) throw new Error('chia cho số không dương');
  const neg = A < 0n, X = neg ? -A : A, q = (2n * X + B) / (2n * B);
  return Number(neg ? -q : q);
}
const floorDiv = (a, b) => Number(BigInt(Math.trunc(a)) / BigInt(Math.trunc(b)));   // a ≥ 0
const vnd = n => String(Math.round(n)).replace(/B(?=(d{3})+(?!d))/g, '.');   // 1234567 → 1.234.567 (cho ghi chú / cảnh báo)
const w100 = x => Math.round((+x || 0) * 100);   // công / giờ → phần trăm (số nguyên)
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const lastDay = month => { const y = +month.slice(0, 4), m = +month.slice(5); return month + '-' + String(new Date(y, m, 0).getDate()).padStart(2, '0'); };

/** Mức lương có hiệu lực vào ngày d: dòng mới nhất có from ≤ d (salaries đã sắp tăng dần theo from); null nếu chưa có */
function tierAt(salaries, d) { let r = null; for (const s of salaries) if (s.from <= d) r = s; return r; }

/** Thuế luỹ tiến từng phần: brackets = [{ upto: số | null, bp: điểm cơ bản (500 = 5%) }] tăng dần; tính tổng (phần × bp) rồi chia 10000 làm tròn một lần */
function progressiveTax(ti, brackets) {
  if (ti <= 0) return 0; let prev = 0, acc = 0;
  for (const b of brackets) { const hi = b.upto == null ? Infinity : b.upto; if (ti > prev) acc += (Math.min(ti, hi) - prev) * b.bp; if (ti <= hi) break; prev = hi; }
  return divRound(acc, 10000);
}

function calcPayslip(p) {
  const { month, std, salaries, rates, cfg, person, stats = {} } = p, warnings = [], days = p.days || [], items = p.items || [], ot = p.ot || [], adjustments = p.adjustments || [];
  const out = { month, lines: [], warnings };
  if (!(std > 0)) throw new Error('Công chuẩn phải lớn hơn 0');
  const end = lastDay(month), endTier = tierAt(salaries, end) || tierAt(salaries, days.length ? days[days.length - 1].day : end);
  if (!salaries.length || !endTier) { out.error = 'Chưa có mức lương có hiệu lực trong tháng'; return out; }

  // ---- 1. Lương theo công (chia theo từng mức khi đổi lương giữa tháng) ----
  let num = 0, workTotal100 = 0;
  for (const d of days) {
    const t = tierAt(salaries, d.day) || salaries[0], w = w100(d.work); workTotal100 += w;
    num += t.kind === 'hour' ? t.base * w * 8 : t.base * w;   // month: base × công; day: base × công; hour: base × công × 8 giờ — chia ở dưới
  }
  const kind = endTier.kind;
  const basePay = kind === 'month' ? divRound(num, std * 100) : divRound(num, 100);
  out.base_pay = basePay; out.work = workTotal100 / 100; out.std = std;
  out.lines.push({ code: 'BASE', name: 'Lương theo công', type: 'income', amount: basePay, taxable: basePay, note: `${workTotal100 / 100} / ${std} công` });

  // ---- 2. Phụ cấp, thưởng, khoản khấu trừ ----
  const insExtra = [], taxableParts = [basePay]; let incomeItems = 0, dedOther = 0, compReq = 0; const dedLines = [];
  for (const it of items) {
    let amt = 0;
    if (it.calc === 'fixed' || it.calc === 'manual') amt = Math.round(+it.amount || 0);
    else if (it.calc === 'by_work') amt = divRound((Math.round(+it.amount || 0)) * workTotal100, std * 100);
    else if (it.calc === 'pct_base') amt = divRound(basePay * Math.round((+it.pct || 0) * 100), 10000);
    const c = it.cond || {};
    if (it.type === 'income' && ((c.absent_max != null && (stats.absent || 0) > c.absent_max) || (c.late_max != null && (stats.late_count || 0) > c.late_max) || (c.unpaid_max != null && (stats.unpaid || 0) > c.unpaid_max))) { out.lines.push({ code: it.code, name: it.name, type: 'income', amount: 0, taxable: 0, note: 'không đạt điều kiện' }); continue; }
    if (amt <= 0) continue;
    if (it.type === 'income') {
      const tp = it.taxable === 'no' ? 0 : it.taxable === 'cap' ? Math.max(0, amt - Math.round(+it.cap || 0)) : amt;
      incomeItems += amt; taxableParts.push(tp); if (it.in_ins) insExtra.push(amt);
      out.lines.push({ code: it.code, name: it.name, type: 'income', amount: amt, taxable: tp, ...(it.taxable === 'cap' ? { note: 'miễn thuế đến ' + vnd(+it.cap || 0) } : {}) });
    } else if (it.comp) compReq += amt;
    else { dedOther += amt; dedLines.push({ code: it.code, name: it.name, type: 'deduct', amount: amt }); }
  }

  // ---- 3. Làm thêm giờ: lương giờ × giờ × hệ số (+ ban đêm); phần cao hơn lương giờ thường được miễn thuế ----
  let otPay = 0, otExempt = 0; const otBy = {}, mult = { normal: cfg.ot_normal, weekend: cfg.ot_weekend, holiday: cfg.ot_holiday };
  for (const e of ot) {
    const t = tierAt(salaries, e.day) || endTier, h = w100(e.hours), n = Math.min(h, w100(e.night || 0)), dh = h - n, m = mult[e.type] || cfg.ot_normal;
    if (h <= 0) continue;
    const den = (t.kind === 'month' ? std * 8 : t.kind === 'day' ? 8 : 1) * 100, dayBp = m * 100, nightBp = (m + cfg.night_add) * 100 + cfg.night_ot_add * m;
    const pay = divRound(t.base * (dh * dayBp + n * nightBp), den * 10000), normal = divRound(t.base * h, den), exempt = Math.max(0, pay - normal);
    otPay += pay; otExempt += exempt; const b = otBy[e.type] || (otBy[e.type] = { hours: 0, pay: 0 }); b.hours += h / 100; b.pay += pay;
  }
  if (otPay > 0) { out.lines.push({ code: 'OT', name: 'Làm thêm giờ', type: 'income', amount: otPay, taxable: otPay - otExempt, note: 'phần cao hơn lương giờ thường được miễn thuế: ' + vnd(otExempt) }); taxableParts.push(otPay - otExempt); }
  out.ot_pay = otPay; out.ot_exempt = otExempt; out.ot_by = otBy;

  // ---- điều chỉnh từ kỳ trước ----
  let adjPos = 0, adjNeg = 0;
  for (const a of adjustments) { const v = Math.round(+a.amount || 0); if (!v) continue;
    if (v > 0) { adjPos += v; taxableParts.push(a.taxable === 0 ? 0 : v); out.lines.push({ code: 'ADJ', name: 'Điều chỉnh kỳ trước', type: 'income', amount: v, taxable: a.taxable === 0 ? 0 : v, note: a.reason || '' }); }
    else { adjNeg += -v; dedLines.push({ code: 'ADJ', name: 'Điều chỉnh kỳ trước', type: 'deduct', amount: -v, note: a.reason || '' }); } }

  // ---- 4. Tổng thu nhập ----
  const gross = basePay + incomeItems + otPay + adjPos; out.gross = gross;

  // ---- 5. Bảo hiểm (phần NLĐ và phần doanh nghiệp) ----
  const zero = { xh: 0, yt: 0, tn: 0, total: 0 }; let insEmp = { ...zero }, insEr = { xh: 0, yt: 0, tn: 0, tnld: 0, union: 0, total: 0 }, insBase = { xh: 0, yt: 0, tn: 0 };
  const unpaid = stats.unpaid || 0, skip = cfg.ins_skip_unpaid_days > 0 && unpaid >= cfg.ins_skip_unpaid_days;
  if (person.insured && skip) warnings.push(`Nghỉ không lương ${unpaid} ngày (từ ${cfg.ins_skip_unpaid_days} ngày trở lên): tháng này không đóng bảo hiểm.`);
  if (person.insured && !skip) {
    const raw = (endTier.ins_base || endTier.base) + insExtra.reduce((s, x) => s + x, 0), lo = rates.min_wage, hiX = 20 * rates.base_salary, hiT = 20 * rates.min_wage;
    insBase = { xh: clamp(raw, lo, hiX), yt: clamp(raw, lo, hiX), tn: clamp(raw, lo, hiT) };
    if (raw < lo) warnings.push('Lương đóng bảo hiểm thấp hơn mức sàn (lương tối thiểu vùng): đã nâng lên mức sàn.');
    if (raw > hiX) warnings.push('Lương đóng bảo hiểm vượt mức trần BHXH / BHYT: đã tính theo mức trần.');
    const r = rates.ins_emp, e = rates.ins_er;
    insEmp = { xh: divRound(insBase.xh * r.xh, 10000), yt: divRound(insBase.yt * r.yt, 10000), tn: divRound(insBase.tn * r.tn, 10000) }; insEmp.total = insEmp.xh + insEmp.yt + insEmp.tn;
    insEr = { xh: divRound(insBase.xh * e.xh, 10000), yt: divRound(insBase.yt * e.yt, 10000), tn: divRound(insBase.tn * e.tn, 10000), tnld: divRound(insBase.xh * e.tnld, 10000), union: divRound(insBase.xh * rates.union, 10000) };
    insEr.total = insEr.xh + insEr.yt + insEr.tn + insEr.tnld + insEr.union;
  }
  out.ins_base = insBase; out.ins_emp = insEmp; out.ins_er = insEr;

  // ---- 6–8. Thu nhập chịu thuế, tính thuế, thuế TNCN ----
  const taxable = taxableParts.reduce((s, x) => s + x, 0); out.taxable = taxable; out.exempt = gross - taxable;
  const mode = person.tax_mode || 'progressive'; let tax = 0, taxBase = 0, dedSelf = 0, dedDep = 0;
  if (mode === 'progressive') {
    dedSelf = rates.ded_self; dedDep = rates.ded_dep * (person.dependents || 0);
    taxBase = Math.max(0, taxable - insEmp.total - dedSelf - dedDep); tax = progressiveTax(taxBase, rates.brackets);
  } else if (mode === 'flat') { if (!person.commit08 && taxable >= rates.flat.threshold) tax = divRound(taxable * rates.flat.bp, 10000); taxBase = taxable; }
  out.tax_mode = mode; out.ded_self = dedSelf; out.ded_dep = dedDep; out.dependents = person.dependents || 0; out.tax_base = taxBase; out.tax = tax;

  // ---- 9. Khấu trừ khác; bồi thường thiệt hại tối đa 30% (Điều 102) tính sau bảo hiểm và thuế ----
  const capBase = Math.max(0, gross - insEmp.total - tax), cap = floorDiv(capBase * cfg.comp_cap, 100), compApplied = Math.min(compReq, cap);
  out.comp = { requested: compReq, cap, applied: compApplied, excess: compReq - compApplied };
  if (compReq > compApplied) warnings.push(`Bồi thường thiệt hại ${vnd(compReq)} vượt mức tối đa ${cfg.comp_cap}% lương thực trả (${vnd(cap)}): chỉ khấu trừ ${vnd(compApplied)}.`);
  if (compApplied > 0) dedLines.push({ code: 'COMP', name: 'Bồi thường thiệt hại', type: 'deduct', amount: compApplied, note: `tối đa ${cfg.comp_cap}% = ${vnd(cap)}` });
  out.lines.push(...dedLines); out.deduct_other = dedOther + adjNeg + compApplied;

  // ---- 10. Thực lĩnh ----
  out.net = gross - insEmp.total - tax - out.deduct_other; if (out.net < 0) warnings.push('Thực lĩnh âm: các khoản khấu trừ lớn hơn thu nhập.');
  out.cost = gross + insEr.total;   // chi phí doanh nghiệp (gồm bảo hiểm + kinh phí công đoàn phần doanh nghiệp)
  return out;
}
module.exports = { calcPayslip, progressiveTax, divRound, tierAt, lastDay };
