// server/reports.js — BÁO CÁO TUẦN / THÁNG tự sinh (Lần 205), xuất Excel + Word. THỐNG KÊ THUẦN (số lượng, tình trạng): KHÔNG KPI, không chấm điểm, không xếp hạng, không tỉ lệ theo từng người.
// Phạm vi = đúng nhiệm vụ / cuộc họp người xem được (visibleTasks, org.only). Nhiệm vụ tính theo HẠN nằm trong kỳ: Hoàn thành · Đang thực hiện (còn hạn) · Trễ hạn; thêm "tồn quá hạn" (hạn trước kỳ, chưa xong).
// Nhóm theo phòng / đơn vị (không theo từng cá nhân), ưu tiên, danh mục. Cuộc họp: số cuộc theo trạng thái.
const org = require('./org'), reminders = require('./reminders'), sheet = require('./sheet'), { db } = require('./db'), { writeXlsx } = require('./xlsx-write'), { writeZip } = require('./zip');
const p2 = n => String(n).padStart(2, '0'), isoD = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`, DAYRE = /^\d{4}-\d{2}-\d{2}$/, dmy = s => s.split('-').reverse().join('/');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');

/** Kỳ báo cáo từ tham số ?period=week|lastweek|month|lastmonth|custom&from=&to= */
function period(q) {
  const now = new Date(); now.setHours(0, 0, 0, 0); const k = q.get('period') || 'week';
  const monday = d => { const x = new Date(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }, add = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  let a, b, label;
  if (k === 'custom' && DAYRE.test(q.get('from') || '') && DAYRE.test(q.get('to') || '') && q.get('from') <= q.get('to')) { a = q.get('from'); b = q.get('to'); label = 'Từ ' + dmy(a) + ' đến ' + dmy(b); }
  else if (k === 'lastweek') { const m = add(monday(now), -7); a = isoD(m); b = isoD(add(m, 6)); label = `Tuần ${dmy(a)} – ${dmy(b)}`; }
  else if (k === 'month') { a = isoD(new Date(now.getFullYear(), now.getMonth(), 1)); b = isoD(new Date(now.getFullYear(), now.getMonth() + 1, 0)); label = `Tháng ${now.getMonth() + 1}/${now.getFullYear()}`; }
  else if (k === 'lastmonth') { const f = new Date(now.getFullYear(), now.getMonth() - 1, 1); a = isoD(f); b = isoD(new Date(f.getFullYear(), f.getMonth() + 1, 0)); label = `Tháng ${f.getMonth() + 1}/${f.getFullYear()}`; }
  else { const m = monday(now); a = isoD(m); b = isoD(add(m, 6)); label = `Tuần ${dmy(a)} – ${dmy(b)}`; }
  if ((new Date(b) - new Date(a)) / 864e5 > 400) throw Object.assign(new Error('Khoảng thời gian tối đa 400 ngày.'), { expose: true, code: 400 });
  return { from: a, to: b, label };
}

/** Số liệu báo cáo cho người u */
function build(u, q, { visibleTasks, taskStatus, deptOf }) {
  const per = period(q), today = isoD(new Date()), by = (m, k) => { const r = m.get(k) || m.set(k, { total: 0, done: 0, doneLate: 0, open: 0, late: 0 }).get(k); return r; };
  const T = { due: 0, done: 0, doneLate: 0, open: 0, late: 0, backlog: 0 }, byDept = new Map(), byPrio = new Map(), byField = new Map(), backlog = [];
  for (const t of visibleTasks(u)) {
    const dl = reminders.parseDay(t.deadline); if (!dl) continue; const d = isoD(dl), st = taskStatus(t), finished = st === 'Hoàn thành';
    if (d < per.from && !finished && d < today) { T.backlog++; if (backlog.length < 60) backlog.push({ id: t.id, task: t.task, owner: t.owner || '', dept: deptOf(t), deadline: d, days: Math.round((new Date(today) - new Date(d)) / 864e5) }); }
    if (d < per.from || d > per.to) continue;
    const dl2 = finished && t.done_kind === 'late';   // Lần 253: nhiệm vụ web có done_kind = 'late' → hoàn thành quá hạn (vẫn tính trong 'Hoàn thành', tách thêm một cột)
    T.due++; const k = finished ? 'done' : st === 'Trễ' ? 'late' : 'open'; T[k]++; if (dl2) T.doneLate++;
    for (const [m, key] of [[byDept, deptOf(t) || '(Chưa rõ phòng)'], [byPrio, t.priority || '(Chưa đặt)'], [byField, t.field || '(Chưa có danh mục)']].filter(([m]) => m !== byField || t.source !== 'web')) { const r = by(m, key); r.total++; r[k]++; if (dl2) r.doneLate++; }
  }
  const rows = m => [...m].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'vi'));
  const meet = db.prepare(`SELECT status, COUNT(*) AS c FROM meetings WHERE day >= ? AND day <= ?${require('./meetings').visibleSql(u)} GROUP BY status`).all(per.from, per.to), mt = { total: 0, active: 0, cancelled: 0 };
  for (const r of meet) { mt.total += r.c; mt[r.status === 'cancelled' ? 'cancelled' : 'active'] += r.c; }
  backlog.sort((a, b) => b.days - a.days);
  return { period: per, tasks: T, byDept: rows(byDept), byPriority: rows(byPrio), byField: rows(byField), backlog, meetings: mt, generatedAt: Date.now(), orgName: u.orgName || '' };
}

const HEAD = ['Nhóm', 'Có hạn trong kỳ', 'Hoàn thành', 'Trong đó hoàn thành quá hạn', 'Đang thực hiện (còn hạn)', 'Trễ hạn'];
const line = r => [r.name, r.total, r.done, r.doneLate || 0, r.open, r.late];
/** Excel: MỘT trang tính gồm các khối nối tiếp (xlsx-write.js chỉ ghi 1 trang) */
function toXlsx(R) {
  const rows = [[`BÁO CÁO CÔNG VIỆC — ${R.period.label}`, '', '', '', ''], ['Thống kê số lượng, không đánh giá cá nhân', '', '', '', ''], ['', '', '', '', ''],
    ['TỔNG HỢP', 'Số lượng', '', '', ''], ['Nhiệm vụ có hạn trong kỳ', R.tasks.due, '', '', ''], ['  Hoàn thành', R.tasks.done, '', '', ''], ['    Trong đó hoàn thành quá hạn', R.tasks.doneLate || 0, '', '', ''], ['  Đang thực hiện (còn hạn)', R.tasks.open, '', '', ''], ['  Trễ hạn', R.tasks.late, '', '', ''],
    ['Tồn quá hạn từ trước kỳ (chưa xong)', R.tasks.backlog, '', '', ''], ['Cuộc họp trong kỳ', R.meetings.total, '', '', ''], ['  Đã hủy', R.meetings.cancelled, '', '', ''], ['', '', '', '', '']];
  for (const [t, list] of [['THEO PHÒNG / ĐƠN VỊ', R.byDept], ['THEO ƯU TIÊN', R.byPriority], ['THEO DANH MỤC', R.byField]]) { rows.push([t, ...HEAD.slice(1)], ...list.map(line), ['', '', '', '', '', '']); }
  rows.push(['NHIỆM VỤ TỒN QUÁ HẠN (tối đa 60)', 'Hạn', 'Quá hạn (ngày)', 'Phòng', 'Người phụ trách'], ...R.backlog.map(b => [b.task, dmy(b.deadline), b.days, b.dept, b.owner]));
  return writeXlsx({ name: 'Báo cáo', head: [`Báo cáo ${R.period.label}`, '', '', '', ''], widths: [52, 18, 18, 24, 30, 30], rows });
}
/** Word (.docx) tối giản: tiêu đề + các bảng */
function toDocx(R) {
  const P = (t, o = {}) => `<w:p><w:pPr>${o.c ? '<w:jc w:val="center"/>' : ''}<w:spacing w:after="${o.after ?? 100}"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/>${o.b ? '<w:b/>' : ''}<w:sz w:val="${o.sz || 26}"/></w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r></w:p>`;
  const cell = (t, w, b) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr>${P(t, { b, sz: 22, after: 0 })}</w:tc>`;
  const table = (head, data, widths) => `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(x => `<w:${x} w:val="single" w:sz="4" w:color="000000"/>`).join('')}</w:tblBorders></w:tblPr>`
    + `<w:tr>${head.map((h, i) => cell(h, widths[i], true)).join('')}</w:tr>${data.map(r => `<w:tr>${r.map((v, i) => cell(String(v), widths[i])).join('')}</w:tr>`).join('')}</w:tbl>${P('', { after: 160 })}`;
  const W5 = [2800, 1200, 1300, 1500, 1500, 1100], body = [P('BÁO CÁO CÔNG VIỆC', { c: 1, b: 1, sz: 32 }), P(R.period.label + (R.orgName ? ' — ' + R.orgName : ''), { c: 1 }), P('Thống kê số lượng, không đánh giá cá nhân.', { c: 1, sz: 22, after: 200 }),
    P('1. Tổng hợp', { b: 1 }), table(['Chỉ tiêu', 'Số lượng'], [['Nhiệm vụ có hạn trong kỳ', R.tasks.due], ['Hoàn thành', R.tasks.done], ['  Trong đó hoàn thành quá hạn', R.tasks.doneLate || 0], ['Đang thực hiện (còn hạn)', R.tasks.open], ['Trễ hạn', R.tasks.late], ['Tồn quá hạn từ trước kỳ (chưa xong)', R.tasks.backlog], ['Cuộc họp trong kỳ (đã hủy)', `${R.meetings.total} (${R.meetings.cancelled})`]], [6000, 3400]),
    P('2. Theo phòng / đơn vị', { b: 1 }), table(HEAD, R.byDept.map(line), W5), P('3. Theo mức ưu tiên', { b: 1 }), table(HEAD, R.byPriority.map(line), W5), P('4. Theo danh mục', { b: 1 }), table(HEAD, R.byField.map(line), W5),
    P('5. Nhiệm vụ tồn quá hạn', { b: 1 }), R.backlog.length ? table(['Nhiệm vụ', 'Hạn', 'Quá hạn (ngày)', 'Phòng'], R.backlog.map(b => [b.task, dmy(b.deadline), b.days, b.dept]), [4600, 1400, 1400, 2000]) : P('Không có.', { sz: 22 })].join('');
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1417"/></w:sectPr></w:body></w:document>`;
  return writeZip([
    { name: '[Content_Types].xml', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>') },
    { name: '_rels/.rels', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>') },
    { name: 'word/document.xml', data: Buffer.from(doc) }]);
}

async function handle(req, res, p, u, ctx) {
  if (p !== '/api/reports' && !p.startsWith('/api/reports/')) return false;
  const q = new URL(req.url, 'http://x').searchParams, send = ctx.send;
  if (req.method !== 'GET') { send(res, 405, { error: 'Chỉ đọc' }); return true; }
  let R; try { R = build(u, q, ctx); } catch (e) { send(res, e.code || 400, { error: e.message }); return true; }
  if (p === '/api/reports/summary') { send(res, 200, R); return true; }
  if (p === '/api/reports/export') {
    const f = q.get('format') === 'docx' ? 'docx' : 'xlsx', buf = f === 'docx' ? toDocx(R) : toXlsx(R), name = `Bao-cao-${R.period.from}_${R.period.to}.${f}`;
    res.writeHead(200, { 'Content-Type': f === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${name}"` });
    res.end(buf); return true;
  }
  send(res, 404, { error: 'Không có API này' }); return true;
}
module.exports = { handle, build };
