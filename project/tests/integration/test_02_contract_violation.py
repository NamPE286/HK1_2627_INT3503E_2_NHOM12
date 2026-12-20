"""Nhóm 2: Contract Violation — Kiểm thử vi phạm Hợp đồng OpenAPI 3.1.0, Kiểu dữ liệu & Headers.

Mỗi test case cô lập đúng 1 lớp validation hoặc 1 lỗ hổng lệch hợp đồng OpenAPI (`openapi.yaml`)
để khi báo FAIL xác định ngay file validator/route cần chỉnh sửa.
"""

from __future__ import annotations

import uuid

import pytest

from helpers.metadata import tc_meta
from helpers.openapi_validator import OpenApiContractValidator
from helpers.runtime_harness import DomainTestActor, TracedHttpClient

pytestmark = pytest.mark.contract_violation


@tc_meta(
    tc_id="TC-CV-01",
    group="Nhóm 2: Contract & Schema Violation",
    title="POST /auth/register từ chối thiếu trường, sai kiểu dữ liệu và sai độ dài mật khẩu (<8 hoặc >128)",
    target_module="Auth Input Validator (registerSchema)",
    source_location="project/backend/src/validators/auth.validator.ts:3-17",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Trả 400 VALIDATION_ERROR chuẩn RFC 9457 kèm mảng errors[] chỉ rõ field vi phạm.",
    remediation="Kiểm tra ràng buộc email, passwordSchema(8..128) và full_name(1..120) trong auth.validator.ts.",
)
def test_tc_cv_01_auth_register_missing_fields_wrong_types_and_password_bounds(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
) -> None:
    invalid_payloads = [
        {},
        {"email": 12345, "password": "Password123!", "full_name": "Sai kiểu email"},
        {"email": "bad-email-format", "password": "Password123!", "full_name": "Email lỗi"},
        {"email": "shortpw@lexide.vn", "password": "1234567", "full_name": "Mật khẩu 7 ký tự"},
        {"email": "longpw@lexide.vn", "password": "A" * 129, "full_name": "Mật khẩu 129 ký tự"},
        {"email": "emptyname@lexide.vn", "password": "Password123!", "full_name": "   "},
    ]
    for payload in invalid_payloads:
        res = api_client.request("POST", "/api/v1/auth/register", json_body=payload)
        prob = openapi.assert_problem(res, "/api/v1/auth/register", "post", 400, "VALIDATION_ERROR")
        assert isinstance(prob.get("errors"), list) and len(prob["errors"]) >= 1


@tc_meta(
    tc_id="TC-CV-02",
    group="Nhóm 2: Contract & Schema Violation",
    title="Từ chối trường lạ không khai báo (additionalProperties: false) chống Mass-Assignment trên mọi JSON API",
    target_module="Edge Request Body Validators (.strict())",
    source_location="project/backend/src/validators/auth.validator.ts, workspace.validator.ts, document.validator.ts",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Gửi thêm trường lạ (VD: role='ADMIN', is_owner=true) phải bị chặn 400 VALIDATION_ERROR.",
    remediation="Đảm bảo mọi Zod object schema cho JSON body đều gọi .strict().",
)
def test_tc_cv_02_strict_additional_properties_rejected_across_json_endpoints(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("cv02")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    cases = [
        (
            "POST",
            "/api/v1/auth/register",
            "/api/v1/auth/register",
            {},
            {"email": actor.unique_email("extra"), "password": "Password123!", "full_name": "X", "role": "ADMIN"},
        ),
        (
            "POST",
            "/api/v1/workspaces",
            "/api/v1/workspaces",
            owner["auth_header"],
            {"name": "WS Extra", "owner_user_id": str(uuid.uuid4())},
        ),
        (
            "POST",
            "/api/v1/documents",
            "/api/v1/documents",
            ws_headers,
            {"title": "T", "kind": "DRAFT", "content": "Điều 1. A", "version": 99},
        ),
        (
            "POST",
            f"/api/v1/documents/{doc['id']}/ai-review",
            "/api/v1/documents/{documentId}/ai-review",
            ws_headers,
            {"instruction": "Kiểm tra", "hack_flag": True},
        ),
    ]
    for method, actual_path, spec_path, headers, body in cases:
        res = api_client.request(method, actual_path, headers=headers, json_body=body)
        openapi.assert_problem(res, spec_path, method, 400, "VALIDATION_ERROR")


@tc_meta(
    tc_id="TC-CV-03",
    group="Nhóm 2: Contract & Schema Violation",
    title="Xử lý JSON hỏng cú pháp (400 MALFORMED_JSON) và JSON gốc không phải object (null, [], số)",
    target_module="Global Error Handler & AI Review Raw Body Parser",
    source_location="project/backend/src/middlewares/error-handler.ts:26-33 & src/routes/document.routes.ts:53-65",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="JSON cắt cụt trả 400 MALFORMED_JSON; JSON gốc 'null'/'[]'/'123' trả 400 (tuyệt đối không văng 500).",
    remediation="Kiểm tra onErrorHandler bắt HTTPException malformed JSON và safeParse trên payload không phải object.",
)
def test_tc_cv_03_malformed_json_and_non_object_json_roots(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("cv03")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])
    json_headers = {**owner["auth_header"], "x-workspace-id": ws["id"], "content-type": "application/json"}

    truncated = api_client.request("POST", "/api/v1/documents", headers=json_headers, raw_body='{"title": "Unclosed')
    openapi.assert_problem(truncated, "/api/v1/documents", "post", 400, "MALFORMED_JSON")

    truncated_ai = api_client.request(
        "POST", f"/api/v1/documents/{doc['id']}/ai-review", headers=json_headers, raw_body='{"instruction":'
    )
    openapi.assert_problem(truncated_ai, "/api/v1/documents/{documentId}/ai-review", "post", 400, "MALFORMED_JSON")

    for non_obj in ("null", "[]", "123"):
        res_ai = api_client.request(
            "POST", f"/api/v1/documents/{doc['id']}/ai-review", headers=json_headers, raw_body=non_obj
        )
        openapi.assert_problem(res_ai, "/api/v1/documents/{documentId}/ai-review", "post", 400, "VALIDATION_ERROR")


@tc_meta(
    tc_id="TC-CV-04",
    group="Nhóm 2: Contract & Schema Violation",
    title="Thiếu hoặc sai định dạng UUID cho header X-Workspace-Id trên /api/v1/documents*",
    target_module="Workspace Access Guard Middleware",
    source_location="project/backend/src/middlewares/guards.ts:74-86",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Thiếu X-Workspace-Id trả 400 MISSING_WORKSPACE; sai UUID trả 400 INVALID_WORKSPACE_ID.",
    remediation="Kiểm tra kiểm chứng header x-workspace-id trong requireWorkspaceAccess.",
)
def test_tc_cv_04_missing_or_invalid_workspace_header(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("cv04")

    missing = api_client.request("GET", "/api/v1/documents", headers=owner["auth_header"])
    openapi.assert_problem(missing, "/api/v1/documents", "get", 400, "MISSING_WORKSPACE")

    invalid = api_client.request(
        "GET",
        "/api/v1/documents",
        headers={**owner["auth_header"], "x-workspace-id": "not-a-valid-uuid"},
    )
    openapi.assert_problem(invalid, "/api/v1/documents", "get", 400, "INVALID_WORKSPACE_ID")


@tc_meta(
    tc_id="TC-CV-05",
    group="Nhóm 2: Contract & Schema Violation",
    title="Path parameters {workspaceId} và {documentId} không phải UUID bị chặn 400 ở biên",
    target_module="Path Parameter Validators (Workspaces & Documents)",
    source_location="project/backend/src/routes/workspace.routes.ts:15-20 & src/validators/document.validator.ts:36-38",
    severity="MEDIUM",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="workspaceId sai UUID trả 400 INVALID_WORKSPACE_ID; documentId sai UUID trả 400 VALIDATION_ERROR.",
    remediation="Kiểm tra workspaceIdParamSchema và documentIdParamSchema trên tất cả route có path param.",
)
def test_tc_cv_05_non_uuid_path_parameters_rejected(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("cv05")
    ws = actor.create_workspace(owner["auth_header"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    bad_ws = api_client.request("GET", "/api/v1/workspaces/bad-ws-id", headers=owner["auth_header"])
    openapi.assert_problem(bad_ws, "/api/v1/workspaces/{workspaceId}", "get", 400, "INVALID_WORKSPACE_ID")

    for method, suffix, spec_tpl in (
        ("GET", "", "/api/v1/documents/{documentId}"),
        ("DELETE", "", "/api/v1/documents/{documentId}"),
        ("GET", "/versions", "/api/v1/documents/{documentId}/versions"),
        ("GET", "/outline", "/api/v1/documents/{documentId}/outline"),
        ("POST", "/ai-review", "/api/v1/documents/{documentId}/ai-review"),
    ):
        res = api_client.request(
            method,
            f"/api/v1/documents/invalid-doc-uuid{suffix}",
            headers=ws_headers,
            json_body={} if method == "POST" else None,
        )
        openapi.assert_problem(res, spec_tpl, method, 400, "VALIDATION_ERROR")


@tc_meta(
    tc_id="TC-CV-06",
    group="Nhóm 2: Contract & Schema Violation",
    title="POST & PUT /documents kiểm tra chặt enum kind, độ dài trường và cấm PUT rỗng / chỉ có change_note",
    target_module="Document Payload Validators (createDocumentSchema & updateDocumentSchema)",
    source_location="project/backend/src/validators/document.validator.ts:6-35",
    severity="MEDIUM",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Sai enum kind, title > 300 ký tự, content rỗng, hoặc PUT {} / chỉ có change_note đều trả 400 VALIDATION_ERROR.",
    remediation="Kiểm tra refine() trên updateDocumentSchema và giới hạn trường trong importFieldsSchema.",
)
def test_tc_cv_06_document_create_and_update_field_constraints(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("cv06")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    for bad_post in (
        {"title": "Thiếu content", "kind": "DRAFT"},
        {"title": "Sai kind", "kind": "DECREE", "content": "Điều 1. A"},
        {"title": "T" * 301, "kind": "DRAFT", "content": "Điều 1. A"},
        {"title": "Nội dung rỗng", "kind": "DRAFT", "content": ""},
    ):
        res = api_client.request("POST", "/api/v1/documents", headers=ws_headers, json_body=bad_post)
        openapi.assert_problem(res, "/api/v1/documents", "post", 400, "VALIDATION_ERROR")

    for bad_put in ({}, {"change_note": "Chỉ ghi chú không sửa trường nào"}):
        res = api_client.request("PUT", f"/api/v1/documents/{doc['id']}", headers=ws_headers, json_body=bad_put)
        openapi.assert_problem(res, "/api/v1/documents/{documentId}", "put", 400, "VALIDATION_ERROR")


@tc_meta(
    tc_id="TC-CV-07",
    group="Nhóm 2: Contract & Schema Violation",
    title="POST /documents/import từ chối Content-Type không phải multipart/form-data với 415",
    target_module="Document Import Media-Type Guard",
    source_location="project/backend/src/controllers/document.controller.ts:99-108",
    severity="MEDIUM",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="Gửi application/json vào /api/v1/documents/import trả 415 UNSUPPORTED_MEDIA_TYPE.",
    remediation="Giữ kiểm tra Content-Type multipart/form-data trước khi gọi c.req.formData().",
)
def test_tc_cv_07_import_wrong_content_type_returns_415(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("cv07")
    ws = actor.create_workspace(owner["auth_header"])
    res = api_client.request(
        "POST",
        "/api/v1/documents/import",
        headers={**owner["auth_header"], "x-workspace-id": ws["id"]},
        json_body={"title": "Wrong CT", "kind": "DRAFT"},
    )
    openapi.assert_problem(res, "/api/v1/documents/import", "post", 415, "UNSUPPORTED_MEDIA_TYPE")


@tc_meta(
    tc_id="TC-CV-08",
    group="Nhóm 2: Contract & Schema Violation",
    title="POST /documents/import chặn thiếu file, định dạng .pdf không hỗ trợ và tệp văn bản rỗng",
    target_module="Document Import File & Metadata Validation",
    source_location="project/backend/src/controllers/document.controller.ts:117-158 & src/lib/docx.ts",
    severity="MEDIUM",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Thiếu file -> 400 MISSING_FILE; .pdf -> 400 INVALID_DOCUMENT_FILE; file chỉ chứa khoảng trắng -> 400 EMPTY_DOCUMENT.",
    remediation="Kiểm tra nhánh xử lý lỗi file trong DocumentController.importFile.",
)
def test_tc_cv_08_import_missing_file_unsupported_pdf_and_empty_text(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("cv08")
    ws = actor.create_workspace(owner["auth_header"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    no_file = api_client.request(
        "POST",
        "/api/v1/documents/import",
        headers=ws_headers,
        files={"not_file": ("note.txt", b"abc", "text/plain")},
        data={"title": "Thiếu file", "kind": "DRAFT"},
    )
    openapi.assert_problem(no_file, "/api/v1/documents/import", "post", 400, "MISSING_FILE")

    pdf_res = api_client.request(
        "POST",
        "/api/v1/documents/import",
        headers=ws_headers,
        files={"file": ("scan.pdf", b"%PDF-1.7 fake", "application/pdf")},
        data={"title": "File PDF", "kind": "CORPUS"},
    )
    openapi.assert_problem(pdf_res, "/api/v1/documents/import", "post", 400, "INVALID_DOCUMENT_FILE")

    empty_res = api_client.request(
        "POST",
        "/api/v1/documents/import",
        headers=ws_headers,
        files={"file": ("blank.txt", b"   \n\t  ", "text/plain")},
        data={"title": "File rỗng", "kind": "DRAFT"},
    )
    openapi.assert_problem(empty_res, "/api/v1/documents/import", "post", 400, "EMPTY_DOCUMENT")


@tc_meta(
    tc_id="TC-CV-09",
    group="Nhóm 2: Contract & Schema Violation",
    title="Tham số query phân trang & lọc vượt biên (limit=0, limit=101, cursor rác, version=0) trả 400",
    target_module="Query Pagination & Filter Validators",
    source_location="project/backend/src/validators/common.validator.ts:4-19 & document.validator.ts:40-47",
    severity="MEDIUM",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="limit ngoài 1..100, cursor không giải mã được, kind sai enum, version < 1 trả 400 VALIDATION_ERROR.",
    remediation="Kiểm tra paginationQuerySchema và documentVersionQuerySchema.",
)
def test_tc_cv_09_query_pagination_and_filter_bounds(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("cv09")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    for query in ("limit=0", "limit=101", "limit=notanumber", "cursor=invalid-opaque-cursor", "kind=WRONG"):
        res = api_client.request("GET", f"/api/v1/documents?{query}", headers=ws_headers)
        openapi.assert_problem(res, "/api/v1/documents", "get", 400, "VALIDATION_ERROR")

    bad_ver = api_client.request("GET", f"/api/v1/documents/{doc['id']}/outline?version=0", headers=ws_headers)
    openapi.assert_problem(bad_ver, "/api/v1/documents/{documentId}/outline", "get", 400, "VALIDATION_ERROR")


@tc_meta(
    tc_id="TC-CV-10",
    group="Nhóm 2: Contract & Schema Violation",
    title="[Săn lỗi BUG-09a] Từ chối tham số query không khai báo trong OpenAPI (VD: ?unknown_filter=1)",
    target_module="Query Schema Strictness (common.validator.ts & document.validator.ts)",
    source_location="project/backend/src/validators/common.validator.ts:16-19 & src/validators/document.validator.ts:40-47",
    severity="LOW",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="Khi client truyền tham số query sai tên (VD: ?kindd=DRAFT thay vì ?kind=DRAFT), API nghiêm ngặt nên báo 400 VALIDATION_ERROR thay vì lặng lẽ bỏ qua và trả toàn bộ dữ liệu.",
    remediation="Thêm .strict() vào paginationQuerySchema, listDocumentsQuerySchema và documentVersionQuerySchema.",
)
def test_tc_cv_10_unknown_query_parameters_rejected_strictly(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("cv10")
    ws = actor.create_workspace(owner["auth_header"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    res = api_client.request("GET", "/api/v1/documents?kindd=DRAFT&unexpected_param=1", headers=ws_headers)
    openapi.assert_problem(res, "/api/v1/documents", "get", 400, "VALIDATION_ERROR")


@tc_meta(
    tc_id="TC-CV-11",
    group="Nhóm 2: Contract & Schema Violation",
    title="[Săn lỗi BUG-09b] POST /documents/{id}/ai-review phải từ chối Content-Type: text/plain mang body JSON",
    target_module="AI Review Route Media-Type Enforcement",
    source_location="project/backend/src/routes/document.routes.ts:48-68",
    severity="MEDIUM",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="OpenAPI chỉ khai báo requestBody application/json cho /ai-review; gửi Content-Type: text/plain có nội dung phải bị từ chối 415 hoặc 400 (chống CSRF simple-request).",
    remediation="Kiểm tra header Content-Type phải là application/json khi raw body không rỗng trong document.routes.ts:53.",
)
def test_tc_cv_11_ai_review_rejects_text_plain_content_type_with_body(
    api_client: TracedHttpClient,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("cv11")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])

    res = api_client.request(
        "POST",
        f"/api/v1/documents/{doc['id']}/ai-review",
        headers={
            **owner["auth_header"],
            "x-workspace-id": ws["id"],
            "content-type": "text/plain",
        },
        raw_body='{"instruction": "Bypass application/json check"}',
    )
    assert res.status_code in (400, 415), (
        f"LỖI HỢP ĐỒNG MEDIA-TYPE: POST /ai-review chấp nhận Content-Type: text/plain (trả HTTP {res.status_code})!"
    )


@tc_meta(
    tc_id="TC-CV-12",
    group="Nhóm 2: Contract & Schema Violation",
    title="POST /documents/{id}/ai-review trả 422 INVALID_REFERENCE_DOCUMENT khi tự tham chiếu chính mình",
    target_module="AI Review Domain Rule Validator",
    source_location="project/backend/src/controllers/document.controller.ts:264-273",
    severity="MEDIUM",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="reference_document_id == documentId trả 422 INVALID_REFERENCE_DOCUMENT chuẩn RFC 9457.",
    remediation="Giữ kiểm tra body.reference_document_id === existing.id trước khi gọi LLM.",
)
def test_tc_cv_12_ai_review_self_reference_returns_422(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("cv12")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])

    res = api_client.request(
        "POST",
        f"/api/v1/documents/{doc['id']}/ai-review",
        headers={**owner["auth_header"], "x-workspace-id": ws["id"]},
        json_body={"reference_document_id": doc["id"]},
    )
    openapi.assert_problem(res, "/api/v1/documents/{documentId}/ai-review", "post", 422, "INVALID_REFERENCE_DOCUMENT")


@tc_meta(
    tc_id="TC-CV-13",
    group="Nhóm 2: Contract & Schema Violation",
    title="POST /documents/{id}/ai-review kiểm tra chính xác biên 30.000 ký tự (200 OK) và 30.001 ký tự (422)",
    target_module="AI Review Content Cap Guard",
    source_location="project/backend/src/controllers/document.controller.ts:283-292 & src/lib/ai-client.ts:5",
    severity="MEDIUM",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Tổng độ dài đúng 30.000 ký tự trả 200 OK; 30.001 ký tự (đơn lẻ hoặc cộng dồn văn bản tham chiếu) trả 422 CONTENT_TOO_LARGE.",
    remediation="Kiểm tra biểu thức totalChars > MAX_AI_REVIEW_CONTENT_CHARS (30_000).",
)
def test_tc_cv_13_ai_review_30000_char_boundary_exact(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("cv13")
    ws = actor.create_workspace(owner["auth_header"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    doc_20k = actor.create_document(owner["auth_header"], ws["id"], title="20k", content="A" * 20_000)
    ref_10k = actor.create_document(owner["auth_header"], ws["id"], title="10k", kind="CORPUS", content="B" * 10_000)
    ref_10k_plus1 = actor.create_document(
        owner["auth_header"], ws["id"], title="10k+1", kind="CORPUS", content="C" * 10_001
    )

    ok_boundary = api_client.request(
        "POST",
        f"/api/v1/documents/{doc_20k['id']}/ai-review",
        headers=ws_headers,
        json_body={"reference_document_id": ref_10k["id"]},
    )
    openapi.assert_response(ok_boundary, "/api/v1/documents/{documentId}/ai-review", "post", 200)

    over_boundary = api_client.request(
        "POST",
        f"/api/v1/documents/{doc_20k['id']}/ai-review",
        headers=ws_headers,
        json_body={"reference_document_id": ref_10k_plus1["id"]},
    )
    openapi.assert_problem(over_boundary, "/api/v1/documents/{documentId}/ai-review", "post", 422, "CONTENT_TOO_LARGE")


@tc_meta(
    tc_id="TC-CV-14",
    group="Nhóm 2: Contract & Schema Violation",
    title="Hợp đồng Protocol Headers: X-Correlation-Id (biên 128 vs 129 ký tự), X-API-Version và CORS Preflight",
    target_module="Global App Middlewares (requestId, API Version, CORS)",
    source_location="project/backend/src/app.ts:13-30",
    severity="MEDIUM",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="X-Correlation-Id <=128 ký tự được giữ nguyên, >=129 ký tự bị thay bằng UUID 36 ký tự; OPTIONS preflight trả X-API-Version và Expose-Headers.",
    remediation="Kiểm tra cấu hình requestId({ limitLength: 128 }) và middleware gắn X-API-Version trong src/app.ts.",
)
def test_tc_cv_14_correlation_id_bounds_api_version_and_cors_preflight(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
) -> None:
    id_128 = "c" * 128
    res_128 = api_client.request("GET", "/api/v1/documents", headers={"x-correlation-id": id_128})
    prob_128 = openapi.assert_problem(res_128, "/api/v1/documents", "get", 401, "UNAUTHORIZED")
    assert prob_128["correlation_id"] == id_128

    id_129 = "d" * 129
    res_129 = api_client.request("GET", "/api/v1/documents", headers={"x-correlation-id": id_129})
    prob_129 = openapi.assert_problem(res_129, "/api/v1/documents", "get", 401, "UNAUTHORIZED")
    assert prob_129["correlation_id"] != id_129 and len(prob_129["correlation_id"]) == 36

    cors_res = api_client.request(
        "OPTIONS",
        "/api/v1/documents",
        headers={
            "Origin": "http://127.0.0.1:8788",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Authorization,Content-Type,X-Workspace-Id,Idempotency-Key",
        },
    )
    assert cors_res.status_code == 204
    assert cors_res.headers.get("x-api-version") == openapi.api_version
    expose = (cors_res.headers.get("access-control-expose-headers") or "").lower()
    for expected_exposed in ("x-correlation-id", "x-api-version", "location"):
        assert expected_exposed in expose
