// server/sheet-write.js — ghi NGƯỢC 3 trường do web quản lý (Ưu tiên, Danh mục, Reject) vào Google Sheet qua Apps Script ("Host config/apps-script/Code.gs" — mã chạy trên Google, chỉ lưu trên máy chủ, không trong git).
// Web là bản gốc của 3 trường này, chỉ ghi một chiều web → sheet; mọi trường khác vẫn chỉ đọc từ sheet (sheet.js).
// Mỗi lần sửa: nhiệm vụ vào hàng đợi sheet_outbox (data.db); tiến trình nền gửi theo lô với giá trị MỚI NHẤT trong bảng tasks.
// Apps Script chỉ ghi khi tìm đúng MỘT dòng khớp cả STT lẫn nội dung nhiệm vụ → không bao giờ ghi nhầm dòng.
// Bật khi Data/config.json có SHEET_WRITE_URL (URL ứng dụng web Apps Script) và SHEET_WRITE_TOKEN (mã bí mật, giống TOKEN trong Apps Script).
const cfg = require('./config-server'), { db, tx, setMeta } = require('./db');
const log = (...a) => console.log(new Date().toLocaleString('vi-VN'), ...a);
// Mỗi lô chỉ gồm nhiệm vụ của MỘT trang tính (Apps Script đọc cả trang tính một lần cho cả lô). Cỡ lô tự điều chỉnh theo thời gian Apps Script chạy:
// bắt đầu BATCH; xong dưới 30 giây → gấp đôi (tối đa MAX_BATCH — dòng không đổi Apps Script bỏ qua rất nhanh); quá 80 giây / hết giờ chờ → giảm một nửa
const BATCH = 25, MIN_BATCH = 3, MAX_BATCH = 200, MAX_TRIES = 6;
let size = BATCH;
const enabled = () => !!(cfg.SHEET_WRITE_URL && cfg.SHEET_WRITE_TOKEN);
const STATUS_TEXT = { nosheet: 'Không thấy trang tính trùng tên người chủ trì', notfound: 'Không thấy dòng khớp STT + nội dung nhiệm vụ',
  ambiguous: 'Có nhiều dòng trùng STT + nội dung', invalid: 'Sheet từ chối dữ liệu' };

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

/** Gửi một lô lên Apps Script, trả { ok, results }. Google trả trang lỗi HTML (từ chối dữ liệu, hết giờ chạy...) → lỗi có e.html */
const post = items => call({ items: items.map(x => ({ id: x.task_id, sheet: x.owner, stt: x.stt, task: x.task, priority: x.priority, field: x.field, reject: !!x.reject })) });
async function call(body, ms = 120e3) {
  const r = await fetch(cfg.SHEET_WRITE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(ms),
    body: JSON.stringify({ token: cfg.SHEET_WRITE_TOKEN, ...body }) });
  const text = await r.text();
  let res;
  try { res = JSON.parse(text); } catch {
    // Lấy chữ hiển thị của trang lỗi (VD "Lỗi Dữ liệu bạn đã nhập vào ô E147 vi phạm quy tắc xác thực dữ liệu...")
    const why = text.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ').trim().slice(0, 300);
    const e = new Error(`Apps Script trả về trang lỗi (HTTP ${r.status})${why ? ': ' + why : ''}`);
    e.html = true;
    throw e;
  }
  if (!res.ok) throw new Error(res.error || 'Apps Script báo lỗi');
  return res;
}
/** Hẹn thử lại (giãn dần tới 30 phút); lỗi dữ liệu (dataErr) quá MAX_TRIES lần thì dừng, hiện ở Quản trị › Hệ thống */
function retry(items, msg, dataErr = false) {
  const now = Date.now(), up = db.prepare('UPDATE sheet_outbox SET tries = tries + 1, failed = ?, next_at = ?, last_error = ? WHERE task_id = ?');
  tx(() => items.forEach(x => up.run(dataErr && x.tries + 1 >= MAX_TRIES ? 1 : 0, now + Math.min(30 * 60e3, 30e3 * 2 ** x.tries), msg, x.task_id)));
}

async function flush() {
  if (!enabled() || running) return;
  running = true;
  try {
    for (;;) {
      // nhiệm vụ chờ lâu nhất quyết định trang tính; lô chỉ gồm nhiệm vụ của trang tính đó (nhiệm vụ đã bị xóa: owner rỗng → dọn ngay)
      const first = db.prepare(`SELECT t.owner FROM sheet_outbox o LEFT JOIN tasks t ON t.id = o.task_id
        WHERE o.failed = 0 AND o.next_at <= ? ORDER BY o.queued_at, o.task_id LIMIT 1`).get(Date.now());
      if (!first) return;
      const rows = db.prepare(`SELECT o.task_id, o.tries, t.owner, t.stt, t.task, t.priority, t.field, t.reject FROM sheet_outbox o LEFT JOIN tasks t ON t.id = o.task_id
        WHERE o.failed = 0 AND o.next_at <= ? AND t.owner IS ? ORDER BY o.queued_at, o.task_id LIMIT ${size}`).all(Date.now(), first.owner);
      if (!rows.length) return;
      const gone = rows.filter(r => r.owner == null), live = rows.filter(r => r.owner != null);
      gone.forEach(r => db.prepare('DELETE FROM sheet_outbox WHERE task_id = ?').run(r.task_id)); // nhiệm vụ đã bị xóa khỏi sheet
      if (!live.length) continue;
      let res, t0 = Date.now(), clean = true;
      try { res = await post(live); } catch (e) {
        if (e.name === 'TimeoutError' && live.length > MIN_BATCH) { // Apps Script chạy quá lâu: lô sau nhỏ lại, thử ngay
          size = Math.max(MIN_BATCH, Math.floor(live.length / 2));
          log(`Ghi sheet: lô ${live.length} nhiệm vụ "${live[0].owner}" quá ${Math.round((Date.now() - t0) / 1000)} giây → giảm còn ${size} nhiệm vụ/lô`);
          continue;
        }
        clean = false;
        if (!e.html || live.length === 1) { // lỗi mạng / cấu hình (hoặc chỉ một nhiệm vụ): thử lại sau, giãn dần
          retry(live, e.message, e.html);
          setMeta('sheet_write_error', `${new Date().toISOString()} ${e.message}`);
          log('Ghi sheet: lỗi, sẽ thử lại:', e.message);
          return;
        }
        // Google từ chối CẢ LÔ vì dữ liệu của một nhiệm vụ (VD danh mục không có trong ô thả xuống của sheet)
        // → gửi từng nhiệm vụ, để nhiệm vụ lỗi không chặn các nhiệm vụ khác
        log(`Ghi sheet: lô ${live.length} nhiệm vụ bị từ chối (${e.message}) → gửi từng nhiệm vụ`);
        res = { results: [] };
        for (let i = 0; i < live.length; i++) {
          const x = live[i];
          try { res.results.push(...((await post([x])).results || [])); }
          catch (e1) {
            const rest = e1.html ? [x] : live.slice(i); // mất mạng giữa chừng: các nhiệm vụ còn lại để lượt sau
            retry(rest, e1.message, e1.html);
            rest.forEach(y => res.results.push({ id: y.task_id, status: 'skip' }));
            setMeta('sheet_write_error', `${new Date().toISOString()} "${x.owner}" STT ${x.stt}: ${e1.message}`);
            log(`Ghi sheet: "${x.owner}" STT ${x.stt} lỗi:`, e1.message);
            if (!e1.html) break;
          }
        }
      }
      const secs = (Date.now() - t0) / 1000;
      if (clean && secs < 30 && live.length >= size) size = Math.min(MAX_BATCH, size * 2);
      else if (secs > 80) size = Math.max(MIN_BATCH, Math.floor(size / 2));
      const by = new Map((res.results || []).map(x => [x.id, x])), now = Date.now();
      let ok = 0, bad = 0, same = 0;
      tx(() => live.forEach(x => {
        const r = by.get(x.task_id) || { status: 'notfound' }, st = r.status;
        if (st === 'skip') return; // đã ghi lỗi ở trên
        if (st === 'ok') { db.prepare('DELETE FROM sheet_outbox WHERE task_id = ?').run(x.task_id); ok++; if (r.same) same++; return; }
        // không khớp dòng (sheet vừa sửa nội dung mà web chưa đồng bộ) / sheet từ chối dữ liệu (invalid: ô bị khóa…) → thử lại vài lần rồi mới dừng (hiện ở trang Quản trị)
        const fail = x.tries + 1 >= MAX_TRIES ? 1 : 0; bad++;
        db.prepare('UPDATE sheet_outbox SET tries = tries + 1, failed = ?, next_at = ?, last_error = ? WHERE task_id = ?')
          .run(fail, now + 10 * 60e3, (STATUS_TEXT[st] || st) + (r.error ? ': ' + String(r.error).slice(0, 300) : ''), x.task_id);
      }));
      if (ok) setMeta('sheet_write_ok_at', new Date().toISOString());
      if (clean && !bad) db.prepare("DELETE FROM meta WHERE key = 'sheet_write_error'").run(); // lô trôi chạy → bỏ lỗi cũ (trước đây lỗi cũ hiện mãi ở Quản trị)
      const left = db.prepare('SELECT COUNT(*) AS c FROM sheet_outbox WHERE failed = 0').get().c;
      log(`Ghi sheet: ${ok} nhiệm vụ "${live[0].owner}"${same ? ` (${same} đã đúng sẵn)` : ''} — ${Math.round(secs)} giây` + (bad ? `, ${bad} chưa ghi được (chưa khớp dòng / sheet từ chối)` : '') + (left ? `, còn chờ ${left}` : ''));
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
/** Gửi danh sách mã danh mục nhiệm vụ của web → Apps Script thêm mã còn thiếu vào ô thả xuống cột E của sheet.
 *  Gọi khi thêm / sửa danh mục và lúc khởi động; chỉ gửi khi danh sách khác lần gửi thành công trước (meta sheet_fields).
 *  Apps Script ghi nhận rồi chạy NỀN (trình kích hoạt) → server hỏi tiến độ mỗi 30 giây (tối đa 20 phút), ghi từng trang tính vào log.
 *  Apps Script cũ (chưa có chạy nền) trả về không có cờ queued → chưa coi là xong, lần sau gửi lại */
let syncingFields = false;
async function syncFields() {
  if (!enabled() || syncingFields) return;
  syncingFields = true;
  try { await syncFieldsOnce(); } finally { syncingFields = false; }
}
async function syncFieldsOnce() {
  const codes = db.prepare("SELECT code FROM fields WHERE code <> '' AND org_id IS ? ORDER BY id").all(require('./org').defaultOrgId()).map(r => r.code), sig = JSON.stringify(codes);
  if ((db.prepare("SELECT value FROM meta WHERE key = 'sheet_fields'").get() || {}).value === sig) return;
  try {
    const sheets = db.prepare("SELECT DISTINCT owner FROM tasks WHERE source = 'sheet'").all().map(r => r.owner); // chỉ trang tính của người có nhiệm vụ sheet
    const t0 = Date.now(), res = await call({ action: 'fields', fields: codes, sheets });
    if (!res.queued) return log('Ghi sheet: Apps Script chưa cập nhật bản tự thêm danh mục chạy nền ("Host config/apps-script/Code.gs") — bỏ qua');
    log(`Ghi sheet: đã gửi ${codes.length} danh mục, Apps Script đang thêm vào ô thả xuống cột E (chạy nền)…`);
    let shown = 0, job = null;
    for (let i = 0; i < 40; i++) { // 40 × 30 giây = 20 phút
      await new Promise(r => setTimeout(r, 30e3));
      job = (await call({ action: 'fields_status' })).job;
      if (!job) break;
      (job.info || []).slice(shown).forEach(x => log('  ô thả xuống — ' + x)); shown = (job.info || []).length;
      if (job.done) break;
    }
    if (!job || !job.done) return log(`Ghi sheet: thêm danh mục vào ô thả xuống chưa xong sau ${Math.round((Date.now() - t0) / 60e3)} phút (Apps Script: ${job ? 'đã chạy ' + job.runs + ' lượt' : 'không thấy việc'}) — lần sau gửi lại`);
    setMeta('sheet_fields', sig);
    // nhiệm vụ đã dừng thử (có thể vì danh mục chưa có trong ô thả xuống) → thử lại từ đầu
    const again = db.prepare('UPDATE sheet_outbox SET failed = 0, tries = 0, next_at = ? WHERE failed = 1').run(Date.now()).changes;
    log(`Ghi sheet: xong thêm ${codes.length} danh mục vào ô thả xuống cột E (${job.changed} trang tính có thay đổi, ${Math.round((Date.now() - t0) / 1000)} giây, ${job.runs} lượt)`
      + (again ? `, thử ghi lại ${again} nhiệm vụ đã dừng` : ''));
    if (again) kick(1000);
  } catch (e) { log('Ghi sheet: chưa đồng bộ được danh mục vào ô thả xuống:', e.message); }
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
  syncFields(); kick(5000); // danh mục chạy nền phía Apps Script, không chặn việc ghi nhiệm vụ
}

module.exports = { enabled, enqueue, enqueueAll, flush, status, start, syncFields };
