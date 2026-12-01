import type { Context } from "hono";
import {
    generateOpaqueRefreshToken,
    hashPassword,
    signRs256Jwt,
    timingSafeEqualStrings,
} from "../lib/crypto";
import { sha256Hex } from "../lib/hash";
import { findIdempotency } from "../models/idempotency.model";
import {
    createRefreshToken,
    findRefreshTokenByHash,
    revokeActiveRefreshTokenByHash,
    revokeRefreshTokenByHash,
    revokeRefreshTokenFamily,
} from "../models/refresh-token.model";
import { getOrCreateJwks } from "../models/system.model";
import { createUser, findUserByEmail, findUserById, findUserIdByEmail, type UserPublicRow } from "../models/user.model";
import type { AppEnv, Env } from "../types";
import type { LoginInput, LogoutInput, RefreshInput, RegisterInput } from "../validators/auth.validator";
import { formatUserProfile, renderTokenPair, renderUserProfile } from "../views/auth.view";
import { renderCachedJson } from "../views/common.view";
import { problemResponse } from "../views/problem.view";
import { renderJwks } from "../views/system.view";

async function issueTokenPair(env: Env, user: UserPublicRow, familyId: string) {
    const accessTtl = Number(env.ACCESS_TOKEN_TTL_SECONDS ?? "3600");
    const refreshTtl = Number(env.REFRESH_TOKEN_TTL_SECONDS ?? "604800");
    const accessToken = await signRs256Jwt(env.KV, { sub: user.id, email: user.email, role: user.role }, accessTtl);
    const refreshToken = generateOpaqueRefreshToken();
    const refreshHash = await sha256Hex(refreshToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + refreshTtl * 1000).toISOString();

    await createRefreshToken(env.DB, {
        token_hash: refreshHash,
        family_id: familyId,
        user_id: user.id,
        expires_at: expiresAt,
        created_at: now.toISOString(),
    });

    return { accessToken, refreshToken, expiresIn: accessTtl, user };
}

export const AuthController = {
    async getJwks(c: Context<AppEnv>): Promise<Response> {
        const keys = await getOrCreateJwks(c.env.KV);
        return renderJwks(c, keys.publicJwk);
    },

    async register(c: Context<AppEnv>, body: RegisterInput): Promise<Response> {
        const { email, password, full_name } = body;
        const idemKey = c.req.header("idempotency-key")?.trim();
        const scope = "POST:/api/v1/auth/register";
        const payloadHash = await sha256Hex(`${email}:${full_name}`);

        if (idemKey) {
            const cached = await findIdempotency(c.env.DB, scope, idemKey);
            if (cached) {
                if (cached.payload_hash !== payloadHash) {
                    return problemResponse(
                        c,
                        409,
                        "idempotency-conflict",
                        "Conflict",
                        "Idempotency-Key reused with a different payload.",
                    );
                }
                return renderCachedJson(c, cached.response_body, cached.status_code);
            }
        }

        const existingId = await findUserIdByEmail(c.env.DB, email);
        if (existingId) {
            return problemResponse(c, 409, "email-exists", "Conflict", "An account with this email already exists.");
        }

        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const { hashHex, saltHex } = await hashPassword(password);
        const userRecord = {
            id,
            email,
            password_hash: hashHex,
            password_salt: saltHex,
            full_name,
            role: "DRAFTER",
            created_at: now,
        };
        const userProfile = formatUserProfile(userRecord);

        await createUser(
            c.env.DB,
            userRecord,
            idemKey
                ? {
                    scope,
                    idem_key: idemKey,
                    payload_hash: payloadHash,
                    status_code: 201,
                    response_body: JSON.stringify(userProfile),
                    created_at: now,
                }
                : undefined,
        );

        return renderUserProfile(c, userRecord, 201, "/api/v1/auth/me");
    },

    async login(c: Context<AppEnv>, body: LoginInput): Promise<Response> {
        const { email, password } = body;
        const user = await findUserByEmail(c.env.DB, email);
        if (!user) {
            return problemResponse(c, 401, "invalid-credentials", "Unauthorized", "Invalid email or password.");
        }

        const { hashHex } = await hashPassword(password, user.password_salt);
        if (!timingSafeEqualStrings(hashHex, user.password_hash)) {
            return problemResponse(c, 401, "invalid-credentials", "Unauthorized", "Invalid email or password.");
        }

        const tokenPair = await issueTokenPair(c.env, user, crypto.randomUUID());
        return renderTokenPair(c, tokenPair);
    },

    async refresh(c: Context<AppEnv>, body: RefreshInput): Promise<Response> {
        const tokenHash = await sha256Hex(body.refresh_token);
        const row = await findRefreshTokenByHash(c.env.DB, tokenHash);

        if (!row) {
            return problemResponse(c, 401, "invalid-refresh-token", "Unauthorized", "Refresh token is invalid.");
        }
        if (row.revoked === 1) {
            await revokeRefreshTokenFamily(c.env.DB, row.family_id);
            return problemResponse(
                c,
                401,
                "refresh-token-reused",
                "Unauthorized",
                "Refresh token reuse detected. Token family revoked.",
            );
        }
        if (new Date(row.expires_at).getTime() <= Date.now()) {
            return problemResponse(c, 401, "refresh-token-expired", "Unauthorized", "Refresh token has expired.");
        }

        const user = await findUserById(c.env.DB, row.user_id);
        if (!user) {
            return problemResponse(c, 401, "user-not-found", "Unauthorized", "User account no longer exists.");
        }

        await revokeActiveRefreshTokenByHash(c.env.DB, row.token_hash);
        const tokenPair = await issueTokenPair(c.env, user, row.family_id);
        return renderTokenPair(c, tokenPair);
    },

    async logout(c: Context<AppEnv>, body: LogoutInput): Promise<Response> {
        const tokenHash = await sha256Hex(body.refresh_token);
        await revokeRefreshTokenByHash(c.env.DB, tokenHash);
        return c.body(null, 204);
    },

    async me(c: Context<AppEnv>): Promise<Response> {
        const claims = c.get("claims")!;
        const user = await findUserById(c.env.DB, claims.sub);
        if (!user) {
            return problemResponse(c, 401, "user-not-found", "Unauthorized", "User account no longer exists.");
        }
        return renderUserProfile(c, user, 200);
    },
};
