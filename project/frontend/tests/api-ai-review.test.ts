import { afterEach, describe, expect, test } from "bun:test";
import {
    formatAiReviewError,
    formatReviewedAt,
    getReferenceDocuments,
} from "../src/lib/ai-review";
import { ApiClient } from "../src/lib/api";
import type {
    AiReviewResponse,
    ApiLogEntry,
    LegalDocument,
    ProblemDetails,
} from "../src/lib/types";

const originalFetch = globalThis.fetch;

afterEach(() => {
    globalThis.fetch = originalFetch;
});

function createClient() {
    const client = new ApiClient();
    client.baseUrl = "http://api.test";
    client.accessToken = "jwt-token";
    client.workspaceId = "ws-1";
    const logs: ApiLogEntry[] = [];
    client.onLog = (entry) => logs.push(entry);
    return { client, logs };
}

describe("ApiClient.aiReview", () => {
    test("sends POST /api/v1/documents/:id/ai-review with auth/workspace headers and logs to OUTPUT", async () => {
        const { client, logs } = createClient();
        let capturedUrl = "";
        let capturedInit: RequestInit | undefined;

        const mockResponse: AiReviewResponse = {
            document_id: "doc-1",
            version: 2,
            reference_document_id: "doc-ref",
            model: "gemini-2.5-flash",
            summary: "Phát hiện 1 lỗi mức phạt và 1 điểm diễn đạt cần làm rõ.",
            issues: [
                {
                    severity: "ERROR",
                    category: "CONFLICT",
                    location: "Điều 1, Khoản 1",
                    line: 2,
                    message: "Mức phạt tối thiểu lớn hơn mức phạt tối đa.",
                    suggestion: "Đổi thành từ 4.000.000 đồng đến 6.000.000 đồng.",
                },
            ],
            reviewed_at: "2026-12-03T08:30:00.000Z",
        };

        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            capturedUrl = String(input);
            capturedInit = init;
            return new Response(JSON.stringify(mockResponse), {
                status: 200,
                headers: {
                    "content-type": "application/json",
                    "x-correlation-id": "corr-200",
                },
            });
        }) as unknown as typeof fetch;

        const res = await client.aiReview("doc-1", {
            instruction: "  Kiểm tra mâu thuẫn mức phạt  ",
            reference_document_id: "doc-ref",
        });

        expect(capturedUrl).toBe("http://api.test/api/v1/documents/doc-1/ai-review");
        expect(capturedInit?.method).toBe("POST");
        const headers = capturedInit?.headers as Record<string, string>;
        expect(headers.authorization).toBe("Bearer jwt-token");
        expect(headers["x-workspace-id"]).toBe("ws-1");
        expect(headers["content-type"]).toBe("application/json");
        expect(JSON.parse(String(capturedInit?.body))).toEqual({
            instruction: "Kiểm tra mâu thuẫn mức phạt",
            reference_document_id: "doc-ref",
        });

        expect(res.ok).toBe(true);
        expect(res.status).toBe(200);
        expect(res.data).toEqual(mockResponse);

        expect(logs).toHaveLength(1);
        expect(logs[0].method).toBe("POST");
        expect(logs[0].path).toBe("/api/v1/documents/doc-1/ai-review");
        expect(logs[0].status).toBe(200);
        expect(logs[0].correlationId).toBe("corr-200");
        expect(logs[0].summary).toBe("OK");
        expect(logs[0].problem).toBeUndefined();
    });

    test("omits blank instruction and empty reference_document_id", async () => {
        const { client } = createClient();
        let capturedBody = "";

        globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
            capturedBody = String(init?.body ?? "");
            return new Response(
                JSON.stringify({
                    document_id: "doc-1",
                    version: 1,
                    reference_document_id: null,
                    model: "gemini-2.5-flash",
                    summary: "Ổn.",
                    issues: [],
                    reviewed_at: "2026-12-03T08:30:00.000Z",
                }),
                { status: 200 },
            );
        }) as unknown as typeof fetch;

        await client.aiReview("doc-1", { instruction: "   ", reference_document_id: "" });
        expect(JSON.parse(capturedBody)).toEqual({});
    });

    test("logs ProblemDetails (including code) for 403, 422, and 503 responses", async () => {
        const cases: Array<{ status: number; problem: ProblemDetails; expectedHint: string }> = [
            {
                status: 403,
                problem: {
                    type: "https://lexide.local/problems/forbidden",
                    title: "Forbidden",
                    status: 403,
                    detail: "VIEWER role is read-only.",
                    correlation_id: "corr-403",
                    code: "FORBIDDEN",
                },
                expectedHint: "VIEWER",
            },
            {
                status: 422,
                problem: {
                    type: "https://lexide.local/problems/content-too-large",
                    title: "Unprocessable Entity",
                    status: 422,
                    detail: "Combined document content exceeds 30,000 chars.",
                    correlation_id: "corr-422-size",
                    code: "CONTENT_TOO_LARGE",
                },
                expectedHint: "30.000",
            },
            {
                status: 422,
                problem: {
                    type: "https://lexide.local/problems/invalid-reference-document",
                    title: "Unprocessable Entity",
                    status: 422,
                    detail: "Reference document must differ from target document.",
                    correlation_id: "corr-422-ref",
                    code: "INVALID_REFERENCE_DOCUMENT",
                },
                expectedHint: "trùng",
            },
            {
                status: 503,
                problem: {
                    type: "https://lexide.local/problems/ai-service-unavailable",
                    title: "Service Unavailable",
                    status: 503,
                    detail: "External AI provider timed out.",
                    correlation_id: "corr-503",
                    code: "AI_SERVICE_UNAVAILABLE",
                },
                expectedHint: "không khả dụng",
            },
        ];

        for (const item of cases) {
            const { client, logs } = createClient();
            globalThis.fetch = (async () =>
                new Response(JSON.stringify(item.problem), {
                    status: item.status,
                    headers: {
                        "content-type": "application/problem+json",
                        "x-correlation-id": item.problem.correlation_id ?? "-",
                    },
                })) as unknown as typeof fetch;

            const res = await client.aiReview("doc-1");
            expect(res.ok).toBe(false);
            expect(res.status).toBe(item.status);
            expect(res.data).toBeNull();
            expect(res.problem).toEqual(item.problem);

            expect(logs).toHaveLength(1);
            expect(logs[0].status).toBe(item.status);
            expect(logs[0].problem?.code).toBe(item.problem.code);
            expect(formatAiReviewError(res.status, res.problem)).toContain(item.expectedHint);
        }
    });
});

describe("ai-review helpers", () => {
    test("getReferenceDocuments filters to same workspace and excludes active document", () => {
        const docs: LegalDocument[] = [
            { id: "doc-1", workspace_id: "ws-1", title: "Dự thảo A", kind: "DRAFT", version: 1, content: "" },
            { id: "doc-2", workspace_id: "ws-1", title: "Nghị định 168", kind: "CORPUS", version: 1, content: "" },
            { id: "doc-3", workspace_id: "ws-2", title: "Văn bản WS khác", kind: "CORPUS", version: 1, content: "" },
        ];

        const candidates = getReferenceDocuments(docs, "doc-1", "ws-1");
        expect(candidates.map((d) => d.id)).toEqual(["doc-2"]);
    });

    test("formatReviewedAt formats valid ISO timestamp and falls back on invalid strings", () => {
        expect(formatReviewedAt("2026-12-03T08:30:00.000Z")).not.toBe("");
        expect(formatReviewedAt("not-a-date")).toBe("not-a-date");
    });
});
