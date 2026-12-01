// Shared contract types for Week-13 core services (aligned with common.yaml & asyncapi.yaml).

export type DocumentKind = "CORPUS" | "DRAFT";

export interface ProblemDetails {
    type: string;
    title: string;
    status: number;
    detail: string;
    instance: string;
    correlation_id: string;
    errors?: Array<{ field: string; message: string }>;
}

export interface PaginationMeta {
    limit: number;
    next_cursor?: string | null;
    has_more: boolean;
}

export interface OutlineNode {
    kind: "CHAPTER" | "ARTICLE" | "CLAUSE" | "POINT";
    number: string;
    title: string;
    start_line: number;
    end_line: number;
    children?: OutlineNode[];
}

export interface EventEnvelope<TData> {
    event_id: string;
    event_type: string;
    event_version: number;
    occurred_at: string;
    correlation_id: string;
    workspace_id: string;
    producer: "identity-service" | "library-service";
    data: TData;
}

export interface WorkspaceEventData {
    workspace_id: string;
    name: string;
    owner_id?: string;
}

export interface DocumentEventData {
    document_id: string;
    version: number;
    kind: DocumentKind;
    title: string;
    content_hash: string;
}
