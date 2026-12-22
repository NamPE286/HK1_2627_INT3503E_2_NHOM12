"""Nhóm 6: Multi-Tenant Isolation, RBAC, IDOR & Quy tắc Nghiệp vụ Biên.

Kiểm chứng cô lập dữ liệu đa Workspace, ma trận phân quyền `OWNER` / `EDITOR` / `VIEWER`,
bảo vệ chống mồ côi Workspace và lỗi tìm kiếm SQL LIKE wildcard.
"""

from __future__ import annotations

import pytest

from helpers.d1_inspector import PhysicalD1Inspector
from helpers.downstream_ai_server import RealDownstreamAiServer
from helpers.metadata import tc_meta
from helpers.openapi_validator import OpenApiContractValidator
from helpers.runtime_harness import DomainTestActor, TracedHttpClient

pytestmark = pytest.mark.rbac_isolation


@tc_meta(
    tc_id="TC-SEC-01",
    group="Nhóm 6: Multi-Tenant Isolation & RBAC",
    title="[Săn lỗi BUG-05] Chặn OWNER duy nhất tự hạ quyền chính mình xuống VIEWER gây mồ côi Workspace vĩnh viễn",
    target_module="Workspace Membership RBAC Invariant",
    source_location="project/backend/src/controllers/workspace.controller.ts:62-89 & src/models/workspace.model.ts:102-110",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Workspace bắt buộc luôn có ít nhất 1 OWNER (đặc biệt là owner_user_id gốc); yêu cầu tự hạ quyền OWNER duy nhất xuống VIEWER/EDITOR phải bị từ chối 400/409/422.",
    remediation="Trong WorkspaceController.addMember, chặn thay đổi role nếu target.id === workspace.owner_user_id (hoặc khi số lượng OWNER còn lại == 1).",
)
def test_tc_sec_01_sole_owner_cannot_self_demote_to_viewer_orphaning_workspace(
    api_client: TracedHttpClient,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("sec01-owner")
    ws = actor.create_workspace(owner["auth_header"], "Workspace Chống Mồ Côi")
    ws_id = ws["id"]

    res = api_client.request(
        "POST",
        f"/api/v1/workspaces/{ws_id}/members",
        headers=owner["auth_header"],
        json_body={"email": owner["email"], "role": "VIEWER"},
    )
    owner_count = d1_db.scalar(
        "SELECT COUNT(*) FROM workspace_members WHERE workspace_id = ? AND member_role = 'OWNER'",
        (ws_id,),
    )
    assert res.status_code in (400, 409, 422) and int(owner_count) >= 1, (
        f"LỖI NGHIỆP VỤ NGHIÊM TRỌNG (ORPHANED WORKSPACE): OWNER duy nhất tự hạ quyền xuống VIEWER thành công "
        f"(HTTP {res.status_code}), số OWNER còn lại trong D1 = {owner_count} -> Không ai còn quyền quản trị/xóa Workspace!"
    )


@tc_meta(
    tc_id="TC-SEC-02",
    group="Nhóm 6: Multi-Tenant Isolation & RBAC",
    title="Người dùng không thuộc Workspace bị chặn 403 FORBIDDEN trên toàn bộ thao tác đọc/ghi/AI",
    target_module="Tenant Boundary Guard (requireWorkspaceAccess)",
    source_location="project/backend/src/middlewares/guards.ts:89-99",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Mọi request mang X-Workspace-Id mà người gọi không phải thành viên đều trả 403 FORBIDDEN.",
    remediation="Kiểm tra findMembership(DB, workspaceId, claims.sub) trong requireWorkspaceAccess.",
)
def test_tc_sec_02_non_member_blocked_403_across_all_workspace_operations(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    alice = actor.register_and_login("sec02-alice")
    bob = actor.register_and_login("sec02-bob")
    ws_alice = actor.create_workspace(alice["auth_header"])
    doc_alice = actor.create_document(alice["auth_header"], ws_alice["id"])
    bob_spoof_headers = {**bob["auth_header"], "x-workspace-id": ws_alice["id"]}

    openapi.assert_problem(
        api_client.request("GET", f"/api/v1/workspaces/{ws_alice['id']}", headers=bob["auth_header"]),
        "/api/v1/workspaces/{workspaceId}",
        "get",
        403,
        "FORBIDDEN",
    )
    openapi.assert_problem(
        api_client.request("GET", "/api/v1/documents", headers=bob_spoof_headers),
        "/api/v1/documents",
        "get",
        403,
        "FORBIDDEN",
    )
    openapi.assert_problem(
        api_client.request("GET", f"/api/v1/documents/{doc_alice['id']}", headers=bob_spoof_headers),
        "/api/v1/documents/{documentId}",
        "get",
        403,
        "FORBIDDEN",
    )
    openapi.assert_problem(
        api_client.request(
            "PUT",
            f"/api/v1/documents/{doc_alice['id']}",
            headers=bob_spoof_headers,
            json_body={"title": "Hacked"},
        ),
        "/api/v1/documents/{documentId}",
        "put",
        403,
        "FORBIDDEN",
    )
    openapi.assert_problem(
        api_client.request("DELETE", f"/api/v1/documents/{doc_alice['id']}", headers=bob_spoof_headers),
        "/api/v1/documents/{documentId}",
        "delete",
        403,
        "FORBIDDEN",
    )


@tc_meta(
    tc_id="TC-SEC-03",
    group="Nhóm 6: Multi-Tenant Isolation & RBAC",
    title="Chống IDOR chéo Tenant: Dùng X-Workspace-Id của mình truy cập documentId của Tenant khác trả 404 & giữ nguyên D1",
    target_module="Object-Level Tenant Isolation (findDocumentById)",
    source_location="project/backend/src/models/document.model.ts:117-126",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Trả 404 DOCUMENT_NOT_FOUND (không lộ sự tồn tại bằng 403); văn bản của Tenant A trong D1 không suy suyển.",
    remediation="Đảm bảo mọi câu SQL trên bảng documents luôn có điều kiện WHERE id = ? AND workspace_id = ?.",
)
def test_tc_sec_03_cross_workspace_idor_returns_404_and_protects_d1(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    alice = actor.register_and_login("sec03-alice")
    bob = actor.register_and_login("sec03-bob")
    ws_alice = actor.create_workspace(alice["auth_header"])
    ws_bob = actor.create_workspace(bob["auth_header"])
    doc_alice = actor.create_document(alice["auth_header"], ws_alice["id"], title="Tài liệu Mật của Alice")
    bob_own_ws_headers = {**bob["auth_header"], "x-workspace-id": ws_bob["id"]}

    for method, suffix, spec_tpl, body in (
        ("GET", "", "/api/v1/documents/{documentId}", None),
        ("PUT", "", "/api/v1/documents/{documentId}", {"title": "IDOR Overwrite"}),
        ("DELETE", "", "/api/v1/documents/{documentId}", None),
        ("GET", "/versions", "/api/v1/documents/{documentId}/versions", None),
        ("GET", "/outline", "/api/v1/documents/{documentId}/outline", None),
    ):
        res = api_client.request(
            method,
            f"/api/v1/documents/{doc_alice['id']}{suffix}",
            headers=bob_own_ws_headers,
            json_body=body,
        )
        openapi.assert_problem(res, spec_tpl, method, 404, "DOCUMENT_NOT_FOUND")

    db_alice = d1_db.query_one("SELECT title, deleted_at, version FROM documents WHERE id = ?", (doc_alice["id"],))
    assert db_alice == {"title": "Tài liệu Mật của Alice", "deleted_at": None, "version": 1}


@tc_meta(
    tc_id="TC-SEC-04",
    group="Nhóm 6: Multi-Tenant Isolation & RBAC",
    title="Chống rò rỉ dữ liệu chéo Tenant qua reference_document_id trong POST /documents/{id}/ai-review",
    target_module="AI Review Reference Document Scope Guard",
    source_location="project/backend/src/controllers/document.controller.ts:274-281",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Truyền reference_document_id thuộc Workspace khác phải trả 404 DOCUMENT_NOT_FOUND và không gửi bất kỳ TCP request nào sang Downstream AI.",
    remediation="Tải reference_document_id qua loadDocumentOr404 với cùng workspaceId hiện hành.",
)
def test_tc_sec_04_ai_review_cross_tenant_reference_document_blocked_before_downstream(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    downstream_ai: RealDownstreamAiServer,
    actor: DomainTestActor,
) -> None:
    alice = actor.register_and_login("sec04-alice")
    bob = actor.register_and_login("sec04-bob")
    ws_alice = actor.create_workspace(alice["auth_header"])
    ws_bob = actor.create_workspace(bob["auth_header"])
    secret_doc_alice = actor.create_document(alice["auth_header"], ws_alice["id"], content="Điều 1. Bí mật quốc gia.")
    draft_bob = actor.create_document(bob["auth_header"], ws_bob["id"], content="Điều 1. Dự thảo của Bob.")

    res = api_client.request(
        "POST",
        f"/api/v1/documents/{draft_bob['id']}/ai-review",
        headers={**bob["auth_header"], "x-workspace-id": ws_bob["id"]},
        json_body={"reference_document_id": secret_doc_alice["id"]},
    )
    openapi.assert_problem(res, "/api/v1/documents/{documentId}/ai-review", "post", 404, "DOCUMENT_NOT_FOUND")
    assert len(downstream_ai.captured_requests()) == 0


@tc_meta(
    tc_id="TC-SEC-05",
    group="Nhóm 6: Multi-Tenant Isolation & RBAC",
    title="Ma trận phân quyền VIEWER: Được phép đọc (200), bị chặn 403 trên mọi thao tác ghi văn bản, AI Review & quản trị Workspace",
    target_module="RBAC Write & Owner Guards (requireWorkspaceWrite / requireWorkspaceOwner)",
    source_location="project/backend/src/middlewares/guards.ts:106-124",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="VIEWER chỉ được GET dữ liệu; mọi thao tác POST/PUT/DELETE/import/ai-review và quản lý Workspace trả 403 FORBIDDEN.",
    remediation="Áp dụng requireWorkspaceWrite trên toàn bộ route biến đổi dữ liệu và ai-review.",
)
def test_tc_sec_05_viewer_role_read_only_matrix(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("sec05-owner")
    viewer = actor.register_and_login("sec05-viewer")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])

    api_client.request(
        "POST",
        f"/api/v1/workspaces/{ws['id']}/members",
        headers=owner["auth_header"],
        json_body={"email": viewer["email"], "role": "VIEWER"},
    )
    v_headers = {**viewer["auth_header"], "x-workspace-id": ws["id"]}

    # VIEWER đọc thành công
    openapi.assert_response(api_client.request("GET", "/api/v1/documents", headers=v_headers), "/api/v1/documents", "get", 200)
    openapi.assert_response(
        api_client.request("GET", f"/api/v1/documents/{doc['id']}", headers=v_headers),
        "/api/v1/documents/{documentId}",
        "get",
        200,
    )

    # VIEWER bị chặn 403 trên mọi thao tác ghi & AI
    openapi.assert_problem(
        api_client.request(
            "POST",
            "/api/v1/documents",
            headers=v_headers,
            json_body={"title": "X", "kind": "DRAFT", "content": "Điều 1. X"},
        ),
        "/api/v1/documents",
        "post",
        403,
        "FORBIDDEN",
    )
    openapi.assert_problem(
        api_client.request("PUT", f"/api/v1/documents/{doc['id']}", headers=v_headers, json_body={"title": "Sửa"}),
        "/api/v1/documents/{documentId}",
        "put",
        403,
        "FORBIDDEN",
    )
    openapi.assert_problem(
        api_client.request("DELETE", f"/api/v1/documents/{doc['id']}", headers=v_headers),
        "/api/v1/documents/{documentId}",
        "delete",
        403,
        "FORBIDDEN",
    )
    openapi.assert_problem(
        api_client.request("POST", f"/api/v1/documents/{doc['id']}/ai-review", headers=v_headers, json_body={}),
        "/api/v1/documents/{documentId}/ai-review",
        "post",
        403,
        "FORBIDDEN",
    )
    openapi.assert_problem(
        api_client.request("DELETE", f"/api/v1/workspaces/{ws['id']}", headers=viewer["auth_header"]),
        "/api/v1/workspaces/{workspaceId}",
        "delete",
        403,
        "FORBIDDEN",
    )


@tc_meta(
    tc_id="TC-SEC-06",
    group="Nhóm 6: Multi-Tenant Isolation & RBAC",
    title="Ma trận phân quyền EDITOR: Được ghi văn bản & chạy AI Review, nhưng bị chặn 403 khi xóa Workspace hoặc thêm thành viên",
    target_module="Workspace Owner Guard (requireWorkspaceOwner)",
    source_location="project/backend/src/middlewares/guards.ts:114-124 & src/routes/workspace.routes.ts:34-46",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="EDITOR tạo/sửa văn bản và gọi AI Review thành công (201/200), nhưng gọi DELETE /workspaces/{id} hoặc POST /members trả 403 FORBIDDEN.",
    remediation="Giữ requireWorkspaceOwner riêng biệt cho thao tác vòng đời Workspace và quản lý thành viên.",
)
def test_tc_sec_06_editor_role_document_write_allowed_workspace_admin_forbidden(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("sec06-owner")
    editor = actor.register_and_login("sec06-editor")
    outsider = actor.register_and_login("sec06-outsider")
    ws = actor.create_workspace(owner["auth_header"])

    api_client.request(
        "POST",
        f"/api/v1/workspaces/{ws['id']}/members",
        headers=owner["auth_header"],
        json_body={"email": editor["email"], "role": "EDITOR"},
    )
    ed_doc = actor.create_document(editor["auth_header"], ws["id"], title="Văn bản của Editor")
    ai_res = api_client.request(
        "POST",
        f"/api/v1/documents/{ed_doc['id']}/ai-review",
        headers={**editor["auth_header"], "x-workspace-id": ws["id"]},
        json_body={},
    )
    openapi.assert_response(ai_res, "/api/v1/documents/{documentId}/ai-review", "post", 200)

    openapi.assert_problem(
        api_client.request(
            "POST",
            f"/api/v1/workspaces/{ws['id']}/members",
            headers=editor["auth_header"],
            json_body={"email": outsider["email"], "role": "VIEWER"},
        ),
        "/api/v1/workspaces/{workspaceId}/members",
        "post",
        403,
        "FORBIDDEN",
    )
    openapi.assert_problem(
        api_client.request("DELETE", f"/api/v1/workspaces/{ws['id']}", headers=editor["auth_header"]),
        "/api/v1/workspaces/{workspaceId}",
        "delete",
        403,
        "FORBIDDEN",
    )


@tc_meta(
    tc_id="TC-SEC-07",
    group="Nhóm 6: Multi-Tenant Isolation & RBAC",
    title="[Săn lỗi BUG-08] Tìm kiếm văn bản GET /documents?q=% hoặc ?q=_ không được khớp nhầm do lỗi SQL LIKE Wildcard Injection",
    target_module="Document Search SQL Query Builder (listDocuments)",
    source_location="project/backend/src/models/document.model.ts:91-95",
    severity="MEDIUM",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="Khi người dùng tìm kiếm ký tự '%' hoặc '_' (VD: tìm '10%' thuế suất), hệ thống chỉ khớp các văn bản thực sự chứa ký tự '%' hoặc '_', không được khớp toàn bộ kho văn bản.",
    remediation="Escape các ký tự '\\', '%', '_' trong opts.q (VD: q.replace(/[\\\\%_]/g, '\\\\$&')) và thêm mệnh đề ESCAPE '\\\\' sau toán tử LIKE.",
)
def test_tc_sec_07_search_query_escapes_sql_like_wildcards(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("sec07")
    ws = actor.create_workspace(owner["auth_header"])
    actor.create_document(
        owner["auth_header"],
        ws["id"],
        title="Luật Giao thông Đường bộ",
        doc_number="35/2024/QH15",
    )
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    res_pct = api_client.request("GET", "/api/v1/documents?q=%25", headers=ws_headers)
    dto_pct = openapi.assert_response(res_pct, "/api/v1/documents", "get", 200)
    assert len(dto_pct["items"]) == 0, (
        f"LỖI SQL LIKE WILDCARD INJECTION: Tìm kiếm '?q=%' khớp nhầm {len(dto_pct['items'])} văn bản không hề chứa dấu '%'!"
    )


@tc_meta(
    tc_id="TC-SEC-08",
    group="Nhóm 6: Multi-Tenant Isolation & RBAC",
    title="Xóa mềm Workspace khóa ngay lập tức quyền truy cập văn bản bên trong của cả OWNER lẫn EDITOR",
    target_module="Workspace Active Status Enforcement (findMembership)",
    source_location="project/backend/src/models/workspace.model.ts:17-36",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Sau khi DELETE /workspaces/{id} (status='DELETED'), mọi truy cập /documents với X-Workspace-Id đó đều trả 403 FORBIDDEN.",
    remediation="Giữ điều kiện JOIN workspaces w ... WHERE w.status = 'ACTIVE' trong findMembership.",
)
def test_tc_sec_08_soft_deleted_workspace_revokes_all_document_access(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("sec08-owner")
    editor = actor.register_and_login("sec08-editor")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])
    api_client.request(
        "POST",
        f"/api/v1/workspaces/{ws['id']}/members",
        headers=owner["auth_header"],
        json_body={"email": editor["email"], "role": "EDITOR"},
    )

    del_ws = api_client.request("DELETE", f"/api/v1/workspaces/{ws['id']}", headers=owner["auth_header"])
    openapi.assert_response(del_ws, "/api/v1/workspaces/{workspaceId}", "delete", 204)

    for caller in (owner, editor):
        res = api_client.request(
            "GET",
            f"/api/v1/documents/{doc['id']}",
            headers={**caller["auth_header"], "x-workspace-id": ws["id"]},
        )
        openapi.assert_problem(res, "/api/v1/documents/{documentId}", "get", 403, "FORBIDDEN")
