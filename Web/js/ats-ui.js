// js/ats-ui.js — thành phần dùng chung của Quản lý tài sản (QLTS, Lần 196): gọi máy chủ, admin_key, thông báo, hộp thoại, ô chọn / ô ngày / gợi ý TỰ VẼ.
// Quy ước người dùng chốt (DESIGN-qlts 13c.4): KHÔNG dùng thành phần mặc định của trình duyệt — <select> ẩn làm nguồn giá trị + sự kiện change, nút + danh sách riêng;
// ô ngày là ô nhập dd/mm/yyyy + biểu tượng lịch (bảng lịch tự vẽ); chọn tệp bằng vùng kéo thả + nút. Giao diện lấy khung .fx-* của QLCT (fin.css) + màu body.ats (skin.css).
window.UI = (() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const two = n => String(n).padStart(2, '0');

  // ===== Gọi máy chủ =====
  async function req(method, url, body, raw, retried) {
    const bin = !!body && body.byteLength !== undefined;
    const r = await fetch(url, { method, cache: 'no-store', headers: { 'X-Requested-With': 'qlcv', 'Content-Type': bin ? 'application/octet-stream' : 'application/json' }, body: bin ? body : body ? JSON.stringify(body) : undefined });
    if (r.status === 401) { location.href = 'login.html?expired=1'; return new Promise(() => {}); }
    if (r.ok && raw) return r;
    const d = await r.json().catch(() => ({}));
    if (r.status === 403 && d.code === 'MUST_CHANGE_PASSWORD') { location.href = 'change-password.html?next=taisan.html'; return new Promise(() => {}); }
    if (r.status === 403 && d.code === 'FEATURE_OFF') { location.href = 'index.html'; return new Promise(() => {}); }
    if (r.status === 403 && d.code === 'KEY_REQUIRED' && !retried) {   // cần admin_key (mật khẩu thiết bị, import, biên bản) → hỏi rồi thử lại một lần
      if (await Gate.prompt()) return req(method, url, body, raw, true);
      throw new Error('Cần nhập admin_key để thực hiện thao tác này.');
    }
    if (!r.ok) throw Object.assign(new Error(d.error || `Lỗi máy chủ (${r.status})`), { code: d.code, status: r.status });
    return d;
  }

  // ===== Thông báo nhỏ =====
  function toast(msg, kind) {
    const t = $('fxToast'); t.textContent = msg; t.classList.toggle('err', kind === 'err'); t.classList.add('show');
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), kind === 'err' ? 5000 : 2600);
  }

  // ===== Hộp thoại =====
  const dlg = $('fxDlg');
  const closeNow = HTMLDialogElement.prototype.close.bind(dlg);
  dlg.close = () => { if (!dlg.open || dlg._t) return; if (REDUCE) return closeNow(); dlg.classList.add('fx-out'); dlg._t = setTimeout(() => { dlg._t = 0; dlg.classList.remove('fx-out'); closeNow(); }, 170); };
  /** Mở hộp thoại chính; trả về phần thân (.fx-dlg-b). o: { wide, cls } */
  function openDlg(title, body, o = {}) {
    if (dlg._t) { clearTimeout(dlg._t); dlg._t = 0; dlg.classList.remove('fx-out'); }
    dlg.className = 'fx-dlg' + (o.wide ? ' wide' : '') + (o.cls ? ' ' + o.cls : '');
    dlg.innerHTML = `<div class="fx-dlg-h"><button type="button" class="fx-ibtn m-only" data-close aria-label="Quay lại"><i class="fa-solid fa-chevron-left"></i></button><h3>${esc(title)}</h3>`
      + `<button type="button" class="fx-ibtn fx-x" data-close aria-label="Đóng"><i class="fa-solid fa-xmark"></i></button></div><div class="fx-dlg-b">${body}</div>`;
    dlg.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => dlg.close(); });
    if (!dlg.open) dlg.showModal();
    const b = dlg.querySelector('.fx-dlg-b'); enhance(b); return b;
  }
  /** Hỏi xác nhận / báo lỗi (thay confirm / alert của trình duyệt) */
  function ask(msg, o = {}) {
    return new Promise(res => {
      const d = document.createElement('dialog'); d.className = 'fx-dlg'; d.style.width = 'min(440px, 92vw)';
      d.innerHTML = `<div class="fx-dlg-h"><h3>${esc(o.title || (o.alert ? 'Thông báo' : 'Xác nhận'))}</h3></div><div class="fx-dlg-b"><p>${esc(msg)}</p>`
        + (o.prompt ? `<textarea class="fx-in as-ta" rows="2" maxlength="500" placeholder="${esc(o.placeholder || '')}" style="margin-top:12px;height:auto;padding:10px 14px"></textarea>` : '')
        + `<div class="fx-form-acts">${o.alert ? '' : '<button type="button" class="fx-btn big" data-no>Hủy</button>'}<button type="button" class="fx-btn big ${o.danger ? 'danger' : 'pri'}" data-yes>${esc(o.ok || (o.alert ? 'Đóng' : 'Đồng ý'))}</button></div></div>`;
      document.body.append(d); let out = o.prompt ? null : false; const ta = d.querySelector('textarea');
      d.querySelector('[data-no]')?.addEventListener('click', () => d.close());
      d.querySelector('[data-yes]').addEventListener('click', () => { out = o.prompt ? ta.value.trim() : true; d.close(); });
      d.addEventListener('close', () => { d.remove(); res(o.alert ? undefined : out); });
      d.showModal(); (ta || d.querySelector('[data-yes]')).focus();
    });
  }

  // ===== admin_key (mở khóa mật khẩu thiết bị chữ ký số) =====
  const Gate = {
    until: 0, timer: null,
    sync(ms) { this.until = ms > 0 ? Date.now() + ms : 0; clearTimeout(this.timer); if (ms > 0) this.timer = setTimeout(() => { this.sync(0); window.dispatchEvent(new Event('gate-change')); }, ms + 500); },
    remain() { const s = Math.max(0, Math.round((this.until - Date.now()) / 1000)); return `${Math.floor(s / 60)}:${two(s % 60)}`; },
    async lock() { await req('POST', '/api/auth/lock', {}); this.sync(0); window.dispatchEvent(new Event('gate-change')); },
    prompt() {
      return new Promise(resolve => {
        const d = document.createElement('dialog'); d.className = 'fx-dlg'; d.style.width = 'min(440px, 92vw)';
        d.innerHTML = `<div class="fx-dlg-h"><h3><i class="fa-solid fa-user-shield"></i> Nhập admin_key</h3></div><div class="fx-dlg-b"><form>
          <p>admin_key do quản trị viên cấp riêng cho tài khoản của bạn, chỉ dùng được một lần. Sau khi mở khóa, mật khẩu thiết bị hiện trong một khoảng thời gian rồi tự khóa lại.</p>
          <label class="fx-lbl" for="gateKey">admin_key</label><input id="gateKey" class="fx-in" name="key" type="password" autocomplete="off" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX" maxlength="40" required>
          <div class="fx-err" role="alert"></div><div class="fx-form-acts"><button type="button" class="fx-btn big" data-no>Hủy</button><button class="fx-btn big pri"><i class="fa-solid fa-lock-open"></i> Mở khóa</button></div></form></div>`;
        document.body.append(d); let ok = false; const err = d.querySelector('.fx-err'), inp = d.querySelector('input'), go = d.querySelector('form .pri');
        d.querySelector('[data-no]').onclick = () => d.close();
        d.addEventListener('close', () => { d.remove(); resolve(ok); });
        d.querySelector('form').onsubmit = async ev => {
          ev.preventDefault(); err.textContent = ''; go.disabled = true;
          try { const r = await req('POST', '/api/auth/unlock', { key: inp.value }); ok = true; Gate.sync(r.unlockMs); toast(`Đã mở khóa mật khẩu thiết bị trong ${Math.round(r.unlockMs / 60000)} phút`); window.dispatchEvent(new Event('gate-change')); d.close(); }
          catch (e) { err.textContent = e.message; inp.select(); go.disabled = false; }
        };
        d.showModal(); inp.focus();
      });
    }
  };

  // ===== Ô chọn tự vẽ (sao chép mẫu của fin.js enhanceSelects) =====
  let ddClose = null;
  /** Gắn ô chọn tự vẽ cho mọi <select> chưa gắn trong root. Lớp: .fx-sel → viền hộp; .as-cell → viên thuốc nhỏ trong bảng; còn lại: chữ trơn */
  function enhance(root) {
    root.querySelectorAll('select:not([data-dd])').forEach(sel => {
      sel.dataset.dd = 1;
      const w = document.createElement('span'), b = document.createElement('button'), kind = sel.classList.contains('as-cell') ? 'cell' : sel.classList.contains('fx-sel') || sel.classList.contains('fx-in') ? 'boxed' : 'plain';
      w.className = 'fx-dd ' + kind + (sel.classList.contains('fx-in') ? ' full' : '');
      b.type = 'button'; b.className = 'fx-dd-btn'; b.setAttribute('aria-haspopup', 'listbox'); b.setAttribute('aria-label', sel.getAttribute('aria-label') || '');
      const label = () => {
        const o = sel.options[sel.selectedIndex]; b.innerHTML = `<span>${esc(o ? o.textContent : '')}</span><i class="fa-solid fa-chevron-down"></i>`;
        if (kind === 'cell') { b.dataset.tone = sel.dataset.tone || ''; b.title = o ? o.textContent : ''; }
        b.classList.toggle('empty', !sel.value);
      };
      sel.hidden = true; sel.before(w); w.append(b, sel); label(); sel._label = label;
      b.onclick = () => { const was = ddClose; if (was) was(); if (!was || was.btn !== b) openDD(sel, b, label); };
      b.disabled = sel.disabled;
    });
  }
  /** Gọi sau khi đổi giá trị / danh sách option của <select> bằng mã */
  const refresh = sel => { if (sel._label) sel._label(); const b = sel.parentNode.querySelector('.fx-dd-btn'); if (b) b.disabled = sel.disabled; };
  function openDD(sel, b, label) {
    const mobile = matchMedia('(max-width: 860px)').matches, scrim = document.createElement('div'), m = document.createElement('div');
    scrim.className = 'fx-ddscrim' + (mobile ? ' m' : ''); m.className = 'fx-ddm' + (mobile ? ' sheet' : ''); m.setAttribute('role', 'listbox');
    m.innerHTML = (mobile ? `<div class="fx-grip"></div><div class="fx-ddt">${esc(sel.getAttribute('aria-label') || '')}</div>` : '')
      + [...sel.options].map((o, i) => `<button type="button" role="option" data-i="${i}" class="${i === sel.selectedIndex ? 'on' : ''}"><span>${esc(o.textContent)}</span><i class="fa-solid fa-check"></i></button>`).join('');
    (sel.closest('dialog[open]') || document.body).append(scrim, m); b.classList.add('open'); b.setAttribute('aria-expanded', 'true');
    if (!mobile) {
      const r = b.getBoundingClientRect(); m.style.minWidth = Math.max(r.width, 180) + 'px';
      const h = m.offsetHeight, w = m.offsetWidth, below = innerHeight - r.bottom, up = below < h + 16 && r.top > below;
      m.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px'; m.style.top = (up ? Math.max(8, r.top - h - 6) : r.bottom + 6) + 'px'; if (up) m.classList.add('up');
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
      ev.preventDefault(); const it = [...m.querySelectorAll('button')], i = it.indexOf(document.activeElement); it[(i + (ev.key === 'ArrowDown' ? 1 : -1) + it.length) % it.length].focus();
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
  /** <option> từ danh sách chuỗi (giữ giá trị hiện tại dù không còn trong danh sách) */
  const opts = (list, cur, blank) => (blank != null ? `<option value="">${esc(blank)}</option>` : '') + [...new Set([...list, cur].filter(Boolean))].map(o => `<option${o === cur ? ' selected' : ''}>${esc(o)}</option>`).join('');

  // ===== Ô ngày dd/mm/yyyy + lịch tự vẽ =====
  const isoOf = (y, m, d) => `${y}-${two(m)}-${two(d)}`;
  const vn = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
  /** 'dd/mm/yyyy' → 'yyyy-mm-dd' ('' nếu trống; null nếu sai) */
  const toIso = s => {
    s = String(s || '').trim(); if (!s) return '';
    const m = /^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/.exec(s); if (!m) return null;
    const d = +m[1], mo = +m[2], y = +m[3], t = new Date(y, mo - 1, d);
    return t.getFullYear() === y && t.getMonth() === mo - 1 && t.getDate() === d ? isoOf(y, mo, d) : null;
  };
  let calClose = null;
  /** Dựng ô ngày: trả HTML; sau khi chèn vào trang gọi dateInit(root) */
  const dateField = (name, iso, label) => `<label class="as-f"><span class="fx-lbl">${esc(label)}</span><span class="as-dt"><input class="fx-in" name="${esc(name)}" data-date inputmode="numeric" placeholder="dd/mm/yyyy" maxlength="10" autocomplete="off" value="${esc(vn(iso))}">`
    + `<button type="button" class="as-dt-b" aria-label="Chọn ngày từ lịch" tabindex="-1"><i class="fa-regular fa-calendar"></i></button></span></label>`;
  function dateInit(root) {
    root.querySelectorAll('input[data-date]:not([data-ready])').forEach(inp => {
      inp.dataset.ready = 1;
      inp.addEventListener('input', () => {   // tự chèn dấu / khi gõ số
        const dg = inp.value.replace(/\D/g, '').slice(0, 8); inp.value = dg.length > 4 ? `${dg.slice(0, 2)}/${dg.slice(2, 4)}/${dg.slice(4)}` : dg.length > 2 ? `${dg.slice(0, 2)}/${dg.slice(2)}` : dg;
        inp.classList.remove('bad');
      });
      inp.addEventListener('blur', () => inp.classList.toggle('bad', toIso(inp.value) === null));
      inp.parentNode.querySelector('.as-dt-b').onclick = () => openCal(inp);
    });
  }
  const MONTHS = ['Tháng 1', 'Tháng 2', 'Tháng 3', 'Tháng 4', 'Tháng 5', 'Tháng 6', 'Tháng 7', 'Tháng 8', 'Tháng 9', 'Tháng 10', 'Tháng 11', 'Tháng 12'];
  function openCal(inp) {
    if (calClose) calClose();
    const cur = toIso(inp.value) || '', base = cur ? new Date(cur + 'T00:00') : new Date(); let y = base.getFullYear(), mo = base.getMonth();
    const pop = document.createElement('div'), scrim = document.createElement('div'); pop.className = 'as-cal'; scrim.className = 'fx-ddscrim';
    const draw = () => {
      const first = new Date(y, mo, 1), lead = (first.getDay() + 6) % 7, days = new Date(y, mo + 1, 0).getDate(), td = isoOf(new Date().getFullYear(), new Date().getMonth() + 1, new Date().getDate());
      pop.innerHTML = `<div class="as-cal-h"><button type="button" data-n="-1" aria-label="Tháng trước"><i class="fa-solid fa-chevron-left"></i></button><b>${MONTHS[mo]}, ${y}</b><button type="button" data-n="1" aria-label="Tháng sau"><i class="fa-solid fa-chevron-right"></i></button></div>`
        + `<div class="as-cal-g">${['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map(x => `<i>${x}</i>`).join('')}${'<span></span>'.repeat(lead)}`
        + Array.from({ length: days }, (_, i) => { const iso = isoOf(y, mo + 1, i + 1); return `<button type="button" data-d="${iso}" class="${iso === cur ? 'sel' : ''}${iso === td ? ' today' : ''}">${i + 1}</button>`; }).join('')
        + `</div><div class="as-cal-f"><button type="button" data-today>Hôm nay</button><button type="button" data-clear>Xóa ngày</button></div>`;
    };
    draw(); (inp.closest('dialog[open]') || document.body).append(scrim, pop);
    const r = inp.getBoundingClientRect(), h = pop.offsetHeight, w = pop.offsetWidth, up = innerHeight - r.bottom < h + 12 && r.top > h + 12;
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px'; pop.style.top = (up ? r.top - h - 6 : r.bottom + 6) + 'px';
    const close = () => { calClose = null; pop.remove(); scrim.remove(); document.removeEventListener('keydown', key, true); removeEventListener('resize', close); };
    const key = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } };
    calClose = close; scrim.onclick = close; document.addEventListener('keydown', key, true); addEventListener('resize', close);
    const set = iso => { inp.value = vn(iso); inp.classList.remove('bad'); inp.dispatchEvent(new Event('change', { bubbles: true })); close(); inp.focus(); };
    pop.onclick = ev => {
      const n = ev.target.closest('[data-n]'), d = ev.target.closest('[data-d]');
      if (n) { mo += +n.dataset.n; if (mo < 0) { mo = 11; y--; } if (mo > 11) { mo = 0; y++; } draw(); }
      else if (d) set(d.dataset.d);
      else if (ev.target.closest('[data-today]')) { const t = new Date(); set(isoOf(t.getFullYear(), t.getMonth() + 1, t.getDate())); }
      else if (ev.target.closest('[data-clear]')) { inp.value = ''; inp.dispatchEvent(new Event('change', { bubbles: true })); close(); }
    };
  }
  /** Đọc mọi ô ngày trong form thành ISO; ô sai → ném lỗi có tên trường */
  function readDates(form, out) {
    form.querySelectorAll('input[data-date]').forEach(i => { const v = toIso(i.value); if (v === null) { i.focus(); throw new Error('Ngày phải có dạng dd/mm/yyyy (vd 25/12/2026).'); } out[i.name] = v; });
    return out;
  }

  // ===== Gợi ý khi gõ (đơn vị quản lý chứng thư) =====
  function suggest(inp, getList, onPick) {
    const box = document.createElement('div'); box.className = 'as-sug'; box.hidden = true; inp.parentNode.style.position = 'relative'; inp.parentNode.append(box);
    const lc = s => String(s).normalize('NFC').toLowerCase();
    const show = () => {
      const q = lc(inp.value.trim()); if (!q) { box.hidden = true; return; }
      const list = getList().filter(n => lc(n).includes(q) && lc(n) !== q).slice(0, 8);
      box.innerHTML = list.map(n => `<button type="button">${esc(n)}</button>`).join(''); box.hidden = !list.length;
    };
    inp.addEventListener('input', show); inp.addEventListener('blur', () => setTimeout(() => { box.hidden = true; }, 150));
    box.addEventListener('mousedown', ev => { const b = ev.target.closest('button'); if (!b) return; ev.preventDefault(); inp.value = b.textContent; box.hidden = true; if (onPick) onPick(); });
  }

  // ===== Vùng thả tệp (không lộ <input type="file">) =====
  function dropZone(zone, onFile, accept) {
    const inp = document.createElement('input'); inp.type = 'file'; inp.hidden = true; if (accept) inp.accept = accept; zone.append(inp);
    zone.querySelector('[data-choose]').onclick = () => inp.click();
    inp.onchange = () => { if (inp.files[0]) onFile(inp.files[0]); inp.value = ''; };
    let depth = 0; const hasFiles = ev => [...(ev.dataTransfer?.types || [])].includes('Files');   // đếm vào/ra các phần tử con để vùng không nhấp nháy
    zone.addEventListener('dragenter', ev => { if (!hasFiles(ev)) return; ev.preventDefault(); depth++; zone.classList.add('over'); });
    zone.addEventListener('dragover', ev => { if (!hasFiles(ev)) return; ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) zone.classList.remove('over'); });
    zone.addEventListener('drop', ev => { ev.preventDefault(); depth = 0; zone.classList.remove('over'); const f = ev.dataTransfer.files[0]; if (f) onFile(f); });
    return inp;
  }

  // ===== Trạng thái: chấm màu + chữ (không chỉ dựa vào màu) =====
  const TONE = {
    ok: ['ĐÃ BÀN GIAO', 'ĐÃ CẤP PHÁT', 'ĐANG SỬ DỤNG'], info: ['ĐANG LƯU TRỮ', 'TRONG KHO', 'ĐÃ NHẬN VỀ'],
    warn: ['CHỜ THU HỒI', 'CHỜ CẤP PHÁT', 'CẦN SỬA', 'ĐANG SỬA / BẢO HÀNH', 'ĐÃ ĐỀ NGHỊ'], bad: ['HỎNG', 'ĐÃ THU HỒI', 'ĐÃ THANH LÝ']
  };
  const tone = s => Object.keys(TONE).find(k => TONE[k].includes(String(s || '').toUpperCase())) || 'grey';
  const pill = s => s ? `<span class="as-st ${tone(s)}">${esc(s)}</span>` : '<span class="mut">—</span>';
  const when = t => { if (!t) return ''; const d = new Date(t); return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`; };
  const num = n => Math.round(+n || 0).toLocaleString('vi-VN');

  /** Thanh phân trang (số trang) vào nav */
  function pager(nav, page, pages, go) {
    if (pages <= 1) { nav.innerHTML = ''; return; }
    const set = new Set([1, pages, page, page - 1, page + 1, page - 2, page + 2].filter(p => p >= 1 && p <= pages)); let last = 0, h = '';
    h += `<button type="button" data-p="${page - 1}" ${page === 1 ? 'disabled' : ''} aria-label="Trang trước">‹</button>`;
    [...set].sort((a, b) => a - b).forEach(p => { if (p - last > 1) h += '<span>…</span>'; h += `<button type="button" data-p="${p}" class="${p === page ? 'on' : ''}">${p}</button>`; last = p; });
    h += `<button type="button" data-p="${page + 1}" ${page === pages ? 'disabled' : ''} aria-label="Trang sau">›</button>`;
    nav.innerHTML = h; nav.onclick = ev => { const b = ev.target.closest('button[data-p]'); if (b && !b.disabled) go(+b.dataset.p); };
  }

  return { $, esc, req, toast, openDlg, dlg, ask, Gate, enhance, refresh, opts, dateField, dateInit, readDates, vn, toIso, suggest, dropZone, pill, tone, when, num, pager, REDUCE, two };
})();
