// server/cts-import.js — import file Excel của Cục Chứng thực số: BỔ SUNG mã thiết bị (token), mã CTS, mật khẩu
// cho các chứng thư đang "CHỜ CẤP PHÁT" đã có sẵn. Không thêm chứng thư mới, không ghi đè dữ liệu đã có.
const { readXlsx } = require('./xlsx-read');

const fold = s => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();                       // so khớp tên, không phân biệt hoa/thường
const plain = s => fold(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');                      // bỏ dấu: nhận diện tiêu đề cột
const LABEL = { device: 'Mã thiết bị (token)', code: 'Mã CTS', password: 'Mật khẩu' };

/** Đọc file → các dòng { line, name, org, code, device, password }. Cột "Số định danh" (CCCD) KHÔNG được đọc. */
function parse(buf) {
  const rows = readXlsx(buf);
  const head = rows.findIndex(r => r.some(c => plain(c).includes('ten chung thu')));
  if (head < 0) throw new Error('Không thấy dòng tiêu đề. File cần có cột "Tên chứng thư chữ ký số", "Số hiệu CTCKS", "Số hiệu thiết bị", "Mật khẩu thiết bị"');
  const H = rows[head].map(plain), col = (...keys) => H.findIndex(h => keys.some(k => h.includes(k)));
  const c = { name: col('ten chung thu'), org: col('to chuc'), code: col('so hieu ctcks', 'so hieu cts', 'ma chung thu'),
    device: col('so hieu thiet bi', 'ma token', 'ma thiet bi'), password: col('mat khau') };
  const missing = [['name', 'Tên chứng thư chữ ký số'], ['code', 'Số hiệu CTCKS'], ['device', 'Số hiệu thiết bị'], ['password', 'Mật khẩu thiết bị']].filter(([k]) => c[k] < 0).map(x => x[1]);
  if (missing.length) throw new Error('File thiếu cột: ' + missing.join(', '));
  const get = (r, k) => c[k] >= 0 ? String(r[c[k]] ?? '').trim() : '';
  return rows.slice(head + 1).map((r, i) => ({ line: head + 2 + i, name: get(r, 'name'), org: get(r, 'org'), code: get(r, 'code'), device: get(r, 'device'), password: get(r, 'password') }))
    .filter(r => r.name || r.code || r.device || r.password);
}

/** Ghép dòng file với chứng thư đang chờ cấp phát (theo tên; trùng tên thì phân biệt bằng đơn vị) */
function plan(fileRows, certs, today) {
  const byName = new Map(), used = new Set(), ready = [], skipped = [];
  certs.forEach(r => { const k = fold(r.name); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(r); });
  for (const f of fileRows) {
    const skip = reason => skipped.push({ line: f.line, name: f.name, reason });
    if (!f.name) { skip('Thiếu tên chứng thư'); continue; }
    if (!f.code && !f.device && !f.password) { skip('Dòng không có mã thiết bị, mã CTS và mật khẩu'); continue; }
    const all = byName.get(fold(f.name)) || [], cands = all.filter(r => r.state === 'CHỜ CẤP PHÁT' && !used.has(r.id));
    if (!all.length) { skip('Không có trong danh sách chứng thư'); continue; }
    if (!cands.length) { skip(`Không ở trạng thái chờ cấp phát (hiện là: ${[...new Set(all.map(r => r.state || 'chưa có tình trạng'))].join(', ')})`); continue; }
    let pick = cands;
    if (cands.length > 1) pick = cands.filter(r => r.manager && plain(f.org).includes(plain(r.manager)));
    if (pick.length !== 1) { skip(`Trùng tên với ${cands.length} chứng thư chờ cấp phát, không xác định được chứng thư nào`); continue; }
    const r = pick[0], set = {}, clash = [];
    for (const k of ['device', 'code', 'password']) {
      if (!f[k]) continue;
      if (!r[k]) set[k] = f[k]; else if (r[k] !== f[k]) clash.push(LABEL[k]);
    }
    if (clash.length) { skip(`Đã có ${clash.join(', ')} khác với file (không ghi đè)`); continue; }
    if (!Object.keys(set).length) { skip('Đã có đủ thông tin giống file, không cần bổ sung'); continue; }
    used.add(r.id);
    // nhận về: đổi tình trạng, ghi ngày nhận (nếu chưa có), bàn giao đang trống → ĐANG LƯU TRỮ
    Object.assign(set, { state: 'ĐÃ NHẬN VỀ', received: r.received || today, hstate: r.hstate || 'ĐANG LƯU TRỮ' });
    ready.push({ line: f.line, name: f.name, id: r.id, unit: r.manager, set });
  }
  return { ready, skipped };
}

module.exports = { parse, plan };
