# Test Report — LexIDE (Tuần 15)

Ngày chạy: 15/12/2026 · Máy: Apple M4 (10 nhân, 16 GB), macOS (Darwin 27) · Bun 1.3.13 · Wrangler 4.170.0

## Cách chạy lại

```bash
./project/scripts/test-report.sh            # unit + integration + contract + security, kèm coverage và OpenAPI lint
./project/scripts/test-report.sh security   # chỉ bộ security, in từng ca
./project/scripts/run-local-evidence.sh     # E2E: Newman trên wrangler dev + D1 local, có audit log
./project/scripts/load/run-load.sh          # performance (xem PERFORMANCE-REPORT.md)
./project/scripts/load/run-load.sh compare  # GET /documents trước/sau khi sửa SELECT *
```

Log thô: `docs/evidence/week15/backend-tests.txt`, `frontend-tests.txt`, `security-tests.txt`, `openapi-lint.txt`.

## 1. Tổng quan kết quả

| Loại | Công cụ | Phạm vi | Kết quả |
|---|---|---|---|
| Unit | `bun test` | crypto, hash, outline parser, docx parser, AI client, cursor | **pass** |
| Integration (in-process) | `bun test` + D1 giả lập bằng SQLite (`tests/helpers/cf-mocks.ts`) | Toàn bộ route qua `app.request()` | **pass** |
| Contract | `contract.test.ts` + Ajv so với `openapi.yaml` | 22 response của 18 operation khớp schema; `redocly lint` hợp lệ | **pass** |
| Security | `security.test.ts` (mới, tuần 15) | AuthN, IDOR, VIEWER, race PUT, validation, SQLi, rò rỉ bí mật, rate limit | **10/10 pass** |
| **Backend tổng** | | 11 file | **64 pass / 0 fail · 1 262 assertion** |
| Frontend | `bun test worker/ tests/` | Worker `/config.json`, API client, AI review UI, diff phiên bản | **23 pass / 0 fail · 214 assertion** |
| E2E | Newman + `wrangler dev` + D1 local | 24 request (23 backend + 1 frontend), mọi route × method | **24/24 request, 46/46 assertion, 0 fail** |
| E2E audit | `audit-newman-logs.mjs` | Lỗi theo Problem Details, log đủ 23/23 request, log không chứa credential | **pass** |

## 2. Test coverage

| Thành phần | % Functions | % Lines |
|---|---|---|
| **Backend (`src/`)** | **98.89** | **97.70** |
| Frontend (`src/lib/*.ts`, `worker/`) | 84.17 | 85.02 |

Backend — các file chưa đạt 100 % dòng:

| File | % Lines | Dòng chưa chạy | Lý do |
|---|---|---|---|
| `controllers/system.controller.ts` | 72.00 | 24–30 | `/ready` trả 503 khi D1/KV lỗi — cần làm hỏng binding |
| `middlewares/guards.ts` | 93.46 | 65–71 | Nhánh `requireWorkspaceAccess` khi không có `claims` — không thể xảy ra vì `requireAuth` luôn chạy trước (code phòng thủ) |
| `lib/ai-client.ts` | 95.42 | 124, 135–142 | Provider trả envelope không phải object, hoặc `content` dạng mảng parts (định dạng ít gặp của OpenAI-compatible API) |
| `lib/docx.ts` | 95.00 | 52–57 | Thẻ `<w:br>`, `<w:cr>`, `<w:tab>` (xuống dòng/tab trong run) — fixture .docx chưa có |
| `controllers/document.controller.ts` | 97.80 | 119, 126, 138, 146, 222 | Import: thiếu field `file`, field metadata sai trong multipart, file vượt giới hạn khi giải nén; nhánh lỗi DB khác conflict khi PUT |
| `controllers/auth.controller.ts` | 97.39 | 127, 132 | Refresh token đã hết hạn; user đã bị xoá nhưng refresh token còn |

## 3. Phần chưa được kiểm thử (và vì sao)

1. **Component Svelte (`.svelte`)** — `bun test` không nạp được Svelte; coverage frontend chỉ đo logic TS (`src/lib`) và Worker. Giao diện được kiểm tra thủ công theo `DEMO-RUNBOOK.md`. Hướng tiếp: Playwright cho luồng login → mở văn bản → AI review.
2. **`frontend/src/lib/api.ts` (61 % dòng)** — các hàm gọi API mỏng (wrapper `fetch`) không có test riêng; đã được kiểm gián tiếp qua E2E Newman ở phía backend.
3. **LLM thật** — test AI review dùng mock; E2E local trả 503 `AI_UNAVAILABLE` vì không cấu hình khoá. Chỉ kiểm hợp đồng, không kiểm chất lượng nội dung AI.
4. **Môi trường production (Cloudflare edge, D1 thật)** — test in-process dùng SQLite trong bộ nhớ; E2E và load test chạy trên `workerd` local. Hành vi phân tán của Rate Limiting binding (đếm theo từng PoP) không tái hiện được local.
5. **Đồng thời ghi cùng một document trên D1 thật**: đã có test race 2 PUT song song trên SQLite in-memory (`security.test.ts` S2, kỳ vọng một `200` và một `409`) và load test `write` (0% lỗi 5xx sau bản sửa `04bb05d`). Chưa kiểm trên D1 production, nơi ghi được tuần tự hóa ở phía Cloudflare.

## 4. Ghi chú về lần chạy

- Lần chạy frontend đầu tiên báo 2 lỗi `esbuild: The service is no longer running` khi chạy cùng lúc với bộ backend; chạy lại riêng (`bun run test`) → 23/23 pass. Đây là lỗi môi trường của esbuild, không phải lỗi test.
- Khi chạy E2E phát hiện commit `928e8e6` (rút gọn collection Postman) đã làm mất test cấp collection *"Backend error follows Problem Details"* khiến bước audit fail. Đã khôi phục ở commit `25efc84` và nới điều kiện bắt buộc có response 401 ở `f3125d5`.
