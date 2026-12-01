import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { extractUploadedDocumentText } from "../docx";
import { problemResponse, requireWorkspace, sha256Hex, zodErrorHook } from "../http";
import { scheduleEventRelay } from "../outbox";
import {
    createDocument,
    findIdempotency,
    formatDocument,
    getDocumentById,
    listDocuments,
    listDocumentVersions,
    softDeleteDocument,
    updateDocument,
} from "../repository";
import {
    createDocumentSchema,
    documentVersionQuerySchema,
    importFieldsSchema,
    listDocumentsQuerySchema,
    updateDocumentSchema,
} from "../schemas";
import type { AppVars, Env, OutlineNode } from "../types";

export const documentRoutes = new Hono<{ Bindings: Env; Variables: AppVars }>();

documentRoutes.use("*", requireWorkspace);

documentRoutes.post("/", zValidator("json", createDocumentSchema, zodErrorHook), async (c) => {
    const workspaceId = c.get("workspaceId");
    const requestId = c.get("requestId");
    const body = c.req.valid("json");
    const idemKey = c.req.header("idempotency-key")?.trim();

    let payloadHash: string | undefined;
    if (idemKey) {
        payloadHash = await sha256Hex(JSON.stringify(body));
        const existing = await findIdempotency(c.env.LIBRARY_DB, workspaceId, idemKey);
        if (existing) {
            if (existing.payload_hash !== payloadHash) {
                return problemResponse(c, 409, "idempotency-conflict", "Idempotency Conflict", "Idempotency-Key reused with different payload.");
            }
            return c.json(JSON.parse(existing.response_body), existing.status_code as 201);
        }
    }

    const { document, event } = await createDocument(
        c.env,
        workspaceId,
        requestId,
        body,
        idemKey && payloadHash ? { key: idemKey, payloadHash } : undefined,
    );
    scheduleEventRelay(c, c.env, event);
    return c.json(document, 201);
});

documentRoutes.post("/import", async (c) => {
    const workspaceId = c.get("workspaceId");
    const requestId = c.get("requestId");
    const form = await c.req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
        return problemResponse(c, 400, "missing-file", "Missing File", "Form field 'file' is required.");
    }

    const parsedFields = importFieldsSchema.safeParse({
        title: form.get("title"),
        kind: form.get("kind"),
        doc_number: form.get("doc_number") || undefined,
        doc_type: form.get("doc_type") || undefined,
        issuing_body: form.get("issuing_body") || undefined,
    });
    if (!parsedFields.success) {
        return zodErrorHook({ success: false, error: parsedFields.error }, c)!;
    }

    let content: string;
    try {
        content = await extractUploadedDocumentText(file);
    } catch (error) {
        return problemResponse(
            c,
            400,
            "invalid-document-file",
            "Invalid Document File",
            error instanceof Error ? error.message : "Failed to parse uploaded file.",
        );
    }
    if (!content.trim()) {
        return problemResponse(c, 400, "empty-document", "Empty Document", "Uploaded file contains no text.");
    }

    const { document, event } = await createDocument(c.env, workspaceId, requestId, {
        ...parsedFields.data,
        content,
    });
    scheduleEventRelay(c, c.env, event);
    return c.json(document, 201);
});

documentRoutes.get("/", zValidator("query", listDocumentsQuerySchema, zodErrorHook), async (c) => {
    const query = c.req.valid("query");
    const result = await listDocuments(c.env.LIBRARY_DB, c.get("workspaceId"), query);
    return c.json({
        items: result.items,
        pagination: {
            limit: query.limit,
            next_cursor: result.next_cursor,
            has_more: result.has_more,
        },
    });
});

documentRoutes.get("/:id", async (c) => {
    const doc = await getDocumentById(c.env.LIBRARY_DB, c.get("workspaceId"), c.req.param("id"));
    if (!doc) {
        return problemResponse(c, 404, "document-not-found", "Document Not Found", "Document does not exist in this workspace.");
    }
    return c.json(formatDocument(doc, true));
});

documentRoutes.put("/:id", zValidator("json", updateDocumentSchema, zodErrorHook), async (c) => {
    const existing = await getDocumentById(c.env.LIBRARY_DB, c.get("workspaceId"), c.req.param("id")!);
    if (!existing) {
        return problemResponse(c, 404, "document-not-found", "Document Not Found", "Document does not exist in this workspace.");
    }
    const { document, event } = await updateDocument(c.env, existing, c.get("requestId"), c.req.valid("json"));
    scheduleEventRelay(c, c.env, event);
    return c.json(document);
});

documentRoutes.delete("/:id", async (c) => {
    const existing = await getDocumentById(c.env.LIBRARY_DB, c.get("workspaceId"), c.req.param("id")!);
    if (!existing) {
        return problemResponse(c, 404, "document-not-found", "Document Not Found", "Document does not exist in this workspace.");
    }
    const event = await softDeleteDocument(c.env, existing, c.get("requestId"));
    scheduleEventRelay(c, c.env, event);
    return c.json({ deleted: true, id: existing.id });
});

documentRoutes.get("/:id/versions", async (c) => {
    const existing = await getDocumentById(c.env.LIBRARY_DB, c.get("workspaceId"), c.req.param("id")!);
    if (!existing) {
        return problemResponse(c, 404, "document-not-found", "Document Not Found", "Document does not exist in this workspace.");
    }
    const items = await listDocumentVersions(c.env.LIBRARY_DB, existing.id);
    return c.json({ document_id: existing.id, items });
});

documentRoutes.get("/:id/outline", zValidator("query", documentVersionQuerySchema.partial(), zodErrorHook), async (c) => {
    const existing = await getDocumentById(c.env.LIBRARY_DB, c.get("workspaceId"), c.req.param("id")!);
    if (!existing) {
        return problemResponse(c, 404, "document-not-found", "Document Not Found", "Document does not exist in this workspace.");
    }
    const { version } = c.req.valid("query");
    if (!version || version === existing.version) {
        return c.json({ document_id: existing.id, version: existing.version, outline: JSON.parse(existing.outline_json) as OutlineNode[] });
    }
    const ver = await c.env.LIBRARY_DB
        .prepare("SELECT version, outline_json FROM document_versions WHERE document_id = ? AND version = ?")
        .bind(existing.id, version)
        .first<{ version: number; outline_json: string }>();
    if (!ver) {
        return problemResponse(c, 404, "version-not-found", "Version Not Found", `Version ${version} does not exist.`);
    }
    return c.json({ document_id: existing.id, version: ver.version, outline: JSON.parse(ver.outline_json) as OutlineNode[] });
});
