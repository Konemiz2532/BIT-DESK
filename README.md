# BIT DESK by BIT DX STUDIO

**BIT Desk** là hệ sinh thái dùng chung một tài khoản và một tên miền, gồm bốn chức năng lớn (mỗi chức năng một giao diện riêng, cùng một phong cách, khác màu chủ đạo):

- **QLCV — Quản lý công việc:** nhiệm vụ, chứng thư số, gói thầu, phiếu đề nghị, lịch công tác (gộp lịch họp), nhắc việc, tin nhắn. Dùng cho nhiều sở của tỉnh (cây tổ chức 4 cấp: UBND tỉnh → sở → phòng / đơn vị → phòng; dữ liệu cô lập theo sở, root xem toàn bộ).
- **QLCT — Quản lý chi tiêu cá nhân:** chức năng ẩn, mỗi người chỉ xem dữ liệu của chính mình (kể cả root không xem được); xuất Excel lịch sử giao dịch.
- **QLTS — Quản lý tài sản:** chữ ký số, thiết bị điện tử, tài sản khác; cấp phát, kiểm kê, khấu hao, nhập từ Excel.
- **QLHTTT — Quản lý hệ thống thông tin:** danh mục hệ thống, sự cố, vòng đời và bảo trì, kết nối liên thông, an toàn thông tin theo cấp độ, lỗ hổng, nhập từ Excel. Phân quyền theo cơ quan pháp nhân (cây cha thấy cây con, có thể giao nhánh cho đơn vị khác); chức năng bật theo từng tổ chức.

Giao diện có sáng / tối (đổi bằng hiệu ứng mở vòng tròn), menu chức năng lớn (nút 9 chấm), tìm kiếm toàn cục, và bản điện thoại riêng: thanh dưới khuyết lõm có bong bóng, giữ lâu cuộc trò chuyện để xem nhanh và ghim.

- `Web/`: giao diện web
- `Server/`: máy chủ Node.js + SQLite (`cd Server && npm start`)
- `Data/`: dữ liệu, mẫu biên bản và cấu hình riêng (`Data/config.json`), **không đưa lên git**

## Tự cài đặt và chạy

Không cần cài CSDL riêng: máy chủ tự tạo các file SQLite trong `Data/` ở lần chạy đầu. Chỉ cần **Node.js 22.13 trở lên** (dùng `node:sqlite` có sẵn, không có thư viện phải cài thêm).

```bash
git clone https://github.com/Konemiz2532/BIT-DESK.git
cd BIT-DESK/Server
npm start            # hoặc: node server.js — mặc định http://127.0.0.1:3000
```

Lần chạy đầu máy chủ tạo `Data/` (data.db, accounts.db, finance.db…) và tài khoản quản trị hệ thống `root` với mật khẩu ngẫu nhiên không ai biết. Hãy lấy quyền đăng nhập bằng ba lệnh, chạy trong thư mục `Server/`:

```bash
node users.js passwd root    # in mật khẩu tạm (dùng được 5 giờ, phải đổi ở lần đăng nhập đầu)
node users.js totp root      # hiện mã QR để quét bằng Google Authenticator — quản trị viên bắt buộc có xác thực 2 lớp
```

Sau đó mở trình duyệt, đăng nhập `root` + mật khẩu tạm + mã 6 số, đổi mật khẩu. Vào **Quản trị** để tạo tổ chức (cây cấp 1–4), phòng, tài khoản người dùng và bật từng chức năng cho tổ chức.

Tuỳ chọn (đặt trong `Data/config.json` hoặc biến môi trường):

| Việc | Cách làm |
|---|---|
| Đổi cổng / cho máy khác trong mạng vào | biến môi trường `PORT`, `HOST=0.0.0.0` |
| Đặt dữ liệu chỗ khác | biến môi trường `DATA_DIR` |
| Chạy sau proxy HTTPS (nginx, Caddy, Tailscale Funnel…) | `"TRUST_PROXY": true` và `"PUBLIC_ORIGINS": ["https://ten-mien-cua-ban"]` |
| Đồng bộ nhiệm vụ từ Google Sheet (không bắt buộc) | `SHEET_ID` trong `Data/config.json` |
| Biên bản Word (bàn giao, thu hồi chứng thư số…) | quản trị viên tổ chức tải file mẫu `.docx` lên ở **Quản trị → Cấu hình tổ chức** (chưa có mẫu thì chức năng xuất biên bản báo rõ lý do) |

Chạy lâu dài: dùng trình giám sát tiến trình như `pm2 start server.js` hoặc `systemd`. **Sao lưu** cả thư mục `Data/` và file khoá mã hoá 2FA `Host config/2fa.key` (nằm cạnh `Server/`, ngoài `Data/` và ngoài git; mất file này thì mọi người phải đăng ký lại Google Authenticator).

Cập nhật bản mới: `git pull` rồi khởi động lại máy chủ; dữ liệu trong `Data/` giữ nguyên.

Dành cho người phát triển: khi thêm bảng / cột mới, chạy `node export-schema.js` (trên máy đang chạy) để làm mới `Server/snapshot-*.sql` — máy cài mới dùng các file này để có đúng cấu trúc CSDL.

## Giấy phép

© 2026 Konemiz2532

Phát hành theo giấy phép **GNU Affero General Public License v3.0** (AGPL-3.0), toàn văn trong file [LICENSE](LICENSE).
Ai sao chép, sửa đổi hoặc chạy bản sửa đổi cho người khác dùng qua mạng đều phải công khai toàn bộ mã nguồn theo cùng giấy phép này.
