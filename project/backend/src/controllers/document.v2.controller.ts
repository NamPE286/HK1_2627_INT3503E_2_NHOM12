import type { Context } from "hono";
import { findDocumentById, findDocumentMetadata } from "../models/document.model";
import type { AppEnv } from "../types";
import { renderDocumentV2 } from "../views/document.view";
import { problemResponse } from "../views/problem.view";

const notFound = (c: Context<AppEnv>) =>
    problemResponse(c, 404, "document-not-found", "Document Not Found", "Document does not exist in this workspace.");

/** So If-None-Match với ETag: chấp nhận danh sách, `*` và tiền tố weak `W/` (RFC 9110). */
function matchesEtag(header: string | undefined, etag: string): boolean {
    return (header ?? "").split(",").map((t) => t.trim().replace(/^W\//, "")).some((t) => t === "*" || t === etag);
}

export const DocumentV2Controller = {
    /** Chỉ metadata và mục lục, không có `content`. */
    async get(c: Context<AppEnv>): Promise<Response> {
        const doc = await findDocumentMetadata(c.env.DB, c.get("workspaceId")!, c.req.param("id")!);
        return doc ? renderDocumentV2(c, doc) : notFound(c);
    },

    /** Nội dung dạng text/plain. Client gửi lại ETag cũ: nội dung chưa đổi thì nhận 304, không phải tải lại. */
    async getContent(c: Context<AppEnv>): Promise<Response> {
        const id = c.req.param("id")!;
        const workspaceId = c.get("workspaceId")!;
        const ifNoneMatch = c.req.header("if-none-match");
        if (ifNoneMatch) {
            const meta = await findDocumentMetadata(c.env.DB, workspaceId, id);
            if (!meta) return notFound(c);
            const etag = `"${meta.content_hash}"`;
            if (matchesEtag(ifNoneMatch, etag)) {
                return c.body(null, 304, { etag, "cache-control": "private, no-cache" });
            }
        }
        const doc = await findDocumentById(c.env.DB, workspaceId, id);
        if (!doc) return notFound(c);
        return c.text(doc.content, 200, {
            etag: `"${doc.content_hash}"`,
            "cache-control": "private, no-cache",
            "x-content-type-options": "nosniff",
        });
    },
};
