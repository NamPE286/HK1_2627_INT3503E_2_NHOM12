import { createMiddleware } from "hono/factory";
import { verifyRs256Jwt } from "../lib/crypto";
import { UUID_RE } from "../lib/hash";
import { findMembership } from "../models/workspace.model";
import type { AppEnv } from "../types";
import { problemResponse } from "../views/problem.view";

export const rateLimit = createMiddleware<AppEnv>(async (c, next) => {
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
            "Rate limit exceeded. Please retry later.",
            { extraHeaders: { "retry-after": "60" } },
        );
    }

    await next();
});

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
    const authHeader = c.req.header("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
        return problemResponse(
            c,
            401,
            "unauthorized",
            "Unauthorized",
            "Valid RS256 Bearer token is required.",
        );
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
        return problemResponse(
            c,
            401,
            "unauthorized",
            "Unauthorized",
            "Valid RS256 Bearer token is required.",
        );
    }

    const claims = await verifyRs256Jwt(c.env.KV, token);
    if (!claims) {
        return problemResponse(
            c,
            401,
            "unauthorized",
            "Unauthorized",
            "Invalid or expired Bearer token.",
        );
    }

    c.set("claims", claims);
    await next();
});

export const requireWorkspaceAccess = createMiddleware<AppEnv>(async (c, next) => {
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

    const workspaceId = c.req.header("x-workspace-id")?.trim() ?? "";
    if (!workspaceId) {
        return problemResponse(c, 400, "missing-workspace", "Bad Request", "X-Workspace-Id header is required.");
    }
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
    const authz = await findMembership(c.env.DB, workspaceId, claims.sub);
    if (!authz.allowed) {
        return problemResponse(
            c,
            403,
            "forbidden",
            "Forbidden",
            "Caller is not a member of the requested workspace.",
        );
    }

    if (authz.role) {
        c.set("workspaceRole", authz.role);
    }
    await next();
});

export const requireWorkspaceWrite = createMiddleware<AppEnv>(async (c, next) => {
    const role = c.get("workspaceRole");
    if (role !== "OWNER" && role !== "EDITOR") {
        return problemResponse(c, 403, "forbidden", "Forbidden", "Only workspace OWNER or EDITOR can write documents.");
    }
    await next();
});

export const requireWorkspaceMemberManagement = createMiddleware<AppEnv>(async (c, next) => {
    const claims = c.get("claims");
    const workspaceId = c.get("workspaceId");
    const membership = claims && workspaceId ? await findMembership(c.env.DB, workspaceId, claims.sub) : null;
    if (!membership?.allowed || membership.role !== "OWNER") {
        return problemResponse(c, 403, "forbidden", "Forbidden", "Only workspace OWNER can add members.");
    }
    await next();
});
