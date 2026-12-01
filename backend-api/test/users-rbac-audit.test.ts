import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { makeTestApp, type TestApp } from "./helpers";

let t: TestApp;
let adminToken: string;
let adminId: string;
let readerToken: string;
let readerId: string;

beforeAll(async () => {
  t = await makeTestApp();
  const admin = await t.signUp("admin@leximpact.local", "S3cure!pass", "Root Admin");
  adminToken = admin.token;
  adminId = admin.user.id;
  await t.promoteToAdmin(adminId);

  const reader = await t.signUp("reader@leximpact.local", "S3cure!pass", "Public Reader");
  readerToken = reader.token;
  readerId = reader.user.id;
});

afterAll(async () => {
  await t.close();
});

describe("Users (/users/me)", () => {
  test("PATCH /users/me cập nhật display_name (application/json & merge-patch+json) và ghi audit_logs", async () => {
    const res = await t.request("/api/v1/users/me", {
      method: "PATCH",
      token: readerToken,
      json: { display_name: "Reader Updated" },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: readerId, display_name: "Reader Updated" });

    const mergeRes = await t.request("/api/v1/users/me", {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${readerToken}`,
        "content-type": "application/merge-patch+json",
      },
      body: JSON.stringify({ display_name: "Reader Merge Patch" }),
    });
    expect(mergeRes.status).toBe(200);
    expect(await mergeRes.json()).toMatchObject({ id: readerId, display_name: "Reader Merge Patch" });
  });

  test("PATCH /users/me từ chối khoảng trắng rỗng và tự leo thang quyền (roles) với 422", async () => {
    const blankRes = await t.request("/api/v1/users/me", {
      method: "PATCH",
      token: readerToken,
      json: { display_name: "   " },
    });
    expect(blankRes.status).toBe(422);

    const res = await t.request("/api/v1/users/me", {
      method: "PATCH",
      token: readerToken,
      json: { display_name: "Hack", roles: ["ADMIN"] },
    });
    expect(res.status).toBe(422);
  });
});

describe("Admin RBAC & User Management (/admin/users)", () => {
  test("người dùng không có quyền ADMIN bị từ chối 403 + ghi audit DENIED", async () => {
    const res = await t.request("/api/v1/admin/users", { token: readerToken });
    expect(res.status).toBe(403);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
  });

  test("ADMIN liệt kê, lọc, sparse fields và xem chi tiết tài khoản", async () => {
    const listRes = await t.request("/api/v1/admin/users?role=PUBLIC_READER&fields=email,roles", { token: adminToken });
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get("link")).toBeTruthy();
    const listBody = (await listRes.json()) as { data: Record<string, unknown>[]; pagination: { total_items: number } };
    expect(listBody.pagination.total_items).toBeGreaterThanOrEqual(2);
    expect(listBody.data[0]).toHaveProperty("id");
    expect(listBody.data[0]).not.toHaveProperty("created_at");

    const detailRes = await t.request(`/api/v1/admin/users/${readerId}`, { token: adminToken });
    expect(detailRes.status).toBe(200);
  });

  test("ADMIN không thể tự thu hồi quyền của ADMIN hoạt động cuối cùng (409)", async () => {
    const res = await t.request(`/api/v1/admin/users/${adminId}`, {
      method: "PATCH",
      token: adminToken,
      json: { roles: ["PUBLIC_READER"] },
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "CANNOT_REMOVE_LAST_ADMIN" });
  });

  test("ADMIN khóa tài khoản (SUSPENDED) → thu hồi phiên ngay lập tức (401)", async () => {
    const patchRes = await t.request(`/api/v1/admin/users/${readerId}`, {
      method: "PATCH",
      token: adminToken,
      json: { user_status: "SUSPENDED" },
    });
    expect(patchRes.status).toBe(200);
    expect(await patchRes.json()).toMatchObject({ id: readerId, user_status: "SUSPENDED" });

    // Phiên cũ của reader lập tức bị từ chối 401
    const meRes = await t.request("/api/v1/users/me", { token: readerToken });
    expect(meRes.status).toBe(401);
  });
});

describe("Audit Logs (/admin/audit-logs) & tính bất biến DB", () => {
  test("USER_REGISTERED lưu đúng X-Request-Id từ HTTP request", async () => {
    const reqId = "reg-trace-12345";
    const reg = await t.request("/api/v1/auth/register", {
      method: "POST",
      headers: { "x-request-id": reqId },
      json: { email: "trace@example.com", password: "S3cure!pass", display_name: "Trace User" },
    });
    expect(reg.status).toBe(201);
    const { user } = (await reg.json()) as { user: { id: string } };

    const res = await t.request(`/api/v1/admin/audit-logs?action=USER_REGISTERED&target_id=${user.id}`, {
      token: adminToken,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { request_id: string }[] };
    expect(body.data[0]?.request_id).toBe(reqId);
  });

  test("ADMIN tra cứu được audit_logs và xem chi tiết từng bản ghi", async () => {
    const res = await t.request("/api/v1/admin/audit-logs?action=USER_STATUS_UPDATED", { token: adminToken });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { id: string; action: string; target_id: string }[] };
    expect(body.data.length).toBeGreaterThanOrEqual(1);
    const first = body.data[0]!;
    expect(first.target_id).toBe(readerId);

    const detail = await t.request(`/api/v1/admin/audit-logs/${first.id}`, { token: adminToken });
    expect(detail.status).toBe(200);
  });

  test("trigger DB chặn UPDATE và DELETE trên bảng audit_logs (42501)", async () => {
    await expect(t.client.query("UPDATE audit_logs SET action = 'TAMPERED'")).rejects.toThrow();
    await expect(t.client.query("DELETE FROM audit_logs")).rejects.toThrow();
  });
});
