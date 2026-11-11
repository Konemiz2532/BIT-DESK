// server/taskx.js — CHECKLIST CON của nhiệm vụ + MẪU NHIỆM VỤ + NHIỆM VỤ LẶP LẠI (Lần 207).
// Checklist: /api/tasks/:id/checklist (xem = người xem được nhiệm vụ; sửa = người sửa được nhiệm vụ: nhiệm vụ web ai thấy thì sửa, nhiệm vụ Google Sheet chỉ chủ trì / quản trị viên; phiên OTP chỉ xem).
// Mẫu: /api/task-templates — CÁ NHÂN (mỗi người chỉ thấy và dùng mẫu của mình; nhiệm vụ tạo ra là của chính người đó). Mẫu có thể lặp hằng tuần (thứ) / hằng tháng (ngày; tháng ngắn lấy ngày cuối tháng).
// Lặp lại: mỗi phút kiểm tra; mẫu đến kỳ → tạo nhiệm vụ web (bắt đầu hôm nay, hạn = hôm nay + số ngày) kèm checklist, báo qua Thông báo; máy chủ tắt thì bật lại tạo MỘT nhiệm vụ cho kỳ gần nhất (không dồn nhiều bản).
const auth = require('./auth'), tier = require('./tier'), chat = require('./chat'), sheet = require('./sheet'), { db } = require('./db'), adb = auth.adb;
db.exec(`CREATE TABLE IF NOT EXISTS task_checklist (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL, text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ck_task ON task_checklist(task_id);
CREATE TABLE IF NOT EXISTS task_templates (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL, name TEXT NOT NULL, task TEXT NOT NULL, priority TEXT NOT NULL DEFAULT '', field TEXT NOT NULL DEFAULT '', basis TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
  checklist TEXT NOT NULL DEFAULT '[]', offset_days INTEGER NOT NULL DEFAULT 7, repeat TEXT NOT NULL DEFAULT 'none', dow INTEGER, dom INTEGER, next_run TEXT, last_run TEXT, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_tpl_owner ON task_templates(owner_id);`);

const p2 = n => String(n).padStart(2, '0'), isoD = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const err = (m, code = 400) => Object.assign(new Error(m), { expose: true, code });
const txt = (v, max) => String(v ?? '').replace(/[ \t]+/g, ' ').trim().slice(0, max);
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return isoD(d); };

/** Ngày chạy kế tiếp (từ `from`, gồm cả `from` nếu incl) */
function nextRun(repeat, dow, dom, from, incl) {
  if (repeat === 'none') return null;
  for (let i = incl ? 0 : 1; i < 400; i++) {
    const iso = addDays(from, i), d = new Date(iso + 'T00:00:00');
    if (repeat === 'weekly' && d.getDay() === dow) return iso;
    if (repeat === 'monthly') { const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); if (d.getDate() === Math.min(dom, last)) return iso; }
  }
  return null;
}
const clean = d => {
  const name = txt(d.name, 120), task = txt(d.task, 500); if (!name || !task) throw err('Cần tên mẫu và nội dung nhiệm vụ.');
  const repeat = ['none', 'weekly', 'monthly'].includes(d.repeat) ? d.repeat : 'none', off = Number.isInteger(+d.offset_days) ? +d.offset_days : 7; if (off < 0 || off > 365) throw err('Hạn tính từ ngày tạo: 0–365 ngày.');
  const dow = repeat === 'weekly' ? +d.dow : null, dom = repeat === 'monthly' ? +d.dom : null;
  if (repeat === 'weekly' && !(dow >= 0 && dow <= 6)) throw err('Chọn thứ trong tuần.'); if (repeat === 'monthly' && !(dom >= 1 && dom <= 31)) throw err('Chọn ngày trong tháng (1–31).');
  const list = (Array.isArray(d.checklist) ? d.checklist : String(d.checklist || '').split(/\r?\n/)).map(x => txt(x, 200)).filter(Boolean).slice(0, 50);
  return { name, task, priority: txt(d.priority, 30), field: txt(d.field, 40), basis: txt(d.basis, 500), note: txt(d.note, 1000), checklist: JSON.stringify(list), offset_days: off, repeat, dow, dom, active: d.active === false || d.active === 0 ? 0 : 1 };
};
const view = t => ({ ...t, checklist: JSON.parse(t.checklist || '[]'), active: !!t.active });

/** Tạo nhiệm vụ web từ mẫu cho chủ mẫu; trả id */
function spawn(t, ctx, when = isoD(new Date())) {
  const o = adb.prepare('SELECT id, full_name, username, department_id, org_id, active FROM users WHERE id = ?').get(t.owner_id); if (!o || !o.active) throw err('Chủ mẫu không còn hoạt động.');
  if (auth.taskSource(o.department_id) === 'sheet') throw err('Phòng của bạn nhập nhiệm vụ từ Google Sheet, không tạo nhiệm vụ trên web.', 403);
  const now = Date.now(), v = { task: t.task, priority: t.priority, field: t.field, basis: t.basis, result: '', note: t.note, reject: 0, done: 0, progress: 0.6, start_date: when, deadline: addDays(when, t.offset_days), dl_hour: 17,
    source: 'web', owner: o.full_name || o.username, owner_id: o.id, department_id: o.department_id || null, org_id: o.org_id ?? require('./org').defaultOrgId(), stt: ctx.nextWebStt(o.id), assigned_by: null, created_by: o.id, created_at: now, updated_at: now }, ks = Object.keys(v);
  let id; db.exec('BEGIN');
  try {
    id = Number(db.prepare(`INSERT INTO tasks (${ks.join(',')}) VALUES (${ks.map(k => '@' + k).join(',')})`).run(v).lastInsertRowid);
    JSON.parse(t.checklist || '[]').forEach((x, i) => db.prepare('INSERT INTO task_checklist (task_id, text, done, sort, created_at) VALUES (?, ?, 0, ?, ?)').run(id, x, i, now));
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return id;
}

async function handle(req, res, p, u, ctx) {
  const m = req.method, { send, readBody, authed } = ctx, ok = (c, o) => (send(res, c, o), true), W = () => authed(req) && !tier.restricted(u);
  // ---- Checklist
  const cm = p.match(/^\/api\/tasks\/(\d+)\/checklist(?:\/(\d+))?$/);
  if (cm) {
    const tid = +cm[1], t = ctx.getTask(tid); if (!t || t.deleted_at || !ctx.visibleTasks(u).some(x => x.id === tid)) return ok(404, { error: 'Không tìm thấy nhiệm vụ' });
    if (m === 'GET' && !cm[2]) return ok(200, db.prepare('SELECT id, text, done FROM task_checklist WHERE task_id = ? ORDER BY sort, id').all(tid).map(x => ({ ...x, done: !!x.done })));
    const can = W() && (t.source === 'web' || ctx.isAdmin(u) || ctx.ownerOf(u) === sheet.nameKey(t.owner)); if (!can) return ok(403, { error: 'Bạn không sửa được checklist của nhiệm vụ này.' });
    if (m === 'POST' && !cm[2]) {
      const d = await readBody(req), text = txt(d.text, 200); if (!text) return ok(400, { error: 'Nội dung việc con trống.' });
      if (db.prepare('SELECT COUNT(*) AS c FROM task_checklist WHERE task_id = ?').get(tid).c >= 100) return ok(400, { error: 'Tối đa 100 việc con.' });
      const id = db.prepare('INSERT INTO task_checklist (task_id, text, done, sort, created_at) VALUES (?, ?, 0, (SELECT COALESCE(MAX(sort), 0) + 1 FROM task_checklist WHERE task_id = ?), ?)').run(tid, text, tid, Date.now()).lastInsertRowid;
      return ok(201, { id: Number(id), text, done: false });
    }
    const row = cm[2] && db.prepare('SELECT * FROM task_checklist WHERE id = ? AND task_id = ?').get(+cm[2], tid); if (!row) return ok(404, { error: 'Không tìm thấy việc con' });
    if (m === 'PATCH') { const d = await readBody(req); if ('done' in d) db.prepare('UPDATE task_checklist SET done = ? WHERE id = ?').run(d.done ? 1 : 0, row.id); if ('text' in d && txt(d.text, 200)) db.prepare('UPDATE task_checklist SET text = ? WHERE id = ?').run(txt(d.text, 200), row.id); return ok(200, { ok: true }); }
    if (m === 'DELETE') { db.prepare('DELETE FROM task_checklist WHERE id = ?').run(row.id); return ok(200, { deleted: row.id }); }
    return ok(404, { error: 'Không có API này' });
  }
  // ---- Mẫu / lặp lại (cá nhân)
  const tm = p.match(/^\/api\/task-templates(?:\/(\d+))?(\/use)?$/); if (!tm) return false;
  if (m === 'GET' && !tm[1]) return ok(200, db.prepare('SELECT * FROM task_templates WHERE owner_id = ? ORDER BY name').all(u.id).map(view));
  if (!W()) return ok(403, { error: 'Tài khoản của bạn chỉ có quyền xem (hoặc phiên OTP hạn chế).' });
  if (m === 'POST' && !tm[1]) {
    if (auth.taskSource(u.departmentId) === 'sheet') return ok(403, { error: 'Phòng của bạn nhập nhiệm vụ từ Google Sheet, không dùng được mẫu nhiệm vụ trên web.' });
    if (db.prepare('SELECT COUNT(*) AS c FROM task_templates WHERE owner_id = ?').get(u.id).c >= 50) return ok(400, { error: 'Tối đa 50 mẫu.' });
    let c; try { c = clean(await readBody(req)); } catch (e) { return ok(e.code || 400, { error: e.message }); }
    const nr = nextRun(c.repeat, c.dow, c.dom, isoD(new Date()), true), id = db.prepare('INSERT INTO task_templates (owner_id, name, task, priority, field, basis, note, checklist, offset_days, repeat, dow, dom, next_run, active, created_at) VALUES (@o, @name, @task, @priority, @field, @basis, @note, @checklist, @offset_days, @repeat, @dow, @dom, @nr, @active, @at)').run({ ...c, o: u.id, nr, at: Date.now() }).lastInsertRowid;
    return ok(201, view(db.prepare('SELECT * FROM task_templates WHERE id = ?').get(id)));
  }
  const cur = tm[1] && db.prepare('SELECT * FROM task_templates WHERE id = ? AND owner_id = ?').get(+tm[1], u.id); if (!cur) return ok(404, { error: 'Không tìm thấy mẫu' });
  if (m === 'DELETE' && !tm[2]) { db.prepare('DELETE FROM task_templates WHERE id = ?').run(cur.id); return ok(200, { deleted: cur.id }); }
  if (m === 'PATCH') {
    let c; try { c = clean({ ...view(cur), ...(await readBody(req)) }); } catch (e) { return ok(e.code || 400, { error: e.message }); }
    const nr = c.repeat === cur.repeat && c.dow === cur.dow && c.dom === cur.dom && cur.next_run ? cur.next_run : nextRun(c.repeat, c.dow, c.dom, isoD(new Date()), true);
    db.prepare('UPDATE task_templates SET name=@name, task=@task, priority=@priority, field=@field, basis=@basis, note=@note, checklist=@checklist, offset_days=@offset_days, repeat=@repeat, dow=@dow, dom=@dom, next_run=@nr, active=@active WHERE id=@id').run({ ...c, nr, id: cur.id });
    return ok(200, view(db.prepare('SELECT * FROM task_templates WHERE id = ?').get(cur.id)));
  }
  if (m === 'POST' && tm[2]) { try { const id = spawn(cur, ctx); auth.audit(u, 'task_from_template', `#${id} từ mẫu "${cur.name}"`, req); return ok(201, { taskId: id }); } catch (e) { return ok(e.code || 400, { error: e.message }); } }
  return ok(404, { error: 'Không có API này' });
}

/** Mỗi phút: mẫu đến kỳ → tạo nhiệm vụ cho chủ mẫu */
function startRecurring(ctx, log = console.log) {
  const tick = () => {
    try {
      const today = isoD(new Date());
      for (const t of db.prepare("SELECT * FROM task_templates WHERE active = 1 AND repeat <> 'none' AND next_run IS NOT NULL AND next_run <= ?").all(today)) {
        const upd = () => db.prepare('UPDATE task_templates SET last_run = ?, next_run = ? WHERE id = ?').run(today, nextRun(t.repeat, t.dow, t.dom, today, false), t.id);
        try { const id = spawn(t, ctx, today); upd(); chat.notify(t.owner_id, `Đã tạo nhiệm vụ lặp lại "${t.name}" — hạn ${addDays(today, t.offset_days).split('-').reverse().join('/')}.`, 'task', id); log(`Nhiệm vụ lặp lại: đã tạo #${id} từ mẫu #${t.id}`); }
        catch (e) { upd(); log(`Nhiệm vụ lặp lại: mẫu #${t.id} bỏ qua kỳ này — ${e.message}`); }
      }
    } catch (e) { log('Lỗi nhiệm vụ lặp lại:', e.message); }
  };
  setTimeout(tick, 15000).unref(); setInterval(tick, 60000).unref();
}
module.exports = { handle, startRecurring, nextRun };
