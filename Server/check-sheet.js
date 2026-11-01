// Chạy: npm run check-sheet [-- "Họ và tên"] — liệt kê trang tính; có tên thì đọc thử trang tính đó, in vài dòng để kiểm tra cột có khớp không
const s = require('./sheet');
(async () => {
  const tabs = await s.listSheets(), want = process.argv[2];
  console.log('Các trang tính:', tabs.map(t => t.name).join(' | '));
  if (!want) return console.log('Thêm họ tên (trùng tên trang tính) để đọc thử, ví dụ: npm run check-sheet -- "Lê Đình Nghĩa"');
  const tab = tabs.find(t => s.nameKey(t.name) === s.nameKey(want));
  if (!tab) throw new Error(`Không có trang tính "${want}"`);
  const t = await s.readTasks(tab);
  console.log(`${tab.name}: ${t.length} nhiệm vụ. 3 dòng cuối:`); console.table(t.slice(-3));
})().catch(e => { console.error('LỖI:', e.message); process.exit(1); });
