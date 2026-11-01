// js/config-web.js — cấu hình của GIAO DIỆN WEB (dropdown, màu, số dòng mỗi trang...)
const CONFIG = {
  API_BASE: '',                              // cùng địa chỉ với server (http://localhost:3000)
  DEMO: location.protocol === 'file:',       // mở thẳng file .html → chạy dữ liệu mẫu, không cần server

  ORG_NAME: 'Sở Khoa học và Công nghệ',
  ORG_SHORT: 'SỞ KH&CN',                     // thanh bên của tài khoản chưa thuộc phòng nào      // lĩnh vực "thuộc Sở" (không gắn phòng): mọi phòng dùng chung
  POSITIONS: ['Giám đốc', 'Phó Giám đốc', 'Trưởng phòng', 'Phó Trưởng phòng', 'Chuyên viên', 'Kế toán', 'Chi cục trưởng', 'Phó Chi cục trưởng', 'Chánh Văn phòng', 'Phó Chánh Văn phòng'], // chức vụ (giống POSITIONS ở Server/config-server.js); thứ tự sắp xếp danh sách tài khoản: xem POSITION_RANK ở js/admin.js
  PKG_DUTIES: ['KT', 'ĐT'],                  // trang Gói thầu: lĩnh vực Kế toán, Đấu thầu (giống PKG_DUTIES ở Server/config-server.js) + admin, lãnh đạo
  CTS_DUTY: 'CTS',                           // mã lĩnh vực "Chứng thư số" (giống CTS_DUTY ở Server/config-server.js): luôn thấy mật khẩu thiết bị
  PAGE_SIZES: [20, 50, 100],                 // lựa chọn "Hiển thị ... dòng" ở chân bảng (mặc định 20)

  PRIORITIES: ['Rất cao', 'Cao', 'Thường', 'Thấp'],

  // Danh sách chọn cho chứng thư số (lấy từ sheet "Dropdown")
  DROPDOWNS: {
    issuer: ['VĂN PHÒNG TỈNH ỦY', 'CỤC CHỨNG THỰC SỐ VÀ BẢO MẬT THÔNG TIN'],
    type: ['CTS TỔ CHỨC', 'CTS CÁ NHÂN', 'SIMPKI', 'CTS MẬT TỔ CHỨC', 'CTS MẬT CÁ NHÂN'],
    state: ['ĐÃ ĐỀ NGHỊ', 'CHỜ CẤP PHÁT', 'ĐÃ NHẬN VỀ'],
    hstate: ['ĐANG LƯU TRỮ', 'ĐÃ BÀN GIAO', 'CHỜ THU HỒI', 'ĐÃ THU HỒI']
  },

  // Danh mục nhiệm vụ: nạp từ server (trang "Danh mục nhiệm vụ", chỉ những danh mục được thấy theo lĩnh vực) — mỗi phần tử [mã, tên, mô tả, id]
  FIELDS: [],
  FIELDS_DEMO: [['CKS', 'Chữ ký số'], ['CKSTT', 'Chữ ký số thủ tục'], ['BMNN', 'Bí mật nhà nước'], ['MKTB', 'Mở khóa thiết bị'], ['HNM', 'Hà Nam'],
    ['PGĐ', 'Phó Giám đốc'], ['CKSCC', 'Chữ ký số Công cộng'], ['QLNN', 'Quản lý nhà nước'], ['IOC', 'IOC'], ['NB-S', 'Ninhbinh-S'],
    ['TH', 'Tổng hợp'], ['PhD', 'Phê duyệt'], ['EPAY', 'Giao dịch điện tử'], ['GPY', 'Góp ý']],

  // Màu của dropdown sau khi chọn: mỗi giá trị 1 màu riêng (số = góc màu HSL; 'g' = xám). Lĩnh vực tự tính theo id danh mục.
  TONES: {
    priority: { 'Rất cao': 0, 'Cao': 28, 'Thường': 215, 'Thấp': 'g' },
    state: { 'ĐÃ ĐỀ NGHỊ': 270, 'CHỜ CẤP PHÁT': 36, 'ĐÃ NHẬN VỀ': 175 },
    hstate: { 'ĐANG LƯU TRỮ': 215, 'ĐÃ BÀN GIAO': 140, 'CHỜ THU HỒI': 36, 'ĐÃ THU HỒI': 0 },
    type: { 'CTS TỔ CHỨC': 215, 'CTS CÁ NHÂN': 140, 'SIMPKI': 36, 'CTS MẬT TỔ CHỨC': 270, 'CTS MẬT CÁ NHÂN': 320 },
    field: {}
  },
  // Gói thầu: danh sách chọn theo Luật Đấu thầu 2023 (22/2023/QH15) và Nghị định 24/2024/NĐ-CP. Thêm/bớt tùy ý — giá trị cũ không có trong danh sách vẫn giữ nguyên
  PKG: {
    category: ['Hàng hóa', 'Xây lắp', 'Tư vấn', 'Phi tư vấn', 'Hỗn hợp'],
    method: ['Đấu thầu rộng rãi', 'Đấu thầu hạn chế', 'Chỉ định thầu', 'Chỉ định thầu rút gọn', 'Chào hàng cạnh tranh', 'Mua sắm trực tiếp',
      'Tự thực hiện', 'Mua sắm trực tuyến', 'Đàm phán giá', 'Tham gia thực hiện của cộng đồng', 'Lựa chọn nhà thầu trong trường hợp đặc biệt'],
    mode: ['Một giai đoạn một túi hồ sơ', 'Một giai đoạn hai túi hồ sơ', 'Hai giai đoạn một túi hồ sơ', 'Hai giai đoạn hai túi hồ sơ', 'Quy trình rút gọn'],
    contract_type: ['Trọn gói', 'Theo đơn giá cố định', 'Theo đơn giá điều chỉnh', 'Theo thời gian', 'Theo chi phí cộng phí', 'Theo kết quả đầu ra', 'Theo tỷ lệ phần trăm', 'Hỗn hợp'],
    funding: ['Ngân sách nhà nước', 'Ngân sách tỉnh', 'Ngân sách trung ương', 'Nguồn sự nghiệp', 'Vốn đầu tư công', 'Nguồn thu hợp pháp của đơn vị'],
    payKind: ['Tạm ứng', 'Thanh toán', 'Quyết toán'],   // số đã chi = tổng các đợt có ngày đã chi (ghi số tiền thực chi)
    WARN_DAYS: 30                            // cảnh báo hạn hợp đồng / bảo lãnh trước bao nhiêu ngày
  },
  REFRESH_INTERVAL: 5 * 60 * 1000
};
