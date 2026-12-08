import type { Context } from "hono";
import type { AppEnv, PaginationMeta } from "../types";

export function renderJson<T>(
    c: Context<AppEnv>,
    data: T,
    status: 200 | 201 = 200,
    location?: string,
): Response {
    return c.json(data, status, location ? { location } : undefined);
}

export function renderList<T>(c: Context<AppEnv>, items: T[], pagination: PaginationMeta): Response {
    return c.json({ items, pagination }, 200);
}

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
