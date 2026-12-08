import type { Context } from "hono";
import type { WorkspaceRow } from "../models/workspace.model";
import type { AppEnv, PaginationMeta } from "../types";
import { renderJson, renderList } from "./common.view";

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
    return renderJson(c, formatWorkspace(row), status, location);
}

export function renderWorkspaceList(c: Context<AppEnv>, rows: WorkspaceRow[], pagination: PaginationMeta): Response {
    return renderList(c, rows.map(formatWorkspace), pagination);
}
