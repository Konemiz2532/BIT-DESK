// server/xlsx-read.js — đọc file .xlsx (sheet đầu tiên) thành mảng các dòng; không cần thư viện ngoài
const { readZip } = require('./zip');

const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
const colNum = ref => [...ref.replace(/\d+/g, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const texts = xml => unesc([...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => m[1]).join(''));

/** Trả về mảng các dòng, mỗi dòng là mảng chuỗi (ô trống = ''). Chữ số có số 0 đầu được giữ nguyên nếu ô là văn bản. */
function readXlsx(buf) {
  const files = new Map(readZip(buf).map(e => [e.name, e.data.toString('utf8')]));
  const wb = files.get('xl/workbook.xml');
  if (!wb) throw new Error('Không phải file Excel .xlsx hợp lệ (nếu là file .xls cũ, hãy lưu lại dạng .xlsx)');
  let target = 'worksheets/sheet1.xml';
  const first = /<sheet\b[^>]*?r:id="([^"]+)"/.exec(wb);
  if (first) {
    const rel = new RegExp(`<Relationship\\b[^>]*Id="${first[1]}"[^>]*>`).exec(files.get('xl/_rels/workbook.xml.rels') || '');
    const t = rel && /Target="([^"]+)"/.exec(rel[0]);
    if (t) target = t[1].replace(/^\//, '').replace(/^xl\//, '');
  }
  const sheet = files.get('xl/' + target);
  if (!sheet) throw new Error('Không đọc được sheet đầu tiên của file Excel');
  const sst = [...(files.get('xl/sharedStrings.xml') || '').matchAll(/<si(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/si>)/g)].map(m => m[1] ? texts(m[1]) : '');
  const rows = [];
  for (const rm of sheet.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = [];
    for (const cm of (rm[1] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Z]+\d+)"/.exec(cm[1]), type = (/\bt="(\w+)"/.exec(cm[1]) || [])[1], body = cm[2] || '', v = /<v>([\s\S]*?)<\/v>/.exec(body);
      let val = '';
      if (type === 's') val = v ? (sst[+v[1]] ?? '') : '';
      else if (type === 'inlineStr') val = texts(body);
      else if (v) val = type === 'str' ? unesc(v[1]) : type === 'b' ? (v[1] === '1' ? 'TRUE' : 'FALSE') : String(Number(v[1]));
      r[ref ? colNum(ref[1]) : r.length] = val;
    }
    rows.push(Array.from(r, x => x ?? ''));
  }
  return rows;
}

module.exports = { readXlsx };
