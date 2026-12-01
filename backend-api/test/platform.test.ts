import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { makeTestApp, type TestApp } from "./helpers";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(async () => {
  await t.close();
});

describe("ops & error format", () => {
  test("/healthz và /readyz kiểm tra DB + RAM fallback cache", async () => {
    expect(await (await t.request("/healthz")).json()).toEqual({ status: "ok" });
    expect(await (await t.request("/readyz")).json()).toEqual({ status: "ready", database: "ok", cache: "memory" });
  });

  test("route không tồn tại → 404 problem+json đủ trường RFC 9457", async () => {
    const res = await t.request("/api/v1/nope", { headers: { "x-request-id": "req-123" } });
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    expect(res.headers.get("x-request-id")).toBe("req-123");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const body = await res.json();
    for (const k of ["type", "title", "status", "detail", "instance", "code", "request_id"]) {
      expect(body).toHaveProperty(k);
    }
    expect(body.request_id).toBe("req-123");
  });

  test("body không phải application/json → 415 problem+json", async () => {
    const res = await t.request("/api/v1/users/me", {
      method: "PATCH",
      headers: { "content-type": "text/plain" },
      body: "hello",
    });
    expect(res.status).toBe(415);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
  });

  test("Swagger UI & OpenAPI contract 1.x", async () => {
    expect((await t.request("/docs")).headers.get("content-type")).toContain("text/html");
    const spec = await (await t.request("/api/v1/openapi.json")).json();
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.info?.version).toBe("1.0.0");
    expect(Object.keys(spec.paths ?? {}).length).toBeGreaterThan(0);
    expect(spec.paths).toHaveProperty("/auth/register");
    expect(spec.paths).toHaveProperty("/auth/sessions");
    expect(spec.paths).toHaveProperty("/auth/sessions/current");
    expect(spec.paths).toHaveProperty("/users/me");
  });
});
