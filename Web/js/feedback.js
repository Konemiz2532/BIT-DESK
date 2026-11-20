// js/feedback.js — nút "Phản ánh" (góp ý / báo lỗi / đề xuất chức năng) dùng chung 4 chức năng + thẻ TICKET trong tin nhắn bot (Lần 321 → 322). Tự đứng một mình.
// Người dùng: hộp 3 thẻ, mỗi thẻ có chữ + tối đa 4 ảnh (chụp / chọn ảnh, tự thu nhỏ), gửi ẨN DANH → POST /api/feedback (nháp) → ảnh → /send (Server/feedback.js).
//   Bot "BIT - Phản ánh" nhắn xác nhận + kết quả cho người đó. Root nhận phiếu ở kênh "BIT - Ticket": nút Tiếp nhận / Từ chối (hộp nhập lý do) / Trả kết quả (ghi chú + ảnh) — window.Ticket (chat.js gọi).
// Vị trí nút: đáy thanh bên; trang có hộp người dùng ở đáy (QLTS / QLCT / QLHTTT: .fx-me) thì NGAY TRÊN hộp đó; QLCV thì trên dòng "Phát triển bởi".
// Điện thoại (thanh bên bị ẩn): mục "Phản ánh" trong menu Tài khoản. Nháp từng thẻ (chữ + ảnh) được giữ khi đổi thẻ; gửi xong mới xóa.
(() => {
  if (window.__feedback) return; window.__feedback = 1;
  const KINDS = [
    { k: 'idea', label: 'Góp ý', icon: 'fa-comment-dots', ask: 'Bạn muốn góp ý điều gì?', ph: 'Ví dụ: màn hình nào khó dùng, chỗ nào nên sửa cho dễ hơn…', hint: '' },
    { k: 'bug', label: 'Báo lỗi', icon: 'fa-bug', ask: 'Bạn gặp lỗi gì?', ph: 'Mô tả việc bạn vừa làm, điều xảy ra và điều bạn mong đợi…', hint: 'Hệ thống tự đính kèm: trang đang mở, phiên bản và loại thiết bị để dễ tìm lỗi.' },
    { k: 'feature', label: 'Đề xuất chức năng', icon: 'fa-lightbulb', ask: 'Bạn muốn có chức năng gì?', ph: 'Mô tả chức năng bạn cần và việc nó giúp bạn làm được…', hint: '' }
  ];
  const MAX = 3000, MAX_IMG = 4, esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const HDR = { 'X-Requested-With': 'qlcv' }, J = { ...HDR, 'Content-Type': 'application/json' };
  const call = async (method, url, body) => {
    const r = await fetch(url, { method, credentials: 'same-origin', headers: J, body: body === undefined ? undefined : JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || (r.status === 401 ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' : 'Không thực hiện được. Vui lòng thử lại.'));
    return d;
  };

  // ===== Ảnh: chọn / chụp, thu nhỏ (cạnh dài ≤ 1600 px, JPEG) =====
  async function shrink(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;   // gif giữ nguyên
    try {
      const bmp = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k)); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .85));
      return blob && blob.size < file.size ? blob : file;
    } catch { return file; }
  }
  /** Khối chọn ảnh: nút "Thêm ảnh" + hàng ảnh nhỏ có nút xóa. Trả { el, list(), clear(), count() } */
  function picker(onChange, onWarn) {
    const el = document.createElement('div'); el.className = 'fb-imgs'; const items = [];   // { blob, url, name }
    el.innerHTML = '<div class="fb-thumbs"></div><label class="fb-add"><i class="fa-solid fa-image" aria-hidden="true"></i><span>Thêm ảnh</span><input type="file" accept="image/*" multiple hidden></label><small class="fb-img-note"></small>';
    const th = el.querySelector('.fb-thumbs'), add = el.querySelector('.fb-add'), inp = el.querySelector('input'), note = el.querySelector('.fb-img-note');
    const draw = () => {
      th.innerHTML = items.map((x, i) => `<span class="fb-th"><img src="${x.url}" alt="Ảnh đính kèm ${i + 1}"><button type="button" data-i="${i}" aria-label="Bỏ ảnh ${i + 1}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></span>`).join('');
      add.hidden = items.length >= MAX_IMG; note.textContent = items.length ? `${items.length} / ${MAX_IMG} ảnh · kéo thả hoặc dán (Ctrl+V) thêm` : `Tối đa ${MAX_IMG} ảnh · kéo thả vào hộp hoặc dán (Ctrl+V) ngay ô gõ chữ`; onChange && onChange();
    };
    th.addEventListener('click', ev => { const b = ev.target.closest('[data-i]'); if (!b) return; const [x] = items.splice(+b.dataset.i, 1); URL.revokeObjectURL(x.url); draw(); });
    /** Thêm ảnh từ nút chọn, kéo thả hoặc dán (Ctrl+V). Trả số ảnh đã nhận; báo chữ qua onWarn (không phải ảnh / quá số lượng) */
    const add1 = async list => {
      const imgs = [...list].filter(f => /^image\//.test(f.type)); if (!imgs.length) { onWarn && onWarn('Chỉ nhận ảnh (JPG, PNG, GIF, WebP).'); return 0; }
      const room = MAX_IMG - items.length; if (room <= 0) { onWarn && onWarn(`Chỉ đính kèm tối đa ${MAX_IMG} ảnh.`); return 0; }
      if (imgs.length > room) onWarn && onWarn(`Chỉ nhận thêm ${room} ảnh nữa (tối đa ${MAX_IMG}).`);
      for (const f of imgs.slice(0, room)) { const b = await shrink(f), ext = b.type === 'image/jpeg' ? 'jpg' : (b.type.split('/')[1] || 'png'); items.push({ blob: b, url: URL.createObjectURL(b), name: `anh-${items.length + 1}.${ext}` }); }
      draw(); return Math.min(imgs.length, room);
    };
    inp.addEventListener('change', async () => { const files = [...inp.files]; inp.value = ''; await add1(files); });
    draw();
    return { el, add: add1, count: () => items.length, list: () => items.slice(), clear() { items.splice(0).forEach(x => URL.revokeObjectURL(x.url)); draw(); },
      show(v) { el.hidden = !v; } };
  }
  async function uploadAll(id, list, slot) {
    for (const x of list) {
      const r = await fetch(`/api/feedback/${id}/files?name=${encodeURIComponent(x.name)}${slot ? '&slot=' + slot : ''}`, { method: 'POST', credentials: 'same-origin', headers: { ...HDR, 'Content-Type': 'application/octet-stream' }, body: x.blob });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Không tải được ảnh lên. Vui lòng thử lại.');
    }
  }

  /** Kéo thả ảnh vào hộp + Ctrl+V ảnh vào ô gõ chữ (dán chữ vẫn như thường). getPk() = khối ảnh của thẻ đang mở; warn(m) báo ngay trong hộp; stop() = true thì bỏ qua (màn hình "Đã gửi") */
  function dropPaste(dlg, ta, getPk, warn, stop) {
    const hasFiles = ev => ev.dataTransfer && [...ev.dataTransfer.types].includes('Files'); let depth = 0;
    const off = () => { depth = 0; dlg.classList.remove('fb-drag'); };
    dlg.addEventListener('dragenter', ev => { if (!hasFiles(ev) || (stop && stop())) return; ev.preventDefault(); depth++; dlg.classList.add('fb-drag'); });
    dlg.addEventListener('dragover', ev => { if (!hasFiles(ev)) return; ev.preventDefault(); ev.dataTransfer.dropEffect = stop && stop() ? 'none' : 'copy'; });
    dlg.addEventListener('dragleave', ev => { if (hasFiles(ev) && --depth <= 0) off(); });
    dlg.addEventListener('drop', ev => { if (!hasFiles(ev)) return; ev.preventDefault(); off(); if (stop && stop()) return; warn(''); getPk().add(ev.dataTransfer.files); });
    ta.addEventListener('paste', ev => {
      const files = [...(ev.clipboardData ? ev.clipboardData.items : [])].filter(i => i.kind === 'file' && /^image\//.test(i.type)).map(i => i.getAsFile()).filter(Boolean);
      if (!files.length) return; ev.preventDefault(); warn(''); getPk().add(files);
    });
  }

  // ===== Hộp thoại gửi phản ánh =====
  const draft = { idea: '', bug: '', feature: '' }, pick = {}; let tab = 'idea', dlg = null, sending = false, lastFocus = null;
  const HEAD = '.fb-head, .fb-lead, .fb-tabs, .fb-body, .fb-foot';
  function build() {
    dlg = document.createElement('dialog'); dlg.className = 'fb-dlg'; dlg.setAttribute('aria-labelledby', 'fbTitle');
    dlg.innerHTML = `<div class="fb-head"><h3 id="fbTitle"><i class="fa-solid fa-bullhorn" aria-hidden="true"></i> Phản ánh</h3><button type="button" class="fb-x" aria-label="Đóng"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
      <p class="fb-lead"><i class="fa-solid fa-user-secret" aria-hidden="true"></i> Phản ánh được gửi <b>ẩn danh</b>: quản trị viên không biết bạn là ai. Kết quả được bot <b>BIT - Phản ánh</b> nhắn lại cho bạn.</p>
      <div class="fb-tabs" role="tablist" aria-label="Loại phản ánh">${KINDS.map(x => `<button type="button" role="tab" id="fbT-${x.k}" data-k="${x.k}" aria-controls="fbPane"><i class="fa-solid ${x.icon}" aria-hidden="true"></i><span>${x.label}</span></button>`).join('')}</div>
      <div class="fb-body" id="fbPane" role="tabpanel"><label for="fbText" id="fbAsk"></label><textarea id="fbText" maxlength="${MAX}" rows="6"></textarea>
        <div class="fb-meta"><span class="fb-auto" id="fbAuto"></span><span class="fb-count" id="fbCount" aria-hidden="true"></span></div><div class="fb-pk"></div><div class="fb-err" id="fbErr" role="alert" hidden></div></div>
      <div class="fb-foot"><button type="button" class="fb-btn" data-cancel>Hủy</button><button type="button" class="fb-btn pri" id="fbSend"><i class="fa-solid fa-paper-plane" aria-hidden="true"></i> Gửi phản ánh</button></div>`;
    document.body.appendChild(dlg);
    KINDS.forEach(x => { pick[x.k] = picker(null, m => showErr(m)); pick[x.k].show(false); dlg.querySelector('.fb-pk').appendChild(pick[x.k].el); });
    const $ = id => dlg.querySelector('#' + id), ta = $('fbText');
    dlg.querySelector('.fb-tabs').addEventListener('click', ev => { const b = ev.target.closest('[data-k]'); if (b) select(b.dataset.k, true); });
    dlg.querySelector('.fb-tabs').addEventListener('keydown', ev => {   // thẻ: mũi tên trái / phải đổi thẻ
      const i = KINDS.findIndex(x => x.k === tab), n = ev.key === 'ArrowRight' ? i + 1 : ev.key === 'ArrowLeft' ? i - 1 : null; if (n == null) return;
      ev.preventDefault(); select(KINDS[(n + KINDS.length) % KINDS.length].k, true, true);
    });
    ta.addEventListener('input', () => { draft[tab] = ta.value; count(); hideErr(); });
    ta.addEventListener('keydown', ev => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); send(); } });
    dlg.querySelector('.fb-x').addEventListener('click', close); dlg.querySelector('[data-cancel]').addEventListener('click', close);
    $('fbSend').addEventListener('click', send);
    dlg.addEventListener('click', ev => { if (ev.target === dlg) close(); });   // bấm vùng tối bên ngoài
    // Esc — CHỈ của chính hộp: ô chọn tệp cũng phát 'cancel' (nổi bọt) khi chọn / hủy chọn ảnh; trước đây bị hiểu nhầm là Esc nên hộp đóng ngay
    dlg.addEventListener('cancel', ev => { if (ev.target !== dlg) return; ev.preventDefault(); close(); });
    dropPaste(dlg, ta, () => pick[tab], m => showErr(m), () => !!dlg.querySelector('.fb-done'));
  }
  const q = id => dlg.querySelector('#' + id), hideErr = () => { const e = q('fbErr'); if (e) e.hidden = true; };
  const showErr = m => { const e = q('fbErr'); e.textContent = m; e.hidden = !m; };
  const count = () => { const n = q('fbText').value.length; q('fbCount').textContent = n ? `${n} / ${MAX}` : ''; };
  function select(k, focus, focusTab) {
    tab = k; const x = KINDS.find(y => y.k === k);
    dlg.querySelectorAll('.fb-tabs [data-k]').forEach(b => { const on = b.dataset.k === k; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; if (on && focusTab) b.focus(); });
    dlg.querySelector('#fbPane').setAttribute('aria-labelledby', 'fbT-' + k); KINDS.forEach(y => pick[y.k].show(y.k === k));
    q('fbAsk').textContent = x.ask; const ta = q('fbText'); ta.placeholder = x.ph; ta.value = draft[k]; q('fbAuto').innerHTML = x.hint ? `<i class="fa-solid fa-circle-info" aria-hidden="true"></i>${esc(x.hint)}` : '';
    count(); hideErr(); if (focus && !focusTab) ta.focus();
  }
  function open(kind) {
    if (!dlg) build(); else if (dlg.open) return;
    lastFocus = document.activeElement; sending = false;
    dlg.querySelectorAll('.fb-done').forEach(n => n.remove()); dlg.querySelectorAll(HEAD).forEach(n => { n.hidden = false; });
    const s = q('fbSend'); s.disabled = false; s.innerHTML = '<i class="fa-solid fa-paper-plane" aria-hidden="true"></i> Gửi phản ánh';
    select(KINDS.some(x => x.k === kind) ? kind : tab, false); dlg.showModal(); q('fbText').focus();
  }
  function close() {
    if (!dlg || !dlg.open || dlg.classList.contains('fb-out')) return;
    shut(dlg, () => { if (lastFocus && lastFocus.focus) try { lastFocus.focus({ preventScroll: true }); } catch { /* bỏ qua */ } });
  }
  /** Đóng hộp CÓ hiệu ứng, đúng MỘT hiệu ứng. Trang có js/dlg-anim.js (QLCV) đã bọc dialog.close() để tự làm hiệu ứng mờ dần → chỉ gọi close(); trang không có (QLTS / QLCT / QLHTTT) thì tự làm bằng lớp fb-out.
   *  (Trước đây tự làm hiệu ứng RỒI gọi close() đã bị bọc → hộp hiện lại đủ sáng và mờ dần lần hai = "chớp một phát" rồi mới tắt.) done chạy SAU khi hộp đã đóng thật. */
  function shut(d, done) {
    if (!d.open) { done && done(); return; }
    const wrapped = !!window.__dlgAnim, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (wrapped || reduce) { if (done) d.addEventListener('close', done, { once: true }); d.close(); return; }
    d.classList.add('fb-out'); setTimeout(() => { if (done) d.addEventListener('close', done, { once: true }); d.close(); d.classList.remove('fb-out'); }, 170);
  }
  const SEND_HTML = '<i class="fa-solid fa-paper-plane" aria-hidden="true"></i> Gửi phản ánh';
  async function send() {
    if (sending) return; const text = q('fbText').value.trim();
    if (text.length < 5) { showErr('Hãy viết ít nhất vài chữ để chúng tôi hiểu ý bạn.'); q('fbText').focus(); return; }
    sending = true; const btn = q('fbSend'); btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Đang gửi…'; hideErr();
    try {
      const kind = tab, imgs = pick[kind].list();
      const { id } = await call('POST', '/api/feedback', { kind, body: text, page: location.pathname + location.hash, ver: typeof CONFIG !== 'undefined' ? CONFIG.VERSION : '' });
      if (imgs.length) { btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Đang tải ảnh…'; await uploadAll(id, imgs); }
      await call('POST', `/api/feedback/${id}/send`, {});
      draft[kind] = ''; pick[kind].clear(); done();
    } catch (e) { sending = false; btn.disabled = false; btn.innerHTML = SEND_HTML; showErr(e.message || 'Không gửi được. Vui lòng thử lại.'); }
  }
  function done() {
    dlg.querySelectorAll(HEAD).forEach(n => { n.hidden = true; });
    const d = document.createElement('div'); d.className = 'fb-done'; d.setAttribute('role', 'status');
    d.innerHTML = `<span class="fb-ok"><i class="fa-solid fa-check" aria-hidden="true"></i></span><h4>Đã gửi phản ánh</h4><p>Cảm ơn bạn! Bot <b>BIT - Phản ánh</b> vừa nhắn xác nhận trong Tin nhắn và sẽ báo kết quả cho bạn ở đó.</p><button type="button" class="fb-btn pri" style="margin-top:8px">Đóng</button>`;
    d.querySelector('button').addEventListener('click', close); dlg.appendChild(d); d.querySelector('button').focus();
    setTimeout(() => { if (dlg.open && dlg.contains(d)) close(); }, 3200);
    window.dispatchEvent(new Event('feedback:sent'));
  }

  // ===== Nút ở thanh bên + mục trong menu Tài khoản (điện thoại) =====
  const label = '<i class="fa-solid fa-bullhorn" aria-hidden="true"></i> Phản ánh';
  function mount() {
    const fx = document.querySelector('.fx-side-foot .fx-me'), cv = document.querySelector('.app-sidebar .sidebar-bottom');
    if ((fx || cv) && !document.querySelector('.fb-open')) {
      const b = document.createElement('button'); b.type = 'button'; b.innerHTML = label; b.title = 'Góp ý, báo lỗi, đề xuất chức năng';
      if (fx) { b.className = 'fx-back fb-open'; fx.before(b); }
      else { b.className = 'sidebar-cta fb-open'; const ft = cv.querySelector('.sidebar-footer'); ft ? ft.before(b) : cv.appendChild(b); }
      // Root nhận phản ánh chứ không gửi (gửi là gửi cho chính mình) → nút thành "Quản trị"
      const isRoot = () => document.body.classList.contains('is-root');
      const paint = () => { const r = isRoot(); b.innerHTML = r ? '<i class="fa-solid fa-screwdriver-wrench" aria-hidden="true"></i> Quản trị' : label; b.title = r ? 'Quản trị hệ thống' : 'Góp ý, báo lỗi, đề xuất chức năng'; };
      paint(); window.addEventListener('account-ready', paint); window.addEventListener('userchange', paint); setTimeout(paint, 1500);
      b.addEventListener('click', () => { if (!isRoot()) return open(); if (window.SettingsEmbed && !document.querySelector('.app-sidebar')) location.hash = '#admin'; else location.assign('admin.html'); });
    }
    const am = document.getElementById('accountMenu');
    if (am) {
      const add = () => {
        if (am.querySelector('.fb-acc') || !am.querySelector('.acc-item') || document.body.classList.contains('is-root')) return;   // root đã có mục Quản trị
        const a = document.createElement('button'); a.type = 'button'; a.className = 'acc-item fb-acc'; a.innerHTML = label;
        a.addEventListener('click', () => { am.hidden = true; open(); });
        const seps = am.querySelectorAll('hr.acc-sep'), last = seps[seps.length - 1]; last ? last.before(a) : am.appendChild(a);
      };
      add(); new MutationObserver(add).observe(am, { childList: true });
    }
  }
  window.Feedback = { open };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();

  // ===== Xem ảnh phóng to =====
  function lightbox(src) {
    const d = document.createElement('dialog'); d.className = 'fb-lb'; d.innerHTML = `<img src="${esc(src)}" alt="Ảnh phản ánh"><button type="button" class="fb-x" aria-label="Đóng"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>`;
    document.body.appendChild(d); const off = () => shut(d, () => d.remove());
    d.addEventListener('click', off); d.addEventListener('cancel', ev => { if (ev.target !== d) return; ev.preventDefault(); off(); }); d.showModal();
  }
  document.addEventListener('click', ev => { const i = ev.target.closest('.tk-img'); if (i) { ev.preventDefault(); lightbox(i.dataset.src); } });

  // ===== Thẻ TICKET (root) + thẻ kết quả (người gửi) trong tin nhắn bot =====
  const ST = { new: ['Chờ tiếp nhận', 's-warn'], doing: ['Đang xử lý', 's-info'], done: ['Đã trả kết quả', 's-ok'], declined: ['Đã từ chối', 's-bad'] };
  const thumbs = list => list && list.length ? `<div class="tk-imgs">${list.map(x => `<button type="button" class="tk-img" data-src="/api/files/${x.id}" aria-label="Xem ảnh ${esc(x.name)}"><img src="/api/files/${x.id}" alt="" loading="lazy"></button>`).join('')}</div>` : '';
  const badge = s => { const [t, c] = ST[s] || [s, 's-info']; return `<span class="badge ${c}">${t}</span>`; };
  const Ticket = {
    /** kind = 'ticket' (root) | 'fbres' (người gửi) */
    card(c, text, kind) {
      if (!c) return `<div class="tk-card gone"><i class="fa-solid fa-ticket" aria-hidden="true"></i> ${esc(text || 'Phản ánh')} <small>(không còn)</small></div>`;
      if (kind === 'fbres') {
        const no = c.state === 'declined';
        return `<div class="tk-card ${c.state}"><div class="tk-head"><i class="fa-solid ${no ? 'fa-circle-xmark' : 'fa-circle-check'}" aria-hidden="true"></i> Phản ánh #${c.id} · ${esc(c.kindLabel)} ${badge(c.state)}</div>
          ${c.note ? `<div class="tk-body">${esc(c.note)}</div>` : ''}${thumbs(c.images)}</div>`;
      }
      const acts = !c.canAct ? '' : c.state === 'new'
        ? '<button type="button" class="btn ghost small" data-tk="decline">Từ chối</button><button type="button" class="btn small" data-tk="accept"><i class="fa-solid fa-check" aria-hidden="true"></i> Tiếp nhận</button>'
        : '<button type="button" class="btn ghost small" data-tk="decline">Từ chối</button><button type="button" class="btn small" data-tk="resolve"><i class="fa-solid fa-reply" aria-hidden="true"></i> Trả kết quả</button>';
      const tail = c.state === 'declined' ? `<div class="tk-note"><b>Lý do từ chối:</b> ${esc(c.reason)}</div>`
        : c.state === 'done' ? `<div class="tk-note"><b>Kết quả:</b> ${c.result ? esc(c.result) : '<i>(chỉ có ảnh)</i>'}</div>${thumbs(c.resultImages)}`
        : c.state === 'doing' ? `<div class="tk-note muted-s"><i class="fa-solid fa-gears" aria-hidden="true"></i> ${c.mine ? 'Bạn đang xử lý — việc đã được thêm vào Nhắc việc (danh mục Ticket).' : c.handler ? `${esc(c.handler)} đang xử lý.` : 'Đang xử lý.'}</div>` : '';
      return `<div class="tk-card ${c.state}" data-tid="${c.id}"><div class="tk-head"><i class="fa-solid fa-ticket" aria-hidden="true"></i> Ticket #${c.id} · ${esc(c.kindLabel)} ${badge(c.state)}</div>
        <div class="tk-body">${esc(c.body)}</div>${thumbs(c.images)}
        ${c.page || c.ver ? `<div class="tk-meta muted-s">${esc(c.page)}${c.ver ? ' · v' + esc(c.ver) : ''} · ẩn danh</div>` : '<div class="tk-meta muted-s">Ẩn danh</div>'}${tail}${acts ? `<div class="tk-acts">${acts}</div>` : ''}</div>`;
    },
    /** Bấm nút trên thẻ. Trả thẻ mới (hoặc null nếu hủy). Ném lỗi nếu máy chủ từ chối */
    async act(btn) {
      const id = +btn.closest('[data-tid]').dataset.tid, a = btn.dataset.tk;
      if (a === 'accept') return call('POST', `/api/feedback/${id}/accept`, {});
      if (a === 'decline') {
        const reason = await Dlg.prompt('Nhập lý do từ chối. Người gửi sẽ nhận lý do này qua tin nhắn của bot BIT - Phản ánh.', { title: `Từ chối ticket #${id}`, ok: 'Từ chối' });
        if (reason === null) return null; return call('POST', `/api/feedback/${id}/decline`, { reason });
      }
      return this.resolveDialog(id);
    },
    /** Hộp "Trả kết quả": ghi chú + ảnh */
    resolveDialog(id) {
      return new Promise((resolve, reject) => {
        const d = document.createElement('dialog'); d.className = 'fb-dlg tk-dlg';
        d.innerHTML = `<div class="fb-head"><h3><i class="fa-solid fa-reply" aria-hidden="true"></i> Trả kết quả ticket #${id}</h3><button type="button" class="fb-x" aria-label="Đóng"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
          <p class="fb-lead">Ghi chú và ảnh sẽ được bot <b>BIT - Phản ánh</b> gửi cho người phản ánh (ẩn danh).</p>
          <div class="fb-body"><label for="tkNote">Ghi chú kết quả</label><textarea id="tkNote" maxlength="2000" rows="5" placeholder="Ví dụ: Đã sửa lỗi ở bản v12.4.30, bạn tải lại trang để áp dụng…"></textarea><div class="fb-pk"></div><div class="fb-err" role="alert" hidden></div></div>
          <div class="fb-foot"><button type="button" class="fb-btn" data-cancel>Hủy</button><button type="button" class="fb-btn pri" data-ok><i class="fa-solid fa-paper-plane" aria-hidden="true"></i> Gửi kết quả</button></div>`;
        document.body.appendChild(d); const err = d.querySelector('.fb-err'), warn = m => { err.textContent = m; err.hidden = !m; };
        const pk = picker(null, warn); d.querySelector('.fb-pk').appendChild(pk.el); dropPaste(d, d.querySelector('#tkNote'), () => pk, warn);
        const ok = d.querySelector('[data-ok]'); let busy = false;
        let closing = false; const off = v => { if (closing) return; closing = true; shut(d, () => { d.remove(); resolve(v); }); };
        d.querySelector('.fb-x').addEventListener('click', () => !busy && off(null)); d.querySelector('[data-cancel]').addEventListener('click', () => !busy && off(null));
        d.addEventListener('cancel', ev => { if (ev.target !== d) return; ev.preventDefault(); if (!busy) off(null); }); d.addEventListener('click', ev => { if (ev.target === d && !busy) off(null); });
        ok.addEventListener('click', async () => {
          const note = d.querySelector('#tkNote').value.trim(), imgs = pk.list(); err.hidden = true;
          if (note.length < 2 && !imgs.length) { err.textContent = 'Hãy nhập ghi chú hoặc đính kèm ảnh kết quả.'; err.hidden = false; return; }
          busy = true; ok.disabled = true; ok.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Đang gửi…';
          try { if (imgs.length) await uploadAll(id, imgs, 'result'); const card = await call('POST', `/api/feedback/${id}/resolve`, { note }); off(card); }
          catch (e) { busy = false; ok.disabled = false; ok.innerHTML = '<i class="fa-solid fa-paper-plane" aria-hidden="true"></i> Gửi kết quả'; err.textContent = e.message; err.hidden = false; }
        });
        d.showModal(); d.querySelector('#tkNote').focus();
      });
    }
  };
  window.Ticket = Ticket;
})();
