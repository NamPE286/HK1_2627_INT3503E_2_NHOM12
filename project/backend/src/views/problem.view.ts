import type { Context } from "hono";
import type { ProblemDetails } from "../../contracts/types";
import type { AppEnv } from "../types";

export function problemResponse(
    c: Context<AppEnv>,
    status: number,
    slug: string,
    title: string,
    detail: string,
    opts?: {
        errors?: Array<{ field: string; message: string }>;
        extraHeaders?: Record<string, string>;
    },
): Response {
    const correlationId = c.get("requestId") ?? "unknown";
    const body: ProblemDetails = {
        type: `https://lexide.local/problems/${slug}`,
        title,
        status,
        detail,
        instance: new URL(c.req.url).pathname,
        correlation_id: correlationId,
        code: slug.replaceAll("-", "_").toUpperCase(),
        ...(opts?.errors ? { errors: opts.errors } : {}),
    };
    return c.newResponse(JSON.stringify(body), status as never, {
        ...opts?.extraHeaders,
        "content-type": "application/problem+json; charset=utf-8",
        "x-correlation-id": correlationId,
        ...(status === 401 ? { "www-authenticate": "Bearer" } : {}),
    });
}

export function zodErrorHook(
    result: { success: boolean; error?: { issues: Array<{ path: (string | number)[]; message: string }> } },
    c: Context<AppEnv>,
): Response | void {
    if (!result.success && result.error) {
        const errors = result.error.issues.map((i) => ({
            field: i.path.join(".") || "body",
            message: i.message,
        }));
        return problemResponse(c, 400, "validation-error", "Bad Request", errors[0]?.message ?? "Validation failed.", {
            errors,
        });
    }
}
