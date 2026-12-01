import { v7 as uuidv7 } from "uuid";
import { sha256Hex } from "./http";
import { buildDocumentEvent } from "./outbox";
import { parseVietnameseOutline } from "./outline";
import type { CreateDocumentInput, UpdateDocumentInput } from "./schemas";
import type { DocumentEvent, DocumentKind, DocumentRow, DocumentVersionRow, Env, IdempotencyRow, OutlineNode } from "./types";

export function formatDocument(row: DocumentRow, includeContent: boolean) {
    const base = {
        id: row.id,
        workspace_id: row.workspace_id,
        title: row.title,
        kind: row.kind,
        doc_number: row.doc_number,
        doc_type: row.doc_type,
        issuing_body: row.issuing_body,
        version: row.version,
        content_hash: row.content_hash,
        article_count: row.article_count,
        clause_count: row.clause_count,
        point_count: row.point_count,
        created_at: row.created_at,
        updated_at: row.updated_at,
    };
    if (!includeContent) {
        return base;
    }
    return { ...base, content: row.content, outline: JSON.parse(row.outline_json) as OutlineNode[] };
}

export async function findIdempotency(
    db: D1Database,
    workspaceId: string,
    idemKey: string,
): Promise<IdempotencyRow | null> {
    return await db
        .prepare("SELECT * FROM idempotency_keys WHERE workspace_id = ? AND idem_key = ?")
        .bind(workspaceId, idemKey)
        .first<IdempotencyRow>();
}

export async function createDocument(
    env: Env,
    workspaceId: string,
    correlationId: string,
    input: CreateDocumentInput,
    idem?: { key: string; payloadHash: string },
): Promise<{ document: ReturnType<typeof formatDocument>; event: DocumentEvent }> {
    const id = uuidv7();
    const now = new Date().toISOString();
    const contentHash = await sha256Hex(input.content);
    const { outline, counts } = parseVietnameseOutline(input.content);
    const outlineJson = JSON.stringify(outline);
    const event = buildDocumentEvent("document.created", workspaceId, correlationId, {
        document_id: id,
        kind: input.kind,
        version: 1,
        content_hash: contentHash,
    });

    const row: DocumentRow = {
        id,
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
        outline_json: outlineJson,
        deleted_at: null,
        created_at: now,
        updated_at: now,
    };

    const stmts: D1PreparedStatement[] = [
        env.LIBRARY_DB.prepare(
            `INSERT INTO documents (
                id, workspace_id, title, kind, doc_number, doc_type, issuing_body,
                version, content, content_hash, article_count, clause_count, point_count,
                outline_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
            row.id, row.workspace_id, row.title, row.kind, row.doc_number, row.doc_type, row.issuing_body,
            row.content, row.content_hash, row.article_count, row.clause_count, row.point_count,
            row.outline_json, row.created_at, row.updated_at,
        ),
        env.LIBRARY_DB.prepare(
            `INSERT INTO document_versions (
                document_id, version, content, content_hash, article_count, clause_count,
                point_count, outline_json, change_note, created_at
            ) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
            row.id, row.content, row.content_hash, row.article_count, row.clause_count,
            row.point_count, row.outline_json, "Initial version", row.created_at,
        ),
        env.LIBRARY_DB.prepare(
            `INSERT INTO outbox_events (
                event_id, event_type, workspace_id, correlation_id, payload, created_at
            ) VALUES (?, ?, ?, ?, ?, ?)`,
        ).bind(event.event_id, event.event_type, workspaceId, correlationId, JSON.stringify(event), now),
    ];

    const document = formatDocument(row, true);
    if (idem) {
        stmts.push(
            env.LIBRARY_DB.prepare(
                `INSERT INTO idempotency_keys (idem_key, workspace_id, payload_hash, status_code, response_body, created_at)
                 VALUES (?, ?, ?, 201, ?, ?)`,
            ).bind(idem.key, workspaceId, idem.payloadHash, JSON.stringify(document), now),
        );
    }

    await env.LIBRARY_DB.batch(stmts);
    return { document, event };
}

export async function listDocuments(
    db: D1Database,
    workspaceId: string,
    opts: { kind?: DocumentKind; q?: string; cursor?: string; limit: number },
) {
    const where = ["workspace_id = ?", "deleted_at IS NULL"];
    const params: unknown[] = [workspaceId];
    if (opts.kind) {
        where.push("kind = ?");
        params.push(opts.kind);
    }
    if (opts.q) {
        where.push("(title LIKE ? OR COALESCE(doc_number, '') LIKE ?)");
        const like = `%${opts.q}%`;
        params.push(like, like);
    }
    if (opts.cursor) {
        const [updatedAt, id] = opts.cursor.split("|");
        if (updatedAt && id) {
            where.push("(updated_at < ? OR (updated_at = ? AND id < ?))");
            params.push(updatedAt, updatedAt, id);
        }
    }
    params.push(opts.limit + 1);
    const sql = `SELECT * FROM documents WHERE ${where.join(" AND ")} ORDER BY updated_at DESC, id DESC LIMIT ?`;
    const { results } = await db.prepare(sql).bind(...params).all<DocumentRow>();
    const hasMore = results.length > opts.limit;
    const rows = hasMore ? results.slice(0, opts.limit) : results;
    const last = rows[rows.length - 1];
    return {
        items: rows.map((r) => formatDocument(r, false)),
        next_cursor: hasMore && last ? `${last.updated_at}|${last.id}` : null,
        has_more: hasMore,
    };
}

export async function getDocumentById(db: D1Database, workspaceId: string, id: string): Promise<DocumentRow | null> {
    return await db
        .prepare("SELECT * FROM documents WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL")
        .bind(id, workspaceId)
        .first<DocumentRow>();
}

export async function updateDocument(
    env: Env,
    existing: DocumentRow,
    correlationId: string,
    input: UpdateDocumentInput,
): Promise<{ document: ReturnType<typeof formatDocument>; event: DocumentEvent }> {
    const now = new Date().toISOString();
    const nextVersion = existing.version + 1;
    const nextContent = input.content ?? existing.content;
    const contentChanged = input.content !== undefined && input.content !== existing.content;
    const contentHash = contentChanged ? await sha256Hex(nextContent) : existing.content_hash;
    const parsed = contentChanged ? parseVietnameseOutline(nextContent) : null;

    const updated: DocumentRow = {
        ...existing,
        title: input.title ?? existing.title,
        kind: input.kind ?? existing.kind,
        doc_number: input.doc_number !== undefined ? input.doc_number : existing.doc_number,
        doc_type: input.doc_type !== undefined ? input.doc_type : existing.doc_type,
        issuing_body: input.issuing_body !== undefined ? input.issuing_body : existing.issuing_body,
        version: nextVersion,
        content: nextContent,
        content_hash: contentHash,
        article_count: parsed ? parsed.counts.articles : existing.article_count,
        clause_count: parsed ? parsed.counts.clauses : existing.clause_count,
        point_count: parsed ? parsed.counts.points : existing.point_count,
        outline_json: parsed ? JSON.stringify(parsed.outline) : existing.outline_json,
        updated_at: now,
    };

    const event = buildDocumentEvent("document.updated", existing.workspace_id, correlationId, {
        document_id: existing.id,
        kind: updated.kind,
        version: nextVersion,
        content_hash: contentHash,
    });

    await env.LIBRARY_DB.batch([
        env.LIBRARY_DB.prepare(
            `UPDATE documents SET title = ?, kind = ?, doc_number = ?, doc_type = ?, issuing_body = ?,
             version = ?, content = ?, content_hash = ?, article_count = ?, clause_count = ?,
             point_count = ?, outline_json = ?, updated_at = ? WHERE id = ? AND workspace_id = ?`,
        ).bind(
            updated.title, updated.kind, updated.doc_number, updated.doc_type, updated.issuing_body,
            updated.version, updated.content, updated.content_hash, updated.article_count, updated.clause_count,
            updated.point_count, updated.outline_json, updated.updated_at, existing.id, existing.workspace_id,
        ),
        env.LIBRARY_DB.prepare(
            `INSERT INTO document_versions (
                document_id, version, content, content_hash, article_count, clause_count,
                point_count, outline_json, change_note, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
            existing.id, nextVersion, updated.content, updated.content_hash, updated.article_count,
            updated.clause_count, updated.point_count, updated.outline_json, input.change_note ?? null, now,
        ),
        env.LIBRARY_DB.prepare(
            `INSERT INTO outbox_events (
                event_id, event_type, workspace_id, correlation_id, payload, created_at
            ) VALUES (?, ?, ?, ?, ?, ?)`,
        ).bind(event.event_id, event.event_type, existing.workspace_id, correlationId, JSON.stringify(event), now),
    ]);

    return { document: formatDocument(updated, true), event };
}

export async function softDeleteDocument(env: Env, existing: DocumentRow, correlationId: string): Promise<DocumentEvent> {
    const now = new Date().toISOString();
    const event = buildDocumentEvent("document.deleted", existing.workspace_id, correlationId, {
        document_id: existing.id,
        kind: existing.kind,
        version: existing.version,
    });
    await env.LIBRARY_DB.batch([
        env.LIBRARY_DB.prepare("UPDATE documents SET deleted_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?")
            .bind(now, now, existing.id, existing.workspace_id),
        env.LIBRARY_DB.prepare(
            `INSERT INTO outbox_events (
                event_id, event_type, workspace_id, correlation_id, payload, created_at
            ) VALUES (?, ?, ?, ?, ?, ?)`,
        ).bind(event.event_id, event.event_type, existing.workspace_id, correlationId, JSON.stringify(event), now),
    ]);
    return event;
}

export async function listDocumentVersions(db: D1Database, documentId: string) {
    const { results } = await db
        .prepare(
            `SELECT version, content_hash, article_count, clause_count, point_count, change_note, created_at
             FROM document_versions WHERE document_id = ? ORDER BY version DESC`,
        )
        .bind(documentId)
        .all<Omit<DocumentVersionRow, "document_id" | "content" | "outline_json">>();
    return results;
}
