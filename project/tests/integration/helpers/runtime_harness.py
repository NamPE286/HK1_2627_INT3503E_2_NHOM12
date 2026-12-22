"""Quản lý tiến trình Runtime thật (2 Cloudflare Workers + D1 SQLite + Traced HTTP Client).

- Khởi chạy trực tiếp `wrangler dev` (`workerd`) cho cả `lexide-backend` và `lexide-frontend`
  trên cổng TCP thật, kết nối tới tệp D1 SQLite thật và `RealDownstreamAiServer` thật.
- Tự động dọn sạch cây tiến trình (`taskkill /F /T` trên Windows, `killpg` trên POSIX) khi kết thúc.
- Ghi vết chi tiết mọi lời gọi HTTP và truy vấn D1 vào tệp JSONL để phục vụ kiểm toán & báo cáo.
"""

from __future__ import annotations

import json
import os
import shutil
import signal
import socket
import subprocess
import tempfile
import threading
import time
import uuid
from pathlib import Path
from typing import Any

import httpx

from .d1_inspector import PhysicalD1Inspector
from .downstream_ai_server import RealDownstreamAiServer
from .openapi_validator import OpenApiContractValidator


def find_free_tcp_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def resolve_wrangler_cmd(service_dir: Path) -> list[str]:
    bin_dir = service_dir / "node_modules" / ".bin"
    if os.name == "nt":
        cmd_file = bin_dir / "wrangler.cmd"
        if cmd_file.exists():
            return [str(cmd_file)]
        return ["npx.cmd", "wrangler"]
    posix_bin = bin_dir / "wrangler"
    if posix_bin.exists():
        return [str(posix_bin)]
    return ["npx", "wrangler"]


def kill_process_tree(proc: subprocess.Popen[bytes] | None) -> None:
    if proc is None or proc.poll() is not None:
        return
    try:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
            )
        else:
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass
    try:
        proc.wait(timeout=5.0)
    except Exception:
        pass


class ExecutionTraceLogger:
    """Ghi nhật ký JSONL có cấu trúc cho toàn bộ giao tiếp HTTP & truy vấn DB."""

    def __init__(self, jsonl_path: Path) -> None:
        self.jsonl_path = jsonl_path
        self.jsonl_path.parent.mkdir(parents=True, exist_ok=True)
        self._fh = self.jsonl_path.open("w", encoding="utf-8")
        self._lock = threading.Lock()
        self.current_tc_id: str = "SESSION_BOOTSTRAP"

    def set_current_tc(self, tc_id: str) -> None:
        with self._lock:
            self.current_tc_id = tc_id

    def record(self, event: dict[str, Any]) -> None:
        with self._lock:
            payload = {
                "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "tc_id": self.current_tc_id,
                **event,
            }
            self._fh.write(json.dumps(payload, ensure_ascii=False) + "\n")
            self._fh.flush()

    def close(self) -> None:
        with self._lock:
            self._fh.close()


def _sanitize_headers(headers: dict[str, str]) -> dict[str, str]:
    out: dict[str, str] = {}
    for k, v in headers.items():
        kl = k.lower()
        if kl == "authorization" and v.startswith("Bearer ") and len(v) > 24:
            out[kl] = f"{v[:22]}...[REDACTED]"
        else:
            out[kl] = v
    return out


class TracedHttpClient:
    """HTTP Client kết nối TCP thật tới Backend/Frontend Worker kèm ghi trace tự động."""

    def __init__(
        self,
        base_url: str,
        service_name: str,
        tracer: ExecutionTraceLogger,
        default_client_ip: str = "198.51.100.1",
        timeout: float = 25.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.service_name = service_name
        self.tracer = tracer
        self.default_client_ip = default_client_ip
        self.timeout = timeout

    def request(
        self,
        method: str,
        path: str,
        *,
        headers: dict[str, str] | None = None,
        json_body: Any = None,
        raw_body: str | bytes | None = None,
        files: Any = None,
        data: Any = None,
        timeout: float | None = None,
        inject_client_ip: bool = True,
    ) -> httpx.Response:
        merged_headers: dict[str, str] = {}
        if inject_client_ip:
            merged_headers["cf-connecting-ip"] = self.default_client_ip
        if headers:
            for k, v in headers.items():
                merged_headers[k] = v

        content_arg: bytes | str | None = None
        if raw_body is not None:
            content_arg = raw_body
        elif json_body is not None:
            has_ct = any(k.lower() == "content-type" for k in merged_headers)
            if not has_ct:
                merged_headers["content-type"] = "application/json"
            content_arg = json.dumps(json_body, ensure_ascii=False).encode("utf-8")

        url = f"{self.base_url}{path}" if path.startswith("/") else f"{self.base_url}/{path}"
        started = time.perf_counter()
        with httpx.Client(timeout=timeout or self.timeout) as client:
            resp = client.request(
                method.upper(),
                url,
                headers=merged_headers,
                content=content_arg,
                files=files,
                data=data,
            )
        elapsed_ms = round((time.perf_counter() - started) * 1000, 2)

        preview = resp.text[:450] if len(resp.content) < 65_536 else f"<binary/large {len(resp.content)} bytes>"
        self.tracer.record(
            {
                "kind": "http_call",
                "target": self.service_name,
                "method": method.upper(),
                "path": path,
                "req_headers": _sanitize_headers(merged_headers),
                "status": resp.status_code,
                "duration_ms": elapsed_ms,
                "correlation_id": resp.headers.get("x-correlation-id"),
                "api_version": resp.headers.get("x-api-version"),
                "location": resp.headers.get("location"),
                "res_preview": preview,
            }
        )
        return resp


class RealRuntimeStack:
    """Quản lý trọn gói stack thật: Downstream AI TCP Server + Backend Worker + Frontend Worker + D1."""

    def __init__(self, project_dir: Path, evidence_dir: Path) -> None:
        self.project_dir = project_dir
        self.backend_dir = project_dir / "backend"
        self.frontend_dir = project_dir / "frontend"
        self.evidence_dir = evidence_dir
        self.evidence_dir.mkdir(parents=True, exist_ok=True)

        self.tracer = ExecutionTraceLogger(evidence_dir / "http-db-trace.jsonl")
        self.validator = OpenApiContractValidator(self.backend_dir / "contracts" / "openapi.yaml")

        self.state_dir = Path(tempfile.mkdtemp(prefix="lexide-real-it-d1-"))
        self.backend_log_path = evidence_dir / "wrangler-backend-runtime.txt"
        self.frontend_log_path = evidence_dir / "wrangler-frontend-runtime.txt"
        self._be_log_fh: Any = None
        self._fe_log_fh: Any = None

        self.ai_server = RealDownstreamAiServer(host="127.0.0.1", port=0)
        self.backend_port = int(os.environ.get("LEXIDE_IT_BACKEND_PORT", str(find_free_tcp_port())))
        self.frontend_port = int(os.environ.get("LEXIDE_IT_FRONTEND_PORT", str(find_free_tcp_port())))
        self.backend_url = f"http://127.0.0.1:{self.backend_port}"
        self.frontend_url = f"http://127.0.0.1:{self.frontend_port}"

        self._backend_proc: subprocess.Popen[bytes] | None = None
        self._frontend_proc: subprocess.Popen[bytes] | None = None
        self.d1 = PhysicalD1Inspector(self.state_dir, trace_callback=self.tracer.record)
        self._ip_counter = 1

    def next_isolated_client_ip(self) -> str:
        self._ip_counter += 1
        hi = (self._ip_counter // 250) % 250 + 1
        lo = (self._ip_counter % 250) + 1
        return f"198.51.{hi}.{lo}"

    def start(self) -> None:
        # 1. Khởi chạy Downstream AI TCP HTTP Server thật
        self.ai_server.start()

        # 2. Chạy D1 migrations thật lên tệp SQLite cục bộ
        env = {**os.environ, "CI": "true", "NO_D1_WARNING": "true"}
        be_wrangler = resolve_wrangler_cmd(self.backend_dir)
        migrate_cmd = [
            *be_wrangler,
            "d1",
            "migrations",
            "apply",
            "lexide-backend-db",
            "--local",
            "--persist-to",
            str(self.state_dir),
            "--config",
            str(self.backend_dir / "wrangler.jsonc"),
        ]
        mig = subprocess.run(
            migrate_cmd,
            cwd=str(self.backend_dir),
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        if mig.returncode != 0:
            raise RuntimeError(
                f"Áp dụng migration D1 thất bại (code={mig.returncode}):\nSTDOUT:\n{mig.stdout}\nSTDERR:\n{mig.stderr}"
            )

        # 3. Khởi động Backend Cloudflare Worker thật (`wrangler dev`)
        self._be_log_fh = self.backend_log_path.open("wb")
        popen_kwargs: dict[str, Any] = {}
        if os.name == "nt":
            popen_kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
        else:
            popen_kwargs["start_new_session"] = True

        be_cmd = [
            *be_wrangler,
            "dev",
            "--local",
            "--ip",
            "127.0.0.1",
            "--port",
            str(self.backend_port),
            "--persist-to",
            str(self.state_dir),
            "--var",
            f"FRONTEND_URL:{self.frontend_url}",
            "--var",
            "ALLOWED_ORIGIN:*",
            "--var",
            f"AI_API_URL:{self.ai_server.endpoint_url}",
            "--var",
            "AI_API_KEY:real-tcp-integration-key",
            "--var",
            "AI_MODEL:gemini-3.5-flash-lite",
            "--config",
            str(self.backend_dir / "wrangler.jsonc"),
        ]
        self._backend_proc = subprocess.Popen(
            be_cmd,
            cwd=str(self.backend_dir),
            env=env,
            stdout=self._be_log_fh,
            stderr=subprocess.STDOUT,
            **popen_kwargs,
        )

        # 4. Khởi động Frontend Cloudflare Worker thật (`wrangler dev`)
        fe_build = self.frontend_dir / "build" / "index.html"
        if not fe_build.exists():
            raise RuntimeError(
                f"Chưa có bản build Frontend SPA tại {fe_build}. Hãy chạy 'npx vite build' trong project/frontend."
            )

        self._fe_log_fh = self.frontend_log_path.open("wb")
        fe_wrangler = resolve_wrangler_cmd(self.frontend_dir)
        fe_cmd = [
            *fe_wrangler,
            "dev",
            "--local",
            "--ip",
            "127.0.0.1",
            "--port",
            str(self.frontend_port),
            "--var",
            f"API_BASE_URL:{self.backend_url}",
            "--config",
            str(self.frontend_dir / "wrangler.jsonc"),
        ]
        self._frontend_proc = subprocess.Popen(
            fe_cmd,
            cwd=str(self.frontend_dir),
            env=env,
            stdout=self._fe_log_fh,
            stderr=subprocess.STDOUT,
            **popen_kwargs,
        )

        # 5. Đợi cả 2 Workers sẵn sàng qua giao thức HTTP thật
        self._wait_http_ready(f"{self.backend_url}/ready", "lexide-backend", self._backend_proc, self.backend_log_path)
        self._wait_http_ready(
            f"{self.frontend_url}/config.json", "lexide-frontend", self._frontend_proc, self.frontend_log_path
        )

    def _wait_http_ready(
        self,
        url: str,
        name: str,
        proc: subprocess.Popen[bytes] | None,
        log_path: Path,
        timeout_sec: float = 45.0,
    ) -> None:
        deadline = time.time() + timeout_sec
        last_err = ""
        while time.time() < deadline:
            if proc is not None and proc.poll() is not None:
                tail = log_path.read_text(encoding="utf-8", errors="replace")[-2000:]
                raise RuntimeError(f"Worker {name} thoát sớm (code={proc.returncode}). Log:\n{tail}")
            try:
                res = httpx.get(url, timeout=2.0)
                if res.status_code == 200:
                    return
                last_err = f"HTTP {res.status_code}: {res.text[:200]}"
            except Exception as exc:
                last_err = str(exc)
            time.sleep(0.5)
        tail = log_path.read_text(encoding="utf-8", errors="replace")[-2000:]
        raise TimeoutError(f"Quá thời gian chờ {name} tại {url} ({last_err}). Log:\n{tail}")

    def spawn_ephemeral_unconfigured_ai_backend(self) -> tuple[str, subprocess.Popen[bytes], Path]:
        """Khởi chạy nhanh 1 Backend Worker tạm không cấu hình AI_API_KEY để test fail-fast thật."""
        port = find_free_tcp_port()
        url = f"http://127.0.0.1:{port}"
        temp_state = Path(tempfile.mkdtemp(prefix="lexide-nokey-d1-"))
        env = {**os.environ, "CI": "true", "NO_D1_WARNING": "true"}
        be_wrangler = resolve_wrangler_cmd(self.backend_dir)

        subprocess.run(
            [
                *be_wrangler,
                "d1",
                "migrations",
                "apply",
                "lexide-backend-db",
                "--local",
                "--persist-to",
                str(temp_state),
                "--config",
                str(self.backend_dir / "wrangler.jsonc"),
            ],
            cwd=str(self.backend_dir),
            env=env,
            capture_output=True,
            check=True,
        )

        popen_kwargs: dict[str, Any] = {}
        if os.name == "nt":
            popen_kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
        else:
            popen_kwargs["start_new_session"] = True

        proc = subprocess.Popen(
            [
                *be_wrangler,
                "dev",
                "--local",
                "--ip",
                "127.0.0.1",
                "--port",
                str(port),
                "--persist-to",
                str(temp_state),
                "--var",
                "AI_API_KEY:",
                "--config",
                str(self.backend_dir / "wrangler.jsonc"),
            ],
            cwd=str(self.backend_dir),
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            **popen_kwargs,
        )
        deadline = time.time() + 35.0
        while time.time() < deadline:
            try:
                if httpx.get(f"{url}/ready", timeout=1.5).status_code == 200:
                    return url, proc, temp_state
            except Exception:
                pass
            time.sleep(0.4)
        kill_process_tree(proc)
        shutil.rmtree(temp_state, ignore_errors=True)
        raise TimeoutError("Không thể khởi động Backend Worker tạm không có AI_API_KEY")

    def stop(self) -> None:
        kill_process_tree(self._frontend_proc)
        kill_process_tree(self._backend_proc)
        if self._fe_log_fh is not None:
            self._fe_log_fh.close()
        if self._be_log_fh is not None:
            self._be_log_fh.close()
        self.ai_server.stop()
        self.tracer.close()
        time.sleep(0.4)
        shutil.rmtree(self.state_dir, ignore_errors=True)


class DomainTestActor:
    """Helper tạo nhanh User, Token, Workspace, Document độc lập trên Runtime thật cho từng bài test."""

    def __init__(self, api: TracedHttpClient, validator: OpenApiContractValidator) -> None:
        self.api = api
        self.validator = validator

    @staticmethod
    def unique_email(prefix: str = "user") -> str:
        return f"{prefix}-{uuid.uuid4().hex[:10]}@lexide.vn"

    def register_user(
        self,
        *,
        email: str | None = None,
        password: str = "Password123!",
        full_name: str = "Integration User",
        idem_key: str | None = None,
    ) -> dict[str, Any]:
        actual_email = email or self.unique_email("drafter")
        headers: dict[str, str] = {}
        if idem_key is not None:
            headers["idempotency-key"] = idem_key
        res = self.api.request(
            "POST",
            "/api/v1/auth/register",
            headers=headers,
            json_body={"email": actual_email, "password": password, "full_name": full_name},
        )
        body = self.validator.assert_response(res, "/api/v1/auth/register", "post", 201, require_location=True)
        return {"user": body, "email": actual_email, "password": password, "response": res}

    def register_and_login(
        self,
        prefix: str = "owner",
        *,
        password: str = "Password123!",
        full_name: str = "Integration Tester",
    ) -> dict[str, Any]:
        reg = self.register_user(email=self.unique_email(prefix), password=password, full_name=full_name)
        login_res = self.api.request(
            "POST",
            "/api/v1/auth/login",
            json_body={"email": reg["email"], "password": password},
        )
        token_pair = self.validator.assert_response(login_res, "/api/v1/auth/login", "post", 200)
        return {
            "user_id": reg["user"]["id"],
            "email": reg["email"],
            "password": password,
            "access_token": token_pair["access_token"],
            "refresh_token": token_pair["refresh_token"],
            "auth_header": {"authorization": f"Bearer {token_pair['access_token']}"},
        }

    def create_workspace(self, auth_header: dict[str, str], name: str | None = None) -> dict[str, Any]:
        ws_name = name or f"WS-{uuid.uuid4().hex[:8]}"
        res = self.api.request(
            "POST",
            "/api/v1/workspaces",
            headers=auth_header,
            json_body={"name": ws_name},
        )
        ws = self.validator.assert_response(res, "/api/v1/workspaces", "post", 201, require_location=True)
        return ws

    def create_document(
        self,
        auth_header: dict[str, str],
        workspace_id: str,
        *,
        title: str = "Dự thảo Nghị định Kiểm thử",
        kind: str = "DRAFT",
        content: str = "Chương I. QUY ĐỊNH CHUNG\nĐiều 1. Phạm vi điều chỉnh\n1. Nghị định này quy định chi tiết.\na) Áp dụng cho tổ chức.",
        doc_number: str | None = "01/2026/NĐ-KT",
        idem_key: str | None = None,
    ) -> dict[str, Any]:
        headers = {**auth_header, "x-workspace-id": workspace_id}
        if idem_key is not None:
            headers["idempotency-key"] = idem_key
        payload: dict[str, Any] = {"title": title, "kind": kind, "content": content}
        if doc_number is not None:
            payload["doc_number"] = doc_number
        res = self.api.request("POST", "/api/v1/documents", headers=headers, json_body=payload)
        return self.validator.assert_response(res, "/api/v1/documents", "post", 201, require_location=True)
