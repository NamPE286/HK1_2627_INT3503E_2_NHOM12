/**
 * Application factory (ElysiaJS) — phạm vi 1.0 (Auth, RBAC, Users, AuditLogs, Health, OpenAPI).
 * `createApp(deps)` nhận DB (PostgreSQL / PGlite) và EphemeralStore (Redis / RAM fallback).
 *
 *   /api/v1/auth/*       Đăng ký, đăng nhập & quản lý phiên trên Redis/RAM
 *   /api/v1/*            API nghiệp vụ theo docs/api-design/open-api.yaml (mặc định DENY)
 *   /docs                Swagger UI · /api/v1/openapi.json
 *   /healthz · /readyz   Ops
 */
import { cors } from "@elysiajs/cors";
import { Elysia } from "elysia";
import type { AppDeps } from "./deps.js";
import { log } from "./lib/logger.js";
import { ProblemError, problemResponse } from "./lib/problem.js";
import { getRequestMeta, initRequestMeta } from "./lib/request-context.js";
import { adminUsersRoutes } from "./modules/admin-users/routes.js";
import { auditLogsRoutes } from "./modules/audit-logs/routes.js";
import { authRoutes } from "./modules/auth/routes.js";
import { healthRoutes } from "./modules/health/routes.js";
import { usersRoutes } from "./modules/users/routes.js";
import { openapiRoutes } from "./openapi.js";

const BODY_METHODS = new Set(["POST", "PUT", "PATCH"]);

function fromValidation(error: unknown, method: string): ProblemError {
  const e = error as { type?: string; all?: { path?: string; message?: string; summary?: string }[] };
  const errors = (e.all ?? []).map((i) => ({
    field: (i.path ?? "").replace(/^\//, "").replaceAll("/", "."),
    code: "INVALID",
    message: i.summary ?? i.message ?? "Không hợp lệ",
  }));
  const isParamError = e.type ? e.type !== "body" : !BODY_METHODS.has(method);
  if (isParamError) {
    return new ProblemError(400, "INVALID_QUERY_PARAMETER", "Tham số không hợp lệ.", {
      title: "Invalid query parameter",
      errors,
    });
  }
  return new ProblemError(422, "VALIDATION_ERROR", "Request body không hợp lệ.", { errors });
}

export function createApp(deps: AppDeps) {
  const { config } = deps;

  return (
    new Elysia({ normalize: false })
      .use(
        cors({
          origin: config.CORS_ORIGINS,
          credentials: true,
          methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
          allowedHeaders: [
            "Authorization",
            "Content-Type",
            "If-Match",
            "If-None-Match",
            "Idempotency-Key",
            "X-Request-Id",
          ],
          exposeHeaders: ["ETag", "Location", "Link", "X-Request-Id", "Retry-After"],
        }),
      )
      // ── Request context: X-Request-Id + security headers + 415 cho body không phải JSON ──
      .onRequest(({ request, set }) => {
        const meta = initRequestMeta(request);
        set.headers["x-request-id"] = meta.id;
        set.headers["x-content-type-options"] = "nosniff";

        const path = new URL(request.url).pathname;
        const ct = request.headers.get("content-type") ?? "";
        const hasBody = request.body !== null;
        if (path.startsWith("/api/v1/") && BODY_METHODS.has(request.method) && hasBody) {
          const ok = /^application\/(merge-patch\+)?json\b/i.test(ct);
          if (!ok) {
            return problemResponse(
              new ProblemError(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type phải là application/json."),
              path,
              meta.id,
            );
          }
        }
      })
      .onParse(async ({ request, contentType }) => {
        if (contentType === "application/merge-patch+json") {
          const raw = await request.text();
          try {
            return JSON.parse(raw);
          } catch {
            throw new ProblemError(400, "MALFORMED_REQUEST", "Body không phải JSON hợp lệ.");
          }
        }
      })
      .onAfterResponse(({ request, set }) => {
        const meta = getRequestMeta(request);
        const ms = Math.round((performance.now() - meta.start) * 100) / 100;
        log(ms > 500 ? "warn" : "info", "request", {
          request_id: meta.id,
          method: request.method,
          path: new URL(request.url).pathname,
          status: set.status,
          duration_ms: ms,
        });
      })
      // ── Lỗi toàn cục → application/problem+json (RFC 9457) ──
      .onError(({ code, error, request, set }) => {
        const meta = getRequestMeta(request);
        const path = new URL(request.url).pathname;
        let problem: ProblemError;
        if (error instanceof ProblemError) problem = error;
        else if (code === "VALIDATION") problem = fromValidation(error, request.method);
        else if (code === "PARSE") problem = new ProblemError(400, "MALFORMED_REQUEST", "Body không phải JSON hợp lệ.");
        else if (code === "NOT_FOUND") problem = new ProblemError(404, "RESOURCE_NOT_FOUND", `Không có route ${path}.`);
        else {
          log("error", "unhandled_error", {
            request_id: meta.id,
            path,
            error: String(error),
            stack: (error as Error)?.stack,
          });
          problem = new ProblemError(500, "INTERNAL_ERROR", "Đã có lỗi xảy ra, vui lòng thử lại sau.");
        }
        set.status = problem.status;
        return problemResponse(problem, path, meta.id);
      })
      .use(healthRoutes(deps))
      .use(openapiRoutes)
      .group("/api/v1", (v1) =>
        v1
          .use(authRoutes(deps))
          .use(usersRoutes(deps))
          .use(adminUsersRoutes(deps))
          .use(auditLogsRoutes(deps)),
      )
  );
}

export type App = ReturnType<typeof createApp>;
