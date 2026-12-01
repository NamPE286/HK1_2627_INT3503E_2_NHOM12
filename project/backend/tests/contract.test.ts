import Ajv from "ajv";
import addFormats from "ajv-formats";
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import yaml from "js-yaml";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createOrchestratorApp } from "../services/analysis-orchestrator/src/index";
import { createGatewayApp } from "../services/gateway/src/index";
import { createIdentityApp } from "../services/identity-service/src/index";
import { createLibraryApp } from "../services/library-service/src/index";
import { createRuleEngineApp } from "../services/rule-engine-service/src/index";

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
        async dump() { return new ArrayBuffer(0); },
        async exec(query: string) { db.exec(query); return { count: 1, duration: 0 }; },
        withSession() { throw new Error("not implemented"); },
    } as unknown as D1Database;
}

function createMemoryKv(): KVNamespace {
    const store = new Map<string, string>();
    return {
        async get(key: string, type?: string) {
            const raw = store.get(key) ?? null;
            if (raw === null) {
                return null;
            }
            return type === "json" ? JSON.parse(raw) : raw;
        },
        async put(key: string, value: string) { store.set(key, value); },
        async delete(key: string) { store.delete(key); },
        async list() { return { keys: [], list_complete: true, cacheStatus: null }; },
        async getWithMetadata() { return { value: null, metadata: null, cacheStatus: null }; },
    } as unknown as KVNamespace;
}

interface OpenApiResponseSpec {
    $ref?: string;
    content?: Record<string, { schema?: Record<string, unknown> }>;
}

interface OpenApiDoc {
    paths: Record<string, Record<string, {
        responses: Record<string, OpenApiResponseSpec>;
    }>>;
    components?: {
        schemas?: Record<string, Record<string, unknown>>;
        responses?: Record<string, OpenApiResponseSpec>;
    };
}

function createOpenApiValidator(specPath: string) {
    const doc = yaml.load(readFileSync(specPath, "utf8")) as OpenApiDoc;
    const ajv = new Ajv({ allErrors: true, strict: false });
    addFormats(ajv);

    // Register all schemas under their #/components/schemas/<Name> pointers
    const rootSchema = {
        $id: "https://lexide.local/gateway.yaml",
        components: doc.components ?? { schemas: {} },
    };
    ajv.addSchema(rootSchema);

    return function assertResponseMatchesContract(
        pathKey: string,
        method: string,
        statusCode: string,
        contentType: string,
        payload: unknown,
    ): void {
        const op = doc.paths[pathKey]?.[method.toLowerCase()];
        expect(op).toBeDefined();
        let responseSpec = op.responses[statusCode];
        expect(responseSpec).toBeDefined();
        if (responseSpec.$ref && responseSpec.$ref.startsWith("#/components/responses/")) {
            const refKey = responseSpec.$ref.slice("#/components/responses/".length);
            responseSpec = doc.components?.responses?.[refKey] as OpenApiResponseSpec;
            expect(responseSpec).toBeDefined();
        }
        const schema = responseSpec.content?.[contentType]?.schema;
        expect(schema).toBeDefined();

        const validate = ajv.compile({
            $id: `validate:${method}:${pathKey}:${statusCode}:${Math.random()}`,
            ...schema,
            components: doc.components,
        });
        const valid = validate(payload);
        if (!valid) {
            throw new Error(
                `Contract violation on ${method.toUpperCase()} ${pathKey} (${statusCode}): ${JSON.stringify(validate.errors, null, 2)}`,
            );
        }
        expect(valid).toBe(true);
    };
}

describe("OpenAPI 3.1 contract conformance tests (AJV validator against contracts/openapi/gateway.yaml)", () => {
    const rootDir = join(import.meta.dir, "..");
    const assertMatches = createOpenApiValidator(join(rootDir, "contracts/openapi/gateway.yaml"));

    test("real responses across gateway -> identity -> library -> rule-engine -> orchestrator strictly conform to gateway.yaml", async () => {
        const identityApp = createIdentityApp();
        const identityEnv = {
            IDENTITY_DB: createTestD1(readFileSync(join(rootDir, "services/identity-service/migrations/0001_init.sql"), "utf8")),
            IDENTITY_KV: createMemoryKv(),
            WORKSPACE_EVENTS_QUEUE: { async send() {}, async sendBatch() {} } as unknown as Queue<never>,
        };

        const libraryApp = createLibraryApp();
        const libraryEnv = {
            LIBRARY_DB: createTestD1(readFileSync(join(rootDir, "services/library-service/migrations/0001_init.sql"), "utf8")),
            DOCUMENT_EVENTS_QUEUE: { async send() {}, async sendBatch() {} } as unknown as Queue<never>,
        };

        const ruleEngineApp = createRuleEngineApp();
        const ruleEngineEnv = {
            CORPUS_CACHE: createMemoryKv(),
            LIBRARY: { fetch: (req: RequestInfo | URL, init?: RequestInit) => libraryApp.fetch(new Request(req, init), libraryEnv) } as unknown as Fetcher,
            ANALYSIS_RESULTS_QUEUE: { async send() {}, async sendBatch() {} } as unknown as Queue<never>,
        };

        const orchestratorApp = createOrchestratorApp();
        const orchestratorEnv = {
            ANALYSIS_DB: createTestD1(readFileSync(join(rootDir, "services/analysis-orchestrator/migrations/0001_init.sql"), "utf8")),
            RULE_ENGINE: { fetch: (req: RequestInfo | URL, init?: RequestInit) => ruleEngineApp.fetch(new Request(req, init), ruleEngineEnv) } as unknown as Fetcher,
            LIBRARY: { fetch: (req: RequestInfo | URL, init?: RequestInit) => libraryApp.fetch(new Request(req, init), libraryEnv) } as unknown as Fetcher,
            ANALYSIS_REQUESTED_QUEUE: { async send() {}, async sendBatch() {} } as unknown as Queue<never>,
            ANALYSIS_COMPLETED_QUEUE: { async send() {}, async sendBatch() {} } as unknown as Queue<never>,
        };

        const gatewayApp = createGatewayApp();
        const gatewayEnv = {
            RATE_LIMIT_MAX_PER_MIN: "500",
            GATEWAY_KV: createMemoryKv(),
            IDENTITY: { fetch: (req: RequestInfo | URL, init?: RequestInit) => identityApp.fetch(new Request(req, init), identityEnv) } as unknown as Fetcher,
            LIBRARY: { fetch: (req: RequestInfo | URL, init?: RequestInit) => libraryApp.fetch(new Request(req, init), libraryEnv) } as unknown as Fetcher,
            ORCHESTRATOR: { fetch: (req: RequestInfo | URL, init?: RequestInit) => orchestratorApp.fetch(new Request(req, init), orchestratorEnv) } as unknown as Fetcher,
        };

        // 1. GET /healthz
        const hRes = await gatewayApp.fetch(new Request("http://localhost:8080/healthz"), gatewayEnv);
        expect(hRes.status).toBe(200);
        assertMatches("/healthz", "get", "200", "application/json", await hRes.json());

        // 2. GET /.well-known/jwks.json
        const jwksRes = await gatewayApp.fetch(new Request("http://localhost:8080/.well-known/jwks.json"), gatewayEnv);
        expect(jwksRes.status).toBe(200);
        assertMatches("/.well-known/jwks.json", "get", "200", "application/json", await jwksRes.json());

        // 3. POST /api/v1/auth/register (201)
        const regRes = await gatewayApp.fetch(new Request("http://localhost:8080/api/v1/auth/register", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email: "contract@lexide.vn", password: "Password123!", full_name: "Contract Tester" }),
        }), gatewayEnv);
        expect(regRes.status).toBe(201);
        assertMatches("/api/v1/auth/register", "post", "201", "application/json", await regRes.json());

        // 4. POST /api/v1/auth/login (200)
        const loginRes = await gatewayApp.fetch(new Request("http://localhost:8080/api/v1/auth/login", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email: "contract@lexide.vn", password: "Password123!" }),
        }), gatewayEnv);
        expect(loginRes.status).toBe(200);
        const loginBody = (await loginRes.json()) as { access_token: string };
        assertMatches("/api/v1/auth/login", "post", "200", "application/json", loginBody);

        // 5. POST /api/v1/workspaces (201)
        const wsRes = await gatewayApp.fetch(new Request("http://localhost:8080/api/v1/workspaces", {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${loginBody.access_token}` },
            body: JSON.stringify({ name: "Contract Workspace" }),
        }), gatewayEnv);
        expect(wsRes.status).toBe(201);
        const wsBody = (await wsRes.json()) as { id: string };
        assertMatches("/api/v1/workspaces", "post", "201", "application/json", wsBody);

        // 6. POST /api/v1/documents (201)
        const docRes = await gatewayApp.fetch(new Request("http://localhost:8080/api/v1/documents", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                authorization: `Bearer ${loginBody.access_token}`,
                "x-workspace-id": wsBody.id,
            },
            body: JSON.stringify({
                title: "Dự thảo hợp đồng",
                kind: "DRAFT",
                content: "Điều 1. Xử phạt\n1. Phạt tiền từ 6 triệu đồng đến 4 triệu đồng đối với hành vi vi phạm Điều 99.",
            }),
        }), gatewayEnv);
        expect(docRes.status).toBe(201);
        const docBody = (await docRes.json()) as { id: string; version: number };
        assertMatches("/api/v1/documents", "post", "201", "application/json", docBody);

        // 7. POST /api/v1/lint (201)
        const lintRes = await gatewayApp.fetch(new Request("http://localhost:8080/api/v1/lint", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                authorization: `Bearer ${loginBody.access_token}`,
                "x-workspace-id": wsBody.id,
                "idempotency-key": "contract-lint-001",
            },
            body: JSON.stringify({ document_id: docBody.id, version: docBody.version }),
        }), gatewayEnv);
        expect(lintRes.status).toBe(201);
        const lintBody = (await lintRes.json()) as { run_id: string };
        assertMatches("/api/v1/lint", "post", "201", "application/json", lintBody);

        // 8. GET /api/v1/lint/runs (200)
        const runsRes = await gatewayApp.fetch(new Request("http://localhost:8080/api/v1/lint/runs", {
            headers: {
                authorization: `Bearer ${loginBody.access_token}`,
                "x-workspace-id": wsBody.id,
            },
        }), gatewayEnv);
        expect(runsRes.status).toBe(200);
        assertMatches("/api/v1/lint/runs", "get", "200", "application/json", await runsRes.json());

        // 9. Unauthorized 401 RFC 9457 ProblemDetails
        const unauthRes = await gatewayApp.fetch(new Request("http://localhost:8080/api/v1/lint/runs"), gatewayEnv);
        expect(unauthRes.status).toBe(401);
        assertMatches("/api/v1/lint/runs", "get", "401", "application/problem+json", await unauthRes.json());
    });
});
