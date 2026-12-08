import type { Context } from "hono";
import type { AiReviewResponse } from "../../contracts/types";
import type { DocumentRow, DocumentVersionSummaryRow } from "../models/document.model";
import type { AppEnv, OutlineNode } from "../types";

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
    return {
        ...base,
        content: row.content,
        outline: JSON.parse(row.outline_json) as OutlineNode[],
    };
}

export function renderDocument(
    c: Context<AppEnv>,
    row: DocumentRow,
    status: 200 | 201,
    location?: string,
): Response {
    const headers = location ? { location } : undefined;
    return c.json(formatDocument(row, true), status, headers);
}

export function renderDocumentList(
    c: Context<AppEnv>,
    rows: DocumentRow[],
    pagination: { limit: number; next_cursor: string | null; has_more: boolean },
): Response {
    return c.json(
        {
            items: rows.map((r) => formatDocument(r, false)),
            pagination,
        },
        200,
    );
}

export function renderDocumentDeleted(c: Context<AppEnv>, id: string): Response {
    return c.json({ deleted: true, id }, 200);
}

export function renderDocumentVersions(
    c: Context<AppEnv>,
    documentId: string,
    items: DocumentVersionSummaryRow[],
): Response {
    return c.json({ document_id: documentId, items }, 200);
}

export function renderDocumentOutline(
    c: Context<AppEnv>,
    documentId: string,
    version: number,
    outlineJson: string,
): Response {
    return c.json(
        {
            document_id: documentId,
            version,
            outline: JSON.parse(outlineJson) as OutlineNode[],
        },
        200,
    );
}

export function renderAiReview(c: Context<AppEnv>, payload: AiReviewResponse): Response {
    return c.json(payload, 200);
}
