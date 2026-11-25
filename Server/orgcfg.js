// server/orgcfg.js — cấu hình RIÊNG từng tổ chức (Lần 146): logo và file mẫu biên bản. Lưu ở Data/org/<id tổ chức>/ (cùng sao lưu với Data).
// Tổ chức mặc định (tổ chức đầu tiên, KH&CN) không có file mẫu riêng thì dùng mẫu chung Data/templates (tương thích cũ). Tổ chức khác PHẢI tự tải file mẫu của mình lên:
// mẫu chung có thông tin cá nhân của bên giao nên không dùng chéo sang tổ chức khác.
const fs = require('fs'), path = require('path'), cfg = require('./config-server');
const ROOT = path.join(cfg.DATA_DIR, 'org');
const dirOf = id => path.join(ROOT, String(+id));
const LOGO_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const MAGIC = { png: b => b.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])), jpg: b => b[0] === 0xff && b[1] === 0xd8, webp: b => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP' };
const TEMPLATES = { thuhoi: { file: 'thuhoi.docx', label: 'Biên bản thu hồi sản phẩm mật mã (chứng thư số)' }, token: { file: 'token.docx', label: 'Biên bản giao / nhận chứng thư số (token)' }, mat: { file: 'mat.docx', label: 'Biên bản bàn giao sản phẩm mật mã' }, simpki: { file: 'simpki.docx', label: 'Biên bản giao / nhận SIM-PKI' },
  taisan: { file: 'taisan.docx', label: 'Biên bản bàn giao / thu hồi thiết bị, tài sản khác (không bắt buộc: chưa tải lên thì dùng mẫu có sẵn)', optional: true } };   // Lần 398
const MAX_LOGO = 400 * 1024, MAX_TPL = 3 * 1024 * 1024;

const logoFile = id => { const d = dirOf(id); for (const [mime, ext] of Object.entries(LOGO_TYPES)) { const f = path.join(d, 'logo.' + ext); if (fs.existsSync(f)) return { file: f, mime, ext }; } return null; };
const logoV = id => { try { const l = id && logoFile(id); return l ? Math.floor(fs.statSync(l.file).mtimeMs / 1000) : 0; } catch { return 0; } };
function setLogo(id, buf, mime) {
  const ext = LOGO_TYPES[mime]; if (!ext) throw Object.assign(new Error('Logo chỉ nhận ảnh PNG, JPG hoặc WEBP.'), { expose: true, code: 400 });
  if (buf.length > MAX_LOGO) throw Object.assign(new Error('Logo lớn hơn 400 KB. Hãy dùng ảnh nhỏ hơn (khoảng 256 × 256 điểm ảnh).'), { expose: true, code: 413 });
  if (buf.length < 100 || !MAGIC[ext](buf)) throw Object.assign(new Error('Nội dung file không phải ảnh ' + ext.toUpperCase() + '.'), { expose: true, code: 400 });
  fs.mkdirSync(dirOf(id), { recursive: true }); removeLogo(id); fs.writeFileSync(path.join(dirOf(id), 'logo.' + ext), buf);
}
const removeLogo = id => { const l = logoFile(id); if (l) fs.unlinkSync(l.file); };

/** File mẫu biên bản cho tổ chức: riêng của tổ chức → (chỉ tổ chức mặc định) mẫu chung → null */
function templateFile(orgId, key, defaultOrgId) {
  const spec = TEMPLATES[key], own = path.join(dirOf(orgId), 'templates', spec.file);
  if (fs.existsSync(own)) return { file: own, source: 'org' };
  if (orgId === defaultOrgId) { const g = path.join(cfg.TEMPLATES_DIR, spec.file); if (fs.existsSync(g)) return { file: g, source: 'default' }; }
  return null;
}
function setTemplate(id, key, buf) {
  const { readZip } = require('./zip'), bad = m => Object.assign(new Error(m), { expose: true, code: 400 });
  if (!TEMPLATES[key]) throw bad('Loại mẫu không hợp lệ.');
  if (buf.length > MAX_TPL) throw Object.assign(new Error('File mẫu lớn hơn 3 MB.'), { expose: true, code: 413 });
  let doc; try { doc = readZip(buf).find(e => e.name === 'word/document.xml'); } catch { throw bad('Đây không phải file Word (.docx) hợp lệ.'); }
  if (!doc) throw bad('Đây không phải file Word (.docx) hợp lệ.');
  const xml = doc.data.toString('utf8'), text = xml.replace(/<[^>]+>/g, '');
  if (!/\{\{MA_BIEN_BAN\}\}/.test(text)) throw bad('File mẫu cần có chỗ điền {{MA_BIEN_BAN}} (xem hướng dẫn trên trang).');
  if (!/<w:tbl>/.test(xml) || !/TT/.test(text)) throw bad('File mẫu cần có bảng danh sách thiết bị, ô đầu tiên của bảng là "TT".');
  const d = path.join(dirOf(id), 'templates'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, TEMPLATES[key].file), buf);
}
const removeTemplate = (id, key) => { const f = path.join(dirOf(id), 'templates', TEMPLATES[key].file); if (fs.existsSync(f)) fs.unlinkSync(f); };
const templateInfo = (orgId, defaultOrgId) => Object.entries(TEMPLATES).map(([key, s]) => { const t = templateFile(orgId, key, defaultOrgId); return { key, label: s.label, source: t ? t.source : s.optional ? 'builtin' : 'none', size: t ? fs.statSync(t.file).size : 0 }; });
module.exports = { dirOf, logoFile, logoV, setLogo, removeLogo, templateFile, setTemplate, removeTemplate, templateInfo, TEMPLATES, LOGO_TYPES, ROOT };
