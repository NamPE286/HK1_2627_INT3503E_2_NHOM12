import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { describe, expect, test } from "bun:test";
import yaml from "js-yaml";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createGatewayApp } from "../services/gateway/src/index";
import { createIdentityApp } from "../services/identity-service/src/index";
import { createLibraryApp } from "../services/library-service/src/index";
import { createMemoryKv, createNoopQueue, createTestD1 } from "./helpers/cf-mocks";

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
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);

    // Register all schemas under their #/components/schemas/<Name> pointers
    const rootSchema = {
        $id: "https://lexide.local/gateway.yaml",
        components: doc.components ?? { schemas: {} },
    };
    ajv.addSchema(rootSchema);
    const cache = new Map<string, ReturnType<typeof ajv.compile>>();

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

        const cacheKey = `${method}:${pathKey}:${statusCode}`;
        let validate = cache.get(cacheKey);
        if (!validate) {
            validate = ajv.compile({
                $id: `validate:${cacheKey}`,
                ...schema,
                components: doc.components,
            });
            cache.set(cacheKey, validate);
        }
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

    test("real responses across gateway -> identity -> library strictly conform to gateway.yaml", async () => {
        const identityApp = createIdentityApp();
        const identityEnv = {
            IDENTITY_DB: createTestD1(readFileSync(join(rootDir, "services/identity-service/migrations/0001_init.sql"), "utf8")),
            IDENTITY_KV: createMemoryKv(),
            WORKSPACE_EVENTS_QUEUE: createNoopQueue() as unknown as Queue<never>,
        };

        const libraryApp = createLibraryApp();
        const libraryEnv = {
            LIBRARY_DB: createTestD1(readFileSync(join(rootDir, "services/library-service/migrations/0001_init.sql"), "utf8")),
            DOCUMENT_EVENTS_QUEUE: createNoopQueue() as unknown as Queue<never>,
        };

        const gatewayApp = createGatewayApp();
        const gatewayEnv = {
            GATEWAY_KV: createMemoryKv(),
            RATE_LIMITER: { async limit() { return { success: true }; } },
            IDENTITY: { fetch: (req: RequestInfo | URL, init?: RequestInit) => identityApp.fetch(new Request(req, init), identityEnv) } as unknown as Fetcher,
            LIBRARY: { fetch: (req: RequestInfo | URL, init?: RequestInit) => libraryApp.fetch(new Request(req, init), libraryEnv) } as unknown as Fetcher,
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

        // 7. GET /api/v1/documents (200)
        const listRes = await gatewayApp.fetch(new Request("http://localhost:8080/api/v1/documents", {
            headers: {
                authorization: `Bearer ${loginBody.access_token}`,
                "x-workspace-id": wsBody.id,
            },
        }), gatewayEnv);
        expect(listRes.status).toBe(200);
        assertMatches("/api/v1/documents", "get", "200", "application/json", await listRes.json());

        // 8. Unauthorized 401 RFC 9457 ProblemDetails
        const unauthRes = await gatewayApp.fetch(new Request("http://localhost:8080/api/v1/documents"), gatewayEnv);
        expect(unauthRes.status).toBe(401);
        assertMatches("/api/v1/documents", "get", "401", "application/problem+json", await unauthRes.json());
    });
});
