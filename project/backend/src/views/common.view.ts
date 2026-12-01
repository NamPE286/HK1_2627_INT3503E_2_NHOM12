import type { Context } from "hono";
import type { AppEnv } from "../types";

export function renderCachedJson(
    c: Context<AppEnv>,
    responseBody: string,
    statusCode: number,
): Response {
    return c.newResponse(responseBody, statusCode as never, {
        "content-type": "application/json; charset=utf-8",
        "x-correlation-id": c.get("requestId"),
    });
}
