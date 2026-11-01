// js/mock.js — dữ liệu mẫu để chạy thử khi chưa kết nối Google Sheet
const Mock = (() => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const day = n => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d; };

  function tasks() {
    seed = 7;
    const fields = CONFIG.FIELDS.map(f => f[0]).slice(0, 8);
    const verbs = ['Xử lý hồ sơ cấp mới', 'Phê duyệt hồ sơ', 'Tham mưu văn bản', 'Hỗ trợ đơn vị', 'Mở khóa thiết bị', 'Báo cáo định kỳ', 'Kiểm tra hệ thống'];
    const list = [];
    for (let i = 1; i <= 80; i++) {
      const t = { stt: String(i), task: `${pick(verbs)} số ${i}`, priority: pick(['Thấp', 'Thường', 'Thường', 'Cao', 'Rất cao']),
        field: pick(fields), basis: rnd() > .5 ? `${1000 + i}/SKHCN-CĐS` : '', result: '', note: '', reject: false,
        done: true, progress: 1, start: day(-60 + i % 30), deadline: day(-30 + i % 20), dlHour: 17 };
      const k = i % 10;
      if (k === 0) { t.done = false; t.deadline = null; t.progress = .5; }            // thường xuyên
      else if (k === 1) { t.done = false; t.deadline = day(i % 3); t.progress = .4; }  // sắp đến hạn (0-2 ngày)
      else if (k === 2) { t.done = false; t.deadline = day(5 + i % 10); t.progress = .2; } // đang mở
      else if (k === 3 && i > 40) { t.done = false; t.deadline = day(-(2 + i % 5)); t.progress = .6; } // trễ
      else if (k === 4 && i > 60) { t.done = false; t.start = day(3); t.deadline = day(10); t.progress = 0; } // lên lịch
      else if (k === 5) t.reject = true;
      list.push(t);
    }
    list.filter(t => +t.stt > 74).forEach(t => { t.start = day(-1); t.field = ''; }); // nhiệm vụ mới: Lĩnh vực chọn trên web
    return list;
  }

  function cts() {
    seed = 11;
    const ho = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Vũ', 'Đặng', 'Bùi', 'Đỗ'], dem = ['Văn', 'Thị', 'Minh', 'Quang', 'Đức'], ten = ['An', 'Bình', 'Cường', 'Dũng', 'Hà', 'Hải', 'Lan', 'Nam', 'Phúc', 'Thu'];
    const wards = [['Châu Sơn', 'PCS'], ['Duy Hà', 'PDH'], ['Đông A', 'PĐA'], ['Hoa Lư', 'PHL'], ['Kim Bảng', 'PKB'], ['Lê Hồ', 'PLH']];
    const rows = [];
    for (let i = 1; i <= 150; i++) {
      const [w, code] = pick(wards), h = day(-60 + (i % 6) * 3);
      const r = { stt: String(i), name: `${pick(ho)} ${pick(dem)} ${pick(ten)}`, device: 'BIT26' + String(60000 + i * 37), code: '',
        issuer: 'VĂN PHÒNG TỈNH ỦY', doc: '1231/SKHCN-CĐS Ngày 05/05/2026', received: day(-70), handover: h,
        minutes: `1231-MXP-${code}-${i % 3 + 1}`, manager: 'ỦY BAN NHÂN DÂN PHƯỜNG ' + w.toUpperCase(),
        type: pick(['CTS MẬT CÁ NHÂN', 'CTS MẬT CÁ NHÂN', 'CTS MẬT CÁ NHÂN', 'CTS CÁ NHÂN', 'SIMPKI']),
        state: 'ĐÃ NHẬN VỀ', hstate: 'ĐÃ BÀN GIAO', password: 'Mk' + (100000 + i * 37), note: '' };
      if (i % 9 === 0) { r.hstate = 'ĐANG LƯU TRỮ'; r.handover = null; r.minutes = ''; }
      if (i % 50 === 0) r.hstate = 'CHỜ THU HỒI';
      if (i > 144) { r.state = 'CHỜ CẤP PHÁT'; r.hstate = ''; r.received = null; r.handover = null; r.minutes = ''; r.issuer = 'CỤC CHỨNG THỰC SỐ VÀ BẢO MẬT THÔNG TIN'; r.manager = 'SỞ KHOA HỌC VÀ CÔNG NGHỆ'; }
      rows.push(r);
    }
    return rows;
  }
  return { tasks, cts };
})();
