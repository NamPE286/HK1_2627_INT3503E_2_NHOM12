import { describe, expect, test } from "bun:test";
import { parseVietnameseOutline } from "../src/lib/outline";

describe("parseVietnameseOutline", () => {
    test("parses all 4 hierarchy levels including Vietnamese đ) with accurate line ranges", () => {
        const text = [
            "Chương I. QUY ĐỊNH CHUNG",
            "Điều 1. Phạm vi điều chỉnh",
            "1. Khoản thứ nhất quy định chung.",
            "a) Điểm a.",
            "d) Điểm d.",
            "đ) Điểm đ tiếng Việt.",
            "2. Khoản thứ hai.",
            "Chương II",
            "QUYỀN VÀ NGHĨA VỤ",
            "Điều 2. Đối tượng áp dụng",
        ].join("\n");

        const { outline, counts } = parseVietnameseOutline(text);
        expect(counts).toEqual({ chapters: 2, articles: 2, clauses: 2, points: 3 });
        expect(outline).toHaveLength(2);

        const ch1 = outline[0]!;
        expect(ch1.kind).toBe("CHAPTER");
        expect(ch1.number).toBe("I");
        expect(ch1.title).toBe("QUY ĐỊNH CHUNG");
        expect(ch1.start_line).toBe(1);
        expect(ch1.end_line).toBe(7);

        const art1 = ch1.children![0]!;
        expect(art1.kind).toBe("ARTICLE");
        expect(art1.number).toBe("1");
        expect(art1.start_line).toBe(2);
        expect(art1.end_line).toBe(7);
        expect(art1.children).toHaveLength(2);

        const clause1 = art1.children![0]!;
        expect(clause1.kind).toBe("CLAUSE");
        expect(clause1.number).toBe("1");
        expect(clause1.start_line).toBe(3);
        expect(clause1.end_line).toBe(6);
        expect(clause1.children!.map((p) => p.number)).toEqual(["a", "d", "đ"]);

        const pointDd = clause1.children![2]!;
        expect(pointDd.kind).toBe("POINT");
        expect(pointDd.number).toBe("đ");
        expect(pointDd.title).toBe("Điểm đ tiếng Việt.");
        expect(pointDd.start_line).toBe(6);
        expect(pointDd.end_line).toBe(6);

        const ch2 = outline[1]!;
        expect(ch2.kind).toBe("CHAPTER");
        expect(ch2.number).toBe("II");
        expect(ch2.title).toBe("QUYỀN VÀ NGHĨA VỤ");
        expect(ch2.start_line).toBe(8);
        expect(ch2.end_line).toBe(10);
        expect(ch2.children![0]?.kind).toBe("ARTICLE");
        expect(ch2.children![0]?.number).toBe("2");
    });

    test("handles CRLF line endings identically to LF", () => {
        const text = "Chương I. MỞ ĐẦU\r\nĐiều 1. Nội dung\r\n1. Khoản 1\r\nđ) Điểm đ";
        const { outline, counts } = parseVietnameseOutline(text);
        expect(counts).toEqual({ chapters: 1, articles: 1, clauses: 1, points: 1 });
        expect(outline[0]?.start_line).toBe(1);
        expect(outline[0]?.end_line).toBe(4);
        expect(outline[0]?.children?.[0]?.children?.[0]?.children?.[0]?.number).toBe("đ");
    });

    test("returns empty outline and zero counts for empty or whitespace-only text", () => {
        expect(parseVietnameseOutline("")).toEqual({
            outline: [],
            counts: { chapters: 0, articles: 0, clauses: 0, points: 0 },
        });
        expect(parseVietnameseOutline("   \r\n\t \n  ")).toEqual({
            outline: [],
            counts: { chapters: 0, articles: 0, clauses: 0, points: 0 },
        });
    });
});
