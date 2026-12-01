import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { problemResponse } from "./problem";
import type { GatewayEnv } from "./types";

const STRIPPED_HEADERS = [
    "host",
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
    "x-user-id",
    "x-user-role",
    "x-workspace-role",
];

export async function proxyToBinding(
    c: Context<GatewayEnv>,
    binding: Fetcher,
    serviceHost: string,
): Promise<Response> {
    const incomingUrl = new URL(c.req.url);
    const targetUrl = `http://${serviceHost}${incomingUrl.pathname}${incomingUrl.search}`;
    const correlationId = c.get("requestId");

    const headers = new Headers(c.req.raw.headers);
    for (const h of STRIPPED_HEADERS) {
        headers.delete(h);
    }
    headers.set("x-correlation-id", correlationId);

    const claims = c.get("claims");
    if (claims) {
        headers.set("x-user-id", claims.sub);
        headers.set("x-user-role", claims.role);
    }
    const workspaceRole = c.get("workspaceRole");
    if (workspaceRole) {
        headers.set("x-workspace-role", workspaceRole);
    }

    const init: RequestInit = { method: c.req.method, headers };
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
        init.body = c.req.raw.body;
    }

    try {
        const upstream = await binding.fetch(targetUrl, init);
        const respHeaders = new Headers(upstream.headers);
        respHeaders.set("x-correlation-id", correlationId);
        return c.newResponse(
            upstream.body,
            upstream.status as ContentfulStatusCode,
            Object.fromEntries(respHeaders.entries()),
        );
    } catch {
        return problemResponse(c, 502, "bad-gateway", "Bad Gateway", "Upstream service request failed.");
    }
}
