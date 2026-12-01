import { Hono } from "hono";
import { problemResponse, UUID_RE } from "../http";
import type { AppVars, DocumentRow, Env } from "../types";

export const internalRoutes = new Hono<{ Bindings: Env; Variables: AppVars }>();

internalRoutes.get("/workspaces/:workspaceId/corpus", async (c) => {
    const workspaceId = c.req.param("workspaceId");
    if (!UUID_RE.test(workspaceId)) {
        return problemResponse(c, 400, "invalid-workspace-id", "Invalid Workspace ID", "workspaceId must be a valid UUID.");
    }
    const { results } = await c.env.LIBRARY_DB
        .prepare(
            `SELECT id, title, doc_number, doc_type, issuing_body, version, content_hash, content, updated_at
             FROM documents WHERE workspace_id = ? AND kind = 'CORPUS' AND deleted_at IS NULL
             ORDER BY updated_at DESC, id DESC`,
        )
        .bind(workspaceId)
        .all<Pick<DocumentRow, "id" | "title" | "doc_number" | "doc_type" | "issuing_body" | "version" | "content_hash" | "content" | "updated_at">>();

    return c.json({ workspace_id: workspaceId, documents: results });
});

internalRoutes.get("/documents/:id", async (c) => {
    const doc = await c.env.LIBRARY_DB
        .prepare("SELECT * FROM documents WHERE id = ? AND deleted_at IS NULL")
        .bind(c.req.param("id"))
        .first<DocumentRow>();
    if (!doc) {
        return problemResponse(c, 404, "document-not-found", "Document Not Found", "Document does not exist.");
    }
    return c.json(doc);
});
