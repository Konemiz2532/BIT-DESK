// js/gsearch.js — Tìm kiếm toàn cục trên thanh trên QLCV (Lần 206): nút kính lúp (hoặc Ctrl+K / "/") mở ô tìm, gõ ≥ 2 ký tự (không cần dấu) → kết quả gom theo loại: Nhiệm vụ, Cuộc họp, Phiếu đề nghị, Gói thầu, Tài sản.
// Dữ liệu: GET /api/search?q= (Server/search.js — dùng đúng quy tắc quyền của từng chức năng). ↑ ↓ chọn, Enter mở, Esc đóng.
(() => {
  let box, input, list, timer, seq = 0, flat = [], cur = -1, e = s => s;
  const build = () => {
    box = document.createElement('div'); box.className = 'gs-wrap'; box.hidden = true; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Tìm kiếm toàn cục');
    box.innerHTML = '<div class="gs-box"><div class="gs-in"><i class="fa-solid fa-magnifying-glass"></i><input type="text" autocomplete="off" spellcheck="false" placeholder="Tìm nhiệm vụ, cuộc họp, phiếu, gói thầu, tài sản…" aria-label="Từ khóa tìm kiếm"><button type="button" class="gs-x" aria-label="Đóng"><i class="fa-solid fa-xmark"></i></button></div><div class="gs-list"><p class="gs-hint">Gõ ít nhất 2 ký tự (không cần dấu). Phím tắt: Ctrl+K · ↑ ↓ chọn · Enter mở · Esc đóng.</p></div></div>';
    document.body.append(box); input = box.querySelector('input'); list = box.querySelector('.gs-list');
    box.addEventListener('mousedown', ev => { if (ev.target === box) close(); });
    box.querySelector('.gs-x').onclick = close;
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 220); });
    input.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') return close();
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); if (!flat.length) return; cur = (cur + (ev.key === 'ArrowDown' ? 1 : -1) + flat.length) % flat.length; mark(); }
      if (ev.key === 'Enter' && flat[cur >= 0 ? cur : 0]) location.href = flat[cur >= 0 ? cur : 0].link;
    });
  };
  const mark = () => list.querySelectorAll('.gs-item').forEach((a, i) => { a.classList.toggle('on', i === cur); if (i === cur) a.scrollIntoView({ block: 'nearest' }); });
  async function run() {
    const q = input.value.trim(), my = ++seq;
    if (q.length < 2) { flat = []; cur = -1; list.innerHTML = '<p class="gs-hint">Gõ ít nhất 2 ký tự (không cần dấu).</p>'; return; }
    list.innerHTML = '<p class="gs-hint"><i class="fa-solid fa-spinner fa-spin"></i> Đang tìm…</p>';
    try {
      const r = await new Api().req('GET', '/api/search?q=' + encodeURIComponent(q)); if (my !== seq) return;
      flat = []; cur = -1;
      list.innerHTML = r.groups.length ? r.groups.map(g => `<section><h4><i class="fa-solid ${g.icon}"></i> ${g.label} <small>${g.total > g.items.length ? `${g.items.length}/${g.total}` : g.total}</small></h4>${g.items.map(it => { flat.push(it); return `<a class="gs-item" href="${e(it.link)}"><b>${e(it.title)}</b>${it.sub ? `<small>${e(it.sub)}</small>` : ''}</a>`; }).join('')}</section>`).join('')
        : `<p class="gs-hint">Không có kết quả cho "${e(q)}" trong phạm vi bạn được xem.</p>`;
    } catch (err) { if (my === seq) list.innerHTML = `<p class="gs-hint">${e(err.message)}</p>`; }
  }
  function open() { if (!box) build(); box.hidden = false; input.value = ''; flat = []; cur = -1; list.innerHTML = '<p class="gs-hint">Gõ ít nhất 2 ký tự (không cần dấu). Phím tắt: Ctrl+K · ↑ ↓ chọn · Enter mở · Esc đóng.</p>'; input.focus(); }
  function close() { if (box) box.hidden = true; }
  document.addEventListener('DOMContentLoaded', () => {
    e = Utils.esc; const b = document.getElementById('btnSearch'); if (b) b.addEventListener('click', ev => { ev.stopPropagation(); open(); });
    document.addEventListener('keydown', ev => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((ev.target || {}).tagName) || (ev.target || {}).isContentEditable;
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') { ev.preventDefault(); open(); }
      else if (ev.key === '/' && !typing && !document.querySelector('dialog[open]')) { ev.preventDefault(); open(); }
    });
  });
})();
