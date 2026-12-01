export type DocumentKind = "CORPUS" | "DRAFT";

export type Env = {
    LIBRARY_DB: D1Database;
    DOCUMENT_EVENTS_QUEUE: Queue<DocumentEvent>;
};

export type AppVars = {
    requestId: string;
    workspaceId: string;
};

export type OutlineNodeType = "CHAPTER" | "ARTICLE" | "CLAUSE" | "POINT";

export interface OutlineNode {
    type: OutlineNodeType;
    number: string;
    title: string;
    start_line: number;
    end_line: number;
    children: OutlineNode[];
}

export interface OutlineCounts {
    chapters: number;
    articles: number;
    clauses: number;
    points: number;
}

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

export interface IdempotencyRow {
    idem_key: string;
    workspace_id: string;
    payload_hash: string;
    status_code: number;
    response_body: string;
    created_at: string;
}

export type DocumentEventType = "document.created" | "document.updated" | "document.deleted";

export interface DocumentEvent {
    event_id: string;
    event_type: DocumentEventType;
    event_version: "1.0";
    occurred_at: string;
    workspace_id: string;
    correlation_id: string;
    payload: {
        document_id: string;
        kind: DocumentKind;
        version: number;
        content_hash?: string;
    };
}
