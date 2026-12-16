import { z } from "zod";
import type { AiReviewIssue } from "../../contracts/types";

export const AI_REVIEW_TIMEOUT_MS = 15_000;
export const MAX_AI_REVIEW_CONTENT_CHARS = 30_000;

export class AiUnavailableError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "AiUnavailableError";
    }
}

export interface AiClientConfig {
    apiUrl?: string;
    apiKey?: string;
    model?: string;
}

export interface AiReviewDocumentInput {
    title: string;
    kind: string;
    docNumber?: string | null;
    content: string;
}

export interface AiReviewPromptInput {
    document: AiReviewDocumentInput;
    referenceDocument?: AiReviewDocumentInput | null;
    instruction?: string;
}

export interface AiReviewParsedResult {
    model: string;
    summary: string;
    issues: AiReviewIssue[];
}

export interface AiClientOptions {
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
}

const aiReviewIssueSchema = z.object({
    severity: z.enum(["ERROR", "WARNING", "INFO"]),
    category: z.enum(["STRUCTURE", "AMBIGUITY", "CONFLICT", "DRAFTING"]),
    location: z
        .string()
        .trim()
        .transform((v) => (v.length === 0 ? null : v.slice(0, 200)))
        .nullable()
        .optional()
        .transform((v) => v ?? null),
    line: z
        .number()
        .int()
        .min(1)
        .nullable()
        .optional()
        .transform((v) => v ?? null),
    message: z.string().trim().min(1),
    suggestion: z.string().trim().min(1),
});

const aiReviewOutputSchema = z.object({
    summary: z.string().trim().min(1),
    issues: z.array(aiReviewIssueSchema),
});

const SYSTEM_PROMPT = [
    "Bạn là chuyên gia thẩm định kỹ thuật soạn thảo văn bản quy phạm pháp luật Việt Nam.",
    "Hãy rà soát văn bản đích (có đánh số dòng 1-based) để phát hiện lỗi kết cấu (STRUCTURE), diễn đạt mơ hồ (AMBIGUITY), mâu thuẫn quy định/mức phạt/dẫn chiếu (CONFLICT), hoặc kỹ thuật soạn thảo (DRAFTING).",
    "Chỉ trả về DUY NHẤT một JSON object hợp lệ (không kèm giải thích ngoài JSON) theo cấu trúc:",
    '{"summary":"<tóm tắt ngắn gọn bằng tiếng Việt>","issues":[{"severity":"ERROR"|"WARNING"|"INFO","category":"STRUCTURE"|"AMBIGUITY"|"CONFLICT"|"DRAFTING","location":"<ví dụ: Điều 1, Khoản 2 hoặc null>","line":<số dòng nguyên dương >= 1 hoặc null>,"message":"<mô tả lỗi>","suggestion":"<gợi ý chỉnh sửa cụ thể>"}]}',
    "Nếu không phát hiện lỗi nào, trả về issues là mảng rỗng [].",
].join("\n");

function formatNumberedContent(content: string): string {
    return content
        .split(/\r?\n/)
        .map((line, index) => `${index + 1} | ${line}`)
        .join("\n");
}

function buildUserPrompt(input: AiReviewPromptInput): string {
    const sections: string[] = [
        `## Văn bản cần rà soát`,
        `- Tiêu đề: ${input.document.title}`,
        `- Loại: ${input.document.kind}`,
        ...(input.document.docNumber ? [`- Số hiệu: ${input.document.docNumber}`] : []),
        "```text",
        formatNumberedContent(input.document.content),
        "```",
    ];

    if (input.referenceDocument) {
        sections.push(
            "",
            `## Văn bản đối chiếu (cùng workspace)`,
            `- Tiêu đề: ${input.referenceDocument.title}`,
            `- Loại: ${input.referenceDocument.kind}`,
            ...(input.referenceDocument.docNumber ? [`- Số hiệu: ${input.referenceDocument.docNumber}`] : []),
            "```text",
            formatNumberedContent(input.referenceDocument.content),
            "```",
        );
    }

    if (input.instruction) {
        sections.push("", `## Yêu cầu rà soát bổ sung`, input.instruction);
    }

    return sections.join("\n");
}

function extractJsonText(raw: string): string {
    const trimmed = raw.trim();
    const fenced = trimmed.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?\s*```$/i);
    return fenced ? fenced[1]!.trim() : trimmed;
}

function extractMessageContent(envelope: unknown): { content: string; model?: string } {
    if (!envelope || typeof envelope !== "object") {
        throw new AiUnavailableError("AI review provider returned an invalid response.");
    }
    const record = envelope as {
        model?: unknown;
        choices?: Array<{ message?: { content?: unknown } }>;
    };
    const rawContent = record.choices?.[0]?.message?.content;

    let content = "";
    if (typeof rawContent === "string") {
        content = rawContent;
    } else if (Array.isArray(rawContent)) {
        content = rawContent
            .map((part) => (part && typeof part === "object" && "text" in part && typeof part.text === "string" ? part.text : ""))
            .join("\n");
    }

    if (!content.trim()) {
        throw new AiUnavailableError("AI review provider returned an empty response.");
    }

    const model = typeof record.model === "string" && record.model.trim() ? record.model.trim() : undefined;
    return { content, model };
}

export async function requestAiLegalReview(
    config: AiClientConfig,
    input: AiReviewPromptInput,
    options?: AiClientOptions,
): Promise<AiReviewParsedResult> {
    const apiUrl = config.apiUrl?.trim();
    const apiKey = config.apiKey?.trim();
    const model = config.model?.trim();

    if (!apiUrl || !apiKey || !model) {
        throw new AiUnavailableError("AI review service is not configured.");
    }

    const timeoutMs = options?.timeoutMs ?? AI_REVIEW_TIMEOUT_MS;
    const fetchImpl = options?.fetchImpl ?? globalThis.fetch;

    let response: Response;
    try {
        response = await fetchImpl(apiUrl, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
                model,
                temperature: 0.2,
                response_format: { type: "json_object" },
                messages: [
                    { role: "system", content: SYSTEM_PROMPT },
                    { role: "user", content: buildUserPrompt(input) },
                ],
            }),
            signal: AbortSignal.timeout(timeoutMs),
        });
    } catch (error) {
        if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
            throw new AiUnavailableError("AI review request timed out.");
        }
        throw new AiUnavailableError("AI review provider could not be reached.");
    }

    if (!response.ok) {
        // Log the provider's reason (never the key) so 400/503 causes such as region blocks are diagnosable.
        const reason = (await response.text().catch(() => "")).slice(0, 300);
        console.log(JSON.stringify({ level: "warn", service: "lexide-backend", msg: "ai provider error", status: response.status, reason }));
        throw new AiUnavailableError(`AI review provider returned HTTP ${response.status}.`);
    }

    let envelope: unknown;
    try {
        envelope = await response.json();
    } catch {
        throw new AiUnavailableError("AI review provider returned a non-JSON response.");
    }

    const { content, model: responseModel } = extractMessageContent(envelope);

    let parsedJson: unknown;
    try {
        parsedJson = JSON.parse(extractJsonText(content));
    } catch {
        throw new AiUnavailableError("AI review provider returned malformed JSON.");
    }

    const validated = aiReviewOutputSchema.safeParse(parsedJson);
    if (!validated.success) {
        throw new AiUnavailableError("AI review provider returned an invalid review payload.");
    }

    return {
        model: responseModel ?? model,
        summary: validated.data.summary,
        issues: validated.data.issues,
    };
}
