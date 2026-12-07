import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { DocumentController } from "../controllers/document.controller";
import { requireAuth, requireWorkspaceAccess, requireWorkspaceWrite } from "../middlewares/guards";
import type { AppEnv } from "../types";
import {
    createDocumentSchema,
    documentVersionQuerySchema,
    listDocumentsQuerySchema,
    updateDocumentSchema,
} from "../validators/document.validator";
import { zodErrorHook } from "../views/problem.view";

export function createDocumentRoutes(): Hono<AppEnv> {
    const app = new Hono<AppEnv>();

    app.use("*", requireAuth, requireWorkspaceAccess);

    app.post("/", requireWorkspaceWrite, zValidator("json", createDocumentSchema, zodErrorHook), (c) =>
        DocumentController.create(c, c.req.valid("json")),
    );
    app.post("/import", requireWorkspaceWrite, (c) => DocumentController.importFile(c));
    app.get("/", zValidator("query", listDocumentsQuerySchema, zodErrorHook), (c) =>
        DocumentController.list(c, c.req.valid("query")),
    );
    app.get("/:id", (c) => DocumentController.get(c));
    app.put("/:id", requireWorkspaceWrite, zValidator("json", updateDocumentSchema, zodErrorHook), (c) =>
        DocumentController.update(c, c.req.valid("json")),
    );
    app.delete("/:id", requireWorkspaceWrite, (c) => DocumentController.remove(c));
    app.get("/:id/versions", (c) => DocumentController.listVersions(c));
    app.get("/:id/outline", zValidator("query", documentVersionQuerySchema.partial(), zodErrorHook), (c) =>
        DocumentController.getOutline(c, c.req.valid("query")),
    );

    return app;
}
