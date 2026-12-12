// server/cts-import.js — import file Excel chứng thư số (Lần 380)
// - Dòng khớp tên với chứng thư đang "CHỜ CẤP PHÁT": BỔ SUNG mã thiết bị, mã CTS, mật khẩu (+ các cột khác còn trống), không ghi đè dữ liệu đã có.
// - Dòng chưa có trong danh sách: THÊM MỚI (nhận về luôn). Tên đã có nhưng không còn chờ cấp phát: bỏ qua (tránh nhân đôi).
// Mặc định khi nhận về: tình trạng ĐÃ NHẬN VỀ, ngày nhận hôm nay, CHƯA có ngày bàn giao, thay đổi về bàn giao ĐANG LƯU TRỮ.
// Đơn vị cấp tự nhận diện theo loại thiết bị: loại có chữ "MẬT" → Văn phòng Tỉnh ủy; các loại còn lại → Cục Chứng thực số và Bảo mật thông tin.
const { readXlsx } = require('./xlsx-read');

const fold = s => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();                       // so khớp tên, không phân biệt hoa/thường
const plain = s => fold(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');                      // bỏ dấu: nhận diện tiêu đề cột
const LABEL = { device: 'Mã thiết bị (token)', code: 'Mã CTS', password: 'Mật khẩu' };

// Danh mục chuẩn (cùng giá trị với CONFIG.DROPDOWNS ở giao diện)
const TYPES = ['CTS TỔ CHỨC', 'CTS CÁ NHÂN', 'SIMPKI', 'CTS MẬT TỔ CHỨC', 'CTS MẬT CÁ NHÂN'];
const ISSUER_TINHUY = 'VĂN PHÒNG TỈNH ỦY', ISSUER_CUC = 'CỤC CHỨNG THỰC SỐ VÀ BẢO MẬT THÔNG TIN';
const STATES = ['ĐÃ ĐỀ NGHỊ', 'CHỜ CẤP PHÁT', 'ĐÃ NHẬN VỀ'], HSTATES = ['ĐANG LƯU TRỮ', 'ĐÃ BÀN GIAO', 'CHỜ THU HỒI', 'ĐÃ THU HỒI'];
const canon = (v, list) => { const k = plain(v); return k ? list.find(x => plain(x) === k) || '' : ''; };
/** Đơn vị cấp theo loại thiết bị ('' nếu chưa biết loại) */
const issuerOf = type => { const t = plain(type); return !t ? '' : /\bmat\b/.test(t) ? ISSUER_TINHUY : ISSUER_CUC; };
/** Chuẩn hoá ngày: yyyy-mm-dd | dd/mm/yyyy | dd-mm-yyyy | số ngày Excel → yyyy-mm-dd ('' nếu không hiểu) */
function isoDay(v) {
  const s = String(v ?? '').trim(); if (!s) return '';
  let y, m, d, x;
  if ((x = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) [y, m, d] = [+x[1], +x[2], +x[3]];
  else if ((x = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(s))) [d, m, y] = [+x[1], +x[2], +x[3]];
  else if (/^\d{5}(\.\d+)?$/.test(s) && +s > 20000 && +s < 80000) { const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(+s) * 864e5); [y, m, d] = [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; }
  else return '';
  const t = new Date(Date.UTC(y, m - 1, d)); if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return '';
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Đọc file → các dòng { line, name, org, code, device, password, type, issuer, doc, received, handover, state, hstate, note, bad[] }. Cột "Số định danh" (CCCD) KHÔNG được đọc. */
function parse(buf) {
  const rows = readXlsx(buf);
  const head = rows.findIndex(r => r.some(c => plain(c).includes('ten chung thu')));
  if (head < 0) throw new Error('Không thấy dòng tiêu đề. File cần có cột "Tên chứng thư chữ ký số" (tải file mẫu để có đủ các cột)');
  const H = rows[head].map(plain), col = (...keys) => H.findIndex(h => keys.some(k => h.includes(k)));
  const c = {
    name: col('ten chung thu'), org: col('to chuc', 'don vi quan ly'), code: col('so hieu ctcks', 'so hieu cts', 'ma chung thu', 'ma cts'),
    device: col('so hieu thiet bi', 'ma token', 'ma thiet bi'), password: col('mat khau'), type: col('loai thiet bi', 'loai cts'), issuer: col('don vi cap'),
    doc: col('so van ban'), doc_date: col('ngay van ban', 'ngay de nghi'), received: col('thoi gian nhan', 'ngay nhan'), handover: col('thoi gian ban giao', 'ngay ban giao'),
    state: col('tinh trang'), hstate: col('thay doi ve ban giao', 'trang thai ban giao'), note: col('ghi chu')
  };
  const get = (r, k) => c[k] >= 0 ? String(r[c[k]] ?? '').trim() : '';
  return rows.slice(head + 1).map((r, i) => {
    const f = { line: head + 2 + i, name: get(r, 'name'), org: get(r, 'org'), code: get(r, 'code'), device: get(r, 'device'), password: get(r, 'password'), doc: get(r, 'doc'), doc_date: '', note: get(r, 'note'), bad: [] };
    { const raw = get(r, 'doc_date'), m = /^(.*?)[\s,;–-]*ngày\s+(\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{4})\s*$/i.exec(f.doc.normalize('NFC'));
      if (m && m[1].trim()) { f.doc = m[1].trim(); if (!raw) f.doc_date = isoDay(m[2].replace(/\s+/g, '')); }   // "1231/SKHCN-CĐS ngày 05/05/2026" gõ chung → tách
      if (raw) { f.doc_date = isoDay(raw); if (!f.doc_date) f.bad.push(`Ngày văn bản đề nghị "${raw}" không phải ngày (dd/mm/yyyy)`); } }
    for (const [k, list, lbl] of [['type', TYPES, 'Loại thiết bị'], ['issuer', [ISSUER_TINHUY, ISSUER_CUC], 'Đơn vị cấp'], ['state', STATES, 'Tình trạng'], ['hstate', HSTATES, 'Thay đổi về bàn giao']]) {
      const raw = get(r, k); f[k] = canon(raw, list); if (raw && !f[k]) f.bad.push(`${lbl} "${raw}" không có trong danh mục`);
    }
    for (const [k, lbl] of [['received', 'Thời gian nhận'], ['handover', 'Thời gian bàn giao']]) { const raw = get(r, k); f[k] = isoDay(raw); if (raw && !f[k]) f.bad.push(`${lbl} "${raw}" không phải ngày (dd/mm/yyyy)`); }
    return f;
  }).filter(r => r.name || r.code || r.device || r.password || r.type || r.doc);
}

/** Ghép dòng file với danh sách: bổ sung chứng thư chờ cấp phát (ready) hoặc thêm mới (created) */
function plan(fileRows, certs, today) {
  const byName = new Map(), used = new Set(), seenDev = new Set(certs.map(r => r.device).filter(Boolean)), ready = [], created = [], skipped = [];
  certs.forEach(r => { const k = fold(r.name); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(r); });
  const newName = new Set();
  for (const f of fileRows) {
    const skip = reason => skipped.push({ line: f.line, name: f.name, reason });
    if (!f.name) { skip('Thiếu tên chứng thư'); continue; }
    if (/\(ví dụ/i.test(f.name)) { skip('Dòng ví dụ của file mẫu (không nhập)'); continue; }
    if (f.bad.length) { skip(f.bad.join('; ')); continue; }
    const all = byName.get(fold(f.name)) || [], cands = all.filter(r => r.state === 'CHỜ CẤP PHÁT' && !used.has(r.id));
    if (!all.length) {   // chưa có trong danh sách → thêm mới, nhận về luôn
      if (newName.has(fold(f.name) + '|' + fold(f.org))) { skip('Trùng dòng khác trong file (cùng tên và đơn vị)'); continue; }
      if (f.device && seenDev.has(f.device)) { skip(`Mã thiết bị ${f.device} đã có ở chứng thư khác (hoặc trùng dòng khác trong file)`); continue; }
      newName.add(fold(f.name) + '|' + fold(f.org)); if (f.device) seenDev.add(f.device);
      created.push({ line: f.line, name: f.name, unit: f.org, data: {
        name: f.name, device: f.device, code: f.code, password: f.password, type: f.type, issuer: f.issuer || issuerOf(f.type), doc: f.doc, doc_date: f.doc_date, manager: f.org,
        state: f.state || 'ĐÃ NHẬN VỀ', received: f.received || today, handover: f.handover, hstate: f.hstate || 'ĐANG LƯU TRỮ', note: f.note } });
      continue;
    }
    if (!f.code && !f.device && !f.password && !f.type && !f.doc && !f.handover && !f.note) { skip('Dòng không có thông tin nào để bổ sung'); continue; }
    if (!cands.length) { skip(`Đã có trong danh sách nhưng không ở trạng thái chờ cấp phát (hiện là: ${[...new Set(all.map(r => r.state || 'chưa có tình trạng'))].join(', ')})`); continue; }
    let pick = cands;
    if (cands.length > 1) pick = cands.filter(r => r.manager && plain(f.org).includes(plain(r.manager)));
    if (pick.length !== 1) { skip(`Trùng tên với ${cands.length} chứng thư chờ cấp phát, không xác định được chứng thư nào (điền cột "Tổ chức")`); continue; }
    const r = pick[0], set = {}, clash = [];
    for (const k of ['device', 'code', 'password']) {
      if (!f[k]) continue;
      const dflt = k === 'password' && r.password === '123456' && /SIMPKI/i.test(r.type || '');   // 123456 là mật khẩu mặc định tự đặt cho SIMPKI → file của Cục được ghi đè
      if (!r[k] || dflt) { if (r[k] !== f[k]) set[k] = f[k]; } else if (r[k] !== f[k]) clash.push(LABEL[k]);
    }
    if (clash.length) { skip(`Đã có ${clash.join(', ')} khác với file (không ghi đè)`); continue; }
    if (set.device && seenDev.has(set.device)) { skip(`Mã thiết bị ${set.device} đã có ở chứng thư khác (hoặc trùng dòng khác trong file)`); continue; }
    if (set.device) seenDev.add(set.device);
    for (const k of ['type', 'doc', 'doc_date', 'handover', 'note']) if (f[k] && !r[k]) set[k] = f[k];          // cột phụ: chỉ điền chỗ còn trống
    const type = set.type || r.type; if (!r.issuer) { const is = f.issuer || issuerOf(type); if (is) set.issuer = is; }
    if (!Object.keys(set).length) { skip('Đã có đủ thông tin giống file, không cần bổ sung'); continue; }
    used.add(r.id);
    // nhận về: tình trạng ĐÃ NHẬN VỀ, ngày nhận (nếu chưa có), bàn giao đang trống → ĐANG LƯU TRỮ
    Object.assign(set, { state: f.state || 'ĐÃ NHẬN VỀ', received: r.received || f.received || today, hstate: r.hstate || f.hstate || 'ĐANG LƯU TRỮ' });
    ready.push({ line: f.line, name: f.name, id: r.id, unit: r.manager, set });
  }
  return { ready, created, skipped };
}

module.exports = { parse, plan, issuerOf, isoDay, TYPES, ISSUER_TINHUY, ISSUER_CUC };
