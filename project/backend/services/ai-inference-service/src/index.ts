import { Hono, type Context } from "hono";
import type {
    AiFindingsProposedData,
    AiUnavailableData,
    AnalysisRequestedData,
    CircuitState,
    EventEnvelope,
    ProblemDetails,
} from "../../../contracts/types";
import {
    AiProviderError,
    createLiveGeminiProvider,
    createMockGeminiProvider,
    getEffectiveCircuitState,
    recordCircuitFailure,
    recordCircuitSuccess,
    runAiPipeline,
} from "./pipeline";

export interface Env {
    SERVICE_NAME?: string;
    AI_MODE?: "mock" | "live";
    GEMINI_API_KEY?: string;
    AI_MODEL?: string;
    AI_DECISION_MODEL?: string;
    AI_PROMPT_VERSION?: string;
    AI_CIRCUIT_FAILURE_THRESHOLD?: string;
    AI_CIRCUIT_RESET_SECONDS?: string;
    AI_DAILY_TOKEN_LIMIT?: string;
    AI_TIMEOUT_MS?: string;
    AI_MAX_RETRIES?: string;
    AI_DB: D1Database;
    AI_CACHE: KVNamespace;
    AI_FINDINGS_QUEUE: Queue<EventEnvelope<AiFindingsProposedData>>;
    ANALYSIS_RESULTS_QUEUE: Queue<EventEnvelope<AiUnavailableData>>;
}

let totalRequests = 0;
let totalCacheHits = 0;

function generateUuidV7(): string {
    const now = Date.now();
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[0] = Math.floor(now / 2 ** 40) & 0xff;
    bytes[1] = Math.floor(now / 2 ** 32) & 0xff;
    bytes[2] = Math.floor(now / 2 ** 24) & 0xff;
    bytes[3] = Math.floor(now / 2 ** 16) & 0xff;
    bytes[4] = Math.floor(now / 2 ** 8) & 0xff;
    bytes[5] = now & 0xff;
    bytes[6] = (bytes[6] & 0x0f) | 0x70;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function logJson(level: "info" | "warn" | "error", correlationId: string, msg: string, extra?: Record<string, unknown>): void {
    console.log(JSON.stringify({
        ts: new Date().toISOString(),
        level,
        service: "ai-inference-service",
        correlation_id: correlationId,
        msg,
        ...extra,
    }));
}

function getCorrelationId(c: Context<{ Bindings: Env }>): string {
    return c.req.header("x-correlation-id") ?? crypto.randomUUID();
}

function problemResponse(
    c: Context<{ Bindings: Env }>,
    status: number,
    slug: string,
    title: string,
    detail: string,
): Response {
    const correlationId = getCorrelationId(c);
    const body: ProblemDetails = {
        type: `https://lexide.local/problems/${slug}`,
        title,
        status,
        detail,
        instance: new URL(c.req.url).pathname,
        correlation_id: correlationId,
    };
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            "content-type": "application/problem+json; charset=utf-8",
            "x-correlation-id": correlationId,
        },
    });
}

function todayIsoDate(): string {
    return new Date().toISOString().slice(0, 10);
}

async function getWorkspaceTokensToday(db: D1Database, workspaceId: string): Promise<number> {
    const row = await db.prepare(
        "SELECT input_tokens, output_tokens FROM workspace_token_usage WHERE workspace_id = ? AND usage_date = ?",
    ).bind(workspaceId, todayIsoDate()).first<{ input_tokens: number; output_tokens: number }>();

    if (!row) {
        return 0;
    }
    return row.input_tokens + row.output_tokens;
}

async function addWorkspaceTokens(db: D1Database, workspaceId: string, inputTokens: number, outputTokens: number): Promise<void> {
    await db.prepare(
        `INSERT INTO workspace_token_usage (workspace_id, usage_date, input_tokens, output_tokens, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id, usage_date)
         DO UPDATE SET
             input_tokens = input_tokens + excluded.input_tokens,
             output_tokens = output_tokens + excluded.output_tokens,
             updated_at = excluded.updated_at`,
    ).bind(workspaceId, todayIsoDate(), inputTokens, outputTokens, new Date().toISOString()).run();
}

async function getMockMode(db: D1Database): Promise<string> {
    const row = await db.prepare("SELECT mode FROM mock_config WHERE id = 1").first<{ mode: string }>();
    return row?.mode ?? "normal";
}

async function executeInferenceJob(
    env: Env,
    job: {
        runId: string;
        workspaceId: string;
        documentId: string;
        version: number;
        content: string;
        workspaceDocTitles: readonly string[];
        correlationId: string;
    },
): Promise<
    | { ok: true; data: AiFindingsProposedData }
    | { ok: false; data: AiUnavailableData }
> {
    const aiMode = env.AI_MODE ?? "mock";
    const model = env.AI_MODEL ?? "gemini-3.5-flash-lite";
    const decisionModel = env.AI_DECISION_MODEL ?? "gemini-decision-1";
    const promptVersion = env.AI_PROMPT_VERSION ?? "v1.0";
    const failureThreshold = Number(env.AI_CIRCUIT_FAILURE_THRESHOLD ?? "3");
    const resetSeconds = Number(env.AI_CIRCUIT_RESET_SECONDS ?? "30");
    const dailyLimit = Number(env.AI_DAILY_TOKEN_LIMIT ?? "500000");
    const timeoutMs = Number(env.AI_TIMEOUT_MS ?? "20000");
    const maxRetries = Number(env.AI_MAX_RETRIES ?? "2");

    // 1. Check circuit breaker
    const circuit = await getEffectiveCircuitState(env.AI_DB, resetSeconds);
    if (circuit.state === "OPEN") {
        return {
            ok: false,
            data: {
                run_id: job.runId,
                reason_code: "CIRCUIT_OPEN",
                message: `AI circuit breaker is OPEN after consecutive provider failures. Retry after ${circuit.retryAfterSeconds ?? resetSeconds}s.`,
                circuit_state: "OPEN",
                retry_after_seconds: circuit.retryAfterSeconds ?? resetSeconds,
            },
        };
    }

    // 2. Check workspace daily token quota
    const usedToday = await getWorkspaceTokensToday(env.AI_DB, job.workspaceId);
    if (usedToday >= dailyLimit) {
        return {
            ok: false,
            data: {
                run_id: job.runId,
                reason_code: "QUOTA_EXCEEDED",
                message: `Workspace daily AI token quota (${dailyLimit}) exceeded (${usedToday} used).`,
                circuit_state: circuit.state,
                retry_after_seconds: 3600,
            },
        };
    }

    // 3. Select provider (mock vs live)
    let provider;
    if (aiMode === "live") {
        provider = createLiveGeminiProvider({
            apiKey: env.GEMINI_API_KEY ?? "",
            decisionModel,
            extractModel: model,
            timeoutMs,
            maxRetries,
        });
    } else {
        const mockMode = await getMockMode(env.AI_DB);
        provider = createMockGeminiProvider(mockMode);
    }

    try {
        const result = await runAiPipeline({
            content: job.content,
            documentId: job.documentId,
            version: job.version,
            model,
            promptVersion,
            workspaceDocTitles: job.workspaceDocTitles,
            cache: env.AI_CACHE,
            provider,
        });

        await recordCircuitSuccess(env.AI_DB);
        await addWorkspaceTokens(env.AI_DB, job.workspaceId, result.inputTokens, result.outputTokens);
        totalCacheHits += result.groupsCached;

        return {
            ok: true,
            data: {
                run_id: job.runId,
                document_id: job.documentId,
                version: job.version,
                content: job.content,
                model,
                prompt_version: promptVersion,
                partitions: result.partitions,
                findings: result.findings,
                groups_total: result.groupsTotal,
                groups_cached: result.groupsCached,
                groups_filtered_clean: result.groupsFilteredClean,
                groups_analyzed: result.groupsAnalyzed,
                input_tokens: result.inputTokens,
                output_tokens: result.outputTokens,
                duration_ms: result.durationMs,
            },
        };
    } catch (err) {
        const reasonCode = err instanceof AiProviderError ? err.reasonCode : "PROVIDER_ERROR";
        const message = err instanceof Error ? err.message : String(err);
        let nextState: CircuitState = circuit.state;
        if (reasonCode === "PROVIDER_ERROR" || reasonCode === "PROVIDER_TIMEOUT") {
            nextState = await recordCircuitFailure(env.AI_DB, failureThreshold);
        }

        logJson("warn", job.correlationId, "AI inference failed; emitting ai.unavailable", {
            run_id: job.runId,
            reason_code: reasonCode,
            circuit_state: nextState,
            error: message,
        });

        return {
            ok: false,
            data: {
                run_id: job.runId,
                reason_code: nextState === "OPEN" ? "CIRCUIT_OPEN" : reasonCode,
                message,
                circuit_state: nextState,
                retry_after_seconds: nextState === "OPEN" ? resetSeconds : null,
            },
        };
    }
}

export function createAiInferenceApp(): Hono<{ Bindings: Env }> {
    const app = new Hono<{ Bindings: Env }>();

    app.use("*", async (c, next) => {
        const correlationId = getCorrelationId(c);
        c.header("X-Correlation-Id", correlationId);
        totalRequests += 1;
        await next();
    });

    app.get("/healthz", (c) => c.json({ status: "ok", service: "ai-inference-service", version: "1.0.0" }));

    app.get("/ready", async (c) => {
        try {
            await c.env.AI_DB.prepare("SELECT 1 AS ok").first();
            await c.env.AI_CACHE.get("__ready__");
            return c.json({ status: "ready", service: "ai-inference-service", checks: { d1: "ok", kv: "ok" } });
        } catch (err) {
            return problemResponse(c, 503, "not-ready", "Service Unavailable", err instanceof Error ? err.message : "Dependency error");
        }
    });

    app.get("/metrics", async (c) => {
        const resetSeconds = Number(c.env.AI_CIRCUIT_RESET_SECONDS ?? "30");
        const circuit = await getEffectiveCircuitState(c.env.AI_DB, resetSeconds);
        const rows = await c.env.AI_DB.prepare(
            "SELECT workspace_id, SUM(input_tokens + output_tokens) AS total FROM workspace_token_usage GROUP BY workspace_id",
        ).all<{ workspace_id: string; total: number }>();

        const tokensByWorkspace: Record<string, number> = {};
        for (const row of rows.results ?? []) {
            tokensByWorkspace[row.workspace_id] = row.total;
        }

        return c.json({
            service: "ai-inference-service",
            ai_mode: c.env.AI_MODE ?? "mock",
            circuit_state: circuit.state,
            total_requests: totalRequests,
            cache_hits: totalCacheHits,
            tokens_by_workspace: tokensByWorkspace,
        });
    });

    app.post("/internal/v1/ai/analyze", async (c) => {
        let body: {
            run_id?: string;
            workspace_id?: string;
            document_id?: string;
            version?: number;
            content?: string;
            workspace_doc_titles?: string[];
        };
        try {
            body = await c.req.json();
        } catch {
            return problemResponse(c, 400, "invalid-json", "Bad Request", "Malformed JSON request body.");
        }

        if (!body.run_id || !body.workspace_id || !body.document_id || !body.content) {
            return problemResponse(c, 400, "validation-error", "Bad Request", "run_id, workspace_id, document_id, and content are required.");
        }

        const outcome = await executeInferenceJob(c.env, {
            runId: body.run_id,
            workspaceId: body.workspace_id,
            documentId: body.document_id,
            version: body.version ?? 1,
            content: body.content,
            workspaceDocTitles: body.workspace_doc_titles ?? [],
            correlationId: getCorrelationId(c),
        });

        if (!outcome.ok) {
            const status = outcome.data.reason_code === "QUOTA_EXCEEDED" ? 429 : 503;
            return problemResponse(c, status, outcome.data.reason_code.toLowerCase(), status === 429 ? "Too Many Requests" : "Service Unavailable", outcome.data.message);
        }

        return c.json({
            run_id: outcome.data.run_id,
            model: outcome.data.model,
            prompt_version: outcome.data.prompt_version,
            partitions: outcome.data.partitions,
            findings: outcome.data.findings,
            groups_total: outcome.data.groups_total,
            groups_cached: outcome.data.groups_cached,
            groups_filtered_clean: outcome.data.groups_filtered_clean,
            groups_analyzed: outcome.data.groups_analyzed,
            input_tokens: outcome.data.input_tokens,
            output_tokens: outcome.data.output_tokens,
            duration_ms: outcome.data.duration_ms,
        });
    });

    app.get("/internal/v1/ai/quota/:workspaceId", async (c) => {
        const workspaceId = c.req.param("workspaceId");
        const dailyLimit = Number(c.env.AI_DAILY_TOKEN_LIMIT ?? "500000");
        const usedToday = await getWorkspaceTokensToday(c.env.AI_DB, workspaceId);
        return c.json({
            workspace_id: workspaceId,
            daily_token_limit: dailyLimit,
            tokens_used_today: usedToday,
            remaining_tokens: Math.max(0, dailyLimit - usedToday),
        });
    });

    app.post("/internal/v1/ai/mock-config", async (c) => {
        if ((c.env.AI_MODE ?? "mock") !== "mock") {
            return problemResponse(c, 403, "mock-disabled", "Forbidden", "mock-config is only available when AI_MODE=mock.");
        }

        let body: { mode?: string; reset_circuit_breaker?: boolean };
        try {
            body = await c.req.json();
        } catch {
            return problemResponse(c, 400, "invalid-json", "Bad Request", "Malformed JSON request body.");
        }

        if (body.mode && ["normal", "fail_503", "timeout", "quota_exceeded"].includes(body.mode)) {
            await c.env.AI_DB.prepare("UPDATE mock_config SET mode = ?, updated_at = ? WHERE id = 1")
                .bind(body.mode, new Date().toISOString()).run();
        }
        if (body.reset_circuit_breaker) {
            await recordCircuitSuccess(c.env.AI_DB);
        }

        const currentMode = await getMockMode(c.env.AI_DB);
        const circuit = await getEffectiveCircuitState(c.env.AI_DB, Number(c.env.AI_CIRCUIT_RESET_SECONDS ?? "30"));
        return c.json({ mode: currentMode, circuit_state: circuit.state });
    });

    app.onError((err, c) => {
        logJson("error", getCorrelationId(c), "unhandled error", { error: err.message });
        return problemResponse(c, 500, "internal-error", "Internal Server Error", "An unexpected error occurred.");
    });

    return app;
}

export async function handleAiQueueBatch(
    batch: MessageBatch<EventEnvelope<AnalysisRequestedData>>,
    env: Env,
): Promise<void> {
    for (const msg of batch.messages) {
        const event = msg.body;
        if (!event || !event.event_id || event.event_type !== "analysis.requested") {
            msg.ack();
            continue;
        }

        // Inbox deduplication
        const existing = await env.AI_DB.prepare(
            "SELECT event_id FROM inbox_events WHERE event_id = ?",
        ).bind(event.event_id).first<{ event_id: string }>();

        if (existing) {
            logJson("info", event.correlation_id, "duplicate analysis.requested skipped", { event_id: event.event_id });
            msg.ack();
            continue;
        }

        const data = event.data;
        const outcome = await executeInferenceJob(env, {
            runId: data.run_id,
            workspaceId: event.workspace_id,
            documentId: data.document_id,
            version: data.version,
            content: data.content,
            workspaceDocTitles: data.workspace_doc_titles ?? [],
            correlationId: event.correlation_id,
        });

        const now = new Date().toISOString();
        const outEventId = generateUuidV7();

        if (outcome.ok) {
            const outEnvelope: EventEnvelope<AiFindingsProposedData> = {
                event_id: outEventId,
                event_type: "ai.findings_proposed",
                event_version: 1,
                occurred_at: now,
                correlation_id: event.correlation_id,
                workspace_id: event.workspace_id,
                producer: "ai-inference-service",
                data: outcome.data,
            };

            await env.AI_DB.batch([
                env.AI_DB.prepare("INSERT OR IGNORE INTO inbox_events (event_id, event_type, processed_at) VALUES (?, ?, ?)")
                    .bind(event.event_id, event.event_type, now),
                env.AI_DB.prepare(
                    "INSERT INTO outbox_events (event_id, event_type, workspace_id, correlation_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                ).bind(outEventId, "ai.findings_proposed", event.workspace_id, event.correlation_id, JSON.stringify(outEnvelope), now),
            ]);

            await env.AI_FINDINGS_QUEUE.send(outEnvelope);
            await env.AI_DB.prepare("UPDATE outbox_events SET published_at = ? WHERE event_id = ?").bind(now, outEventId).run();
        } else {
            const outEnvelope: EventEnvelope<AiUnavailableData> = {
                event_id: outEventId,
                event_type: "ai.unavailable",
                event_version: 1,
                occurred_at: now,
                correlation_id: event.correlation_id,
                workspace_id: event.workspace_id,
                producer: "ai-inference-service",
                data: outcome.data,
            };

            await env.AI_DB.batch([
                env.AI_DB.prepare("INSERT OR IGNORE INTO inbox_events (event_id, event_type, processed_at) VALUES (?, ?, ?)")
                    .bind(event.event_id, event.event_type, now),
                env.AI_DB.prepare(
                    "INSERT INTO outbox_events (event_id, event_type, workspace_id, correlation_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                ).bind(outEventId, "ai.unavailable", event.workspace_id, event.correlation_id, JSON.stringify(outEnvelope), now),
            ]);

            await env.ANALYSIS_RESULTS_QUEUE.send(outEnvelope);
            await env.AI_DB.prepare("UPDATE outbox_events SET published_at = ? WHERE event_id = ?").bind(now, outEventId).run();
        }

        msg.ack();
    }
}

const app = createAiInferenceApp();

export default {
    fetch: app.fetch,
    queue: handleAiQueueBatch,
};
