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

/** Thay {{...}} trong nội dung. Placeholder bị Word tách thành nhiều đoạn chữ thì ghép lại cả đoạn văn (dự phòng). */
function fillPlaceholders(xml, map) {
  let out = xml;
  for (const [k, v] of Object.entries(map)) out = out.split(`{{${k}}}`).join(esc(v));
  const PH = new RegExp(`\\{\\{(${Object.keys(map).join('|')})\\}\\}`);   // chỉ các khóa của lần điền này (mỗi loại biên bản một bộ khóa)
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

/* ===== Lần 398: biên bản BÀN GIAO / THU HỒI thiết bị điện tử và tài sản khác =====
 * Mẫu: file "taisan.docx" của tổ chức (Quản trị → Cấu hình tổ chức) nếu có; chưa có thì dùng MẪU CÓ SẴN dựng ở dưới (không chứa thông tin riêng).
 * Khóa điền được: {{MA_BIEN_BAN}} {{TIEU_DE}} {{HANH_DONG}} {{NGAY}} {{THANG}} {{NAM}} {{GIO}} {{TEN_SO}} {{TEN_SO_HOA}} {{BEN_GIAO}} {{DAI_DIEN_GIAO}} {{CHUC_VU_GIAO}}
 * {{BEN_NHAN}} {{DAI_DIEN_NHAN}} {{CHUC_VU_NHAN}} {{SO_LUONG}} {{GHI_CHU}}. Bảng tài sản: ô đầu "TT", cột TT | Mã tài sản | Tên tài sản | Hãng / Model | Số serial | Tình trạng | Ghi chú. */
const ASSET_SPEC = { center: [0, 1, 4, 5], cols: (r, i) => [String(i + 1), r.code, r.name, r.model, r.serial, r.condition, r.note || ''] };
const ASSET_KEYS = ['MA_BIEN_BAN', 'TIEU_DE', 'HANH_DONG', 'NGAY', 'THANG', 'NAM', 'GIO', 'TEN_SO', 'TEN_SO_HOA', 'BEN_GIAO', 'DAI_DIEN_GIAO', 'CHUC_VU_GIAO', 'BEN_NHAN', 'DAI_DIEN_NHAN', 'CHUC_VU_NHAN', 'SO_LUONG', 'GHI_CHU'];
/** Mẫu có sẵn (.docx, A4, Times New Roman 13) — dựng bằng mã, không cần file */
function defaultAssetTemplate() {
  const F = '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/>';
  const run = (t, o = {}) => `<w:r><w:rPr>${F}${o.b ? '<w:b/><w:bCs/>' : ''}${o.i ? '<w:i/><w:iCs/>' : ''}<w:sz w:val="${o.sz || 26}"/><w:szCs w:val="${o.sz || 26}"/>${o.u ? '<w:u w:val="single"/>' : ''}</w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`;
  const par = (runs, o = {}) => `<w:p><w:pPr><w:spacing w:before="${o.before || 0}" w:after="${o.after ?? 60}" w:line="${o.line || 288}" w:lineRule="auto"/>${o.ind ? '<w:ind w:firstLine="567"/>' : ''}<w:jc w:val="${o.jc || 'both'}"/></w:pPr>${runs}</w:p>`;
  const NB = '<w:tblBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/><w:insideH w:val="nil"/><w:insideV w:val="nil"/></w:tblBorders>';
  const cell = (w, inner, pr = '') => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${pr}</w:tcPr>${inner}</w:tc>`;
  const plain = (widths, cells) => `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/>${NB}<w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${widths.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid><w:tr>${cells.map((c, i) => cell(widths[i], c)).join('')}</w:tr></w:tbl>`;
  const head = plain([3700, 5650], [
    par(run('{{TEN_SO_HOA}}', { b: true, sz: 24 }), { jc: 'center', after: 0 }) + par(run('–––––––', { sz: 24 }), { jc: 'center', after: 0 }) + par(run('Số: {{MA_BIEN_BAN}}', { sz: 24 }), { jc: 'center' }),
    par(run('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', { b: true, sz: 24 }), { jc: 'center', after: 0 }) + par(run('Độc lập - Tự do - Hạnh phúc', { b: true, u: true }), { jc: 'center', after: 0 }) + par(run('Ngày {{NGAY}} tháng {{THANG}} năm {{NAM}}', { i: true }), { jc: 'center', before: 120 })
  ]);
  const B = 'w:val="single" w:sz="4" w:space="0" w:color="000000"', BD = `<w:tblBorders><w:top ${B}/><w:left ${B}/><w:bottom ${B}/><w:right ${B}/><w:insideH ${B}/><w:insideV ${B}/></w:tblBorders>`;
  // độ rộng cột (twip): mã tài sản (vd skhcn-251126-0002) và "Bình thường" nằm gọn một dòng ở cỡ 12
  const W = [500, 2250, 1900, 1450, 1150, 1350, 750], HD = ['TT', 'Mã tài sản', 'Tên tài sản', 'Hãng / Model', 'Số serial', 'Tình trạng', 'Ghi chú'];
  const tcell = (w, t, b) => cell(w, par(run(t, { b, sz: 24 }), { jc: 'center', after: 0, line: 276 }), '<w:vAlign w:val="center"/>');
  const list = `<w:tbl><w:tblPr><w:tblW w:w="${W.reduce((a, b) => a + b, 0)}" w:type="dxa"/>${BD}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${W.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>
<w:tr><w:trPr><w:tblHeader/></w:trPr>${W.map((w, i) => tcell(w, HD[i], true)).join('')}</w:tr><w:tr>${W.map(w => tcell(w, '', false)).join('')}</w:tr></w:tbl>`;
  const sign = plain([4675, 4675], [
    par(run('ĐẠI DIỆN BÊN GIAO', { b: true }), { jc: 'center', after: 0 }) + par(run('(Ký, ghi rõ họ tên)', { i: true }), { jc: 'center', after: 1400 }) + par(run('{{DAI_DIEN_GIAO}}', { b: true }), { jc: 'center' }),
    par(run('ĐẠI DIỆN BÊN NHẬN', { b: true }), { jc: 'center', after: 0 }) + par(run('(Ký, ghi rõ họ tên)', { i: true }), { jc: 'center', after: 1400 }) + par(run('{{DAI_DIEN_NHAN}}', { b: true }), { jc: 'center' })
  ]);
  const body = head
    + par(run('{{TIEU_DE}}', { b: true, sz: 28 }), { jc: 'center', before: 360, after: 240 })
    + par(run('Hôm nay, hồi {{GIO}} ngày {{NGAY}}/{{THANG}}/{{NAM}}, tại {{TEN_SO}}, chúng tôi gồm:'), { ind: true })
    + par(run('1. Bên giao: ', { b: true }) + run('{{BEN_GIAO}}'), { ind: true })
    + par(run('Ông / Bà: {{DAI_DIEN_GIAO}}') + run('          Chức vụ: {{CHUC_VU_GIAO}}'), { ind: true })
    + par(run('2. Bên nhận: ', { b: true }) + run('{{BEN_NHAN}}'), { ind: true })
    + par(run('Ông / Bà: {{DAI_DIEN_NHAN}}') + run('          Chức vụ: {{CHUC_VU_NHAN}}'), { ind: true })
    + par(run('Hai bên thống nhất {{HANH_DONG}} {{SO_LUONG}} tài sản như sau:'), { ind: true, after: 120 })
    + list
    + par(run('Ghi chú: {{GHI_CHU}}'), { ind: true, before: 120 })
    + par(run('Bên nhận đã kiểm tra, nhận đủ số tài sản nêu trên đúng tình trạng ghi trong biên bản và có trách nhiệm quản lý, sử dụng đúng mục đích. Biên bản được lập thành 02 bản có giá trị như nhau, mỗi bên giữ 01 bản.'), { ind: true, after: 240 })
    + sign;
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="851" w:bottom="1134" w:left="1701" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return writeZip([
    { name: '[Content_Types].xml', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>') },
    { name: '_rels/.rels', data: Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>') },
    { name: 'word/document.xml', data: Buffer.from(doc, 'utf8') }
  ]);
}
/** m: ảnh chụp biên bản { code, kind: 'issue'|'recall', at, orgName, giver: {unit,name,position}, receiver: {...}, note, items: [{code,name,model,serial,condition,note}] }; tplFile: file mẫu của tổ chức hoặc null */
function buildAsset(m, tplFile) {
  if (!m.items.length) throw new Error('Chưa chọn tài sản nào');
  const at = new Date(m.at), p2 = n => String(n).padStart(2, '0'), issue = m.kind === 'issue', dots = s => s || '..............................';
  const src = tplFile && fs.existsSync(tplFile) ? fs.readFileSync(tplFile) : defaultAssetTemplate();
  const entries = readZip(src), doc = entries.find(e => e.name === 'word/document.xml');
  if (!doc) throw new Error('File mẫu taisan.docx không phải .docx hợp lệ');
  const map = { MA_BIEN_BAN: m.code, TIEU_DE: issue ? 'BIÊN BẢN BÀN GIAO TÀI SẢN' : 'BIÊN BẢN THU HỒI TÀI SẢN', HANH_DONG: issue ? 'bàn giao' : 'thu hồi',
    NGAY: p2(at.getDate()), THANG: p2(at.getMonth() + 1), NAM: String(at.getFullYear()), GIO: `${p2(at.getHours())} giờ ${p2(at.getMinutes())}`,
    TEN_SO: m.orgName || '', TEN_SO_HOA: (m.orgName || '').toLocaleUpperCase('vi-VN'),
    BEN_GIAO: dots(m.giver.unit), DAI_DIEN_GIAO: dots(m.giver.name), CHUC_VU_GIAO: dots(m.giver.position),
    BEN_NHAN: dots(m.receiver.unit), DAI_DIEN_NHAN: dots(m.receiver.name), CHUC_VU_NHAN: dots(m.receiver.position),
    SO_LUONG: String(m.items.length).padStart(2, '0'), GHI_CHU: m.note || 'Không' };
  for (const k of ASSET_KEYS) if (!(k in map)) map[k] = '';
  let xml = fillPlaceholders(doc.data.toString('utf8'), map);
  xml = fillTable(xml, ASSET_SPEC, m.items);
  doc.data = Buffer.from(xml, 'utf8');
  return { filename: `BB_${issue ? 'BANGIAO' : 'THUHOI'}_TAISAN_${String(m.code).replace(/[\\/:*?"<>|\s]+/g, '_')}.docx`, buffer: writeZip(entries), count: m.items.length };
}
module.exports.buildAsset = buildAsset;
module.exports.defaultAssetTemplate = defaultAssetTemplate;
