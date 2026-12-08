import { base64url } from "jose";
import { z } from "zod";

const keysetCursorSchema = z
    .object({
        t: z.string().min(10).refine((v) => !Number.isNaN(Date.parse(v))),
        id: z.string().trim().min(1).max(64),
    })
    .strict();

export type KeysetCursor = z.infer<typeof keysetCursorSchema>;

export function encodeKeysetCursor(t: string, id: string): string {
    return base64url.encode(JSON.stringify({ t, id }));
}

export function decodeKeysetCursor(raw: string): KeysetCursor | null {
    if (!raw || raw.length > 128 || !/^[A-Za-z0-9_-]+$/.test(raw)) {
        return null;
    }
    try {
        const text = new TextDecoder().decode(base64url.decode(raw));
        const parsed = keysetCursorSchema.safeParse(JSON.parse(text));
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}

export function resolveKeysetCursor(cursor?: KeysetCursor | string): KeysetCursor | null {
    if (!cursor) return null;
    if (typeof cursor !== "string") return cursor;
    const decoded = decodeKeysetCursor(cursor);
    if (!decoded) {
        throw new Error("Invalid pagination cursor.");
    }
    return decoded;
}

export function paginateKeysetRows<T extends { id: string }>(
    results: T[],
    limit: number,
    getTimestamp: (row: T) => string,
): { rows: T[]; hasMore: boolean; nextCursor: string | null } {
    const hasMore = results.length > limit;
    const rows = hasMore ? results.slice(0, limit) : results;
    const last = rows[rows.length - 1];
    return {
        rows,
        hasMore,
        nextCursor: hasMore && last ? encodeKeysetCursor(getTimestamp(last), last.id) : null,
    };
}
