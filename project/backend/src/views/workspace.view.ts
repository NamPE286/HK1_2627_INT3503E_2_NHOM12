import type { Context } from "hono";
import type { WorkspaceRow } from "../models/workspace.model";
import type { AppEnv } from "../types";

export function formatWorkspace(row: WorkspaceRow) {
    return {
        id: row.id,
        name: row.name,
        owner_user_id: row.owner_id,
        role: row.member_role ?? "VIEWER",
        status: row.status,
        created_at: row.created_at,
    };
}

export function renderWorkspace(
    c: Context<AppEnv>,
    row: WorkspaceRow,
    status: 200 | 201,
    location?: string,
): Response {
    const headers = location ? { location } : undefined;
    return c.json(formatWorkspace(row), status, headers);
}

export function renderWorkspaceList(
    c: Context<AppEnv>,
    rows: WorkspaceRow[],
    pagination: { limit: number; next_cursor: string | null; has_more: boolean },
): Response {
    return c.json(
        {
            items: rows.map(formatWorkspace),
            pagination,
        },
        200,
    );
}

export function renderWorkspaceMember(
    c: Context<AppEnv>,
    member: {
        workspace_id: string;
        user_id: string;
        email: string;
        full_name: string;
        role: string;
        created_at: string;
    },
): Response {
    return c.json(member, 201);
}
