import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createZipArchive } from "./engine/zip";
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
            SERVICE_NAME: "library-service",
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
        const zipBytes = createZipArchive([{ path: "word/document.xml", content: docxXml }]);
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
});
