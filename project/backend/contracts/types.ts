// Shared contract types for lexide-backend (aligned with contracts/openapi.yaml).

export type DocumentKind = "CORPUS" | "DRAFT";

export type UserRole = "ADMIN" | "DRAFTER" | "VIEWER";

export type WorkspaceMemberRole = "OWNER" | "EDITOR" | "VIEWER";

export type WorkspaceStatus = "ACTIVE" | "DELETED";

export interface ValidationErrorItem {
    field: string;
    message: string;
    code?: string;
}

export interface ProblemDetails {
    type: string;
    title: string;
    status: number;
    detail: string;
    instance: string;
    correlation_id: string;
    code?: string;
    errors?: ValidationErrorItem[];
}

export interface PaginationMeta {
    limit: number;
    next_cursor: string | null;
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

export type AiReviewSeverity = "ERROR" | "WARNING" | "INFO";

export type AiReviewCategory = "STRUCTURE" | "AMBIGUITY" | "CONFLICT" | "DRAFTING";

export interface AiReviewRequest {
    instruction?: string;
    reference_document_id?: string;
}

export interface AiReviewIssue {
    severity: AiReviewSeverity;
    category: AiReviewCategory;
    location: string | null;
    line: number | null;
    message: string;
    suggestion: string;
}

export interface AiReviewResponse {
    document_id: string;
    version: number;
    reference_document_id: string | null;
    model: string;
    summary: string;
    issues: AiReviewIssue[];
    reviewed_at: string;
}
