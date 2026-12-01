import { createMiddleware } from "hono/factory";
import { verifyBearerJwtViaJwks } from "../auth/jwks";
import { problemResponse } from "../problem";
import type { GatewayEnv } from "../types";

export const rateLimit = createMiddleware<GatewayEnv>(async (c, next) => {
    const limiter = c.env.RATE_LIMITER;
    if (!limiter) {
        await next();
        return;
    }

    const key = c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for") ?? "local";
    const { success } = await limiter.limit({ key });
    if (!success) {
        return problemResponse(
            c,
            429,
            "rate-limit-exceeded",
            "Too Many Requests",
            "Gateway rate limit exceeded. Please retry later.",
            { "retry-after": "60" },
        );
    }

    await next();
});

export const requireAuth = createMiddleware<GatewayEnv>(async (c, next) => {
    const claims = await verifyBearerJwtViaJwks(
        c.env,
        c.req.header("authorization"),
        c.get("requestId"),
    );
    if (!claims) {
        return problemResponse(
            c,
            401,
            "unauthorized",
            "Unauthorized",
            "Valid RS256 Bearer token is required.",
        );
    }

    c.set("claims", claims);
    await next();
});

export const requireWorkspaceAccess = createMiddleware<GatewayEnv>(async (c, next) => {
    const claims = c.get("claims");
    if (!claims) {
        return problemResponse(
            c,
            401,
            "unauthorized",
            "Unauthorized",
            "Valid RS256 Bearer token is required.",
        );
    }

    const workspaceId = c.req.header("x-workspace-id")?.trim();
    if (!workspaceId) {
        return problemResponse(c, 400, "missing-workspace", "Bad Request", "X-Workspace-Id header is required.");
    }

    const correlationId = c.get("requestId");
    let authzRes: Response;
    try {
        authzRes = await c.env.IDENTITY.fetch(
            `http://identity-service/internal/v1/workspaces/${encodeURIComponent(workspaceId)}/authorize?user_id=${encodeURIComponent(claims.sub)}`,
            { headers: { "x-correlation-id": correlationId } },
        );
    } catch {
        return problemResponse(c, 503, "service-unavailable", "Service Unavailable", "Identity authorization service unavailable.");
    }

    if (authzRes.status >= 500) {
        return problemResponse(c, 503, "service-unavailable", "Service Unavailable", "Identity authorization service unavailable.");
    }
    if (!authzRes.ok) {
        return problemResponse(c, 403, "forbidden", "Forbidden", "Unable to authorize workspace membership.");
    }

    const authz = (await authzRes.json()) as { allowed?: boolean; role?: string };
    if (!authz.allowed) {
        return problemResponse(c, 403, "forbidden", "Forbidden", "Caller is not a member of the requested workspace.");
    }

    if (authz.role) {
        c.set("workspaceRole", authz.role);
    }
    await next();
});
