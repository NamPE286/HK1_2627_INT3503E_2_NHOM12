import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import yaml from "js-yaml";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp } from "../src/index";
import { createMemoryKv, createTestD1 } from "./helpers/cf-mocks";

interface OpenApiMediaType {
    schema?: Record<string, unknown>;
    example?: unknown;
}

interface OpenApiResponseSpec {
    $ref?: string;
    content?: Record<string, OpenApiMediaType>;
}

interface OpenApiOperation {
    operationId?: string;
    "x-implementation-status"?: "implemented" | "planned-mvp";
    requestBody?: {
        content?: Record<string, OpenApiMediaType>;
    };
    responses: Record<string, OpenApiResponseSpec>;
}

interface OpenApiDoc {
    paths: Record<string, Record<string, OpenApiOperation>>;
    components?: {
        schemas?: Record<string, Record<string, unknown>>;
        responses?: Record<string, OpenApiResponseSpec>;
    };
}

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete"]);

function normalizePath(path: string): string {
    return path
        .replace(/\/+$/, "")
        .replace(/:[^/]+/g, "{param}")
        .replace(/\{[^}]+\}/g, "{param}") || "/";
}

function createOpenApiValidator(specPath: string) {
    const doc = yaml.load(readFileSync(specPath, "utf8")) as OpenApiDoc;
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);

    const rootSchema = {
        $id: "https://lexide.local/openapi.yaml",
        components: doc.components ?? { schemas: {} },
    };
    ajv.addSchema(rootSchema);
    const cache = new Map<string, ReturnType<typeof ajv.compile>>();

    function compileSchema(cacheKey: string, schema: Record<string, unknown>) {
        let validate = cache.get(cacheKey);
        if (!validate) {
            validate = ajv.compile({
                $id: `validate:${cacheKey}`,
                ...schema,
                components: doc.components,
            });
            cache.set(cacheKey, validate);
        }
        return validate;
    }

    function resolveResponseSpec(responseSpec: OpenApiResponseSpec): OpenApiResponseSpec {
        if (responseSpec.$ref && responseSpec.$ref.startsWith("#/components/responses/")) {
            const refKey = responseSpec.$ref.slice("#/components/responses/".length);
            const resolved = doc.components?.responses?.[refKey];
            expect(resolved).toBeDefined();
            return resolved!;
        }
        return responseSpec;
    }

    function assertResponseMatchesContract(
        pathKey: string,
        method: string,
        statusCode: string,
        contentType: string,
        payload: unknown,
    ): void {
        const op = doc.paths[pathKey]?.[method.toLowerCase()];
        expect(op).toBeDefined();
        const rawResponseSpec = op.responses[statusCode];
        expect(rawResponseSpec).toBeDefined();
        const responseSpec = resolveResponseSpec(rawResponseSpec);
        const schema = responseSpec.content?.[contentType]?.schema;
        expect(schema).toBeDefined();

        const validate = compileSchema(`${method}:${pathKey}:${statusCode}:${contentType}`, schema!);
        const valid = validate(payload);
        if (!valid) {
            throw new Error(
                `Contract violation on ${method.toUpperCase()} ${pathKey} (${statusCode}): ${JSON.stringify(validate.errors, null, 2)}`,
            );
        }
        expect(valid).toBe(true);
    }

    return { doc, compileSchema, resolveResponseSpec, assertResponseMatchesContract };
}

describe("OpenAPI 3.1 contract conformance tests (AJV validator against contracts/openapi.yaml)", () => {
    const rootDir = join(import.meta.dir, "..");
    const specPath = join(rootDir, "contracts/openapi.yaml");
    const { doc, compileSchema, resolveResponseSpec, assertResponseMatchesContract } = createOpenApiValidator(specPath);

    test("runtime Hono routes match implemented OpenAPI operations 1:1", () => {
        const app = createApp();
        const runtimeRoutes = new Set<string>();
        for (const r of app.routes) {
            const method = r.method.toLowerCase();
            if (!HTTP_METHODS.has(method)) continue;
            runtimeRoutes.add(`${method.toUpperCase()} ${normalizePath(r.path)}`);
        }

        const specImplemented = new Set<string>();
        const specPlanned = new Set<string>();
        for (const [pathKey, pathItem] of Object.entries(doc.paths)) {
            for (const [method, op] of Object.entries(pathItem)) {
                if (!HTTP_METHODS.has(method.toLowerCase())) continue;
                const key = `${method.toUpperCase()} ${normalizePath(pathKey)}`;
                if (op["x-implementation-status"] === "planned-mvp") {
                    specPlanned.add(key);
                } else {
                    specImplemented.add(key);
                }
            }
        }

        expect([...runtimeRoutes].sort()).toEqual([...specImplemented].sort());
        expect([...specPlanned]).toEqual(["POST /api/v1/documents/{param}/ai-review"]);
    });

    test("all OpenAPI request, response, and error examples conform to their JSON Schemas", () => {
        // Validate component error response examples
        for (const [respName, respSpec] of Object.entries(doc.components?.responses ?? {})) {
            for (const [mediaType, media] of Object.entries(respSpec.content ?? {})) {
                if (media.example !== undefined && media.schema) {
                    const validate = compileSchema(`component-resp:${respName}:${mediaType}`, media.schema);
                    if (!validate(media.example)) {
                        throw new Error(
                            `Invalid example on components.responses.${respName}: ${JSON.stringify(validate.errors, null, 2)}`,
                        );
                    }
                    expect(validate(media.example)).toBe(true);
                }
            }
        }

        // Validate every operation's requestBody and response examples
        for (const [pathKey, pathItem] of Object.entries(doc.paths)) {
            for (const [method, op] of Object.entries(pathItem)) {
                if (!HTTP_METHODS.has(method.toLowerCase())) continue;

                const reqJson = op.requestBody?.content?.["application/json"];
                if (reqJson?.example !== undefined && reqJson.schema) {
                    const validate = compileSchema(`req-ex:${method}:${pathKey}`, reqJson.schema);
                    if (!validate(reqJson.example)) {
                        throw new Error(
                            `Invalid request example on ${method.toUpperCase()} ${pathKey}: ${JSON.stringify(validate.errors, null, 2)}`,
                        );
                    }
                    expect(validate(reqJson.example)).toBe(true);
                }

                for (const [statusCode, rawResp] of Object.entries(op.responses)) {
                    const resp = resolveResponseSpec(rawResp);
                    for (const [mediaType, media] of Object.entries(resp.content ?? {})) {
                        if (media.example !== undefined && media.schema) {
                            const validate = compileSchema(`res-ex:${method}:${pathKey}:${statusCode}:${mediaType}`, media.schema);
                            if (!validate(media.example)) {
                                throw new Error(
                                    `Invalid response example on ${method.toUpperCase()} ${pathKey} (${statusCode}): ${JSON.stringify(validate.errors, null, 2)}`,
                                );
                            }
                            expect(validate(media.example)).toBe(true);
                        }
                    }
                }
            }
        }
    });

    test("all 22 implemented endpoints and error shapes conform to OpenAPI 3.1 schemas", async () => {
        const app = createApp();
        const env = {
            DB: createTestD1(readFileSync(join(rootDir, "migrations/0001_init.sql"), "utf8")),
            KV: createMemoryKv(),
            RATE_LIMITER: { async limit() { return { success: true }; } },
            FRONTEND_URL: "http://localhost:5173",
        };

        // 1. GET /
        const rootRes = await app.fetch(new Request("http://localhost:8080/"), env);
        expect(rootRes.status).toBe(200);
        assertResponseMatchesContract("/", "get", "200", "application/json", await rootRes.json());

        // 2. GET /healthz
        const hRes = await app.fetch(new Request("http://localhost:8080/healthz"), env);
        expect(hRes.status).toBe(200);
        assertResponseMatchesContract("/healthz", "get", "200", "application/json", await hRes.json());

        // 3. GET /ready
        const rRes = await app.fetch(new Request("http://localhost:8080/ready"), env);
        expect(rRes.status).toBe(200);
        assertResponseMatchesContract("/ready", "get", "200", "application/json", await rRes.json());

        // 4. GET /.well-known/jwks.json
        const jwksRes = await app.fetch(new Request("http://localhost:8080/.well-known/jwks.json"), env);
        expect(jwksRes.status).toBe(200);
        assertResponseMatchesContract("/.well-known/jwks.json", "get", "200", "application/json", await jwksRes.json());

        // 5. POST /api/v1/auth/register (201 + 400 validation + 409 conflict)
        const badRegRes = await app.fetch(new Request("http://localhost:8080/api/v1/auth/register", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email: "not-an-email", password: "123", full_name: "" }),
        }), env);
        expect(badRegRes.status).toBe(400);
        assertResponseMatchesContract("/api/v1/auth/register", "post", "400", "application/problem+json", await badRegRes.json());

        const regRes = await app.fetch(new Request("http://localhost:8080/api/v1/auth/register", {
            method: "POST",
            headers: { "content-type": "application/json", "idempotency-key": "contract-reg-1" },
            body: JSON.stringify({ email: "contract@lexide.vn", password: "Password123!", full_name: "Contract Tester" }),
        }), env);
        expect(regRes.status).toBe(201);
        assertResponseMatchesContract("/api/v1/auth/register", "post", "201", "application/json", await regRes.json());

        const dupRegRes = await app.fetch(new Request("http://localhost:8080/api/v1/auth/register", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email: "contract@lexide.vn", password: "Password123!", full_name: "Contract Tester" }),
        }), env);
        expect(dupRegRes.status).toBe(409);
        assertResponseMatchesContract("/api/v1/auth/register", "post", "409", "application/problem+json", await dupRegRes.json());

        // Register second user for workspace membership test
        const reg2Res = await app.fetch(new Request("http://localhost:8080/api/v1/auth/register", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email: "member@lexide.vn", password: "Password123!", full_name: "Member User" }),
        }), env);
        expect(reg2Res.status).toBe(201);

        // 6. POST /api/v1/auth/login (200)
        const loginRes = await app.fetch(new Request("http://localhost:8080/api/v1/auth/login", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email: "contract@lexide.vn", password: "Password123!" }),
        }), env);
        expect(loginRes.status).toBe(200);
        const loginBody = (await loginRes.json()) as { access_token: string; refresh_token: string };
        assertResponseMatchesContract("/api/v1/auth/login", "post", "200", "application/json", loginBody);

        // 7. POST /api/v1/auth/refresh (200)
        const refreshRes = await app.fetch(new Request("http://localhost:8080/api/v1/auth/refresh", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ refresh_token: loginBody.refresh_token }),
        }), env);
        expect(refreshRes.status).toBe(200);
        const refreshed = (await refreshRes.json()) as { access_token: string; refresh_token: string };
        assertResponseMatchesContract("/api/v1/auth/refresh", "post", "200", "application/json", refreshed);

        // 8. GET /api/v1/auth/me (200)
        const meRes = await app.fetch(new Request("http://localhost:8080/api/v1/auth/me", {
            headers: { authorization: `Bearer ${refreshed.access_token}` },
        }), env);
        expect(meRes.status).toBe(200);
        assertResponseMatchesContract("/api/v1/auth/me", "get", "200", "application/json", await meRes.json());

        // 9. POST /api/v1/workspaces (201)
        const wsRes = await app.fetch(new Request("http://localhost:8080/api/v1/workspaces", {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${refreshed.access_token}` },
            body: JSON.stringify({ name: "Contract Workspace" }),
        }), env);
        expect(wsRes.status).toBe(201);
        const wsBody = (await wsRes.json()) as { id: string };
        assertResponseMatchesContract("/api/v1/workspaces", "post", "201", "application/json", wsBody);

        // 10. GET /api/v1/workspaces (200 + 400 invalid limit)
        const wsListRes = await app.fetch(new Request("http://localhost:8080/api/v1/workspaces", {
            headers: { authorization: `Bearer ${refreshed.access_token}` },
        }), env);
        expect(wsListRes.status).toBe(200);
        assertResponseMatchesContract("/api/v1/workspaces", "get", "200", "application/json", await wsListRes.json());

        const wsBadQuery = await app.fetch(new Request("http://localhost:8080/api/v1/workspaces?limit=999", {
            headers: { authorization: `Bearer ${refreshed.access_token}` },
        }), env);
        expect(wsBadQuery.status).toBe(400);
        assertResponseMatchesContract("/api/v1/workspaces", "get", "400", "application/problem+json", await wsBadQuery.json());

        // 11. GET /api/v1/workspaces/{workspaceId} (200)
        const wsGetRes = await app.fetch(new Request(`http://localhost:8080/api/v1/workspaces/${wsBody.id}`, {
            headers: { authorization: `Bearer ${refreshed.access_token}` },
        }), env);
        expect(wsGetRes.status).toBe(200);
        assertResponseMatchesContract("/api/v1/workspaces/{workspaceId}", "get", "200", "application/json", await wsGetRes.json());

        // 12. POST /api/v1/workspaces/{workspaceId}/members (201)
        const addMemberRes = await app.fetch(new Request(`http://localhost:8080/api/v1/workspaces/${wsBody.id}/members`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${refreshed.access_token}` },
            body: JSON.stringify({ email: "member@lexide.vn", role: "EDITOR" }),
        }), env);
        expect(addMemberRes.status).toBe(201);
        assertResponseMatchesContract(
            "/api/v1/workspaces/{workspaceId}/members",
            "post",
            "201",
            "application/json",
            await addMemberRes.json(),
        );

        const wsHeaders = {
            authorization: `Bearer ${refreshed.access_token}`,
            "x-workspace-id": wsBody.id,
        };

        // 13. POST /api/v1/documents (201)
        const docRes = await app.fetch(new Request("http://localhost:8080/api/v1/documents", {
            method: "POST",
            headers: { ...wsHeaders, "content-type": "application/json" },
            body: JSON.stringify({
                title: "Dự thảo hợp đồng",
                kind: "DRAFT",
                content: "Điều 1. Xử phạt\n1. Phạt tiền từ 6 triệu đồng đến 4 triệu đồng đối với hành vi vi phạm Điều 99.",
            }),
        }), env);
        expect(docRes.status).toBe(201);
        const docBody = (await docRes.json()) as { id: string; version: number };
        assertResponseMatchesContract("/api/v1/documents", "post", "201", "application/json", docBody);

        // 14. POST /api/v1/documents/import (201)
        const docxXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
            <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
                <w:body><w:p><w:r><w:t>Điều 1. Nhập khẩu</w:t></w:r></w:p></w:body>
            </w:document>`;
        const form = new FormData();
        form.append("file", new File([new Uint8Array(zipSync({ "word/document.xml": strToU8(docxXml) }))], "doc.docx"));
        form.append("title", "Tệp nhập khẩu");
        form.append("kind", "CORPUS");
        const importRes = await app.fetch(new Request("http://localhost:8080/api/v1/documents/import", {
            method: "POST",
            headers: wsHeaders,
            body: form,
        }), env);
        expect(importRes.status).toBe(201);
        assertResponseMatchesContract("/api/v1/documents/import", "post", "201", "application/json", await importRes.json());

        // 15. GET /api/v1/documents (200)
        const listRes = await app.fetch(new Request("http://localhost:8080/api/v1/documents", { headers: wsHeaders }), env);
        expect(listRes.status).toBe(200);
        assertResponseMatchesContract("/api/v1/documents", "get", "200", "application/json", await listRes.json());

        // 15b. Error contract checks: 400 Bad Request (bad cursor), 415 Unsupported Media Type (import)
        const badCursorRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents?cursor=invalid-cursor", { headers: wsHeaders }),
            env,
        );
        expect(badCursorRes.status).toBe(400);
        assertResponseMatchesContract("/api/v1/documents", "get", "400", "application/problem+json", await badCursorRes.json());

        const wrongTypeImportRes = await app.fetch(
            new Request("http://localhost:8080/api/v1/documents/import", {
                method: "POST",
                headers: { ...wsHeaders, "content-type": "application/json" },
                body: JSON.stringify({ title: "X", kind: "DRAFT" }),
            }),
            env,
        );
        expect(wrongTypeImportRes.status).toBe(415);
        assertResponseMatchesContract(
            "/api/v1/documents/import",
            "post",
            "415",
            "application/problem+json",
            await wrongTypeImportRes.json(),
        );

        // 16. GET /api/v1/documents/{documentId} (200)
        const getDocRes = await app.fetch(new Request(`http://localhost:8080/api/v1/documents/${docBody.id}`, {
            headers: wsHeaders,
        }), env);
        expect(getDocRes.status).toBe(200);
        assertResponseMatchesContract("/api/v1/documents/{documentId}", "get", "200", "application/json", await getDocRes.json());

        // 17. PUT /api/v1/documents/{documentId} (200)
        const putDocRes = await app.fetch(new Request(`http://localhost:8080/api/v1/documents/${docBody.id}`, {
            method: "PUT",
            headers: { ...wsHeaders, "content-type": "application/json" },
            body: JSON.stringify({
                content: "Điều 1. Xử phạt\n1. Phạt tiền từ 4 triệu đồng đến 6 triệu đồng.",
                change_note: "Sửa mức phạt",
            }),
        }), env);
        expect(putDocRes.status).toBe(200);
        assertResponseMatchesContract("/api/v1/documents/{documentId}", "put", "200", "application/json", await putDocRes.json());

        // 18. GET /api/v1/documents/{documentId}/versions (200)
        const versionsRes = await app.fetch(new Request(`http://localhost:8080/api/v1/documents/${docBody.id}/versions`, {
            headers: wsHeaders,
        }), env);
        expect(versionsRes.status).toBe(200);
        assertResponseMatchesContract(
            "/api/v1/documents/{documentId}/versions",
            "get",
            "200",
            "application/json",
            await versionsRes.json(),
        );

        // 19. GET /api/v1/documents/{documentId}/outline (200 + 404 version-not-found)
        const outlineRes = await app.fetch(new Request(`http://localhost:8080/api/v1/documents/${docBody.id}/outline?version=1`, {
            headers: wsHeaders,
        }), env);
        expect(outlineRes.status).toBe(200);
        assertResponseMatchesContract(
            "/api/v1/documents/{documentId}/outline",
            "get",
            "200",
            "application/json",
            await outlineRes.json(),
        );

        const missingVerRes = await app.fetch(new Request(`http://localhost:8080/api/v1/documents/${docBody.id}/outline?version=99`, {
            headers: wsHeaders,
        }), env);
        expect(missingVerRes.status).toBe(404);
        assertResponseMatchesContract(
            "/api/v1/documents/{documentId}/outline",
            "get",
            "404",
            "application/problem+json",
            await missingVerRes.json(),
        );

        // 20. DELETE /api/v1/documents/{documentId} (200)
        const delDocRes = await app.fetch(new Request(`http://localhost:8080/api/v1/documents/${docBody.id}`, {
            method: "DELETE",
            headers: wsHeaders,
        }), env);
        expect(delDocRes.status).toBe(200);
        assertResponseMatchesContract("/api/v1/documents/{documentId}", "delete", "200", "application/json", await delDocRes.json());

        // 21. DELETE /api/v1/workspaces/{workspaceId} (204)
        const delWsRes = await app.fetch(new Request(`http://localhost:8080/api/v1/workspaces/${wsBody.id}`, {
            method: "DELETE",
            headers: { authorization: `Bearer ${refreshed.access_token}` },
        }), env);
        expect(delWsRes.status).toBe(204);

        // 22. POST /api/v1/auth/logout (204)
        const logoutRes = await app.fetch(new Request("http://localhost:8080/api/v1/auth/logout", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ refresh_token: refreshed.refresh_token }),
        }), env);
        expect(logoutRes.status).toBe(204);

        // Error contract checks: 401 Unauthorized, 403 Forbidden, 429 Rate Limited
        const unauthRes = await app.fetch(new Request("http://localhost:8080/api/v1/documents"), env);
        expect(unauthRes.status).toBe(401);
        assertResponseMatchesContract("/api/v1/documents", "get", "401", "application/problem+json", await unauthRes.json());

        const forbiddenRes = await app.fetch(new Request(`http://localhost:8080/api/v1/workspaces/${wsBody.id}`, {
            headers: { authorization: `Bearer ${refreshed.access_token}` },
        }), env);
        expect(forbiddenRes.status).toBe(403);
        assertResponseMatchesContract("/api/v1/workspaces/{workspaceId}", "get", "403", "application/problem+json", await forbiddenRes.json());

        const rateLimitedRes = await app.fetch(new Request("http://localhost:8080/api/v1/documents"), {
            ...env,
            RATE_LIMITER: { async limit() { return { success: false }; } },
        });
        expect(rateLimitedRes.status).toBe(429);
        assertResponseMatchesContract("/api/v1/documents", "get", "429", "application/problem+json", await rateLimitedRes.json());
    });
});
