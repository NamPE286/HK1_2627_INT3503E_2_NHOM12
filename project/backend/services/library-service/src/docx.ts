import { XMLParser } from "fast-xml-parser";
import { strFromU8, unzipSync } from "fflate";

const MAX_DOCX_XML_BYTES = 10 * 1024 * 1024; // 10 MB uncompressed XML guard

const xmlParser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    trimValues: false,
    parseTagValue: false,
});

type OrderedXmlNode = Record<string, unknown>;

function collectParagraphText(nodes: unknown, out: string[]): void {
    if (!Array.isArray(nodes)) {
        return;
    }
    for (const item of nodes) {
        if (!item || typeof item !== "object") {
            continue;
        }
        const entry = item as OrderedXmlNode;
        if ("#text" in entry && typeof entry["#text"] === "string") {
            out.push(entry["#text"]);
            continue;
        }
        if ("w:br" in entry || "w:cr" in entry) {
            out.push("\n");
            continue;
        }
        if ("w:tab" in entry) {
            out.push("\t");
            continue;
        }
        for (const [key, value] of Object.entries(entry)) {
            if (key !== ":@" && Array.isArray(value)) {
                collectParagraphText(value, out);
            }
        }
    }
}

function findParagraphs(nodes: unknown, paragraphs: string[]): void {
    if (!Array.isArray(nodes)) {
        return;
    }
    for (const item of nodes) {
        if (!item || typeof item !== "object") {
            continue;
        }
        const entry = item as OrderedXmlNode;
        if ("w:p" in entry) {
            const chunks: string[] = [];
            collectParagraphText(entry["w:p"], chunks);
            const text = chunks.join("").replace(/\r\n?/g, "\n").trim();
            if (text) {
                paragraphs.push(text);
            }
            continue;
        }
        for (const [key, value] of Object.entries(entry)) {
            if (key !== ":@" && Array.isArray(value)) {
                findParagraphs(value, paragraphs);
            }
        }
    }
}

export function extractDocxText(bytes: Uint8Array): string {
    const files = unzipSync(bytes, {
        filter: (file) => file.name === "word/document.xml" && file.originalSize <= MAX_DOCX_XML_BYTES,
    });
    const docXml = files["word/document.xml"];
    if (!docXml) {
        throw new Error("DOCX archive is missing word/document.xml or exceeds size limit.");
    }
    const parsed = xmlParser.parse(strFromU8(docXml)) as unknown;
    const paragraphs: string[] = [];
    findParagraphs(parsed, paragraphs);
    return paragraphs.join("\n");
}

export async function extractUploadedDocumentText(file: File): Promise<string> {
    const name = file.name.toLowerCase();
    if (name.endsWith(".txt")) {
        return await file.text();
    }
    if (name.endsWith(".docx")) {
        return extractDocxText(new Uint8Array(await file.arrayBuffer()));
    }
    throw new Error("Unsupported file format. Only .txt and .docx are accepted.");
}
