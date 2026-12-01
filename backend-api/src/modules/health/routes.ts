import { sql } from "drizzle-orm";
import { Elysia } from "elysia";
import type { AppDeps } from "../../deps.js";
import { ProblemError } from "../../lib/problem.js";

export const healthRoutes = ({ db, ephemeralStore }: AppDeps) =>
  new Elysia({ tags: ["Health"] })
    // Liveness: không chạm DB / Redis
    .get("/healthz", () => ({ status: "ok" }))
    // Readiness: kiểm tra DB + EphemeralStore (Redis hoặc RAM fallback)
    .get("/readyz", async () => {
      try {
        await db.execute(sql`select 1`);
      } catch {
        throw new ProblemError(503, "SERVICE_UNAVAILABLE", "Database chưa sẵn sàng.");
      }
      const cacheOk = await ephemeralStore.ping().catch(() => false);
      if (!cacheOk) {
        throw new ProblemError(503, "SERVICE_UNAVAILABLE", "Auth cache store chưa sẵn sàng.");
      }
      return { status: "ready", database: "ok", cache: ephemeralStore.kind };
    });
