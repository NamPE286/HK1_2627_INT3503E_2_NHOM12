import { Hono } from "hono";
import { requestId } from "hono/request-id";
import { logJson, problemResponse } from "./http";
import { documentRoutes } from "./routes/documents";
import { internalRoutes } from "./routes/internal";
import type { AppVars, Env } from "./types";

export type { Env } from "./types";

export function createLibraryApp(): Hono<{ Bindings: Env; Variables: AppVars }> {
    const app = new Hono<{ Bindings: Env; Variables: AppVars }>();

    app.use("*", requestId({ headerName: "x-request-id" }));

    app.onError((err, c) => {
        logJson("error", "unhandled_error", {
            request_id: c.get("requestId"),
            path: c.req.path,
            error: err instanceof Error ? err.message : String(err),
        });
        return problemResponse(c, 500, "internal-error", "Internal Server Error", "An unexpected error occurred.");
    });

    app.get("/healthz", (c) => c.json({ status: "ok", service: "library-service" }));

    app.get("/ready", async (c) => {
        try {
            await c.env.LIBRARY_DB.prepare("SELECT 1").first();
            return c.json({ status: "ready", service: "library-service" });
        } catch {
            return problemResponse(c, 503, "database-unavailable", "Service Unavailable", "D1 database is unreachable.");
        }
    });

    app.route("/api/v1/documents", documentRoutes);
    app.route("/internal/v1", internalRoutes);

    return app;
}

export default createLibraryApp();
