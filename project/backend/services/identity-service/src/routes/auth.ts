import { zValidator } from "@hono/zod-validator";
import { Hono, type Context } from "hono";
import {
    generateOpaqueRefreshToken,
    hashPassword,
    sha256Hex,
    signRs256Jwt,
    timingSafeEqualStrings,
} from "../crypto";
import { problemResponse, zodErrorHook } from "../http";
import { loginSchema, logoutSchema, refreshSchema, registerSchema } from "../schemas";
import type { AppVars, Env, RefreshTokenRow, UserRow } from "../types";

async function issueTokenPair(
    env: Env,
    user: { id: string; email: string; full_name: string; role: string; created_at: string },
    familyId: string,
): Promise<{
    access_token: string;
    refresh_token: string;
    token_type: "Bearer";
    expires_in: number;
    user: { id: string; email: string; full_name: string; role: string; created_at: string };
}> {
    const accessTtl = Number(env.ACCESS_TOKEN_TTL_SECONDS ?? "3600");
    const refreshTtl = Number(env.REFRESH_TOKEN_TTL_SECONDS ?? "604800");
    const accessToken = await signRs256Jwt(env.IDENTITY_KV, { sub: user.id, email: user.email, role: user.role }, accessTtl);
    const refreshToken = generateOpaqueRefreshToken();
    const refreshHash = await sha256Hex(refreshToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + refreshTtl * 1000).toISOString();

    await env.IDENTITY_DB.prepare(
        "INSERT INTO refresh_tokens (token_hash, user_id, family_id, expires_at, revoked, created_at) VALUES (?, ?, ?, ?, 0, ?)",
    )
        .bind(refreshHash, user.id, familyId, expiresAt, now.toISOString())
        .run();

    return {
        access_token: accessToken,
        refresh_token: refreshToken,
        token_type: "Bearer",
        expires_in: accessTtl,
        user: { id: user.id, email: user.email, full_name: user.full_name, role: user.role, created_at: user.created_at },
    };
}

export function createAuthRoutes(): Hono<{ Bindings: Env; Variables: AppVars }> {
    const app = new Hono<{ Bindings: Env; Variables: AppVars }>();

    app.post("/api/v1/auth/register", zValidator("json", registerSchema, zodErrorHook), async (c) => {
        const { email, password, full_name } = c.req.valid("json");
        const idemKey = c.req.header("idempotency-key")?.trim();
        const endpoint = "POST /api/v1/auth/register";
        const payloadHash = await sha256Hex(`${email}:${full_name}`);

        if (idemKey) {
            const cached = await c.env.IDENTITY_DB.prepare(
                "SELECT payload_hash, status_code, response_body FROM idempotency_keys WHERE idem_key = ? AND endpoint = ?",
            )
                .bind(idemKey, endpoint)
                .first<{ payload_hash: string; status_code: number; response_body: string }>();

            if (cached) {
                if (cached.payload_hash !== payloadHash) {
                    return problemResponse(c, 409, "idempotency-conflict", "Conflict", "Idempotency-Key reused with a different payload.");
                }
                return c.newResponse(cached.response_body, cached.status_code as never, {
                    "content-type": "application/json; charset=utf-8",
                });
            }
        }

        const existing = await c.env.IDENTITY_DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<{ id: string }>();
        if (existing) {
            return problemResponse(c, 409, "email-exists", "Conflict", "An account with this email already exists.");
        }

        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const { hashHex, saltHex } = await hashPassword(password);

        await c.env.IDENTITY_DB.prepare(
            "INSERT INTO users (id, email, password_hash, password_salt, full_name, role, created_at) VALUES (?, ?, ?, ?, ?, 'DRAFTER', ?)",
        )
            .bind(id, email, hashHex, saltHex, full_name, now)
            .run();

        const userProfile = { id, email, full_name, role: "DRAFTER", created_at: now };
        const serialized = JSON.stringify(userProfile);

        if (idemKey) {
            await c.env.IDENTITY_DB.prepare(
                "INSERT OR IGNORE INTO idempotency_keys (idem_key, endpoint, payload_hash, status_code, response_body, created_at) VALUES (?, ?, ?, 201, ?, ?)",
            )
                .bind(idemKey, endpoint, payloadHash, serialized, now)
                .run();
        }

        return c.json(userProfile, 201);
    });

    app.post("/api/v1/auth/login", zValidator("json", loginSchema, zodErrorHook), async (c) => {
        const { email, password } = c.req.valid("json");
        const user = await c.env.IDENTITY_DB.prepare(
            "SELECT id, email, password_hash, password_salt, full_name, role, created_at FROM users WHERE email = ?",
        )
            .bind(email)
            .first<UserRow>();

        if (!user) {
            return problemResponse(c, 401, "invalid-credentials", "Unauthorized", "Invalid email or password.");
        }

        const { hashHex } = await hashPassword(password, user.password_salt);
        if (!timingSafeEqualStrings(hashHex, user.password_hash)) {
            return problemResponse(c, 401, "invalid-credentials", "Unauthorized", "Invalid email or password.");
        }

        const tokenPair = await issueTokenPair(c.env, user, crypto.randomUUID());
        return c.json(tokenPair, 200);
    });

    app.post("/api/v1/auth/refresh", zValidator("json", refreshSchema, zodErrorHook), async (c) => {
        const { refresh_token } = c.req.valid("json");
        const tokenHash = await sha256Hex(refresh_token);
        const row = await c.env.IDENTITY_DB.prepare(
            "SELECT token_hash, user_id, family_id, expires_at, revoked FROM refresh_tokens WHERE token_hash = ?",
        )
            .bind(tokenHash)
            .first<RefreshTokenRow>();

        if (!row) {
            return problemResponse(c, 401, "invalid-refresh-token", "Unauthorized", "Refresh token is invalid.");
        }
        if (row.revoked === 1) {
            await c.env.IDENTITY_DB.prepare("UPDATE refresh_tokens SET revoked = 1 WHERE family_id = ?").bind(row.family_id).run();
            return problemResponse(c, 401, "refresh-token-reused", "Unauthorized", "Refresh token reuse detected. Token family revoked.");
        }
        if (new Date(row.expires_at).getTime() <= Date.now()) {
            return problemResponse(c, 401, "refresh-token-expired", "Unauthorized", "Refresh token has expired.");
        }

        const user = await c.env.IDENTITY_DB.prepare("SELECT id, email, full_name, role, created_at FROM users WHERE id = ?")
            .bind(row.user_id)
            .first<UserRow>();
        if (!user) {
            return problemResponse(c, 401, "user-not-found", "Unauthorized", "User account no longer exists.");
        }

        await c.env.IDENTITY_DB.prepare("UPDATE refresh_tokens SET revoked = 1 WHERE token_hash = ? AND revoked = 0").bind(row.token_hash).run();
        const tokenPair = await issueTokenPair(c.env, user, row.family_id);
        return c.json(tokenPair, 200);
    });

    app.post("/api/v1/auth/logout", zValidator("json", logoutSchema, zodErrorHook), async (c) => {
        const { refresh_token } = c.req.valid("json");
        const tokenHash = await sha256Hex(refresh_token);
        await c.env.IDENTITY_DB.prepare("UPDATE refresh_tokens SET revoked = 1 WHERE token_hash = ?").bind(tokenHash).run();
        return c.body(null, 204);
    });

    return app;
}
