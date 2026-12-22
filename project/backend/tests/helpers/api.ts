// Chạy app thật trên D1 + KV thật của workerd (chạy local, trong RAM) — không mock database.
import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { createApp, type Env } from "../../src/index";

const root = `${import.meta.dir}/../..`;
const { env: cf } = await getPlatformProxy<Env>({ configPath: `${root}/wrangler.jsonc`, persist: false });
const schema = readFileSync(`${root}/migrations/0001_init.sql`, "utf8").replace(/--.*$/gm, "");
await cf.DB.batch(schema.split(";").map((s) => s.trim()).filter(Boolean).map((s) => cf.DB.prepare(s)));

/** Rate limiter mở sẵn, không có AI key → test không bao giờ gọi mạng ngoài. */
export const env: Env = {
    DB: cf.DB, KV: cf.KV, ALLOWED_ORIGIN: "*",
    RATE_LIMITER: { async limit() { return { success: true }; } },
};

export const app = createApp();
export const PASSWORD = "Password123!";
export const DOCS = "/api/v1/documents";
export const UNKNOWN_ID = "01950a2c-0000-7000-8000-000000000001";

type Headers = Record<string, string>;
export interface Res { status: number; headers: globalThis.Headers; text: string; body: any }

/** Gửi 1 request vào app; body là object thì tự chuyển thành JSON. */
export async function call(method: string, path: string, body?: unknown, headers: Headers = {}, over: Partial<Env> = {}): Promise<Res> {
    const raw = body === undefined || typeof body === "string" || body instanceof FormData;
    const res = await app.request(path, {
        method,
        headers: body instanceof FormData ? headers : { "content-type": "application/json", ...headers },
        body: raw ? (body as string | FormData | undefined) : JSON.stringify(body),
    }, { ...env, ...over });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, body: text.startsWith("{") ? JSON.parse(text) : null };
}

/** Mỗi test tự tạo user/workspace riêng → không phụ thuộc thứ tự chạy. */
export async function newUser() {
    const email = `u-${crypto.randomUUID()}@test.vn`;
    await call("POST", "/api/v1/auth/register", { email, password: PASSWORD, full_name: "Test" });
    const { body } = await call("POST", "/api/v1/auth/login", { email, password: PASSWORD });
    return { email, token: body.access_token as string, refresh: body.refresh_token as string, auth: { authorization: `Bearer ${body.access_token}` } };
}

export async function newWorkspace() {
    const user = await newUser();
    const { body } = await call("POST", "/api/v1/workspaces", { name: "WS" }, user.auth);
    const h = { ...user.auth, "x-workspace-id": body.id as string };
    const addDoc = async (extra: object = {}) =>
        (await call("POST", DOCS, { title: "Dự thảo", kind: "DRAFT", content: "Điều 1. Phạm vi", ...extra }, h)).body;
    return { ...user, ws: body.id as string, h, addDoc };
}
