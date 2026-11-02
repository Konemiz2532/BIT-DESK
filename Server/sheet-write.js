// server/sheet-write.js — ghi NGƯỢC 3 trường do web quản lý (Ưu tiên, Danh mục, Reject) vào Google Sheet qua Apps Script (Server/apps-script/Code.gs).
// Web là bản gốc của 3 trường này, chỉ ghi một chiều web → sheet; mọi trường khác vẫn chỉ đọc từ sheet (sheet.js).
// Mỗi lần sửa: nhiệm vụ vào hàng đợi sheet_outbox (data.db); tiến trình nền gửi theo lô với giá trị MỚI NHẤT trong bảng tasks.
// Apps Script chỉ ghi khi tìm đúng MỘT dòng khớp cả STT lẫn nội dung nhiệm vụ → không bao giờ ghi nhầm dòng.
// Bật khi Data/config.json có SHEET_WRITE_URL (URL ứng dụng web Apps Script) và SHEET_WRITE_TOKEN (mã bí mật, giống TOKEN trong Apps Script).
const cfg = require('./config-server'), { db, tx, setMeta } = require('./db');
const log = (...a) => console.log(new Date().toLocaleString('vi-VN'), ...a);
const BATCH = 100, MAX_TRIES = 6;
const enabled = () => !!(cfg.SHEET_WRITE_URL && cfg.SHEET_WRITE_TOKEN);
const STATUS_TEXT = { nosheet: 'Không thấy trang tính trùng tên người chủ trì', notfound: 'Không thấy dòng khớp STT + nội dung nhiệm vụ',
  ambiguous: 'Có nhiều dòng trùng STT + nội dung' };

let timer = null, running = false;
/** Gửi sớm (gom các lần sửa liên tiếp trong vài giây) */
const kick = (ms = 3000) => { clearTimeout(timer); timer = setTimeout(() => flush().catch(e => log('Ghi sheet lỗi:', e.message)), ms); };

/** Đưa nhiệm vụ vào hàng đợi ghi (ids: một hoặc nhiều id bảng tasks) */
function enqueue(ids) {
  if (!enabled()) return 0;
  const now = Date.now(), ins = db.prepare(`INSERT INTO sheet_outbox (task_id, queued_at, next_at, tries, failed, last_error) VALUES (?, ?, ?, 0, 0, '')
    ON CONFLICT(task_id) DO UPDATE SET queued_at = excluded.queued_at, next_at = excluded.next_at, tries = 0, failed = 0, last_error = ''`);
  const sheetIds = new Set(db.prepare("SELECT id FROM tasks WHERE source = 'sheet'").all().map(r => r.id));
  const list = [].concat(ids).filter(id => sheetIds.has(id)); // nhiệm vụ nhập trên web không bao giờ ghi lên sheet
  if (!list.length) return 0;
  tx(() => list.forEach(id => ins.run(id, now, now)));
  kick();
  return list.length;
}

async function flush() {
  if (!enabled() || running) return;
  running = true;
  try {
    for (;;) {
      const rows = db.prepare(`SELECT o.task_id, o.tries, t.owner, t.stt, t.task, t.priority, t.field, t.reject FROM sheet_outbox o LEFT JOIN tasks t ON t.id = o.task_id
        WHERE o.failed = 0 AND o.next_at <= ? ORDER BY o.queued_at LIMIT ${BATCH}`).all(Date.now());
      if (!rows.length) return;
      const gone = rows.filter(r => r.owner == null), live = rows.filter(r => r.owner != null);
      gone.forEach(r => db.prepare('DELETE FROM sheet_outbox WHERE task_id = ?').run(r.task_id)); // nhiệm vụ đã bị xóa khỏi sheet
      if (!live.length) continue;
      let res;
      try {
        const r = await fetch(cfg.SHEET_WRITE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(120e3),
          body: JSON.stringify({ token: cfg.SHEET_WRITE_TOKEN, items: live.map(x => ({ id: x.task_id, sheet: x.owner, stt: x.stt, task: x.task, priority: x.priority, field: x.field, reject: !!x.reject })) }) });
        const text = await r.text();
        try { res = JSON.parse(text); } catch { throw new Error(`Apps Script trả về không phải JSON (HTTP ${r.status}). Kiểm tra URL và quyền truy cập "Bất kỳ ai".`); }
        if (!res.ok) throw new Error(res.error || 'Apps Script báo lỗi');
      } catch (e) { // lỗi mạng / cấu hình: cả lô thử lại sau, giãn dần
        const now = Date.now(), up = db.prepare('UPDATE sheet_outbox SET tries = tries + 1, next_at = ?, last_error = ? WHERE task_id = ?');
        tx(() => live.forEach(x => up.run(now + Math.min(30 * 60e3, 30e3 * 2 ** x.tries), e.message, x.task_id)));
        setMeta('sheet_write_error', `${new Date().toISOString()} ${e.message}`);
        log('Ghi sheet: lỗi, sẽ thử lại:', e.message);
        return;
      }
      const by = new Map((res.results || []).map(x => [x.id, x.status])), now = Date.now();
      let ok = 0, bad = 0;
      tx(() => live.forEach(x => {
        const st = by.get(x.task_id) || 'notfound';
        if (st === 'ok') { db.prepare('DELETE FROM sheet_outbox WHERE task_id = ?').run(x.task_id); ok++; return; }
        // không khớp dòng: có thể sheet vừa sửa nội dung mà web chưa đồng bộ → thử lại vài lần rồi mới dừng (hiện ở trang Quản trị)
        const fail = x.tries + 1 >= MAX_TRIES ? 1 : 0; bad++;
        db.prepare('UPDATE sheet_outbox SET tries = tries + 1, failed = ?, next_at = ?, last_error = ? WHERE task_id = ?')
          .run(fail, now + 10 * 60e3, STATUS_TEXT[st] || st, x.task_id);
      }));
      if (ok) setMeta('sheet_write_ok_at', new Date().toISOString());
      log(`Ghi sheet: ${ok} nhiệm vụ` + (bad ? `, ${bad} chưa khớp dòng` : ''));
    }
  } finally { running = false; }
}

/** Trạng thái cho trang Quản trị › Hệ thống */
function status() {
  const c = sql => db.prepare(sql).get().c, meta = k => (db.prepare('SELECT value FROM meta WHERE key = ?').get(k) || {}).value || null;
  return { enabled: enabled(), pending: c('SELECT COUNT(*) AS c FROM sheet_outbox WHERE failed = 0'), failed: c('SELECT COUNT(*) AS c FROM sheet_outbox WHERE failed = 1'),
    lastOkAt: meta('sheet_write_ok_at'), lastError: meta('sheet_write_error'),
    failedList: db.prepare(`SELECT o.task_id, o.last_error, t.owner, t.stt, t.task FROM sheet_outbox o LEFT JOIN tasks t ON t.id = o.task_id WHERE o.failed = 1 ORDER BY t.owner, CAST(t.stt AS INTEGER) LIMIT 50`).all() };
}
/** Đưa toàn bộ nhiệm vụ vào hàng đợi (lần đầu bật, hoặc ghi lại sau khi sửa sheet) */
const enqueueAll = () => enqueue(db.prepare("SELECT id FROM tasks WHERE source = 'sheet'").all().map(r => r.id));

function start() {
  if (!enabled()) return;
  log('Ghi ngược Ưu tiên / Danh mục / Reject vào Google Sheet: BẬT');
  // Lần đầu bật: tự đẩy toàn bộ nhiệm vụ lên sheet MỘT lần (sau đó chỉ ghi nhiệm vụ được sửa; muốn ghi lại toàn bộ: nút ở Quản trị › Hệ thống)
  if (!db.prepare("SELECT 1 FROM meta WHERE key = 'sheet_write_initial'").get()) {
    const n = enqueueAll(); setMeta('sheet_write_initial', new Date().toISOString());
    log(`Ghi sheet lần đầu: đưa ${n} nhiệm vụ vào hàng đợi`);
  }
  setInterval(() => flush().catch(e => log('Ghi sheet lỗi:', e.message)), 30e3).unref();
  kick(5000);
}

module.exports = { enabled, enqueue, enqueueAll, flush, status, start };
