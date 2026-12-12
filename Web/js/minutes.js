// js/minutes.js — tự sinh mã biên bản bàn giao, gom nhóm theo biên bản, xuất biên bản (.doc)
const Minutes = (() => {
  const norm = s => String(s ?? '').normalize('NFC');
  const T = s => norm(s).replace(/ +/g, ' ').trim();   // bỏ khoảng trắng thừa
  const U = s => T(s).toUpperCase();                   // so sánh không phân biệt hoa/thường
  const REVOKED = ['CHỜ THU HỒI', 'ĐÃ THU HỒI'];
  const isMat = r => U(r.type).includes('MẬT');        // SEARCH("MẬT", loại thiết bị)
  const revoked = r => REVOKED.includes(U(r.hstate));
  let TODAY = ''; // ngày dùng thay cho "ngày bàn giao" khi thiết bị chưa có ngày (sẽ tự điền vào DB khi xuất biên bản)
  const hd = r => r.handover || TODAY;
  const plain = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');   // mã biên bản KHÔNG dấu (Ủ → U, Đ → D)
  const dcode = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${+m[3]}${+m[2]}${m[1].slice(2)}` : ''; }; // TEXT(H,"dMyy")

  /** Công thức 2.5.1 — thiết bị loại "MẬT": <số VB>-M-<dMyy>-<viết tắt đơn vị, tối đa 6 ký tự> */
  function matCode(r) {
    const num = (/^\d+/.exec(T(r.doc)) || [''])[0], d = dcode(hd(r)), unit = norm(r.manager);
    if (!num || !d || !T(unit)) return '';
    const abbr = /sở ngoại vụ/i.test(unit) ? 'SNgV'
      : unit.split(' và ').join(' ').split(' VÀ ').join(' ').split(' Và ').join(' ')
          .split(' ').filter(Boolean).map(w => w[0].toUpperCase()).join('').slice(0, 6);
    return plain(`${num}-M-${d}-${abbr}`);
  }

  /** Thiết bị thường: <số VB của dòng>-<TK|SI>-<dMyy>-<viết tắt đơn vị>. VD: 3540/SKHCN-CĐS + 30/10/2026 + Sở Khoa học và Công nghệ → 3540-TK-301026-SKHCN */
  function normalCode(r) {
    if (!T(r.doc) || !hd(r) || !T(r.manager) || !T(r.type) || isMat(r)) return '';
    const doc = T(r.doc), slash = doc.indexOf('/'), sim = U(r.type) === 'SIMPKI';
    const num = (slash >= 0 ? doc.slice(0, slash) : doc).trim(), abbr = T(r.manager).split(' ').map(w => U(w) === 'VÀ' ? '' : U(w)[0]).join('');
    return plain(`${num}-${sim ? 'SI' : 'TK'}-${dcode(hd(r))}-${abbr}`);
  }

  /** Mã biên bản của 1 dòng. Dòng đã có mã cũ (legacy_minutes) giữ nguyên vì biên bản đã phát hành. */
  function code(r, rows) {
    if (revoked(r)) return '';
    if (r.legacy_minutes != null) return r.legacy_minutes;
    return isMat(r) ? matCode(r) : normalCode(r, rows);
  }

  /** Gán r.minutes cho mọi dòng (gọi lại sau mỗi lần thêm/sửa/xóa vì mã phụ thuộc cả lô) */
  function fill(rows, today) {
    TODAY = today || '';
    rows.sort((a, b) => a.id - b.id);
    rows.forEach(r => { r.minutes = code(r, rows); r.pending = !!r.minutes && !r.handover && r.legacy_minutes == null; }); // pending: mã tạm theo ngày hôm nay
    // Lần 397: hai cơ quan quản lý trực tiếp khác nhau ra CÙNG mã (viết tắt tối đa 6 chữ) → mỗi cơ quan thêm hậu tố -A00, -A01, … -A99, -B00…
    // theo thứ tự chứng thư nhập sớm nhất của từng cơ quan (rows đã sắp theo id). Mã cũ đã phát hành (legacy_minutes) giữ nguyên.
    // Lần 399: mã được LƯU CỐ ĐỊNH (legacy_minutes) khi xuất biên bản → các dòng đã xuất giữ nguyên mã; dòng chưa xuất tránh mọi mã đã dùng.
    const mk = s => U(s).replace(/\s+/g, ' '), taken = new Map(), by = new Map(), used = new Set();   // taken: mã đã khóa → cơ quan giữ mã đó
    rows.forEach(r => { if (r.minutes && r.legacy_minutes != null) taken.set(r.minutes, mk(r.manager)); });
    rows.forEach(r => { if (!r.minutes || r.legacy_minutes != null) return; const m = by.get(r.minutes) || by.set(r.minutes, new Map()).get(r.minutes); if (!m.has(mk(r.manager))) m.set(mk(r.manager), null); });
    for (const [base, m] of by) {
      const locked = taken.get(base);
      for (const k of m.keys()) {
        if (locked === k || (m.size === 1 && locked === undefined)) { m.set(k, base); continue; }   // cùng cơ quan với nhóm đã khóa, hoặc cơ quan duy nhất dùng mã này → giữ mã gốc
        let i = 0, c; do { c = `${base}-${String.fromCharCode(65 + Math.floor(i / 100))}${String(i % 100).padStart(2, '0')}`; i++; } while (taken.has(c) || used.has(c));
        used.add(c); m.set(k, c);
      }
    }
    rows.forEach(r => { const m = r.minutes && r.legacy_minutes == null && by.get(r.minutes); if (m) r.minutes = m.get(mk(r.manager)); });
    return rows;
  }

  /** Gom theo mã biên bản: mỗi biên bản = 1 lần bàn giao cho 1 đơn vị */
  function group(rows) {
    const g = new Map();
    rows.filter(r => r.minutes).forEach(r => { if (!g.has(r.minutes)) g.set(r.minutes, []); g.get(r.minutes).push(r); });
    return [...g].map(([code, list]) => ({
      code, rows: list, manager: list[0].manager, date: list.map(r => r.handover).find(Boolean) || '',
      types: [...new Set(list.map(r => r.type).filter(Boolean))]
    })).sort((a, b) => b.date.localeCompare(a.date) || a.code.localeCompare(b.code));
  }

  // ===== Xuất biên bản: file .doc (HTML) mở được bằng Word =====
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function docHtml(code, list) {   // list: các thiết bị đưa vào biên bản (đã chọn)
    if (!list.length) throw new Error('Không có chứng thư nào để xuất');
    const g = { code, rows: list, manager: list[0].manager, date: list.map(r => r.handover).find(Boolean) || '' };
    const [y, m, d] = (g.date || '').split('-'), when = g.date ? `ngày ${+d} tháng ${+m} năm ${y}` : 'ngày ..... tháng ..... năm .......';
    const docs = [...new Set(g.rows.map(r => [T(r.doc), /^(\d{4})-(\d{2})-(\d{2})$/.test(r.doc_date || '') ? 'ngày ' + r.doc_date.split('-').reverse().join('/') : ''].filter(Boolean).join(' ')).filter(Boolean))].join('; ');
    const body = g.rows.map((r, i) => `<tr><td align="center">${i + 1}</td><td>${esc(r.name)}</td><td>${esc(r.device)}</td><td>${esc(r.type)}</td><td>${esc(r.note)}</td></tr>`).join('');
    return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>Biên bản ${esc(code)}</title>
<style>@page{size:21cm 29.7cm;margin:2cm 2cm 2cm 3cm}body{font-family:"Times New Roman",serif;font-size:13pt;line-height:1.4}
p{margin:4pt 0}.c{text-align:center}table.l{border-collapse:collapse;width:100%}table.l td,table.l th{border:1px solid #000;padding:4pt 6pt;font-size:12pt}
table.s{width:100%;margin-top:14pt}table.s td{text-align:center;vertical-align:top;width:50%}</style></head><body>
<p class="c"><b>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</b><br><b>Độc lập - Tự do - Hạnh phúc</b><br>-----------------</p>
<p class="c" style="margin-top:14pt"><b style="font-size:15pt">BIÊN BẢN BÀN GIAO</b><br><b>Chứng thư số chuyên dùng</b><br>Số: ${esc(code)}</p>
<p>${docs ? `Căn cứ văn bản đề nghị số: ${esc(docs)}.<br>` : ''}Hôm nay, ${when}, tại ${esc((window.__user && window.__user.orgName) || CONFIG.ORG_NAME)}, chúng tôi gồm:</p>
<p><b>I. BÊN GIAO:</b> ${esc((window.__user && window.__user.orgName) || CONFIG.ORG_NAME)}${window.__user && window.__user.departmentName ? ' (' + esc(window.__user.departmentName) + ')' : ''}<br>Đại diện: ........................................ Chức vụ: ........................................</p>
<p><b>II. BÊN NHẬN:</b> ${esc(g.manager)}<br>Đại diện: ........................................ Chức vụ: ........................................</p>
<p><b>III. NỘI DUNG BÀN GIAO:</b> Bên giao bàn giao cho bên nhận ${g.rows.length} chứng thư số chuyên dùng, gồm:</p>
<table class="l"><tr><th>STT</th><th>Tên chứng thư số</th><th>Mã thiết bị</th><th>Loại thiết bị</th><th>Ghi chú</th></tr>${body}</table>
<p style="margin-top:10pt">Biên bản được lập thành 02 bản có giá trị như nhau, mỗi bên giữ 01 bản.</p>
<table class="s"><tr><td><b>ĐẠI DIỆN BÊN NHẬN</b><br><i>(Ký, ghi rõ họ tên)</i></td><td><b>ĐẠI DIỆN BÊN GIAO</b><br><i>(Ký, ghi rõ họ tên)</i></td></tr></table></body></html>`;
  }

  function exportDoc(code, list) {
    const blob = new Blob(['\ufeff' + docHtml(code, list)], { type: 'application/msword' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Bien-ban-ban-giao-${code.replace(/[^\w.-]+/g, '_')}.doc`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return a.download;
  }

  return { fill, group, code, docHtml, exportDoc };
})();
