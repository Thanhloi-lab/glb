# Changelog — Gemini Local Bridge (GLB)

Ghi nhận các thay đổi đã thực hiện trên dự án **Gemini Local Bridge (GLB)**.

## [Unreleased] — 2026-12-19

### Thêm mới (Added)
- **Đóng gói ứng dụng Windows khay hệ thống `GeminiBridge` (`cmd/win-app/Program.cs`, `scripts/build-win-app.ps1`, `GeminiBridge.exe`) và bộ cài 1-click cho máy mới (`Setup-GeminiBridge.bat`, `scripts/setup-new-pc.ps1`):**
  - App desktop Windows gốc (~19 KB, không hiện cửa sổ đen CMD) chạy ngầm trên Khay hệ thống với icon GLB, tự mở giao diện bảng điều khiển dạng cửa sổ app riêng (`--app=http://127.0.0.1:8788`), tự quản lý `node launcher.mjs` + `cloudflared`, có menu chuột phải tiếng Việt (Mở bảng điều khiển, Sao chép link MCP, Mở Gemini Web, tick **Khởi động cùng Windows**, Khởi động lại, Thoát gọn toàn bộ tiến trình con).
  - Tạo sẵn shortcut `GeminiBridge` trên Desktop và Start Menu.
  - Thêm bộ cài nhanh `Setup-GeminiBridge.bat` cho máy Windows mới: tự kiểm tra/cài Node.js 20+ và `cloudflared`, chạy `npm install`, hướng dẫn tạo `.env` (Cloudflare Named Tunnel hoặc Quick Tunnel), build `GeminiBridge.exe`, tạo shortcut Desktop/Start Menu và khởi chạy luôn.
- **Hỗ trợ Cloudflare Named Tunnel với tên miền riêng (`launcher.mjs`, `env.example`):**
  - Thêm hỗ trợ `CLOUDFLARE_DOMAIN` và `CLOUDFLARE_TUNNEL_TOKEN` (ẩn token trong log lỗi) để chạy link HTTPS cố định vĩnh viễn không đổi khi tắt/mở máy (ví dụ `https://mcp.anxin.online/mcp/<SECRET>`).
- **Mount đầy đủ 4 ổ đĩa Windows vào Docker (`docker-compose.yml`):**
  - Bổ sung volume cho `C:/:/mnt/c`, `D:/:/mnt/d`, `E:/:/mnt/e`, `F:/:/mnt/f` bên cạnh `./workspace:/workspace` để chọn dự án trực tiếp trên toàn bộ các ổ đĩa của máy.
- **API duyệt thư mục trực quan cho môi trường Docker (`gui-server.mjs`):**
  - Thêm endpoint `GET /api/fs-dirs` (chỉ đọc, kiểm tra local origin) trả về danh sách ổ đĩa gốc (`Thư mục mặc định`, `Ổ C`, `Ổ D`, `Ổ E`, `Ổ F`) và các thư mục con (lọc bỏ thư mục hệ thống/`node_modules`/`.git`, giới hạn tối đa 300 mục).
  - Tự động chuẩn hóa đường dẫn Windows (ví dụ `F:\MyProject\app`) sang đường dẫn Linux trong Docker (`/mnt/f/MyProject/app`) trong `POST /api/settings` và hiển thị ngược lại dạng Windows thân thiện trên giao diện.
- **Hộp thoại chọn thư mục trực quan trong Web Dashboard:**
  - Cho phép bấm chọn trực tiếp ổ đĩa `C/D/E/F`, duyệt thư mục con kèm breadcrumb, lọc nhanh tên thư mục và tự gợi ý tên dự án không dấu mà không cần gõ tay đường dẫn Linux.
- **Thao tác nhanh trên Chrome Extension (`chrome-extension/`):**
  - Thêm công tắc **Tự gắn `@Local MCP` mỗi lần hỏi** (`glbAutoTagEnabled` lưu qua `chrome.storage.local`) tự động chèn sẵn thẻ `@Local MCP` ở đầu ô chat cho mỗi cuộc trò chuyện/câu hỏi mới (và tôn trọng nếu người dùng tự xóa thẻ bằng Backspace trong câu đó).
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
- **Khắc phục triệt để lỗi không tự gắn thẻ `@Local MCP` trên Chrome Extension (`chrome-extension/content.js`, `chrome-extension/popup.html`, `chrome-extension/popup.js`, `chrome-extension/manifest.json` — v7.7.6):**
  - Bỏ ràng buộc chỉ nhận `.ql-editor`, hỗ trợ mọi ô nhập `contenteditable` / `textarea` và Shadow DOM trên giao diện Gemini Web mới (`Chat | Task`).
  - Khi bấm nút `+ Gắn thẻ @Local MCP vào ô chat` trong popup, popup tự đóng trước rồi trả tiêu điểm về tab Gemini rồi mới chèn `@` (tránh tình trạng popup giữ focus khiến menu `@` không mở), kèm thông báo toast ngắn ngay trên trang Gemini.
  - Bổ sung cơ chế chặn lúc gửi tin nhắn (**nhấn Enter** hoặc **bấm nút Gửi / Send**): nếu công tắc tự gắn đang bật và ô chat chưa có thẻ `@Local MCP`, extension sẽ tự chèn thẻ `@Local MCP` vào ngay đầu câu hỏi rồi mới gửi đi.
  - Tăng thời gian chờ menu `@` (1200ms), mở rộng tìm menu `@` trên cả Shadow DOM / `[role="listbox"]` / `[popover]`, và tự nâng cấp `content.js` lên `7.7.6` (`mcpAutoTagGuard: 3`).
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
- `Setup-GeminiBridge.bat` *(mới)*
- `scripts/setup-new-pc.ps1` *(mới)*
- `cmd/win-app/Program.cs` *(mới)*
- `scripts/build-win-app.ps1` *(mới)*
- `package.json`
- `docker-compose.yml`
- `env.example`
- `launcher.mjs`
- `gui-server.mjs`
- `src/bridge/bridge-schemas.mjs`
- `public/index.html`
- `public/hq-dashboard.css`
- `public/hq-dashboard.js`
- `chrome-extension/manifest.json`
- `chrome-extension/popup.html`
- `chrome-extension/popup.js`
- `chrome-extension/content.js`
