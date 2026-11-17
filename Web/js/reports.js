// js/reports.js — trang Báo cáo tuần / tháng (Lần 205). Thống kê thuần: KHÔNG KPI, không xếp hạng cá nhân. Xuất Excel / Word từ máy chủ (cùng số liệu).
(() => {
  const $ = id => document.getElementById(id), num = n => Number(n || 0).toLocaleString('vi-VN'), dmy = s => s.split('-').reverse().join('/');
  let api, e = s => s;
  const qs = () => { const p = $('rpPeriod').value, o = new URLSearchParams({ period: p }); if (p === 'custom') { o.set('from', $('rpFrom').value); o.set('to', $('rpTo').value); } return o.toString(); };
  const kpi = (l, v, cls = '') => `<div class="kpi-card ${cls}"><div class="kpi-label">${l}</div><div class="kpi-value">${num(v)}</div></div>`;
  const table = (title, rows) => `<section class="rp-block"><h3>${title}</h3><div class="table-wrap"><table><thead><tr><th>Nhóm</th><th class="r">Có hạn trong kỳ</th><th class="r">Hoàn thành</th><th class="r" title="Đã tính trong cột Hoàn thành">Trong đó quá hạn</th><th class="r">Đang thực hiện</th><th class="r">Trễ hạn</th></tr></thead><tbody>${
    rows.length ? rows.map(r => `<tr><td>${e(r.name)}</td><td class="r">${num(r.total)}</td><td class="r">${num(r.done)}</td><td class="r">${num(r.doneLate || 0)}</td><td class="r">${num(r.open)}</td><td class="r">${num(r.late)}</td></tr>`).join('') : '<tr><td colspan="6" class="empty">Không có nhiệm vụ nào có hạn trong kỳ này</td></tr>'}</tbody></table></div></section>`;
  async function load() {
    const body = $('rpBody');
    try {
      const R = await api.req('GET', '/api/reports/summary?' + qs()), t = R.tasks;
      body.innerHTML = `<h2 class="rp-title">${e(R.period.label)}</h2>
        <div class="kpi-grid">${kpi('Nhiệm vụ có hạn trong kỳ', t.due)}${kpi('Hoàn thành', t.done, 'success')}${kpi('Trong đó hoàn thành quá hạn', t.doneLate || 0, 'warning')}${kpi('Đang thực hiện (còn hạn)', t.open, 'highlight')}${kpi('Trễ hạn', t.late, 'danger')}${kpi('Tồn quá hạn từ trước kỳ', t.backlog, 'warning')}${kpi('Cuộc họp trong kỳ', R.meetings.total)}</div>
        ${table('Theo phòng / đơn vị', R.byDept)}${table('Theo mức ưu tiên', R.byPriority)}${table('Theo danh mục', R.byField)}
        <section class="rp-block"><h3>Nhiệm vụ tồn quá hạn <small class="muted-s">(chưa xong, hạn trước kỳ — tối đa 60)</small></h3><div class="table-wrap"><table><thead><tr><th>Nhiệm vụ</th><th>Phòng</th><th>Hạn</th><th class="r">Quá hạn (ngày)</th></tr></thead><tbody>${
          R.backlog.length ? R.backlog.map(b => `<tr><td><a href="tasks.html?task=${b.id}">${e(b.task)}</a></td><td>${e(b.dept)}</td><td>${dmy(b.deadline)}</td><td class="r">${b.days}</td></tr>`).join('') : '<tr><td colspan="4" class="empty">Không có nhiệm vụ tồn quá hạn</td></tr>'}</tbody></table></div></section>`;
      Utils.showError('');
    } catch (err) { body.innerHTML = `<div class="muted-s" style="padding:30px;text-align:center">${e(err.message)}</div>`; }
  }
  async function download(format) {
    try {
      const res = await api.req('GET', `/api/reports/export?${qs()}&format=${format}`, null, true), m = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || ''), a = document.createElement('a');
      a.href = URL.createObjectURL(await res.blob()); a.download = m ? m[1] : `bao-cao.${format}`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (err) { Utils.showError('Không xuất được báo cáo: ' + err.message); }
  }
  function init() {
    if (!$('rpBody') || $('rpBody').dataset.init) return; $('rpBody').dataset.init = 1; api = new Api(); e = Utils.esc;
    const t = new Date(), iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    $('rpFrom').value = iso(new Date(t.getFullYear(), t.getMonth(), 1)); $('rpTo').value = iso(t);
    $('rpPeriod').onchange = () => { const c = $('rpPeriod').value === 'custom'; $('rpCustom').hidden = !c; $('rpCustom').style.display = c ? 'inline-flex' : 'none'; load(); };
    ['rpFrom', 'rpTo'].forEach(id => { $(id).onchange = load; });
    $('rpXlsx').onclick = () => download('xlsx'); $('rpDocx').onclick = () => download('docx'); load();
  }
  document.addEventListener('DOMContentLoaded', init); window.addEventListener('spa:page', init);
})();
