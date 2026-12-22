"""Real Multi-Threaded TCP HTTP Server đóng vai Downstream Service B (External AI Provider).

Tuyệt đối KHÔNG mock `fetch` bên trong Backend Worker:
- `lexide-backend` chạy trên tiến trình `wrangler dev` (`workerd`) gọi HTTP thật qua TCP socket
  tới địa chỉ `http://127.0.0.1:<port>/v1/chat/completions`.
- Cho phép điều khiển kịch bản lỗi thực tế ở tầng mạng & ứng dụng:
  1. `ok`: Trả kết quả rà soát văn bản luật chuẩn OpenAI Chat Completions JSON.
  2. `delay`: Giữ kết nối chậm `delay_seconds` (VD: >3s để test SLA fail-fast hoặc >15s test hard timeout).
  3. `slow_body`: Trả HTTP `200 OK` headers ngay lập tức nhưng treo luồng ghi body JSON quá ngưỡng timeout.
  4. `http_error`: Trả mã lỗi HTTP `503`, `500`, `429`...
  5. `reset_socket`: Đóng sập TCP socket ngay trước khi gửi status line (Connection Reset).
  6. `html_garbage`: Trả `200 OK` nhưng nội dung là HTML lỗi Gateway (`<html>502</html>`).
  7. `malformed_llm_json`: Trả envelope hợp lệ nhưng `choices[0].message.content` là JSON cắt cụt.
  8. `invalid_review_schema`: Trả JSON hợp lệ nhưng vi phạm schema nghiệp vụ (`severity`, `line`, `suggestion`).
"""

from __future__ import annotations

import json
import socket
import threading
import time
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any


@dataclass
class CapturedDownstreamRequest:
    timestamp: float
    method: str
    path: str
    headers: dict[str, str]
    raw_body: str
    parsed_json: dict[str, Any] | None


@dataclass
class DownstreamBehavior:
    mode: str = "ok"
    delay_seconds: float = 0.0
    status_code: int = 503
    error_body: str = '{"error":{"message":"Downstream AI temporarily overloaded"}}'
    model_name: str = "gemini-3.5-flash-lite"
    custom_review_payload: dict[str, Any] = field(
        default_factory=lambda: {
            "summary": "Dự thảo có 1 mâu thuẫn khoảng tiền phạt cần điều chỉnh.",
            "issues": [
                {
                    "severity": "ERROR",
                    "category": "CONFLICT",
                    "location": "Điều 1, Khoản 1",
                    "line": 2,
                    "message": "Mức phạt tối thiểu (6.000.000 đồng) lớn hơn mức phạt tối đa (4.000.000 đồng).",
                    "suggestion": "Sửa lại thành phạt tiền từ 4.000.000 đồng đến 6.000.000 đồng.",
                }
            ],
        }
    )


class RealDownstreamAiServer:
    """TCP HTTP Server thật lắng nghe trên loopback để kiểm thử giao tiếp liên service."""

    def __init__(self, host: str = "127.0.0.1", port: int = 0) -> None:
        self._lock = threading.Lock()
        self._behavior = DownstreamBehavior()
        self._captured: list[CapturedDownstreamRequest] = []
        outer = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
                # Không làm nhiễu stdout của Pytest
                return

            def do_POST(self) -> None:  # noqa: N802
                content_len = int(self.headers.get("Content-Length", "0"))
                raw_bytes = self.rfile.read(content_len) if content_len > 0 else b""
                raw_text = raw_bytes.decode("utf-8", errors="replace")
                try:
                    parsed = json.loads(raw_text) if raw_text else None
                except json.JSONDecodeError:
                    parsed = None

                with outer._lock:
                    outer._captured.append(
                        CapturedDownstreamRequest(
                            timestamp=time.time(),
                            method="POST",
                            path=self.path,
                            headers={k.lower(): v for k, v in self.headers.items()},
                            raw_body=raw_text,
                            parsed_json=parsed,
                        )
                    )
                    behavior = DownstreamBehavior(
                        mode=outer._behavior.mode,
                        delay_seconds=outer._behavior.delay_seconds,
                        status_code=outer._behavior.status_code,
                        error_body=outer._behavior.error_body,
                        model_name=outer._behavior.model_name,
                        custom_review_payload=dict(outer._behavior.custom_review_payload),
                    )

                if behavior.mode == "reset_socket":
                    try:
                        self.connection.setsockopt(
                            socket.SOL_SOCKET,
                            socket.SO_LINGER,
                            b"\x01\x00\x00\x00\x00\x00\x00\x00",
                        )
                    except OSError:
                        pass
                    self.connection.close()
                    return

                if behavior.mode == "slow_body":
                    partial = b'{"model":"gemini-3.5-flash-lite","choices":[{"message":{"content":'
                    total_len = len(partial) + 256
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json; charset=utf-8")
                    self.send_header("Content-Length", str(total_len))
                    self.end_headers()
                    try:
                        self.wfile.write(partial)
                        self.wfile.flush()
                        time.sleep(behavior.delay_seconds)
                    except (BrokenPipeError, ConnectionResetError, OSError):
                        return
                    return

                if behavior.delay_seconds > 0:
                    time.sleep(behavior.delay_seconds)

                if behavior.mode == "http_error":
                    body_bytes = behavior.error_body.encode("utf-8")
                    self._write_response(behavior.status_code, "application/json", body_bytes)
                    return

                if behavior.mode == "html_garbage":
                    body_bytes = b"<html><body><h1>502 Bad Gateway (Upstream Proxy)</h1></body></html>"
                    self._write_response(200, "text/html; charset=utf-8", body_bytes)
                    return

                if behavior.mode == "malformed_llm_json":
                    envelope = {
                        "model": behavior.model_name,
                        "choices": [{"message": {"content": '{"summary": "JSON bi cat cut giua chung'}}],
                    }
                    self._write_response(200, "application/json", json.dumps(envelope).encode("utf-8"))
                    return

                if behavior.mode == "invalid_review_schema":
                    invalid_inner = {
                        "summary": "Schema sai kieu nghiep vu",
                        "issues": [
                            {
                                "severity": "CRITICAL_INVALID_ENUM",
                                "category": "CONFLICT",
                                "location": "Điều 1",
                                "line": -10,
                                "message": "Lỗi mẫu",
                                "suggestion": "",
                            }
                        ],
                    }
                    envelope = {
                        "model": behavior.model_name,
                        "choices": [{"message": {"content": json.dumps(invalid_inner, ensure_ascii=False)}}],
                    }
                    self._write_response(200, "application/json", json.dumps(envelope).encode("utf-8"))
                    return

                # Mode mặc định: "ok" (hoặc "delay" thành công sau khi ngủ)
                envelope = {
                    "id": "chatcmpl-real-tcp-stub",
                    "object": "chat.completion",
                    "model": behavior.model_name,
                    "choices": [
                        {
                            "index": 0,
                            "message": {
                                "role": "assistant",
                                "content": json.dumps(behavior.custom_review_payload, ensure_ascii=False),
                            },
                            "finish_reason": "stop",
                        }
                    ],
                }
                self._write_response(
                    200,
                    "application/json; charset=utf-8",
                    json.dumps(envelope, ensure_ascii=False).encode("utf-8"),
                )

            def _write_response(self, status: int, content_type: str, body: bytes) -> None:
                try:
                    self.send_response(status)
                    self.send_header("Content-Type", content_type)
                    self.send_header("Content-Length", str(len(body)))
                    self.send_header("Connection", "close")
                    self.end_headers()
                    self.wfile.write(body)
                    self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, OSError):
                    # Client (lexide-backend) đã chủ động abort kết nối do timeout
                    return

        self._server = ThreadingHTTPServer((host, port), Handler)
        self._server.daemon_threads = True
        self.host = host
        self.port = int(self._server.server_address[1])
        self._thread: threading.Thread | None = None

    @property
    def endpoint_url(self) -> str:
        return f"http://{self.host}:{self.port}/v1/chat/completions"

    def start(self) -> None:
        self._thread = threading.Thread(target=self._server.serve_forever, name="downstream-ai-tcp", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._server.shutdown()
        self._server.server_close()
        if self._thread is not None:
            self._thread.join(timeout=3.0)

    def reset(self) -> None:
        """Khôi phục chế độ hoạt động bình thường (`ok`) và xóa lịch sử request trước mỗi test."""
        with self._lock:
            self._behavior = DownstreamBehavior()
            self._captured.clear()

    def configure(
        self,
        mode: str = "ok",
        *,
        delay_seconds: float = 0.0,
        status_code: int = 503,
        error_body: str | None = None,
        review_payload: dict[str, Any] | None = None,
    ) -> None:
        with self._lock:
            self._behavior.mode = mode
            self._behavior.delay_seconds = delay_seconds
            self._behavior.status_code = status_code
            if error_body is not None:
                self._behavior.error_body = error_body
            if review_payload is not None:
                self._behavior.custom_review_payload = review_payload

    def captured_requests(self) -> list[CapturedDownstreamRequest]:
        with self._lock:
            return list(self._captured)
