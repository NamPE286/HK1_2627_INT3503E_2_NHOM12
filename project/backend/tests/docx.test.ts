import { describe, expect, test } from "bun:test";
import { strToU8, zipSync } from "fflate";
import {
    extractDocxText,
    extractUploadedDocumentText,
    MAX_DOCX_XML_BYTES,
    MAX_UPLOAD_FILE_BYTES,
} from "../src/lib/docx";

function makeDocxBytes(bodyXml: string): Uint8Array {
    const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
            <w:body>${bodyXml}</w:body>
        </w:document>`;
    return new Uint8Array(zipSync({ "word/document.xml": strToU8(xml) }));
}

describe("docx & uploaded document extraction", () => {
    test("extracts paragraphs cleanly from a valid .docx archive", async () => {
        const bytes = makeDocxBytes(
            "<w:p><w:r><w:t>Điều 1. Quy định</w:t></w:r></w:p><w:p><w:r><w:t>1. Nội dung khoản 1.</w:t></w:r></w:p>",
        );
        expect(bytes[0]).toBe(0x50);
        expect(bytes[1]).toBe(0x4b);
        expect(bytes[2]).toBe(0x03);
        expect(bytes[3]).toBe(0x04);

        const file = new File([bytes as Uint8Array<ArrayBuffer>], "legal.docx", {
            type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        });
        const text = await extractUploadedDocumentText(file);
        expect(text).toBe("Điều 1. Quy định\n1. Nội dung khoản 1.");
    });

    test("rejects .pdf and other unsupported file extensions", async () => {
        const pdfFile = new File([strToU8("%PDF-1.7 sample")], "document.pdf", { type: "application/pdf" });
        await expect(extractUploadedDocumentText(pdfFile)).rejects.toThrow("Unsupported file format");
    });

    test("rejects fake .docx files without PK\\x03\\x04 ZIP signature", async () => {
        const fakeBytes = strToU8("This is plain text pretending to be a docx");
        expect(() => extractDocxText(fakeBytes)).toThrow("PK\\x03\\x04");

        const fakeFile = new File([fakeBytes], "fake.docx");
        await expect(extractUploadedDocumentText(fakeFile)).rejects.toThrow("PK\\x03\\x04");
    });

    test("rejects zip bomb where uncompressed word/document.xml exceeds 10 MB", () => {
        const oversizedXml = `<w:document><w:body><w:p><w:r><w:t>${"A".repeat(MAX_DOCX_XML_BYTES + 1024)}</w:t></w:r></w:p></w:body></w:document>`;
        const compressed = new Uint8Array(zipSync({ "word/document.xml": strToU8(oversizedXml) }, { level: 9 }));
        expect(compressed.byteLength).toBeLessThan(MAX_UPLOAD_FILE_BYTES);
        expect(() => extractDocxText(compressed)).toThrow("word/document.xml");
    });

    test("handles empty .txt, empty .docx bytes, and blank document XML", async () => {
        const emptyTxt = new File([], "empty.txt", { type: "text/plain" });
        expect(await extractUploadedDocumentText(emptyTxt)).toBe("");

        expect(() => extractDocxText(new Uint8Array(0))).toThrow("PK\\x03\\x04");

        const emptyBodyDocx = makeDocxBytes("");
        expect(extractDocxText(emptyBodyDocx)).toBe("");
    });

    test("rejects uploaded files larger than 5 MB", async () => {
        const oversized = new Uint8Array(MAX_UPLOAD_FILE_BYTES + 1);
        const hugeTxt = new File([oversized], "huge.txt", { type: "text/plain" });
        await expect(extractUploadedDocumentText(hugeTxt)).rejects.toThrow("5 MB");
        expect(() => extractDocxText(oversized)).toThrow("5 MB");
    });
});
