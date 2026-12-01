import { Hono } from "hono";
import { cors } from "hono/cors";
import { requestId } from "hono/request-id";
import { fetchJwksCached } from "./auth/jwks";
import { rateLimit, requireAuth, requireWorkspaceAccess } from "./middleware/guards";
import { problemResponse } from "./problem";
import { proxyToBinding } from "./proxy";
import type { GatewayEnv } from "./types";

export type { Env, GatewayEnv, GatewayVariables, VerifiedJwtClaims } from "./types";

function logJson(level: "info" | "warn" | "error", correlationId: string, msg: string, extra?: Record<string, unknown>): void {
    console.log(JSON.stringify({
        ts: new Date().toISOString(),
        level,
        service: "gateway",
        correlation_id: correlationId,
        msg,
        ...extra,
    }));
}

export function createGatewayApp(): Hono<GatewayEnv> {
    const app = new Hono<GatewayEnv>();

    app.use("*", requestId({ headerName: "X-Correlation-Id" }));
    app.use("*", cors({
        origin: (origin, c) => {
            const allowed = c.env.ALLOWED_ORIGIN?.trim();
            if (!allowed || allowed === "*") return "*";
            return allowed === origin ? origin : null;
        },
        allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allowHeaders: ["Authorization", "Content-Type", "X-Workspace-Id", "Idempotency-Key", "X-Correlation-Id"],
        exposeHeaders: ["X-Correlation-Id", "Location", "Retry-After"],
        maxAge: 86400,
    }));
    app.use("*", async (c, next) => {
        const start = performance.now();
        await next();
        logJson("info", c.get("requestId"), "gateway request", {
            method: c.req.method,
            path: new URL(c.req.url).pathname,
            status: c.res.status,
            duration_ms: Number((performance.now() - start).toFixed(2)),
        });
    });

    app.use("/api/*", rateLimit);

    app.get("/", (c) => c.json({
        service: "lexide-soa-gateway",
        version: "1.0.0",
        status: "ok",
        frontend_url: c.env.FRONTEND_URL ?? null,
    }));
    app.get("/healthz", (c) => c.json({ status: "ok", service: "gateway", version: "1.0.0" }));
    app.get("/ready", async (c) => {
        const correlationId = c.get("requestId");
        const checks: Record<string, string> = {};
        try {
            const keys = await fetchJwksCached(c.env, correlationId, false);
            checks.identity_jwks = keys.length > 0 ? "ok" : "empty";
            const libRes = await c.env.LIBRARY.fetch("http://library-service/healthz", {
                headers: { "x-correlation-id": correlationId },
            });
            checks.library = libRes.ok ? "ok" : "degraded";
            const ready = checks.identity_jwks === "ok" && checks.library === "ok";
            return c.json({ status: ready ? "ready" : "not-ready", service: "gateway", checks }, ready ? 200 : 503);
        } catch (err) {
            return problemResponse(c, 503, "not-ready", "Service Unavailable", err instanceof Error ? err.message : "Downstream check failed");
        }
    });

    app.all("/internal/*", (c) => problemResponse(c, 404, "not-found", "Not Found", "Route not exposed by gateway."));
    app.get("/.well-known/jwks.json", (c) => proxyToBinding(c, c.env.IDENTITY, "identity-service"));
    app.all("/api/v1/auth/*", (c) => proxyToBinding(c, c.env.IDENTITY, "identity-service"));
    app.all("/api/v1/workspaces/*", requireAuth, (c) => proxyToBinding(c, c.env.IDENTITY, "identity-service"));
    app.all("/api/v1/documents/*", requireAuth, requireWorkspaceAccess, (c) => proxyToBinding(c, c.env.LIBRARY, "library-service"));

    app.notFound((c) => problemResponse(c, 404, "not-found", "Not Found", `No gateway route matches ${new URL(c.req.url).pathname}.`));
    app.onError((err, c) => {
        logJson("error", c.get("requestId"), "gateway error", { error: err.message });
        return problemResponse(c, 500, "internal-error", "Internal Server Error", "Unexpected gateway error.");
    });

    return app;
}

const app = createGatewayApp();
export default { fetch: app.fetch };
