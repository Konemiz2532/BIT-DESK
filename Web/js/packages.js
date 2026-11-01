// js/packages.js — trang Quản lý gói thầu: số liệu + danh sách, xem chi tiết (tiến độ, cảnh báo, tạm ứng / thanh toán), thêm / sửa / xóa.
// Giai đoạn không nhập tay: tự tính từ các mốc ngày (stageOf). Số tiền tính bằng đồng.
const PKG_FORM = [ // [tiêu đề nhóm, [[trường, nhãn, kiểu, rộng?, gợi ý]]]
  ['Thông tin gói thầu', [
    ['name', 'Tên gói thầu *', 'text', 1], ['project', 'Dự án / dự toán mua sắm', 'text', 1],
    ['department_id', 'Phòng quản lý', 'dept'], ['year', 'Năm kế hoạch', 'year'], ['category', 'Lĩnh vực', 'select'], ['funding', 'Nguồn vốn', 'list'],
    ['price', 'Giá gói thầu (đồng)', 'money'], ['owner', 'Người phụ trách', 'text'],
    ['est_start', 'Thời gian bắt đầu tổ chức LCNT', 'text', 0, 'VD: Quý II/2026'], ['duration', 'Thời gian thực hiện hợp đồng', 'text', 0, 'VD: 90 ngày']]],
  ['Lựa chọn nhà thầu', [
    ['method', 'Hình thức lựa chọn nhà thầu', 'select'], ['mode', 'Phương thức lựa chọn nhà thầu', 'select'],
    ['contract_type', 'Loại hợp đồng', 'select'], ['code', 'Mã TBMT', 'text', 0, 'Mã trên Hệ thống mạng đấu thầu quốc gia'],
    ['plan_doc', 'Số QĐ phê duyệt KHLCNT', 'text'], ['plan_date', 'Ngày phê duyệt KHLCNT', 'date'],
    ['issue_date', 'Ngày phát hành HSMT / HSYC', 'date'], ['close_date', 'Ngày đóng thầu', 'date'], ['online', 'Đấu thầu qua mạng', 'check']]],
  ['Kết quả và hợp đồng', [
    ['result_doc', 'Số QĐ phê duyệt KQLCNT', 'text'], ['result_date', 'Ngày phê duyệt KQLCNT', 'date'],
    ['winner', 'Nhà thầu trúng thầu', 'text', 1], ['win_price', 'Giá trúng thầu (đồng)', 'money'], ['contract_value', 'Giá trị hợp đồng (đồng)', 'money'],
    ['contract_no', 'Số hợp đồng', 'text'], ['contract_date', 'Ngày ký hợp đồng', 'date'],
    ['contract_end', 'Hạn hoàn thành hợp đồng', 'date'], ['guarantee_end', 'Hạn bảo lãnh thực hiện HĐ', 'date']]],
  ['Nghiệm thu và thanh lý', [
    ['accept_date', 'Ngày nghiệm thu', 'date'], ['liquidate_date', 'Ngày thanh lý hợp đồng', 'date'], ['cancelled', 'Hủy thầu', 'check'],
    ['note', 'Ghi chú', 'textarea', 1]]]
];
const PKG_STAGES = [ // [tên, lớp màu, biểu tượng] — thứ tự = tiến trình
  ['Chuẩn bị', 'st-prep', 'fa-pen-ruler'], ['Đã duyệt KHLCNT', 'st-sched', 'fa-file-circle-check'], ['Đang mời thầu', 'st-open', 'fa-bullhorn'],
  ['Đang đánh giá HSDT', 'st-eval', 'fa-scale-balanced'], ['Đã có KQLCNT', 'st-freq', 'fa-award'], ['Đang thực hiện HĐ', 'st-run', 'fa-person-digging'],
  ['Đã nghiệm thu', 'st-acc', 'fa-clipboard-check'], ['Đã thanh lý', 'st-done', 'fa-circle-check'], ['Hủy thầu', 'st-cancel', 'fa-ban']
];
const Money = {
  fmt: n => n == null || n === '' ? '' : Number(n).toLocaleString('vi-VN'),
  /** 1,25 tỷ / 350 tr / 12.000 đ */
  short(n) {
    if (n == null || n === '') return '—';
    const a = Math.abs(n), f = (v, u) => v.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' ' + u;
    return a >= 1e9 ? f(n / 1e9, 'tỷ') : a >= 1e6 ? f(n / 1e6, 'tr') : Number(n).toLocaleString('vi-VN') + ' đ';
  },
  /** Ô nhập số tiền: tự thêm dấu chấm phân cách hàng nghìn khi gõ */
  bind(input) { input.addEventListener('input', () => { const s = input.value.replace(/\D/g, ''); input.value = s ? (+s).toLocaleString('vi-VN') : ''; }); }
};

class PackagePage {
  constructor(api) { this.api = api; this.rows = []; this.page = 1; this.bound = false; this.meta = null; }

  async load() {
    try {
      [this.meta, this.rows] = await Promise.all([this.meta || this.api.packagesMeta(), this.api.getPackages()]);
      this.rows.forEach(x => this.prep(x)); this.rank();
      document.getElementById('pkgAdd').hidden = this.meta.canWrite === false; // chỉ được xem (quyền xem tạm thời)
      this.fillFilters(); this.render(); this.bind(); Utils.showError('');
    } catch (err) {
      console.error(err);
      Utils.showError('Lỗi tải danh sách gói thầu: ' + err.message);
    }
  }

  /** STT: 1 = gói thầu mới nhất */
  rank() { this.noOf = new Map([...this.rows].sort((a, b) => b.id - a.id).map((x, i) => [x.id, i + 1])); }

  // ===== Số liệu tự tính: giai đoạn, đã thanh toán, cảnh báo =====
  prep(x) {
    const today = Utils.iso(new Date());
    x.stage = this.stageOf(x, today);
    x.base = x.contract_value ?? x.win_price ?? x.price ?? null;   // giá trị để tính % giải ngân
    x.paid = x.payments.filter(p => p.paid_date).reduce((s, p) => s + p.amount, 0);
    x.pct = x.base ? Math.round(x.paid / x.base * 100) : null;
    x.alerts = this.alertsOf(x, today);
    return x;
  }
  stageOf(x, today) {
    if (x.cancelled) return 8;
    if (x.liquidate_date) return 7;
    if (x.accept_date) return 6;
    if (x.contract_date) return 5;
    if (x.result_date) return 4;
    if (x.close_date && x.close_date <= today) return 3;
    if (x.issue_date) return 2;
    return x.plan_date ? 1 : 0;
  }
  /** [[mức: bad|warn|info, nội dung]] */
  alertsOf(x, today) {
    const out = [], W = CONFIG.PKG.WARN_DAYS, left = s => Utils.daysLeft(Utils.parseDate(s));
    if (x.cancelled || x.liquidate_date) return out;
    if (x.contract_end && !x.accept_date) {
      const d = left(x.contract_end);
      if (d < 0) out.push(['bad', `Quá hạn hợp đồng ${-d} ngày`]); else if (d <= W) out.push(['warn', d ? `Còn ${d} ngày đến hạn hợp đồng` : 'Hôm nay đến hạn hợp đồng']);
    }
    if (x.guarantee_end && !x.accept_date) {
      const d = left(x.guarantee_end);
      if (d < 0) out.push(['bad', 'Bảo lãnh thực hiện HĐ đã hết hạn']); else if (d <= W) out.push(['warn', `Bảo lãnh thực hiện HĐ hết hạn sau ${d} ngày`]);
    }
    if (x.close_date && !x.result_date && x.close_date >= today) {
      const d = left(x.close_date); if (d <= 7) out.push(['info', d ? `Đóng thầu sau ${d} ngày` : 'Hôm nay đóng thầu']);
    }
    const late = x.payments.filter(p => !p.paid_date && p.plan_date && p.plan_date < today).length;
    if (late) out.push(['warn', `${late} đợt thanh toán quá ngày dự kiến`]);
    if (x.accept_date && left(x.accept_date) < -W) out.push(['info', 'Đã nghiệm thu, chưa thanh lý hợp đồng']);
    return out;
  }

  // ===== Bộ lọc + danh sách =====
  fillFilters() {
    const $ = id => document.getElementById(id), keep = (sel, opts) => { const cur = sel.value; sel.length = 1; opts.forEach(([v, t]) => sel.add(new Option(t, v))); sel.value = cur; };
    const depts = this.meta.departments.filter(d => this.rows.some(x => x.department_id === d.id));
    keep($('pkgDept'), depts.map(d => [d.id, d.name])); $('pkgDept').hidden = !this.meta.seeAll || depts.length < 2;
    keep($('pkgStage'), [['alert', '⚠ Cần chú ý'], ...PKG_STAGES.map((s, i) => [i, s[0]])]);
    keep($('pkgYear'), [...new Set(this.rows.map(x => x.year).filter(Boolean))].sort((a, b) => b - a).map(y => [y, 'Năm ' + y]));
    keep($('pkgCat'), [...new Set([...CONFIG.PKG.category, ...this.rows.map(x => x.category)].filter(Boolean))].map(c => [c, c]));
  }

  filtered() {
    const v = id => document.getElementById(id).value, q = Utils.fold(v('pkgSearch')), st = v('pkgStage');
    return this.rows.filter(x =>
      (!q || Utils.fold([x.name, x.project, x.code, x.winner, x.contract_no, x.owner, x.plan_doc, x.result_doc, x.department_name].join(' ')).includes(q)) &&
      (!v('pkgDept') || x.department_id === +v('pkgDept')) && (!v('pkgYear') || x.year === +v('pkgYear')) && (!v('pkgCat') || x.category === v('pkgCat')) &&
      (!st || (st === 'alert' ? x.alerts.some(a => a[0] !== 'info') : x.stage === +st)))
      .sort((a, b) => b.id - a.id);
  }

  renderKpis(f) {
    const k = Utils.kpiCard, sum = (arr, key) => arr.reduce((s, x) => s + (x[key] || 0), 0);
    const won = f.filter(x => x.price && x.win_price && !x.cancelled), save = sum(won, 'price') - sum(won, 'win_price');
    const signed = f.filter(x => x.base && x.stage >= 5 && x.stage < 8), base = sum(signed, 'base'), paid = sum(signed, 'paid');
    const sub = t => `<small class="kpi-sub">${t}</small>`;
    document.getElementById('pkgKpis').innerHTML =
      k('TỔNG GÓI THẦU', f.length + sub(`${f.filter(x => x.stage < 4).length} đang lựa chọn nhà thầu`)) +
      k('TỔNG GIÁ GÓI THẦU', Money.short(sum(f.filter(x => !x.cancelled), 'price'))) +
      k('GIÁ TRÚNG THẦU', Money.short(sum(f.filter(x => !x.cancelled), 'win_price')) + sub(won.length ? `tiết kiệm ${Money.short(save)} (${(save / sum(won, 'price') * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%)` : 'chưa có kết quả'), 'highlight') +
      k('ĐÃ GIẢI NGÂN', (base ? Math.round(paid / base * 100) + '%' : '—') + sub(`${Money.short(paid)} / ${Money.short(base)}`), 'success') +
      k('ĐANG THỰC HIỆN HĐ', f.filter(x => x.stage === 5 || x.stage === 6).length + sub(`${f.filter(x => x.stage === 7).length} đã thanh lý`)) +
      k('CẦN CHÚ Ý', f.filter(x => x.alerts.some(a => a[0] !== 'info')).length + sub('quá hạn / sắp đến hạn'), 'warning');
  }

  pill(x, small) { const s = PKG_STAGES[x.stage]; return `<span class="st-pill ${s[1]}${small ? ' sm' : ''}"><i class="fa-solid ${s[2]}"></i>${s[0]}</span>`; }
  flags(x) { return x.alerts.map(([lv, t]) => `<span class="badge s-${lv === 'bad' ? 'bad' : lv === 'warn' ? 'warn' : 'info'}">${Utils.esc(t)}</span>`).join(''); }

  render(resetPage = false) {
    if (resetPage) this.page = 1;
    const f = this.filtered(), pg = Utils.paginate(f, this.page, Utils.pageSize()), e = Utils.esc;
    this.page = pg.page; this.renderKpis(f);
    document.querySelector('#pkgTable tbody').innerHTML = pg.items.length ? pg.items.map(x => `<tr data-id="${x.id}">
      <td>${this.noOf.get(x.id)}</td>
      <td class="pkg-name"><b>${e(x.name)}</b><span class="pkg-sub">${e([x.project, this.meta.seeAll ? x.department_name : '', x.year].filter(Boolean).join(' · '))}</span>
        <span class="pkg-stage-m">${this.pill(x, true)}</span>${x.alerts.length ? `<span class="pkg-flags">${this.flags(x)}</span>` : ''}</td>
      <td>${e(x.method) || '<span class="muted-s">—</span>'}${x.category ? `<span class="pkg-sub">${e(x.category)}</span>` : ''}</td>
      <td class="r">${Money.short(x.price)}</td>
      <td>${e(x.winner) || '<span class="muted-s">—</span>'}</td>
      <td class="r">${Money.short(x.contract_value ?? x.win_price)}</td>
      <td>${x.pct == null || x.stage < 5 ? '<span class="muted-s">—</span>' : `<div class="pkg-prog"><div class="progress"><div style="width:${Math.min(100, x.pct)}%"></div></div><span>${x.pct}%</span></div>`}</td>
      <td>${this.pill(x, true)}</td>
      <td class="actions"><button class="icon-act" data-act="detail" title="Xem chi tiết"><i class="fa-solid fa-eye"></i></button>${x.editable ? '<button class="icon-act" data-act="edit" title="Sửa"><i class="fa-solid fa-pen"></i></button>' : ''}${x.deletable ? '<button class="icon-act danger" data-act="del" title="Xóa"><i class="fa-solid fa-trash"></i></button>' : ''}</td></tr>`).join('')
      : `<tr><td colspan="9" class="empty">${this.rows.length ? 'Không tìm thấy gói thầu phù hợp' : 'Chưa có gói thầu nào — bấm "Thêm gói thầu" để bắt đầu'}</td></tr>`;
    document.getElementById('pkgTotal').textContent = `Tổng: ${f.length}` + (f.length !== this.rows.length ? ` (lọc từ ${this.rows.length})` : '');
    Utils.pager(document.getElementById('pkgPager'), pg.page, pg.pages, p => { this.page = p; this.render(); });
  }

  bind() {
    if (this.bound) return; this.bound = true;
    const $ = id => document.getElementById(id), byRow = el => this.rows.find(x => x.id === +el.closest('tr').dataset.id);
    ['pkgSearch', 'pkgDept', 'pkgStage', 'pkgYear', 'pkgCat'].forEach(id => $(id).addEventListener('input', () => this.render(true)));
    document.querySelector('#pkgTable tbody').addEventListener('click', ev => {
      const b = ev.target.closest('[data-act]');
      if (!b) { if (ev.target.closest('td.pkg-name')) this.openDetail(byRow(ev.target)); return; } // bấm tên = xem chi tiết
      const x = byRow(b);
      if (b.dataset.act === 'detail') this.openDetail(x); else if (b.dataset.act === 'edit') this.openForm(x); else this.remove(x);
    });
    $('pkgAdd').addEventListener('click', () => this.openForm());
    $('pkgCsv').addEventListener('click', () => this.exportCsv());
  }

  /** Cập nhật một gói thầu trong danh sách bằng bản server trả về */
  replace(saved) {
    const x = this.prep(saved), i = this.rows.findIndex(r => r.id === x.id);
    if (i >= 0) this.rows[i] = x; else this.rows.push(x);
    this.rank(); this.fillFilters(); this.render(); return x;
  }

  // ===== Chi tiết =====
  openDetail(x) {
    const d = document.getElementById('pkgDialog'), e = Utils.esc, fd = s => Utils.formatDate(Utils.parseDate(s)), today = Utils.iso(new Date());
    const scroll = d.open ? (d.querySelector('.dlg-scroll') || {}).scrollTop : 0;
    const dash = '<span class="td-muted">—</span>', val = v => v ? e(v) : dash;
    const chips = [[x.category, 'fa-boxes-stacked'], [x.method, 'fa-gavel'], [x.mode, 'fa-layer-group'], [x.contract_type, 'fa-file-contract'],
      [x.funding, 'fa-coins'], [x.online ? 'Qua mạng' : '', 'fa-globe'], [x.year ? 'Năm ' + x.year : '', 'fa-calendar']]
      .filter(c => c[0]).map(([t, i]) => `<span class="chip blue"><i class="fa-solid ${i}"></i>${e(t)}</span>`).join('');
    const card = (ico, k, v) => `<div class="td-card"><p class="td-k"><i class="fa-solid ${ico}"></i>${k}</p><p class="td-v">${v}</p></div>`;
    const save = x.price && x.win_price ? x.price - x.win_price : null;
    const steps = [['Phê duyệt KHLCNT', x.plan_date, x.plan_doc], ['Phát hành HSMT', x.issue_date], ['Đóng thầu', x.close_date], ['Phê duyệt KQLCNT', x.result_date, x.result_doc],
      ['Ký hợp đồng', x.contract_date, x.contract_no], ['Hạn hoàn thành HĐ', x.contract_end], ['Nghiệm thu', x.accept_date], ['Thanh lý hợp đồng', x.liquidate_date]];
    const pays = x.payments, kinds = CONFIG.PKG.payKind;
    d.className = 'td-dlg pkg-dlg';
    d.innerHTML = `
      <div class="dlg-head">
        <div class="dlg-ico"><i class="fa-solid fa-gavel"></i></div>
        <div class="grow"><h3>Chi tiết gói thầu</h3><p>Gói thầu #${this.noOf.get(x.id)}${x.department_name ? ' · ' + e(x.department_name) : ''}${x.owner ? ' · Phụ trách: ' + e(x.owner) : ''}</p></div>
        ${this.pill(x)}
        <button type="button" class="dlg-x" data-close aria-label="Đóng"><i class="fa-solid fa-xmark"></i></button>
      </div>
      <div class="dlg-scroll">
        <div class="td-body"><p class="td-lbl">Tên gói thầu</p><p class="td-title">${e(x.name)}</p>
          ${x.project ? `<p class="pkg-proj"><i class="fa-regular fa-folder-open"></i> ${e(x.project)}</p>` : ''}<div class="td-chips">${chips}</div>
          ${x.alerts.length ? `<div class="pkg-alerts">${x.alerts.map(([lv, t]) => `<p class="a-${lv}"><i class="fa-solid ${lv === 'info' ? 'fa-circle-info' : 'fa-triangle-exclamation'}"></i>${e(t)}</p>`).join('')}</div>` : ''}</div>
        <div class="td-info">
          ${card('fa-tag', 'Giá gói thầu', Money.short(x.price))}
          ${card('fa-award', 'Giá trúng thầu', Money.short(x.win_price) + (save != null ? `<small> · tiết kiệm ${(save / x.price * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%</small>` : ''))}
          ${card('fa-file-signature', 'Giá trị hợp đồng', Money.short(x.contract_value))}
        </div>
        <div class="td-prog"><div class="td-card">
          <div class="td-prow"><span>Giải ngân (đã chi / ${x.contract_value != null ? 'giá trị HĐ' : x.win_price != null ? 'giá trúng thầu' : 'giá gói thầu'})</span><span class="td-pct">${x.pct == null ? '—' : x.pct + '%'}</span></div>
          <div class="td-bar"><div style="width:${Math.min(100, x.pct || 0)}%"></div></div>
          <p class="td-done">Đã chi ${Money.fmt(x.paid) || 0} đ${x.base ? ` · còn lại ${Money.fmt(x.base - x.paid)} đ` : ''}</p>
        </div></div>
        <h4 class="pkg-h"><i class="fa-solid fa-timeline"></i> Tiến độ</h4>
        <ol class="pkg-steps">${steps.map(([t, dt, doc]) => `<li class="${!dt ? 'none' : dt <= today ? 'done' : 'plan'}"><span class="t">${t}</span>
          <span class="d">${dt ? fd(dt) + (dt > today ? ' <small>(dự kiến)</small>' : '') : '—'}${doc ? `<small>${e(doc)}</small>` : ''}</span></li>`).join('')}
          ${x.cancelled ? '<li class="cancel"><span class="t">Hủy thầu</span><span class="d"></span></li>' : ''}</ol>
        <div class="td-rows">
          <span class="k"><i class="fa-solid fa-hashtag"></i>Mã TBMT</span><span class="v">${val(x.code)}</span>
          <span class="k"><i class="fa-solid fa-building"></i>Nhà thầu</span><span class="v">${val(x.winner)}</span>
          <span class="k"><i class="fa-regular fa-calendar"></i>Bắt đầu LCNT</span><span class="v">${val(x.est_start)}</span>
          <span class="k"><i class="fa-regular fa-clock"></i>Thời gian TH</span><span class="v">${val(x.duration)}</span>
          <span class="k"><i class="fa-solid fa-shield-halved"></i>Bảo lãnh HĐ</span><span class="v">${x.guarantee_end ? 'Hết hạn ' + fd(x.guarantee_end) : dash}</span>
          <span class="k"><i class="fa-regular fa-note-sticky"></i>Ghi chú</span><span class="v">${val(x.note)}</span>
        </div>
        <h4 class="pkg-h"><i class="fa-solid fa-money-bill-transfer"></i> Tạm ứng / thanh toán
          ${x.editable ? '<button type="button" class="btn small" data-pay-add><i class="fa-solid fa-plus"></i> Thêm đợt</button>' : ''}</h4>
        <div class="pkg-pays">${pays.length ? `<table class="pay-table"><thead><tr><th>Loại</th><th class="r">Số tiền (đ)</th><th>Dự kiến</th><th>Đã chi</th><th>Ghi chú</th>${x.editable ? '<th></th>' : ''}</tr></thead><tbody>
          ${pays.map(p => `<tr data-pid="${p.id}"${!p.paid_date && p.plan_date && p.plan_date < today ? ' class="late"' : ''}><td>${val(p.kind)}</td><td class="r">${Money.fmt(p.amount)}</td>
            <td>${p.plan_date ? fd(p.plan_date) : dash}</td><td>${p.paid_date ? fd(p.paid_date) : '<span class="badge s-warn">Chưa chi</span>'}</td><td>${val(p.note)}</td>
            ${x.editable ? `<td class="actions"><button class="icon-act" data-pay-edit title="Sửa"><i class="fa-solid fa-pen"></i></button><button class="icon-act danger" data-pay-del title="Xóa"><i class="fa-solid fa-trash"></i></button></td>` : ''}</tr>`).join('')}
          </tbody></table>` : '<p class="td-muted pkg-empty">Chưa có đợt tạm ứng / thanh toán nào.</p>'}
          <form class="pay-form form-grid" hidden>
            <label>Loại<select name="kind">${kinds.map(k => `<option>${k}</option>`).join('')}</select></label>
            <label>Số tiền (đồng) *<input name="amount" class="money" inputmode="numeric" required></label>
            <label>Ngày dự kiến<input name="plan_date" type="date"></label>
            <label>Ngày đã chi<input name="paid_date" type="date"></label>
            <label class="wide">Ghi chú<input name="note" type="text" placeholder="VD: Đợt 1 — 30% giá trị HĐ, hồ sơ thanh toán số ..."></label>
            <div class="wide form-actions"><button type="button" class="btn ghost" data-pay-cancel>Hủy</button><button class="btn">Lưu đợt</button></div>
          </form></div>
        <p class="pkg-meta">${x.created_name ? 'Tạo bởi ' + e(x.created_name) + ' · ' : ''}Cập nhật ${e(Fmt.time(String(x.updated_at).replace(' ', 'T') + 'Z'))}</p>
      </div>
      <div class="dlg-foot"><button type="button" class="b-ghost" data-close>Đóng</button>${x.editable ? '<button type="button" class="b-primary" data-edit><i class="fa-solid fa-pen"></i> Sửa gói thầu</button>' : ''}</div>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    const ed = d.querySelector('[data-edit]'); if (ed) ed.onclick = () => { d.close(); this.openForm(x); };
    this.bindPayments(d, x);
    if (!d.open) d.showModal();
    d.querySelector('.dlg-scroll').scrollTop = scroll || 0;
  }

  bindPayments(d, x) {
    const form = d.querySelector('.pay-form'); if (!form || !x.editable) return;
    let pid = null;
    Money.bind(form.amount);
    const show = p => {
      pid = p ? p.id : null; form.hidden = false; form.reset();
      if (p) { form.kind.value = p.kind; form.amount.value = Money.fmt(p.amount); form.plan_date.value = p.plan_date; form.paid_date.value = p.paid_date; form.note.value = p.note; }
      form.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); form.amount.focus();
    };
    const add = d.querySelector('[data-pay-add]'); if (add) add.onclick = () => show(null);
    d.querySelector('[data-pay-cancel]').onclick = () => { form.hidden = true; };
    d.querySelectorAll('.pay-table tbody tr').forEach(tr => {
      const p = x.payments.find(y => y.id === +tr.dataset.pid);
      tr.querySelector('[data-pay-edit]').onclick = () => show(p);
      tr.querySelector('[data-pay-del]').onclick = async () => {
        if (!await Dlg.confirm(`Xóa đợt ${p.kind || 'thanh toán'} ${Money.fmt(p.amount)} đ?`)) return;
        try { this.openDetail(this.replace(await this.api.savePayment(x.id, p.id, null))); } catch (err) { Dlg.alert('Không xóa được: ' + err.message); }
      };
    });
    form.onsubmit = async ev => {
      ev.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      try { this.openDetail(this.replace(await this.api.savePayment(x.id, pid, data))); Utils.toast('Đã lưu đợt thanh toán'); }
      catch (err) { Dlg.alert('Không lưu được: ' + err.message); }
    };
  }

  // ===== Thêm / sửa =====
  openForm(x) {
    const d = document.getElementById('pkgForm'), v = x || { year: new Date().getFullYear(), online: true }, e = Utils.esc, P = CONFIG.PKG;
    const lists = { category: P.category, method: P.method, mode: P.mode, contract_type: P.contract_type };
    const input = ([k, label, type, wide, hint]) => {
      const cls = wide ? ' class="wide"' : '', ph = hint ? ` placeholder="${e(hint)}"` : '';
      if (type === 'dept') return this.meta.chooseDept ? `<label>${label}<select name="${k}"><option value="">— Chưa chọn —</option>${this.meta.departments
        .map(dp => `<option value="${dp.id}"${dp.id === (x ? x.department_id : this.meta.departmentId) ? ' selected' : ''}>${e(dp.name)}</option>`).join('')}</select></label>` : '';
      if (type === 'select') return `<label${cls}>${label}<select name="${k}"><option value=""></option>${[...new Set([...lists[k], v[k]].filter(Boolean))]
        .map(o => `<option${o === v[k] ? ' selected' : ''}>${e(o)}</option>`).join('')}</select></label>`;
      if (type === 'list') return `<label${cls}>${label}<input name="${k}" list="pkgFunding" value="${e(v[k] || '')}" placeholder="Chọn hoặc gõ"><datalist id="pkgFunding">${P.funding.map(o => `<option value="${e(o)}">`).join('')}</datalist></label>`;
      if (type === 'check') return `<label class="chk-line"><input type="checkbox" name="${k}"${v[k] ? ' checked' : ''}> ${label}</label>`;
      if (type === 'textarea') return `<label${cls}>${label}<textarea name="${k}" rows="3">${e(v[k] || '')}</textarea></label>`;
      if (type === 'money') return `<label${cls}>${label}<input name="${k}" class="money" inputmode="numeric" value="${Money.fmt(v[k])}"${ph}></label>`;
      if (type === 'year') return `<label${cls}>${label}<input name="${k}" type="number" min="2000" max="2100" value="${e(v[k] ?? '')}"></label>`;
      return `<label${cls}>${label}<input name="${k}" type="${type}" value="${e(v[k] || '')}"${ph}${k === 'name' ? ' required' : ''}></label>`;
    };
    d.className = 'pkg-form-dlg';
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button>
      <form><h3>${x ? 'Sửa gói thầu' : 'Thêm gói thầu'}</h3>
      <div class="form-grid">${PKG_FORM.map(([t, fs]) => `<h4 class="form-sec">${t}</h4>${fs.map(input).join('')}`).join('')}</div>
      <p class="hint"><i class="fa-solid fa-circle-info"></i> Giai đoạn tự tính theo các mốc ngày đã nhập (KHLCNT → mời thầu → đóng thầu → KQLCNT → ký HĐ → nghiệm thu → thanh lý). Chưa có thì để trống, điền dần khi gói thầu tiến triển. Các đợt tạm ứng / thanh toán nhập trong hộp xem chi tiết.</p>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn">Lưu</button></div></form>`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    d.querySelectorAll('input.money').forEach(Money.bind);
    const names = key => [...new Set(this.rows.map(r => r[key]).filter(Boolean))];
    ['owner', 'winner'].forEach(k => Utils.suggest(d.querySelector(`[name="${k}"]`), () => names(k)));
    const win = d.querySelector('[name="win_price"]'), cv = d.querySelector('[name="contract_value"]');
    win.addEventListener('change', () => { if (!cv.value) cv.value = win.value; }); // giá trị HĐ thường bằng giá trúng thầu
    d.querySelector('form').onsubmit = async ev => {
      ev.preventDefault();
      const fd = new FormData(ev.target), data = Object.fromEntries(fd);
      data.online = fd.has('online'); data.cancelled = fd.has('cancelled');
      try {
        const saved = this.replace(await this.api.savePackage(x ? x.id : null, data));
        d.close(); Utils.showError(''); Utils.toast(x ? 'Đã lưu gói thầu' : 'Đã thêm gói thầu — có thể nhập các đợt thanh toán ngay tại đây');
        this.openDetail(saved);
      } catch (err) { Dlg.alert('Không lưu được: ' + err.message); }
    };
    d.showModal();
  }

  async remove(x) {
    if (!await Dlg.confirm(`Xóa gói thầu "${x.name}"${x.payments.length ? ` cùng ${x.payments.length} đợt thanh toán` : ''}?\nThao tác này không hoàn tác được.`)) return;
    try {
      await this.api.deletePackage(x.id);
      this.rows = this.rows.filter(r => r.id !== x.id); this.rank(); this.fillFilters(); this.render(); Utils.showError('');
    } catch (err) { Utils.showError('Không xóa được: ' + err.message); }
  }

  /** Xuất danh sách đang lọc ra file CSV (mở được bằng Excel) */
  exportCsv() {
    const f = this.filtered(), fd = s => Utils.formatDate(Utils.parseDate(s));
    const cols = [['TT', x => this.noOf.get(x.id)], ['Tên gói thầu', x => x.name], ['Dự án', x => x.project], ['Phòng', x => x.department_name], ['Năm', x => x.year],
      ['Lĩnh vực', x => x.category], ['Hình thức LCNT', x => x.method], ['Phương thức', x => x.mode], ['Loại HĐ', x => x.contract_type], ['Nguồn vốn', x => x.funding],
      ['Giá gói thầu', x => x.price], ['Mã TBMT', x => x.code], ['QĐ KHLCNT', x => x.plan_doc], ['Ngày duyệt KHLCNT', x => fd(x.plan_date)],
      ['Phát hành HSMT', x => fd(x.issue_date)], ['Đóng thầu', x => fd(x.close_date)], ['QĐ KQLCNT', x => x.result_doc], ['Ngày duyệt KQLCNT', x => fd(x.result_date)],
      ['Nhà thầu', x => x.winner], ['Giá trúng thầu', x => x.win_price], ['Số HĐ', x => x.contract_no], ['Ngày ký HĐ', x => fd(x.contract_date)],
      ['Giá trị HĐ', x => x.contract_value], ['Hạn HĐ', x => fd(x.contract_end)], ['Hạn bảo lãnh', x => fd(x.guarantee_end)], ['Nghiệm thu', x => fd(x.accept_date)],
      ['Thanh lý', x => fd(x.liquidate_date)], ['Đã thanh toán', x => x.paid], ['% giải ngân', x => x.pct], ['Giai đoạn', x => PKG_STAGES[x.stage][0]],
      ['Cảnh báo', x => x.alerts.map(a => a[1]).join('; ')], ['Người phụ trách', x => x.owner], ['Ghi chú', x => x.note]];
    const q = v => { const s = String(v ?? ''); return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = '﻿' + [cols.map(c => q(c[0])), ...f.map(x => cols.map(c => q(c[1](x))))].map(r => r.join(',')).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `GoiThau_${Utils.iso(new Date())}.csv`; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
}
