import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { matchedRoutes } from "hono/route";
import { logJson } from "../lib/logger";
import type { AppEnv } from "../types";
import { problemResponse } from "../views/problem.view";

export const requestLogger = createMiddleware<AppEnv>(async (c, next) => {
    const start = performance.now();
    await next();
    const route = matchedRoutes(c).find(({ method }) => method !== "ALL");
    logJson("info", c.get("requestId"), "request completed", {
        method: c.req.method,
        path: route?.path ?? "[unmatched]",
        status: c.res.status,
        duration_ms: Number((performance.now() - start).toFixed(2)),
        workspace_id: c.get("workspaceId") ?? null,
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
    // Hono throws this before the Zod hook sees a JSON validation result.
    if (err instanceof HTTPException && err.status === 400 && err.message === "Malformed JSON in request body") {
        return problemResponse(c, 400, "malformed-json", "Bad Request", "Request body must contain valid JSON.");
    }
    logJson("error", c.get("requestId"), "unhandled error");
    return problemResponse(c, 500, "internal-error", "Internal Server Error", "Unexpected backend error.");
}
