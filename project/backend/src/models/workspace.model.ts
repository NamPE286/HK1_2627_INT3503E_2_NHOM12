import { decodeKeysetCursor, encodeKeysetCursor } from "../lib/cursor";

export interface WorkspaceRow {
    id: string;
    name: string;
    owner_id: string;
    status: string;
    created_at: string;
    member_role?: string;
}

export interface WorkspaceMembership {
    allowed: boolean;
    role: string | null;
}

export async function findMembership(
    db: D1Database,
    workspaceId: string,
    userId: string,
): Promise<WorkspaceMembership> {
    const row = await db
        .prepare(
            `SELECT wm.member_role
             FROM workspace_members wm
             JOIN workspaces w ON w.id = wm.workspace_id
             WHERE wm.workspace_id = ? AND wm.user_id = ? AND w.status = 'ACTIVE'`,
        )
        .bind(workspaceId, userId)
        .first<{ member_role: string }>();

    return {
        allowed: Boolean(row),
        role: row?.member_role ?? null,
    };
}

export async function listWorkspacesForUser(
    db: D1Database,
    userId: string,
    opts: { limit: number; cursor?: string },
): Promise<{ rows: WorkspaceRow[]; hasMore: boolean; nextCursor: string | null }> {
    const decodedCursor = opts.cursor ? decodeKeysetCursor(opts.cursor) : null;
    if (opts.cursor && !decodedCursor) {
        throw new Error("Invalid pagination cursor.");
    }

    const sql = `SELECT w.id, w.name, w.owner_user_id AS owner_id, w.status, w.created_at, wm.member_role
         FROM workspaces w
         JOIN workspace_members wm ON wm.workspace_id = w.id
         WHERE wm.user_id = ? AND w.status = 'ACTIVE' ${decodedCursor ? "AND (w.created_at < ? OR (w.created_at = ? AND w.id < ?))" : ""}
         ORDER BY w.created_at DESC, w.id DESC
         LIMIT ?`;
    const binds = decodedCursor
        ? [userId, decodedCursor.t, decodedCursor.t, decodedCursor.id, opts.limit + 1]
        : [userId, opts.limit + 1];
    const results = (await db.prepare(sql).bind(...binds).all<WorkspaceRow>()).results ?? [];

    const hasMore = results.length > opts.limit;
    const rows = results.slice(0, opts.limit);
    const nextCursor =
        hasMore && rows.length > 0 ? encodeKeysetCursor(rows[rows.length - 1]!.created_at, rows[rows.length - 1]!.id) : null;

    return { rows, hasMore, nextCursor };
}

export async function findWorkspaceForUser(
    db: D1Database,
    workspaceId: string,
    userId: string,
): Promise<WorkspaceRow | null> {
    return await db
        .prepare(
            `SELECT w.id, w.name, w.owner_user_id AS owner_id, w.status, w.created_at, wm.member_role
             FROM workspaces w
             JOIN workspace_members wm ON wm.workspace_id = w.id
             WHERE w.id = ? AND wm.user_id = ? AND w.status = 'ACTIVE'`,
        )
        .bind(workspaceId, userId)
        .first<WorkspaceRow>();
}

export async function createWorkspaceWithOwner(
    db: D1Database,
    input: { id: string; name: string; owner_user_id: string; created_at: string },
): Promise<WorkspaceRow> {
    await db.batch([
        db.prepare(
            "INSERT INTO workspaces (id, name, owner_user_id, status, created_at) VALUES (?, ?, ?, 'ACTIVE', ?)",
        ).bind(input.id, input.name, input.owner_user_id, input.created_at),
        db.prepare(
            "INSERT INTO workspace_members (workspace_id, user_id, member_role, created_at) VALUES (?, ?, 'OWNER', ?)",
        ).bind(input.id, input.owner_user_id, input.created_at),
    ]);

    return {
        id: input.id,
        name: input.name,
        owner_id: input.owner_user_id,
        status: "ACTIVE",
        created_at: input.created_at,
        member_role: "OWNER",
    };
}

export async function softDeleteWorkspace(db: D1Database, workspaceId: string): Promise<void> {
    await db.prepare("UPDATE workspaces SET status = 'DELETED' WHERE id = ?").bind(workspaceId).run();
}

export async function upsertWorkspaceMember(
    db: D1Database,
    input: { workspace_id: string; user_id: string; role: string; created_at: string },
): Promise<void> {
    await db
        .prepare("INSERT OR REPLACE INTO workspace_members (workspace_id, user_id, member_role, created_at) VALUES (?, ?, ?, ?)")
        .bind(input.workspace_id, input.user_id, input.role, input.created_at)
        .run();
}
