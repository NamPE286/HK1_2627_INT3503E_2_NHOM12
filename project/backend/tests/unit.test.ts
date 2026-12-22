// ① UNIT — hàm thuần, không HTTP, không DB. Câu hỏi: "hàm này tính đúng chưa?"
import { expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import { AiUnavailableError, requestAiLegalReview } from "../src/lib/ai-client";
import { hashPassword } from "../src/lib/crypto";
import { extractDocxText, MAX_DOCX_XML_BYTES } from "../src/lib/docx";
import { parseVietnameseOutline } from "../src/lib/outline";

test("tách văn bản luật thành cây Chương → Điều → Khoản → Điểm, nhận cả điểm đ)", () => {
    const { outline, counts } = parseVietnameseOutline("Chương I. CHUNG\r\nĐiều 1. Phạm vi\r\n1. Khoản một\r\nd) Điểm d\r\nđ) Điểm đ");
    expect(counts).toEqual({ chapters: 1, articles: 1, clauses: 1, points: 2 });
    const clause = outline[0]!.children![0]!.children![0]!;
    expect(clause.children!.map((p) => p.number)).toEqual(["d", "đ"]);
    expect(parseVietnameseOutline("  \n ").outline).toEqual([]); // biên: văn bản trắng
});

test("cùng mật khẩu nhưng khác salt thì khác hash; cùng salt thì ra lại hash cũ", async () => {
    const a = await hashPassword("mat-khau");
    const b = await hashPassword("mat-khau");
    expect(a.hashHex).not.toBe(b.hashHex);
    expect((await hashPassword("mat-khau", a.saltHex)).hashHex).toBe(a.hashHex);
});

test("từ chối .docx giả và zip bomb (nén nhỏ, giải nén > 10 MB)", () => {
    expect(() => extractDocxText(strToU8("không phải zip"))).toThrow();
    const bomb = zipSync({ "word/document.xml": strToU8("A".repeat(MAX_DOCX_XML_BYTES + 1)) });
    expect(bomb.byteLength).toBeLessThan(100_000);
    expect(() => extractDocxText(new Uint8Array(bomb))).toThrow("word/document.xml");
});

test("LLM trả sai định dạng thì báo AiUnavailableError, không trả dữ liệu rác", async () => {
    const llm = (content: string) => (async () => Response.json({ choices: [{ message: { content } }] })) as unknown as typeof fetch;
    const config = { apiUrl: "https://llm.test", apiKey: "k", model: "m" };
    const input = { document: { title: "T", kind: "DRAFT", content: "Điều 1." } };
    for (const bad of ["không phải JSON", '{"summary":"thiếu issues"}'])
        await expect(requestAiLegalReview(config, input, { fetchImpl: llm(bad) })).rejects.toBeInstanceOf(AiUnavailableError);
});
