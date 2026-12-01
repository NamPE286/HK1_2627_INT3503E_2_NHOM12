// Shared contract types for lexide-backend (aligned with contracts/openapi.yaml).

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
