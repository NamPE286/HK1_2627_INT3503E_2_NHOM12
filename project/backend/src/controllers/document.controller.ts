import type { Context } from "hono";
import { v7 as uuidv7 } from "uuid";
import { AiUnavailableError, MAX_AI_REVIEW_CONTENT_CHARS, requestAiLegalReview } from "../lib/ai-client";
import { extractUploadedDocumentText, MAX_UPLOAD_FILE_BYTES } from "../lib/docx";
import { sha256Hex } from "../lib/hash";
import { parseVietnameseOutline } from "../lib/outline";
import {
    createDocumentWithVersion,
    findDocumentById,
    findDocumentVersionOutline,
    listDocuments,
    listDocumentVersions,
    softDeleteDocument,
    updateDocumentWithVersion,
    type DocumentRow,
} from "../models/document.model";
import { findIdempotency } from "../models/idempotency.model";
import type { AppEnv } from "../types";
import {
    importFieldsSchema,
    type AiReviewInput,
    type CreateDocumentInput,
    type DocumentVersionQuery,
    type ListDocumentsQuery,
    type UpdateDocumentInput,
} from "../validators/document.validator";
import { renderCachedJson } from "../views/common.view";
import {
    formatDocument,
    renderAiReview,
    renderDocument,
    renderDocumentDeleted,
    renderDocumentList,
    renderDocumentOutline,
    renderDocumentVersions,
} from "../views/document.view";
import { problemResponse, zodErrorHook } from "../views/problem.view";

async function buildNewDocumentRow(workspaceId: string, input: CreateDocumentInput): Promise<DocumentRow> {
    const now = new Date().toISOString();
    const contentHash = await sha256Hex(input.content);
    const { outline, counts } = parseVietnameseOutline(input.content);

    return {
        id: uuidv7(),
        workspace_id: workspaceId,
        title: input.title,
        kind: input.kind,
        doc_number: input.doc_number ?? null,
        doc_type: input.doc_type ?? null,
        issuing_body: input.issuing_body ?? null,
        version: 1,
        content: input.content,
        content_hash: contentHash,
        article_count: counts.articles,
        clause_count: counts.clauses,
        point_count: counts.points,
        outline_json: JSON.stringify(outline),
        deleted_at: null,
        created_at: now,
        updated_at: now,
    };
}

export const DocumentController = {
    async create(c: Context<AppEnv>, body: CreateDocumentInput): Promise<Response> {
        const workspaceId = c.get("workspaceId")!;
        const idemKey = c.req.header("idempotency-key")?.trim();
        const scope = `workspace:${workspaceId}:POST:/api/v1/documents`;

        let payloadHash: string | undefined;
        if (idemKey) {
            payloadHash = await sha256Hex(JSON.stringify(body));
            const existing = await findIdempotency(c.env.DB, scope, idemKey);
            if (existing) {
                if (existing.payload_hash !== payloadHash) {
                    return problemResponse(
                        c,
                        409,
                        "idempotency-conflict",
                        "Idempotency Conflict",
                        "Idempotency-Key reused with different payload.",
                    );
                }
                return renderCachedJson(c, existing.response_body, existing.status_code);
            }
        }

        const row = await buildNewDocumentRow(workspaceId, body);
        const formatted = formatDocument(row, true);
        await createDocumentWithVersion(
            c.env.DB,
            row,
            idemKey && payloadHash
                ? {
                    scope,
                    idem_key: idemKey,
                    payload_hash: payloadHash,
                    status_code: 201,
                    response_body: JSON.stringify(formatted),
                    created_at: row.created_at,
                }
                : undefined,
        );

        return renderDocument(c, row, 201, `/api/v1/documents/${row.id}`);
    },

    async importFile(c: Context<AppEnv>): Promise<Response> {
        const workspaceId = c.get("workspaceId")!;
        const contentType = c.req.header("content-type") ?? "";
        if (!contentType.toLowerCase().includes("multipart/form-data")) {
            return problemResponse(
                c,
                415,
                "unsupported-media-type",
                "Unsupported Media Type",
                "Content-Type must be multipart/form-data.",
            );
        }

        let form: FormData;
        try {
            form = await c.req.formData();
        } catch {
            return problemResponse(c, 400, "malformed-multipart", "Bad Request", "Malformed multipart/form-data payload.");
        }

        const file = form.get("file");
        if (!(file instanceof File)) {
            return problemResponse(c, 400, "missing-file", "Missing File", "Form field 'file' is required.");
        }
        if (file.size > MAX_UPLOAD_FILE_BYTES) {
            return problemResponse(
                c,
                413,
                "payload-too-large",
                "Payload Too Large",
                "Uploaded file exceeds the 5 MB size limit.",
            );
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

        const row = await buildNewDocumentRow(workspaceId, {
            ...parsedFields.data,
            content,
        });
        await createDocumentWithVersion(c.env.DB, row);
        return renderDocument(c, row, 201, `/api/v1/documents/${row.id}`);
    },

    async list(c: Context<AppEnv>, query: ListDocumentsQuery): Promise<Response> {
        const result = await listDocuments(c.env.DB, c.get("workspaceId")!, query);
        return renderDocumentList(c, result.rows, {
            limit: query.limit,
            next_cursor: result.nextCursor,
            has_more: result.hasMore,
        });
    },

    async get(c: Context<AppEnv>): Promise<Response> {
        const doc = await findDocumentById(c.env.DB, c.get("workspaceId")!, c.req.param("id")!);
        if (!doc) {
            return problemResponse(
                c,
                404,
                "document-not-found",
                "Document Not Found",
                "Document does not exist in this workspace.",
            );
        }
        return renderDocument(c, doc, 200);
    },

    async update(c: Context<AppEnv>, body: UpdateDocumentInput): Promise<Response> {
        const existing = await findDocumentById(c.env.DB, c.get("workspaceId")!, c.req.param("id")!);
        if (!existing) {
            return problemResponse(
                c,
                404,
                "document-not-found",
                "Document Not Found",
                "Document does not exist in this workspace.",
            );
        }

        const now = new Date().toISOString();
        const nextContent = body.content ?? existing.content;
        const contentChanged = body.content !== undefined && body.content !== existing.content;
        const contentHash = contentChanged ? await sha256Hex(nextContent) : existing.content_hash;
        const parsed = contentChanged ? parseVietnameseOutline(nextContent) : null;

        const updated: DocumentRow = {
            ...existing,
            title: body.title ?? existing.title,
            kind: body.kind ?? existing.kind,
            doc_number: body.doc_number !== undefined ? body.doc_number : existing.doc_number,
            doc_type: body.doc_type !== undefined ? body.doc_type : existing.doc_type,
            issuing_body: body.issuing_body !== undefined ? body.issuing_body : existing.issuing_body,
            version: existing.version + 1,
            content: nextContent,
            content_hash: contentHash,
            article_count: parsed ? parsed.counts.articles : existing.article_count,
            clause_count: parsed ? parsed.counts.clauses : existing.clause_count,
            point_count: parsed ? parsed.counts.points : existing.point_count,
            outline_json: parsed ? JSON.stringify(parsed.outline) : existing.outline_json,
            updated_at: now,
        };

        await updateDocumentWithVersion(c.env.DB, updated, body.change_note ?? null);
        return renderDocument(c, updated, 200);
    },

    async remove(c: Context<AppEnv>): Promise<Response> {
        const existing = await findDocumentById(c.env.DB, c.get("workspaceId")!, c.req.param("id")!);
        if (!existing) {
            return problemResponse(
                c,
                404,
                "document-not-found",
                "Document Not Found",
                "Document does not exist in this workspace.",
            );
        }
        await softDeleteDocument(c.env.DB, existing.workspace_id, existing.id, new Date().toISOString());
        return renderDocumentDeleted(c, existing.id);
    },

    async listVersions(c: Context<AppEnv>): Promise<Response> {
        const existing = await findDocumentById(c.env.DB, c.get("workspaceId")!, c.req.param("id")!);
        if (!existing) {
            return problemResponse(
                c,
                404,
                "document-not-found",
                "Document Not Found",
                "Document does not exist in this workspace.",
            );
        }
        const items = await listDocumentVersions(c.env.DB, existing.id);
        return renderDocumentVersions(c, existing.id, items);
    },

    async getOutline(c: Context<AppEnv>, query: Partial<DocumentVersionQuery>): Promise<Response> {
        const existing = await findDocumentById(c.env.DB, c.get("workspaceId")!, c.req.param("id")!);
        if (!existing) {
            return problemResponse(
                c,
                404,
                "document-not-found",
                "Document Not Found",
                "Document does not exist in this workspace.",
            );
        }

        if (!query.version || query.version === existing.version) {
            return renderDocumentOutline(c, existing.id, existing.version, existing.outline_json);
        }

        const ver = await findDocumentVersionOutline(c.env.DB, existing.id, query.version);
        if (!ver) {
            return problemResponse(c, 404, "version-not-found", "Version Not Found", `Version ${query.version} does not exist.`);
        }
        return renderDocumentOutline(c, existing.id, ver.version, ver.outline_json);
    },

    async aiReview(c: Context<AppEnv>, body: AiReviewInput): Promise<Response> {
        const workspaceId = c.get("workspaceId")!;
        const existing = await findDocumentById(c.env.DB, workspaceId, c.req.param("id")!);
        if (!existing) {
            return problemResponse(
                c,
                404,
                "document-not-found",
                "Document Not Found",
                "Document does not exist in this workspace.",
            );
        }

        let referenceDoc: DocumentRow | null = null;
        if (body.reference_document_id) {
            if (body.reference_document_id === existing.id) {
                return problemResponse(
                    c,
                    422,
                    "invalid-reference-document",
                    "Unprocessable Entity",
                    "reference_document_id must not match the target document.",
                );
            }
            referenceDoc = await findDocumentById(c.env.DB, workspaceId, body.reference_document_id);
            if (!referenceDoc) {
                return problemResponse(
                    c,
                    404,
                    "document-not-found",
                    "Document Not Found",
                    "Reference document does not exist in this workspace.",
                );
            }
        }

        const totalChars = existing.content.length + (referenceDoc?.content.length ?? 0);
        if (totalChars > MAX_AI_REVIEW_CONTENT_CHARS) {
            return problemResponse(
                c,
                422,
                "content-too-large",
                "Unprocessable Entity",
                "Combined document content exceeds the 30,000 character limit for AI review.",
            );
        }

        try {
            const review = await requestAiLegalReview(
                {
                    apiUrl: c.env.AI_API_URL,
                    apiKey: c.env.AI_API_KEY,
                    model: c.env.AI_MODEL,
                },
                {
                    document: {
                        title: existing.title,
                        kind: existing.kind,
                        docNumber: existing.doc_number,
                        content: existing.content,
                    },
                    referenceDocument: referenceDoc
                        ? {
                              title: referenceDoc.title,
                              kind: referenceDoc.kind,
                              docNumber: referenceDoc.doc_number,
                              content: referenceDoc.content,
                          }
                        : null,
                    instruction: body.instruction,
                },
            );

            return renderAiReview(c, {
                document_id: existing.id,
                version: existing.version,
                reference_document_id: referenceDoc?.id ?? null,
                model: review.model,
                summary: review.summary,
                issues: review.issues,
                reviewed_at: new Date().toISOString(),
            });
        } catch (error) {
            if (error instanceof AiUnavailableError) {
                return problemResponse(c, 503, "ai-unavailable", "Service Unavailable", error.message);
            }
            throw error;
        }
    },
};
