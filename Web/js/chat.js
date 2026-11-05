// js/chat.js — trang "Tin nhắn" (messages.html): nhắn tin 1–1, nhóm; kênh hệ thống "Thông báo hệ thống" và "Yêu cầu cần phê duyệt"
// (thẻ yêu cầu xem lĩnh vực, duyệt / từ chối / thu hồi ngay trong tin nhắn). Server: Server/chat.js, Server/requests.js.
// Không có kết nối giữ mở: hỏi tin mới định kỳ khi trang đang hiện (không tính là thao tác, không gia hạn phiên).
class ChatPage {
  constructor(api) {
    this.api = api; this.me = null; this.people = new Map(); this.chats = []; this.cur = null; this.msgs = []; this.members = [];
    this.$ = id => document.getElementById(id);
    const self = this; // cho ChatMsg (thao tác trên từng tin)
    this.view = { get chatId() { return self.cur && self.cur.id; }, get me() { return self.me; }, get people() { return self.people; }, get msgs() { return self.msgs; },
      redraw: () => this.drawMsgs(), refresh: () => this.poll(), setReply: m => this.setReply(m) };
  }
  setReply(m) {
    this.reply = m; const bar = this.$('replyBar'); if (!bar) return;
    bar.innerHTML = ChatMsg.replyBar(m, this.view); bar.hidden = !m;
    if (m) this.$('chatInput').focus();
  }

  /** Gọi API "lặng lẽ" (tự làm mới): không gửi X-Activity */
  async quiet(method, url, body) {
    const r = await fetch(CONFIG.API_BASE + url, { method, cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'qlcv' }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401) return this.api.toLogin('login.html?expired=1');
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Lỗi máy chủ (${r.status})`);
    return d;
  }

  async init() {
    this.me = await this.api.me();
    await Promise.all([this.loadPeople(), this.loadList()]);
    const qs = new URLSearchParams(location.search), to = +qs.get('to'), hash = +(/c=(\d+)/.exec(location.hash) || [])[1];
    if (to) { history.replaceState(null, '', 'messages.html'); this.direct(to); }
    else if (qs.get('new')) { history.replaceState(null, '', 'messages.html'); this.newChat(); }
    else if (hash && this.chats.some(c => c.id === hash)) this.open(hash);
    else if (!Utils.isMobile()) { const first = this.chats.find(c => c.unread) || this.chats[0]; if (first) this.open(first.id); }
    this.bind();
    window.addEventListener('hashchange', () => { // bấm thông báo ở nút chuông khi đang ở trang này
      const id = +(/c=(\d+)/.exec(location.hash) || [])[1]; const m = document.getElementById('noticeMenu'); if (m) m.hidden = true;
      if (id && (!this.cur || this.cur.id !== id)) this.loadList().then(() => this.open(id)).catch(() => {});
    });
    setInterval(() => { if (!document.hidden) this.poll(); }, 4000);
    setInterval(() => { if (!document.hidden) this.loadList().catch(() => {}); }, 15000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { this.poll(); this.loadList().catch(() => {}); } });
  }

  async loadPeople() { this.people = new Map((await this.quiet('GET', '/api/chat/people')).map(p => [p.id, p])); }
  async loadList() { this.chats = await this.quiet('GET', '/api/chat/list'); this.renderList(); }

  // ===== Danh sách cuộc trò chuyện =====
  icon(c, size = 40) {
    if (c.kind === 'direct' && c.other) return Account.avatar(c.other, size).outerHTML;
    const ic = { notice: 'fa-bell', approval: 'fa-clipboard-check', group: 'fa-user-group' }[c.kind] || 'fa-comment';
    return `<span class="avatar chat-ic ${c.kind}" style="width:${size}px;height:${size}px;font-size:${Math.round(size * .42)}px"><i class="fa-solid ${ic}"></i></span>`;
  }
  when(t) {
    if (!t) return '';
    const d = new Date(t), now = new Date(), same = d.toDateString() === now.toDateString();
    if (same) return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    const y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'Hôm qua';
    return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
  }
  renderList() {
    const e = Utils.esc, q = this.$('chatSearch').value.trim().toLowerCase();
    // kênh hệ thống luôn ở trên cùng
    const rank = c => c.kind === 'approval' ? 0 : c.kind === 'notice' ? 1 : 2;
    const list = [...this.chats].sort((a, b) => rank(a) - rank(b) || b.lastAt - a.lastAt).filter(c => !q || c.title.toLowerCase().includes(q));
    this.$('chatList').innerHTML = list.map(c => {
      const last = c.last ? (c.last.userId === this.me.id ? 'Bạn: ' : c.kind === 'group' && c.last.name ? c.last.name.split(' ').pop() + ': ' : '') + c.last.body.replace(/\s+/g, ' ') : 'Chưa có tin nhắn';
      return `<button type="button" class="chat-item${this.cur && this.cur.id === c.id ? ' on' : ''}${c.unread ? ' unread' : ''}" data-id="${c.id}">
        ${this.icon(c)}<span class="ci-main"><span class="ci-top"><b>${e(c.title)}</b><small>${this.when(c.last ? c.last.at : c.lastAt)}</small></span>
        <span class="ci-last">${e(last)}</span></span>${c.unread ? `<span class="ci-badge">${c.unread > 99 ? '99+' : c.unread}</span>` : ''}</button>`;
    }).join('') || `<div class="chat-hint">${q ? 'Không tìm thấy cuộc trò chuyện phù hợp' : 'Chưa có cuộc trò chuyện nào'}</div>`;
  }

  // ===== Một cuộc trò chuyện =====
  async open(id) {
    try {
      const r = await this.quiet('GET', `/api/chat/${id}/messages?full=1`);
      this.cur = { ...r.chat, sys: r.sys }; this.msgs = r.messages; this.more = r.more; this.members = r.members; this.pins = r.pins; this.since = r.now; this.reply = null;
      history.replaceState(null, '', '#c=' + id);
      this.renderThread(true); this.renderList(); this.markRead();
      this.$('chatApp').classList.add('open-thread');
    } catch (err) { Utils.showError(err.message); }
  }
  renderThread(toBottom) {
    const c = this.cur, e = Utils.esc, main = this.$('chatMain');
    const sub = c.kind === 'direct' && c.other ? [c.other.position, c.other.dept].filter(Boolean).join(' · ')
      : c.kind === 'group' ? `${this.members.length} thành viên` : c.kind === 'approval' ? 'Yêu cầu gửi tới bạn để duyệt' : 'Thông báo tự động từ hệ thống';
    main.innerHTML = `<div class="chat-head">
        <button type="button" class="icon-act chat-back" title="Quay lại danh sách" aria-label="Quay lại"><i class="fa-solid fa-arrow-left"></i></button>
        ${this.icon(c, 36)}<div class="ch-title"><b>${e(c.title)}</b><small>${e(sub)}</small></div>
        ${c.kind === 'group' ? '<button type="button" class="icon-act" data-info title="Thành viên nhóm"><i class="fa-solid fa-users-gear"></i></button>' : ''}</div>
      <div id="chatPin"></div><div class="chat-msgs" id="chatMsgs"></div>
      ${c.sys ? '' : '<div class="reply-bar" id="replyBar" hidden></div>'}
      ${c.sys ? `<div class="chat-sysnote"><i class="fa-solid fa-circle-info"></i> Kênh thông báo của hệ thống, không trả lời được.</div>`
        : `<form class="chat-compose" id="chatForm"><textarea id="chatInput" rows="1" maxlength="4000" placeholder="Nhập tin nhắn…" title="Enter để gửi, Shift+Enter xuống dòng" aria-label="Tin nhắn"></textarea>
        ${MiniChat.sendBtn('chat-send')}</form>`}`;
    this.drawMsgs(toBottom);
    const inp = this.$('chatInput');
    if (inp && !Utils.isMobile()) inp.focus();
  }
  linkify(s) { return Utils.esc(s).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, u => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`); }
  dayLabel(t) {
    const d = new Date(t), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
    return d.toDateString() === now.toDateString() ? 'Hôm nay' : d.toDateString() === y.toDateString() ? 'Hôm qua'
      : d.toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
  }
  drawMsgs(toBottom) {
    const box = this.$('chatMsgs'); if (!box) return;
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 80, e = Utils.esc, group = this.cur.kind === 'group';
    const pin = this.$('chatPin'); if (pin) pin.innerHTML = ChatMsg.pinBar(this.pins, this.view);
    let html = this.more ? '<div class="chat-more"><button type="button" class="btn ghost small" data-more>Xem tin cũ hơn</button></div>' : '';
    let prev = null, lastDay = '';
    for (const m of this.msgs) {
      const day = new Date(m.at).toDateString();
      if (day !== lastDay) { html += `<div class="chat-day"><span>${this.dayLabel(m.at)}</span></div>`; lastDay = day; prev = null; }
      const time = new Date(m.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
      if (m.kind === 'event') { html += `<div class="chat-event">${e(m.body)} · ${time}</div>`; prev = null; continue; }
      if (m.kind === 'request') { html += `<div class="chat-row sys" data-mid="${m.id}">${DutyReq.card(m.card, m.body)}<small class="chat-time">${time}</small></div>`; prev = null; continue; }
      const mine = m.userId === this.me.id, sys = !m.userId, who = sys ? null : this.people.get(m.userId) || { fullName: 'Người dùng', username: '' };
      const cont = prev && prev.userId === m.userId && m.at - prev.at < 5 * 60e3;
      html += `<div class="chat-row${mine ? ' mine' : ''}${sys ? ' sys' : ''}${cont ? ' cont' : ''}" data-mid="${m.id}">
        ${mine ? '' : `<span class="chat-av">${cont ? '' : sys ? '<span class="avatar chat-ic notice" style="width:30px;height:30px;font-size:13px"><i class="fa-solid fa-bell"></i></span>' : Account.avatar(who, 30).outerHTML}</span>`}
        <div class="msg-wrap"><div class="chat-bub${ChatMsg.isLike(m) ? ' like' : ''}${m.recalled ? ' recalled' : ''}">${group && !mine && !cont && who ? `<b class="chat-who">${e(who.fullName)}</b>` : ''}<div class="chat-text">${sys ? this.linkify(m.body) + (m.link ? ` <a href="${m.link}">${/^proposals/.test(m.link) ? 'Mở phiếu' : /^tasks/.test(m.link) ? 'Mở nhiệm vụ' : /^meetings/.test(m.link) ? 'Mở cuộc họp' : 'Xem nhiệm vụ tới hạn'}</a>` : '') : ChatMsg.inner(m, this.view)}</div><small class="chat-time">${time}</small></div>${ChatMsg.reacts(m, this.view)}</div>
        ${sys ? '' : ChatMsg.tools(m)}</div>`;
      prev = m;
    }
    if (!this.msgs.length) html += `<div class="chat-hint">${this.cur.sys ? 'Chưa có thông báo nào.' : 'Chưa có tin nhắn. Hãy gửi lời chào!'}</div>`;
    const keep = box.scrollHeight - box.scrollTop;
    box.innerHTML = html;
    if (toBottom === 'keep') box.scrollTop = box.scrollHeight - keep; // vừa tải tin cũ: giữ nguyên chỗ đang xem
    else if (toBottom || near) box.scrollTop = box.scrollHeight;
  }
  markRead() {
    const c = this.cur, last = this.msgs.length ? this.msgs[this.msgs.length - 1].id : 0;
    if (!c || !last || document.hidden) return;
    const item = this.chats.find(x => x.id === c.id);
    if (item && !item.unread && this.readUpTo === last) return;
    this.readUpTo = last;
    this.quiet('POST', `/api/chat/${c.id}/read`, { upTo: last }).then(() => { if (item) { item.unread = 0; this.renderList(); } Inbox.check(); }).catch(() => {});
  }
  async poll() {
    const c = this.cur; if (!c) return;
    try {
      if (c.kind === 'approval') { // thẻ yêu cầu có thể đổi trạng thái (người duyệt khác vừa duyệt) → lấy lại cả trang tin
        const r = await this.quiet('GET', `/api/chat/${c.id}/messages`);
        if (this.cur !== c) return;
        const changed = JSON.stringify(r.messages) !== JSON.stringify(this.msgs.slice(-r.messages.length));
        if (changed) { const old = this.msgs.filter(m => m.id < (r.messages[0] || {}).id); this.msgs = [...old, ...r.messages]; this.drawMsgs(); this.markRead(); }
        return;
      }
      const after = this.msgs.length ? this.msgs[this.msgs.length - 1].id : 0;
      const r = await this.quiet('GET', `/api/chat/${c.id}/messages?after=${after}&since=${this.since || 0}&pins=1`);
      if (this.cur !== c) return;
      this.since = r.now;
      let changed = JSON.stringify(r.pins) !== JSON.stringify(this.pins); this.pins = r.pins; // thu hồi, cảm xúc, ghim
      (r.changed || []).forEach(m => { const i = this.msgs.findIndex(x => x.id === m.id); if (i >= 0 && JSON.stringify(this.msgs[i]) !== JSON.stringify(m)) { this.msgs[i] = m; changed = true; } });
      if (!r.messages.length) { if (changed) this.drawMsgs(); return; }
      this.msgs.push(...r.messages.filter(m => !this.msgs.some(x => x.id === m.id)));
      if (r.messages.some(m => m.kind === 'event') && c.kind === 'group') return this.open(c.id); // thành viên / tên nhóm đổi
      this.drawMsgs(); this.markRead();
    } catch { /* thử lại lần sau */ }
  }
  async send(text) {
    const c = this.cur; if (!c || !text.trim()) return;
    try {
      const m = await this.api.req('POST', `/api/chat/${c.id}/messages`, { body: text, replyTo: this.reply ? this.reply.id : undefined });
      if (this.cur === c && !this.msgs.some(x => x.id === m.id)) { this.msgs.push(m); this.drawMsgs(true); }
      this.setReply(null);
      const item = this.chats.find(x => x.id === c.id);
      if (item) { item.last = { userId: this.me.id, body: m.body, at: m.at }; item.lastAt = m.at; this.renderList(); }
      return true;
    } catch (err) { Utils.showError('Không gửi được tin nhắn: ' + err.message); return false; }
  }
  async direct(userId) {
    try { const r = await this.api.req('POST', '/api/chat/direct', { userId }); await this.loadList(); await this.open(r.id); }
    catch (err) { Utils.showError(err.message); }
  }

  // ===== Thẻ yêu cầu: duyệt / từ chối / thu hồi =====
  async decide(btn) {
    const card = btn.closest('.req-card'), id = +card.dataset.rid, act = btn.dataset.req;
    let note = '';
    if (act === 'reject' || act === 'revoke') {
      note = await Dlg.prompt('Lý do (không bắt buộc), người xin sẽ nhận được trong thông báo:', act === 'reject' ? { title: 'Từ chối yêu cầu', ok: 'Từ chối' } : { title: 'Thu hồi quyền xem', ok: 'Thu hồi' });
      if (note === null) return;
    }
    btn.disabled = true;
    try {
      const r = await this.api.req('POST', `/api/duty-requests/${id}/${act === 'revoke' ? 'revoke' : 'decide'}`, act === 'revoke' ? { note } : { approve: act === 'approve', note });
      this.msgs.forEach(m => { if (m.card && m.card.id === id) m.card = r; });
      this.drawMsgs(); Utils.showError('');
      Utils.toast(act === 'approve' ? 'Đã duyệt yêu cầu' : act === 'reject' ? 'Đã từ chối yêu cầu' : 'Đã thu hồi quyền xem');
    } catch (err) { Utils.showError(err.message); this.poll(); btn.disabled = false; }
  }

  // ===== Hộp thoại: nhắn tin mới, tạo nhóm, thành viên nhóm =====
  pickList(ids, { multi, picked = new Set() } = {}) {
    const e = Utils.esc;
    return ids.map(id => this.people.get(id)).filter(Boolean).map(p => `<label class="pick-item" data-q="${e((p.fullName + ' ' + p.username + ' ' + p.dept).toLowerCase())}">
      ${multi ? `<input type="checkbox" value="${p.id}"${picked.has(p.id) ? ' checked' : ''}>` : `<button type="button" class="pick-btn" data-user="${p.id}" aria-label="Nhắn cho ${e(p.fullName)}"></button>`}
      ${Account.avatar(p, 32).outerHTML}<span><b>${e(p.fullName)}</b><small>${e([p.position, p.dept].filter(Boolean).join(' · ') || p.username)}</small></span></label>`).join('');
  }
  others() { return [...this.people.values()].filter(p => p.id !== this.me.id).map(p => p.id); }
  dialog(html, onReady) {
    const d = this.$('chatDlg');
    d.innerHTML = `<button type="button" class="dialog-x" data-close aria-label="Đóng">&times;</button>${html}`;
    d.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => d.close(); });
    const s = d.querySelector('.pick-search');
    if (s) s.oninput = () => { const q = s.value.trim().toLowerCase(); d.querySelectorAll('.pick-item').forEach(x => { x.hidden = !!q && !x.dataset.q.includes(q); }); };
    onReady(d); d.showModal(); if (s && !Utils.isMobile()) s.focus();
  }
  async newChat() {
    await this.loadPeople().catch(() => {});
    this.dialog(`<h3><i class="fa-solid fa-pen-to-square"></i> Nhắn tin cho…</h3>
      <input class="pick-search" type="search" placeholder="Tìm theo tên, phòng…"><div class="pick-list">${this.pickList(this.others())}</div>`, d => {
      d.querySelector('.pick-list').onclick = ev => { const b = ev.target.closest('.pick-item'); if (!b) return; d.close(); this.direct(+b.querySelector('[data-user]').dataset.user); };
    });
  }
  async newGroup() {
    await this.loadPeople().catch(() => {});
    this.dialog(`<form><h3><i class="fa-solid fa-user-group"></i> Tạo nhóm</h3>
      <label class="chat-field">Tên nhóm<input name="title" maxlength="100" required placeholder="Ví dụ: Tổ công tác chuyển đổi số"></label>
      <input class="pick-search" type="search" placeholder="Tìm người để thêm…"><div class="pick-list">${this.pickList(this.others(), { multi: true })}</div>
      <div class="form-actions"><span class="pick-count muted-s"></span><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn">Tạo nhóm</button></div></form>`, d => {
      const cnt = () => { d.querySelector('.pick-count').textContent = `Đã chọn ${d.querySelectorAll('.pick-list input:checked').length} người`; };
      d.querySelector('.pick-list').onchange = cnt; cnt();
      d.querySelector('form').onsubmit = async ev => {
        ev.preventDefault();
        const members = [...d.querySelectorAll('.pick-list input:checked')].map(i => +i.value);
        if (!members.length) return Dlg.alert('Hãy chọn ít nhất một thành viên');
        try { const r = await this.api.req('POST', '/api/chat/groups', { title: ev.target.title.value, members }); d.close(); await this.loadList(); this.open(r.id); }
        catch (err) { Dlg.alert(err.message); }
      };
    });
  }
  groupInfo() {
    const c = this.cur, e = Utils.esc, admin = this.members.some(m => m.id === this.me.id && m.admin);
    const rows = this.members.map(m => `<div class="pick-item" data-uid="${m.id}">${Account.avatar(m, 32).outerHTML}
      <span><b>${e(m.fullName)}${m.id === this.me.id ? ' (bạn)' : ''}</b><small>${e([m.position, m.dept].filter(Boolean).join(' · '))}</small></span>
      ${m.admin ? '<span class="badge s-info">Quản trị nhóm</span>' : ''}
      ${admin && m.id !== this.me.id ? '<button type="button" class="icon-act danger" data-kick title="Mời ra khỏi nhóm"><i class="fa-solid fa-user-minus"></i></button>' : ''}</div>`).join('');
    this.dialog(`<h3><i class="fa-solid fa-users-gear"></i> ${e(c.title)}</h3>
      ${admin ? `<form class="chat-rename"><label class="chat-field">Tên nhóm<input name="title" maxlength="100" value="${e(c.title)}" required></label><button class="btn small">Đổi tên</button></form>` : ''}
      <h4 class="chat-sub">Thành viên (${this.members.length})</h4><div class="pick-list">${rows}</div>
      ${admin ? '<div class="chat-add"><button type="button" class="btn small" data-add><i class="fa-solid fa-user-plus"></i> Thêm người</button></div>' : ''}
      <div class="form-actions"><button type="button" class="btn danger" data-leave><i class="fa-solid fa-right-from-bracket"></i> Rời nhóm</button><button type="button" class="btn ghost" data-close>Đóng</button></div>`, d => {
      const done = async () => { d.close(); await this.loadList(); this.open(c.id); };
      const rn = d.querySelector('.chat-rename');
      if (rn) rn.onsubmit = async ev => { ev.preventDefault(); try { await this.api.req('PATCH', `/api/chat/${c.id}`, { title: rn.title.value }); done(); } catch (err) { Dlg.alert(err.message); } };
      d.querySelector('.pick-list').onclick = async ev => {
        const b = ev.target.closest('[data-kick]'); if (!b) return;
        const m = this.members.find(x => x.id === +b.closest('[data-uid]').dataset.uid);
        if (!await Dlg.confirm(`Mời ${m.fullName} ra khỏi nhóm?`, { title: 'Mời ra khỏi nhóm', ok: 'Mời ra', danger: true })) return;
        try { await this.api.req('DELETE', `/api/chat/${c.id}/members/${m.id}`); done(); } catch (err) { Dlg.alert(err.message); }
      };
      d.querySelector('[data-leave]').onclick = async () => {
        if (!await Dlg.confirm(`Bạn sẽ không xem được tin nhắn của nhóm "${c.title}" nữa.`, { title: 'Rời nhóm?', ok: 'Rời nhóm', danger: true })) return;
        try { await this.api.req('DELETE', `/api/chat/${c.id}/members/${this.me.id}`); d.close(); this.cur = null; history.replaceState(null, '', 'messages.html'); this.backToList(); await this.loadList(); }
        catch (err) { Dlg.alert(err.message); }
      };
      const add = d.querySelector('[data-add]');
      if (add) add.onclick = () => this.addMembers();
    });
  }
  async addMembers() {
    await this.loadPeople().catch(() => {});
    const c = this.cur, have = new Set(this.members.map(m => m.id)), ids = this.others().filter(id => !have.has(id));
    this.dialog(`<form><h3><i class="fa-solid fa-user-plus"></i> Thêm người vào nhóm</h3>
      <input class="pick-search" type="search" placeholder="Tìm người…"><div class="pick-list">${this.pickList(ids, { multi: true }) || '<div class="chat-hint">Mọi người đều đã ở trong nhóm</div>'}</div>
      <div class="form-actions"><button type="button" class="btn ghost" data-close>Hủy</button><button class="btn">Thêm</button></div></form>`, d => {
      d.querySelector('form').onsubmit = async ev => {
        ev.preventDefault();
        const sel = [...d.querySelectorAll('.pick-list input:checked')].map(i => +i.value);
        if (!sel.length) return Dlg.alert('Chưa chọn ai');
        try { await this.api.req('POST', `/api/chat/${c.id}/members`, { ids: sel }); d.close(); await this.loadList(); this.open(c.id); } catch (err) { Dlg.alert(err.message); }
      };
    });
  }
  backToList() {
    this.$('chatApp').classList.remove('open-thread');
    if (!this.cur) this.$('chatMain').innerHTML = '<div class="chat-empty"><i class="fa-regular fa-comments"></i><p>Chọn một cuộc trò chuyện ở bên trái, hoặc bắt đầu cuộc mới.</p></div>';
  }

  bind() {
    this.$('chatSearch').addEventListener('input', () => this.renderList());
    this.$('chatList').addEventListener('click', ev => { const b = ev.target.closest('.chat-item'); if (b) this.open(+b.dataset.id); });
    this.$('chatNew').addEventListener('click', () => this.newChat());
    this.$('chatGroup').addEventListener('click', () => this.newGroup());
    const main = this.$('chatMain');
    ChatMsg.bind(main, () => this.view);
    main.addEventListener('click', async ev => {
      if (ev.target.closest('.chat-back')) return this.backToList();
      if (ev.target.closest('[data-reply-x]')) return this.setReply(null);
      if (ev.target.closest('[data-info]')) return this.groupInfo();
      const rb = ev.target.closest('button[data-req]'); if (rb) return this.decide(rb);
      if (ev.target.closest('[data-more]')) {
        try {
          const r = await this.quiet('GET', `/api/chat/${this.cur.id}/messages?before=${this.msgs[0].id}`);
          this.msgs = [...r.messages, ...this.msgs]; this.more = r.more; this.drawMsgs('keep');
        } catch (err) { Utils.showError(err.message); }
      }
    });
    main.addEventListener('submit', async ev => {
      if (ev.target.id !== 'chatForm') return;
      ev.preventDefault();
      const inp = this.$('chatInput'), typed = inp.value, text = typed.trim() ? typed : MiniChat.LIKE; // ô trống: bấm nút là gửi Like
      inp.value = ''; this.grow(inp); MiniChat.syncSend(ev.target, inp);
      if (!await this.send(text)) { inp.value = typed; MiniChat.syncSend(ev.target, inp); }
      inp.focus();
    });
    main.addEventListener('keydown', ev => {
      if (ev.target.id === 'chatInput' && ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && !Utils.isMobile()) { ev.preventDefault(); if (ev.target.value.trim()) this.$('chatForm').requestSubmit(); }
    });
    main.addEventListener('input', ev => { if (ev.target.id === 'chatInput') { this.grow(ev.target); MiniChat.syncSend(this.$('chatForm'), ev.target); } });
    (window.RefreshHooks ||= []).push(() => { this.poll(); return this.loadList(); }); // nút làm mới trên thanh trên (app.js: nút xoay + thông báo khi xong)
  }
  grow(t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 160) + 'px'; t.style.overflowY = t.scrollHeight > 160 ? 'auto' : 'hidden'; }
}

window.PageInit = api => { const p = new ChatPage(api); window.__chat = p; p.init().catch(err => Utils.showError(err.message)); };
