import { XMLParser } from "fast-xml-parser";
import { strFromU8, unzipSync } from "fflate";

export const MAX_UPLOAD_FILE_BYTES = 5 * 1024 * 1024; // 5 MB uploaded file guard
export const MAX_DOCX_XML_BYTES = 10 * 1024 * 1024; // 10 MB uncompressed XML guard
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const;

export class UploadTooLargeError extends Error {
    constructor() {
        super("Uploaded file exceeds the 5 MB size limit.");
        this.name = "UploadTooLargeError";
    }
}

export function assertWithinUploadLimit(byteLength: number): void {
    if (byteLength > MAX_UPLOAD_FILE_BYTES) {
        throw new UploadTooLargeError();
    }
}

const xmlParser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    trimValues: false,
    parseTagValue: false,
});

type OrderedXmlNode = Record<string, unknown>;

function walkXml(nodes: unknown, visit: (entry: OrderedXmlNode) => boolean): void {
    if (!Array.isArray(nodes)) return;
    for (const item of nodes) {
        if (!item || typeof item !== "object") continue;
        const entry = item as OrderedXmlNode;
        if (visit(entry)) continue;
        for (const [key, value] of Object.entries(entry)) {
            if (key !== ":@" && Array.isArray(value)) {
                walkXml(value, visit);
            }
        }
    }
}

function collectParagraphText(nodes: unknown): string {
    const out: string[] = [];
    walkXml(nodes, (entry) => {
        if (typeof entry["#text"] === "string") {
            out.push(entry["#text"]);
            return true;
        }
        if ("w:br" in entry || "w:cr" in entry) {
            out.push("\n");
            return true;
        }
        if ("w:tab" in entry) {
            out.push("\t");
            return true;
        }
        return false;
    });
    return out.join("").replace(/\r\n?/g, "\n").trim();
}

export function extractDocxText(bytes: Uint8Array): string {
    assertWithinUploadLimit(bytes.byteLength);
    if (!ZIP_MAGIC.every((b, i) => bytes[i] === b)) {
        throw new Error("Invalid DOCX file: missing ZIP signature (PK\\x03\\x04).");
    }
    const files = unzipSync(bytes, {
        filter: (file) => file.name === "word/document.xml" && file.originalSize <= MAX_DOCX_XML_BYTES,
    });
    const docXml = files["word/document.xml"];
    if (!docXml || docXml.byteLength > MAX_DOCX_XML_BYTES) {
        throw new Error("DOCX archive is missing word/document.xml or exceeds size limit.");
    }
    const paragraphs: string[] = [];
    walkXml(xmlParser.parse(strFromU8(docXml)) as unknown, (entry) => {
        if (!("w:p" in entry)) return false;
        const text = collectParagraphText(entry["w:p"]);
        if (text) paragraphs.push(text);
        return true;
    });
    return paragraphs.join("\n");
}

export async function extractUploadedDocumentText(file: File): Promise<string> {
    assertWithinUploadLimit(file.size);
    const name = file.name.toLowerCase();
    if (name.endsWith(".txt")) {
        return await file.text();
    }
    if (name.endsWith(".docx")) {
        return extractDocxText(new Uint8Array(await file.arrayBuffer()));
    }
    throw new Error("Unsupported file format. Only .txt and .docx are accepted.");
}
