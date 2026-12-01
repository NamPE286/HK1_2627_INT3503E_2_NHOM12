import { Hono, type Context } from "hono";
import type { DocumentEventData, DocumentKind, EventEnvelope, OutlineNode, ProblemDetails } from "../../../contracts/types";
import { extractTextFromUploadedFile } from "./docx";
import { parseDraftDocument, type ParsedNode } from "./engine/parser";

export interface Env {
    SERVICE_NAME?: string;
    LIBRARY_DB: D1Database;
    DOCUMENT_EVENTS_QUEUE: Queue<EventEnvelope<DocumentEventData>>;
}

interface DocumentRow {
    id: string;
    workspace_id: string;
    title: string;
    kind: DocumentKind;
    doc_number: string | null;
    doc_type: string | null;
    issuing_body: string | null;
    version: number;
    content: string;
    content_hash: string;
    article_count: number;
    clause_count: number;
    point_count: number;
    outline_json: string;
    deleted_at: string | null;
    created_at: string;
    updated_at: string;
}

interface DocumentVersionRow {
    document_id: string;
    version: number;
    content: string;
    content_hash: string;
    article_count: number;
    clause_count: number;
    point_count: number;
    outline_json: string;
    change_note: string | null;
    created_at: string;
}

interface IdempotencyRow {
    payload_hash: string;
    status_code: number;
    response_body: string;
}

let totalRequests = 0;
let totalLatencyMs = 0;

function generateUuidV7(): string {
    const now = Date.now();
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[0] = Math.floor(now / 2 ** 40) & 0xff;
    bytes[1] = Math.floor(now / 2 ** 32) & 0xff;
    bytes[2] = Math.floor(now / 2 ** 24) & 0xff;
    bytes[3] = Math.floor(now / 2 ** 16) & 0xff;
    bytes[4] = Math.floor(now / 2 ** 8) & 0xff;
    bytes[5] = now & 0xff;
    bytes[6] = (bytes[6] & 0x0f) | 0x70;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function sha256Hex(value: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function logJson(level: "info" | "warn" | "error", correlationId: string, msg: string, extra?: Record<string, unknown>): void {
    console.log(JSON.stringify({
        ts: new Date().toISOString(),
        level,
        service: "library-service",
        correlation_id: correlationId,
        msg,
        ...extra,
    }));
}

function getCorrelationId(c: Context<{ Bindings: Env }>): string {
    return c.req.header("x-correlation-id") ?? crypto.randomUUID();
}

function problemResponse(
    c: Context<{ Bindings: Env }>,
    status: number,
    slug: string,
    title: string,
    detail: string,
): Response {
    const correlationId = getCorrelationId(c);
    const body: ProblemDetails = {
        type: `https://lexide.local/problems/${slug}`,
        title,
        status,
        detail,
        instance: new URL(c.req.url).pathname,
        correlation_id: correlationId,
    };
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            "content-type": "application/problem+json; charset=utf-8",
            "x-correlation-id": correlationId,
        },
    });
}

function buildOutline(nodes: readonly ParsedNode[]): OutlineNode[] {
    const top: OutlineNode[] = [];
    let currentChapter: OutlineNode | null = null;
    let currentArticle: OutlineNode | null = null;
    let currentClause: OutlineNode | null = null;

    for (const node of nodes) {
        const mapped: OutlineNode = {
            kind: node.level,
            number: node.clauseNo ?? node.articleNo ?? node.pointNo ?? node.refLabel,
            title: node.title || node.refLabel,
            start_line: node.startLine,
            end_line: node.endLine,
            children: [],
        };

        if (node.level === "CHAPTER") {
            top.push(mapped);
            currentChapter = mapped;
            currentArticle = null;
            currentClause = null;
        } else if (node.level === "ARTICLE") {
            if (currentChapter) {
                currentChapter.children?.push(mapped);
            } else {
                top.push(mapped);
            }
            currentArticle = mapped;
            currentClause = null;
        } else if (node.level === "CLAUSE") {
            if (currentArticle) {
                currentArticle.children?.push(mapped);
            } else {
                top.push(mapped);
            }
            currentClause = mapped;
        } else if (node.level === "POINT") {
            if (currentClause) {
                currentClause.children?.push(mapped);
            } else if (currentArticle) {
                currentArticle.children?.push(mapped);
            } else {
                top.push(mapped);
            }
        }
    }

    return top;
}

function parseStructure(content: string): {
    articleCount: number;
    clauseCount: number;
    pointCount: number;
    outline: OutlineNode[];
} {
    const parsed = parseDraftDocument(content);
    let articleCount = 0;
    let clauseCount = 0;
    let pointCount = 0;

    for (const node of parsed.nodes) {
        if (node.level === "ARTICLE") {
            articleCount += 1;
        } else if (node.level === "CLAUSE") {
            clauseCount += 1;
        } else if (node.level === "POINT") {
            pointCount += 1;
        }
    }

    return {
        articleCount,
        clauseCount,
        pointCount,
        outline: buildOutline(parsed.nodes),
    };
}

function formatDocument(row: DocumentRow): Record<string, unknown> {
    let outline: OutlineNode[] = [];
    try {
        outline = JSON.parse(row.outline_json) as OutlineNode[];
    } catch {
        outline = [];
    }
    return {
        id: row.id,
        workspace_id: row.workspace_id,
        title: row.title,
        kind: row.kind,
        doc_number: row.doc_number,
        doc_type: row.doc_type,
        issuing_body: row.issuing_body,
        version: row.version,
        content: row.content,
        content_hash: row.content_hash,
        article_count: row.article_count,
        clause_count: row.clause_count,
        point_count: row.point_count,
        outline,
        created_at: row.created_at,
        updated_at: row.updated_at,
    };
}

async function flushOutboxEvent(
    env: Env,
    envelope: EventEnvelope<DocumentEventData>,
    correlationId: string,
): Promise<void> {
    try {
        await env.DOCUMENT_EVENTS_QUEUE.send(envelope);
        await env.LIBRARY_DB.prepare(
            "UPDATE outbox_events SET published_at = ? WHERE event_id = ?",
        ).bind(new Date().toISOString(), envelope.event_id).run();
    } catch (err) {
        logJson("warn", correlationId, "outbox relay deferred", {
            event_id: envelope.event_id,
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

export function createLibraryApp(): Hono<{ Bindings: Env }> {
    const app = new Hono<{ Bindings: Env }>();

    app.use("*", async (c, next) => {
        const start = performance.now();
        const correlationId = getCorrelationId(c);
        c.header("X-Correlation-Id", correlationId);
        await next();
        const durationMs = Number((performance.now() - start).toFixed(2));
        totalRequests += 1;
        totalLatencyMs += durationMs;
        logJson("info", correlationId, "request completed", {
            method: c.req.method,
            path: new URL(c.req.url).pathname,
            status: c.res.status,
            duration_ms: durationMs,
        });
    });

    app.get("/healthz", (c) => c.json({ status: "ok", service: "library-service", version: "1.0.0" }));

    app.get("/ready", async (c) => {
        try {
            await c.env.LIBRARY_DB.prepare("SELECT 1 AS ok").first();
            return c.json({ status: "ready", service: "library-service", checks: { d1: "ok" } });
        } catch (err) {
            return problemResponse(c, 503, "not-ready", "Service Unavailable", err instanceof Error ? err.message : "DB unavailable");
        }
    });

    app.get("/metrics", (c) => c.json({
        service: "library-service",
        total_requests: totalRequests,
        avg_latency_ms: totalRequests > 0 ? Number((totalLatencyMs / totalRequests).toFixed(2)) : 0,
    }));

    app.get("/api/v1/documents", async (c) => {
        const workspaceId = c.req.header("x-workspace-id")?.trim();
        if (!workspaceId) {
            return problemResponse(c, 400, "missing-workspace", "Bad Request", "X-Workspace-Id header is required.");
        }

        const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? "20") || 20));
        const cursor = c.req.query("cursor") ?? null;
        const kind = c.req.query("kind");
        const q = c.req.query("q")?.trim().toLowerCase();

        const conditions: string[] = ["workspace_id = ?", "deleted_at IS NULL"];
        const params: unknown[] = [workspaceId];

        if (kind === "CORPUS" || kind === "DRAFT") {
            conditions.push("kind = ?");
            params.push(kind);
        }
        if (q) {
            conditions.push("(LOWER(title) LIKE ? OR LOWER(COALESCE(doc_number, '')) LIKE ?)");
            params.push(`%${q}%`, `%${q}%`);
        }
        if (cursor) {
            conditions.push("updated_at < ?");
            params.push(cursor);
        }

        params.push(limit + 1);
        const sql = `SELECT id, workspace_id, title, kind, doc_number, doc_type, version, content_hash, article_count, updated_at
                     FROM documents WHERE ${conditions.join(" AND ")}
                     ORDER BY updated_at DESC LIMIT ?`;

        const rows = await c.env.LIBRARY_DB.prepare(sql).bind(...params).all<DocumentRow>();
        const list = rows.results ?? [];
        const hasMore = list.length > limit;
        const items = hasMore ? list.slice(0, limit) : list;
        const nextCursor = hasMore ? items[items.length - 1].updated_at : null;

        return c.json({
            items,
            pagination: { limit, has_more: hasMore, next_cursor: nextCursor },
        });
    });

    app.post("/api/v1/documents", async (c) => {
        const workspaceId = c.req.header("x-workspace-id")?.trim();
        if (!workspaceId) {
            return problemResponse(c, 400, "missing-workspace", "Bad Request", "X-Workspace-Id header is required.");
        }

        let body: {
            title?: string;
            kind?: DocumentKind;
            content?: string;
            doc_number?: string | null;
            doc_type?: string | null;
            issuing_body?: string | null;
        };
        try {
            body = await c.req.json();
        } catch {
            return problemResponse(c, 400, "invalid-json", "Bad Request", "Malformed JSON request body.");
        }

        const title = (body.title ?? "").trim();
        const kind = body.kind;
        const content = (body.content ?? "").replace(/\r\n/g, "\n").trim();

        if (!title || !content || (kind !== "CORPUS" && kind !== "DRAFT")) {
            return problemResponse(c, 400, "validation-error", "Bad Request", "title, kind (CORPUS|DRAFT), and content are required.");
        }

        const idemKey = c.req.header("idempotency-key")?.trim();
        const payloadHash = await sha256Hex(JSON.stringify({ workspaceId, title, kind, content }));
        if (idemKey) {
            const existing = await c.env.LIBRARY_DB.prepare(
                "SELECT payload_hash, status_code, response_body FROM idempotency_keys WHERE idem_key = ? AND workspace_id = ?",
            ).bind(idemKey, workspaceId).first<IdempotencyRow>();

            if (existing) {
                if (existing.payload_hash !== payloadHash) {
                    return problemResponse(c, 409, "idempotency-conflict", "Conflict", "Idempotency-Key reused with different payload.");
                }
                return new Response(existing.response_body, {
                    status: existing.status_code,
                    headers: {
                        "content-type": "application/json; charset=utf-8",
                        "x-correlation-id": getCorrelationId(c),
                    },
                });
            }
        }

        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const contentHash = await sha256Hex(content);
        const structure = parseStructure(content);
        const outlineJson = JSON.stringify(structure.outline);
        const correlationId = getCorrelationId(c);
        const eventId = generateUuidV7();

        const envelope: EventEnvelope<DocumentEventData> = {
            event_id: eventId,
            event_type: "document.created",
            event_version: 1,
            occurred_at: now,
            correlation_id: correlationId,
            workspace_id: workspaceId,
            producer: "library-service",
            data: {
                document_id: id,
                workspace_id: workspaceId,
                title,
                kind,
                doc_number: body.doc_number ?? null,
                doc_type: body.doc_type ?? null,
                version: 1,
                content,
                content_hash: contentHash,
            },
        };

        const responseDoc = {
            id,
            workspace_id: workspaceId,
            title,
            kind,
            doc_number: body.doc_number ?? null,
            doc_type: body.doc_type ?? null,
            issuing_body: body.issuing_body ?? null,
            version: 1,
            content,
            content_hash: contentHash,
            article_count: structure.articleCount,
            clause_count: structure.clauseCount,
            point_count: structure.pointCount,
            outline: structure.outline,
            created_at: now,
            updated_at: now,
        };

        const stmts: D1PreparedStatement[] = [
            c.env.LIBRARY_DB.prepare(
                `INSERT INTO documents (
                    id, workspace_id, title, kind, doc_number, doc_type, issuing_body,
                    version, content, content_hash, article_count, clause_count, point_count,
                    outline_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
            ).bind(
                id, workspaceId, title, kind, body.doc_number ?? null, body.doc_type ?? null, body.issuing_body ?? null,
                content, contentHash, structure.articleCount, structure.clauseCount, structure.pointCount,
                outlineJson, now, now,
            ),
            c.env.LIBRARY_DB.prepare(
                `INSERT INTO document_versions (
                    document_id, version, content, content_hash, article_count, clause_count, point_count, outline_json, change_note, created_at
                ) VALUES (?, 1, ?, ?, ?, ?, ?, ?, 'Initial version', ?)`,
            ).bind(id, content, contentHash, structure.articleCount, structure.clauseCount, structure.pointCount, outlineJson, now),
            c.env.LIBRARY_DB.prepare(
                "INSERT INTO outbox_events (event_id, event_type, workspace_id, correlation_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            ).bind(eventId, "document.created", workspaceId, correlationId, JSON.stringify(envelope), now),
        ];

        if (idemKey) {
            stmts.push(
                c.env.LIBRARY_DB.prepare(
                    "INSERT OR IGNORE INTO idempotency_keys (idem_key, workspace_id, payload_hash, status_code, response_body, created_at) VALUES (?, ?, ?, 201, ?, ?)",
                ).bind(idemKey, workspaceId, payloadHash, JSON.stringify(responseDoc), now),
            );
        }

        await c.env.LIBRARY_DB.batch(stmts);

        const relay = flushOutboxEvent(c.env, envelope, correlationId);
        try {
            c.executionCtx.waitUntil(relay);
        } catch {
            await relay;
        }

        c.header("Location", `/api/v1/documents/${id}`);
        return c.json(responseDoc, 201);
    });

    app.post("/api/v1/documents/import", async (c) => {
        const workspaceId = c.req.header("x-workspace-id")?.trim();
        if (!workspaceId) {
            return problemResponse(c, 400, "missing-workspace", "Bad Request", "X-Workspace-Id header is required.");
        }

        let form: FormData;
        try {
            form = await c.req.formData();
        } catch {
            return problemResponse(c, 400, "invalid-multipart", "Bad Request", "Expected multipart/form-data.");
        }

        const file = form.get("file");
        const title = String(form.get("title") ?? "").trim();
        const kind = String(form.get("kind") ?? "").trim() as DocumentKind;
        const docNumber = form.get("doc_number") ? String(form.get("doc_number")) : null;
        const docType = form.get("doc_type") ? String(form.get("doc_type")) : null;
        const issuingBody = form.get("issuing_body") ? String(form.get("issuing_body")) : null;

        if (!(file instanceof File) || !title || (kind !== "CORPUS" && kind !== "DRAFT")) {
            return problemResponse(c, 400, "validation-error", "Bad Request", "file (.txt or .docx), title, and kind (CORPUS|DRAFT) are required.");
        }

        let content: string;
        try {
            const bytes = new Uint8Array(await file.arrayBuffer());
            content = await extractTextFromUploadedFile(file.name, bytes);
        } catch (err) {
            return problemResponse(c, 422, "parse-error", "Unprocessable Entity", err instanceof Error ? err.message : "Failed to extract document text.");
        }

        if (!content) {
            return problemResponse(c, 422, "empty-document", "Unprocessable Entity", "Uploaded document contains no extractable text.");
        }

        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const contentHash = await sha256Hex(content);
        const structure = parseStructure(content);
        const outlineJson = JSON.stringify(structure.outline);
        const correlationId = getCorrelationId(c);
        const eventId = generateUuidV7();

        const envelope: EventEnvelope<DocumentEventData> = {
            event_id: eventId,
            event_type: "document.created",
            event_version: 1,
            occurred_at: now,
            correlation_id: correlationId,
            workspace_id: workspaceId,
            producer: "library-service",
            data: {
                document_id: id,
                workspace_id: workspaceId,
                title,
                kind,
                doc_number: docNumber,
                doc_type: docType,
                version: 1,
                content,
                content_hash: contentHash,
            },
        };

        await c.env.LIBRARY_DB.batch([
            c.env.LIBRARY_DB.prepare(
                `INSERT INTO documents (
                    id, workspace_id, title, kind, doc_number, doc_type, issuing_body,
                    version, content, content_hash, article_count, clause_count, point_count,
                    outline_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
            ).bind(
                id, workspaceId, title, kind, docNumber, docType, issuingBody,
                content, contentHash, structure.articleCount, structure.clauseCount, structure.pointCount,
                outlineJson, now, now,
            ),
            c.env.LIBRARY_DB.prepare(
                `INSERT INTO document_versions (
                    document_id, version, content, content_hash, article_count, clause_count, point_count, outline_json, change_note, created_at
                ) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
            ).bind(id, content, contentHash, structure.articleCount, structure.clauseCount, structure.pointCount, outlineJson, `Imported from ${file.name}`, now),
            c.env.LIBRARY_DB.prepare(
                "INSERT INTO outbox_events (event_id, event_type, workspace_id, correlation_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            ).bind(eventId, "document.created", workspaceId, correlationId, JSON.stringify(envelope), now),
        ]);

        const relay = flushOutboxEvent(c.env, envelope, correlationId);
        try {
            c.executionCtx.waitUntil(relay);
        } catch {
            await relay;
        }

        c.header("Location", `/api/v1/documents/${id}`);
        return c.json({
            id,
            workspace_id: workspaceId,
            title,
            kind,
            doc_number: docNumber,
            doc_type: docType,
            issuing_body: issuingBody,
            version: 1,
            content,
            content_hash: contentHash,
            article_count: structure.articleCount,
            clause_count: structure.clauseCount,
            point_count: structure.pointCount,
            outline: structure.outline,
            created_at: now,
            updated_at: now,
        }, 201);
    });

    app.get("/api/v1/documents/:documentId", async (c) => {
        const workspaceId = c.req.header("x-workspace-id")?.trim();
        if (!workspaceId) {
            return problemResponse(c, 400, "missing-workspace", "Bad Request", "X-Workspace-Id header is required.");
        }

        const documentId = c.req.param("documentId");
        const row = await c.env.LIBRARY_DB.prepare(
            "SELECT * FROM documents WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
        ).bind(documentId, workspaceId).first<DocumentRow>();

        if (!row) {
            return problemResponse(c, 404, "not-found", "Not Found", "Document not found in this workspace.");
        }
        return c.json(formatDocument(row));
    });

    app.put("/api/v1/documents/:documentId", async (c) => {
        const workspaceId = c.req.header("x-workspace-id")?.trim();
        if (!workspaceId) {
            return problemResponse(c, 400, "missing-workspace", "Bad Request", "X-Workspace-Id header is required.");
        }

        const documentId = c.req.param("documentId");
        const existing = await c.env.LIBRARY_DB.prepare(
            "SELECT * FROM documents WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
        ).bind(documentId, workspaceId).first<DocumentRow>();

        if (!existing) {
            return problemResponse(c, 404, "not-found", "Not Found", "Document not found in this workspace.");
        }

        let body: {
            title?: string;
            content?: string;
            doc_number?: string | null;
            doc_type?: string | null;
            issuing_body?: string | null;
            change_note?: string | null;
        };
        try {
            body = await c.req.json();
        } catch {
            return problemResponse(c, 400, "invalid-json", "Bad Request", "Malformed JSON request body.");
        }

        const content = (body.content ?? "").replace(/\r\n/g, "\n").trim();
        if (!content) {
            return problemResponse(c, 400, "validation-error", "Bad Request", "content is required.");
        }

        const title = body.title?.trim() || existing.title;
        const docNumber = body.doc_number !== undefined ? body.doc_number : existing.doc_number;
        const docType = body.doc_type !== undefined ? body.doc_type : existing.doc_type;
        const issuingBody = body.issuing_body !== undefined ? body.issuing_body : existing.issuing_body;
        const nextVersion = existing.version + 1;
        const now = new Date().toISOString();
        const contentHash = await sha256Hex(content);
        const structure = parseStructure(content);
        const outlineJson = JSON.stringify(structure.outline);
        const correlationId = getCorrelationId(c);
        const eventId = generateUuidV7();

        const envelope: EventEnvelope<DocumentEventData> = {
            event_id: eventId,
            event_type: "document.updated",
            event_version: 1,
            occurred_at: now,
            correlation_id: correlationId,
            workspace_id: workspaceId,
            producer: "library-service",
            data: {
                document_id: documentId,
                workspace_id: workspaceId,
                title,
                kind: existing.kind,
                doc_number: docNumber,
                doc_type: docType,
                version: nextVersion,
                content,
                content_hash: contentHash,
            },
        };

        await c.env.LIBRARY_DB.batch([
            c.env.LIBRARY_DB.prepare(
                `UPDATE documents
                 SET title = ?, doc_number = ?, doc_type = ?, issuing_body = ?,
                     version = ?, content = ?, content_hash = ?,
                     article_count = ?, clause_count = ?, point_count = ?,
                     outline_json = ?, updated_at = ?
                 WHERE id = ? AND workspace_id = ?`,
            ).bind(
                title, docNumber, docType, issuingBody,
                nextVersion, content, contentHash,
                structure.articleCount, structure.clauseCount, structure.pointCount,
                outlineJson, now, documentId, workspaceId,
            ),
            c.env.LIBRARY_DB.prepare(
                `INSERT INTO document_versions (
                    document_id, version, content, content_hash, article_count, clause_count, point_count, outline_json, change_note, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            ).bind(
                documentId, nextVersion, content, contentHash,
                structure.articleCount, structure.clauseCount, structure.pointCount,
                outlineJson, body.change_note ?? null, now,
            ),
            c.env.LIBRARY_DB.prepare(
                "INSERT INTO outbox_events (event_id, event_type, workspace_id, correlation_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            ).bind(eventId, "document.updated", workspaceId, correlationId, JSON.stringify(envelope), now),
        ]);

        const relay = flushOutboxEvent(c.env, envelope, correlationId);
        try {
            c.executionCtx.waitUntil(relay);
        } catch {
            await relay;
        }

        return c.json({
            id: documentId,
            workspace_id: workspaceId,
            title,
            kind: existing.kind,
            doc_number: docNumber,
            doc_type: docType,
            issuing_body: issuingBody,
            version: nextVersion,
            content,
            content_hash: contentHash,
            article_count: structure.articleCount,
            clause_count: structure.clauseCount,
            point_count: structure.pointCount,
            outline: structure.outline,
            created_at: existing.created_at,
            updated_at: now,
        });
    });

    app.delete("/api/v1/documents/:documentId", async (c) => {
        const workspaceId = c.req.header("x-workspace-id")?.trim();
        if (!workspaceId) {
            return problemResponse(c, 400, "missing-workspace", "Bad Request", "X-Workspace-Id header is required.");
        }

        const documentId = c.req.param("documentId");
        const existing = await c.env.LIBRARY_DB.prepare(
            "SELECT * FROM documents WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
        ).bind(documentId, workspaceId).first<DocumentRow>();

        if (!existing) {
            return problemResponse(c, 404, "not-found", "Not Found", "Document not found in this workspace.");
        }

        const now = new Date().toISOString();
        const correlationId = getCorrelationId(c);
        const eventId = generateUuidV7();
        const envelope: EventEnvelope<DocumentEventData> = {
            event_id: eventId,
            event_type: "document.deleted",
            event_version: 1,
            occurred_at: now,
            correlation_id: correlationId,
            workspace_id: workspaceId,
            producer: "library-service",
            data: {
                document_id: documentId,
                workspace_id: workspaceId,
                title: existing.title,
                kind: existing.kind,
                version: existing.version,
            },
        };

        await c.env.LIBRARY_DB.batch([
            c.env.LIBRARY_DB.prepare("UPDATE documents SET deleted_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?")
                .bind(now, now, documentId, workspaceId),
            c.env.LIBRARY_DB.prepare(
                "INSERT INTO outbox_events (event_id, event_type, workspace_id, correlation_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            ).bind(eventId, "document.deleted", workspaceId, correlationId, JSON.stringify(envelope), now),
        ]);

        const relay = flushOutboxEvent(c.env, envelope, correlationId);
        try {
            c.executionCtx.waitUntil(relay);
        } catch {
            await relay;
        }

        return new Response(null, { status: 204, headers: { "x-correlation-id": correlationId } });
    });

    app.get("/api/v1/documents/:documentId/versions", async (c) => {
        const workspaceId = c.req.header("x-workspace-id")?.trim();
        if (!workspaceId) {
            return problemResponse(c, 400, "missing-workspace", "Bad Request", "X-Workspace-Id header is required.");
        }

        const documentId = c.req.param("documentId");
        const doc = await c.env.LIBRARY_DB.prepare(
            "SELECT id FROM documents WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
        ).bind(documentId, workspaceId).first<{ id: string }>();
        if (!doc) {
            return problemResponse(c, 404, "not-found", "Not Found", "Document not found.");
        }

        const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? "20") || 20));
        const cursor = c.req.query("cursor") ? Number(c.req.query("cursor")) : null;

        const rows = cursor !== null && Number.isFinite(cursor)
            ? await c.env.LIBRARY_DB.prepare(
                `SELECT document_id, version, content_hash, article_count, change_note, created_at
                 FROM document_versions WHERE document_id = ? AND version < ?
                 ORDER BY version DESC LIMIT ?`,
            ).bind(documentId, cursor, limit + 1).all<DocumentVersionRow>()
            : await c.env.LIBRARY_DB.prepare(
                `SELECT document_id, version, content_hash, article_count, change_note, created_at
                 FROM document_versions WHERE document_id = ?
                 ORDER BY version DESC LIMIT ?`,
            ).bind(documentId, limit + 1).all<DocumentVersionRow>();

        const list = rows.results ?? [];
        const hasMore = list.length > limit;
        const items = hasMore ? list.slice(0, limit) : list;
        const nextCursor = hasMore ? String(items[items.length - 1].version) : null;

        return c.json({
            items,
            pagination: { limit, has_more: hasMore, next_cursor: nextCursor },
        });
    });

    app.get("/internal/v1/workspaces/:workspaceId/corpus", async (c) => {
        const workspaceId = c.req.param("workspaceId");
        const rows = await c.env.LIBRARY_DB.prepare(
            "SELECT * FROM documents WHERE workspace_id = ? AND kind = 'CORPUS' AND deleted_at IS NULL ORDER BY updated_at DESC",
        ).bind(workspaceId).all<DocumentRow>();

        const documents = (rows.results ?? []).map(formatDocument);
        return c.json({
            workspace_id: workspaceId,
            documents,
            fetched_at: new Date().toISOString(),
        });
    });

    app.get("/internal/v1/documents/:documentId/snapshot", async (c) => {
        const documentId = c.req.param("documentId");
        const workspaceId = c.req.query("workspace_id")?.trim();
        const versionParam = c.req.query("version");

        if (!workspaceId) {
            return problemResponse(c, 400, "missing-workspace", "Bad Request", "workspace_id query parameter is required.");
        }

        const doc = await c.env.LIBRARY_DB.prepare(
            "SELECT * FROM documents WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL",
        ).bind(documentId, workspaceId).first<DocumentRow>();

        if (!doc) {
            return problemResponse(c, 404, "not-found", "Not Found", "Document not found.");
        }

        if (versionParam) {
            const targetVersion = Number(versionParam);
            const ver = await c.env.LIBRARY_DB.prepare(
                "SELECT * FROM document_versions WHERE document_id = ? AND version = ?",
            ).bind(documentId, targetVersion).first<DocumentVersionRow>();
            if (!ver) {
                return problemResponse(c, 404, "version-not-found", "Not Found", `Version ${targetVersion} not found.`);
            }
            return c.json(formatDocument({
                ...doc,
                version: ver.version,
                content: ver.content,
                content_hash: ver.content_hash,
                article_count: ver.article_count,
                clause_count: ver.clause_count,
                point_count: ver.point_count,
                outline_json: ver.outline_json,
            }));
        }

        return c.json(formatDocument(doc));
    });

    app.onError((err, c) => {
        logJson("error", getCorrelationId(c), "unhandled error", { error: err.message });
        return problemResponse(c, 500, "internal-error", "Internal Server Error", "An unexpected error occurred.");
    });

    return app;
}

const app = createLibraryApp();

export default {
    fetch: app.fetch,
};
