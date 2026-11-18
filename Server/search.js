// server/search.js — TÌM KIẾM TOÀN CỤC (Lần 206): một ô tìm → kết quả gom theo loại: nhiệm vụ, cuộc họp, phiếu đề nghị, gói thầu, tài sản (QLTS: mã / tên / serial; KHÔNG tìm mật khẩu hay mã chứng thư số của nhóm nhạy cảm nếu không có quyền).
// Mọi nguồn dùng ĐÚNG hàm quyền của chức năng đó (visibleTasks, meetings.view, proposals.visibleList, packages.visible, assets.access) — không có đường tắt xem dữ liệu ngoài phạm vi.
// GET /api/search?q=  (≥ 2 ký tự; mỗi loại tối đa 8 kết quả, kèm tổng số khớp)
const org = require('./org'), meetings = require('./meetings'), proposals = require('./proposals'), packages = require('./packages'), assets = require('./assets'), todos = require('./todos');
const { db } = require('./db');
const fold = s => String(s ?? '').normalize('NFC').toLowerCase();
const plain = s => fold(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');   // tìm không dấu cũng khớp
const MAX = 8;

function run(u, q, { visibleTasks }) {
  const k = plain(q), hit = (...f) => f.some(x => x != null && plain(x).includes(k)), out = [];
  const add = (kind, label, icon, list, map) => { if (list.length) out.push({ kind, label, icon, total: list.length, items: list.slice(0, MAX).map(map) }); };
  add('task', 'Nhiệm vụ', 'fa-list-check', visibleTasks(u).filter(t => hit(t.task, t.owner, t.field, t.basis, t.result)).sort((a, b) => b.id - a.id), t => ({ title: t.task, sub: [t.owner, t.deadline && 'hạn ' + t.deadline].filter(Boolean).join(' · '), link: `tasks.html?task=${t.id}` }));
  const mp = meetings.names(), now = new Date(), from = new Date(now.getFullYear() - 1, now.getMonth(), 1).toISOString().slice(0, 10);
  add('meeting', 'Cuộc họp', 'fa-calendar-days', db.prepare(`SELECT * FROM meetings WHERE day >= ?${meetings.visibleSql(u)} ORDER BY day DESC`).all(from).map(m => meetings.view(u, m, mp)).filter(v => v.full && hit(v.title, v.chair_name, v.content, (v.people_names || []).join(' '))),
    v => ({ title: v.title, sub: `${v.day.split('-').reverse().join('/')} ${v.start} · ${v.place || ''}`, link: `calendar.html?id=${v.id}` }));
  add('proposal', 'Phiếu đề nghị', 'fa-file-pen', proposals.visibleList(u).filter(p => hit(p.title, p.content)), p => ({ title: p.title || `Phiếu #${p.id}`, sub: `#${p.id}`, link: `proposals.html?id=${p.id}` }));
  // Lần 272: nhắc việc cá nhân — chỉ việc của chính người tìm
  const dmyT = ms => { const d = new Date(ms), p = n => String(n).padStart(2, '0'); return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  add('todo', 'Nhắc việc', 'fa-bell', todos.searchOf(u, hit), r => ({ title: r.title, sub: `${r.status === 'done' ? 'Đã xong' : r.due_at != null ? dmyT(r.due_at) : 'Không hạn'}${r.note ? ' · ' + String(r.note).slice(0, 60) : ''}`, link: `reminders.html?id=${r.id}` }));
  add('hts', 'Hệ thống thông tin', 'fa-server', require('./hts').searchOf(u, hit), r => ({ title: r.title, sub: r.sub, link: r.link }));   // Lần 288: QLHTTT (chỉ hệ thống người này thấy)
  if (packages.pkgOk(u)) add('package', 'Gói thầu', 'fa-gavel', packages.visible(u, db).filter(x => hit(x.name, x.code)), x => ({ title: x.name, sub: x.code || '', link: 'packages.html' }));
  const a = assets.ON ? assets.access(u) : null;
  if (a && (a.device || a.other)) {
    const kinds = ['device', 'other'].filter(g => a[g]);
    const rows = db.prepare(`SELECT x.id, x.code, x.name, x.group_key, x.status, x.dept_id, d.serial FROM assets x LEFT JOIN asset_device d ON d.asset_id = x.id WHERE x.group_key IN (${kinds.map(g => `'${g}'`).join(',')})${org.only(u, 'x.org_id')}`).all()
      .filter(r => (!a.scope[r.group_key] || a.scope[r.group_key].includes(r.dept_id)) && hit(r.code, r.name, r.serial));
    add('asset', 'Tài sản', 'fa-boxes-stacked', rows, r => ({ title: `${r.code} — ${r.name}`, sub: r.status, link: `taisan.html#${r.group_key}` }));
  }
  return out;
}
async function handle(req, res, p, u, ctx) {
  if (p !== '/api/search') return false;
  const q = (new URL(req.url, 'http://x').searchParams.get('q') || '').trim().slice(0, 80);
  if (req.method !== 'GET') { ctx.send(res, 405, { error: 'Chỉ đọc' }); return true; }
  ctx.send(res, 200, { q, groups: q.length >= 2 ? run(u, q, ctx) : [] }); return true;
}
module.exports = { handle, run };
