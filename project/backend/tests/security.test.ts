// Week 15 security suite — sections match docs/SECURITY-REVIEW.md (S1–S5).
import { describe, expect, test } from "bun:test";
import { SignJWT, importJWK } from "jose";
import { readFileSync } from "node:fs";
import { createApp, type Env } from "../src/index";
import { getOrCreateRsaKeyPair } from "../src/lib/crypto";
import { createMemoryKv, createTestD1 } from "./helpers/cf-mocks";

const sql = readFileSync(`${import.meta.dir}/../migrations/0001_init.sql`, "utf8");
const PW = "local-fixture-password";
const ok = { async limit() { return { success: true }; } };

function setup(over: Partial<Env> = {}) {
    const env = { DB: createTestD1(sql), KV: createMemoryKv(), RATE_LIMITER: ok, ALLOWED_ORIGIN: "*", ...over } as Env;
    const app = createApp();
    const api = (path: string, init?: RequestInit) => app.request(path, init, env);
    const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
        api(path, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const user = async (email: string) => {
        await send("POST", "/api/v1/auth/register", { email, password: PW, full_name: "T" });
        const t = (await (await send("POST", "/api/v1/auth/login", { email, password: PW })).json()) as { access_token: string; refresh_token: string };
        return { auth: `Bearer ${t.access_token}`, token: t.access_token, refresh: t.refresh_token };
    };
    const workspace = async (auth: string) =>
        ((await (await send("POST", "/api/v1/workspaces", { name: "W" }, { authorization: auth })).json()) as { id: string }).id;
    const doc = async (auth: string, ws: string) =>
        ((await (await send("POST", "/api/v1/documents", { title: "D", kind: "DRAFT", content: "Điều 1. Mật" },
            { authorization: auth, "x-workspace-id": ws })).json()) as { id: string }).id;
    return { env, api, send, user, workspace, doc };
}

async function problem(res: Response | Promise<Response>, status: number, code: string) {
    const r = await res;
    expect(r.status).toBe(status);
    expect(r.headers.get("content-type")).toContain("application/problem+json");
    expect(((await r.json()) as { code: string }).code).toBe(code);
}

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const claimsOf = (jwt: string) => JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64url").toString());

describe("S1 Authentication", () => {
    test("malformed, forged, alg=none, HS256 and expired tokens → 401", async () => {
        const s = setup();
        const { token } = await s.user("a@t.vn");
        const [h, , sig] = token.split(".");
        const c = claimsOf(token);
        const keys = await getOrCreateRsaKeyPair(s.env.KV);
        const now = Math.floor(Date.now() / 1000);
        const expired = await new SignJWT({ email: c.email, role: c.role }).setProtectedHeader({ alg: "RS256", kid: keys.kid })
            .setSubject(c.sub).setIssuer(c.iss).setIssuedAt(now - 7200).setExpirationTime(now - 3600)
            .sign(await importJWK(keys.privateJwk, "RS256"));
        const bad = [
            "", "Basic dTpw", "Bearer", "Bearer a b",
            `Bearer ${h}.${b64({ ...c, role: "ADMIN" })}.${sig}`, // tampered payload
            `Bearer ${b64({ alg: "none" })}.${b64(c)}.`, // alg=none
            `Bearer ${await new SignJWT(c).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode("x"))}`,
            `Bearer ${expired}`,
        ];
        for (const authorization of bad) await problem(s.api("/api/v1/auth/me", { headers: { authorization } }), 401, "UNAUTHORIZED");
    });

    test("wrong password and unknown email look identical (no enumeration)", async () => {
        const s = setup();
        await s.user("a@t.vn");
        const [x, y] = await Promise.all(["a@t.vn", "ghost@t.vn"].map(async (email) =>
            (await s.send("POST", "/api/v1/auth/login", { email, password: "wrong-password" })).json()));
        expect(x).toMatchObject({ status: 401, code: (y as { code: string }).code, detail: (y as { detail: string }).detail });
    });

    test("refresh token is dead after logout", async () => {
        const s = setup();
        const { refresh } = await s.user("a@t.vn");
        expect((await s.send("POST", "/api/v1/auth/logout", { refresh_token: refresh })).status).toBe(204);
        expect((await s.send("POST", "/api/v1/auth/refresh", { refresh_token: refresh })).status).toBe(401);
    });
});

describe("S2 Authorization (IDOR / cross-tenant / roles)", () => {
    test("Bob cannot touch Alice's workspace or documents", async () => {
        const s = setup();
        const [alice, bob] = [await s.user("alice@t.vn"), await s.user("bob@t.vn")];
        const [aWs, bWs] = [await s.workspace(alice.auth), await s.workspace(bob.auth)];
        const d = await s.doc(alice.auth, aWs);
        const bobAs = (ws: string) => ({ authorization: bob.auth, "x-workspace-id": ws });
        // Workspace endpoints
        await problem(s.send("GET", `/api/v1/workspaces/${aWs}`, undefined, bobAs(aWs)), 403, "FORBIDDEN");
        await problem(s.send("DELETE", `/api/v1/workspaces/${aWs}`, undefined, bobAs(aWs)), 403, "FORBIDDEN");
        await problem(s.send("POST", `/api/v1/workspaces/${aWs}/members`, { email: "bob@t.vn", role: "OWNER" }, bobAs(aWs)), 403, "FORBIDDEN");
        // Documents: spoofed header → 403; own workspace + Alice's id → 404 (existence not leaked)
        for (const [ws, status, code] of [[aWs, 403, "FORBIDDEN"], [bWs, 404, "DOCUMENT_NOT_FOUND"]] as const) {
            await problem(s.send("GET", `/api/v1/documents/${d}`, undefined, bobAs(ws)), status, code);
            await problem(s.send("PUT", `/api/v1/documents/${d}`, { content: "Điều 1. Hack" }, bobAs(ws)), status, code);
            await problem(s.send("DELETE", `/api/v1/documents/${d}`, undefined, bobAs(ws)), status, code);
        }
        const still = await s.send("GET", `/api/v1/documents/${d}`, undefined, { authorization: alice.auth, "x-workspace-id": aWs });
        expect(((await still.json()) as { content: string }).content).toBe("Điều 1. Mật");
    });

    test("VIEWER reads but every write (incl. AI review) is 403", async () => {
        const s = setup();
        const [owner, viewer] = [await s.user("o@t.vn"), await s.user("v@t.vn")];
        const ws = await s.workspace(owner.auth);
        const d = await s.doc(owner.auth, ws);
        await s.send("POST", `/api/v1/workspaces/${ws}/members`, { email: "v@t.vn", role: "VIEWER" }, { authorization: owner.auth });
        const h = { authorization: viewer.auth, "x-workspace-id": ws };
        expect((await s.send("GET", `/api/v1/documents/${d}`, undefined, h)).status).toBe(200);
        for (const [m, p, body] of [
            ["POST", "/api/v1/documents", { title: "x", kind: "DRAFT", content: "Điều 1." }],
            ["PUT", `/api/v1/documents/${d}`, { content: "Điều 1." }],
            ["DELETE", `/api/v1/documents/${d}`],
            ["POST", `/api/v1/documents/${d}/ai-review`, {}],
            ["DELETE", `/api/v1/workspaces/${ws}`],
        ] as const) await problem(s.send(m, p, body, h), 403, "FORBIDDEN");
    });

    test("concurrent PUTs: one 200, one 409 EDIT_CONFLICT, no lost update", async () => {
        const s = setup();
        const { auth } = await s.user("a@t.vn");
        const ws = await s.workspace(auth);
        const d = await s.doc(auth, ws);
        const h = { authorization: auth, "x-workspace-id": ws };
        const rs = await Promise.all(["A", "B"].map((x) => s.send("PUT", `/api/v1/documents/${d}`, { content: `Điều 1. ${x}` }, h)));
        expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
        await problem(rs.find((r) => r.status === 409)!, 409, "EDIT_CONFLICT");
        const v = (await (await s.send("GET", `/api/v1/documents/${d}/versions`, undefined, h)).json()) as { items: { version: number }[] };
        expect(v.items.map((i) => i.version).sort()).toEqual([1, 2]);
    });
});

describe("S3 Input validation", () => {
    test("bad ids, unknown fields, bad enum, bad JSON → 4xx, never 500; SQLi is just data", async () => {
        const s = setup();
        const { auth } = await s.user("a@t.vn");
        const ws = await s.workspace(auth);
        await s.doc(auth, ws);
        const h = { authorization: auth, "x-workspace-id": ws };
        const cases = [
            s.send("GET", "/api/v1/documents/not-a-uuid", undefined, h),
            s.send("GET", "/api/v1/documents", undefined, { ...h, "x-workspace-id": "1 OR 1=1" }),
            s.send("POST", "/api/v1/documents", { title: "x", kind: "DRAFT", content: "Điều 1.", is_admin: true }, h),
            s.send("POST", "/api/v1/documents", { title: "x", kind: "HACK", content: "Điều 1." }, h),
            s.api("/api/v1/documents", { method: "POST", headers: { ...h, "content-type": "application/json" }, body: "{bad" }),
        ];
        for (const r of await Promise.all(cases)) expect(r.status).toBe(400);
        for (const q of ["' OR '1'='1", "'; DROP TABLE documents; --"]) {
            const r = await s.send("GET", `/api/v1/documents?q=${encodeURIComponent(q)}`, undefined, h);
            expect(((await r.json()) as { items: unknown[] }).items).toHaveLength(0);
        }
        expect(((await (await s.send("GET", "/api/v1/documents", undefined, h)).json()) as { items: unknown[] }).items).toHaveLength(1);
    });
});

describe("S4 Sensitive data", () => {
    test("no password/hash/salt in auth responses, no private key in JWKS, no stack in 500", async () => {
        const s = setup();
        const reg = await (await s.send("POST", "/api/v1/auth/register", { email: "a@t.vn", password: PW, full_name: "A" })).text();
        const { token } = await s.user("b@t.vn");
        const me = await (await s.api("/api/v1/auth/me", { headers: { authorization: `Bearer ${token}` } })).text();
        for (const body of [reg, me]) expect(body).not.toMatch(new RegExp(`password|hash|salt|${PW}`, "i"));
        const { keys } = (await (await s.api("/.well-known/jwks.json")).json()) as { keys: object[] };
        for (const k of keys) for (const p of ["d", "p", "q", "dp", "dq", "qi"]) expect(k).not.toHaveProperty(p);
        const crash = await setup({ DB: undefined }).send("POST", "/api/v1/auth/login", { email: "a@t.vn", password: PW });
        expect(crash.status).toBe(500);
        expect(await crash.text()).not.toMatch(/TypeError|\.ts:\d+|stack/);
    });
});

describe("S5 Rate limiting", () => {
    test("key = cf-connecting-ip; spoofed X-Forwarded-For cannot rotate it", async () => {
        const keys: string[] = [];
        const s = setup({ RATE_LIMITER: { async limit({ key }: { key: string }) { keys.push(key); return { success: true }; } } });
        for (const ip of ["1.1.1.1", "2.2.2.2"]) await s.api("/api/v1/auth/me", { headers: { "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": ip } });
        await s.api("/api/v1/auth/me", { headers: { "x-forwarded-for": "9.9.9.9" } });
        expect(keys).toEqual(["203.0.113.7", "203.0.113.7", "local"]);
    });

    test("brute-force login is cut off with 429 + Retry-After", async () => {
        let budget = 3;
        const s = setup({ RATE_LIMITER: { async limit() { return { success: budget-- > 0 }; } } });
        const rs = [];
        for (let i = 0; i < 5; i++) rs.push(await s.send("POST", "/api/v1/auth/login", { email: "a@t.vn", password: `guess-${i}-pw` }));
        expect(rs.map((r) => r.status)).toEqual([401, 401, 401, 429, 429]);
        expect(rs[4]!.headers.get("retry-after")).toBe("60");
    });
});
