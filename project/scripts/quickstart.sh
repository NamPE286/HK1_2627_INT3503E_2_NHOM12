#!/usr/bin/env bash
# Integration workflow from docs/API-GUIDE.md: register → login → 401/me → workspace → draft → edit → list/outline/versions → refresh.
#   scripts/quickstart.sh [BASE]   (default http://localhost:8080; needs curl + jq)
set -euo pipefail
B="${1:-http://localhost:8080}"; E="dev$RANDOM@example.com"; H=(-H "Content-Type: application/json")
call() { local m=$1 p=$2; shift 2; echo -e "\n\033[1;36m\$ $m $p\033[0m" >&2
    curl -s -w '\n%{http_code}' -X "$m" "$B$p" "${H[@]}" "$@" | { read -rd '' r || true; echo "HTTP ${r##*$'\n'}" >&2; echo "${r%$'\n'*}"; }; }
show() { jq -cC "${1:-.}" >&2; }

call GET /healthz | show
call POST /api/v1/auth/register -H "Idempotency-Key: $(uuidgen)" -d "{\"email\":\"$E\",\"password\":\"Password123!\",\"full_name\":\"Dev Quickstart\"}" | show '{id,email}'
T=$(call POST /api/v1/auth/login -d "{\"email\":\"$E\",\"password\":\"Password123!\"}")
echo "$T" | show '{token_type,expires_in,access_token:(.access_token[:24]+"…"),refresh_token:(.refresh_token[:12]+"…")}'
call GET /api/v1/auth/me | show '{status,code,title,correlation_id}'                     # no token → 401 problem+json
H+=(-H "Authorization: Bearer $(jq -r .access_token <<<"$T")")
call GET /api/v1/auth/me | show '{id,email,full_name}'
W=$(call POST /api/v1/workspaces -d '{"name":"Quickstart WS"}'); echo "$W" | show '{id,name,role}'
H+=(-H "X-Workspace-Id: $(jq -r .id <<<"$W")")
D=$(call POST /api/v1/documents -d '{"title":"Dự thảo Luật mẫu","kind":"DRAFT","content":"Chương I\nĐiều 1. Phạm vi\n1. Luật này quy định...\nĐiều 2. Đối tượng"}')
echo "$D" | show '{id,kind,version,article_count,clause_count}'; ID=$(jq -r .id <<<"$D")
call PUT /api/v1/documents/$ID -d '{"content":"Chương I\nĐiều 1. Phạm vi\n1. Luật này quy định...\nĐiều 2. Đối tượng\nĐiều 3. Hiệu lực"}' | show '{version,article_count}'
call GET "/api/v1/documents?kind=DRAFT&limit=5" | show '{items:[.items[]|{id,title,version}],pagination}'
call GET /api/v1/documents/$ID/outline | show '[.outline[]|{kind,number,lines:"\(.start_line)-\(.end_line)",children:[.children[]|"\(.kind) \(.number)"]}]'
call GET /api/v1/documents/$ID/versions | show '[.items[]|{version,content_hash:(.content_hash[:12])}]'
call POST /api/v1/auth/refresh -d "{\"refresh_token\":\"$(jq -r .refresh_token <<<"$T")\"}" | show '{token_type,rotated:(.refresh_token|length>0)}'
