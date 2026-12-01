import { describe, expect, test } from "bun:test";
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { createGatewayApp, type Env } from "./index";

function createMemoryKv(): KVNamespace {
    const store = new Map<string, string>();
    return {
        async get(key: string, type?: string) {
            const raw = store.get(key) ?? null;
            if (raw === null) return null;
            return type === "json" ? JSON.parse(raw) : raw;
        },
        async put(key: string, value: string) {
            store.set(key, value);
        },
        async delete(key: string) {
            store.delete(key);
        },
        async list() {
            return { keys: [], list_complete: true, cacheStatus: null };
        },
        async getWithMetadata() {
            return { value: null, metadata: null, cacheStatus: null };
        },
    } as unknown as KVNamespace;
}

function makeEnv(overrides?: Partial<Env>): Env {
    return {
        GATEWAY_KV: createMemoryKv(),
        IDENTITY: {
            async fetch(input: RequestInfo | URL) {
                const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
                if (url.includes("/.well-known/jwks.json")) {
                    return new Response(JSON.stringify({ keys: [] }), { status: 200, headers: { "content-type": "application/json" } });
                }
                return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
            },
        } as unknown as Fetcher,
        LIBRARY: {
            async fetch() {
                return new Response(JSON.stringify({ status: "ok" }), { status: 200, headers: { "content-type": "application/json" } });
            },
        } as unknown as Fetcher,
        ...overrides,
    };
}

async function makeSignedJwt(kid = "test-kid-1") {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwk: JWK = { ...(await exportJWK(publicKey)), kid, use: "sig", alg: "RS256" };
    const token = await new SignJWT({ email: "alice@lexide.dev", role: "member" })
        .setProtectedHeader({ alg: "RS256", kid })
        .setSubject("user-123")
        .setIssuer("lexide-identity-service")
        .setExpirationTime("5m")
        .sign(privateKey);
    return { jwk, token };
}

describe("gateway", () => {
    test("CORS preflight returns 204 with Vary: Origin", async () => {
        const app = createGatewayApp();
        const res = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents", {
                method: "OPTIONS",
                headers: { Origin: "https://app.lexide.dev" },
            }),
            makeEnv({ ALLOWED_ORIGIN: "https://app.lexide.dev" }),
        );
        expect(res.status).toBe(204);
        expect(res.headers.get("access-control-allow-origin")).toBe("https://app.lexide.dev");
        expect(res.headers.get("vary")).toContain("Origin");
    });

    test("X-Correlation-Id is preserved across response and problem details", async () => {
        const app = createGatewayApp();
        const res = await app.fetch(
            new Request("http://localhost:8080/internal/v1/secret", {
                headers: { "X-Correlation-Id": "corr-abc-123" },
            }),
            makeEnv(),
        );
        expect(res.status).toBe(404);
        expect(res.headers.get("x-correlation-id")).toBe("corr-abc-123");
        const body = (await res.json()) as { correlation_id: string };
        expect(body.correlation_id).toBe("corr-abc-123");
    });

    test("blocks /internal/* routes with 404 problem+json", async () => {
        const app = createGatewayApp();
        const res = await app.fetch(new Request("http://localhost:8080/internal/v1/documents"), makeEnv());
        expect(res.status).toBe(404);
        expect(res.headers.get("content-type")).toContain("application/problem+json");
    });

    test("verifies real RS256 JWT via jose and rejects missing/invalid tokens", async () => {
        const app = createGatewayApp();
        const { jwk, token } = await makeSignedJwt();
        const env = makeEnv({
            IDENTITY: {
                async fetch(input: RequestInfo | URL) {
                    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
                    if (url.includes("/.well-known/jwks.json")) {
                        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { "content-type": "application/json" } });
                    }
                    return new Response(JSON.stringify({ workspaces: [] }), { status: 200, headers: { "content-type": "application/json" } });
                },
            } as unknown as Fetcher,
        });

        const unauth = await app.fetch(new Request("http://localhost:8080/api/v1/workspaces/ws-1"), env);
        expect(unauth.status).toBe(401);

        const ok = await app.fetch(
            new Request("http://localhost:8080/api/v1/workspaces/ws-1", {
                headers: { Authorization: `Bearer ${token}` },
            }),
            env,
        );
        expect(ok.status).toBe(200);
    });

    test("strips spoofed identity headers on public routes", async () => {
        const app = createGatewayApp();
        let capturedHeaders: Headers | null = null;
        const env = makeEnv({
            IDENTITY: {
                async fetch(_input: RequestInfo | URL, init?: RequestInit) {
                    capturedHeaders = new Headers(init?.headers);
                    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
                },
            } as unknown as Fetcher,
        });

        const res = await app.fetch(
            new Request("http://localhost:8080/api/v1/auth/login", {
                method: "POST",
                headers: {
                    "x-user-id": "spoofed-user",
                    "x-user-role": "admin",
                    "x-workspace-role": "owner",
                },
            }),
            env,
        );
        expect(res.status).toBe(200);
        expect(capturedHeaders).not.toBeNull();
        expect(capturedHeaders!.get("x-user-id")).toBeNull();
        expect(capturedHeaders!.get("x-user-role")).toBeNull();
        expect(capturedHeaders!.get("x-workspace-role")).toBeNull();
    });

    test("enforces workspace authz (400, 403, 503, 200)", async () => {
        const app = createGatewayApp();
        const { jwk, token } = await makeSignedJwt();
        let authzMode: "allow" | "deny" | "error" = "allow";
        let forwardedRole: string | null = null;

        const env = makeEnv({
            IDENTITY: {
                async fetch(input: RequestInfo | URL) {
                    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
                    if (url.includes("/.well-known/jwks.json")) {
                        return new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { "content-type": "application/json" } });
                    }
                    if (url.includes("/authorize")) {
                        if (authzMode === "error") return new Response("err", { status: 500 });
                        if (authzMode === "deny") return new Response(JSON.stringify({ allowed: false }), { status: 200 });
                        return new Response(JSON.stringify({ allowed: true, role: "editor" }), { status: 200 });
                    }
                    return new Response("ok", { status: 200 });
                },
            } as unknown as Fetcher,
            LIBRARY: {
                async fetch(_input: RequestInfo | URL, init?: RequestInit) {
                    forwardedRole = new Headers(init?.headers).get("x-workspace-role");
                    return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { "content-type": "application/json" } });
                },
            } as unknown as Fetcher,
        });

        const missingWs = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents/1", { headers: { Authorization: `Bearer ${token}` } }),
            env,
        );
        expect(missingWs.status).toBe(400);

        authzMode = "deny";
        const forbidden = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents/1", {
                headers: { Authorization: `Bearer ${token}`, "X-Workspace-Id": "ws-1" },
            }),
            env,
        );
        expect(forbidden.status).toBe(403);

        authzMode = "error";
        const unavailable = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents/1", {
                headers: { Authorization: `Bearer ${token}`, "X-Workspace-Id": "ws-1" },
            }),
            env,
        );
        expect(unavailable.status).toBe(503);

        authzMode = "allow";
        const allowed = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents/1", {
                headers: { Authorization: `Bearer ${token}`, "X-Workspace-Id": "ws-1" },
            }),
            env,
        );
        expect(allowed.status).toBe(200);
        expect(forwardedRole).toBe("editor");
    });

    test("/ready returns 503 when degraded and 200 when healthy", async () => {
        const app = createGatewayApp();
        const degraded = await app.fetch(new Request("http://localhost:8080/ready"), makeEnv());
        expect(degraded.status).toBe(503);

        const { jwk } = await makeSignedJwt();
        const healthyEnv = makeEnv({
            IDENTITY: {
                async fetch() {
                    return new Response(JSON.stringify({ keys: [jwk] }), { status: 200 });
                },
            } as unknown as Fetcher,
        });
        const ready = await app.fetch(new Request("http://localhost:8080/ready"), healthyEnv);
        expect(ready.status).toBe(200);
    });

    test("RATE_LIMITER returns 429 on /api/* while /healthz stays 200", async () => {
        const app = createGatewayApp();
        const env = makeEnv({
            RATE_LIMITER: {
                async limit() {
                    return { success: false };
                },
            } as unknown as RateLimit,
        });

        const apiRes = await app.fetch(new Request("http://localhost:8080/api/v1/auth/login", { method: "POST" }), env);
        expect(apiRes.status).toBe(429);
        expect(apiRes.headers.get("retry-after")).toBe("60");

        const healthRes = await app.fetch(new Request("http://localhost:8080/healthz"), env);
        expect(healthRes.status).toBe(200);
    });
});
