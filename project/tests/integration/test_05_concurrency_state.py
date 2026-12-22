"""Nhóm 5: Concurrency, Race Conditions, State Machine & Keyset Pagination trên Runtime thật.

Bắn các luồng HTTP đồng thời thực tế vào tiến trình `wrangler dev` (`workerd` + D1 SQLite)
để phát hiện lỗi đua dữ liệu (Race Condition), Optimistic Locking và toàn vẹn phiên bản.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import hashlib

import pytest

from helpers.d1_inspector import PhysicalD1Inspector
from helpers.metadata import tc_meta
from helpers.openapi_validator import OpenApiContractValidator
from helpers.runtime_harness import DomainTestActor, TracedHttpClient

pytestmark = pytest.mark.concurrency_state


@tc_meta(
    tc_id="TC-CONC-01",
    group="Nhóm 5: Concurrency, Race Conditions & State Machine",
    title="6 request PUT /documents/{id} đua song song: không lỗi 500, trả 200/409 EDIT_CONFLICT, version D1 liên tục",
    target_module="Document Optimistic Concurrency Control (updateDocumentWithVersion)",
    source_location="project/backend/src/models/document.model.ts:142-180 & src/controllers/document.controller.ts:211-224",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Các PUT đồng thời chỉ trả 200 hoặc 409 EDIT_CONFLICT (0 lỗi 500); số dòng trong document_versions khớp tuyệt đối documents.version.",
    remediation="Duy trì ràng buộc WHERE version = N kết hợp khóa chính (document_id, version) trong db.batch().",
)
def test_tc_conc_01_concurrent_put_updates_optimistic_locking_no_500(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("conc01")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    def fire_put(idx: int):
        return api_client.request(
            "PUT",
            f"/api/v1/documents/{doc['id']}",
            headers=ws_headers,
            json_body={
                "content": f"Điều 1. Nội dung cập nhật đồng thời từ luồng #{idx}",
                "change_note": f"Concurrent writer {idx}",
            },
        )

    with ThreadPoolExecutor(max_workers=6) as pool:
        responses = list(pool.map(fire_put, range(6)))

    statuses = [r.status_code for r in responses]
    assert 500 not in statuses, f"Phát hiện lỗi 500 khi ghi đồng thời PUT /documents: {statuses}"
    assert all(s in (200, 409) for s in statuses), f"Mã HTTP ngoài dự kiến khi đua PUT: {statuses}"
    assert 200 in statuses, "Phải có ít nhất 1 luồng PUT thành công!"

    for r in responses:
        if r.status_code == 409:
            openapi.assert_problem(r, "/api/v1/documents/{documentId}", "put", 409, "EDIT_CONFLICT")

    current_ver = d1_db.scalar("SELECT version FROM documents WHERE id = ?", (doc["id"],))
    vers_in_d1 = [
        row["version"]
        for row in d1_db.query_all(
            "SELECT version FROM document_versions WHERE document_id = ? ORDER BY version",
            (doc["id"],),
        )
    ]
    assert vers_in_d1 == list(range(1, int(current_ver) + 1))


@tc_meta(
    tc_id="TC-CONC-02",
    group="Nhóm 5: Concurrency, Race Conditions & State Machine",
    title="[Săn lỗi BUG-07a] Gửi PUT /documents/{id} không thay đổi nội dung & metadata không được đẻ thêm version rác",
    target_module="Document Update No-Op Detection",
    source_location="project/backend/src/controllers/document.controller.ts:188-212",
    severity="MEDIUM",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="Khi người dùng bấm Ctrl+S nhiều lần với nội dung và metadata giữ nguyên 100%, hệ thống không nên tăng version tạo bản chụp trùng lặp vô nghĩa trong document_versions.",
    remediation="Kiểm tra nếu !contentChanged && metadataUnchanged thì trả thẳng renderDocument(c, existing, 200) mà không tăng version.",
)
def test_tc_conc_02_noop_put_identical_payload_does_not_inflate_versions(
    api_client: TracedHttpClient,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("conc02")
    ws = actor.create_workspace(owner["auth_header"])
    initial_content = "Điều 1. Nội dung giữ nguyên không đổi\n1. Khoản 1."
    doc = actor.create_document(
        owner["auth_header"],
        ws["id"],
        title="Tiêu đề giữ nguyên",
        content=initial_content,
    )
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    put_res = api_client.request(
        "PUT",
        f"/api/v1/documents/{doc['id']}",
        headers=ws_headers,
        json_body={"title": "Tiêu đề giữ nguyên", "content": initial_content},
    )
    assert put_res.status_code == 200

    ver_count = d1_db.scalar("SELECT COUNT(*) FROM document_versions WHERE document_id = ?", (doc["id"],))
    assert ver_count == 1 and put_res.json()["version"] == 1, (
        f"LẠM PHÁT PHIÊN BẢN RÁC (NO-OP PUT): Dữ liệu không đổi nhưng version tăng lên {put_res.json()['version']} "
        f"và tạo {ver_count} bản ghi trùng hệt content_hash trong document_versions!"
    )


@tc_meta(
    tc_id="TC-CONC-03",
    group="Nhóm 5: Concurrency, Race Conditions & State Machine",
    title="[Săn lỗi BUG-07b] Đua song song DELETE và PUT trên cùng văn bản: không được tạo version mới cho văn bản đã xóa mềm",
    target_module="Document Soft-Delete vs Update Isolation",
    source_location="project/backend/src/models/document.model.ts:159-192",
    severity="MEDIUM",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Câu lệnh UPDATE documents phải kèm điều kiện AND deleted_at IS NULL và kiểm tra số dòng bị ảnh hưởng; văn bản đã xóa mềm không được tăng version.",
    remediation="Thêm 'AND deleted_at IS NULL' vào UPDATE documents tại document.model.ts:163 và tăng version khi softDeleteDocument để bẻ khóa optimistic lock.",
)
def test_tc_conc_03_concurrent_delete_and_put_never_mutates_soft_deleted_document(
    api_client: TracedHttpClient,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("conc03")
    ws = actor.create_workspace(owner["auth_header"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    # Lặp nhiều vòng đua ngắn để bắt cửa sổ tranh chấp giữa DELETE và PUT
    corrupted_cases: list[str] = []
    for round_idx in range(8):
        doc = actor.create_document(owner["auth_header"], ws["id"], title=f"Race Del-Put #{round_idx}")
        doc_id = doc["id"]

        def run_del():
            return api_client.request("DELETE", f"/api/v1/documents/{doc_id}", headers=ws_headers)

        def run_put():
            return api_client.request(
                "PUT",
                f"/api/v1/documents/{doc_id}",
                headers=ws_headers,
                json_body={"content": f"Điều 1. Ghi đè sau khi xóa vòng {round_idx}"},
            )

        with ThreadPoolExecutor(max_workers=2) as pool:
            f_del = pool.submit(run_del)
            f_put = pool.submit(run_put)
            r_del = f_del.result()
            r_put = f_put.result()

        row = d1_db.query_one("SELECT version, deleted_at, updated_at FROM documents WHERE id = ?", (doc_id,))
        assert row is not None
        # Nếu DELETE về trước (deleted_at < updated_at của PUT) mà PUT vẫn trả 200 sửa đè row đã xóa:
        if r_del.status_code == 200 and r_put.status_code == 200 and row["deleted_at"] is not None:
            if row["updated_at"] > row["deleted_at"]:
                corrupted_cases.append(
                    f"doc={doc_id}: deleted_at={row['deleted_at']} nhưng vẫn bị PUT sửa lúc {row['updated_at']} lên v{row['version']}"
                )

    assert not corrupted_cases, (
        f"PHÁT HIỆN GHI ĐÈ VĂN BẢN ĐÃ XÓA MỀM (thiếu AND deleted_at IS NULL trong UPDATE): {corrupted_cases}"
    )


@tc_meta(
    tc_id="TC-CONC-04",
    group="Nhóm 5: Concurrency, Race Conditions & State Machine",
    title="6 request POST /auth/register đua song song cùng 1 email (không Idempotency-Key): chỉ 1x201 và 5x409 (cấm lọt 500)",
    target_module="Auth Concurrent Registration Uniqueness Handling",
    source_location="project/backend/src/controllers/auth.controller.ts:58-88 & src/models/user.model.ts:34-50",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Khi nhiều request đăng ký trùng email đến đồng thời, đúng 1 request trả 201 và các request còn lại phải trả 409 EMAIL_EXISTS, tuyệt đối không để lọt 500 INTERNAL_ERROR do lỗi UNIQUE constraint SQLite.",
    remediation="Bắt ngoại lệ UNIQUE constraint failed: users.email trong createUser / AuthController.register và ánh xạ thành 409 email-exists.",
)
def test_tc_conc_04_concurrent_register_same_email_returns_409_never_500(
    api_client: TracedHttpClient,
    actor: DomainTestActor,
) -> None:
    shared_email = actor.unique_email("race-reg")

    def fire_reg(idx: int):
        return api_client.request(
            "POST",
            "/api/v1/auth/register",
            json_body={"email": shared_email, "password": "Password123!", "full_name": f"Racer {idx}"},
        )

    with ThreadPoolExecutor(max_workers=6) as pool:
        responses = list(pool.map(fire_reg, range(6)))

    statuses = [r.status_code for r in responses]
    assert 500 not in statuses and statuses.count(201) == 1 and statuses.count(409) == 5, (
        f"LỖI ĐUA ĐĂNG KÝ TRÙNG EMAIL: Nhận các mã HTTP {statuses} (kỳ vọng đúng 1x201 và 5x409, không có 500)!"
    )


@tc_meta(
    tc_id="TC-CONC-05",
    group="Nhóm 5: Concurrency, Race Conditions & State Machine",
    title="6 request POST /auth/refresh đua song song cùng 1 single-use refresh_token: chống nhân bản phiên đăng nhập",
    target_module="Refresh Token Single-Use Atomic Rotation",
    source_location="project/backend/src/controllers/auth.controller.ts:109-138 & src/models/refresh-token.model.ts:36-38",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Một refresh_token chỉ được phép xoay vòng thành công TỐI ĐA 1 lần; các request đua song song còn lại phải bị từ chối 401 và không được đẻ ra nhiều refresh_token active trong D1.",
    remediation="Kiểm tra kết quả meta.changes === 1 của câu lệnh UPDATE refresh_tokens SET revoked = 1 WHERE token_hash = ? AND revoked = 0 trước khi gọi issueTokenPair.",
)
def test_tc_conc_05_concurrent_refresh_same_token_prevents_double_minting(
    api_client: TracedHttpClient,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    ctx = actor.register_and_login("conc05")
    single_use_rt = ctx["refresh_token"]
    rt_hash = hashlib.sha256(single_use_rt.encode("utf-8")).hexdigest()
    orig_row = d1_db.query_one("SELECT family_id FROM refresh_tokens WHERE token_hash = ?", (rt_hash,))
    assert orig_row is not None
    family_id = orig_row["family_id"]

    def fire_refresh(_: int):
        return api_client.request("POST", "/api/v1/auth/refresh", json_body={"refresh_token": single_use_rt})

    with ThreadPoolExecutor(max_workers=6) as pool:
        responses = list(pool.map(fire_refresh, range(6)))

    statuses = [r.status_code for r in responses]
    success_count = statuses.count(200)
    active_in_family = d1_db.scalar(
        "SELECT COUNT(*) FROM refresh_tokens WHERE family_id = ? AND revoked = 0",
        (family_id,),
    )
    assert success_count <= 1 and int(active_in_family) <= 1, (
        f"LỖ HỔNG RACE CONDITION REFRESH TOKEN: 1 single-use refresh_token đã xoay vòng thành công {success_count} lần "
        f"(statuses={statuses}), để lại {active_in_family} token đang active trong D1!"
    )


@tc_meta(
    tc_id="TC-CONC-06",
    group="Nhóm 5: Concurrency, Race Conditions & State Machine",
    title="Phân trang Keyset Cursor (GET /documents?limit=2) duyệt đầy đủ không trùng, không sót bản ghi",
    target_module="Keyset Cursor Pagination (cursor.ts & listDocuments)",
    source_location="project/backend/src/lib/cursor.ts & src/models/document.model.ts:81-115",
    severity="MEDIUM",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Duyệt tuần tự qua next_cursor thu được chính xác tập ID đã tạo (không lặp, không mất dòng khi updated_at gần nhau).",
    remediation="Đảm bảo mệnh đề keyset (updated_at < ? OR (updated_at = ? AND id < ?)) khớp với ORDER BY updated_at DESC, id DESC.",
)
def test_tc_conc_06_keyset_cursor_pagination_completeness_and_uniqueness(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("conc06")
    ws = actor.create_workspace(owner["auth_header"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    expected_ids: set[str] = set()
    for i in range(7):
        d = actor.create_document(owner["auth_header"], ws["id"], title=f"Doc trang #{i}")
        expected_ids.add(d["id"])

    seen_ids: list[str] = []
    cursor: str | None = None
    for _ in range(10):
        path = "/api/v1/documents?limit=2" + (f"&cursor={cursor}" if cursor else "")
        res = api_client.request("GET", path, headers=ws_headers)
        page = openapi.assert_response(res, "/api/v1/documents", "get", 200)
        for item in page["items"]:
            seen_ids.append(item["id"])
        if not page["pagination"]["has_more"]:
            assert page["pagination"]["next_cursor"] is None
            break
        cursor = page["pagination"]["next_cursor"]
        assert cursor is not None

    assert len(seen_ids) == len(set(seen_ids)), f"Phân trang cursor trả trùng bản ghi: {seen_ids}"
    assert set(seen_ids) == expected_ids
