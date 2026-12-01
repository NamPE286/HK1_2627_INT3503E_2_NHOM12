import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ProblemDetails } from "../../../contracts/types";
import type { GatewayEnv } from "./types";

export function problemResponse(
    c: Context<GatewayEnv>,
    status: ContentfulStatusCode,
    slug: string,
    title: string,
    detail: string,
    extraHeaders?: Record<string, string>,
): Response {
    const correlationId = c.get("requestId");
    const body: ProblemDetails = {
        type: `https://lexide.local/problems/${slug}`,
        title,
        status,
        detail,
        instance: new URL(c.req.url).pathname,
        correlation_id: correlationId,
    };
    return c.newResponse(JSON.stringify(body), status, {
        "content-type": "application/problem+json; charset=utf-8",
        "x-correlation-id": correlationId,
        ...(extraHeaders ?? {}),
    });
}
