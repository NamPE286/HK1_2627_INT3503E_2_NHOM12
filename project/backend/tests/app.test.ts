import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp, type Env } from "../src/index";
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

describe("lexide-backend modular monolith", () => {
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
