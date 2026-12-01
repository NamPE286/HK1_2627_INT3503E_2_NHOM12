import { describe, expect, test } from "bun:test";
import { createGatewayApp, type Env } from "./index";

function createMemoryKv(): KVNamespace {
    const store = new Map<string, string>();
    return {
        async get(key: string, type?: string) {
            const raw = store.get(key) ?? null;
            if (raw === null) {
                return null;
            }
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

describe("gateway", () => {
    function makeEnv(rateLimit = "100"): Env {
        return {
            SERVICE_NAME: "gateway",
            RATE_LIMIT_MAX_PER_MIN: rateLimit,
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
            ORCHESTRATOR: {
                async fetch() {
                    return new Response(JSON.stringify({ status: "ok" }), { status: 200, headers: { "content-type": "application/json" } });
                },
            } as unknown as Fetcher,
        };
    }

    test("blocks /internal/* routes, enforces 401 on protected routes, handles CORS OPTIONS 204, serves root JSON, and enforces rate limit", async () => {
        const app = createGatewayApp();
        const env = makeEnv("6");

        const optRes = await app.fetch(new Request("http://localhost:8080/api/v1/lint", { method: "OPTIONS" }), env);
        expect(optRes.status).toBe(204);
        expect(optRes.headers.get("access-control-allow-origin")).toBe("*");

        const rootRes = await app.fetch(new Request("http://localhost:8080/"), env);
        expect(rootRes.status).toBe(200);
        const rootBody = (await rootRes.json()) as { service: string; status: string };
        expect(rootBody.service).toBe("lexide-soa-gateway");
        expect(rootBody.status).toBe("ok");

        const internalRes = await app.fetch(new Request("http://localhost:8080/internal/v1/lint/static"), env);
        expect(internalRes.status).toBe(404);
        expect(internalRes.headers.get("content-type")).toContain("application/problem+json");

        const unauthRes = await app.fetch(new Request("http://localhost:8080/api/v1/lint", { method: "POST" }), env);
        expect(unauthRes.status).toBe(401);
        expect(unauthRes.headers.get("x-correlation-id")).toBeTruthy();

        // Exhaust remaining requests in 6 req/min rate limit window
        await app.fetch(new Request("http://localhost:8080/healthz"), env);
        await app.fetch(new Request("http://localhost:8080/healthz"), env);
        await app.fetch(new Request("http://localhost:8080/healthz"), env);
        const limitedRes = await app.fetch(new Request("http://localhost:8080/healthz"), env);
        expect(limitedRes.status).toBe(429);
        expect(limitedRes.headers.get("retry-after")).toBeTruthy();
    });
});
