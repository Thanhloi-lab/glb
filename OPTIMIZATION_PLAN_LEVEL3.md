# KẾ HOẠCH TỐI ƯU HÓA MỨC 3 — GEMINI LOCAL BRIDGE (GLB)

- **Dự án:** `gemini-local-bridge` (`F:\MyProject\glb`)
- **Phạm vi:** Tái cấu trúc sâu (Mức 3), loại bỏ mã nguồn/tài sản thừa, giảm mạnh dung lượng repo & chi phí token MCP mỗi lượt chat, đồng thời **bảo toàn 100%** các tính năng **Subagent**, **Xem ảnh / 3D**, **Điều khiển Windows**, **HQ Dashboard tiếng Việt + trình duyệt ổ đĩa Docker**, và **Chrome Extension Auto-Pilot**.
- **Mô hình vận hành bắt buộc (Dual-Agent Governance):**
  - **Điều phối & Kiểm soát chất lượng (Orchestrator / Reviewer):** **`Neon xhigh`**
  - **Thực thi mã nguồn & Kiểm thử (Executor / Implementer):** **`Helium xhigh`** *(alias: `hellium xhigh`)*
- **Ngày lập kế hoạch:** 2026-12-20

---

## 1. Hiện trạng đo đạc thực tế (Baseline Metrics)

Số liệu quét trực tiếp từ mã nguồn trước khi tối ưu:

| Chỉ số | Giá trị hiện tại | Điểm nghẽn chính |
| :--- | :--- | :--- |
| Tổng số file (trừ `.git`, `node_modules`) | **245 file** | 50 file nằm rải rác trực tiếp ở thư mục gốc |
| Tổng dung lượng repo | **9,45 MB** | 2 bản giống hệt `three-studio.bundle.js` (`f0a297ab7042`) chiếm **4,53 MB (48%)** |
| Tổng số dòng code | **83.990 dòng** | Nhiều module thừa kế từ `Computer MCP` gốc |
| File đơn lớn nhất (God Files) | `chrome-extension/content.js` (**9.123+ dòng / 429 KB**), `bridge.mjs` (**4.507 dòng / 337 KB**, riêng `callCore` dài **3.145 dòng**), `public/hq-dashboard.js` (**2.338 dòng**), `gui-server.mjs` (**1.410 dòng**) | Khó bảo trì, tăng thời gian nạp/parse, nhiều khối copy-paste |
| Khối code lặp (cửa sổ 5 dòng) | **27.629 khối** (`clone_detect`) | Điển hình: `onSettle` (L928 vs L947) và `dsh_exec_chain` (L2373 vs L2424) trong `bridge.mjs` |
| Số lượng MCP tool khai báo | **34 tool** | `smartdocs_manuscript`, `autoslide_deck`, `mesh_dispatch`, `watchdog`... không dùng vẫn gửi kèm schema |
| Chi phí schema MCP **mỗi lượt chat** | **49.566 bytes (~12.402 token/lượt)** | Riêng `batch_action` chiếm **20.695 bytes (~5.174 token — 41,7%)** |
| Trạng thái Git hiện tại | **Dirty** (8 file đang sửa, 4 mục mới chưa commit) | Có tính năng mới (`cmd/win-app/`, `scripts/build-win-app.ps1`, `scripts/setup-new-pc.ps1`, UI Chrome Extension) cần sao lưu trước |

### Làm rõ kỹ thuật quan trọng về chi phí Token MCP

> **Lưu ý kiến trúc:** Trong giao thức MCP, việc *không gọi tool* chỉ giúp tiết kiệm token **kết quả thực thi (tool output)**, còn **định nghĩa JSON Schema + mô tả của tất cả tool nằm trong `tools/list` vẫn bị gửi vào System Prompt ở MỌI lượt chat** (~12.402 token/lượt hiện tại).
>
> **Giải pháp cân bằng trong kế hoạch này:**
> 1. **Giữ 100% tính năng** Subagent, Xem ảnh/3D, và Điều khiển Windows.
> 2. **Xem 3D & Điều khiển Windows** chạy chủ yếu qua HQ Dashboard, Chrome Extension và `dsh_exec`/CLI nội bộ → **tốn ~0 token schema MCP bổ sung**.
> 3. **Cắt bỏ schema các tool thực sự không dùng** (`smartdocs_manuscript`, `autoslide_deck`, tham số multi-PC `mesh_dispatch`/phone alerts, `personaloop`, `audacity`, `android`) và áp dụng **Schema Profile (`slim` mặc định / `full` khi cần)** để giảm từ ~12.402 token xuống mục tiêu **≤ 6.000 token/lượt** (giảm ~50%+).

---

## 2. Quy chế phân quyền & Quy trình phối hợp (`Neon xhigh` ↔ `Helium xhigh`)

### 2.1. Vai trò & Trách nhiệm

| Khía cạnh | `Neon xhigh` (Điều phối — Orchestrator) | `Helium xhigh` (Thực thi — Executor) |
| :--- | :--- | :--- |
| **Vai trò chính** | Kiến trúc sư, lập lịch Work Package (WP), viết đặc tả (Task Brief), kiểm duyệt diff, phê duyệt Gate (G0–G5), ra quyết định rollback/merge. | Triển khai sửa/tách/xóa code theo đúng WP Brief, xử lý import/reference, chạy kiểm thử cú pháp + unit test + smoke test, lập báo cáo hoàn tất. |
| **Quyền ghi code** | **KHÔNG** thực hiện chỉnh sửa code hàng loạt. Chỉ được cập nhật file kế hoạch, checklist, hoặc can thiệp trực tiếp khi có sự cố kiến trúc/xung đột mức nghiêm trọng. | **TOÀN QUYỀN** chỉnh sửa/di chuyển/xóa file trong đúng phạm vi `Allowed Paths` của WP đang được giao. |
| **Nguyên tắc bất di bất dịch** | Chỉ giao **1 WP hoặc 1 nhóm WP độc lập không trùng file** mỗi đợt; không mở Phase tiếp theo nếu Gate của Phase hiện tại chưa `PASS`. | **KHÔNG** tự ý mở rộng phạm vi ngoài WP Brief; gặp thiếu phụ thuộc hoặc test fail vượt quá 2 lần tự sửa → **DỪNG NGAY** và escalate về `Neon xhigh`. |
| **Đầu ra bắt buộc** | `WP Brief` (mục tiêu, danh sách file được phép đụng, invariant, tiêu chí nghiệm thu) + `Gate Ruling` (`PASS` / `REJECT` / `ROLLBACK`). | `Execution Report` (diff stat, danh sách file thêm/sửa/xóa, log `npm test` + `npm run smoke` + `npm run doctor`, chênh lệch dung lượng/dòng/token). |

### 2.2. Chu trình thực thi chuẩn cho từng Work Package (WP)

```text
[1. Neon xhigh] Phát hành WP Brief (phạm vi file, invariant, lệnh kiểm chứng)
        │
        ▼
[2. Helium xhigh] Tạo snapshot/commit điểm tựa → Kiểm tra tham chiếu (grep/AST) → Thực thi thay đổi
        │
        ▼
[3. Helium xhigh] Tự kiểm chứng bắt buộc:
                  - check_syntax trên mọi file .mjs/.js/.json/.html/.py đã sửa
                  - npm test (toàn bộ bộ test)
                  - npm run smoke (handshake MCP end-to-end)
                  - npm run doctor (kiểm tra runtime)
        │
        ▼
[4. Helium xhigh] Gửi Execution Report kèm bằng chứng log về Neon xhigh
        │
        ▼
[5. Neon xhigh] Rà soát diff + đối chiếu Protected Feature Matrix + kiểm tra chỉ số mục tiêu
        ├── PASS     ──► Commit theo chuẩn Conventional Commits → Mở WP tiếp theo
        └── REJECT   ──► Ghi rõ danh sách lỗi → Trả về Helium xhigh sửa hoặc Rollback snapshot
```

### 2.3. Mẫu giao việc & báo cáo chuẩn (Handoff Templates)

#### Mẫu A — `WP Brief` (`Neon xhigh` → `Helium xhigh`)
```markdown
### WP BRIEF: [WP-ID] — [Tên gói việc]
- **Orchestrator:** Neon xhigh
- **Executor:** Helium xhigh
- **Branch / Base Commit:** refactor/level3-optimization @ <sha>
- **Mục tiêu:** ...
- **Allowed Paths (chỉ được sửa/xóa trong danh sách này):** [...]
- **Must-Not-Touch (tuyệt đối không chạm):** [...]
- **Invariants (bất biến phải giữ):** [...]
- **Lệnh kiểm chứng bắt buộc:** `npm test`, `npm run smoke`, ...
- **Tiêu chí PASS:** ...
```

#### Mẫu B — `Execution Report` (`Helium xhigh` → `Neon xhigh`)
```markdown
### EXECUTION REPORT: [WP-ID]
- **Trạng thái:** COMPLETED | BLOCKED
- **Files Changed:** Added (x) | Modified (y) | Deleted (z)
- **Metrics Delta:** Size (-X KB) | Lines (-Y) | Schema Tokens (-Z)
- **Verification Output:**
  - `check_syntax`: PASS/FAIL
  - `npm test`: PASS (X/X tests)
  - `npm run smoke`: PASS/FAIL
  - `npm run doctor`: PASS/FAIL
- **Rủi ro / Ghi chú cần Neon xhigh duyệt:** ...
```

### 2.4. Quy tắc Escalation & Rollback
1. Nếu `Helium xhigh` phát hiện một file trong danh sách dự kiến xóa vẫn đang được import bởi tính năng nằm trong **Protected Feature Matrix** → **DỪNG XÓA**, báo ngay cho `Neon xhigh` để tách hàm cần giữ sang module lõi trước khi xóa phần dư.
2. Nếu một WP làm gãy `tests/*.test.mjs` và không thể khắc phục gọn trong 2 vòng sửa → `Helium xhigh` khôi phục từ Git/snapshot và gửi log lỗi cho `Neon xhigh` điều chỉnh thiết kế WP.
3. Mỗi Phase hoàn thành phải có **1 Git tag hoặc commit checkpoint sạch** (`gate/phase-0`, `gate/phase-1`, ..., `gate/phase-5`) để có thể quay lui tức thì bất cứ lúc nào.

---

## 3. Ma trận tính năng BẮT BUỘC BẢO TOÀN (Protected Feature Matrix)

Mọi WP của `Helium xhigh` phải đảm bảo 5 nhóm cốt lõi sau **hoạt động nguyên vẹn 100%**:

| Nhóm tính năng giữ lại | File / Module cốt lõi phải bảo vệ | Tiêu chí kiểm chứng sống còn |
| :--- | :--- | :--- |
| **1. Subagent & Coding Harness** | `src/ide/ide-subagents.mjs`, `src/mesh/switchyard-router.mjs`, `src/mesh/external-llm-providers.mjs`, `src/ide/worktree-sandbox.mjs`, `skills/`, MCP tools `subagent_exec` & `harness_skills` | `tests/pluggable-harness.test.mjs` PASS; định tuyến agent (`auto`, `opencode`, `codex`, `claude`, `antigravity`, `dsh`, `custom`) không đổi hành vi. |
| **2. Xem ảnh & Mô hình 3D** | `chrome-extension/vendor/three-studio.bundle.js` *(nguồn duy nhất)*, `src/bridge/bridge-media.mjs`, `src/eval/vision-engine.mjs`, `src/eval/vision-worker.py`, `src/eval/vision_ocr_views.py`, `media_vision`, logic GLB 3D turntable viewer + inline media card + interactive annotator + cloud image auto-save trong Chrome Extension, `/gallery` & `/media` stream trong `gui-server.mjs` | Ảnh hiển thị inline, zoom/pan/annotate hoạt động, file `.glb` xoay 3D được cả trên Chrome Extension lẫn HQ Dashboard (`/vendor/three-studio.bundle.js` phục vụ từ nguồn duy nhất), `tests/security-longtask-gallery.test.mjs` PASS. |
| **3. Điều khiển Windows & App Windows** | `wincli.mjs`, `src/platform/wincli-sysadmin.mjs`, `win-hq-window-ctrl.py`, `win-virtual-sandbox.py`, các API quản lý cửa sổ trong `src/mesh/hq-controller.mjs` & `gui-server.mjs`, `cmd/win-app/Program.cs`, `cmd/runner/`, `scripts/build-win-app.ps1`, `scripts/setup-new-pc.ps1` | Điều khiển cửa sổ Windows (tab `Windows` trên HQ Dashboard), `wincli` và tiến trình build ứng dụng Windows hoạt động không lỗi. |
| **4. HQ Dashboard Tiếng Việt, Docker & Chrome Extension** | `public/index.html`, `public/hq-dashboard.css`, `public/hq-dashboard.js`, `public/dashboard-enhancements.js`, `chrome-extension/popup.*`, `chrome-extension/background.js`, `chrome-extension/manifest.json`, Auto-Attach `@Local MCP`, Auto-Pilot wakeup, Always-Allow, `src/platform/docker-shell.mjs`, `src/platform/docker-readiness.mjs`, `Dockerfile`, `docker-compose.yml` | Dashboard mở tại `:8788` đủ giao diện tiếng Việt + trình duyệt ổ đĩa Docker; Extension load unpacked không lỗi console trên Chrome; `tests/docker-shell.test.mjs` PASS. |
| **5. Lõi MCP, Bảo mật & 1-Dependency** | `package.json` *(chỉ giữ `@modelcontextprotocol/sdk`)*, `launcher.mjs`, `src/bridge/bridge-fs.mjs`, `src/bridge/bridge-bootstrap.mjs`, `src/bridge/bridge-autopilot.mjs`, `src/bridge/bridge-mcp-v2.mjs`, `src/ide/*` (XERJ, AST, syntax, git snapshots, daemon), `src/security/*`, `jev-gate.mjs` | `npm run smoke`, `tests/batch-tools.test.mjs`, `tests/gemini-compatibility.test.mjs`, `tests/schema-compat.test.mjs`, `tests/workspace-registry.test.mjs` đều PASS; không thêm npm dependency ngoài. |

---

## 4. Ma trận các thành phần cắt bỏ / hợp nhất (Pruning & Deduplication Matrix)

| Nhóm mục tiêu | File / Thành phần cụ thể | Ước tính giảm | Lưu ý phụ thuộc bắt buộc kiểm tra |
| :--- | :--- | :--- | :--- |
| **A. Trùng lặp 3D Bundle** | Xóa `public/vendor/three-studio.bundle.js`, giữ duy nhất `chrome-extension/vendor/three-studio.bundle.js` và cấu hình `gui-server.mjs` ánh xạ route `/vendor/three-studio.bundle.js` trỏ về đó | **-2,26 MB** (giảm 24% toàn repo ngay lập tức) | Phải giữ bản trong `chrome-extension/vendor/` vì Chrome MV3 không đọc được file ngoài thư mục extension. |
| **B. File thiết kế gốc không dùng lúc chạy** | `assets/logo/gemini-local-bridge.vectorcraft`, `assets/logo/gemini-local-bridge-dtg-4500x5400.png`, `assets/logo/gemini-local-bridge-master.ai`, `assets/logo/gemini-local-bridge-stock.eps`, `assets/logo/gemini-local-bridge-vectorcraft.json` | **-571 KB** | Giữ nguyên các file `.svg` và `gemini-local-bridge-icon-512.png` dùng cho README/UI. |
| **C. Cụm Audacity / Audio Studio** | `audacity-cli.mjs`, `src/platform/audacity-dsp-engine.mjs`, `src/platform/audio-review-studio.mjs`, `public/audio-studio.html`, `public/vendor/audacity-*.js` (4 file), `chrome-extension/vendor/audacity-*.js` (4 file) | **-204 KB / ~2.700 dòng** | Gỡ import trong `gui-server.mjs` (L63–64), `ecosystem-cli.mjs`, và các route `/audio-studio` hoặc audio painter trong `content.js`. |
| **D. Cụm Android / ADB** | `androidcli.mjs`, `src/platform/androidcli-apk.mjs`, `src/platform/androidcli-mdns.mjs` | **-104 KB / ~2.200 dòng** | **Cảnh báo:** `tests/workspace-registry.test.mjs` có import `adbExecutable` từ `bridge.mjs` → giữ shim nhỏ `adbExecutable` (hoặc cập nhật test đồng bộ theo duyệt của `Neon xhigh`). |
| **E. Cụm Multi-PC Mesh & DiBridge** | `dibridge.mjs` (1.449 dòng), `src/mesh/mesh-scheduler.mjs`, `src/mesh/gemini-decision.mjs` *(chỉ cắt phần peer/decision thừa sau khi kiểm tra tham chiếu từ `vision-engine.mjs`)*, `wincli-control-ext.mjs` *(chỉ `dibridge.mjs` gọi)* | **-210 KB / ~4.800 dòng** | Kiểm tra kỹ `gui-server.mjs` (`fetchPeerUrl`), `bridge.mjs`, `bridge-studios.mjs`, `vision-engine.mjs`, `dsh-power.mjs` trước khi gỡ; giữ nguyên hàm dùng cho single-PC (như local media/window). |
| **F. Cụm Personaloop UX Simulator** | `src/eval/personaloop.mjs`, `src/eval/personaloop-profiles.mjs`, `src/eval/personaloop-imaging.mjs` | **-160 KB / ~3.814 dòng** | **KHÔNG ĐỤNG** `src/eval/vision-engine.mjs`, `vision-worker.py`, `vision_ocr_views.py`, `visual-eval.mjs`, `visual-gate.mjs` (để bảo toàn năng lực kiểm định/xem ảnh). |
| **G. Studio học thuật & Slide (MCP Schema + Handler)** | Tool `smartdocs_manuscript` (~502 token/lượt) & `autoslide_deck` (~281 token/lượt), tách bỏ khỏi `tools/list` mặc định và thu gọn handler tương ứng trong `src/bridge/bridge-studios.mjs` | **-783 token/lượt** + giảm ~600–900 dòng | Giữ lại phần media/annotation/resource catalog trong `bridge-studios.mjs`. |
| **H. Cấu hình DSH/Cordis v021 trùng lặp** | Đánh giá hợp nhất `dsh.cordis.yml` vs `dsh.v022.cordis.yml` và `harness.cordis.yml` vs `harness.v022.cordis.yml` | **~150–250 dòng** | Giữ lại `dsh.mjs` (`launcher.mjs` dùng `killTree`) và bản tương thích đang chạy của harness. |
| **I. Lỗi chính tả tên file** | Chuẩn hóa `GeminiBrigde.exe` & `Setup-GeminiBrigde.bat` → `GeminiBridge.exe` & `Setup-GeminiBridge.bat` (cập nhật đồng bộ trong `scripts/build-win-app.ps1`, `scripts/setup-new-pc.ps1`, `package.json`) | Đồng bộ build/triển khai | Kiểm tra mọi đường dẫn shortcut Windows khi đổi tên. |

---

## 5. Lộ trình triển khai chi tiết theo 6 Giai đoạn (Phase 0 → Phase 5)

### Phase 0 — Điểm tựa an toàn & Khóa chỉ số Baseline
*Mục tiêu: Đảm bảo toàn bộ công việc chưa commit hiện tại được bảo toàn tuyệt đối trước khi đụng vào bất kỳ file nào.*

- **WP-0.1 (Điều phối: `Neon xhigh` | Thực thi: `Helium xhigh`):**
  - Kiểm tra `git status` và `git diff` 8 file đang sửa (`CHANGELOG.md`, `chrome-extension/*`, `env.example`, `launcher.mjs`, `package.json`) + 4 mục untracked (`Setup-GeminiBrigde.bat`, `cmd/win-app/`, `scripts/build-win-app.ps1`, `scripts/setup-new-pc.ps1`).
  - Commit toàn bộ trạng thái hiện hành vào nhánh dự phòng `backup/pre-level3-20261220` và tạo nhánh làm việc `refactor/level3-optimization`.
- **WP-0.2 (Thực thi: `Helium xhigh` | Duyệt: `Neon xhigh`):**
  - Chạy bộ đo chuẩn: `npm test`, `npm run smoke`, `npm run doctor`, và script đo dung lượng repo + số dòng code + tổng byte/token schema MCP.
  - Lưu kết quả baseline vào mục log cuối file kế hoạch (hoặc `.agents/level3-baseline.json`).
- **Cổng nghiệm thu `Gate G0` (`Neon xhigh` duyệt):** Nhánh backup sạch sẽ, mọi test baseline đã được ghi nhận rõ pass/fail ban đầu.

---

### Phase 1 — Khử trùng lặp tài sản, dọn vệ sinh & sửa lỗi đặt tên
*Mục tiêu: Cắt ngay ~2,83 MB dung lượng thừa mà không làm thay đổi logic lõi MCP.*

- **WP-1.1 — Nguồn duy nhất cho 3D Bundle (`three-studio.bundle.js`):**
  - `Helium xhigh` cập nhật `gui-server.mjs` để route `/vendor/three-studio.bundle.js` đọc trực tiếp từ `chrome-extension/vendor/three-studio.bundle.js` (với kiểm tra path traversal chặt chẽ).
  - Xóa bản trùng `public/vendor/three-studio.bundle.js`.
  - Kiểm chứng: `curl`/HTTP test `GET /vendor/three-studio.bundle.js` trả mã `200`, đúng Content-Type `application/javascript`, đúng hash `f0a297ab7042`.
- **WP-1.2 — Dọn file thiết kế thừa & chuẩn hóa tên file:**
  - Xóa 5 file nguồn thiết kế trong `assets/logo/` (`.vectorcraft`, `dtg-4500x5400.png`, `.ai`, `.eps`, `-vectorcraft.json`).
  - Chuẩn hóa lỗi chính tả `GeminiBrigde` → `GeminiBridge` đồng bộ ở `Setup-GeminiBridge.bat`, `scripts/build-win-app.ps1`, `scripts/setup-new-pc.ps1`, và `package.json` (build lại hoặc giữ bản tương thích nếu đang chạy trên máy).
- **Cổng nghiệm thu `Gate G1` (`Neon xhigh` duyệt):** Dung lượng repo giảm từ ~9,45 MB xuống **≤ 6,7 MB**; xem 3D trên cả Dashboard và Extension hoạt động bình thường; `npm test` + `npm run smoke` PASS.

---

### Phase 2 — Cắt bỏ có kiểm soát các module thừa kế không sử dụng
*Mục tiêu: Gỡ bỏ mã chết và cụm tính năng không thuộc nhu cầu sử dụng, giữ nguyên 100% Subagent, Xem ảnh/3D, Điều khiển Windows.*

- **WP-2.1 — Gỡ cụm Audacity / Audio Studio:**
  - Xóa `audacity-cli.mjs`, `src/platform/audacity-dsp-engine.mjs`, `src/platform/audio-review-studio.mjs`, `public/audio-studio.html`, và 8 file `vendor/audacity-*.js` ở `public/` và `chrome-extension/`.
  - Gỡ import/route tương ứng trong `gui-server.mjs`, `ecosystem-cli.mjs`, `bridge.mjs`, `public/hq-dashboard.js`, `chrome-extension/content.js`.
- **WP-2.2 — Gỡ cụm Android / ADB:**
  - Xóa `androidcli.mjs`, `src/platform/androidcli-apk.mjs`, `src/platform/androidcli-mdns.mjs`.
  - Gỡ tham chiếu ADB thừa trong `bridge-schemas.mjs`, `fix-ledger.mjs`, `visual-eval.mjs` (đảm bảo `tests/workspace-registry.test.mjs` được đồng bộ gọn gàng và PASS).
- **WP-2.3 — Gỡ cụm Personaloop UX Simulator:**
  - Xóa `src/eval/personaloop.mjs`, `src/eval/personaloop-profiles.mjs`, `src/eval/personaloop-imaging.mjs`.
  - Gỡ import `runPersonaLoop` trong `bridge.mjs` và nhánh `personaloop` trong `batch_action`.
  - **Bắt buộc giữ nguyên:** `src/eval/vision-engine.mjs`, `vision-worker.py`, `vision_ocr_views.py`, `visual-eval.mjs`, `visual-gate.mjs`.
- **WP-2.4 — Gỡ cụm Multi-PC Mesh / DiBridge (giữ nguyên Single-PC HQ & Windows Control):**
  - `Helium xhigh` chạy AST/grep kiểm tra toàn bộ tham chiếu tới `dibridge.mjs`, `src/mesh/mesh-scheduler.mjs`, `src/mesh/gemini-decision.mjs`, `wincli-control-ext.mjs`.
  - Nếu `vision-engine.mjs` hoặc `gui-server.mjs` chỉ cần 1–2 hàm tiện ích nhỏ từ `dibridge.mjs` (ví dụ helper HTTP), tách riêng helper đó vào `src/infra/` trước khi xóa `dibridge.mjs` và `mesh-scheduler.mjs`.
  - Giữ nguyên `src/mesh/hq-controller.mjs` phần điều khiển máy cục bộ + cửa sổ Windows (`win-hq-window-ctrl.py`), chỉ cắt nhánh sync peer PC/điện thoại.
- **WP-2.5 — Gỡ Studio học thuật & Slide (`smartdocs_manuscript`, `autoslide_deck`):**
  - Gỡ 2 tool này khỏi `tools` trong `src/bridge/bridge-schemas.mjs` và nhánh xử lý tương ứng trong `bridge.mjs` / `src/bridge/bridge-studios.mjs`.
- **Cổng nghiệm thu `Gate G2` (`Neon xhigh` duyệt):** Không còn import gãy (`node --check` toàn bộ repo 0 lỗi); `npm test`, `npm run smoke`, `npm run doctor` PASS 100%; kiểm tra trực tiếp 3 nhóm: gọi thử `subagent_exec` (dry-run/test), `media_vision`, và API cửa sổ Windows.

---

### Phase 3 — Tối ưu Schema MCP & Cơ chế Profile tiết kiệm Token
*Mục tiêu: Giảm chi phí token hệ thống mỗi lượt chat từ **~12.402 token** xuống **≤ 6.000 token** mà không làm mất Subagent, Xem ảnh/3D, hay Điều khiển Windows.*

- **WP-3.1 — Tinh gọn `batch_action` (hiện chiếm 20,7 KB / ~5.174 token):**
  - Loại bỏ khỏi schema `batch_action` các thuộc tính của những module đã gỡ ở Phase 2 (`mesh_dispatch`, `watchdog` phone alerts, `personaloop`, `peerVerifyExec`, `syncToPeers`, `routing` multi-node dư thừa).
  - Rút gọn các mô tả lặp lại (cloud footer lặp trên nhiều tool).
- **WP-3.2 — Hợp nhất schema dư thừa & hỗ trợ 2 Profile kết nối (`?profile=core` và `?profile=full`):**
  - Tối ưu mô tả chung giữa `read_file` và `read_files` (giảm trùng lặp schema ~1,8 KB).
  - Bổ sung cơ chế cấu hình `BRIDGE_TOOL_PROFILE` (hoặc query `?profile=`):
    - **`core` (mặc định tối ưu):** Giữ đầy đủ nhóm File/IDE/Git/Exec/Docker/Batch + **`subagent_exec`** + **`harness_skills`** + **`media_vision`** + Task/Memory cốt lõi (ước tính ~18–22 tool, **~4.800–6.000 token/lượt**).
    - **`full`:** Nạp thêm các tool mở rộng nâng cao (`dsh_ptc`, `task_scheduler`, `activity_stream`, v.v.) khi cần tác vụ tự trị dài.
- **WP-3.3 — Củng cố kiểm thử tương thích Schema:**
  - Cập nhật & chạy `tests/schema-compat.test.mjs` và `tests/gemini-compatibility.test.mjs` đảm bảo mọi JSON Schema sinh ra tuân thủ 100% chuẩn Gemini Cloud MCP (không còn kiểu dữ liệu không tương thích).
- **Cổng nghiệm thu `Gate G3` (`Neon xhigh` duyệt):** Đo trực tiếp tổng byte/token của `tools/list` đạt giảm tối thiểu **45%–55%**; toàn bộ 3 tính năng Subagent + Xem ảnh/3D + Điều khiển Windows hoạt động nguyên vẹn ở profile mặc định.

---

### Phase 4 — Tái cấu trúc sâu (Mức 3): Tách God Files & Khử trùng lặp code
*Mục tiêu: Xóa bỏ các file khổng lồ (`bridge.mjs`, `chrome-extension/content.js`, `gui-server.mjs`, `public/hq-dashboard.js`), đưa độ dài mỗi module về mức dễ đọc (**≤ 500–800 dòng/file**).*

#### 4A. Tách `bridge.mjs` (4.507 dòng → kiến trúc router + handler)
- **WP-4.1 — Tách lõi vòng đời tiến trình & khử clone:**
  - Tạo `src/bridge/exec-lifecycle.mjs` hợp nhất hàm dùng chung `settleBackgroundJob()` (khử trùng lặp L928 vs L947) và `runSequentialExecTail()` (khử trùng lặp `dsh_exec_chain` L2373 vs L2424).
- **WP-4.2 — Tách `callCore` (3.145 dòng) thành 7 module handler theo miền nghiệp vụ trong `src/bridge/handlers/`:**
  1. `fs-handlers.mjs` — `list_dir`, `read_file`, `read_files`, `write_file`, `list_workspaces`, `select_workspace`
  2. `ide-handlers.mjs` — `code_search`, `code_def`, `file_outline`, `read_symbol`, `check_syntax`, `git_ops`, `snapshot_manager`, `verify_artifact`
  3. `exec-handlers.mjs` — `dsh_exec`, `dsh_ptc`, `native_job_status`, `native_job_cancel`, `dsh_task_*`
  4. `batch-handler.mjs` — bộ điều phối `batch_action`
  5. `subagent-handlers.mjs` — `subagent_exec`, `harness_skills`
  6. `media-vision-handlers.mjs` — `media_vision`, đường dẫn phục vụ ảnh/3D
  7. `memory-task-handlers.mjs` — `workspace_bootstrap`, `memory_record`, `task_plan`, `task_checkpoint`, `task_follow_up`, `task_scheduler`, `activity_stream`
- **WP-4.3 — Thu gọn `bridge.mjs` còn vai trò Composition Root (~600–900 dòng):**
  - `bridge.mjs` chỉ khởi tạo state, HTTP/SSE server, security middleware và bảng dispatch map sang `src/bridge/handlers/*`. Giữ nguyên toàn bộ public named exports của `bridge.mjs` để không gãy bất kỳ test hay caller nào.

#### 4B. Tách `chrome-extension/content.js` (9.123+ dòng → module hóa sạch, 0 npm dependency)
- **WP-4.4 — Phân rã `content.js` thành các module theo tính năng trong `chrome-extension/src/`:**
  1. `chrome-extension/src/00-core-state.js` — trạng thái dùng chung, cấu hình storage, helper DOM
  2. `chrome-extension/src/01-styles.js` — `injectStyleOnce()` và CSS giao diện inline
  3. `chrome-extension/src/02-auto-attach.js` — tự động gắn thẻ `@Local MCP` cho prompt mới
  4. `chrome-extension/src/03-autopilot.js` — Auto-Pilot wakeup, Always-Allow helper, `pollRemoteNudge()`
  5. `chrome-extension/src/04-media-cards.js` — gắn thẻ media inline (`mountCardInlineAtToken`), header thu gọn
  6. `chrome-extension/src/05-annotator-zoom.js` — công cụ vẽ chú thích ảnh (`attachInteractiveAnnotatorToCard`) & zoom/pan 2 ngón
  7. `chrome-extension/src/06-viewer-3d.js` — trình xem xoay 3D `.glb` (`mountGlbTurntableViewer`) kết nối `vendor/three-studio.bundle.js`
  8. `chrome-extension/src/07-cloud-image-saver.js` — tự động lưu ảnh tạo từ Gemini Cloud về máy cục bộ
  9. `chrome-extension/src/08-bootstrap.js` — điểm khởi tạo MutationObserver & event wiring
  - *Cơ chế nạp (không cần npm bundler ngoài):* Khai báo thứ tự mảng trong `manifest.json` (`content_scripts[0].js`) HOẶC thêm script Node thuần `scripts/build-extension.mjs` (~40 dòng) để nối file sạch kèm source-marker. *(Quyết định chọn phương án do `Neon xhigh` chốt tại WP Brief 4.4 — ưu tiên mảng `manifest.json` để zero-build khi reload unpacked).*

#### 4C. Tách `gui-server.mjs` (1.410 dòng) & `public/hq-dashboard.js` (2.338 dòng)
- **WP-4.5 — Tách route trong `gui-server.mjs`:**
  - Tách thành `src/gui/routes-workspaces.mjs` (bao gồm trình duyệt ổ đĩa Docker), `src/gui/routes-media.mjs` (gallery, stream video/ảnh, alias `/vendor/three-studio.bundle.js`), `src/gui/routes-windows.mjs` (điều khiển cửa sổ Windows), và `src/gui/routes-runtime.mjs` (settings, hot reload, logs, task plan).
- **WP-4.6 — Tách UI logic `public/hq-dashboard.js`:**
  - Tách thành các file ES module/script nhỏ trong `public/js/` (`api-client.js`, `tab-projects-docker.js`, `tab-windows.js`, `tab-gallery-3d.js`, `tab-logs-tasks.js`, `app-main.js`), **bảo toàn 100% toàn bộ văn bản tiếng Việt và giao diện hiện tại**.
- **Cổng nghiệm thu `Gate G4` (`Neon xhigh` duyệt):** Không còn file JS/MJS lõi nào vượt ngưỡng God File (> 1.500 dòng); số khối clone trong `bridge.mjs` giảm mạnh; toàn bộ `npm test` + `npm run smoke` PASS; kiểm tra thực tế trên HQ Dashboard (`:8788`) và Chrome Extension unpacked 0 lỗi console.

---

### Phase 5 — Đồng bộ tài liệu, Kiểm thử tổng thể & Chốt bàn giao
*Mục tiêu: Đảm bảo dự án sạch, tài liệu khớp 100% thực tế, có bảng đối chiếu trước/sau rõ ràng.*

- **WP-5.1 — Đồng bộ tài liệu & dọn thư mục gốc:**
  - Viết lại `ARCHITECTURE.md` phản ánh đúng kiến trúc mới (xóa toàn bộ dấu tích cũ của `Computer MCP` như `qwen_studio_models/`, `phone-mcp/`, `studio/`).
  - Cập nhật `README.md`, `SETUP.md`, `CHANGELOG.md` mô tả rõ cơ chế `BRIDGE_TOOL_PROFILE`, cấu trúc module mới và cách build/chạy `GeminiBridge.exe`.
- **WP-5.2 — Chạy chuỗi nghiệm thu toàn diện (Final Verification Suite):**
  - `npm run doctor`
  - `npm test` (toàn bộ 7 bộ test + test mới cho handler tách riêng nếu bổ sung)
  - `npm run smoke`
  - Kiểm thử chức năng thủ công/tự động cho 3 nhóm trọng yếu:
    1. **Subagent:** `subagent_exec` + `harness_skills`
    2. **Ảnh & 3D:** `media_vision` + tải `/vendor/three-studio.bundle.js` + mở 1 file `.glb` và 1 ảnh trên Dashboard/Extension
    3. **Windows Control:** liệt kê/focus cửa sổ qua `win-hq-window-ctrl.py` / `wincli.mjs`
- **WP-5.3 — Lập Báo cáo Tổng kết Before/After & Merge:**
  - `Helium xhigh` xuất bảng so sánh số liệu trước/sau.
  - `Neon xhigh` ký duyệt `Gate G5 (FINAL PASS)`, cập nhật `TASK_PLAN.md` và chuẩn bị merge `refactor/level3-optimization` vào `main`.

---

## 6. Bảng chỉ tiêu KPI mục tiêu (Before vs. Target)

| Chỉ tiêu | Baseline (Hiện tại) | Mục tiêu sau Mức 3 |
| :--- | :--- | :--- |
| Dung lượng repo (trừ `node_modules`) | **9,45 MB** | **≤ 5,5 MB** (giảm ≥ 40%) |
| Tổng số dòng code | **83.990 dòng** | **≤ 58.000 dòng** (giảm ≥ 30%) |
| Kích thước `bridge.mjs` | **4.507 dòng** (`callCore` 3.145 dòng) | **≤ 900 dòng** (handler tách sạch) |
| Kích thước `chrome-extension/content.js` | **9.123+ dòng (429 KB)** | **8–9 module, mỗi file ≤ 1.200 dòng** |
| Token schema MCP mỗi lượt chat (`core`) | **~12.402 token/lượt** | **≤ 6.000 token/lượt** (giảm ≥ 50%) |
| Số npm dependency runtime | **1** (`@modelcontextprotocol/sdk`) | **1** (không tăng) |
| Bảo toàn Subagent + Ảnh/3D + Windows | Có | **100% nguyên vẹn & đã kiểm chứng** |
| Tỷ lệ PASS bộ test (`npm test` + `smoke`) | Baseline | **100% PASS ở mọi Gate (G0–G5)** |

---

## 7. Bảng theo dõi tiến độ (Live Checklist — Cập nhật bởi `Neon xhigh`)

- [ ] **Phase 0 (Gate G0):** Backup nhánh `backup/pre-level3-20261220`, tạo `refactor/level3-optimization`, chốt baseline metrics
- [ ] **Phase 1 (Gate G1):** Khử trùng `three-studio.bundle.js`, dọn `assets/logo/`, chuẩn hóa tên `GeminiBridge`
- [ ] **Phase 2 (Gate G2):** Gỡ Audacity, Android/ADB, Personaloop, Multi-PC DiBridge/Mesh, SmartDocs/AutoSlide
- [ ] **Phase 3 (Gate G3):** Tinh gọn `batch_action` & triển khai `BRIDGE_TOOL_PROFILE=core|full`
- [ ] **Phase 4 (Gate G4):** Tách `bridge.mjs`, `chrome-extension/content.js`, `gui-server.mjs`, `public/hq-dashboard.js`
- [ ] **Phase 5 (Gate G5):** Đồng bộ `ARCHITECTURE.md`/`README.md`, nghiệm thu 3 nhóm tính năng giữ lại, xuất báo cáo Before/After & merge
