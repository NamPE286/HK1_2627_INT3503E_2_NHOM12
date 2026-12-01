import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { createLibraryApp, type Env } from "./index";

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

describe("library-service", () => {
    const migrationSql = readFileSync(join(import.meta.dir, "../migrations/0001_init.sql"), "utf8");
    const wsId = "11111111-1111-4111-8111-111111111111";

    function setup(): { app: ReturnType<typeof createLibraryApp>; env: Env; events: Array<{ event_type: string }> } {
        const events: Array<{ event_type: string }> = [];
        const env: Env = {
            LIBRARY_DB: createTestD1(migrationSql),
            DOCUMENT_EVENTS_QUEUE: {
                async send(msg: { event_type: string }) {
                    events.push(msg);
                },
                async sendBatch() {},
            } as unknown as Queue<never>,
        };
        return { app: createLibraryApp(), env, events };
    }

    test("CRUD documents, increment versions, parse outline, and emit outbox events", async () => {
        const { app, env, events } = setup();

        const createRes = await app.fetch(
            new Request("http://local/api/v1/documents", {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    "x-workspace-id": wsId,
                },
                body: JSON.stringify({
                    title: "Luật Giao thông 2024",
                    kind: "CORPUS",
                    doc_number: "36/2024/QH15",
                    content: "Chương I\nQUY ĐỊNH CHUNG\nĐiều 1. Phạm vi điều chỉnh\n1. Luật này quy định về trật tự giao thông.\nĐiều 2. Đối tượng áp dụng\n1. Áp dụng với mọi tổ chức, cá nhân.",
                }),
            }),
            env,
        );
        expect(createRes.status).toBe(201);
        const doc = (await createRes.json()) as { id: string; version: number; article_count: number; outline: unknown[] };
        expect(doc.version).toBe(1);
        expect(doc.article_count).toBe(2);
        expect(doc.outline.length).toBeGreaterThan(0);
        expect(events.map((e) => e.event_type)).toEqual(["document.created"]);

        const updateRes = await app.fetch(
            new Request(`http://local/api/v1/documents/${doc.id}`, {
                method: "PUT",
                headers: { "content-type": "application/json", "x-workspace-id": wsId },
                body: JSON.stringify({
                    content: "Điều 1. Phạm vi điều chỉnh\n1. Đã cập nhật.\nĐiều 2. Đối tượng\n1. Cập nhật.\nĐiều 3. Hiệu lực\n1. Có hiệu lực ngay.",
                    change_note: "Bổ sung Điều 3",
                }),
            }),
            env,
        );
        expect(updateRes.status).toBe(200);
        const updated = (await updateRes.json()) as { version: number; article_count: number };
        expect(updated.version).toBe(2);
        expect(updated.article_count).toBe(3);
        expect(events.map((e) => e.event_type)).toEqual(["document.created", "document.updated"]);

        const versRes = await app.fetch(
            new Request(`http://local/api/v1/documents/${doc.id}/versions`, {
                headers: { "x-workspace-id": wsId },
            }),
            env,
        );
        expect(versRes.status).toBe(200);
        const vers = (await versRes.json()) as { items: Array<{ version: number }> };
        expect(vers.items.map((v) => v.version)).toEqual([2, 1]);

        const corpusRes = await app.fetch(
            new Request(`http://local/internal/v1/workspaces/${wsId}/corpus`),
            env,
        );
        expect(corpusRes.status).toBe(200);
        const corpus = (await corpusRes.json()) as { documents: Array<{ id: string }> };
        expect(corpus.documents.length).toBe(1);
    });

    test("imports .docx file and parses articles", async () => {
        const { app, env } = setup();
        const docxXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Điều 1. Quy định chung</w:t></w:r></w:p>
    <w:p><w:r><w:t>1. Phạt tiền từ 4.000.000 đồng đến 6.000.000 đồng đối với hành vi vi phạm.</w:t></w:r></w:p>
  </w:body>
</w:document>`;
        const zipBytes = new Uint8Array(zipSync({ "word/document.xml": strToU8(docxXml) }));
        const form = new FormData();
        form.append("title", "Dự thảo nhập từ DOCX");
        form.append("kind", "DRAFT");
        form.append("file", new File([zipBytes], "draft.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));

        const res = await app.fetch(
            new Request("http://local/api/v1/documents/import", {
                method: "POST",
                headers: { "x-workspace-id": wsId },
                body: form,
            }),
            env,
        );
        expect(res.status).toBe(201);
        const doc = (await res.json()) as { article_count: number; content: string };
        expect(doc.article_count).toBe(1);
        expect(doc.content).toContain("Phạt tiền từ 4.000.000 đồng đến 6.000.000 đồng");
    });

    test("parses CHAPTER/ARTICLE/CLAUSE/POINT outline numbers and titles", async () => {
        const { app, env } = setup();
        const res = await app.fetch(
            new Request("http://local/api/v1/documents", {
                method: "POST",
                headers: { "content-type": "application/json", "x-workspace-id": wsId },
                body: JSON.stringify({
                    title: "Văn bản mẫu",
                    kind: "CORPUS",
                    content: "Chương I\nQUY ĐỊNH CHUNG\nĐiều 1. Phạm vi\n1. Khoản một\na) Điểm a",
                }),
            }),
            env,
        );
        expect(res.status).toBe(201);
        const doc = (await res.json()) as {
            outline: Array<{
                type: string;
                number: string;
                title: string;
                children: Array<{
                    kind: string;
                    number: string;
                    title: string;
                    children: Array<{
                        kind: string;
                        number: string;
                        children: Array<{ kind: string; number: string }>;
                    }>;
                }>;
            }>;
        };
        expect(doc.outline[0]!.kind).toBe("CHAPTER");
        expect(doc.outline[0]!.number).toBe("I");
        expect(doc.outline[0]!.title).toBe("QUY ĐỊNH CHUNG");
        const art = doc.outline[0]!.children[0]!;
        expect(art.kind).toBe("ARTICLE");
        expect(art.number).toBe("1");
        expect(art.title).toBe("Phạm vi");
        const clause = art.children[0]!;
        expect(clause.kind).toBe("CLAUSE");
        expect(clause.number).toBe("1");
        expect(clause.children[0]!.kind).toBe("POINT");
        expect(clause.children[0]!.number).toBe("a");
    });

    test("handles DOCX <w:br/> and XML entities safely", async () => {
        const { app, env } = setup();
        const docxXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Điều 1. Giá trị &amp;lt; 100</w:t><w:br/><w:t>1. Dòng mới</w:t></w:r></w:p>
  </w:body>
</w:document>`;
        const zipBytes = new Uint8Array(zipSync({ "word/document.xml": strToU8(docxXml) }));
        const form = new FormData();
        form.append("title", "DOCX Entities");
        form.append("kind", "DRAFT");
        form.append("file", new File([zipBytes], "entities.docx"));

        const res = await app.fetch(
            new Request("http://local/api/v1/documents/import", {
                method: "POST",
                headers: { "x-workspace-id": wsId },
                body: form,
            }),
            env,
        );
        expect(res.status).toBe(201);
        const doc = (await res.json()) as { content: string };
        expect(doc.content).toContain("Điều 1. Giá trị &lt; 100\n1. Dòng mới");
    });

    test("supports idempotency replay and 409 conflict", async () => {
        const { app, env } = setup();
        const payload = { title: "Idem Doc", kind: "CORPUS", content: "Điều 1. Nội dung" };
        const first = await app.fetch(
            new Request("http://local/api/v1/documents", {
                method: "POST",
                headers: { "content-type": "application/json", "x-workspace-id": wsId, "idempotency-key": "k-1" },
                body: JSON.stringify(payload),
            }),
            env,
        );
        expect(first.status).toBe(201);
        const firstBody = (await first.json()) as { id: string };

        const replay = await app.fetch(
            new Request("http://local/api/v1/documents", {
                method: "POST",
                headers: { "content-type": "application/json", "x-workspace-id": wsId, "idempotency-key": "k-1" },
                body: JSON.stringify(payload),
            }),
            env,
        );
        expect(replay.status).toBe(201);
        expect(((await replay.json()) as { id: string }).id).toBe(firstBody.id);

        const conflict = await app.fetch(
            new Request("http://local/api/v1/documents", {
                method: "POST",
                headers: { "content-type": "application/json", "x-workspace-id": wsId, "idempotency-key": "k-1" },
                body: JSON.stringify({ ...payload, title: "Different Title" }),
            }),
            env,
        );
        expect(conflict.status).toBe(409);
    });

    test("returns 400 on Zod validation failure", async () => {
        const { app, env } = setup();
        const res = await app.fetch(
            new Request("http://local/api/v1/documents", {
                method: "POST",
                headers: { "content-type": "application/json", "x-workspace-id": wsId },
                body: JSON.stringify({ title: "", kind: "INVALID", content: "" }),
            }),
            env,
        );
        expect(res.status).toBe(400);
    });
});
