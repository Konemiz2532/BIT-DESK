// js/shell.js — thanh bên + thanh trên DÙNG CHUNG của mọi trang QLCV (Lần 182): trước đây chép lại nguyên khối trong 15 tệp HTML.
// Nạp ĐỒNG BỘ (không defer / async) ở vị trí đầu thân trang, ngay trước <main>; ghi bằng document.write để các tập lệnh khác thấy đủ phần tử như cũ.
// Trang cần: <body data-page="…" data-title="TIÊU ĐỀ Ở THANH TRÊN">, rồi <script src="js/shell.js"></script>, <main>…</main>, <script src="js/shell-end.js"></script> (chân trang), </div> đóng khung.
// Lần 196: mục "Quản lý tài sản" (data-qlts, ẩn tới khi account.js biết quyền) nằm NGAY TRÊN "Quản lý văn bản"; các mục chứng thư cũ (data-cts-old) bị account.js gỡ khi máy chủ bật QLTS.
// Mục menu đang chọn: mục có href trùng tên tệp trang hiện tại. Thêm / đổi mục menu CHỈ sửa ở đây (nhóm Chứng thư / Đấu thầu / Danh mục do account.js dựng lại từ các mục này).
(() => {
  const page = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const TPL = `<aside class="app-sidebar">
    <div>
      <a class="brand" href="index.html" aria-label="Về trang Tổng quan">
        <img class="brand-logo" src="asset/logo_cds.png" alt="Chuyển đổi số" />
        <h1><b class="brand-dept">QUẢN LÝ CÔNG VIỆC</b><span>Sở Khoa học và Công nghệ</span></h1>
      </a>
      <nav>
        <div class="sidebar-sep">Tổng hợp</div>
        <a href="index.html" class="sidebar-link"><i class="fa-solid fa-chart-pie"></i> Tổng quan</a>
        <a href="soon.html" class="sidebar-link"><i class="fa-solid fa-list-check"></i> Nhiệm vụ tới hạn</a>
        <a href="tasks.html" class="sidebar-link"><i class="fa-solid fa-clipboard-list"></i> Nhiệm vụ</a>
        <a href="proposals.html" class="sidebar-link"><i class="fa-solid fa-file-pen"></i> Phiếu đề nghị</a>
        <a href="meetings.html" class="sidebar-link"><i class="fa-solid fa-calendar-days"></i> Lịch họp</a>
        <a href="calendar.html" class="sidebar-link"><i class="fa-solid fa-calendar-week"></i> Lịch công tác</a>
        <a href="reports.html" class="sidebar-link"><i class="fa-solid fa-chart-column"></i> Báo cáo</a>
        <a href="ca.html" class="sidebar-link" data-duty="cts" data-cts-old><i class="fa-solid fa-shield-halved"></i> Thống kê CTS</a>
        <a href="certs.html" class="sidebar-link" data-duty="cts" data-cts-old><i class="fa-solid fa-key"></i> Chứng Thư Số</a>
        <a href="minutes.html" class="sidebar-link" data-duty="cts" data-cts-old><i class="fa-solid fa-file-signature"></i> Biên bản bàn giao</a>
        <a href="packages.html" class="sidebar-link" data-duty="pkg"><i class="fa-solid fa-gavel"></i> Gói thầu</a>
        <a href="taisan.html" class="sidebar-link" data-qlts style="display:none"><i class="fa-solid fa-boxes-stacked"></i> Quản lý tài sản</a>
        <a href="https://qlvbdh.ninhbinh.gov.vn/qlvbdh/" class="sidebar-link" target="_blank" rel="noopener"><i class="fa-solid fa-folder-open"></i> Quản lý văn bản <i class="fa-solid fa-arrow-up-right-from-square ext"></i></a>
        <div class="sidebar-sep">Danh mục</div>
        <a href="fields.html" class="sidebar-link"><i class="fa-solid fa-layer-group"></i> Danh mục nhiệm vụ</a>
        <a href="units.html" class="sidebar-link" data-duty="cts" data-cts-old><i class="fa-solid fa-building"></i> Danh mục đơn vị CTS</a>
      </nav>
    </div>
    <div class="sidebar-bottom">
      <button type="button" id="btnImport" class="sidebar-cta import" data-duty="cts" data-cts-old><i class="fa-solid fa-file-import"></i> Import chứng thư</button>
      <a class="sidebar-cta" data-duty="cts" href="https://docs.google.com/forms/d/e/1FAIpQLSet0KrDj5kRnZjHsn-5sVIKjzSzAsixzJ8F2P4EEGyWp2X98A/viewform" target="_blank" rel="noopener"><i class="fa-solid fa-sim-card"></i> Kích hoạt SIMPKI <i class="fa-solid fa-arrow-up-right-from-square ext"></i></a>
      <div class="sidebar-footer"><i class="fa-solid fa-code"></i> Phát triển bởi <span class="author"></span></div>
    </div>
  </aside>

  <div class="app-main-wrap">
    <div class="topbar">
      <header class="app-header">
        <div class="title">__TITLE__</div>
        <div class="header-left">
          <span class="updated">Ngày cập nhật: <span id="updatedAt">--/--/----</span></span>
          <button id="btnRefresh" title="Làm mới" aria-label="Làm mới dữ liệu"><img class="bit-rf" src="asset/logo-bit.svg" alt="" width="22" height="22"></button>
        </div>
        <button type="button" id="btnSearch" class="gs-bar" title="Tìm kiếm (Ctrl+K)" aria-label="Tìm kiếm toàn cục"><i class="fa-solid fa-magnifying-glass"></i><span>Tìm nhiệm vụ, họp, phiếu, gói thầu, tài sản…</span><kbd>Ctrl K</kbd></button>
        <div class="header-right">
          <button type="button" id="btnChat" class="hdr-icon" title="Tin nhắn" aria-label="Tin nhắn"><i class="fa-solid fa-comment"></i><span class="hdr-badge" hidden></span></button>
          <div id="chatMenu" class="notice-menu chat-menu" hidden></div>
          <button type="button" id="btnNotice" class="hdr-icon" title="Thông báo" aria-label="Thông báo"><i class="fa-solid fa-bell"></i><span class="hdr-badge" hidden></span></button>
          <div id="noticeMenu" class="notice-menu" hidden></div>
          <button id="btnAccount" class="account-btn" title="Tài khoản" aria-label="Tài khoản"><i class="fa-solid fa-circle-user"></i></button>
          <div id="accountMenu" class="account-menu" hidden>
            <div class="muted">Đang tải thông tin tài khoản…</div>
          </div>
        </div>
      </header>
      <div id="errBanner" class="error-banner" role="alert" hidden></div>
    </div>
`;
  const here = '<a href="' + page + '" class="sidebar-link"';
  let out = TPL.replace('__TITLE__', esc(document.body.dataset.title || '')).replace(here, here.slice(0, -1) + ' active"');
  if (page === 'messages.html') out = out.replace('id="btnChat" class="hdr-icon"', 'id="btnChat" class="hdr-icon active"');   // trang Tin nhắn: nút Tin nhắn sáng
  document.write(out + '<script src="js/switcher.js"></script><script src="js/gsearch.js"></script><script src="js/spa.js"></script>');   // Lần 211: spa.js = chuyển trang không tải lại
})();
