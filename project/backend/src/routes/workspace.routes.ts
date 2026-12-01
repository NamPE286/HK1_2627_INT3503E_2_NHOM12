import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { WorkspaceController } from "../controllers/workspace.controller";
import { requireAuth } from "../middlewares/guards";
import type { AppEnv } from "../types";
import {
    addMemberSchema,
    createWorkspaceSchema,
    listWorkspacesQuerySchema,
} from "../validators/workspace.validator";
import { zodErrorHook } from "../views/problem.view";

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
    app.get("/api/v1/workspaces/:workspaceId", (c) => WorkspaceController.get(c));
    app.delete("/api/v1/workspaces/:workspaceId", (c) => WorkspaceController.remove(c));
    app.post("/api/v1/workspaces/:workspaceId/members", zValidator("json", addMemberSchema, zodErrorHook), (c) =>
        WorkspaceController.addMember(c, c.req.valid("json")),
    );

    return app;
}
