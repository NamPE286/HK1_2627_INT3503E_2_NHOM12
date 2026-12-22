"""Bộ kiểm chứng hợp đồng OpenAPI 3.1.0 và chuẩn lỗi RFC 9457 Problem Details.

Đọc trực tiếp tệp `project/backend/contracts/openapi.yaml` (Single Source of Truth)
và sử dụng JSON Schema Draft 2020-12 (`jsonschema` + `referencing`) để kiểm tra chặt:
- Toàn bộ cấu trúc JSON response, kiểu dữ liệu, enum, regex pattern, format (`uuid`, `email`, `date-time`, `uri-reference`)
- Các HTTP headers bắt buộc theo hợp đồng (`X-API-Version`, `X-Correlation-Id`, `WWW-Authenticate`, `Location`, `Retry-After`)
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import httpx
import yaml
from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

SPEC_URI = "https://lexide.local/openapi.yaml"


class OpenApiContractValidator:
    """Trình kiểm chứng response thực tế đối chiếu đặc tả OpenAPI 3.1.0."""

    def __init__(self, spec_path: Path) -> None:
        self.spec_path = spec_path
        with spec_path.open("r", encoding="utf-8") as fh:
            self.doc: dict[str, Any] = yaml.safe_load(fh)

        self.api_version: str = str(self.doc["info"]["version"])
        root_resource = Resource.from_contents(
            {"$id": SPEC_URI, **self.doc},
            default_specification=DRAFT202012,
        )
        self.registry: Registry = Registry().with_resource(SPEC_URI, root_resource)
        self.format_checker = FormatChecker()
        self._compiled_cache: dict[str, Draft202012Validator] = {}

    def _resolve_response_spec(self, raw_spec: dict[str, Any]) -> dict[str, Any]:
        ref = raw_spec.get("$ref")
        if isinstance(ref, str) and ref.startswith("#/components/responses/"):
            key = ref.removeprefix("#/components/responses/")
            resolved = self.doc.get("components", {}).get("responses", {}).get(key)
            assert resolved is not None, f"Không tìm thấy $ref response trong openapi.yaml: {ref}"
            return resolved
        return raw_spec

    def _get_validator(self, cache_key: str, schema: dict[str, Any]) -> Draft202012Validator:
        validator = self._compiled_cache.get(cache_key)
        if validator is None:
            scoped_schema = {
                "$schema": "https://json-schema.org/draft/2020-12/schema",
                "$id": f"https://lexide.local/validators/{cache_key}.json",
                "components": self.doc.get("components", {}),
                **schema,
            }
            validator = Draft202012Validator(
                scoped_schema,
                registry=self.registry,
                format_checker=self.format_checker,
            )
            self._compiled_cache[cache_key] = validator
        return validator

    def assert_common_headers(self, response: httpx.Response) -> None:
        """Kiểm tra các protocol headers bắt buộc trên mọi response của Backend."""
        got_version = response.headers.get("x-api-version")
        assert got_version == self.api_version, (
            f"Header X-API-Version sai lệch: nhận '{got_version}', kỳ vọng '{self.api_version}'"
        )
        corr_id = response.headers.get("x-correlation-id")
        assert corr_id and 1 <= len(corr_id) <= 128, (
            f"Header X-Correlation-Id thiếu hoặc vượt biên 1..128 ký tự: '{corr_id}'"
        )

    def assert_response(
        self,
        response: httpx.Response,
        path_template: str,
        method: str,
        expected_status: int,
        *,
        require_location: bool = False,
    ) -> Any:
        """Đối chiếu HTTP status, headers, Content-Type và JSON body với `openapi.yaml`."""
        method_lower = method.lower()
        assert response.status_code == expected_status, (
            f"{method.upper()} {path_template}: nhận HTTP {response.status_code}, "
            f"kỳ vọng {expected_status}. Body={response.text[:600]}"
        )
        self.assert_common_headers(response)

        op = self.doc.get("paths", {}).get(path_template, {}).get(method_lower)
        assert op is not None, f"Operation {method.upper()} {path_template} không tồn tại trong openapi.yaml"

        raw_resp = op.get("responses", {}).get(str(expected_status))
        assert raw_resp is not None, (
            f"Status {expected_status} chưa được khai báo cho {method.upper()} {path_template} trong openapi.yaml"
        )
        resp_spec = self._resolve_response_spec(raw_resp)

        if require_location:
            loc = response.headers.get("location")
            assert loc and loc.startswith("/"), (
                f"{method.upper()} {path_template} ({expected_status}) thiếu header Location chuẩn OpenAPI! "
                f"Headers nhận được: {dict(response.headers)}"
            )

        if expected_status == 204:
            assert response.content == b"", f"HTTP 204 không được chứa body, nhận: {response.text[:200]}"
            return None

        content_map: dict[str, Any] = resp_spec.get("content", {})
        actual_ct = (response.headers.get("content-type") or "").split(";")[0].strip().lower()
        assert actual_ct in content_map, (
            f"{method.upper()} {path_template} ({expected_status}): Content-Type '{actual_ct}' "
            f"không khớp đặc tả OpenAPI {list(content_map.keys())}"
        )

        payload = response.json()
        schema = content_map[actual_ct].get("schema")
        assert schema is not None, f"Thiếu schema cho {method.upper()} {path_template} ({expected_status})"

        cache_key = f"op/{method_lower}_{path_template.strip('/').replace('/', '_')}_{expected_status}_{actual_ct.replace('/', '_')}"
        validator = self._get_validator(cache_key, schema)
        errors = sorted(validator.iter_errors(payload), key=lambda e: list(e.path))
        if errors:
            formatted = "; ".join(
                f"path={list(err.path)}: {err.message}" for err in errors[:5]
            )
            raise AssertionError(
                f"Vi phạm JSON Schema OpenAPI trên {method.upper()} {path_template} ({expected_status}): "
                f"{formatted} | Payload={payload}"
            )
        return payload

    def assert_problem(
        self,
        response: httpx.Response,
        path_template: str,
        method: str,
        expected_status: int,
        expected_code: str | None = None,
    ) -> dict[str, Any]:
        """Kiểm chứng chặt lỗi chuẩn RFC 9457 `application/problem+json`."""
        payload = self.assert_response(response, path_template, method, expected_status)
        assert isinstance(payload, dict), f"ProblemDetails phải là JSON object, nhận: {type(payload)}"

        actual_ct = (response.headers.get("content-type") or "").split(";")[0].strip().lower()
        assert actual_ct == "application/problem+json", (
            f"Lỗi HTTP {expected_status} phải trả application/problem+json, nhận '{actual_ct}'"
        )
        assert payload.get("status") == expected_status, (
            f"ProblemDetails.status={payload.get('status')} lệch với HTTP {expected_status}"
        )
        assert payload.get("correlation_id") == response.headers.get("x-correlation-id"), (
            f"ProblemDetails.correlation_id='{payload.get('correlation_id')}' "
            f"lệch với header X-Correlation-Id='{response.headers.get('x-correlation-id')}'"
        )
        if expected_status == 401:
            www_auth = response.headers.get("www-authenticate")
            assert www_auth == "Bearer", (
                f"HTTP 401 bắt buộc có header WWW-Authenticate: Bearer theo OpenAPI, nhận '{www_auth}'"
            )
        if expected_status == 429:
            retry_after = response.headers.get("retry-after")
            assert retry_after and retry_after.isdigit() and int(retry_after) >= 1, (
                f"HTTP 429 bắt buộc có header Retry-After nguyên dương, nhận '{retry_after}'"
            )
        if expected_code is not None:
            assert payload.get("code") == expected_code, (
                f"Mã lỗi ProblemDetails.code='{payload.get('code')}', kỳ vọng '{expected_code}'. Body={payload}"
            )
        return payload
