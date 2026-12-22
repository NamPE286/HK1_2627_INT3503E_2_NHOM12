"""Nhóm 3: Idempotency — Kiểm thử chống tạo bản ghi trùng, toàn vẹn Replay và Race Condition.

Mỗi bài test tách riêng đúng 1 khía cạnh của cơ chế `Idempotency-Key` và truy vấn
trực tiếp tệp SQLite vật lý của D1 (`users`, `documents`, `document_versions`, `workspaces`, `idempotency_keys`).
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import uuid

import pytest

from helpers.d1_inspector import PhysicalD1Inspector
from helpers.metadata import tc_meta
from helpers.openapi_validator import OpenApiContractValidator
from helpers.runtime_harness import DomainTestActor, TracedHttpClient

pytestmark = pytest.mark.idempotency


@tc_meta(
    tc_id="TC-IDEM-01",
    group="Nhóm 3: Idempotency & Replay Integrity",
    title="Gửi tuần tự 2 lần POST /documents cùng Idempotency-Key chỉ tạo đúng 1 bản ghi trong D1",
    target_module="Idempotency Controller & Document Batch Model",
    source_location="project/backend/src/controllers/idempotency.ts:10-38 & src/models/document.model.ts:45-79",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Gửi lặp tuần tự cùng Idempotency-Key + cùng payload trả cùng document.id (201) và D1 chỉ có 1 dòng trong documents & document_versions.",
    remediation="Kiểm tra lưu và tra cứu khóa (scope, idem_key) trong bảng idempotency_keys.",
)
def test_tc_idem_01_sequential_duplicate_post_documents_single_d1_record(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("idem01")
    ws = actor.create_workspace(owner["auth_header"])
    idem_key = f"idem-seq-doc-{uuid.uuid4().hex[:10]}"
    headers = {**owner["auth_header"], "x-workspace-id": ws["id"], "idempotency-key": idem_key}
    payload = {
        "title": "Nghị định chống tạo trùng tuần tự",
        "kind": "DRAFT",
        "content": "Điều 1. Quy định chung\n1. Nội dung kiểm thử idempotency.",
    }

    res1 = api_client.request("POST", "/api/v1/documents", headers=headers, json_body=payload)
    body1 = openapi.assert_response(res1, "/api/v1/documents", "post", 201)

    res2 = api_client.request("POST", "/api/v1/documents", headers=headers, json_body=payload)
    body2 = openapi.assert_response(res2, "/api/v1/documents", "post", 201)

    assert body1["id"] == body2["id"]
    assert body1["content_hash"] == body2["content_hash"]

    doc_count = d1_db.scalar("SELECT COUNT(*) FROM documents WHERE workspace_id = ?", (ws["id"],))
    ver_count = d1_db.scalar("SELECT COUNT(*) FROM document_versions WHERE document_id = ?", (body1["id"],))
    idem_count = d1_db.scalar("SELECT COUNT(*) FROM idempotency_keys WHERE idem_key = ?", (idem_key,))
    assert doc_count == 1, f"D1 tạo trùng bản ghi documents: count={doc_count}"
    assert ver_count == 1, f"D1 tạo trùng bản ghi document_versions: count={ver_count}"
    assert idem_count == 1


@tc_meta(
    tc_id="TC-IDEM-02",
    group="Nhóm 3: Idempotency & Replay Integrity",
    title="[Săn lỗi BUG-03] Response 201 replay từ Idempotency cache phải bảo toàn header Location chuẩn OpenAPI",
    target_module="Cached JSON View Renderer (renderCachedJson)",
    source_location="project/backend/src/views/common.view.ts:17-25",
    severity="MEDIUM",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="Khi replay kết quả 201 Created của POST /documents và POST /auth/register, response lần 2 phải giữ nguyên header Location như lần 1.",
    remediation="Lưu kèm Location (hoặc tái tạo từ id/route) và gắn vào headers trong renderCachedJson (src/views/common.view.ts:22).",
)
def test_tc_idem_02_idempotent_replay_preserves_location_header(
    api_client: TracedHttpClient,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("idem02")
    ws = actor.create_workspace(owner["auth_header"])
    idem_key = f"idem-loc-{uuid.uuid4().hex[:10]}"
    headers = {**owner["auth_header"], "x-workspace-id": ws["id"], "idempotency-key": idem_key}
    payload = {"title": "Kiểm tra Location khi replay", "kind": "DRAFT", "content": "Điều 1. Test Location"}

    res1 = api_client.request("POST", "/api/v1/documents", headers=headers, json_body=payload)
    res2 = api_client.request("POST", "/api/v1/documents", headers=headers, json_body=payload)

    assert res1.status_code == 201 and res2.status_code == 201
    loc1 = res1.headers.get("location")
    loc2 = res2.headers.get("location")
    assert loc1 == f"/api/v1/documents/{res1.json()['id']}"
    assert loc2 == loc1, (
        f"MẤT HEADER LOCATION KHI REPLAY IDEMPOTENCY: lần 1 Location='{loc1}', lần 2 Location='{loc2}'"
    )


@tc_meta(
    tc_id="TC-IDEM-03",
    group="Nhóm 3: Idempotency & Replay Integrity",
    title="Tái sử dụng Idempotency-Key nhưng thay đổi payload trên POST /documents trả 409 IDEMPOTENCY_CONFLICT",
    target_module="Idempotency Payload Hash Verification",
    source_location="project/backend/src/controllers/idempotency.ts:20-32",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Cùng Idempotency-Key nhưng khác nội dung request phải bị chặn 409 IDEMPOTENCY_CONFLICT và không ghi thêm vào D1.",
    remediation="Kiểm tra đối chiếu existing.payload_hash !== payloadHash trong checkIdempotency.",
)
def test_tc_idem_03_reused_key_with_modified_document_payload_returns_409(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("idem03")
    ws = actor.create_workspace(owner["auth_header"])
    idem_key = f"idem-conflict-doc-{uuid.uuid4().hex[:10]}"
    headers = {**owner["auth_header"], "x-workspace-id": ws["id"], "idempotency-key": idem_key}

    res1 = api_client.request(
        "POST",
        "/api/v1/documents",
        headers=headers,
        json_body={"title": "Bản gốc", "kind": "DRAFT", "content": "Điều 1. Nội dung A"},
    )
    openapi.assert_response(res1, "/api/v1/documents", "post", 201)

    res_conflict = api_client.request(
        "POST",
        "/api/v1/documents",
        headers=headers,
        json_body={"title": "Bản gốc", "kind": "DRAFT", "content": "Điều 1. Nội dung B đã bị sửa"},
    )
    openapi.assert_problem(res_conflict, "/api/v1/documents", "post", 409, "IDEMPOTENCY_CONFLICT")

    doc_count = d1_db.scalar("SELECT COUNT(*) FROM documents WHERE workspace_id = ?", (ws["id"],))
    assert doc_count == 1


@tc_meta(
    tc_id="TC-IDEM-04",
    group="Nhóm 3: Idempotency & Replay Integrity",
    title="[Săn lỗi BUG-02] Tái sử dụng Idempotency-Key trên POST /auth/register với password khác phải trả 409",
    target_module="Auth Registration Idempotency Hash Seed",
    source_location="project/backend/src/controllers/auth.controller.ts:53",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Gửi cùng Idempotency-Key và email/full_name nhưng đổi password khác là payload khác -> bắt buộc trả 409 IDEMPOTENCY_CONFLICT theo OpenAPI.",
    remediation="Sửa payloadSeed tại auth.controller.ts:53 thành JSON.stringify({ email, full_name, password }) thay vì `${email}:${full_name}`.",
)
def test_tc_idem_04_register_idempotency_detects_different_password_payload(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    email = actor.unique_email("idem04")
    idem_key = f"idem-reg-pw-{uuid.uuid4().hex[:10]}"

    res1 = api_client.request(
        "POST",
        "/api/v1/auth/register",
        headers={"idempotency-key": idem_key},
        json_body={"email": email, "password": "FirstPassword123!", "full_name": "Tester Idem 04"},
    )
    openapi.assert_response(res1, "/api/v1/auth/register", "post", 201)

    res2 = api_client.request(
        "POST",
        "/api/v1/auth/register",
        headers={"idempotency-key": idem_key},
        json_body={"email": email, "password": "CompletelyDifferentPassword999!", "full_name": "Tester Idem 04"},
    )
    openapi.assert_problem(res2, "/api/v1/auth/register", "post", 409, "IDEMPOTENCY_CONFLICT")


@tc_meta(
    tc_id="TC-IDEM-05",
    group="Nhóm 3: Idempotency & Replay Integrity",
    title="[Săn lỗi BUG-01] Bắn đồng thời 6 request trùng Idempotency-Key vào POST /documents không được tạo bản ghi trùng trong D1",
    target_module="Idempotency Atomic Persistence (prepareSaveIdempotency & DocumentController.create)",
    source_location="project/backend/src/models/idempotency.model.ts:21-31 & src/controllers/document.controller.ts:74-92",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Dù 6 request trùng Idempotency-Key đến cùng lúc (client timeout retry / double-click), D1 chỉ được phép có ĐÚNG 1 bản ghi trong bảng documents.",
    remediation="Bỏ 'OR IGNORE' trong INSERT INTO idempotency_keys để batch D1 tự động rollback khi trùng khóa (scope, idem_key), sau đó đọc và trả về kết quả đã lưu của request thắng cuộc.",
)
def test_tc_idem_05_concurrent_duplicate_requests_same_idempotency_key_no_duplicate_d1_rows(
    api_client: TracedHttpClient,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("idem05")
    ws = actor.create_workspace(owner["auth_header"])
    idem_key = f"idem-race-{uuid.uuid4().hex[:10]}"
    headers = {**owner["auth_header"], "x-workspace-id": ws["id"], "idempotency-key": idem_key}
    payload = {
        "title": "Dự thảo kiểm thử Race Idempotency",
        "kind": "DRAFT",
        "content": "Điều 1. Chống ghi trùng khi đua song song.",
    }

    def fire_one(_: int):
        return api_client.request("POST", "/api/v1/documents", headers=headers, json_body=payload)

    with ThreadPoolExecutor(max_workers=6) as pool:
        responses = list(pool.map(fire_one, range(6)))

    statuses = [r.status_code for r in responses]
    assert all(s == 201 for s in statuses), f"Có request trả mã lỗi bất thường khi đua Idempotency: {statuses}"

    returned_ids = {r.json()["id"] for r in responses}
    db_doc_count = d1_db.scalar("SELECT COUNT(*) FROM documents WHERE workspace_id = ?", (ws["id"],))
    assert db_doc_count == 1 and len(returned_ids) == 1, (
        f"PHÁT HIỆN LỖI RACE CONDITION IDEMPOTENCY: D1 đã tạo {db_doc_count} bản ghi trùng "
        f"(các ID trả về={returned_ids}) cho cùng 1 Idempotency-Key '{idem_key}'!"
    )


@tc_meta(
    tc_id="TC-IDEM-06",
    group="Nhóm 3: Idempotency & Replay Integrity",
    title="[Săn lỗi BUG-04] Header Idempotency-Key vượt quá maxLength: 128 ký tự phải bị từ chối 400 theo OpenAPI",
    target_module="Idempotency Header Validator",
    source_location="project/backend/src/controllers/idempotency.ts:15 & contracts/openapi.yaml:1287-1295",
    severity="MEDIUM",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="openapi.yaml quy định Idempotency-Key có maxLength: 128; gửi khóa dài 256 ký tự phải trả 400 VALIDATION_ERROR.",
    remediation="Thêm kiểm tra if (idemKey.length > 128) return problemResponse(c, 400, 'validation-error', ...) trong checkIdempotency.",
)
def test_tc_idem_06_oversized_idempotency_key_header_rejected_per_openapi(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("idem06")
    ws = actor.create_workspace(owner["auth_header"])
    oversized_key = "K" * 256

    res = api_client.request(
        "POST",
        "/api/v1/documents",
        headers={**owner["auth_header"], "x-workspace-id": ws["id"], "idempotency-key": oversized_key},
        json_body={"title": "Key quá dài", "kind": "DRAFT", "content": "Điều 1. Biên header"},
    )
    openapi.assert_problem(res, "/api/v1/documents", "post", 400, "VALIDATION_ERROR")


@tc_meta(
    tc_id="TC-IDEM-07",
    group="Nhóm 3: Idempotency & Replay Integrity",
    title="Cô lập phạm vi (Scope) của Idempotency-Key giữa hai Workspace khác nhau",
    target_module="Workspace-Scoped Idempotency Partitioning",
    source_location="project/backend/src/controllers/document.controller.ts:74",
    severity="MEDIUM",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Cùng chuỗi Idempotency-Key gửi trên Workspace A và Workspace B không bị va chạm, tạo 1 văn bản riêng ở mỗi Workspace.",
    remediation="Giữ tiền tố `workspace:${workspaceId}:POST:/api/v1/documents` cho cột scope.",
)
def test_tc_idem_07_idempotency_key_scoped_per_workspace(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("idem07")
    ws_a = actor.create_workspace(owner["auth_header"], "WS-Idem-A")
    ws_b = actor.create_workspace(owner["auth_header"], "WS-Idem-B")
    shared_key = f"shared-key-{uuid.uuid4().hex[:8]}"

    res_a = api_client.request(
        "POST",
        "/api/v1/documents",
        headers={**owner["auth_header"], "x-workspace-id": ws_a["id"], "idempotency-key": shared_key},
        json_body={"title": "Doc ở WS A", "kind": "DRAFT", "content": "Điều 1. Của A"},
    )
    res_b = api_client.request(
        "POST",
        "/api/v1/documents",
        headers={**owner["auth_header"], "x-workspace-id": ws_b["id"], "idempotency-key": shared_key},
        json_body={"title": "Doc ở WS B", "kind": "CORPUS", "content": "Điều 1. Của B"},
    )
    doc_a = openapi.assert_response(res_a, "/api/v1/documents", "post", 201)
    doc_b = openapi.assert_response(res_b, "/api/v1/documents", "post", 201)
    assert doc_a["id"] != doc_b["id"]
    assert d1_db.scalar("SELECT COUNT(*) FROM documents WHERE workspace_id = ?", (ws_a["id"],)) == 1
    assert d1_db.scalar("SELECT COUNT(*) FROM documents WHERE workspace_id = ?", (ws_b["id"],)) == 1


@tc_meta(
    tc_id="TC-IDEM-08",
    group="Nhóm 3: Idempotency & Replay Integrity",
    title="[Săn thiếu sót BUG-11a] POST /api/v1/workspaces cần hỗ trợ Idempotency-Key chống tạo trùng Workspace khi retry",
    target_module="Workspace Creation Controller",
    source_location="project/backend/src/controllers/workspace.controller.ts:27-39",
    severity="MEDIUM",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="Gửi lặp POST /api/v1/workspaces kèm cùng Idempotency-Key chỉ nên tạo 1 Workspace duy nhất trong D1.",
    remediation="Tích hợp checkIdempotency(c, `user:${claims.sub}:POST:/api/v1/workspaces`, JSON.stringify(body)) vào WorkspaceController.create.",
)
def test_tc_idem_08_workspace_creation_supports_idempotency_key(
    api_client: TracedHttpClient,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("idem08")
    idem_key = f"idem-ws-{uuid.uuid4().hex[:8]}"
    headers = {**owner["auth_header"], "idempotency-key": idem_key}
    ws_name = f"Workspace Retry Test {uuid.uuid4().hex[:6]}"

    r1 = api_client.request("POST", "/api/v1/workspaces", headers=headers, json_body={"name": ws_name})
    r2 = api_client.request("POST", "/api/v1/workspaces", headers=headers, json_body={"name": ws_name})
    assert r1.status_code == 201 and r2.status_code == 201

    ws_count = d1_db.scalar(
        "SELECT COUNT(*) FROM workspaces WHERE owner_user_id = ? AND name = ?",
        (owner["user_id"], ws_name),
    )
    assert ws_count == 1 and r1.json()["id"] == r2.json()["id"], (
        f"THIẾU TÍNH NĂNG IDEMPOTENCY TRÊN POST /workspaces: Gửi cùng Idempotency-Key 2 lần đã tạo {ws_count} Workspaces trùng nhau!"
    )


@tc_meta(
    tc_id="TC-IDEM-09",
    group="Nhóm 3: Idempotency & Replay Integrity",
    title="Tính Idempotent của thao tác hủy: POST /auth/logout (204 hai lần) và DELETE /documents/{id} (200 rồi 404)",
    target_module="Auth Logout & Document Soft-Delete Controllers",
    source_location="project/backend/src/controllers/auth.controller.ts:140-144 & document.controller.ts:228-233",
    severity="MEDIUM",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="Gọi logout lặp lại vẫn trả 204; gọi DELETE document lần 2 trả 404 và không ghi đè mốc thời gian deleted_at gốc trong D1.",
    remediation="Đảm bảo loadDocumentOr404 lọc deleted_at IS NULL trước khi chạy softDeleteDocument.",
)
def test_tc_idem_09_logout_and_delete_document_idempotency(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("idem09")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    del1 = api_client.request("DELETE", f"/api/v1/documents/{doc['id']}", headers=ws_headers)
    openapi.assert_response(del1, "/api/v1/documents/{documentId}", "delete", 200)
    first_deleted_at = d1_db.scalar("SELECT deleted_at FROM documents WHERE id = ?", (doc["id"],))

    del2 = api_client.request("DELETE", f"/api/v1/documents/{doc['id']}", headers=ws_headers)
    openapi.assert_problem(del2, "/api/v1/documents/{documentId}", "delete", 404, "DOCUMENT_NOT_FOUND")
    second_deleted_at = d1_db.scalar("SELECT deleted_at FROM documents WHERE id = ?", (doc["id"],))
    assert first_deleted_at == second_deleted_at

    lo1 = api_client.request("POST", "/api/v1/auth/logout", json_body={"refresh_token": owner["refresh_token"]})
    lo2 = api_client.request("POST", "/api/v1/auth/logout", json_body={"refresh_token": owner["refresh_token"]})
    openapi.assert_response(lo1, "/api/v1/auth/logout", "post", 204)
    openapi.assert_response(lo2, "/api/v1/auth/logout", "post", 204)
