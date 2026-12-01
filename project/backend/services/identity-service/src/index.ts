import { Hono } from "hono";
import { requestId } from "hono/request-id";
import { getOrCreateRsaKeyPair } from "./crypto";
import { logJson, problemResponse } from "./http";
import { createAuthRoutes } from "./routes/auth";
import { createWorkspaceRoutes } from "./routes/workspaces";
import type { AppVars, Env } from "./types";

export function createIdentityApp(): Hono<{ Bindings: Env; Variables: AppVars }> {
    const app = new Hono<{ Bindings: Env; Variables: AppVars }>();

    app.use("*", requestId({ headerName: "X-Correlation-Id" }));

    app.use("*", async (c, next) => {
        const start = performance.now();
        await next();
        logJson("info", c.get("requestId"), "request completed", {
            method: c.req.method,
            path: new URL(c.req.url).pathname,
            status: c.res.status,
            duration_ms: Number((performance.now() - start).toFixed(2)),
        });
    });

    app.get("/healthz", (c) => c.json({ status: "ok", service: "identity-service", version: "1.0.0" }));

    app.get("/ready", async (c) => {
        try {
            await c.env.IDENTITY_DB.prepare("SELECT 1").first();
            const kvKeys = await c.env.IDENTITY_KV.get("identity:rsa-keypair:v1", "json");
            return c.json({
                status: "ready",
                service: "identity-service",
                checks: { db: "ok", jwks: kvKeys ? "ok" : "uninitialized" },
            });
        } catch (err) {
            return problemResponse(c, 503, "not-ready", "Service Unavailable", err instanceof Error ? err.message : "Database unavailable");
        }
    });

    app.get("/.well-known/jwks.json", async (c) => {
        const keys = await getOrCreateRsaKeyPair(c.env.IDENTITY_KV);
        return c.json({ keys: [keys.publicJwk] }, 200);
    });

    app.route("/", createAuthRoutes());
    app.route("/", createWorkspaceRoutes());

    app.onError((err, c) => {
        logJson("error", c.get("requestId"), "unhandled error", { error: err.message });
        return problemResponse(c, 500, "internal-error", "Internal Server Error", "Unexpected identity-service error.");
    });

    return app;
}

const app = createIdentityApp();

export default {
    fetch: app.fetch,
};
