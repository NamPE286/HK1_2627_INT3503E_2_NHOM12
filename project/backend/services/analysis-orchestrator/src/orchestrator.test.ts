import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
    AiUnavailableData,
    AnalysisRequestedData,
    AnalysisVerifiedData,
    ContractDiagnostic,
    EventEnvelope,
    QualityMetrics,
} from "../../../contracts/types";
import { mergeAndDeduplicateDiagnostics, recomputeQualityMetrics } from "./dedup";
import { createOrchestratorApp, handleOrchestratorQueueBatch, type Env } from "./index";

function createTestD1(migrationSql: string): D1Database {
    const db = new Database(":memory:");
    db.exec(migrationSql);

    const makeStmt = (sql: string, params: unknown[] = []): D1PreparedStatement => ({
        bind(...values: unknown[]) {
            return makeStmt(sql, values);
        },
        async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
            const row = db.query(sql).get(...(params as never[])) as Record<string, unknown> | null;
            if (!row) {
                return null;
            }
            return (col ? row[col] : row) as T;
        },
        async run() {
            db.query(sql).run(...(params as never[]));
            return { success: true, meta: {} } as D1Result;
        },
        async all<T = Record<string, unknown>>() {
            const results = db.query(sql).all(...(params as never[])) as T[];
            return { success: true, results, meta: {} } as D1Result<T>;
        },
        async raw() {
            return [] as never;
        },
    });

    return {
        prepare: (sql: string) => makeStmt(sql),
        async batch<T = unknown>(stmts: D1PreparedStatement[]): Promise<D1Result<T>[]> {
            const out: D1Result<T>[] = [];
            for (const stmt of stmts) {
                out.push((await stmt.run()) as D1Result<T>);
            }
            return out;
        },
        async dump() {
            return new ArrayBuffer(0);
        },
        async exec(query: string) {
            db.exec(query);
            return { count: 1, duration: 0 };
        },
        withSession() {
            throw new Error("not implemented");
        },
    } as unknown as D1Database;
}

describe("analysis-orchestrator — Phase 2b semantic dedup, idempotency, state machine, degraded mode", () => {
    const migrationSql = readFileSync(join(import.meta.dir, "../migrations/0001_init.sql"), "utf8");
    const wsId = "11111111-1111-4111-8111-111111111111";

    test("Phase 2b Fix #5: semantic deduplication merges overlapping Tier 0 + AI LP003 and deducts score only once", () => {
        const tier0Lp003: ContractDiagnostic = {
            id: "LP003-120",
            code: "LP003",
            category: "LOOPHOLE",
            severity: "error",
            title: "Khoảng trống định lượng (10 – 15 km/h)",
            message: "Giữa mức từ 5 km/h đến 10 km/h và từ 15 km/h đến 20 km/h có khoảng trống từ 10 đến dưới 15 km/h.",
            suggestion: "Khép kín khoảng trống.",
            excerpt: "từ 15 km/h đến 20 km/h",
            provision_ref: "Điều 6, Khoản 1",
            range: { start_line: 6, end_line: 6, start_col: 10, end_col: 32, start_offset: 120, end_offset: 142 },
            source: "STATIC",
            verdict: "REFUTED",
            counterexample: null,
            provenance: { source: "STATIC", verified_by: "rule-engine", verdict: "REFUTED" },
        };

        const aiLp003: ContractDiagnostic = {
            id: "CV-GAP-125-1",
            code: "LP003",
            category: "LOOPHOLE",
            severity: "error",
            title: "Khoảng trống phân hoạch ngưỡng tại khoảng (10, 15) km/h",
            message: "Bộ kiểm chứng ràng buộc xác định bỏ sót khoảng (10, 15) km/h.",
            suggestion: "Khép kín ranh giới.",
            excerpt: "từ 15 km/h đến 20 km/h",
            provision_ref: "Điều 6",
            range: { start_line: 6, end_line: 6, start_col: 15, end_col: 35, start_offset: 125, end_offset: 145 },
            source: "AI",
            verdict: "REFUTED",
            counterexample: { summary: "x = 12.5 km/h không thuộc khung nào", witness_value: 12.5, unit: "km/h" },
            provenance: { source: "AI", model: "gemini-3.5-flash-lite", prompt_version: "v1.0", verified_by: "rule-engine", verdict: "REFUTED" },
        };

        const { merged, deduplicatedCount } = mergeAndDeduplicateDiagnostics([tier0Lp003], [aiLp003]);
        expect(deduplicatedCount).toBe(1);
        expect(merged.length).toBe(1);
        // Enriched with AI verifier counterexample
        expect(merged[0].counterexample?.witness_value).toBe(12.5);

        const baseMetrics: QualityMetrics = {
            overall_score: 94,
            loophole_score: 84,
            clarity_score: 100,
            logic_score: 100,
            article_count: 6,
            clause_count: 6,
            point_count: 0,
            counts_by_category: { LOOPHOLE: 1, AMBIGUITY: 0, LOGIC: 0 },
            counts_by_severity: { error: 1, warning: 0, info: 0 },
        };
        const metrics = recomputeQualityMetrics(baseMetrics, merged);
        // 1 error in LOOPHOLE = 100 - 16 = 84 (NOT 100 - 32 = 68!)
        expect(metrics.loophole_score).toBe(84);
        expect(metrics.counts_by_category.LOOPHOLE).toBe(1);
    });

    test("POST /api/v1/lint idempotency, STATIC_DONE -> COMPLETED, and DEGRADED on ai.unavailable", async () => {
        const requestedEvents: EventEnvelope<AnalysisRequestedData>[] = [];
        const db = createTestD1(migrationSql);
        const mockStaticDiag: ContractDiagnostic = {
            id: "LG001-1",
            code: "LG001",
            category: "LOGIC",
            severity: "error",
            title: "Khung tiền phạt đảo ngược",
            message: "Cận dưới > cận trên",
            suggestion: "Đảo lại cận",
            excerpt: "từ 6 triệu đồng đến 4 triệu đồng",
            provision_ref: "Điều 1",
            range: { start_line: 2, end_line: 2, start_col: 1, end_col: 30, start_offset: 20, end_offset: 50 },
            source: "STATIC",
            verdict: "REFUTED",
            counterexample: null,
            provenance: { source: "STATIC", verified_by: "rule-engine", verdict: "REFUTED" },
        };
        const mockMetrics: QualityMetrics = {
            overall_score: 94,
            loophole_score: 100,
            clarity_score: 100,
            logic_score: 84,
            article_count: 1,
            clause_count: 1,
            point_count: 0,
            counts_by_category: { LOOPHOLE: 0, AMBIGUITY: 0, LOGIC: 1 },
            counts_by_severity: { error: 1, warning: 0, info: 0 },
        };

        const env: Env = {
            SERVICE_NAME: "analysis-orchestrator",
            ANALYSIS_DB: db,
            RULE_ENGINE: {
                async fetch() {
                    return new Response(JSON.stringify({
                        diagnostics: [mockStaticDiag],
                        metrics: mockMetrics,
                        duration_ms: 4.5,
                        corpus_doc_count: 0,
                    }), { status: 200, headers: { "content-type": "application/json" } });
                },
            } as unknown as Fetcher,
            ANALYSIS_REQUESTED_QUEUE: {
                async send(msg: EventEnvelope<AnalysisRequestedData>) { requestedEvents.push(msg); },
                async sendBatch() {},
            } as unknown as Queue<EventEnvelope<AnalysisRequestedData>>,
            ANALYSIS_COMPLETED_QUEUE: {
                async send() {},
                async sendBatch() {},
            } as unknown as Queue<never>,
        };

        const app = createOrchestratorApp();

        // 1. Start lint run with Idempotency-Key
        const lintReq = () => new Request("http://orchestrator/api/v1/lint", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "x-workspace-id": wsId,
                "idempotency-key": "idem-lint-0001",
            },
            body: JSON.stringify({ content: "Điều 1. Xử phạt\n1. Phạt tiền từ 6 triệu đồng đến 4 triệu đồng." }),
        });

        const res1 = await app.fetch(lintReq(), env);
        expect(res1.status).toBe(201);
        const run1 = (await res1.json()) as { run_id: string; status: string; diagnostics: ContractDiagnostic[] };
        expect(run1.status).toBe("STATIC_DONE");
        expect(run1.diagnostics.length).toBe(1);
        expect(requestedEvents.length).toBe(1);

        // Replay same Idempotency-Key -> returns same run_id and does NOT enqueue a 2nd event
        const res2 = await app.fetch(lintReq(), env);
        expect(res2.status).toBe(201);
        const run2 = (await res2.json()) as { run_id: string };
        expect(run2.run_id).toBe(run1.run_id);
        expect(requestedEvents.length).toBe(1);

        // Same key with different payload -> 409 Conflict
        const resConflict = await app.fetch(
            new Request("http://orchestrator/api/v1/lint", {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    "x-workspace-id": wsId,
                    "idempotency-key": "idem-lint-0001",
                },
                body: JSON.stringify({ content: "Điều 1. Khác hoàn toàn." }),
            }),
            env,
        );
        expect(resConflict.status).toBe(409);

        // 2. Receive ai.unavailable -> run becomes DEGRADED preserving Tier 0 diagnostics
        const unavailEvent: EventEnvelope<AiUnavailableData> = {
            event_id: "01950000-0000-7000-8000-000000000050",
            event_type: "ai.unavailable",
            event_version: 1,
            occurred_at: new Date().toISOString(),
            correlation_id: "corr-deg",
            workspace_id: wsId,
            producer: "ai-inference-service",
            data: {
                run_id: run1.run_id,
                reason_code: "CIRCUIT_OPEN",
                message: "AI circuit breaker is OPEN",
                circuit_state: "OPEN",
                retry_after_seconds: 30,
            },
        };
        await handleOrchestratorQueueBatch({
            queue: "analysis-results",
            messages: [{ id: "m1", timestamp: new Date(), body: unavailEvent, attempts: 1, ack: () => {}, retry: () => {} }],
            ackAll: () => {},
            retryAll: () => {},
        } as unknown as MessageBatch<EventEnvelope<AnalysisVerifiedData | AiUnavailableData>>, env);

        const degradedRes = await app.fetch(
            new Request(`http://orchestrator/api/v1/lint/runs/${run1.run_id}`, {
                headers: { "x-workspace-id": wsId },
            }),
            env,
        );
        expect(degradedRes.status).toBe(200);
        const degradedRun = (await degradedRes.json()) as {
            status: string;
            ai_status: string;
            ai_degraded_reason: string;
            diagnostics: ContractDiagnostic[];
        };
        expect(degradedRun.status).toBe("DEGRADED");
        expect(degradedRun.ai_status).toBe("UNAVAILABLE");
        expect(degradedRun.ai_degraded_reason).toContain("CIRCUIT_OPEN");
        expect(degradedRun.diagnostics.length).toBe(1);
    });
});
