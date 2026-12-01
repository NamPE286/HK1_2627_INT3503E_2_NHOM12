import type { Context, Next } from "hono";
import type { ProblemDetails } from "../../../contracts/types";
import { verifyRs256Jwt } from "./crypto";
import type { AppVars, Env } from "./types";

export function logJson(
    level: "info" | "warn" | "error",
    correlationId: string,
    msg: string,
    extra?: Record<string, unknown>,
): void {
    console.log(JSON.stringify({
        ts: new Date().toISOString(),
        level,
        service: "identity-service",
        correlation_id: correlationId,
        msg,
        ...extra,
    }));
}

export function problemResponse(
    c: Context<{ Bindings: Env; Variables: AppVars }>,
    status: number,
    slug: string,
    title: string,
    detail: string,
    errors?: Array<{ field: string; message: string }>,
): Response {
    const correlationId = c.get("requestId");
    const body: ProblemDetails = {
        type: `https://lexide.local/problems/${slug}`,
        title,
        status,
        detail,
        instance: new URL(c.req.url).pathname,
        correlation_id: correlationId,
        ...(errors ? { errors } : {}),
    };
    return c.newResponse(JSON.stringify(body), status as never, {
        "content-type": "application/problem+json; charset=utf-8",
    });
}

export function zodErrorHook(
    result: { success: boolean; error?: { issues: Array<{ path: (string | number)[]; message: string }> } },
    c: Context<{ Bindings: Env; Variables: AppVars }>,
): Response | void {
    if (!result.success && result.error) {
        const errors = result.error.issues.map((i) => ({
            field: i.path.join(".") || "body",
            message: i.message,
        }));
        return problemResponse(c, 400, "validation-error", "Bad Request", errors[0]?.message ?? "Validation failed.", errors);
    }
}

export async function requireAuth(c: Context<{ Bindings: Env; Variables: AppVars }>, next: Next): Promise<Response | void> {
    const authHeader = c.req.header("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
        return problemResponse(c, 401, "unauthorized", "Unauthorized", "Valid Bearer token is required.");
    }
    const claims = await verifyRs256Jwt(c.env.IDENTITY_KV, authHeader.slice(7).trim());
    if (!claims) {
        return problemResponse(c, 401, "unauthorized", "Unauthorized", "Invalid or expired Bearer token.");
    }
    c.set("claims", claims);
    await next();
}
