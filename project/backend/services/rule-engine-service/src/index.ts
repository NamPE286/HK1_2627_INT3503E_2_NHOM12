import { Hono, type Context } from "hono";
import type {
    AiFindingsProposedData,
    AnalysisVerifiedData,
    ContractFinding,
    DocumentEventData,
    EventEnvelope,
    PartitionRule,
    ProblemDetails,
    WorkspaceEventData,
} from "../../../contracts/types";
import { verifyAiProposals } from "./engine/constraint-verifier";
import { runTier0StaticLint, type CorpusDocInput } from "./engine/static-runner";

export interface Env {
    SERVICE_NAME?: string;
    CORPUS_CACHE: KVNamespace;
    LIBRARY?: Fetcher;
    ANALYSIS_RESULTS_QUEUE: Queue<EventEnvelope<AnalysisVerifiedData>>;
}

let totalRequests = 0;
let totalLatencyMs = 0;
let verificationsTotal = 0;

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
        service: "rule-engine-service",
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

function corpusCacheKey(workspaceId: string): string {
    return `corpus:${workspaceId}`;
}

async function loadWorkspaceCorpus(env: Env, workspaceId: string, correlationId: string): Promise<CorpusDocInput[]> {
    const cached = await env.CORPUS_CACHE.get<CorpusDocInput[]>(corpusCacheKey(workspaceId), "json");
    if (Array.isArray(cached)) {
        return cached;
    }

    if (!env.LIBRARY) {
        return [];
    }

    try {
        const res = await env.LIBRARY.fetch(`http://library-service/internal/v1/workspaces/${workspaceId}/corpus`, {
            headers: { "x-correlation-id": correlationId },
        });
        if (!res.ok) {
            return [];
        }
        const payload = (await res.json()) as { documents?: CorpusDocInput[] };
        const docs = Array.isArray(payload.documents) ? payload.documents : [];
        await env.CORPUS_CACHE.put(corpusCacheKey(workspaceId), JSON.stringify(docs), { expirationTtl: 3600 });
        return docs;
    } catch (err) {
        logJson("warn", correlationId, "failed to warm workspace corpus cache", {
            workspace_id: workspaceId,
            error: err instanceof Error ? err.message : String(err),
        });
        return [];
    }
}

async function refreshCorpusCacheFromLibrary(env: Env, workspaceId: string, correlationId: string): Promise<void> {
    if (!env.LIBRARY) {
        await env.CORPUS_CACHE.delete(corpusCacheKey(workspaceId));
        return;
    }
    try {
        const res = await env.LIBRARY.fetch(`http://library-service/internal/v1/workspaces/${workspaceId}/corpus`, {
            headers: { "x-correlation-id": correlationId },
        });
        if (res.ok) {
            const payload = (await res.json()) as { documents?: CorpusDocInput[] };
            const docs = Array.isArray(payload.documents) ? payload.documents : [];
            await env.CORPUS_CACHE.put(corpusCacheKey(workspaceId), JSON.stringify(docs), { expirationTtl: 3600 });
        }
    } catch {
        await env.CORPUS_CACHE.delete(corpusCacheKey(workspaceId));
    }
}

export function createRuleEngineApp(): Hono<{ Bindings: Env }> {
    const app = new Hono<{ Bindings: Env }>();

    app.use("*", async (c, next) => {
        const start = performance.now();
        const correlationId = getCorrelationId(c);
        c.header("X-Correlation-Id", correlationId);
        await next();
        const durationMs = Number((performance.now() - start).toFixed(2));
        totalRequests += 1;
        totalLatencyMs += durationMs;
        logJson("info", correlationId, "request completed", {
            method: c.req.method,
            path: new URL(c.req.url).pathname,
            status: c.res.status,
            duration_ms: durationMs,
        });
    });

    app.get("/healthz", (c) => c.json({ status: "ok", service: "rule-engine-service", version: "1.0.0" }));

    app.get("/ready", async (c) => {
        try {
            await c.env.CORPUS_CACHE.get("__ready_probe__");
            return c.json({ status: "ready", service: "rule-engine-service", checks: { kv_corpus_cache: "ok" } });
        } catch (err) {
            return problemResponse(c, 503, "not-ready", "Service Unavailable", err instanceof Error ? err.message : "KV unavailable");
        }
    });

    app.get("/metrics", (c) => c.json({
        service: "rule-engine-service",
        total_requests: totalRequests,
        avg_latency_ms: totalRequests > 0 ? Number((totalLatencyMs / totalRequests).toFixed(2)) : 0,
        verifications_total: verificationsTotal,
    }));

    app.post("/internal/v1/lint/static", async (c) => {
        const start = performance.now();
        let body: {
            workspace_id?: string;
            document_id?: string | null;
            document_title?: string | null;
            version?: number;
            content?: string;
            corpus_documents?: CorpusDocInput[];
        };
        try {
            body = await c.req.json();
        } catch {
            return problemResponse(c, 400, "invalid-json", "Bad Request", "Malformed JSON request body.");
        }

        const workspaceId = (body.workspace_id ?? "").trim();
        const content = body.content ?? "";
        if (!workspaceId || !content.trim()) {
            return problemResponse(c, 400, "validation-error", "Bad Request", "workspace_id and non-empty content are required.");
        }

        const correlationId = getCorrelationId(c);
        const corpusDocs = Array.isArray(body.corpus_documents)
            ? body.corpus_documents
            : await loadWorkspaceCorpus(c.env, workspaceId, correlationId);

        const result = runTier0StaticLint(content, corpusDocs, body.document_title ?? "Dự thảo hiện tại");
        const durationMs = Number((performance.now() - start).toFixed(2));

        return c.json({
            diagnostics: result.diagnostics,
            metrics: result.metrics,
            duration_ms: durationMs,
            corpus_doc_count: corpusDocs.length,
        });
    });

    app.post("/internal/v1/verify", async (c) => {
        const start = performance.now();
        let body: {
            run_id?: string;
            workspace_id?: string;
            content?: string;
            model?: string;
            prompt_version?: string;
            partitions?: PartitionRule[];
            findings?: ContractFinding[];
        };
        try {
            body = await c.req.json();
        } catch {
            return problemResponse(c, 400, "invalid-json", "Bad Request", "Malformed JSON request body.");
        }

        if (!body.run_id || !body.workspace_id || !body.content) {
            return problemResponse(c, 400, "validation-error", "Bad Request", "run_id, workspace_id, and content are required.");
        }

        const result = verifyAiProposals({
            content: body.content,
            model: body.model ?? "gemini-3.5-flash-lite",
            promptVersion: body.prompt_version ?? "v1",
            partitions: Array.isArray(body.partitions) ? body.partitions : [],
            findings: Array.isArray(body.findings) ? body.findings : [],
        });
        verificationsTotal += 1;

        return c.json({
            run_id: body.run_id,
            verified_diagnostics: result.verifiedDiagnostics,
            refuted_count: result.refutedCount,
            proved_count: result.provedCount,
            unverifiable_count: result.unverifiableCount,
            duration_ms: Number((performance.now() - start).toFixed(2)),
        });
    });

    app.onError((err, c) => {
        logJson("error", getCorrelationId(c), "unhandled error", { error: err.message });
        return problemResponse(c, 500, "internal-error", "Internal Server Error", "An unexpected error occurred.");
    });

    return app;
}

export async function handleRuleEngineQueueBatch(
    batch: MessageBatch<EventEnvelope<DocumentEventData | WorkspaceEventData | AiFindingsProposedData>>,
    env: Env,
): Promise<void> {
    for (const msg of batch.messages) {
        const event = msg.body;
        if (!event || !event.event_id || !event.event_type) {
            msg.ack();
            continue;
        }

        // Inbox deduplication by event_id
        const inboxKey = `inbox:${event.event_id}`;
        const alreadyProcessed = await env.CORPUS_CACHE.get(inboxKey);
        if (alreadyProcessed) {
            logJson("info", event.correlation_id, "duplicate event skipped", {
                event_id: event.event_id,
                event_type: event.event_type,
            });
            msg.ack();
            continue;
        }

        try {
            if (event.event_type === "document.created" || event.event_type === "document.updated" || event.event_type === "document.deleted") {
                await refreshCorpusCacheFromLibrary(env, event.workspace_id, event.correlation_id);
                logJson("info", event.correlation_id, "workspace corpus cache refreshed", {
                    workspace_id: event.workspace_id,
                    event_type: event.event_type,
                });
            } else if (event.event_type === "workspace.deleted") {
                await env.CORPUS_CACHE.delete(corpusCacheKey(event.workspace_id));
                logJson("info", event.correlation_id, "workspace corpus cache evicted", {
                    workspace_id: event.workspace_id,
                });
            } else if (event.event_type === "ai.findings_proposed") {
                const start = performance.now();
                const data = event.data as AiFindingsProposedData;
                const verified = verifyAiProposals({
                    content: data.content,
                    model: data.model,
                    promptVersion: data.prompt_version,
                    partitions: data.partitions,
                    findings: data.findings,
                });
                verificationsTotal += 1;
                const verifyDurationMs = Number((performance.now() - start).toFixed(2));

                const outEnvelope: EventEnvelope<AnalysisVerifiedData> = {
                    event_id: generateUuidV7(),
                    event_type: "analysis.verified",
                    event_version: 1,
                    occurred_at: new Date().toISOString(),
                    correlation_id: event.correlation_id,
                    workspace_id: event.workspace_id,
                    producer: "rule-engine-service",
                    data: {
                        run_id: data.run_id,
                        verified_diagnostics: verified.verifiedDiagnostics,
                        proved_count: verified.provedCount,
                        refuted_count: verified.refutedCount,
                        unverifiable_count: verified.unverifiableCount,
                        ai_duration_ms: data.duration_ms,
                        verify_duration_ms: verifyDurationMs,
                    },
                };

                await env.ANALYSIS_RESULTS_QUEUE.send(outEnvelope);
                logJson("info", event.correlation_id, "published analysis.verified", {
                    run_id: data.run_id,
                    verified_count: verified.verifiedDiagnostics.length,
                    refuted_count: verified.refutedCount,
                });
            }

            await env.CORPUS_CACHE.put(inboxKey, "1", { expirationTtl: 86400 });
            msg.ack();
        } catch (err) {
            logJson("error", event.correlation_id, "queue message failed", {
                event_id: event.event_id,
                event_type: event.event_type,
                error: err instanceof Error ? err.message : String(err),
            });
            msg.retry();
        }
    }
}

const app = createRuleEngineApp();

export default {
    fetch: app.fetch,
    queue: handleRuleEngineQueueBatch,
};
