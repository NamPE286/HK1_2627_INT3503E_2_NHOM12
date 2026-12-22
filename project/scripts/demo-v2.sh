#!/usr/bin/env bash
# Demo migrate v1 → v2.   scripts/demo-v2.sh [BASE]   (mặc định http://localhost:8080; cần curl + jq)
# Vì sao có v2: v1 luôn trả kèm toàn bộ `content`, kể cả khi client chỉ cần metadata.
# Bỏ field `content` là breaking change nên phải lên major mới, không sửa thẳng v1.
set -euo pipefail
B="${1:-http://localhost:8080}"; E="v2demo$RANDOM@example.com"; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
H=(-H "Content-Type: application/json"); step() { printf '\n\033[1;36m== %s\033[0m\n' "$1"; }
get() { curl -s -D "$T/h" -o "$T/b" -w '%{http_code} · %{size_download} byte\n' "$B$1" "${H[@]}" "${@:2}"; }
header() { grep -iE "^($1):" "$T/h" | tr -d '\r' || true; }

USER="{\"email\":\"$E\",\"password\":\"Password123!\"}"
curl -sf -o /dev/null "$B/api/v1/auth/register" "${H[@]}" -d "$(jq -c '. + {full_name:"Demo v2"}' <<<"$USER")"
TOKEN=$(curl -sf "$B/api/v1/auth/login" "${H[@]}" -d "$USER" | jq -r .access_token); H+=(-H "Authorization: Bearer $TOKEN")
WS=$(curl -sf "$B/api/v1/workspaces" "${H[@]}" -d '{"name":"Demo v2"}' | jq -r .id); H+=(-H "X-Workspace-Id: $WS")
# Văn bản khoảng 64 KB, chỉ có 1 điều để mục lục ngắn
jq -n '{title:"Dự thảo 64 KB",kind:"DRAFT",content:("Điều 1. Phạm vi\n" + ("noi dung dieu luat " * 3400))}' >"$T/doc"
ID=$(curl -sf "$B/api/v1/documents" "${H[@]}" -d "@$T/doc" | jq -r .id)

step "1. v1: vẫn chạy, nhưng trả cả nội dung và báo ngày ngừng"
get "/api/v1/documents/$ID"; header "x-api-version|deprecation|sunset|link"
step "2. v2 metadata: cùng văn bản, không còn content"
get "/api/v2/documents/$ID"; header "x-api-version"
step "3. Client cũ trỏ thẳng sang v2 mà không sửa code: doc.content bị mất, nên đây là breaking change"
jq -c '{title, version, content}' "$T/b"
step "4. Client đã migrate: tải nội dung riêng và nhớ ETag"
get "/api/v2/documents/$ID/content"; header etag; TAG=$(header etag | cut -d' ' -f2)
step "5. Mở lại, nội dung chưa đổi: 304, không tải lại"
get "/api/v2/documents/$ID/content" -H "If-None-Match: $TAG"
step "6. Sửa bằng v1 rồi đọc bằng v2 với ETag cũ: hai phiên bản dùng chung dữ liệu"
curl -sf -o /dev/null -X PUT "$B/api/v1/documents/$ID" "${H[@]}" -d '{"content":"Điều 1. Nội dung mới"}'
get "/api/v2/documents/$ID/content" -H "If-None-Match: $TAG"; cat "$T/b"; echo
