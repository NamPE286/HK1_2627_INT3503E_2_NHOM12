// LỖI ĐANG MỞ — các test này ĐỎ có chủ đích: chúng mô tả hành vi đúng mà server chưa đạt.
// Chạy riêng: bun run test:bugs. Sửa xong lỗi nào thì chuyển test đó sang integration.test.ts.
import { expect, test } from "bun:test";
import { call, DOCS, newUser, newWorkspace, PASSWORD } from "../helpers/api";

const times = <T>(n: number, fn: () => Promise<T>) => Promise.all(Array.from({ length: n }, fn));

test("BUG-1 · 3 POST đồng thời cùng Idempotency-Key phải chỉ tạo 1 văn bản", async () => {
    const { h } = await newWorkspace();
    await times(3, () => call("POST", DOCS, { title: "T", kind: "DRAFT", content: "Điều 1." }, { ...h, "idempotency-key": "k" }));
    expect((await call("GET", DOCS, undefined, h)).body.items).toHaveLength(1);
});

test("BUG-2 · 3 lần refresh đồng thời cùng một token: chỉ 1 lần được cấp token mới", async () => {
    const { refresh } = await newUser();
    const rs = await times(3, () => call("POST", "/api/v1/auth/refresh", { refresh_token: refresh }));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
});

test("BUG-3 · 3 lần đăng ký đồng thời cùng email: một 201, còn lại 409 (không 500)", async () => {
    const email = `race-${crypto.randomUUID()}@test.vn`;
    const rs = await times(3, () => call("POST", "/api/v1/auth/register", { email, password: PASSWORD, full_name: "R" }));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409, 409]);
});

test("BUG-4 · tìm kiếm dài (spec cho phép 200 ký tự) phải trả 200, không phải 500", async () => {
    const { h, addDoc } = await newWorkspace();
    await addDoc(); // phải có dữ liệu thì SQLite mới chạy LIKE
    const q = encodeURIComponent("xử phạt vi phạm hành chính trong lĩnh vực giao thông");
    expect((await call("GET", `${DOCS}?q=${q}`, undefined, h)).status).toBe(200);
});

test("BUG-5 · tìm %, _ hoặc ký tự NUL phải tìm đúng ký tự đó, không trả về mọi văn bản", async () => {
    const { h, addDoc } = await newWorkspace();
    await addDoc({ title: "Không có ký hiệu phần trăm" });
    for (const q of ["%", "_", "\u0000"])
        expect((await call("GET", `${DOCS}?q=${encodeURIComponent(q)}`, undefined, h)).body.items).toEqual([]);
});
