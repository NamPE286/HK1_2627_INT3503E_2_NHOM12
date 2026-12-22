import type { Context } from "hono";
import type { DocumentMetadataRow, DocumentRow, DocumentSummaryRow } from "../models/document.model";
import type { AppEnv, OutlineNode, PaginationMeta } from "../types";
import { renderJson, renderList } from "./common.view";

export function formatDocumentSummary(row: DocumentSummaryRow) {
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
    return base;
}

export function formatDocument(row: DocumentRow) {
    return {
        ...formatDocumentSummary(row),
        content: row.content,
        outline: JSON.parse(row.outline_json) as OutlineNode[],
    };
}

/** v2: giống v1 nhưng không có `content`; nội dung lấy ở GET /api/v2/documents/{id}/content. */
export function renderDocumentV2(c: Context<AppEnv>, row: DocumentMetadataRow): Response {
    return renderJson(c, {
        ...formatDocumentSummary(row),
        outline: JSON.parse(row.outline_json) as OutlineNode[],
    });
}

export function renderDocument(
    c: Context<AppEnv>,
    row: DocumentRow,
    status: 200 | 201,
    location?: string,
): Response {
    return renderJson(c, formatDocument(row), status, location);
}

export function renderDocumentList(c: Context<AppEnv>, rows: DocumentSummaryRow[], pagination: PaginationMeta): Response {
    return renderList(
        c,
        rows.map(formatDocumentSummary),
        pagination,
    );
}

export function renderDocumentOutline(
    c: Context<AppEnv>,
    documentId: string,
    version: number,
    outlineJson: string,
): Response {
    return renderJson(c, {
        document_id: documentId,
        version,
        outline: JSON.parse(outlineJson) as OutlineNode[],
    });
}
