import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { DocumentController } from "../controllers/document.controller";
import { requireAuth, requireWorkspaceAccess, requireWorkspaceWrite } from "../middlewares/guards";
import type { AppEnv } from "../types";
import {
    aiReviewSchema,
    createDocumentSchema,
    documentIdParamSchema,
    documentVersionQuerySchema,
    listDocumentsQuerySchema,
    updateDocumentSchema,
} from "../validators/document.validator";
import { problemResponse, zodErrorHook } from "../views/problem.view";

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
    app.get("/:id", zValidator("param", documentIdParamSchema, zodErrorHook), (c) => DocumentController.get(c));
    app.put(
        "/:id",
        requireWorkspaceWrite,
        zValidator("param", documentIdParamSchema, zodErrorHook),
        zValidator("json", updateDocumentSchema, zodErrorHook),
        (c) => DocumentController.update(c, c.req.valid("json")),
    );
    app.delete("/:id", requireWorkspaceWrite, zValidator("param", documentIdParamSchema, zodErrorHook), (c) =>
        DocumentController.remove(c),
    );
    app.get("/:id/versions", zValidator("param", documentIdParamSchema, zodErrorHook), (c) =>
        DocumentController.listVersions(c),
    );
    app.get(
        "/:id/outline",
        zValidator("param", documentIdParamSchema, zodErrorHook),
        zValidator("query", documentVersionQuerySchema.partial(), zodErrorHook),
        (c) => DocumentController.getOutline(c, c.req.valid("query")),
    );
    app.post(
        "/:id/ai-review",
        requireWorkspaceWrite,
        zValidator("param", documentIdParamSchema, zodErrorHook),
        async (c) => {
            const raw = await c.req.text();
            let parsed: unknown = {};
            if (raw.trim().length > 0) {
                try {
                    parsed = JSON.parse(raw);
                } catch {
                    return problemResponse(c, 400, "malformed-json", "Bad Request", "Request body must contain valid JSON.");
                }
            }
            const result = aiReviewSchema.safeParse(parsed);
            if (!result.success) {
                return zodErrorHook(result, c)!;
            }
            return DocumentController.aiReview(c, result.data);
        },
    );

    return app;
}
