// server/attachments.js — file đính kèm (Data/attachments/), lưu danh sách trong bảng files của data.db.
// Dùng chung cho nhiều loại đối tượng: kind = 'task' (Ghi chú / Kết quả của nhiệm vụ nhập trên web), sau này 'proposal' (phiếu đề nghị).
// Quyền theo từng loại do nơi đăng ký quy định (register): canView = tải xuống, canEdit = thêm / xóa file.
// Chỉ nhận Word, Excel, PDF, zip, ảnh (không nhận PowerPoint); mỗi file ≤ MAX_MB. Tên file lưu trên đĩa là chuỗi ngẫu nhiên, tên gốc chỉ nằm trong CSDL.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const cfg = require('./config-server'), { db } = require('./db'), auth = require('./auth'), { crc32 } = require('./zip');

const DIR = path.join(cfg.DATA_DIR, 'attachments');
const MAX_MB = 20, MAX_PER_SLOT = 10;
db.exec(`CREATE TABLE IF NOT EXISTS files (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL,                -- loại đối tượng: task | proposal
  owner_id    INTEGER NOT NULL,             -- id đối tượng (tasks.id ...)
  slot        TEXT NOT NULL DEFAULT '',     -- ô gắn file: note (Ghi chú) | result (Kết quả)
  name        TEXT NOT NULL,                -- tên file gốc (hiện cho người dùng)
  stored      TEXT NOT NULL UNIQUE,         -- tên file trong Data/attachments/
  mime        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  uploaded_by INTEGER,
  uploaded_at INTEGER NOT NULL
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_files_owner ON files(kind, owner_id)');

// Đuôi được nhận → [kiểu MIME, kiểm tra vài byte đầu file (chặn file đổi đuôi)]
const OLE = b => b.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex')); // .doc / .xls (định dạng Office cũ)
const ZIP = b => b.subarray(0, 4).equals(Buffer.from('504b0304', 'hex'));
const OOXML = b => ZIP(b) && !b.includes('ppt/presentation.xml'); // .docx / .xlsx; PowerPoint đổi đuôi thì không nhận
const TYPES = {
  pdf: ['application/pdf', b => b.subarray(0, 5).toString('latin1') === '%PDF-'],
  doc: ['application/msword', OLE], xls: ['application/vnd.ms-excel', OLE],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', OOXML],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', OOXML],
  zip: ['application/zip', ZIP],
  jpg: ['image/jpeg', b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff], jpeg: ['image/jpeg', b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  png: ['image/png', b => b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))],
  gif: ['image/gif', b => b.subarray(0, 4).toString('latin1') === 'GIF8'],
  webp: ['image/webp', b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP']
};
const SLOTS = { task: ['note', 'result'], proposal: [''], meeting: [''], chat: [''], hts: [''], feedback: ['', 'result'] };   // feedback (Lần 322): '' = ảnh người gửi đính kèm, 'result' = ảnh root gửi kèm kết quả
const rules = {}; // kind → { canView(u, id), canEdit(u, id), label(id) }
/** Đăng ký loại đối tượng có file đính kèm */
const register = (kind, r) => { rules[kind] = r; };

const fail = (msg, code = 400) => Object.assign(new Error(msg), { expose: true, code });
const userNames = () => new Map(auth.adb.prepare('SELECT id, full_name, username FROM users').all().map(x => [x.id, x.full_name || x.username]));
const pub = (f, names) => ({ id: f.id, slot: f.slot, name: f.name, size: f.size, uploaded_by: f.uploaded_by, uploaded_by_name: names.get(f.uploaded_by) || '', uploaded_at: f.uploaded_at });
/** File của nhiều đối tượng cùng loại → Map(owner_id → [file]) (gắn vào danh sách nhiệm vụ) */
function listFor(kind, ids) {
  const out = new Map(); if (!ids.length) return out;
  const names = userNames(), want = new Set(ids);
  for (const f of db.prepare('SELECT * FROM files WHERE kind = ? ORDER BY id').all(kind))
    if (want.has(f.owner_id)) (out.get(f.owner_id) || out.set(f.owner_id, []).get(f.owner_id)).push(pub(f, names));
  return out;
}
/** Tên file an toàn để hiện / tải: bỏ đường dẫn, ký tự điều khiển và ký tự cấm của Windows */
const cleanName = s => String(s || '').normalize('NFC').split(/[\\/]/).pop().replace(/[\x00-\x1f<>:"|?*]/g, '_').trim().slice(0, 180);

/** Nhận một file: req = thân nhị phân, ?slot=&name= (tên gốc). Trả về dòng file mới.
 *  opts.checked: nơi gọi đã tự kiểm quyền (tin nhắn: file nhận trước, gắn vào tin sau — ownerId = 0 lúc nhận), opts.noLimit: không giới hạn số file / mục */
async function upload(req, u, kind, ownerId, readRaw, opts = {}) {
  const r = rules[kind]; if (!r || !(opts.checked || r.canEdit(u, ownerId))) throw fail('Bạn không được đính kèm file cho mục này.', 403);
  const q = new URL(req.url, 'http://x').searchParams, slot = q.get('slot') || '', name = cleanName(q.get('name'));
  if (!(SLOTS[kind] || []).includes(slot)) throw fail('Vị trí đính kèm không hợp lệ');
  const ext = path.extname(name).slice(1).toLowerCase(), t = TYPES[ext];
  if (!name || !t) throw fail(`File "${name || '?'}" không được nhận. Chỉ nhận Word, Excel, PDF, zip và ảnh (không nhận PowerPoint).`);
  if (opts.imagesOnly && !/^image\//.test(t[0])) throw fail(`"${name}" không phải ảnh. Chỉ nhận ảnh JPG, PNG, GIF, WebP.`);
  if (+req.headers['content-length'] > MAX_MB * 1048576) throw fail(`File "${name}" lớn hơn ${MAX_MB} MB.`, 413);
  if (!opts.noLimit && db.prepare('SELECT COUNT(*) AS c FROM files WHERE kind = ? AND owner_id = ? AND slot = ?').get(kind, ownerId, slot).c >= MAX_PER_SLOT)
    throw fail(`Mỗi mục đính kèm tối đa ${MAX_PER_SLOT} file.`);
  let buf; try { buf = await readRaw(req, MAX_MB * 1048576); } catch (e) { throw e.code === 413 ? fail(`File "${name}" lớn hơn ${MAX_MB} MB.`, 413) : e; }
  if (!buf.length) throw fail(`File "${name}" rỗng.`);
  if (!t[1](buf)) throw fail(`Nội dung file "${name}" không đúng định dạng .${ext} (file bị đổi đuôi?).`);
  fs.mkdirSync(DIR, { recursive: true });
  const stored = crypto.randomBytes(16).toString('hex') + '.' + ext, file = path.join(DIR, stored);
  fs.writeFileSync(file, buf, { flag: 'wx' });
  try {
    const id = db.prepare('INSERT INTO files (kind, owner_id, slot, name, stored, mime, size, uploaded_by, uploaded_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(kind, ownerId, slot, name, stored, t[0], buf.length, u.id, Date.now()).lastInsertRowid;
    if (!opts.checked) auth.audit(u, 'file_upload', `${name} → ${r.label(ownerId)}`, req); // file gửi trong tin nhắn: không ghi nhật ký (như tin chữ)
    return pub(db.prepare('SELECT * FROM files WHERE id = ?').get(id), userNames());
  } catch (e) { fs.unlink(file, () => {}); throw e; }
}

const getFile = id => db.prepare('SELECT * FROM files WHERE id = ?').get(id);
/** /api/files/:id — GET tải xuống (người xem được đối tượng), DELETE xóa (người sửa được đối tượng) */
async function handle(req, res, p, u, { send }) {
  const fm = p.match(/^\/api\/files\/(\d+)$/); if (!fm) return false;
  const f = getFile(+fm[1]), r = f && rules[f.kind];
  if (!f || !r || !r.canView(u, f.owner_id)) return send(res, 404, { error: 'Không tìm thấy file' }), true;
  if (req.method === 'GET') {
    const file = path.join(DIR, f.stored);
    if (!fs.existsSync(file)) return send(res, 404, { error: 'File không còn trên máy chủ' }), true;
    const ascii = f.name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
    // File trong tin nhắn (Lần 86): nội dung theo id không bao giờ đổi → trình duyệt giữ 1 ngày (khung chat vẽ lại liên tục, ảnh không phải tải lại)
    res.writeHead(200, { 'Content-Type': f.mime, 'Content-Length': f.size, 'Cache-Control': f.kind === 'chat' ? 'private, max-age=86400' : 'private, no-store', 'Content-Security-Policy': 'sandbox',
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}` });
    fs.createReadStream(file).pipe(res);
    return true;
  }
  if (req.method === 'DELETE') {
    if (!auth.canWrite(u) || !r.canEdit(u, f.owner_id)) return send(res, 403, { error: 'Bạn không được xóa file này.' }), true;
    db.prepare('DELETE FROM files WHERE id = ?').run(f.id);
    fs.unlink(path.join(DIR, f.stored), () => {});
    auth.audit(u, 'file_delete', `${f.name} ← ${r.label(f.owner_id)}`, req);
    return send(res, 200, { deleted: f.id }), true;
  }
  return send(res, 405, { error: 'Phương thức không hỗ trợ' }), true;
}

/** Xóa hẳn mọi file của một đối tượng (VD admin xóa phiếu đề nghị). Trả về số file đã xóa */
function removeAll(kind, ownerId) {
  const rows = db.prepare('SELECT id, stored FROM files WHERE kind = ? AND owner_id = ?').all(kind, ownerId);
  db.prepare('DELETE FROM files WHERE kind = ? AND owner_id = ?').run(kind, ownerId);
  rows.forEach(f => fs.unlink(path.join(DIR, f.stored), () => {}));
  return rows.length;
}
/** Xóa một file theo id (VD gửi file trong tin nhắn bị lỗi khi tạo tin) */
function removeOne(id) {
  const f = getFile(id); if (!f) return;
  db.prepare('DELETE FROM files WHERE id = ?').run(id); fs.unlink(path.join(DIR, f.stored), () => {});
}
/** Thống kê cho Quản trị → Hệ thống */
const stats = () => db.prepare('SELECT COUNT(*) AS count, COALESCE(SUM(size), 0) AS size FROM files').get();

/** Sao lưu: ghi thẳng ra res một file zip (không nén lại — Word/Excel/PDF/ảnh vốn đã nén) gồm
 *  attachments/<tên lưu> (giải nén vào thư mục Data/ là khôi phục) + danh-sach.csv (tên gốc, thuộc mục nào, ai tải lên, lúc nào) */
async function backup(res, name) {
  const rows = db.prepare('SELECT * FROM files ORDER BY id').all().filter(f => fs.existsSync(path.join(DIR, f.stored)));
  const names = userNames(), csvCell = v => `"${String(v ?? '').replace(/"/g, '""')}"`, when = t => new Date(t).toLocaleString('vi-VN');
  const csv = '﻿' + [['ID', 'Loại', 'Thuộc', 'Mục', 'Tên file gốc', 'Dung lượng (byte)', 'Người tải lên', 'Thời điểm', 'File lưu'].map(csvCell).join(','),
    ...rows.map(f => [f.id, f.kind, (rules[f.kind] ? rules[f.kind].label(f.owner_id) : f.owner_id), { note: 'Ghi chú', result: 'Kết quả' }[f.slot] || f.slot,
      f.name, f.size, names.get(f.uploaded_by) || '', when(f.uploaded_at), 'attachments/' + f.stored].map(csvCell).join(','))].join('\r\n');
  const total = rows.reduce((s, f) => s + f.size + 100, Buffer.byteLength(csv) + 200);
  if (total > 0xffffffff - 1e6) throw fail('File đính kèm quá 4 GB: hãy sao chép trực tiếp thư mục Data/attachments trên máy chủ.');
  res.writeHead(200, { 'Content-Type': 'application/zip', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${name}"` });
  const write = b => new Promise(ok => { if (res.write(b)) ok(); else res.once('drain', ok); });
  const cd = []; let off = 0;
  const entry = async (n, data) => { // một file zip "store" (method 0), cờ 0x0800 = tên UTF-8
    const nb = Buffer.from(n, 'utf8'), crc = crc32(data), lh = Buffer.alloc(30), ch = Buffer.alloc(46);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(0x21, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(0x21, 14);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    cd.push(ch, nb); await write(lh); await write(nb); await write(data); off += 30 + nb.length + data.length;
  };
  await entry('danh-sach.csv', Buffer.from(csv, 'utf8'));
  for (const f of rows) await entry('attachments/' + f.stored, fs.readFileSync(path.join(DIR, f.stored)));
  const cdBuf = Buffer.concat(cd), end = Buffer.alloc(22), n = rows.length + 1;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(n, 8); end.writeUInt16LE(n, 10); end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(off, 16);
  await write(cdBuf); res.end(end);
  return rows.length;
}

module.exports = { register, listFor, upload, handle, removeAll, removeOne, stats, backup, MAX_MB, MAX_PER_SLOT, EXTS: Object.keys(TYPES) };
