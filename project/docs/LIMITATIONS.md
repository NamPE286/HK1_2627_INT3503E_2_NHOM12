# Phạm vi & Giới hạn Hiện tại (MVP)

Tài liệu này tóm tắt ranh giới kiến trúc thực tế, các hạng mục đã hoàn thành so với phần MVP còn lại, và các giới hạn kỹ thuật có chủ đích của **LexIDE**.

---

## 1. Kiến trúc triển khai hiện tại (2 Workers)

- **`lexide-backend`** (`project/backend/`): 1 Cloudflare Worker duy nhất theo mô hình Modular Monolith **MVC** (`system`, `auth`, `workspaces`, `documents`), sử dụng 1 D1 (`lexide-backend-db`), 1 KV (`KV`) và `RATE_LIMITER` (300 req/60s/IP).
- **`lexide-frontend`** (`project/frontend/`): 1 Cloudflare Worker duy nhất phục vụ SvelteKit 2 + Svelte 5 + CodeMirror 6 SPA (Static Assets) và đọc địa chỉ API runtime qua `/config.json`.
- **Chi tiết hợp đồng API:** Xem [`project/backend/contracts/openapi.yaml`](../backend/contracts/openapi.yaml).

---

## 2. Trạng thái MVP (cập nhật Tuần 15, bản `v1.0.0`)

| Hạng mục | Trạng thái | Bằng chứng |
|---|---|---|
| Khóa quyền ghi và AI cho `VIEWER` (`403`) | **Hoàn thành** | `requireWorkspaceWrite` (PR #23); test `security.test.ts` S2 |
| Rà soát dự thảo bằng AI (1 lời gọi đồng bộ) | **Hoàn thành** | `POST /documents/{id}/ai-review` (#12), bảng PROBLEMS trên IDE (#15); `integration.test.ts` |
| Ghi đồng thời an toàn | **Hoàn thành** (tuần 15) | `409 EDIT_CONFLICT` (`04bb05d`) |

Rủi ro bảo mật còn mở **R2–R7** (giới hạn kích thước `content`, TTL access token, CORS `*`, limiter dùng chung bucket, số vòng PBKDF2, security headers): xem bảng rủi ro trong [`SECURITY-REVIEW.md`](./SECURITY-REVIEW.md). Phần chưa được kiểm thử: xem [`TEST-REPORT.md`](./TEST-REPORT.md) §3.

---

## 3. Giới hạn kỹ thuật & Ngoài phạm vi (Out of Scope cho MVP)

1. **AI tối giản (1-call, MVP-only):**
   - Chỉ gọi 1 endpoint LLM bên ngoài đồng bộ với giới hạn độ dài văn bản (≤ 30.000 ký tự) và timeout cứng (~15 giây); không có hàng đợi nền (Queues), không có RAG/vector search, không điều phối đa nhà cung cấp, không lưu lịch sử phân tích nhiều bảng, không tối ưu cho tải cao (scaling).
   - Kết quả AI chỉ mang tính tham khảo hỗ trợ soạn thảo, không tự động chỉnh sửa văn bản và không thay thế thẩm định pháp lý.
2. **Xử lý tệp đầu vào:**
   - Chỉ hỗ trợ nhập `.txt` và `.docx` (giới hạn XML `word/document.xml` giải nén ≤ 10 MB); chưa hỗ trợ OCR/đọc tệp `.pdf` hay lưu tệp gốc dài hạn trên R2.
3. **Phân tách cấu trúc văn bản (`outline.ts`):**
   - Bộ tách mục lục hiện nhận diện 4 cấp cốt lõi: `Chương`, `Điều`, `Khoản`, `Điểm`; chưa tách riêng cấp `Mục` (`SECTION`) và chưa tự động đánh số lại khi người dùng chèn/xóa dòng trên trình soạn thảo.
4. **Cộng tác & Chia sẻ:**
   - Dữ liệu cô lập hoàn toàn theo Workspace; chưa hỗ trợ chia sẻ công khai giữa các Workspace, chưa hỗ trợ chỉnh sửa đồng thời thời gian thực (CRDT/WebSocket) và chưa hỗ trợ khôi phục Workspace/văn bản đã xóa mềm.
5. **Phạm vi dữ liệu pháp lý:**
   - Hệ thống sử dụng trích đoạn mẫu phục vụ học tập và demo môn SOA, không đồng bộ tự động (crawler) từ `vbpl.vn` và không quản lý đồ thị quan hệ/hành vi/chế tài xử phạt chuyên sâu.
