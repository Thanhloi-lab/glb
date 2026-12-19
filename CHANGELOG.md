# Changelog — Gemini Local Bridge (GLB)

Ghi nhận các thay đổi đã thực hiện trên dự án **Gemini Local Bridge (GLB)**.

## [Unreleased] — 2026-12-19

### Thêm mới (Added)
- **Mount đầy đủ 4 ổ đĩa Windows vào Docker (`docker-compose.yml`):**
  - Bổ sung volume cho `C:/:/mnt/c`, `D:/:/mnt/d`, `E:/:/mnt/e`, `F:/:/mnt/f` bên cạnh `./workspace:/workspace` để chọn dự án trực tiếp trên toàn bộ các ổ đĩa của máy.
- **API duyệt thư mục trực quan cho môi trường Docker (`gui-server.mjs`):**
  - Thêm endpoint `GET /api/fs-dirs` (chỉ đọc, kiểm tra local origin) trả về danh sách ổ đĩa gốc (`Thư mục mặc định`, `Ổ C`, `Ổ D`, `Ổ E`, `Ổ F`) và các thư mục con (lọc bỏ thư mục hệ thống/`node_modules`/`.git`, giới hạn tối đa 300 mục).
  - Tự động chuẩn hóa đường dẫn Windows (ví dụ `F:\MyProject\app`) sang đường dẫn Linux trong Docker (`/mnt/f/MyProject/app`) trong `POST /api/settings` và hiển thị ngược lại dạng Windows thân thiện trên giao diện.
- **Hộp thoại chọn thư mục trực quan trong Web Dashboard:**
  - Cho phép bấm chọn trực tiếp ổ đĩa `C/D/E/F`, duyệt thư mục con kèm breadcrumb, lọc nhanh tên thư mục và tự gợi ý tên dự án không dấu mà không cần gõ tay đường dẫn Linux.
- **Thao tác nhanh trên Chrome Extension (`chrome-extension/`):**
  - Thêm nút **Chép link MCP**, **Thúc chạy tiếp** (`action: 'force_proceed'` trong `content.js`), **Bảng quản lý** (mở/focus `http://127.0.0.1:8788`), và mục thu gọn **"Tiện ích này giúp bạn làm gì?"**.

### Thay đổi & Tối ưu UI/UX (Changed)
- **Thiết kế lại toàn bộ Web Dashboard sang giao diện tối giản 100% tiếng Việt (`public/index.html`, `public/hq-dashboard.css`, `public/hq-dashboard.js`):**
  - Gỡ bỏ bố cục cũ nhiều tầng phức tạp và thuật ngữ kỹ thuật khó hiểu (*PDCA, Quality Gate, XERJ, DSH Harness, Fleet SLO, Reverse-Contact…*), thay bằng ngôn ngữ tiếng Việt đời thường, dễ hiểu (áp dụng phong cách viết từ skill `humanizer`).
  - Tổ chức lại thanh điều hướng bên trái còn đúng **4 mục chính**:
    1. **Bắt đầu & Kết nối:** Xem và sao chép link MCP trong 1 click, xem dự án đang mở, đổi dự án nhanh, xem trạng thái Gemini và hướng dẫn 3 bước thu gọn.
    2. **Dự án của tôi:** Quản lý danh sách dự án dạng thẻ rõ ràng, mặc định ẩn thư mục hệ thống (`mcp`, `dsh`), hỗ trợ thêm/sửa/xóa và đổi dự án chính không ngắt kết nối.
    3. **Hoạt động & Việc làm:** Quản lý checklist `TASK_PLAN.md` có thanh tiến độ và nhật ký thao tác của Gemini đã Việt hóa (*Đọc file*, *Ghi / sửa file*, *Chạy lệnh*, *Tìm trong mã nguồn…*) kèm bộ lọc (`Tất cả`, `Sửa file`, `Chạy lệnh`, `Lỗi`).
    4. **Cài đặt:** Chọn nhanh **Cách Gemini làm việc** (*Làm dự án dài*, *Chạy gọn một lượt*, *Hỏi đáp từng bước*), **Quyền thực hiện trên máy** (*Tự động hoàn toàn*, *Hỏi khi sửa hoặc chạy lệnh*, *Hỏi mọi thao tác*), quản lý mã bảo mật 24/7 và các nút hệ thống.
  - Giữ tương thích ngược các chuỗi kiểm thử tự động để bộ test `tests/batch-tools.test.mjs` và `tests/workspace-registry.test.mjs` tiếp tục pass.
- **Thiết kế lại giao diện Chrome Extension đồng bộ với Web Dashboard (`chrome-extension/popup.html`, `chrome-extension/popup.js`, `chrome-extension/content.js`, `chrome-extension/manifest.json`):**
  - Chuyển Popup sang nền sáng, 100% tiếng Việt, hiện rõ trạng thái máy chủ GLB, dự án đang mở, trạng thái tab Gemini và thẻ `@Local MCP`.
  - Gộp 2 nút `Activate` / `Pause` thành 1 nút bật/tắt thông minh theo trạng thái thực tế; nút chính tự chuyển giữa **Mở Gemini Web** và **Gắn thẻ `@Local MCP` vào ô chat**.
  - Làm mới nút nổi kéo thả trên `gemini.google.com`: thay ký hiệu `AP` / `▶ N1` bằng nhãn tiếng Việt rõ ràng (**`Tự động`** / **`Tạm dừng`** / **`Đang chạy`**, nút **`▶ Chạy tiếp`** / **`▶ Bật lại`**) và hộp thoại xác nhận tiếng Việt.

### Sửa lỗi (Fixed)
- **Đăng ký `git`, `npm`, `npx`, `rg`, `python3` vào `hostExecutables` (`src/bridge/bridge-schemas.mjs`):** Khắc phục lỗi `Absolute executable path required` và `Executable must be a registered hostExecutable or inside an active workspace` khi Gemini Web gọi trực tiếp các lệnh lập trình này trong Docker Host-Lite mode.
- **Sửa lỗi HTTP 500 tại `GET /api/bookmarklet` (`gui-server.mjs`):** Trả về `200 { ok: false, bookmarklet: '', reason: 'unavailable' }` khi file bookmarklet không tồn tại trên ổ đĩa thay vì ném lỗi 500.
- **Sửa lỗi nút chuyển chế độ thực thi (`public/index.html`, `public/hq-dashboard.js`):** Đồng bộ thuộc tính nút chọn chế độ (`task_mode` / `one_shot` / `interactive`) với API `POST /api/pdca`.
- **Sửa trạng thái con trỏ nút vô hiệu hóa trong Popup Extension (`chrome-extension/popup.html`):** Đổi `cursor: wait` sang `cursor: not-allowed` cho các nút `disabled`.

### Hạ tầng & Kiểm chứng (Infrastructure & Verification)
- Cài đặt **Docker Desktop (v4.103.0)**, **WSL 2 (v3.0.5)**, bật `VirtualMachinePlatform` và `Microsoft-Windows-Subsystem-Linux` trên Windows 11.
- Cài đặt skill **Humanizer** (`https://github.com/blader/humanizer`) vào `C:\Users\cthan\.gemini\config\skills\humanizer`.
- Build và vận hành container `glb-glb-1` (`Up (healthy)`) kèm Cloudflare Quick Tunnel HTTPS tự động.
- Xác minh:
  - `node --check` pass trên `gui-server.mjs`, `public/hq-dashboard.js`, `chrome-extension/popup.js`, `chrome-extension/content.js`, `chrome-extension/background.js`.
  - Test tự động GUI trong Docker (`tests/batch-tools.test.mjs`, `tests/workspace-registry.test.mjs`): **2/2 pass**.
  - Kiểm tra trực quan trên trình duyệt cho cả 4 màn hình Web Dashboard, hộp thoại duyệt thư mục `Ổ F` và Popup Extension: **0 lỗi console, 0 lỗi mạng, không tràn khung ngang**.

### Danh sách file thay đổi trong repo
- `CHANGELOG.md` *(mới)*
- `docker-compose.yml`
- `gui-server.mjs`
- `src/bridge/bridge-schemas.mjs`
- `public/index.html`
- `public/hq-dashboard.css`
- `public/hq-dashboard.js`
- `chrome-extension/manifest.json`
- `chrome-extension/popup.html`
- `chrome-extension/popup.js`
- `chrome-extension/content.js`
