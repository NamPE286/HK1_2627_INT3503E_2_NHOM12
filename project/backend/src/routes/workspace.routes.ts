import { zValidator } from "@hono/zod-validator";
import { Hono, type Context } from "hono";
import { WorkspaceController } from "../controllers/workspace.controller";
import { requireAuth, requireWorkspaceOwner } from "../middlewares/guards";
import { validate } from "../middlewares/validate";
import type { AppEnv } from "../types";
import {
    addMemberSchema,
    createWorkspaceSchema,
    listWorkspacesQuerySchema,
    workspaceIdParamSchema,
} from "../validators/workspace.validator";
import { problemResponse } from "../views/problem.view";

const validateWorkspaceId = zValidator("param", workspaceIdParamSchema, (result, c: Context<AppEnv>) => {
    if (!result.success) {
        return problemResponse(c, 400, "invalid-workspace-id", "Invalid Workspace ID", "Path workspaceId must be a valid UUID.");
    }
    c.set("workspaceId", result.data.workspaceId);
});

export function createWorkspaceRoutes(): Hono<AppEnv> {
    const app = new Hono<AppEnv>();

    app.use("*", requireAuth);

    app.get("/", validate("query", listWorkspacesQuerySchema), (c) =>
        WorkspaceController.list(c, c.req.valid("query")),
    );
    app.post("/", validate("json", createWorkspaceSchema), (c) =>
        WorkspaceController.create(c, c.req.valid("json")),
    );
    app.get("/:workspaceId", validateWorkspaceId, (c) => WorkspaceController.get(c));
    app.delete(
        "/:workspaceId",
        validateWorkspaceId,
        requireWorkspaceOwner("Only workspace OWNER can delete a workspace."),
        (c) => WorkspaceController.remove(c),
    );
    app.post(
        "/:workspaceId/members",
        validateWorkspaceId,
        requireWorkspaceOwner("Only workspace OWNER can add members."),
        validate("json", addMemberSchema),
        (c) => WorkspaceController.addMember(c, c.req.valid("json")),
    );

    return app;
}
