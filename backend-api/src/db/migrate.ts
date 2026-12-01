/** Chạy migration Drizzle: `bun run db:migrate` (dùng DATABASE_URL). */
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { loadConfig } from "../config.js";
import { createPgDb } from "./client.js";

/** Tạo database mục tiêu nếu PostgreSQL trả về mã lỗi 3D000 (database does not exist). */
export async function ensureDatabaseExists(databaseUrl: string): Promise<void> {
  const probe = new pg.Pool({ connectionString: databaseUrl, max: 1 });
  try {
    await probe.query("SELECT 1");
    return;
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code !== "3D000") throw err;
  } finally {
    await probe.end().catch(() => {});
  }

  const targetUrl = new URL(databaseUrl);
  const dbName = decodeURIComponent(targetUrl.pathname.replace(/^\//, ""));
  if (!/^[a-zA-Z0-9_]+$/.test(dbName)) {
    throw new Error(`Invalid PostgreSQL database name: ${dbName}`);
  }

  const adminUrl = new URL(databaseUrl);
  adminUrl.pathname = "/postgres";
  const admin = new pg.Pool({ connectionString: adminUrl.toString(), max: 1 });
  try {
    const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (exists.rowCount === 0) {
      await admin.query(`CREATE DATABASE "${dbName}"`);
      console.log(`created database ${dbName}`);
    }
  } finally {
    await admin.end().catch(() => {});
  }
}

/** Đảm bảo database tồn tại và áp dụng toàn bộ migration trong thư mục drizzle/. */
export async function applyMigrations(databaseUrl: string): Promise<void> {
  await ensureDatabaseExists(databaseUrl);
  const { db, close } = createPgDb(databaseUrl);
  try {
    await migrate(db as never, {
      migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)),
    });
  } finally {
    await close();
  }
}

if (import.meta.main) {
  const config = loadConfig();
  await applyMigrations(config.DATABASE_URL);
  console.log("migrations applied");
}
