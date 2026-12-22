// SECURITY — đóng vai kẻ tấn công. Các mục S1–S5 khớp với docs/SECURITY-REVIEW.md.
import { expect, test } from "bun:test";
import { SignJWT, importJWK } from "jose";
import { getOrCreateRsaKeyPair } from "../src/lib/crypto";
import { call, DOCS, env, newUser, newWorkspace, PASSWORD } from "./helpers/api";

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

test("S1 · 401: thiếu token, token bị sửa, alg=none, HS256, hết hạn", async () => {
    const { token } = await newUser();
    const [head, payload, sig] = token.split(".") as [string, string, string];
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    const { privateJwk, kid } = await getOrCreateRsaKeyPair(env.KV);
    const expired = await new SignJWT({ ...claims, exp: 1 }).setProtectedHeader({ alg: "RS256", kid }).sign(await importJWK(privateJwk, "RS256"));
    const hs256 = await new SignJWT(claims).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode("doan-bua"));
    const none = `${b64({ alg: "none" })}.${payload}.`;
    const tampered = `${head}.${b64({ ...claims, role: "ADMIN" })}.${sig}`;
    for (const bad of ["", tampered, none, hs256, expired]) {
        const res = await call("GET", "/api/v1/auth/me", undefined, { authorization: `Bearer ${bad}` });
        expect([res.status, res.headers.get("www-authenticate")]).toEqual([401, "Bearer"]);
    }
});

test("S2 · Bob không đọc, sửa, xoá được văn bản của Alice (IDOR)", async () => {
    const [alice, bob] = [await newWorkspace(), await newWorkspace()];
    const path = `${DOCS}/${(await alice.addDoc({ content: "Bí mật" })).id}`;
    // Mạo nhận workspace của Alice → 403. Dùng workspace của mình + id của Alice → 404 (không lộ là id có tồn tại).
    for (const [ws, status] of [[alice.ws, 403], [bob.ws, 404]] as const)
        for (const [method, body] of [["GET"], ["PUT", { content: "Hack" }], ["DELETE"]] as const)
            expect((await call(method, path, body, { ...bob.auth, "x-workspace-id": ws })).status).toBe(status);
    expect((await call("GET", path, undefined, alice.h)).body.content).toBe("Bí mật");
});

test("S2 · 403: VIEWER đọc được nhưng không ghi được", async () => {
    const [owner, viewer] = [await newWorkspace(), await newUser()];
    const path = `${DOCS}/${(await owner.addDoc()).id}`;
    await call("POST", `/api/v1/workspaces/${owner.ws}/members`, { email: viewer.email, role: "VIEWER" }, owner.auth);
    const h = { ...viewer.auth, "x-workspace-id": owner.ws };
    expect((await call("GET", path, undefined, h)).status).toBe(200);
    for (const [method, url] of [["POST", DOCS], ["PUT", path], ["DELETE", path], ["POST", `${path}/ai-review`], ["DELETE", `/api/v1/workspaces/${owner.ws}`]] as const)
        expect((await call(method, url, {}, h)).status).toBe(403);
});

test("S3 · payload độc hại chỉ là dữ liệu: không lỗi 5xx, không mất bảng", async () => {
    const { h, addDoc } = await newWorkspace();
    await addDoc();
    for (const evil of ["' OR '1'='1", "'; DROP TABLE documents; --", "<script>alert(1)</script>", "🙂", "../../etc/passwd"]) {
        const search = await call("GET", `${DOCS}?q=${encodeURIComponent(evil)}`, undefined, h);
        expect([search.status, search.body.items.length]).toEqual([200, 0]);
        const doc = await addDoc({ content: evil });
        expect(doc.content).toBe(evil); // lưu nguyên văn, không thực thi
        await call("DELETE", `${DOCS}/${doc.id}`, undefined, h);
    }
    expect((await call("GET", DOCS, undefined, h)).body.items).toHaveLength(1);
});

test("S4 · không lộ mật khẩu, khoá bí mật, stack trace, hay việc email có tồn tại", async () => {
    const { auth, email } = await newUser();
    expect((await call("GET", "/api/v1/auth/me", undefined, auth)).text).not.toMatch(/password|hash|salt/i);
    expect((await call("GET", "/.well-known/jwks.json")).body.keys[0]).not.toHaveProperty("d");
    const crash = await call("POST", "/api/v1/auth/login", { email, password: PASSWORD }, {}, { DB: undefined });
    expect(crash.status).toBe(500);
    expect(crash.text).not.toMatch(/TypeError|\.ts:|stack/);
    const login = async (e: string) => (await call("POST", "/api/v1/auth/login", { email: e, password: "sai" })).body;
    const [wrongPassword, unknownEmail] = [await login(email), await login("ma@test.vn")];
    expect([wrongPassword.code, wrongPassword.detail]).toEqual([unknownEmail.code, unknownEmail.detail]);
});

test("S5 · dò mật khẩu bị chặn 429; giả mạo X-Forwarded-For không né được", async () => {
    const hits: Record<string, number> = {};
    const RATE_LIMITER = { async limit({ key }: { key: string }) { return { success: (hits[key] = (hits[key] ?? 0) + 1) <= 3 }; } };
    const attack = (i: number) => call("POST", "/api/v1/auth/login", { email: "a@test.vn", password: `doan-${i}` },
        { "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": `10.0.0.${i}` }, { RATE_LIMITER });
    const rs = [];
    for (let i = 0; i < 5; i++) rs.push(await attack(i));
    expect(rs.map((r) => r.status)).toEqual([401, 401, 401, 429, 429]);
    expect(rs[4]!.headers.get("retry-after")).toBe("60");
});
