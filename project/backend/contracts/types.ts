// Contract-derived TypeScript types generated from project/contracts/{common.yaml,openapi/*.yaml,asyncapi.yaml}.
// Services may import types from this file only — no runtime code is shared across services.

export type Verdict = "PROVED" | "REFUTED" | "UNVERIFIABLE";
export type DiagnosticSource = "STATIC" | "CORPUS" | "AI";
export type DiagnosticCategory = "LOOPHOLE" | "AMBIGUITY" | "LOGIC";
export type DiagnosticSeverity = "error" | "warning" | "info";
export type LintRunStatus = "STATIC_DONE" | "AI_RUNNING" | "COMPLETED" | "DEGRADED" | "FAILED";
export type AiStatus = "PENDING" | "RUNNING" | "COMPLETED" | "UNAVAILABLE" | "SKIPPED";
export type DocumentKind = "CORPUS" | "DRAFT";
export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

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
    has_more: boolean;
    next_cursor: string | null;
}

export interface TextRange {
    start_line: number;
    end_line: number;
    start_col: number;
    end_col: number;
    start_offset: number;
    end_offset: number;
}

export interface Counterexample {
    summary: string;
    witness_value?: number | string | null;
    unit?: string | null;
    expression?: string | null;
}

export interface Provenance {
    source: DiagnosticSource;
    model?: string | null;
    prompt_version?: string | null;
    verified_by?: string | null;
    verdict?: Verdict | null;
}

export interface ContractDiagnostic {
    id: string;
    code: string;
    category: DiagnosticCategory;
    severity: DiagnosticSeverity;
    title: string;
    message: string;
    exploit_scenario?: string | null;
    suggestion: string;
    excerpt: string;
    provision_ref?: string | null;
    range: TextRange;
    source: DiagnosticSource;
    verdict?: Verdict | null;
    counterexample?: Counterexample | null;
    provenance: Provenance;
}

export interface PartitionRule {
    domain_key: string;
    tier_label: string;
    unit: string;
    min: number | null;
    max: number | null;
    min_inclusive: boolean;
    max_inclusive: boolean;
    quote: string;
    start_offset: number;
    end_offset: number;
    line: number;
    provision_ref?: string | null;
}

export type FindingKind =
    | "BOOLEAN_LOGIC"
    | "TIER_COLLAPSE"
    | "INTERNAL_CONTRADICTION"
    | "PROCEDURAL_GAP"
    | "UNBOUNDED_CRITERIA"
    | "QUANTITATIVE_PARADOX";

export interface ContractFinding {
    id: string;
    kind: FindingKind;
    severity: DiagnosticSeverity;
    title: string;
    message: string;
    suggestion: string;
    quote: string;
    second_quote?: string | null;
    provision_ref?: string | null;
    range: TextRange;
    verdict?: Verdict | null;
    counterexample?: Counterexample | null;
    provenance: Provenance;
}

export interface QualityMetrics {
    overall_score: number;
    loophole_score: number;
    clarity_score: number;
    logic_score: number;
    article_count: number;
    clause_count: number;
    point_count: number;
    counts_by_category: {
        LOOPHOLE: number;
        AMBIGUITY: number;
        LOGIC: number;
    };
    counts_by_severity: {
        error: number;
        warning: number;
        info: number;
    };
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
    producer:
        | "identity-service"
        | "library-service"
        | "rule-engine-service"
        | "ai-inference-service"
        | "analysis-orchestrator";
    data: TData;
}

export interface AnalysisRequestedData {
    run_id: string;
    document_id: string;
    version: number;
    title?: string | null;
    content: string;
    content_hash: string;
    workspace_doc_titles?: string[];
}

export interface AiFindingsProposedData {
    run_id: string;
    document_id: string;
    version: number;
    content: string;
    model: string;
    prompt_version: string;
    partitions: PartitionRule[];
    findings: ContractFinding[];
    groups_total: number;
    groups_cached: number;
    groups_filtered_clean: number;
    groups_analyzed: number;
    input_tokens: number;
    output_tokens: number;
    duration_ms: number;
}

export interface AiUnavailableData {
    run_id: string;
    reason_code:
        | "CIRCUIT_OPEN"
        | "QUOTA_EXCEEDED"
        | "PROVIDER_TIMEOUT"
        | "PROVIDER_ERROR"
        | "MISSING_API_KEY";
    message: string;
    circuit_state: CircuitState;
    retry_after_seconds?: number | null;
}

export interface AnalysisVerifiedData {
    run_id: string;
    verified_diagnostics: ContractDiagnostic[];
    proved_count: number;
    refuted_count: number;
    unverifiable_count: number;
    ai_duration_ms: number;
    verify_duration_ms: number;
}

export interface AnalysisCompletedData {
    run_id: string;
    document_id: string;
    version: number;
    status: "COMPLETED" | "DEGRADED" | "FAILED";
    ai_status: "COMPLETED" | "UNAVAILABLE" | "SKIPPED";
    overall_score: number;
    diagnostic_count: number;
}

export interface DocumentEventData {
    document_id: string;
    workspace_id: string;
    title?: string;
    kind: DocumentKind;
    doc_number?: string | null;
    doc_type?: string | null;
    version: number;
    content?: string;
    content_hash?: string;
}

export interface WorkspaceEventData {
    workspace_id: string;
    name: string;
    owner_user_id?: string;
}
