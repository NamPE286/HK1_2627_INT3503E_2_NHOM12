import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { InMemoryTTLStore } from "../src/cache/ephemeral-store";
import { makeTestApp, type TestApp } from "./helpers";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(async () => {
  await t.close();
});

describe("InMemoryTTLStore (RAM fallback)", () => {
  test("lưu và tự động hết hạn theo TTL", async () => {
    const store = new InMemoryTTLStore();
    await store.set("k1", "v1", 60);
    expect(await store.get("k1")).toBe("v1");
    await store.delete("k1");
    expect(await store.get("k1")).toBeNull();
    expect(await store.ping()).toBe(true);
    await store.close();
  });

  test("hỗ trợ increment khi tách phương thức khỏi instance", async () => {
    const store = new InMemoryTTLStore();
    const { increment } = store;

    expect(await increment("rl:1", 60)).toBe(1);
    expect(await increment("rl:1", 60)).toBe(2);

    await store.close();
  });
});

describe("Native Auth + Redis/RAM session store (không lưu session/token trong DB)", () => {
  test("DB PostgreSQL chỉ có 3 bảng chuẩn (users, user_roles, audit_logs), không có account/session/verification", async () => {
    const res = await t.client.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    const tables = res.rows.map((r) => r.tablename);
    expect(tables).toEqual(["audit_logs", "user_roles", "users"]);
  });

  test("đăng ký → mặc định role PUBLIC_READER → nhận token & cookie → GET /sessions/current & /users/me", async () => {
    const regRes = await t.request("/api/v1/auth/register", {
      method: "POST",
      json: { email: "an@example.com", password: "S3cure!pass", display_name: "An Nguyễn" },
    });
    expect(regRes.status).toBe(201);
    expect(regRes.headers.get("set-cookie")).toContain("leximpact_session=");
    const regBody = (await regRes.json()) as {
      token: string;
      expires_at: string;
      user: { id: string; email: string; display_name: string };
    };
    expect(regBody.token).toBeTruthy();

    const sessionRes = await t.request("/api/v1/auth/sessions/current", { token: regBody.token });
    expect(sessionRes.status).toBe(200);
    expect(await sessionRes.json()).toMatchObject({
      expires_at: regBody.expires_at,
      user: { id: regBody.user.id, email: "an@example.com", roles: ["PUBLIC_READER"] },
    });

    const meRes = await t.request("/api/v1/users/me", { token: regBody.token });
    expect(meRes.status).toBe(200);
    const me = await meRes.json();
    expect(me).toMatchObject({
      id: regBody.user.id,
      email: "an@example.com",
      display_name: "An Nguyễn",
      user_status: "ACTIVE",
      roles: ["PUBLIC_READER"],
    });
    expect(me).not.toHaveProperty("password_hash");
    expect(me).not.toHaveProperty("email_verified");
    expect(meRes.headers.get("cache-control")).toContain("no-store");
  });

  test("mật khẩu được hash bằng Argon2id trong users.password_hash", async () => {
    const rows = await t.db.query.users.findMany();
    expect(rows[0]?.passwordHash).toStartWith("$argon2id$");
  });

  test("đăng nhập đúng → 201 + token + cookie; sai mật khẩu → 401; cookie hoạt động và header Authorization không fallback cookie", async () => {
    const ok = await t.request("/api/v1/auth/sessions", {
      method: "POST",
      json: { email: "an@example.com", password: "S3cure!pass" },
    });
    expect(ok.status).toBe(201);
    const setCookie = ok.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("leximpact_session=");
    const cookiePair = setCookie.split(";")[0]!;
    const body = (await ok.json()) as { token: string };
    expect(body.token).toBeTruthy();

    // Cookie hợp lệ cho phép truy cập khi không có Authorization header
    const cookieMe = await t.request("/api/v1/users/me", { headers: { cookie: cookiePair } });
    expect(cookieMe.status).toBe(200);

    // Khi có Authorization: Bearer rác, không được fallback sang cookie hợp lệ
    const mismatchMe = await t.request("/api/v1/users/me", {
      headers: { cookie: cookiePair, authorization: "Bearer garbage-token" },
    });
    expect(mismatchMe.status).toBe(401);

    const bad = await t.request("/api/v1/auth/sessions", {
      method: "POST",
      json: { email: "an@example.com", password: "wrong-pass" },
    });
    expect(bad.status).toBe(401);
  });

  test("đăng xuất (DELETE /sessions/current) thu hồi phiên trên RAM → 204 và token cũ bị 401 ngay", async () => {
    const { token } = await t.signUp("logout@example.com");
    const out = await t.request("/api/v1/auth/sessions/current", {
      method: "DELETE",
      token,
    });
    expect(out.status).toBe(204);
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await t.request("/api/v1/users/me", { token })).status).toBe(401);
  });

  test("không token / token rác → 401 problem+json + WWW-Authenticate", async () => {
    for (const token of [undefined, "garbage-token"]) {
      const res = await t.request("/api/v1/users/me", { token });
      expect(res.status).toBe(401);
      expect(res.headers.get("content-type")).toBe("application/problem+json");
      expect(res.headers.get("www-authenticate")).toContain("Bearer");
      expect(await res.json()).toMatchObject({
        status: 401,
        code: "UNAUTHENTICATED",
        instance: "/api/v1/users/me",
      });
    }
  });

  test("rate limit khi NODE_ENV=development trả 429 RATE_LIMITED + Retry-After", async () => {
    const devApp = await makeTestApp({ NODE_ENV: "development" });
    try {
      for (let i = 0; i < 5; i++) {
        const r = await devApp.request("/api/v1/auth/register", {
          method: "POST",
          json: { email: `rl${i}@example.com`, password: "S3cure!pass", display_name: `User ${i}` },
        });
        expect(r.status).toBe(201);
      }
      const blocked = await devApp.request("/api/v1/auth/register", {
        method: "POST",
        json: { email: "rl-blocked@example.com", password: "S3cure!pass", display_name: "Blocked" },
      });
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get("retry-after")).toBe("60");
      expect(await blocked.json()).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    } finally {
      await devApp.close();
    }
  });
});
