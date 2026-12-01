import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { BASE, makeTestApp, type TestApp } from "./helpers";

interface OpenApiSpec {
  info: { version: string };
  paths: Record<string, PathItem>;
  components?: {
    schemas?: Record<string, SchemaObj>;
    parameters?: Record<string, ParamObj>;
    responses?: Record<string, ResponseObj>;
  };
}

interface PathItem {
  parameters?: (ParamObj | { $ref: string })[];
  [method: string]: unknown;
}

interface OperationObj {
  tags?: string[];
  operationId?: string;
  parameters?: (ParamObj | { $ref: string })[];
  requestBody?: {
    required?: boolean;
    content?: Record<string, { schema?: SchemaObj }>;
  };
  responses?: Record<string, ResponseObj | { $ref: string }>;
}

interface ParamObj {
  name: string;
  in: string;
  required?: boolean;
  schema?: SchemaObj;
}

interface ResponseObj {
  content?: Record<string, { schema?: SchemaObj }>;
}

interface SchemaObj {
  $ref?: string;
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, SchemaObj>;
  additionalProperties?: boolean | SchemaObj;
  items?: SchemaObj;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  uniqueItems?: boolean;
  pattern?: string;
}

interface PostmanAuth {
  type: string;
  bearer?: { key: string; value: string; type?: string }[];
}

interface PostmanEvent {
  listen: "prerequest" | "test";
  script: { exec: string[] };
}

interface PostmanRequest {
  method: string;
  auth?: PostmanAuth;
  header?: { key: string; value: string }[];
  url: {
    raw: string;
    path?: string[];
    query?: { key: string; value: string }[];
  };
  body?: { mode?: string; raw?: string };
}

interface PostmanItem {
  name: string;
  auth?: PostmanAuth;
  item?: PostmanItem[];
  event?: PostmanEvent[];
  request?: PostmanRequest;
  protocolProfileBehavior?: { disableCookies?: boolean };
}

interface PostmanCollection {
  info: { name: string };
  auth?: PostmanAuth;
  item: PostmanItem[];
}

interface PostmanEnv {
  name: string;
  values: { key: string; value: string; enabled: boolean }[];
}

interface FlatPostmanRequest {
  name: string;
  folderPath: string[];
  auth: PostmanAuth | undefined;
  events: PostmanEvent[];
  request: PostmanRequest;
  disableCookies: boolean;
}

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete"]);
const V1_0_TAGS = new Set(["Auth", "Users", "AdminUsers", "AuditLogs"]);
const OPS_DOCS_PATHS = new Set(["/healthz", "/readyz", "/docs", "/api/v1/openapi.json"]);

const spec = parse(
  readFileSync(new URL("../../docs/api-design/open-api.yaml", import.meta.url), "utf8"),
) as OpenApiSpec;
const collection = JSON.parse(
  readFileSync(new URL("../postman/leximpact.postman_collection.json", import.meta.url), "utf8"),
) as PostmanCollection;
const postmanEnv = JSON.parse(
  readFileSync(new URL("../postman/local.postman_environment.json", import.meta.url), "utf8"),
) as PostmanEnv;

function resolveRef<T>(obj: T | { $ref: string }, root: OpenApiSpec): T {
  if (obj && typeof obj === "object" && "$ref" in obj && typeof obj.$ref === "string") {
    const parts = obj.$ref.replace(/^#\//, "").split("/");
    let cur: unknown = root;
    for (const part of parts) {
      cur = (cur as Record<string, unknown>)[part];
    }
    return cur as T;
  }
  return obj as T;
}

function getOperation(path: string, method: string): { op: OperationObj; params: ParamObj[] } {
  const pathItem = spec.paths[path];
  if (!pathItem) throw new Error(`Missing path in OpenAPI spec: ${path}`);
  const op = pathItem[method.toLowerCase()] as OperationObj | undefined;
  if (!op) throw new Error(`Missing operation ${method.toUpperCase()} ${path} in OpenAPI spec`);

  const rawParams = [...(pathItem.parameters ?? []), ...(op.parameters ?? [])];
  const params = rawParams.map((p) => resolveRef<ParamObj>(p, spec));
  return { op, params };
}

function validateSchema(value: unknown, rawSchema: SchemaObj, path = "$"): string[] {
  const schema = resolveRef<SchemaObj>(rawSchema, spec);
  const errors: string[] = [];

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual =
      value === null ? "null" : Array.isArray(value) ? "array" : typeof value === "number" ? "number" : typeof value;

    const typeOk = allowed.some((t) => {
      if (t === "integer") return typeof value === "number" && Number.isInteger(value);
      return t === actual;
    });
    if (!typeOk) {
      errors.push(`${path}: expected type ${allowed.join("|")}, got ${actual}`);
      return errors;
    }
  }

  if (value === null) return errors;

  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${path}: value ${JSON.stringify(value)} not in enum [${schema.enum.join(", ")}]`);
  }

  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: string length ${value.length} < minLength ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${path}: string length ${value.length} > maxLength ${schema.maxLength}`);
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${path}: string ${JSON.stringify(value)} does not match ${schema.pattern}`);
    }
    if (schema.format === "uuid" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
      errors.push(`${path}: invalid uuid ${JSON.stringify(value)}`);
    }
    if (schema.format === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
      errors.push(`${path}: invalid email ${JSON.stringify(value)}`);
    }
    if (schema.format === "date-time" && Number.isNaN(Date.parse(value))) {
      errors.push(`${path}: invalid date-time ${JSON.stringify(value)}`);
    }
    if (schema.format === "uri") {
      try {
        new URL(value);
      } catch {
        errors.push(`${path}: invalid uri ${JSON.stringify(value)}`);
      }
    }
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${path}: ${value} < minimum ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push(`${path}: ${value} > maximum ${schema.maximum}`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${path}: array length ${value.length} < minItems ${schema.minItems}`);
    }
    if (schema.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length) {
      errors.push(`${path}: array items must be unique`);
    }
    if (schema.items) {
      value.forEach((item, idx) => errors.push(...validateSchema(item, schema.items!, `${path}[${idx}]`)));
    }
  }

  if (typeof value === "object" && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const req of schema.required ?? []) {
      if (!(req in obj)) errors.push(`${path}: missing required property '${req}'`);
    }
    const props = schema.properties ?? {};
    for (const [key, propSchema] of Object.entries(props)) {
      if (key in obj && obj[key] !== undefined) {
        errors.push(...validateSchema(obj[key], propSchema, `${path}.${key}`));
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(obj)) {
        if (!(key in props)) errors.push(`${path}: unexpected property '${key}'`);
      }
    }
  }

  return errors;
}

function flattenPostman(
  items: PostmanItem[],
  parentFolders: string[] = [],
  inheritedAuth: PostmanAuth | undefined = collection.auth,
): FlatPostmanRequest[] {
  const out: FlatPostmanRequest[] = [];
  for (const item of items) {
    const auth = item.auth ?? inheritedAuth;
    if (item.item) {
      out.push(...flattenPostman(item.item, [...parentFolders, item.name], auth));
    } else if (item.request) {
      out.push({
        name: item.name,
        folderPath: parentFolders,
        auth: item.request.auth ?? auth,
        events: item.event ?? [],
        request: item.request,
        disableCookies: item.protocolProfileBehavior?.disableCookies ?? false,
      });
    }
  }
  return out;
}

function matchOpenApiPath(rawUrlPath: string): string | null {
  const normalized = rawUrlPath.replace(/^\/api\/v1/, "").replace(/\/$/, "") || "/";
  if (spec.paths[normalized]) return normalized;

  const segs = normalized.split("/");
  for (const template of Object.keys(spec.paths)) {
    const tSegs = template.split("/");
    if (tSegs.length !== segs.length) continue;
    const ok = tSegs.every((tSeg, i) => tSeg === segs[i] || (tSeg.startsWith("{") && tSeg.endsWith("}")));
    if (ok) return template;
  }
  return null;
}

function createChaiExpect(actual: unknown) {
  const assert = (cond: boolean, msg: string) => {
    if (!cond) throw new Error(msg);
  };

  let negated = false;
  const api: Record<string, unknown> = {};
  const chain = new Proxy(api, {
    get(_target, prop: string) {
      if (prop === "to" || prop === "be" || prop === "have" || prop === "and" || prop === "all") return chain;
      if (prop === "not") {
        negated = !negated;
        return chain;
      }
      if (prop === "empty") {
        const len =
          typeof actual === "string" || Array.isArray(actual) ? actual.length : Object.keys(actual as object).length;
        const ok = negated ? len > 0 : len === 0;
        assert(ok, `Expected ${JSON.stringify(actual)} ${negated ? "not " : ""}to be empty`);
        return chain;
      }
      if (prop === "a" || prop === "an") {
        return (expectedType: string) => {
          const actualType = Array.isArray(actual) ? "array" : actual === null ? "null" : typeof actual;
          const ok = actualType === expectedType;
          assert(negated ? !ok : ok, `Expected ${JSON.stringify(actual)} to be a ${expectedType}`);
          return chain;
        };
      }
      if (prop === "eql" || prop === "equal") {
        return (expected: unknown) => {
          if (negated) expect(actual).not.toEqual(expected);
          else expect(actual).toEqual(expected);
          return chain;
        };
      }
      if (prop === "include") {
        const fn = (expected: unknown) => {
          if (typeof actual === "string" && typeof expected === "string") {
            if (negated) expect(actual).not.toContain(expected);
            else expect(actual).toContain(expected);
          } else if (Array.isArray(actual)) {
            if (negated) expect(actual).not.toContain(expected);
            else expect(actual).toContain(expected);
          } else {
            throw new Error(`Unsupported include() target: ${typeof actual}`);
          }
          return chain;
        };
        const includeProxy: unknown = new Proxy(fn, {
          get(_f, sub: string) {
            if (sub === "all") return includeProxy;
            if (sub === "members") {
              return (members: unknown[]) => {
                const arr = actual as unknown[];
                for (const m of members) {
                  if (negated) expect(arr).not.toContain(m);
                  else expect(arr).toContain(m);
                }
                return chain;
              };
            }
            if (sub === "keys") {
              return (...keys: string[]) => {
                const obj = actual as Record<string, unknown>;
                for (const k of keys) {
                  if (negated) expect(obj).not.toHaveProperty(k);
                  else expect(obj).toHaveProperty(k);
                }
                return chain;
              };
            }
            return undefined;
          },
        });
        return includeProxy;
      }
      if (prop === "property") {
        return (key: string) => {
          if (negated) expect(actual).not.toHaveProperty(key);
          else expect(actual).toHaveProperty(key);
          return chain;
        };
      }
      if (prop === "at") {
        return {
          least: (min: number) => {
            expect(actual as number).toBeGreaterThanOrEqual(min);
            return chain;
          },
        };
      }
      throw new Error(`Unsupported pm.expect assertion chain: .${prop}`);
    },
  });

  return chain;
}

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp({ BOOTSTRAP_ADMIN_EMAIL: "admin@leximpact.local" });
});
afterAll(async () => {
  await t.close();
});

describe("CI Contract: OpenAPI ↔ Source Code parity (1.0)", () => {
  test("mọi route /api/v1 khớp 2 chiều 1-1 với các operation 1.0 trong open-api.yaml (không trailing slash)", () => {
    const v1Routes = t.app.routes
      .filter((r) => r.path.startsWith("/api/v1/") && r.path !== "/api/v1/openapi.json")
      .map((r) => {
        expect(r.path.endsWith("/")).toBe(false);
        return `${r.method} ${r.path.replace("/api/v1", "").replace(/:(\w+)/g, "{$1}")}`;
      });

    const allOpenApiOps = new Set<string>();
    const v10OpenApiOps = new Set<string>();
    for (const [path, pathItem] of Object.entries(spec.paths)) {
      for (const method of Object.keys(pathItem)) {
        if (!HTTP_METHODS.has(method)) continue;
        const key = `${method.toUpperCase()} ${path}`;
        allOpenApiOps.add(key);
        const op = pathItem[method] as OperationObj;
        if ((op.tags ?? []).some((tag) => V1_0_TAGS.has(tag))) {
          v10OpenApiOps.add(key);
        }
      }
    }

    const undocumented = v1Routes.filter((k) => !allOpenApiOps.has(k));
    expect(undocumented).toEqual([]);

    const missingImpl = Array.from(v10OpenApiOps).filter((k) => !v1Routes.includes(k));
    expect(missingImpl).toEqual([]);
  });

  test("query integer (page, page_size) từ chối số thực & query lạ trả 400 INVALID_QUERY_PARAMETER", async () => {
    const admin = await t.signUp("ci-query-admin@leximpact.local", "Admin!12345", "CI Admin");
    for (const path of [
      "/api/v1/admin/users?page=1.5",
      "/api/v1/admin/users?page_size=2.5",
      "/api/v1/admin/users?unknown_param=1",
      "/api/v1/admin/audit-logs?page=1.5",
      "/api/v1/admin/audit-logs?unknown_param=1",
    ]) {
      const res = await t.request(path, { token: admin.token });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "INVALID_QUERY_PARAMETER" });
    }
  });

  test("DB schema, migrations, docs và package.json không chứa bảng account/session/token hoặc better-auth", () => {
    const initSql = readFileSync(new URL("../drizzle/0000_init.sql", import.meta.url), "utf8");
    const docSql = readFileSync(new URL("../../docs/architecture/database.sql", import.meta.url), "utf8");
    const docDbMd = readFileSync(new URL("../../docs/architecture/database.md", import.meta.url), "utf8");
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    for (const sqlText of [initSql, docSql]) {
      expect(sqlText).not.toMatch(/CREATE TABLE\s+"?(account|session|verification)"?\b/i);
      expect(sqlText).not.toMatch(/\b(access_token|refresh_token|id_token|account_id|provider_id)\b/i);
    }
    expect(docDbMd).not.toMatch(/\bACCOUNT\s*\{|\|\|--o\{\s*ACCOUNT\b/);
    expect(pkg.dependencies).not.toHaveProperty("better-auth");
    expect(pkg.devDependencies ?? {}).not.toHaveProperty("better-auth");
  });
});

describe("CI Contract: OpenAPI ↔ Postman static validation", () => {
  const flatRequests = flattenPostman(collection.item);

  test("tất cả biến {{...}} dùng trong collection đều có trong local.postman_environment.json", () => {
    const definedVars = new Set(postmanEnv.values.filter((v) => v.enabled).map((v) => v.key));
    const rawText = JSON.stringify(collection);
    const matches = rawText.match(/\{\{([^}]+)\}\}/g) ?? [];
    const missing = new Set<string>();
    for (const token of matches) {
      const name = token.slice(2, -2);
      if (name.startsWith("$")) continue;
      if (!definedVars.has(name)) missing.add(name);
    }
    expect(Array.from(missing)).toEqual([]);
  });

  test("mọi request Postman đều trỏ đúng endpoint trong open-api.yaml và bao phủ đủ 100% operation 1.0", () => {
    const coveredOps = new Set<string>();

    for (const item of flatRequests) {
      const rawUrl = item.request.url.raw.replace(/\{\{base_url\}\}/g, "");
      const pathname = rawUrl.split("?")[0]!;

      if (OPS_DOCS_PATHS.has(pathname) || pathname === "/api/v1/nope") continue;

      expect(pathname.startsWith("/api/v1/")).toBe(true);
      const template = matchOpenApiPath(pathname);
      expect(template).not.toBeNull();
      const method = item.request.method.toUpperCase();
      const { op, params } = getOperation(template!, method);
      coveredOps.add(`${method} ${template}`);

      // Kiểm tra mọi query param Postman đều được khai báo trong OpenAPI
      const declaredQuery = new Set(params.filter((p) => p.in === "query").map((p) => p.name));
      for (const q of item.request.url.query ?? []) {
        expect(declaredQuery.has(q.key)).toBe(true);
      }

      // Kiểm tra JSON requestBody của Happy Path khớp schema OpenAPI
      if (item.folderPath.includes("01 - Happy Path") && item.request.body?.mode === "raw" && item.request.body.raw) {
        const bodySchema = op.requestBody?.content?.["application/json"]?.schema;
        if (bodySchema) {
          const substituted = item.request.body.raw
            .replace(/\{\{[^}]+\}\}/g, "placeholder@example.com");
          const parsedBody = JSON.parse(substituted);
          const errs = validateSchema(parsedBody, bodySchema, `${method} ${template} body`);
          expect(errs).toEqual([]);
        }
      }
    }

    const expectedV10Ops: string[] = [];
    for (const [path, pathItem] of Object.entries(spec.paths)) {
      for (const method of Object.keys(pathItem)) {
        if (!HTTP_METHODS.has(method)) continue;
        const op = pathItem[method] as OperationObj;
        if ((op.tags ?? []).some((tag) => V1_0_TAGS.has(tag))) {
          expectedV10Ops.push(`${method.toUpperCase()} ${path}`);
        }
      }
    }

    const uncovered = expectedV10Ops.filter((k) => !coveredOps.has(k));
    expect(uncovered).toEqual([]);
  });
});

describe("CI Contract: Runtime response schemas match OpenAPI 3.1.0", () => {
  function assertResponseMatchesSpec(path: string, method: string, status: number, body: unknown) {
    const { op } = getOperation(path, method);
    const respRef = op.responses?.[String(status)];
    expect(respRef).toBeDefined();
    const respObj = resolveRef<ResponseObj>(respRef!, spec);
    const schema = respObj.content?.["application/json"]?.schema ?? respObj.content?.["application/problem+json"]?.schema;
    if (schema) {
      expect(validateSchema(body, schema, `${method} ${path} [${status}]`)).toEqual([]);
    }
  }

  test("mọi endpoint 1.0 trả payload đúng schema OpenAPI (2xx & 4xx)", async () => {
    const adminReg = await t.request("/api/v1/auth/register", {
      method: "POST",
      json: { email: "schema-admin@leximpact.local", password: "Admin!12345", display_name: "Schema Admin" },
    });
    expect(adminReg.status).toBe(201);
    const adminRegBody = (await adminReg.json()) as { token: string; user: { id: string } };
    assertResponseMatchesSpec("/auth/register", "POST", 201, adminRegBody);
    await t.promoteToAdmin(adminRegBody.user.id);

    const readerReg = await t.request("/api/v1/auth/register", {
      method: "POST",
      json: { email: "schema-reader@example.com", password: "S3cure!pass", display_name: "Schema Reader" },
    });
    expect(readerReg.status).toBe(201);
    const readerRegBody = (await readerReg.json()) as { token: string; user: { id: string } };
    assertResponseMatchesSpec("/auth/register", "POST", 201, readerRegBody);

    const loginRes = await t.request("/api/v1/auth/sessions", {
      method: "POST",
      json: { email: "schema-reader@example.com", password: "S3cure!pass" },
    });
    expect(loginRes.status).toBe(201);
    const loginBody = (await loginRes.json()) as { token: string };
    assertResponseMatchesSpec("/auth/sessions", "POST", 201, loginBody);

    const curSessionRes = await t.request("/api/v1/auth/sessions/current", { token: loginBody.token });
    expect(curSessionRes.status).toBe(200);
    assertResponseMatchesSpec("/auth/sessions/current", "GET", 200, await curSessionRes.json());

    const meRes = await t.request("/api/v1/users/me", { token: loginBody.token });
    expect(meRes.status).toBe(200);
    assertResponseMatchesSpec("/users/me", "GET", 200, await meRes.json());

    const patchMeRes = await t.request("/api/v1/users/me", {
      method: "PATCH",
      token: loginBody.token,
      json: { display_name: "Schema Reader Updated" },
    });
    expect(patchMeRes.status).toBe(200);
    assertResponseMatchesSpec("/users/me", "PATCH", 200, await patchMeRes.json());

    const listUsersRes = await t.request("/api/v1/admin/users?page=1&page_size=10", { token: adminRegBody.token });
    expect(listUsersRes.status).toBe(200);
    expect(listUsersRes.headers.get("link")).toBeTruthy();
    assertResponseMatchesSpec("/admin/users", "GET", 200, await listUsersRes.json());

    const getUserRes = await t.request(`/api/v1/admin/users/${readerRegBody.user.id}`, { token: adminRegBody.token });
    expect(getUserRes.status).toBe(200);
    assertResponseMatchesSpec("/admin/users/{user_id}", "GET", 200, await getUserRes.json());

    const patchUserRes = await t.request(`/api/v1/admin/users/${readerRegBody.user.id}`, {
      method: "PATCH",
      token: adminRegBody.token,
      json: { roles: ["PUBLIC_READER", "CURATOR"] },
    });
    expect(patchUserRes.status).toBe(200);
    assertResponseMatchesSpec("/admin/users/{user_id}", "PATCH", 200, await patchUserRes.json());

    const listLogsRes = await t.request("/api/v1/admin/audit-logs?page=1&page_size=10", { token: adminRegBody.token });
    expect(listLogsRes.status).toBe(200);
    expect(listLogsRes.headers.get("link")).toBeTruthy();
    const logsBody = (await listLogsRes.json()) as { data: { id: string }[] };
    assertResponseMatchesSpec("/admin/audit-logs", "GET", 200, logsBody);

    const getLogRes = await t.request(`/api/v1/admin/audit-logs/${logsBody.data[0]!.id}`, {
      token: adminRegBody.token,
    });
    expect(getLogRes.status).toBe(200);
    assertResponseMatchesSpec("/admin/audit-logs/{log_id}", "GET", 200, await getLogRes.json());

    const delSessionRes = await t.request("/api/v1/auth/sessions/current", {
      method: "DELETE",
      token: loginBody.token,
    });
    expect(delSessionRes.status).toBe(204);

    // Kiểm tra các error responses chuẩn RFC 9457
    const unauthRes = await t.request("/api/v1/users/me");
    expect(unauthRes.status).toBe(401);
    assertResponseMatchesSpec("/users/me", "GET", 401, await unauthRes.json());

    const dupRes = await t.request("/api/v1/auth/register", {
      method: "POST",
      json: { email: "schema-reader@example.com", password: "S3cure!pass", display_name: "Dup" },
    });
    expect(dupRes.status).toBe(409);
    assertResponseMatchesSpec("/auth/register", "POST", 409, await dupRes.json());

    const forbiddenRes = await t.request("/api/v1/admin/users", { token: readerRegBody.token });
    expect(forbiddenRes.status).toBe(403);
    assertResponseMatchesSpec("/admin/users", "GET", 403, await forbiddenRes.json());
  });
});

describe("CI Contract: Execute full Postman collection in-process", () => {
  test("toàn bộ requests & test scripts trong leximpact.postman_collection.json pass 100%", async () => {
    const pmApp = await makeTestApp({ BOOTSTRAP_ADMIN_EMAIL: "admin@leximpact.local" });
    try {
      const env = new Map<string, string>(
        postmanEnv.values.filter((v) => v.enabled).map((v) => [v.key, v.value]),
      );
      const cookies = new Map<string, string>();

      const interpolate = (input: string) =>
        input.replace(/\{\{([^}]+)\}\}/g, (_m, key: string) => {
          if (key === "$timestamp") return String(Math.floor(Date.now() / 1000));
          return env.get(key) ?? "";
        });

      const flatRequests = flattenPostman(collection.item);
      expect(flatRequests.length).toBeGreaterThan(0);

      for (const item of flatRequests) {
        const pmEnv = {
          get: (k: string) => env.get(k) ?? "",
          set: (k: string, v: string) => {
            env.set(k, String(v));
          },
        };

        for (const ev of item.events.filter((e) => e.listen === "prerequest")) {
          const fn = new Function("pm", ev.script.exec.join("\n"));
          fn({ environment: pmEnv });
        }

        const rawUrl = interpolate(item.request.url.raw);
        const url = new URL(rawUrl.startsWith("http") ? rawUrl : BASE + rawUrl);
        const headers = new Headers();
        for (const h of item.request.header ?? []) {
          headers.set(h.key, interpolate(h.value));
        }

        if (item.auth?.type === "bearer") {
          const rawToken = item.auth.bearer?.find((b) => b.key === "token")?.value ?? "";
          headers.set("authorization", `Bearer ${interpolate(rawToken)}`);
        }

        if (!item.disableCookies && cookies.size > 0) {
          headers.set(
            "cookie",
            Array.from(cookies.entries())
              .map(([k, v]) => `${k}=${v}`)
              .join("; "),
          );
        }

        const body = item.request.body?.mode === "raw" && item.request.body.raw !== undefined
          ? interpolate(item.request.body.raw)
          : undefined;

        const res = await pmApp.app.handle(
          new Request(url.toString(), {
            method: item.request.method,
            headers,
            body,
          }),
        );

        const setCookie = res.headers.get("set-cookie");
        if (setCookie) {
          const [pair, ...attrs] = setCookie.split(";").map((s) => s.trim());
          const eqIdx = pair?.indexOf("=") ?? -1;
          if (pair && eqIdx > 0) {
            const cName = pair.slice(0, eqIdx);
            const cVal = pair.slice(eqIdx + 1);
            const isMaxAgeZero = attrs.some((a) => /^max-age=0$/i.test(a));
            if (isMaxAgeZero || cVal === "") cookies.delete(cName);
            else cookies.set(cName, cVal);
          }
        }

        const rawText = await res.text();
        let parsedJson: unknown;
        let jsonParsed = false;

        const pmResponse = {
          code: res.status,
          status: res.statusText,
          headers: {
            get: (k: string) => res.headers.get(k),
          },
          json: () => {
            if (!jsonParsed) {
              parsedJson = JSON.parse(rawText);
              jsonParsed = true;
            }
            return parsedJson;
          },
          to: {
            have: {
              status: (expectedStatus: number) => {
                if (res.status !== expectedStatus) {
                  throw new Error(
                    `[${item.name}] Expected HTTP ${expectedStatus}, got ${res.status}: ${rawText}`,
                  );
                }
              },
            },
          },
        };

        const pm = {
          environment: pmEnv,
          response: pmResponse,
          expect: createChaiExpect,
          test: (testName: string, cb: () => void) => {
            try {
              cb();
            } catch (err) {
              throw new Error(`Postman test "${item.name} > ${testName}" failed: ${(err as Error).message}`);
            }
          },
        };

        for (const ev of item.events.filter((e) => e.listen === "test")) {
          const fn = new Function("pm", ev.script.exec.join("\n"));
          fn(pm);
        }
      }
    } finally {
      await pmApp.close();
    }
  });
});
