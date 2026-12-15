# Bằng chứng Tuần 15 (macOS `Terminal.app`, 15/12/2026)

| Ảnh | Lệnh | Kết quả |
|---|---|---|
| ![](./01-terminal-tests-coverage.jpg) | `./scripts/test-report.sh` | Backend 64/64, coverage 97.70 % lines · Frontend 23/23, 85.02 % · OpenAPI hợp lệ |
| ![](./02-terminal-security-suite.jpg) | `./scripts/test-report.sh security` | 10/10 ca bảo mật (S1–S5) |
| ![](./03-terminal-e2e-newman.jpg) | `./scripts/run-local-evidence.sh` | Newman 24/24 request, 46/46 assertion, audit log sạch |
| ![](./04-terminal-load-matrix.jpg) | `./scripts/load/run-load.sh` | Ma trận read/write/mixed/list/login + burst 429 |
| ![](./05-terminal-list-before-after.jpg) | `./scripts/load/run-load.sh compare` | `GET /documents`: 19 → 497 req/s, p50 2558 → 99 ms |

File dữ liệu thô: `*-tests.txt`, `security-junit.xml`, `perf-results.jsonl` (sau khi sửa), `perf-before-fix.{jsonl,log}` (trước khi sửa).
