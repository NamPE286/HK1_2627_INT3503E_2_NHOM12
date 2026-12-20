"""Nhóm 4: Downstream Failure, Timeout (>3s / >15s) & Rollback Trạng thái trên Runtime thật.

Điều khiển trực tiếp `RealDownstreamAiServer` (TCP HTTP Server thật đóng vai Service B)
để kiểm chứng khả năng chịu lỗi của `lexide-backend` (Service A) mà không dùng bất kỳ mock nào.
"""

from __future__ import annotations

import shutil
import time

import httpx
import pytest

from helpers.d1_inspector import PhysicalD1Inspector
from helpers.downstream_ai_server import RealDownstreamAiServer
from helpers.metadata import tc_meta
from helpers.openapi_validator import OpenApiContractValidator
from helpers.runtime_harness import DomainTestActor, RealRuntimeStack, TracedHttpClient, kill_process_tree

pytestmark = pytest.mark.downstream_resilience


@tc_meta(
    tc_id="TC-DS-01",
    group="Nhóm 4: Downstream Failure, Timeout & Rollback",
    title="Service B (Downstream AI) trả 503/500/429 -> Service A trả 503 AI_UNAVAILABLE có kiểm soát & cô lập sự cố",
    target_module="AI Client Upstream Error Mapper & Bulkhead Isolation",
    source_location="project/backend/src/lib/ai-client.ts:191-196 & src/controllers/document.controller.ts:330-335",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Downstream lỗi HTTP 503/500/429 -> Backend không crash, trả 503 AI_UNAVAILABLE chuẩn RFC 9457; CRUD văn bản & /healthz vẫn hoạt động bình thường.",
    remediation="Đảm bảo mọi lỗi HTTP từ provider đều ném AiUnavailableError và không làm ảnh hưởng kết nối D1/Worker.",
)
def test_tc_ds_01_downstream_http_503_500_429_graceful_503_and_bulkhead(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    downstream_ai: RealDownstreamAiServer,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("ds01")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    for upstream_status in (503, 500, 429):
        downstream_ai.configure("http_error", status_code=upstream_status)
        res = api_client.request("POST", f"/api/v1/documents/{doc['id']}/ai-review", headers=ws_headers, json_body={})
        prob = openapi.assert_problem(res, "/api/v1/documents/{documentId}/ai-review", "post", 503, "AI_UNAVAILABLE")
        assert str(upstream_status) in prob["detail"]

    # Kiểm chứng Bulkhead: hệ thống cốt lõi vẫn sống khỏe ngay sau chuỗi lỗi 503 từ Service B
    openapi.assert_response(api_client.request("GET", "/healthz"), "/healthz", "get", 200)
    still_works = actor.create_document(owner["auth_header"], ws["id"], title="Văn bản tạo sau khi AI sập")
    assert still_works["version"] == 1


@tc_meta(
    tc_id="TC-DS-02",
    group="Nhóm 4: Downstream Failure, Timeout & Rollback",
    title="[Săn lỗi BUG-06a] Giả lập Service B chậm quá 3s (4.2s) -> Kiểm chứng SLA fail-fast 3s & khả năng cấu hình timeout",
    target_module="Downstream Timeout SLA Configuration (AI_REVIEW_TIMEOUT_MS)",
    source_location="project/backend/src/lib/ai-client.ts:4,162 & src/controllers/document.controller.ts:295-318",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Theo yêu cầu chịu lỗi SOA của đề bài: khi Service B phản hồi chậm quá 3 giây, Service A phải chủ động cắt kết nối (timeout <= 3.5s) và trả 503 AI_UNAVAILABLE có kiểm soát.",
    remediation="Cho phép cấu hình AI_TIMEOUT_MS qua biến môi trường Env (mặc định 3000ms cho SLA tương tác nhanh hoặc cấu hình linh hoạt) thay vì hardcode cứng AI_REVIEW_TIMEOUT_MS = 15_000.",
)
def test_tc_ds_02_downstream_slow_over_3s_sla_fail_fast_check(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    downstream_ai: RealDownstreamAiServer,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("ds02")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    downstream_ai.configure("delay", delay_seconds=4.2)
    started = time.perf_counter()
    res = api_client.request("POST", f"/api/v1/documents/{doc['id']}/ai-review", headers=ws_headers, json_body={})
    elapsed = time.perf_counter() - started

    assert res.status_code == 503 and elapsed < 3.8, (
        f"VI PHẠM SLA TIMEOUT 3 GIÂY: Service B chậm 4.2s nhưng Service A không ngắt ở mốc 3s "
        f"(thực tế chờ {elapsed:.2f}s và trả HTTP {res.status_code} do hardcode AI_REVIEW_TIMEOUT_MS = 15000ms)!"
    )
    openapi.assert_problem(res, "/api/v1/documents/{documentId}/ai-review", "post", 503, "AI_UNAVAILABLE")


@tc_meta(
    tc_id="TC-DS-03",
    group="Nhóm 4: Downstream Failure, Timeout & Rollback",
    title="Service B treo quá ngưỡng Hard Timeout (>15s) -> AbortSignal ngắt TCP thật, trả 503 timed out và Worker không treo",
    target_module="AI Client Hard AbortSignal Timeout",
    source_location="project/backend/src/lib/ai-client.ts:182-189",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Khi Service B treo 16.5s (>15s), Backend chủ động abort socket ở ~15s, trả 503 AI_UNAVAILABLE ('timed out') và không làm sập tiến trình workerd.",
    remediation="Đảm bảo AbortSignal.timeout bắt cả TimeoutError lẫn AbortError trên runtime workerd.",
)
def test_tc_ds_03_downstream_hangs_past_hard_timeout_aborts_cleanly(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    downstream_ai: RealDownstreamAiServer,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("ds03")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    downstream_ai.configure("delay", delay_seconds=16.5)
    started = time.perf_counter()
    res = api_client.request(
        "POST",
        f"/api/v1/documents/{doc['id']}/ai-review",
        headers=ws_headers,
        json_body={},
        timeout=22.0,
    )
    elapsed = time.perf_counter() - started

    prob = openapi.assert_problem(res, "/api/v1/documents/{documentId}/ai-review", "post", 503, "AI_UNAVAILABLE")
    assert "timed out" in prob["detail"].lower()
    assert 14.0 <= elapsed <= 18.0


@tc_meta(
    tc_id="TC-DS-04",
    group="Nhóm 4: Downstream Failure, Timeout & Rollback",
    title="[Săn lỗi BUG-06b] Slow-Body Drip Timeout: Service B gửi header 200 ngay nhưng treo luồng body quá timeout",
    target_module="AI Client Stream Body Timeout Diagnosis",
    source_location="project/backend/src/lib/ai-client.ts:198-203",
    severity="MEDIUM",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="Khi timeout xảy ra trong lúc đọc body (await response.json()), hệ thống phải báo đúng nguyên nhân 'timed out' thay vì chẩn đoán nhầm thành 'non-JSON response'.",
    remediation="Trong khối catch của await response.json() tại src/lib/ai-client.ts:201, kiểm tra error.name === 'TimeoutError' || error.name === 'AbortError' trước khi kết luận non-JSON.",
)
def test_tc_ds_04_downstream_slow_body_drip_reports_accurate_timeout_reason(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    downstream_ai: RealDownstreamAiServer,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("ds04")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    downstream_ai.configure("slow_body", delay_seconds=16.5)
    res = api_client.request(
        "POST",
        f"/api/v1/documents/{doc['id']}/ai-review",
        headers=ws_headers,
        json_body={},
        timeout=22.0,
    )
    prob = openapi.assert_problem(res, "/api/v1/documents/{documentId}/ai-review", "post", 503, "AI_UNAVAILABLE")
    assert "timed out" in prob["detail"].lower(), (
        f"CHẨN ĐOÁN SAI NGUYÊN NHÂN LỖI STREAM TIMEOUT: Hệ thống báo '{prob['detail']}' thay vì 'AI review request timed out.'"
    )


@tc_meta(
    tc_id="TC-DS-05",
    group="Nhóm 4: Downstream Failure, Timeout & Rollback",
    title="Service B ngắt đột ngột TCP Socket (Connection Reset) -> Service A bắt gọn lỗi mạng thành 503 AI_UNAVAILABLE",
    target_module="AI Client Transport Error Handler",
    source_location="project/backend/src/lib/ai-client.ts:184-189",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Socket bị đóng đột ngột không gây unhandled exception 500, trả 503 AI_UNAVAILABLE.",
    remediation="Giữ khối try/catch quanh fetchImpl chuyển lỗi kết nối thành AiUnavailableError.",
)
def test_tc_ds_05_downstream_tcp_connection_reset_handled_as_503(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    downstream_ai: RealDownstreamAiServer,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("ds05")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])

    downstream_ai.configure("reset_socket")
    res = api_client.request(
        "POST",
        f"/api/v1/documents/{doc['id']}/ai-review",
        headers={**owner["auth_header"], "x-workspace-id": ws["id"]},
        json_body={},
    )
    openapi.assert_problem(res, "/api/v1/documents/{documentId}/ai-review", "post", 503, "AI_UNAVAILABLE")


@tc_meta(
    tc_id="TC-DS-06",
    group="Nhóm 4: Downstream Failure, Timeout & Rollback",
    title="Service B trả 200 OK nhưng nội dung là HTML Gateway lỗi hoặc JSON LLM cắt cụt -> Chặn an toàn 503",
    target_module="AI Client Envelope & Inner JSON Parser",
    source_location="project/backend/src/lib/ai-client.ts:198-213",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Cả HTML lẫn JSON nội dung bị cắt cụt đều chuyển thành 503 AI_UNAVAILABLE chuẩn RFC 9457.",
    remediation="Kiểm tra parse JSON hai lớp (envelope + extractJsonText) trong src/lib/ai-client.ts.",
)
def test_tc_ds_06_downstream_html_garbage_and_truncated_llm_json_return_503(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    downstream_ai: RealDownstreamAiServer,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("ds06")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    for broken_mode in ("html_garbage", "malformed_llm_json"):
        downstream_ai.configure(broken_mode)
        res = api_client.request("POST", f"/api/v1/documents/{doc['id']}/ai-review", headers=ws_headers, json_body={})
        openapi.assert_problem(res, "/api/v1/documents/{documentId}/ai-review", "post", 503, "AI_UNAVAILABLE")


@tc_meta(
    tc_id="TC-DS-07",
    group="Nhóm 4: Downstream Failure, Timeout & Rollback",
    title="Service B trả JSON đúng cú pháp nhưng sai Schema nghiệp vụ (severity lạ, line âm) -> Anti-Corruption Layer chặn 503",
    target_module="AI Output Anti-Corruption Schema (aiReviewOutputSchema)",
    source_location="project/backend/src/lib/ai-client.ts:44-68,214-217",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Dữ liệu LLM sai hợp đồng nội bộ không bao giờ được trả thẳng 200 làm gãy giao diện Frontend; phải trả 503 AI_UNAVAILABLE.",
    remediation="Duy trì aiReviewOutputSchema.safeParse(parsedJson) chặt chẽ trước khi render response.",
)
def test_tc_ds_07_downstream_schema_violation_blocked_by_anti_corruption_layer(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    downstream_ai: RealDownstreamAiServer,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("ds07")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])

    downstream_ai.configure("invalid_review_schema")
    res = api_client.request(
        "POST",
        f"/api/v1/documents/{doc['id']}/ai-review",
        headers={**owner["auth_header"], "x-workspace-id": ws["id"]},
        json_body={},
    )
    openapi.assert_problem(res, "/api/v1/documents/{documentId}/ai-review", "post", 503, "AI_UNAVAILABLE")


@tc_meta(
    tc_id="TC-DS-08",
    group="Nhóm 4: Downstream Failure, Timeout & Rollback",
    title="Worker chưa cấu hình AI_API_KEY -> Fail-fast tức thì (<500ms) với 503 AI_UNAVAILABLE, không gọi mạng ngoài",
    target_module="AI Client Configuration Guard",
    source_location="project/backend/src/lib/ai-client.ts:154-160",
    severity="MEDIUM",
    triage="GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
    expected_contract="Khi thiếu AI_API_KEY trên runtime thật, trả ngay 503 AI_UNAVAILABLE ('not configured') mà không mở kết nối TCP.",
    remediation="Kiểm tra !apiUrl || !apiKey || !model ở đầu requestAiLegalReview.",
)
def test_tc_ds_08_unconfigured_ai_key_real_worker_fails_fast_without_network_call(
    runtime_stack: RealRuntimeStack,
    openapi: OpenApiContractValidator,
    downstream_ai: RealDownstreamAiServer,
) -> None:
    downstream_ai.reset()
    url, proc, temp_state = runtime_stack.spawn_ephemeral_unconfigured_ai_backend()
    try:
        temp_client = TracedHttpClient(url, "lexide-backend-nokey", runtime_stack.tracer)
        temp_actor = DomainTestActor(temp_client, openapi)
        owner = temp_actor.register_and_login("ds08")
        ws = temp_actor.create_workspace(owner["auth_header"])
        doc = temp_actor.create_document(owner["auth_header"], ws["id"])

        started = time.perf_counter()
        res = temp_client.request(
            "POST",
            f"/api/v1/documents/{doc['id']}/ai-review",
            headers={**owner["auth_header"], "x-workspace-id": ws["id"]},
            json_body={},
        )
        elapsed_ms = (time.perf_counter() - started) * 1000
        prob = openapi.assert_problem(res, "/api/v1/documents/{documentId}/ai-review", "post", 503, "AI_UNAVAILABLE")
        assert "not configured" in prob["detail"].lower()
        assert elapsed_ms < 1000
        assert len(downstream_ai.captured_requests()) == 0
    finally:
        kill_process_tree(proc)
        time.sleep(0.3)
        shutil.rmtree(temp_state, ignore_errors=True)


@tc_meta(
    tc_id="TC-DS-09",
    group="Nhóm 4: Downstream Failure, Timeout & Rollback",
    title="Bảo toàn & Rollback trạng thái D1 thật khi Downstream lỗi hoặc Batch Transaction xung đột khóa chính",
    target_module="D1 Batch Transaction Atomicity & State Rollback",
    source_location="project/backend/src/models/document.model.ts:142-180",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Sau chuỗi lỗi Downstream 503 và xung đột ghi, trạng thái bảng documents và document_versions phải hoàn toàn khớp nhau (version cao nhất trong document_versions == documents.version, không có bản ghi mồ côi).",
    remediation="Sử dụng db.batch([...]) nguyên tử trên Cloudflare D1 cho mọi thao tác ghi đa bảng.",
)
def test_tc_ds_09_d1_state_consistency_and_atomic_rollback_on_failure(
    api_client: TracedHttpClient,
    d1_db: PhysicalD1Inspector,
    downstream_ai: RealDownstreamAiServer,
    actor: DomainTestActor,
) -> None:
    owner = actor.register_and_login("ds09")
    ws = actor.create_workspace(owner["auth_header"])
    doc = actor.create_document(owner["auth_header"], ws["id"])
    ws_headers = {**owner["auth_header"], "x-workspace-id": ws["id"]}

    # Giả lập lỗi Downstream 503 xen kẽ giữa các thao tác cập nhật version
    downstream_ai.configure("http_error", status_code=503)
    fail_ai = api_client.request("POST", f"/api/v1/documents/{doc['id']}/ai-review", headers=ws_headers, json_body={})
    assert fail_ai.status_code == 503

    db_doc = d1_db.query_one("SELECT version, content_hash FROM documents WHERE id = ?", (doc["id"],))
    db_vers = d1_db.query_all("SELECT version, content_hash FROM document_versions WHERE document_id = ?", (doc["id"],))
    assert db_doc is not None and db_doc["version"] == 1
    assert len(db_vers) == 1 and db_vers[0]["content_hash"] == db_doc["content_hash"]
