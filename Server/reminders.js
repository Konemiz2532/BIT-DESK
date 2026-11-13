// server/reminders.js — nhắc việc qua kênh "Thông báo hệ thống" (🔔):
//  1) Báo ngay khi người khác giao / chuyển / sửa / xóa / khôi phục nhiệm vụ web của mình (server.js gọi taskEvent).
//  2) Nhắc hằng ngày lúc DIGEST_TIME các ngày DIGEST_DAYS: nhiệm vụ quá hạn và sắp đến hạn (≤ SOON_DAYS ngày) — cả nhiệm vụ Google Sheet —
//     gửi cho người chủ trì và lãnh đạo TRỰC TIẾP của phòng (dept_lead / sub_lead cùng phòng; không gửi lãnh đạo đơn vị / lãnh đạo Sở);
//     kèm phiếu đề nghị đang mở đã quá / sắp đến thời hạn mong muốn (gửi người đang giữ phiếu). Mỗi người MỘT tin gộp, không có gì thì không gửi.
//     Máy chủ tắt đúng giờ: bật lại trong ngày thì gửi bù (mỗi ngày một lần, ghi meta digest_date).
// Trạng thái tính giống web (Utils.calcStatus): Done / tiến độ 100% = xong; ngày bắt đầu sau hôm nay = lên lịch; không có hạn = thường xuyên;
// trễ = đã qua giờ hạn (dl_hour) của ngày hạn; sắp đến hạn = chưa trễ và còn 0..SOON_DAYS ngày.
const { db, setMeta } = require('./db'), auth = require('./auth'), meetings = require('./meetings'), chat = require('./chat'), sheet = require('./sheet'), cfg = require('./config-server'), { adb } = auth;

const DIGEST_TIME = cfg.DIGEST_TIME || '07:30', DIGEST_DAYS = cfg.DIGEST_DAYS || [1, 2, 3, 4, 5], SOON_DAYS = cfg.SOON_DAYS ?? 3, MAX_LINES = 15, DAY = 864e5;
const p2 = n => String(n).padStart(2, '0');
const isoDay = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
/** Ngày trong CSDL: YYYY-MM-DD hoặc d/m/yyyy (nhiệm vụ sheet cũ) → Date 00:00 giờ máy */
function parseDay(s) {
  s = String(s || '').trim(); let m;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return new Date(+m[1], +m[2] - 1, +m[3]);
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/))) return new Date(+m[3], +m[2] - 1, +m[1]);
  return null;
}
const dmy = d => `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()}`;
const short = (s, n = 90) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

/** Nhiệm vụ cần nhắc: { late, days } — late: đã trễ (days = số ngày quá hạn), không thì sắp đến hạn (days = số ngày còn lại); null = không nhắc */
function dueOf(t, now) {
  if (t.done || t.review === 'pending' || (t.source !== 'web' && t.progress >= 1)) return null;   // nhiệm vụ web: chỉ hoàn thành khi cấp trên xác nhận; đã báo hoàn thành (chờ xác nhận) thì không nhắc trễ
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const st = parseDay(t.start_date); if (st && st > today) return null;
  const dl = parseDay(t.deadline); if (!dl) return null;
  const end = new Date(dl); end.setHours(t.dl_hour ?? 17, 0, 0, 0);
  const days = Math.round((dl - today) / DAY);
  if (end < now) return { late: true, days: -days, dl, hour: t.dl_hour ?? 17 };
  return days <= SOON_DAYS ? { late: false, days, dl, hour: t.dl_hour ?? 17 } : null;
}
const dueText = d => d.late ? (d.days > 0 ? `Quá hạn ${d.days} ngày` : `Quá giờ hạn ${p2(d.hour)}:00 hôm nay`)
  : d.days === 0 ? `Hạn hôm nay ${p2(d.hour)}:00` : `Còn ${d.days} ngày (hạn ${dmy(d.dl)})`;

/** Gom nội dung nhắc của mọi người. Trả về Map(userId → text) */
function buildDigest(now = new Date()) {
  const users = adb.prepare('SELECT id, full_name, username, role, department_id, org_id FROM users WHERE active = 1 AND fin_only = 0').all();
  const byId = new Map(users.map(u => [u.id, u])), byKey = new Map(users.filter(u => u.full_name).map(u => [sheet.nameKey(u.full_name), u]));
  const leadsOf = new Map(); // phòng → lãnh đạo trực tiếp
  for (const u of users) if (auth.DEPT_LEADS.includes(u.role) && u.department_id) (leadsOf.get(u.department_id) || leadsOf.set(u.department_id, []).get(u.department_id)).push(u);
  const box = new Map(), get = id => box.get(id) || box.set(id, { own: [], team: [], props: [], meets: [] }).get(id);
  for (const [id, list] of meetings.todayFor(isoDay(now))) if (byId.has(id)) get(id).meets.push(...list); // cuộc họp hôm nay (người đăng ký, chủ trì, được mời)
  for (const t of db.prepare('SELECT * FROM tasks WHERE deleted_at IS NULL').all()) {
    const owner = t.source === 'web' ? byId.get(t.owner_id) : byKey.get(sheet.nameKey(t.owner)); if (!owner || (t.org_id != null && owner.org_id != null && owner.org_id !== t.org_id)) continue;   // Lần 139: người và nhiệm vụ cùng sở
    const d = dueOf(t, now); if (!d) continue;
    const item = { d, task: t.task, name: owner.full_name || owner.username };
    get(owner.id).own.push(item);
    const dep = t.source === 'web' ? t.department_id : owner.department_id;
    for (const l of leadsOf.get(dep) || []) if (l.id !== owner.id) get(l.id).team.push(item);
  }
  // Phiếu đề nghị đang mở có thời hạn mong muốn đã qua / sắp tới: gửi người đang giữ phiếu (chưa giao: người nhận phiếu; đang xử lý: người được giao)
  const hasProps = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'proposals'").get();
  if (hasProps) {
    const today = new Date(now); today.setHours(0, 0, 0, 0);
    for (const p of db.prepare("SELECT * FROM proposals WHERE status IN ('sent', 'received', 'processing') AND want_date <> ''").all()) {
      const dl = parseDay(p.want_date); if (!dl) continue;
      const days = Math.round((dl - today) / DAY); if (days > SOON_DAYS) continue;
      const holders = p.status === 'processing' && p.assignee_id ? [p.assignee_id]
        : adb.prepare(`SELECT u.id FROM users u JOIN user_duties ud ON ud.user_id = u.id LEFT JOIN departments dp ON dp.id = u.department_id WHERE ud.duty_id = ? AND u.active = 1 AND (u.role IN (${auth.DEPT_LEADS.map(() => '?').join(',')}) OR (u.role = 'admin' AND dp.level = 3))`).all(p.duty_id, ...auth.DEPT_LEADS).map(x => x.id);
      const text = `#${p.id} ${short(p.title, 80)} — ${days < 0 ? `quá thời hạn ${-days} ngày` : days === 0 ? 'thời hạn hôm nay' : `còn ${days} ngày`}`;
      holders.forEach(id => byId.has(id) && get(id).props.push({ days, text }));
    }
  }
  const order = (a, b) => (b.d.late - a.d.late) || (a.d.late ? b.d.days - a.d.days : a.d.days - b.d.days);
  const lines = (list, fmt) => { const s = list.slice(0, MAX_LINES).map(fmt); if (list.length > MAX_LINES) s.push(`  … và ${list.length - MAX_LINES} việc khác`); return s; };
  const out = new Map();
  for (const [id, b] of box) {
    if (!b.own.length && !b.team.length && !b.props.length && !b.meets.length) continue;
    const cnt = l => { const n = l.filter(x => x.d.late).length; return [n ? `${n} quá hạn` : '', l.length - n ? `${l.length - n} sắp đến hạn` : ''].filter(Boolean).join(', '); };
    const parts = [`Nhắc việc ngày ${dmy(now)}`];
    if (b.meets.length) parts.push(`Họp hôm nay (${b.meets.length}):`, ...b.meets.map(x => `• ${x}`));
    if (b.own.length) parts.push(`Việc của bạn (${cnt(b.own)}):`, ...lines(b.own.sort(order), x => `• [${dueText(x.d)}] ${short(x.task)}`));
    if (b.team.length) parts.push(`Việc của phòng (${cnt(b.team)}):`, ...lines(b.team.sort(order), x => `• ${x.name} — [${dueText(x.d)}] ${short(x.task, 70)}`));
    if (b.props.length) parts.push(`Phiếu đề nghị cần xử lý (${b.props.length}):`, ...lines(b.props.sort((a, c) => a.days - c.days), x => `• ${x.text}`));
    const tasks = b.own.length || b.team.length || b.props.length;
    parts.push(tasks ? 'Bấm để mở trang Nhiệm vụ tới hạn.' : 'Bấm để mở Lịch họp.');
    out.set(id, { text: parts.join('\n'), kind: tasks ? 'soon' : 'meetings' });
  }
  return out;
}

/** Gửi nhắc việc cho mọi người (ghi lại ngày đã gửi). Trả về số người nhận */
function sendDigest(now = new Date()) {
  const all = buildDigest(now);
  for (const [id, x] of all) chat.notify(id, x.text, x.kind, 0);
  setMeta('digest_date', isoDay(now)); setMeta('digest_info', JSON.stringify({ at: now.getTime(), users: all.size }));
  return all.size;
}
/** Đến giờ chưa? (ngày làm việc, đã qua DIGEST_TIME, hôm nay chưa gửi) */
function due(now = new Date()) {
  const [h, m] = DIGEST_TIME.split(':').map(Number);
  if (!DIGEST_DAYS.includes(now.getDay()) || now.getHours() * 60 + now.getMinutes() < h * 60 + m) return false;
  const last = db.prepare("SELECT value FROM meta WHERE key = 'digest_date'").get();
  return !last || last.value !== isoDay(now);
}
let timer = null;
/** Kiểm tra mỗi phút; gọi sau lần đồng bộ Google Sheet đầu tiên để số liệu mới nhất */
function start(log = console.log) {
  // Lần đầu cài (chưa từng gửi) mà đã qua giờ gửi: không gửi bù hôm nay — bắt đầu từ lần kế tiếp (admin vẫn bấm "Gửi ngay" được)
  if (due() && !db.prepare("SELECT 1 FROM meta WHERE key = 'digest_date'").get()) { setMeta('digest_date', isoDay(new Date())); log(`Nhắc việc hằng ngày: bật lần đầu, bắt đầu gửi từ ngày làm việc kế tiếp lúc ${DIGEST_TIME}`); }
  const tick = () => { try { if (due()) log(`Nhắc việc hằng ngày: đã gửi cho ${sendDigest()} người`); } catch (e) { log('Lỗi nhắc việc hằng ngày:', e.message); } };
  tick(); timer = setInterval(tick, 60000);
}
const status = () => { const r = db.prepare("SELECT value FROM meta WHERE key = 'digest_info'").get(); return { time: DIGEST_TIME, days: DIGEST_DAYS, soonDays: SOON_DAYS, last: r ? JSON.parse(r.value) : null }; };

// ===== Báo ngay khi người khác thay đổi nhiệm vụ web của mình =====
const LABEL = { task: 'nội dung', priority: 'ưu tiên', field: 'danh mục', basis: 'căn cứ', result: 'kết quả', note: 'ghi chú', reject: 'reject', done: 'Done',
  progress: 'tiến độ', start_date: 'ngày bắt đầu', deadline: 'hạn', dl_hour: 'giờ hạn' };
const hanOf = t => { const d = parseDay(t.deadline); return d ? ` (hạn ${dmy(d)}${t.dl_hour != null && t.dl_hour !== 17 ? ' ' + p2(t.dl_hour) + ':00' : ''})` : ''; };
/** kind: create | assign | edit | delete | restore. u = người thao tác; before / after = dòng tasks trước / sau */
function taskEvent(kind, u, before, after, extra = {}) {
  const t = after || before, who = u.fullName, name = id => { const r = id && adb.prepare('SELECT full_name, username FROM users WHERE id = ?').get(id); return r ? r.full_name || r.username : ''; };
  const send = (id, text) => { if (id && id !== u.id) chat.notify(id, text, 'task', t.id); };
  const q = `"${short(t.task, 120)}"`;
  if (kind === 'create') return send(t.owner_id, `${who} giao bạn nhiệm vụ ${q}${hanOf(t)}.`);
  if (kind === 'assign') {
    send(after.owner_id, `${who} giao bạn nhiệm vụ ${q}${hanOf(after)}.`);
    return send(before.owner_id, `${who} đã chuyển nhiệm vụ ${q} của bạn sang ${name(after.owner_id)}.`);
  }
  if (kind === 'edit') {
    const ch = Object.keys(LABEL).filter(k => String(before[k] ?? '') !== String(after[k] ?? '')); if (!ch.length) return;
    return send(t.owner_id, `${who} đã sửa nhiệm vụ ${q} của bạn: ${ch.map(k => LABEL[k]).join(', ')}${ch.includes('deadline') || ch.includes('dl_hour') ? hanOf(after) : ''}.`);
  }
  const KT = k => k === 'late' ? 'quá hạn' : k === 'ontime' ? 'trong hạn' : '';
  if (kind === 'report') return (extra.to || []).forEach(id => send(id, `${who} báo hoàn thành ${KT(after.claim_kind)} nhiệm vụ ${q}, có minh chứng — chờ bạn xác nhận.`));
  if (kind === 'confirm') return send(t.owner_id, `${who} đã xác nhận nhiệm vụ ${q} hoàn thành ${KT(after.done_kind)}${extra.from && extra.from !== after.done_kind ? ` (bạn báo ${KT(extra.from)}, cấp trên chỉnh lại${after.review_note ? ': ' + short(after.review_note, 160) : ''})` : after.review_note ? ': ' + short(after.review_note, 160) : ''}.`);
  if (kind === 'return') return send(t.owner_id, `${who} chưa chấp nhận kết quả nhiệm vụ ${q}: ${short(after.review_note, 200)}. Nhiệm vụ trở lại trạng thái đang thực hiện.`);
  if (kind === 'reopen') return send(t.owner_id, `${who} đã mở lại nhiệm vụ ${q}${after.review_note ? ': ' + short(after.review_note, 160) : ''}.`);
  if (kind === 'delete') return send(t.owner_id, `${who} đã xóa nhiệm vụ ${q} của bạn (nằm trong Thùng rác, khôi phục được).`);
  if (kind === 'restore') return send(t.owner_id, `${who} đã khôi phục nhiệm vụ ${q} của bạn.`);
}

module.exports = { start, status, sendDigest, buildDigest, due, taskEvent, dueOf, parseDay };
