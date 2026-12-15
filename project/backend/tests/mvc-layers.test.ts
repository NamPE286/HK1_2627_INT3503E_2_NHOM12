import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createDocumentWithVersion, findDocumentById, listDocuments, type DocumentRow } from "../src/models/document.model";
import { createUser, findUserByEmail, findUserById } from "../src/models/user.model";
import { createWorkspaceWithOwner, findMembership } from "../src/models/workspace.model";
import { formatUserProfile } from "../src/views/auth.view";
import { formatDocument, formatDocumentSummary } from "../src/views/document.view";
import { createTestD1 } from "./helpers/cf-mocks";

const srcRoot = join(import.meta.dir, "../src");
const migrationSql = readFileSync(join(import.meta.dir, "../migrations/0001_init.sql"), "utf8");

function walkTsFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
            out.push(...walkTsFiles(full));
        } else if (full.endsWith(".ts")) {
            out.push(full);
        }
    }
    return out;
}

describe("MVC architecture boundaries", () => {
    test("only src/models/*.ts may call .prepare(", () => {
        const files = walkTsFiles(srcRoot);
        for (const file of files) {
            const rel = file.slice(srcRoot.length + 1);
            const content = readFileSync(file, "utf8");
            if (rel.startsWith("models/")) {
                continue;
            }
            expect(content).not.toContain(".prepare(");
        }
    });

    test("models/ and lib/ have zero Hono or View imports", () => {
        for (const dir of ["models", "lib"]) {
            for (const file of walkTsFiles(join(srcRoot, dir))) {
                const content = readFileSync(file, "utf8");
                expect(content).not.toMatch(/from\s+["']hono/);
                expect(content).not.toMatch(/from\s+["']\.\.\/views/);
            }
        }
    });

    test("views/ have zero runtime Model imports and zero .prepare(", () => {
        for (const file of walkTsFiles(join(srcRoot, "views"))) {
            const content = readFileSync(file, "utf8");
            expect(content).not.toContain(".prepare(");
            const lines = content.split("\n").filter((l) => l.includes("../models"));
            for (const line of lines) {
                expect(line.trim()).toMatch(/^import\s+type\b/);
            }
        }
    });

    test("project uses strictly 1 D1 database instance (lexide-backend-db)", () => {
        const backendConfig = JSON.parse(
            readFileSync(join(import.meta.dir, "../wrangler.jsonc"), "utf8"),
        ) as {
            d1_databases?: Array<{ binding?: string; database_name?: string; database_id?: string }>;
        };
        const frontendConfig = JSON.parse(
            readFileSync(join(import.meta.dir, "../../frontend/wrangler.jsonc"), "utf8"),
        ) as {
            d1_databases?: unknown[];
        };

        expect(Array.isArray(backendConfig.d1_databases)).toBe(true);
        expect(backendConfig.d1_databases).toHaveLength(1);
        const db = backendConfig.d1_databases![0]!;
        expect(db.binding).toBe("DB");
        expect(db.database_name).toBe("lexide-backend-db");
        expect(db.database_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
        expect(db.database_id).not.toBe("00000000-0000-0000-0000-000000000000");

        expect(frontendConfig.d1_databases ?? []).toHaveLength(0);
    });
});

describe("MVC Model & View unit tests", () => {
    test("UserModel & AuthView strip sensitive columns", async () => {
        const db = createTestD1(migrationSql);
        const now = new Date().toISOString();
        await createUser(db, {
            id: "user-1",
            email: "mvc@lexide.vn",
            password_hash: "secret-hash",
            password_salt: "secret-salt",
            full_name: "MVC Tester",
            role: "DRAFTER",
            created_at: now,
        });

        const fullRow = await findUserByEmail(db, "mvc@lexide.vn");
        expect(fullRow?.password_hash).toBe("secret-hash");

        const publicRow = await findUserById(db, "user-1");
        expect(publicRow).not.toBeNull();
        const dto = formatUserProfile(publicRow!);
        expect(dto).toEqual({
            id: "user-1",
            email: "mvc@lexide.vn",
            full_name: "MVC Tester",
            role: "DRAFTER",
            created_at: now,
        });
        expect("password_hash" in dto).toBe(false);
        expect("password_salt" in dto).toBe(false);
    });

    test("WorkspaceModel & DocumentModel + DocumentView serialize summaries vs details", async () => {
        const db = createTestD1(migrationSql);
        const now = new Date().toISOString();
        await createUser(db, {
            id: "u1",
            email: "owner@lexide.vn",
            password_hash: "h",
            password_salt: "s",
            full_name: "Owner",
            role: "DRAFTER",
            created_at: now,
        });
        await createWorkspaceWithOwner(db, {
            id: "ws-1",
            name: "WS",
            owner_user_id: "u1",
            created_at: now,
        });

        const membership = await findMembership(db, "ws-1", "u1");
        expect(membership).toEqual({ allowed: true, role: "OWNER" });

        const docRow: DocumentRow = {
            id: "doc-1",
            workspace_id: "ws-1",
            title: "Luật mẫu",
            kind: "DRAFT",
            doc_number: null,
            doc_type: null,
            issuing_body: null,
            version: 1,
            content: "Điều 1. Quy định",
            content_hash: "abc",
            article_count: 1,
            clause_count: 0,
            point_count: 0,
            outline_json: JSON.stringify([{ kind: "ARTICLE", number: "1", title: "Quy định", start_line: 1, end_line: 1, children: [] }]),
            deleted_at: null,
            created_at: now,
            updated_at: now,
        };
        await createDocumentWithVersion(db, docRow);

        const found = await findDocumentById(db, "ws-1", "doc-1");
        expect(found).not.toBeNull();

        const summary = formatDocumentSummary(found!);
        expect("content" in summary).toBe(false);
        expect("outline" in summary).toBe(false);

        const detail = formatDocument(found!) as { content: string; outline: Array<{ kind: string }> };
        expect(detail.content).toBe("Điều 1. Quy định");
        expect(detail.outline[0]?.kind).toBe("ARTICLE");

        // Perf regression guard: the list query must not load the heavy content/outline columns.
        const listed = await listDocuments(db, "ws-1", { limit: 10 });
        expect(listed.rows).toHaveLength(1);
        expect("content" in listed.rows[0]!).toBe(false);
        expect("outline_json" in listed.rows[0]!).toBe(false);
    });
});
