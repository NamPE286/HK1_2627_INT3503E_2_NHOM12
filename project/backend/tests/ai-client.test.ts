import { describe, expect, test } from "bun:test";
import { AiUnavailableError, requestAiLegalReview, type AiClientConfig, type AiReviewPromptInput } from "../src/lib/ai-client";

const validConfig: AiClientConfig = {
    apiUrl: "https://llm.example.test/v1/chat/completions",
    apiKey: "test-secret-key",
    model: "gemini-2.5-flash",
};

const sampleInput: AiReviewPromptInput = {
    document: {
        title: "Dự thảo Nghị định xử phạt",
        kind: "DRAFT",
        docNumber: "01/2026/DT-ND",
        content: "Điều 1. Xử phạt\n1. Phạt tiền từ 6.000.000 đồng đến 4.000.000 đồng.",
    },
    referenceDocument: {
        title: "Nghị định 168/2024/NĐ-CP",
        kind: "CORPUS",
        docNumber: "168/2024/NĐ-CP",
        content: "Điều 6. Xử phạt người điều khiển xe ô tô.",
    },
    instruction: "Kiểm tra mâu thuẫn mức phạt",
};

function chatCompletionResponse(content: unknown, model = "gemini-2.5-flash", status = 200): Response {
    return new Response(
        JSON.stringify({
            model,
            choices: [{ message: { content } }],
        }),
        { status, headers: { "content-type": "application/json" } },
    );
}

describe("ai-client (stateless 1-call OpenAI-compatible LLM client)", () => {
    test("parses valid JSON response, sends auth header & numbered prompt once", async () => {
        const calls: Array<{ url: string; init?: RequestInit }> = [];
        const fetchImpl: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            calls.push({ url: String(input), init });
            return chatCompletionResponse(
                JSON.stringify({
                    summary: "Phát hiện 1 lỗi mâu thuẫn khoảng phạt.",
                    issues: [
                        {
                            severity: "ERROR",
                            category: "CONFLICT",
                            location: "Điều 1, Khoản 1",
                            line: 2,
                            message: "Mức phạt tối thiểu lớn hơn tối đa.",
                            suggestion: "Sửa lại từ 4.000.000 đồng đến 6.000.000 đồng.",
                        },
                        {
                            severity: "INFO",
                            category: "DRAFTING",
                            message: "Có thể bổ sung đối tượng áp dụng.",
                            suggestion: "Nêu rõ đối tượng áp dụng tại Khoản 1.",
                        },
                    ],
                }),
            );
        }) as unknown as typeof fetch;

        const result = await requestAiLegalReview(validConfig, sampleInput, { fetchImpl });

        expect(calls).toHaveLength(1);
        expect(calls[0]!.url).toBe(validConfig.apiUrl!);
        expect(calls[0]!.init?.method).toBe("POST");
        expect(calls[0]!.init?.headers).toEqual({
            "content-type": "application/json",
            authorization: "Bearer test-secret-key",
        });
        expect(calls[0]!.init?.signal).toBeInstanceOf(AbortSignal);

        const body = JSON.parse(String(calls[0]!.init?.body)) as {
            model: string;
            messages: Array<{ role: string; content: string }>;
        };
        expect(body.model).toBe("gemini-2.5-flash");
        expect(body.messages[1]!.content).toContain("1 | Điều 1. Xử phạt");
        expect(body.messages[1]!.content).toContain("Nghị định 168/2024/NĐ-CP");
        expect(body.messages[1]!.content).toContain("Kiểm tra mâu thuẫn mức phạt");

        expect(result).toEqual({
            model: "gemini-2.5-flash",
            summary: "Phát hiện 1 lỗi mâu thuẫn khoảng phạt.",
            issues: [
                {
                    severity: "ERROR",
                    category: "CONFLICT",
                    location: "Điều 1, Khoản 1",
                    line: 2,
                    message: "Mức phạt tối thiểu lớn hơn tối đa.",
                    suggestion: "Sửa lại từ 4.000.000 đồng đến 6.000.000 đồng.",
                },
                {
                    severity: "INFO",
                    category: "DRAFTING",
                    location: null,
                    line: null,
                    message: "Có thể bổ sung đối tượng áp dụng.",
                    suggestion: "Nêu rõ đối tượng áp dụng tại Khoản 1.",
                },
            ],
        });
    });

    test("unwraps markdown code-fenced JSON response cleanly", async () => {
        const fetchImpl: typeof fetch = (async () =>
            chatCompletionResponse('```json\n{"summary":"Không phát hiện lỗi.","issues":[]}\n```')) as unknown as typeof fetch;

        const result = await requestAiLegalReview(validConfig, sampleInput, { fetchImpl });
        expect(result).toEqual({
            model: "gemini-2.5-flash",
            summary: "Không phát hiện lỗi.",
            issues: [],
        });
    });

    test("throws AiUnavailableError when config is missing", async () => {
        for (const badConfig of [
            { apiKey: "k", model: "m" },
            { apiUrl: "https://llm.example.test", model: "m" },
            { apiUrl: "https://llm.example.test", apiKey: "k" },
            { apiUrl: "  ", apiKey: "k", model: "m" },
        ]) {
            await expect(requestAiLegalReview(badConfig, sampleInput)).rejects.toBeInstanceOf(AiUnavailableError);
        }
    });

    test("throws AiUnavailableError on malformed JSON or invalid schema from LLM", async () => {
        const malformedFetch: typeof fetch = (async () =>
            chatCompletionResponse("Đây là văn bản thuần, không phải JSON!")) as unknown as typeof fetch;
        await expect(requestAiLegalReview(validConfig, sampleInput, { fetchImpl: malformedFetch })).rejects.toBeInstanceOf(
            AiUnavailableError,
        );

        const badSchemaFetch: typeof fetch = (async () =>
            chatCompletionResponse(
                JSON.stringify({
                    summary: "Có lỗi",
                    issues: [{ severity: "CRITICAL", category: "CONFLICT", message: "x", suggestion: "y" }],
                }),
            )) as unknown as typeof fetch;
        await expect(requestAiLegalReview(validConfig, sampleInput, { fetchImpl: badSchemaFetch })).rejects.toBeInstanceOf(
            AiUnavailableError,
        );

        const nonJsonEnvelopeFetch: typeof fetch = (async () =>
            new Response("<html>Bad Gateway</html>", { status: 200 })) as unknown as typeof fetch;
        await expect(
            requestAiLegalReview(validConfig, sampleInput, { fetchImpl: nonJsonEnvelopeFetch }),
        ).rejects.toBeInstanceOf(AiUnavailableError);
    });

    test("throws AiUnavailableError on upstream 5xx error", async () => {
        const fetchImpl: typeof fetch = (async () =>
            new Response(JSON.stringify({ error: "overloaded" }), { status: 502 })) as unknown as typeof fetch;

        await expect(requestAiLegalReview(validConfig, sampleInput, { fetchImpl })).rejects.toThrow(
            "AI review provider returned HTTP 502.",
        );
    });

    test("throws AiUnavailableError when request times out via AbortSignal.timeout", async () => {
        const hangingFetch: typeof fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
                init?.signal?.addEventListener("abort", () => {
                    reject(init.signal?.reason ?? new DOMException("Timed out", "TimeoutError"));
                });
            })) as unknown as typeof fetch;

        await expect(
            requestAiLegalReview(validConfig, sampleInput, { timeoutMs: 25, fetchImpl: hangingFetch }),
        ).rejects.toThrow("AI review request timed out.");
    });
});
