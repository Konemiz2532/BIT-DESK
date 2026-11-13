// js/switcher.js — nút chuyển chức năng dùng chung 3 giao diện QLCV / QLTS / QLCT (Lần 228, theo mẫu thiết kế "Nút chuyển chức năng").
// Cách dùng: sau khi biết người dùng (kết quả /api/auth/me), gọi  Switcher.mount('qlcv' | 'qlts' | 'qlct', user).
// Hiện 2 lối vào cùng lúc: A = menu thả ở đầu thanh bên (máy tính), B = lưới 9 chấm ở thanh trên (mọi màn hình). Chỉ liệt kê chức năng người dùng được dùng;
// còn một chức năng thì không dựng gì (giữ nguyên giao diện cũ). Phím tắt Alt+1 / Alt+2 / Alt+3. Thêm chức năng mới: thêm một dòng vào FEATURES (+ màu ở switcher.css).
(() => {
  const SV = {
    qlts: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    qlcv: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6h12M9 12h12M9 18h12M3 6h2M3 12h2M3 18h2"/></svg>',
    qlct: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="13" rx="3"/><path d="M16 12.5h2"/></svg>',
    grid: '<svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="5" cy="5" r="2"/><circle cx="5" cy="12" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="19" cy="12" r="2"/><circle cx="19" cy="19" r="2"/></svg>',
    chev: '<svg class="sw-chev" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M6 15l6-6 6 6"/></svg>',
    ck: '<svg class="sw-ck" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>',
  };
  const FEATURES = [
    { id: 'qlcv', name: 'Quản lý công việc', sub: 'Nhiệm vụ, họp, đấu thầu', href: 'index.html', key: '1', ok: u => !u.finOnly },
    { id: 'qlts', name: 'Quản lý tài sản', sub: 'Chữ ký số, thiết bị, tài sản', href: 'taisan.html', key: '2', ok: u => !!u.qlts && u.qltsOn !== false && !u.finOnly },
    { id: 'qlct', name: 'Quản lý chi tiêu', sub: 'Thu chi, ngân sách, tiết kiệm', href: 'chitieu.html', key: '3', ok: u => !!u.fin },
  ];
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  let list = [], cur = null, A = null, B = null, pop = null, hooked = false;

  function css() {
    if (document.querySelector('link[data-sw]')) return;
    const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'css/switcher.css'; l.dataset.sw = '1'; document.head.append(l);
  }
  function close() {
    if (A) { A.classList.remove('open'); A.firstElementChild.setAttribute('aria-expanded', 'false'); }
    if (B) { B.classList.remove('open'); B.firstElementChild.setAttribute('aria-expanded', 'false'); }
    if (pop) pop.classList.remove('open');
  }
  const go = f => { if (f.id !== cur) location.href = f.href; else close(); };

  function mountA() {
    const brand = document.querySelector('.app-sidebar a.brand, .fx-side a.fx-brand'); if (!brand) return; const side = brand.parentElement;
    const cl = brand.cloneNode(true), sub = cl.querySelector('h1 span');   // QLCV: dòng nhỏ dưới tên → "Chuyển chức năng"; QLCT / QLTS: thêm dòng đó dưới tên
    if (sub) sub.textContent = 'Chuyển chức năng'; else { const t = cl.querySelector('b'); if (t) t.outerHTML = '<span class="sw-tx">' + t.outerHTML + '<small>Chuyển chức năng</small></span>'; }
    const inner = cl.innerHTML;
    A = document.createElement('div'); A.className = 'sw-a sw-f-' + cur; A.dataset.cur = cur;   // màu theo chế độ sáng / tối như QLCT và QLTS
    A.innerHTML = `<button type="button" class="sw-a-btn ${esc(brand.className)}" aria-haspopup="menu" aria-expanded="false" aria-label="Chuyển chức năng">${inner}${SV.chev}</button>
      <div class="sw-a-pop" role="menu">${list.map(f => `<a class="sw-a-it sw-f-${f.id}${f.id === cur ? ' cur' : ''}" role="menuitem" href="${f.href}" data-f="${f.id}"${f.id === cur ? ' aria-current="page"' : ''}><span class="sw-tile">${SV[f.id]}</span><span class="sw-tx"><b>${esc(f.name)}</b><small>${esc(f.sub)}</small></span>${f.id === cur ? SV.ck : `<kbd>Alt ${f.key}</kbd>`}</a>`).join('')}
        <div class="sw-a-soon">Sắp có: Quản lý hệ thống thông tin</div></div>`;
    brand.after(A); brand.classList.add('sw-brand-off');   // khối logo + tên CHÍNH LÀ nút chuyển chức năng: bản sao của nó nằm trong nút, bản gốc ẩn đi (điện thoại hiện lại)
    const btn = A.firstElementChild;
    btn.onclick = ev => { ev.stopPropagation(); const on = !A.classList.contains('open'); close(); A.classList.toggle('open', on); btn.setAttribute('aria-expanded', on); if (on) A.querySelector('.cur, .sw-a-it').focus(); };
    A.querySelector('.sw-a-pop').addEventListener('click', ev => { const a = ev.target.closest('.sw-a-it'); if (!a) return; ev.preventDefault(); go(list.find(f => f.id === a.dataset.f)); });
    A.addEventListener('keydown', ev => {   // ↑ ↓ di chuyển giữa các mục, Esc đóng
      if (!A.classList.contains('open') || !['ArrowDown', 'ArrowUp'].includes(ev.key)) return; ev.preventDefault();
      const its = [...A.querySelectorAll('.sw-a-it')], i = its.indexOf(document.activeElement); its[(i + (ev.key === 'ArrowDown' ? 1 : -1) + its.length) % its.length].focus();
    });
  }

  function mountB() {
    const bar = document.querySelector('.header-right, .fx-top-r'); if (!bar) return;
    B = document.createElement('div'); B.className = 'sw-b sw-f-' + cur;
    B.innerHTML = `<button type="button" class="sw-b-btn" title="Chuyển chức năng" aria-label="Chuyển chức năng" aria-haspopup="menu" aria-expanded="false">${SV.grid}</button>`;
    // vị trí: trước ô Tin nhắn nếu có; QLCT: trước nút bánh răng điện thoại; không thì đầu nhóm nút bên phải
    const before = bar.querySelector('#btnChat') || bar.querySelector('#fxGearWrap');
    before ? before.before(B) : bar.prepend(B);
    pop = document.createElement('div'); pop.className = 'sw-b-pop sw-f-' + cur; pop.dataset.cur = cur;   // popup nằm ngoài khung topbar → tự mang màu chức năng đang mở pop.setAttribute('role', 'menu'); pop.style.setProperty('--n', Math.min(3, list.length));
    pop.innerHTML = list.map(f => `<a class="sw-b-it sw-f-${f.id}${f.id === cur ? ' cur' : ''}" role="menuitem" href="${f.href}" data-f="${f.id}"${f.id === cur ? ' aria-current="page"' : ''}><span class="sw-tile">${SV[f.id]}</span>${esc(f.name)}</a>`).join('');
    document.body.append(pop);
    const btn = B.firstElementChild;
    btn.onclick = ev => {
      ev.stopPropagation(); const on = !pop.classList.contains('open'); close(); if (!on) return;
      ['chatMenu', 'noticeMenu', 'accountMenu'].forEach(id => { const m = document.getElementById(id); if (m) m.hidden = true; });   // chỉ mở một bảng xổ xuống
      const r = btn.getBoundingClientRect(), w = Math.min(300, innerWidth - 24);
      pop.style.top = r.bottom + 8 + 'px'; pop.style.left = Math.max(12, Math.min(r.right - w, innerWidth - w - 12)) + 'px';
      pop.classList.add('open'); B.classList.add('open'); btn.setAttribute('aria-expanded', 'true'); (pop.querySelector('.cur') || pop.firstElementChild).focus();
    };
    pop.addEventListener('click', ev => { const a = ev.target.closest('.sw-b-it'); if (!a) return; ev.preventDefault(); go(list.find(f => f.id === a.dataset.f)); });
    pop.addEventListener('keydown', ev => {
      if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(ev.key)) return; ev.preventDefault();
      const its = [...pop.querySelectorAll('.sw-b-it')], i = its.indexOf(document.activeElement), d = ev.key === 'ArrowRight' || ev.key === 'ArrowDown' ? 1 : -1; its[(i + d + its.length) % its.length].focus();
    });
  }

  function hook() {
    if (hooked) return; hooked = true;
    document.addEventListener('click', ev => { if (!ev.target.closest('.sw-a, .sw-b-pop, .sw-b')) close(); });
    window.addEventListener('resize', close); window.addEventListener('scroll', close, true);
    document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') { close(); return; }
      if (ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && /^[1-9]$/.test(ev.key)) { const f = list.find(x => x.key === ev.key); if (f && f.id !== cur) { ev.preventDefault(); location.href = f.href; } }
    });
  }

  window.Switcher = {
    close,
    /** cur = chức năng đang mở; u = user của /api/auth/me (fin, qlts, qltsOn, finOnly). Gọi lại được: dựng lại từ đầu */
    mount(c, u) {
      u = u || {}; cur = c;
      [A, B, pop].forEach(x => x && x.remove()); A = B = pop = null;
      list = FEATURES.filter(f => f.id === c || f.ok(u));
      if (list.length < 2) { window.dispatchEvent(new Event('switcher-ready')); return; }   // chỉ một chức năng: không cần nút chuyển
      css(); mountA(); mountB(); hook(); window.dispatchEvent(new Event('switcher-ready'));
    },
  };
})();
