// ② INTEGRATION — endpoint + D1 thật. Mỗi endpoint kiểm 3 lớp: Protocol, Schema, Business rule.
import { expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { MAX_UPLOAD_FILE_BYTES } from "../src/lib/docx";
import { listDocuments } from "../src/models/document.model";
import { call, DOCS, env, newUser, newWorkspace, PASSWORD, UNKNOWN_ID } from "./helpers/api";

test("vòng đời văn bản: tạo → đọc lại → sửa thành v2 → xoá → 404", async () => {
    const { h } = await newWorkspace();
    const created = await call("POST", DOCS, { title: "Luật A", kind: "DRAFT", content: "Điều 1. Cũ" }, h);
    expect(created.status).toBe(201);
    const path = `${DOCS}/${created.body.id}`;
    expect(created.headers.get("location")).toBe(path);
    expect((await call("GET", path, undefined, h)).body.content).toBe("Điều 1. Cũ"); // side-effect: đã vào DB thật

    expect((await call("PUT", path, { content: "Điều 1. Mới" }, h)).body.version).toBe(2);
    const versions = (await call("GET", `${path}/versions`, undefined, h)).body.items;
    expect(versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);

    expect((await call("DELETE", path, undefined, h)).status).toBe(200);
    expect((await call("GET", path, undefined, h)).status).toBe(404);
    expect((await call("DELETE", path, undefined, h)).status).toBe(404); // xoá lặp lại: không 500
});

test("danh sách: rỗng là [], lọc đúng, phân trang không trùng và không sót", async () => {
    const { h, ws, addDoc } = await newWorkspace();
    expect((await call("GET", DOCS, undefined, h)).body.items).toEqual([]);
    const ids: string[] = [];
    for (const title of ["A", "B", "C", "D", "E"]) ids.push((await addDoc({ title })).id);
    await addDoc({ title: "Luật nền", kind: "CORPUS" });

    const corpus = await call("GET", `${DOCS}?kind=CORPUS`, undefined, h);
    expect(corpus.body.items.map((d: { title: string }) => d.title)).toEqual(["Luật nền"]);

    const seen: string[] = [];
    let cursor: string | null = "";
    while (cursor !== null) {
        const page = await call("GET", `${DOCS}?kind=DRAFT&limit=2${cursor && `&cursor=${encodeURIComponent(cursor)}`}`, undefined, h);
        seen.push(...page.body.items.map((d: { id: string }) => d.id));
        cursor = page.body.pagination.next_cursor;
    }
    expect(seen.sort()).toEqual(ids.sort());

    const { rows } = await listDocuments(env.DB, ws, { limit: 1 });
    expect(rows[0]).not.toHaveProperty("content"); // hồi quy lỗi SELECT * (list chậm ×26)
});

test("dữ liệu sai trả 400 và chỉ rõ field lỗi, không bao giờ 500", async () => {
    const { h } = await newWorkspace();
    const missing = await call("POST", DOCS, { kind: "DRAFT", content: "x" }, h);
    expect(missing.status).toBe(400);
    expect(missing.headers.get("content-type")).toContain("application/problem+json");
    expect(missing.body.code).toBe("VALIDATION_ERROR");
    expect(missing.body.errors.map((e: { field: string }) => e.field)).toContain("title");

    const ok = { title: "T", kind: "DRAFT", content: "x" };
    for (const body of ["{hỏng", {}, { ...ok, kind: "HACK" }, { ...ok, content: "" }, { ...ok, title: "a".repeat(301) }, { ...ok, is_admin: true }])
        expect((await call("POST", DOCS, body, h)).status).toBe(400);
    for (const query of ["limit=0", "limit=101", "cursor=rac"])
        expect((await call("GET", `${DOCS}?${query}`, undefined, h)).status).toBe(400);
    expect((await call("GET", `${DOCS}/khong-phai-uuid`, undefined, h)).status).toBe(400);
    expect((await call("GET", `${DOCS}/${UNKNOWN_ID}`, undefined, h)).status).toBe(404);
});

test("Idempotency-Key gửi lặp lại tuần tự: chỉ tạo 1 văn bản; khác nội dung thì 409", async () => {
    const { h } = await newWorkspace();
    const key = { ...h, "idempotency-key": "k1" };
    const body = { title: "T", kind: "DRAFT", content: "Điều 1." };
    const [first, retry] = [await call("POST", DOCS, body, key), await call("POST", DOCS, body, key)];
    expect(retry.body.id).toBe(first.body.id);
    expect((await call("GET", DOCS, undefined, h)).body.items).toHaveLength(1);
    expect((await call("POST", DOCS, { ...body, title: "Khác" }, key)).status).toBe(409);
});

test("hai PUT đồng thời: một 200, một 409, không ghi đè mất dữ liệu", async () => {
    const { h, addDoc } = await newWorkspace();
    const path = `${DOCS}/${(await addDoc()).id}`;
    const rs = await Promise.all(["A", "B"].map((content) => call("PUT", path, { content }, h)));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = rs.find((r) => r.status === 200)!;
    expect((await call("GET", path, undefined, h)).body.content).toBe(winner.body.content);
});

test("import tệp: .docx 201, sai Content-Type 415, .pdf 400, quá 5 MB 413", async () => {
    const { h } = await newWorkspace();
    const upload = (bytes: Uint8Array, name: string) => {
        const form = new FormData();
        form.set("file", new File([bytes as Uint8Array<ArrayBuffer>], name));
        form.set("title", "Tệp");
        form.set("kind", "DRAFT");
        return call("POST", `${DOCS}/import`, form, h);
    };
    const xml = "<w:document><w:body><w:p><w:r><w:t>Điều 1. A</w:t></w:r></w:p><w:p><w:r><w:t>Điều 2. B</w:t></w:r></w:p></w:body></w:document>";
    const ok = await upload(zipSync({ "word/document.xml": strToU8(xml) }), "luat.docx");
    expect([ok.status, ok.body.article_count]).toEqual([201, 2]);
    expect((await call("POST", `${DOCS}/import`, {}, h)).status).toBe(415);
    expect((await upload(strToU8("%PDF"), "luat.pdf")).status).toBe(400);
    expect((await upload(new Uint8Array(MAX_UPLOAD_FILE_BYTES + 1), "to.txt")).status).toBe(413);
});

test("phiên đăng nhập: email trùng 409, refresh xoay vòng, dùng lại token cũ thì khoá cả chuỗi, logout", async () => {
    const { email, refresh } = await newUser();
    expect((await call("POST", "/api/v1/auth/register", { email, password: PASSWORD, full_name: "X" })).status).toBe(409);
    const rotate = (refresh_token: string) => call("POST", "/api/v1/auth/refresh", { refresh_token });
    const next = await rotate(refresh);
    expect(next.status).toBe(200);
    expect((await rotate(refresh)).status).toBe(401); // token cũ bị dùng lại
    expect((await rotate(next.body.refresh_token)).status).toBe(401); // token mới cũng bị thu hồi

    const other = await newUser();
    expect((await call("POST", "/api/v1/auth/logout", { refresh_token: other.refresh })).status).toBe(204);
    expect((await rotate(other.refresh)).status).toBe(401);
});

test("AI review: LLM tốt trả 200, LLM chết trả 503, văn bản quá dài 422; văn bản không bị sửa", async () => {
    const { h, addDoc } = await newWorkspace();
    const doc = await addDoc();
    const review = (id: string, url?: string) => call("POST", `${DOCS}/${id}/ai-review`, {}, h, { AI_API_URL: url, AI_API_KEY: "k", AI_MODEL: "m" });
    const llm = Bun.serve({ port: 0, fetch: () => Response.json({ choices: [{ message: { content: '{"summary":"Ổn","issues":[]}' } }] }) });
    try {
        expect((await review(doc.id, llm.url.href)).body.summary).toBe("Ổn");
    } finally {
        llm.stop(true);
    }
    const down = await review(doc.id, llm.url.href);
    expect([down.status, down.body.code]).toEqual([503, "AI_UNAVAILABLE"]);
    expect((await review((await addDoc({ content: "a".repeat(30_001) })).id)).status).toBe(422);
    expect((await call("GET", `${DOCS}/${doc.id}`, undefined, h)).body).toEqual(doc);
});

test("v1 → v2: v2 bỏ content, tải nội dung riêng với ETag; v1 vẫn chạy và báo ngày ngừng", async () => {
    const { h, addDoc } = await newWorkspace();
    const doc = await addDoc({ content: "Điều 1. Cũ" });
    const v1 = await call("GET", `${DOCS}/${doc.id}`, undefined, h);
    const v2 = await call("GET", `/api/v2/documents/${doc.id}`, undefined, h);
    const { content, ...metadata } = v1.body;
    expect(content).toBe("Điều 1. Cũ"); // client v1 không bị hỏng
    expect(v2.body).toEqual(metadata); // khác v1 đúng một field
    expect(v1.headers.get("sunset")).toBe("Wed, 30 Jun 2027 00:00:00 GMT");
    expect(v1.headers.get("deprecation")).toBe("@1798761600");
    expect(v2.headers.get("deprecation")).toBeNull();

    const url = `/api/v2/documents/${doc.id}/content`;
    const first = await call("GET", url, undefined, h);
    expect(first.text).toBe("Điều 1. Cũ");
    const cached = { ...h, "if-none-match": first.headers.get("etag")! };
    const again = await call("GET", url, undefined, cached);
    expect([again.status, again.text]).toEqual([304, ""]);

    await call("PUT", `${DOCS}/${doc.id}`, { content: "Điều 1. Mới" }, h); // ghi bằng v1, đọc bằng v2
    const changed = await call("GET", url, undefined, cached);
    expect([changed.status, changed.text]).toEqual([200, "Điều 1. Mới"]);

    const outsider = await newWorkspace(); // v2 giữ nguyên phân quyền của v1
    expect((await call("GET", url, undefined, outsider.h)).status).toBe(404);
    expect((await call("GET", url, undefined, { ...cached, "x-workspace-id": outsider.ws })).status).toBe(403);
});
