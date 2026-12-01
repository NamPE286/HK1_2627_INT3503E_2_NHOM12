import { describe, expect, test } from "bun:test";
import type { AiFindingsProposedData, AnalysisVerifiedData, EventEnvelope } from "../../../contracts/types";
import { verifyAiProposals } from "./engine/constraint-verifier";
import { runTier0StaticLint } from "./engine/static-runner";
import { createRuleEngineApp, handleRuleEngineQueueBatch, type Env } from "./index";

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

describe("rule-engine-service — Tier 0 & Phase 2b fixes", () => {
    test("detects intra-article gap, inverted fine, broken reference, and unbounded exception", () => {
        const draft = `NGHỊ ĐỊNH QUY ĐỊNH XỬ PHẠT GIAO THÔNG

Điều 1. Xử phạt vi phạm tốc độ
1. Phạt tiền từ 800.000 đồng đến 1.000.000 đồng đối với người chạy quá tốc độ quy định từ 5 km/h đến 10 km/h.
2. Phạt tiền từ 4.000.000 đồng đến 6.000.000 đồng đối với người chạy quá tốc độ quy định từ 15 km/h đến 20 km/h.

Điều 2. Khung phạt đảo ngược và dẫn chiếu sai
1. Phạt tiền từ 6 triệu đồng đến 4 triệu đồng đối với hành vi vi phạm quy định tại Điều 99 của Nghị định này, trừ trường hợp đặc biệt.`;

        const res = runTier0StaticLint(draft);
        const codes = res.diagnostics.map((d) => d.code);

        expect(codes).toContain("LP003");
        expect(codes).toContain("LG001");
        expect(codes).toContain("LG003");
        expect(codes).toContain("LP001");
        expect(JSON.stringify(res.diagnostics)).not.toMatch(/\blean\b/i);
    });

    test("Phase 2b: detects cross-article threshold gap (Điều 5: 5-10 km/h vs Điều 6: 15-20 km/h -> LP003)", () => {
        const draft = `NGHỊ ĐỊNH XỬ PHẠT VƯỢT TỐC ĐỘ

Điều 5. Xử phạt hành vi vượt tốc độ mức nhẹ
1. Phạt tiền từ 800.000 đồng đến 1.000.000 đồng đối với người điều khiển phương tiện chạy quá tốc độ quy định từ 5 km/h đến 10 km/h.

Điều 6. Xử phạt hành vi vượt tốc độ mức nặng
1. Phạt tiền từ 4.000.000 đồng đến 6.000.000 đồng đối với người điều khiển phương tiện chạy quá tốc độ quy định từ 15 km/h đến 20 km/h.`;

        const res = runTier0StaticLint(draft);
        const lp003 = res.diagnostics.filter((d) => d.code === "LP003");
        expect(lp003.length).toBeGreaterThanOrEqual(1);
        expect(lp003[0].message).toContain("10");
        expect(lp003[0].message).toContain("15");
    });

    test("Phase 2b: does NOT false-positive across different vehicle contexts (ô tô vs xe máy)", () => {
        const draft = `NGHỊ ĐỊNH XỬ PHẠT GIAO THÔNG ĐƯỜNG BỘ

Điều 5. Xử phạt người điều khiển xe ô tô
1. Phạt tiền từ 800.000 đồng đến 1.000.000 đồng đối với người điều khiển xe ô tô chạy quá tốc độ quy định từ 5 km/h đến 10 km/h.

Điều 6. Xử phạt người điều khiển xe máy
1. Phạt tiền từ 600.000 đồng đến 800.000 đồng đối với người điều khiển xe máy chạy quá tốc độ quy định từ 15 km/h đến 20 km/h.`;

        const res = runTier0StaticLint(draft);
        const lp003 = res.diagnostics.filter((d) => d.code === "LP003");
        expect(lp003.length).toBe(0);
    });

    test("Phase 2b: does NOT false-positive on TT 01/2009 dyke stake measurements with different contexts", () => {
        const draft = `THÔNG TƯ 01/2009 HƯỚNG DẪN CẮM MỐC ĐÊ

Điều 4. Quy cách cọc tiêu mốc chỉ giới
1. Cọc tiêu làm bằng bê tông dài từ 4 mét đến 5 mét, chôn sâu xuống đất.
2. Khoảng cách giữa các cọc tiêu cách nhau từ 10 mét đến 20 mét dọc tuyến đê.`;

        const res = runTier0StaticLint(draft);
        const intervalIssues = res.diagnostics.filter((d) => d.code === "LP003" || d.code === "LG002");
        expect(intervalIssues.length).toBe(0);
    });

    test("constraint-verifier produces REFUTED verdict + counterexample with zero Lean wording", () => {
        const content = `Điều 5. Vượt tốc độ\n1. Chạy quá tốc độ từ 5 km/h đến 10 km/h.\nĐiều 6. Vượt tốc độ nặng\n1. Chạy quá tốc độ từ 15 km/h đến 20 km/h.`;
        const idx1 = content.indexOf("từ 5 km/h đến 10 km/h");
        const idx2 = content.indexOf("từ 15 km/h đến 20 km/h");

        const result = verifyAiProposals({
            content,
            model: "gemini-3.5-flash-lite",
            promptVersion: "v1.0",
            partitions: [
                {
                    domain_key: "vuot_toc_do",
                    tier_label: "Điều 5 khoản 1",
                    unit: "km/h",
                    min: 5,
                    max: 10,
                    min_inclusive: true,
                    max_inclusive: true,
                    quote: "từ 5 km/h đến 10 km/h",
                    start_offset: idx1,
                    end_offset: idx1 + 21,
                    line: 2,
                    provision_ref: "Điều 5",
                },
                {
                    domain_key: "vuot_toc_do",
                    tier_label: "Điều 6 khoản 1",
                    unit: "km/h",
                    min: 15,
                    max: 20,
                    min_inclusive: true,
                    max_inclusive: true,
                    quote: "từ 15 km/h đến 20 km/h",
                    start_offset: idx2,
                    end_offset: idx2 + 22,
                    line: 4,
                    provision_ref: "Điều 6",
                },
            ],
            findings: [],
        });

        expect(result.refutedCount).toBe(1);
        expect(result.verifiedDiagnostics.length).toBe(1);
        expect(result.verifiedDiagnostics[0].verdict).toBe("REFUTED");
        expect(result.verifiedDiagnostics[0].provenance.verified_by).toBe("rule-engine");
        expect(result.verifiedDiagnostics[0].counterexample?.witness_value).toBe(12.5);
        expect(JSON.stringify(result)).not.toMatch(/\blean\b/i);
    });

    test("HTTP /internal/v1/lint/static handles 50 articles in < 300 ms and queue deduplicates event_id", async () => {
        const sent: EventEnvelope<AnalysisVerifiedData>[] = [];
        const env: Env = {
            SERVICE_NAME: "rule-engine-service",
            CORPUS_CACHE: createMemoryKv(),
            ANALYSIS_RESULTS_QUEUE: {
                async send(msg: EventEnvelope<AnalysisVerifiedData>) {
                    sent.push(msg);
                },
                async sendBatch() {},
            } as unknown as Queue<EventEnvelope<AnalysisVerifiedData>>,
        };
        const app = createRuleEngineApp();

        const fiftyArticles = Array.from({ length: 50 }, (_, i) =>
            `Điều ${i + 1}. Quy định thứ ${i + 1}\n1. Phạt tiền từ 1.000.000 đồng đến 2.000.000 đồng đối với hành vi vi phạm thứ ${i + 1}.`,
        ).join("\n\n");

        const res = await app.fetch(
            new Request("http://rule-engine-service/internal/v1/lint/static", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                    workspace_id: "11111111-1111-4111-8111-111111111111",
                    content: fiftyArticles,
                }),
            }),
            env,
        );
        expect(res.status).toBe(200);
        const body = (await res.json()) as { duration_ms: number; metrics: { article_count: number } };
        expect(body.metrics.article_count).toBe(50);
        expect(body.duration_ms).toBeLessThan(300);

        // Queue inbox deduplication test
        const event: EventEnvelope<AiFindingsProposedData> = {
            event_id: "01950000-0000-7000-8000-000000000001",
            event_type: "ai.findings_proposed",
            event_version: 1,
            occurred_at: new Date().toISOString(),
            correlation_id: "corr-q-1",
            workspace_id: "11111111-1111-4111-8111-111111111111",
            producer: "ai-inference-service",
            data: {
                run_id: "22222222-2222-4222-8222-222222222222",
                document_id: "doc-1",
                version: 1,
                content: "Điều 1. Quy định\n1. Phạt tiền từ 1.000.000 đồng đến 2.000.000 đồng.",
                model: "gemini-3.5-flash-lite",
                prompt_version: "v1.0",
                partitions: [],
                findings: [],
                groups_total: 1,
                groups_cached: 0,
                groups_filtered_clean: 1,
                groups_analyzed: 0,
                input_tokens: 100,
                output_tokens: 0,
                duration_ms: 12,
            },
        };

        let acked = 0;
        const makeBatch = () => ({
            queue: "ai-findings-proposed",
            messages: [{ id: "m1", timestamp: new Date(), body: event, attempts: 1, ack: () => { acked += 1; }, retry: () => {} }],
            ackAll: () => {},
            retryAll: () => {},
        }) as unknown as MessageBatch<EventEnvelope<AiFindingsProposedData>>;

        await handleRuleEngineQueueBatch(makeBatch(), env);
        await handleRuleEngineQueueBatch(makeBatch(), env); // duplicate event_id

        expect(acked).toBe(2);
        expect(sent.length).toBe(1);
        expect(sent[0].event_type).toBe("analysis.verified");
    });
});
