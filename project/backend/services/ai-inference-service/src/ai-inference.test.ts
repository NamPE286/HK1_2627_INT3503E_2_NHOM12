import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AiFindingsProposedData, AiUnavailableData, AnalysisRequestedData, EventEnvelope } from "../../../contracts/types";
import { createAiInferenceApp, handleAiQueueBatch, type Env } from "./index";
import {
    createLiveGeminiProvider,
    getEffectiveCircuitState,
    recordCircuitFailure,
    runAiPipeline,
    type AiProviderAdapter,
} from "./pipeline";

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

function createMemoryKv(): KVNamespace {
    const store = new Map<string, string>();
    return {
        async get(key: string, type?: string) {
            const raw = store.get(key) ?? null;
            if (raw === null) {
                return null;
            }
            return type === "json" ? JSON.parse(raw) : raw;
        },
        async put(key: string, value: string) {
            store.set(key, value);
        },
        async delete(key: string) {
            store.delete(key);
        },
        async list() {
            return { keys: [], list_complete: true, cacheStatus: null };
        },
        async getWithMetadata() {
            return { value: null, metadata: null, cacheStatus: null };
        },
    } as unknown as KVNamespace;
}

describe("ai-inference-service — Phase 2b fixes, cache, quota, circuit breaker", () => {
    const migrationSql = readFileSync(join(import.meta.dir, "../migrations/0001_init.sql"), "utf8");

    test("Phase 2b Fix #1: Tier 1 reads FULL group content without truncating at 320 chars", async () => {
        const padding = "Nội dung quy định chung về trình tự thủ tục hành chính và trách nhiệm phối hợp. ".repeat(10); // > 750 chars
        const defectAtEnd = "Phạt tiền từ 6 triệu đồng đến 4 triệu đồng đối với hành vi vi phạm.";
        const content = `Điều 1. Quy định chung\n1. ${padding}\n2. ${defectAtEnd}`;

        let observedInput = "";
        const liveProvider = createLiveGeminiProvider({
            apiKey: "test-key",
            decisionModel: "gemini-decision-1",
            extractModel: "gemini-3.5-flash-lite",
            timeoutMs: 5000,
            maxRetries: 0,
            fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
                const body = JSON.parse(String(init?.body ?? "{}")) as { input?: string };
                observedInput = body.input ?? "";
                return new Response(JSON.stringify({
                    answers: { g_0: { type: "noul", noul: "NO" } },
                    usage: { total_input_tokens: 200 },
                }), { status: 200 });
            }) as typeof fetch,
        });

        await runAiPipeline({
            content,
            documentId: "doc-full",
            version: 1,
            model: "gemini-3.5-flash-lite",
            promptVersion: "v1.0",
            workspaceDocTitles: [],
            cache: createMemoryKv(),
            provider: liveProvider,
        });

        expect(observedInput.length).toBeGreaterThan(700);
        expect(observedInput).toContain(defectAtEnd);
    });

    test("Phase 2b Fix #2: Tier 1 processes ALL groups in batches (does NOT stop at 16 groups)", async () => {
        // 80 articles -> 20 groups (4 articles per group) -> requires 2 batches (16 + 4)
        const eightyArticles = Array.from({ length: 80 }, (_, i) =>
            `Điều ${i + 1}. Điều khoản số ${i + 1}\n1. Nội dung điều chỉnh thứ ${i + 1}.`,
        ).join("\n\n");

        const batchSizes: number[] = [];
        const spyProvider: AiProviderAdapter = {
            async callTier1Decisions(groups) {
                batchSizes.push(groups.length);
                const answers: Record<string, boolean> = {};
                for (const g of groups) {
                    answers[g.groupHash] = false; // all clean
                }
                return { answers, inputTokens: groups.length * 20 };
            },
            async callTier2Extract() {
                throw new Error("Should not call Tier 2 for clean groups");
            },
        };

        const res = await runAiPipeline({
            content: eightyArticles,
            documentId: "doc-80",
            version: 1,
            model: "gemini-3.5-flash-lite",
            promptVersion: "v1.0",
            workspaceDocTitles: [],
            cache: createMemoryKv(),
            provider: spyProvider,
        });

        expect(res.groupsTotal).toBe(20);
        expect(batchSizes).toEqual([16, 4]);
        expect(res.groupsFilteredClean).toBe(20);
        expect(res.groupsAnalyzed).toBe(0);
    });

    test("Phase 2b Fix #3: caches CLEAN filtered groups so re-run skips Tier 1 and Tier 2", async () => {
        const kv = createMemoryKv();
        let tier1Calls = 0;
        let tier2Calls = 0;

        const spyProvider: AiProviderAdapter = {
            async callTier1Decisions(groups) {
                tier1Calls += 1;
                const answers: Record<string, boolean> = {};
                for (const g of groups) {
                    answers[g.groupHash] = false; // clean
                }
                return { answers, inputTokens: 50 };
            },
            async callTier2Extract() {
                tier2Calls += 1;
                return { partitions: [], findings: [], inputTokens: 0, outputTokens: 0 };
            },
        };

        const draft = `Điều 1. Phạm vi\n1. Quy định chung.\nĐiều 2. Đối tượng\n1. Áp dụng chung.`;

        const run1 = await runAiPipeline({
            content: draft,
            documentId: "doc-cache",
            version: 1,
            model: "gemini-3.5-flash-lite",
            promptVersion: "v1.0",
            workspaceDocTitles: [],
            cache: kv,
            provider: spyProvider,
        });
        expect(run1.groupsFilteredClean).toBe(1);
        expect(run1.groupsCached).toBe(0);
        expect(tier1Calls).toBe(1);

        // Second run with same unchanged group -> 100% cache hit, 0 Tier 1 calls!
        const run2 = await runAiPipeline({
            content: draft,
            documentId: "doc-cache",
            version: 2,
            model: "gemini-3.5-flash-lite",
            promptVersion: "v1.0",
            workspaceDocTitles: [],
            cache: kv,
            provider: spyProvider,
        });
        expect(run2.groupsCached).toBe(1);
        expect(run2.groupsFilteredClean).toBe(1);
        expect(tier1Calls).toBe(1);
        expect(tier2Calls).toBe(0);
    });

    test("circuit breaker opens after N consecutive 503 errors, emits ai.unavailable, and transitions to HALF_OPEN", async () => {
        const db = createTestD1(migrationSql);
        const kv = createMemoryKv();
        const proposed: EventEnvelope<AiFindingsProposedData>[] = [];
        const unavailable: EventEnvelope<AiUnavailableData>[] = [];

        const env: Env = {
            SERVICE_NAME: "ai-inference-service",
            AI_MODE: "mock",
            AI_CIRCUIT_FAILURE_THRESHOLD: "2",
            AI_CIRCUIT_RESET_SECONDS: "30",
            AI_DAILY_TOKEN_LIMIT: "500000",
            AI_DB: db,
            AI_CACHE: kv,
            AI_FINDINGS_QUEUE: {
                async send(msg: EventEnvelope<AiFindingsProposedData>) { proposed.push(msg); },
                async sendBatch() {},
            } as unknown as Queue<EventEnvelope<AiFindingsProposedData>>,
            ANALYSIS_RESULTS_QUEUE: {
                async send(msg: EventEnvelope<AiUnavailableData>) { unavailable.push(msg); },
                async sendBatch() {},
            } as unknown as Queue<EventEnvelope<AiUnavailableData>>,
        };

        const app = createAiInferenceApp();
        // Configure mock 503 failure
        const cfgRes = await app.fetch(
            new Request("http://ai-inference-service/internal/v1/ai/mock-config", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ mode: "fail_503" }),
            }),
            env,
        );
        expect(cfgRes.status).toBe(200);

        const sendEvent = async (eventId: string, runId: string) => {
            const ev: EventEnvelope<AnalysisRequestedData> = {
                event_id: eventId,
                event_type: "analysis.requested",
                event_version: 1,
                occurred_at: new Date().toISOString(),
                correlation_id: `corr-${runId}`,
                workspace_id: "11111111-1111-4111-8111-111111111111",
                producer: "analysis-orchestrator",
                data: {
                    run_id: runId,
                    document_id: "doc-1",
                    version: 1,
                    content: "Điều 1. Xử phạt\n1. Phạt tiền từ 6 triệu đồng đến 4 triệu đồng.",
                    content_hash: "abc",
                },
            };
            await handleAiQueueBatch({
                queue: "analysis-requested",
                messages: [{ id: eventId, timestamp: new Date(), body: ev, attempts: 1, ack: () => {}, retry: () => {} }],
                ackAll: () => {},
                retryAll: () => {},
            } as unknown as MessageBatch<EventEnvelope<AnalysisRequestedData>>, env);
        };

        await sendEvent("01950000-0000-7000-8000-000000000010", "run-1");
        await sendEvent("01950000-0000-7000-8000-000000000011", "run-2");

        expect(proposed.length).toBe(0);
        expect(unavailable.length).toBe(2);
        expect(unavailable[1].data.circuit_state).toBe("OPEN");
        expect(unavailable[1].data.reason_code).toBe("CIRCUIT_OPEN");

        // Verify HALF_OPEN transition after resetSeconds elapses
        const nowPlus31s = Date.now() + 31_000;
        const halfOpen = await getEffectiveCircuitState(db, 30, nowPlus31s);
        expect(halfOpen.state).toBe("HALF_OPEN");

        // Restore normal mode -> next event succeeds and emits ai.findings_proposed
        await app.fetch(
            new Request("http://ai-inference-service/internal/v1/ai/mock-config", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ mode: "normal", reset_circuit_breaker: true }),
            }),
            env,
        );
        await sendEvent("01950000-0000-7000-8000-000000000012", "run-3");
        expect(proposed.length).toBe(1);
        expect(proposed[0].data.findings.length).toBeGreaterThanOrEqual(1);
    });

    test("recordCircuitFailure respects threshold and verbatim gate drops hallucinated quotes", async () => {
        const db = createTestD1(migrationSql);
        expect(await recordCircuitFailure(db, 3)).toBe("CLOSED");
        expect(await recordCircuitFailure(db, 3)).toBe("CLOSED");
        expect(await recordCircuitFailure(db, 3)).toBe("OPEN");

        const hallucinatingProvider: AiProviderAdapter = {
            async callTier1Decisions(groups) {
                return { answers: { [groups[0].groupHash]: true }, inputTokens: 10 };
            },
            async callTier2Extract() {
                return {
                    partitions: [],
                    findings: [
                        {
                            kind: "INTERNAL_CONTRADICTION",
                            severity: "error",
                            title: "Hallucinated finding",
                            message: "Trích dẫn không có thật trong văn bản.",
                            suggestion: "Bỏ qua.",
                            quote: "Đoạn văn bản hoàn toàn không tồn tại trong dự thảo",
                        },
                    ],
                    inputTokens: 10,
                    outputTokens: 10,
                };
            },
        };

        const res = await runAiPipeline({
            content: "Điều 1. Quy định\n1. Phạt tiền từ 1 triệu đồng đến 2 triệu đồng.",
            documentId: "doc-halluc",
            version: 1,
            model: "gemini-3.5-flash-lite",
            promptVersion: "v1.0",
            workspaceDocTitles: [],
            cache: createMemoryKv(),
            provider: hallucinatingProvider,
        });
        expect(res.findings.length).toBe(0);
    });
});
