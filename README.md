# Project-91 — QLCV, QLCT, QLTS & QLHTTT

**Project-91** là mã nội bộ của dự án: một hệ sinh thái dùng chung một tài khoản và một tên miền, gồm bốn chức năng lớn (mỗi chức năng một giao diện riêng, cùng một phong cách, khác màu chủ đạo):

- **QLCV — Quản lý công việc:** nhiệm vụ, chứng thư số, gói thầu, phiếu đề nghị, lịch công tác (gộp lịch họp), nhắc việc, tin nhắn. Dùng cho nhiều sở của tỉnh (cây tổ chức 4 cấp: UBND tỉnh → sở → phòng / đơn vị → phòng; dữ liệu cô lập theo sở, root xem toàn bộ).
- **QLCT — Quản lý chi tiêu cá nhân:** chức năng ẩn, mỗi người chỉ xem dữ liệu của chính mình (kể cả root không xem được); xuất Excel lịch sử giao dịch.
- **QLTS — Quản lý tài sản:** chữ ký số, thiết bị điện tử, tài sản khác; cấp phát, kiểm kê, khấu hao, nhập từ Excel.
- **QLHTTT — Quản lý hệ thống thông tin:** danh mục hệ thống, sự cố, vòng đời và bảo trì, kết nối liên thông, an toàn thông tin theo cấp độ, lỗ hổng, nhập từ Excel. Phân quyền theo cơ quan pháp nhân (cây cha thấy cây con, có thể giao nhánh cho đơn vị khác); chức năng bật theo từng tổ chức.

Giao diện có sáng / tối (đổi bằng hiệu ứng mở vòng tròn), menu chức năng lớn (nút 9 chấm), tìm kiếm toàn cục, và bản điện thoại riêng: thanh dưới khuyết lõm có bong bóng, giữ lâu cuộc trò chuyện để xem nhanh và ghim.

- `Web/`: giao diện web
- `Server/`: máy chủ Node.js + SQLite (`cd Server && npm start`)
- `Data/`: dữ liệu, mẫu biên bản và cấu hình riêng (`Data/config.json`), **không đưa lên git**

Số phiên bản theo dạng `major.minor.patch` (đặt ở `Web/js/config-web.js`): chức năng lớn mới tăng major (QLTS 11, QLHTTT 12), mỗi đợt trong một chức năng tăng minor, sửa lỗi / giao diện tăng patch.

## Giấy phép

© 2026 Konemiz2532

Phát hành theo giấy phép **GNU Affero General Public License v3.0** (AGPL-3.0), toàn văn trong file [LICENSE](LICENSE).
Ai sao chép, sửa đổi hoặc chạy bản sửa đổi cho người khác dùng qua mạng đều phải công khai toàn bộ mã nguồn theo cùng giấy phép này.
