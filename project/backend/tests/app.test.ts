import { describe, expect, spyOn, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp, type Env } from "../src/index";
import { API_VERSION } from "../src/lib/version";
import { createMemoryKv, createTestD1 } from "./helpers/cf-mocks";

const migrationSql = readFileSync(join(import.meta.dir, "../migrations/0001_init.sql"), "utf8");

function makeEnv(overrides?: Partial<Env>): Env {
    return {
        DB: createTestD1(migrationSql),
        KV: createMemoryKv(),
        RATE_LIMITER: {
            async limit() {
                return { success: true };
            },
        },
        ALLOWED_ORIGIN: "*",
        ACCESS_TOKEN_TTL_SECONDS: "3600",
        REFRESH_TOKEN_TTL_SECONDS: "604800",
        ...overrides,
    };
}

function testApi(env = makeEnv()) {
    const app = createApp();
    return (path: string, init?: RequestInit) => app.request(path, init, env);
}

function json(method: string, body: unknown, headers?: HeadersInit): RequestInit {
    const requestHeaders = new Headers(headers);
    requestHeaders.set("content-type", "application/json");
    return { method, headers: requestHeaders, body: JSON.stringify(body) };
}

const fixturePassword = "local-fixture-password";

async function registerMember(api: ReturnType<typeof testApi>, email: string, password = fixturePassword) {
    const registration = await api("/api/v1/auth/register", json("POST", { email, password, full_name: "Test member" }));
    expect(registration.status).toBe(201);
    const login = await api("/api/v1/auth/login", json("POST", { email, password }));
    expect(login.status).toBe(200);
    const tokens = (await login.json()) as { access_token: string; refresh_token: string };
    return { authorization: `Bearer ${tokens.access_token}`, refreshToken: tokens.refresh_token };
}

async function createWorkspace(api: ReturnType<typeof testApi>, authorization: string) {
    const res = await api("/api/v1/workspaces", json("POST", { name: "Test workspace" }, { authorization }));
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: string }).id;
}

async function assignRole(api: ReturnType<typeof testApi>, workspaceId: string, owner: string, email: string, role: "EDITOR" | "VIEWER") {
    const res = await api(`/api/v1/workspaces/${workspaceId}/members`, json("POST", { email, role }, { authorization: owner }));
    expect(res.status).toBe(201);
}

function importText(headers: HeadersInit): RequestInit {
    const body = new FormData();
    body.set("file", new File(["Điều 1. Văn bản thử"], "fixture.txt"));
    body.set("title", "Imported fixture");
    body.set("kind", "DRAFT");
    return { method: "POST", body, headers };
}

describe("lexide-backend modular monolith", () => {
    test("document writes use membership roles in the requested workspace", async () => {
        const api = testApi();
        const owner = (await registerMember(api, "owner@example.test")).authorization;
        const editor = (await registerMember(api, "editor@example.test")).authorization;
        const viewer = (await registerMember(api, "viewer@example.test")).authorization;
        const outsider = (await registerMember(api, "outsider@example.test")).authorization;
        const workspaceId = await createWorkspace(api, owner);
        const secondWorkspaceId = await createWorkspace(api, owner);
        await assignRole(api, workspaceId, owner, "editor@example.test", "EDITOR");
        await assignRole(api, workspaceId, owner, "viewer@example.test", "VIEWER");
        await assignRole(api, secondWorkspaceId, owner, "viewer@example.test", "EDITOR");

        const documents = "/api/v1/documents";
        const fixture = { title: "Fixture", kind: "DRAFT", content: "Điều 1. Nội dung thử" };
        const ownerHeaders = { authorization: owner, "x-workspace-id": workspaceId };
        const seed = await api(documents, json("POST", fixture, ownerHeaders));
        expect(seed.status).toBe(201);
        const detail = `${documents}/${((await seed.json()) as { id: string }).id}`;
        const readPaths = [documents, detail, `${detail}/outline`, `${detail}/versions`];
        const readSnapshot = async () => Promise.all(readPaths.map(async (path) => {
            const res = await api(path, { headers: ownerHeaders });
            expect(res.status).toBe(200);
            return res.json();
        }));
        const original = await readSnapshot();

        for (const [authorization, readStatus] of [[viewer, 200], [outsider, 403]] as const) {
            const headers = { authorization, "x-workspace-id": workspaceId };
            for (const path of readPaths) expect((await api(path, { headers })).status).toBe(readStatus);
            for (const [path, init] of [
                [documents, json("POST", fixture, headers)],
                [`${documents}/import`, importText(headers)],
                [detail, json("PUT", { content: "Điều 1. Nội dung sửa" }, headers)],
                [detail, { method: "DELETE", headers }],
            ] as const) {
                const response = await api(path, init);
                expect(response.status).toBe(403);
                expect(await response.json()).toMatchObject({ code: "FORBIDDEN" });
            }
            expect(await readSnapshot()).toEqual(original);
        }

        for (const [authorization, id] of [[owner, workspaceId], [editor, workspaceId], [viewer, secondWorkspaceId]] as const) {
            const headers = { authorization, "x-workspace-id": id };
            const created = await api(documents, json("POST", fixture, headers));
            expect(created.status).toBe(201);
            const createdPath = `${documents}/${((await created.json()) as { id: string }).id}`;
            expect((await api(`${documents}/import`, importText(headers))).status).toBe(201);
            expect((await api(createdPath, json("PUT", { content: "Điều 1. Nội dung sửa" }, headers))).status).toBe(200);
            expect((await api(createdPath, { method: "DELETE", headers })).status).toBe(200);
        }
    });

    test("auth and workspace inputs and error precedence follow the contract", async () => {
        const api = testApi();
        const email = "validation-owner@example.test";
        const owner = await registerMember(api, email);
        const viewerEmail = "validation-viewer@example.test";
        const viewer = await registerMember(api, viewerEmail);
        const workspaceId = await createWorkspace(api, owner.authorization);
        await assignRole(api, workspaceId, owner.authorization, viewerEmail, "VIEWER");
        const memberPath = `/api/v1/workspaces/${workspaceId}/members`;
        const headers = { authorization: owner.authorization };
        const member = { email: viewerEmail, role: "VIEWER" };
        const withExtra = { ...member, unexpected: true };
        const malformed: RequestInit = { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: "{" };

        const requests: Array<[string, RequestInit, number, string]> = [
            ["/api/v1/auth/register", json("POST", { email, password: fixturePassword, full_name: "Test", unexpected: true }), 400, "VALIDATION_ERROR"],
            ["/api/v1/auth/login", json("POST", { email, password: fixturePassword, unexpected: true }), 400, "VALIDATION_ERROR"],
            ["/api/v1/auth/refresh", json("POST", { refresh_token: owner.refreshToken, unexpected: true }), 400, "VALIDATION_ERROR"],
            ["/api/v1/auth/logout", json("POST", { refresh_token: owner.refreshToken, unexpected: true }), 400, "VALIDATION_ERROR"],
            ["/api/v1/workspaces", json("POST", { name: "Test", unexpected: true }, headers), 400, "VALIDATION_ERROR"],
            [memberPath, json("POST", withExtra, headers), 400, "VALIDATION_ERROR"],
            ["/api/v1/workspaces/invalid", { headers }, 400, "INVALID_WORKSPACE_ID"],
            ["/api/v1/workspaces/invalid", { method: "DELETE", headers }, 400, "INVALID_WORKSPACE_ID"],
            ["/api/v1/workspaces/invalid/members", malformed, 400, "INVALID_WORKSPACE_ID"],
            ["/api/v1/auth/login", malformed, 400, "MALFORMED_JSON"],
            [memberPath, malformed, 400, "MALFORMED_JSON"],
            ["/api/v1/documents", { ...malformed, headers: { ...headers, "content-type": "application/json", "x-workspace-id": workspaceId } }, 400, "MALFORMED_JSON"],
            [memberPath, json("POST", withExtra), 401, "UNAUTHORIZED"],
            [memberPath, json("POST", withExtra, { authorization: viewer.authorization }), 403, "FORBIDDEN"],
            [memberPath, { ...malformed, headers: { authorization: viewer.authorization, "content-type": "application/json" } }, 403, "FORBIDDEN"],
        ];
        for (const [path, init, status, code] of requests) {
            const response = await api(path, init);
            expect(response.status).toBe(status);
            expect(response.headers.get("content-type")).toContain("application/problem+json");
            expect(await response.json()).toMatchObject({ code, status, correlation_id: response.headers.get("x-correlation-id") });
        }
    });

    test("register and login cap passwords at 128 Unicode code points", async () => {
        const api = testApi();
        const email = "unicode-password@example.test";
        const password = "🙂".repeat(128);
        await registerMember(api, email, password);
        const tooLong = `${password}🙂`;
        for (const [path, body] of [
            ["/api/v1/auth/register", { email: "over-limit@example.test", full_name: "Too long", password: tooLong }],
            ["/api/v1/auth/login", { email, password: tooLong }],
        ] as const) {
            const response = await api(path, json("POST", body));
            expect(response.status).toBe(400);
            expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR" });
        }
    });

    test("unexpected backend errors remain INTERNAL_ERROR", async () => {
        const api = testApi(makeEnv({ RATE_LIMITER: { async limit() { throw new Error("test dependency failure"); } } }));
        const response = await api("/api/v1/documents");
        expect(response.status).toBe(500);
        expect(await response.json()).toMatchObject({ code: "INTERNAL_ERROR" });
    });

    test("request logs correlate the final response without raw paths or credentials", async () => {
        const log = spyOn(console, "log").mockImplementation(() => {});
        try {
            const api = testApi();
            const owner = await registerMember(api, "log-owner@example.test");
            const viewerEmail = "log-viewer@example.test";
            const viewer = await registerMember(api, viewerEmail);

            async function inspect(request: () => Response | Promise<Response>, status: number, method: string, path: string, workspaceId: string | null) {
                const start = log.mock.calls.length;
                const response = await request();
                expect(response.status).toBe(status);
                const correlationId = response.headers.get("x-correlation-id");
                expect(correlationId).toBeTruthy();
                const completed = log.mock.calls.slice(start)
                    .map(([message]) => JSON.parse(String(message)))
                    .filter((entry) => entry.msg === "request completed");
                expect(completed).toHaveLength(1);
                const duration = completed[0].duration_ms;
                expect(typeof duration).toBe("number");
                expect(duration).toBeGreaterThanOrEqual(0);
                expect(completed[0]).toMatchObject({
                    correlation_id: correlationId, method, path, status, workspace_id: workspaceId,
                });
                if (status >= 400) {
                    expect(response.headers.get("content-type")).toContain("application/problem+json");
                    expect(await response.clone().json()).toMatchObject({
                        correlation_id: correlationId, status, code: expect.stringMatching(/^[A-Z][A-Z0-9_]*$/),
                    });
                }
                return correlationId;
            }

            const createStart = log.mock.calls.length;
            const workspaceId = await createWorkspace(api, owner.authorization);
            const createdLogs = log.mock.calls.slice(createStart).map(([message]) => JSON.parse(String(message)));
            expect(createdLogs).toHaveLength(1);
            expect(createdLogs[0]).toMatchObject({ path: "/api/v1/workspaces", workspace_id: workspaceId, status: 201 });
            await assignRole(api, workspaceId, owner.authorization, viewerEmail, "VIEWER");

            const documents = "/api/v1/documents";
            const workspacePath = "/api/v1/workspaces/:workspaceId";
            const fakeSecrets = ["test-path-secret", "test-unmatched-secret", "test-query-secret", "test-error-secret", "test-cookie-secret"];
            await inspect(() => api(`/api/v1/workspaces/${workspaceId}?ignored=${fakeSecrets[2]}`, {
                headers: { authorization: owner.authorization, cookie: `test=${fakeSecrets[4]}` },
            }), 200, "GET", workspacePath, workspaceId);
            await inspect(() => api(documents, json("POST", {}, { authorization: viewer.authorization, "x-workspace-id": workspaceId })),
                403, "POST", documents, workspaceId);
            await inspect(() => api(`/api/v1/workspaces/${fakeSecrets[0]}`, { headers: { authorization: owner.authorization } }),
                400, "GET", workspacePath, null);
            await inspect(() => api(`/route-is-absent/${fakeSecrets[1]}`), 404, "GET", "[unmatched]", null);
            await inspect(() => api(documents, { method: "OPTIONS", headers: { origin: "https://example.test" } }),
                204, "OPTIONS", "[unmatched]", null);
            const limited = testApi(makeEnv({ RATE_LIMITER: { async limit() { return { success: false }; } } }));
            await inspect(() => limited(documents), 429, "GET", documents, null);
            const failing = testApi(makeEnv({ RATE_LIMITER: { async limit() { throw new Error(fakeSecrets[3]); } } }));
            await inspect(() => failing(documents), 500, "GET", documents, null);

            const acceptedId = "a".repeat(128);
            const rejectedId = "b".repeat(129);
            expect(await inspect(() => api(documents, { headers: { "x-correlation-id": acceptedId } }),
                401, "GET", documents, null)).toBe(acceptedId);
            expect(await inspect(() => api(documents, { headers: { "x-correlation-id": rejectedId } }),
                401, "GET", documents, null)).toMatch(/^[0-9a-f-]{36}$/i);

            const output = JSON.stringify(log.mock.calls);
            for (const secret of [...fakeSecrets, fixturePassword, owner.authorization.slice(7), owner.refreshToken,
                viewer.authorization.slice(7), viewer.refreshToken, rejectedId]) {
                expect(output.includes(secret)).toBe(false);
            }
        } finally {
            log.mockRestore();
        }
    });

    test("CORS preflight returns 204 with Vary: Origin", async () => {
        const app = createApp();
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

    test("X-API-Version is set on success, error and CORS preflight responses", async () => {
        const api = testApi();
        const failing = testApi(makeEnv({ RATE_LIMITER: { async limit() { throw new Error("boom"); } } }));
        const cases: [Promise<Response>, number][] = [
            [api("/"), 200],
            [api("/api/v1/documents"), 401],
            [api("/internal/v1/secret"), 404],
            [failing("/api/v1/documents"), 500],
            [api("/api/v1/documents", {
                method: "OPTIONS",
                headers: { origin: "https://app.lexide.dev", "access-control-request-method": "GET" },
            }), 204],
        ];
        for (const [pending, status] of cases) {
            const res = await pending;
            expect(res.status).toBe(status);
            expect(res.headers.get("x-api-version")).toBe(API_VERSION);
        }
        const cors = await api("/", { headers: { origin: "https://app.lexide.dev" } });
        expect(cors.headers.get("access-control-expose-headers")).toContain("X-API-Version");
    });

    test("X-Correlation-Id is preserved across response and problem details", async () => {
        const app = createApp();
        const res = await app.fetch(
            new Request("http://localhost:8080/internal/v1/secret", {
                headers: { "X-Correlation-Id": "corr-abc-123" },
            }),
            makeEnv(),
        );
        expect(res.status).toBe(404);
        expect(res.headers.get("x-correlation-id")).toBe("corr-abc-123");
        expect(res.headers.get("content-type")).toContain("application/problem+json");
        const body = (await res.json()) as { correlation_id: string };
        expect(body.correlation_id).toBe("corr-abc-123");
    });

    test("rate limiter returns 429 with Retry-After and ProblemDetails", async () => {
        const app = createApp();
        const res = await app.fetch(
            new Request("http://localhost:8080/api/v1/auth/login", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ email: "a@b.com", password: "secret" }),
            }),
            makeEnv({
                RATE_LIMITER: {
                    async limit() {
                        return { success: false };
                    },
                },
            }),
        );
        expect(res.status).toBe(429);
        expect(res.headers.get("retry-after")).toBe("60");
        expect(res.headers.get("content-type")).toContain("application/problem+json");
    });

    test("healthz, ready, and JWKS endpoints work", async () => {
        const app = createApp();
        const env = makeEnv();

        const hRes = await app.fetch(new Request("http://localhost:8080/healthz"), env);
        expect(hRes.status).toBe(200);
        expect((await hRes.json()) as { service: string }).toMatchObject({ status: "ok", service: "lexide-backend" });

        const rRes = await app.fetch(new Request("http://localhost:8080/ready"), env);
        expect(rRes.status).toBe(200);
        expect((await rRes.json()) as { status: string }).toMatchObject({
            status: "ready",
            checks: { db: "ok", jwks: "ok" },
        });

        const jwksRes = await app.fetch(new Request("http://localhost:8080/.well-known/jwks.json"), env);
        expect(jwksRes.status).toBe(200);
        const jwks = (await jwksRes.json()) as { keys: Array<{ kty: string; alg: string }> };
        expect(jwks.keys.length).toBe(1);
        expect(jwks.keys[0]?.kty).toBe("RSA");
        expect(jwks.keys[0]?.alg).toBe("RS256");
    });

    test("auth lifecycle: register idempotency, login, /me, refresh rotation + reuse detection, logout", async () => {
        const app = createApp();
        const env = makeEnv();

        // Register with Idempotency-Key
        const reg1 = await app.fetch(
            new Request("http://localhost:8080/api/v1/auth/register", {
                method: "POST",
                headers: { "content-type": "application/json", "idempotency-key": "idem-1" },
                body: JSON.stringify({ email: "alice@lexide.vn", password: "Password123!", full_name: "Alice" }),
            }),
            env,
        );
        expect(reg1.status).toBe(201);
        const user1 = (await reg1.json()) as { id: string; email: string };

        // Replay returns same user
        const regReplay = await app.fetch(
            new Request("http://localhost:8080/api/v1/auth/register", {
                method: "POST",
                headers: { "content-type": "application/json", "idempotency-key": "idem-1" },
                body: JSON.stringify({ email: "alice@lexide.vn", password: "Password123!", full_name: "Alice" }),
            }),
            env,
        );
        expect(regReplay.status).toBe(201);
        expect(((await regReplay.json()) as { id: string }).id).toBe(user1.id);

        // Mismatched payload with same Idempotency-Key -> 409
        const regConflict = await app.fetch(
            new Request("http://localhost:8080/api/v1/auth/register", {
                method: "POST",
                headers: { "content-type": "application/json", "idempotency-key": "idem-1" },
                body: JSON.stringify({ email: "bob@lexide.vn", password: "Password123!", full_name: "Bob" }),
            }),
            env,
        );
        expect(regConflict.status).toBe(409);

        // Login
        const loginRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/auth/login", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ email: "alice@lexide.vn", password: "Password123!" }),
            }),
            env,
        );
        expect(loginRes.status).toBe(200);
        const loginBody = (await loginRes.json()) as { access_token: string; refresh_token: string };

        // GET /api/v1/auth/me
        const meRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/auth/me", {
                headers: { authorization: `Bearer ${loginBody.access_token}` },
            }),
            env,
        );
        expect(meRes.status).toBe(200);
        expect(((await meRes.json()) as { email: string }).email).toBe("alice@lexide.vn");

        // Refresh rotation
        const rotRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/auth/refresh", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ refresh_token: loginBody.refresh_token }),
            }),
            env,
        );
        expect(rotRes.status).toBe(200);
        const rotBody = (await rotRes.json()) as { refresh_token: string };

        // Reuse of old refresh token -> 401 and revokes family
        const reuseRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/auth/refresh", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ refresh_token: loginBody.refresh_token }),
            }),
            env,
        );
        expect(reuseRes.status).toBe(401);

        // Even the rotated token is now revoked due to family revocation
        const revokedRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/auth/refresh", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ refresh_token: rotBody.refresh_token }),
            }),
            env,
        );
        expect(revokedRes.status).toBe(401);

        // Logout returns 204
        const logoutRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/auth/logout", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ refresh_token: rotBody.refresh_token }),
            }),
            env,
        );
        expect(logoutRes.status).toBe(204);
    });

    test("workspaces & documents: CRUD, outline, versions, .docx import, cross-user 403", async () => {
        const app = createApp();
        const env = makeEnv();

        // Register Alice & Bob
        await app.fetch(
            new Request("http://localhost:8080/api/v1/auth/register", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ email: "alice@lexide.vn", password: "Password123!", full_name: "Alice" }),
            }),
            env,
        );
        await app.fetch(
            new Request("http://localhost:8080/api/v1/auth/register", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ email: "bob@lexide.vn", password: "Password123!", full_name: "Bob" }),
            }),
            env,
        );

        const aliceLogin = (await (await app.fetch(
            new Request("http://localhost:8080/api/v1/auth/login", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ email: "alice@lexide.vn", password: "Password123!" }),
            }),
            env,
        )).json()) as { access_token: string };

        const bobLogin = (await (await app.fetch(
            new Request("http://localhost:8080/api/v1/auth/login", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ email: "bob@lexide.vn", password: "Password123!" }),
            }),
            env,
        )).json()) as { access_token: string };

        // Alice creates workspace
        const wsRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/workspaces", {
                method: "POST",
                headers: { "content-type": "application/json", authorization: `Bearer ${aliceLogin.access_token}` },
                body: JSON.stringify({ name: "Alice Workspace" }),
            }),
            env,
        );
        expect(wsRes.status).toBe(201);
        const ws = (await wsRes.json()) as { id: string };

        // Bob cannot access Alice's workspace -> 403
        const bobDocList = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents", {
                headers: { authorization: `Bearer ${bobLogin.access_token}`, "x-workspace-id": ws.id },
            }),
            env,
        );
        expect(bobDocList.status).toBe(403);

        // Missing X-Workspace-Id -> 400
        const missingWs = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents", {
                headers: { authorization: `Bearer ${aliceLogin.access_token}` },
            }),
            env,
        );
        expect(missingWs.status).toBe(400);

        // Create document with Vietnamese outline
        const docRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents", {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    authorization: `Bearer ${aliceLogin.access_token}`,
                    "x-workspace-id": ws.id,
                    "idempotency-key": "doc-idem-1",
                },
                body: JSON.stringify({
                    title: "Luật Giao thông 2024",
                    kind: "CORPUS",
                    content: "Chương I\nQUY ĐỊNH CHUNG\nĐiều 1. Phạm vi\n1. Quy định chung.\na) Điểm a.",
                }),
            }),
            env,
        );
        expect(docRes.status).toBe(201);
        const doc = (await docRes.json()) as { id: string; version: number; outline: Array<{ kind: string }> };
        expect(doc.version).toBe(1);
        expect(doc.outline[0]?.kind).toBe("CHAPTER");

        // Update document -> version 2
        const updRes = await app.fetch(
            new Request(`http://localhost:8080/api/v1/documents/${doc.id}`, {
                method: "PUT",
                headers: {
                    "content-type": "application/json",
                    authorization: `Bearer ${aliceLogin.access_token}`,
                    "x-workspace-id": ws.id,
                },
                body: JSON.stringify({ content: "Điều 1. Phạm vi mới\n1. Nội dung mới." }),
            }),
            env,
        );
        expect(updRes.status).toBe(200);
        expect(((await updRes.json()) as { version: number }).version).toBe(2);

        // Versions list
        const verRes = await app.fetch(
            new Request(`http://localhost:8080/api/v1/documents/${doc.id}/versions`, {
                headers: { authorization: `Bearer ${aliceLogin.access_token}`, "x-workspace-id": ws.id },
            }),
            env,
        );
        expect(verRes.status).toBe(200);
        expect(((await verRes.json()) as { items: unknown[] }).items.length).toBe(2);

        // .docx multipart import
        const docxXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
                <w:body>
                    <w:p><w:r><w:t>Điều 1. Nhập từ DOCX</w:t></w:r></w:p>
                    <w:p><w:r><w:t>1. Nội dung khoản 1.</w:t></w:r></w:p>
                </w:body>
            </w:document>`;
        const docxBytes = zipSync({ "word/document.xml": strToU8(docxXml) });
        const form = new FormData();
        form.append("file", new File([new Uint8Array(docxBytes)], "sample.docx", {
            type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        }));
        form.append("title", "Văn bản DOCX");
        form.append("kind", "DRAFT");

        const importRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents/import", {
                method: "POST",
                headers: { authorization: `Bearer ${aliceLogin.access_token}`, "x-workspace-id": ws.id },
                body: form,
            }),
            env,
        );
        expect(importRes.status).toBe(201);
        const imported = (await importRes.json()) as { article_count: number };
        expect(imported.article_count).toBe(1);

        // Soft delete document -> 200, then GET -> 404
        const delDocRes = await app.fetch(
            new Request(`http://localhost:8080/api/v1/documents/${doc.id}`, {
                method: "DELETE",
                headers: { authorization: `Bearer ${aliceLogin.access_token}`, "x-workspace-id": ws.id },
            }),
            env,
        );
        expect(delDocRes.status).toBe(200);

        const getDeleted = await app.fetch(
            new Request(`http://localhost:8080/api/v1/documents/${doc.id}`, {
                headers: { authorization: `Bearer ${aliceLogin.access_token}`, "x-workspace-id": ws.id },
            }),
            env,
        );
        expect(getDeleted.status).toBe(404);

        // Delete workspace -> 204, subsequent access -> 403
        const delWsRes = await app.fetch(
            new Request(`http://localhost:8080/api/v1/workspaces/${ws.id}`, {
                method: "DELETE",
                headers: { authorization: `Bearer ${aliceLogin.access_token}` },
            }),
            env,
        );
        expect(delWsRes.status).toBe(204);

        const getWsAfterDel = await app.fetch(
            new Request(`http://localhost:8080/api/v1/workspaces/${ws.id}`, {
                headers: { authorization: `Bearer ${aliceLogin.access_token}` },
            }),
            env,
        );
        expect(getWsAfterDel.status).toBe(403);
    });
});
