# Bằng chứng Tuần 15 (macOS `Terminal.app`, 15/12/2026)

| Ảnh | Lệnh | Kết quả |
|---|---|---|
| ![](./01-terminal-tests-coverage.jpg) | `./scripts/test-report.sh` | Backend 64/64, coverage 97.70 % lines · Frontend 23/23, 85.02 % · OpenAPI hợp lệ |
| ![](./02-terminal-security-suite.jpg) | `./scripts/test-report.sh security` | 10/10 ca bảo mật (S1–S5) |
| ![](./03-terminal-e2e-newman.jpg) | `./scripts/run-local-evidence.sh` | Newman 24/24 request, 46/46 assertion, audit log sạch |
| ![](./04-terminal-load-matrix.jpg) | `./scripts/load/run-load.sh` | Ma trận read/write/mixed/list/login + burst 429 |
| ![](./05-terminal-list-before-after.jpg) | `./scripts/load/run-load.sh compare` | `GET /documents`: 19 → 497 req/s, p50 2558 → 99 ms |
| ![](./06-terminal-quickstart.jpg) | `./scripts/quickstart.sh` | Workflow tích hợp 12 request (401 → login → workspace → dự thảo v1→v2 → list/outline/versions → refresh) trong 0,18 s |
| ![](./07-terminal-contract-diff-v2.jpg) | `bun run contracts:diff … [--demo-v2]` | Tuần 15 không có breaking change (exit 0); kịch bản v2 bỏ `Document.content` → BREAKING (exit 1); consumer `ide.svelte.ts` đọc `doc.content` |
| ![](./08-terminal-cicd.jpg) | `gh secret list` · `gh run list` · `gh run view` | Chỉ 2 secret; CI xanh → CD tự chạy (`workflow_run`): migrate D1, deploy 2 Worker, đẩy AI_API_KEY, smoke test production pass |

File dữ liệu thô: `*-tests.txt`, `security-junit.xml`, `perf-results.jsonl` (sau khi sửa), `perf-before-fix.{jsonl,log}` (trước khi sửa).

**Chạy lại ngày 22/12/2026** sau khi rút gọn bộ test (ảnh 01–03 là của lần chạy cũ 15/12): `backend-tests.txt` 23/23 · `known-bugs.txt` 0/5, đỏ có chủ đích · `frontend-tests.txt` 9/9 · `security-junit.xml` 6/6 · `tests-by-suite.txt` · `newman.txt` 29/29 request, 62/62 assertion · `demo-v2.txt` (migrate v1 → v2 trên `wrangler dev`) · `k6/*.txt` (smoke, load 50/100/200/400, stress, spike).
