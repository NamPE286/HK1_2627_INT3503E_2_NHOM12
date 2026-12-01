import type { Context } from "hono";
import { findUserByEmail } from "../models/user.model";
import {
    createWorkspaceWithOwner,
    findMembership,
    findWorkspaceForUser,
    listWorkspacesForUser,
    softDeleteWorkspace,
    upsertWorkspaceMember,
} from "../models/workspace.model";
import type { AppEnv } from "../types";
import type { AddMemberInput, CreateWorkspaceInput, ListWorkspacesQuery } from "../validators/workspace.validator";
import { problemResponse } from "../views/problem.view";
import { renderWorkspace, renderWorkspaceList, renderWorkspaceMember } from "../views/workspace.view";

export const WorkspaceController = {
    async list(c: Context<AppEnv>, query: ListWorkspacesQuery): Promise<Response> {
        const claims = c.get("claims")!;
        const { rows, hasMore, nextCursor } = await listWorkspacesForUser(c.env.DB, claims.sub, query);
        return renderWorkspaceList(c, rows, {
            limit: query.limit,
            next_cursor: nextCursor,
            has_more: hasMore,
        });
    },

    async create(c: Context<AppEnv>, body: CreateWorkspaceInput): Promise<Response> {
        const claims = c.get("claims")!;
        const workspaceId = crypto.randomUUID();
        const now = new Date().toISOString();
        const row = await createWorkspaceWithOwner(c.env.DB, {
            id: workspaceId,
            name: body.name,
            owner_user_id: claims.sub,
            created_at: now,
        });
        return renderWorkspace(c, row, 201, `/api/v1/workspaces/${workspaceId}`);
    },

    async get(c: Context<AppEnv>): Promise<Response> {
        const claims = c.get("claims")!;
        const workspaceId = c.req.param("workspaceId")!;
        const row = await findWorkspaceForUser(c.env.DB, workspaceId, claims.sub);
        if (!row) {
            return problemResponse(
                c,
                403,
                "forbidden",
                "Forbidden",
                "Workspace does not exist or caller is not a member.",
            );
        }
        return renderWorkspace(c, row, 200);
    },

    async remove(c: Context<AppEnv>): Promise<Response> {
        const claims = c.get("claims")!;
        const workspaceId = c.req.param("workspaceId")!;
        const membership = await findMembership(c.env.DB, workspaceId, claims.sub);
        if (!membership.allowed || membership.role !== "OWNER") {
            return problemResponse(c, 403, "forbidden", "Forbidden", "Only workspace OWNER can delete a workspace.");
        }

        await softDeleteWorkspace(c.env.DB, workspaceId);
        return c.body(null, 204);
    },

    async addMember(c: Context<AppEnv>, body: AddMemberInput): Promise<Response> {
        const claims = c.get("claims")!;
        const workspaceId = c.req.param("workspaceId")!;
        const membership = await findMembership(c.env.DB, workspaceId, claims.sub);
        if (!membership.allowed || membership.role !== "OWNER") {
            return problemResponse(c, 403, "forbidden", "Forbidden", "Only workspace OWNER can add members.");
        }

        const target = await findUserByEmail(c.env.DB, body.email);
        if (!target) {
            return problemResponse(c, 404, "user-not-found", "Not Found", "Target user email not found.");
        }

        const now = new Date().toISOString();
        await upsertWorkspaceMember(c.env.DB, {
            workspace_id: workspaceId,
            user_id: target.id,
            role: body.role,
            created_at: now,
        });

        return renderWorkspaceMember(c, {
            workspace_id: workspaceId,
            user_id: target.id,
            email: target.email,
            full_name: target.full_name,
            role: body.role,
            created_at: now,
        });
    },
};
