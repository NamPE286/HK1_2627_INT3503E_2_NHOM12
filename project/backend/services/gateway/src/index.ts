import { Hono, type Context } from "hono";
import type { ProblemDetails } from "../../../contracts/types";

export interface Env {
    SERVICE_NAME?: string;
    RATE_LIMIT_MAX_PER_MIN?: string;
    ALLOWED_ORIGIN?: string;
    FRONTEND_URL?: string;
    GATEWAY_KV: KVNamespace;
    IDENTITY: Fetcher;
    LIBRARY: Fetcher;
    ORCHESTRATOR: Fetcher;
}

interface JwkKey {
    kty: string;
    kid: string;
    use: string;
    alg: string;
    n: string;
    e: string;
}

interface VerifiedJwtClaims {
    sub: string;
    email: string;
    role: string;
    exp: number;
}

let totalRequests = 0;
let errorRequests = 0;
let totalLatencyMs = 0;

function logJson(level: "info" | "warn" | "error", correlationId: string, msg: string, extra?: Record<string, unknown>): void {
    console.log(JSON.stringify({
        ts: new Date().toISOString(),
        level,
        service: "gateway",
        correlation_id: correlationId,
        msg,
        ...extra,
    }));
}

function getCorrelationId(c: Context<{ Bindings: Env }>): string {
    return c.req.header("x-correlation-id") ?? crypto.randomUUID();
}

function corsHeadersFor(c: Context<{ Bindings: Env }>): Record<string, string> {
    const allowOrigin = c.env.ALLOWED_ORIGIN?.trim() || "*";
    return {
        "access-control-allow-origin": allowOrigin,
        "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
        "access-control-allow-headers": "Authorization, Content-Type, X-Workspace-Id, Idempotency-Key, X-Correlation-Id",
        "access-control-expose-headers": "X-Correlation-Id, Location, Retry-After",
        "access-control-max-age": "86400",
    };
}

function problemResponse(
    c: Context<{ Bindings: Env }>,
    status: number,
    slug: string,
    title: string,
    detail: string,
    extraHeaders?: Record<string, string>,
): Response {
    const correlationId = getCorrelationId(c);
    const body: ProblemDetails = {
        type: `https://lexide.local/problems/${slug}`,
        title,
        status,
        detail,
        instance: new URL(c.req.url).pathname,
        correlation_id: correlationId,
    };
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            "content-type": "application/problem+json; charset=utf-8",
            "x-correlation-id": correlationId,
            ...corsHeadersFor(c),
            ...(extraHeaders ?? {}),
        },
    });
}

function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) {
        out[i] = binary.charCodeAt(i);
    }
    return out;
}

async function fetchJwksCached(env: Env, correlationId: string, forceRefresh = false): Promise<JwkKey[]> {
    const cacheKey = "jwks:keys:v1";
    if (!forceRefresh) {
        const cached = await env.GATEWAY_KV.get<JwkKey[]>(cacheKey, "json");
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
    const body = (await res.json()) as { keys?: JwkKey[] };
    const keys = Array.isArray(body.keys) ? body.keys : [];
    if (keys.length > 0) {
        await env.GATEWAY_KV.put(cacheKey, JSON.stringify(keys), { expirationTtl: 300 });
    }
    return keys;
}

async function verifyBearerJwtViaJwks(env: Env, authHeader: string | undefined, correlationId: string): Promise<VerifiedJwtClaims | null> {
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return null;
    }
    const token = authHeader.slice(7).trim();
    const parts = token.split(".");
    if (parts.length !== 3) {
        return null;
    }

    const [encodedHeader, encodedPayload, encodedSig] = parts;
    let kid: string | undefined;
    try {
        const header = JSON.parse(new TextDecoder().decode(base64UrlDecode(encodedHeader))) as { kid?: string; alg?: string };
        if (header.alg !== "RS256") {
            return null;
        }
        kid = header.kid;
    } catch {
        return null;
    }

    let keys = await fetchJwksCached(env, correlationId, false);
    let jwk = keys.find((k) => !kid || k.kid === kid);
    if (!jwk) {
        keys = await fetchJwksCached(env, correlationId, true);
        jwk = keys.find((k) => !kid || k.kid === kid);
    }
    if (!jwk) {
        return null;
    }

    try {
        const publicKey = await crypto.subtle.importKey(
            "jwk",
            jwk,
            { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
            false,
            ["verify"],
        );
        const ok = await crypto.subtle.verify(
            "RSASSA-PKCS1-v1_5",
            publicKey,
            base64UrlDecode(encodedSig),
            new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`),
        );
        if (!ok) {
            return null;
        }
        const claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(encodedPayload))) as VerifiedJwtClaims;
        if (typeof claims.exp !== "number" || claims.exp <= Math.floor(Date.now() / 1000)) {
            return null;
        }
        return claims;
    } catch {
        return null;
    }
}

async function checkRateLimit(env: Env, clientKey: string): Promise<{ allowed: boolean; retryAfter: number }> {
    const limit = Number(env.RATE_LIMIT_MAX_PER_MIN ?? "300");
    const windowId = Math.floor(Date.now() / 60_000);
    const kvKey = `ratelimit:${clientKey}:${windowId}`;
    const raw = await env.GATEWAY_KV.get(kvKey);
    const count = raw ? Number(raw) : 0;

    if (count >= limit) {
        return { allowed: false, retryAfter: 60 - (Math.floor(Date.now() / 1000) % 60) };
    }

    await env.GATEWAY_KV.put(kvKey, String(count + 1), { expirationTtl: 90 });
    return { allowed: true, retryAfter: 0 };
}

async function proxyToBinding(
    c: Context<{ Bindings: Env }>,
    binding: Fetcher,
    serviceHost: string,
    correlationId: string,
    userClaims?: VerifiedJwtClaims,
): Promise<Response> {
    const incomingUrl = new URL(c.req.url);
    const targetUrl = `http://${serviceHost}${incomingUrl.pathname}${incomingUrl.search}`;

    const headers = new Headers(c.req.raw.headers);
    headers.set("x-correlation-id", correlationId);
    if (userClaims) {
        headers.set("x-user-id", userClaims.sub);
        headers.set("x-user-role", userClaims.role);
    }

    const method = c.req.method;
    const init: RequestInit = {
        method,
        headers,
    };
    if (method !== "GET" && method !== "HEAD") {
        init.body = c.req.raw.body;
    }

    const upstream = await binding.fetch(targetUrl, init);
    const respHeaders = new Headers(upstream.headers);
    respHeaders.set("x-correlation-id", correlationId);
    for (const [k, v] of Object.entries(corsHeadersFor(c))) {
        respHeaders.set(k, v);
    }
    return new Response(upstream.body, {
        status: upstream.status,
        headers: respHeaders,
    });
}

export function createGatewayApp(): Hono<{ Bindings: Env }> {
    const app = new Hono<{ Bindings: Env }>();

    app.use("*", async (c, next) => {
        const start = performance.now();
        const correlationId = getCorrelationId(c);
        c.header("X-Correlation-Id", correlationId);
        for (const [k, v] of Object.entries(corsHeadersFor(c))) {
            c.header(k, v);
        }

        if (c.req.method === "OPTIONS") {
            return new Response(null, {
                status: 204,
                headers: {
                    "x-correlation-id": correlationId,
                    ...corsHeadersFor(c),
                },
            });
        }

        const clientIp = c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for") ?? "local";
        const rl = await checkRateLimit(c.env, clientIp);
        if (!rl.allowed) {
            errorRequests += 1;
            return problemResponse(
                c,
                429,
                "rate-limit-exceeded",
                "Too Many Requests",
                "Gateway rate limit exceeded. Please retry later.",
                { "retry-after": String(rl.retryAfter) },
            );
        }

        await next();

        const durationMs = Number((performance.now() - start).toFixed(2));
        totalRequests += 1;
        totalLatencyMs += durationMs;
        if (c.res.status >= 400) {
            errorRequests += 1;
        }
        logJson("info", correlationId, "gateway request", {
            method: c.req.method,
            path: new URL(c.req.url).pathname,
            status: c.res.status,
            duration_ms: durationMs,
        });
    });

    app.get("/", (c) => c.json({
        service: "lexide-soa-gateway",
        version: "1.0.0",
        status: "ok",
        frontend_url: c.env.FRONTEND_URL ?? null,
    }));

    app.get("/healthz", (c) => c.json({ status: "ok", service: "gateway", version: "1.0.0" }));

    app.get("/ready", async (c) => {
        const correlationId = getCorrelationId(c);
        const checks: Record<string, string> = {};
        try {
            const keys = await fetchJwksCached(c.env, correlationId, false);
            checks.identity_jwks = keys.length > 0 ? "ok" : "empty";
            const libRes = await c.env.LIBRARY.fetch("http://library-service/healthz", { headers: { "x-correlation-id": correlationId } });
            checks.library = libRes.ok ? "ok" : "degraded";
            const orchRes = await c.env.ORCHESTRATOR.fetch("http://analysis-orchestrator/healthz", { headers: { "x-correlation-id": correlationId } });
            checks.orchestrator = orchRes.ok ? "ok" : "degraded";
            return c.json({ status: "ready", service: "gateway", checks });
        } catch (err) {
            return problemResponse(c, 503, "not-ready", "Service Unavailable", err instanceof Error ? err.message : "Downstream check failed");
        }
    });

    app.get("/metrics", (c) => c.json({
        service: "gateway",
        total_requests: totalRequests,
        error_requests: errorRequests,
        avg_latency_ms: totalRequests > 0 ? Number((totalLatencyMs / totalRequests).toFixed(2)) : 0,
    }));

    // Explicitly block any external attempt to access /internal/*
    app.all("/internal/*", (c) => problemResponse(c, 404, "not-found", "Not Found", "Route not exposed by gateway."));

    // Public identity endpoints (no Bearer required)
    app.get("/.well-known/jwks.json", (c) => proxyToBinding(c, c.env.IDENTITY, "identity-service", getCorrelationId(c)));
    app.all("/api/v1/auth/*", (c) => proxyToBinding(c, c.env.IDENTITY, "identity-service", getCorrelationId(c)));

    // Protected workspace management -> identity-service
    app.all("/api/v1/workspaces", async (c) => {
        const correlationId = getCorrelationId(c);
        const claims = await verifyBearerJwtViaJwks(c.env, c.req.header("authorization"), correlationId);
        if (!claims) {
            return problemResponse(c, 401, "unauthorized", "Unauthorized", "Valid RS256 Bearer token is required.");
        }
        return proxyToBinding(c, c.env.IDENTITY, "identity-service", correlationId, claims);
    });
    app.all("/api/v1/workspaces/*", async (c) => {
        const correlationId = getCorrelationId(c);
        const claims = await verifyBearerJwtViaJwks(c.env, c.req.header("authorization"), correlationId);
        if (!claims) {
            return problemResponse(c, 401, "unauthorized", "Unauthorized", "Valid RS256 Bearer token is required.");
        }
        return proxyToBinding(c, c.env.IDENTITY, "identity-service", correlationId, claims);
    });

    // Helper: authenticate JWT + verify workspace membership via identity-service
    async function verifyWorkspaceAccess(c: Context<{ Bindings: Env }>, correlationId: string): Promise<VerifiedJwtClaims | Response> {
        const claims = await verifyBearerJwtViaJwks(c.env, c.req.header("authorization"), correlationId);
        if (!claims) {
            return problemResponse(c, 401, "unauthorized", "Unauthorized", "Valid RS256 Bearer token is required.");
        }
        const workspaceId = c.req.header("x-workspace-id")?.trim();
        if (!workspaceId) {
            return problemResponse(c, 400, "missing-workspace", "Bad Request", "X-Workspace-Id header is required.");
        }

        const authzRes = await c.env.IDENTITY.fetch(
            `http://identity-service/internal/v1/workspaces/${encodeURIComponent(workspaceId)}/authorize?user_id=${encodeURIComponent(claims.sub)}`,
            { headers: { "x-correlation-id": correlationId } },
        );
        if (!authzRes.ok) {
            return problemResponse(c, 403, "forbidden", "Forbidden", "Unable to authorize workspace membership.");
        }
        const authz = (await authzRes.json()) as { allowed?: boolean };
        if (!authz.allowed) {
            return problemResponse(c, 403, "forbidden", "Forbidden", "Caller is not a member of the requested workspace.");
        }

        return claims;
    }

    // Library routes -> library-service
    app.all("/api/v1/documents", async (c) => {
        const correlationId = getCorrelationId(c);
        const auth = await verifyWorkspaceAccess(c, correlationId);
        if (auth instanceof Response) {
            return auth;
        }
        return proxyToBinding(c, c.env.LIBRARY, "library-service", correlationId, auth);
    });
    app.all("/api/v1/documents/*", async (c) => {
        const correlationId = getCorrelationId(c);
        const auth = await verifyWorkspaceAccess(c, correlationId);
        if (auth instanceof Response) {
            return auth;
        }
        return proxyToBinding(c, c.env.LIBRARY, "library-service", correlationId, auth);
    });

    // Lint routes -> analysis-orchestrator
    app.all("/api/v1/lint", async (c) => {
        const correlationId = getCorrelationId(c);
        const auth = await verifyWorkspaceAccess(c, correlationId);
        if (auth instanceof Response) {
            return auth;
        }
        return proxyToBinding(c, c.env.ORCHESTRATOR, "analysis-orchestrator", correlationId, auth);
    });
    app.all("/api/v1/lint/*", async (c) => {
        const correlationId = getCorrelationId(c);
        const auth = await verifyWorkspaceAccess(c, correlationId);
        if (auth instanceof Response) {
            return auth;
        }
        return proxyToBinding(c, c.env.ORCHESTRATOR, "analysis-orchestrator", correlationId, auth);
    });

    app.notFound((c) => problemResponse(c, 404, "not-found", "Not Found", `No gateway route matches ${new URL(c.req.url).pathname}.`));

    app.onError((err, c) => {
        logJson("error", getCorrelationId(c), "gateway error", { error: err.message });
        return problemResponse(c, 500, "internal-error", "Internal Server Error", "Unexpected gateway error.");
    });

    return app;
}

const app = createGatewayApp();

export default {
    fetch: app.fetch,
};
