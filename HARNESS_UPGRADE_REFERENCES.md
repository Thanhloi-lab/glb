# GLB Harness Upgrade — Tư Liệu Tham Khảo & Phương Án Nâng Cấp Thực Dụng

> Tài liệu chắt lọc từ 3 dự án AI Agent Harness (`learnharness`, `deepseek-harness`, `harness2`) để nâng cấp **GLB Harness** (`F:\MyProject\glb`) phục vụ trực tiếp mô hình làm việc thực tế: **Antigravity (Neon) làm Planner/Reviewer ↔ Gemini Web (Helium) làm Worker qua GLB MCP**.
>
> **Nguyên tắc thực dụng:**
> - **Không nhồi hết mọi thứ:** Chỉ lấy các cơ chế giải quyết đúng nỗi đau thực tế trong log GLB (lỗi schema từ model web, lặp tool vô ích, output bị cắt cụt, rơi/trùng lệnh Auto-Pilot, thiếu ngữ cảnh chéo giữa Neon ↔ Helium).
> - **Ghi rõ nguồn & tuân thủ license:** Mọi ý tưởng từ `[SRC-01] learnharness` (AGPL-3.0) **chỉ học kiến trúc/giao thức và tự viết mới hoàn toàn** bằng JS/ESM trong GLB (không copy code).
> - **Bám sát hiện trạng máy local:** Hiện máy dùng Antigravity App/IDE và Gemini Web + GLB MCP (chưa cài các CLI `agy`, `opencode`, `codex`, `claude`), nên ưu tiên nâng cấp trực tiếp tầng **GLB MCP Bridge + Auto-Pilot + Project Harness Profile**.

---

## 1. Danh Mục 3 Nguồn Tham Khảo Đã Chắt Lọc

| Mã nguồn | Repo | Ngôn ngữ | License | Điểm mạnh cốt lõi lấy vào GLB |
| :--- | :--- | :--- | :--- | :--- |
| **`[SRC-01]`** | [amosblomqvist/learnharness](https://github.com/amosblomqvist/learnharness) | TypeScript | **AGPL-3.0** *(chỉ học pattern)* | Argument Healing cho model web/nhẹ, Delivery Watermark bền vững, Session Query gọn nhẹ, *(tuỳ chọn sau: Antigravity ACP)* |
| **`[SRC-02]`** | [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) | TypeScript | **MIT** *(upstream DSH)* | Repeat-Tool Loop Reminder (3/5/8), Spill Storage + Locator chuẩn hóa, tách durable phase vs activation |
| **`[SRC-03]`** | [google-research/harness2](https://github.com/google-research/harness2) | Python | **Apache-2.0** | Phân tách thành phần harness theo dự án (invariant vs domain rules), Evidence-Backed Reflection từ log chạy thật |

---

## 2. Chi Tiết Các Cơ Chế Tham Khảo Theo Từng Nguồn

### `[SRC-01]` LearnHarness (`amosblomqvist/learnharness`)
- **Argument Healing trước schema validation** (`src/core/argument-heal.ts`, `src/agent/tools/heal.ts`):
  - Tự `JSON.parse()` an toàn các tham số bị model web truyền nhầm dạng string (`"30000"`, `"true"`, `"[\"a.ts\"]"`, `"\"read\""`) khi giá trị sau parse khớp đúng kiểu schema; giữ nguyên lỗi trung thực nếu sai thật.
- **Delivery Watermark bền vững + chống chạy chồng workspace** (`src/agent/worker-request-admission.ts`, `docs/architecture.md`):
  - Phân biệt rõ trạng thái *worker xong* với *phiên đích đã nhận kết quả* bằng bản ghi trên đĩa, chịu được reload tab Chrome hoặc restart bridge.
- **Session Evidence Query (read-only)** (`src/core/session-evidence.ts`, `src/server/session-query/*`):
  - Cho phép agent tra nhanh lịch sử phiên trước (quyết định, lỗi, file đã sửa) theo bộ lọc/từ khóa thay vì nhồi toàn bộ file log vào context.
- **Antigravity Native ACP (`agy acp --stdio`)** (`docs/antigravity-acp.md`, `src/agent/antigravity/*`):
  - Dùng `session/resume`, dynamic model catalog, eager MCP và stream `usage_update` — **giữ làm phương án mở rộng tuỳ chọn** khi máy cài `agy` CLI (`>= 1.5.28`).

### `[SRC-02]` DeepSeek Harness (`deepseek-ai/deepseek-harness` `v0.3.0-rc.4`)
- **Repeat-Tool Reminder Guard** (`packages/guard/repeat-tool-reminder`):
  - Advisory guard đếm số lần gọi lặp y hệt `(tool, args)` không tiến triển; tại các mốc **3, 5, 8** tự gắn lời nhắc khuyên model đổi hướng (không chặn cứng thao tác hợp lệ; reset khi sang bước/turn mới).
- **Spill Storage + Locator** (`docs/subsystems/spill.md`, `packages/spill/*`):
  - Khi output lớn hơn ngân sách trả về, lưu nguyên văn ra file spill và trả về preview + `spillPath`/locator + số byte/dòng + hướng dẫn đọc tiếp lát mong muốn thay vì chỉ báo `truncated: true`.
- **Goal Durable Phase vs Process-Local Activation** (`docs/subsystems/goal.md`):
  - Tách trạng thái mục tiêu lưu đĩa (`active | paused | blocked | done`) khỏi trạng thái tiến trình đang chạy trong RAM để phục hồi sạch sau restart.

### `[SRC-03]` Harness² (`google-research/harness2`)
- **Phân tách cấu trúc Harness thành các mảnh độc lập** (`README.md`, `harness2/core/spec.py`):
  - Thay vì dồn mọi hướng dẫn vào một prompt khổng lồ, tách rõ **Invariant rules** (dùng chung mọi dự án) và **Domain rules** (riêng cho từng workspace như `boothgo`: schema, lệnh verify, quy ước thư mục).
- **Evidence-Backed Reflection** (`harness2/core/ledger.py`, `report.py`):
  - Chỉ thêm/sửa rule harness dựa trên **bằng chứng lỗi thực tế** từ lịch sử chạy (`remote-audit.jsonl` + `fix-ledger.jsonl`), đo lại xem tỷ lệ lỗi có giảm thật không thay vì phình prompt theo cảm tính.

---

## 3. Phương Án Nâng Cấp Hiệu Quả Nhất Cho GLB (3 Đợt Thực Dụng — ĐÃ HOÀN TẤT ✅)

> Cả 3 đợt đã được tích hợp hoàn chỉnh vào GLB kèm unit test độc lập (`tests/harness-phase1-hygiene.test.mjs`, `tests/harness-phase2-coordination.test.mjs`, `tests/harness-phase3-profile.test.mjs`) và dọn sạch sau tích hợp.

### Đợt 1 — Giảm lỗi vặt & tăng "độ khôn" ngay cho Gemini Web (Helium) ✅ (`f5f4bba`, `cdae250`)
*Ưu tiên số 1 · Độ khó: Thấp · Tác động thực tế: Rất cao*

1. **Argument Healing + Báo lỗi schema rõ ràng** `[Nguồn: learnharness]`
   - **Vị trí thực tế trong GLB:** Module độc lập [tool-hygiene.mjs](file:///F:/MyProject/glb/src/bridge/tool-hygiene.mjs) (`healToolArguments`, `formatSchemaValidationError`), gọi ngay trước vòng validate ở [bridge.mjs](file:///F:/MyProject/glb/bridge.mjs#L1209-L1229).
   - **Hành vi:** Tự chữa string-encoded `boolean`, `number`/`integer`, `array`, `enum`, `object`; khi vẫn sai thì trả rõ tên field & kiểu/enum hợp lệ (giữ nguyên tiền tố `"Invalid arguments"`).
   - **Kết quả đạt được:** Giảm mạnh lỗi gọi sai kiểu từ Gemini Web và rút ngắn số lượt model tự sửa cú pháp tool.

2. **Repeat-Tool Loop Reminder (mốc 3 / 5 / 8)** `[Nguồn: deepseek-harness]`
   - **Vị trí thực tế trong GLB:** `createRepeatToolTracker` + `attachAdvisoryNotice` trong [tool-hygiene.mjs](file:///F:/MyProject/glb/src/bridge/tool-hygiene.mjs), tích hợp tại [bridge.mjs](file:///F:/MyProject/glb/bridge.mjs#L1430-L1433) (reset khi đổi tool/args).
   - **Hành vi:** Không chặn cứng; ở lần lặp thứ 3, 5, 8 (và mỗi +3 sau đó) gắn trường `_loopHygiene` nhắc model kiểm tra lại kết quả trước và đổi hướng.

3. **Spill Locator + Bảo vệ `max_chars` cho `read_file` đơn** `[Nguồn: deepseek-harness]`
   - **Vị trí thực tế trong GLB:** `enrichSpillPayload` trong [tool-hygiene.mjs](file:///F:/MyProject/glb/src/bridge/tool-hygiene.mjs) + [bridge.mjs](file:///F:/MyProject/glb/bridge.mjs#L1417-L1427) (tách payload lớn ra `.agents/cache/payloads/`) và tôn trọng `max_chars` trong [fs-handlers.mjs](file:///F:/MyProject/glb/src/bridge/handlers/fs-handlers.mjs#L288-L301).
   - **Hành vi:** Khi output bị offload, luôn trả kèm `spillId`, `spillPath`, `totalBytes`, `totalLines` và `nextSlice` cho `read_files(paths, start_line, end_line)`.

---

### Đợt 2 — Khép kín luồng phối hợp 2 chiều Antigravity (Neon) ↔ Gemini Web (Helium) ✅ (`c7fcbbf`)
*Ưu tiên số 2 · Độ khó: Trung bình · Tác động thực tế: Cao*

4. **Auto-Pilot Delivery Queue bền vững + Chống trùng lệnh** `[Nguồn: learnharness + deepseek-harness]`
   - **Vị trí thực tế trong GLB:** [bridge-autopilot.mjs](file:///F:/MyProject/glb/src/bridge/bridge-autopilot.mjs) lưu `.agents/autopilot-queue.json` với vòng đời `queued → claimed → completed | expired`, kèm `deliveryId` chống gửi đúp qua `/api/autopilot/nudge`, `/api/autopilot/ack`, `/api/autopilot/complete`, `/api/autopilot/queue` và [07-autopilot-nudge.js](file:///F:/MyProject/glb/chrome-extension/src/07-autopilot-nudge.js).

5. **Tool tra cứu lịch sử phiên gọn nhẹ (`memory_record.history_query`)** `[Nguồn: learnharness + deepseek-harness]`
   - **Vị trí thực tế trong GLB:** [session-history-query.mjs](file:///F:/MyProject/glb/src/memory/session-history-query.mjs), gắn vào action `history_query` của `memory_record` tại [memory-task-handlers.mjs](file:///F:/MyProject/glb/src/bridge/handlers/memory-task-handlers.mjs#L54-L62) (không tăng số lượng MCP tool trong profile `core`).

---

### Đợt 3 — Tự cải thiện Worker theo từng dự án (không cần đổi model) ✅ (`539e4cf`)
*Ưu tiên số 3 · Độ khó: Trung bình · Tác động thực tế: Cao về dài hạn*

6. **Project Harness Profile (Invariant vs Domain) + Script Reflection từ log thật** `[Nguồn: harness2]`
   - **Vị trí thực tế trong GLB:**
     - [harness-profile.mjs](file:///F:/MyProject/glb/src/memory/harness-profile.mjs) + [bridge-bootstrap.mjs](file:///F:/MyProject/glb/src/bridge/bridge-bootstrap.mjs): tự động nhúng `.agents/HARNESS_PROFILE.md` (`<= 1500` ký tự) vào `workspace_bootstrap`.
     - CLI [reflect-harness.mjs](file:///F:/MyProject/glb/scripts/reflect-harness.mjs) (`npm run reflect:harness -- [--root <dir>] [--workspace <name>] [--days 7] [--json] [--write]`): đọc `.agents/remote-audit.jsonl` + `.agents/fix-ledger.jsonl`, gom nhóm lỗi *invariant* vs *domain* và sinh profile gọn theo ranh giới dòng.

---

## 4. Những Thứ Chủ Động BỎ QUA (Để Giữ GLB Gọn & Thực Dụng)

| Hạng mục | Nguồn gốc | Lý do chủ động không làm |
| :--- | :--- | :--- |
| Toàn bộ repo `harness/harness` | DevOps CI/CD (Go) | Không phải AI Agent Harness; không giải quyết bài toán agent/MCP của GLB. |
| Viết lại `bridge.mjs` thành 3-Waterfall Cordis / nâng cấp lên `dsh v0.3.0-rc.4` | `[SRC-02]` | `dsh v0.3` vẫn đang `rc` và breaking changes liên tục; viết lại toàn bộ tốn công, rủi ro cao trong khi GLB hiện tại đang chạy ổn. |
| Chạy vòng lặp tự động `Propose–Probe–Compose` đa nhánh của `harness2` | `[SRC-03]` | Tốn nhiều lượt chạy/quota để probe tự động; thay bằng **Neon review log thật + cập nhật `HARNESS_PROFILE.md`** rẻ hơn và chính xác hơn nhiều. |
| Xây backend `agy acp --stdio` ngay lập tức | `[SRC-01]` | Máy hiện **chưa cài `agy` CLI** (chỉ có Antigravity App/IDE). Giữ sẵn trong mục **Mở rộng tuỳ chọn** nếu sau này cài `agy` CLI `>= 1.5.28`. |
| Mở rộng thêm nhiều MCP tool mới cho Gemini Web | Chung | Gemini Web hoạt động tốt nhất khi số lượng tool gọn (`core` profile); mọi năng lực mới ưu tiên tích hợp ngầm ở middleware (`bridge.mjs`) hoặc làm action phụ trong tool có sẵn. |
