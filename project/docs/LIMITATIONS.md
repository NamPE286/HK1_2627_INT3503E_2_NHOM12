# Phạm vi & Giới hạn hiện tại

## Kiến trúc 2 Workers (Không chia microservice)
- `lexide-backend` (`project/backend/wrangler.jsonc`): 1 Worker duy nhất chứa các module `auth`, `workspaces`, `documents`, dùng 1 D1 (`lexide-soa-identity-db`) và 1 KV (`KV`).
- `lexide-frontend` (`project/frontend/wrangler.jsonc`): 1 Worker duy nhất phục vụ SvelteKit SPA + `/config.json`.

## Phần chưa tích hợp vào bản 2-Worker hiện tại
- Pipeline kiểm lỗi 3 tầng (`rule-engine-service`, `ai-inference-service`, `analysis-orchestrator` trên nhánh `feat/week2-rule-ai-pipeline`) chưa được gộp vào `lexide-backend`.
