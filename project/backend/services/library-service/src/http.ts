import type { Context, MiddlewareHandler } from "hono";
import type { ZodError } from "zod";
import type { AppVars, Env } from "./types";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function problemResponse(
    c: Context,
    status: number,
    code: string,
    title: string,
    detail: string,
): Response {
    const traceId = (c.get("requestId") as string | undefined) ?? "unknown";
    return c.json(
        {
            type: `https://lexide.local/errors/${code}`,
            title,
            status,
            detail,
            instance: c.req.path,
            trace_id: traceId,
        },
        status as 400 | 401 | 403 | 404 | 409 | 413 | 422 | 500 | 503,
    );
}

export const requireWorkspace: MiddlewareHandler<{ Bindings: Env; Variables: AppVars }> = async (c, next) => {
    const workspaceId = c.req.header("x-workspace-id")?.trim() ?? "";
    if (!UUID_RE.test(workspaceId)) {
        return problemResponse(
            c,
            400,
            "invalid-workspace-id",
            "Invalid Workspace ID",
            "Header x-workspace-id must be a valid UUID.",
        );
    }
    c.set("workspaceId", workspaceId);
    await next();
};

export function zodErrorHook(
    result: { success: boolean; error?: ZodError },
    c: Context,
): Response | undefined {
    if (result.success) {
        return undefined;
    }
    const detail = result.error?.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ") ?? "Invalid request";
    return problemResponse(c, 400, "validation-error", "Validation Error", detail);
}

export async function sha256Hex(input: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function logJson(level: "info" | "warn" | "error", msg: string, fields: Record<string, unknown> = {}): void {
    console.log(JSON.stringify({ level, service: "library-service", msg, ...fields, ts: new Date().toISOString() }));
}
