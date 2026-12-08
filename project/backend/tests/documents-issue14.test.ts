import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp, type Env } from "../src/index";
import { MAX_UPLOAD_FILE_BYTES } from "../src/lib/docx";
import { createUser } from "../src/models/user.model";
import { createWorkspaceWithOwner, listWorkspacesForUser } from "../src/models/workspace.model";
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
        ...overrides,
    };
}

function jsonInit(method: string, body: unknown, headers?: HeadersInit): RequestInit {
    const h = new Headers(headers);
    h.set("content-type", "application/json");
    return { method, headers: h, body: JSON.stringify(body) };
}

function uploadForm(file: File, title: string, kind: "CORPUS" | "DRAFT"): FormData {
    const form = new FormData();
    form.append("file", file);
    form.append("title", title);
    form.append("kind", kind);
    return form;
}

async function setupAuthAndWorkspace(env = makeEnv()) {
    const app = createApp();
    const api = (path: string, init?: RequestInit) => app.request(path, init, env);

    await api(
        "/api/v1/auth/register",
        jsonInit("POST", { email: "tester@lexide.vn", password: "Password123!", full_name: "Tester" }),
    );
    const loginRes = await api(
        "/api/v1/auth/login",
        jsonInit("POST", { email: "tester@lexide.vn", password: "Password123!" }),
    );
    const { access_token: token } = (await loginRes.json()) as { access_token: string };

    const wsRes = await api(
        "/api/v1/workspaces",
        jsonInit("POST", { name: "Issue 14 WS" }, { authorization: `Bearer ${token}` }),
    );
    const { id: workspaceId } = (await wsRes.json()) as { id: string };

    return {
        api,
        token,
        workspaceId,
        headers: {
            authorization: `Bearer ${token}`,
            "x-workspace-id": workspaceId,
        },
    };
}

describe("Issue #14: Pagination, import hardening, strict validation & API lifecycle", () => {
    test("document keyset pagination does not duplicate or skip items after updating an older document", async () => {
        const { api, headers } = await setupAuthAndWorkspace();

        const createdIds: string[] = [];
        for (let i = 1; i <= 5; i += 1) {
            await Bun.sleep(4);
            const res = await api(
                "/api/v1/documents",
                jsonInit("POST", { title: `Doc ${i}`, kind: "DRAFT", content: `Điều 1. Nội dung văn bản ${i}` }, headers),
            );
            expect(res.status).toBe(201);
            createdIds.push(((await res.json()) as { id: string }).id);
        }

        // Update the oldest document so its updated_at jumps ahead of all others
        await Bun.sleep(5);
        const oldestId = createdIds[0]!;
        const updRes = await api(`/api/v1/documents/${oldestId}`, jsonInit("PUT", { title: "Doc 1 updated" }, headers));
        expect(updRes.status).toBe(200);

        const collectedIds: string[] = [];
        let cursor: string | null = null;
        do {
            const path = cursor
                ? `/api/v1/documents?limit=2&cursor=${encodeURIComponent(cursor)}`
                : "/api/v1/documents?limit=2";
            const pageRes = await api(path, { headers });
            expect(pageRes.status).toBe(200);
            const page = (await pageRes.json()) as {
                items: Array<{ id: string }>;
                pagination: { next_cursor: string | null; has_more: boolean };
            };
            collectedIds.push(...page.items.map((d) => d.id));
            cursor = page.pagination.next_cursor;
            if (!page.pagination.has_more) {
                expect(cursor).toBeNull();
            }
        } while (cursor !== null);

        expect(collectedIds).toHaveLength(5);
        expect(new Set(collectedIds).size).toBe(5);
        expect(collectedIds[0]).toBe(oldestId);
        expect(new Set(collectedIds)).toEqual(new Set(createdIds));
    });

    test("workspace pagination uses id tiebreaker when created_at timestamps are identical", async () => {
        const db = createTestD1(migrationSql);
        const sameTs = "2026-12-07T10:00:00.000Z";
        await createUser(db, {
            id: "user-ws",
            email: "ws@lexide.vn",
            password_hash: "h",
            password_salt: "s",
            full_name: "WS User",
            role: "DRAFTER",
            created_at: sameTs,
        });

        const wsIds = [
            "01950a2c-0000-7000-8000-000000000001",
            "01950a2c-0000-7000-8000-000000000002",
            "01950a2c-0000-7000-8000-000000000003",
        ];
        for (const id of wsIds) {
            await createWorkspaceWithOwner(db, {
                id,
                name: `Workspace ${id}`,
                owner_user_id: "user-ws",
                created_at: sameTs,
            });
        }

        const collected: string[] = [];
        let cursor: string | undefined;
        do {
            const page = await listWorkspacesForUser(db, "user-ws", { limit: 1, cursor });
            collected.push(...page.rows.map((r) => r.id));
            cursor = page.nextCursor ?? undefined;
        } while (cursor);

        expect(collected).toEqual([
            "01950a2c-0000-7000-8000-000000000003",
            "01950a2c-0000-7000-8000-000000000002",
            "01950a2c-0000-7000-8000-000000000001",
        ]);
    });

    test("rejects invalid cursor, limit, q, workspace cursor, and invalid outline version with 400", async () => {
        const { api, token, headers } = await setupAuthAndWorkspace();

        for (const c of ["not-base64!", "abc", btoa(JSON.stringify({ id: "only-id" })), ""]) {
            expect((await api(`/api/v1/documents?cursor=${encodeURIComponent(c)}`, { headers })).status).toBe(400);
        }

        const badWsCursor = await api("/api/v1/workspaces?cursor=invalid-ws-cursor", {
            headers: { authorization: `Bearer ${token}` },
        });
        expect(badWsCursor.status).toBe(400);

        for (const badLimit of ["0", "101", "abc"]) {
            expect((await api(`/api/v1/documents?limit=${badLimit}`, { headers })).status).toBe(400);
        }

        expect((await api(`/api/v1/documents?q=${"a".repeat(201)}`, { headers })).status).toBe(400);
    });

    test("POST /documents/import returns 415/400/413 instead of 500 on invalid Content-Type or bad files", async () => {
        const { api, headers } = await setupAuthAndWorkspace();

        // Wrong Content-Type -> 415
        expect((await api("/api/v1/documents/import", jsonInit("POST", { title: "x", kind: "DRAFT" }, headers))).status).toBe(415);

        // Malformed multipart body -> 400
        const malformedRes = await api("/api/v1/documents/import", {
            method: "POST",
            headers: { ...headers, "content-type": "multipart/form-data; boundary=broken" },
            body: "not-a-valid-multipart-payload",
        });
        expect(malformedRes.status).toBe(400);

        const validXml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Điều 1. Hợp lệ</w:t></w:r></w:p></w:body></w:document>`;
        const uploadCases: Array<[FormData, number]> = [
            [uploadForm(new File([strToU8("%PDF-1.4")], "sample.pdf", { type: "application/pdf" }), "PDF Doc", "CORPUS"), 400],
            [uploadForm(new File([strToU8("not zip bytes")], "fake.docx"), "Fake DOCX", "DRAFT"), 400],
            [uploadForm(new File([new Uint8Array(MAX_UPLOAD_FILE_BYTES + 1)], "big.txt"), "Huge TXT", "DRAFT"), 413],
            [uploadForm(new File([strToU8("   \n  ")], "empty.txt"), "Empty TXT", "DRAFT"), 400],
            [uploadForm(new File([new Uint8Array(zipSync({ "word/document.xml": strToU8(validXml) }))], "ok.docx"), "Valid DOCX", "CORPUS"), 201],
        ];
        for (const [body, expectedStatus] of uploadCases) {
            const res = await api("/api/v1/documents/import", { method: "POST", headers, body });
            expect(res.status).toBe(expectedStatus);
        }
    });

    test("enforces .strict() schemas, UUID :id params, Idempotency-Key, versioning, soft-delete, and outline?version=N", async () => {
        const { api, headers } = await setupAuthAndWorkspace();

        // Strict create rejects unknown field
        const strictCreate = await api(
            "/api/v1/documents",
            jsonInit("POST", { title: "Doc", kind: "DRAFT", content: "Điều 1. Test", unexpected_field: true }, headers),
        );
        expect(strictCreate.status).toBe(400);

        // Non-UUID :id returns 400 across document endpoints
        for (const [method, suffix] of [
            ["GET", ""],
            ["PUT", ""],
            ["DELETE", ""],
            ["GET", "/versions"],
            ["GET", "/outline"],
        ] as const) {
            const init = method === "PUT" ? jsonInit("PUT", { title: "X" }, headers) : { method, headers };
            expect((await api(`/api/v1/documents/not-a-uuid${suffix}`, init)).status).toBe(400);
        }

        // Idempotency replay (201) & conflict (409)
        const payload = { title: "Idem Doc", kind: "DRAFT", content: "Điều 1. Khởi tạo" };
        const idemHeaders = { ...headers, "idempotency-key": "k-14" };
        const create1 = await api("/api/v1/documents", jsonInit("POST", payload, idemHeaders));
        expect(create1.status).toBe(201);
        const doc1 = (await create1.json()) as { id: string; version: number };

        const replay = await api("/api/v1/documents", jsonInit("POST", payload, idemHeaders));
        expect(replay.status).toBe(201);
        expect(((await replay.json()) as { id: string }).id).toBe(doc1.id);

        const conflict = await api("/api/v1/documents", jsonInit("POST", { ...payload, title: "Different Title" }, idemHeaders));
        expect(conflict.status).toBe(409);

        // Strict update rejects unknown field
        expect((await api(`/api/v1/documents/${doc1.id}`, jsonInit("PUT", { title: "Updated", extra: 123 }, headers))).status).toBe(400);

        // Update increments version v1 -> v2
        const updateRes = await api(
            `/api/v1/documents/${doc1.id}`,
            jsonInit("PUT", { content: "Điều 1. Cập nhật v2", change_note: "v2" }, headers),
        );
        expect(updateRes.status).toBe(200);
        expect(((await updateRes.json()) as { version: number }).version).toBe(2);

        // Outline version validation: invalid -> 400, missing -> 404, valid -> 200
        for (const badVer of ["0", "-1", "abc", "1.5", ""]) {
            expect((await api(`/api/v1/documents/${doc1.id}/outline?version=${badVer}`, { headers })).status).toBe(400);
        }
        expect((await api(`/api/v1/documents/${doc1.id}/outline?version=99`, { headers })).status).toBe(404);

        const v1Outline = await api(`/api/v1/documents/${doc1.id}/outline?version=1`, { headers });
        expect(v1Outline.status).toBe(200);
        expect(((await v1Outline.json()) as { version: number }).version).toBe(1);

        // Soft delete -> subsequent GET returns 404
        expect((await api(`/api/v1/documents/${doc1.id}`, { method: "DELETE", headers })).status).toBe(200);
        expect((await api(`/api/v1/documents/${doc1.id}`, { headers })).status).toBe(404);
    });
});
