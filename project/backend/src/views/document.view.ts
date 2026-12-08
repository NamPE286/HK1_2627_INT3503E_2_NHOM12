import type { Context } from "hono";
import type { DocumentRow } from "../models/document.model";
import type { AppEnv, OutlineNode, PaginationMeta } from "../types";
import { renderJson, renderList } from "./common.view";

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
    return renderJson(c, formatDocument(row, true), status, location);
}

export function renderDocumentList(c: Context<AppEnv>, rows: DocumentRow[], pagination: PaginationMeta): Response {
    return renderList(
        c,
        rows.map((r) => formatDocument(r, false)),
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
