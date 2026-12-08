import { describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp, type Env } from "../src/index";
import { createMemoryKv, createTestD1 } from "./helpers/cf-mocks";

const migrationSql = readFileSync(join(import.meta.dir, "../migrations/0001_init.sql"), "utf8");

function makeEnv(overrides?: Partial<Env>): Env {
    return {
        DB: createTestD1(migrationSql),
        KV: createMemoryKv(),
        RATE_LIMITER: {
            async limit() {
                return { success: true };
            },
        },
        ALLOWED_ORIGIN: "*",
        ACCESS_TOKEN_TTL_SECONDS: "3600",
        REFRESH_TOKEN_TTL_SECONDS: "604800",
        AI_API_URL: "https://llm.example.test/v1/chat/completions",
        AI_API_KEY: "mock-ai-key",
        AI_MODEL: "gemini-2.5-flash",
        ...overrides,
    };
}

function jsonInit(method: string, body?: unknown, headers?: HeadersInit): RequestInit {
    const reqHeaders = new Headers(headers);
    if (body !== undefined) {
        reqHeaders.set("content-type", "application/json");
    }
    return {
        method,
        headers: reqHeaders,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    };
}

function mockLlmSuccess(payload: { summary: string; issues: unknown[] }, model = "gemini-2.5-flash"): Response {
    return new Response(
        JSON.stringify({
            model,
            choices: [{ message: { content: JSON.stringify(payload) } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
    );
}

async function setupFixture(env = makeEnv()) {
    const app = createApp();
    const api = (path: string, init?: RequestInit, overrideEnv?: Env) => app.request(path, init, overrideEnv ?? env);

    async function registerAndLogin(email: string) {
        const reg = await api(
            "/api/v1/auth/register",
            jsonInit("POST", { email, password: "Password123!", full_name: email }),
        );
        expect(reg.status).toBe(201);
        const login = await api("/api/v1/auth/login", jsonInit("POST", { email, password: "Password123!" }));
        expect(login.status).toBe(200);
        const body = (await login.json()) as { access_token: string };
        return `Bearer ${body.access_token}`;
    }

    const ownerAuth = await registerAndLogin("ai-owner@lexide.vn");
    const editorAuth = await registerAndLogin("ai-editor@lexide.vn");
    const viewerAuth = await registerAndLogin("ai-viewer@lexide.vn");
    const outsiderAuth = await registerAndLogin("ai-outsider@lexide.vn");

    const ws1Res = await api("/api/v1/workspaces", jsonInit("POST", { name: "AI WS 1" }, { authorization: ownerAuth }));
    expect(ws1Res.status).toBe(201);
    const ws1 = ((await ws1Res.json()) as { id: string }).id;

    const ws2Res = await api("/api/v1/workspaces", jsonInit("POST", { name: "AI WS 2" }, { authorization: ownerAuth }));
    expect(ws2Res.status).toBe(201);
    const ws2 = ((await ws2Res.json()) as { id: string }).id;

    await api(
        `/api/v1/workspaces/${ws1}/members`,
        jsonInit("POST", { email: "ai-editor@lexide.vn", role: "EDITOR" }, { authorization: ownerAuth }),
    );
    await api(
        `/api/v1/workspaces/${ws1}/members`,
        jsonInit("POST", { email: "ai-viewer@lexide.vn", role: "VIEWER" }, { authorization: ownerAuth }),
    );

    const ownerWs1 = { authorization: ownerAuth, "x-workspace-id": ws1 };
    const editorWs1 = { authorization: editorAuth, "x-workspace-id": ws1 };
    const viewerWs1 = { authorization: viewerAuth, "x-workspace-id": ws1 };
    const outsiderWs1 = { authorization: outsiderAuth, "x-workspace-id": ws1 };
    const ownerWs2 = { authorization: ownerAuth, "x-workspace-id": ws2 };

    const draftRes = await api(
        "/api/v1/documents",
        jsonInit(
            "POST",
            {
                title: "Dự thảo Nghị định xử phạt",
                kind: "DRAFT",
                doc_number: "01/2026/DT-ND",
                content: "Điều 1. Xử phạt\n1. Phạt tiền từ 6.000.000 đồng đến 4.000.000 đồng.",
            },
            ownerWs1,
        ),
    );
    expect(draftRes.status).toBe(201);
    const draft = (await draftRes.json()) as { id: string; version: number; content: string };

    const corpusRes = await api(
        "/api/v1/documents",
        jsonInit(
            "POST",
            {
                title: "Nghị định 168/2024/NĐ-CP",
                kind: "CORPUS",
                doc_number: "168/2024/NĐ-CP",
                content: "Điều 6. Xử phạt người điều khiển xe ô tô vi phạm quy tắc giao thông.",
            },
            ownerWs1,
        ),
    );
    expect(corpusRes.status).toBe(201);
    const corpus = (await corpusRes.json()) as { id: string };

    const otherWsDocRes = await api(
        "/api/v1/documents",
        jsonInit("POST", { title: "Other WS Doc", kind: "CORPUS", content: "Điều 1. Nội dung khác." }, ownerWs2),
    );
    expect(otherWsDocRes.status).toBe(201);
    const otherWsDoc = (await otherWsDocRes.json()) as { id: string };

    return { env, api, ws1, ws2, ownerWs1, editorWs1, viewerWs1, outsiderWs1, draft, corpus, otherWsDoc };
}

describe("POST /api/v1/documents/:id/ai-review (Issue #12)", () => {
    test("returns 200 for OWNER/EDITOR with and without optional fields and never modifies document", async () => {
        const { api, ownerWs1, editorWs1, draft, corpus } = await setupFixture();
        const fetchSpy = spyOn(globalThis, "fetch").mockImplementation((async () =>
            mockLlmSuccess({
                summary: "Phát hiện 1 lỗi logic khoảng phạt.",
                issues: [
                    {
                        severity: "ERROR",
                        category: "CONFLICT",
                        location: "Điều 1, Khoản 1",
                        line: 2,
                        message: "Mức phạt tối thiểu lớn hơn tối đa.",
                        suggestion: "Đổi thành từ 4.000.000 đồng đến 6.000.000 đồng.",
                    },
                ],
            })) as unknown as typeof fetch);

        try {
            // OWNER with instruction + reference_document_id
            const res = await api(
                `/api/v1/documents/${draft.id}/ai-review`,
                jsonInit(
                    "POST",
                    {
                        instruction: "Kiểm tra mâu thuẫn mức phạt",
                        reference_document_id: corpus.id,
                    },
                    ownerWs1,
                ),
            );
            expect(res.status).toBe(200);
            const data = (await res.json()) as {
                document_id: string;
                version: number;
                reference_document_id: string | null;
                model: string;
                summary: string;
                issues: Array<{ severity: string; category: string; line: number | null }>;
                reviewed_at: string;
            };
            expect(data.document_id).toBe(draft.id);
            expect(data.version).toBe(1);
            expect(data.reference_document_id).toBe(corpus.id);
            expect(data.model).toBe("gemini-2.5-flash");
            expect(data.summary).toBe("Phát hiện 1 lỗi logic khoảng phạt.");
            expect(data.issues).toHaveLength(1);
            expect(data.issues[0]?.line).toBe(2);
            expect(Number.isNaN(Date.parse(data.reviewed_at))).toBe(false);
            expect(fetchSpy).toHaveBeenCalledTimes(1);

            // EDITOR with empty request body (requestBody.required = false)
            const editorRes = await api(
                `/api/v1/documents/${draft.id}/ai-review`,
                { method: "POST", headers: editorWs1 },
            );
            expect(editorRes.status).toBe(200);
            const editorData = (await editorRes.json()) as { reference_document_id: string | null };
            expect(editorData.reference_document_id).toBeNull();
            expect(fetchSpy).toHaveBeenCalledTimes(2);

            // Document remains untouched (same version & content)
            const docAfter = await api(`/api/v1/documents/${draft.id}`, { headers: ownerWs1 });
            expect(docAfter.status).toBe(200);
            const afterBody = (await docAfter.json()) as { version: number; content: string };
            expect(afterBody.version).toBe(draft.version);
            expect(afterBody.content).toBe(draft.content);
        } finally {
            fetchSpy.mockRestore();
        }
    });

    test("enforces RBAC (403 for VIEWER and non-member)", async () => {
        const { api, viewerWs1, outsiderWs1, draft } = await setupFixture();
        const fetchSpy = spyOn(globalThis, "fetch");

        try {
            for (const headers of [viewerWs1, outsiderWs1]) {
                const res = await api(
                    `/api/v1/documents/${draft.id}/ai-review`,
                    jsonInit("POST", { instruction: "Kiểm tra" }, headers),
                );
                expect(res.status).toBe(403);
                expect(res.headers.get("content-type")).toContain("application/problem+json");
                expect(await res.json()).toMatchObject({ status: 403, code: "FORBIDDEN" });
            }
            expect(fetchSpy).toHaveBeenCalledTimes(0);
        } finally {
            fetchSpy.mockRestore();
        }
    });

    test("returns 404 for missing/cross-workspace target or reference document and 422 for self-reference", async () => {
        const { api, ownerWs1, draft, otherWsDoc } = await setupFixture();
        const missingId = "01950a2c-4f2b-7c80-9a1b-999999999999";

        // Target document not found
        const missingTarget = await api(`/api/v1/documents/${missingId}/ai-review`, jsonInit("POST", {}, ownerWs1));
        expect(missingTarget.status).toBe(404);
        expect(await missingTarget.json()).toMatchObject({ status: 404, code: "DOCUMENT_NOT_FOUND" });

        // Target document in another workspace
        const crossTarget = await api(`/api/v1/documents/${otherWsDoc.id}/ai-review`, jsonInit("POST", {}, ownerWs1));
        expect(crossTarget.status).toBe(404);
        expect(await crossTarget.json()).toMatchObject({ status: 404, code: "DOCUMENT_NOT_FOUND" });

        // Self-reference -> 422 invalid-reference-document
        const selfRef = await api(
            `/api/v1/documents/${draft.id}/ai-review`,
            jsonInit("POST", { reference_document_id: draft.id }, ownerWs1),
        );
        expect(selfRef.status).toBe(422);
        expect(await selfRef.json()).toMatchObject({
            status: 422,
            type: "https://lexide.local/problems/invalid-reference-document",
            code: "INVALID_REFERENCE_DOCUMENT",
        });

        // Missing reference_document_id -> 404 document-not-found per openapi.yaml
        const missingRef = await api(
            `/api/v1/documents/${draft.id}/ai-review`,
            jsonInit("POST", { reference_document_id: missingId }, ownerWs1),
        );
        expect(missingRef.status).toBe(404);
        expect(await missingRef.json()).toMatchObject({ status: 404, code: "DOCUMENT_NOT_FOUND" });

        // Cross-workspace reference_document_id -> 404 document-not-found per openapi.yaml
        const crossRef = await api(
            `/api/v1/documents/${draft.id}/ai-review`,
            jsonInit("POST", { reference_document_id: otherWsDoc.id }, ownerWs1),
        );
        expect(crossRef.status).toBe(404);
        expect(await crossRef.json()).toMatchObject({ status: 404, code: "DOCUMENT_NOT_FOUND" });
    });

    test("returns 422 content-too-large when target or combined content exceeds 30,000 chars", async () => {
        const { api, ownerWs1 } = await setupFixture();

        const doc20kRes = await api(
            "/api/v1/documents",
            jsonInit("POST", { title: "20k", kind: "DRAFT", content: "A".repeat(20_000) }, ownerWs1),
        );
        const doc20k = (await doc20kRes.json()) as { id: string };

        const doc10kRes = await api(
            "/api/v1/documents",
            jsonInit("POST", { title: "10k+1", kind: "CORPUS", content: "B".repeat(10_001) }, ownerWs1),
        );
        const doc10kPlus1 = (await doc10kRes.json()) as { id: string };

        const doc30kPlus1Res = await api(
            "/api/v1/documents",
            jsonInit("POST", { title: "30k+1", kind: "DRAFT", content: "C".repeat(30_001) }, ownerWs1),
        );
        const doc30kPlus1 = (await doc30kPlus1Res.json()) as { id: string };

        // Single doc > 30,000 chars
        const tooBigSingle = await api(`/api/v1/documents/${doc30kPlus1.id}/ai-review`, jsonInit("POST", {}, ownerWs1));
        expect(tooBigSingle.status).toBe(422);
        expect(await tooBigSingle.json()).toMatchObject({
            status: 422,
            type: "https://lexide.local/problems/content-too-large",
            code: "CONTENT_TOO_LARGE",
        });

        // Combined target + reference > 30,000 chars
        const tooBigCombined = await api(
            `/api/v1/documents/${doc20k.id}/ai-review`,
            jsonInit("POST", { reference_document_id: doc10kPlus1.id }, ownerWs1),
        );
        expect(tooBigCombined.status).toBe(422);
        expect(await tooBigCombined.json()).toMatchObject({
            status: 422,
            type: "https://lexide.local/problems/content-too-large",
            code: "CONTENT_TOO_LARGE",
        });
    });

    test("validates strict request body, path UUID, and malformed JSON with 400", async () => {
        const { api, ownerWs1, draft } = await setupFixture();

        const badCases: Array<[string, RequestInit, string]> = [
            ["/api/v1/documents/not-a-uuid/ai-review", jsonInit("POST", {}, ownerWs1), "VALIDATION_ERROR"],
            [
                `/api/v1/documents/${draft.id}/ai-review`,
                jsonInit("POST", { instruction: "   " }, ownerWs1),
                "VALIDATION_ERROR",
            ],
            [
                `/api/v1/documents/${draft.id}/ai-review`,
                jsonInit("POST", { instruction: "x".repeat(501) }, ownerWs1),
                "VALIDATION_ERROR",
            ],
            [
                `/api/v1/documents/${draft.id}/ai-review`,
                jsonInit("POST", { reference_document_id: "bad-uuid" }, ownerWs1),
                "VALIDATION_ERROR",
            ],
            [
                `/api/v1/documents/${draft.id}/ai-review`,
                jsonInit("POST", { unknown_field: true }, ownerWs1),
                "VALIDATION_ERROR",
            ],
            [
                `/api/v1/documents/${draft.id}/ai-review`,
                { method: "POST", headers: { ...ownerWs1, "content-type": "application/json" }, body: "{" },
                "MALFORMED_JSON",
            ],
        ];

        for (const [path, init, code] of badCases) {
            const res = await api(path, init);
            expect(res.status).toBe(400);
            expect(await res.json()).toMatchObject({ status: 400, code });
        }
    });

    test("returns 503 ai-unavailable on missing config, upstream error, or malformed JSON while other APIs stay healthy", async () => {
        const { env, api, ownerWs1, draft } = await setupFixture();

        // 1. Missing AI_API_KEY
        const noKeyRes = await api(
            `/api/v1/documents/${draft.id}/ai-review`,
            jsonInit("POST", {}, ownerWs1),
            { ...env, AI_API_KEY: undefined },
        );
        expect(noKeyRes.status).toBe(503);
        expect(await noKeyRes.json()).toMatchObject({
            status: 503,
            type: "https://lexide.local/problems/ai-unavailable",
            code: "AI_UNAVAILABLE",
        });

        // 2. Upstream 500 error
        const errSpy = spyOn(globalThis, "fetch").mockImplementation((async () =>
            new Response("upstream down", { status: 500 })) as unknown as typeof fetch);
        try {
            const upstreamErrRes = await api(`/api/v1/documents/${draft.id}/ai-review`, jsonInit("POST", {}, ownerWs1));
            expect(upstreamErrRes.status).toBe(503);
            expect(await upstreamErrRes.json()).toMatchObject({ status: 503, code: "AI_UNAVAILABLE" });
        } finally {
            errSpy.mockRestore();
        }

        // 3. Malformed LLM JSON
        const badJsonSpy = spyOn(globalThis, "fetch").mockImplementation((async () =>
            new Response(
                JSON.stringify({ choices: [{ message: { content: "not valid json" } }] }),
                { status: 200, headers: { "content-type": "application/json" } },
            )) as unknown as typeof fetch);
        try {
            const badJsonRes = await api(`/api/v1/documents/${draft.id}/ai-review`, jsonInit("POST", {}, ownerWs1));
            expect(badJsonRes.status).toBe(503);
            expect(await badJsonRes.json()).toMatchObject({ status: 503, code: "AI_UNAVAILABLE" });
        } finally {
            badJsonSpy.mockRestore();
        }

        // 4. Other APIs continue working normally when AI fails
        const getRes = await api(`/api/v1/documents/${draft.id}`, { headers: ownerWs1 });
        expect(getRes.status).toBe(200);
        const putRes = await api(
            `/api/v1/documents/${draft.id}`,
            jsonInit("PUT", { content: "Điều 1. Xử phạt\n1. Đã cập nhật." }, ownerWs1),
        );
        expect(putRes.status).toBe(200);
        expect(((await putRes.json()) as { version: number }).version).toBe(2);
    });
});
