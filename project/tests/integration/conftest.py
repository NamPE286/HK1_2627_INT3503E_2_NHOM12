"""Pytest Configuration, Real-Runtime Fixtures & Diagnostic Report Hooks.

Đảm bảo:
1. Toàn bộ phiên test chạy trên 2 Cloudflare Workers thật (`wrangler dev`) + D1 SQLite thật + TCP Downstream AI Server thật.
2. Mỗi bài test có `cf-connecting-ip` riêng biệt, reset sạch Downstream AI Server và gắn `tc_id` vào luồng ghi log JSONL.
3. Khi bài test báo `FAIL`, tự động nối khung `[CHẨN ĐOÁN LỖI TỰ ĐỘNG]` (Module, File nguồn, Mức độ nghiêm trọng, Sửa gấp hay Gia hạn, Hướng khắc phục) vào báo cáo lỗi và xuất `evidence/test-results-summary.json`.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any, Generator

import pytest

from helpers.d1_inspector import PhysicalD1Inspector
from helpers.downstream_ai_server import RealDownstreamAiServer
from helpers.metadata import TestCaseMeta
from helpers.openapi_validator import OpenApiContractValidator
from helpers.runtime_harness import DomainTestActor, RealRuntimeStack, TracedHttpClient

INTEGRATION_DIR = Path(__file__).resolve().parent
PROJECT_DIR = INTEGRATION_DIR.parent.parent
EVIDENCE_DIR = INTEGRATION_DIR / "evidence"

_COLLECTED_RESULTS: list[dict[str, Any]] = []
_SESSION_START_TS: float = 0.0


def pytest_sessionstart(session: pytest.Session) -> None:
    global _SESSION_START_TS
    _SESSION_START_TS = time.time()
    _COLLECTED_RESULTS.clear()
    EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)


@pytest.fixture(scope="session")
def runtime_stack() -> Generator[RealRuntimeStack, None, None]:
    stack = RealRuntimeStack(project_dir=PROJECT_DIR, evidence_dir=EVIDENCE_DIR)
    stack.start()
    try:
        yield stack
    finally:
        stack.stop()


@pytest.fixture()
def api_client(request: pytest.FixtureRequest, runtime_stack: RealRuntimeStack) -> TracedHttpClient:
    meta: TestCaseMeta | None = getattr(request.node.obj, "_tc_meta", None)
    tc_label = meta.tc_id if meta else request.node.name
    runtime_stack.tracer.set_current_tc(tc_label)
    runtime_stack.ai_server.reset()
    return TracedHttpClient(
        base_url=runtime_stack.backend_url,
        service_name="lexide-backend",
        tracer=runtime_stack.tracer,
        default_client_ip=runtime_stack.next_isolated_client_ip(),
    )


@pytest.fixture()
def frontend_client(runtime_stack: RealRuntimeStack) -> TracedHttpClient:
    return TracedHttpClient(
        base_url=runtime_stack.frontend_url,
        service_name="lexide-frontend",
        tracer=runtime_stack.tracer,
        inject_client_ip_default=False,
    ) if False else TracedHttpClient(
        base_url=runtime_stack.frontend_url,
        service_name="lexide-frontend",
        tracer=runtime_stack.tracer,
        default_client_ip=runtime_stack.next_isolated_client_ip(),
    )


@pytest.fixture()
def openapi(runtime_stack: RealRuntimeStack) -> OpenApiContractValidator:
    return runtime_stack.validator


@pytest.fixture()
def d1_db(runtime_stack: RealRuntimeStack) -> PhysicalD1Inspector:
    return runtime_stack.d1


@pytest.fixture()
def downstream_ai(runtime_stack: RealRuntimeStack) -> RealDownstreamAiServer:
    return runtime_stack.ai_server


@pytest.fixture()
def actor(api_client: TracedHttpClient, openapi: OpenApiContractValidator) -> DomainTestActor:
    return DomainTestActor(api=api_client, validator=openapi)


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item: pytest.Item, call: pytest.CallInfo[None]) -> Generator[None, Any, None]:
    outcome = yield
    report: pytest.TestReport = outcome.get_result()

    if report.when != "call":
        return

    meta: TestCaseMeta | None = getattr(item.obj, "_tc_meta", None)
    failure_excerpt = ""
    if report.failed:
        raw_repr = str(report.longreprtext)
        failure_excerpt = raw_repr.splitlines()[-1] if raw_repr else "Assertion failed"
        if meta is not None:
            banner = meta.format_diagnostic_banner()
            if hasattr(report.longrepr, "addsection"):
                report.longrepr.addsection("CHẨN ĐOÁN MODULE & MỨC ĐỘ NGHIÊM TRỌNG", banner)

    entry: dict[str, Any] = {
        "nodeid": item.nodeid,
        "test_function": item.name,
        "outcome": report.outcome.upper(),
        "duration_ms": round(report.duration * 1000, 2),
        "tc_id": meta.tc_id if meta else item.name,
        "group": meta.group if meta else "UNCLASSIFIED",
        "title": meta.title if meta else item.name,
        "target_module": meta.target_module if meta else "Unknown",
        "source_location": meta.source_location if meta else "Unknown",
        "severity": meta.severity if meta else "MEDIUM",
        "triage": meta.triage if meta else "GIA HẠN ĐƯỢC (Lên kế hoạch v1.1)",
        "expected_contract": meta.expected_contract if meta else "",
        "remediation": meta.remediation if meta else "",
        "failure_summary": failure_excerpt if report.failed else None,
        "failure_detail": str(report.longreprtext)[-1800:] if report.failed else None,
    }
    _COLLECTED_RESULTS.append(entry)


def pytest_sessionfinish(session: pytest.Session, exitstatus: int) -> None:
    if not _COLLECTED_RESULTS:
        return

    EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
    passed = [r for r in _COLLECTED_RESULTS if r["outcome"] == "PASSED"]
    failed = [r for r in _COLLECTED_RESULTS if r["outcome"] == "FAILED"]

    summary = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "total_duration_seconds": round(time.time() - _SESSION_START_TS, 2),
        "exit_status": exitstatus,
        "totals": {
            "total": len(_COLLECTED_RESULTS),
            "passed": len(passed),
            "failed": len(failed),
            "pass_rate_percent": round(len(passed) * 100.0 / max(len(_COLLECTED_RESULTS), 1), 2),
        },
        "failed_by_severity": {
            sev: sum(1 for r in failed if r["severity"] == sev)
            for sev in ("CRITICAL", "HIGH", "MEDIUM", "LOW")
        },
        "failed_by_triage": {
            "urgent_hotfix": sum(1 for r in failed if r["triage"].startswith("SỬA GẤP")),
            "defer_next_version": sum(1 for r in failed if r["triage"].startswith("GIA HẠN")),
        },
        "results": sorted(_COLLECTED_RESULTS, key=lambda r: r["tc_id"]),
    }

    summary_path = EVIDENCE_DIR / "test-results-summary.json"
    summary_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
