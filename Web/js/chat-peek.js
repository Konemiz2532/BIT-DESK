// js/chat-peek.js — Lần 309: GIỮ LÂU một cuộc trò chuyện trong danh sách Tin nhắn (điện thoại) → nền mờ, thẻ xem nhanh vài tin gần nhất + menu thao tác
// (Mở · Ghim / Bỏ ghim · Đánh dấu đã đọc). Học theo mẫu Lucian UX #358 (long-press peek): thẻ bung ra từ chính hàng bị giữ theo lò xo, thả ngón tay trên một thao tác để chọn,
// hàng ghim nhảy lên đầu có hoạt ảnh. Ghim là RIÊNG từng người (Server/chat.js chat_members.pinned_at). Chỉ chạy khi màn hình ≤ 860 px. CSS: css/chat-peek.css.
class ChatPeek {
  constructor(page) {
    this.p = page; this.cur = null; this.opened = false; this.skip = false; this.timer = 0; this.sx = 0; this.sy = 0; this.msgs = [];
    this.rm = matchMedia('(prefers-reduced-motion: reduce)'); this.mq = matchMedia('(max-width: 860px)');
    const el = document.createElement('div'); el.className = 'cp'; el.hidden = true;
    el.innerHTML = '<div class="cp-bd"></div><div class="cp-box"><div class="cp-cd" tabindex="-1"><div class="cp-ch"></div><div class="cp-th"></div></div><div class="cp-mn" role="menu" aria-label="Thao tác nhanh"></div></div>';
    document.body.append(el); this.el = el; this.card = el.querySelector('.cp-cd'); this.menu = el.querySelector('.cp-mn');
    this.bind();
  }
  get list() { return this.p.$('chatList'); }
  bind() {
    const L = this.list;
    L.addEventListener('pointerdown', ev => {
      const row = ev.target.closest('.chat-item'); if (!row || ev.button > 0 || !this.mq.matches) return;
      this.sx = ev.clientX; this.sy = ev.clientY; this.opened = false; this.skip = false; row.classList.add('press'); clearTimeout(this.timer);
      this.timer = setTimeout(() => { this.opened = true; this.skip = true; row.classList.remove('press'); this.open(row); }, 480);
      try { row.setPointerCapture(ev.pointerId); } catch { /* không bắt buộc */ }
    });
    L.addEventListener('pointermove', ev => {
      if (!this.opened) { if (this.timer && Math.hypot(ev.clientX - this.sx, ev.clientY - this.sy) > 8) { clearTimeout(this.timer); this.timer = 0; L.querySelectorAll('.press').forEach(x => x.classList.remove('press')); } return; }
      this.menu.querySelectorAll('.cp-ac').forEach(a => { const r = a.getBoundingClientRect(); a.classList.toggle('hl', ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom); });
    });
    const up = () => {
      clearTimeout(this.timer); this.timer = 0; L.querySelectorAll('.press').forEach(x => x.classList.remove('press'));
      if (!this.opened) return; this.opened = false;
      const hl = this.menu.querySelector('.cp-ac.hl'); if (hl) hl.click();   // thả ngón tay đúng trên một thao tác = chọn thao tác đó
    };
    L.addEventListener('pointerup', up); L.addEventListener('pointercancel', up);
    L.addEventListener('contextmenu', ev => { if (this.mq.matches && ev.target.closest('.chat-item')) ev.preventDefault(); });   // menu giữ lâu mặc định của trình duyệt
    L.addEventListener('click', ev => { if (this.skip) { this.skip = false; ev.stopPropagation(); ev.preventDefault(); } }, true);   // thả tay sau khi bung xem nhanh: không mở cuộc trò chuyện
    document.addEventListener('touchmove', ev => { if (this.opened) ev.preventDefault(); }, { passive: false });   // đang giữ: không cuộn danh sách
    this.el.querySelector('.cp-bd').addEventListener('click', () => this.close());
    this.card.addEventListener('click', () => { if (this.cur) this.go(); });
    document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !this.el.hidden) { ev.preventDefault(); this.close(); } });
    window.addEventListener('resize', () => { if (!this.mq.matches && !this.el.hidden) this.close(true); });
  }

  // ===== Mở / đóng =====
  open(row) {
    const c = this.p.chats.find(x => x.id === +row.dataset.id); if (!c) return;
    this.cur = c; this.msgs = [];
    const e = Utils.esc, sys = ['notice', 'approval', 'fb', 'ticket', 'hr'].includes(c.kind);
    this.card.querySelector('.cp-ch').innerHTML = `${this.p.icon(c, 34)}<b>${e(c.title)}</b>`;
    this.card.querySelector('.cp-th').innerHTML = c.last ? `<span class="cp-m">${e(c.last.body)}</span>` : '<span class="cp-ev">Chưa có tin nhắn</span>';
    const act = (k, icon, label) => `<button type="button" class="cp-ac" data-k="${k}" role="menuitem"><span>${label}</span><i class="fa-solid ${icon}" aria-hidden="true"></i></button>`;
    this.menu.innerHTML = act('open', 'fa-comment-dots', 'Mở cuộc trò chuyện') + (sys ? '' : act('pin', 'fa-thumbtack', c.pinnedAt ? 'Bỏ ghim' : 'Ghim lên đầu')) + (c.unread ? act('read', 'fa-check-double', 'Đánh dấu đã đọc') : '');
    this.menu.querySelectorAll('.cp-ac').forEach(b => b.addEventListener('click', ev => { ev.stopPropagation(); this.act(b.dataset.k); }));
    this.el.hidden = false; void this.el.offsetWidth; this.el.classList.add('on'); document.documentElement.classList.add('cp-open');
    const r = row.getBoundingClientRect(), cr = this.card.getBoundingClientRect();
    if (!this.rm.matches && this.card.animate) this.card.animate([{ transform: `translate(${r.left - cr.left}px, ${r.top - cr.top}px) scale(${r.width / cr.width}, ${r.height / (cr.height || 1)})`, opacity: .6 }, { transform: 'none', opacity: 1 }], { duration: 440, easing: 'cubic-bezier(.3,1.3,.5,1)' });
    this.card.focus({ preventScroll: true }); this.fill(c);
  }
  close(instant) {
    if (this.el.hidden) return; this.el.classList.remove('on'); document.documentElement.classList.remove('cp-open');
    const done = () => { if (!this.el.classList.contains('on')) this.el.hidden = true; };
    if (instant || this.rm.matches) done(); else setTimeout(done, 320);
    this.opened = false;
  }
  /** vài tin gần nhất của cuộc trò chuyện (không đánh dấu đã đọc) */
  async fill(c) {
    try {
      const r = await this.p.quiet('GET', `/api/chat/${c.id}/messages`); if (!this.cur || this.cur.id !== c.id) return;
      this.msgs = r.messages || []; const e = Utils.esc, me = this.p.me.id;
      const txt = m => m.recalled ? 'Tin nhắn đã thu hồi' : m.kind === 'file' ? '📎 ' + m.body : m.kind === 'request' ? '📋 ' + m.body : m.kind === 'ticket' || m.kind === 'fbres' ? '🎫 ' + m.body : m.body;
      const last = this.msgs.slice(-4);
      this.card.querySelector('.cp-th').innerHTML = last.length ? last.map(m => m.kind === 'event' ? `<span class="cp-ev">${e(m.body)}</span>` : `<span class="cp-m${m.userId === me ? ' me' : ''}">${e(txt(m))}</span>`).join('') : '<span class="cp-ev">Chưa có tin nhắn</span>';
    } catch { /* giữ dòng tin cuối đã có */ }
  }

  // ===== Thao tác =====
  async act(k) {
    const c = this.cur; if (!c) return;
    if (k === 'open') { this.close(); return this.go(c); }
    try {
      if (k === 'pin') {
        const on = !c.pinnedAt, r = await this.p.quiet('POST', `/api/chat/${c.id}/convpin`, { on });
        this.close(); this.flip(() => { c.pinnedAt = r.pinnedAt; this.p.renderList(); });
        Utils.toast(on ? `Đã ghim "${c.title}" lên đầu` : `Đã bỏ ghim "${c.title}"`);
      } else if (k === 'read') {
        let last = this.msgs.length ? this.msgs[this.msgs.length - 1].id : 0;
        if (!last) { const r = await this.p.quiet('GET', `/api/chat/${c.id}/messages`); last = (r.messages || []).reduce((m, x) => Math.max(m, x.id), 0); }
        await this.p.quiet('POST', `/api/chat/${c.id}/read`, { upTo: last }); c.unread = 0; this.close(); this.p.renderList(); Utils.toast('Đã đánh dấu đã đọc');
      }
    } catch (err) { this.close(); Utils.showError(err.message); }
  }
  go(c = this.cur) { this.close(); this.p.open(c.id); }
  /** hàng đổi chỗ thì trượt từ vị trí cũ sang vị trí mới (như mẫu) */
  flip(change) {
    const L = this.list, pos = () => new Map([...L.querySelectorAll('.chat-item')].map(x => [x.dataset.id, x.getBoundingClientRect().top])), before = pos();
    change();
    if (this.rm.matches) return;
    L.querySelectorAll('.chat-item').forEach(x => { const was = before.get(x.dataset.id); if (was == null) return; const d = was - x.getBoundingClientRect().top; if (d && x.animate) x.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.3,1.2,.4,1)' }); });
  }
}
window.ChatPeek = ChatPeek;
