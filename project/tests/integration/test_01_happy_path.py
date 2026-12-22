"""Nhóm 1: Happy Path — Kiểm thử tích hợp xuyên suốt 2 Workers + Downstream TCP AI + D1 SQLite thật.

Mỗi test case tách bạch 1 module logic độc lập, đối chiếu chặt OpenAPI 3.1.0 Schema
và truy vấn trực tiếp tệp SQLite vật lý của Cloudflare D1 để xác thực dữ liệu lưu trữ.
"""

from __future__ import annotations

import hashlib
import io
import json
import zipfile

import jwt
import pytest
from jwt.algorithms import RSAAlgorithm

from helpers.d1_inspector import PhysicalD1Inspector
from helpers.downstream_ai_server import RealDownstreamAiServer
from helpers.metadata import tc_meta
from helpers.openapi_validator import OpenApiContractValidator
from helpers.runtime_harness import DomainTestActor, RealRuntimeStack, TracedHttpClient

pytestmark = pytest.mark.happy_path


def _build_valid_docx_bytes(paragraphs: list[str]) -> bytes:
    runs = "".join(f"<w:p><w:r><w:t>{p}</w:t></w:r></w:p>" for p in paragraphs)
    xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{runs}</w:body></w:document>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("word/document.xml", xml.encode("utf-8"))
    return buf.getvalue()


@tc_meta(
    tc_id="TC-HP-01",
    group="Nhóm 1: Happy Path & Cross-Service DB",
    title="Frontend Worker phục vụ /config.json trỏ đúng Backend URL, trang chủ SPA và fallback route",
    target_module="Frontend Edge Worker (lexide-frontend)",
    source_location="project/frontend/worker/index.ts:6-17",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="GET /config.json trả 200 kèm api_base_url khớp Backend Worker và Cache-Control: no-store; SPA trả text/html.",
    remediation="Kiểm tra binding ASSETS và biến môi trường API_BASE_URL trong project/frontend/worker/index.ts.",
)
def test_tc_hp_01_frontend_worker_discovery_and_spa_assets(
    frontend_client: TracedHttpClient,
    runtime_stack: RealRuntimeStack,
) -> None:
    cfg_res = frontend_client.request("GET", "/config.json", inject_client_ip=False)
    assert cfg_res.status_code == 200
    assert "no-store" in (cfg_res.headers.get("cache-control") or "").lower()
    cfg_json = cfg_res.json()
    assert cfg_json == {"api_base_url": runtime_stack.backend_url}

    home_res = frontend_client.request("GET", "/", inject_client_ip=False)
    assert home_res.status_code == 200
    assert "text/html" in (home_res.headers.get("content-type") or "").lower()

    spa_res = frontend_client.request("GET", "/workspace/deep-link-check", inject_client_ip=False)
    assert spa_res.status_code == 200
    assert "text/html" in (spa_res.headers.get("content-type") or "").lower()


@tc_meta(
    tc_id="TC-HP-02",
    group="Nhóm 1: Happy Path & Cross-Service DB",
    title="Backend System Discovery (/ , /healthz, /ready) và khóa công khai RS256 JWKS an toàn",
    target_module="System & JWKS Discovery (lexide-backend)",
    source_location="project/backend/src/controllers/system.controller.ts:10-32 & auth.controller.ts:46-49",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="GET /, /healthz, /ready, /.well-known/jwks.json trả 200 khớp OpenAPI; JWKS không rò rỉ tham số khóa bí mật RSA.",
    remediation="Kiểm tra kết nối D1/KV trong SystemController.ready và hàm xuất publicJwk trong src/models/system.model.ts.",
)
def test_tc_hp_02_backend_system_probes_and_jwks_public_only(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    runtime_stack: RealRuntimeStack,
) -> None:
    root_body = openapi.assert_response(api_client.request("GET", "/"), "/", "get", 200)
    assert root_body["service"] == "lexide-backend"
    assert root_body["frontend_url"] == runtime_stack.frontend_url

    health_body = openapi.assert_response(api_client.request("GET", "/healthz"), "/healthz", "get", 200)
    assert health_body["status"] == "ok"

    ready_body = openapi.assert_response(api_client.request("GET", "/ready"), "/ready", "get", 200)
    assert ready_body["status"] == "ready"
    assert ready_body["checks"] == {"db": "ok", "jwks": "ok"}

    jwks_body = openapi.assert_response(
        api_client.request("GET", "/.well-known/jwks.json"), "/.well-known/jwks.json", "get", 200
    )
    rsa_key = jwks_body["keys"][0]
    assert rsa_key["alg"] == "RS256" and rsa_key["kty"] == "RSA"
    for forbidden_secret_param in ("d", "p", "q", "dp", "dq", "qi"):
        assert forbidden_secret_param not in rsa_key, f"Rò rỉ tham số RSA bí mật '{forbidden_secret_param}'!"


@tc_meta(
    tc_id="TC-HP-03",
    group="Nhóm 1: Happy Path & Cross-Service DB",
    title="Đăng ký -> Đăng nhập -> Xác thực chữ ký RS256 JWT bằng JWKS thật -> /auth/me & kiểm chứng D1",
    target_module="Auth Module (Register / Login / JWT / D1 Persistence)",
    source_location="project/backend/src/controllers/auth.controller.ts:51-107,146-153 & src/lib/crypto.ts",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="User lưu chữ thường trong D1 với PBKDF2 hash; refresh_token lưu SHA-256 hash; access_token verify đúng với JWKS.",
    remediation="Kiểm tra AuthController.register/login, chuẩn hóa email lowercase và ký/verify RS256 JWT.",
)
def test_tc_hp_03_auth_register_login_jwks_verify_and_d1_records(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
) -> None:
    mixed_email = f"  Drafter.HP03.{hashlib.md5(b'hp03').hexdigest()[:6]}@LexIDE.VN  "
    normalized_email = mixed_email.strip().lower()
    raw_password = "Password123!"

    reg_res = api_client.request(
        "POST",
        "/api/v1/auth/register",
        json_body={"email": mixed_email, "password": raw_password, "full_name": "Nguyễn Văn Pháp Chế"},
    )
    user_dto = openapi.assert_response(reg_res, "/api/v1/auth/register", "post", 201, require_location=True)
    assert reg_res.headers.get("location") == "/api/v1/auth/me"
    assert user_dto["email"] == normalized_email
    assert "password" not in json.dumps(user_dto).lower()

    # Kiểm chứng dữ liệu vật lý trong bảng `users` của D1 SQLite thật
    db_user = d1_db.query_one("SELECT * FROM users WHERE id = ?", (user_dto["id"],))
    assert db_user is not None, "Không tìm thấy bản ghi user trong D1 SQLite thật!"
    assert db_user["email"] == normalized_email
    assert db_user["password_hash"] != raw_password and len(db_user["password_hash"]) >= 64
    assert len(db_user["password_salt"]) >= 32
    assert db_user["role"] == "DRAFTER"

    # Đăng nhập và kiểm chứng chữ ký RS256 bằng public key lấy từ /.well-known/jwks.json
    login_res = api_client.request(
        "POST",
        "/api/v1/auth/login",
        json_body={"email": normalized_email, "password": raw_password},
    )
    token_dto = openapi.assert_response(login_res, "/api/v1/auth/login", "post", 200)
    jwks = api_client.request("GET", "/.well-known/jwks.json").json()
    public_key = RSAAlgorithm.from_jwk(json.dumps(jwks["keys"][0]))
    decoded_claims = jwt.decode(
        token_dto["access_token"],
        key=public_key,  # type: ignore[arg-type]
        algorithms=["RS256"],
        options={"verify_aud": False},
    )
    assert decoded_claims["sub"] == user_dto["id"]
    assert decoded_claims["email"] == normalized_email

    # Kiểm chứng refresh_token chỉ lưu SHA-256 hash trong D1
    rt_hash = hashlib.sha256(token_dto["refresh_token"].encode("utf-8")).hexdigest()
    db_rt = d1_db.query_one("SELECT * FROM refresh_tokens WHERE token_hash = ?", (rt_hash,))
    assert db_rt is not None, "Không tìm thấy SHA-256 hash của refresh_token trong D1!"
    assert db_rt["user_id"] == user_dto["id"]
    assert db_rt["revoked"] == 0

    me_res = api_client.request(
        "GET",
        "/api/v1/auth/me",
        headers={"authorization": f"Bearer {token_dto['access_token']}"},
    )
    me_dto = openapi.assert_response(me_res, "/api/v1/auth/me", "get", 200)
    assert me_dto["id"] == user_dto["id"]


@tc_meta(
    tc_id="TC-HP-04",
    group="Nhóm 1: Happy Path & Cross-Service DB",
    title="Xoay vòng Refresh Token (Rotation) -> Đăng xuất (Logout) & đồng bộ trạng thái D1",
    target_module="Auth Module (Refresh Token Rotation & Logout)",
    source_location="project/backend/src/controllers/auth.controller.ts:109-144 & src/models/refresh-token.model.ts",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Refresh thu hồi token cũ (revoked=1), sinh token mới cùng family_id; Logout đánh dấu revoked=1 trả 204.",
    remediation="Kiểm tra logic thu hồi và liên kết family_id trong AuthController.refresh và AuthController.logout.",
)
def test_tc_hp_04_refresh_token_rotation_and_logout_d1_state(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    ctx = actor.register_and_login("hp04")
    first_rt = ctx["refresh_token"]
    first_hash = hashlib.sha256(first_rt.encode("utf-8")).hexdigest()
    first_row_before = d1_db.query_one("SELECT * FROM refresh_tokens WHERE token_hash = ?", (first_hash,))
    assert first_row_before is not None and first_row_before["revoked"] == 0

    rot_res = api_client.request("POST", "/api/v1/auth/refresh", json_body={"refresh_token": first_rt})
    rot_dto = openapi.assert_response(rot_res, "/api/v1/auth/refresh", "post", 200)
    second_rt = rot_dto["refresh_token"]
    assert second_rt != first_rt
    second_hash = hashlib.sha256(second_rt.encode("utf-8")).hexdigest()

    first_row_after = d1_db.query_one("SELECT * FROM refresh_tokens WHERE token_hash = ?", (first_hash,))
    second_row = d1_db.query_one("SELECT * FROM refresh_tokens WHERE token_hash = ?", (second_hash,))
    assert first_row_after is not None and first_row_after["revoked"] == 1
    assert second_row is not None and second_row["revoked"] == 0
    assert second_row["family_id"] == first_row_before["family_id"]

    logout_res = api_client.request("POST", "/api/v1/auth/logout", json_body={"refresh_token": second_rt})
    openapi.assert_response(logout_res, "/api/v1/auth/logout", "post", 204)

    second_row_after = d1_db.query_one("SELECT * FROM refresh_tokens WHERE token_hash = ?", (second_hash,))
    assert second_row_after is not None and second_row_after["revoked"] == 1


@tc_meta(
    tc_id="TC-HP-05",
    group="Nhóm 1: Happy Path & Cross-Service DB",
    title="Tạo Workspace, gán thành viên EDITOR/VIEWER, truy vấn danh sách/chi tiết & kiểm chứng D1",
    target_module="Workspaces & RBAC Membership Module",
    source_location="project/backend/src/controllers/workspace.controller.ts:16-89 & src/models/workspace.model.ts",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Workspace mới có status=ACTIVE, người tạo là OWNER; thêm EDITOR/VIEWER ghi đủ 3 bản ghi vào workspace_members.",
    remediation="Kiểm tra batch giao dịch createWorkspaceWithOwner và upsertWorkspaceMember trong workspace.model.ts.",
)
def test_tc_hp_05_workspace_creation_and_membership_d1_persistence(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("hp05-owner")
    editor = actor.register_and_login("hp05-editor")
    viewer = actor.register_and_login("hp05-viewer")

    ws = actor.create_workspace(owner["auth_header"], "Vụ Pháp chế — Kiểm thử Tích hợp")
    ws_id = ws["id"]
    assert ws["owner_user_id"] == owner["user_id"]
    assert ws["role"] == "OWNER" and ws["status"] == "ACTIVE"

    for member_ctx, role in ((editor, "EDITOR"), (viewer, "VIEWER")):
        add_res = api_client.request(
            "POST",
            f"/api/v1/workspaces/{ws_id}/members",
            headers=owner["auth_header"],
            json_body={"email": member_ctx["email"], "role": role},
        )
        m_dto = openapi.assert_response(add_res, "/api/v1/workspaces/{workspaceId}/members", "post", 201)
        assert m_dto["role"] == role and m_dto["user_id"] == member_ctx["user_id"]

    # Kiểm chứng bảng `workspaces` và `workspace_members` trong D1
    db_ws = d1_db.query_one("SELECT * FROM workspaces WHERE id = ?", (ws_id,))
    assert db_ws is not None and db_ws["status"] == "ACTIVE" and db_ws["owner_user_id"] == owner["user_id"]

    db_members = d1_db.query_all(
        "SELECT user_id, member_role FROM workspace_members WHERE workspace_id = ? ORDER BY member_role",
        (ws_id,),
    )
    roles_map = {r["user_id"]: r["member_role"] for r in db_members}
    assert roles_map == {
        owner["user_id"]: "OWNER",
        editor["user_id"]: "EDITOR",
        viewer["user_id"]: "VIEWER",
    }

    # Cả VIEWER cũng thấy Workspace trong danh sách của mình với đúng role VIEWER
    list_res = api_client.request("GET", "/api/v1/workspaces", headers=viewer["auth_header"])
    list_dto = openapi.assert_response(list_res, "/api/v1/workspaces", "get", 200)
    matched = [item for item in list_dto["items"] if item["id"] == ws_id]
    assert len(matched) == 1 and matched[0]["role"] == "VIEWER"

    get_res = api_client.request("GET", f"/api/v1/workspaces/{ws_id}", headers=editor["auth_header"])
    get_dto = openapi.assert_response(get_res, "/api/v1/workspaces/{workspaceId}", "get", 200)
    assert get_dto["role"] == "EDITOR"


@tc_meta(
    tc_id="TC-HP-06",
    group="Nhóm 1: Happy Path & Cross-Service DB",
    title="Tạo văn bản luật (CORPUS & DRAFT), bóc tách cây Chương->Điều->Khoản->Điểm & kiểm chứng D1",
    target_module="Documents Creation & Vietnamese Legal Outline Parser",
    source_location="project/backend/src/controllers/document.controller.ts:72-95 & src/lib/outline.ts",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="POST /documents trả 201 kèm Location, SHA-256 content_hash, đếm đúng Điều/Khoản/Điểm và ghi cả documents + document_versions(v1).",
    remediation="Kiểm tra parseVietnameseOutline trong src/lib/outline.ts và batch createDocumentWithVersion trong document.model.ts.",
)
def test_tc_hp_06_document_create_outline_parsing_and_d1_dual_tables(
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
    api_client: TracedHttpClient,
) -> None:
    owner = actor.register_and_login("hp06")
    ws = actor.create_workspace(owner["auth_header"])
    legal_text = (
        "Chương I. QUY ĐỊNH CHUNG\n"
        "Điều 1. Phạm vi điều chỉnh\n"
        "1. Nghị định này quy định mức xử phạt vi phạm hành chính.\n"
        "a) Áp dụng cho cá nhân.\n"
        "b) Áp dụng cho tổ chức.\n"
        "Điều 2. Đối tượng áp dụng\n"
        "1. Cơ quan quản lý nhà nước."
    )
    expected_hash = hashlib.sha256(legal_text.encode("utf-8")).hexdigest()

    res = api_client.request(
        "POST",
        "/api/v1/documents",
        headers={**owner["auth_header"], "x-workspace-id": ws["id"]},
        json_body={
            "title": "Dự thảo Nghị định Xử phạt Hành chính",
            "kind": "DRAFT",
            "doc_number": "168/2026/DT-NĐ",
            "doc_type": "Nghị định",
            "issuing_body": "Chính phủ",
            "content": legal_text,
        },
    )
    doc = openapi.assert_response(res, "/api/v1/documents", "post", 201, require_location=True)
    assert res.headers.get("location") == f"/api/v1/documents/{doc['id']}"
    assert doc["version"] == 1
    assert doc["content_hash"] == expected_hash
    assert doc["article_count"] == 2
    assert doc["clause_count"] == 2
    assert doc["point_count"] == 2
    assert doc["outline"][0]["kind"] == "CHAPTER"

    # Kiểm chứng đồng thời bảng `documents` và `document_versions` trong D1 thật
    db_doc = d1_db.query_one("SELECT * FROM documents WHERE id = ?", (doc["id"],))
    db_ver = d1_db.query_one(
        "SELECT * FROM document_versions WHERE document_id = ? AND version = 1", (doc["id"],)
    )
    assert db_doc is not None and db_doc["content_hash"] == expected_hash and db_doc["deleted_at"] is None
    assert db_ver is not None and db_ver["content_hash"] == expected_hash
    assert db_ver["change_note"] == "Initial version"


@tc_meta(
    tc_id="TC-HP-07",
    group="Nhóm 1: Happy Path & Cross-Service DB",
    title="Nhập văn bản từ tệp .txt và .docx (multipart/form-data) & kiểm chứng lưu trữ D1",
    target_module="Document Multipart Import (.txt / .docx Parser)",
    source_location="project/backend/src/controllers/document.controller.ts:97-166 & src/lib/docx.ts",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="POST /documents/import trích xuất chính xác UTF-8 từ .txt và word/document.xml từ .docx, tạo version 1 trong D1.",
    remediation="Kiểm tra extractUploadedDocumentText trong src/lib/docx.ts và xử lý multipart trong DocumentController.importFile.",
)
def test_tc_hp_07_multipart_import_txt_and_docx_d1_persistence(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("hp07")
    ws = actor.create_workspace(owner["auth_header"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    txt_bytes = "Điều 1. Nhập tệp văn bản thuần\n1. Khoản đầu tiên.".encode("utf-8")
    txt_res = api_client.request(
        "POST",
        "/api/v1/documents/import",
        headers=ws_headers,
        files={"file": ("luat-mau.txt", txt_bytes, "text/plain")},
        data={"title": "Văn bản TXT", "kind": "CORPUS", "doc_number": "10/2026/QH15"},
    )
    txt_doc = openapi.assert_response(txt_res, "/api/v1/documents/import", "post", 201, require_location=True)
    assert txt_doc["article_count"] == 1 and txt_doc["clause_count"] == 1

    docx_bytes = _build_valid_docx_bytes(
        ["Chương I. NHẬP DOCX", "Điều 1. Quy định từ Word", "1. Nội dung khoản 1."]
    )
    docx_res = api_client.request(
        "POST",
        "/api/v1/documents/import",
        headers=ws_headers,
        files={
            "file": (
                "du-thao.docx",
                docx_bytes,
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            )
        },
        data={"title": "Dự thảo DOCX", "kind": "DRAFT"},
    )
    docx_doc = openapi.assert_response(docx_res, "/api/v1/documents/import", "post", 201, require_location=True)
    assert docx_doc["article_count"] == 1 and "Quy định từ Word" in docx_doc["content"]

    count_in_d1 = d1_db.scalar(
        "SELECT COUNT(*) AS cnt FROM documents WHERE workspace_id = ? AND deleted_at IS NULL",
        (ws["id"],),
    )
    assert count_in_d1 == 2


@tc_meta(
    tc_id="TC-HP-08",
    group="Nhóm 1: Happy Path & Cross-Service DB",
    title="Cập nhật văn bản (PUT v1->v2), truy vấn lịch sử phiên bản & mục lục theo từng version",
    target_module="Document Versioning & Historical Outline Module",
    source_location="project/backend/src/controllers/document.controller.ts:183-256 & src/models/document.model.ts",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="PUT nâng version lên 2, lưu snapshot v2 vào document_versions; GET /outline?version=1 vẫn trả đúng cây mục lục cũ của v1.",
    remediation="Kiểm tra updateDocumentWithVersion, listDocumentVersions và findDocumentVersionOutline trong document.model.ts.",
)
def test_tc_hp_08_document_version_evolution_and_historical_outline(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("hp08")
    ws = actor.create_workspace(owner["auth_header"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    doc_v1 = actor.create_document(
        owner["auth_header"],
        ws["id"],
        content="Điều 1. Bản gốc\n1. Khoản duy nhất ở v1.",
    )
    doc_id = doc_v1["id"]

    put_res = api_client.request(
        "PUT",
        f"/api/v1/documents/{doc_id}",
        headers=ws_headers,
        json_body={
            "title": "Dự thảo đã sửa v2",
            "content": "Điều 1. Bản sửa đổi\n1. Khoản 1.\nĐiều 2. Điều bổ sung mới\n1. Khoản của Điều 2.",
            "change_note": "Bổ sung thêm Điều 2",
        },
    )
    doc_v2 = openapi.assert_response(put_res, "/api/v1/documents/{documentId}", "put", 200)
    assert doc_v2["version"] == 2 and doc_v2["article_count"] == 2

    ver_res = api_client.request("GET", f"/api/v1/documents/{doc_id}/versions", headers=ws_headers)
    ver_dto = openapi.assert_response(ver_res, "/api/v1/documents/{documentId}/versions", "get", 200)
    assert [v["version"] for v in ver_dto["items"]] == [2, 1]
    assert ver_dto["items"][0]["change_note"] == "Bổ sung thêm Điều 2"

    out_v1 = openapi.assert_response(
        api_client.request("GET", f"/api/v1/documents/{doc_id}/outline?version=1", headers=ws_headers),
        "/api/v1/documents/{documentId}/outline",
        "get",
        200,
    )
    out_v2 = openapi.assert_response(
        api_client.request("GET", f"/api/v1/documents/{doc_id}/outline?version=2", headers=ws_headers),
        "/api/v1/documents/{documentId}/outline",
        "get",
        200,
    )
    assert len(out_v1["outline"]) == 1 and len(out_v2["outline"]) == 2

    db_versions = d1_db.query_all(
        "SELECT version, article_count, change_note FROM document_versions WHERE document_id = ? ORDER BY version",
        (doc_id,),
    )
    assert len(db_versions) == 2
    assert db_versions[0]["article_count"] == 1 and db_versions[1]["article_count"] == 2


@tc_meta(
    tc_id="TC-HP-09",
    group="Nhóm 1: Happy Path & Cross-Service DB",
    title="Giao tiếp liên Service thật: Backend Worker -> Downstream TCP AI Server & tính bất biến D1",
    target_module="Cross-Service AI Legal Review (Service A <-> Service B)",
    source_location="project/backend/src/controllers/document.controller.ts:258-336 & src/lib/ai-client.ts:149-224",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Backend gửi HTTP POST thật tới Downstream AI kèm nội dung DRAFT + CORPUS tham chiếu có đánh số dòng; trả 200 khớp AiReviewResponse và không sửa dữ liệu D1.",
    remediation="Kiểm tra requestAiLegalReview trong src/lib/ai-client.ts và mapping AiReviewResponse trong DocumentController.aiReview.",
)
def test_tc_hp_09_cross_service_ai_review_over_real_tcp_and_d1_immutability(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
    downstream_ai: RealDownstreamAiServer,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("hp09")
    ws = actor.create_workspace(owner["auth_header"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    corpus = actor.create_document(
        owner["auth_header"],
        ws["id"],
        title="Nghị định gốc 168/2024/NĐ-CP",
        kind="CORPUS",
        doc_number="168/2024/NĐ-CP",
        content="Điều 6. Phạt tiền từ 4.000.000 đồng đến 6.000.000 đồng đối với xe ô tô.",
    )
    draft = actor.create_document(
        owner["auth_header"],
        ws["id"],
        title="Dự thảo sửa đổi mức phạt",
        kind="DRAFT",
        doc_number="02/2026/DT-NĐ",
        content="Điều 1. Xử phạt\n1. Phạt tiền từ 6.000.000 đồng đến 4.000.000 đồng.",
    )
    before_db = d1_db.query_one("SELECT version, content_hash, updated_at FROM documents WHERE id = ?", (draft["id"],))

    ai_res = api_client.request(
        "POST",
        f"/api/v1/documents/{draft['id']}/ai-review",
        headers=ws_headers,
        json_body={
            "reference_document_id": corpus["id"],
            "instruction": "Đối chiếu khoảng tiền phạt với Nghị định 168/2024/NĐ-CP",
        },
    )
    ai_body = openapi.assert_response(ai_res, "/api/v1/documents/{documentId}/ai-review", "post", 200)
    assert ai_body["document_id"] == draft["id"]
    assert ai_body["version"] == 1
    assert ai_body["reference_document_id"] == corpus["id"]
    assert len(ai_body["issues"]) == 1 and ai_body["issues"][0]["severity"] == "ERROR"

    # Xác thực Service B (Real TCP Downstream AI Server) thực sự nhận được HTTP request qua mạng
    captured = downstream_ai.captured_requests()
    assert len(captured) == 1, f"Kỳ vọng Downstream AI nhận đúng 1 TCP request, thực tế={len(captured)}"
    req_to_service_b = captured[0]
    assert req_to_service_b.headers.get("authorization") == "Bearer real-tcp-integration-key"
    assert req_to_service_b.parsed_json is not None
    user_prompt = req_to_service_b.parsed_json["messages"][1]["content"]
    assert "1 | Điều 1. Xử phạt" in user_prompt
    assert "168/2024/NĐ-CP" in user_prompt
    assert "Đối chiếu khoảng tiền phạt" in user_prompt

    # Xác thực tính bất biến (Stateless): D1 hoàn toàn không bị thay đổi sau lời gọi AI
    after_db = d1_db.query_one("SELECT version, content_hash, updated_at FROM documents WHERE id = ?", (draft["id"],))
    assert after_db == before_db


@tc_meta(
    tc_id="TC-HP-10",
    group="Nhóm 1: Happy Path & Cross-Service DB",
    title="Xóa mềm Văn bản & Workspace cập nhật đúng deleted_at / status='DELETED' trong D1",
    target_module="Soft-Delete Lifecycle (Documents & Workspaces)",
    source_location="project/backend/src/models/document.model.ts:182-192 & workspace.model.ts:98-100",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="DELETE /documents/{id} gán deleted_at khác NULL (GET sau đó trả 404); DELETE /workspaces/{id} chuyển status='DELETED' trả 204.",
    remediation="Kiểm tra softDeleteDocument và softDeleteWorkspace cùng điều kiện lọc deleted_at IS NULL / status='ACTIVE'.",
)
def test_tc_hp_10_soft_delete_document_and_workspace_d1_verification(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("hp10")
    ws = actor.create_workspace(owner["auth_header"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}
    doc = actor.create_document(owner["auth_header"], ws["id"])

    del_doc_res = api_client.request("DELETE", f"/api/v1/documents/{doc['id']}", headers=ws_headers)
    del_dto = openapi.assert_response(del_doc_res, "/api/v1/documents/{documentId}", "delete", 200)
    assert del_dto == {"deleted": True, "id": doc["id"]}

    db_doc = d1_db.query_one("SELECT deleted_at FROM documents WHERE id = ?", (doc["id"],))
    assert db_doc is not None and db_doc["deleted_at"] is not None

    get_after = api_client.request("GET", f"/api/v1/documents/{doc['id']}", headers=ws_headers)
    openapi.assert_problem(get_after, "/api/v1/documents/{documentId}", "get", 404, "DOCUMENT_NOT_FOUND")

    del_ws_res = api_client.request("DELETE", f"/api/v1/workspaces/{ws['id']}", headers=owner["auth_header"])
    openapi.assert_response(del_ws_res, "/api/v1/workspaces/{workspaceId}", "delete", 204)

    db_ws = d1_db.query_one("SELECT status FROM workspaces WHERE id = ?", (ws["id"],))
    assert db_ws is not None and db_ws["status"] == "DELETED"
