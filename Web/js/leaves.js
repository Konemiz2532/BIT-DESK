// js/leaves.js — trang QLCV › ĐƠN TỪ (Lần 366, QLNS đợt 1a). Hai tab "Của tôi" (quỹ phép + đơn đã gửi) và "Chờ tôi duyệt" (nút Đồng ý / Từ chối / Ký số ngay trên thẻ);
// người quản lý nhân sự / lãnh đạo thêm tab "Tất cả". Mở từ thông báo: leaves.html?id=<đơn> → mở chi tiết. Dùng chung js/hr-req.js (cùng hàm duyệt với tin nhắn và tab QLNS).
window.PageInit = api => {
  const $ = id => document.getElementById(id), { esc, call, fmtN } = HrReq;
  let meta = null, tab = 'mine', items = [], dead = false, todoN = 0;
  const TABS = () => [['mine', 'Của tôi'], ['todo', 'Chờ tôi duyệt'], ...(meta && (meta.isHr || meta.isLead) ? [['all', 'Tất cả']] : [])].filter(t => !(meta.root && t[0] === 'mine'));

  const drawTabs = () => {
    $('lvTabs').innerHTML = TABS().map(([k, l]) => `<button type="button" class="lv-tab${k === tab ? ' on' : ''}${k === 'todo' && todoN ? ' warn' : ''}" role="tab" aria-selected="${k === tab}" data-tab="${k}">${l}${k === 'todo' ? ` <b>${todoN}</b>` : ''}</button>`).join('');
    $('lvAdd').hidden = $('lvTrip').hidden = $('lvOt').hidden = !!meta.root;
  };
  const drawBal = () => {
    const b = meta.balance, box = $('lvBal'); box.innerHTML = '';
    if (tab !== 'mine' || !b) { $('lvLedger').innerHTML = ''; return; }
    const cur = b.rows.find(r => r.year === b.year) || { grant: 0, use: 0, restore: 0, adjust: 0 };
    box.innerHTML = `<div class="lv-k main"><small>Phép năm ${b.year} còn</small><b>${fmtN(b.free)} <i>ngày</i></b></div>
      <div class="lv-k"><small>Được cấp năm ${b.year}</small><b>${fmtN(cur.grant + cur.adjust)} <i>ngày</i></b></div>
      <div class="lv-k"><small>Đã nghỉ</small><b>${fmtN(-(cur.use + cur.restore))} <i>ngày</i></b></div>
      <div class="lv-k"><small>Đang chờ duyệt</small><b>${fmtN(b.pending)} <i>ngày</i></b></div>`;
  };
  const drawLedger = async () => {
    const box = $('lvLedger'); if (tab !== 'mine' || !meta.balance) { box.innerHTML = ''; return; }
    box.innerHTML = '<details class="lv-ledger"><summary>Sổ phép năm (mỗi lần cấp / trừ / hoàn một dòng)</summary><div data-led>Đang tải…</div></details>';
    box.querySelector('details').addEventListener('toggle', async ev => {
      if (!ev.target.open || ev.target.dataset.done) return; ev.target.dataset.done = 1;
      try { const r = await call('GET', '/api/hr/leave/balance'); const K = { grant: 'Cấp', use: 'Trừ', restore: 'Hoàn', expire: 'Hết hạn', adjust: 'Điều chỉnh' };
        box.querySelector('[data-led]').innerHTML = r.ledger.length ? `<table>${r.ledger.map(x => `<tr><td>${new Date(x.at).toLocaleDateString('vi-VN')}</td><td>${esc(K[x.kind] || x.kind)} · năm ${x.year}${x.note ? ' — ' + esc(x.note) : ''}${x.by ? ' <small>(' + esc(x.by) + ')</small>' : ''}</td><td>${x.days > 0 ? '+' : ''}${fmtN(x.days)}</td></tr>`).join('')}</table>` : 'Chưa có dòng nào.';
      } catch (e) { box.querySelector('[data-led]').textContent = e.message; }
    });
  };
  const drawList = () => {
    const empty = { mine: 'Bạn chưa có đơn nào. Bấm "Xin nghỉ phép" để gửi đơn.', todo: 'Không có đơn nào đang chờ bạn duyệt.', all: 'Chưa có đơn nào.' }[tab];
    $('lvList').innerHTML = items.length ? items.map(c => HrReq.card(c, '', { open: true })).join('') : `<div class="lv-empty">${empty}</div>`;
  };
  const load = async () => {
    try {
      meta = await call('GET', '/api/hr/requests/meta'); todoN = meta.todo; window.dispatchEvent(new Event('hr-todo'));
      if (!TABS().some(t => t[0] === tab)) tab = TABS()[0][0];
      const r = await call('GET', `/api/hr/requests?scope=${tab}&limit=200`); if (dead) return; items = r.items;
      drawTabs(); drawBal(); drawList(); if (!$('lvLedger').firstChild) drawLedger(); Utils.showError('');
    } catch (e) {
      if (dead) return; $('lvList').innerHTML = `<div class="lv-empty">${esc(e.status === 403 ? 'Quản lý nhân sự chưa được bật cho đơn vị của bạn, hoặc tài khoản chưa thuộc đơn vị nào.' : e.message)}</div>`; $('lvAdd').hidden = $('lvTrip').hidden = $('lvOt').hidden = true; $('lvTabs').innerHTML = '';
    }
  };
  document.addEventListener('click', async ev => {
    if (dead || !$('page-leaves')) return;
    const t = ev.target.closest('.lv-tab'); if (t) { tab = t.dataset.tab; $('lvLedger').innerHTML = ''; return load(); }
    if (ev.target.closest('#lvAdd')) return HrReq.leaveForm({ onSaved: () => { tab = 'mine'; $('lvLedger').innerHTML = ''; load(); } }).catch(e => Dlg.alert(e.message));
    if (ev.target.closest('#lvOt')) return HrReq.otForm({ onSaved: () => { tab = 'mine'; $('lvLedger').innerHTML = ''; load(); } }).catch(e => Dlg.alert(e.message));
    if (ev.target.closest('#lvTrip')) return HrReq.tripForm({ onSaved: () => { tab = 'mine'; $('lvLedger').innerHTML = ''; load(); } });
    const o = ev.target.closest('[data-open]'); if (o) return HrReq.open(+o.dataset.open, () => { $('lvLedger').innerHTML = ''; load(); }).catch(e => Dlg.alert(e.message));
    const b = ev.target.closest('button[data-hq]'); if (!b || !b.closest('#lvList')) return;
    b.disabled = true; try { const n = await HrReq.act(b); if (n) { Utils.toast(n.status === 'approved' ? 'Đã duyệt đơn' : n.status === 'rejected' ? 'Đã từ chối đơn' : 'Đã cập nhật đơn'); load(); } else b.disabled = false; } catch (e) { b.disabled = false; Dlg.alert(e.message); }
  });
  const iv = setInterval(() => { if (!dead && !document.querySelector('dialog[open]')) load(); }, 30000);
  window.RefreshHooks && window.RefreshHooks.push(load);
  const q = new URLSearchParams(location.search), oid = +q.get('id') || 0;
  load().then(() => { if (oid) HrReq.open(oid, load).catch(() => {}); });
  return { dispose() { dead = true; clearInterval(iv); } };
};
