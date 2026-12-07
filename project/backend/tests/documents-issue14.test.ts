import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp, type Env } from "../src/index";
import { MAX_UPLOAD_FILE_BYTES } from "../src/lib/docx";
import { createWorkspaceWithOwner, listWorkspacesForUser } from "../src/models/workspace.model";
import { createUser } from "../src/models/user.model";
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

async function setupAuthAndWorkspace(app: ReturnType<typeof createApp>, env: Env) {
    await app.fetch(
        new Request("http://localhost:8080/api/v1/auth/register", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email: "tester@lexide.vn", password: "Password123!", full_name: "Tester" }),
        }),
        env,
    );
    const loginRes = await app.fetch(
        new Request("http://localhost:8080/api/v1/auth/login", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email: "tester@lexide.vn", password: "Password123!" }),
        }),
        env,
    );
    const login = (await loginRes.json()) as { access_token: string };

    const wsRes = await app.fetch(
        new Request("http://localhost:8080/api/v1/workspaces", {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${login.access_token}` },
            body: JSON.stringify({ name: "Issue 14 WS" }),
        }),
        env,
    );
    const ws = (await wsRes.json()) as { id: string };

    return {
        token: login.access_token,
        workspaceId: ws.id,
        headers: {
            authorization: `Bearer ${login.access_token}`,
            "x-workspace-id": ws.id,
        },
    };
}

describe("Issue #14: Pagination, import hardening, strict validation & API lifecycle", () => {
    test("document keyset pagination does not duplicate or skip items after updating an older document", async () => {
        const app = createApp();
        const env = makeEnv();
        const { headers } = await setupAuthAndWorkspace(app, env);

        const createdIds: string[] = [];
        for (let i = 1; i <= 5; i += 1) {
            await Bun.sleep(4);
            const res = await app.fetch(
                new Request("http://localhost:8080/api/v1/documents", {
                    method: "POST",
                    headers: { ...headers, "content-type": "application/json" },
                    body: JSON.stringify({
                        title: `Doc ${i}`,
                        kind: "DRAFT",
                        content: `Điều 1. Nội dung văn bản ${i}`,
                    }),
                }),
                env,
            );
            expect(res.status).toBe(201);
            createdIds.push(((await res.json()) as { id: string }).id);
        }

        // Update the oldest document so its updated_at jumps ahead of all others
        await Bun.sleep(5);
        const oldestId = createdIds[0]!;
        const updRes = await app.fetch(
            new Request(`http://localhost:8080/api/v1/documents/${oldestId}`, {
                method: "PUT",
                headers: { ...headers, "content-type": "application/json" },
                body: JSON.stringify({ title: "Doc 1 updated" }),
            }),
            env,
        );
        expect(updRes.status).toBe(200);

        const collectedIds: string[] = [];
        let cursor: string | null = null;
        do {
            const url = cursor
                ? `http://localhost:8080/api/v1/documents?limit=2&cursor=${encodeURIComponent(cursor)}`
                : "http://localhost:8080/api/v1/documents?limit=2";
            const pageRes = await app.fetch(new Request(url, { headers }), env);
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

        const wsIds = ["01950a2c-0000-7000-8000-000000000001", "01950a2c-0000-7000-8000-000000000002", "01950a2c-0000-7000-8000-000000000003"];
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
        const app = createApp();
        const env = makeEnv();
        const { token, headers } = await setupAuthAndWorkspace(app, env);

        const badCursors = ["not-base64!", "abc", btoa(JSON.stringify({ id: "only-id" })), ""];
        for (const c of badCursors) {
            const res = await app.fetch(
                new Request(`http://localhost:8080/api/v1/documents?cursor=${encodeURIComponent(c)}`, { headers }),
                env,
            );
            expect(res.status).toBe(400);
        }

        const badWsCursor = await app.fetch(
            new Request("http://localhost:8080/api/v1/workspaces?cursor=invalid-ws-cursor", {
                headers: { authorization: `Bearer ${token}` },
            }),
            env,
        );
        expect(badWsCursor.status).toBe(400);

        for (const badLimit of ["0", "101", "abc"]) {
            const res = await app.fetch(
                new Request(`http://localhost:8080/api/v1/documents?limit=${badLimit}`, { headers }),
                env,
            );
            expect(res.status).toBe(400);
        }

        const longQ = "a".repeat(201);
        const qRes = await app.fetch(
            new Request(`http://localhost:8080/api/v1/documents?q=${longQ}`, { headers }),
            env,
        );
        expect(qRes.status).toBe(400);
    });

    test("POST /documents/import returns 415/400/413 instead of 500 on invalid Content-Type or bad files", async () => {
        const app = createApp();
        const env = makeEnv();
        const { headers } = await setupAuthAndWorkspace(app, env);

        // Wrong Content-Type -> 415
        const jsonRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents/import", {
                method: "POST",
                headers: { ...headers, "content-type": "application/json" },
                body: JSON.stringify({ title: "x", kind: "DRAFT" }),
            }),
            env,
        );
        expect(jsonRes.status).toBe(415);

        // Malformed multipart body -> 400
        const malformedRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents/import", {
                method: "POST",
                headers: { ...headers, "content-type": "multipart/form-data; boundary=broken" },
                body: "not-a-valid-multipart-payload",
            }),
            env,
        );
        expect(malformedRes.status).toBe(400);

        // .pdf rejected -> 400
        const pdfForm = new FormData();
        pdfForm.append("file", new File([strToU8("%PDF-1.4")], "sample.pdf", { type: "application/pdf" }));
        pdfForm.append("title", "PDF Doc");
        pdfForm.append("kind", "CORPUS");
        const pdfRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents/import", {
                method: "POST",
                headers,
                body: pdfForm,
            }),
            env,
        );
        expect(pdfRes.status).toBe(400);

        // Fake .docx -> 400
        const fakeDocxForm = new FormData();
        fakeDocxForm.append("file", new File([strToU8("not zip bytes")], "fake.docx"));
        fakeDocxForm.append("title", "Fake DOCX");
        fakeDocxForm.append("kind", "DRAFT");
        const fakeRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents/import", {
                method: "POST",
                headers,
                body: fakeDocxForm,
            }),
            env,
        );
        expect(fakeRes.status).toBe(400);

        // > 5 MB upload -> 413
        const bigForm = new FormData();
        bigForm.append("file", new File([new Uint8Array(MAX_UPLOAD_FILE_BYTES + 1)], "big.txt"));
        bigForm.append("title", "Huge TXT");
        bigForm.append("kind", "DRAFT");
        const bigRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents/import", {
                method: "POST",
                headers,
                body: bigForm,
            }),
            env,
        );
        expect(bigRes.status).toBe(413);

        // Empty .txt -> 400
        const emptyForm = new FormData();
        emptyForm.append("file", new File([strToU8("   \n  ")], "empty.txt"));
        emptyForm.append("title", "Empty TXT");
        emptyForm.append("kind", "DRAFT");
        const emptyRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents/import", {
                method: "POST",
                headers,
                body: emptyForm,
            }),
            env,
        );
        expect(emptyRes.status).toBe(400);

        // Valid .docx -> 201
        const validXml = `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Điều 1. Hợp lệ</w:t></w:r></w:p></w:body></w:document>`;
        const okForm = new FormData();
        okForm.append("file", new File([new Uint8Array(zipSync({ "word/document.xml": strToU8(validXml) }))], "ok.docx"));
        okForm.append("title", "Valid DOCX");
        okForm.append("kind", "CORPUS");
        const okRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents/import", {
                method: "POST",
                headers,
                body: okForm,
            }),
            env,
        );
        expect(okRes.status).toBe(201);
    });

    test("enforces .strict() schemas, UUID :id params, Idempotency-Key, versioning, soft-delete, and outline?version=N", async () => {
        const app = createApp();
        const env = makeEnv();
        const { headers } = await setupAuthAndWorkspace(app, env);

        // Strict create rejects unknown field
        const strictCreate = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents", {
                method: "POST",
                headers: { ...headers, "content-type": "application/json" },
                body: JSON.stringify({
                    title: "Doc",
                    kind: "DRAFT",
                    content: "Điều 1. Test",
                    unexpected_field: true,
                }),
            }),
            env,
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
            const res = await app.fetch(
                new Request(`http://localhost:8080/api/v1/documents/not-a-uuid${suffix}`, {
                    method,
                    headers: method === "PUT" ? { ...headers, "content-type": "application/json" } : headers,
                    body: method === "PUT" ? JSON.stringify({ title: "X" }) : undefined,
                }),
                env,
            );
            expect(res.status).toBe(400);
        }

        // Idempotency replay (201) & conflict (409)
        const payload = {
            title: "Idem Doc",
            kind: "DRAFT",
            content: "Điều 1. Khởi tạo",
        };
        const create1 = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents", {
                method: "POST",
                headers: { ...headers, "content-type": "application/json", "idempotency-key": "k-14" },
                body: JSON.stringify(payload),
            }),
            env,
        );
        expect(create1.status).toBe(201);
        const doc1 = (await create1.json()) as { id: string; version: number };

        const replay = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents", {
                method: "POST",
                headers: { ...headers, "content-type": "application/json", "idempotency-key": "k-14" },
                body: JSON.stringify(payload),
            }),
            env,
        );
        expect(replay.status).toBe(201);
        expect(((await replay.json()) as { id: string }).id).toBe(doc1.id);

        const conflict = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents", {
                method: "POST",
                headers: { ...headers, "content-type": "application/json", "idempotency-key": "k-14" },
                body: JSON.stringify({ ...payload, title: "Different Title" }),
            }),
            env,
        );
        expect(conflict.status).toBe(409);

        // Strict update rejects unknown field
        const strictUpdate = await app.fetch(
            new Request(`http://localhost:8080/api/v1/documents/${doc1.id}`, {
                method: "PUT",
                headers: { ...headers, "content-type": "application/json" },
                body: JSON.stringify({ title: "Updated", extra: 123 }),
            }),
            env,
        );
        expect(strictUpdate.status).toBe(400);

        // Update increments version v1 -> v2
        const updateRes = await app.fetch(
            new Request(`http://localhost:8080/api/v1/documents/${doc1.id}`, {
                method: "PUT",
                headers: { ...headers, "content-type": "application/json" },
                body: JSON.stringify({ content: "Điều 1. Cập nhật v2", change_note: "v2" }),
            }),
            env,
        );
        expect(updateRes.status).toBe(200);
        expect(((await updateRes.json()) as { version: number }).version).toBe(2);

        // Outline version validation: invalid -> 400, missing -> 404, valid -> 200
        for (const badVer of ["0", "-1", "abc", "1.5", ""]) {
            const res = await app.fetch(
                new Request(`http://localhost:8080/api/v1/documents/${doc1.id}/outline?version=${badVer}`, { headers }),
                env,
            );
            expect(res.status).toBe(400);
        }
        const missingVer = await app.fetch(
            new Request(`http://localhost:8080/api/v1/documents/${doc1.id}/outline?version=99`, { headers }),
            env,
        );
        expect(missingVer.status).toBe(404);

        const v1Outline = await app.fetch(
            new Request(`http://localhost:8080/api/v1/documents/${doc1.id}/outline?version=1`, { headers }),
            env,
        );
        expect(v1Outline.status).toBe(200);
        expect(((await v1Outline.json()) as { version: number }).version).toBe(1);

        // Soft delete -> subsequent GET returns 404
        const delRes = await app.fetch(
            new Request(`http://localhost:8080/api/v1/documents/${doc1.id}`, {
                method: "DELETE",
                headers,
            }),
            env,
        );
        expect(delRes.status).toBe(200);

        const afterDel = await app.fetch(
            new Request(`http://localhost:8080/api/v1/documents/${doc1.id}`, { headers }),
            env,
        );
        expect(afterDel.status).toBe(404);
    });
});
