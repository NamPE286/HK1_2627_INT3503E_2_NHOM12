// KIẾN TRÚC — SQL chỉ nằm trong models/; models/ và lib/ không biết gì về HTTP.
import { Glob } from "bun";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

test("ranh giới MVC: SQL chỉ ở models/, models/ và lib/ không import hono hay views", () => {
    const src = `${import.meta.dir}/../src`;
    const files = [...new Glob("**/*.ts").scanSync(src)].map((f) => ({ f, code: readFileSync(`${src}/${f}`, "utf8") }));
    const wrong = files.filter(({ f, code }) => f.startsWith("models/") || f.startsWith("lib/")
        ? /from\s+["'](hono|\.\.\/views)/.test(code) || (f.startsWith("lib/") && code.includes(".prepare("))
        : code.includes(".prepare("));
    expect(wrong.map(({ f }) => f)).toEqual([]);
});
