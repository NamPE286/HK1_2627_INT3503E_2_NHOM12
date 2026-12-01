import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createIdentityApp, type Env } from "./index";

function createTestD1(migrationSql: string): D1Database {
    const db = new Database(":memory:");
    db.exec(migrationSql);

    const makeStmt = (sql: string, params: unknown[] = []): D1PreparedStatement => ({
        bind(...values: unknown[]) {
            return makeStmt(sql, values);
        },
        async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
            const row = db.query(sql).get(...(params as never[])) as Record<string, unknown> | null;
            if (!row) {
                return null;
            }
            return (col ? row[col] : row) as T;
        },
        async run() {
            db.query(sql).run(...(params as never[]));
            return { success: true, meta: {} } as D1Result;
        },
        async all<T = Record<string, unknown>>() {
            const results = db.query(sql).all(...(params as never[])) as T[];
            return { success: true, results, meta: {} } as D1Result<T>;
        },
        async raw() {
            return [] as never;
        },
    });

    return {
        prepare: (sql: string) => makeStmt(sql),
        async batch<T = unknown>(stmts: D1PreparedStatement[]): Promise<D1Result<T>[]> {
            const out: D1Result<T>[] = [];
            for (const stmt of stmts) {
                out.push((await stmt.run()) as D1Result<T>);
            }
            return out;
        },
        async dump() {
            return new ArrayBuffer(0);
        },
        async exec(query: string) {
            db.exec(query);
            return { count: 1, duration: 0 };
        },
        withSession() {
            throw new Error("not implemented");
        },
    } as unknown as D1Database;
}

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

describe("identity-service", () => {
    const migrationSql = readFileSync(join(import.meta.dir, "../migrations/0001_init.sql"), "utf8");

    function setup(): { app: ReturnType<typeof createIdentityApp>; env: Env; sentEvents: unknown[] } {
        const sentEvents: unknown[] = [];
        const env: Env = {
            SERVICE_NAME: "identity-service",
            ACCESS_TOKEN_TTL_SECONDS: "3600",
            REFRESH_TOKEN_TTL_SECONDS: "604800",
            IDENTITY_DB: createTestD1(migrationSql),
            IDENTITY_KV: createMemoryKv(),
            WORKSPACE_EVENTS_QUEUE: {
                async send(msg: unknown) {
                    sentEvents.push(msg);
                },
                async sendBatch() {},
            } as unknown as Queue<never>,
        };
        return { app: createIdentityApp(), env, sentEvents };
    }

    test("register, login, JWKS, refresh rotation with reuse detection, and workspace outbox", async () => {
        const { app, env, sentEvents } = setup();

        // 1. Register with idempotency
        const regReq = () => new Request("http://local/api/v1/auth/register", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "idempotency-key": "idem-reg-0001",
                "x-correlation-id": "corr-test-0001",
            },
            body: JSON.stringify({
                email: "drafter@gov.vn",
                password: "Password123!",
                full_name: "Nguyen Van A",
            }),
        });

        const reg1 = await app.fetch(regReq(), env);
        expect(reg1.status).toBe(201);
        expect(reg1.headers.get("x-correlation-id")).toBe("corr-test-0001");
        const user1 = (await reg1.json()) as { id: string; email: string };
        expect(user1.email).toBe("drafter@gov.vn");

        // Idempotent replay returns same user
        const reg2 = await app.fetch(regReq(), env);
        expect(reg2.status).toBe(201);
        const user2 = (await reg2.json()) as { id: string };
        expect(user2.id).toBe(user1.id);

        // Same key different payload -> 409 ProblemDetails
        const regConflict = await app.fetch(
            new Request("http://local/api/v1/auth/register", {
                method: "POST",
                headers: { "content-type": "application/json", "idempotency-key": "idem-reg-0001" },
                body: JSON.stringify({
                    email: "other@gov.vn",
                    password: "Password123!",
                    full_name: "Other User",
                }),
            }),
            env,
        );
        expect(regConflict.status).toBe(409);
        expect(regConflict.headers.get("content-type")).toContain("application/problem+json");

        // 2. Login issues RS256 JWT + opaque refresh token
        const loginRes = await app.fetch(
            new Request("http://local/api/v1/auth/login", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ email: "drafter@gov.vn", password: "Password123!" }),
            }),
            env,
        );
        expect(loginRes.status).toBe(200);
        const tokens = (await loginRes.json()) as { access_token: string; refresh_token: string; token_type: string };
        expect(tokens.token_type).toBe("Bearer");
        expect(tokens.access_token.split(".").length).toBe(3);

        // 3. JWKS exposes RS256 public key
        const jwksRes = await app.fetch(new Request("http://local/.well-known/jwks.json"), env);
        expect(jwksRes.status).toBe(200);
        const jwks = (await jwksRes.json()) as { keys: Array<{ alg: string; kty: string }> };
        expect(jwks.keys.length).toBe(1);
        expect(jwks.keys[0].alg).toBe("RS256");

        // 4. Refresh token rotation works, reusing rotated token revokes family
        const refRes = await app.fetch(
            new Request("http://local/api/v1/auth/refresh", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ refresh_token: tokens.refresh_token }),
            }),
            env,
        );
        expect(refRes.status).toBe(200);
        const rotated = (await refRes.json()) as { refresh_token: string; access_token: string };
        expect(rotated.refresh_token).not.toBe(tokens.refresh_token);

        // Reusing old refresh token -> 401 and revokes entire family including new token
        const reuseRes = await app.fetch(
            new Request("http://local/api/v1/auth/refresh", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ refresh_token: tokens.refresh_token }),
            }),
            env,
        );
        expect(reuseRes.status).toBe(401);

        const afterRevokeRes = await app.fetch(
            new Request("http://local/api/v1/auth/refresh", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ refresh_token: rotated.refresh_token }),
            }),
            env,
        );
        expect(afterRevokeRes.status).toBe(401);

        // 5. Create workspace emits workspace.created outbox event & authorizes member
        const wsRes = await app.fetch(
            new Request("http://local/api/v1/workspaces", {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    authorization: `Bearer ${rotated.access_token}`,
                },
                body: JSON.stringify({ name: "Giao thong 2026" }),
            }),
            env,
        );
        expect(wsRes.status).toBe(201);
        const ws = (await wsRes.json()) as { id: string; name: string };
        expect(sentEvents.length).toBe(1);

        const authzRes = await app.fetch(
            new Request(`http://local/internal/v1/workspaces/${ws.id}/authorize?user_id=${user1.id}`),
            env,
        );
        expect(authzRes.status).toBe(200);
        const authz = (await authzRes.json()) as { allowed: boolean; role: string };
        expect(authz.allowed).toBe(true);
        expect(authz.role).toBe("OWNER");
    });
});
