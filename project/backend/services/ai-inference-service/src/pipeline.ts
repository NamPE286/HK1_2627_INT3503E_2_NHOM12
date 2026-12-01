import type {
    CircuitState,
    ContractFinding,
    FindingKind,
    PartitionRule,
} from "../../../contracts/types";
import { findNodeAtOffset, parseDraftDocument, positionAtOffset, rangeFromOffsets, type ParsedDraft, type ParsedNode } from "./engine/parser";

const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com";
const DECISIONS_BATCH_SIZE = 16;
const MAX_ARTICLES_PER_GROUP = 4;

export interface ArticleGroup {
    index: number;
    label: string;
    startOffset: number;
    endOffset: number;
    text: string;
    groupHash: string;
}

export interface CachedGroupResult {
    clean: boolean;
    documentId: string;
    version: number;
    groupHash: string;
    partitions: PartitionRule[];
    findings: ContractFinding[];
}

export interface Tier1DecisionBatchCall {
    batchIndex: number;
    groupLabels: string[];
    fullTextLengths: number[];
    answers: Record<string, boolean>; // true = suspect, false = clean
    inputTokens: number;
}

export interface Tier2ExtractionResult {
    partitions: Array<{
        domain_key: string;
        tier_label: string;
        unit: string;
        min: number | null;
        max: number | null;
        min_inclusive: boolean;
        max_inclusive: boolean;
        quote: string;
    }>;
    findings: Array<{
        kind: FindingKind;
        severity: "error" | "warning" | "info";
        title: string;
        message: string;
        suggestion: string;
        quote: string;
        second_quote?: string | null;
    }>;
    inputTokens: number;
    outputTokens: number;
}

export interface AiProviderAdapter {
    callTier1Decisions(groups: readonly ArticleGroup[]): Promise<{ answers: Record<string, boolean>; inputTokens: number }>;
    callTier2Extract(group: ArticleGroup): Promise<Tier2ExtractionResult>;
}

export class AiProviderError extends Error {
    readonly reasonCode: "PROVIDER_TIMEOUT" | "PROVIDER_ERROR" | "MISSING_API_KEY" | "QUOTA_EXCEEDED";
    readonly retryable: boolean;

    constructor(
        reasonCode: "PROVIDER_TIMEOUT" | "PROVIDER_ERROR" | "MISSING_API_KEY" | "QUOTA_EXCEEDED",
        message: string,
        retryable: boolean,
    ) {
        super(message);
        this.reasonCode = reasonCode;
        this.retryable = retryable;
    }
}

export interface PipelineRunResult {
    partitions: PartitionRule[];
    findings: ContractFinding[];
    groupsTotal: number;
    groupsCached: number;
    groupsFilteredClean: number;
    groupsAnalyzed: number;
    inputTokens: number;
    outputTokens: number;
    durationMs: number;
}

export async function sha256Hex(value: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function buildArticleGroups(draft: ParsedDraft): Promise<ArticleGroup[]> {
    const articles = draft.nodes.filter((n: ParsedNode) => n.level === "ARTICLE");
    const groups: ArticleGroup[] = [];

    if (articles.length === 0) {
        const text = draft.content.trim();
        if (!text) {
            return [];
        }
        groups.push({
            index: 0,
            label: "Toàn văn",
            startOffset: 0,
            endOffset: draft.content.length,
            text,
            groupHash: await sha256Hex(text),
        });
        return groups;
    }

    for (let i = 0; i < articles.length; i += MAX_ARTICLES_PER_GROUP) {
        const slice = articles.slice(i, i + MAX_ARTICLES_PER_GROUP);
        const startOffset = slice[0].startOffset;
        const endOffset = slice[slice.length - 1].endOffset;
        const text = draft.content.slice(startOffset, endOffset);
        const firstNo = slice[0].articleNo ?? String(i + 1);
        const lastNo = slice[slice.length - 1].articleNo ?? String(i + slice.length);
        const label = firstNo === lastNo ? `Điều ${firstNo}` : `Điều ${firstNo}–${lastNo}`;
        groups.push({
            index: groups.length,
            label,
            startOffset,
            endOffset,
            text,
            groupHash: await sha256Hex(text),
        });
    }

    return groups;
}

export function findVerbatimSpan(
    fullContent: string,
    quote: string,
    groupStartOffset: number,
    groupEndOffset: number,
): { startOffset: number; endOffset: number; matched: string } | null {
    const trimmed = quote.trim();
    if (trimmed.length < 4) {
        return null;
    }

    const slice = fullContent.slice(groupStartOffset, groupEndOffset);
    const exactIdx = slice.indexOf(trimmed);
    if (exactIdx >= 0) {
        return {
            startOffset: groupStartOffset + exactIdx,
            endOffset: groupStartOffset + exactIdx + trimmed.length,
            matched: trimmed,
        };
    }

    // Fallback: case-insensitive collapsed-whitespace regex anchored in slice
    const tokens = trimmed.split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (tokens.length === 0) {
        return null;
    }
    const pattern = new RegExp(tokens.join("\\s+"), "iu");
    const m = pattern.exec(slice);
    if (m && typeof m.index === "number") {
        return {
            startOffset: groupStartOffset + m.index,
            endOffset: groupStartOffset + m.index + m[0].length,
            matched: m[0],
        };
    }

    return null;
}

export function passesWorkspaceGroundingGate(
    message: string,
    fullContent: string,
    workspaceDocTitles: readonly string[],
): boolean {
    // Reject hallucinated citations to external legal documents not mentioned in draft or workspace
    const lawRefRegex = /\b\d{1,4}\/\d{4}\/[A-ZĐ0-9-]{2,12}\b/gu;
    const citedNumbers = message.match(lawRefRegex) ?? [];
    if (citedNumbers.length === 0) {
        return true;
    }
    const haystack = `${fullContent}\n${workspaceDocTitles.join("\n")}`;
    return citedNumbers.every((num) => haystack.includes(num));
}

export async function sleepMs(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

export function createLiveGeminiProvider(params: {
    apiKey: string;
    decisionModel: string;
    extractModel: string;
    timeoutMs: number;
    maxRetries: number;
    fetchImpl?: typeof fetch;
}): AiProviderAdapter {
    const fetcher = params.fetchImpl ?? fetch;

    async function fetchWithRetry(url: string, body: unknown): Promise<Record<string, unknown>> {
        if (!params.apiKey.trim()) {
            throw new AiProviderError("MISSING_API_KEY", "GEMINI_API_KEY is not configured.", false);
        }

        let lastErr: Error | null = null;
        for (let attempt = 0; attempt <= params.maxRetries; attempt += 1) {
            if (attempt > 0) {
                await sleepMs(Math.min(1500, 200 * 2 ** (attempt - 1)));
            }

            try {
                const res = await fetcher(url, {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        "x-goog-api-key": params.apiKey,
                    },
                    body: JSON.stringify(body),
                    signal: AbortSignal.timeout(params.timeoutMs),
                });

                if (res.status === 429 || res.status >= 500) {
                    lastErr = new AiProviderError("PROVIDER_ERROR", `Gemini HTTP ${res.status}`, true);
                    continue;
                }
                if (!res.ok) {
                    const txt = await res.text().catch(() => "");
                    throw new AiProviderError("PROVIDER_ERROR", `Gemini HTTP ${res.status}: ${txt.slice(0, 200)}`, false);
                }

                return (await res.json()) as Record<string, unknown>;
            } catch (err) {
                if (err instanceof AiProviderError && !err.retryable) {
                    throw err;
                }
                if (err instanceof DOMException && err.name === "TimeoutError") {
                    lastErr = new AiProviderError("PROVIDER_TIMEOUT", `Gemini request timed out after ${params.timeoutMs}ms`, true);
                    continue;
                }
                lastErr = err instanceof AiProviderError
                    ? err
                    : new AiProviderError("PROVIDER_ERROR", err instanceof Error ? err.message : String(err), true);
            }
        }

        throw lastErr ?? new AiProviderError("PROVIDER_ERROR", "Gemini request failed after retries", true);
    }

    return {
        async callTier1Decisions(groups: readonly ArticleGroup[]): Promise<{ answers: Record<string, boolean>; inputTokens: number }> {
            // Phase 2b Fix #1: send FULL group text (NEVER truncate to 320 chars!)
            const input = groups.map((g) => `[GROUP_${g.index} | ${g.label}]\n${g.text}`).join("\n\n---\n\n");
            const questions: Record<string, { type: "noul"; prompt: string }> = {};
            for (const g of groups) {
                questions[`g_${g.index}`] = {
                    type: "noul",
                    prompt: `Nhóm [${g.label}] có chứa khoảng định lượng/khung phạt có nguy cơ khoảng trống/chồng chéo/đảo ngược, mâu thuẫn nội tại Cấm-Cho phép, hoặc điều kiện logic/thủ tục mơ hồ cần trích xuất sâu không? Trả YES nếu nghi ngờ có lỗi, NO nếu hoàn toàn sạch.`,
                };
            }

            const payload = await fetchWithRetry(`${GEMINI_BASE_URL}/v1beta/decisions`, {
                model: params.decisionModel,
                input,
                questions,
            });

            const rawAnswers = (payload.answers ?? {}) as Record<string, { noul?: string; answer?: string }>;
            const answers: Record<string, boolean> = {};
            for (const g of groups) {
                const entry = rawAnswers[`g_${g.index}`];
                const rawVal = String(entry?.noul ?? entry?.answer ?? "YES").toUpperCase();
                answers[g.groupHash] = rawVal !== "NO";
            }

            const usage = (payload.usage ?? {}) as { total_input_tokens?: number };
            const inputTokens = typeof usage.total_input_tokens === "number"
                ? usage.total_input_tokens
                : Math.ceil(input.length / 4);

            return { answers, inputTokens };
        },

        async callTier2Extract(group: ArticleGroup): Promise<Tier2ExtractionResult> {
            const schema = {
                type: "object",
                properties: {
                    partitions: {
                        type: "array",
                        items: {
                            type: "object",
                            required: ["domain_key", "tier_label", "unit", "min", "max", "min_inclusive", "max_inclusive", "quote"],
                            properties: {
                                domain_key: { type: "string" },
                                tier_label: { type: "string" },
                                unit: { type: "string" },
                                min: { type: ["number", "null"] },
                                max: { type: ["number", "null"] },
                                min_inclusive: { type: "boolean" },
                                max_inclusive: { type: "boolean" },
                                quote: { type: "string" },
                            },
                        },
                    },
                    findings: {
                        type: "array",
                        items: {
                            type: "object",
                            required: ["kind", "severity", "title", "message", "suggestion", "quote"],
                            properties: {
                                kind: {
                                    type: "string",
                                    enum: [
                                        "BOOLEAN_LOGIC",
                                        "TIER_COLLAPSE",
                                        "INTERNAL_CONTRADICTION",
                                        "PROCEDURAL_GAP",
                                        "UNBOUNDED_CRITERIA",
                                        "QUANTITATIVE_PARADOX",
                                    ],
                                },
                                severity: { type: "string", enum: ["error", "warning", "info"] },
                                title: { type: "string" },
                                message: { type: "string" },
                                suggestion: { type: "string" },
                                quote: { type: "string" },
                                second_quote: { type: ["string", "null"] },
                            },
                        },
                    },
                },
                required: ["partitions", "findings"],
            };

            const payload = await fetchWithRetry(`${GEMINI_BASE_URL}/v1/interactions`, {
                model: params.extractModel,
                system_instruction: "Bạn là bộ trích xuất cấu trúc pháp lý Việt Nam. Chỉ trích xuất các khung định lượng (partitions) và lỗi logic/ngữ nghĩa nội tại (findings) có trích dẫn NGUYÊN VĂN (quote) trong văn bản đầu vào. Không bịa dẫn chiếu ngoài văn bản.",
                input: `[${group.label}]\n${group.text}`,
                store: false,
                generation_config: {
                    max_output_tokens: 2048,
                },
                response_format: {
                    type: "text",
                    mime_type: "application/json",
                    schema,
                },
            });

            let rawJsonText = "";
            if (typeof payload.output_text === "string") {
                rawJsonText = payload.output_text;
            } else if (Array.isArray(payload.steps)) {
                for (const step of payload.steps as Array<{ type?: string; content?: Array<{ text?: string }> }>) {
                    if (step.type === "model_output" && Array.isArray(step.content)) {
                        for (const item of step.content) {
                            if (typeof item.text === "string") {
                                rawJsonText += item.text;
                            }
                        }
                    }
                }
            } else if (Array.isArray(payload.outputs)) {
                for (const out of payload.outputs as Array<{ text?: string }>) {
                    if (typeof out.text === "string") {
                        rawJsonText += out.text;
                    }
                }
            }

            let parsed: { partitions?: Tier2ExtractionResult["partitions"]; findings?: Tier2ExtractionResult["findings"] } = {};
            try {
                parsed = JSON.parse(rawJsonText || "{}") as typeof parsed;
            } catch {
                parsed = { partitions: [], findings: [] };
            }

            const usage = (payload.usage ?? {}) as { total_input_tokens?: number; total_output_tokens?: number };
            return {
                partitions: Array.isArray(parsed.partitions) ? parsed.partitions : [],
                findings: Array.isArray(parsed.findings) ? parsed.findings : [],
                inputTokens: typeof usage.total_input_tokens === "number" ? usage.total_input_tokens : Math.ceil(group.text.length / 4),
                outputTokens: typeof usage.total_output_tokens === "number" ? usage.total_output_tokens : Math.ceil(rawJsonText.length / 4),
            };
        },
    };
}

export function createMockGeminiProvider(mode: string): AiProviderAdapter {
    return {
        async callTier1Decisions(groups: readonly ArticleGroup[]): Promise<{ answers: Record<string, boolean>; inputTokens: number }> {
            if (mode === "fail_503") {
                throw new AiProviderError("PROVIDER_ERROR", "Mock Gemini API returned HTTP 503 Service Unavailable", true);
            }
            if (mode === "timeout") {
                throw new AiProviderError("PROVIDER_TIMEOUT", "Mock Gemini API timed out", true);
            }
            if (mode === "quota_exceeded") {
                throw new AiProviderError("QUOTA_EXCEEDED", "Mock workspace quota exceeded", false);
            }

            const answers: Record<string, boolean> = {};
            let totalChars = 0;
            for (const g of groups) {
                totalChars += g.text.length;
                // Deterministic mock triage reading FULL group text (NOT truncated to 320 chars)
                const hasSuspectPattern = /km\/h|triệu\s+đồng|trừ\s+trường\s+hợp\s+đặc\s+biệt|nghiêm\s+cấm|được\s+phép|mâu\s+thuẫn|đảo\s+ngược/iu.test(g.text);
                answers[g.groupHash] = hasSuspectPattern;
            }

            return {
                answers,
                inputTokens: Math.max(20, Math.ceil(totalChars / 4)),
            };
        },

        async callTier2Extract(group: ArticleGroup): Promise<Tier2ExtractionResult> {
            if (mode === "fail_503") {
                throw new AiProviderError("PROVIDER_ERROR", "Mock Gemini API returned HTTP 503 Service Unavailable", true);
            }
            if (mode === "timeout") {
                throw new AiProviderError("PROVIDER_TIMEOUT", "Mock Gemini API timed out", true);
            }

            const partitions: Tier2ExtractionResult["partitions"] = [];
            const findings: Tier2ExtractionResult["findings"] = [];

            // Extract speed ranges verbatim as structured partitions
            const speedRegex = /từ\s+(\d+(?:[.,]\d+)?)\s*km\/h\s+đến\s+(\d+(?:[.,]\d+)?)\s*km\/h/giu;
            for (const m of group.text.matchAll(speedRegex)) {
                const minVal = Number(m[1].replace(",", "."));
                const maxVal = Number(m[2].replace(",", "."));
                partitions.push({
                    domain_key: "vuot_toc_do",
                    tier_label: `${group.label} (${m[0]})`,
                    unit: "km/h",
                    min: minVal,
                    max: maxVal,
                    min_inclusive: true,
                    max_inclusive: true,
                    quote: m[0],
                });
            }

            // Detect inverted fine range verbatim
            const fineRegex = /phạt\s+tiền\s+từ\s+(\d+(?:[.,]\d+)?)\s*triệu\s+đồng\s+đến\s+(\d+(?:[.,]\d+)?)\s*triệu\s+đồng/giu;
            for (const m of group.text.matchAll(fineRegex)) {
                const lo = Number(m[1].replace(",", "."));
                const hi = Number(m[2].replace(",", "."));
                if (lo > hi) {
                    findings.push({
                        kind: "QUANTITATIVE_PARADOX",
                        severity: "error",
                        title: `AI phát hiện khung tiền phạt đảo ngược (${lo} triệu → ${hi} triệu)`,
                        message: `Mức phạt "${m[0]}" có cận dưới lớn hơn cận trên, tạo tập giá trị rỗng không thể thi hành.`,
                        suggestion: `Sửa lại thành "phạt tiền từ ${hi} triệu đồng đến ${lo} triệu đồng".`,
                        quote: m[0],
                    });
                }
            }

            // Detect unbounded exception verbatim
            const excMatch = group.text.match(/trừ\s+trường\s+hợp\s+đặc\s+biệt/iu);
            if (excMatch) {
                findings.push({
                    kind: "PROCEDURAL_GAP",
                    severity: "warning",
                    title: "AI phát hiện ngoại lệ thiếu tiêu chí định lượng",
                    message: `Cụm từ "${excMatch[0]}" tạo khoảng trống thủ tục vì không xác định thẩm quyền và tiêu chí áp dụng.`,
                    suggestion: "Dẫn chiếu trực tiếp điều khoản quy định tiêu chí trường hợp đặc biệt.",
                    quote: excMatch[0],
                });
            }

            return {
                partitions,
                findings,
                inputTokens: Math.max(40, Math.ceil(group.text.length / 4)),
                outputTokens: 60 + partitions.length * 25 + findings.length * 40,
            };
        },
    };
}

export async function runAiPipeline(params: {
    content: string;
    documentId: string;
    version: number;
    model: string;
    promptVersion: string;
    workspaceDocTitles: readonly string[];
    cache: KVNamespace;
    provider: AiProviderAdapter;
}): Promise<PipelineRunResult> {
    const start = performance.now();
    const draft = parseDraftDocument(params.content);
    const groups = await buildArticleGroups(draft);

    const partitions: PartitionRule[] = [];
    const findings: ContractFinding[] = [];
    const uncachedGroups: ArticleGroup[] = [];

    let groupsCached = 0;
    let groupsFilteredClean = 0;
    let groupsAnalyzed = 0;
    let inputTokens = 0;
    let outputTokens = 0;

    // 1. Check KV cache for EVERY group (both clean and suspect!)
    for (const group of groups) {
        const cacheKey = `ai:group:${params.model}:${params.promptVersion}:${group.groupHash}`;
        const cached = await params.cache.get<CachedGroupResult>(cacheKey, "json");
        if (cached) {
            groupsCached += 1;
            if (cached.clean) {
                groupsFilteredClean += 1;
            } else {
                partitions.push(...cached.partitions);
                findings.push(...cached.findings);
            }
        } else {
            uncachedGroups.push(group);
        }
    }

    // 2. Tier 1 Decisions — Phase 2b Fix #2: process ALL uncached groups in batches of <= 16
    const suspectGroups: ArticleGroup[] = [];
    for (let i = 0; i < uncachedGroups.length; i += DECISIONS_BATCH_SIZE) {
        const batch = uncachedGroups.slice(i, i + DECISIONS_BATCH_SIZE);
        const triage = await params.provider.callTier1Decisions(batch);
        inputTokens += triage.inputTokens;

        for (const group of batch) {
            const isSuspect = triage.answers[group.groupHash] ?? true;
            if (!isSuspect) {
                groupsFilteredClean += 1;
                // Phase 2b Fix #3: cache CLEAN filtered groups too so subsequent runs skip Tier 1 & Tier 2!
                const cleanEntry: CachedGroupResult = {
                    clean: true,
                    documentId: params.documentId,
                    version: params.version,
                    groupHash: group.groupHash,
                    partitions: [],
                    findings: [],
                };
                const cacheKey = `ai:group:${params.model}:${params.promptVersion}:${group.groupHash}`;
                await params.cache.put(cacheKey, JSON.stringify(cleanEntry), { expirationTtl: 86400 });
                // Also record work-unit key (document_id, version, group_hash)
                await params.cache.put(
                    `ai:work:${params.documentId}:${params.version}:${group.groupHash}`,
                    JSON.stringify({ clean: true, cachedAt: new Date().toISOString() }),
                    { expirationTtl: 86400 },
                );
            } else {
                suspectGroups.push(group);
            }
        }
    }

    // 3. Tier 2 Extraction on suspect groups + Verbatim Grounding Gate + Workspace Grounding Gate
    for (const group of suspectGroups) {
        groupsAnalyzed += 1;
        const extracted = await params.provider.callTier2Extract(group);
        inputTokens += extracted.inputTokens;
        outputTokens += extracted.outputTokens;

        const groundedPartitions: PartitionRule[] = [];
        for (const p of extracted.partitions) {
            const span = findVerbatimSpan(params.content, p.quote, group.startOffset, group.endOffset);
            if (!span) {
                continue;
            }
            const pos = positionAtOffset(draft.lineStarts, span.startOffset);
            const node = findNodeAtOffset(draft.nodes, span.startOffset);
            groundedPartitions.push({
                domain_key: p.domain_key,
                tier_label: p.tier_label,
                unit: p.unit,
                min: p.min,
                max: p.max,
                min_inclusive: p.min_inclusive,
                max_inclusive: p.max_inclusive,
                quote: span.matched,
                start_offset: span.startOffset,
                end_offset: span.endOffset,
                line: pos.line,
                provision_ref: node?.refLabel ?? group.label,
            });
        }

        const groundedFindings: ContractFinding[] = [];
        for (let idx = 0; idx < extracted.findings.length; idx += 1) {
            const f = extracted.findings[idx];
            const span = findVerbatimSpan(params.content, f.quote, group.startOffset, group.endOffset);
            if (!span) {
                continue;
            }
            if (!passesWorkspaceGroundingGate(f.message, params.content, params.workspaceDocTitles)) {
                continue;
            }
            const r = rangeFromOffsets(params.content, draft.lineStarts, span.startOffset, span.endOffset);
            const node = findNodeAtOffset(draft.nodes, span.startOffset);
            groundedFindings.push({
                id: `ai-f-${group.index}-${idx + 1}`,
                kind: f.kind,
                severity: f.severity,
                title: f.title,
                message: f.message,
                suggestion: f.suggestion,
                quote: span.matched,
                second_quote: f.second_quote ?? null,
                provision_ref: node?.refLabel ?? group.label,
                range: {
                    start_line: r.startLine,
                    end_line: r.endLine,
                    start_col: r.startCol,
                    end_col: r.endCol,
                    start_offset: r.startOffset,
                    end_offset: r.endOffset,
                },
                verdict: null,
                counterexample: null,
                provenance: {
                    source: "AI",
                    model: params.model,
                    prompt_version: params.promptVersion,
                    verified_by: null,
                    verdict: null,
                },
            });
        }

        partitions.push(...groundedPartitions);
        findings.push(...groundedFindings);

        const suspectEntry: CachedGroupResult = {
            clean: false,
            documentId: params.documentId,
            version: params.version,
            groupHash: group.groupHash,
            partitions: groundedPartitions,
            findings: groundedFindings,
        };
        const cacheKey = `ai:group:${params.model}:${params.promptVersion}:${group.groupHash}`;
        await params.cache.put(cacheKey, JSON.stringify(suspectEntry), { expirationTtl: 86400 });
        await params.cache.put(
            `ai:work:${params.documentId}:${params.version}:${group.groupHash}`,
            JSON.stringify({ clean: false, partitions: groundedPartitions.length, findings: groundedFindings.length }),
            { expirationTtl: 86400 },
        );
    }

    return {
        partitions,
        findings,
        groupsTotal: groups.length,
        groupsCached,
        groupsFilteredClean,
        groupsAnalyzed,
        inputTokens,
        outputTokens,
        durationMs: Number((performance.now() - start).toFixed(2)),
    };
}

export interface CircuitRow {
    state: CircuitState;
    consecutive_failures: number;
    opened_at_ms: number | null;
}

export async function getEffectiveCircuitState(
    db: D1Database,
    resetSeconds: number,
    nowMs = Date.now(),
): Promise<{ state: CircuitState; consecutiveFailures: number; retryAfterSeconds: number | null }> {
    const row = await db.prepare(
        "SELECT state, consecutive_failures, opened_at_ms FROM circuit_breaker_state WHERE id = 1",
    ).first<CircuitRow>();

    if (!row) {
        return { state: "CLOSED", consecutiveFailures: 0, retryAfterSeconds: null };
    }

    if (row.state === "OPEN" && row.opened_at_ms !== null) {
        const elapsedSec = (nowMs - row.opened_at_ms) / 1000;
        if (elapsedSec >= resetSeconds) {
            await db.prepare(
                "UPDATE circuit_breaker_state SET state = 'HALF_OPEN', updated_at = ? WHERE id = 1",
            ).bind(new Date(nowMs).toISOString()).run();
            return { state: "HALF_OPEN", consecutiveFailures: row.consecutive_failures, retryAfterSeconds: null };
        }
        return {
            state: "OPEN",
            consecutiveFailures: row.consecutive_failures,
            retryAfterSeconds: Math.max(1, Math.ceil(resetSeconds - elapsedSec)),
        };
    }

    return { state: row.state, consecutiveFailures: row.consecutive_failures, retryAfterSeconds: null };
}

export async function recordCircuitSuccess(db: D1Database): Promise<void> {
    await db.prepare(
        "UPDATE circuit_breaker_state SET state = 'CLOSED', consecutive_failures = 0, opened_at_ms = NULL, updated_at = ? WHERE id = 1",
    ).bind(new Date().toISOString()).run();
}

export async function recordCircuitFailure(
    db: D1Database,
    failureThreshold: number,
    nowMs = Date.now(),
): Promise<CircuitState> {
    const row = await db.prepare(
        "SELECT state, consecutive_failures FROM circuit_breaker_state WHERE id = 1",
    ).first<CircuitRow>();

    const nextFailures = (row?.consecutive_failures ?? 0) + 1;
    const shouldOpen = row?.state === "HALF_OPEN" || nextFailures >= failureThreshold;
    const nextState: CircuitState = shouldOpen ? "OPEN" : "CLOSED";

    await db.prepare(
        "UPDATE circuit_breaker_state SET state = ?, consecutive_failures = ?, opened_at_ms = ?, updated_at = ? WHERE id = 1",
    ).bind(
        nextState,
        nextFailures,
        shouldOpen ? nowMs : null,
        new Date(nowMs).toISOString(),
    ).run();

    return nextState;
}
