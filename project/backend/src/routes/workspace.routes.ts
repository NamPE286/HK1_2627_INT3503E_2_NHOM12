import { zValidator } from "@hono/zod-validator";
import { Hono, type Context } from "hono";
import { WorkspaceController } from "../controllers/workspace.controller";
import { requireAuth, requireWorkspaceMemberManagement } from "../middlewares/guards";
import type { AppEnv } from "../types";
import {
    addMemberSchema,
    createWorkspaceSchema,
    listWorkspacesQuerySchema,
    workspaceIdParamSchema,
} from "../validators/workspace.validator";
import { problemResponse, zodErrorHook } from "../views/problem.view";

const validateWorkspaceId = zValidator("param", workspaceIdParamSchema, (result, c: Context<AppEnv>) => {
    if (!result.success) {
        return problemResponse(c, 400, "invalid-workspace-id", "Invalid Workspace ID", "Path workspaceId must be a valid UUID.");
    }
    c.set("workspaceId", result.data.workspaceId);
});

export function createWorkspaceRoutes(): Hono<AppEnv> {
    const app = new Hono<AppEnv>();

    app.use("/api/v1/workspaces", requireAuth);
    app.use("/api/v1/workspaces/*", requireAuth);

    app.get("/api/v1/workspaces", zValidator("query", listWorkspacesQuerySchema, zodErrorHook), (c) =>
        WorkspaceController.list(c, c.req.valid("query")),
    );
    app.post("/api/v1/workspaces", zValidator("json", createWorkspaceSchema, zodErrorHook), (c) =>
        WorkspaceController.create(c, c.req.valid("json")),
    );
    app.get("/api/v1/workspaces/:workspaceId", validateWorkspaceId, (c) => WorkspaceController.get(c));
    app.delete("/api/v1/workspaces/:workspaceId", validateWorkspaceId, (c) => WorkspaceController.remove(c));
    app.post(
        "/api/v1/workspaces/:workspaceId/members",
        validateWorkspaceId,
        requireWorkspaceMemberManagement,
        zValidator("json", addMemberSchema, zodErrorHook),
        (c) => WorkspaceController.addMember(c, c.req.valid("json")),
    );

    return app;
}
