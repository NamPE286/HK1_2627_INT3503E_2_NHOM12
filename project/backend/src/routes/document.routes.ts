import { Hono } from "hono";
import { DocumentController } from "../controllers/document.controller";
import { deprecatedByV2 } from "../middlewares/deprecation";
import { requireAuth, requireWorkspaceAccess, requireWorkspaceWrite } from "../middlewares/guards";
import { validate } from "../middlewares/validate";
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

    app.post("/", requireWorkspaceWrite, validate("json", createDocumentSchema), (c) =>
        DocumentController.create(c, c.req.valid("json")),
    );
    app.post("/import", requireWorkspaceWrite, (c) => DocumentController.importFile(c));
    app.get("/", validate("query", listDocumentsQuerySchema), (c) =>
        DocumentController.list(c, c.req.valid("query")),
    );
    app.get("/:id", deprecatedByV2, validate("param", documentIdParamSchema), (c) => DocumentController.get(c));
    app.put(
        "/:id",
        requireWorkspaceWrite,
        validate("param", documentIdParamSchema),
        validate("json", updateDocumentSchema),
        (c) => DocumentController.update(c, c.req.valid("json")),
    );
    app.delete("/:id", requireWorkspaceWrite, validate("param", documentIdParamSchema), (c) =>
        DocumentController.remove(c),
    );
    app.get("/:id/versions", validate("param", documentIdParamSchema), (c) =>
        DocumentController.listVersions(c),
    );
    app.get(
        "/:id/outline",
        validate("param", documentIdParamSchema),
        validate("query", documentVersionQuerySchema.partial()),
        (c) => DocumentController.getOutline(c, c.req.valid("query")),
    );
    app.post(
        "/:id/ai-review",
        requireWorkspaceWrite,
        validate("param", documentIdParamSchema),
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
