"""Nhóm 7: Boundary Limits, Upload Abuse (Zip Bomb / Fake DOCX), Unicode Pháp lý & Security Headers.

Kiểm thử giới hạn tài nguyên hệ thống trên runtime `workerd` thật và đối chiếu các rủi ro bảo mật R2, R7.
"""

from __future__ import annotations

import io
import unicodedata
import zipfile

import pytest

from helpers.metadata import tc_meta
from helpers.openapi_validator import OpenApiContractValidator
from helpers.runtime_harness import DomainTestActor, TracedHttpClient

pytestmark = pytest.mark.boundary_security


def _build_docx_zip_bomb(uncompressed_mb: int = 11) -> bytes:
    # Sinh XML lặp lại cao: nén chỉ ~15 KB nhưng giải nén vượt ngưỡng 10 MB của MAX_DOCX_XML_BYTES
    repeated = ("<w:p><w:r><w:t>" + ("A" * 1000) + "</w:t></w:r></w:p>") * (uncompressed_mb * 1024)
    xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{repeated}</w:body></w:document>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("word/document.xml", xml.encode("utf-8"))
    return buf.getvalue()


@tc_meta(
    tc_id="TC-BND-01",
    group="Nhóm 7: Boundary, Upload Abuse & Security Headers",
    title="[Săn lỗi BUG-10 / Rủi ro R2] POST /documents phải giới hạn kích thước JSON content (chặn payload > 5 MB ghi thẳng vào D1)",
    target_module="JSON Request Body Limit & Document Content Schema",
    source_location="project/backend/src/validators/document.validator.ts:14-18 & src/app.ts",
    severity="MEDIUM",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Trong khi /documents/import chặn chặt file > 5 MB (413), POST /documents qua JSON cũng phải chặn chuỗi content khổng lồ (5.5 MB) bằng 413 hoặc 400 để chống làm đầy D1 SQLite.",
    remediation="Thêm bodyLimit middleware trong src/app.ts (VD: maxSize: 2 * 1024 * 1024) và z.string().min(1).max(1_000_000) cho trường content trong document.validator.ts.",
)
def test_tc_bnd_01_oversized_json_content_body_blocked_before_d1_write(
    api_client: TracedHttpClient,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("bnd01")
    ws = actor.create_workspace(owner["auth_header"])
    huge_content = "Điều 1. Nội dung quá tải\n" + ("X" * (5 * 1024 * 1024 + 512_000))

    res = api_client.request(
        "POST",
        "/api/v1/documents",
        headers={**owner["auth_header"], "x-workspace-id": ws["id"]},
        json_body={"title": "Payload JSON 5.5 MB", "kind": "DRAFT", "content": huge_content},
        timeout=30.0,
    )
    assert res.status_code in (400, 413), (
        f"LỖ HỔNG GIỚI HẠN TÀI NGUYÊN (RỦI RO R2): POST /documents cho phép ghi thẳng payload JSON 5.5 MB vào D1 "
        f"(trả HTTP {res.status_code} thay vì 400/413)!"
    )


@tc_meta(
    tc_id="TC-BND-02",
    group="Nhóm 7: Boundary, Upload Abuse & Security Headers",
    title="Chặn tệp tải lên > 5 MB và chống tấn công DOCX Zip Bomb (nén 15 KB nhưng XML giải nén > 10 MB) với 413",
    target_module="Multipart Upload Cap & DOCX Decompression Bomb Guard",
    source_location="project/backend/src/lib/docx.ts:69-75 & src/controllers/document.controller.ts:141-147",
    severity="MEDIUM",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="Theo OpenAPI (413 PAYLOAD_TOO_LARGE) và nhánh catch UploadTooLargeError tại document.controller.ts:145, DOCX có word/document.xml giải nén > 10 MB phải trả 413 PAYLOAD_TOO_LARGE thay vì 400 INVALID_DOCUMENT_FILE.",
    remediation="Tại src/lib/docx.ts:70-74, tách kiểm tra file.originalSize > MAX_DOCX_XML_BYTES để ném UploadTooLargeError (kích hoạt nhánh 413 tại document.controller.ts:145 hiện đang là dead code) thay vì ném Error chung.",
)
def test_tc_bnd_02_upload_5mb_cap_and_docx_zip_bomb_protection(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("bnd02")
    ws = actor.create_workspace(owner["auth_header"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    raw_over_5mb = b"A" * (5 * 1024 * 1024 + 1024)
    res_5mb = api_client.request(
        "POST",
        "/api/v1/documents/import",
        headers=ws_headers,
        files={"file": ("too-big.txt", raw_over_5mb, "text/plain")},
        data={"title": "Over 5MB", "kind": "DRAFT"},
    )
    openapi.assert_problem(res_5mb, "/api/v1/documents/import", "post", 413, "PAYLOAD_TOO_LARGE")

    zip_bomb_bytes = _build_docx_zip_bomb(uncompressed_mb=11)
    assert len(zip_bomb_bytes) < 200_000, "Tệp zip bomb nén phải nhỏ hơn nhiều giới hạn 5 MB"
    res_bomb = api_client.request(
        "POST",
        "/api/v1/documents/import",
        headers=ws_headers,
        files={"file": ("bomb.docx", zip_bomb_bytes, "application/octet-stream")},
        data={"title": "DOCX Zip Bomb", "kind": "DRAFT"},
    )
    openapi.assert_problem(res_bomb, "/api/v1/documents/import", "post", 413, "PAYLOAD_TOO_LARGE")


@tc_meta(
    tc_id="TC-BND-03",
    group="Nhóm 7: Boundary, Upload Abuse & Security Headers",
    title="Chặn tệp .docx giả mạo chữ ký ZIP (fake magic bytes) hoặc tệp ZIP thiếu word/document.xml với 400",
    target_module="DOCX Binary Signature & Archive Structure Validator",
    source_location="project/backend/src/lib/docx.ts",
    severity="MEDIUM",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Tệp mang đuôi .docx nhưng không có magic bytes PK\\x03\\x04 hoặc không chứa word/document.xml trả 400 INVALID_DOCUMENT_FILE.",
    remediation="Kiểm tra chữ ký ZIP 4 byte đầu và sự tồn tại của entry word/document.xml.",
)
def test_tc_bnd_03_fake_docx_magic_bytes_and_missing_document_xml_rejected(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("bnd03")
    ws = actor.create_workspace(owner["auth_header"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    fake_res = api_client.request(
        "POST",
        "/api/v1/documents/import",
        headers=ws_headers,
        files={"file": ("disguised.docx", b"Not a zip archive at all", "application/octet-stream")},
        data={"title": "Fake DOCX", "kind": "DRAFT"},
    )
    openapi.assert_problem(fake_res, "/api/v1/documents/import", "post", 400, "INVALID_DOCUMENT_FILE")

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("other/not-word.xml", b"<root/>")
    missing_xml_res = api_client.request(
        "POST",
        "/api/v1/documents/import",
        headers=ws_headers,
        files={"file": ("no-word-xml.docx", buf.getvalue(), "application/octet-stream")},
        data={"title": "ZIP without word/document.xml", "kind": "DRAFT"},
    )
    openapi.assert_problem(missing_xml_res, "/api/v1/documents/import", "post", 400, "INVALID_DOCUMENT_FILE")


@tc_meta(
    tc_id="TC-BND-04",
    group="Nhóm 7: Boundary, Upload Abuse & Security Headers",
    title="Parser mục lục văn bản luật xử lý nhất quán tiếng Việt Unicode dựng sẵn (NFC) và tổ hợp (NFD), điểm đ)",
    target_module="Vietnamese Legal Outline Parser (Unicode Normalization)",
    source_location="project/backend/src/lib/outline.ts",
    severity="MEDIUM",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="Văn bản luật copy từ nguồn cũ dùng bảng mã Unicode tổ hợp (NFD) phải tách được cùng số Chương/Điều/Khoản/Điểm như Unicode dựng sẵn (NFC).",
    remediation="Chuẩn hóa chuỗi đầu vào bằng content.normalize('NFC') ở đầu hàm parseVietnameseOutline trong src/lib/outline.ts.",
)
def test_tc_bnd_04_vietnamese_legal_outline_nfc_vs_nfd_unicode_consistency(
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("bnd04")
    ws = actor.create_workspace(owner["auth_header"])
    raw_legal = (
        "Chương IV. ĐIỀU KHOẢN THI HÀNH\n"
        "Điều 10. Hiệu lực thi hành\n"
        "1. Nghị định này có hiệu lực từ ngày ký.\n"
        "a) Điểm a.\n"
        "đ) Điểm đ đặc thù tiếng Việt."
    )
    nfc_text = unicodedata.normalize("NFC", raw_legal)
    nfd_text = unicodedata.normalize("NFD", raw_legal)

    doc_nfc = actor.create_document(owner["auth_header"], ws["id"], title="Bản NFC", content=nfc_text)
    doc_nfd = actor.create_document(owner["auth_header"], ws["id"], title="Bản NFD", content=nfd_text)

    assert doc_nfc["article_count"] == 1 and doc_nfc["point_count"] == 2
    assert (
        doc_nfd["article_count"] == doc_nfc["article_count"]
        and doc_nfd["clause_count"] == doc_nfc["clause_count"]
        and doc_nfd["point_count"] == doc_nfc["point_count"]
    ), (
        f"LỖI PARSER UNICODE TỔ HỢP (NFD): Bản NFC tách được (Điều={doc_nfc['article_count']}, Điểm={doc_nfc['point_count']}) "
        f"nhưng bản NFD chỉ tách được (Điều={doc_nfd['article_count']}, Điểm={doc_nfd['point_count']})!"
    )


@tc_meta(
    tc_id="TC-BND-05",
    group="Nhóm 7: Boundary, Upload Abuse & Security Headers",
    title="[Săn thiếu sót BUG-11b / Rủi ro R7] Response cấp Token (/auth/login, /auth/refresh) phải có Cache-Control: no-store và X-Content-Type-Options: nosniff",
    target_module="Auth Token Response Security Headers",
    source_location="project/backend/src/views/auth.view.ts & src/app.ts",
    severity="LOW",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="Theo chuẩn RFC 6749 §5.1 và SECURITY-REVIEW R7, response trả access_token/refresh_token bắt buộc có Cache-Control: no-store và X-Content-Type-Options: nosniff.",
    remediation="Thêm secureHeaders() từ 'hono/secure-headers' trong src/app.ts và gắn header 'Cache-Control: no-store' trong renderTokenPair (src/views/auth.view.ts).",
)
def test_tc_bnd_05_token_responses_include_no_store_and_nosniff_security_headers(
    api_client: TracedHttpClient,
    actor: DomainTestActor,
) -> None:
    reg = actor.register_user(email=actor.unique_email("bnd05"))
    login_res = api_client.request(
        "POST",
        "/api/v1/auth/login",
        json_body={"email": reg["email"], "password": reg["password"]},
    )
    assert login_res.status_code == 200
    cc = (login_res.headers.get("cache-control") or "").lower()
    xcto = (login_res.headers.get("x-content-type-options") or "").lower()
    assert "no-store" in cc and xcto == "nosniff", (
        f"THIẾU SECURITY HEADERS TRÊN RESPONSE CHỨA TOKEN (RỦI RO R7): "
        f"Cache-Control='{cc}', X-Content-Type-Options='{xcto}'!"
    )
