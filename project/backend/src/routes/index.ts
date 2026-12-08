import type { Hono } from "hono";
import type { AppEnv } from "../types";
import { createAuthRoutes } from "./auth.routes";
import { createDocumentRoutes } from "./document.routes";
import { createSystemRoutes } from "./system.routes";
import { createWorkspaceRoutes } from "./workspace.routes";

export function registerRoutes(app: Hono<AppEnv>): void {
    app.route("/", createSystemRoutes());
    app.route("/", createAuthRoutes());
    app.route("/api/v1/workspaces", createWorkspaceRoutes());
    app.route("/api/v1/documents", createDocumentRoutes());
}
