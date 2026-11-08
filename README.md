# Project-91 — QLCV & QLCT

**Project-91** là mã nội bộ của dự án, gồm hai chức năng lớn:

- **QLCV — Quản lý công việc:** nhiệm vụ, chứng thư số, gói thầu, phiếu đề nghị, lịch họp, tin nhắn. Dùng cho nhiều sở của tỉnh (cây tổ chức 4 cấp: UBND tỉnh → sở → phòng / đơn vị → phòng; dữ liệu cô lập theo sở, root xem toàn bộ).
- **QLCT — Quản lý chi tiêu cá nhân:** chức năng ẩn, mỗi người chỉ xem dữ liệu của chính mình (kể cả root không xem được).

- `Web/`: giao diện web
- `Server/`: máy chủ Node.js + SQLite (`cd Server && npm start`)
- `Data/`: dữ liệu, mẫu biên bản và cấu hình riêng (`Data/config.json`), **không đưa lên git**

## Giấy phép

© 2026 Konemiz2532

Phát hành theo giấy phép **GNU Affero General Public License v3.0** (AGPL-3.0), toàn văn trong file [LICENSE](LICENSE).
Ai sao chép, sửa đổi hoặc chạy bản sửa đổi cho người khác dùng qua mạng đều phải công khai toàn bộ mã nguồn theo cùng giấy phép này.
