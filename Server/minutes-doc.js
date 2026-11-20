// server/minutes-doc.js — xuất biên bản bàn giao: điền dữ liệu vào file mẫu .docx (thư mục Data/templates/, có thông tin người bàn giao nên không đưa lên git)
// Tái hiện đúng 3 hàm Apps Script cũ: xuatDocToken / xuatDocCTSMat / xuatDocSimPKI.
const fs = require('fs'), path = require('path'), cfg = require('./config-server');
const { readZip, writeZip } = require('./zip');

// Mỗi loại: file mẫu, tiền tố tên file, các cột bảng thiết bị, cột căn giữa (0 = cột đầu)
const SPECS = {
  TOKEN:  { file: 'token.docx',  prefix: 'TOKEN',  center: [0, 2, 3, 4],    cols: (r, i) => [String(i + 1), r.name, r.password, r.code, r.device] },       // TT | Tên CTS | Mật khẩu | Số hiệu CTS | Số hiệu Token
  MAT:    { file: 'mat.docx',    prefix: 'MAT',    center: [0, 2, 3],       cols: (r, i) => [String(i + 1), r.name, r.device, r.password, ''] },          // TT | Tên trang thiết bị | Số hiệu | Mật khẩu | Ghi chú
  SIMPKI: { file: 'simpki.docx', prefix: 'SIMPKI', center: [0, 2, 3, 4],    cols: (r, i) => [String(i + 1), r.name, r.device, '', '123456', ''] }          // TT | Tên CTS | ICCID | SĐT (điền tay) | Mật khẩu ban đầu | Ghi chú
};

/** Loại biên bản theo loại thiết bị của dòng đầu tiên (giống DIEUPHOI.gs) */
function kindOf(type) {
  const t = String(type || '').normalize('NFC').toUpperCase();
  return t.includes('SIMPKI') ? 'SIMPKI' : (t.includes('MẬT') || t.includes('MAT')) ? 'MAT' : 'TOKEN';
}

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const textOf = xml => xml.replace(/<w:tab\/>/g, '\t').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const PH = /\{\{(MA_BIEN_BAN|DON_VI|NGAY|THANG|NAM|TEN_SO|TEN_SO_HOA)\}\}/;

/** Thay {{...}} trong nội dung. Placeholder bị Word tách thành nhiều đoạn chữ thì ghép lại cả đoạn văn (dự phòng). */
function fillPlaceholders(xml, map) {
  let out = xml;
  for (const [k, v] of Object.entries(map)) out = out.split(`{{${k}}}`).join(esc(v));
  if (!PH.test(textOf(out))) return out;
  return out.replace(/<w:p[ >][\s\S]*?<\/w:p>/g, p => {
    let t = textOf(p); if (!PH.test(t)) return p;
    for (const [k, v] of Object.entries(map)) t = t.split(`{{${k}}}`).join(v);
    const ppr = (/<w:pPr>[\s\S]*?<\/w:pPr>/.exec(p) || [''])[0], rpr = (/<w:r[ >][\s\S]*?(<w:rPr>[\s\S]*?<\/w:rPr>)/.exec(p) || [])[1] || '';
    return `${/^<w:p[^>]*>/.exec(p)[0]}${ppr}<w:r>${rpr}<w:t xml:space="preserve">${esc(t)}</w:t></w:r></w:p>`;
  });
}

/** 1 ô dữ liệu: giữ khung/viền/căn dọc của ô mẫu; nội dung Times New Roman 12, không đậm, căn lề theo cột.
 *  Giãn dòng và đệm ô được chuẩn hóa như ô Apps Script tạo mới (ô mẫu có giá trị riêng làm số thứ tự bị nâng lên/lệch). */
function buildCell(cell, text, center) {
  let tcPr = (/<w:tcPr>[\s\S]*?<\/w:tcPr>/.exec(cell) || ['<w:tcPr/>'])[0]
    .replace(/<w:(top|bottom) w:w="[^"]*" w:type="dxa"\/>(?=[\s\S]*<\/w:tcMar>)/g, '<w:$1 w:w="100" w:type="dxa"/>');
  // bỏ đánh số tự động (numPr), thụt lề và giãn dòng riêng của ô mẫu
  let pPr = (/<w:pPr>[\s\S]*?<\/w:pPr>/.exec(cell) || ['<w:pPr></w:pPr>'])[0]
    .replace(/<w:jc [^>]*\/>/g, '').replace(/<w:numPr>[\s\S]*?<\/w:numPr>/g, '').replace(/<w:ind [^>]*\/>/g, '').replace(/<w:spacing [^>]*\/>/g, '');
  const fmt = `<w:spacing w:before="0" w:after="0" w:line="276" w:lineRule="auto"/><w:jc w:val="${center ? 'center' : 'left'}"/>`;
  pPr = pPr.includes('<w:rPr>') ? pPr.replace('<w:rPr>', fmt + '<w:rPr>') : pPr.replace('</w:pPr>', fmt + '</w:pPr>');
  const run = text === '' ? '' : `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/><w:b w:val="0"/><w:bCs w:val="0"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
  return `<w:tc>${tcPr}<w:p>${pPr}${run}</w:p></w:tc>`;
}

/** Bảng thiết bị = bảng có ô đầu là "TT". Giữ dòng tiêu đề, bỏ dòng mẫu, thêm mỗi thiết bị 1 dòng (nhân bản từ dòng mẫu đầu tiên). */
function fillTable(xml, spec, rows) {
  const tbl = [...xml.matchAll(/<w:tbl>[\s\S]*?<\/w:tbl>/g)].find(m => {
    const first = /<w:tc>[\s\S]*?<\/w:tc>/.exec(m[0]); return first && textOf(first[0]).trim() === 'TT';
  });
  if (!tbl) throw new Error('Không tìm thấy bảng danh sách thiết bị trong file mẫu (ô đầu tiên của bảng phải là "TT")');
  const trs = [...tbl[0].matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)];
  if (trs.length < 2) throw new Error('Bảng thiết bị trong file mẫu cần có ít nhất 1 dòng mẫu bên dưới dòng tiêu đề');
  const proto = trs[1][0], cells = [...proto.matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)], open = proto.slice(0, cells[0].index);
  const newRows = rows.map((r, i) => open + spec.cols(r, i).map((t, c) => buildCell(cells[Math.min(c, cells.length - 1)][0], t, spec.center.includes(c))).join('') + '</w:tr>');
  const headEnd = trs[0].index + trs[0][0].length;
  return xml.replace(tbl[0], tbl[0].slice(0, headEnd) + newRows.join('') + '</w:tbl>');
}

/** rows: các dòng chứng thư đã chọn (theo thứ tự), code: mã biên bản, now: thời điểm xuất (ngày ghi trên biên bản) */
function build(code, rows, now = new Date(), tpl = null) {   // tpl: { file, orgName } — file mẫu của tổ chức (Lần 146); không truyền = mẫu chung cũ
  if (!rows.length) throw new Error('Chưa chọn thiết bị nào');
  const kind = kindOf(rows[0].type), spec = SPECS[kind], file = tpl ? tpl.file : path.join(cfg.TEMPLATES_DIR, spec.file);
  if (!file || !fs.existsSync(file)) throw new Error(tpl ? `Tổ chức của bạn chưa có file mẫu "${spec.file}": quản trị viên tổ chức tải lên ở Quản trị → Cấu hình tổ chức.` : `Thiếu file mẫu biên bản: Data/templates/${spec.file}`);
  const p2 = n => String(n).padStart(2, '0'), ngay = p2(now.getDate()), thang = p2(now.getMonth() + 1), nam = String(now.getFullYear());
  const maBB = code || '..........', donVi = rows[0].manager || '..........';
  const entries = readZip(fs.readFileSync(file)), doc = entries.find(e => e.name === 'word/document.xml');
  if (!doc) throw new Error(`File mẫu ${spec.file} không phải .docx hợp lệ`);
  let xml = doc.data.toString('utf8');
  const so = (tpl && tpl.orgName) || '';
  xml = fillPlaceholders(xml, { MA_BIEN_BAN: maBB, DON_VI: donVi, NGAY: ngay, THANG: thang, NAM: nam, TEN_SO: so, TEN_SO_HOA: so.toLocaleUpperCase('vi-VN') });
  xml = fillTable(xml, spec, rows);
  doc.data = Buffer.from(xml, 'utf8');
  const safe = String(code || 'BB').replace(/[\\/:*?"<>|\s]+/g, '_');
  return { filename: `BB_${spec.prefix}_${safe}_${ngay}${thang}${nam}.docx`, buffer: writeZip(entries), kind, count: rows.length };
}

module.exports = { build, kindOf };

/** Biên bản THU HỒI (Lần 333): bảng TT | Tên cơ quan, đơn vị sử dụng | Số hiệu (= mã thiết bị) | Lý do thu hồi | Ghi chú. Không có chữ ký số: in ra ký tay.
 *  rows: { manager, device, reason }; tpl: { file, orgName }; at: thời điểm lập biên bản (ngày ghi trên biên bản) */
const RECALL_SPEC = { prefix: 'THUHOI', center: [0, 2], cols: (r, i) => [String(i + 1), r.manager, r.device, r.reason, ''] };
function buildRecall(code, rows, at = new Date(), tpl = null) {
  if (!rows.length) throw new Error('Chưa chọn chứng thư nào');
  const file = tpl && tpl.file;
  if (!file || !fs.existsSync(file)) throw new Error('Tổ chức của bạn chưa có file mẫu "thuhoi.docx": quản trị viên tổ chức tải lên ở Quản trị → Cấu hình tổ chức.');
  const p2 = n => String(n).padStart(2, '0'), ngay = p2(at.getDate()), thang = p2(at.getMonth() + 1), nam = String(at.getFullYear());
  const units = [...new Set(rows.map(r => r.manager).filter(Boolean))], donVi = units.length ? units.join('; ') : '..........';
  const entries = readZip(fs.readFileSync(file)), doc = entries.find(e => e.name === 'word/document.xml');
  if (!doc) throw new Error('File mẫu thuhoi.docx không phải .docx hợp lệ');
  const so = (tpl && tpl.orgName) || '';
  let xml = fillPlaceholders(doc.data.toString('utf8'), { MA_BIEN_BAN: code || '..........', DON_VI: donVi, NGAY: ngay, THANG: thang, NAM: nam, TEN_SO: so, TEN_SO_HOA: so.toLocaleUpperCase('vi-VN') });
  xml = fillTable(xml, RECALL_SPEC, rows);
  doc.data = Buffer.from(xml, 'utf8');
  const safe = String(code || 'BB').replace(/[\/:*?"<>|\s]+/g, '_');
  return { filename: `BB_THUHOI_${safe}_${ngay}${thang}${nam}.docx`, buffer: writeZip(entries), count: rows.length };
}
module.exports.buildRecall = buildRecall;
