import { createLocalJWKSet, jwtVerify, type JSONWebKeySet, type JWK } from "jose";
import type { Env, VerifiedJwtClaims } from "../types";

const JWKS_CACHE_KEY = "jwks:keys:v1";
const JWKS_TTL_SECONDS = 300;
const FORCE_REFRESH_COOLDOWN_MS = 30_000;

let lastForcedRefreshAt = 0;

export async function fetchJwksCached(env: Env, correlationId: string, forceRefresh = false): Promise<JWK[]> {
    if (!forceRefresh) {
        const cached = await env.GATEWAY_KV.get<JWK[]>(JWKS_CACHE_KEY, "json");
        if (Array.isArray(cached) && cached.length > 0) {
            return cached;
        }
    }

    const res = await env.IDENTITY.fetch("http://identity-service/.well-known/jwks.json", {
        headers: { "x-correlation-id": correlationId },
    });
    if (!res.ok) {
        return [];
    }

    const body = (await res.json()) as Partial<JSONWebKeySet>;
    const keys = Array.isArray(body.keys) ? body.keys : [];
    if (keys.length > 0) {
        await env.GATEWAY_KV.put(JWKS_CACHE_KEY, JSON.stringify(keys), { expirationTtl: JWKS_TTL_SECONDS });
    }
    return keys;
}

async function verifyWithKeys(token: string, keys: JWK[]): Promise<VerifiedJwtClaims | null> {
    if (keys.length === 0) {
        return null;
    }
    const jwks = createLocalJWKSet({ keys });
    const { payload } = await jwtVerify(token, jwks, {
        algorithms: ["RS256"],
        issuer: "lexide-identity-service",
    });

    if (
        typeof payload.sub !== "string" ||
        typeof payload.email !== "string" ||
        typeof payload.role !== "string" ||
        typeof payload.exp !== "number"
    ) {
        return null;
    }

    return {
        sub: payload.sub,
        email: payload.email,
        role: payload.role,
        exp: payload.exp,
    };
}

export async function verifyBearerJwtViaJwks(
    env: Env,
    authHeader: string | undefined,
    correlationId: string,
): Promise<VerifiedJwtClaims | null> {
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return null;
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
        return null;
    }

    const keys = await fetchJwksCached(env, correlationId, false);
    try {
        return await verifyWithKeys(token, keys);
    } catch {
        const now = Date.now();
        if (now - lastForcedRefreshAt < FORCE_REFRESH_COOLDOWN_MS) {
            return null;
        }
        lastForcedRefreshAt = now;
        const refreshed = await fetchJwksCached(env, correlationId, true);
        try {
            return await verifyWithKeys(token, refreshed);
        } catch {
            return null;
        }
    }
}
