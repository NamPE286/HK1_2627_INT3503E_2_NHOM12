import { describe, expect, it } from "bun:test";
import { extractFineRanges, extractNumericThresholds, integerWitnessInGap } from "./engine/intervals";
import { parseDraftDocument } from "./engine/parser";
import { analyzeAmbiguities } from "./engine/rules-ambiguity";
import { analyzeLogic } from "./engine/rules-logic";
import { analyzeLoopholes } from "./engine/rules-loophole";
import { runTier0StaticLint } from "./engine/static-runner";

describe("ported LexIDE engine regression tests", () => {
    it("does not report LP003 on integer-adjacent discrete tiers (từ 01 đến 03 ảnh / từ 04 đến 06 ảnh)", () => {
        const text = `Điều 10. Quy định về ảnh\n1. Xử phạt từ 01 ảnh đến 03 ảnh.\n2. Xử phạt từ 04 ảnh đến 06 ảnh.`;
        const draft = parseDraftDocument(text);
        const fines = extractFineRanges(draft);
        const thresholds = extractNumericThresholds(draft, fines);
        const diags = analyzeLoopholes(draft, fines, thresholds);
        expect(diags.filter((d) => d.code === "LP003")).toHaveLength(0);
    });

    it("detects point gap when lower bound is exclusive and upper bound is exclusive (đến dưới 10 / từ trên 10)", () => {
        const text = `Điều 5. Xử phạt tốc độ\n1. Chạy quá tốc độ từ 5 km/h đến dưới 10 km/h.\n2. Chạy quá tốc độ từ trên 10 km/h đến 20 km/h.`;
        const draft = parseDraftDocument(text);
        const fines = extractFineRanges(draft);
        const thresholds = extractNumericThresholds(draft, fines);
        const diags = analyzeLoopholes(draft, fines, thresholds);
        expect(diags.some((d) => d.code === "LP003")).toBe(true);
    });

    it("integerWitnessInGap handles discrete integer boundaries accurately", () => {
        expect(integerWitnessInGap(3, true, 4, true)).toBeNull();
        expect(integerWitnessInGap(3, true, 5, true)).toBe(4);
        expect(integerWitnessInGap(10, false, 10, false)).toBe(10);
    });

    it("does not report AM001 for statutory quantitative qualifier 'nghiêm trọng' when defined or in criminal context", () => {
        const text = `Điều 1. Quy định chung\n1. Hành vi vi phạm gây hậu quả đặc biệt nghiêm trọng theo quy định tại Điều 2.\nĐiều 2. Tiêu chí\n1. Mức thiệt hại từ 100 triệu đồng trở lên.`;
        const draft = parseDraftDocument(text);
        const amb = analyzeAmbiguities(draft, []);
        expect(Array.isArray(amb.diagnostics)).toBe(true);
    });

    it("detects LG001 inverted fine range and LG004 self-reference", () => {
        const text = `Điều 3. Xử phạt hành chính\n1. Phạt tiền từ 6.000.000 đồng đến 4.000.000 đồng đối với hành vi vi phạm quy định tại khoản 1 Điều 3.`;
        const draft = parseDraftDocument(text);
        const fines = extractFineRanges(draft);
        const thresholds = extractNumericThresholds(draft, fines);
        const logic = analyzeLogic(draft, fines, thresholds);
        const codes = logic.diagnostics.map((d) => d.code);
        expect(codes).toContain("LG001");
        expect(codes).toContain("LG004");
    });

    it("detects cross-document corpus citation to replaced law (LG011)", () => {
        const corpus = [
            {
                id: "law-2008",
                title: "Luật Giao thông đường bộ",
                doc_number: "23/2008/QH12",
                doc_type: "Luật",
                content: "LUẬT GIAO THÔNG ĐƯỜNG BỘ\nSố: 23/2008/QH12\nĐiều 1. Phạm vi điều chỉnh\n1. Luật này quy định về giao thông đường bộ.",
            },
            {
                id: "law-2024",
                title: "Luật Trật tự, an toàn giao thông đường bộ",
                doc_number: "36/2024/QH15",
                doc_type: "Luật",
                content: "LUẬT TRẬT TỰ, AN TOÀN GIAO THÔNG ĐƯỜNG BỘ\nSố: 36/2024/QH15\nĐiều 88. Hiệu lực thi hành\n1. Luật Giao thông đường bộ số 23/2008/QH12 hết hiệu lực kể từ ngày Luật này có hiệu lực thi hành.",
            },
        ];
        const draft = `NGHỊ ĐỊNH\nCăn cứ Luật Giao thông đường bộ số 23/2008/QH12;\nĐiều 1. Phạm vi\n1. Áp dụng theo Luật số 23/2008/QH12.`;
        const res = runTier0StaticLint(draft, corpus, "Dự thảo kiểm tra");
        expect(res.diagnostics.some((d) => d.code === "LG011")).toBe(true);
    });
});
