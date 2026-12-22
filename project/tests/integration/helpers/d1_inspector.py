"""Trình kiểm chứng trực tiếp cơ sở dữ liệu vật lý Cloudflare D1 (SQLite trên đĩa).

Đọc thẳng tệp `.sqlite` do `wrangler dev --persist-to <state_dir>` khởi tạo và ghi dữ liệu
(kết nối chế độ URI read-only tương thích WAL) để xác minh dữ liệu thực tế đã lưu hoặc rollback
trên tất cả các bảng: `users`, `refresh_tokens`, `workspaces`, `workspace_members`,
`documents`, `document_versions`, `idempotency_keys`.
"""

from __future__ import annotations

import sqlite3
import time
from pathlib import Path
from typing import Any, Callable


class PhysicalD1Inspector:
    """Truy vấn trực tiếp tệp SQLite vật lý của Cloudflare D1."""

    def __init__(
        self,
        state_dir: Path,
        trace_callback: Callable[[dict[str, Any]], None] | None = None,
    ) -> None:
        self.state_dir = state_dir
        self._trace_callback = trace_callback
        self._cached_sqlite_path: Path | None = None

    def resolve_sqlite_file(self) -> Path:
        if self._cached_sqlite_path and self._cached_sqlite_path.exists():
            return self._cached_sqlite_path

        d1_dir = self.state_dir / "v3" / "d1" / "miniflare-D1DatabaseObject"
        candidates = sorted(
            p for p in d1_dir.glob("*.sqlite") if p.name != "metadata.sqlite"
        )
        for candidate in candidates:
            conn = sqlite3.connect(f"file:{candidate.as_posix()}?mode=ro", uri=True, timeout=5.0)
            try:
                cur = conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name='documents'"
                )
                if cur.fetchone() is not None:
                    self._cached_sqlite_path = candidate
                    return candidate
            finally:
                conn.close()

        raise FileNotFoundError(
            f"Không tìm thấy tệp SQLite vật lý của D1 chứa bảng 'documents' trong {d1_dir}"
        )

    def query_all(self, sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        db_file = self.resolve_sqlite_file()
        started = time.perf_counter()
        conn = sqlite3.connect(f"file:{db_file.as_posix()}?mode=ro", uri=True, timeout=5.0)
        conn.row_factory = sqlite3.Row
        try:
            rows = [dict(row) for row in conn.execute(sql, params).fetchall()]
        finally:
            conn.close()

        if self._trace_callback is not None:
            self._trace_callback(
                {
                    "kind": "d1_query",
                    "sql": sql,
                    "params": list(params),
                    "row_count": len(rows),
                    "duration_ms": round((time.perf_counter() - started) * 1000, 2),
                }
            )
        return rows

    def query_one(self, sql: str, params: tuple[Any, ...] = ()) -> dict[str, Any] | None:
        rows = self.query_all(sql, params)
        return rows[0] if rows else None

    def scalar(self, sql: str, params: tuple[Any, ...] = ()) -> Any:
        row = self.query_one(sql, params)
        if row is None:
            return None
        return next(iter(row.values()))

    def execute_out_of_band_mutation(self, sql: str, params: tuple[Any, ...] = ()) -> int:
        """Chỉ dùng cho các bài test mô phỏng trạng thái DB đặc biệt (VD: user bị xóa / token hết hạn)."""
        db_file = self.resolve_sqlite_file()
        conn = sqlite3.connect(str(db_file), timeout=5.0)
        try:
            conn.execute("PRAGMA foreign_keys = ON;")
            cur = conn.execute(sql, params)
            conn.commit()
            affected = cur.rowcount
        finally:
            conn.close()

        if self._trace_callback is not None:
            self._trace_callback(
                {
                    "kind": "d1_out_of_band_write",
                    "sql": sql,
                    "params": list(params),
                    "affected_rows": affected,
                }
            )
        return affected
