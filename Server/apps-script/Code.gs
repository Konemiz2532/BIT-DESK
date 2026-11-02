/**
 * QLCV — Apps Script gắn vào Google Sheet nhiệm vụ: nhận từ web Ưu tiên (cột D), Danh mục (cột E), Reject (cột I) và ghi vào đúng dòng.
 * Chỉ ghi khi tìm được ĐÚNG MỘT dòng khớp cả STT (cột A) lẫn nội dung nhiệm vụ (cột B) trong trang tính trùng tên người chủ trì;
 * không khớp thì bỏ qua (web sẽ báo ở Quản trị › Hệ thống). Không đụng tới cột nào khác.
 * Danh mục mới tạo trên web: tự thêm vào ô thả xuống (xác thực dữ liệu) của cột E — khi ghi, và khi web gửi danh sách danh mục
 * (action "fields": ghi nhận rồi chạy nền bằng trình kích hoạt; web hỏi tiến độ bằng action "fields_status").
 *
 * Cài đặt (một lần):
 *  1. Mở Google Sheet → Tiện ích mở rộng → Apps Script → xóa nội dung mặc định, dán toàn bộ file này → Lưu.
 *  2. Biểu tượng bánh răng (Cài đặt dự án) → Thuộc tính tập lệnh → Thêm: Thuộc tính = TOKEN, Giá trị = một chuỗi bí mật dài
 *     (giống hệt SHEET_WRITE_TOKEN trong Data/config.json của server).
 *  3. Triển khai → Tùy chọn triển khai mới → loại "Ứng dụng web": Thực thi với tư cách = Tôi; Người có quyền truy cập = Bất kỳ ai → Triển khai,
 *     cấp quyền khi được hỏi. Chép "URL ứng dụng web" vào SHEET_WRITE_URL trong Data/config.json, rồi khởi động lại server.
 *  Sửa script sau này: Triển khai → Quản lý triển khai → sửa (bút chì) → Phiên bản: Mới → Triển khai (giữ nguyên URL).
 *  Lần đầu có tự thêm danh mục (cần quyền chạy nền bằng trình kích hoạt): trong trình soạn thảo chọn hàm "caiDat" → Chạy → cấp quyền.
 */
var COL = { STT: 1, TASK: 2, PRIORITY: 4, FIELD: 5, REJECT: 9 };

function doPost(e) {
  var out;
  try {
    var d = JSON.parse(e.postData.contents);
    var token = PropertiesService.getScriptProperties().getProperty('TOKEN');
    if (!token || d.token !== token) return json_({ ok: false, error: 'Sai mã bí mật (TOKEN trong Apps Script khác SHEET_WRITE_TOKEN)' });
    // Danh sách danh mục của web → ô thả xuống cột E: chỉ ghi nhận rồi trả lời ngay, việc sửa chạy NỀN (fieldsJob_) — không bắt web chờ, không giữ khóa lâu
    if (d.action === 'fields') return json_(queueFields_(d.fields || [], d.sheets || []));
    if (d.action === 'fields_status') return json_({ ok: true, fields: true, job: job_() }); // tiến độ + thời gian từng trang tính
    var lock = LockService.getScriptLock();
    lock.waitLock(30000);
    try { out = { ok: true, results: write_(d.items || []) }; } finally { lock.releaseLock(); }
  } catch (err) {
    out = { ok: false, error: String(err) };
  }
  return json_(out);
}

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
/** So khớp không phân biệt hoa thường / khoảng trắng thừa (giống server) */
function key_(s) { return String(s == null ? '' : s).normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase(); }

function write_(items) {
  var sheets = {}, cache = {};
  SpreadsheetApp.getActiveSpreadsheet().getSheets().forEach(function (sh) { sheets[key_(sh.getName())] = sh; });
  return items.map(function (it) {
    var sh = sheets[key_(it.sheet)];
    if (!sh) return { id: it.id, status: 'nosheet' };
    var name = sh.getName();
    if (!cache[name]) { var n = sh.getLastRow(); cache[name] = n ? sh.getRange(1, COL.STT, n, 2).getDisplayValues() : []; }
    var rows = [];
    cache[name].forEach(function (r, i) {
      if (String(r[0]).trim() === String(it.stt).trim() && key_(r[1]) === key_(it.task)) rows.push(i + 1);
    });
    if (rows.length !== 1) return { id: it.id, status: rows.length ? 'ambiguous' : 'notfound' };
    try {
      if (it.field) allow_(sh, rows[0], [it.field]); // danh mục chưa có trong ô thả xuống → thêm vào trước khi ghi
      sh.getRange(rows[0], COL.PRIORITY, 1, 2).setValues([[it.priority || '', it.field || '']]);
      sh.getRange(rows[0], COL.REJECT).setValue(!!it.reject);
      SpreadsheetApp.flush(); // ghi ngay: dữ liệu bị từ chối thì báo lỗi ở đúng nhiệm vụ này, không làm hỏng cả lô
      return { id: it.id, status: 'ok' };
    } catch (err) {
      return { id: it.id, status: 'invalid', error: String(err && err.message || err) };
    }
  });
}

// ===== Đồng bộ danh mục chạy nền: việc (job) lưu trong Thuộc tính tập lệnh, trình kích hoạt hẹn giờ chạy fieldsJob_ =====
/** Chạy tay MỘT lần trong trình soạn thảo (chọn hàm caiDat → Chạy) để cấp quyền tạo trình kích hoạt chạy nền */
function caiDat() { ScriptApp.getProjectTriggers(); Logger.log('Đã cấp quyền. Có thể đóng.'); }
function job_() { var s = PropertiesService.getScriptProperties().getProperty('FIELDS_JOB'); return s ? JSON.parse(s) : null; }
function saveJob_(j) { PropertiesService.getScriptProperties().setProperty('FIELDS_JOB', JSON.stringify(j)); }
function schedule_() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'fieldsJob_') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('fieldsJob_').timeBased().after(1000).create();
}
/** Nhận danh sách mã danh mục + tên trang tính cần xử lý (người chủ trì; trống = mọi trang tính) → tạo việc mới, hẹn chạy nền */
function queueFields_(codes, names) {
  var j = { codes: codes.map(function (c) { return String(c).trim(); }).filter(String), names: names, next: 0, changed: 0, done: false,
    at: new Date().toISOString(), runs: 0, info: [] };
  saveJob_(j); schedule_();
  return { ok: true, fields: true, queued: true };
}
/** Trình kích hoạt: xử lý lần lượt từng trang tính, lưu tiến độ sau mỗi trang; gần 4,5 phút thì hẹn lượt sau chạy tiếp.
 *  info: thời gian từng bước của từng trang tính (để biết chỗ chậm) */
function fieldsJob_() {
  var j = job_(); if (!j || j.done) return;
  var t0 = Date.now(), want = j.names.length ? j.names.map(key_) : null, all = SpreadsheetApp.getActiveSpreadsheet().getSheets();
  j.runs++;
  for (; j.next < all.length; j.next++) {
    var sh = all[j.next]; if (want && want.indexOf(key_(sh.getName())) < 0) continue;
    if (Date.now() - t0 > 270000) { saveJob_(j); schedule_(); return; }
    var lock = LockService.getScriptLock(); if (!lock.tryLock(60000)) { saveJob_(j); schedule_(); return; } // web đang ghi lâu: lượt sau
    try {
      var t = Date.now(), last = sh.getLastRow(), max = sh.getMaxRows(), row = 0, kind = '-';
      var dv = last ? sh.getRange(1, COL.FIELD, last, 1).getDataValidations() : [], tRead = Date.now() - t;
      for (var i = 0; i < dv.length; i++) if (dv[i][0]) { row = i + 1; kind = String(dv[i][0].getCriteriaType()); break; } // ô đầu tiên có ô thả xuống làm mẫu
      var t2 = Date.now(), ch = row ? allow_(sh, row, j.codes) : false;
      if (ch) j.changed++;
      j.info.push(sh.getName() + ': ' + last + '/' + max + ' dòng, ' + kind + ', đọc ' + tRead + 'ms, sửa ' + (Date.now() - t2) + 'ms' + (ch ? ' (đã thêm)' : ''));
      SpreadsheetApp.flush();
    } catch (err) { j.info.push(sh.getName() + ': LỖI ' + String(err && err.message || err)); }
    finally { lock.releaseLock(); }
    saveJob_(j);
  }
  j.done = true; j.finished = new Date().toISOString(); saveJob_(j);
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'fieldsJob_') ScriptApp.deleteTrigger(t); });
}

/** Bảo đảm các giá trị values chọn được ở ô thả xuống cột E (theo quy tắc của ô ở dòng row). Trả về true nếu đã sửa.
 *  - Danh sách gõ tay (VALUE_IN_LIST): thêm giá trị vào danh sách, áp cho mọi ô trong cột đang dùng đúng danh sách cũ.
 *  - Lấy từ vùng ô (VALUE_IN_RANGE, VD trang "Danh mục"): ghi giá trị vào ô trống trong vùng; vùng đầy thì ghi ngay dưới và nới vùng.
 *  Ô không có ô thả xuống / kiểu khác: không đụng tới */
function allow_(sh, row, values) {
  var rule = sh.getRange(row, COL.FIELD).getDataValidation(); if (!rule) return false;
  var T = SpreadsheetApp.DataValidationCriteria, type = rule.getCriteriaType(), args = rule.getCriteriaValues();
  if (type === T.VALUE_IN_LIST) {
    var list = args[0].slice(), have = list.map(key_), miss = values.filter(function (v) { return have.indexOf(key_(v)) < 0; });
    if (!miss.length) return false;
    replaceRule_(sh, T.VALUE_IN_LIST, rule.copy().requireValueInList(list.concat(miss), args[1]).build());
    return true;
  }
  if (type === T.VALUE_IN_RANGE) {
    var src = args[0], cells = src.getDisplayValues(), have2 = [], empty = [];
    for (var i = 0; i < cells.length; i++) { var v = String(cells[i][0]).trim(); if (v) have2.push(key_(v)); else empty.push(i + 1); }
    var miss2 = values.filter(function (v) { return have2.indexOf(key_(v)) < 0; });
    if (!miss2.length) return false;
    var s = src.getSheet(), extra = [];
    miss2.forEach(function (v) { if (empty.length) src.getCell(empty.shift(), 1).setValue(v); else extra.push(v); });
    if (extra.length) { // vùng đầy: ghi tiếp ngay dưới vùng rồi nới quy tắc cho trùm cả các ô mới
      var r0 = src.getRow() + src.getNumRows(), need = r0 + extra.length - 1 - s.getMaxRows();
      if (need > 0) s.insertRowsAfter(s.getMaxRows(), need);
      s.getRange(r0, src.getColumn(), extra.length, 1).setValues(extra.map(function (v) { return [v]; }));
      var bigger = s.getRange(src.getRow(), src.getColumn(), src.getNumRows() + extra.length, src.getNumColumns());
      var next2 = rule.copy().requireValueInRange(bigger, args[1]).build();
      SpreadsheetApp.getActiveSpreadsheet().getSheets().forEach(function (x) { replaceRule_(x, T.VALUE_IN_RANGE, next2); }); // mọi trang tính có ô thả xuống kiểu vùng ô ở cột E
    }
    return true;
  }
  return false;
}
/** Cột E của trang tính sh (cả các dòng trống đã kéo sẵn ô thả xuống): các đoạn ô liền nhau có quy tắc kiểu type → đổi thành next.
 *  Mỗi đoạn một lệnh (thường cả cột là một đoạn) — không xét từng ô bằng lệnh riêng (chậm với hàng nghìn dòng × nhiều trang tính) */
function replaceRule_(sh, type, next) {
  var max = sh.getMaxRows(); if (!max) return;
  var dv = sh.getRange(1, COL.FIELD, max, 1).getDataValidations(), start = 0;
  for (var i = 0; i <= dv.length; i++) {
    var on = i < dv.length && !!dv[i][0] && dv[i][0].getCriteriaType() === type;
    if (on && !start) start = i + 1;
    if (!on && start) { sh.getRange(start, COL.FIELD, i + 1 - start, 1).setDataValidation(next); start = 0; }
  }
}
