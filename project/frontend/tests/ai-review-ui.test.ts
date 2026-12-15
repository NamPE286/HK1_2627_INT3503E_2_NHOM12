import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { EditorState } from "@codemirror/state";
import { createServer, type ViteDevServer } from "vite";
import type { AiReviewResponse, ProblemDetails } from "../src/lib/types";

const originalFetch = globalThis.fetch;

let vite: ViteDevServer;
let renderComponent: (
    component: unknown,
    options?: { props?: Record<string, unknown> },
) => { body: string };
let IdeStoreCtor: new () => import("../src/lib/stores/ide.svelte").IdeStore;
let AiReviewBarComp: unknown;
let BottomPanelComp: unknown;

beforeAll(async () => {
    vite = await createServer({
        logLevel: "error",
        server: { middlewareMode: true },
        appType: "custom",
    });
    const svelteServer = await vite.ssrLoadModule("svelte/server");
    const storeMod = await vite.ssrLoadModule("/src/lib/stores/ide.svelte.ts");
    const barMod = await vite.ssrLoadModule("/src/lib/components/AiReviewBar.svelte");
    const panelMod = await vite.ssrLoadModule("/src/lib/components/BottomPanel.svelte");

    renderComponent = svelteServer.render;
    IdeStoreCtor = storeMod.IdeStore;
    AiReviewBarComp = barMod.default;
    BottomPanelComp = panelMod.default;
}, 60_000); // Vite SSR cold start can exceed the 5 s default on CI runners

afterEach(() => {
    globalThis.fetch = originalFetch;
});

afterAll(async () => {
    await vite?.close();
});

function setupStoreWithOpenDraft() {
    const store = new IdeStoreCtor();
    store.api.baseUrl = "http://api.test";
    store.api.accessToken = "jwt-token";
    store.api.workspaceId = "ws-1";
    store.activeWorkspaceId = "ws-1";
    store.isAuthenticated = true;

    const savedText = "Điều 1. Quy định chung\nKhoản 1. Phạt từ 6.000.000 đồng đến 4.000.000 đồng.\nĐiều 2. Hiệu lực";
    const unsavedEdit = `${savedText}\nKhoản 2. Bản nháp người dùng đang soạn dở.`;

    store.documents = [
        {
            id: "doc-active",
            workspace_id: "ws-1",
            title: "Dự thảo Nghị định mới",
            kind: "DRAFT",
            version: 2,
            content: savedText,
        },
        {
            id: "doc-ref",
            workspace_id: "ws-1",
            title: "Nghị định 168/2024/NĐ-CP",
            kind: "CORPUS",
            version: 1,
            content: "Nội dung văn bản gốc",
        },
        {
            id: "doc-other-ws",
            workspace_id: "ws-other",
            title: "Văn bản workspace khác",
            kind: "CORPUS",
            version: 1,
            content: "Không thuộc workspace hiện tại",
        },
    ];

    store.tabs = [
        {
            id: "doc-active",
            title: "Dự thảo Nghị định mới",
            kind: "DRAFT",
            version: 2,
            content: unsavedEdit,
            savedContent: savedText,
            dirty: true,
        },
    ];
    store.activeTabId = "doc-active";

    return { store, savedText, unsavedEdit };
}

describe("AI Review IDE UI & Store behavior", () => {
    test("AiReviewBar renders instruction input (maxlength 500), AI Review button, and same-workspace reference dropdown excluding active doc", () => {
        const { store } = setupStoreWithOpenDraft();
        const { body } = renderComponent(AiReviewBarComp, { props: { store } });

        expect(body).toContain("AI Review");
        expect(body).toContain('maxlength="500"');
        expect(body).toContain("Không đối chiếu");
        expect(body).toContain("Nghị định 168/2024/NĐ-CP");
        expect(body).not.toContain("Dự thảo Nghị định mới");
        expect(body).not.toContain("Văn bản workspace khác");
    });

    test("200 OK: non-blocking loading state, renders PROBLEMS with summary/model/time/issues, preserves editor text, and supports jump-to-line", async () => {
        const { store, unsavedEdit } = setupStoreWithOpenDraft();

        const reviewPayload: AiReviewResponse = {
            document_id: "doc-active",
            version: 2,
            reference_document_id: "doc-ref",
            model: "gemini-2.5-flash",
            summary: "Dự thảo có 1 lỗi logic mức phạt, 1 cảnh báo mơ hồ và 1 góp ý kỹ thuật.",
            issues: [
                {
                    severity: "ERROR",
                    category: "CONFLICT",
                    location: "Điều 1, Khoản 1",
                    line: 2,
                    message: "Mức phạt tối thiểu (6.000.000) lớn hơn mức tối đa (4.000.000).",
                    suggestion: "Sửa lại thành từ 4.000.000 đồng đến 6.000.000 đồng.",
                },
                {
                    severity: "WARNING",
                    category: "AMBIGUITY",
                    location: "Điều 1",
                    line: 1,
                    message: "Chưa nêu rõ đối tượng áp dụng.",
                    suggestion: "Bổ sung rõ phạm vi áp dụng.",
                },
                {
                    severity: "INFO",
                    category: "DRAFTING",
                    location: null,
                    line: null,
                    message: "Nên chuẩn hóa căn cứ ban hành ở phần đầu văn bản.",
                    suggestion: "Kiểm tra theo mẫu Nghị định 30/2020/NĐ-CP.",
                },
            ],
            reviewed_at: "2026-12-03T08:30:00.000Z",
        };

        let resolveFetch!: (res: Response) => void;
        globalThis.fetch = (() =>
            new Promise<Response>((resolve) => {
                resolveFetch = resolve;
            })) as unknown as typeof fetch;

        const reviewPromise = store.runAiReview({
            instruction: "Kiểm tra mức phạt",
            reference_document_id: "doc-ref",
        });

        // While request is in flight: loading state is active AND editor remains editable
        expect(store.aiReviewBusy).toBe(true);
        const loadingBarHtml = renderComponent(AiReviewBarComp, { props: { store } }).body;
        expect(loadingBarHtml).toContain("Đang rà soát…");
        expect(loadingBarHtml).toContain("disabled");

        const typedMidFlight = `${unsavedEdit}\nNgười dùng vẫn gõ được trong lúc chờ AI.`;
        store.updateActiveContent(typedMidFlight);
        expect(store.activeTab?.content).toBe(typedMidFlight);
        expect(store.activeTab?.dirty).toBe(true);

        resolveFetch(
            new Response(JSON.stringify(reviewPayload), {
                status: 200,
                headers: {
                    "content-type": "application/json",
                    "x-correlation-id": "corr-ai-200",
                },
            }),
        );
        const result = await reviewPromise;

        expect(result).toEqual(reviewPayload);
        expect(store.aiReviewBusy).toBe(false);
        expect(store.aiReviewError).toBeNull();
        expect(store.bottomPanelOpen).toBe(true);
        expect(store.bottomTab).toBe("PROBLEMS");

        // Never auto-modifies editor content
        expect(store.activeTab?.content).toBe(typedMidFlight);
        expect(store.activeTab?.dirty).toBe(true);

        // OUTPUT panel recorded request/response
        expect(store.logs[0].method).toBe("POST");
        expect(store.logs[0].path).toBe("/api/v1/documents/doc-active/ai-review");
        expect(store.logs[0].status).toBe(200);

        // BottomPanel PROBLEMS renders summary, model, timestamp, badges, categories, lines, messages, suggestions
        const panelHtml = renderComponent(BottomPanelComp, { props: { store } }).body;
        expect(panelHtml).toContain(reviewPayload.summary);
        expect(panelHtml).toContain("Model: gemini-2.5-flash");
        expect(panelHtml).toContain('datetime="2026-12-03T08:30:00.000Z"');
        expect(panelHtml).toContain("Nghị định 168/2024/NĐ-CP");
        expect(panelHtml).toContain("ERROR");
        expect(panelHtml).toContain("WARNING");
        expect(panelHtml).toContain("INFO");
        expect(panelHtml).toContain("CONFLICT");
        expect(panelHtml).toContain("AMBIGUITY");
        expect(panelHtml).toContain("DRAFTING");
        expect(panelHtml).toContain("Dòng 2");
        expect(panelHtml).toContain("Toàn văn");
        expect(panelHtml).toContain("Sửa lại thành từ 4.000.000 đồng đến 6.000.000 đồng.");
        // Clickable button for line-pinned issues, non-button div for document-wide issue
        expect(panelHtml).toMatch(/<button type="button" class="issue-card clickable\b/);
        expect(panelHtml).toMatch(/<div class="issue-card\b/);

        // Jump-to-line integration with CodeMirror document lines
        const cmState = EditorState.create({ doc: store.activeTab?.content ?? "" });
        const jumpedLines: Array<{ line: number; pos: number }> = [];
        store.registerJumpHandler((line) => {
            const clamped = Math.max(1, Math.min(line, cmState.doc.lines));
            jumpedLines.push({ line: clamped, pos: cmState.doc.line(clamped).from });
        });

        const firstIssueLine = store.activeAiReview?.issues[0].line;
        expect(firstIssueLine).toBe(2);
        store.jumpToLine(firstIssueLine!);
        store.jumpToLine(999);

        expect(jumpedLines).toEqual([
            { line: 2, pos: cmState.doc.line(2).from },
            { line: cmState.doc.lines, pos: cmState.doc.line(cmState.doc.lines).from },
        ]);
    });

    test.each([
        {
            name: "403 VIEWER read-only",
            status: 403,
            problem: {
                type: "https://lexide.local/problems/forbidden",
                title: "Forbidden",
                status: 403,
                detail: "VIEWER members cannot run AI review.",
                correlation_id: "corr-403",
                code: "FORBIDDEN",
            } satisfies ProblemDetails,
            expectedText: "VIEWER",
        },
        {
            name: "422 content too large",
            status: 422,
            problem: {
                type: "https://lexide.local/problems/content-too-large",
                title: "Unprocessable Entity",
                status: 422,
                detail: "Combined document content exceeds the 30,000 character limit.",
                correlation_id: "corr-422-large",
                code: "CONTENT_TOO_LARGE",
            } satisfies ProblemDetails,
            expectedText: "30.000",
        },
        {
            name: "422 invalid reference document",
            status: 422,
            problem: {
                type: "https://lexide.local/problems/invalid-reference-document",
                title: "Unprocessable Entity",
                status: 422,
                detail: "Reference document cannot be the same as the target document.",
                correlation_id: "corr-422-ref",
                code: "INVALID_REFERENCE_DOCUMENT",
            } satisfies ProblemDetails,
            expectedText: "không hợp lệ",
        },
        {
            name: "503 AI service unavailable",
            status: 503,
            problem: {
                type: "https://lexide.local/problems/ai-service-unavailable",
                title: "Service Unavailable",
                status: 503,
                detail: "External AI provider is temporarily unavailable.",
                correlation_id: "corr-503",
                code: "AI_SERVICE_UNAVAILABLE",
            } satisfies ProblemDetails,
            expectedText: "không khả dụng",
        },
    ])("$name shows friendly error, logs to OUTPUT, and preserves unsaved editor content", async ({
        status,
        problem,
        expectedText,
    }) => {
        const { store, unsavedEdit } = setupStoreWithOpenDraft();

        globalThis.fetch = (async () =>
            new Response(JSON.stringify(problem), {
                status,
                headers: {
                    "content-type": "application/problem+json",
                    "x-correlation-id": problem.correlation_id ?? "-",
                },
            })) as unknown as typeof fetch;

        const res = await store.runAiReview();
        expect(res).toBeNull();
        expect(store.aiReviewBusy).toBe(false);
        expect(store.aiReviewError).toContain(expectedText);

        // Unsaved editor content is 100% intact and untouched
        expect(store.activeTab?.content).toBe(unsavedEdit);
        expect(store.activeTab?.dirty).toBe(true);

        // OUTPUT log and RFC 9457 ProblemDetails drawer populated
        expect(store.logs[0].status).toBe(status);
        expect(store.selectedProblem?.code).toBe(problem.code);

        // Friendly error alert rendered in AiReviewBar and BottomPanel PROBLEMS
        const barHtml = renderComponent(AiReviewBarComp, { props: { store } }).body;
        expect(barHtml).toContain('role="alert"');
        expect(barHtml).toContain(expectedText);

        store.bottomTab = "PROBLEMS";
        const panelHtml = renderComponent(BottomPanelComp, { props: { store } }).body;
        expect(panelHtml).toContain('role="alert"');
        expect(panelHtml).toContain(expectedText);
    });

    test("rejects instruction > 500 chars client-side without calling fetch or losing edits", async () => {
        const { store, unsavedEdit } = setupStoreWithOpenDraft();
        let called = false;
        globalThis.fetch = (async () => {
            called = true;
            return new Response("{}", { status: 200 });
        }) as unknown as typeof fetch;

        const res = await store.runAiReview({ instruction: "a".repeat(501) });
        expect(res).toBeNull();
        expect(called).toBe(false);
        expect(store.aiReviewError).toContain("500");
        expect(store.activeTab?.content).toBe(unsavedEdit);
    });
});
