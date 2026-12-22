"""Nhóm 8: Vòng đời RS256 JWT, Refresh Token Family Revocation & Rate Limiting trên Runtime thật.

Kiểm chứng các kịch bản tấn công xác thực và cơ chế Rate Limiter thật của `wrangler dev`.
"""

from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json

import jwt
import pytest

from helpers.d1_inspector import PhysicalD1Inspector
from helpers.metadata import tc_meta
from helpers.openapi_validator import OpenApiContractValidator
from helpers.runtime_harness import DomainTestActor, TracedHttpClient

pytestmark = pytest.mark.auth_ratelimit


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


@tc_meta(
    tc_id="TC-AUTH-01",
    group="Nhóm 8: Auth Lifecycle & Rate Limiting",
    title="Chặn JWT giả mạo (alg=none, HS256 confusion, sửa payload RS256, sai định dạng Authorization) với 401 + WWW-Authenticate",
    target_module="RS256 JWT Verifier & Auth Middleware",
    source_location="project/backend/src/lib/crypto.ts & src/middlewares/guards.ts:35-60",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Mọi token không được ký hợp lệ bởi khóa RSA active của server đều trả 401 UNAUTHORIZED kèm header WWW-Authenticate: Bearer.",
    remediation="Cố định algorithms: ['RS256'] và issuer trong jwtVerify.",
)
def test_tc_auth_01_forged_jwt_algorithms_and_tampered_payloads_rejected(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    ctx = actor.register_and_login("auth01")

    alg_none_token = (
        f"{_b64url(b'{\"alg\":\"none\",\"typ\":\"JWT\"}')}."
        f"{_b64url(json.dumps({'sub': ctx['user_id'], 'role': 'ADMIN'}).encode())}."
    )
    hs256_token = jwt.encode({"sub": ctx["user_id"], "role": "ADMIN"}, " guessed-secret ", algorithm="HS256")

    parts = ctx["access_token"].split(".")
    tampered_payload = _b64url(json.dumps({"sub": ctx["user_id"], "email": ctx["email"], "role": "ADMIN"}).encode())
    tampered_rs256 = f"{parts[0]}.{tampered_payload}.{parts[2]}"

    for bad_header in (
        "",
        "Basic dXNlcjpwYXNz",
        "Bearer",
        "Bearer token with spaces",
        f"Bearer {alg_none_token}",
        f"Bearer {hs256_token}",
        f"Bearer {tampered_rs256}",
    ):
        headers = {"authorization": bad_header} if bad_header else {}
        res = api_client.request("GET", "/api/v1/auth/me", headers=headers)
        openapi.assert_problem(res, "/api/v1/auth/me", "get", 401, "UNAUTHORIZED")


@tc_meta(
    tc_id="TC-AUTH-02",
    group="Nhóm 8: Auth Lifecycle & Rate Limiting",
    title="Phát hiện tái sử dụng Refresh Token cũ (Token Reuse Attack) thu hồi ngay toàn bộ family_id trong D1",
    target_module="Refresh Token Reuse Detection & Family Revocation",
    source_location="project/backend/src/controllers/auth.controller.ts:116-125 & src/models/refresh-token.model.ts:40-42",
    severity="CRITICAL",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Đưa lại refresh_token đã rotate trả 401 REFRESH_TOKEN_REUSED và đánh dấu revoked=1 cho cả refresh_token mới vừa cấp trong cùng family_id.",
    remediation="Gọi revokeRefreshTokenFamily(DB, row.family_id) ngay khi phát hiện row.revoked === 1.",
)
def test_tc_auth_02_refresh_token_reuse_revokes_entire_family_in_d1(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    ctx = actor.register_and_login("auth02")
    rt_gen1 = ctx["refresh_token"]

    rot1 = api_client.request("POST", "/api/v1/auth/refresh", json_body={"refresh_token": rt_gen1})
    rt_gen2 = openapi.assert_response(rot1, "/api/v1/auth/refresh", "post", 200)["refresh_token"]

    # Kẻ tấn công đem rt_gen1 đã dùng ra gọi lại
    reuse_res = api_client.request("POST", "/api/v1/auth/refresh", json_body={"refresh_token": rt_gen1})
    openapi.assert_problem(reuse_res, "/api/v1/auth/refresh", "post", 401, "REFRESH_TOKEN_REUSED")

    # Token hợp pháp rt_gen2 của người dùng cũng phải bị khóa để buộc đăng nhập lại an toàn
    gen2_after_attack = api_client.request("POST", "/api/v1/auth/refresh", json_body={"refresh_token": rt_gen2})
    openapi.assert_problem(gen2_after_attack, "/api/v1/auth/refresh", "post", 401, "REFRESH_TOKEN_REUSED")

    gen2_hash = hashlib.sha256(rt_gen2.encode("utf-8")).hexdigest()
    db_gen2 = d1_db.query_one("SELECT revoked FROM refresh_tokens WHERE token_hash = ?", (gen2_hash,))
    assert db_gen2 is not None and db_gen2["revoked"] == 1


@tc_meta(
    tc_id="TC-AUTH-03",
    group="Nhóm 8: Auth Lifecycle & Rate Limiting",
    title="Xử lý an toàn Refresh Token đã hết hạn (401 REFRESH_TOKEN_EXPIRED) và User đã bị xóa khỏi D1 (401 USER_NOT_FOUND)",
    target_module="Auth Lifecycle Edge States (Expired Token & Deleted User)",
    source_location="project/backend/src/controllers/auth.controller.ts:126-133,148-151",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Refresh token quá hạn expires_at trả 401 REFRESH_TOKEN_EXPIRED; user đã bị xóa khỏi bảng users khi JWT còn hạn trả 401 USER_NOT_FOUND (không trả 500).",
    remediation="Kiểm tra expires_at <= Date.now() và kiểm tra null khi findUserById.",
)
def test_tc_auth_03_expired_refresh_token_and_deleted_user_graceful_401(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    d1_db: PhysicalD1Inspector,
    actor: DomainTestActor,
) -> None:
    # 1. Kiểm chứng refresh_token hết hạn trong D1
    exp_user = actor.register_and_login("auth03-exp")
    exp_hash = hashlib.sha256(exp_user["refresh_token"].encode("utf-8")).hexdigest()
    d1_db.execute_out_of_band_mutation(
        "UPDATE refresh_tokens SET expires_at = '2020-01-01T00:00:00.000Z' WHERE token_hash = ?",
        (exp_hash,),
    )
    exp_res = api_client.request(
        "POST", "/api/v1/auth/refresh", json_body={"refresh_token": exp_user["refresh_token"]}
    )
    openapi.assert_problem(exp_res, "/api/v1/auth/refresh", "post", 401, "REFRESH_TOKEN_EXPIRED")

    # 2. Kiểm chứng tài khoản user đã bị xóa khỏi D1 nhưng JWT vẫn còn hạn chữ ký RS256
    ghost_user = actor.register_and_login("auth03-ghost")
    d1_db.execute_out_of_band_mutation("DELETE FROM users WHERE id = ?", (ghost_user["user_id"],))
    me_res = api_client.request("GET", "/api/v1/auth/me", headers=ghost_user["auth_header"])
    openapi.assert_problem(me_res, "/api/v1/auth/me", "get", 401, "USER_NOT_FOUND")


@tc_meta(
    tc_id="TC-AUTH-04",
    group="Nhóm 8: Auth Lifecycle & Rate Limiting",
    title="Rate Limiter thật trên Wrangler (300 req/60s/IP) chặn vượt ngưỡng với 429 + Retry-After và chống xoay X-Forwarded-For",
    target_module="Edge Rate Limiter Middleware (rateLimit)",
    source_location="project/backend/src/middlewares/guards.ts:10-33 & wrangler.jsonc:21-30",
    severity="HIGH",
    triage="SỬA GẤP (Hotfix trước Production)",
    expected_contract="Gửi >300 request từ cùng 1 IP kết nối dù đổi X-Forwarded-For mỗi request vẫn bị chặn 429 RATE_LIMIT_EXCEEDED kèm header Retry-After: 60.",
    remediation="Chỉ lấy khóa giới hạn từ cf-connecting-ip (không tin X-Forwarded-For do client gửi).",
)
def test_tc_auth_04_real_rate_limiter_enforces_429_and_resists_xff_spoofing(
    api_client: TracedHttpClient,
    openapi: OpenApiContractValidator,
    actor: DomainTestActor,
) -> None:
    import httpx

    ctx = actor.register_and_login("auth04")
    dedicated_edge_ip = "203.0.113.250"
    url = f"{api_client.base_url}/api/v1/auth/me"

    with httpx.Client(timeout=15.0) as shared_pool:
        def send_probe(idx: int):
            return shared_pool.get(
                url,
                headers={
                    **ctx["auth_header"],
                    "cf-connecting-ip": dedicated_edge_ip,
                    "x-forwarded-for": f"10.{(idx // 250) % 250}.{idx % 250}.1",
                },
            )

        with ThreadPoolExecutor(max_workers=20) as pool:
            responses = list(pool.map(send_probe, range(350)))

    throttled = [r for r in responses if r.status_code == 429]
    api_client.tracer.record(
        {
            "kind": "rate_limit_burst_summary",
            "total_sent": len(responses),
            "ok_200": sum(1 for r in responses if r.status_code == 200),
            "throttled_429": len(throttled),
        }
    )
    assert len(throttled) >= 1, (
        f"Rate limiter không kích hoạt 429 sau 350 burst requests từ cùng IP '{dedicated_edge_ip}'!"
    )
    sample_429 = throttled[0]
    openapi.assert_problem(sample_429, "/api/v1/auth/me", "get", 429, "RATE_LIMIT_EXCEEDED")
    assert sample_429.headers.get("retry-after") == "60"
