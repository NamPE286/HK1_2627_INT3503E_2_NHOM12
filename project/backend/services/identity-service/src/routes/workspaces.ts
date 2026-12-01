import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { problemResponse, requireAuth, zodErrorHook } from "../http";
import { buildWorkspaceEvent, scheduleOutboxRelay } from "../outbox";
import { addMemberSchema, authorizeQuerySchema, createWorkspaceSchema, listWorkspacesQuerySchema } from "../schemas";
import type { AppVars, Env, WorkspaceRow } from "../types";

export function createWorkspaceRoutes(): Hono<{ Bindings: Env; Variables: AppVars }> {
    const app = new Hono<{ Bindings: Env; Variables: AppVars }>();

    app.use("/api/v1/workspaces", requireAuth);
    app.use("/api/v1/workspaces/*", requireAuth);

    app.get("/api/v1/workspaces", zValidator("query", listWorkspacesQuerySchema, zodErrorHook), async (c) => {
        const claims = c.get("claims")!;
        const { limit, cursor } = c.req.valid("query");

        const sql = `SELECT w.id, w.name, w.owner_user_id AS owner_id, w.status, w.created_at, wm.member_role
             FROM workspaces w
             JOIN workspace_members wm ON wm.workspace_id = w.id
             WHERE wm.user_id = ? AND w.status = 'ACTIVE' ${cursor ? "AND w.created_at < ?" : ""}
             ORDER BY w.created_at DESC
             LIMIT ?`;
        const binds = cursor ? [claims.sub, cursor, limit + 1] : [claims.sub, limit + 1];
        const rows = (await c.env.IDENTITY_DB.prepare(sql).bind(...binds).all<WorkspaceRow>()).results ?? [];

        const hasMore = rows.length > limit;
        const page = rows.slice(0, limit);
        const nextCursor = hasMore && page.length > 0 ? page[page.length - 1].created_at : null;

        return c.json({
            items: page.map((w) => ({
                id: w.id,
                name: w.name,
                owner_user_id: w.owner_id,
                role: w.member_role ?? "VIEWER",
                status: w.status,
                created_at: w.created_at,
            })),
            pagination: { limit, next_cursor: nextCursor, has_more: hasMore },
        }, 200);
    });

    app.post("/api/v1/workspaces", zValidator("json", createWorkspaceSchema, zodErrorHook), async (c) => {
        const claims = c.get("claims")!;
        const { name } = c.req.valid("json");
        const correlationId = c.get("requestId");
        const workspaceId = crypto.randomUUID();
        const now = new Date().toISOString();
        const envelope = buildWorkspaceEvent("workspace.created", correlationId, workspaceId, {
            workspace_id: workspaceId,
            name,
            owner_id: claims.sub,
        });

        await c.env.IDENTITY_DB.batch([
            c.env.IDENTITY_DB.prepare(
                "INSERT INTO workspaces (id, name, owner_user_id, status, created_at) VALUES (?, ?, ?, 'ACTIVE', ?)",
            ).bind(workspaceId, name, claims.sub, now),
            c.env.IDENTITY_DB.prepare(
                "INSERT INTO workspace_members (workspace_id, user_id, member_role, created_at) VALUES (?, ?, 'OWNER', ?)",
            ).bind(workspaceId, claims.sub, now),
            c.env.IDENTITY_DB.prepare(
                "INSERT INTO outbox_events (event_id, event_type, workspace_id, correlation_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            ).bind(envelope.event_id, envelope.event_type, workspaceId, correlationId, JSON.stringify(envelope), now),
        ]);

        scheduleOutboxRelay(c, c.env, envelope, correlationId);
        return c.json({ id: workspaceId, name, owner_user_id: claims.sub, role: "OWNER", status: "ACTIVE", created_at: now }, 201, {
            location: `/api/v1/workspaces/${workspaceId}`,
        });
    });

    app.get("/api/v1/workspaces/:workspaceId", async (c) => {
        const claims = c.get("claims")!;
        const workspaceId = c.req.param("workspaceId");
        const row = await c.env.IDENTITY_DB.prepare(
            `SELECT w.id, w.name, w.owner_user_id AS owner_id, w.status, w.created_at, wm.member_role
             FROM workspaces w
             JOIN workspace_members wm ON wm.workspace_id = w.id
             WHERE w.id = ? AND wm.user_id = ? AND w.status = 'ACTIVE'`,
        )
            .bind(workspaceId, claims.sub)
            .first<WorkspaceRow>();

        if (!row) {
            return problemResponse(c, 403, "forbidden", "Forbidden", "Workspace does not exist or caller is not a member.");
        }
        return c.json({ id: row.id, name: row.name, owner_user_id: row.owner_id, role: row.member_role ?? "VIEWER", status: row.status, created_at: row.created_at }, 200);
    });

    app.delete("/api/v1/workspaces/:workspaceId", async (c) => {
        const claims = c.get("claims")!;
        const workspaceId = c.req.param("workspaceId");
        const member = await c.env.IDENTITY_DB.prepare(
            `SELECT wm.member_role AS role FROM workspace_members wm
             JOIN workspaces w ON w.id = wm.workspace_id
             WHERE wm.workspace_id = ? AND wm.user_id = ? AND w.status = 'ACTIVE'`,
        )
            .bind(workspaceId, claims.sub)
            .first<{ role: string }>();

        if (!member || member.role !== "OWNER") {
            return problemResponse(c, 403, "forbidden", "Forbidden", "Only workspace OWNER can delete a workspace.");
        }

        const correlationId = c.get("requestId");
        const now = new Date().toISOString();
        const envelope = buildWorkspaceEvent("workspace.deleted", correlationId, workspaceId, {
            workspace_id: workspaceId,
            name: workspaceId,
        });

        await c.env.IDENTITY_DB.batch([
            c.env.IDENTITY_DB.prepare("UPDATE workspaces SET status = 'DELETING' WHERE id = ?").bind(workspaceId),
            c.env.IDENTITY_DB.prepare(
                "INSERT INTO outbox_events (event_id, event_type, workspace_id, correlation_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            ).bind(envelope.event_id, envelope.event_type, workspaceId, correlationId, JSON.stringify(envelope), now),
        ]);

        scheduleOutboxRelay(c, c.env, envelope, correlationId);
        return c.body(null, 202);
    });

    app.post("/api/v1/workspaces/:workspaceId/members", zValidator("json", addMemberSchema, zodErrorHook), async (c) => {
        const claims = c.get("claims")!;
        const workspaceId = c.req.param("workspaceId");
        const caller = await c.env.IDENTITY_DB.prepare(
            `SELECT wm.member_role AS role FROM workspace_members wm
             JOIN workspaces w ON w.id = wm.workspace_id
             WHERE wm.workspace_id = ? AND wm.user_id = ? AND w.status = 'ACTIVE'`,
        )
            .bind(workspaceId, claims.sub)
            .first<{ role: string }>();

        if (!caller || caller.role !== "OWNER") {
            return problemResponse(c, 403, "forbidden", "Forbidden", "Only workspace OWNER can add members.");
        }

        const { email, role } = c.req.valid("json");
        const target = await c.env.IDENTITY_DB.prepare("SELECT id, email, full_name FROM users WHERE email = ?")
            .bind(email)
            .first<{ id: string; email: string; full_name: string }>();
        if (!target) {
            return problemResponse(c, 404, "user-not-found", "Not Found", "Target user email not found.");
        }

        const now = new Date().toISOString();
        await c.env.IDENTITY_DB.prepare(
            "INSERT OR REPLACE INTO workspace_members (workspace_id, user_id, member_role, created_at) VALUES (?, ?, ?, ?)",
        )
            .bind(workspaceId, target.id, role, now)
            .run();

        return c.json({ workspace_id: workspaceId, user_id: target.id, email: target.email, full_name: target.full_name, role, created_at: now }, 201);
    });

    app.get("/internal/v1/workspaces/:workspaceId/authorize", zValidator("query", authorizeQuerySchema, zodErrorHook), async (c) => {
        const workspaceId = c.req.param("workspaceId");
        const { user_id } = c.req.valid("query");
        const row = await c.env.IDENTITY_DB.prepare(
            `SELECT wm.member_role
             FROM workspace_members wm
             JOIN workspaces w ON w.id = wm.workspace_id
             WHERE wm.workspace_id = ? AND wm.user_id = ? AND w.status = 'ACTIVE'`,
        )
            .bind(workspaceId, user_id)
            .first<{ member_role: string }>();

        return c.json({ allowed: Boolean(row), role: row?.member_role ?? null }, 200);
    });

    return app;
}
