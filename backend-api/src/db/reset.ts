/** Reset toàn bộ schema PostgreSQL và áp dụng lại migration từ đầu (chỉ dùng cho dev/test). */
import pg from "pg";
import { loadConfig } from "../config.js";
import { applyMigrations, ensureDatabaseExists } from "./migrate.js";

if (import.meta.main) {
  const config = loadConfig();
  if (config.NODE_ENV === "production") {
    throw new Error("Refusing to reset database when NODE_ENV=production");
  }

  await ensureDatabaseExists(config.DATABASE_URL);
  const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 1 });
  try {
    await pool.query("DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  } finally {
    await pool.end().catch(() => {});
  }

  await applyMigrations(config.DATABASE_URL);
  console.log("database reset and migrations applied");
}
