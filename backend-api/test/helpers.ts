/** App test với PGlite (PostgreSQL WASM) + InMemoryTTLStore (RAM fallback) — không cần Postgres/Redis/Docker. */
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createApp } from "../src/app";
import { InMemoryTTLStore } from "../src/cache/ephemeral-store";
import { loadConfig } from "../src/config";
import type { Db } from "../src/db/client";
import * as schema from "../src/db/schema";

export const BASE = "http://localhost:8000";

export async function makeTestApp(envOverrides: Record<string, string> = {}) {
  const client = new PGlite();
  const db = drizzle(client, { schema }) as unknown as Db;
  await migrate(drizzle(client), { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });

  const config = loadConfig({
    ...process.env,
    NODE_ENV: "test",
    CORS_ORIGINS: "http://localhost:5173",
    ...envOverrides,
  });
  const ephemeralStore = new InMemoryTTLStore();
  const app = createApp({ db, config, ephemeralStore });

  const request = (path: string, init: RequestInit & { json?: unknown; token?: string } = {}) => {
    const headers = new Headers(init.headers);
    let body = init.body;
    if (init.json !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(init.json);
    }
    if (init.token) headers.set("authorization", `Bearer ${init.token}`);
    return app.handle(new Request(BASE + path, { ...init, headers, body }));
  };

  /** Đăng ký tài khoản mới qua POST /api/v1/auth/register; trả Bearer token và user. */
  const signUp = async (email: string, password = "S3cure!pass", displayName = "Test User") => {
    const res = await request("/api/v1/auth/register", {
      method: "POST",
      json: { email, password, display_name: displayName },
    });
    if (res.status !== 201) throw new Error(`register failed ${res.status}: ${await res.text()}`);
    const body = (await res.json()) as {
      token: string;
      expires_at: string;
      user: { id: string; email: string; display_name: string };
    };
    return body;
  };

  /** Nâng quyền tài khoản lên ADMIN trong DB test. */
  const promoteToAdmin = async (userId: string) => {
    await db
      .insert(schema.userRoles)
      .values({ userId, role: "ADMIN" })
      .onConflictDoNothing({ target: [schema.userRoles.userId, schema.userRoles.role] });
  };

  const getUserRoles = async (userId: string) => {
    const rows = await db
      .select({ role: schema.userRoles.role })
      .from(schema.userRoles)
      .where(eq(schema.userRoles.userId, userId));
    return rows.map((r) => r.role);
  };

  return {
    app,
    client,
    db,
    ephemeralStore,
    request,
    signUp,
    promoteToAdmin,
    getUserRoles,
    close: async () => {
      await ephemeralStore.close();
      await client.close();
    },
  };
}

export type TestApp = Awaited<ReturnType<typeof makeTestApp>>;
