import { Hono } from "hono";
import { cors } from "hono/cors";
import { requestId } from "hono/request-id";
import { notFoundHandler, onErrorHandler, requestLogger } from "./middlewares/error-handler";
import { rateLimit } from "./middlewares/guards";
import { API_V2_VERSION, API_VERSION, API_VERSION_HEADER } from "./lib/version";
import { registerRoutes } from "./routes";
import type { AppEnv } from "./types";

export function createApp(): Hono<AppEnv> {
    const app = new Hono<AppEnv>();

    app.use("*", async (c, next) => {
        await next();
        c.res.headers.set(API_VERSION_HEADER, c.req.path.startsWith("/api/v2/") ? API_V2_VERSION : API_VERSION);
    });
    app.use("*", requestId({ headerName: "X-Correlation-Id", limitLength: 128 }));
    app.use("*", requestLogger);
    app.use("*", cors({
        origin: (origin, c) => {
            const allowed = c.env.ALLOWED_ORIGIN?.trim();
            if (!allowed || allowed === "*") return "*";
            return allowed === origin ? origin : null;
        },
        allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allowHeaders: ["Authorization", "Content-Type", "X-Workspace-Id", "Idempotency-Key", "If-None-Match", "X-Correlation-Id"],
        exposeHeaders: ["X-Correlation-Id", API_VERSION_HEADER, "Location", "Retry-After", "ETag", "Deprecation", "Sunset", "Link"],
        maxAge: 86400,
    }));
    app.use("/api/*", rateLimit);

    registerRoutes(app);

    app.notFound(notFoundHandler);
    app.onError(onErrorHandler);

    return app;
}
