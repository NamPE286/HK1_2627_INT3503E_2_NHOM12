import { Hono, type Context } from "hono";
import type {
    AiStatus,
    AiUnavailableData,
    AnalysisCompletedData,
    AnalysisRequestedData,
    AnalysisVerifiedData,
    ContractDiagnostic,
    EventEnvelope,
    LintRunStatus,
    ProblemDetails,
    QualityMetrics,
} from "../../../contracts/types";
import { mergeAndDeduplicateDiagnostics, recomputeQualityMetrics } from "./dedup";

export interface Env {
    SERVICE_NAME?: string;
    ANALYSIS_DB: D1Database;
    RULE_ENGINE: Fetcher;
    LIBRARY?: Fetcher;
    ANALYSIS_REQUESTED_QUEUE: Queue<EventEnvelope<AnalysisRequestedData>>;
    ANALYSIS_COMPLETED_QUEUE: Queue<EventEnvelope<AnalysisCompletedData>>;
}

interface LintRunRow {
    run_id: string;
    workspace_id: string;
    document_id: string;
    document_version: number;
    title: string | null;
    status: LintRunStatus;
    ai_status: AiStatus;
    ai_degraded_reason: string | null;
    static_duration_ms: number;
    ai_duration_ms: number | null;
    deduplicated_count: number;
    static_diagnostics_json: string;
    ai_diagnostics_json: string;
    merged_diagnostics_json: string;
    metrics_json: string;
    overall_score: number;
    diagnostic_count: number;
    created_at: string;
    updated_at: string;
}

interface IdempotencyRow {
    payload_hash: string;
    run_id: string;
}

let totalRequests = 0;
let totalLatencyMs = 0;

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

async function sha256Hex(value: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function logJson(level: "info" | "warn" | "error", correlationId: string, msg: string, extra?: Record<string, unknown>): void {
    console.log(JSON.stringify({
        ts: new Date().toISOString(),
        level,
        service: "analysis-orchestrator",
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

function formatRun(row: LintRunRow): Record<string, unknown> {
    return {
        run_id: row.run_id,
        workspace_id: row.workspace_id,
        document_id: row.document_id,
        document_version: row.document_version,
        title: row.title,
        status: row.status,
        ai_status: row.ai_status,
        ai_degraded_reason: row.ai_degraded_reason,
        static_duration_ms: row.static_duration_ms,
        ai_duration_ms: row.ai_duration_ms,
        deduplicated_count: row.deduplicated_count,
        diagnostics: JSON.parse(row.merged_diagnostics_json) as ContractDiagnostic[],
        metrics: JSON.parse(row.metrics_json) as QualityMetrics,
        created_at: row.created_at,
        updated_at: row.updated_at,
    };
}

function formatRunSummary(row: LintRunRow): Record<string, unknown> {
    return {
        run_id: row.run_id,
        workspace_id: row.workspace_id,
        document_id: row.document_id,
        document_version: row.document_version,
        title: row.title,
        status: row.status,
        ai_status: row.ai_status,
        ai_degraded_reason: row.ai_degraded_reason,
        overall_score: row.overall_score,
        diagnostic_count: row.diagnostic_count,
        created_at: row.created_at,
        updated_at: row.updated_at,
    };
}

async function relayAnalysisRequested(
    env: Env,
    envelope: EventEnvelope<AnalysisRequestedData>,
    correlationId: string,
): Promise<void> {
    try {
        await env.ANALYSIS_REQUESTED_QUEUE.send(envelope);
        const now = new Date().toISOString();
        await env.ANALYSIS_DB.batch([
            env.ANALYSIS_DB.prepare("UPDATE outbox_events SET published_at = ? WHERE event_id = ?").bind(now, envelope.event_id),
            env.ANALYSIS_DB.prepare(
                "UPDATE lint_runs SET status = 'AI_RUNNING', ai_status = 'RUNNING', updated_at = ? WHERE run_id = ? AND status = 'STATIC_DONE'",
            ).bind(now, envelope.data.run_id),
        ]);
    } catch (err) {
        logJson("warn", correlationId, "failed to enqueue analysis.requested", {
            run_id: envelope.data.run_id,
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

export function createOrchestratorApp(): Hono<{ Bindings: Env }> {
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

    app.get("/healthz", (c) => c.json({ status: "ok", service: "analysis-orchestrator", version: "1.0.0" }));

    app.get("/ready", async (c) => {
        try {
            await c.env.ANALYSIS_DB.prepare("SELECT 1 AS ok").first();
            return c.json({ status: "ready", service: "analysis-orchestrator", checks: { d1: "ok" } });
        } catch (err) {
            return problemResponse(c, 503, "not-ready", "Service Unavailable", err instanceof Error ? err.message : "DB unavailable");
        }
    });

    app.get("/metrics", (c) => c.json({
        service: "analysis-orchestrator",
        total_requests: totalRequests,
        avg_latency_ms: totalRequests > 0 ? Number((totalLatencyMs / totalRequests).toFixed(2)) : 0,
    }));

    app.post("/api/v1/lint", async (c) => {
        const workspaceId = c.req.header("x-workspace-id")?.trim();
        if (!workspaceId) {
            return problemResponse(c, 400, "missing-workspace", "Bad Request", "X-Workspace-Id header is required.");
        }

        let body: {
            document_id?: string | null;
            version?: number | null;
            title?: string | null;
            content?: string | null;
            enable_ai?: boolean;
        };
        try {
            body = await c.req.json();
        } catch {
            return problemResponse(c, 400, "invalid-json", "Bad Request", "Malformed JSON request body.");
        }

        const enableAi = body.enable_ai !== false;
        const correlationId = getCorrelationId(c);

        // Idempotency check BEFORE invoking downstream services
        const idemKey = c.req.header("idempotency-key")?.trim();
        const payloadHash = await sha256Hex(JSON.stringify({
            workspaceId,
            document_id: body.document_id ?? null,
            version: body.version ?? null,
            title: body.title ?? null,
            content: body.content ?? null,
            enable_ai: enableAi,
        }));

        if (idemKey) {
            const existingIdem = await c.env.ANALYSIS_DB.prepare(
                "SELECT payload_hash, run_id FROM idempotency_keys WHERE idem_key = ? AND workspace_id = ?",
            ).bind(idemKey, workspaceId).first<IdempotencyRow>();

            if (existingIdem) {
                if (existingIdem.payload_hash !== payloadHash) {
                    return problemResponse(c, 409, "idempotency-conflict", "Conflict", "Idempotency-Key reused with different payload.");
                }
                const existingRun = await c.env.ANALYSIS_DB.prepare(
                    "SELECT * FROM lint_runs WHERE run_id = ? AND workspace_id = ?",
                ).bind(existingIdem.run_id, workspaceId).first<LintRunRow>();
                if (existingRun) {
                    c.header("Location", `/api/v1/lint/runs/${existingRun.run_id}`);
                    return c.json(formatRun(existingRun), 201);
                }
            }
        }

        let documentId = body.document_id?.trim() || `inline-${crypto.randomUUID().slice(0, 8)}`;
        let documentVersion = body.version ?? 1;
        let title = body.title?.trim() ?? null;
        let content = (body.content ?? "").replace(/\r\n/g, "\n").trim();

        if (!content && body.document_id) {
            if (!c.env.LIBRARY) {
                return problemResponse(c, 503, "library-unavailable", "Service Unavailable", "library-service binding is unavailable.");
            }
            const verQuery = body.version ? `&version=${encodeURIComponent(String(body.version))}` : "";
            const snapRes = await c.env.LIBRARY.fetch(
                `http://library-service/internal/v1/documents/${encodeURIComponent(body.document_id)}/snapshot?workspace_id=${encodeURIComponent(workspaceId)}${verQuery}`,
                { headers: { "x-correlation-id": correlationId } },
            );
            if (snapRes.status === 404) {
                return problemResponse(c, 404, "document-not-found", "Not Found", `Document ${body.document_id} not found in workspace.`);
            }
            if (!snapRes.ok) {
                return problemResponse(c, 503, "library-error", "Service Unavailable", "Failed to fetch document snapshot from library-service.");
            }
            const doc = (await snapRes.json()) as { id: string; version: number; title: string; content: string };
            documentId = doc.id;
            documentVersion = doc.version;
            title = title ?? doc.title;
            content = doc.content;
        }

        if (!content) {
            return problemResponse(c, 400, "validation-error", "Bad Request", "Either document_id or non-empty content must be provided.");
        }

        // Synchronous Tier 0 static lint call to rule-engine-service
        const staticRes = await c.env.RULE_ENGINE.fetch("http://rule-engine-service/internal/v1/lint/static", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "x-correlation-id": correlationId,
            },
            body: JSON.stringify({
                workspace_id: workspaceId,
                document_id: documentId,
                document_title: title ?? "Dự thảo hiện tại",
                version: documentVersion,
                content,
            }),
        });

        if (!staticRes.ok) {
            return problemResponse(c, 503, "rule-engine-error", "Service Unavailable", "rule-engine-service static lint failed.");
        }

        const staticBody = (await staticRes.json()) as {
            diagnostics: ContractDiagnostic[];
            metrics: QualityMetrics;
            duration_ms: number;
        };

        const runId = crypto.randomUUID();
        const now = new Date().toISOString();
        const contentHash = await sha256Hex(content);
        const initialStatus: LintRunStatus = enableAi ? "STATIC_DONE" : "COMPLETED";
        const initialAiStatus: AiStatus = enableAi ? "PENDING" : "SKIPPED";

        const staticJson = JSON.stringify(staticBody.diagnostics);
        const metricsJson = JSON.stringify(staticBody.metrics);

        const stmts: D1PreparedStatement[] = [
            c.env.ANALYSIS_DB.prepare(
                `INSERT INTO lint_runs (
                    run_id, workspace_id, document_id, document_version, title,
                    status, ai_status, ai_degraded_reason, static_duration_ms, ai_duration_ms,
                    deduplicated_count, static_diagnostics_json, ai_diagnostics_json, merged_diagnostics_json,
                    metrics_json, overall_score, diagnostic_count, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, 0, ?, '[]', ?, ?, ?, ?, ?, ?)`,
            ).bind(
                runId,
                workspaceId,
                documentId,
                documentVersion,
                title,
                initialStatus,
                initialAiStatus,
                staticBody.duration_ms,
                staticJson,
                staticJson,
                metricsJson,
                staticBody.metrics.overall_score,
                staticBody.diagnostics.length,
                now,
                now,
            ),
        ];

        if (idemKey) {
            stmts.push(
                c.env.ANALYSIS_DB.prepare(
                    "INSERT OR IGNORE INTO idempotency_keys (idem_key, workspace_id, payload_hash, run_id, created_at) VALUES (?, ?, ?, ?, ?)",
                ).bind(idemKey, workspaceId, payloadHash, runId, now),
            );
        }

        let outEnvelope: EventEnvelope<AnalysisRequestedData> | null = null;
        if (enableAi) {
            const eventId = generateUuidV7();
            outEnvelope = {
                event_id: eventId,
                event_type: "analysis.requested",
                event_version: 1,
                occurred_at: now,
                correlation_id: correlationId,
                workspace_id: workspaceId,
                producer: "analysis-orchestrator",
                data: {
                    run_id: runId,
                    document_id: documentId,
                    version: documentVersion,
                    title,
                    content,
                    content_hash: contentHash,
                    workspace_doc_titles: [],
                },
            };
            stmts.push(
                c.env.ANALYSIS_DB.prepare(
                    "INSERT INTO outbox_events (event_id, event_type, workspace_id, correlation_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                ).bind(eventId, "analysis.requested", workspaceId, correlationId, JSON.stringify(outEnvelope), now),
            );
        }

        await c.env.ANALYSIS_DB.batch(stmts);

        if (outEnvelope) {
            const relay = relayAnalysisRequested(c.env, outEnvelope, correlationId);
            try {
                c.executionCtx.waitUntil(relay);
            } catch {
                await relay;
            }
        }

        c.header("Location", `/api/v1/lint/runs/${runId}`);
        return c.json({
            run_id: runId,
            workspace_id: workspaceId,
            document_id: documentId,
            document_version: documentVersion,
            title,
            status: initialStatus,
            ai_status: initialAiStatus,
            ai_degraded_reason: null,
            static_duration_ms: staticBody.duration_ms,
            ai_duration_ms: null,
            deduplicated_count: 0,
            diagnostics: staticBody.diagnostics,
            metrics: staticBody.metrics,
            created_at: now,
            updated_at: now,
        }, 201);
    });

    app.get("/api/v1/lint/runs", async (c) => {
        const workspaceId = c.req.header("x-workspace-id")?.trim();
        if (!workspaceId) {
            return problemResponse(c, 400, "missing-workspace", "Bad Request", "X-Workspace-Id header is required.");
        }

        const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? "20") || 20));
        const cursor = c.req.query("cursor") ?? null;
        const documentId = c.req.query("document_id")?.trim();
        const status = c.req.query("status")?.trim();

        const conditions: string[] = ["workspace_id = ?"];
        const params: unknown[] = [workspaceId];

        if (documentId) {
            conditions.push("document_id = ?");
            params.push(documentId);
        }
        if (status) {
            conditions.push("status = ?");
            params.push(status);
        }
        if (cursor) {
            conditions.push("created_at < ?");
            params.push(cursor);
        }

        params.push(limit + 1);
        const rows = await c.env.ANALYSIS_DB.prepare(
            `SELECT * FROM lint_runs WHERE ${conditions.join(" AND ")} ORDER BY created_at DESC LIMIT ?`,
        ).bind(...params).all<LintRunRow>();

        const list = rows.results ?? [];
        const hasMore = list.length > limit;
        const items = (hasMore ? list.slice(0, limit) : list).map(formatRunSummary);
        const nextCursor = hasMore ? list[limit - 1].created_at : null;

        return c.json({
            items,
            pagination: { limit, has_more: hasMore, next_cursor: nextCursor },
        });
    });

    app.get("/api/v1/lint/runs/:runId", async (c) => {
        const workspaceId = c.req.header("x-workspace-id")?.trim();
        if (!workspaceId) {
            return problemResponse(c, 400, "missing-workspace", "Bad Request", "X-Workspace-Id header is required.");
        }

        const runId = c.req.param("runId");
        const row = await c.env.ANALYSIS_DB.prepare(
            "SELECT * FROM lint_runs WHERE run_id = ? AND workspace_id = ?",
        ).bind(runId, workspaceId).first<LintRunRow>();

        if (!row) {
            return problemResponse(c, 404, "not-found", "Not Found", "Lint run not found.");
        }

        return c.json(formatRun(row));
    });

    app.get("/api/v1/lint/runs/:runId/events", async (c) => {
        const workspaceId = c.req.header("x-workspace-id")?.trim();
        if (!workspaceId) {
            return problemResponse(c, 400, "missing-workspace", "Bad Request", "X-Workspace-Id header is required.");
        }

        const runId = c.req.param("runId");
        const initial = await c.env.ANALYSIS_DB.prepare(
            "SELECT * FROM lint_runs WHERE run_id = ? AND workspace_id = ?",
        ).bind(runId, workspaceId).first<LintRunRow>();

        if (!initial) {
            return problemResponse(c, 404, "not-found", "Not Found", "Lint run not found.");
        }

        const correlationId = getCorrelationId(c);
        const db = c.env.ANALYSIS_DB;
        const encoder = new TextEncoder();

        const stream = new ReadableStream<Uint8Array>({
            async start(controller) {
                const emit = (eventName: string, data: unknown) => {
                    controller.enqueue(encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`));
                };

                let lastStatus: LintRunStatus | null = null;
                const deadline = Date.now() + 25_000;

                const pushForRow = (row: LintRunRow): boolean => {
                    if (row.status === lastStatus) {
                        return false;
                    }
                    lastStatus = row.status;
                    const payload = formatRun(row);

                    if (row.status === "STATIC_DONE") {
                        emit("static_done", payload);
                        return false;
                    }
                    if (row.status === "AI_RUNNING") {
                        emit("ai_running", payload);
                        return false;
                    }
                    if (row.status === "COMPLETED") {
                        emit("ai_verified", {
                            run_id: row.run_id,
                            ai_diagnostics: JSON.parse(row.ai_diagnostics_json),
                            deduplicated_count: row.deduplicated_count,
                        });
                        emit("completed", payload);
                        return true;
                    }
                    if (row.status === "DEGRADED") {
                        emit("degraded", payload);
                        return true;
                    }
                    emit("failed", payload);
                    return true;
                };

                if (pushForRow(initial)) {
                    controller.close();
                    return;
                }

                while (Date.now() < deadline) {
                    await new Promise((resolve) => setTimeout(resolve, 250));
                    const latest = await db.prepare(
                        "SELECT * FROM lint_runs WHERE run_id = ? AND workspace_id = ?",
                    ).bind(runId, workspaceId).first<LintRunRow>();

                    if (!latest) {
                        break;
                    }
                    if (pushForRow(latest)) {
                        break;
                    }
                }

                controller.close();
            },
        });

        return new Response(stream, {
            status: 200,
            headers: {
                "content-type": "text/event-stream; charset=utf-8",
                "cache-control": "no-cache",
                "x-correlation-id": correlationId,
            },
        });
    });

    app.onError((err, c) => {
        logJson("error", getCorrelationId(c), "unhandled error", { error: err.message });
        return problemResponse(c, 500, "internal-error", "Internal Server Error", "An unexpected error occurred.");
    });

    return app;
}

export async function handleOrchestratorQueueBatch(
    batch: MessageBatch<EventEnvelope<AnalysisVerifiedData | AiUnavailableData>>,
    env: Env,
): Promise<void> {
    for (const msg of batch.messages) {
        const event = msg.body;
        if (!event || !event.event_id || !event.event_type) {
            msg.ack();
            continue;
        }

        // Inbox deduplication
        const existingInbox = await env.ANALYSIS_DB.prepare(
            "SELECT event_id FROM inbox_events WHERE event_id = ?",
        ).bind(event.event_id).first<{ event_id: string }>();

        if (existingInbox) {
            logJson("info", event.correlation_id, "duplicate result event skipped", {
                event_id: event.event_id,
                event_type: event.event_type,
            });
            msg.ack();
            continue;
        }

        const now = new Date().toISOString();

        if (event.event_type === "analysis.verified") {
            const data = event.data as AnalysisVerifiedData;
            const run = await env.ANALYSIS_DB.prepare(
                "SELECT * FROM lint_runs WHERE run_id = ?",
            ).bind(data.run_id).first<LintRunRow>();

            if (!run) {
                msg.ack();
                continue;
            }

            const staticDiags = JSON.parse(run.static_diagnostics_json) as ContractDiagnostic[];
            const baseMetrics = JSON.parse(run.metrics_json) as QualityMetrics;
            const { merged, deduplicatedCount } = mergeAndDeduplicateDiagnostics(staticDiags, data.verified_diagnostics);
            const updatedMetrics = recomputeQualityMetrics(baseMetrics, merged);

            const completedEventId = generateUuidV7();
            const completedEnvelope: EventEnvelope<AnalysisCompletedData> = {
                event_id: completedEventId,
                event_type: "analysis.completed",
                event_version: 1,
                occurred_at: now,
                correlation_id: event.correlation_id,
                workspace_id: run.workspace_id,
                producer: "analysis-orchestrator",
                data: {
                    run_id: run.run_id,
                    document_id: run.document_id,
                    version: run.document_version,
                    status: "COMPLETED",
                    ai_status: "COMPLETED",
                    overall_score: updatedMetrics.overall_score,
                    diagnostic_count: merged.length,
                },
            };

            await env.ANALYSIS_DB.batch([
                env.ANALYSIS_DB.prepare("INSERT OR IGNORE INTO inbox_events (event_id, event_type, processed_at) VALUES (?, ?, ?)")
                    .bind(event.event_id, event.event_type, now),
                env.ANALYSIS_DB.prepare(
                    `UPDATE lint_runs
                     SET status = 'COMPLETED', ai_status = 'COMPLETED', ai_degraded_reason = NULL,
                         ai_duration_ms = ?, deduplicated_count = ?,
                         ai_diagnostics_json = ?, merged_diagnostics_json = ?,
                         metrics_json = ?, overall_score = ?, diagnostic_count = ?, updated_at = ?
                     WHERE run_id = ?`,
                ).bind(
                    data.ai_duration_ms + data.verify_duration_ms,
                    deduplicatedCount,
                    JSON.stringify(data.verified_diagnostics),
                    JSON.stringify(merged),
                    JSON.stringify(updatedMetrics),
                    updatedMetrics.overall_score,
                    merged.length,
                    now,
                    run.run_id,
                ),
                env.ANALYSIS_DB.prepare(
                    "INSERT INTO outbox_events (event_id, event_type, workspace_id, correlation_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                ).bind(completedEventId, "analysis.completed", run.workspace_id, event.correlation_id, JSON.stringify(completedEnvelope), now),
            ]);

            try {
                await env.ANALYSIS_COMPLETED_QUEUE.send(completedEnvelope);
                await env.ANALYSIS_DB.prepare("UPDATE outbox_events SET published_at = ? WHERE event_id = ?").bind(now, completedEventId).run();
            } catch {
                // Outbox record retained
            }
        } else if (event.event_type === "ai.unavailable") {
            const data = event.data as AiUnavailableData;
            const run = await env.ANALYSIS_DB.prepare(
                "SELECT * FROM lint_runs WHERE run_id = ?",
            ).bind(data.run_id).first<LintRunRow>();

            if (!run) {
                msg.ack();
                continue;
            }

            const completedEventId = generateUuidV7();
            const completedEnvelope: EventEnvelope<AnalysisCompletedData> = {
                event_id: completedEventId,
                event_type: "analysis.completed",
                event_version: 1,
                occurred_at: now,
                correlation_id: event.correlation_id,
                workspace_id: run.workspace_id,
                producer: "analysis-orchestrator",
                data: {
                    run_id: run.run_id,
                    document_id: run.document_id,
                    version: run.document_version,
                    status: "DEGRADED",
                    ai_status: "UNAVAILABLE",
                    overall_score: run.overall_score,
                    diagnostic_count: run.diagnostic_count,
                },
            };

            // Preserve 100% of Tier 0 static diagnostics & score untouched!
            await env.ANALYSIS_DB.batch([
                env.ANALYSIS_DB.prepare("INSERT OR IGNORE INTO inbox_events (event_id, event_type, processed_at) VALUES (?, ?, ?)")
                    .bind(event.event_id, event.event_type, now),
                env.ANALYSIS_DB.prepare(
                    `UPDATE lint_runs
                     SET status = 'DEGRADED', ai_status = 'UNAVAILABLE', ai_degraded_reason = ?, updated_at = ?
                     WHERE run_id = ?`,
                ).bind(`${data.reason_code}: ${data.message}`, now, run.run_id),
                env.ANALYSIS_DB.prepare(
                    "INSERT INTO outbox_events (event_id, event_type, workspace_id, correlation_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                ).bind(completedEventId, "analysis.completed", run.workspace_id, event.correlation_id, JSON.stringify(completedEnvelope), now),
            ]);

            try {
                await env.ANALYSIS_COMPLETED_QUEUE.send(completedEnvelope);
                await env.ANALYSIS_DB.prepare("UPDATE outbox_events SET published_at = ? WHERE event_id = ?").bind(now, completedEventId).run();
            } catch {
                // Outbox record retained
            }
        }

        msg.ack();
    }
}

const app = createOrchestratorApp();

export default {
    fetch: app.fetch,
    queue: handleOrchestratorQueueBatch,
};
