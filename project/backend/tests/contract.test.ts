// ③ CONTRACT — server có trả đúng những gì openapi.yaml đã hứa với consumer không?
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { expect, test } from "bun:test";
import yaml from "js-yaml";
import { readFileSync } from "node:fs";
import { app, call, DOCS, newUser, newWorkspace, PASSWORD, UNKNOWN_ID, type Res } from "./helpers/api";

const spec = yaml.load(readFileSync(`${import.meta.dir}/../contracts/openapi.yaml`, "utf8")) as any;
const METHODS = ["get", "post", "put", "patch", "delete"];

// Cấm field ngoài spec, để bắt được trường hợp server lỡ trả thêm password_hash.
for (const s of Object.values<any>(spec.components.schemas)) if (s.properties) s.additionalProperties ??= false;
const ajv = addFormats(new Ajv2020({ strict: false }));
ajv.addSchema({ $id: "spec", components: spec.components });

/** Trả về danh sách lỗi so với schema trong spec; rỗng = đúng hợp đồng. */
function violations(method: string, path: string, status: number, body: unknown) {
    let response = spec.paths[path][method].responses[status];
    if (!response) return [`${method} ${path}: status ${status} không có trong spec`];
    if (response.$ref) response = spec.components.responses[response.$ref.split("/").pop()];
    const { schema } = Object.values<any>(response.content)[0];
    const validate = ajv.compile(JSON.parse(JSON.stringify(schema).replaceAll('"#/', '"spec#/')));
    validate(body);
    return (validate.errors ?? []).map((e) => `${method} ${path} ${status}: ${e.instancePath} ${e.message}`);
}

test("route đang chạy khớp 1-1 với openapi.yaml, không có endpoint ẩn", () => {
    const norm = (p: string) => p.replace(/:\w+|\{\w+\}/g, "{}").replace(/(.)\/$/, "$1");
    const running = app.routes.filter((r) => METHODS.includes(r.method.toLowerCase())).map((r) => `${r.method} ${norm(r.path)}`);
    const documented = Object.entries<any>(spec.paths).flatMap(([p, ops]) =>
        METHODS.filter((m) => ops[m]).map((m) => `${m.toUpperCase()} ${norm(p)}`));
    expect([...new Set(running)].sort()).toEqual(documented.sort());
});

test("response thật (cả thành công lẫn lỗi) khớp schema trong openapi.yaml", async () => {
    const { h, auth, ws, email, refresh, addDoc } = await newWorkspace();
    const member = await newUser();
    const id = (await addDoc()).id;
    const doc = { title: "T", kind: "DRAFT", content: "Điều 1.\n1. Khoản" };
    const W = "/api/v1/workspaces", D = `${DOCS}/{documentId}`, V2 = "/api/v2/documents", A = "/api/v1/auth";
    // [method, path trong spec, status mong đợi, response thật]
    const cases: [string, string, number, Promise<Res>][] = [
        ["get", "/", 200, call("GET", "/")],
        ["get", "/healthz", 200, call("GET", "/healthz")],
        ["get", "/ready", 200, call("GET", "/ready")],
        ["get", "/.well-known/jwks.json", 200, call("GET", "/.well-known/jwks.json")],
        ["post", `${A}/register`, 201, call("POST", `${A}/register`, { email: `c-${email}`, password: PASSWORD, full_name: "C" })],
        ["post", `${A}/register`, 400, call("POST", `${A}/register`, {})],
        ["post", `${A}/login`, 200, call("POST", `${A}/login`, { email, password: PASSWORD })],
        ["post", `${A}/login`, 401, call("POST", `${A}/login`, { email, password: "sai" })],
        ["post", `${A}/refresh`, 200, call("POST", `${A}/refresh`, { refresh_token: refresh })],
        ["get", `${A}/me`, 200, call("GET", `${A}/me`, undefined, auth)],
        ["post", W, 201, call("POST", W, { name: "W2" }, auth)],
        ["get", W, 200, call("GET", W, undefined, auth)],
        ["get", `${W}/{workspaceId}`, 200, call("GET", `${W}/${ws}`, undefined, auth)],
        ["post", `${W}/{workspaceId}/members`, 201, call("POST", `${W}/${ws}/members`, { email: member.email, role: "VIEWER" }, auth)],
        ["post", DOCS, 201, call("POST", DOCS, doc, h)],
        ["get", DOCS, 200, call("GET", DOCS, undefined, h)],
        ["get", DOCS, 401, call("GET", DOCS)],
        ["get", D, 200, call("GET", `${DOCS}/${id}`, undefined, h)],
        ["get", D, 404, call("GET", `${DOCS}/${UNKNOWN_ID}`, undefined, h)],
        ["get", `${D}/versions`, 200, call("GET", `${DOCS}/${id}/versions`, undefined, h)],
        ["get", `${D}/outline`, 200, call("GET", `${DOCS}/${id}/outline`, undefined, h)],
        ["get", `${V2}/{documentId}`, 200, call("GET", `${V2}/${id}`, undefined, h)],
        ["get", `${V2}/{documentId}`, 404, call("GET", `${V2}/${UNKNOWN_ID}`, undefined, h)],
        ["get", `${V2}/{documentId}/content`, 200, call("GET", `${V2}/${id}/content`, undefined, h)],
        ["post", `${D}/ai-review`, 503, call("POST", `${DOCS}/${id}/ai-review`, {}, h)],
    ];
    for (const [method, path, status, pending] of cases) {
        const res = await pending;
        expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} ${status}`);
        expect(violations(method, path, res.status, res.body ?? res.text)).toEqual([]);
    }
});

test("bộ kiểm hợp đồng thật sự bắt được lỗi: lộ field lạ, đổi kiểu, thiếu field", async () => {
    const me = (await call("GET", "/api/v1/auth/me", undefined, (await newUser()).auth)).body;
    const check = (body: object) => violations("get", "/api/v1/auth/me", 200, body);
    expect(check(me)).toEqual([]);
    expect(check({ ...me, password_hash: "x" })).not.toEqual([]);
    expect(check({ ...me, email: 123 })).not.toEqual([]);
    expect(check({ ...me, id: undefined })).not.toEqual([]);
});
