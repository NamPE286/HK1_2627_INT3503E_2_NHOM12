import { unzipArchive } from "./engine/zip";

function decodeXmlEntities(text: string): string {
    return text
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, "\"")
        .replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(Number(dec)))
        .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)));
}

export async function extractTextFromDocx(bytes: Uint8Array): Promise<string> {
    const entries = await unzipArchive(bytes);
    const docEntry = entries.find((e) => e.path === "word/document.xml");
    if (!docEntry) {
        throw new Error("Invalid .docx archive: missing word/document.xml.");
    }

    const xml = new TextDecoder("utf-8").decode(docEntry.bytes);
    const paragraphs: string[] = [];
    const pRegex = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;

    for (const match of xml.matchAll(pRegex)) {
        const inner = match[1] ?? "";
        const withBreaks = inner.replace(/<w:br\b[^>]*\/>/g, "\n").replace(/<w:tab\b[^>]*\/>/g, "\t");
        const runs: string[] = [];
        const tRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
        for (const tMatch of withBreaks.matchAll(tRegex)) {
            runs.push(decodeXmlEntities(tMatch[1] ?? ""));
        }
        const line = runs.join("").trimEnd();
        if (line.length > 0) {
            paragraphs.push(line);
        }
    }

    return paragraphs.join("\n").trim();
}

export async function extractTextFromUploadedFile(filename: string, bytes: Uint8Array): Promise<string> {
    const lower = filename.toLowerCase();
    if (lower.endsWith(".docx")) {
        return extractTextFromDocx(bytes);
    }
    if (lower.endsWith(".txt") || lower.endsWith(".md")) {
        return new TextDecoder("utf-8").decode(bytes).replace(/\r\n/g, "\n").trim();
    }
    throw new Error("Unsupported file format. Only .txt and .docx files are accepted.");
}
