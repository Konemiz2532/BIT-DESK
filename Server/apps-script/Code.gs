/**
 * QLCV — Apps Script gắn vào Google Sheet nhiệm vụ: nhận từ web Ưu tiên (cột D), Danh mục (cột E), Reject (cột I) và ghi vào đúng dòng.
 * Chỉ ghi khi tìm được ĐÚNG MỘT dòng khớp cả STT (cột A) lẫn nội dung nhiệm vụ (cột B) trong trang tính trùng tên người chủ trì;
 * không khớp thì bỏ qua (web sẽ báo ở Quản trị › Hệ thống). Không đụng tới cột nào khác.
 *
 * Cài đặt (một lần):
 *  1. Mở Google Sheet → Tiện ích mở rộng → Apps Script → xóa nội dung mặc định, dán toàn bộ file này → Lưu.
 *  2. Biểu tượng bánh răng (Cài đặt dự án) → Thuộc tính tập lệnh → Thêm: Thuộc tính = TOKEN, Giá trị = một chuỗi bí mật dài
 *     (giống hệt SHEET_WRITE_TOKEN trong Data/config.json của server).
 *  3. Triển khai → Tùy chọn triển khai mới → loại "Ứng dụng web": Thực thi với tư cách = Tôi; Người có quyền truy cập = Bất kỳ ai → Triển khai,
 *     cấp quyền khi được hỏi. Chép "URL ứng dụng web" vào SHEET_WRITE_URL trong Data/config.json, rồi khởi động lại server.
 *  Sửa script sau này: Triển khai → Quản lý triển khai → sửa (bút chì) → Phiên bản: Mới → Triển khai (giữ nguyên URL).
 */
var COL = { STT: 1, TASK: 2, PRIORITY: 4, FIELD: 5, REJECT: 9 };

function doPost(e) {
  var out;
  try {
    var d = JSON.parse(e.postData.contents);
    var token = PropertiesService.getScriptProperties().getProperty('TOKEN');
    if (!token || d.token !== token) return json_({ ok: false, error: 'Sai mã bí mật (TOKEN trong Apps Script khác SHEET_WRITE_TOKEN)' });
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
    sh.getRange(rows[0], COL.PRIORITY, 1, 2).setValues([[it.priority || '', it.field || '']]);
    sh.getRange(rows[0], COL.REJECT).setValue(!!it.reject);
    return { id: it.id, status: 'ok' };
  });
}
