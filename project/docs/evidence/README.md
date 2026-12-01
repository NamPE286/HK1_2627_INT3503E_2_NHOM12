# Bằng chứng kiểm thử toàn bộ API trên Local (`wrangler dev`)

Thư mục này dùng để lưu ảnh chụp màn hình thật từ **Terminal.app** hoặc **Postman** khi chạy toàn bộ 44 requests (22 endpoints Backend `http://localhost:8080`, Frontend `/config.json` `http://localhost:8788`, bảo mật & cleanup) trên local.

## Cách 1: Chạy 1 lệnh trong `Terminal.app` thật và chụp màn hình
```bash
./project/scripts/run-local-evidence.sh
```
Script sẽ tự động migrate D1 local, khởi động 2 local Workers (`:8080` & `:8788`), chạy toàn bộ 44 requests qua Newman với màu terminal thật, rồi dọn dẹp process khi xong. Chụp cửa sổ `Terminal.app` (`Cmd+Shift+4` → `Space`) và lưu vào `project/docs/evidence/`.

## Cách 2: Chạy bằng Postman Collection Runner
1. Mở terminal 1 & 2 để chạy 2 local Workers:
   ```bash
   cd project/backend && bun run dev
   cd project/frontend && bun run dev:worker
   ```
2. Import vào Postman:
   - Collection: [`project/postman/lexide-backend.postman_collection.json`](../../postman/lexide-backend.postman_collection.json)
   - Environment: [`project/postman/lexide-local.postman_environment.json`](../../postman/lexide-local.postman_environment.json)
3. Chọn environment **LexIDE Local (Wrangler Dev)** → bấm **Run collection** và chụp ảnh kết quả vào `project/docs/evidence/`.
