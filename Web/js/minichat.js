// js/minichat.js — nút Tin nhắn trên thanh trên cùng (mọi trang): danh sách "Đoạn chat" xổ xuống, bấm cuộc trò chuyện 1–1 / nhóm thì mở
const BOT_AV_MINI = { fb: 'bot-phan-anh', ticket: 'bot-ticket', approval: 'bot-tro-ly', hr: 'bot-tro-ly' };   // Lần 327: ảnh đại diện riêng từng bot (asset/bot-*.svg); Thông báo hệ thống giữ linh vật BIT
// hộp chat nhỏ ở góc dưới bên phải (giống Facebook); kênh hệ thống (Thông báo, Yêu cầu cần phê duyệt) thì sang trang Tin nhắn.
// Hộp chat đang mở được nhớ khi chuyển trang. Điện thoại và trang Tin nhắn: không dùng hộp nhỏ, mở thẳng trong trang Tin nhắn.
const MiniChat = {
  LIKE: '👍',
  /** Nút gửi kiểu Facebook: ô trống → nút Like (gửi 👍); đã gõ chữ → mũi tên gửi (lớp has-text trên form, xem layout.css) */
  sendBtn: cls => `<button class="${cls} send-like" aria-label="Gửi"><span class="sl-like" title="Gửi Like"><i class="fa-solid fa-thumbs-up"></i></span>`
    + `<span class="sl-send" title="Gửi"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M3.4 20.4l17.45-7.48a1 1 0 000-1.84L3.4 3.6a.99.99 0 00-1.39.91L2 9.12c0 .5.37.93.87.99L17 12 2.87 13.88c-.5.07-.87.5-.87 1l.01 4.61c0 .71.73 1.2 1.39.91z"/></svg></span></button>`,
  /** Đổi nút theo nội dung ô nhập */
  syncSend: (form, ta) => form.classList.toggle('has-text', !!ta.value.trim()),
  KEY: 'qlcv:dock', chats: [], tab: 'all', boxes: [], people: null, me: null,
  onPage: () => document.body.dataset.page === 'messages',
  max: () => innerWidth >= 960 ? 2 : 1,   // tối đa 2 hộp cùng lúc (hộp thứ 3 mở ra thì hộp cũ nhất đóng)

  /** Gọi API "lặng lẽ" (tự làm mới): không gửi X-Activity */
  async quiet(method, url, body) {
    const r = await fetch(CONFIG.API_BASE + url, { method, cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'qlcv' }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401) return Account.api.toLogin('login.html?expired=1');
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Lỗi máy chủ (${r.status})`);
    return d;
  },
  when(t) {
    if (!t) return '';
    const d = new Date(t), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === y.toDateString()) return 'Hôm qua';
    return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
  },
  icon(c, size) {
    if (c.kind === 'direct' && c.other) return Account.avatar(c.other, size).outerHTML;
    if (BOT_AV_MINI[c.kind]) return `<span class="avatar chat-ic bot" style="width:${size}px;height:${size}px"><img src="asset/${BOT_AV_MINI[c.kind]}.svg" alt="${c.title}" width="${size}" height="${size}"></span>`;
    if (c.kind === 'notice') return `<span class="avatar chat-ic notice" style="width:${size}px;height:${size}px"><img src="asset/logo-bit.svg" alt="BIT" width="${size}" height="${size}"></span>`;   // Lần 168: linh vật BIT
    const ic = { notice: 'fa-bell', approval: 'fa-clipboard-check', group: 'fa-user-group' }[c.kind] || 'fa-comment';
    return `<span class="avatar chat-ic ${c.kind}" style="width:${size}px;height:${size}px;font-size:${Math.round(size * .42)}px"><i class="fa-solid ${ic}"></i></span>`;
  },

  start(me) {
    if (this.started || CONFIG.DEMO) return; this.started = true; this.me = me;
    const btn = document.getElementById('btnChat'), menu = document.getElementById('chatMenu');
    if (btn && menu) {
      btn.addEventListener('click', ev => {
        ev.stopPropagation();
        ['noticeMenu', 'accountMenu'].forEach(id => { const m = document.getElementById(id); if (m) m.hidden = true; }); window.Switcher && Switcher.close();
        if (menu.hidden) this.openMenu(); else menu.hidden = true;
      });
      document.addEventListener('click', ev => { if (!menu.contains(ev.target)) menu.hidden = true; });
      document.addEventListener('keydown', ev => { if (ev.key === 'Escape') menu.hidden = true; });
      menu.addEventListener('input', ev => { if (ev.target.classList.contains('cm-search')) this.renderList(); });
      menu.addEventListener('click', ev => {
        const t = ev.target.closest('[data-tab]'); if (t) { this.tab = t.dataset.tab; this.renderList(); return; }
        const it = ev.target.closest('.cm-item'); if (!it) return;
        ev.preventDefault(); menu.hidden = true;
        this.go(this.chats.find(c => c.id === +it.dataset.id));
      });
    }
    if (this.onPage()) return;
    let saved = []; try { saved = JSON.parse(localStorage.getItem(this.KEY) || '[]'); } catch { /* bỏ qua */ }
    if (!Utils.isMobile()) saved.slice(-this.max()).forEach(x => this.openBox(x.id, x.min, true));
    setInterval(() => { if (!document.hidden) this.boxes.forEach(b => this.poll(b)); }, 4000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.boxes.forEach(b => this.poll(b)); });
  },

  // ===== Danh sách "Đoạn chat" xổ xuống =====
  async openMenu() {
    const menu = document.getElementById('chatMenu');
    menu.innerHTML = `<div class="cm-head"><b>Đoạn chat</b>
        <a href="messages.html?new=1" class="cm-tool" title="Tin nhắn mới" aria-label="Tin nhắn mới"><i class="fa-solid fa-pen-to-square"></i></a>
        <a href="messages.html" class="cm-tool" title="Mở trang Tin nhắn" aria-label="Mở trang Tin nhắn"><i class="fa-solid fa-up-right-and-down-left-from-center"></i></a></div>
      <div class="cm-search-wrap"><i class="fa-solid fa-magnifying-glass"></i><input class="cm-search" type="search" placeholder="Tìm cuộc trò chuyện" aria-label="Tìm cuộc trò chuyện"></div>
      <div class="cm-tabs">${[['all', 'Tất cả'], ['unread', 'Chưa đọc'], ['group', 'Nhóm']].map(([k, t]) => `<button type="button" data-tab="${k}">${t}</button>`).join('')}</div>
      <div class="cm-list">${Utils.skChats(5)}</div>
      <a class="cm-foot" href="messages.html">Xem tất cả trong Tin nhắn</a>`;
    menu.hidden = false;
    if (!Utils.isMobile()) menu.querySelector('.cm-search').focus();
    try { this.chats = await this.quiet('GET', '/api/chat/list'); this.renderList(); }
    catch (err) { menu.querySelector('.cm-list').innerHTML = `<div class="nm-empty">${Utils.esc(err.message)}</div>`; }
  },
  renderList() {
    const menu = document.getElementById('chatMenu'), box = menu.querySelector('.cm-list'); if (!box) return;
    const e = Utils.esc, q = menu.querySelector('.cm-search').value.trim().toLowerCase();
    menu.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === this.tab));
    const list = this.chats.filter(c => (!q || c.title.toLowerCase().includes(q)) && (this.tab === 'all' || (this.tab === 'unread' ? c.unread : c.kind === 'group')));
    box.innerHTML = list.map(c => {
      const who = !c.last ? '' : c.last.userId === this.me.id ? 'Bạn: ' : c.kind === 'group' && c.last.name ? c.last.name.split(' ').pop() + ': ' : '';
      return `<a class="cm-item${c.unread ? ' unread' : ''}" href="messages.html#c=${c.id}" data-id="${c.id}">${this.icon(c, 48)}
        <span class="cm-main"><b>${e(c.title)}${this.bot(c)}</b><span class="cm-last"><span>${e(c.last ? who + c.last.body.replace(/\s+/g, ' ') : 'Chưa có tin nhắn')}</span>
        <small>· ${this.when(c.last ? c.last.at : c.lastAt)}</small></span></span>${c.unread ? '<i class="cm-dot"></i>' : ''}</a>`;
    }).join('') || `<div class="nm-empty">${Utils.empty({ icon: q ? 'magnifying-glass' : 'comments', title: q ? 'Không tìm thấy cuộc trò chuyện phù hợp' : this.tab === 'unread' ? 'Không có tin nhắn chưa đọc' : this.tab === 'group' ? 'Bạn chưa ở nhóm nào' : 'Chưa có cuộc trò chuyện nào', compact: true })}</div>`;
  },
  /** Kênh hệ thống (Thông báo hệ thống, Yêu cầu cần phê duyệt — tin tự động): tích xanh + nhãn "Bot" cạnh tên, kiểu HanoiWork (Lần 86) */
  bot: c => c && (c.kind === 'notice' || c.kind === 'approval' || c.kind === 'fb' || c.kind === 'ticket' || c.kind === 'hr') ? '<i class="fa-solid fa-circle-check bot-tick" title="Tài khoản hệ thống" aria-hidden="true"></i><span class="bot-tag">Bot</span>' : '',
  /** Bấm một cuộc trò chuyện: 1–1 / nhóm → hộp chat nhỏ; kênh hệ thống, điện thoại, đang ở trang Tin nhắn → trang Tin nhắn */
  go(c) {
    if (!c) return;
    if (this.onPage() && window.__chat) return window.__chat.open(c.id);
    if (c.kind === 'notice' || c.kind === 'approval' || c.kind === 'fb' || c.kind === 'ticket' || c.kind === 'hr' || Utils.isMobile()) return (window.goMessages ? goMessages(c.id) : location.assign('messages.html#c=' + c.id));
    this.openBox(c.id, false);
  },

  // ===== Hộp chat nhỏ =====
  save() { try { localStorage.setItem(this.KEY, JSON.stringify(this.boxes.map(b => ({ id: b.id, min: b.min })))); } catch { /* bỏ qua */ } },
  dock() {
    let d = document.getElementById('chatDock');
    if (!d) { d = document.createElement('div'); d.id = 'chatDock'; d.className = 'chat-dock'; document.body.append(d); }
    return d;
  },
  async openBox(id, min, restoring) {
    let b = this.boxes.find(x => x.id === id);
    if (b) { if (b.min) this.toggleMin(b); b.el.querySelector('textarea')?.focus(); return; }
    b = { id, min: !!min, msgs: [], el: document.createElement('section') };
    b.el.className = 'cbox' + (b.min ? ' min' : ''); b.el.innerHTML = '<div class="cbox-head"><b>Đang tải…</b></div><div class="cbox-sk">' + Utils.skChats(3) + '</div>';
    this.boxes.push(b); this.dock().append(b.el); // mới nhất ở sát mép phải
    while (this.boxes.length > this.max()) this.close(this.boxes[0]);
    this.save();
    try {
      const [r] = await Promise.all([this.quiet('GET', `/api/chat/${id}/messages?full=1`), this.loadPeople()]);
      if (r.sys) { this.close(b); if (!restoring) (window.goMessages ? goMessages(id) : location.assign('messages.html#c=' + id)); return; }
      b.chat = r.chat; b.msgs = r.messages; b.members = r.members; b.pins = r.pins; b.since = r.now;
      this.draw(b); this.markRead(b);
      if (!b.min && !restoring) b.el.querySelector('textarea').focus();
    } catch { this.close(b); }
  },
  async loadPeople() { if (!this.people) this.people = new Map((await this.quiet('GET', '/api/chat/people')).map(p => [p.id, p])); },
  close(b) { b.el.remove(); this.boxes = this.boxes.filter(x => x !== b); this.save(); },
  toggleMin(b) {
    b.min = !b.min; b.el.classList.toggle('min', b.min); this.save();
    if (!b.min) { b.el.classList.remove('news'); this.scroll(b, true); this.markRead(b); b.el.querySelector('textarea').focus(); }
  },
  draw(b) {
    const c = b.chat, e = Utils.esc;
    const sub = c.kind === 'direct' && c.other ? c.other.dept || c.other.position || '' : `${b.members.length} thành viên`;
    b.el.innerHTML = `<div class="cbox-head" title="Bấm để thu gọn / mở">${this.icon(c, 32)}<span class="cbox-title"><b>${e(c.title)}</b><small>${e(sub)}</small></span>
        <a class="cbox-btn" href="messages.html#c=${c.id}" title="Mở trong trang Tin nhắn" aria-label="Mở trong trang Tin nhắn"><i class="fa-solid fa-up-right-and-down-left-from-center"></i></a>
        <button type="button" class="cbox-btn" data-min title="Thu gọn" aria-label="Thu gọn"><i class="fa-solid fa-minus"></i></button>
        <button type="button" class="cbox-btn" data-close title="Đóng" aria-label="Đóng"><i class="fa-solid fa-xmark"></i></button></div>
      <div class="cbox-pin"></div><div class="cbox-msgs"></div><div class="reply-bar" hidden></div>
      <form class="cbox-form"><textarea rows="1" maxlength="4000" placeholder="Aa" aria-label="Tin nhắn"></textarea>
        ${this.sendBtn('cbox-send')}</form>`;
    b.el.querySelector('.cbox-head').addEventListener('click', ev => {
      if (ev.target.closest('[data-close]')) return this.close(b);
      if (ev.target.closest('a')) return;
      this.toggleMin(b);
    });
    const form = b.el.querySelector('form'), ta = form.querySelector('textarea'), rbar = b.el.querySelector('.reply-bar');
    const setReply = m => {   // thanh "Đang trả lời" trượt mở / thu (css/mc-ux.css)
      b.reply = m;
      if (m) { rbar.innerHTML = ChatMsg.replyBar(m, b.view); rbar.classList.remove('out'); rbar.hidden = false; ta.focus(); }
      else if (!rbar.hidden) { rbar.classList.add('out'); setTimeout(() => { if (rbar.classList.contains('out')) { rbar.hidden = true; rbar.classList.remove('out'); rbar.innerHTML = ''; } }, 250); }
    };
    // cho ChatMsg (thao tác trên từng tin)
    b.view = { chatId: b.id, me: this.me, get people() { return MiniChat.people; }, get msgs() { return b.msgs; },
      redraw: () => this.renderMsgs(b), refresh: () => this.poll(b), setReply };
    rbar.addEventListener('click', ev => { if (ev.target.closest('[data-reply-x]')) setReply(null); });
    ChatMsg.bind(b.el.querySelector('.cbox-msgs'), () => b.view); ChatMsg.bind(b.el.querySelector('.cbox-pin'), () => b.view);
    const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 100) + 'px'; ta.style.overflowY = ta.scrollHeight > 100 ? 'auto' : 'hidden'; };
    ta.addEventListener('input', () => { grow(); this.syncSend(form, ta); });
    ta.addEventListener('keydown', ev => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); if (ta.value.trim()) form.requestSubmit(); } }); // Enter khi ô trống: không gửi gì
    ta.addEventListener('focus', () => this.markRead(b));
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      const typed = ta.value, text = typed.trim() ? typed : this.LIKE; // ô trống: bấm nút là gửi Like
      ta.value = ''; grow(); this.syncSend(form, ta);
      try {
        const m = await Account.api.req('POST', `/api/chat/${b.id}/messages`, { body: text, replyTo: b.reply ? b.reply.id : undefined });
        if (!b.msgs.some(x => x.id === m.id)) b.msgs.push(m);
        setReply(null);
        this.renderMsgs(b); this.scroll(b, true);
      } catch (err) { ta.value = typed; this.syncSend(form, ta); Dlg.alert('Không gửi được tin nhắn: ' + err.message); }
      ta.focus();
    });
    this.renderMsgs(b); this.scroll(b, true);
  },
  renderMsgs(b) {
    const box = b.el.querySelector('.cbox-msgs'); if (!box) return;
    const e = Utils.esc, group = b.chat.kind === 'group';
    const pin = b.el.querySelector('.cbox-pin'); if (pin) pin.innerHTML = ChatMsg.pinBar(b.pins, b.view);
    let html = '', prev = null;
    const calm = !b.seen; if (calm) b.seen = new Set();   // lần vẽ đầu: không hoạt ảnh; tin đến sau thì bật lên theo lò xo
    b.msgs.forEach((m, i) => {
      const next = b.msgs[i + 1], time = new Date(m.at).toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' });
      if (!prev || m.at - prev.at > 60 * 60e3 || new Date(m.at).toDateString() !== new Date(prev.at).toDateString()) // cách nhau lâu: hiện mốc thời gian
        html += `<div class="cbox-time">${this.when(m.at)}${new Date(m.at).toDateString() === new Date().toDateString() ? '' : ' ' + new Date(m.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</div>`;
      if (m.kind === 'event') { html += `<div class="cbox-event">${e(m.body)}</div>`; prev = null; return; }
      const mine = m.userId === this.me.id, who = (this.people && this.people.get(m.userId)) || { fullName: 'Người dùng', username: '' };
      const first = !prev || prev.userId !== m.userId || prev.kind === 'event', last = !next || next.userId !== m.userId || next.kind === 'event';
      const isNew = !calm && !b.seen.has(m.id); b.seen.add(m.id);
      html += `<div class="cbox-row${mine ? ' mine' : ''}${isNew ? ' in' : ''}" data-mid="${m.id}">${mine ? '' : `<span class="cbox-av">${last ? Account.avatar(who, 26).outerHTML : ''}</span>`}
        <div class="msg-wrap">${group && !mine && first ? `<b class="cbox-who">${e(who.fullName)}</b>` : ''}<div class="cbox-bub${ChatMsg.isLike(m) ? ' like' : ''}${m.recalled ? ' recalled' : ''}" title="${time}">${ChatMsg.inner(m, b.view)}</div>${ChatMsg.reacts(m, b.view)}</div>
        ${ChatMsg.tools(m)}</div>`;
      prev = m;
    });
    box.innerHTML = html || '<div class="cbox-event">Chưa có tin nhắn. Hãy gửi lời chào!</div>';
  },
  scroll(b, force) { const box = b.el.querySelector('.cbox-msgs'); if (box && (force || box.scrollHeight - box.scrollTop - box.clientHeight < 60)) box.scrollTop = box.scrollHeight; },
  markRead(b) {
    const last = b.msgs.length ? b.msgs[b.msgs.length - 1].id : 0;
    if (b.min || !last || document.hidden || b.read >= last) return;
    b.read = last; this.quiet('POST', `/api/chat/${b.id}/read`, { upTo: last }).then(() => Inbox.check()).catch(() => {});
  },
  async poll(b) {
    if (!b.chat) return;
    try {
      const after = b.msgs.length ? b.msgs[b.msgs.length - 1].id : 0, r = await this.quiet('GET', `/api/chat/${b.id}/messages?after=${after}&since=${b.since || 0}&pins=1`);
      b.since = r.now;
      let changed = JSON.stringify(r.pins) !== JSON.stringify(b.pins); b.pins = r.pins;
      (r.changed || []).forEach(m => { const i = b.msgs.findIndex(x => x.id === m.id); if (i >= 0 && JSON.stringify(b.msgs[i]) !== JSON.stringify(m)) { b.msgs[i] = m; changed = true; } });
      const add = r.messages.filter(m => !b.msgs.some(x => x.id === m.id));
      if (!add.length) { if (changed) this.renderMsgs(b); return; }
      if (add.some(m => m.kind === 'event')) { this.people = null; await this.loadPeople(); } // thêm người vào nhóm
      const box = b.el.querySelector('.cbox-msgs'), near = box && box.scrollHeight - box.scrollTop - box.clientHeight < 60;
      b.msgs.push(...add); this.renderMsgs(b); if (near) this.scroll(b, true);
      if (b.min && add.some(m => m.userId !== this.me.id)) b.el.classList.add('news'); else this.markRead(b);
    } catch { /* thử lại lần sau */ }
  }
};


/** Thao tác trên từng tin nhắn (dùng chung trang Tin nhắn và hộp chat nhỏ), giống Facebook: rê chuột vào tin → cảm xúc, trả lời, ⋮ (thu hồi,
 *  chuyển tiếp, ghim, báo cáo). Điện thoại: chạm vào tin để hiện các nút. view = { chatId, me, people, msgs, redraw(), refresh(), setReply(m) } */
const ChatMsg = {
  EMOJI: ['👍', '❤️', '😆', '😮', '😢', '😡'],
  name(view, id) { return id === view.me.id ? 'Bạn' : ((view.people && view.people.get(id)) || {}).fullName || 'Người dùng'; },
  link: s => Utils.esc(s).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, u => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`),
  /** Nội dung trong bong bóng: đã thu hồi / chuyển tiếp / trích tin được trả lời / chữ */
  inner(m, view) {
    if (m.recalled) return '<i class="msg-recalled">Tin nhắn đã thu hồi</i>';
    const e = Utils.esc, rp = m.reply;
    return (m.fwd ? '<span class="msg-fwd"><i class="fa-solid fa-share"></i> Đã chuyển tiếp</span>' : '')
      + (rp ? `<span class="msg-quote" data-goto="${rp.id}"><b>${e(this.name(view, rp.userId))}</b>${e(rp.body)}</span>` : '') + (m.kind === 'file' ? this.file(m) : this.link(m.body));
  },
  /** Tin file (Lần 86): ảnh → xem trước (bấm để xem lớn), file khác → thẻ tên + dung lượng, bấm để tải */
  file(m) {
    const f = m.file || { gone: true }, e = Utils.esc, url = `${CONFIG.API_BASE}/api/files/${f.id}`;
    if (f.gone) return `<span class="msg-file gone"><i class="fa-solid fa-file-circle-xmark"></i><span><b>${e(m.body)}</b><small>File không còn trên máy chủ</small></span></span>`;
    if (f.image) return `<a class="msg-img" href="${url}" data-img="${f.id}" data-name="${e(f.name)}" title="Bấm để xem lớn"><img src="${url}" alt="${e(f.name)}" loading="lazy"></a>`;
    const ext = (f.name.split('.').pop() || '').toLowerCase(), ic = { pdf: 'fa-file-pdf', doc: 'fa-file-word', docx: 'fa-file-word', xls: 'fa-file-excel', xlsx: 'fa-file-excel', zip: 'fa-file-zipper' }[ext] || 'fa-file';
    const size = f.size >= 1048576 ? (f.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(f.size / 1024)) + ' KB';
    return `<a class="msg-file ${ext}" href="${url}" download title="Tải về"><i class="fa-solid ${ic}"></i><span><b>${e(f.name)}</b><small>${size}</small></span><i class="fa-solid fa-download mf-dl"></i></a>`;
  },
  isLike: m => !m.recalled && m.body === MiniChat.LIKE && !m.reply,
  reacts(m, view) {
    if (!m.reacts || !m.reacts.length) return '';
    const n = m.reacts.reduce((s, r) => s + r.users.length, 0), who = m.reacts.map(r => `${r.emoji} ${r.users.map(id => this.name(view, id)).join(', ')}`).join('\n');
    return `<div class="msg-reacts" title="${Utils.esc(who)}">${Utils.esc(m.reacts.map(r => r.emoji).join(''))}${n > 1 ? `<small>${n}</small>` : ''}</div>`;
  },
  tools(m) {
    if (m.recalled || (m.kind !== 'text' && m.kind !== 'file')) return '';
    return `<div class="msg-tools"><button type="button" data-mact="more" title="Xem thêm" aria-label="Xem thêm"><i class="fa-solid fa-ellipsis-vertical"></i></button>
      <button type="button" data-mact="reply" title="Trả lời" aria-label="Trả lời"><i class="fa-solid fa-reply"></i></button>
      <button type="button" data-mact="react" title="Bày tỏ cảm xúc" aria-label="Bày tỏ cảm xúc"><i class="fa-regular fa-face-smile"></i></button></div>`;
  },
  pinBar(pins, view) {
    if (!pins || !pins.length) return '';
    const p = pins[0];
    return `<div class="pin-bar" data-goto="${p.id}" title="Bấm để xem tin đã ghim"><i class="fa-solid fa-thumbtack"></i>
      <span><small class="pin-h">Tin nhắn đã ghim</small><b>${Utils.esc(this.name(view, p.userId))}:</b> ${p.kind === 'file' ? '📎 ' : ''}${Utils.esc(p.body.replace(/\s+/g, ' '))}</span>${pins.length > 1 ? `<small>+${pins.length - 1}</small>` : ''}</div>`;
  },
  /** Thanh "Đang trả lời…" phía trên ô nhập */
  replyBar(m, view) {
    return m ? `<span><i class="fa-solid fa-reply"></i> Đang trả lời <b>${Utils.esc(this.name(view, m.userId))}</b><small>${m.kind === 'file' ? '📎 ' : ''}${Utils.esc(m.body.replace(/\s+/g, ' '))}</small></span>
      <button type="button" data-reply-x title="Hủy trả lời" aria-label="Hủy trả lời"><i class="fa-solid fa-xmark"></i></button>` : '';
  },
  /** Bấm ảnh trong tin → xem lớn (nền tối, bấm ra ngoài / Esc để đóng), có nút tải về */
  viewImage(id, name) {
    const d = document.createElement('dialog'); d.className = 'img-view';
    d.innerHTML = `<img src="${CONFIG.API_BASE}/api/files/${id}" alt="${Utils.esc(name)}"><div class="iv-bar"><span>${Utils.esc(name)}</span>
      <a class="btn small" href="${CONFIG.API_BASE}/api/files/${id}" download><i class="fa-solid fa-download"></i> Tải về</a><button type="button" class="btn small ghost" data-x>Đóng</button></div>`;
    document.body.append(d); d.addEventListener('close', () => d.remove());
    d.addEventListener('click', ev => { if (ev.target === d || ev.target.closest('[data-x]')) d.close(); });
    d.showModal();
  },
  goto(root, id) {
    const row = (root.closest('.cbox') || root).querySelector(`[data-mid="${id}"]`); // hộp chat nhỏ: thanh ghim nằm ngoài vùng tin
    if (!row) return Utils.toast('Tin nhắn này nằm xa phía trên, hãy cuộn lên để xem');
    row.scrollIntoView({ block: 'center', behavior: 'smooth' }); row.classList.add('flash'); setTimeout(() => row.classList.remove('flash'), 1600);
  },
  /** Gắn sự kiện một lần cho vùng tin nhắn (root) */
  /** Vuốt để trả lời (mẫu Lucian #078), cảm ứng / bút: kéo tin của người khác sang phải (tin của mình: sang trái); qua ngưỡng thì thả tay là trả lời.
   *  Chuột không dùng (kéo chuột là bôi chọn chữ) — đã có nút trả lời khi rê chuột. */
  swipe(root, getView) {
    const R = 60, ARROW = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M5.5 3.5L2 7l3.5 3.5M2 7h6.5a3.5 3.5 0 0 1 3.5 3.5"/></svg>';
    let st = null, quiet = 0;
    root.addEventListener('pointerdown', ev => {
      if (ev.pointerType === 'mouse' || ev.button > 0) return;
      const bub = ev.target.closest('.chat-bub, .cbox-bub'), row = bub && bub.closest('[data-mid]');
      if (!row || ev.target.closest('a, button, input, textarea') || !row.querySelector('[data-mact="reply"]')) return;
      const wrap = row.querySelector('.msg-wrap'); if (!wrap) return;
      st = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, row, wrap, dir: row.classList.contains('mine') ? -1 : 1, on: false, dx: 0, hit: false, arrow: null };
    });
    root.addEventListener('pointermove', ev => {
      if (!st || ev.pointerId !== st.id) return;
      const dx = (ev.clientX - st.x) * st.dir, dy = ev.clientY - st.y;
      if (!st.on) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { st = null; return; }   // cuộn dọc: bỏ
        if (dx < 8) return;
        st.on = true; st.wrap.classList.add('drag');
        const a = st.arrow = document.createElement('span'); a.className = 'msg-rep' + (st.dir < 0 ? ' rtl' : ''); a.innerHTML = ARROW; a.setAttribute('aria-hidden', 'true');
        a.style.left = (st.dir < 0 ? st.wrap.offsetLeft + st.wrap.offsetWidth - 30 : st.wrap.offsetLeft + 4) + 'px'; st.row.append(a);
      }
      const c = Math.max(0, dx), d = c > R ? R + (c - R) * .3 : c; st.dx = c;
      st.wrap.style.setProperty('--dx', d * st.dir + 'px'); st.row.style.setProperty('--ro', Math.min(1, c / R).toFixed(2));
      st.arrow.classList.toggle('full', c >= R);
      if (c >= R && !st.hit) { st.hit = true; if (navigator.vibrate) navigator.vibrate(8); } else if (c < R) st.hit = false;
    });
    const end = ev => {
      if (!st || (ev && ev.pointerId !== st.id)) return;
      const s = st; st = null; if (!s.on) return;
      s.wrap.classList.remove('drag'); s.wrap.style.setProperty('--dx', '0px'); s.row.style.setProperty('--ro', 0); s.arrow.classList.remove('full'); quiet = Date.now() + 350;
      setTimeout(() => s.arrow.remove(), 450);
      if (s.dx >= R && ev && ev.type === 'pointerup') { const v = getView(), m = v.msgs.find(x => x.id === +s.row.dataset.mid); if (m) v.setReply(m); }
    };
    root.addEventListener('pointerup', end); root.addEventListener('pointercancel', end);
    root.addEventListener('click', ev => { if (Date.now() < quiet) { ev.stopPropagation(); ev.preventDefault(); } }, true);   // thả tay sau khi vuốt: không tính là chạm
  },
  bind(root, getView) {
    this.swipe(root, getView);
    root.addEventListener('click', ev => {
      const g = ev.target.closest('[data-goto]'); if (g) return this.goto(root, +g.dataset.goto);
      const im = ev.target.closest('[data-img]'); if (im) { ev.preventDefault(); return this.viewImage(+im.dataset.img, im.dataset.name || ''); }
      const b = ev.target.closest('[data-mact]'), row = ev.target.closest('[data-mid]');
      if (b && row) { ev.stopPropagation(); return this.act(getView(), getView().msgs.find(m => m.id === +row.dataset.mid), b.dataset.mact, b); }
      if (Utils.isMobile() && row && ev.target.closest('.chat-bub, .cbox-bub') && !ev.target.closest('a')) { // điện thoại: chạm vào tin → hiện / ẩn nút
        root.querySelectorAll('.tools-on').forEach(x => { if (x !== row) x.classList.remove('tools-on'); }); row.classList.toggle('tools-on');
      }
    });
  },
  pop(btn, html) {
    this.close();
    const p = document.createElement('div'); p.className = 'msg-pop'; p.innerHTML = html; document.body.append(p);
    const r = btn.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight;
    p.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
    p.style.top = (r.top - h - 6 > 8 ? r.top - h - 6 : r.bottom + 6) + 'px';
    setTimeout(() => { this.off = ev => { if (!p.contains(ev.target)) this.close(); }; document.addEventListener('click', this.off); document.addEventListener('scroll', this.off, true); });
    return p;
  },
  close() {
    document.querySelectorAll('.msg-pop').forEach(p => p.remove());
    if (this.off) { document.removeEventListener('click', this.off); document.removeEventListener('scroll', this.off, true); this.off = null; }
  },
  async call(view, m, act, body) {
    const r = await Account.api.req('POST', `/api/chat/${view.chatId}/messages/${m.id}/${act}`, body || {});
    if (r && r.id) { const i = view.msgs.findIndex(x => x.id === r.id); if (i >= 0) view.msgs[i] = r; }
    return r;
  },
  async act(view, m, act, btn) {
    if (!m) return;
    const fail = err => Dlg.alert(err.message);
    if (act === 'reply') return view.setReply(m);
    if (act === 'react') {
      const mine = (m.reacts || []).find(r => r.users.includes(view.me.id));
      const p = this.pop(btn, `<div class="msg-emoji">${this.EMOJI.map(e => `<button type="button" data-e="${e}" class="${mine && mine.emoji === e ? 'on' : ''}">${e}</button>`).join('')}</div>`);
      p.onclick = async ev => { const b = ev.target.closest('[data-e]'); if (!b) return; this.close(); try { await this.call(view, m, 'react', { emoji: b.dataset.e }); view.redraw(); } catch (err) { fail(err); } };
      return;
    }
    if (act !== 'more') return;
    const own = m.userId === view.me.id;
    const items = [own && ['recall', 'fa-rotate-left', 'Thu hồi'], m.kind === 'text' && ['forward', 'fa-share', 'Chuyển tiếp'], [m.pinned ? 'unpin' : 'pin', 'fa-thumbtack', m.pinned ? 'Bỏ ghim' : 'Ghim'],
      !own && ['report', 'fa-flag', 'Báo cáo']].filter(Boolean);
    const p = this.pop(btn, `<div class="msg-menu">${items.map(([k, i, t]) => `<button type="button" data-k="${k}"><i class="fa-solid ${i}"></i> ${t}</button>`).join('')}</div>`);
    p.onclick = async ev => {
      const b = ev.target.closest('[data-k]'); if (!b) return; this.close();
      try {
        const k = b.dataset.k;
        if (k === 'recall') { if (!await Dlg.confirm('Mọi người trong cuộc trò chuyện sẽ thấy "Tin nhắn đã thu hồi" thay cho nội dung tin.', { title: 'Thu hồi tin nhắn?', ok: 'Thu hồi', danger: true })) return; await this.call(view, m, 'recall'); view.redraw(); }
        if (k === 'pin' || k === 'unpin') { await this.call(view, m, 'pin', { on: k === 'pin' }); view.refresh(); }
        if (k === 'report') {
          const reason = await Dlg.prompt('Tin nhắn sẽ được gửi tới quản trị viên để xem xét. Lý do (không bắt buộc):', { title: 'Báo cáo tin nhắn', ok: 'Gửi báo cáo' }); if (reason === null) return;
          await this.call(view, m, 'report', { reason }); Utils.toast('Đã gửi báo cáo tới quản trị viên');
        }
        if (k === 'forward') this.forward(view, m);
      } catch (err) { fail(err); }
    };
  },
  /** Chuyển tiếp: chọn cuộc trò chuyện (1–1 / nhóm), bấm Gửi từng nơi giống Facebook */
  async forward(view, m) {
    const e = Utils.esc, d = document.createElement('dialog'); d.className = 'chat-dlg fwd-dlg';
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button><h3><i class="fa-solid fa-share"></i> Chuyển tiếp</h3>
      <div class="fwd-msg">${this.link(m.body)}</div><input class="pick-search" type="search" placeholder="Tìm cuộc trò chuyện…"><div class="pick-list"><div class="chat-hint">Đang tải…</div></div>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Xong</button></div>`;
    document.body.append(d); d.addEventListener('close', () => d.remove());
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    d.showModal();
    try {
      const list = (await MiniChat.quiet('GET', '/api/chat/list')).filter(c => c.kind === 'direct' || c.kind === 'group');
      d.querySelector('.pick-list').innerHTML = list.map(c => `<div class="pick-item" data-q="${e(c.title.toLowerCase())}">${MiniChat.icon(c, 32)}<span><b>${e(c.title)}</b></span>
        <button type="button" class="btn small" data-to="${c.id}">Gửi</button></div>`).join('') || '<div class="chat-hint">Chưa có cuộc trò chuyện nào</div>';
    } catch (err) { d.querySelector('.pick-list').innerHTML = `<div class="chat-hint">${e(err.message)}</div>`; }
    const s = d.querySelector('.pick-search');
    s.oninput = () => { const q = s.value.trim().toLowerCase(); d.querySelectorAll('.pick-item').forEach(x => { x.hidden = !!q && !x.dataset.q.includes(q); }); };
    d.querySelector('.pick-list').onclick = async ev => {
      const b = ev.target.closest('[data-to]'); if (!b) return; b.disabled = true;
      try { await Account.api.req('POST', `/api/chat/${b.dataset.to}/messages`, { forwardOf: m.id }); b.textContent = 'Đã gửi'; b.classList.add('ghost'); if (+b.dataset.to === view.chatId) view.refresh(); }
      catch (err) { b.disabled = false; Dlg.alert(err.message); }
    };
  }
};
