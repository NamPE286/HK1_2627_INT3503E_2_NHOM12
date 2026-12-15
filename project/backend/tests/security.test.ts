/**
 * Week 15 — Security review test suite.
 * Each describe block maps to a section of docs/SECURITY-REVIEW.md:
 *   S1 Authentication · S2 Authorization (IDOR / cross-tenant) · S3 Input validation
 *   S4 Sensitive data exposure · S5 Rate limiting
 */
import { describe, expect, test } from "bun:test";
import { SignJWT, importJWK } from "jose";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp, type Env } from "../src/index";
import { getOrCreateRsaKeyPair } from "../src/lib/crypto";
import { createMemoryKv, createTestD1 } from "./helpers/cf-mocks";

const migrationSql = readFileSync(join(import.meta.dir, "../migrations/0001_init.sql"), "utf8");
const PASSWORD = "local-fixture-password";

function makeEnv(overrides?: Partial<Env>): Env {
    return {
        DB: createTestD1(migrationSql),
        KV: createMemoryKv(),
        RATE_LIMITER: { async limit() { return { success: true }; } },
        ALLOWED_ORIGIN: "*",
        ACCESS_TOKEN_TTL_SECONDS: "3600",
        REFRESH_TOKEN_TTL_SECONDS: "604800",
        ...overrides,
    };
}

function harness(env = makeEnv()) {
    const app = createApp();
    const api = (path: string, init?: RequestInit) => app.request(path, init, env);
    return { api, env };
}
type Api = ReturnType<typeof harness>["api"];

function json(method: string, body: unknown, headers?: HeadersInit): RequestInit {
    const h = new Headers(headers);
    h.set("content-type", "application/json");
    return { method, headers: h, body: JSON.stringify(body) };
}

async function login(api: Api, email: string) {
    expect((await api("/api/v1/auth/register", json("POST", { email, password: PASSWORD, full_name: "Sec test" }))).status).toBe(201);
    const res = await api("/api/v1/auth/login", json("POST", { email, password: PASSWORD }));
    expect(res.status).toBe(200);
    const t = (await res.json()) as { access_token: string; refresh_token: string };
    return { auth: `Bearer ${t.access_token}`, token: t.access_token, refresh: t.refresh_token };
}

async function newWorkspace(api: Api, auth: string) {
    const res = await api("/api/v1/workspaces", json("POST", { name: "Sec workspace" }, { authorization: auth }));
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: string }).id;
}

async function newDocument(api: Api, auth: string, workspaceId: string) {
    const res = await api(
        "/api/v1/documents",
        json("POST", { title: "Secret draft", kind: "DRAFT", content: "Điều 1. Nội dung mật" }, { authorization: auth, "x-workspace-id": workspaceId }),
    );
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: string }).id;
}

async function expectProblem(res: Response, status: number, code: string) {
    expect(res.status).toBe(status);
    expect(res.headers.get("content-type")).toContain("application/problem+json");
    expect(await res.json()).toMatchObject({ code });
}

describe("S1 Authentication", () => {
    test("missing, malformed and non-Bearer Authorization headers are rejected with 401", async () => {
        const { api } = harness();
        for (const authorization of [undefined, "", "Bearer", "Basic dXNlcjpwYXNz", "Token abc", "Bearer a b"]) {
            const headers: Record<string, string> = {};
            if (authorization !== undefined) headers.authorization = authorization;
            await expectProblem(await api("/api/v1/auth/me", { headers }), 401, "UNAUTHORIZED");
        }
    });

    test("tampered payload (privilege escalation attempt) fails signature check", async () => {
        const { api } = harness();
        const { token } = await login(api, "alice@sec.test");
        const [h, p, s] = token.split(".");
        const payload = JSON.parse(Buffer.from(p!, "base64url").toString());
        payload.role = "ADMIN";
        payload.sub = "00000000-0000-4000-8000-000000000000";
        const forged = `${h}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${s}`;
        await expectProblem(await api("/api/v1/auth/me", { headers: { authorization: `Bearer ${forged}` } }), 401, "UNAUTHORIZED");
    });

    test("alg=none and HS256 tokens are refused (algorithm confusion)", async () => {
        const { api } = harness();
        await login(api, "alice@sec.test");
        const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
        const claims = { sub: "x", email: "alice@sec.test", role: "USER", iss: "lexide-backend", exp: 9999999999 };
        const none = `${enc({ alg: "none", typ: "JWT" })}.${enc(claims)}.`;
        const hs256 = await new SignJWT(claims).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode("guessable-secret"));
        for (const t of [none, hs256]) {
            await expectProblem(await api("/api/v1/auth/me", { headers: { authorization: `Bearer ${t}` } }), 401, "UNAUTHORIZED");
        }
    });

    test("expired token signed with the real server key is rejected", async () => {
        const { api, env } = harness();
        const { token } = await login(api, "alice@sec.test");
        const claims = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString());
        const keys = await getOrCreateRsaKeyPair(env.KV);
        const key = await importJWK(keys.privateJwk, "RS256");
        const now = Math.floor(Date.now() / 1000);
        const expired = await new SignJWT({ email: claims.email, role: claims.role })
            .setProtectedHeader({ alg: "RS256", typ: "JWT", kid: keys.kid })
            .setSubject(claims.sub).setIssuer(claims.iss)
            .setIssuedAt(now - 7200).setExpirationTime(now - 3600)
            .sign(key);
        await expectProblem(await api("/api/v1/auth/me", { headers: { authorization: `Bearer ${expired}` } }), 401, "UNAUTHORIZED");
    });

    test("wrong password and unknown e-mail return the same 401 (no user enumeration)", async () => {
        const { api } = harness();
        await login(api, "alice@sec.test");
        const wrongPw = await api("/api/v1/auth/login", json("POST", { email: "alice@sec.test", password: "wrong-password-1" }));
        const noUser = await api("/api/v1/auth/login", json("POST", { email: "ghost@sec.test", password: "wrong-password-1" }));
        expect(wrongPw.status).toBe(401);
        expect(noUser.status).toBe(401);
        const a = (await wrongPw.json()) as { code: string; detail: string };
        const b = (await noUser.json()) as { code: string; detail: string };
        expect(a.code).toBe(b.code);
        expect(a.detail).toBe(b.detail);
    });

    test("refresh token cannot be reused after logout", async () => {
        const { api } = harness();
        const { refresh } = await login(api, "alice@sec.test");
        expect((await api("/api/v1/auth/logout", json("POST", { refresh_token: refresh }))).status).toBe(204);
        const reuse = await api("/api/v1/auth/refresh", json("POST", { refresh_token: refresh }));
        expect(reuse.status).toBe(401);
    });
});

describe("S2 Authorization — cross-user / cross-tenant access (IDOR)", () => {
    test("Bob cannot read, modify or delete Alice's workspace", async () => {
        const { api } = harness();
        const alice = await login(api, "alice@sec.test");
        const bob = await login(api, "bob@sec.test");
        const ws = await newWorkspace(api, alice.auth);
        const h = { authorization: bob.auth };
        await expectProblem(await api(`/api/v1/workspaces/${ws}`, { headers: h }), 403, "FORBIDDEN");
        await expectProblem(await api(`/api/v1/workspaces/${ws}`, { method: "DELETE", headers: h }), 403, "FORBIDDEN");
        await expectProblem(
            await api(`/api/v1/workspaces/${ws}/members`, json("POST", { email: "bob@sec.test", role: "OWNER" }, h)),
            403,
            "FORBIDDEN",
        );
        // Bob's own listing never leaks Alice's workspace.
        const list = (await (await api("/api/v1/workspaces", { headers: h })).json()) as { items: { id: string }[] };
        expect(list.items.map((w) => w.id)).not.toContain(ws);
    });

    test("Bob cannot reach Alice's document by spoofing X-Workspace-Id", async () => {
        const { api } = harness();
        const alice = await login(api, "alice@sec.test");
        const bob = await login(api, "bob@sec.test");
        const ws = await newWorkspace(api, alice.auth);
        const doc = await newDocument(api, alice.auth, ws);
        const h = { authorization: bob.auth, "x-workspace-id": ws };
        for (const [path, init] of [
            [`/api/v1/documents/${doc}`, { headers: h }],
            [`/api/v1/documents/${doc}/versions`, { headers: h }],
            [`/api/v1/documents/${doc}/outline`, { headers: h }],
            [`/api/v1/documents/${doc}`, json("PUT", { content: "Điều 1. Bị sửa" }, h)],
            [`/api/v1/documents/${doc}`, { method: "DELETE", headers: h }],
        ] as const) {
            await expectProblem(await api(path, init), 403, "FORBIDDEN");
        }
    });

    test("Bob cannot reach Alice's document through his OWN workspace id (object-level check)", async () => {
        const { api } = harness();
        const alice = await login(api, "alice@sec.test");
        const bob = await login(api, "bob@sec.test");
        const aliceWs = await newWorkspace(api, alice.auth);
        const bobWs = await newWorkspace(api, bob.auth);
        const doc = await newDocument(api, alice.auth, aliceWs);
        const h = { authorization: bob.auth, "x-workspace-id": bobWs };
        for (const [path, init] of [
            [`/api/v1/documents/${doc}`, { headers: h }],
            [`/api/v1/documents/${doc}/outline`, { headers: h }],
            [`/api/v1/documents/${doc}`, json("PUT", { content: "Điều 1. Bị sửa" }, h)],
            [`/api/v1/documents/${doc}`, { method: "DELETE", headers: h }],
        ] as const) {
            await expectProblem(await api(path, init), 404, "DOCUMENT_NOT_FOUND");
        }
        // Alice's document is untouched.
        const still = await api(`/api/v1/documents/${doc}`, { headers: { authorization: alice.auth, "x-workspace-id": aliceWs } });
        expect(still.status).toBe(200);
        expect(((await still.json()) as { content: string }).content).toBe("Điều 1. Nội dung mật");
    });

    test("VIEWER can read but every write (incl. AI review) is 403", async () => {
        const { api } = harness();
        const alice = await login(api, "alice@sec.test");
        const viewer = await login(api, "viewer@sec.test");
        const ws = await newWorkspace(api, alice.auth);
        const doc = await newDocument(api, alice.auth, ws);
        expect((await api(`/api/v1/workspaces/${ws}/members`, json("POST", { email: "viewer@sec.test", role: "VIEWER" }, { authorization: alice.auth }))).status).toBe(201);
        const h = { authorization: viewer.auth, "x-workspace-id": ws };
        expect((await api(`/api/v1/documents/${doc}`, { headers: h })).status).toBe(200);
        for (const [path, init] of [
            ["/api/v1/documents", json("POST", { title: "x", kind: "DRAFT", content: "Điều 1. x" }, h)],
            [`/api/v1/documents/${doc}`, json("PUT", { content: "Điều 1. x" }, h)],
            [`/api/v1/documents/${doc}`, { method: "DELETE", headers: h }],
            [`/api/v1/documents/${doc}/ai-review`, json("POST", {}, h)],
            [`/api/v1/workspaces/${ws}/members`, json("POST", { email: "viewer@sec.test", role: "OWNER" }, h)],
            [`/api/v1/workspaces/${ws}`, { method: "DELETE", headers: h }],
        ] as const) {
            await expectProblem(await api(path, init), 403, "FORBIDDEN");
        }
    });
});

describe("S2b Concurrency — lost-update protection", () => {
    test("two concurrent PUTs on the same version: one 200, one 409 EDIT_CONFLICT, history stays consistent", async () => {
        const { api } = harness();
        const alice = await login(api, "alice@sec.test");
        const ws = await newWorkspace(api, alice.auth);
        const doc = await newDocument(api, alice.auth, ws);
        const h = { authorization: alice.auth, "x-workspace-id": ws };
        const [a, b] = await Promise.all([
            api(`/api/v1/documents/${doc}`, json("PUT", { content: "Điều 1. Bản của A" }, h)),
            api(`/api/v1/documents/${doc}`, json("PUT", { content: "Điều 1. Bản của B" }, h)),
        ]);
        expect([a.status, b.status].sort()).toEqual([200, 409]);
        const loser = a.status === 409 ? a : b;
        const winner = a.status === 200 ? a : b;
        await expectProblem(loser, 409, "EDIT_CONFLICT");
        const winnerBody = (await winner.json()) as { version: number; content: string };
        expect(winnerBody.version).toBe(2);
        // Stored document = winner's content; exactly versions 1 and 2 exist.
        const stored = (await (await api(`/api/v1/documents/${doc}`, { headers: h })).json()) as { version: number; content: string };
        expect(stored).toMatchObject({ version: 2, content: winnerBody.content });
        const versions = (await (await api(`/api/v1/documents/${doc}/versions`, { headers: h })).json()) as { items: { version: number }[] };
        expect(versions.items.map((v) => v.version).sort()).toEqual([1, 2]);
    });
});

describe("S3 Input validation", () => {
    test("malformed ids, unknown fields and bad JSON are rejected with 400 (never 500)", async () => {
        const { api } = harness();
        const alice = await login(api, "alice@sec.test");
        const ws = await newWorkspace(api, alice.auth);
        const h = { authorization: alice.auth, "x-workspace-id": ws };
        const cases: [string, RequestInit][] = [
            ["/api/v1/documents/not-a-uuid", { headers: h }],
            ["/api/v1/documents/../../etc/passwd", { headers: h }],
            ["/api/v1/documents", { headers: { ...h, "x-workspace-id": "1 OR 1=1" } }],
            ["/api/v1/documents", json("POST", { title: "x", kind: "DRAFT", content: "Điều 1.", is_admin: true }, h)],
            ["/api/v1/documents", json("POST", { title: "x", kind: "HACK", content: "Điều 1." }, h)],
            ["/api/v1/documents", { method: "POST", headers: { ...h, "content-type": "application/json" }, body: "{not json" }],
            ["/api/v1/auth/register", json("POST", { email: "not-an-email", password: PASSWORD, full_name: "x" })],
        ];
        for (const [path, init] of cases) {
            const res = await api(path, init);
            expect([400, 404, 422]).toContain(res.status);
        }
    });

    test("SQL-injection payloads in search are treated as data", async () => {
        const { api } = harness();
        const alice = await login(api, "alice@sec.test");
        const ws = await newWorkspace(api, alice.auth);
        await newDocument(api, alice.auth, ws);
        const h = { authorization: alice.auth, "x-workspace-id": ws };
        for (const q of ["' OR '1'='1", "x'; DROP TABLE documents; --", "%' UNION SELECT * FROM users --"]) {
            const res = await api(`/api/v1/documents?q=${encodeURIComponent(q)}`, { headers: h });
            expect(res.status).toBe(200);
            expect(((await res.json()) as { items: unknown[] }).items).toHaveLength(0);
        }
        // Table still exists and data intact.
        const all = (await (await api("/api/v1/documents", { headers: h })).json()) as { items: unknown[] };
        expect(all.items).toHaveLength(1);
    });

    test("stored XSS payload is returned as inert JSON, never as HTML", async () => {
        const { api } = harness();
        const alice = await login(api, "alice@sec.test");
        const ws = await newWorkspace(api, alice.auth);
        const h = { authorization: alice.auth, "x-workspace-id": ws };
        const xss = "<script>alert(1)</script>";
        const created = await api("/api/v1/documents", json("POST", { title: xss, kind: "DRAFT", content: "Điều 1." }, h));
        expect(created.status).toBe(201);
        expect(created.headers.get("content-type")).toContain("application/json");
    });
});

describe("S4 Sensitive data handling", () => {
    test("password hash/salt never appear in any auth response", async () => {
        const { api } = harness();
        const reg = await api("/api/v1/auth/register", json("POST", { email: "alice@sec.test", password: PASSWORD, full_name: "A" }));
        const regText = await reg.text();
        const loginRes = await api("/api/v1/auth/login", json("POST", { email: "alice@sec.test", password: PASSWORD }));
        const tokens = (await loginRes.json()) as { access_token: string };
        const me = await (await api("/api/v1/auth/me", { headers: { authorization: `Bearer ${tokens.access_token}` } })).text();
        for (const body of [regText, me, JSON.stringify(tokens)]) {
            expect(body).not.toMatch(/password|hash|salt/i);
            expect(body).not.toContain(PASSWORD);
        }
    });

    test("JWKS exposes only the public key (no private RSA parameters)", async () => {
        const { api } = harness();
        const jwks = (await (await api("/.well-known/jwks.json")).json()) as { keys: Record<string, unknown>[] };
        expect(jwks.keys.length).toBeGreaterThan(0);
        for (const k of jwks.keys) {
            for (const priv of ["d", "p", "q", "dp", "dq", "qi"]) expect(k).not.toHaveProperty(priv);
        }
    });

    test("500 errors do not leak stack traces", async () => {
        const { api } = harness(makeEnv({ DB: undefined as unknown as D1Database }));
        const res = await api("/api/v1/auth/login", json("POST", { email: "a@sec.test", password: PASSWORD }));
        expect(res.status).toBe(500);
        const body = await res.text();
        expect(body).not.toMatch(/at .*\.ts:\d+|TypeError|stack/);
    });
});

describe("S5 Rate limiting", () => {
    test("limiter key comes from cf-connecting-ip; spoofed X-Forwarded-For cannot rotate it", async () => {
        const keys: string[] = [];
        const { api } = harness(makeEnv({
            RATE_LIMITER: { async limit({ key }: { key: string }) { keys.push(key); return { success: true }; } },
        }));
        for (const spoof of ["1.1.1.1", "2.2.2.2", "3.3.3.3"]) {
            await api("/api/v1/auth/me", { headers: { "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": spoof } });
        }
        await api("/api/v1/auth/me", { headers: { "x-forwarded-for": "9.9.9.9" } });
        expect(keys).toEqual(["203.0.113.7", "203.0.113.7", "203.0.113.7", "local"]);
    });

    test("brute-force login is cut off with 429 + Retry-After once the budget is spent", async () => {
        let budget = 5;
        const { api } = harness(makeEnv({
            RATE_LIMITER: { async limit() { return { success: budget-- > 0 }; } },
        }));
        const statuses: number[] = [];
        for (let i = 0; i < 8; i++) {
            const res = await api("/api/v1/auth/login", json("POST", { email: "alice@sec.test", password: `guess-${i}-password` }, { "cf-connecting-ip": "198.51.100.1" }));
            statuses.push(res.status);
            if (res.status === 429) expect(res.headers.get("retry-after")).toBe("60");
        }
        expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true);
        expect(statuses.slice(5)).toEqual([429, 429, 429]);
    });
});
