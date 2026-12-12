// js/fin.js — Quản lý chi tiêu cá nhân (chitieu.html, Lần 92). Ứng dụng riêng, không dùng các script của QLCV (utils, api, account...).
// Dữ liệu qua /api/fin/* (Server/finance.js) — máy chủ chỉ trả dữ liệu của chính người đăng nhập. Tiền: VNĐ, số nguyên.
// Màn hình theo địa chỉ #: overview (Tổng quan), accounts (Tài khoản: số dư, chi theo mục + ô Chuyển tiền / Thêm thu nhập), tx (Giao dịch), stats (Thống kê), settings (Cài đặt).
// Giao dịch: out = chi (theo mục của từng tài khoản), in = thu (theo nguồn), move = chuyển giữa 2 tài khoản của mình (không tính thu / chi), adjust = điều chỉnh số dư.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = n => Math.abs(Math.round(n)).toLocaleString('vi-VN');
  const vnd = n => (n < 0 ? '-' : '') + num(n) + ' ₫';
  const sg = (n, s) => (n ? s : '') + vnd(n); // có dấu +/- (số 0: không dấu)
  const short = n => { const a = Math.abs(n), s = n < 0 ? '-' : ''; return a >= 1e9 ? s + (a / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' tỷ' : a >= 1e6 ? s + (a / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + 'tr' : a >= 1e3 ? s + Math.round(a / 1e3) + 'k' : s + a; };
  const two = n => String(n).padStart(2, '0');
  const iso = d => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const today = () => iso(new Date()), thisMonth = () => today().slice(0, 7);
  const nowHM = () => { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const shiftM = (m, n) => { const [y, mo] = m.split('-').map(Number); return iso(new Date(y, mo - 1 + n, 1)).slice(0, 7); };
  const mLabel = m => { const [y, mo] = m.split('-'); return `Tháng ${+mo}, ${y}`; };
  const WD = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
  const dayLabel = d => { const x = new Date(d + 'T00:00'); return `${WD[x.getDay()]}, ${d.split('-').reverse().join('/')}`; };
  const pct = (a, b) => b ? Math.max(0, Math.min(100, Math.round(a / b * 100))) : 0;
  const nameKeyJs = s => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('vi'); // khớp nameKey ở máy chủ
  const digits = s => +String(s || '').replace(/[^\d]/g, '') || 0;
  const COLORS = ['#0D9488', '#2563EB', '#7C3AED', '#DC2626', '#D97706', '#DB2777', '#0891B2', '#65A30D', '#475569'];
  const ICONS = ['utensils', 'car', 'bag-shopping', 'bolt', 'tv', 'house', 'heart-pulse', 'graduation-cap', 'gift', 'shirt', 'mug-hot', 'baby', 'plane', 'paw', 'mobile-screen', 'gas-pump',
    'briefcase', 'sack-dollar', 'laptop-code', 'chart-line', 'hand-holding-dollar', 'coins', 'piggy-bank', 'ellipsis'];
  const TITLES = { overview: 'Tổng quan', accounts: 'Tài khoản', tx: 'Giao dịch', stats: 'Thống kê', settings: 'Cài đặt', account: 'Cài đặt', welcome: 'Bắt đầu', budget: 'Ngân sách', savings: 'Tiết kiệm', loans: 'Khoản vay', recurring: 'Định kỳ' };

  // ===== Gọi máy chủ =====
  async function req(method, url, body) {
    const r = await fetch(url, { method, cache: 'no-store', headers: { 'X-Requested-With': 'qlcv', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { location.href = 'login.html?expired=1'; throw new Error('Phiên đăng nhập đã hết hạn'); }
    if (r.status === 403 && d.code === 'MUST_CHANGE_PASSWORD') { location.href = 'change-password.html?next=chitieu.html'; throw new Error(d.error); }
    if (r.status === 403 && d.code === 'FIN_OFF') { location.hash = '#account/personal'; throw new Error(d.error); }
    if (!r.ok) throw new Error(d.error || `Lỗi máy chủ (${r.status})`);
    return d;
  }

  // Lần 282: xuất Excel lịch sử giao dịch theo bộ lọc đang xem (tháng, tài khoản, loại, mục, từ khóa)
  async function exportTx(btn) {
    const f = S.tx, qs = new URLSearchParams({ month: f.month || '', account: f.account || '', kind: f.kind || '', category: f.category || '', q: f.q || '' }); btn.disabled = true;
    try {
      const r = await fetch('/api/fin/tx/export?' + qs, { cache: 'no-store', headers: { 'X-Requested-With': 'qlcv' } });
      if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error(d.error || `Lỗi máy chủ (${r.status})`); }
      const m = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || ''), a = document.createElement('a');
      a.href = URL.createObjectURL(await r.blob()); a.download = m ? m[1] : 'Giao-dich.xlsx'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); toast('Đã tải file Excel');
    } catch (e) { toast('Không xuất được: ' + e.message, 4000); } finally { btn.disabled = false; }
  }

  // ===== Trạng thái =====
  const S = { view: 'overview', month: thisMonth(), accId: 0, ovAcc: 0, cache: new Map(), tx: { tab: 'all', month: thisMonth(), account: '', kind: '', category: '', q: '', items: [], total: 0, inv: [], invTotal: 0 }, invOpen: new Set(), setAcc: 0 };
  const sum = async (m = thisMonth()) => { if (!S.cache.has(m)) S.cache.set(m, await req('GET', '/api/fin/summary?month=' + m)); return S.cache.get(m); };
  const dirty = () => S.cache.clear();
  let D = null; // tổng quan tháng hiện tại: danh sách tài khoản (số dư), mục, nguồn — dùng cho form
  const accOf = id => D.accounts.find(a => a.id === id), catOf = id => D.categories.find(c => c.id === id), srcOf = id => D.sources.find(s => s.id === id);
  const catsOf = accId => D.categories.filter(c => c.accounts.includes(accId)); // mục chi dùng chung (Lần 97): mục hiện ở những tài khoản đã chọn

  const toast = (msg, ms) => { const t = $('fxToast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), ms || 2400); };
  const qtyTxt = n => (+n).toLocaleString('vi-VN', { maximumFractionDigits: 3 });
  const bank = (a, sm) => `<span class="fx-bank${sm ? ' sm' : ''}" style="--c:${a.color}"><i class="fa-solid ${a.kind === 'cash' ? 'fa-wallet' : 'fa-building-columns'}"></i></span>`;
  const last4 = a => a.kind === 'cash' ? 'Tiền mặt' : a.last4 ? '•••• ' + esc(a.last4) : 'Tài khoản';

  /** Một dòng giao dịch: biểu tượng, tên (ghi chú hoặc mục / nguồn), mô tả, số tiền có dấu */
  function txRow(t, withDay) {
    const a = accOf(t.accountId) || { name: '?' }, c = t.kind === 'out' ? catOf(t.categoryId) : null, s = t.kind === 'in' ? srcOf(t.sourceId) : null;
    const look = { out: [c ? c.icon : 'receipt', c ? c.color : '#DC2626'], in: [s ? s.icon : 'coins', '#0D9488'], move: ['arrow-right-arrow-left', '#2563EB'], adjust: ['sliders', '#475569'] }[t.kind];
    const name = t.kind === 'out' ? (c ? c.name : 'Chưa phân loại') : t.kind === 'in' ? (s ? s.name : 'Thu nhập khác') : t.kind === 'move' ? 'Chuyển tiền' : 'Điều chỉnh số dư';
    const sub = t.kind === 'move' ? `${esc(a.name)} → ${esc((accOf(t.toAccountId) || { name: '?' }).name)}`
      : [t.note ? esc(name) : '', t.kind === 'out' && t.place ? `<i class="fa-solid fa-location-dot fx-loc"></i>${esc(t.place)}` : '', t.kind === 'out' && t.quantity !== 1 ? `${qtyTxt(t.quantity)} × ${vnd(Math.round(t.amount / t.quantity))}` : '', esc(a.name), t.tm || '', t.invoiceId ? '<i class="fa-solid fa-receipt fx-loc"></i>Hóa đơn' : '', t.big ? (t.bigKind ? '<span class="fx-bigtag"><i class="fa-solid fa-bolt"></i>Chi đột xuất</span>' : '<span class="fx-bigtag"><i class="fa-solid fa-gem"></i>Khoản lớn</span>') : ''].filter(Boolean).join(' · ');
    const amt = t.kind === 'out' ? `<span class="a neg">-${vnd(t.amount)}</span>` : t.kind === 'in' ? `<span class="a pos">+${vnd(t.amount)}</span>`
      : t.kind === 'move' ? `<span class="a">${vnd(t.amount)}</span>` : `<span class="a mut">${t.amount > 0 ? '+' : ''}${vnd(t.amount)}</span>`;
    return `<div class="fx-tx" data-tx="${t.id}"><span class="fx-tic" style="--c:${look[1]}"><i class="fa-solid fa-${look[0]}"></i></span>
      <div class="t"><b>${esc(t.note || name)}</b><small>${sub}${withDay ? ' · ' + t.day.split('-').reverse().join('/') : ''}</small></div>${amt}</div>`;
  }
  /** Biểu đồ tròn (vành khuyên) bằng SVG: parts = [{ v, c }] */
  function donut(parts, size, center, sub) {
    const tot = parts.reduce((s, p) => s + p.v, 0), r = 15.9155, sw = 4.2; let off = 25;
    const segs = tot ? parts.filter(p => p.v > 0).map(p => { const len = p.v / tot * 100, s = `<circle r="${r}" cx="21" cy="21" fill="none" stroke="${p.c}" stroke-width="${sw}" stroke-dasharray="${len} ${100 - len}" stroke-dashoffset="${off}"></circle>`; off -= len; return s; }).join('') : '';
    return `<svg width="${size}" height="${size}" viewBox="0 0 42 42" role="img" aria-label="${esc(center)} ${esc(sub)}"><circle r="${r}" cx="21" cy="21" fill="none" stroke="#E9ECEF" stroke-width="${sw}"></circle>${segs}
      <text x="21" y="${sub ? 20.5 : 22.5}" text-anchor="middle" font-size="5.2" font-weight="800" fill="#14161A">${esc(center)}</text>${sub ? `<text x="21" y="26.5" text-anchor="middle" font-size="3.5" fill="#8A92A3">${esc(sub)}</text>` : ''}</svg>`;
  }
  /** Biểu đồ cột 6 tháng: thu (xanh ngọc) / chi (đỏ) */
  function bars(series) {
    const W = 560, H = 230, pl = 46, pb = 26, pt = 10, max = Math.max(1, ...series.flatMap(s => [s.in, s.out])), gw = (W - pl) / series.length, bw = Math.min(22, gw / 3.2);
    const nice = (() => { const p = Math.pow(10, Math.floor(Math.log10(max))), m = max / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; })();
    const y = v => pt + (H - pt - pb) * (1 - v / nice);
    let g = ''; for (let i = 0; i <= 4; i++) { const v = nice * i / 4; g += `<line x1="${pl}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="#F0F1F3"></line><text x="${pl - 8}" y="${y(v) + 4}" text-anchor="end">${short(v)}</text>`; }
    const cols = series.map((s, i) => { const x = pl + gw * i + gw / 2; return `<rect x="${x - bw - 2}" y="${y(s.in)}" width="${bw}" height="${y(0) - y(s.in)}" rx="4" fill="#0D9488"><title>Thu ${vnd(s.in)}</title></rect>
      <rect x="${x + 2}" y="${y(s.out)}" width="${bw}" height="${y(0) - y(s.out)}" rx="4" fill="#DC2626"><title>Chi ${vnd(s.out)}</title></rect><text x="${x}" y="${H - 6}" text-anchor="middle">Th${+s.month.slice(5)}</text>`; }).join('');
    return `<svg class="fx-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Thu chi 6 tháng">${g}${cols}</svg>`;
  }
  const monthNav = (m, key) => `<span class="fx-month"><button type="button" class="fx-ibtn" data-month="${key}" data-d="-1" aria-label="Tháng trước"><i class="fa-solid fa-chevron-left"></i></button><b>${mLabel(m)}</b>
    <button type="button" class="fx-ibtn" data-month="${key}" data-d="1" aria-label="Tháng sau"${m >= thisMonth() ? ' disabled' : ''}><i class="fa-solid fa-chevron-right"></i></button></span>`;

  // ===== Màn hình =====
  const V = {};
  V.welcome = () => `<div class="fx-welcome"><div class="fx-card"><h2>Chào mừng bạn đến với Quản lý chi tiêu</h2>
    <p>Bắt đầu bằng việc thêm tài khoản đầu tiên (tối đa 3 tài khoản ngân hàng, thêm được 1 ví tiền mặt sau đó). Mọi số liệu do bạn tự nhập, phần mềm không liên kết với ngân hàng, và chỉ mình bạn xem được.</p>
    ${accFields({})}<div class="fx-err" id="fxErr"></div><div class="fx-form-acts"><button type="button" class="fx-btn pri big" data-act="first-acc">Tạo tài khoản</button></div></div></div>`;

  V.overview = async () => {
    const d = await sum(), n = d.accounts.length, srcN = new Set(d.bySrc.map(x => x.sourceId)).size;
    if (!S.ovAcc || !accOf(S.ovAcc)) S.ovAcc = d.accounts[0].id;
    const catRows = accId => {
      const a = accOf(accId), list = d.byCat.filter(x => x.accountId === accId).sort((x, y) => y.total - x.total);
      if (!list.length) return '<div class="fx-empty"><i class="fa-solid fa-receipt"></i>Tháng này chưa có khoản chi nào ở tài khoản này</div>';
      return list.map(x => { const c = catOf(x.categoryId) || { name: 'Chưa phân loại', color: '#94A3B8' };
        return `<div class="fx-catrow"><div><b>${esc(c.name)}</b><span>${vnd(x.total)} · ${pct(x.total, a.monthOut)}%</span></div><div class="fx-bar" style="--c:${c.color}"><i style="width:${pct(x.total, a.monthOut)}%"></i></div></div>`; }).join('');
    };
    return `${capPanel(d)}<div class="fx-stats">
      <div class="fx-card dark"><div class="fx-stat-l">Tổng số dư${n > 1 ? `<span class="m-only">(${n} tài khoản)</span>` : ''}</div><div class="fx-stat-v">${vnd(d.total)}</div><div class="fx-stat-s d-only">${n} tài khoản${d.savedTotal ? ` · tiết kiệm ${vnd(d.savedTotal)}` : ''}</div>
        <div class="fx-inout m-only"><div><span><i class="fa-solid fa-arrow-up"></i> Thu nhập tháng này</span><b>${sg(d.monthIn, '+')}</b></div><div><span class="o"><i class="fa-solid fa-arrow-down"></i> Chi tiêu tháng này</span><b>${sg(d.monthOut, '-')}</b></div></div></div>
      <div class="fx-card"><div class="fx-stat-l"><span class="fx-arrow up"><i class="fa-solid fa-arrow-up"></i></span>Thu nhập tháng này</div><div class="fx-stat-v pos">${sg(d.monthIn, "+")}</div><div class="fx-stat-s">${d.countIn} khoản thu · ${srcN} nguồn</div></div>
      <div class="fx-card"><div class="fx-stat-l"><span class="fx-arrow down"><i class="fa-solid fa-arrow-down"></i></span>Chi tiêu tháng này</div><div class="fx-stat-v neg">${sg(d.monthOut, "-")}</div><div class="fx-stat-s">${d.countOut} giao dịch</div></div>
    </div>
    <div class="fx-accs" style="--n:${n}">${d.accounts.map(a => { const top = d.byCat.filter(x => x.accountId === a.id).sort((x, y) => y.total - x.total).slice(0, 3);
      return `<a class="fx-acc" href="#accounts" data-acc="${a.id}"><div class="fx-acc-h">${bank(a)}<div><b>${esc(a.name)}</b><small>${last4(a)}</small></div><span class="bal${a.balance < 0 ? ' neg' : ''}">${vnd(a.balance)}</span></div>
        ${a.saved ? `<div class="fx-sv">Chi tiêu ${vnd(a.spendable)} · Tiết kiệm ${vnd(a.saved)}</div>` : ''}<div class="fx-mini">${top.length ? top.map(x => { const c = catOf(x.categoryId) || { name: 'Khác', color: '#94A3B8' }; return `<div><span><em>${esc(c.name)}</em>${short(x.total)}</span><div class="fx-bar" style="--c:${c.color}"><i style="width:${pct(x.total, a.monthOut)}%"></i></div></div>`; }).join('')
          : '<div class="mut" style="grid-column:1/-1;font-size:12.5px">Tháng này chưa chi tiêu</div>'}</div>
        <div class="fx-spent m-only"><div class="fx-bar" style="--c:${a.color}"><i style="width:${pct(a.monthOut, a.monthOut + Math.max(a.balance, 0))}%"></i></div><small>Đã chi tháng này ${vnd(a.monthOut)}</small></div></a>`; }).join('')}</div>
    <div class="fx-quick m-only">${n > 1 ? '<button type="button" class="q-move" data-q="move"><i class="fa-solid fa-arrow-right-arrow-left"></i>Chuyển tiền</button>' : ''}
      <button type="button" class="q-in" data-q="in"><i class="fa-solid fa-arrow-up"></i>Thêm thu nhập</button><button type="button" class="q-out" data-q="out"><i class="fa-solid fa-arrow-down"></i>Thêm chi tiêu</button></div>
    ${recPanel(d)}${budgetPanel(d, 5, false)}${goalPanel(d)}${loanPanel(d)}
    <div class="fx-two">
      <section class="fx-panel"><h3><span>Chi tiêu theo mục · ${n > 1 ? `<select data-act="ov-acc" aria-label="Chọn tài khoản">${d.accounts.map(a => `<option value="${a.id}"${a.id === S.ovAcc ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>` : esc(d.accounts[0].name)}</span></h3>
        ${catRows(S.ovAcc)}<a class="fx-more" href="#accounts" data-acc="${S.ovAcc}">Xem tài khoản →</a></section>
      <section class="fx-panel"><h3>Giao dịch gần đây <a class="fx-link" href="#tx">Xem tất cả</a></h3>
        ${d.recent.length ? d.recent.map(t => txRow(t, true)).join('') : '<div class="fx-empty"><i class="fa-solid fa-wallet"></i>Chưa có giao dịch nào. Bấm “Thêm giao dịch” để bắt đầu.</div>'}</section>
    </div>`;
  };

  V.accounts = async () => {
    const d = await sum(S.month); if (!d.accounts.find(a => a.id === S.accId)) S.accId = d.accounts[0].id;
    const a = d.accounts.find(x => x.id === S.accId), used = d.byCat.filter(x => x.accountId === a.id).sort((x, y) => y.total - x.total);
    const cats = d.categories.filter(c => c.accounts.includes(a.id) || used.some(u => u.categoryId === c.id));
    const top = used.slice(0, 4), rest = used.slice(4).reduce((s, x) => s + x.total, 0);
    const parts = top.map(x => ({ v: x.total, c: (catOf(x.categoryId) || { color: '#94A3B8' }).color })).concat(rest ? [{ v: rest, c: '#CBD5E1' }] : []);
    const card = c => { const u = used.find(x => x.categoryId === c.id) || { total: 0, count: 0 };
      return `<div class="fx-cat" data-cat="${c.id}" title="Xem giao dịch của mục này"><div class="h"><span class="fx-cic" style="--c:${c.color}"><i class="fa-solid fa-${c.icon}"></i></span><div><b>${esc(c.name)}</b><small>${u.count} giao dịch</small></div><strong>${short(u.total)}</strong></div>
        <div class="fx-bar" style="--c:${c.color}"><i style="width:${pct(u.total, a.monthOut)}%"></i></div></div>`; };
    const unc = used.find(x => !x.categoryId);
    return `<div class="fx-accpage"><div>
      <div class="fx-h" style="margin-top:0"><span></span>${monthNav(S.month, 'acc')}</div>
      <div class="fx-pills">${d.accounts.map(x => `<button type="button" class="fx-pill${x.id === a.id ? ' on' : ''}" data-pill="${x.id}" style="--c:${x.color}"><i class="dot"></i>${esc(x.name)}${x.last4 ? ' · •••• ' + esc(x.last4) : ''}</button>`).join('')}
        ${(() => { const nb = d.accounts.filter(x => x.kind !== 'cash').length, hasCash = d.accounts.some(x => x.kind === 'cash'); return (nb < 3 ? '<button type="button" class="fx-pill add" data-act="add-acc"><i class="fa-solid fa-plus"></i> Thêm tài khoản</button>' : '') + (hasCash ? '' : '<button type="button" class="fx-pill add" data-act="add-acc" data-kind="cash"><i class="fa-solid fa-wallet"></i> Thêm tiền mặt</button>'); })()}</div>
      <div class="fx-accrow">
        <div class="fx-card navy fx-balcard"><div class="l">Số dư hiện tại · ${esc(a.name)}</div><div class="v">${vnd(a.balance)}</div>
          ${a.saved ? `<div class="row"><div>Chi tiêu<b>${vnd(a.spendable)}</b></div><div>Tiết kiệm<b>${vnd(a.saved)}</b></div></div>` : ''}
          <div class="row"><div>Thu trong tháng<b>${sg(a.monthIn, "+")}</b></div><div>Chi trong tháng<b>${sg(a.monthOut, "-")}</b></div></div>
          <div class="acts m-only">${d.accounts.length > 1 ? '<button type="button" data-q="move">Chuyển tiền</button>' : ''}<button type="button" data-q="in">Thêm thu nhập</button></div>
          <div class="acts"><button type="button" data-act="save"><i class="fa-solid fa-piggy-bank"></i> Tiết kiệm</button><button type="button" data-act="adjust"><i class="fa-solid fa-sliders"></i> Điều chỉnh số dư</button><button type="button" data-act="edit-acc"><i class="fa-solid fa-pen"></i> Sửa tài khoản</button></div></div>
        <div class="fx-card fx-donutcard">${donut(parts, 104, short(a.monthOut), 'đã chi')}
          <div class="lg">${top.length ? top.map(x => { const c = catOf(x.categoryId) || { name: 'Chưa phân loại', color: '#94A3B8' }; return `<span style="--c:${c.color}"><i></i><em>${esc(c.name)}</em><b>${pct(x.total, a.monthOut)}%</b></span>`; }).join('') + (rest ? `<span style="--c:#CBD5E1"><i></i><em>Khác</em><b>${pct(rest, a.monthOut)}%</b></span>` : '')
            : '<span class="mut">Chưa có khoản chi trong tháng</span>'}</div></div>
      </div>
      <div class="fx-h"><span>Chi tiêu theo mục</span><button type="button" class="fx-link" data-act="add-cat">+ Thêm mục</button></div>
      <div class="fx-cats">${cats.map(card).join('')}${unc ? `<div class="fx-cat" data-cat="0"><div class="h"><span class="fx-cic" style="--c:#94A3B8"><i class="fa-solid fa-receipt"></i></span><div><b>Chưa phân loại</b><small>${unc.count} giao dịch</small></div><strong>${short(unc.total)}</strong></div><div class="fx-bar" style="--c:#94A3B8"><i style="width:${pct(unc.total, a.monthOut)}%"></i></div></div>` : ''}
        <button type="button" class="fx-cat add" data-act="add-cat"><i class="fa-solid fa-plus"></i> Thêm mục chi tiêu</button></div>
    </div>
    <aside class="fx-sidepanel" id="fxQuick">${quickPanel(d)}</aside></div>`;
  };
  /** Ô bên phải trang Tài khoản: Chuyển tiền / Thêm thu nhập + nguồn thu trong tháng */
  let quickKind = 'move';
  function quickPanel(d) {
    if (d.accounts.length < 2 && quickKind === 'move') quickKind = 'in';
    const src = d.bySrc.slice().sort((x, y) => y.total - x.total);
    return `<div class="fx-tabs">${d.accounts.length > 1 ? `<button type="button" data-quick="move"${quickKind === 'move' ? ' class="on"' : ''}>Chuyển tiền</button>` : ''}<button type="button" data-quick="in"${quickKind === 'in' ? ' class="on"' : ''}>Thêm thu nhập</button></div>
      <form class="fx-form" data-kind="${quickKind}" data-quick-form>${formBody(quickKind, null, { acc: S.accId, compact: true })}</form>
      ${src.length ? `<div class="fx-srclist"><div class="fx-lbl" style="margin:0 0 8px">Nguồn thu nhập · ${mLabel(S.month)}</div>${src.map(x => `<div><span>${esc((srcOf(x.sourceId) || { name: 'Khác' }).name)}</span><b>+${short(x.total)}</b></div>`).join('')}</div>` : ''}`;
  }

  /** Danh sách hóa đơn (tab Hóa đơn): theo ngày, mỗi hóa đơn bấm để xổ các giao dịch của nó */
  function invList(items) {
    if (!items.length) return '<div class="fx-empty"><i class="fa-solid fa-receipt"></i>Chưa có hóa đơn nào trong tháng này. Bấm “Thêm hóa đơn” để nhập một hóa đơn nhiều món.</div>';
    let h = '', cur = '';
    for (const v of items) {
      if (v.day !== cur) { cur = v.day; const tot = items.filter(x => x.day === cur).reduce((s2, x) => s2 + x.total, 0); h += `<div class="fx-day"><span>${dayLabel(cur)}</span><span class="neg">-${vnd(tot)}</span></div>`; }
      const c = catOf(v.categoryId), a = accOf(v.accountId), open = S.invOpen.has(v.id);
      h += `<div class="fx-inv${open ? ' open' : ''}" data-inv="${v.id}"><button type="button" class="fx-inv-h" data-act="inv-toggle" data-id="${v.id}" aria-expanded="${open}"><span class="fx-tic" style="--c:${c ? c.color : '#DC2626'}"><i class="fa-solid fa-receipt"></i></span>
        <div class="t"><b>${esc(v.place || 'Hóa đơn')}</b><small>${[`${v.count} sản phẩm`, c ? esc(c.name) : '', a ? esc(a.name) : '', v.tm || ''].filter(Boolean).join(' · ')}</small></div><span class="a neg">-${vnd(v.total)}</span><i class="fa-solid fa-chevron-down fx-inv-ch" aria-hidden="true"></i></button>
        <div class="fx-inv-b"${open ? '' : ' hidden'}>${v.items.map(t => txRow(t)).join('')}<div class="fx-inv-f"><button type="button" class="fx-btn danger" data-act="del-inv" data-id="${v.id}"><i class="fa-solid fa-trash-can"></i> Xóa hóa đơn</button></div></div></div>`;
    }
    return h;
  }
  const invMore = () => S.tx.inv.length < S.tx.invTotal ? `<div style="text-align:center;margin-top:14px"><button type="button" class="fx-btn" data-act="more-inv">Xem thêm (${S.tx.invTotal - S.tx.inv.length})</button></div>` : '';
  V.tx = async () => {
    const f = S.tx, tabs = `<div class="fx-tabs fx-txtabs" role="tablist">${[['all', 'Tất cả giao dịch'], ['bill', 'Hóa đơn']].map(([v, l]) => `<button type="button" role="tab" aria-selected="${f.tab === v}" data-txtab="${v}"${f.tab === v ? ' class="on"' : ''}>${l}</button>`).join('')}</div>`;
    if (f.tab === 'bill') {
      const qi = new URLSearchParams({ month: f.month, limit: 50 }); if (f.account) qi.set('account', f.account); if (f.q) qi.set('q', f.q);
      const r = await req('GET', '/api/fin/invoices?' + qi); f.inv = r.items; f.invTotal = r.total;
      return `${tabs}<label class="fx-search fx-search-m m-only"><i class="fa-solid fa-magnifying-glass"></i><input type="search" data-act="m-find" value="${esc(f.q)}" placeholder="Tìm hóa đơn..." aria-label="Tìm hóa đơn theo nơi mua hoặc tên sản phẩm"></label>
        <div class="fx-filters">${monthNav(f.month, 'tx')}
        <select class="fx-sel" data-f="account" aria-label="Tài khoản"><option value="">Tất cả tài khoản</option>${D.accounts.map(a => `<option value="${a.id}"${String(a.id) === f.account ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
        ${f.q ? `<button type="button" class="fx-pill on" data-act="clear-q">“${esc(f.q)}” <i class="fa-solid fa-xmark"></i></button>` : ''}</div>
        <section class="fx-panel" id="fxTxList">${invList(f.inv)}${invMore()}</section>`;
    }
    const qs = new URLSearchParams({ month: f.month, limit: 100 }); if (f.account) qs.set('account', f.account); if (f.kind) qs.set('kind', f.kind); if (f.category) qs.set('category', f.category); if (f.q) qs.set('q', f.q);
    const r = await req('GET', '/api/fin/tx?' + qs); f.items = r.items; f.total = r.total;
    return `${tabs}<label class="fx-search fx-search-m m-only"><i class="fa-solid fa-magnifying-glass"></i><input type="search" data-act="m-find" value="${esc(f.q)}" placeholder="Tìm giao dịch..." aria-label="Tìm giao dịch theo ghi chú"></label>
      <div class="fx-filters">${monthNav(f.month, 'tx')}
      <select class="fx-sel" data-f="account" aria-label="Tài khoản"><option value="">Tất cả tài khoản</option>${D.accounts.map(a => `<option value="${a.id}"${String(a.id) === f.account ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
      <select class="fx-sel" data-f="kind" aria-label="Loại giao dịch">${[['', 'Mọi loại'], ['out', 'Chi tiêu'], ['in', 'Thu nhập'], ['move', 'Chuyển tiền'], ['adjust', 'Điều chỉnh']].map(([v, l]) => `<option value="${v}"${v === f.kind ? ' selected' : ''}>${l}</option>`).join('')}</select>
      ${f.category ? `<button type="button" class="fx-pill on" data-act="clear-cat">${esc((catOf(+f.category) || { name: 'Mục' }).name)} <i class="fa-solid fa-xmark"></i></button>` : ''}
      ${f.q ? `<button type="button" class="fx-pill on" data-act="clear-q">“${esc(f.q)}” <i class="fa-solid fa-xmark"></i></button>` : ''}
      <button type="button" class="fx-btn sm fx-export" data-act="export-tx" title="Tải các giao dịch đang lọc (${mLabel(f.month)}) về Excel"><i class="fa-solid fa-file-excel"></i> Xuất Excel</button></div>
      <section class="fx-panel" id="fxTxList">${txList(f.items)}${f.items.length < f.total ? `<div style="text-align:center;margin-top:14px"><button type="button" class="fx-btn" data-act="more">Xem thêm (${f.total - f.items.length})</button></div>` : ''}</section>`;
  };
  function txList(items) {
    if (!items.length) return '<div class="fx-empty"><i class="fa-solid fa-magnifying-glass"></i>Không có giao dịch nào</div>';
    let h = '', cur = '';
    for (const t of items) {
      if (t.day !== cur) { cur = t.day; const dayItems = items.filter(x => x.day === cur), net = dayItems.reduce((s, x) => s + (x.kind === 'in' ? x.amount : x.kind === 'out' ? -x.amount : 0), 0);
        h += `<div class="fx-day"><span>${dayLabel(cur)}</span><span class="${net > 0 ? 'pos' : net < 0 ? 'neg' : ''}">${net ? (net > 0 ? '+' : '') + vnd(net) : ''}</span></div>`; }
      h += txRow(t);
    }
    return h;
  }

  V.stats = async () => {
    const d = await sum(S.month), out = d.monthOut, g = new Map();
    const top = (await req('GET', '/api/fin/top' + (S.topAll ? '' : '?month=' + S.month))).items, topMax = top.length ? top[0].count : 1;
    const cmp = await req('GET', `/api/fin/compare?mode=${S.cmp || 'month'}&p=${S.cmp === 'year' ? S.month.slice(0, 4) : S.month}`);
    const pl = await req('GET', '/api/fin/places' + (S.placeAll ? '' : '?month=' + S.month)), plMax = pl.items.length ? pl.items[0].total : 1;   // Lần 129: chi tiêu theo nơi mua
    d.byCat.forEach(x => { const k = x.categoryId || 0, y = g.get(k) || { categoryId: x.categoryId, total: 0, count: 0 }; y.total += x.total; y.count += x.count; g.set(k, y); }); // cùng mục ở nhiều tài khoản → cộng chung
    const list = [...g.values()].sort((x, y) => y.total - x.total);
    const name = x => { const c = catOf(x.categoryId); return c ? c.name : 'Chưa phân loại'; };
    const col = x => (catOf(x.categoryId) || { color: '#94A3B8' }).color;
    return `<div class="fx-filters">${monthNav(S.month, 'stats')}</div>
      <div class="fx-stats fx-stats3">
        <div class="fx-card"><div class="fx-stat-l"><span class="fx-arrow up"><i class="fa-solid fa-arrow-up"></i></span>Thu nhập</div><div class="fx-stat-v pos">${sg(d.monthIn, "+")}</div><div class="fx-stat-s">${d.countIn} khoản thu</div></div>
        <div class="fx-card"><div class="fx-stat-l"><span class="fx-arrow down"><i class="fa-solid fa-arrow-down"></i></span>Chi tiêu</div><div class="fx-stat-v neg">${sg(out, "-")}</div><div class="fx-stat-s">${d.countOut} giao dịch</div></div>
        <div class="fx-card dark"><div class="fx-stat-l">Chênh lệch thu – chi</div><div class="fx-stat-v">${d.monthIn - out > 0 ? '+' : ''}${vnd(d.monthIn - out)}</div><div class="fx-stat-s">${mLabel(S.month)}</div></div>
      </div>
      ${cmpPanel(cmp)}
      <div class="fx-statgrid">
        <section class="fx-panel"><h3>Chi tiêu theo mục</h3>
          ${list.length ? `<div style="display:flex;justify-content:center">${donut(list.slice(0, 8).map(x => ({ v: x.total, c: col(x) })).concat(list.length > 8 ? [{ v: list.slice(8).reduce((s, x) => s + x.total, 0), c: '#CBD5E1' }] : []), 190, short(out), 'tổng chi')}</div>
            <div class="fx-legend">${list.map(x => `<span style="--c:${col(x)}"><i></i><em>${esc(name(x))}</em><b>${vnd(x.total)}</b><small>${pct(x.total, out)}%</small></span>`).join('')}</div>`
            : '<div class="fx-empty"><i class="fa-solid fa-chart-pie"></i>Tháng này chưa có khoản chi</div>'}</section>
        <div style="display:flex;flex-direction:column;gap:20px;min-width:0">
          <section class="fx-panel"><h3>Thu – chi 6 tháng gần nhất <span class="fx-keys"><span><i style="background:#0D9488"></i>Thu</span><span><i style="background:#DC2626"></i>Chi</span></span></h3>${bars(d.series)}</section>
          <section class="fx-panel"><h3>Thu nhập theo nguồn</h3>${d.bySrc.length ? `<div class="fx-legend" style="margin:0">${d.bySrc.slice().sort((x, y) => y.total - x.total).map(x => { const s = srcOf(x.sourceId);
            return `<span style="--c:#0D9488"><i></i><em>${esc(s ? s.name : 'Thu nhập khác')}</em><b class="pos">+${vnd(x.total)}</b><small>${pct(x.total, d.monthIn)}%</small></span>`; }).join('')}</div>` : '<div class="fx-empty"><i class="fa-solid fa-coins"></i>Tháng này chưa có khoản thu</div>'}</section>
        </div>
      </div>
      <section class="fx-panel fx-topbuy"><h3>Top 5 mua nhiều nhất <span class="fx-seg"><button type="button" data-act="top" data-v="m"${S.topAll ? '' : ' class="on"'}>${mLabel(S.month)}</button><button type="button" data-act="top" data-v="all"${S.topAll ? ' class="on"' : ''}>Tất cả</button></span></h3>
        ${top.length ? top.map((x, i) => `<div class="fx-rank"><b>${i + 1}</b><div><em>${esc(x.name)}</em><div class="fx-rbar"><i style="width:${Math.max(6, x.count / topMax * 100)}%"></i></div></div><span>${x.count} lần<small>${vnd(x.total)}</small></span></div>`).join('')
          : '<div class="fx-empty"><i class="fa-solid fa-basket-shopping"></i>Chưa có khoản chi nào có ghi chú để thống kê</div>'}
        <p class="fx-note-s">Tính theo tên khoản chi (ghi chú), cùng tên là cùng một thứ — xếp theo số lần mua.</p></section>
      <section class="fx-panel fx-topbuy"><h3>Chi tiêu theo nơi mua <span class="fx-seg"><button type="button" data-act="place" data-v="m"${S.placeAll ? '' : ' class="on"'}>${mLabel(S.month)}</button><button type="button" data-act="place" data-v="all"${S.placeAll ? ' class="on"' : ''}>Tất cả</button></span></h3>
        ${pl.items.length ? pl.items.map((x, i) => `<div class="fx-rank"><b>${i + 1}</b><div><em>${esc(x.name)}</em><div class="fx-rbar"><i style="width:${Math.max(4, x.total / plMax * 100)}%"></i></div></div><span>${vnd(x.total)}<small>${x.count} lần · ${pct(x.total, pl.total)}%</small></span></div>`).join('')
          + (pl.none.total ? `<div class="fx-rank fx-rank-none"><b>–</b><div><em>Chưa ghi nơi mua</em></div><span>${vnd(pl.none.total)}<small>${pl.none.count} lần · ${pct(pl.none.total, pl.total)}%</small></span></div>` : '')
          : '<div class="fx-empty"><i class="fa-solid fa-location-dot"></i>Chưa có khoản chi nào ghi nơi mua để thống kê</div>'}
        <p class="fx-note-s">Tính theo nơi mua đã ghi, cùng tên là cùng một nơi${pl.places > pl.items.length ? ` — hiện ${pl.items.length}/${pl.places} nơi chi nhiều nhất` : ''}. Hóa đơn nhiều món tính là một lần mua.</p></section>`;
  };

  // ===== Ngân sách / Tiết kiệm / Khoản vay: mỗi chức năng một mục riêng ở thanh bên (Lần 225) =====
  V.budget = async () => {
    const d = await sum(S.month), rows = [...budgetMap(d)].map(([id, limit]) => ({ c: catOf(id), limit, spent: spentCat(d, id) })).filter(x => x.c && x.limit > 0);
    const tot = rows.reduce((t, x) => t + x.limit, 0), spent = rows.reduce((t, x) => t + x.spent, 0), over = rows.filter(x => x.spent > x.limit).length;
    return `<div class="fx-filters">${monthNav(S.month, 'budget')}</div>
      ${capPanel(d)}
      <div class="fx-stats fx-stats3">
        <div class="fx-card"><div class="fx-stat-l">Tổng ngân sách</div><div class="fx-stat-v">${vnd(tot)}</div><div class="fx-stat-s">${rows.length} mục có ngân sách</div></div>
        <div class="fx-card"><div class="fx-stat-l">Đã chi (các mục có ngân sách)</div><div class="fx-stat-v neg">${vnd(spent)}</div><div class="fx-stat-s">${tot ? pct(spent, tot) + '% hạn mức' : 'Chưa đặt ngân sách'}</div></div>
        <div class="fx-card dark"><div class="fx-stat-l">Còn lại</div><div class="fx-stat-v">${vnd(tot - spent)}</div><div class="fx-stat-s">${over ? over + ' mục đã vượt' : mLabel(S.month)}</div></div>
      </div>${budgetPanel(d, 99, true)}`;
  };
  V.savings = async () => {
    const d = await sum(), spendable = d.accounts.reduce((t, a) => t + a.spendable, 0), goals = d.goals || [], reached = goals.filter(g => g.saved >= g.target).length, moves = (d.saveMoves || []).slice(0, 10);
    return `<div class="fx-stats fx-stats3">
        <div class="fx-card dark"><div class="fx-stat-l">Tổng tiết kiệm</div><div class="fx-stat-v">${vnd(d.savedTotal)}</div><div class="fx-stat-s">trong ${d.accounts.length} tài khoản</div></div>
        <div class="fx-card"><div class="fx-stat-l">Phần chi tiêu</div><div class="fx-stat-v">${vnd(spendable)}</div><div class="fx-stat-s">số dư trừ tiết kiệm</div></div>
        <div class="fx-card"><div class="fx-stat-l">Mục tiêu</div><div class="fx-stat-v">${goals.length}</div><div class="fx-stat-s">${reached ? reached + ' đã đạt' : 'tùy chọn'}</div></div>
      </div>
      <section class="fx-panel" style="margin-top:20px"><h3>Theo tài khoản</h3><div class="fx-list">${d.accounts.map(a => `<div>${bank(a, true)}<span class="t"><b>${esc(a.name)}</b><small>Chi tiêu ${vnd(a.spendable)} · Tiết kiệm ${vnd(a.saved)}</small></span><span class="acts"><button type="button" class="fx-btn sm" data-save-acc="${a.id}"><i class="fa-solid fa-piggy-bank"></i> Gửi / rút</button></span></div>`).join('')}</div></section>
      <p class="fx-hint" style="margin-top:12px !important">Gửi tiết kiệm không tính vào mốc chi tiêu tháng. Khoản chi đánh dấu “Khoản lớn” hoặc “Chi đột xuất” được trừ vào đây (tiết kiệm không đủ thì hiện số âm).</p>
      <div style="margin-top:20px">${goalSection(d)}</div>
      ${moves.length ? `<section class="fx-panel" style="margin-top:12px"><h3>Lịch sử gần đây</h3><div class="fx-list">${moves.map(x => { const a = accOf(x.accountId), g = goals.find(y => y.id === x.goalId);
        return `<div><span class="fx-cic" style="--c:${x.amount > 0 ? '#6366F1' : '#64748B'}"><i class="fa-solid fa-piggy-bank"></i></span><span class="t"><b>${x.txId ? (x.bigKind ? 'Trừ do chi đột xuất' : 'Trừ do khoản lớn') : x.amount > 0 ? 'Gửi vào' : 'Rút về'} ${vnd(Math.abs(x.amount))}</b><small>${esc(a ? a.name : '')} · ${dmy(x.day)}${g ? ' · ' + esc(g.name) : ''}${x.note ? ' · ' + esc(x.note) : ''}</small></span></div>`; }).join('')}</div></section>` : ''}`;
  };
  V.loans = async () => {
    const d = await sum(), t = loanTotals(d);
    return `<div class="fx-stats fx-stats3">
        <div class="fx-card"><div class="fx-stat-l">Tôi nợ</div><div class="fx-stat-v neg">${vnd(t.owe)}</div><div class="fx-stat-s">${t.open.filter(l => l.dir === 'owe').length} khoản còn lại</div></div>
        <div class="fx-card"><div class="fx-stat-l">Nợ tôi</div><div class="fx-stat-v pos">${vnd(t.owed)}</div><div class="fx-stat-s">${t.open.filter(l => l.dir === 'owed').length} khoản còn lại</div></div>
        <div class="fx-card dark"><div class="fx-stat-l">Chênh lệch (nợ tôi − tôi nợ)</div><div class="fx-stat-v">${t.owed - t.owe > 0 ? '+' : ''}${vnd(t.owed - t.owe)}</div><div class="fx-stat-s">${(d.loans || []).length} khoản đã ghi</div></div>
      </div><div style="margin-top:20px">${loanSection(d)}</div>`;
  };
  // Cài đặt (Lần 96): máy tính — Tài khoản trải ngang ở đầu, bên dưới Nguồn thu nhập | Mục chi tiêu song song 2 cột, cuối là Xóa dữ liệu
  /** "Dùng cho: tất cả tài khoản" / tên các tài khoản */
  const accLabel = c => { const n = c.accounts.filter(id => accOf(id)); return !n.length ? 'Chưa dùng cho tài khoản nào' : n.length === D.accounts.length && D.accounts.length > 1 ? 'Dùng cho tất cả tài khoản' : 'Dùng cho ' + n.map(id => esc(accOf(id).name)).join(', '); };
  V.settings = async () => {
    const d = D;
    return `<div class="fx-set">
      <section class="fx-panel wide"><h3>Tài khoản <span class="mut" style="font-size:12.5px;font-weight:500">${d.accounts.length}/3</span></h3><div class="fx-list">
        ${d.accounts.map(a => `<div>${bank(a, true)}<span class="t"><b>${esc(a.name)}${a.last4 ? ' · •••• ' + esc(a.last4) : ''}</b><small>Số dư ban đầu ${vnd(a.opening)} · hiện tại ${vnd(a.balance)}</small></span>
          <span class="acts"><button type="button" class="fx-btn sm" data-edit-acc="${a.id}">Sửa</button><button type="button" class="fx-btn sm danger" data-del-acc="${a.id}">Xóa</button></span></div>`).join('')}</div>
        ${(() => { const nb = d.accounts.filter(x => x.kind !== 'cash').length, hasCash = d.accounts.some(x => x.kind === 'cash'); return (nb < 3 ? '<button type="button" class="fx-btn" style="margin:12px 8px 0 0" data-act="add-acc"><i class="fa-solid fa-plus"></i> Thêm tài khoản</button>' : '') + (hasCash ? '' : '<button type="button" class="fx-btn" style="margin-top:12px" data-act="add-acc" data-kind="cash"><i class="fa-solid fa-wallet"></i> Thêm tiền mặt</button>'); })()}</section>
      <section class="fx-panel"><h3>Nguồn thu nhập</h3><div class="fx-list">
        ${d.sources.map(s => `<div><span class="fx-cic" style="--c:#0D9488"><i class="fa-solid fa-${s.icon}"></i></span><span class="t"><b>${esc(s.name)}</b></span>
          <span class="acts"><button type="button" class="fx-btn sm" data-edit-src="${s.id}">Sửa</button><button type="button" class="fx-btn sm danger" data-del-src="${s.id}">Xóa</button></span></div>`).join('') || '<div class="mut">Chưa có nguồn thu</div>'}</div>
        <button type="button" class="fx-btn" style="margin-top:12px" data-act="add-src"><i class="fa-solid fa-plus"></i> Thêm nguồn thu</button></section>
      <section class="fx-panel"><h3>Mục chi tiêu</h3>
        <div class="fx-list">${d.categories.map(c => `<div><span class="fx-cic" style="--c:${c.color}"><i class="fa-solid fa-${c.icon}"></i></span><span class="t"><b>${esc(c.name)}</b><small>${accLabel(c)}</small></span>
          <span class="acts"><button type="button" class="fx-btn sm" data-edit-cat="${c.id}">Sửa</button><button type="button" class="fx-btn sm danger" data-del-cat="${c.id}">Xóa</button></span></div>`).join('') || '<div class="mut">Chưa có mục chi</div>'}</div>
        <button type="button" class="fx-btn" style="margin-top:12px" data-act="add-cat"><i class="fa-solid fa-plus"></i> Thêm mục chi</button></section>
      <section class="fx-panel wide"><h3>Giao diện</h3><p class="mut" style="font-size:12.5px;margin-bottom:10px">Chỉ áp dụng cho trình duyệt / thiết bị này. “Theo máy” tự đổi sáng / tối theo cài đặt của máy.</p>
        <div class="theme-pick" role="radiogroup" aria-label="Chế độ màu">${[['light', 'sun', 'Sáng'], ['dark', 'moon', 'Tối'], ['auto', 'circle-half-stroke', 'Theo máy']].map(([k, ic, n]) => `<button type="button" role="radio" aria-checked="${Theme.get() === k}" data-theme-set="${k}"><i class="fa-solid fa-${ic}" aria-hidden="true"></i>${n}</button>`).join('')}</div></section>
      <section class="fx-panel wide fx-danger"><h3>Xóa dữ liệu của tôi</h3><p>Xóa vĩnh viễn toàn bộ tài khoản, mục chi, nguồn thu và giao dịch của bạn trong Quản lý chi tiêu. Không khôi phục được.
        ${S.finOnly ? '' : 'Muốn tắt hẳn chức năng: vào Cài đặt của Quản lý công việc → Cá nhân hóa.'}</p><button type="button" class="fx-btn danger" data-act="wipe"><i class="fa-solid fa-trash-can"></i> Xóa toàn bộ dữ liệu</button></section>
      ${S.finOnly ? `<a class="fx-panel wide fx-backrow" href="change-password.html?next=chitieu.html"><i class="fa-solid fa-key"></i><span><b>Đổi mật khẩu</b><small>${esc($('fxName').textContent)}</small></span></a>
        <a class="fx-panel wide fx-backrow" href="#" data-logout><i class="fa-solid fa-right-from-bracket"></i><span><b>Đăng xuất</b><small>Thoát khỏi Quản lý chi tiêu trên thiết bị này</small></span></a>`
      : `<a class="fx-panel wide m-only fx-backrow" href="index.html"><i class="fa-solid fa-arrow-left"></i><span><b>Về Quản lý công việc</b><small>${esc($('fxName').textContent)} · dữ liệu chi tiêu chỉ mình bạn xem được</small></span></a>`}
    </div>`;
  };

  // ===== Form giao dịch (hộp thoại + ô bên phải trang Tài khoản) =====
  const accPick = (name, sel, disabledId) => `<div class="fx-pick" data-pick="${name}">${D.accounts.map(a => `<button type="button" data-v="${a.id}"${a.id === sel ? ' class="on"' : ''}${a.id === disabledId ? ' disabled' : ''}>${bank(a, true)}<span><b>${esc(a.name)}</b><small>Số dư ${vnd(a.balance)}</small></span></button>`).join('')}</div>`;
  const catChips = (accId, sel, noSub) => { const cs = D.categories.filter(c => (c.accounts.includes(accId) || c.id === sel) && !(noSub && c.special === 'sub')); /* mục đang chọn (giao dịch cũ) luôn hiện */ return cs.length ? cs.map(c => `<button type="button" data-v="${c.id}" style="--c:${c.color}"${c.id === sel ? ' class="on"' : ''}><i class="fa-solid fa-${c.icon}"></i>${esc(c.name)}</button>`).join('') : '<span class="none">Tài khoản này chưa dùng mục chi nào (thêm trong Cài đặt)</span>'; };
  /** Lần 389: ô "Khoản lớn" — không tính vào mốc chi tiêu tháng, trừ vào tiết kiệm (chọn mục tiêu nếu muốn; tiết kiệm không đủ thì hiện số âm) */
  const bigField = t => { const goals = D.goals || [], on = !!(t && t.big), sd = on && !!t.bigKind;
    /* Lần 429: hai ô cạnh nhau, chức năng như nhau (không tính vào mốc, trừ vào tiết kiệm); chỉ khác tên để dễ phân biệt. Chọn một ô thì ô kia tự bỏ */
    return `<div class="fx-bigpair"><label class="fx-big"><input type="checkbox" name="big"${on && !sd ? ' checked' : ''}><span class="fx-big-t"><b>Khoản lớn</b></span></label><label class="fx-big"><input type="checkbox" name="sudden"${sd ? ' checked' : ''}><span class="fx-big-t"><b>Chi đột xuất</b></span></label></div>
      <div class="fx-chips fx-big-goals" data-pick="goal_id"${on && goals.length ? '' : ' hidden'} aria-label="Trừ từ mục tiêu tiết kiệm">${goals.length ? goals.map(g => `<button type="button" data-v="${g.id}"${t && t.bigGoalId === g.id ? ' class="on"' : ''}><i class="fa-solid fa-bullseye"></i>${esc(g.name)}</button>`).join('') : ''}</div>`; };
  /** Lần 405: chọn mục "Subscription" khi thêm khoản chi → xổ thêm hàng: theo dõi gia hạn hằng tháng / hằng năm + việc làm khi đến hạn kỳ sau (server tạo subscription, kỳ sau tính từ ngày giao dịch) */
  const SUB_HINT = { confirm: 'Đến hạn kỳ sau, khoản này hiện ở Tổng quan để bạn xác nhận (sửa được số tiền nếu kỳ đó khác).', auto: 'Đến hạn kỳ sau, phần mềm tự ghi một khoản chi đúng số tiền này.' };
  const subRow = () => `<div class="fx-subrow" data-subrow hidden>
      <label class="fx-big"><input type="checkbox" name="track" checked><span class="fx-big-t"><b>Theo dõi gia hạn subscription này</b><small data-sub-note>Thêm vào trang Định kỳ, kỳ sau tính từ ngày giao dịch</small></span></label>
      <div data-sub-opts>
        <label class="fx-lbl">Gia hạn</label><div class="fx-seg fx-seg-w" data-seg="sfreq"><button type="button" data-v="month" class="on">Hằng tháng</button><button type="button" data-v="year">Hằng năm</button></div>
        <label class="fx-lbl">Khi đến hạn kỳ sau</label><div class="fx-seg fx-seg-w" data-seg="smode"><button type="button" data-v="confirm" class="on">Nhắc tôi xác nhận</button><button type="button" data-v="auto">Tự ghi giao dịch</button></div>
        <p class="fx-hint" data-sub-hint>${SUB_HINT.confirm}</p>
      </div></div>`;
  /** Hiện / ẩn hàng Subscription theo mục chi đang chọn; trùng tên subscription đã có thì chỉ ghi giao dịch */
  function syncSub(f) {
    const row = f.querySelector('[data-subrow]'); if (!row) return;
    const c = D.categories.find(x => x.id === picked(f, 'category_id')); row.hidden = !(c && c.special === 'sub'); if (row.hidden) return;
    const key = fold(f.elements.note.value).replace(/s+/g, ' ').trim(), have = key && (D.recurring || []).find(r => r.kind === 'sub' && fold(r.name).replace(/s+/g, ' ').trim() === key);
    row.querySelector('[name="track"]').closest('.fx-big').hidden = !!have; row.querySelector('[data-sub-opts]').hidden = !!have || !row.querySelector('[name="track"]').checked;
    row.querySelector('[data-sub-note]').textContent = have ? '' : 'Thêm vào trang Định kỳ, kỳ sau tính từ ngày giao dịch';
    let m = row.querySelector('[data-sub-have]'); if (have) { if (!m) { m = document.createElement('p'); m.className = 'fx-hint'; m.dataset.subHave = ''; row.prepend(m); } m.innerHTML = `<i class="fa-solid fa-circle-check"></i> “${esc(have.name)}” đã có ở trang Định kỳ — lần này chỉ ghi giao dịch.`; m.style.marginTop = '0'; } else if (m) m.remove();
  }
  /** Ô Ngày + Giờ giao dịch (Lần 107) */
  const dateTime = (day, tm) => `<div class="fx-dt"><div><label class="fx-lbl">Ngày</label><input class="fx-in" type="date" name="day" value="${day}" max="${today()}" required></div><div><label class="fx-lbl">Giờ</label><input class="fx-in" type="time" name="tm" value="${tm || ''}"></div></div>`;
  /** Thân form theo loại: out / in / move / adjust. t = giao dịch đang sửa (null = thêm mới). o.acc = tài khoản chọn sẵn */
  function formBody(kind, t, o = {}) {
    const acc = t ? t.accountId : o.acc && accOf(o.acc) ? o.acc : D.accounts[0].id;
    const amt = t ? num(t.amount) : '', day = t ? t.day : today(), note = t ? esc(t.note) : '';
    // Lần 108: ghi chú nằm ngay dưới số tiền (với khoản chi nó chính là tên chi tiêu → có gợi ý như Nơi mua)
    const ph = kind === 'in' ? 'Ví dụ: Lương tháng 11' : kind === 'move' ? 'Ví dụ: Chuyển quỹ chi tiêu' : 'Ví dụ: Cà phê & ăn trưa';
    const noteF = kind === 'out' ? `<label class="fx-lbl">Tên khoản chi (ghi chú)</label><div class="fx-combo"><input class="fx-in" name="note" maxlength="200" autocomplete="off" value="${note}" placeholder="${ph}" role="combobox" aria-autocomplete="list" aria-expanded="false"><div class="fx-combo-m" role="listbox" hidden></div></div>`
      : `<label class="fx-lbl">Ghi chú (tùy chọn)</label><input class="fx-in" name="note" maxlength="200" value="${note}" placeholder="${ph}">`;
    const amount = lbl => `<label class="fx-lbl">${lbl}</label><div class="fx-amt ${kind}"><input name="amount" inputmode="numeric" autocomplete="off" placeholder="0" value="${amt}" aria-label="${lbl}"><span>₫</span></div>` + noteF;
    const tail = dateTime(day, t ? t.tm : nowHM());
    let h = '';
    if (kind === 'out') h = amount('Số tiền chi (tổng)') + `<label class="fx-lbl">Số lượng</label><div class="fx-qty"><div class="fx-qbox"><button type="button" class="fx-step" data-step="-1" aria-label="Giảm số lượng"><i class="fa-solid fa-minus"></i></button><input name="quantity" inputmode="decimal" autocomplete="off" value="${qtyTxt(t ? t.quantity : 1)}" aria-label="Số lượng"><button type="button" class="fx-step" data-step="1" aria-label="Tăng số lượng"><i class="fa-solid fa-plus"></i></button></div><span class="fx-unit" data-unit></span></div>`
      + `<label class="fx-lbl">Chi từ tài khoản</label>${accPick('account_id', acc)}<label class="fx-lbl">Mục chi tiêu</label><div class="fx-chips" data-pick="category_id">${catChips(acc, t ? t.categoryId : 0)}</div>`
      + (t ? '' : subRow()) + bigField(t) + `<label class="fx-lbl">Nơi mua (tùy chọn)</label><div class="fx-combo"><input class="fx-in" name="place" maxlength="100" autocomplete="off" value="${t ? esc(t.place) : ''}" placeholder="Ví dụ: Nhà thuốc Long Châu" role="combobox" aria-autocomplete="list" aria-expanded="false"><div class="fx-combo-m" role="listbox" hidden></div></div>` + tail;
    if (kind === 'in') h = amount('Số tiền nhận được') + `<label class="fx-lbl">Nhận vào tài khoản</label>${accPick('account_id', acc)}<label class="fx-lbl">Nguồn thu nhập</label><div class="fx-chips" data-pick="source_id">${D.sources.map(s => `<button type="button" data-v="${s.id}"${t && t.sourceId === s.id ? ' class="on"' : !t && s === D.sources[0] ? ' class="on"' : ''}><i class="fa-solid fa-${s.icon}"></i>${esc(s.name)}</button>`).join('') || '<span class="none">Chưa có nguồn thu (thêm trong Cài đặt)</span>'}</div>` + tail;
    if (kind === 'move') {
      const to = t ? t.toAccountId : (D.accounts.find(a => a.id !== acc) || {}).id;
      h = `<label class="fx-lbl">Từ tài khoản</label>${accPick('account_id', acc)}<div class="fx-swap"><button type="button" class="fx-ibtn" data-act="swap" aria-label="Đổi chiều"><i class="fa-solid fa-arrow-right-arrow-left fa-rotate-90"></i></button></div>
        <label class="fx-lbl" style="margin-top:4px">Đến tài khoản</label>${accPick('to_account_id', to)}` + amount('Số tiền chuyển') + tail + '<div class="fx-preview" data-preview></div>';
    }
    if (kind === 'adjust') h = `<label class="fx-lbl">Số tiền điều chỉnh (âm = giảm số dư)</label><div class="fx-amt"><input name="amount" inputmode="numeric" value="${t ? (t.amount < 0 ? '-' : '') + num(t.amount) : ''}"><span>₫</span></div>` + noteF + `
      <label class="fx-lbl">Tài khoản</label>${accPick('account_id', acc)}` + tail;
    return h + `<div class="fx-err" data-err></div><div class="fx-form-acts">${t ? '<button type="button" class="fx-btn danger big" style="flex:0 0 120px" data-act="del-tx">Xóa</button>' : ''}
      <button class="fx-btn pri big">${t ? 'Lưu thay đổi' : kind === 'out' ? 'Lưu khoản chi' : kind === 'in' ? 'Lưu khoản thu' : kind === 'move' ? 'Xác nhận chuyển tiền' : 'Lưu'}</button></div>`;
  }
  /** Số lượng gõ vào ("2", "1,5", "0.5") → số; sai / trống → 0 */
  const parseQty = v => { const n = parseFloat(String(v || '').replace(',', '.')); return n > 0 ? n : 0; };
  const picked = (f, name) => +((f.querySelector(`[data-pick="${name}"] .on`) || {}).dataset || {}).v || null;
  function readForm(f) {
    const kind = f.dataset.kind, raw = f.elements.amount.value, neg = kind === 'adjust' && raw.trim().startsWith('-');
    const v = { kind, amount: (neg ? -1 : 1) * digits(raw), day: f.elements.day.value, tm: f.elements.tm.value, note: f.elements.note.value.trim(), account_id: picked(f, 'account_id'),
      to_account_id: picked(f, 'to_account_id'), category_id: picked(f, 'category_id'), source_id: picked(f, 'source_id') };
    if (f.elements.quantity) { v.quantity = parseQty(f.elements.quantity.value); v.place = f.elements.place.value.trim(); }
    if (f.elements.big) { v.big = f.elements.big.checked || f.elements.sudden.checked ? 1 : 0; v.big_kind = v.big && f.elements.sudden.checked ? 1 : 0; v.goal_id = v.big ? picked(f, 'goal_id') : null; }
    const sr = f.querySelector('[data-subrow]'); if (sr && !sr.hidden && !sr.querySelector('[data-sub-have]') && f.elements.track.checked) { const g = n => (sr.querySelector(`[data-seg="${n}"] .on`) || {}).dataset.v; v.sub = { freq: g('sfreq'), mode: g('smode') }; }
    return v;
  }
  function preview(f) {
    const u = f.querySelector('[data-unit]');
    if (u) { const v = readForm(f); u.innerHTML = v.amount && v.quantity ? `Đơn giá <b>${vnd(Math.round(v.amount / v.quantity))}</b>` : 'Đơn giá —'; } // đơn giá = tổng tiền / số lượng
    const p = f.querySelector('[data-preview]'); if (!p) return;
    const v = readForm(f), a = accOf(v.account_id), b = accOf(v.to_account_id);
    p.innerHTML = a && b && a !== b ? `<div><span>Số dư ${esc(a.name)} sau chuyển</span><b>${vnd(a.balance - v.amount)}</b></div><div><span>Số dư ${esc(b.name)} sau chuyển</span><b>${vnd(b.balance + v.amount)}</b></div>` : '<div><span>Chọn hai tài khoản khác nhau</span></div>';
    f.querySelectorAll('[data-pick="to_account_id"] button').forEach(x => { x.disabled = +x.dataset.v === v.account_id; });
  }
  /** Gắn sự kiện cho một form giao dịch. t = giao dịch đang sửa. done() gọi sau khi lưu / xóa */
  function bindForm(f, t, done) {
    /* Lần 109: khoản chi có tên (ghi chú) từng dùng + đã chọn đúng mục chi đó → tự điền số tiền (và số lượng) của lần gần nhất.
       Chỉ điền khi ô tiền còn trống hoặc vẫn là số đã tự điền trước đó (người dùng đã sửa tay thì không đè) */
    const autoFill = () => {
      if (f.dataset.kind !== 'out' || !f.elements.quantity) return;
      const cat = picked(f, 'category_id'), key = fold(f.elements.note.value).replace(/\s+/g, ' ').trim(); if (!cat || !key) return;
      const e = (D.notes || []).find(n => fold(n.name).replace(/\s+/g, ' ').trim() === key), l = e && e.last && e.last[cat]; if (!l) return;
      const a = f.elements.amount; if (a.value && a.value !== f._auto) return;
      a.value = num(l.a); f._auto = a.value; f.elements.quantity.value = qtyTxt(l.q); preview(f);
      const box = a.closest('.fx-amt'); box.classList.remove('fx-flash'); void box.offsetWidth; box.classList.add('fx-flash');
    };
    f.addEventListener('change', ev => { if (ev.target.name === 'note') { autoFill(); syncSub(f); } if (ev.target.name === 'track') syncSub(f); if (ev.target.name === 'big' || ev.target.name === 'sudden') { const other = f.elements[ev.target.name === 'big' ? 'sudden' : 'big']; if (ev.target.checked && other) other.checked = false; const gb = f.querySelector('.fx-big-goals'); if (gb) gb.hidden = !ev.target.checked || !gb.children.length; } });
    f.addEventListener('click', ev => {
      const sg = ev.target.closest('[data-subrow] [data-seg] button'); if (sg) { const g = sg.closest('[data-seg]'); g.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === sg)); if (g.dataset.seg === 'smode') f.querySelector('[data-sub-hint]').textContent = SUB_HINT[sg.dataset.v]; return; }
      const b = ev.target.closest('[data-pick] button'); if (b && !b.disabled) {
        const g = b.closest('[data-pick]'); g.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b && !(x.classList.contains('on') && g.classList.contains('fx-chips') && ['category_id', 'goal_id'].includes(g.dataset.pick))));
        if (g.dataset.pick === 'account_id' && f.dataset.kind === 'out') f.querySelector('[data-pick="category_id"]').innerHTML = catChips(+b.dataset.v, 0);
        if (f.dataset.kind === 'move' && g.dataset.pick === 'account_id' && picked(f, 'to_account_id') === +b.dataset.v) { const other = D.accounts.find(a => a.id !== +b.dataset.v); f.querySelectorAll('[data-pick="to_account_id"] button').forEach(x => x.classList.toggle('on', +x.dataset.v === (other || {}).id)); }
        preview(f); syncSub(f); if (g.dataset.pick === 'category_id') autoFill(); return;
      }
      if (ev.target.closest('[data-act="swap"]')) { const a = picked(f, 'account_id'), c = picked(f, 'to_account_id');
        f.querySelectorAll('[data-pick="account_id"] button').forEach(x => x.classList.toggle('on', +x.dataset.v === c)); f.querySelectorAll('[data-pick="to_account_id"] button').forEach(x => x.classList.toggle('on', +x.dataset.v === a)); preview(f); return; }
      if (ev.target.closest('[data-act="del-tx"]')) { ev.preventDefault(); delTx(t, done); }
      const st = ev.target.closest('[data-step]'); if (st) { const q = parseQty(f.elements.quantity.value) || 1; f.elements.quantity.value = qtyTxt(+st.dataset.step > 0 ? Math.floor(q) + 1 : Math.max(1, Math.ceil(q) - 1)); preview(f); }
    });
    if (f.elements.quantity) f.elements.quantity.addEventListener('input', ev => { ev.target.value = ev.target.value.replace(/[^\d.,]/g, ''); preview(f); });
    bindCombo(f); bindCombo(f, 'note'); if (f.elements.note) f.elements.note.addEventListener('input', () => syncSub(f));
    const amt = f.elements.amount;
    amt.addEventListener('input', () => { const neg = f.dataset.kind === 'adjust' && amt.value.trim().startsWith('-'), n = digits(amt.value); amt.value = (neg ? '-' : '') + (n ? n.toLocaleString('vi-VN') : ''); preview(f); });
    if (f.dataset.kind !== 'adjust') zeroHints(amt, amt.closest('.fx-amt'), true);
    f.addEventListener('submit', async ev => {
      ev.preventDefault(); const v = readForm(f), err = f.querySelector('[data-err]'), btn = f.querySelector('button.pri'); err.textContent = '';
      if (!v.amount) { err.textContent = 'Hãy nhập số tiền'; amt.focus(); return; }
      if (f.elements.quantity && !v.quantity) { err.textContent = 'Số lượng phải lớn hơn 0'; f.elements.quantity.focus(); return; }
      if (v.sub && !v.note) { err.textContent = 'Muốn theo dõi gia hạn, hãy ghi tên dịch vụ (ví dụ Canva Pro) ở ô Tên khoản chi'; f.elements.note.focus(); return; }
      btn.disabled = true;
      try { const r = await req(t ? 'PATCH' : 'POST', '/api/fin/tx' + (t ? '/' + t.id : ''), v); toast((t ? 'Đã lưu giao dịch' : 'Đã thêm giao dịch') + (r.sub ? ` · đã theo dõi “${r.sub.name}”, gia hạn tiếp ${dmy(r.sub.next)}` : '') + budNote(r), r.budget || r.spend || r.cap || r.sub ? 5200 : 0); await reload(); done && done(); }
      catch (e) { err.textContent = e.message; } finally { btn.disabled = false; }
    });
    preview(f); syncSub(f);
  }
  // ===== Gợi ý thêm số 0 khi nhập tiền, kiểu ứng dụng ngân hàng (Lần 128) =====
  // Gõ 15 → hiện 15.000 · 150.000 · 1.500.000 · 15.000.000; bấm một nút là điền luôn, khỏi gõ tay nhiều số 0. Chỉ hiện khi ô đang được bấm vào và số gõ < 1.000
  // (số lớn hơn coi như đã gõ đủ). host: dòng sản phẩm của hóa đơn (nút nằm cuối dòng, chiếm hết chiều ngang) hoặc, nếu after = true, nút nằm ngay SAU khối ô tiền.
  function zeroHints(inp, host, after) {
    if (!inp || !host) return;
    const bar = document.createElement('div'); bar.className = 'fx-zh'; bar.hidden = true; bar.setAttribute('aria-label', 'Gợi ý số tiền');
    if (after) host.insertAdjacentElement('afterend', bar); else host.appendChild(bar);
    const update = () => {
      const n = digits(inp.value);
      if (document.activeElement !== inp || !n || n >= 1000) { bar.hidden = true; return; }
      bar.innerHTML = [1e3, 1e4, 1e5, 1e6].map(m => `<button type="button" tabindex="-1" data-v="${n * m}" aria-label="Điền ${num(n * m)} đồng">${num(n * m)}</button>`).join('');
      bar.hidden = false;
    };
    inp.addEventListener('focus', update); inp.addEventListener('input', update); inp.addEventListener('blur', () => { bar.hidden = true; });
    bar.addEventListener('mousedown', ev => { // mousedown: điền trước khi ô nhập mất focus; preventDefault giữ nguyên focus + bàn phím
      ev.preventDefault(); const b = ev.target.closest('button[data-v]'); if (!b) return;
      inp.value = num(+b.dataset.v); inp.dispatchEvent(new Event('input', { bubbles: true })); inp.focus();
    });
  }
  // ===== Ô "Nơi mua": nhập tự do + gợi ý xổ xuống (Lần 106) =====
  // Gợi ý lấy từ các nơi đã từng ghi (D.places, mới dùng gần đây lên đầu). Khớp KHÔNG cần đúng từ ký tự đầu: bỏ dấu + hoa thường, mọi từ gõ vào phải xuất hiện ở đâu đó trong tên
  // ("long" → "Nhà thuốc Long Châu"; "nha thuoc" → mọi nhà thuốc). Xếp: bắt đầu bằng cụm gõ → bắt đầu một từ → nằm giữa; cùng hạng thì theo thứ tự gần đây
  const fold1 = c => { const r = c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase(); return r.length === 1 ? r : c.toLowerCase().length === 1 ? c.toLowerCase() : c; };
  const fold = s => [...String(s).normalize('NFC')].map(fold1).join('');
  function suggestPlaces(q, all = D.places || []) {
    const key = fold(q).replace(/\s+/g, ' ').trim(); if (!key) return all.slice(0, 6);
    const toks = key.split(' '), out = [];
    all.forEach((p, i) => { const f = p._f || (p._f = fold(p.name)); if (!toks.every(t => f.includes(t))) return; out.push({ p, i, s: f.startsWith(key) ? 0 : (' ' + f).includes(' ' + key) ? 1 : 2 }); });
    return out.sort((a, b) => a.s - b.s || a.i - b.i).slice(0, 6).map(x => x.p);
  }
  /** Tô đậm phần khớp với những gì đã gõ */
  function markPlace(name, q) {
    const n = String(name).normalize('NFC'), f = fold(n), toks = fold(q).split(/\s+/).filter(Boolean), on = new Array(n.length).fill(false);
    if (f.length !== n.length) return esc(n);
    toks.forEach(t => { for (let i = f.indexOf(t); i >= 0; i = f.indexOf(t, i + t.length)) for (let k = i; k < i + t.length; k++) on[k] = true; });
    let h = '', i = 0; while (i < n.length) { let j = i; while (j < n.length && on[j] === on[i]) j++; h += on[i] ? `<mark>${esc(n.slice(i, j))}</mark>` : esc(n.slice(i, j)); i = j; } return h;
  }
  /** field: 'place' (nơi mua, D.places) hoặc 'note' (tên khoản chi, D.notes — Lần 108) */
  function bindCombo(f, field = 'place') {
    const inp = f.elements[field], m = inp && inp.closest('.fx-combo') && inp.closest('.fx-combo').querySelector('.fx-combo-m'); if (!inp || !m) return;
    comboAttach(inp, m, () => (field === 'note' ? D.notes : D.places) || [], field === 'note' ? 'tag' : 'location-dot');
  }
  /** Gắn gợi ý xổ xuống vào một ô nhập: inp = ô, m = khung danh sách, getList() = nguồn gợi ý ({name, n}), icon = biểu tượng Font Awesome (Lần 128: tách ra để dùng cho từng dòng sản phẩm của hóa đơn) */
  function comboAttach(inp, m, getList, icon) {
    let items = [], cur = -1;
    const hide = () => { m.hidden = true; cur = -1; inp.setAttribute('aria-expanded', 'false'); };
    const show = open => {
      items = suggestPlaces(inp.value, getList()).filter(p => fold(p.name) !== fold(inp.value).replace(/\s+/g, ' ').trim()); // đã gõ đủ đúng một nơi → khỏi gợi ý lại chính nó
      if (!items.length) return hide();
      m.innerHTML = items.map((p, i) => `<button type="button" role="option" data-i="${i}"${i === cur ? ' class="on"' : ''}><i class="fa-solid fa-${icon}"></i><span>${markPlace(p.name, inp.value)}</span><small>${p.n} lần</small></button>`).join('');
      m.hidden = false; inp.setAttribute('aria-expanded', 'true'); if (open) m.scrollIntoView({ block: 'nearest' });
    };
    const pick = i => { inp.value = items[i].name; hide(); inp.focus(); inp.dispatchEvent(new Event('change', { bubbles: true })); };
    inp.addEventListener('focus', () => { cur = -1; show(true); });
    inp.addEventListener('input', () => { cur = -1; show(true); });
    inp.addEventListener('blur', hide);
    inp.addEventListener('keydown', ev => {
      if (m.hidden) { if (ev.key === 'ArrowDown') { ev.preventDefault(); show(true); } return; }
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); cur = (cur + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; show(false); m.querySelector('.on').scrollIntoView({ block: 'nearest' }); }
      else if (ev.key === 'Enter' && cur >= 0) { ev.preventDefault(); pick(cur); }                  // chọn gợi ý, không gửi form
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); hide(); }          // đóng gợi ý, không đóng hộp thoại
    });
    m.addEventListener('mousedown', ev => { ev.preventDefault(); const b = ev.target.closest('button[data-i]'); if (b) pick(+b.dataset.i); }); // mousedown: chọn trước khi ô nhập mất focus
  }
  // ===== Hóa đơn (Lần 107): nơi mua / mục chi / ngày giờ / tài khoản nhập một lần, nhiều sản phẩm (tên + đơn giá) → server tách thành từng khoản chi =====
  const billRow = () => `<div class="fx-brow"><div class="fx-combo"><input class="fx-in" name="iname" maxlength="200" autocomplete="off" placeholder="Tên sản phẩm" aria-label="Tên sản phẩm" role="combobox" aria-autocomplete="list" aria-expanded="false"><div class="fx-combo-m" role="listbox" hidden></div></div><div class="fx-qbox fx-bq"><button type="button" class="fx-step" data-step="-1" aria-label="Giảm số lượng"><i class="fa-solid fa-minus"></i></button><input name="iqty" inputmode="decimal" autocomplete="off" value="1" aria-label="Số lượng"><button type="button" class="fx-step" data-step="1" aria-label="Tăng số lượng"><i class="fa-solid fa-plus"></i></button></div><div class="fx-amt"><input name="iprice" inputmode="numeric" autocomplete="off" placeholder="Đơn giá" aria-label="Đơn giá"><span>₫</span></div><button type="button" class="fx-ibtn" data-act="del-item" aria-label="Bỏ sản phẩm"><i class="fa-solid fa-xmark"></i></button></div>`;
  const scanBox = () => `<div class="fx-scan" data-scan><div class="fx-scan-b"><button type="button" class="fx-btn fx-scan-cam" data-act="scan-cam"><i class="fa-solid fa-camera"></i> Chụp hóa đơn</button><button type="button" class="fx-btn" data-act="scan-pick"><i class="fa-regular fa-image"></i> Chọn ảnh</button></div>
    <input type="file" accept="image/*" capture="environment" hidden data-scan-in="cam"><input type="file" accept="image/*" hidden data-scan-in="pick">
    <div class="fx-scan-bar" data-scan-bar hidden><i></i></div><p class="fx-scan-s" data-scan-s role="status" aria-live="polite">Máy tự đọc nơi mua, ngày giờ và các món — ảnh được đọc ngay trên máy này, không gửi đi đâu và không lưu lại.</p></div>`;
  const billBody = acc => `${window.FinScan && FinScan.supported() ? scanBox() : ''}<label class="fx-lbl">Chi từ tài khoản</label>${accPick('account_id', acc)}<label class="fx-lbl">Mục chi tiêu</label><div class="fx-chips" data-pick="category_id">${catChips(acc, 0)}</div>
    ${bigField(null)}<label class="fx-lbl">Nơi mua (tùy chọn)</label><div class="fx-combo"><input class="fx-in" name="place" maxlength="100" autocomplete="off" placeholder="Ví dụ: Nhà thuốc Long Châu" role="combobox" aria-autocomplete="list" aria-expanded="false"><div class="fx-combo-m" role="listbox" hidden></div></div>
    ${dateTime(today(), nowHM())}<label class="fx-lbl">Sản phẩm trong hóa đơn</label><div class="fx-bill" data-bill>${billRow()}</div>
    <button type="button" class="fx-btn fx-addi" data-act="add-item"><i class="fa-solid fa-plus"></i> Thêm sản phẩm</button>
    <div class="fx-preview fx-btotal" data-total></div><div class="fx-err" data-err></div><div class="fx-form-acts"><button class="fx-btn pri big">Lưu hóa đơn</button></div>`;
  /** Hóa đơn: ô Khoản lớn / Chi đột xuất áp cho mọi món của hóa đơn (như khi thêm chi tiêu) */
  const bigOf = f => { const on = f.elements.big.checked || f.elements.sudden.checked; return { big: on ? 1 : 0, big_kind: on && f.elements.sudden.checked ? 1 : 0, goal_id: on ? picked(f, 'goal_id') : null }; };
  function bindBill(f, done) {
    f.addEventListener('change', ev => { if (ev.target.name === 'big' || ev.target.name === 'sudden') { const other = f.elements[ev.target.name === 'big' ? 'sudden' : 'big']; if (ev.target.checked && other) other.checked = false; const gb = f.querySelector('.fx-big-goals'); if (gb) gb.hidden = !(f.elements.big.checked || f.elements.sudden.checked) || !gb.children.length; } });
    const box = f.querySelector('[data-bill]'), items = () => [...box.querySelectorAll('.fx-brow')].map(r => ({ name: r.querySelector('[name="iname"]').value.trim(), amount: digits(r.querySelector('[name="iprice"]').value), qty: parseQty(r.querySelector('[name="iqty"]').value), row: r }));
    const total = () => { f.querySelector('[data-err]').textContent = ''; const it = items().filter(x => x.amount), sum = it.reduce((s, x) => s + Math.round(x.amount * (x.qty || 0)), 0); f.querySelector('[data-total]').innerHTML = `<div><span>Tổng hóa đơn${it.length ? ` · ${it.length} sản phẩm` : ''}</span><b>${vnd(sum)}</b></div>`; };
    const sync = () => box.classList.toggle('one', box.children.length === 1); // còn một món thì ẩn nút bỏ
    // Lần 128: mỗi dòng sản phẩm — gợi ý tên từ các khoản chi đã ghi (D.notes) + nút thêm số 0 ở ô đơn giá
    const initRow = r => { comboAttach(r.querySelector('[name="iname"]'), r.querySelector('.fx-combo-m'), () => D.notes || [], 'tag'); zeroHints(r.querySelector('[name="iprice"]'), r); };
    /** Chọn / gõ đúng tên đã từng ghi → điền đơn giá lần gần nhất (cùng mục chi nếu có), chỉ khi ô giá còn trống hoặc vẫn là giá tự điền */
    const fillPrice = r => {
      const key = fold(r.querySelector('[name="iname"]').value).replace(/\s+/g, ' ').trim(); if (!key) return;
      const e = (D.notes || []).find(n => fold(n.name).replace(/\s+/g, ' ').trim() === key); if (!e || !e.last) return;
      const cat = picked(f, 'category_id') || 0, ks = Object.keys(e.last), l = e.last[cat] || (ks.length === 1 ? e.last[ks[0]] : null); if (!l || !l.a) return;
      const p = r.querySelector('[name="iprice"]'); if (p.value && p.value !== r._auto) return;
      const unit = Math.round(l.a / (l.q > 0 ? l.q : 1)); p.value = r._auto = unit.toLocaleString('vi-VN'); p.dispatchEvent(new Event('input', { bubbles: true }));
      const a = p.closest('.fx-amt'); a.classList.remove('fx-flash'); void a.offsetWidth; a.classList.add('fx-flash');
    };
    f.addEventListener('click', ev => {
      const st = ev.target.closest('.fx-brow [data-step]'); if (st) { const qi = st.closest('.fx-brow').querySelector('[name="iqty"]'), q = parseQty(qi.value) || 1; qi.value = qtyTxt(+st.dataset.step > 0 ? Math.floor(q) + 1 : Math.max(1, Math.ceil(q) - 1)); total(); return; }
      const b = ev.target.closest('[data-pick] button'); if (b) {
        const g = b.closest('[data-pick]'); g.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b && !(x.classList.contains('on') && g.dataset.pick === 'category_id')));
        if (g.dataset.pick === 'account_id') f.querySelector('[data-pick="category_id"]').innerHTML = catChips(+b.dataset.v, 0); return;
      }
      if (ev.target.closest('[data-act="add-item"]')) { box.insertAdjacentHTML('beforeend', billRow()); sync(); const r = box.lastElementChild; initRow(r); r.scrollIntoView({ block: 'nearest' }); r.querySelector('input').focus(); total(); return; }
      const del = ev.target.closest('[data-act="del-item"]'); if (del && box.children.length > 1) { del.closest('.fx-brow').remove(); sync(); total(); }
    });
    box.addEventListener('change', ev => { if (ev.target.name === 'iname') fillPrice(ev.target.closest('.fx-brow')); });
    box.addEventListener('input', ev => { if (ev.target.name === 'iqty') ev.target.value = ev.target.value.replace(/[^\d.,]/g, ''); if (ev.target.name === 'iprice') { const n = digits(ev.target.value); ev.target.value = n ? n.toLocaleString('vi-VN') : ''; } total(); });
    box.addEventListener('keydown', ev => { // Enter ở ô đơn giá = sang món kế (món cuối: thêm món mới), khỏi gửi form nhầm
      if (ev.key !== 'Enter') return;
      if (ev.target.name === 'iname') { ev.preventDefault(); ev.target.closest('.fx-brow').querySelector('[name="iprice"]').focus(); return; }
      if (ev.target.name === 'iprice') { ev.preventDefault(); const r = ev.target.closest('.fx-brow'); if (!r.nextElementSibling) f.querySelector('[data-act="add-item"]').click(); else r.nextElementSibling.querySelector('input').focus(); }
    });
    // ----- Chụp / chọn ảnh hóa đơn → điền sẵn (đọc chữ ngay trên máy: js/fin-scan.js + js/ocr/) -----
    const sc = f.querySelector('[data-scan]');
    if (sc) {
      const st = sc.querySelector('[data-scan-s]'), bar = sc.querySelector('[data-scan-bar]'), btns = sc.querySelectorAll('button');
      const flash = el => { const x = el.closest('.fx-amt, .fx-combo') || el; x.classList.remove('fx-flash'); void x.offsetWidth; x.classList.add('fx-flash'); };
      const say = (t, kind) => { st.textContent = t; st.className = 'fx-scan-s' + (kind ? ' ' + kind : ''); };
      const fillFrom = r => {
        const hasItems = items().some(x => x.name || x.amount);
        let list = r.items; if (!list.length && r.total) list = [{ name: '', qty: 1, price: r.total }]; // chỉ đọc được tổng: một dòng tổng để người dùng đặt tên
        if (r.place) { f.elements.place.value = r.place; flash(f.elements.place); }
        if (r.day) { f.elements.day.value = r.day; flash(f.elements.day); }
        if (r.tm) { f.elements.tm.value = r.tm; flash(f.elements.tm); }
        if (list.length) {
          box.innerHTML = list.map(() => billRow()).join('');
          [...box.querySelectorAll('.fx-brow')].forEach((row, i) => {
            const it = list[i]; row.querySelector('[name="iname"]').value = it.name; row.querySelector('[name="iqty"]').value = qtyTxt(it.qty); row.querySelector('[name="iprice"]').value = it.price.toLocaleString('vi-VN'); initRow(row);
          });
          sync(); total();
        }
        const parts = [r.place ? 'nơi mua' : '', r.day ? 'ngày giờ' : '', list.length ? (r.items.length ? r.items.length + ' sản phẩm' : 'tổng tiền') : ''].filter(Boolean);
        if (!parts.length) { say('Chưa đọc được chữ nào. Hãy chụp lại: gần hơn, đủ sáng, hóa đơn phẳng và nằm trọn trong khung.', 'bad'); return; }
        let msg = 'Đã điền ' + parts.join(', ') + '. Hãy kiểm tra lại từng dòng trước khi lưu.';
        if (r.total && r.items.length && r.total !== r.sum) msg += ' Tổng trên hóa đơn ' + vnd(r.total) + ' khác tổng các món đọc được ' + vnd(r.sum) + ' (có thể do giảm giá hoặc đọc sót).';
        else if (r.total && !r.items.length) msg += ' Chưa tách được từng món — hãy đặt tên cho dòng tổng, hoặc nhập lại từng món.';
        say(msg, 'ok');
        if (!r.items.length && list.length) box.querySelector('[name="iname"]').focus();
      };
      const run = async file => {
        if (!file) return;
        if (hasText() && !await ask('Thay các sản phẩm đã nhập bằng nội dung đọc từ ảnh?', { ok: 'Thay bằng ảnh' })) return;
        btns.forEach(b => { b.disabled = true; }); bar.hidden = false; const fill = bar.firstElementChild; fill.style.transform = 'scaleX(.04)'; say('Đang xử lý ảnh…');
        try {
          const r = await FinScan.read(file, (t, pr) => { say(t); fill.style.transform = 'scaleX(' + Math.max(.04, pr || 0) + ')'; }, { today: today() });
          fillFrom(r);
        } catch (e) { say(e.message || 'Không đọc được ảnh này', 'bad'); }
        finally { btns.forEach(b => { b.disabled = false; }); bar.hidden = true; }
      };
      const hasText = () => items().some(x => x.name || x.amount);
      sc.querySelectorAll('[data-scan-in]').forEach(inp => { inp.addEventListener('change', () => { const file = inp.files && inp.files[0]; inp.value = ''; run(file); }); });
      sc.querySelector('[data-act="scan-cam"]').onclick = () => sc.querySelector('[data-scan-in="cam"]').click();
      sc.querySelector('[data-act="scan-pick"]').onclick = () => sc.querySelector('[data-scan-in="pick"]').click();
    }
    bindCombo(f); box.querySelectorAll('.fx-brow').forEach(initRow); sync(); total();
    f.addEventListener('submit', async ev => {
      ev.preventDefault(); const err = f.querySelector('[data-err]'), btn = f.querySelector('button.pri'); err.textContent = '';
      const its = items().filter(x => x.name || x.amount); // dòng trống hoàn toàn thì bỏ qua
      const bad = its.findIndex(x => !x.name || !x.amount || !x.qty);
      if (!its.length) { err.textContent = 'Hãy nhập ít nhất một sản phẩm'; box.querySelector('input').focus(); return; }
      if (bad >= 0) { err.textContent = `Sản phẩm ${bad + 1} chưa đủ ${!its[bad].name ? 'tên' : !its[bad].amount ? 'đơn giá' : 'số lượng (phải lớn hơn 0)'}`; its[bad].row.querySelector(!its[bad].name ? '[name="iname"]' : !its[bad].amount ? '[name="iprice"]' : '[name="iqty"]').focus(); return; }
      btn.disabled = true;
      try {
        const r = await req('POST', '/api/fin/invoice', { account_id: picked(f, 'account_id'), category_id: picked(f, 'category_id'), place: f.elements.place.value.trim(), day: f.elements.day.value, tm: f.elements.tm.value, ...bigOf(f), items: its.map(x => ({ name: x.name, amount: Math.round(x.amount * x.qty), quantity: x.qty })) });   // amount = thành tiền của món (đơn giá × số lượng), như khoản chi thường
        S.invOpen.add(r.id); toast(`Đã lưu hóa đơn · ${r.count} khoản chi · ${vnd(r.total)}` + budNote(r), r.budget || r.spend || r.cap ? 5200 : 0); await reload(); done && done();
      } catch (e) { err.textContent = e.message; } finally { btn.disabled = false; }
    });
  }
  async function delTx(t, done) {
    if (!await ask('Xóa giao dịch này?', { ok: 'Xóa', danger: true })) return;
    try { await req('DELETE', '/api/fin/tx/' + t.id); toast('Đã xóa giao dịch'); await reload(); done && done(); } catch (e) { ask(e.message, { alert: true }); }
  }

  // ===== Hiệu ứng (Lần 99) — tắt khi máy đặt "giảm chuyển động" =====
  const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** Số tiền lớn (thẻ số dư) chạy từ 0 lên giá trị thật, giữ nguyên dấu và đơn vị */
  function countUp(root) {
    root.querySelectorAll('.fx-stat-v').forEach(el => {
      const m = el.textContent.trim().match(/^([+\-−]?)([\d.]+)(.*)$/s); if (!m) return;
      const n = +m[2].replace(/\./g, ''); if (!n || n < 1000) return;
      const t0 = performance.now(), D_MS = 700;
      const step = now => { const k = Math.min((now - t0) / D_MS, 1), e = 1 - Math.pow(1 - k, 3);
        el.textContent = m[1] + Math.round(n * e).toLocaleString('vi-VN') + m[3]; if (k < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });
  }

  // ===== Dropdown tự vẽ (Lần 103) =====
  // Danh sách xổ ra của <select> là của trình duyệt (CSS không đụng tới được) → giữ <select> ẩn làm nguồn giá trị + sự kiện change,
  // hiện nút bấm + danh sách riêng đúng phong cách trang. Điện thoại: bảng trượt từ dưới lên; máy tính: danh sách ngay dưới nút
  let ddClose = null;
  function enhanceSelects(root) {
    root.querySelectorAll('select:not([data-dd])').forEach(sel => {
      sel.dataset.dd = 1;
      const w = document.createElement('span'), b = document.createElement('button');
      w.className = 'fx-dd ' + (sel.classList.contains('fx-sel') ? 'boxed' : 'plain');
      b.type = 'button'; b.className = 'fx-dd-btn'; b.setAttribute('aria-haspopup', 'listbox'); b.setAttribute('aria-label', sel.getAttribute('aria-label') || '');
      const label = () => { const o = sel.options[sel.selectedIndex]; b.innerHTML = `<span>${esc(o ? o.textContent : '')}</span><i class="fa-solid fa-chevron-down"></i>`; };
      sel.hidden = true; sel.before(w); w.append(b, sel); label();
      b.onclick = () => { const was = ddClose; if (was) was(); if (!was || was.btn !== b) openDD(sel, b, label); };
    });
  }
  function openDD(sel, b, label) {
    const mobile = matchMedia('(max-width: 860px)').matches, scrim = document.createElement('div'), m = document.createElement('div');
    scrim.className = 'fx-ddscrim' + (mobile ? ' m' : ''); m.className = 'fx-ddm' + (mobile ? ' sheet' : ''); m.setAttribute('role', 'listbox');
    m.innerHTML = (mobile ? `<div class="fx-grip"></div><div class="fx-ddt">${esc(sel.getAttribute('aria-label') || '')}</div>` : '')
      + [...sel.options].map((o, i) => `<button type="button" role="option" data-i="${i}" class="${i === sel.selectedIndex ? 'on' : ''}"><span>${esc(o.textContent)}</span><i class="fa-solid fa-check"></i></button>`).join('');
    (sel.closest('dialog[open]') || document.body).append(scrim, m); b.classList.add('open'); b.setAttribute('aria-expanded', 'true');
    if (!mobile) {
      const r = b.getBoundingClientRect(); m.style.minWidth = Math.max(r.width, 180) + 'px';
      const h = m.offsetHeight, w = m.offsetWidth, below = innerHeight - r.bottom, up = below < h + 16 && r.top > below;
      m.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
      m.style.top = (up ? Math.max(8, r.top - h - 6) : r.bottom + 6) + 'px'; if (up) m.classList.add('up');
    }
    requestAnimationFrame(() => { m.classList.add('show'); scrim.classList.add('show'); });
    const close = () => {
      ddClose = null; b.classList.remove('open'); b.setAttribute('aria-expanded', 'false');
      document.removeEventListener('keydown', key, true); removeEventListener('resize', close); removeEventListener('hashchange', close); removeEventListener('scroll', onScroll, true);
      m.classList.remove('show'); scrim.classList.remove('show'); setTimeout(() => { m.remove(); scrim.remove(); }, 160);
    };
    close.btn = b; ddClose = close;
    const onScroll = ev => { if (!m.contains(ev.target) && !mobile) close(); };
    const key = ev => {
      if (ev.key === 'Escape') { ev.stopPropagation(); close(); b.focus(); return; }
      if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
      ev.preventDefault(); const it = [...m.querySelectorAll('button')], i = it.indexOf(document.activeElement);
      it[(i + (ev.key === 'ArrowDown' ? 1 : -1) + it.length) % it.length].focus();
    };
    document.addEventListener('keydown', key, true); addEventListener('resize', close); addEventListener('hashchange', close); addEventListener('scroll', onScroll, true);
    scrim.onclick = close;
    m.onclick = ev => {
      const o = ev.target.closest('button[data-i]'); if (!o) return;
      const changed = sel.selectedIndex !== +o.dataset.i; sel.selectedIndex = +o.dataset.i; label(); close();
      if (changed) sel.dispatchEvent(new Event('change', { bubbles: true }));
    };
    (m.querySelector('button.on') || m.querySelector('button')).focus({ preventScroll: true });
  }

  // ===== Hộp thoại =====
  const dlg = $('fxDlg');
  // Đóng có hiệu ứng (trượt / mờ dần 170ms) rồi mới đóng thật; mở lại trong lúc đang đóng thì hủy đóng
  const closeNow = HTMLDialogElement.prototype.close.bind(dlg);
  dlg.close = () => { if (!dlg.open || dlg._t) return; if (REDUCE) return closeNow(); dlg.classList.add('fx-out'); dlg._t = setTimeout(() => { dlg._t = 0; dlg.classList.remove('fx-out'); closeNow(); }, 170); };
  function openDlg(title, body) {
    if (dlg._t) { clearTimeout(dlg._t); dlg._t = 0; dlg.classList.remove('fx-out'); }
    dlg.innerHTML = `<div class="fx-dlg-h"><button type="button" class="fx-ibtn m-only" data-close aria-label="Quay lại"><i class="fa-solid fa-chevron-left"></i></button><h3>${esc(title)}</h3><button type="button" class="fx-ibtn fx-x" data-close aria-label="Đóng"><i class="fa-solid fa-xmark"></i></button></div><div class="fx-dlg-b">${body}</div>`;
    dlg.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => dlg.close(); });
    if (!dlg.open) dlg.showModal();
    return dlg.querySelector('.fx-dlg-b');
  }
  /** Hỏi xác nhận / báo lỗi (thay confirm / alert của trình duyệt) */
  function ask(msg, o = {}) {
    return new Promise(res => {
      const d = document.createElement('dialog'); d.className = 'fx-dlg'; d.style.width = 'min(420px, 92vw)';
      d.innerHTML = `<div class="fx-dlg-h"><h3>${esc(o.title || (o.alert ? 'Thông báo' : 'Xác nhận'))}</h3></div><div class="fx-dlg-b"><p>${esc(msg)}</p><div class="fx-form-acts">
        ${o.alert ? '' : '<button type="button" class="fx-btn big" data-no>Hủy</button>'}<button type="button" class="fx-btn big ${o.danger ? 'danger' : 'pri'}" data-yes>${esc(o.ok || (o.alert ? 'Đóng' : 'Đồng ý'))}</button></div></div>`;
      document.body.append(d); let r = false;
      d.querySelector('[data-yes]').onclick = () => { r = true; d.close(); }; const no = d.querySelector('[data-no]'); if (no) no.onclick = () => d.close();
      d.addEventListener('close', () => { d.remove(); res(r); }); d.showModal(); (no || d.querySelector('[data-yes]')).focus();
    });
  }
  /** Thêm / sửa giao dịch trong hộp thoại (thêm mới: có thẻ Chi tiêu / Thu nhập / Chuyển tiền) */
  function txDialog(t, kind = 'out', acc, opt) {
    const draw = k => {
      const b = openDlg(t ? 'Sửa giao dịch' : k === 'bill' ? 'Thêm hóa đơn' : 'Thêm giao dịch', `${t ? '' : `<div class="fx-tabs">${[['out', 'Chi tiêu'], ['bill', 'Hóa đơn'], ['in', 'Thu nhập'], ['move', 'Chuyển tiền']].filter(([v]) => v !== 'move' || D.accounts.length > 1).map(([v, l]) => `<button type="button" data-k="${v}"${v === k ? ' class="on"' : ''}>${l}</button>`).join('')}</div>`}
        <form data-kind="${k}">${k === 'bill' ? billBody(acc && accOf(acc) ? acc : D.accounts[0].id) : formBody(k, t, { acc })}</form>`);
      b.querySelectorAll('[data-k]').forEach(x => { x.onclick = () => draw(x.dataset.k); });
      const f = b.querySelector('form');
      if (k === 'bill') { bindBill(f, () => dlg.close()); const cam = opt && opt.scan && f.querySelector('[data-scan-in="cam"]'); if (cam) { opt = null; cam.click(); return; } setTimeout(() => f.querySelector('[name="iname"]').focus()); return; } // opt.scan: mở thẳng máy ảnh (cùng lượt bấm nên trình duyệt cho phép)
      bindForm(f, t, () => dlg.close()); setTimeout(() => f.elements.amount && !t && f.elements.amount.focus());
    };
    draw(t ? t.kind : kind);
  }
  const accFields = a => `<label class="fx-lbl">${a.kind === 'cash' ? 'Tên ví' : 'Tên tài khoản'}</label><input class="fx-in" name="name" maxlength="40" value="${esc(a.name || '')}" placeholder="${a.kind === 'cash' ? 'Ví dụ: Tiền mặt, Ví nhỏ' : 'Ví dụ: Vietcombank'}">
    ${a.kind === 'cash' ? '' : `<label class="fx-lbl">4 số cuối (không bắt buộc)</label><input class="fx-in" name="last4" maxlength="4" inputmode="numeric" value="${esc(a.last4 || '')}" placeholder="Ví dụ: 4821">`}
    <label class="fx-lbl">Số dư ban đầu</label><div class="fx-amt"><input name="opening" inputmode="numeric" value="${a.opening ? (a.opening < 0 ? '-' : '') + num(a.opening) : ''}" placeholder="0"><span>₫</span></div>
    <label class="fx-lbl">Màu</label><div class="fx-swatches" data-swatch>${COLORS.map(c => `<button type="button" data-c="${c}" style="--c:${c}"${c === (a.color || COLORS[(D ? D.accounts.length : 0) % COLORS.length]) ? ' class="on"' : ''} aria-label="Màu ${c}"></button>`).join('')}</div>`;
  const moneyIn = el => el.addEventListener('input', () => { const neg = el.value.trim().startsWith('-'), n = digits(el.value); el.value = (neg ? '-' : '') + (n ? n.toLocaleString('vi-VN') : ''); });
  const swatches = box => box.querySelectorAll('[data-swatch], [data-icons]').forEach(g => g.addEventListener('click', ev => { const b = ev.target.closest('button'); if (b) g.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); }));
  const readAcc = box => { const q = n => box.querySelector(`[name="${n}"]`); const o = q('opening').value.trim(); return { name: q('name').value, last4: q('last4') ? q('last4').value.trim() : '', kind: box.dataset.kind || undefined, opening: (o.startsWith('-') ? -1 : 1) * digits(o), color: (box.querySelector('[data-swatch] .on') || {}).dataset?.c }; };
  function accDialog(a, kind) {
    kind = a ? a.kind : kind;
    const b = openDlg(a ? (kind === 'cash' ? 'Sửa ví tiền mặt' : 'Sửa tài khoản') : kind === 'cash' ? 'Thêm tiền mặt' : 'Thêm tài khoản', accFields(a || (kind === 'cash' ? { kind, name: 'Tiền mặt' } : {})) + `<div class="fx-err" data-err></div><div class="fx-form-acts"><button type="button" class="fx-btn pri big" data-save>${a ? 'Lưu' : kind === 'cash' ? 'Thêm tiền mặt' : 'Thêm tài khoản'}</button></div>`);
    if (kind === 'cash') b.dataset.kind = 'cash';
    moneyIn(b.querySelector('[name="opening"]')); swatches(b);
    b.querySelector('[data-save]').onclick = async () => {
      try { const r = await req(a ? 'PATCH' : 'POST', '/api/fin/accounts' + (a ? '/' + a.id : ''), readAcc(b)); if (!a) S.accId = r.id; toast(a ? 'Đã lưu tài khoản' : 'Đã thêm tài khoản'); dlg.close(); await reload(); }
      catch (e) { b.querySelector('[data-err]').textContent = e.message; }
    };
  }
  /** Mục chi (cat = true, theo tài khoản accId) / nguồn thu: tên, biểu tượng, màu (mục chi) */
  function itemDialog(cat, x, accId) {
    const icon = x ? x.icon : cat ? 'ellipsis' : 'coins', color = x && x.color ? x.color : COLORS[D.categories.length % COLORS.length];
    const on = x && cat ? x.accounts : D.accounts.map(a => a.id); // thêm mới: mặc định dùng cho mọi tài khoản
    const b = openDlg(`${x ? 'Sửa' : 'Thêm'} ${cat ? 'mục chi' : 'nguồn thu'}`, `<label class="fx-lbl">Tên</label><input class="fx-in" name="name" maxlength="40" value="${esc(x ? x.name : '')}" placeholder="${cat ? 'Ví dụ: Ăn đêm' : 'Ví dụ: Lương'}">
      ${cat && D.accounts.length > 1 ? `<label class="fx-lbl">Dùng cho tài khoản</label><div class="fx-pick fx-multi" data-accs>${D.accounts.filter(a => !(x && x.special === 'sub' && a.kind === 'cash')).map(a => `<button type="button" data-v="${a.id}"${on.includes(a.id) ? ' class="on"' : ''}>${bank(a, true)}<span><b>${esc(a.name)}</b><small>${last4(a)}</small></span></button>`).join('')}</div>` : ''}
      <p class="fx-hint">${cat && x && x.special === 'sub' ? '<b>Mục dành cho subscription:</b> chỉ chọn MỘT tài khoản ngân hàng — mọi subscription trừ tiền ở tài khoản đó. ' : ''}${cat ? 'Cùng tên = cùng một mục: thêm trùng tên thì chỉ bật thêm tài khoản cho mục đã có; đổi thành tên của mục khác thì hai mục gộp làm một.' : 'Cùng tên = cùng một nguồn: đổi thành tên của nguồn khác thì hai nguồn gộp làm một.'}</p>
      <label class="fx-lbl">Biểu tượng</label><div class="fx-icons" data-icons>${ICONS.map(i => `<button type="button" data-i="${i}"${i === icon ? ' class="on"' : ''} aria-label="${i}"><i class="fa-solid fa-${i}"></i></button>`).join('')}</div>
      ${cat ? `<label class="fx-lbl">Màu</label><div class="fx-swatches" data-swatch>${COLORS.map(c => `<button type="button" data-c="${c}" style="--c:${c}"${c === color ? ' class="on"' : ''} aria-label="Màu ${c}"></button>`).join('')}</div>` : ''}
      <div class="fx-err" data-err></div><div class="fx-form-acts"><button type="button" class="fx-btn pri big" data-save>${x ? 'Lưu' : 'Thêm'}</button></div>`);
    swatches(b); setTimeout(() => b.querySelector('[name="name"]').focus());
    const one = cat && x && x.special === 'sub';   // mục Subscription: chọn đúng một ngân hàng
    const multi = b.querySelector('[data-accs]'); if (multi) multi.addEventListener('click', ev => { const t = ev.target.closest('button'); if (!t) return; if (one) multi.querySelectorAll('button').forEach(y => y.classList.toggle('on', y === t)); else t.classList.toggle('on'); });
    b.querySelector('[data-save]').onclick = async () => {
      const body = { name: b.querySelector('[name="name"]').value, icon: (b.querySelector('[data-icons] .on') || {}).dataset?.i };
      if (cat) { body.color = (b.querySelector('[data-swatch] .on') || {}).dataset?.c; body.account_ids = multi ? [...multi.querySelectorAll('.on')].map(t => +t.dataset.v) : D.accounts.map(a => a.id); }
      if (x && cat && nameKeyJs(body.name) !== nameKeyJs(x.name) && D.categories.some(c => c.id !== x.id && nameKeyJs(c.name) === nameKeyJs(body.name))
        && !await ask(`Đã có mục "${body.name}". Gộp "${x.name}" vào mục đó? Giao dịch của hai mục sẽ dồn chung.`, { ok: 'Gộp' })) return;
      if (x && !cat && nameKeyJs(body.name) !== nameKeyJs(x.name) && D.sources.some(s => s.id !== x.id && nameKeyJs(s.name) === nameKeyJs(body.name))
        && !await ask(`Đã có nguồn thu "${body.name}". Gộp "${x.name}" vào nguồn đó?`, { ok: 'Gộp' })) return;
      try { const r = await req(x ? 'PATCH' : 'POST', `/api/fin/${cat ? 'categories' : 'sources'}${x ? '/' + x.id : ''}`, body); toast(r.merged ? (x ? `Đã gộp vào "${r.name}"` : `"${r.name}" đã có — đã bật cho các tài khoản đã chọn`) : 'Đã lưu'); dlg.close(); await reload(); }
      catch (e) { b.querySelector('[data-err]').textContent = e.message; }
    };
  }
  // ===== Ngân sách theo mục chi + khoản chi định kỳ (Lần 222) =====
  const BCOL = { warn: '#F59E0B', over: '#DC2626' }, FREQ = { week: 'Hằng tuần', month: 'Hằng tháng', year: 'Hằng năm' };
  const dm = s => s.slice(8, 10) + '/' + s.slice(5, 7), dmy = s => dm(s) + '/' + s.slice(0, 4);
  // ===== Mốc chi tiêu tháng (Lần 389): thẻ ở Tổng quan / Ngân sách + hộp thoại đặt mốc =====
  const capCls = c => c.state !== 'current' ? (c.left < 0 ? 'over' : c.spent >= c.amount * 0.8 ? 'warn' : '') : (c.homNayCon < 0 || c.thangCon < 0 ? 'over' : (c.homNayCon < c.homNayDuocTieu * 0.2 || c.spent >= c.amount * 0.8) ? 'warn' : '');
  function capPanel(d) {
    const c = d.cap, head = `<h3>Mốc chi tiêu tháng · ${esc(mLabel(d.month))} <button type="button" class="fx-btn sm" data-act="cap"><i class="fa-solid fa-bullseye"></i> ${c ? 'Sửa mốc' : 'Đặt mốc'}</button></h3>`;
    if (!c) return `<section class="fx-panel fx-cap">${head}<div class="fx-empty"><i class="fa-solid fa-bullseye"></i>Chưa đặt mốc chi tiêu. Đặt một số tiền cho cả tháng, phần mềm sẽ chia đều cho các ngày còn lại để bạn biết hôm nay còn được tiêu bao nhiêu.</div></section>`;
    const cls = capCls(c), pc = Math.max(0, Math.min(100, Math.round(c.spent / c.amount * 100))), pcRaw = Math.round(c.spent / c.amount * 100);
    const bigLine = c.big ? `<div class="fx-cap-note"><i class="fa-solid fa-gem"></i>Khoản lớn / chi đột xuất tháng này ${vnd(c.big)} · không tính vào mốc</div>` : '';
    const bar = `<div class="fx-bar fx-cap-bar" role="img" aria-label="Đã chi ${pcRaw}% mốc tháng"><i style="width:${pc}%"></i></div><div class="fx-cap-sub"><span>Đã chi ${vnd(c.spent)} / ${vnd(c.amount)}</span><span>${pcRaw}%</span></div>`;
    let main;
    if (c.state === 'current') {
      const over = c.homNayCon < 0;
      main = `<div class="fx-cap-main"><div class="fx-cap-big"><small>${over ? 'Hôm nay đã vượt' : 'Hôm nay còn'}</small><b>${vnd(Math.abs(c.homNayCon))}</b>
          <em>mức mỗi ngày ${vnd(c.homNayDuocTieu)} · đã chi hôm nay ${vnd(c.chiHomNay)}</em></div>
        <div class="fx-cap-side"><div><small>${c.thangCon < 0 ? 'Tháng đã vượt' : 'Tháng còn'}</small><b>${vnd(Math.abs(c.thangCon))}</b></div><div><small>Còn lại</small><b>${c.soNgayCon} ngày</b></div></div></div>`;
    } else if (c.state === 'past') {
      main = `<div class="fx-cap-main"><div class="fx-cap-big"><small>${c.left < 0 ? 'Đã vượt mốc' : 'Còn lại cuối tháng'}</small><b>${vnd(Math.abs(c.left))}</b><em>tháng đã qua</em></div></div>`;
    } else {
      main = `<div class="fx-cap-main"><div class="fx-cap-big"><small>Mốc tháng này</small><b>${vnd(c.amount)}</b><em>chưa đến tháng, chưa chia theo ngày</em></div></div>`;
    }
    return `<section class="fx-panel fx-cap ${cls}">${head}${main}${bar}${bigLine}</section>`;
  }
  async function capDialog() {
    const d = await sum(), month = S.view === 'budget' ? S.month : thisMonth(), dm = month === d.month ? d : await sum(month);
    const cur = dm.cap, sumBud = [...budgetMap(dm)].filter(([id, v]) => catOf(id) && v > 0).reduce((t, [, v]) => t + v, 0);
    let scope = cur && cur.scope === 'month' ? 'month' : 'all';
    const b = openDlg('Mốc chi tiêu tháng', `<p>Một số tiền tối đa bạn muốn chi cho sinh hoạt trong cả tháng. Phần mềm chia phần còn lại cho các ngày còn lại: hôm nay tiêu ít thì các ngày sau được tiêu nhiều hơn, tiêu vượt thì ngày sau ít hơn. Gửi tiết kiệm, chuyển tiền, thu nhập và <b>khoản lớn</b> không tính vào mốc.</p>
      <label class="fx-lbl">Áp dụng cho</label><div class="fx-seg fx-seg-w" data-seg><button type="button" data-v="all"${scope === 'all' ? ' class="on"' : ''}>Mọi tháng</button><button type="button" data-v="month"${scope === 'month' ? ' class="on"' : ''}>Chỉ ${esc(mLabel(month))}</button></div>
      <label class="fx-lbl">Mốc chi tiêu</label><div class="fx-amt"><input name="amount" inputmode="numeric" autocomplete="off" placeholder="0" value="${cur ? num(cur.amount) : ''}" aria-label="Mốc chi tiêu tháng"><span>₫</span></div>
      ${sumBud ? `<button type="button" class="fx-btn sm" style="margin-top:10px" data-sumbud><i class="fa-solid fa-calculator"></i> Dùng tổng ngân sách các mục (${vnd(sumBud)})</button>` : ''}
      <div class="fx-err" data-err></div><div class="fx-form-acts">${cur ? '<button type="button" class="fx-btn danger big" style="flex:0 0 120px" data-del>Bỏ mốc</button>' : ''}<button type="button" class="fx-btn pri big" data-save>Lưu mốc</button></div>`);
    const amt = b.querySelector('[name="amount"]'); moneyIn(amt); zeroHints(amt, amt.closest('.fx-amt'), true); setTimeout(() => amt.focus());
    const sv = async v => { try { await req('POST', '/api/fin/cap', { month: scope === 'month' ? month : '', amount: v, view: month }); toast(v ? 'Đã lưu mốc chi tiêu' : 'Đã bỏ mốc chi tiêu'); dlg.close(); await reload(); } catch (e) { b.querySelector('[data-err]').textContent = e.message; } };
    b.addEventListener('click', ev => {
      const t = ev.target.closest('[data-seg] button'); if (t) { scope = t.dataset.v; b.querySelectorAll('[data-seg] button').forEach(x => x.classList.toggle('on', x === t)); return; }
      if (ev.target.closest('[data-sumbud]')) { amt.value = num(sumBud); return; }
      if (ev.target.closest('[data-del]')) sv('');
    });
    b.querySelector('[data-save]').onclick = () => { const v = digits(amt.value); if (!v) { b.querySelector('[data-err]').textContent = 'Hãy nhập số tiền mốc (muốn bỏ mốc thì bấm “Bỏ mốc”)'; return; } sv(v); };
  }
  /** Câu cảnh báo kèm sau thông báo lưu (r.budget do máy chủ trả khi mục chi có ngân sách và đã dùng ≥ 80%) */
  const budNote = r => (r && r.budget ? (r.budget.over ? ` · Đã vượt ngân sách "${r.budget.name}" ${vnd(r.budget.spent - r.budget.limit)}` : ` · "${r.budget.name}" đã dùng ${Math.round(r.budget.spent / r.budget.limit * 100)}% ngân sách`) : '')
    + (r && r.cap && r.cap.state === 'current' && !r.big ? (r.cap.homNayCon < 0 ? ` · Hôm nay đã vượt mức ${vnd(-r.cap.homNayCon)}` : ` · Hôm nay còn ${vnd(r.cap.homNayCon)}`) : '')
    + (r && r.spend ? ` · Chi vượt phần chi tiêu của "${r.spend.account}" (${vnd(r.spend.spendable)}), đang dùng tiền tiết kiệm` : '');
  /** Ngân sách có hiệu lực trong tháng đang xem: mức riêng của tháng đè mức chung */
  const budgetMap = d => { const m = new Map(); (d.budgets || []).filter(b => !b.month).forEach(b => m.set(b.categoryId, b.amount)); (d.budgets || []).filter(b => b.month).forEach(b => m.set(b.categoryId, b.amount)); return m; };
  const spentCat = (d, id) => d.byCat.filter(x => x.categoryId === id).reduce((a, x) => a + x.total, 0);
  const budRows = (d, max) => [...budgetMap(d)].map(([id, limit]) => ({ c: catOf(id), limit, spent: spentCat(d, id) })).filter(x => x.c && x.limit > 0)
    .sort((x, y) => y.spent / y.limit - x.spent / x.limit).slice(0, max).map(x => {
      const pc = Math.round(x.spent / x.limit * 100), st = x.spent > x.limit ? 'over' : pc >= 80 ? 'warn' : '';
      return `<div class="fx-catrow fx-bud"><div><b>${esc(x.c.name)}</b><span>${vnd(x.spent)} / ${vnd(x.limit)} · ${pc}%</span></div><div class="fx-bar" style="--c:${BCOL[st] || x.c.color}"><i style="width:${Math.min(100, pc)}%"></i></div>${st === 'over' ? `<small class="fx-bud-n neg">Vượt ${vnd(x.spent - x.limit)}</small>` : ''}</div>`; }).join('');
  const budgetPanel = (d, max, always) => { const rows = budRows(d, max); if (!rows && !always) return '';
    return `<section class="fx-panel fx-budp"><h3>Ngân sách ${esc(mLabel(d.month))} ${always ? '<button type="button" class="fx-btn sm" data-act="budget"><i class="fa-solid fa-sliders"></i> Đặt ngân sách</button>' : '<a class="fx-link" href="#budget">Xem chi tiết</a>'}</h3>
      ${rows || '<div class="fx-empty"><i class="fa-solid fa-gauge-high"></i>Chưa đặt ngân sách cho mục nào. Bấm “Đặt ngân sách” để theo dõi những mục bạn muốn kiểm soát — mục không đặt thì không bị theo dõi.</div>'}</section>`; };
  async function budgetDialog() {
    const mo = S.view === 'budget' ? S.month : thisMonth(), d = await sum(mo), eff = budgetMap(d), base = new Map((d.budgets || []).filter(b => !b.month).map(b => [b.categoryId, b.amount]));
    if (!d.categories.length) return ask('Chưa có mục chi nào. Hãy thêm mục chi ở Cài đặt trước.', { alert: true });
    let scope = 'all';
    const list = () => { const src = scope === 'all' ? base : eff; return d.categories.map(c => `<div class="fx-bud-row"><span class="fx-cic" style="--c:${c.color}"><i class="fa-solid fa-${c.icon}"></i></span><em>${esc(c.name)}</em><div class="fx-amt"><input data-bc="${c.id}" inputmode="numeric" autocomplete="off" placeholder="Không đặt" value="${src.get(c.id) ? num(src.get(c.id)) : ''}" aria-label="Ngân sách ${esc(c.name)}"><span>₫</span></div></div>`).join(''); };
    const b = openDlg('Đặt ngân sách', `<p>Hạn mức chi tối đa cho từng mục. Để trống = không đặt cho mục đó. Khi một khoản chi làm mục dùng từ 80% hạn mức, bạn sẽ được báo ngay lúc lưu.</p>
      <label class="fx-lbl">Áp dụng cho</label><div class="fx-seg" data-seg><button type="button" data-v="all" class="on">Mọi tháng</button><button type="button" data-v="month">Chỉ ${esc(mLabel(mo))}</button></div>
      <div class="fx-bud-list" data-list>${list()}</div>
      <div class="fx-err" data-err></div><div class="fx-form-acts"><button type="button" class="fx-btn pri big" data-save>Lưu ngân sách</button></div>`);
    const bind = () => b.querySelectorAll('[data-bc]').forEach(moneyIn);
    bind();
    b.querySelector('[data-seg]').onclick = ev => { const t = ev.target.closest('button'); if (!t) return; scope = t.dataset.v; b.querySelectorAll('[data-seg] button').forEach(x => x.classList.toggle('on', x === t)); b.querySelector('[data-list]').innerHTML = list(); bind(); };
    b.querySelector('[data-save]').onclick = async () => {
      const src = scope === 'all' ? base : eff, items = [...b.querySelectorAll('[data-bc]')].map(i => ({ category_id: +i.dataset.bc, amount: digits(i.value) || '' })).filter(x => (x.amount || 0) !== (src.get(x.category_id) || 0));
      if (!items.length) return dlg.close();
      try { await req('POST', '/api/fin/budgets', { month: scope === 'month' ? mo : '', items }); toast('Đã lưu ngân sách'); dlg.close(); await reload(); }
      catch (e) { b.querySelector('[data-err]').textContent = e.message; }
    };
  }
  /** Khoản định kỳ đã đến hạn (chờ xác nhận) + sắp đến hạn trong 14 ngày — hiện ở Tổng quan */
  const addD = (day, n) => { const [y, m, d] = day.split('-').map(Number), t = new Date(y, m - 1, d + n); return iso(t); };
  const recPanel = (d, onPage) => {
    const rs = d.recurring || [], pend = rs.filter(r => r.pending), soon = rs.filter(r => !r.pending && r.next && r.next <= addD(today(), 14)); if (!pend.length && !soon.length) return '';
    return `<section class="fx-panel fx-recp"><h3>${onPage ? 'Đến hạn &amp; sắp đến hạn' : 'Khoản chi định kỳ <a class="fx-link" href="#recurring">Quản lý</a>'}</h3><div class="fx-list">
      ${pend.map(r => `<div><span class="fx-cic" style="--c:#F59E0B"><i class="fa-solid fa-bell"></i></span><span class="t"><b>${esc(r.name)}</b><small>Đến hạn ${dm(r.pending.day)}${r.pending.count > 1 ? ` · còn ${r.pending.count - 1} kỳ nữa` : ''} · ${esc((accOf(r.accountId) || {}).name || '')}</small></span><span class="fx-ramt">${vnd(r.amount)}</span>
        <span class="acts"><button type="button" class="fx-btn sm pri" data-rec-ok="${r.id}">Xác nhận</button><button type="button" class="fx-btn sm" data-rec-skip="${r.id}">Bỏ qua</button></span></div>`).join('')}
      ${soon.map(r => `<div><span class="fx-cic" style="--c:#64748B"><i class="fa-solid fa-calendar-day"></i></span><span class="t"><b>${esc(r.name)}</b><small>Sắp tới ${dm(r.next)} · ${r.mode === 'auto' ? 'tự ghi' : 'nhắc xác nhận'}</small></span><span class="fx-ramt mut">${vnd(r.amount)}</span></div>`).join('')}
    </div></section>`;
  };
  /** Trang Định kỳ (Lần 405): Subscription + Chi tiêu định kỳ tách khỏi Cài đặt */
  V.recurring = async () => {
    const d = await sum(), rs = d.recurring || [], subs = rs.filter(r => r.kind === 'sub' && r.active), bills = rs.filter(r => r.kind !== 'sub' && r.active), td = today(), lim = addD(td, 14);
      const monthly = subs.reduce((t, r) => t + (r.freq === 'year' ? r.amount / 12 : r.amount), 0), soon = rs.filter(r => r.active && (r.pending || (r.next && r.next <= lim)));
    return `<div class="fx-stats fx-stats3">
        <div class="fx-card dark"><div class="fx-stat-l">Subscription mỗi tháng</div><div class="fx-stat-v">${vnd(Math.round(monthly))}</div><div class="fx-stat-s">${subs.length} dịch vụ đang dùng (gói năm chia 12)</div></div>
        <div class="fx-card"><div class="fx-stat-l">Đến hạn trong 14 ngày</div><div class="fx-stat-v">${soon.length}</div><div class="fx-stat-s">${soon.length ? vnd(soon.reduce((t, r) => t + r.amount, 0)) : 'không có khoản nào'}</div></div>
        <div class="fx-card"><div class="fx-stat-l">Chi tiêu định kỳ</div><div class="fx-stat-v">${bills.length}</div><div class="fx-stat-s">khoản đang bật</div></div>
      </div>
      <div class="fx-set" style="margin-top:20px">${recPanel(d, true).replace('fx-panel fx-recp', 'fx-panel wide fx-recp')}${recSettings(d)}</div>`;
  };
  /** Danh sách + quản lý khoản định kỳ (trang Định kỳ) */
  /** Subscription (Lần 395): mục chi đặc biệt + ngân hàng duy nhất gắn với nó (trừ tiền ở đó) */
  const subCatOf = () => D.categories.find(c => c.special === 'sub') || null;
  const subBank = () => { const c = subCatOf(); return c ? D.accounts.find(a => a.kind !== 'cash' && c.accounts.includes(a.id)) || null : null; };
const recBig = r => `<label class="fx-big"><input type="checkbox" name="big"${r && r.big ? ' checked' : ''}><span class="fx-big-t"><b>Khoản lớn</b><small>Mỗi kỳ ghi ra là khoản lớn: không tính vào mốc chi tiêu tháng, trừ vào tiết kiệm</small></span></label>`;
  const recPlace = r => `<label class="fx-lbl">Nơi mua (tùy chọn)</label><input class="fx-in" name="place" maxlength="100" value="${esc(r ? r.place || '' : '')}" placeholder="Ví dụ: claude.ai, Canva, App Store">${recBig(r)}`;
  const recRow = r => `<div${r.active ? '' : ' style="opacity:.55"'}><span class="fx-cic" style="--c:${r.kind === 'sub' ? '#7C3AED' : '#64748B'}"><i class="fa-solid fa-${r.kind === 'sub' ? 'arrows-rotate' : 'rotate'}"></i></span><span class="t"><b>${esc(r.name)}${r.active ? '' : ' · tạm dừng'}</b><small>${r.kind === 'sub'
      ? `${FREQ[r.freq]}${r.renew ? ' · gia hạn tiếp ' + dmy(r.renew) : ''}${r.endDay ? ' · hết ' + dmy(r.endDay) : ''} · ${r.mode === 'auto' ? 'tự ghi' : 'nhắc xác nhận'}`
      : `${FREQ[r.freq]} từ ${dmy(r.startDay)}${r.endDay ? ' đến ' + dmy(r.endDay) : ''} · ${esc((accOf(r.accountId) || {}).name || '')} · ${r.mode === 'auto' ? 'tự ghi' : 'nhắc xác nhận'}`}${r.place ? ' · ' + esc(r.place) : ''}${r.big ? ' · khoản lớn' : ''}</small></span><span class="fx-ramt">${vnd(r.amount)}</span>
      <span class="acts"><button type="button" class="fx-btn sm" data-edit-rec="${r.id}">Sửa</button><button type="button" class="fx-btn sm danger" data-del-rec="${r.id}">Xóa</button></span></div>`;
  const recSettings = d => {
    const rs = d.recurring || [], subs = rs.filter(r => r.kind === 'sub'), bills = rs.filter(r => r.kind !== 'sub'), sb = subBank(), sc = subCatOf();
    const monthly = subs.filter(r => r.active).reduce((s, r) => s + (r.freq === 'year' ? r.amount / 12 : r.amount), 0);
    return `<section class="fx-panel wide"><h3>Subscription <span class="mut" style="font-size:12.5px;font-weight:500">${subs.length ? `${subs.length} dịch vụ · ~${vnd(Math.round(monthly))} / tháng` : 'gói dịch vụ tự gia hạn'}</span></h3>
    <p class="mut" style="font-size:12.5px;margin-bottom:6px">Canva, iCloud, Netflix, ChatGPT… gia hạn hằng tháng hoặc hằng năm, ghi vào mục chi "${esc(sc ? sc.name : 'Subscription')}" và trừ ở <b>${sb ? esc(sb.name) : 'một tài khoản ngân hàng bạn chọn'}</b>${sb ? ' (đổi ở Cài đặt → Mục chi → Sửa)' : ''}.</p>
    <div class="fx-list">${subs.map(recRow).join('') || '<div class="mut">Chưa có subscription nào</div>'}</div>
    <button type="button" class="fx-btn" style="margin-top:12px" data-act="add-sub"><i class="fa-solid fa-plus"></i> Thêm subscription</button></section>
    <section class="fx-panel wide"><h3>Chi tiêu định kỳ <span class="mut" style="font-size:12.5px;font-weight:500">tùy chọn · do bạn tự thêm</span></h3>
    <p class="mut" style="font-size:12.5px;margin-bottom:6px">Điện, nước, internet, thuê nhà, học phí… khoản nào bạn có thì thêm. Đến hạn, phần mềm nhắc bạn xác nhận (sửa được số tiền) hoặc tự ghi giao dịch — tùy bạn chọn cho từng khoản.</p>
    <div class="fx-list">${bills.map(recRow).join('') || '<div class="mut">Chưa có khoản định kỳ nào</div>'}</div>
    <button type="button" class="fx-btn" style="margin-top:12px" data-act="add-rec"><i class="fa-solid fa-plus"></i> Thêm khoản định kỳ</button></section>`;
  };
  function recDialog(r, kind0) {
    const sub = r ? r.kind === 'sub' : kind0 === 'sub', sb = sub ? subBank() : null, banks = D.accounts.filter(a => a.kind !== 'cash');
    if (sub && !sb && !banks.length) { ask('Subscription trừ tiền ở một tài khoản ngân hàng: hãy thêm tài khoản ngân hàng trước.', { alert: true }); return; }
    const acc0 = r ? r.accountId : sub ? (sb || banks[0]).id : D.accounts[0].id, seg = (name, opts, cur) => `<div class="fx-seg fx-seg-w" data-seg="${name}">${opts.map(([v, l]) => `<button type="button" data-v="${v}"${v === cur ? ' class="on"' : ''}>${l}</button>`).join('')}</div>`;
    if (sub) return subDialog(r, sb, banks, acc0, seg);
    const HINT = { confirm: 'Đến hạn, khoản này hiện ở Tổng quan để bạn xác nhận (sửa số tiền nếu kỳ này khác, ví dụ tiền điện).', auto: 'Đến hạn, phần mềm tự ghi một khoản chi đúng số tiền này. Hợp với khoản cố định như thuê nhà, gói cước.' };
    const b = openDlg(r ? 'Sửa khoản định kỳ' : 'Thêm khoản định kỳ', `<label class="fx-lbl">Tên khoản chi</label><input class="fx-in" name="name" maxlength="60" value="${esc(r ? r.name : '')}" placeholder="Ví dụ: Tiền điện, Internet, Học phí">
      ${r ? '' : `<div class="fx-chips" style="margin-top:8px" data-sugg>${['Tiền điện', 'Tiền nước', 'Internet', 'Thuê nhà', 'Học phí', 'Bảo hiểm'].map(n => `<button type="button" data-n="${n}">${n}</button>`).join('')}</div>`}
      <label class="fx-lbl">Số tiền (ước tính nếu mỗi kỳ một khác)</label><div class="fx-amt"><input name="amount" inputmode="numeric" autocomplete="off" placeholder="0" value="${r ? num(r.amount) : ''}"><span>₫</span></div>
      <label class="fx-lbl">Chi từ tài khoản</label>${accPick('account_id', acc0)}
      <label class="fx-lbl">Mục chi (tùy chọn)</label><div class="fx-chips" data-pick="category_id">${catChips(acc0, r ? r.categoryId : 0, true)}</div>
      <label class="fx-lbl">Lặp lại</label>${seg('freq', [['week', 'Hằng tuần'], ['month', 'Hằng tháng'], ['year', 'Hằng năm']], r ? r.freq : 'month')}
      <div class="fx-dt"><div><label class="fx-lbl">Ngày bắt đầu</label><input class="fx-in" type="date" name="start_day" value="${r ? r.startDay : today()}" required></div><div><label class="fx-lbl">Kết thúc (tùy chọn)</label><input class="fx-in" type="date" name="end_day" value="${r ? r.endDay : ''}"></div></div>
      ${recPlace(r)}<label class="fx-lbl">Khi đến hạn</label>${seg('mode', [['confirm', 'Nhắc tôi xác nhận'], ['auto', 'Tự ghi giao dịch']], r ? r.mode : 'confirm')}<p class="fx-hint" data-hint>${HINT[r ? r.mode : 'confirm']}</p>
      ${r ? `<label class="fx-lbl">Trạng thái</label>${seg('active', [['1', 'Đang bật'], ['0', 'Tạm dừng']], r.active ? '1' : '0')}` : ''}
      <div class="fx-err" data-err></div><div class="fx-form-acts"><button type="button" class="fx-btn pri big" data-save>${r ? 'Lưu' : 'Thêm khoản định kỳ'}</button></div>`);
    moneyIn(b.querySelector('[name="amount"]'));
    b.addEventListener('click', ev => {
      const sg = ev.target.closest('[data-seg] button'); if (sg) { const g = sg.closest('[data-seg]'); g.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === sg)); if (g.dataset.seg === 'mode') b.querySelector('[data-hint]').textContent = HINT[sg.dataset.v]; return; }
      const sug = ev.target.closest('[data-sugg] button'); if (sug) { const n = b.querySelector('[name="name"]'); n.value = sug.dataset.n; n.focus(); return; }
      const pk = ev.target.closest('[data-pick] button'); if (pk && !pk.disabled) {
        const g = pk.closest('[data-pick]'), was = pk.classList.contains('on'), isCat = g.dataset.pick === 'category_id';
        g.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === pk && !(was && isCat)));
        if (!isCat) { const c = b.querySelector('[data-pick="category_id"]'); c.innerHTML = catChips(+pk.dataset.v, 0, true); }
      }
    });
    const val = n => (b.querySelector(`[data-seg="${n}"] .on`) || {}).dataset?.v;
    b.querySelector('[data-save]').onclick = async () => {
      const body = { name: b.querySelector('[name="name"]').value, amount: digits(b.querySelector('[name="amount"]').value), account_id: picked(b, 'account_id'), category_id: picked(b, 'category_id'),
        freq: val('freq'), mode: val('mode'), start_day: b.querySelector('[name="start_day"]').value, end_day: b.querySelector('[name="end_day"]').value, place: b.querySelector('[name="place"]').value, big: b.querySelector('[name="big"]').checked };
      if (r) body.active = val('active') === '1';
      try { await req(r ? 'PATCH' : 'POST', '/api/fin/recurring' + (r ? '/' + r.id : ''), body); toast(r ? 'Đã lưu khoản định kỳ' : 'Đã thêm khoản định kỳ'); dlg.close(); await reload(); }
      catch (e) { b.querySelector('[data-err]').textContent = e.message; }
    };
  }
  /** Thêm / sửa subscription: không chọn tài khoản (trừ ở ngân hàng của mục Subscription); chưa có mục → chọn ngân hàng một lần */
  function subDialog(r, sb, banks, acc0, seg) {
    const HINT = { confirm: 'Đến hạn gia hạn, khoản này hiện ở Tổng quan để bạn xác nhận — sửa được số tiền nếu kỳ này khác (gói trả bằng USD, đổi giá…).', auto: 'Đến hạn gia hạn, phần mềm tự ghi một khoản chi đúng số tiền này. Hợp với gói giá cố định bằng VND.' };
    const SUGG = ['Canva Pro', 'iCloud+', 'Google One', 'ChatGPT Plus', 'Claude Pro', 'Netflix', 'YouTube Premium', 'Spotify'];
    const b = openDlg(r ? 'Sửa subscription' : 'Thêm subscription', `<label class="fx-lbl">Tên dịch vụ</label><input class="fx-in" name="name" maxlength="60" value="${esc(r ? r.name : '')}" placeholder="Ví dụ: Canva Pro">
      ${r ? '' : `<div class="fx-chips" style="margin-top:8px" data-sugg>${SUGG.map(n => `<button type="button" data-n="${n}">${n}</button>`).join('')}</div>`}
      <label class="fx-lbl">Số tiền mỗi kỳ</label><div class="fx-amt"><input name="amount" inputmode="numeric" autocomplete="off" placeholder="0" value="${r ? num(r.amount) : ''}"><span>₫</span></div>
      <label class="fx-lbl">Gia hạn</label>${seg('freq', [['month', 'Hằng tháng'], ['year', 'Hằng năm']], r ? r.freq : 'month')}
      <div class="fx-dt"><div><label class="fx-lbl">Ngày bắt đầu</label><input class="fx-in" type="date" name="start_day" value="${r ? r.startDay : today()}" required></div><div><label class="fx-lbl">Hủy từ (tùy chọn)</label><input class="fx-in" type="date" name="end_day" value="${r ? r.endDay : ''}"></div></div>
      <p class="fx-hint">Chọn ngày bắt đầu, lần gia hạn gần nhất hoặc lần gia hạn tới đều được: các kỳ tính theo ngày này. Tháng ngắn hơn thì gia hạn vào ngày cuối tháng (bắt đầu 31/10 → 30/11 → 31/12).</p>
      ${sb ? `<label class="fx-lbl">Trừ tiền ở</label><div class="fx-subbank">${bank(sb, true)}<span><b>${esc(sb.name)}</b><small>Tự động: tài khoản của mục chi “${esc(subCatOf().name)}”. Muốn đổi, vào Cài đặt → Mục chi → Sửa.</small></span></div>`
        : `<label class="fx-lbl">Trừ tiền ở tài khoản ngân hàng</label><div class="fx-pick" data-pick="account_id">${banks.map(a => `<button type="button" data-v="${a.id}"${a.id === acc0 ? ' class="on"' : ''}>${bank(a, true)}<span><b>${esc(a.name)}</b><small>${last4(a)}</small></span></button>`).join('')}</div>
          <p class="fx-hint">Chỉ một ngân hàng có mục chi "Subscription": mọi subscription đều trừ ở đó.</p>`}
      ${recPlace(r)}<label class="fx-lbl">Khi đến hạn</label>${seg('mode', [['confirm', 'Nhắc tôi xác nhận'], ['auto', 'Tự ghi giao dịch']], r ? r.mode : 'confirm')}<p class="fx-hint" data-hint>${HINT[r ? r.mode : 'confirm']}</p>
      ${r ? `<label class="fx-lbl">Trạng thái</label>${seg('active', [['1', 'Đang dùng'], ['0', 'Tạm dừng']], r.active ? '1' : '0')}` : ''}
      <div class="fx-err" data-err></div><div class="fx-form-acts"><button type="button" class="fx-btn pri big" data-save>${r ? 'Lưu' : 'Thêm subscription'}</button></div>`);
    moneyIn(b.querySelector('[name="amount"]'));
    b.addEventListener('click', ev => {
      const sg = ev.target.closest('[data-seg] button'); if (sg) { const g = sg.closest('[data-seg]'); g.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === sg)); if (g.dataset.seg === 'mode') b.querySelector('[data-hint]').textContent = HINT[sg.dataset.v]; return; }
      const sug = ev.target.closest('[data-sugg] button'); if (sug) { const n = b.querySelector('[name="name"]'); n.value = sug.dataset.n; b.querySelector('[name="amount"]').focus(); return; }
      const pk = ev.target.closest('[data-pick] button'); if (pk && !pk.disabled) pk.closest('[data-pick]').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === pk));
    });
    const val = n => (b.querySelector(`[data-seg="${n}"] .on`) || {}).dataset?.v;
    b.querySelector('[data-save]').onclick = async () => {
      const body = { kind: 'sub', name: b.querySelector('[name="name"]').value, amount: digits(b.querySelector('[name="amount"]').value), freq: val('freq'), mode: val('mode'),
        start_day: b.querySelector('[name="start_day"]').value, end_day: b.querySelector('[name="end_day"]').value, place: b.querySelector('[name="place"]').value, big: b.querySelector('[name="big"]').checked };
      if (!sb) body.account_id = picked(b, 'account_id');
      if (r) body.active = val('active') === '1';
      try { await req(r ? 'PATCH' : 'POST', '/api/fin/recurring' + (r ? '/' + r.id : ''), body); toast(r ? 'Đã lưu subscription' : 'Đã thêm subscription'); dlg.close(); await reload(); }
      catch (e) { b.querySelector('[data-err]').textContent = e.message; }
    };
  }
  /** Xác nhận kỳ đến hạn: sửa được số tiền của kỳ này rồi ghi thành khoản chi */
  function recConfirmDialog(r) {
    const b = openDlg('Xác nhận khoản chi', `<p><b>${esc(r.name)}</b> · đến hạn ${dmy(r.pending.day)} · ${esc((accOf(r.accountId) || {}).name || '')}</p>
      <label class="fx-lbl">Số tiền kỳ này</label><div class="fx-amt"><input name="amount" inputmode="numeric" value="${num(r.amount)}"><span>₫</span></div>
      <p class="fx-hint">Khoản chi được ghi vào ngày đến hạn. Số tiền gốc của khoản định kỳ giữ nguyên.</p>
      <div class="fx-err" data-err></div><div class="fx-form-acts"><button type="button" class="fx-btn pri big" data-save>Ghi khoản chi</button></div>`);
    const i = b.querySelector('[name="amount"]'); moneyIn(i); setTimeout(() => i.select());
    b.querySelector('[data-save]').onclick = async () => {
      try { const x = await req('POST', `/api/fin/recurring/${r.id}/confirm`, { amount: digits(i.value) }); toast('Đã ghi khoản chi' + budNote(x), x.budget ? 5200 : 0); dlg.close(); await reload(); }
      catch (e) { b.querySelector('[data-err]').textContent = e.message; }
    };
  }
  // ===== Tiết kiệm trong cùng tài khoản + mục tiêu (Lần 223) =====
  const monthsTo = (a, b) => { const [y1, m1, d1] = a.split('-').map(Number), [y2, m2, d2] = b.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1) + (d2 - d1) / 30; };
  const goalCard = g => {
    const pc = Math.min(100, Math.round(g.saved / g.target * 100)), done = g.saved >= g.target, meta = [];
    if (done) meta.push('Đã đạt mục tiêu');
    else {
      if (g.deadline) { if (g.deadline < today()) meta.push(`Đã quá hạn ${dmy(g.deadline)}`); else meta.push(`Hạn ${dmy(g.deadline)} · cần gửi khoảng ${vnd(Math.ceil((g.target - g.saved) / Math.max(1, monthsTo(today(), g.deadline)) / 1000) * 1000)}/tháng`); }
      if (g.saved > 0 && g.firstDay) { const need = (g.target - g.saved) / (g.saved / Math.max(1, monthsTo(g.firstDay, today()))); if (need < 600) { const e = addD(today(), Math.round(need * 30)); meta.push(`Theo nhịp hiện tại: dự kiến đạt tháng ${+e.slice(5, 7)}/${e.slice(0, 4)}`); } }
    }
    return `<div class="fx-card fx-goal"><div class="gh"><b>${esc(g.name)}</b><button type="button" class="fx-link" data-edit-goal="${g.id}">Sửa</button></div>
      <div class="gv"><span>${vnd(g.saved)}</span> / ${vnd(g.target)} · ${pc}%</div><div class="fx-bar" style="--c:${done ? '#0D9488' : '#6366F1'}"><i style="width:${Math.max(0, pc)}%"></i></div>
      <small class="mut">${meta.join('<br>') || 'Chưa có khoản nào gửi vào'}</small>${done ? '' : `<button type="button" class="fx-btn sm" data-goal-save="${g.id}"><i class="fa-solid fa-piggy-bank"></i> Gửi vào</button>`}</div>`;
  };
  const goalSection = d => `<div class="fx-h"><span>Mục tiêu tiết kiệm</span><button type="button" class="fx-link" data-act="add-goal">+ Thêm mục tiêu</button></div>
    ${(d.goals || []).length ? `<div class="fx-goals">${d.goals.map(goalCard).join('')}</div>` : '<p class="mut" style="font-size:12.5px;margin:0 0 6px">Tùy chọn: đặt mục tiêu (mua laptop, du lịch…) rồi gửi tiền vào để theo dõi tiến độ. Không có mục tiêu vẫn tiết kiệm được — bấm “Tiết kiệm” ở thẻ số dư.</p>'}`;
  const goalPanel = d => (d.goals || []).length ? `<section class="fx-panel fx-goalp"><h3>Mục tiêu tiết kiệm <a class="fx-link" href="#savings">Xem chi tiết</a></h3>${d.goals.slice(0, 4).map(g => { const pc = Math.min(100, Math.round(g.saved / g.target * 100));
    return `<div class="fx-catrow"><div><b>${esc(g.name)}</b><span>${vnd(g.saved)} / ${vnd(g.target)} · ${pc}%</span></div><div class="fx-bar" style="--c:${g.saved >= g.target ? '#0D9488' : '#6366F1'}"><i style="width:${Math.max(0, pc)}%"></i></div></div>`; }).join('')}</section>` : '';
  function savingsDialog(a, mode, goalId) {
    mode = mode || 'in'; const goals = D.goals || [], moves = (D.saveMoves || []).filter(x => x.accountId === a.id).slice(0, 5);
    const HINT = { in: `Tối đa ${vnd(Math.max(0, a.spendable))} (phần chi tiêu hiện có). Tiền vẫn nằm trong tài khoản, chỉ được tính riêng là tiết kiệm — số dư không đổi.`, out: `Tối đa ${vnd(a.saved)} (phần tiết kiệm hiện có). Rút về chỉ chuyển lại sang phần chi tiêu, số dư không đổi.` };
    const b = openDlg('Tiết kiệm · ' + a.name, `<div class="fx-sv-box"><div><small>Chi tiêu</small><b>${vnd(a.spendable)}</b></div><div><small>Tiết kiệm</small><b>${vnd(a.saved)}</b></div></div>
      <div class="fx-seg fx-seg-w" data-seg style="margin-top:14px"><button type="button" data-v="in"${mode === 'in' ? ' class="on"' : ''}>Gửi vào tiết kiệm</button><button type="button" data-v="out"${mode === 'out' ? ' class="on"' : ''}>Rút về chi tiêu</button></div>
      <label class="fx-lbl">Số tiền</label><div class="fx-amt"><input name="amount" inputmode="numeric" autocomplete="off" placeholder="0"><span>₫</span></div><p class="fx-hint" data-hint>${HINT[mode]}</p>
      ${goals.length ? `<label class="fx-lbl">Mục tiêu (tùy chọn)</label><div class="fx-chips" data-pick="goal_id">${goals.map(g => `<button type="button" data-v="${g.id}"${g.id === goalId ? ' class="on"' : ''}><i class="fa-solid fa-bullseye"></i>${esc(g.name)}</button>`).join('')}</div>` : ''}
      <label class="fx-lbl">Ghi chú (tùy chọn)</label><input class="fx-in" name="note" maxlength="200" placeholder="Ví dụ: Để dành tháng 11">
      <div class="fx-err" data-err></div><div class="fx-form-acts"><button type="button" class="fx-btn pri big" data-save>${mode === 'in' ? 'Gửi vào tiết kiệm' : 'Rút về chi tiêu'}</button></div>
      ${moves.length ? `<div class="fx-lbl" style="margin-top:20px">Gần đây</div><div class="fx-list">${moves.map(x => `<div><span class="fx-cic" style="--c:${x.amount > 0 ? '#6366F1' : '#64748B'}"><i class="fa-solid fa-piggy-bank"></i></span><span class="t"><b>${x.amount > 0 ? 'Gửi vào' : 'Rút về'} ${vnd(Math.abs(x.amount))}</b><small>${x.txId ? (x.bigKind ? 'Chi đột xuất' : 'Khoản lớn') + ' · ' : ''}${dmy(x.day)}${x.goalId && goals.find(g => g.id === x.goalId) ? ' · ' + esc(goals.find(g => g.id === x.goalId).name) : ''}${x.note ? ' · ' + esc(x.note) : ''}</small></span>${x.txId ? '' : `<span class="acts"><button type="button" class="fx-btn sm" data-undo="${x.id}">Hoàn tác</button></span>`}</div>`).join('')}</div>` : ''}`);
    const amt = b.querySelector('[name="amount"]'); moneyIn(amt); setTimeout(() => amt.focus());
    let cur = mode; const val = () => cur;
    b.addEventListener('click', async ev => {
      const sg = ev.target.closest('[data-seg] button'); if (sg) { cur = sg.dataset.v; b.querySelectorAll('[data-seg] button').forEach(x => x.classList.toggle('on', x === sg)); b.querySelector('[data-hint]').textContent = HINT[cur]; b.querySelector('[data-save]').textContent = cur === 'in' ? 'Gửi vào tiết kiệm' : 'Rút về chi tiêu'; return; }
      const pk = ev.target.closest('[data-pick] button'); if (pk) { const was = pk.classList.contains('on'); pk.closest('[data-pick]').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === pk && !was)); return; }
      const un = ev.target.closest('[data-undo]'); if (un) {
        if (!await ask('Hoàn tác lần này? Số tiền tiết kiệm của tài khoản được tính lại.', { ok: 'Hoàn tác' })) return;
        try { await req('DELETE', '/api/fin/save/' + un.dataset.undo); toast('Đã hoàn tác'); dlg.close(); await reload(); } catch (e) { b.querySelector('[data-err]').textContent = e.message; }
      }
    });
    b.querySelector('[data-save]').onclick = async () => {
      try { await req('POST', '/api/fin/save', { account_id: a.id, mode: val(), amount: digits(amt.value), goal_id: picked(b, 'goal_id'), note: b.querySelector('[name="note"]').value }); toast(val() === 'in' ? 'Đã gửi vào tiết kiệm' : 'Đã rút về chi tiêu'); dlg.close(); await reload(); }
      catch (e) { b.querySelector('[data-err]').textContent = e.message; }
    };
  }
  function goalDialog(g) {
    const b = openDlg(g ? 'Sửa mục tiêu' : 'Thêm mục tiêu tiết kiệm', `<label class="fx-lbl">Tên mục tiêu</label><input class="fx-in" name="name" maxlength="60" value="${esc(g ? g.name : '')}" placeholder="Ví dụ: Mua laptop, Du lịch Đà Lạt">
      <label class="fx-lbl">Số tiền cần đạt</label><div class="fx-amt"><input name="target" inputmode="numeric" autocomplete="off" placeholder="0" value="${g ? num(g.target) : ''}"><span>₫</span></div>
      <label class="fx-lbl">Hạn (tùy chọn)</label><input class="fx-in" type="date" name="deadline" value="${g ? g.deadline : ''}">
      ${g ? '<p class="fx-hint">Xóa mục tiêu thì tiền đã gửi vẫn nằm ở phần tiết kiệm của tài khoản, chỉ không gắn mục tiêu nào.</p>' : ''}
      <div class="fx-err" data-err></div><div class="fx-form-acts">${g ? '<button type="button" class="fx-btn danger big" style="flex:0 0 120px" data-del>Xóa</button>' : ''}<button type="button" class="fx-btn pri big" data-save>${g ? 'Lưu' : 'Thêm mục tiêu'}</button></div>`);
    const t = b.querySelector('[name="target"]'); moneyIn(t); setTimeout(() => b.querySelector('[name="name"]').focus());
    b.querySelector('[data-save]').onclick = async () => {
      try { await req(g ? 'PATCH' : 'POST', '/api/fin/goals' + (g ? '/' + g.id : ''), { name: b.querySelector('[name="name"]').value, target: digits(t.value), deadline: b.querySelector('[name="deadline"]').value }); toast(g ? 'Đã lưu mục tiêu' : 'Đã thêm mục tiêu'); dlg.close(); await reload(); }
      catch (e) { b.querySelector('[data-err]').textContent = e.message; }
    };
    const del = b.querySelector('[data-del]'); if (del) del.onclick = async () => {
      if (!await ask(`Xóa mục tiêu "${g.name}"?\nTiền đã gửi vẫn nằm ở phần tiết kiệm.`, { ok: 'Xóa', danger: true })) return;
      try { await req('DELETE', '/api/fin/goals/' + g.id); toast('Đã xóa mục tiêu'); dlg.close(); await reload(); } catch (e) { b.querySelector('[data-err]').textContent = e.message; }
    };
  }
  // ===== Khoản vay cả hai chiều (Lần 224) =====
  const LDIR = { owe: 'Tôi nợ', owed: 'Nợ tôi' };
  const loanTotals = d => { const o = (d.loans || []).filter(l => l.remaining > 0); return { owe: o.filter(l => l.dir === 'owe').reduce((t, l) => t + l.remaining, 0), owed: o.filter(l => l.dir === 'owed').reduce((t, l) => t + l.remaining, 0), open: o }; };
  const loanCard = l => {
    const pc = Math.round(l.paid / l.principal * 100), done = l.remaining <= 0, over = !done && l.due && l.due < today();
    return `<div class="fx-card fx-goal fx-loan${done ? ' done' : ''}"><div class="gh"><b>${esc(l.person)}</b><span class="fx-tag ${l.dir}">${LDIR[l.dir]}</span></div>
      <div class="gv"><span>${done ? 'Đã tất toán' : vnd(l.remaining) + ' còn lại'}</span> / ${vnd(l.principal)} · ${pc}%</div><div class="fx-bar" style="--c:${l.dir === 'owe' ? '#DC2626' : '#0D9488'}"><i style="width:${pc}%"></i></div>
      <small class="mut${over ? ' neg' : ''}">${[`Vay ngày ${dmy(l.day)}`, l.due ? (over ? 'Quá hạn ' : 'Hẹn ') + dmy(l.due) : '', l.note ? esc(l.note) : ''].filter(Boolean).join(' · ')}</small>
      <div class="acts">${done ? '' : `<button type="button" class="fx-btn sm" data-loan-pay="${l.id}">${l.dir === 'owe' ? 'Trả nợ' : 'Thu nợ'}</button>`}<button type="button" class="fx-btn sm" data-edit-loan="${l.id}">Sửa</button><button type="button" class="fx-btn sm danger" data-del-loan="${l.id}">Xóa</button></div></div>`;
  };
  const loanSection = d => { const t = loanTotals(d), all = d.loans || [];
    return `<div class="fx-h"><span>Khoản vay${t.open.length ? ` <small class="mut" style="font-weight:500;font-size:12.5px">· Tôi nợ ${vnd(t.owe)} · Nợ tôi ${vnd(t.owed)}</small>` : ''}</span><button type="button" class="fx-link" data-act="add-loan">+ Thêm khoản vay</button></div>
      ${all.length ? `<div class="fx-goals">${all.slice().sort((x, y) => (x.remaining <= 0) - (y.remaining <= 0)).map(loanCard).join('')}</div>` : '<p class="mut" style="font-size:12.5px;margin:0 0 6px">Tùy chọn: ghi lại tiền bạn đi vay hoặc cho người khác vay, theo dõi đã trả bao nhiêu và hạn hẹn. Tiền vay / trả nợ không tính là thu hay chi tiêu.</p>'}`; };
  const loanPanel = d => { const t = loanTotals(d); if (!t.open.length) return '';
    const soon = t.open.filter(l => l.due).sort((x, y) => x.due.localeCompare(y.due)).slice(0, 3);
    return `<section class="fx-panel fx-loanp"><h3>Khoản vay <a class="fx-link" href="#loans">Xem chi tiết</a></h3><div class="fx-list">
      <div><span class="t"><b>Tôi nợ</b></span><span class="fx-ramt neg">${vnd(t.owe)}</span></div><div><span class="t"><b>Nợ tôi</b></span><span class="fx-ramt pos">${vnd(t.owed)}</span></div>
      ${soon.map(l => `<div><span class="t"><b>${esc(l.person)}</b><small>${LDIR[l.dir]} · hẹn ${dmy(l.due)}${l.due < today() ? ' · quá hạn' : ''}</small></span><span class="fx-ramt">${vnd(l.remaining)}</span></div>`).join('')}</div></section>`; };
  /** Dòng "Ghi vào tài khoản?" + chọn tài khoản (dùng chung cho vay mới và trả / thu nợ) */
  const recBox = hint => `<label class="fx-lbl">Ghi vào tài khoản?</label><div class="fx-seg fx-seg-w" data-seg="rec"><button type="button" data-v="1" class="on">Có, ghi vào tài khoản</button><button type="button" data-v="0">Chỉ theo dõi</button></div>
    <div data-recbox>${accPick('account_id', (accOf(S.accId) || D.accounts[0]).id)}<p class="fx-hint" data-hint>${hint}</p></div>`;
  const bindRec = (b, hints) => b.addEventListener('click', ev => {
    const sg = ev.target.closest('[data-seg] button'); if (sg) { const g = sg.closest('[data-seg]'); g.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === sg)); if (g.dataset.seg === 'rec') b.querySelector('[data-recbox]').hidden = sg.dataset.v === '0'; if (g.dataset.seg === 'dir' && hints) { b.querySelector('[data-hint]').textContent = hints[sg.dataset.v]; b.querySelector('[data-plbl]').textContent = sg.dataset.v === 'owe' ? 'Người cho bạn vay' : 'Người vay của bạn'; } return; }
    const pk = ev.target.closest('[data-pick] button'); if (pk) pk.closest('[data-pick]').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === pk));
  });
  const recAcc = b => (b.querySelector('[data-seg="rec"] .on') || {}).dataset?.v === '1' ? picked(b, 'account_id') : null;
  function loanDialog() {
    const HINT = { owe: 'Tiền vay được cộng vào số dư tài khoản; không tính là thu nhập.', owed: 'Tiền cho vay được trừ khỏi số dư tài khoản; không tính là chi tiêu.' };
    const b = openDlg('Thêm khoản vay', `<label class="fx-lbl">Loại</label><div class="fx-seg fx-seg-w" data-seg="dir"><button type="button" data-v="owe" class="on">Tôi đi vay (tôi nợ)</button><button type="button" data-v="owed">Tôi cho vay (nợ tôi)</button></div>
      <label class="fx-lbl" data-plbl>Người cho bạn vay</label><input class="fx-in" name="person" maxlength="60" placeholder="Ví dụ: Anh Nam, Ngân hàng X">
      <label class="fx-lbl">Số tiền</label><div class="fx-amt"><input name="amount" inputmode="numeric" autocomplete="off" placeholder="0"><span>₫</span></div>
      <div class="fx-dt"><div><label class="fx-lbl">Ngày vay</label><input class="fx-in" type="date" name="day" value="${today()}" required></div><div><label class="fx-lbl">Hẹn trả (tùy chọn)</label><input class="fx-in" type="date" name="due"></div></div>
      <label class="fx-lbl">Ghi chú (tùy chọn)</label><input class="fx-in" name="note" maxlength="200" placeholder="Ví dụ: Vay mua xe, lãi 0%">
      ${recBox(HINT.owe)}<div class="fx-err" data-err></div><div class="fx-form-acts"><button type="button" class="fx-btn pri big" data-save>Thêm khoản vay</button></div>`);
    moneyIn(b.querySelector('[name="amount"]')); bindRec(b, HINT); setTimeout(() => b.querySelector('[name="person"]').focus());
    b.querySelector('[data-save]').onclick = async () => {
      try { await req('POST', '/api/fin/loans', { dir: (b.querySelector('[data-seg="dir"] .on') || {}).dataset?.v, person: b.querySelector('[name="person"]').value, amount: digits(b.querySelector('[name="amount"]').value), day: b.querySelector('[name="day"]').value, due: b.querySelector('[name="due"]').value, note: b.querySelector('[name="note"]').value, account_id: recAcc(b) }); toast('Đã thêm khoản vay'); dlg.close(); await reload(); }
      catch (e) { b.querySelector('[data-err]').textContent = e.message; }
    };
  }
  function loanEditDialog(l) {
    const b = openDlg('Sửa khoản vay', `<p class="mut">Số gốc ${vnd(l.principal)} không sửa được — muốn đổi thì xóa rồi thêm lại.</p>
      <label class="fx-lbl">${l.dir === 'owe' ? 'Người cho bạn vay' : 'Người vay của bạn'}</label><input class="fx-in" name="person" maxlength="60" value="${esc(l.person)}">
      <label class="fx-lbl">Hẹn trả (tùy chọn)</label><input class="fx-in" type="date" name="due" value="${l.due}">
      <label class="fx-lbl">Ghi chú (tùy chọn)</label><input class="fx-in" name="note" maxlength="200" value="${esc(l.note)}">
      <div class="fx-err" data-err></div><div class="fx-form-acts"><button type="button" class="fx-btn pri big" data-save>Lưu</button></div>`);
    b.querySelector('[data-save]').onclick = async () => {
      try { await req('PATCH', '/api/fin/loans/' + l.id, { person: b.querySelector('[name="person"]').value, due: b.querySelector('[name="due"]').value, note: b.querySelector('[name="note"]').value }); toast('Đã lưu'); dlg.close(); await reload(); }
      catch (e) { b.querySelector('[data-err]').textContent = e.message; }
    };
  }
  function loanPayDialog(l) {
    const owe = l.dir === 'owe', pays = (D.loanPays || []).filter(x => x.loanId === l.id).slice(0, 5);
    const b = openDlg((owe ? 'Trả nợ · ' : 'Thu nợ · ') + l.person, `<div class="fx-sv-box"><div><small>Còn lại</small><b>${vnd(l.remaining)}</b></div><div><small>Đã ${owe ? 'trả' : 'thu'}</small><b>${vnd(l.paid)}</b></div></div>
      <label class="fx-lbl">Số tiền ${owe ? 'trả lần này' : 'thu lần này'}</label><div class="fx-amt"><input name="amount" inputmode="numeric" autocomplete="off" value="${num(l.remaining)}"><span>₫</span></div>
      <label class="fx-lbl">Ngày</label><input class="fx-in" type="date" name="day" value="${today()}" required>
      ${recBox(owe ? 'Tiền trả được trừ khỏi số dư tài khoản; không tính là chi tiêu.' : 'Tiền thu được cộng vào số dư tài khoản; không tính là thu nhập.')}
      <div class="fx-err" data-err></div><div class="fx-form-acts"><button type="button" class="fx-btn pri big" data-save>${owe ? 'Ghi trả nợ' : 'Ghi thu nợ'}</button></div>
      ${pays.length ? `<div class="fx-lbl" style="margin-top:20px">Gần đây</div><div class="fx-list">${pays.map(x => `<div><span class="t"><b>${vnd(x.amount)}</b><small>${dmy(x.day)}</small></span><span class="acts"><button type="button" class="fx-btn sm" data-undo-pay="${x.id}">Hoàn tác</button></span></div>`).join('')}</div>` : ''}`);
    const amt = b.querySelector('[name="amount"]'); moneyIn(amt); setTimeout(() => amt.select());
    bindRec(b);
    b.addEventListener('click', async ev => { const un = ev.target.closest('[data-undo-pay]'); if (!un) return;
      if (!await ask('Hoàn tác lần này? Giao dịch đã ghi vào tài khoản (nếu có) cũng bị xóa.', { ok: 'Hoàn tác' })) return;
      try { await req('DELETE', '/api/fin/loans/pay/' + un.dataset.undoPay); toast('Đã hoàn tác'); dlg.close(); await reload(); } catch (e) { b.querySelector('[data-err]').textContent = e.message; } });
    b.querySelector('[data-save]').onclick = async () => {
      try { await req('POST', `/api/fin/loans/${l.id}/pay`, { amount: digits(amt.value), day: b.querySelector('[name="day"]').value, account_id: recAcc(b) }); toast(owe ? 'Đã ghi trả nợ' : 'Đã ghi thu nợ'); dlg.close(); await reload(); }
      catch (e) { b.querySelector('[data-err]').textContent = e.message; }
    };
  }
  // ===== So sánh tháng / năm (Lần 224) =====
  const cmpPanel = c => {
    const lab = x => c.mode === 'year' ? 'Năm ' + x : mLabel(x);
    const delta = (a, b, upGood) => { if (!a && !b) return '<span class="mut">–</span>'; if (!b) return '<span class="mut">mới</span>'; const pc = Math.round((a - b) / b * 100); if (!pc) return '<span class="mut">0%</span>';
      return `<span class="${(pc > 0) === upGood ? 'pos' : 'neg'}">${pc > 0 ? '+' : ''}${pc}%</span>`; };
    const row = (name, a, b, upGood, bold) => `<div class="fx-cmp-r${bold ? ' b' : ''}"><span>${name}</span><b>${short(a)}</b><em>${short(b)}</em>${delta(a, b, upGood)}</div>`;
    const m = new Map(); c.a.byCat.forEach(x => m.set(x.categoryId, { a: x.total, b: 0 })); c.b.byCat.forEach(x => { const y = m.get(x.categoryId) || { a: 0, b: 0 }; y.b = x.total; m.set(x.categoryId, y); });
    const cats = [...m].sort((x, y) => Math.max(y[1].a, y[1].b) - Math.max(x[1].a, x[1].b)).slice(0, 12);
    return `<section class="fx-panel fx-cmp"><h3>So sánh <span class="fx-seg"><button type="button" data-act="cmp" data-v="month"${c.mode === 'month' ? ' class="on"' : ''}>Tháng</button><button type="button" data-act="cmp" data-v="year"${c.mode === 'year' ? ' class="on"' : ''}>Năm</button></span></h3>
      <div class="fx-cmp-r h"><span></span><b>${esc(lab(c.cur))}</b><em>${esc(lab(c.prev))}</em><span>Chênh</span></div>
      ${row('Thu nhập', c.a.in, c.b.in, true, true)}${row('Chi tiêu', c.a.out, c.b.out, false, true)}${row('Thu – chi', c.a.in - c.a.out, c.b.in - c.b.out, true, true)}
      ${cats.length ? `<div class="fx-cmp-sub">Chi tiêu theo mục</div>${cats.map(([id, v]) => row(esc((catOf(id) || { name: 'Chưa phân loại' }).name), v.a, v.b, false, false)).join('')}` : ''}
      <p class="fx-note-s">Chênh lệch tính so với ${esc(lab(c.prev))}. Với chi tiêu, giảm là tốt (xanh); với thu nhập, tăng là tốt. Tiền vay / trả nợ và tiết kiệm không nằm trong thu – chi.</p></section>`;
  };
  function adjustDialog(a) {
    const b = openDlg('Điều chỉnh số dư · ' + a.name, `<p>Nhập số dư thực tế (ví dụ theo ứng dụng ngân hàng). Phần chênh lệch được ghi thành giao dịch “Điều chỉnh số dư”, không tính vào thu hay chi.</p>
      <label class="fx-lbl" style="margin-top:16px">Số dư hiện tại trong phần mềm</label><div class="fx-in" style="display:flex;align-items:center;font-weight:700">${vnd(a.balance)}</div>
      <label class="fx-lbl">Số dư thực tế</label><div class="fx-amt"><input name="bal" inputmode="numeric" value="${(a.balance < 0 ? '-' : '') + num(a.balance)}"><span>₫</span></div>
      <div class="fx-err" data-err></div><div class="fx-form-acts"><button type="button" class="fx-btn pri big" data-save>Điều chỉnh</button></div>`);
    const i = b.querySelector('[name="bal"]'); moneyIn(i); setTimeout(() => i.select());
    b.querySelector('[data-save]').onclick = async () => {
      const v = (i.value.trim().startsWith('-') ? -1 : 1) * digits(i.value);
      try { const r = await req('POST', `/api/fin/accounts/${a.id}/adjust`, { balance: v }); toast(r.diff ? `Đã điều chỉnh ${r.diff > 0 ? '+' : ''}${vnd(r.diff)}` : 'Số dư đã khớp, không cần điều chỉnh'); dlg.close(); await reload(); }
      catch (e) { b.querySelector('[data-err]').textContent = e.message; }
    };
  }

  // ===== Điều hướng, sự kiện =====
  const view = $('fxView');
  async function reload() { dirty(); D = await sum(); await render(); }
  /** Khung chờ (khối xám lấp lánh) cho từng màn hình, lúc đang tải dữ liệu */
  const skel = v => {
    const row = () => '<div class="fx-sk-row"><span class="fx-sk fx-sk-c"></span><div><span class="fx-sk" style="width:44%"></span><span class="fx-sk s" style="width:70%"></span></div><span class="fx-sk" style="width:64px"></span></div>';
    const card = '<div class="fx-card fx-sk-card"><span class="fx-sk s" style="width:40%"></span><span class="fx-sk big" style="width:62%"></span></div>';
    if (v === 'welcome' || v === 'settings') return `<div class="fx-sk-wrap"><div class="fx-card fx-sk-card">${row()}${row()}${row()}</div></div>`;
    return `<div class="fx-sk-wrap"><div class="fx-sk-stats">${card}${card}${card}</div><div class="fx-card fx-sk-card">${row()}${row()}${row()}${row()}${row()}</div></div>`;
  };
  /** Vạch "đang chọn" của thanh bên (máy tính): một khối nằm sau các mục, di chuyển bằng biến CSS --ind-t / --ind-h (skin.css: #fxNav::before); lần đầu đặt thẳng chỗ, từ lần sau trượt có hiệu ứng */
  function moveNavInd() {
    const nav = document.getElementById('fxNav'), a = nav && nav.querySelector('a.on'); if (!nav || !a || !a.offsetHeight) return;
    nav.style.setProperty('--ind-t', a.offsetTop + 'px'); nav.style.setProperty('--ind-h', a.offsetHeight + 'px'); nav.classList.add('ind');
    if (!nav.classList.contains('ready')) requestAnimationFrame(() => requestAnimationFrame(() => nav.classList.add('ready')));
  }
  window.addEventListener('resize', moveNavInd);
  V.account = async () => '<div class="fx-loading"><i class="fa-solid fa-spinner fa-spin"></i> Đang tải…</div>';   // Lần 342: Cài đặt tài khoản — nội dung do js/settings-embed.js thay vào ngay sau đó
  async function render() {
    let v = location.hash.slice(1) || 'overview'; const acc = window.SettingsEmbed && SettingsEmbed.isRoute(v); if (acc) v = 'account'; else if (!V[v] || v === 'welcome') v = 'overview';
    if (!D.accounts.length && v !== 'account') v = 'welcome';
    if (window.SettingsEmbed) { if (v === 'account' && SettingsEmbed.mounted() && S.view === 'account') return; if (v !== 'account') SettingsEmbed.dispose(); }   // Lần 342: Cài đặt tài khoản là một màn hình của chính khung này; đổi mục bên trong thì trang Cài đặt tự xử lý
    const ttl = v === 'account' && window.SettingsEmbed ? SettingsEmbed.title() : TITLES[v];
    S.view = v; document.title = ttl + ' · Quản lý chi tiêu';
    $('fxTitle').textContent = ttl;
    document.querySelectorAll('#fxNav a, #fxBnav a').forEach(a => a.classList.toggle('on', a.dataset.v === v));
    $('fxMore').classList.toggle('on', ['budget', 'savings', 'loans', 'recurring', 'stats'].includes(v));   // điện thoại: nút "Thêm" sáng khi đang ở một trong 5 trang nằm trong menu
    moveNavInd(); if (v === 'account') $('fxNav').classList.remove('ind');   // Lần 342: Cài đặt tài khoản không thuộc mục nào của thanh bên
    // Lần 190: vạch "đang chọn" ở thanh bên TRƯỢT sang mục mới (như chuyển trang ở QLCV)
    document.body.classList.toggle('fx-welcome-on', v === 'welcome');
    $('fxAdd').hidden = v === 'welcome' || v === 'account'; $('fxFind').closest('label').hidden = v === 'welcome' || v === 'account';
    $('fxSub').textContent = D.accounts.length ? `${D.accounts.length} tài khoản` : ''; // Lần 105: bỏ câu "chỉ mình bạn xem được"
    try {
      if (!S.keepScroll) view.innerHTML = skel(v); // Lần 113: khung chờ trong lúc lấy dữ liệu (nếu có sẵn trong bộ nhớ đệm thì thay ngay, không kịp hiện)
      const y = window.scrollY, y2 = view.scrollTop, anim = !S.keepScroll && !REDUCE; view.innerHTML = await V[v]();   // y2: máy tính từ Lần 171 chỉ vùng nội dung cuộn (không phải cả trang)
      enhanceSelects(view);
      view.classList.remove('fx-enter'); if (anim) { void view.offsetWidth; view.classList.add('fx-enter'); countUp(view); }
      if (v === 'accounts') { const f = view.querySelector('[data-quick-form]'); bindForm(f, null, null); }
      if (v === 'welcome') { moneyIn(view.querySelector('[name="opening"]')); swatches(view); }
      if (v === 'account') await SettingsEmbed.mount(view, () => S.view === 'account');
      window.scrollTo(0, S.keepScroll ? y : 0); view.scrollTop = S.keepScroll ? y2 : 0; S.keepScroll = false;
    } catch (e) { view.innerHTML = `<div class="fx-empty"><i class="fa-solid fa-triangle-exclamation"></i>${esc(e.message)}</div>`; }
  }
  window.addEventListener('hashchange', () => { gearMenu(false); render(); });
  // Điện thoại (Lần 98): bánh răng xổ menu Về QLCV / Cài đặt (đang ở màn chào — chưa có tài khoản — thì chỉ còn Về QLCV)
  const gw = $('fxGearWrap'), gearOpen = () => gw.classList.contains('open');
  const gearMenu = on => { gw.classList.toggle('open', on); $('fxGear').setAttribute('aria-expanded', on); if (on) gw.querySelectorAll('[data-gm]').forEach(x => { x.hidden = S.view === 'welcome'; }); };
  $('fxGear').onclick = () => gearMenu(!gearOpen());
  gw.querySelector('.fx-gscrim').onclick = () => gearMenu(false);
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') gearMenu(false); });
  window.addEventListener('scroll', () => document.body.classList.toggle('fx-scrolled', window.scrollY > 4), { passive: true });
  $('fxAdd').onclick = () => txDialog(null, 'out', S.view === 'accounts' ? S.accId : 0);
  // Điện thoại (Lần 107): bấm nút + giữa thanh dưới → nhảy lên 2 lựa chọn Thêm giao dịch / Thêm hóa đơn (nền mờ nằm dưới thanh dưới để + còn bấm lại được)
  const fabBox = document.createElement('div'); fabBox.className = 'fx-fabm';
  fabBox.innerHTML = '<div class="fx-fabm-scrim"></div><div class="fx-fabm-list"><button type="button" class="fx-fact scan" data-k="scan"><i class="fa-solid fa-camera"></i><span>Chụp hóa đơn</span></button><button type="button" class="fx-fact bill" data-k="bill"><i class="fa-solid fa-receipt"></i><span>Thêm hóa đơn</span></button><button type="button" class="fx-fact tx" data-k="out"><i class="fa-solid fa-pen"></i><span>Thêm giao dịch</span></button></div>';
  document.body.append(fabBox);
  const fabOpen = () => fabBox.classList.contains('open'), fabSet = on => { fabBox.classList.toggle('open', on); $('fxFab').classList.toggle('open', on); $('fxFab').setAttribute('aria-expanded', on); };
  $('fxFab').onclick = () => fabSet(!fabOpen());
  fabBox.querySelector('.fx-fabm-scrim').onclick = () => fabSet(false);
  fabBox.querySelectorAll('[data-k]').forEach(b => { b.onclick = () => { fabSet(false); const scan = b.dataset.k === 'scan'; txDialog(null, scan ? 'bill' : b.dataset.k, S.view === 'accounts' ? S.accId : 0, scan ? { scan: true } : null); }; });
  window.addEventListener('hashchange', () => fabSet(false));
  // Điện thoại (Lần 226): nút "Thêm" ở thanh dưới → nhảy lên 5 lựa chọn Ngân sách / Tiết kiệm / Khoản vay / Định kỳ / Thống kê (cùng kiểu với nút +)
  const moreBox = document.createElement('div'); moreBox.className = 'fx-fabm fx-morem';
  moreBox.innerHTML = '<div class="fx-fabm-scrim"></div><div class="fx-fabm-list" role="menu">' + [['budget', 'gauge-high', 'Ngân sách'], ['savings', 'piggy-bank', 'Tiết kiệm'], ['loans', 'hand-holding-dollar', 'Khoản vay'], ['recurring', 'arrows-rotate', 'Định kỳ'], ['stats', 'chart-column', 'Thống kê']]
    .map(([k, ic, l], i) => `<a class="fx-fact more" href="#${k}" role="menuitem" style="transition-delay:${(4 - i) * .04}s"><i class="fa-solid fa-${ic}"></i><span>${l}</span></a>`).join('') + '</div>';
  document.body.append(moreBox);
  const moreSet = on => { moreBox.classList.toggle('open', on); $('fxMore').classList.toggle('open', on); $('fxMore').setAttribute('aria-expanded', on); if (on) fabSet(false); };
  $('fxMore').onclick = () => moreSet(!moreBox.classList.contains('open'));
  moreBox.querySelector('.fx-fabm-scrim').onclick = () => moreSet(false);
  window.addEventListener('hashchange', () => moreSet(false));
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') moreSet(false); });
  $('fxFab').addEventListener('click', () => moreSet(false));
  $('fxFind').addEventListener('keydown', ev => { if (ev.key === 'Enter') { S.tx.q = ev.target.value.trim(); S.tx.month = S.tx.month || thisMonth(); if (location.hash === '#tx') render(); else location.hash = 'tx'; } });

  view.addEventListener('click', async ev => {
    const t = ev.target, x = (sel) => t.closest(sel);
    const tt = x('[data-txtab]'); if (tt) { S.tx.tab = tt.dataset.txtab; return render(); }
    const mo = x('[data-month]'); if (mo) { const k = mo.dataset.month, d = +mo.dataset.d; if (k === 'tx') S.tx.month = shiftM(S.tx.month, d); else S.month = shiftM(S.month, d); S.keepScroll = true; return render(); }
    const tx = x('[data-tx]'); if (tx) { const id = +tx.dataset.tx, it = (S.tx.items || []).find(y => y.id === id) || S.tx.inv.flatMap(v => v.items).find(y => y.id === id) || (await sum()).recent.find(y => y.id === id); if (it) txDialog(it); return; }
    const acc = x('[data-acc]'); if (acc) { S.accId = +acc.dataset.acc; S.month = thisMonth(); if (location.hash === '#accounts') { ev.preventDefault(); render(); } return; }
    const q = x('[data-q]'); if (q) return txDialog(null, q.dataset.q, S.view === 'accounts' ? S.accId : 0);
    const pill = x('[data-pill]'); if (pill) { S.accId = +pill.dataset.pill; S.keepScroll = true; return render(); }
    const cat = x('[data-cat]'); if (cat) { Object.assign(S.tx, { month: S.month, account: String(S.accId), kind: 'out', category: cat.dataset.cat === '0' ? '' : cat.dataset.cat, q: '' }); location.hash = 'tx'; return; }
    const qk = x('[data-quick]'); if (qk) { quickKind = qk.dataset.quick; $('fxQuick').innerHTML = quickPanel(await sum(S.month)); bindForm($('fxQuick').querySelector('form'), null, null); return; }
    const ea = x('[data-edit-acc]'); if (ea) return accDialog(accOf(+ea.dataset.editAcc));
    const da = x('[data-del-acc]'); if (da) { const a = accOf(+da.dataset.delAcc);
      if (!await ask(`Xóa tài khoản "${a.name}"?\nMọi mục chi và giao dịch của tài khoản này (kể cả các lần chuyển tiền đến / đi) sẽ bị xóa vĩnh viễn.`, { ok: 'Xóa tài khoản', danger: true })) return;
      try { await req('DELETE', '/api/fin/accounts/' + a.id); toast('Đã xóa tài khoản'); await reload(); } catch (e) { ask(e.message, { alert: true }); } return; }
    const lp = x('[data-loan-pay]'); if (lp) return loanPayDialog((D.loans || []).find(y => y.id === +lp.dataset.loanPay));
    const le = x('[data-edit-loan]'); if (le) return loanEditDialog((D.loans || []).find(y => y.id === +le.dataset.editLoan));
    const ld = x('[data-del-loan]'); if (ld) { const l = (D.loans || []).find(y => y.id === +ld.dataset.delLoan);
      if (!await ask(`Xóa khoản vay "${l.person}"?\nCác giao dịch đã ghi vào tài khoản cho khoản này (nếu có) cũng bị xóa và số dư được tính lại.`, { ok: 'Xóa', danger: true })) return;
      try { await req('DELETE', '/api/fin/loans/' + l.id); toast('Đã xóa khoản vay'); await reload(); } catch (e) { ask(e.message, { alert: true }); } return; }
    const sa = x('[data-save-acc]'); if (sa) { S.accId = +sa.dataset.saveAcc; return savingsDialog(accOf(S.accId), 'in', 0); }
    const eg = x('[data-edit-goal]'); if (eg) return goalDialog((D.goals || []).find(y => y.id === +eg.dataset.editGoal));
    const gs = x('[data-goal-save]'); if (gs) return savingsDialog(accOf(S.accId) || D.accounts[0], 'in', +gs.dataset.goalSave);
    const er = x('[data-edit-rec]'); if (er) return recDialog((D.recurring || []).find(y => y.id === +er.dataset.editRec));
    const dr = x('[data-del-rec]'); if (dr) { const r = (D.recurring || []).find(y => y.id === +dr.dataset.delRec);
      if (!await ask(`Xóa khoản định kỳ "${r.name}"?\nCác khoản chi đã ghi trước đó vẫn giữ nguyên.`, { ok: 'Xóa', danger: true })) return;
      try { await req('DELETE', '/api/fin/recurring/' + r.id); toast('Đã xóa khoản định kỳ'); await reload(); } catch (e) { ask(e.message, { alert: true }); } return; }
    const ro = x('[data-rec-ok]'); if (ro) { const r = (D.recurring || []).find(y => y.id === +ro.dataset.recOk); if (r && r.pending) recConfirmDialog(r); return; }
    const rs = x('[data-rec-skip]'); if (rs) { try { await req('POST', `/api/fin/recurring/${+rs.dataset.recSkip}/skip`, {}); toast('Đã bỏ qua kỳ này'); await reload(); } catch (e) { ask(e.message, { alert: true }); } return; }
    const ec = x('[data-edit-cat]'); if (ec) return itemDialog(true, catOf(+ec.dataset.editCat));
    const es = x('[data-edit-src]'); if (es) return itemDialog(false, srcOf(+es.dataset.editSrc));
    const dc = x('[data-del-cat], [data-del-src]'); if (dc) { const isCat = 'delCat' in dc.dataset, it = isCat ? catOf(+dc.dataset.delCat) : srcOf(+dc.dataset.delSrc);
      if (!await ask(`Xóa ${isCat ? 'mục chi' : 'nguồn thu'} "${it.name}"?\nCác giao dịch đã gắn vẫn giữ, chuyển thành "${isCat ? 'Chưa phân loại' : 'Thu nhập khác'}".`, { ok: 'Xóa', danger: true })) return;
      try { await req('DELETE', `/api/fin/${isCat ? 'categories' : 'sources'}/${it.id}`); toast('Đã xóa'); await reload(); } catch (e) { ask(e.message, { alert: true }); } return; }
    const act = x('[data-act]'); if (!act) return;
    const a = act.dataset.act;
    if (a === 'first-acc') { const b = view.querySelector('.fx-card'); try { const r = await req('POST', '/api/fin/accounts', readAcc(b)); S.accId = r.id; toast('Đã tạo tài khoản'); location.hash = 'overview'; await reload(); } catch (e) { b.querySelector('#fxErr').textContent = e.message; } }
    if (a === 'top') { S.topAll = act.dataset.v === 'all'; S.keepScroll = true; return render(); }
    if (a === 'place') { S.placeAll = act.dataset.v === 'all'; S.keepScroll = true; return render(); }
    if (a === 'add-acc') accDialog(null, act.dataset.kind);
    if (a === 'edit-acc') accDialog(accOf(S.accId));
    if (a === 'adjust') adjustDialog(accOf(S.accId));
    if (a === 'cmp') { S.cmp = act.dataset.v; S.keepScroll = true; return render(); }
    if (a === 'add-loan') loanDialog();
    if (a === 'save') savingsDialog(accOf(S.accId) || D.accounts[0], 'in', 0);
    if (a === 'add-goal') goalDialog(null);
    if (a === 'budget') budgetDialog();
    if (a === 'cap') capDialog();
    if (a === 'add-rec') recDialog(null);
    if (a === 'add-sub') recDialog(null, 'sub');
    if (a === 'add-cat') itemDialog(true, null);
    if (a === 'add-src') itemDialog(false, null);
    if (a === 'export-tx') return exportTx(act);
    if (a === 'more') { const r = await req('GET', '/api/fin/tx?' + new URLSearchParams({ month: S.tx.month, account: S.tx.account, kind: S.tx.kind, category: S.tx.category, q: S.tx.q, offset: S.tx.items.length, limit: 100 })); S.tx.items.push(...r.items); $('fxTxList').innerHTML = txList(S.tx.items) + (S.tx.items.length < r.total ? `<div style="text-align:center;margin-top:14px"><button type="button" class="fx-btn" data-act="more">Xem thêm (${r.total - S.tx.items.length})</button></div>` : ''); }
    if (a === 'inv-toggle') { const id = +act.dataset.id, card = act.closest('.fx-inv'), on = !S.invOpen.has(id); on ? S.invOpen.add(id) : S.invOpen.delete(id); card.classList.toggle('open', on); act.setAttribute('aria-expanded', on); card.querySelector('.fx-inv-b').hidden = !on; }
    if (a === 'del-inv') {
      const v = S.tx.inv.find(y => y.id === +act.dataset.id); if (!v) return;
      if (!await ask(`Xóa hóa đơn${v.place ? ' "' + v.place + '"' : ''} (${v.count} sản phẩm, ${vnd(v.total)})?\nCác giao dịch của hóa đơn này cũng bị xóa và số dư được tính lại.`, { ok: 'Xóa hóa đơn', danger: true })) return;
      try { await req('DELETE', '/api/fin/invoices/' + v.id); S.invOpen.delete(v.id); toast('Đã xóa hóa đơn'); S.keepScroll = true; await reload(); } catch (e) { ask(e.message, { alert: true }); }
    }
    if (a === 'more-inv') { const r = await req('GET', '/api/fin/invoices?' + new URLSearchParams({ month: S.tx.month, account: S.tx.account, q: S.tx.q, offset: S.tx.inv.length, limit: 50 })); S.tx.inv.push(...r.items); S.tx.invTotal = r.total; $('fxTxList').innerHTML = invList(S.tx.inv) + invMore(); }
    if (a === 'clear-cat') { S.tx.category = ''; render(); }
    if (a === 'clear-q') { S.tx.q = ''; $('fxFind').value = ''; render(); }
    if (a === 'wipe') {
      if (!await ask('Xóa toàn bộ dữ liệu Quản lý chi tiêu của bạn?\nTài khoản, mục chi, nguồn thu và mọi giao dịch sẽ bị xóa vĩnh viễn, không khôi phục được.', { title: 'Xóa dữ liệu của tôi', ok: 'Xóa vĩnh viễn', danger: true })) return;
      try { await req('DELETE', '/api/fin/data'); toast('Đã xóa toàn bộ dữ liệu'); location.hash = ''; await reload(); } catch (e) { ask(e.message, { alert: true }); }
    }
  });
  view.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.matches('[data-act="m-find"]')) { S.tx.q = ev.target.value.trim(); $('fxFind').value = S.tx.q; S.keepScroll = true; render(); } });
  view.addEventListener('change', ev => {
    const t = ev.target;
    if (t.matches('[data-act="ov-acc"]')) { S.ovAcc = +t.value; S.keepScroll = true; render(); }
    if (t.matches('[data-f]')) { S.tx[t.dataset.f] = t.value; if (t.dataset.f === 'account') S.tx.category = ''; S.keepScroll = true; render(); }
  });

  /* Kéo xuống ở đầu trang = tải lại (Lần 98, giống QLCV mobile.js pull): chỉ app đã cài (PWA) — Safari / Chrome trên điện thoại đã có sẵn.
     Bỏ qua khi đang mở hộp thoại / menu, khi trang đã cuộn hoặc ngón tay đặt trong vùng tự cuộn chưa về đầu */
  (() => {
    const app = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true, mq = matchMedia('(max-width: 860px)'), PULL = 80;
    if (!app) return;
    document.documentElement.classList.add('fx-app-mode');
    const ring = document.createElement('div'); ring.className = 'fx-ptr'; ring.innerHTML = '<i class="fa-solid fa-arrow-down"></i>'; document.body.append(ring);
    const scrolled = el => { for (; el && el !== document.body; el = el.parentElement) if (el.scrollTop > 0) return true; return false; };
    let y0 = null, dy = 0;
    const reset = () => { y0 = null; dy = 0; ring.style.transform = ''; ring.style.opacity = ''; ring.classList.remove('ready'); };
    document.addEventListener('touchstart', ev => {
      y0 = null;
      if (!mq.matches || ev.touches.length !== 1 || window.scrollY > 0 || $('fxDlg').open || gearOpen() || scrolled(ev.target)) return;
      y0 = ev.touches[0].clientY;
    }, { passive: true });
    document.addEventListener('touchmove', ev => {
      if (y0 === null || ring.classList.contains('busy')) return;
      dy = ev.touches[0].clientY - y0;
      if (dy <= 0) { ring.style.opacity = ''; return; }
      const k = Math.min(dy / PULL, 1);
      ring.style.opacity = k; ring.style.transform = `translate(-50%, ${Math.min(dy, PULL * 1.4) * 1.1}px) rotate(${k * 270}deg)`; // từ mép trên màn hình trượt xuống theo tay
      ring.classList.toggle('ready', dy >= PULL);
    }, { passive: true });
    document.addEventListener('touchend', () => {
      if (y0 === null || ring.classList.contains('busy')) return;
      if (dy < PULL) return reset();
      ring.classList.add('busy'); ring.style.transform = `translate(-50%, ${PULL * 1.1}px)`; ring.innerHTML = '<i class="fa-solid fa-rotate fa-spin"></i>';
      location.reload();
    });
    document.addEventListener('touchcancel', reset);
  })();

  // ===== Khởi động =====
  const d0 = new Date(); $('fxDate').textContent = `${WD[d0.getDay()]}, ${two(d0.getDate())} tháng ${d0.getMonth() + 1}, ${d0.getFullYear()}`;
  const meP = req('GET', '/api/auth/me').then(r => {
    const u = r.user || {}; if (u.qlts && !u.finOnly) $('fxGactAssets').hidden = false;   // điện thoại: menu bánh răng có thêm nút về QLTS
    if (window.Switcher) Switcher.mount('qlct', u);   // Lần 228: nút chuyển chức năng
    if (u.finOnly) document.querySelectorAll('.fx-x').forEach(x => { x.hidden = true; });   // Lần 233: tài khoản chỉ-QLCT không có Tin nhắn / Thông báo của QLCV
    else if (typeof Account !== 'undefined') Account.init(new Api());   // (const toàn cục không nằm trên window)   // Tin nhắn + Thông báo + ảnh đại diện + menu tài khoản: đúng mã của QLCV (như QLTS)
    $('fxName').textContent = u.fullName || u.username || ''; $('fxAv').textContent = (u.fullName || u.username || '?').trim().split(/\s+/).pop().charAt(0).toUpperCase();
    // Lần 135: tài khoản CHỈ dùng QLCT không có Quản lý công việc → bỏ các nút "Về Quản lý công việc", thay bằng Đăng xuất (đổi mật khẩu nằm ở Cài đặt)
    if (u.finOnly) {
      S.finOnly = true;
      const b = $('fxLogout'); if (b) { b.hidden = false; b.href = '#'; b.setAttribute('data-logout', ''); b.innerHTML = '<i class="fa-solid fa-right-from-bracket"></i> Đăng xuất'; }
      const g = document.querySelector('.fx-gact.qlcv'); if (g) { g.href = '#'; g.setAttribute('data-logout', ''); g.innerHTML = '<i class="fa-solid fa-right-from-bracket"></i><span>Đăng xuất</span>'; }
    }
  }).catch(() => {});
  document.addEventListener('click', async ev => { // Đăng xuất (chỉ tài khoản chỉ dùng QLCT có nút này)
    if (!ev.target.closest('[data-logout]')) return; ev.preventDefault();
    try { await req('POST', '/api/auth/logout', {}); } catch { } location.replace('login.html?out=1');
  });
  // Lần 286: từ Menu lớn → Tạo nhanh (chitieu.html?add=out | in) mở sẵn hộp thêm giao dịch
  (async () => { try { view.innerHTML = skel(location.hash.slice(1)); await meP; D = await sum(); await render(); { const q = new URLSearchParams(location.search), k = q.get('add'); if (['out', 'in'].includes(k) && D.accounts.length) { try { history.replaceState(null, '', location.pathname + location.hash); } catch { /* bỏ qua */ } txDialog(null, k, 0); } } } catch (e) { view.innerHTML = `<div class="fx-empty"><i class="fa-solid fa-triangle-exclamation"></i>${esc(e.message)}</div>`; } })();
})();

/** Rà soát UI/UX (Lần 114): biểu tượng Font Awesome chỉ để trang trí → ẩn khỏi trình đọc màn hình (nút chỉ có biểu tượng đã có aria-label / title);
 *  thêm liên kết "Bỏ qua điều hướng" (Tab lần đầu) nhảy thẳng tới nội dung chính */
(() => {
  const hide = root => (root.querySelectorAll ? root.querySelectorAll('i.fa-solid:not([aria-hidden]), i.fa-regular:not([aria-hidden]), i.fa-brands:not([aria-hidden])') : []).forEach(i => i.setAttribute('aria-hidden', 'true'));
  const start = () => {
    const main = document.querySelector('main');
    if (main && !document.querySelector('.skip-link')) { main.id = main.id || 'main'; main.tabIndex = -1; const a = document.createElement('a'); a.className = 'skip-link'; a.href = '#' + main.id; a.textContent = 'Bỏ qua điều hướng'; a.addEventListener('click', ev => { ev.preventDefault(); main.focus(); }); document.body.prepend(a); }
    hide(document); let t = 0;
    new MutationObserver(() => { if (!t) t = setTimeout(() => { t = 0; hide(document); }, 200); }).observe(document.body, { childList: true, subtree: true });
  };
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', start) : start();
})();

/** Giao diện (Lần 116): đổi Sáng / Tối / Theo máy ở Cài đặt (theme.js) */
document.addEventListener('click', ev => { const b = ev.target.closest('[data-theme-set]'); if (!b) return; Theme.set(b.dataset.themeSet, b); b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-checked', x === b)); });

// Lần 326: nút Sáng / Tối trên thanh trên PC (huy hiệu BIT, cùng mã với QLCV app.js, QLTS ats.js, QLHTTT hts.js). Điện thoại ẩn bằng css/theme-icon.css; chọn chế độ ở Cài đặt.
(() => {
  const host = document.getElementById('fxThemeHost'); if (!host || !window.Theme) return;
  const tb = document.createElement('button'); tb.type = 'button'; tb.id = 'btnTheme'; tb.className = 'hdr-icon as-ic';
  tb.innerHTML = `<span class="bit-tg" aria-hidden="true"><span class="bit-knob"><svg viewBox="0 0 24 24"><path d="M12 3.5 L14.4 9.6 L20.5 12 L14.4 14.4 L12 20.5 L9.6 14.4 L3.5 12 L9.6 9.6 Z" fill="#FAF9F5"/></svg></span><span class="bit-bar"></span></span>`;
  const paint = () => { const d = Theme.isDark(); tb.dataset.mode = d ? 'dark' : 'light'; tb.title = d ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'; tb.setAttribute('aria-label', tb.title); };
  tb.addEventListener('click', () => Theme.set(Theme.isDark() ? 'light' : 'dark', tb));
  window.addEventListener('themechange', paint); paint(); host.replaceWith(tb);
})();
