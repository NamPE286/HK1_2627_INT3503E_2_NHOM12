import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { logJson } from "../lib/logger";
import type { AppEnv } from "../types";
import { problemResponse } from "../views/problem.view";

export const requestLogger = createMiddleware<AppEnv>(async (c, next) => {
    const start = performance.now();
    await next();
    logJson("info", c.get("requestId"), "request completed", {
        method: c.req.method,
        path: new URL(c.req.url).pathname,
        status: c.res.status,
        duration_ms: Number((performance.now() - start).toFixed(2)),
    });
});

export function notFoundHandler(c: Context<AppEnv>): Response {
    return problemResponse(
        c,
        404,
        "not-found",
        "Not Found",
        `No route matches ${new URL(c.req.url).pathname}.`,
    );
}

export function onErrorHandler(err: Error, c: Context<AppEnv>): Response {
    logJson("error", c.get("requestId"), "unhandled error", {
        error: err instanceof Error ? err.message : String(err),
    });
    return problemResponse(c, 500, "internal-error", "Internal Server Error", "Unexpected backend error.");
}
