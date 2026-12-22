import { paginateKeysetRows, resolveKeysetCursor, type KeysetCursor } from "../lib/cursor";
import type { DocumentKind } from "../types";
import { prepareSaveIdempotency, type IdempotencyRow } from "./idempotency.model";

export interface DocumentRow {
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

/** Columns needed for list views: everything except the heavy `content` / `outline_json` blobs. */
export type DocumentSummaryRow = Omit<DocumentRow, "content" | "outline_json">;
const SUMMARY_COLUMNS = `id, workspace_id, title, kind, doc_number, doc_type, issuing_body, version,
    content_hash, article_count, clause_count, point_count, deleted_at, created_at, updated_at`;

/** v2 metadata: mọi cột trừ `content`. */
export type DocumentMetadataRow = Omit<DocumentRow, "content">;

export interface DocumentVersionRow {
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

export type DocumentVersionSummaryRow = Omit<DocumentVersionRow, "document_id" | "content" | "outline_json">;

export async function createDocumentWithVersion(
    db: D1Database,
    row: DocumentRow,
    idempotency?: IdempotencyRow,
): Promise<DocumentRow> {
    const stmts: D1PreparedStatement[] = [
        db.prepare(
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
        db.prepare(
            `INSERT INTO document_versions (
                document_id, version, content, content_hash, article_count, clause_count,
                point_count, outline_json, change_note, created_at
            ) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
            row.id, row.content, row.content_hash, row.article_count, row.clause_count,
            row.point_count, row.outline_json, "Initial version", row.created_at,
        ),
    ];

    if (idempotency) {
        stmts.push(prepareSaveIdempotency(db, idempotency));
    }

    await db.batch(stmts);
    return row;
}

export async function listDocuments(
    db: D1Database,
    workspaceId: string,
    opts: { kind?: DocumentKind; q?: string; cursor?: KeysetCursor | string; limit: number },
): Promise<{ rows: DocumentSummaryRow[]; nextCursor: string | null; hasMore: boolean }> {
    const where = ["workspace_id = ?", "deleted_at IS NULL"];
    const params: unknown[] = [workspaceId];
    if (opts.kind) {
        where.push("kind = ?");
        params.push(opts.kind);
    }
    if (opts.q) {
        where.push("(title LIKE ? OR doc_number LIKE ?)");
        const like = `%${opts.q}%`;
        params.push(like, like);
    }
    const decoded = resolveKeysetCursor(opts.cursor);
    if (decoded) {
        where.push("(updated_at < ? OR (updated_at = ? AND id < ?))");
        params.push(decoded.t, decoded.t, decoded.id);
    }
    params.push(opts.limit + 1);

    const { results } = await db
        .prepare(
            // Perf (week 15): never SELECT * here — content/outline_json can be hundreds of KB per row and
            // the list response does not return them. See docs/PERFORMANCE-REPORT.md.
            `SELECT ${SUMMARY_COLUMNS} FROM documents WHERE ${where.join(" AND ")}
             ORDER BY updated_at DESC, id DESC LIMIT ?`,
        )
        .bind(...params)
        .all<DocumentSummaryRow>();

    return paginateKeysetRows(results, opts.limit, (row) => row.updated_at);
}

export async function findDocumentById(
    db: D1Database,
    workspaceId: string,
    id: string,
): Promise<DocumentRow | null> {
    return await db
        .prepare("SELECT * FROM documents WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL")
        .bind(id, workspaceId)
        .first<DocumentRow>();
}

/** Như findDocumentById nhưng không đọc `content` (có thể rất lớn) khỏi D1. */
export async function findDocumentMetadata(
    db: D1Database,
    workspaceId: string,
    id: string,
): Promise<DocumentMetadataRow | null> {
    return await db
        .prepare(`SELECT ${SUMMARY_COLUMNS}, outline_json FROM documents WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL`)
        .bind(id, workspaceId)
        .first<DocumentMetadataRow>();
}

/** Another request already wrote this document version (concurrent PUT on the same document). */
export class DocumentVersionConflictError extends Error {
    constructor() {
        super("Document was modified by another request.");
        this.name = "DocumentVersionConflictError";
    }
}

/**
 * Optimistic concurrency: the UPDATE only applies when the stored version is still the one we read,
 * and (document_id, version) is the PRIMARY KEY of document_versions. If a concurrent request already
 * produced `updated.version`, the INSERT violates that key, D1 rolls back the whole batch and we surface
 * a typed conflict instead of an unhandled 500.
 */
export async function updateDocumentWithVersion(
    db: D1Database,
    updated: DocumentRow,
    changeNote: string | null,
): Promise<DocumentRow> {
    try {
        await runUpdateBatch(db, updated, changeNote);
    } catch (error) {
        if (error instanceof Error && /UNIQUE constraint failed|SQLITE_CONSTRAINT/i.test(error.message)) {
            throw new DocumentVersionConflictError();
        }
        throw error;
    }
    return updated;
}

async function runUpdateBatch(db: D1Database, updated: DocumentRow, changeNote: string | null): Promise<void> {
    await db.batch([
        db.prepare(
            `UPDATE documents SET title = ?, kind = ?, doc_number = ?, doc_type = ?, issuing_body = ?,
             version = ?, content = ?, content_hash = ?, article_count = ?, clause_count = ?,
             point_count = ?, outline_json = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND version = ?`,
        ).bind(
            updated.title, updated.kind, updated.doc_number, updated.doc_type, updated.issuing_body,
            updated.version, updated.content, updated.content_hash, updated.article_count, updated.clause_count,
            updated.point_count, updated.outline_json, updated.updated_at, updated.id, updated.workspace_id,
            updated.version - 1,
        ),
        db.prepare(
            `INSERT INTO document_versions (
                document_id, version, content, content_hash, article_count, clause_count,
                point_count, outline_json, change_note, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
            updated.id, updated.version, updated.content, updated.content_hash, updated.article_count,
            updated.clause_count, updated.point_count, updated.outline_json, changeNote, updated.updated_at,
        ),
    ]);
}

export async function softDeleteDocument(
    db: D1Database,
    workspaceId: string,
    id: string,
    now: string,
): Promise<void> {
    await db
        .prepare("UPDATE documents SET deleted_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?")
        .bind(now, now, id, workspaceId)
        .run();
}

export async function listDocumentVersions(
    db: D1Database,
    documentId: string,
): Promise<DocumentVersionSummaryRow[]> {
    const { results } = await db
        .prepare(
            `SELECT version, content_hash, article_count, clause_count, point_count, change_note, created_at
             FROM document_versions WHERE document_id = ? ORDER BY version DESC`,
        )
        .bind(documentId)
        .all<DocumentVersionSummaryRow>();
    return results;
}

export async function findDocumentVersionOutline(
    db: D1Database,
    documentId: string,
    version: number,
): Promise<{ version: number; outline_json: string } | null> {
    return await db
        .prepare("SELECT version, outline_json FROM document_versions WHERE document_id = ? AND version = ?")
        .bind(documentId, version)
        .first<{ version: number; outline_json: string }>();
}
