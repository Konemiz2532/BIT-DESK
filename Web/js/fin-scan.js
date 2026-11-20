/* Chụp hóa đơn → điền sẵn nơi mua / ngày giờ / các món (QLCT).
   Ảnh được đọc NGAY TRÊN MÁY bằng Tesseract.js (Apache 2.0, nạp từ js/ocr/, không gọi dịch vụ ngoài): ảnh không gửi đi đâu và không được lưu — đọc xong là bỏ.
   parse(text) là hàm thuần (kiểm thử được bằng Node); read(file, onStatus) mới đụng trình duyệt. */
(function (root) {
  'use strict';
  const fold = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
  const iso2 = n => String(n).padStart(2, '0');

  /** "45.000", "45,000", "1.250.000,00", "45000" → số tiền (đồng); không phải tiền thì 0 */
  function money(tok) {
    let t = String(tok).trim();
    if (!/^\d[\d.,]*$/.test(t)) return 0;
    if (/[.,]\d{1,2}$/.test(t) && /[.,]\d{3}/.test(t.slice(0, -2))) t = t.replace(/[.,]\d{1,2}$/, ''); // phần lẻ ",00" sau nhóm nghìn
    const d = t.replace(/[.,]/g, '');
    if (d.length > 9 || /^0/.test(d)) return 0; // quá dài (mã vạch, số điện thoại) hoặc bắt đầu bằng 0
    const v = +d; return v >= 1000 ? v : 0;
  }
  const NUM = /\d[\d.,]*/g;
  const KEY_TOTAL1 = /thanh toan|phai tra|can thanh|total|amount due|tong thanh/;   // dòng chốt số tiền phải trả
  const KEY_TOTAL2 = /^cong\b|tong cong|tong tien|tong so|tong:|^tong\b|thanh tien$|subtotal|grand/;
  const NOT_TOTAL = /khach dua|tien khach|khach tra|khach thanh|thua|tra lai|tien nhan|nhan tu|change|cash|tien mat|giam|chiet khau|discount|khuyen mai|diem|tich luy/;
  const NOT_ITEM = /so ct|\bct:|\bhd\d|ma ct|tong|thanh toan|vat|thue|giam gia|chiet khau|tien mat|khach|tra lai|tien thua|change|cash|visa|master|the |tel|dt:|sdt|hotline|mst|ma so thue|so hd|hoa don|phieu|ngay|gio |diem|tich luy|cam on|thank|dia chi|dc:|www|http|@|ban hang|thu ngan|nhan vien|quay|ma gd|so tai khoan|stk|vnpay|momo|zalopay|qr|dich vu|phi\b|ship|van chuyen|sl\b|don gia|stt/;
  const NOT_PLACE = /hoa don|phieu|^ban\b|dia chi|dc:|tel|sdt|dt:|mst|ma so thue|www|http|@|so:|ma:|ngay|gio|thu ngan|nhan vien|quay|cashier|invoice|receipt|bill\b|^so\b|^\W*\d/;

  // OCR hay nhầm chữ số giống nhau: các cách đọc sai thường gặp của mỗi chữ số (dùng để sửa khi số liệu không khớp)
  const CONF = { 0: '986', 1: '74', 3: '85', 4: '19', 5: '63', 6: '50', 7: '1', 8: '039', 9: '084' };   // Lần 340: thêm 4 ↔ 1 (phông hóa đơn nhiệt hay đọc "43,000" thành "13,000" / "t3,000")
  const variants = n => {
    const t = String(n), o = [];
    for (let i = 0; i < t.length; i++) for (const r of CONF[t[i]] || '') { if (i === 0 && r === '0') continue; o.push(+(t.slice(0, i) + r + t.slice(i + 1))); }
    for (let d = 1; d <= 9; d++) o.push(+(d + t));   // rớt mất chữ số đầu ("160,000" đọc thành "60,000")
    return [...new Set(o)].filter(v => v >= 1000 && v !== n);
  };
  // Lần 340: OCR hay đọc méo chữ khóa ("Tông cộng", "tògcôno", "phải trà"): so khớp gần đúng (khoảng cách sửa chữ) rồi đổi về đúng cụm chuẩn để các quy tắc phía dưới nhận ra
  const CANON = ['tong cong', 'thanh toan', 'phai tra', 'khach dua', 'tien khach', 'tong giam', 'tong tien', 'thanh tien', 'giam gia', 'chiet khau', 'khuyen mai', 'thoi gian', 'thu ngan'];
  function lev(a, b) { const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i]); for (let j = 1; j <= n; j++) d[0][j] = j; for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n]; }
  function canon(f) {
    if (!/\d/.test(f)) return f;   // chữ khóa luôn đi kèm số tiền / giờ; dòng chỉ có chữ (tên cửa hàng "THANH VÂN") không sửa kẻo thành "thanh toán"
    const w = f.split(' ');
    for (const p of CANON) {
      const key = p.replace(/ /g, ''), thr = key.length <= 9 ? 2 : 3;
      for (let i = 0; i < Math.min(w.length, 4); i++) for (let len = 1; len <= 3 && i + len <= w.length; len++) {   // nhãn nằm ở đầu dòng
        const seg = w.slice(i, i + len), s = seg.join('');
        if (Math.abs(s.length - key.length) > 2 || /\d/.test(s) || s === key || lev(s, key) > thr) continue;
        w.splice(i, len, ...p.split(' ')); i += 1; break;
      }
    }
    return w.join(' ');
  }
  /** Các số trong dòng, bỏ số dính liền chữ cái đứng trước (mã chứng từ "HD201126-0075", "CT:0075" không phải tiền) */
  // bỏ số đi liền sau chữ ("HD201126", "CT0075" là mã chứng từ, không phải tiền); một chữ rác lẻ đứng trước số ("t3,000" = 43,000 đọc sai) vẫn tính
  const numToks = l => [...l.matchAll(/\d[\d.,]*/g)].filter(m => { const L = c => !!c && /\p{L}/u.test(c); return !(m.index > 1 && L(l[m.index - 1]) && (L(l[m.index - 2]) || /^\d{5,}/.test(m[0]))); });
  /** Hai số cùng độ dài, chỉ khác nhau ở tối đa 3 chữ số và mỗi chỗ khác đều là cặp hay bị đọc nhầm */
  const near = (a, b) => { const x = String(a), y = String(b); if (x.length !== y.length || x === y) return false; let d = 0; for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) { if (!(CONF[x[i]] || '').includes(y[i]) || ++d > 3) return false; } return true; };
  function lettersOf(s) { return (String(s).match(/\p{L}/gu) || []).length; }
  const titleCase = s => s === s.toUpperCase() && /\p{L}/u.test(s) ? s.toLocaleLowerCase('vi').replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase('vi')) : s;
  const tidyName = s => s.replace(/^[^\p{L}]+(?=\p{L})/u, '').replace(/[\s|_~=*#:;,.\-!?\]\[{}()<>"'`´“”/\\¦]+$/g, '').replace(/\s{2,}/g, ' ').trim();
  /** Tên cửa hàng: bỏ chữ rác 1–2 ký tự ở đầu (viết thường trước tên in hoa) và 1 ký tự lẻ ở cuối */
  const isUp = x => x === x.toUpperCase() && /\p{L}/u.test(x);
  const cleanPlace = s => { const w = s.split(' '); while (w.length > 2 && w[w.length - 1].length <= 1 && !/\d/.test(w[w.length - 1])) w.pop(); while (w.length > 2 && w[0].length <= 2 && (/\d/.test(w[0]) || w[0] !== w[0].toUpperCase()) && w.slice(1).filter(isUp).length >= w.length - 2) w.shift(); while (w.length > 2 && w[w.length - 1].length <= 2 && w[w.length - 1] !== w[w.length - 1].toUpperCase() && w.slice(0, -1).every(isUp)) w.pop(); return w.join(' '); };
  /** Tên món: bỏ chữ rác 1 ký tự ở cuối ("hop t", "ha I") và 1–2 chữ thường lẻ ở đầu trước chữ viết hoa ("si Banh gote") */
  const trimJunk = s => { const w = s.split(' '); while (w.length > 1 && w[w.length - 1].length === 1 && !/\d/.test(w[w.length - 1])) w.pop(); if (w.length >= 3 && w[0].length <= 2 && w[0] === w[0].toLowerCase() && /^\p{Lu}/u.test(w[1])) w.shift(); return w.join(' '); };

  /** Chữ OCR → { place, day, tm, total, items:[{name, qty, price}], sum } — thiếu gì để trống, không đoán bừa */
  function parse(text, opt) {
    const todayIso = (opt && opt.today) || null;
    const lines = String(text || '').split(/\r?\n/).map(l => l.replace(/[\t ]+/g, ' ').trim()).filter(l => l.length > 1);
    const out = { place: '', day: '', tm: '', total: 0, items: [], sum: 0 };
    const F = lines.map(l => canon(fold(l)));

    // --- ngày / giờ ---
    for (let i = 0; i < lines.length && !out.day; i++) {
      let m = lines[i].match(/(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{4}|\d{2})\b/);
      let d, mo, y;
      if (m) { d = +m[1]; mo = +m[2]; y = +m[3]; }
      else if ((m = F[i].match(/ngay\s*(\d{1,2})\s*thang\s*(\d{1,2})\s*nam\s*(\d{4})/))) { d = +m[1]; mo = +m[2]; y = +m[3]; }
      else continue;
      if (y < 100) y += 2000; else if (y > 2100 && y < 2999 && String(y).startsWith('29')) y -= 900;   // OCR hay đọc 0 thành 9 (2926 → 2026)
      if (d < 1 || d > 31 || mo < 1 || mo > 12 || y < 2000 || y > 2100) continue;
      const day = `${y}-${iso2(mo)}-${iso2(d)}`;
      if (todayIso && day > todayIso) continue; // ngày tương lai: đọc nhầm
      out.day = day;
      const t = lines[i].match(/\b([01]?\d|2[0-3])\s*[:h]\s*([0-5]\d)\b/);
      if (t) out.tm = `${iso2(t[1])}:${t[2]}`;
    }
    if (!out.tm) for (const l of lines) { const t = l.match(/\b([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?\b/); if (t) { out.tm = `${iso2(t[1])}:${t[2]}`; break; } }

    // --- nơi mua: dòng chữ đầu tiên của phần đầu hóa đơn ---
    // Lần 340: chấm điểm các dòng đầu (nhiều chữ cái, in hoa cả dòng, nhiều từ, ít chữ số / ký hiệu rác, càng gần đầu càng tốt) thay vì lấy dòng đầu tiên: dòng rác như "xÃ 24k" không còn thắng tên cửa hàng
    let bestPl = null;
    for (let i = 0; i < Math.min(lines.length, 8); i++) {
      const l = lines[i], t = cleanPlace(tidyName(l));
      if (NOT_PLACE.test(F[i]) || lettersOf(l) < 3 || lettersOf(l) / l.replace(/\s/g, '').length < .6) continue;
      if (numToks(l).some(x => money(x[0]))) continue;
      const lt = t.replace(/[^\p{L}]/gu, ''), up = lt && lt === lt.toUpperCase(), words = t.split(' ').filter(w => lettersOf(w) >= 2).length;
      const sc = lettersOf(t) + (up ? 12 : 0) + Math.min(words, 4) * 3 - (l.match(/\d/g) || []).length * 2 - i * .5;
      if (!bestPl || sc > bestPl.sc) bestPl = { sc, t };
    }
    if (bestPl) out.place = titleCase(bestPl.t).slice(0, 100);

    // --- tổng tiền ---
    const hasMoney = l => numToks(l).map(x => money(x[0])).filter(Boolean);
    const cand = (re, pick) => { const c = []; lines.forEach((l, i) => { if (re.test(F[i]) && !NOT_TOTAL.test(F[i])) { const v = hasMoney(l); if (v.length) c.push({ i, v: pick === 'last' ? v[v.length - 1] : Math.max(...v) }); } }); return c; };
    let c1 = cand(KEY_TOTAL1, 'last'), c2 = cand(KEY_TOTAL2, 'last'), totalAt = -1;
    if (c1.length) { const c = c1[c1.length - 1]; out.total = c.v; totalAt = c.i; }
    else if (c2.length) { const c = c2.reduce((a, b) => b.v >= a.v ? b : a); out.total = c.v; totalAt = c.i; }

    // --- các món: phần trước dòng tổng, dòng có tiền ---
    const firstKey = (() => { let k = lines.length; F.forEach((f, i) => { if (i < k && (KEY_TOTAL1.test(f) || KEY_TOTAL2.test(f))) k = i; }); return k; })();
    const end = totalAt >= 0 ? Math.min(firstKey, totalAt) : lines.length;
    const items = [], orphans = [];
    for (let i = 0; i < end; i++) {
      const l = lines[i], f = F[i];
      if (NOT_ITEM.test(f)) continue;
      const toks = numToks(l).map(x => ({ s: x[0], at: x.index, v: money(x[0]) }));
      const mon = toks.filter(t => t.v);
      if (!mon.length) continue;
      if (/\d{1,2}\s*[\/\-.]\s*\d{1,2}\s*[\/\-.]\s*\d{2,4}/.test(l)) continue; // dòng ngày
      // tên = phần trước số đầu tiên là tiền hoặc là số lượng nhỏ đứng sau ít nhất 2 chữ
      const cut = toks.find(t => (t.v || (/^\d{1,3}$/.test(t.s) && !/^[\p{L})]/u.test(l.slice(t.at + t.s.length)) && !/[(]$/.test(l.slice(0, t.at)))) && lettersOf(l.slice(0, t.at)) >= 2);
      let name = tidyName(l.slice(0, cut ? cut.at : l.length)).replace(/\s+[xX×*]$/, '').trim();
      if (lettersOf(name) < 2) { // tên ở dòng trên, dòng này chỉ có số lượng / giá
        const p = i > 0 ? lines[i - 1] : '';
        if (p && !hasMoney(p).length && lettersOf(p) >= 3 && !NOT_ITEM.test(F[i - 1]) && !items.some(x => x.line === i - 1)) name = tidyName(p); else { orphans.push(i); continue; }
      }
      // số lượng + đơn giá + thành tiền
      let amount = mon[mon.length - 1].v, qty = 1, price = amount;
      const small = toks.filter(t => /^\d{1,3}(?:[.,]\d)?$/.test(t.s) && !t.v).map(t => parseFloat(t.s.replace(',', '.'))).filter(q => q > 0 && q < 1000);
      if (mon.length >= 2) {
        const p = mon[mon.length - 2].v, r = amount / p;
        if (r > 1.001 && Math.abs(r - Math.round(r)) < .001 && r < 1000) { qty = Math.round(r); price = p; }
        else if (small.length) {
          const q = small.find(q => Math.abs(q * p - amount) <= Math.max(1, amount * .01));
          if (q) { qty = q; price = p; }
          else for (const q2 of small.filter(q => q > 1)) { // sai một chữ số (0 ↔ 9, 5 ↔ 6…): sửa đơn giá hoặc thành tiền cho khớp số lượng × đơn giá
            const fp = amount % q2 === 0 && near(p, amount / q2) ? amount / q2 : 0, fa = fp ? 0 : near(amount, q2 * p) ? q2 * p : 0;
            if (fp) { qty = q2; price = fp; break; } if (fa) { qty = q2; price = p; amount = fa; break; }
          }
        }
      } else if (small.length) { // "2 x 15.000" không có thành tiền
        const q = small[0]; if (/[xX×*]\s*\d/.test(l) && q > 1) { qty = q; price = amount; }
      }
      items.push({ name: trimJunk(name).slice(0, 200), qty, price, amount: Math.round(qty * price) === amount ? amount : amount, line: i, alts: mon.map(t => t.v) });
    }
    const hasDisc = F.some(f => /giam gia|chiet khau|khuyen mai|discount/.test(f)), target = c2.length ? c2.reduce((a, b) => b.v >= a.v ? b : a).v : hasDisc ? 0 : out.total;
    const sumOf = l => l.reduce((a, x) => a + x.amount, 0);
    // Lần 340 (a): dòng "Tổng cộng 203,000" bị chữ khóa méo nên lọt vào danh sách món → bỏ dòng có số đúng bằng tổng khi các món còn lại đã cộng ra đúng tổng
    if (target && items.length > 1) for (let k = items.length - 1; k >= 0; k--) { const rest = items.filter((_, j) => j !== k); if (items[k].amount === target && sumOf(rest) === target) items.splice(k, 1); }
    // (b) không có chữ khóa nào nhận ra được: tìm số xuất hiện ≥ 2 lần mà các dòng còn lại cộng đúng bằng nó → đó là tổng
    if (!target && items.length > 2) {
      const cnt = new Map(); items.forEach(x => cnt.set(x.amount, (cnt.get(x.amount) || 0) + 1));
      for (const [v, n] of cnt) { const rest = items.filter(x => x.amount !== v); if (n >= 2 && rest.length && sumOf(rest) === v) { items.splice(0, items.length, ...rest); out.total = v; break; } }
    }
    // (c) món không tên (OCR tách tên và số ra hai chỗ): ghép với các dòng chỉ có chữ trong phần món, theo thứ tự
    if (orphans.length && target) {
      const usedNames = new Set(items.map(x => x.line)), spare = [];
      const from = Math.min(...items.map(x => x.line), ...orphans);   // tên món nằm từ dòng món đầu trở đi (không lấy tên cửa hàng ở đầu hóa đơn)
      for (let i = from; i < end; i++) if (!usedNames.has(i) && !orphans.includes(i) && !hasMoney(lines[i]).length && lettersOf(lines[i]) >= 4 && !NOT_ITEM.test(F[i]) && !/^(ten|stt|sl\b|dvt|don gia|d gia|thanh tien)/.test(F[i]) && !(/\|/.test(lines[i]) && lettersOf(lines[i]) < 6)) spare.push(i);
      const extra = orphans.map(i => { const toks = numToks(lines[i]).map(x => ({ v: money(x[0]) })).filter(t => t.v); return toks.length ? { i, amount: toks[toks.length - 1].v } : null; }).filter(Boolean);
      const ex = extra.filter(x => x.amount !== target);   // dòng lẻ "203,000" là số tổng bị tách khỏi nhãn, không phải món
      if (ex.length && ex.length <= spare.length && sumOf(items) !== target) {
        const snap = items.map(x => ({ ...x })), named = ex.map((x, k) => ({ name: tidyName(lines[spare[k]]).slice(0, 200), qty: 1, price: x.amount, amount: x.amount, line: x.i, alts: [x.amount] }));
        items.push(...named); repair();
        if (sumOf(items) !== target) items.splice(0, items.length, ...snap);   // thêm vào mà vẫn không khớp tổng thì bỏ, không đoán bừa
      }
    }
    // (d) đối chiếu với tổng: sai MỘT chữ số / rớt chữ số đầu ở một món (hoặc hai món) và chỉ có đúng một cách sửa thì sửa
    repair();
    function repair() {
      if (!(target && items.length && items.length <= 30)) return;
      const sum0 = sumOf(items), apply = (k, v) => { const x = items[k]; x.amount = v; x.price = x.qty > 0 && Number.isInteger(v / x.qty) ? v / x.qty : v; if (!Number.isInteger(v / x.qty)) x.qty = 1; };
      if (sum0 !== target) {
        const V = items.map(x => variants(x.amount)), one = [];
        items.forEach((x, k) => V[k].forEach(v => { if (sum0 - x.amount + v === target) one.push([[k, v]]); }));
        const pref = one.length > 1 ? one.filter(([[k, v]]) => items[k].alts && items[k].alts.includes(v)) : one;   // nhiều cách sửa: ưu tiên số đã xuất hiện ở một cột khác của chính dòng đó ("60,000 | 160,000")
        if (one.length === 1 || pref.length === 1) (pref.length === 1 ? pref : one)[0].forEach(([k, v]) => apply(k, v));
        else if (!one.length && items.length <= 12) {
          const two = [];
          for (let p = 0; p < items.length; p++) for (let q = p + 1; q < items.length; q++) V[p].forEach(vp => V[q].forEach(vq => { if (sum0 - items[p].amount - items[q].amount + vp + vq === target) two.push([[p, vp], [q, vq]]); }));
          if (two.length === 1) two[0].forEach(([k, v]) => apply(k, v));
        }
      }
    }
    out.items = items.slice(0, 50).map(({ name, qty, price }) => ({ name, qty, price }));
    out.sum = out.items.reduce((s, x) => s + Math.round(x.qty * x.price), 0);
    return out;
  }

  // ===== Phần chạy trên trình duyệt =====
  const BASE = 'js/ocr/';
  let libP = null;
  const load = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Không tải được bộ đọc chữ. Hãy thử lại.')); document.head.append(s); });
  const simd = () => { try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch { return false; } };
  const supported = () => typeof WebAssembly === 'object' && typeof Worker === 'function';

  /** Ảnh → canvas xám, giãn tương phản, cạnh dài tối đa 2000px (ảnh điện thoại 12 MP nặng, đọc chậm mà không chính xác hơn) */
  async function prepare(file, shrink = 1) {   // shrink < 1: lần đọc thứ hai với ảnh nhỏ hơn (OCR đọc sai chỗ khác nhau theo độ phân giải)
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch { bmp = await new Promise((ok, no) => { const im = new Image(), u = URL.createObjectURL(file); im.onload = () => { URL.revokeObjectURL(u); ok(im); }; im.onerror = () => no(new Error('Không mở được ảnh này')); im.src = u; }); }
    const w0 = bmp.width || bmp.naturalWidth, h0 = bmp.height || bmp.naturalHeight, k = Math.min(2, 2000 / Math.max(w0, h0)) * shrink;   // ảnh nhỏ (ảnh chụp màn hình, ảnh gửi qua chat) phóng lên: chữ quá bé thì đọc sai số
    const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(w0 * k)); cv.height = Math.max(1, Math.round(h0 * k));
    const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0, cv.width, cv.height); if (bmp.close) bmp.close();
    const im = cx.getImageData(0, 0, cv.width, cv.height), d = im.data, hist = new Uint32Array(256);
    for (let i = 0; i < d.length; i += 4) { const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0; d[i] = g; hist[g]++; }
    const n = d.length / 4; let lo = 0, hi = 255, a = 0;
    for (; lo < 255; lo++) { a += hist[lo]; if (a > n * .02) break; }
    a = 0; for (; hi > 0; hi--) { a += hist[hi]; if (a > n * .02) break; }
    const span = Math.max(40, hi - lo);
    for (let i = 0; i < d.length; i += 4) { const g = Math.max(0, Math.min(255, (d[i] - lo) * 255 / span)); d[i] = d[i + 1] = d[i + 2] = g; d[i + 3] = 255; }
    cx.putImageData(im, 0, 0); return cv;
  }

  /** Đọc ảnh hóa đơn → { text, ...parse(text) }. onStatus(chữ, 0..1) để hiện tiến độ. */
  async function read(file, onStatus, opt) {
    const say = (t, p) => { try { onStatus && onStatus(t, p); } catch { /* bỏ qua */ } };
    if (!supported()) throw new Error('Trình duyệt này chưa hỗ trợ đọc ảnh trên máy');
    say('Đang xử lý ảnh…', 0);
    const cv = await prepare(file);
    say('Đang nạp bộ đọc chữ (lần đầu ~5 MB, các lần sau dùng bản đã lưu)…', 0);
    if (!root.Tesseract) await (libP || (libP = load(BASE + 'tesseract.min.js').catch(e => { libP = null; throw e; })));
    const MSG = { 'loading tesseract core': 'Đang nạp bộ đọc chữ…', 'initializing tesseract': 'Đang khởi động…', 'loading language traineddata': 'Đang nạp tiếng Việt…', 'initializing api': 'Đang khởi động…', 'recognizing text': 'Đang đọc chữ trên hóa đơn…' };
    const w = await root.Tesseract.createWorker('vie', 1, {
      workerPath: BASE + 'worker.min.js', workerBlobURL: false, corePath: BASE + (simd() ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'),
      langPath: BASE.replace(/\/$/, ''), gzip: false, cacheMethod: 'none',
      logger: m => say(MSG[m.status] || 'Đang xử lý…', m.progress || 0)
    });
    try {
      const r = await w.recognize(cv);
      let text = (r && r.data && r.data.text) || '', best = parse(text, opt);
      // Lần 340: lần đọc đầu chưa khớp tổng tiền (thiếu món / sai số) → đọc lại MỘT lần với ảnh nhỏ hơn rồi chọn kết quả tốt hơn (khớp tổng > có món > có tên và ngày)
      const ok = p => p.total > 0 && p.items.length > 0 && p.sum === p.total, score = p => (ok(p) ? 4 : 0) + (p.items.length ? 1 : 0) + (p.total ? 1 : 0) + (p.place ? .5 : 0) + (p.day ? .5 : 0);
      if (!ok(best)) {
        say('Đang đọc lại để đối chiếu…', .95);
        try {
          const r2 = await w.recognize(await prepare(file, 0.6)), t2 = (r2 && r2.data && r2.data.text) || '', p2 = parse(t2, opt);
          if (score(p2) > score(best)) { best = Object.assign(p2, { place: p2.place || best.place, day: p2.day || best.day, tm: p2.tm || best.tm }); text = t2; }
        } catch { /* lần đọc phụ lỗi thì giữ kết quả lần đầu */ }
      }
      return Object.assign({ text }, best);
    } finally { try { await w.terminate(); } catch { /* bỏ qua */ } } // giải phóng bộ nhớ (iPhone rất chật)
  }

  const api = { parse, read, money, supported };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.FinScan = api;
})(typeof self !== 'undefined' ? self : this);
