export type DocumentKind = "CORPUS" | "DRAFT";

export interface Workspace {
    id: string;
    name: string;
    role?: string;
    created_at?: string;
}

export interface OutlineNode {
    kind: "CHAPTER" | "ARTICLE" | "CLAUSE" | "POINT";
    number: string;
    title: string;
    start_line: number;
    end_line: number;
    children?: OutlineNode[];
}

export interface LegalDocument {
    id: string;
    workspace_id: string;
    title: string;
    kind: DocumentKind;
    version: number;
    content: string;
    content_hash?: string;
    outline?: OutlineNode[];
    created_at?: string;
    updated_at?: string;
}

export interface DocumentVersion {
    id?: string;
    document_id?: string;
    version: number;
    title?: string;
    content?: string;
    content_hash: string;
    article_count?: number;
    clause_count?: number;
    point_count?: number;
    change_note?: string | null;
    created_at: string;
}

export interface EditorTab {
    id: string;
    title: string;
    kind: DocumentKind;
    version: number;
    content: string;
    savedContent: string;
    dirty: boolean;
}

export interface ProblemDetails {
    type: string;
    title: string;
    status: number;
    detail?: string;
    instance?: string;
    correlation_id?: string;
    code?: string;
    errors?: Array<{ field?: string; message: string; code?: string }>;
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

export interface ApiLogEntry {
    id: string;
    timestamp: string;
    method: string;
    path: string;
    status: number;
    durationMs: number;
    correlationId: string;
    summary: string;
    problem?: ProblemDetails;
}
