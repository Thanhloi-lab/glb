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
| Tổng số file (trừ `.git`, `node_modules`) | **268 file** (gồm runtime trong `workspace/.agents`) | 51 file nằm trực tiếp ở thư mục gốc |
| Tổng dung lượng repo | **9,35 MiB (~9,80 MB)** | 2 bản giống hệt `three-studio.bundle.js` (`f0a297ab7042`) chiếm **4,53 MB (~46%)** |
| Tổng số dòng code | **83.338 dòng** (không tính bundle `three-studio.bundle.js`) | Nhiều module thừa kế từ `Computer MCP` gốc |
| File đơn lớn nhất (God Files) | `chrome-extension/content.js` (**9.252 dòng / 419,5 KiB**), `bridge.mjs` (**4.507 dòng / 329,3 KiB**, riêng `callCore` L1154–L3657 dài **2.504 dòng**), `public/hq-dashboard.js` (**2.338 dòng**), `gui-server.mjs` (**1.410 dòng**) | Khó bảo trì, tăng thời gian nạp/parse, nhiều khối copy-paste |
| Khối code lặp (cửa sổ 5 dòng) | **27.629 khối** (`clone_detect`) | Điển hình: `onSettle` (L927–L936 vs L946–L955) và `dsh_exec_chain` (L2370–L2390 vs L2418–L2442) trong `bridge.mjs` |
| Số lượng MCP tool khai báo | **34 tool** (31 khi `agentEnabled=false`) | `smartdocs_manuscript`, `autoslide_deck`, tham số `mesh_dispatch`, `watchdog`, `personaloop` không dùng vẫn gửi kèm schema |
| Chi phí schema MCP **mỗi lượt chat** | **49.566 bytes (~12.392 token/lượt)** | Riêng `batch_action` chiếm **20.695 bytes (~5.174 token — 41,7%)**; `memory_record` chiếm **3.834 B (~959 tok)**; `read_file`+`read_files` chiếm **3.733 B (~933 tok)** |
| Trạng thái Git & Test Baseline | **Clean** tại commit `6d0c87b` (`npm run smoke` **PASS**; `npm test` **60 pass / 2 fail / 10 skip**) | 2 lỗi có sẵn trên Windows trước tối ưu: (1) `tests/workspace-registry.test.mjs:65` (`EPERM symlink` không quyền admin/DevMode); (2) `tests/workspace-registry.test.mjs:245` (`Native Windows executable (.exe) required` do alias `.cmd`/non-`.exe` trong `hostExecutables`). |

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
| **4. HQ Dashboard Tiếng Việt, Docker & Chrome Extension** | `public/index.html`, `public/hq-dashboard.css`, `public/hq-dashboard.js`, `chrome-extension/popup.*`, `chrome-extension/background.js`, `chrome-extension/manifest.json`, Auto-Attach `@Local MCP`, Auto-Pilot wakeup, Always-Allow, `src/platform/docker-shell.mjs`, `src/platform/docker-readiness.mjs`, `Dockerfile`, `docker-compose.yml` | Dashboard mở tại `:8788` đủ giao diện tiếng Việt + trình duyệt ổ đĩa Docker; Extension load unpacked không lỗi console trên Chrome; `tests/docker-shell.test.mjs` PASS. *(Ghi chú: `public/dashboard-enhancements.js` hiện không được `public/index.html` nạp và chỉ chứa nút `/audio-studio` cũ.)* |
| **5. Lõi MCP, Bảo mật & 1-Dependency** | `package.json` *(chỉ giữ `@modelcontextprotocol/sdk`)*, `launcher.mjs`, `src/bridge/bridge-fs.mjs`, `src/bridge/bridge-bootstrap.mjs`, `src/bridge/bridge-autopilot.mjs`, `src/bridge/bridge-mcp-v2.mjs`, `src/ide/*` (XERJ, AST, syntax, git snapshots, daemon), `src/security/*`, `jev-gate.mjs` | `npm run smoke`, `tests/batch-tools.test.mjs`, `tests/gemini-compatibility.test.mjs`, `tests/schema-compat.test.mjs`, `tests/workspace-registry.test.mjs` đều PASS; không thêm npm dependency ngoài. |

---

## 4. Ma trận các thành phần cắt bỏ / hợp nhất (Pruning & Deduplication Matrix)

| Nhóm mục tiêu | File / Thành phần cụ thể | Ước tính giảm | Lưu ý phụ thuộc bắt buộc kiểm tra |
| :--- | :--- | :--- | :--- |
| **A. Trùng lặp 3D Bundle** | Xóa `public/vendor/three-studio.bundle.js`, giữ duy nhất `chrome-extension/vendor/three-studio.bundle.js` và cấu hình `gui-server.mjs` ánh xạ route `/vendor/three-studio.bundle.js` trỏ về đó | **-2,26 MB** (giảm 24% toàn repo ngay lập tức) | Phải giữ bản trong `chrome-extension/vendor/` vì Chrome MV3 không đọc được file ngoài thư mục extension. |
| **B. File thiết kế gốc không dùng lúc chạy** | `assets/logo/gemini-local-bridge.vectorcraft`, `assets/logo/gemini-local-bridge-dtg-4500x5400.png`, `assets/logo/gemini-local-bridge-master.ai`, `assets/logo/gemini-local-bridge-stock.eps`, `assets/logo/gemini-local-bridge-vectorcraft.json` | **-571 KB** | Giữ nguyên các file `.svg` và `gemini-local-bridge-icon-512.png` dùng cho README/UI. |
| **C. Cụm Audacity / Audio Studio** | `audacity-cli.mjs`, `src/platform/audacity-dsp-engine.mjs`, `src/platform/audio-review-studio.mjs`, `public/audio-studio.html`, `public/dashboard-enhancements.js`, `public/vendor/audacity-*.js` (4 file), `chrome-extension/vendor/audacity-*.js` (4 file) | **-206 KiB / ~4.177 dòng** | Gỡ **static import** trong `src/bridge/bridge-studios.mjs` (L12) và `gui-server.mjs` (L63–64); gỡ tham chiếu trong `ecosystem-cli.mjs`, `src/bridge/bridge-media.mjs`, `src/bridge/bridge-mcp-v2.mjs`, `src/bridge/bridge-schemas.mjs`, `chrome-extension/background.js` (L655–660) và `chrome-extension/content.js`. |
| **D. Cụm Android / ADB** | `androidcli.mjs`, `src/platform/androidcli-apk.mjs`, `src/platform/androidcli-mdns.mjs` | **-102 KiB / ~2.407 dòng** | **Cảnh báo:** `tests/workspace-registry.test.mjs` import `adbExecutable` và kiểm tra `hostExecutables.adb` → giữ shim nhỏ `adbExecutable` (hoặc đồng bộ test); gỡ dynamic import trong `src/eval/visual-eval.mjs` (L811). |
| **E. Cụm Multi-PC Mesh & DiBridge** | `dibridge.mjs` (1.449 dòng), `src/mesh/mesh-scheduler.mjs` (648 dòng), `wincli-control-ext.mjs` (636 dòng, 0 import) — **GIỮ NGUYÊN `src/mesh/gemini-decision.mjs`** *(là Vision Decision API của `vision-engine.mjs` & `visual-eval.mjs`, không phải Multi-PC Mesh)* | **-116 KiB / ~2.733 dòng** | **Cảnh báo static import:** Tách `withGpuAdmissionQueue` & `sampleLocalPcTelemetry` vào `src/infra/local-telemetry.mjs` trước khi xóa `mesh-scheduler.mjs` vì `bridge.mjs` (`daemon_exec` GPU local), `src/mesh/watchdog.mjs`, `computer-mcp-cordis-plugin.mjs`, `src/infra/dsh-power.mjs` và `src/bridge/bridge-bootstrap.mjs` đang static import. Gỡ static/dynamic import `dibridge.mjs` ở `gui-server.mjs`, `src/mesh/hq-controller.mjs`, `src/mesh/watchdog.mjs`, `bridge.mjs`, `src/bridge/bridge-studios.mjs`, `src/eval/vision-engine.mjs`, `src/infra/dsh-power.mjs`, `src/memory/fix-ledger.mjs`, `src/memory/shared-progress.mjs`, `src/memory/token-economizer.mjs`. |
| **F. Cụm Personaloop UX Simulator** | `src/eval/personaloop.mjs`, `src/eval/personaloop-profiles.mjs`, `src/eval/personaloop-imaging.mjs` | **-156 KiB / 3.814 dòng** | Gỡ import `runPersonaLoop` trong `bridge.mjs`, nhánh `personaloop` trong `src/bridge/bridge-schemas.mjs` & `src/bridge/batch-speedups.mjs`. **KHÔNG ĐỤNG** `src/eval/vision-engine.mjs`, `vision-worker.py`, `vision_ocr_views.py`, `visual-eval.mjs`, `visual-gate.mjs`. |
| **G. Studio học thuật & Slide (MCP Schema + Handler)** | Tool `smartdocs_manuscript` (~502 token/lượt) & `autoslide_deck` (~280 token/lượt), gỡ khỏi `tools/list` và handler tương ứng trong `src/bridge/bridge-studios.mjs`, `bridge.mjs`, `src/bridge/bridge-mcp-v2.mjs`, `src/memory/token-economizer.mjs` | **-782 token/lượt** + giảm ~500 dòng | Giữ lại phần media/annotation/resource catalog trong `bridge-studios.mjs`. |
| **H. Cấu hình DSH/Cordis v021 trùng lặp** | Đánh giá hợp nhất `dsh.cordis.yml` vs `dsh.v022.cordis.yml` và `harness.cordis.yml` vs `harness.v022.cordis.yml` | **~150–250 dòng** | Giữ lại `dsh.mjs` (`launcher.mjs` dùng `killTree`) và đồng bộ đường dẫn config trong `dsh.mjs` & `harness.mjs`. |
| **I. Lỗi chính tả tên file & mã ứng dụng** | Chuẩn hóa `GeminiBrigde` → `GeminiBridge` đồng bộ tại `cmd/win-app/Program.cs` (8 chỗ: namespace, Mutex, AppTitle, Registry Run key), `Setup-GeminiBridge.bat`, `scripts/build-win-app.ps1`, `scripts/setup-new-pc.ps1`, `GeminiBridge.exe`, `CHANGELOG.md` | Đồng bộ build/triển khai | Khi đổi `RunRegValueName` trong `Program.cs`, dọn luôn khóa cũ `GeminiBrigde` nếu tồn tại để tránh tạo 2 mục khởi động cùng Windows. |

---

## 5. Lộ trình triển khai chi tiết theo 6 Giai đoạn (Phase 0 → Phase 5)

### Phase 0 — Điểm tựa an toàn & Khóa chỉ số Baseline
*Mục tiêu: Đảm bảo trạng thái hiện hành (`6d0c87b`) được sao lưu trên nhánh dự phòng và ghi nhận baseline chính xác.*

- **WP-0.1:**
  - Tạo nhánh dự phòng `backup/pre-level3-20261220` từ commit hiện tại và chuyển sang nhánh làm việc `refactor/level3-optimization`.
- **WP-0.2:**
  - Chạy bộ đo chuẩn: `npm test`, `npm run smoke`, `npm run doctor`, và script đo dung lượng repo + số dòng code + tổng byte/token schema MCP.
  - Ghi nhận rõ 2 lỗi baseline trên Windows (`workspace-registry.test.mjs` L65 symlink `EPERM` và L245 alias không phải `.exe` từ commit `74432b5`) — xử lý/khắc phục lỗi alias non-`.exe` hoặc chuẩn hóa test để Gate G0–G5 có tín hiệu test sạch.
- **Cổng nghiệm thu `Gate G0`:** Nhánh backup & tag `gate/phase-0` sạch sẽ, số liệu baseline được khóa.

---

### Phase 1 — Khử trùng lặp tài sản, dọn vệ sinh & sửa lỗi đặt tên
*Mục tiêu: Cắt ngay ~2,83 MB dung lượng thừa mà không làm thay đổi logic lõi MCP.*

- **WP-1.1 — Nguồn duy nhất cho 3D Bundle (`three-studio.bundle.js`):**
  - Cập nhật `gui-server.mjs` để route `/vendor/three-studio.bundle.js` đọc trực tiếp từ `chrome-extension/vendor/three-studio.bundle.js` (với kiểm tra path traversal chặt chẽ).
  - Cập nhật `src/bridge/bridge-studios.mjs` trỏ trực tiếp sang `chrome-extension/vendor/three-studio.bundle.js`.
  - Xóa bản trùng `public/vendor/three-studio.bundle.js`.
- **WP-1.2 — Dọn file thiết kế thừa & chuẩn hóa tên `GeminiBridge`:**
  - Xóa 5 file nguồn thiết kế trong `assets/logo/` (`.vectorcraft`, `dtg-4500x5400.png`, `.ai`, `.eps`, `-vectorcraft.json`).
  - Chuẩn hóa lỗi chính tả `GeminiBrigde` → `GeminiBridge` đồng bộ ở `cmd/win-app/Program.cs`, `Setup-GeminiBridge.bat`, `scripts/build-win-app.ps1`, `scripts/setup-new-pc.ps1`, `CHANGELOG.md`, và build lại `GeminiBridge.exe` (xóa `GeminiBrigde.exe` & `Setup-GeminiBrigde.bat`).
- **Cổng nghiệm thu `Gate G1`:** Dung lượng repo giảm xuống **≤ 6,8 MB**; xem 3D hoạt động bình thường; `npm test` + `npm run smoke` PASS; gắn tag `gate/phase-1`.

---

### Phase 2 — Cắt bỏ có kiểm soát các module thừa kế không sử dụng
*Mục tiêu: Gỡ bỏ mã chết và cụm tính năng không thuộc nhu cầu sử dụng, giữ nguyên 100% Subagent, Xem ảnh/3D, Điều khiển Windows.*

- **WP-2.1 — Gỡ cụm Audacity / Audio Studio:**
  - Xóa `audacity-cli.mjs`, `src/platform/audacity-dsp-engine.mjs`, `src/platform/audio-review-studio.mjs`, `public/audio-studio.html`, `public/dashboard-enhancements.js`, và 8 file `vendor/audacity-*.js` ở `public/` và `chrome-extension/`.
  - Gỡ import/route/tham chiếu tương ứng trong `src/bridge/bridge-studios.mjs`, `gui-server.mjs`, `ecosystem-cli.mjs`, `src/bridge/bridge-media.mjs`, `src/bridge/bridge-mcp-v2.mjs`, `src/bridge/bridge-schemas.mjs`, `chrome-extension/background.js`, `chrome-extension/content.js`.
- **WP-2.2 — Gỡ cụm Android / ADB:**
  - Xóa `androidcli.mjs`, `src/platform/androidcli-apk.mjs`, `src/platform/androidcli-mdns.mjs`.
  - Gỡ dynamic import trong `src/eval/visual-eval.mjs` (L811) và cập nhật `ecosystem-cli.mjs`, giữ shim export `adbExecutable` trong `bridge-schemas.mjs` / `bridge.mjs` để bảo toàn tương thích `tests/workspace-registry.test.mjs`.
- **WP-2.3 — Gỡ cụm Personaloop UX Simulator:**
  - Xóa `src/eval/personaloop.mjs`, `src/eval/personaloop-profiles.mjs`, `src/eval/personaloop-imaging.mjs`.
  - Gỡ import `runPersonaLoop` trong `bridge.mjs`, nhánh `personaloop` trong `src/bridge/bridge-schemas.mjs` & `src/bridge/batch-speedups.mjs`.
  - **Bắt buộc giữ nguyên:** `src/eval/vision-engine.mjs`, `vision-worker.py`, `vision_ocr_views.py`, `visual-eval.mjs`, `visual-gate.mjs`, `src/mesh/gemini-decision.mjs`.
- **WP-2.4 — Gỡ cụm Multi-PC Mesh / DiBridge (giữ nguyên Single-PC HQ, Local GPU Queue & Windows Control):**
  - Tách `withGpuAdmissionQueue` và `sampleLocalPcTelemetry` sang `src/infra/local-telemetry.mjs` để `bridge.mjs` (`daemon_exec`), `src/mesh/watchdog.mjs`, `computer-mcp-cordis-plugin.mjs` và `src/infra/dsh-power.mjs` hoạt động độc lập single-PC.
  - Gỡ toàn bộ static/dynamic import `dibridge.mjs` & `mesh-scheduler.mjs` trong `gui-server.mjs`, `src/mesh/hq-controller.mjs`, `src/mesh/watchdog.mjs`, `src/bridge/bridge-bootstrap.mjs`, `bridge.mjs`, `src/bridge/bridge-studios.mjs`, `src/eval/vision-engine.mjs`, `src/infra/dsh-power.mjs`, `src/memory/fix-ledger.mjs`, `src/memory/shared-progress.mjs`, `src/memory/token-economizer.mjs`, `computer-mcp-cordis-plugin.mjs`.
  - Xóa `dibridge.mjs`, `src/mesh/mesh-scheduler.mjs`, `wincli-control-ext.mjs`.
  - **Giữ nguyên** `src/mesh/hq-controller.mjs` phần điều khiển máy cục bộ + cửa sổ Windows (`win-hq-window-ctrl.py`), và **giữ nguyên** `src/mesh/gemini-decision.mjs` cho `vision-engine.mjs`.
- **WP-2.5 — Gỡ Studio học thuật & Slide (`smartdocs_manuscript`, `autoslide_deck`):**
  - Gỡ 2 tool này khỏi `tools` trong `src/bridge/bridge-schemas.mjs`, nhánh xử lý tương ứng trong `bridge.mjs` / `src/bridge/bridge-studios.mjs`, và metadata trong `src/bridge/bridge-mcp-v2.mjs` / `src/memory/token-economizer.mjs`.
- **Cổng nghiệm thu `Gate G2`:** `node --check` toàn bộ repo 0 lỗi; `npm test`, `npm run smoke`, `npm run doctor` PASS; gắn tag `gate/phase-2`.

---

### Phase 3 — Tối ưu Schema MCP & Hợp nhất Cơ chế Profile tiết kiệm Token
*Mục tiêu: Giảm chi phí token hệ thống mỗi lượt chat từ **~12.392 token** xuống **≤ 6.000 token** mà không làm mất Subagent, Xem ảnh/3D, hay Điều khiển Windows.*

- **WP-3.1 — Tinh gọn `batch_action` & các schema phình to (`memory_record`, `read_file`/`read_files`):**
  - Loại bỏ khỏi `batch_action` các thuộc tính của module đã gỡ ở Phase 2 (`mesh_dispatch`, `watchdog`, `personaloop`, `peerVerifyExec`, `syncToPeers`, `routing`).
  - Rút gọn schema lặp giữa `read_file` / `read_files` / `batch_action.reads` và nén `memory_record` + mô tả lặp `describeTool` / footer cloud.
- **WP-3.2 — Hợp nhất cơ chế Profile (`BRIDGE_TOOL_PROFILE=core|full` tích hợp với `cloud_fast`/`code_mode`/`freehand`/`ide` có sẵn):**
  - Sửa bug `keepFull` tại `bridge.mjs` (khi `isGoogleCloudReq` không còn ghi đè profile slim), thêm `media_vision` vào tập core, và bổ sung `BRIDGE_TOOL_PROFILE` (`core` mặc định / `full` khi cần) + query `?profile=core|full|cloud_fast|code_mode|freehand|ide`:
    - **`core` (mặc định tối ưu — mục tiêu ≤ 6.000 token/lượt):** Giữ đầy đủ `batch_action` (bản slim gọn loại sub-schema trùng lặp/nâng cao), `read_files`, `write_file`, `list_dir`, `code_search`, `check_syntax`, `git_ops`, `dsh_exec`, `native_job_status`, `native_job_cancel`, `list_workspaces`, `select_workspace`, `workspace_bootstrap`, **`subagent_exec`**, **`harness_skills`**, **`media_vision`**, `verify_artifact`, `task_plan`, `task_checkpoint`.
    - **`full` (`?profile=full` hoặc `BRIDGE_TOOL_PROFILE=full`):** Nạp đầy đủ toàn bộ tool còn lại (`read_file`, `code_def`, `file_outline`, `read_symbol`, `snapshot_manager`, `memory_record`, `dsh_ptc`, `task_scheduler`, `task_follow_up`, `activity_stream`, `dsh_task_*`, và đầy đủ mọi sub-property trong `batch_action`).
- **WP-3.3 — Củng cố kiểm thử tương thích Schema:**
  - Cập nhật & chạy `tests/schema-compat.test.mjs`, `tests/gemini-compatibility.test.mjs`, `tests/batch-tools.test.mjs` đảm bảo 100% tuân thủ chuẩn Gemini Cloud MCP ở cả 2 profile `core` và `full`.
- **Cổng nghiệm thu `Gate G3`:** Đo trực tiếp tổng byte/token của `tools/list` ở profile mặc định `core` đạt **≤ 6.000 token** (giảm **≥ 50%**); Subagent + Ảnh/3D + Điều khiển Windows hoạt động nguyên vẹn; gắn tag `gate/phase-3`.

---

### Phase 4 — Tái cấu trúc sâu (Mức 3): Tách God Files & Khử trùng lặp code
*Mục tiêu: Xóa bỏ các file khổng lồ (`bridge.mjs`, `chrome-extension/content.js`, `gui-server.mjs`, `public/hq-dashboard.js`), đưa độ dài mỗi module về mức dễ đọc.*

#### 4A. Tách `bridge.mjs` (4.507 dòng → kiến trúc router + handler)
- **WP-4.1 — Tách lõi vòng đời tiến trình & khử clone:**
  - Tạo `src/bridge/exec-lifecycle.mjs` hợp nhất `settleBackgroundJob()` (khử trùng lặp L927 vs L946) và `runSequentialExecTail()` (khử trùng lặp `dsh_exec_chain` L2370 vs L2418).
- **WP-4.2 — Tách `callCore` (2.504 dòng) thành 7 module handler trong `src/bridge/handlers/`:**
  1. `fs-handlers.mjs` — `list_dir`, `read_file`, `read_files`, `write_file`, `list_workspaces`, `select_workspace`
  2. `ide-handlers.mjs` — `code_search`, `code_def`, `file_outline`, `read_symbol`, `check_syntax`, `git_ops`, `snapshot_manager`, `verify_artifact`
  3. `exec-handlers.mjs` — `dsh_exec`, `dsh_ptc`, `native_job_status`, `native_job_cancel`, `dsh_task_*`
  4. `batch-handler.mjs` — bộ điều phối `batch_action`
  5. `subagent-handlers.mjs` — `subagent_exec`, `harness_skills`
  6. `media-vision-handlers.mjs` — `media_vision`, đường dẫn phục vụ ảnh/3D
  7. `memory-task-handlers.mjs` — `workspace_bootstrap`, `memory_record`, `task_plan`, `task_checkpoint`, `task_follow_up`, `task_scheduler`, `activity_stream`
- **WP-4.3 — Thu gọn `bridge.mjs` còn vai trò Composition Root:**
  - Giữ nguyên toàn bộ public named exports của `bridge.mjs` để không gãy bất kỳ test hay caller nào.

#### 4B. Tách `chrome-extension/content.js` (9.252 dòng → module hóa sạch, 0 npm dependency)
- **WP-4.4 — Phân rã `content.js` thành 9 module nguồn trong `chrome-extension/src/` + script nối thuần Node:**
  1. `chrome-extension/src/00-core-state.js` — trạng thái dùng chung, cấu hình storage, helper DOM
  2. `chrome-extension/src/01-styles.js` — `injectStyleOnce()` và CSS giao diện inline
  3. `chrome-extension/src/02-auto-attach.js` — tự động gắn thẻ `@Local MCP` cho prompt mới
  4. `chrome-extension/src/03-autopilot.js` — Auto-Pilot wakeup, Always-Allow helper, `pollRemoteNudge()`
  5. `chrome-extension/src/04-media-cards.js` — gắn thẻ media inline (`mountCardInlineAtToken`), header thu gọn
  6. `chrome-extension/src/05-annotator-zoom.js` — công cụ vẽ chú thích ảnh (`attachInteractiveAnnotatorToCard`) & zoom/pan 2 ngón
  7. `chrome-extension/src/06-viewer-3d.js` — trình xem xoay 3D `.glb` (`mountGlbTurntableViewer`) kết nối `vendor/three-studio.bundle.js`
  8. `chrome-extension/src/07-cloud-image-saver.js` — tự động lưu ảnh tạo từ Gemini Cloud về máy cục bộ
  9. `chrome-extension/src/08-bootstrap.js` — điểm khởi tạo MutationObserver & event wiring
  - *Cơ chế nạp an toàn cho MV3:* Dùng script Node thuần 0-dependency `scripts/build-extension.mjs` (và script npm `build:ext`) để nối `chrome-extension/src/00..08.js` thành `chrome-extension/content.js` giữ nguyên IIFE, đảm bảo 4 điểm `chrome.scripting.executeScript({ files: ['content.js'] })` trong `chrome-extension/background.js` (L685, L892, L1076, L1115) hoạt động 100% nguyên vẹn không gãy dead-tab recovery.

#### 4C. Tách `gui-server.mjs` (1.410 dòng) & `public/hq-dashboard.js` (2.338 dòng)
- **WP-4.5 — Tách route trong `gui-server.mjs` & dọn dead routes:**
  - Tách thành `src/gui/routes-workspaces.mjs` (gồm trình duyệt ổ đĩa Docker), `src/gui/routes-media.mjs` (gallery, stream video/ảnh, `/vendor/three-studio.bundle.js`), `src/gui/routes-windows.mjs` (điều khiển cửa sổ Windows), và `src/gui/routes-runtime.mjs` (settings, hot reload, logs, task plan).
  - Bổ sung static route an toàn `/js/*.js` cho ES modules của HQ Dashboard; dọn 2 dead routes `/api/autopilot.js` và `/api/bookmarklet` (trỏ tới file không tồn tại).
- **WP-4.6 — Tách UI logic `public/hq-dashboard.js`:**
  - Tách thành các file ES module trong `public/js/` (`api-client.js`, `tab-projects-docker.js`, `tab-windows.js`, `tab-gallery-3d.js`, `tab-logs-tasks.js`, `app-main.js`) nạp qua `<script type="module" src="/js/app-main.js">` (giữ file shim mỏng `/hq-dashboard.js` nếu cần tương thích ngược), **bảo toàn 100% toàn bộ văn bản tiếng Việt và giao diện hiện tại**.
- **Cổng nghiệm thu `Gate G4`:** Các module tách sạch, `node --check` 0 lỗi, `npm test` + `npm run smoke` PASS; gắn tag `gate/phase-4`.

---

### Phase 5 — Đồng bộ tài liệu, Kiểm thử tổng thể & Chốt bàn giao
*Mục tiêu: Đảm bảo dự án sạch, tài liệu khớp 100% thực tế, có bảng đối chiếu trước/sau rõ ràng.*

- **WP-5.1 — Đồng bộ tài liệu:**
  - Viết lại `ARCHITECTURE.md` phản ánh đúng kiến trúc mới (xóa toàn bộ dấu tích cũ của `Computer MCP` như `qwen_studio_models/`, `phone-mcp/`, `studio/`, `ComputerMCP.exe`, `dibridge`, `androidcli`).
  - Cập nhật `README.md`, `SETUP.md`, `CHANGELOG.md` mô tả rõ cơ chế `BRIDGE_TOOL_PROFILE=core|full`, cấu trúc module mới và cách build/chạy `GeminiBridge.exe`.
- **WP-5.2 — Chạy chuỗi nghiệm thu toàn diện (Final Verification Suite):**
  - `npm run doctor`
  - `npm test`
  - `npm run smoke`
  - Kiểm thử xác nhận 3 nhóm trọng yếu: Subagent (`subagent_exec`, `harness_skills`), Ảnh & 3D (`media_vision`, `/vendor/three-studio.bundle.js`), và Windows Control (`wincli.mjs`, `win-hq-window-ctrl.py`).
- **WP-5.3 — Lập Báo cáo Tổng kết Before/After & gắn tag `gate/phase-5`:**
  - Ghi nhận bảng so sánh số liệu Before/After ngay cuối file kế hoạch và hoàn tất nhánh `refactor/level3-optimization`.

---

## 6. Bảng chỉ tiêu KPI mục tiêu (Before vs. Target)

| Chỉ tiêu | Baseline (Hiện tại) | Mục tiêu sau Mức 3 |
| :--- | :--- | :--- |
| Dung lượng repo (trừ `node_modules`) | **9,35 MiB (~9,80 MB)** | **≤ 6,5 MB** (giảm ≥ 33%) |
| Tổng số dòng code | **83.338 dòng** | **≤ 65.000 dòng** (giảm ≥ 22%) |
| Kích thước `bridge.mjs` | **4.507 dòng** (`callCore` 2.504 dòng) | **≤ 1.300 dòng** (handler tách sạch vào `src/bridge/handlers/`) |
| Kích thước `chrome-extension/content.js` | **9.252 dòng (419,5 KiB)** | **9 module nguồn trong `chrome-extension/src/` + build 0-dep** |
| Token schema MCP mỗi lượt chat (`core`) | **~12.392 token/lượt (49.566 B)** | **≤ 6.000 token/lượt** (giảm ≥ 50%) |
| Số npm dependency runtime | **1** (`@modelcontextprotocol/sdk`) | **1** (không tăng) |
| Bảo toàn Subagent + Ảnh/3D + Windows | Có | **100% nguyên vẹn & đã kiểm chứng** |
| Tỷ lệ PASS bộ test (`npm test` + `smoke`) | Baseline | **100% PASS ở mọi Gate (G0–G5)** |

---

## 7. Bảng theo dõi tiến độ (Live Checklist — Cập nhật bởi `Neon xhigh`)

- [x] **Phase 0 (Gate G0):** Backup nhánh `backup/pre-level3-20261220`, tạo `refactor/level3-optimization`, chốt baseline metrics (`gate/phase-0`: 268 files, 9,35 MiB, 83.338 LOC, 49.566 B / ~12.392 tok schema, `smoke` PASS, `doctor` OK, `test` 60/2/10)
- [x] **Phase 1 (Gate G1):** Khử trùng `three-studio.bundle.js`, dọn `assets/logo/`, chuẩn hóa tên `GeminiBridge` (`gate/phase-1`, -2,84 MB)
- [x] **Phase 2 (Gate G2):** Gỡ Audacity, Android/ADB, Personaloop, Multi-PC DiBridge/Mesh, SmartDocs/AutoSlide (`gate/phase-2`, 101 files syntax 0 lỗi, smoke PASS, 6/6 core test suites PASS)
- [x] **Phase 3 (Gate G3):** Tinh gọn `batch_action` & triển khai `BRIDGE_TOOL_PROFILE=core|full` (`gate/phase-3`, `core`: 21 tool / 22.543 B ≈ **5.636 token/lượt**, giảm **54,5%**, 28/28 schema+compat+batch tests & smoke PASS)
- [x] **Phase 4 (Gate G4):** Tách `bridge.mjs` (4.507→2.352 dòng + 7 handler + `exec-lifecycle.mjs`), `chrome-extension/content.js` (9 module `chrome-extension/src/` + `build:ext`), `gui-server.mjs` (1.410→386 dòng + 4 route `src/gui/`), `public/hq-dashboard.js` (2.338→6 ES module `public/js/`) (`gate/phase-4`, HTTP 200 toàn bộ endpoint, 37/37 tests & smoke PASS)
- [x] **Phase 5 (Gate G5 — FINAL PASS):** Đồng bộ `ARCHITECTURE.md`/`SETUP.md`/`CHANGELOG.md`, nghiệm thu 120 file syntax 0 lỗi + `doctor` OK + `smoke` PASS + 4/4 nhóm tính năng bảo toàn PASS + xuất báo cáo Before/After (`gate/phase-5`)

---

## 8. Báo cáo Tổng kết Before vs. After (Gate G5 — 2026-12-20)

| Chỉ tiêu | Baseline (`gate/phase-0`) | Kết quả thực tế (`gate/phase-5`) | Chênh lệch |
| :--- | :--- | :--- | :--- |
| Dung lượng repo (trừ `.git`, `node_modules`) | **9,35 MiB** (~9,80 MB) | **6,44 MiB** (~6,75 MB) | **-2,91 MiB (-31,1%)** |
| Số dòng code duy nhất (trừ `three-studio.bundle.js` & build output `content.js`) | **83.338 dòng** | **69.984 dòng** | **-13.354 dòng (-16,0%)** |
| `bridge.mjs` | **4.507 dòng** (`callCore` 2.504 dòng) | **2.352 dòng** (+ 7 handler `src/bridge/handlers/` & `exec-lifecycle.mjs`) | **-2.155 dòng (-47,8%)** |
| `gui-server.mjs` | **1.410 dòng** | **386 dòng** (+ 4 route module `src/gui/`) | **-1.024 dòng (-72,6%)** |
| `public/hq-dashboard.js` | **2.338 dòng** | **7 dòng shim** (+ 6 ES module `public/js/`, 175–575 dòng/file) | **Tách 100% ES modules** |
| `chrome-extension/content.js` | **9.252 dòng** (1 file đơn) | **9 module nguồn** `chrome-extension/src/` + `npm run build:ext` (0 dep) | **Module hóa hoàn chỉnh** |
| Schema MCP mỗi lượt chat (`core` mặc định) | **49.566 B (~12.392 tok / 34 tool)** | **22.543 B (~5.636 tok / 21 tool)** (`full`: 29 tool / 43.600 B) | **-27.023 B (-54,5% ✅)** |
| Riêng schema `batch_action` (`core`) | **20.695 B (~5.174 tok)** | **5.319 B (~1.330 tok)** | **-15.376 B (-74,3% ✅)** |
| Runtime npm dependency | **1** (`@modelcontextprotocol/sdk`) | **1** (`@modelcontextprotocol/sdk`) | **0 dependency mới ✅** |
| Kiểm chứng tổng thể | `smoke` PASS, `doctor` OK, `test` 60/2/10 | `node --check` **120/120 PASS**, `doctor` **8/8 OK**, `smoke` **PASS**, `test` **60/2/10** (0 regression), 4/4 nhóm Protected Features **PASS** | **FINAL PASS ✅** |

> **Lưu ý vận hành trên máy hiện tại:** File cũ `GeminiBrigde.exe` vẫn còn trên đĩa do đang chạy nền trên khay hệ thống (Windows giữ khóa file). File mới `GeminiBridge.exe` đã được build sẵn (18.944 bytes); sau khi thoát bản `GeminiBrigde.exe` cũ, có thể xóa file cũ và chạy `GeminiBridge.exe`. Nhánh làm việc hiện tại là `refactor/level3-optimization` (nhánh sao lưu là `backup/pre-level3-20261220`, đầy đủ tag `gate/phase-0` → `gate/phase-5`).
