import { Hono } from "hono";
import { cors } from "hono/cors";
import { requestId } from "hono/request-id";
import { notFoundHandler, onErrorHandler, requestLogger } from "./middlewares/error-handler";
import { rateLimit } from "./middlewares/guards";
import { registerRoutes } from "./routes";
import type { AppEnv } from "./types";

export function createApp(): Hono<AppEnv> {
    const app = new Hono<AppEnv>();

    app.use("*", requestId({ headerName: "X-Correlation-Id", limitLength: 128 }));
    app.use("*", requestLogger);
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
    app.use("/api/*", rateLimit);

    registerRoutes(app);

    app.notFound(notFoundHandler);
    app.onError(onErrorHandler);

    return app;
}
