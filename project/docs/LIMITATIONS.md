# Phạm vi & Giới hạn Hiện tại (MVP)

Tài liệu này tóm tắt ranh giới kiến trúc thực tế, các hạng mục đã hoàn thành so với phần MVP còn lại, và các giới hạn kỹ thuật có chủ đích của **LexIDE**.

---

## 1. Kiến trúc triển khai hiện tại (2 Workers)

- **`lexide-backend`** (`project/backend/`): 1 Cloudflare Worker duy nhất theo mô hình Modular Monolith **MVC** (`system`, `auth`, `workspaces`, `documents`), sử dụng 1 D1 (`lexide-backend-db`), 1 KV (`KV`) và `RATE_LIMITER` (300 req/60s/IP).
- **`lexide-frontend`** (`project/frontend/`): 1 Cloudflare Worker duy nhất phục vụ SvelteKit 2 + Svelte 5 + CodeMirror 6 SPA (Static Assets) và đọc địa chỉ API runtime qua `/config.json`.
- **Chi tiết hợp đồng API:** Xem [`project/backend/contracts/openapi.yaml`](../backend/contracts/openapi.yaml).

---

## 2. Hạng mục MVP còn lại (Đang hoàn thiện)

| Hạng mục | Hiện trạng | Việc cần hoàn thiện |
|---|---|---|
| **Khóa quyền ghi cho `VIEWER`** | `OWNER`-only đã khóa trên xóa Workspace và thêm thành viên; các thao tác văn bản hiện mới kiểm tra tư cách thành viên Workspace (`requireWorkspaceAccess`). | Bổ sung kiểm tra `workspaceRole !== "VIEWER"` (trả `403 Forbidden`) cho mọi thao tác tạo/sửa/xóa/nhập văn bản và kích hoạt rà soát AI. |
| **Rà soát dự thảo bằng AI (1 lời gọi đơn)** | Đã thống nhất nghiệp vụ trong [`SRS.md`](./SRS.md) và quyết định thiết kế tại [`DESIGN-DECISIONS.md`](./DESIGN-DECISIONS.md) (ADR-05); chưa tích hợp code vào `lexide-backend` và `lexide-frontend`. | Bổ sung 1 luồng gọi LLM đồng bộ đơn (stateless, có timeout & xử lý `503`), cập nhật test/Postman và hiển thị kết quả trên tab `PROBLEMS` của Web IDE. |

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
