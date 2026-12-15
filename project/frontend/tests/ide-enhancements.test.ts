import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { createServer, type ViteDevServer } from "vite";
import { AI_REVIEW_INSTRUCTION_MAX, AI_REVIEW_PRESETS } from "../src/lib/ai-review";
import {
    BUFFER_SOURCE_ID,
    buildDiffSources,
    computeUnifiedDiff,
    getDefaultDiffPair,
} from "../src/lib/version-diff";
import type { AiReviewResponse, DocumentVersion } from "../src/lib/types";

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

function createStore() {
    const store = new IdeStoreCtor();
    store.api.baseUrl = "http://api.test";
    store.api.accessToken = "jwt-token";
    store.api.workspaceId = "ws-1";
    store.activeWorkspaceId = "ws-1";
    store.isAuthenticated = true;

    const v1Text = "Điều 1. Phạm vi điều chỉnh\nKhoản 1. Phạt tiền từ 1.000.000 đồng.\nĐiều 2. Hiệu lực";
    const v2Text =
        "Điều 1. Phạm vi điều chỉnh\nKhoản 1. Phạt tiền từ 2.000.000 đồng đến 4.000.000 đồng.\nKhoản 2. Áp dụng trên toàn quốc.\nĐiều 2. Hiệu lực";

    store.tabs = [
        {
            id: "doc-1",
            title: "Dự thảo Nghị định",
            kind: "DRAFT",
            version: 2,
            content: v2Text,
            savedContent: v2Text,
            dirty: false,
        },
    ];
    store.activeTabId = "doc-1";
    store.versions = [
        {
            version: 2,
            content: v2Text,
            content_hash: "hash-v2-abcdef123456",
            created_at: "2026-12-08T10:00:00Z",
        },
        {
            version: 1,
            content: v1Text,
            content_hash: "hash-v1-123456abcdef",
            created_at: "2026-12-08T09:00:00Z",
        },
    ];
    return { store, v1Text, v2Text };
}

describe("AI Review Quick Presets", () => {
    test("defines 4 Vietnamese legal review presets all within 500-char limit", () => {
        expect(AI_REVIEW_PRESETS.length).toBe(4);
        for (const preset of AI_REVIEW_PRESETS) {
            expect(preset.label.length).toBeGreaterThan(0);
            expect(preset.instruction.length).toBeGreaterThan(0);
            expect(preset.instruction.length).toBeLessThanOrEqual(AI_REVIEW_INSTRUCTION_MAX);
        }
    });

    test("renders preset chips, populates editable instruction, and submits via POST /ai-review", async () => {
        const { store } = createStore();
        const initialHtml = renderComponent(AiReviewBarComp, { props: { store } }).body;

        for (const preset of AI_REVIEW_PRESETS) {
            expect(initialHtml).toContain(preset.label);
        }

        // Simulate clicking the second preset ("Mâu thuẫn văn bản nền")
        const chosen = AI_REVIEW_PRESETS[1];
        store.aiReviewError = "Lỗi cũ cần xóa";
        store.applyAiReviewPreset(chosen);

        expect(store.aiReviewInstruction).toBe(chosen.instruction);
        expect(store.aiReviewError).toBeNull();

        const activeHtml = renderComponent(AiReviewBarComp, { props: { store } }).body;
        expect(activeHtml).toContain(`value="${chosen.instruction}"`);
        expect(activeHtml).toContain('aria-pressed="true"');
        expect(activeHtml).toContain(`${chosen.instruction.length}/500`);

        // User can still edit the populated instruction before submitting
        const editedInstruction = `${store.aiReviewInstruction} Chú ý Điều 1.`;
        store.aiReviewInstruction = editedInstruction;

        let capturedUrl = "";
        let capturedBody = "";
        const mockReview: AiReviewResponse = {
            document_id: "doc-1",
            version: 2,
            reference_document_id: null,
            model: "gemini-2.5-flash",
            summary: "Đã rà soát xong.",
            issues: [],
            reviewed_at: "2026-12-08T10:05:00Z",
        };
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            capturedUrl = String(input);
            capturedBody = String(init?.body ?? "");
            return new Response(JSON.stringify(mockReview), { status: 200 });
        }) as unknown as typeof fetch;

        const res = await store.runAiReview({ instruction: store.aiReviewInstruction });
        expect(res).toEqual(mockReview);
        expect(capturedUrl).toBe("http://api.test/api/v1/documents/doc-1/ai-review");
        expect(JSON.parse(capturedBody)).toEqual({ instruction: editedInstruction });
    });
});

describe("Client-Side Version Diff", () => {
    test("computeUnifiedDiff computes added, removed, and unchanged lines with counts", () => {
        const oldText = "Điều 1. A\nKhoản 1. Cũ\nĐiều 2. B";
        const newText = "Điều 1. A\nKhoản 1. Mới\nKhoản 2. Bổ sung\nĐiều 2. B";

        const result = computeUnifiedDiff(oldText, newText);
        expect(result.addedCount).toBe(2);
        expect(result.removedCount).toBe(1);
        expect(result.lines).toEqual([
            { type: "unchanged", oldLine: 1, newLine: 1, text: "Điều 1. A" },
            { type: "removed", oldLine: 2, newLine: null, text: "Khoản 1. Cũ" },
            { type: "added", oldLine: null, newLine: 2, text: "Khoản 1. Mới" },
            { type: "added", oldLine: null, newLine: 3, text: "Khoản 2. Bổ sung" },
            { type: "unchanged", oldLine: 3, newLine: 4, text: "Điều 2. B" },
        ]);
    });

    test("defaults to previous vs latest when >= 2 versions have content, or saved vs unsaved buffer otherwise", () => {
        const { store } = createStore();
        const twoVerSources = buildDiffSources(store.versions, store.activeTab);
        expect(getDefaultDiffPair(twoVerSources)).toEqual({ fromId: "v1", toId: "v2" });

        // Metadata-only older version: falls back to latest saved (v2) vs current buffer
        const metadataOnlyOlder: DocumentVersion[] = [
            { version: 2, content_hash: "h2", created_at: "2026-12-08T10:00:00Z" },
            { version: 1, content_hash: "h1", created_at: "2026-12-08T09:00:00Z" },
        ];
        const fallbackSources = buildDiffSources(metadataOnlyOlder, store.activeTab);
        expect(getDefaultDiffPair(fallbackSources)).toEqual({
            fromId: "v2",
            toId: BUFFER_SOURCE_ID,
        });
    });

    test("BottomPanel VERSIONS tab renders unified diff (+X / -Y dòng, added & removed lines)", () => {
        const { store } = createStore();
        store.bottomTab = "VERSIONS";

        const html = renderComponent(BottomPanelComp, { props: { store } }).body;
        expect(html).toContain('id="version-diff-from"');
        expect(html).toContain('id="version-diff-to"');
        expect(html).toContain("+2");
        expect(html).toContain("-1");
        expect(html).toContain("dòng");
        expect(html).toContain("diff-added");
        expect(html).toContain("diff-removed");
        expect(html).toContain("Khoản 1. Phạt tiền từ 1.000.000 đồng.");
        expect(html).toContain("Khoản 2. Áp dụng trên toàn quốc.");
    });

    test("BottomPanel VERSIONS tab diffs saved version against unsaved editor buffer", () => {
        const { store, v2Text } = createStore();
        store.versions = [
            { version: 2, content_hash: "hash-v2-only", created_at: "2026-12-08T10:00:00Z" },
        ];
        store.updateActiveContent(`${v2Text}\nĐiều 3. Tổ chức thực hiện`);
        store.bottomTab = "VERSIONS";

        const html = renderComponent(BottomPanelComp, { props: { store } }).body;
        expect(html).toContain("Bản đang soạn (chưa lưu)");
        expect(html).toContain("+1");
        expect(html).toContain("-0");
        expect(html).toContain("Điều 3. Tổ chức thực hiện");
    });

    test("IdeStore caches version contents across saveActiveTab for in-session multi-version diff", async () => {
        const { store, v2Text } = createStore();
        store.versions = [
            { version: 2, content_hash: "hash-v2", created_at: "2026-12-08T10:00:00Z" },
        ];
        const v3Text = `${v2Text}\nĐiều 3. Điều khoản chuyển tiếp`;
        store.updateActiveContent(v3Text);

        globalThis.fetch = (async (input: string | URL | Request) => {
            const url = String(input);
            if (url.endsWith("/versions")) {
                return new Response(
                    JSON.stringify({
                        items: [
                            { version: 3, content_hash: "hash-v3", created_at: "2026-12-08T11:00:00Z" },
                            { version: 2, content_hash: "hash-v2", created_at: "2026-12-08T10:00:00Z" },
                        ],
                    }),
                    { status: 200 },
                );
            }
            return new Response(
                JSON.stringify({
                    id: "doc-1",
                    workspace_id: "ws-1",
                    title: "Dự thảo Nghị định",
                    kind: "DRAFT",
                    version: 3,
                    content: v3Text,
                }),
                { status: 200 },
            );
        }) as unknown as typeof fetch;

        await store.saveActiveTab();

        const sources = buildDiffSources(
            store.versions,
            store.activeTab,
            store.versionContents["doc-1"],
        );
        expect(getDefaultDiffPair(sources)).toEqual({ fromId: "v2", toId: "v3" });
        const v2Source = sources.find((s) => s.id === "v2");
        const v3Source = sources.find((s) => s.id === "v3");
        expect(v2Source?.content).toBe(v2Text);
        expect(v3Source?.content).toBe(v3Text);
    });
});
