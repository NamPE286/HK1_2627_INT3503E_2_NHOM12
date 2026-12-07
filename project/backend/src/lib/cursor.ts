export interface KeysetCursor {
    t: string;
    id: string;
}

/**
 * Encode a keyset pagination pair (timestamp, id) as a URL-safe base64 token.
 */
export function encodeKeysetCursor(t: string, id: string): string {
    const json = JSON.stringify({ t, id });
    return btoa(json).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * Decode and validate an opaque base64url keyset cursor.
 * Returns null if the cursor is malformed or missing valid (t, id) fields.
 */
export function decodeKeysetCursor(raw: string): KeysetCursor | null {
    if (!raw || raw.length > 128 || !/^[A-Za-z0-9_-]+$/.test(raw)) {
        return null;
    }

    try {
        const padded = raw.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(raw.length / 4) * 4, "=");
        const parsed = JSON.parse(atob(padded)) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            return null;
        }
        const keys = Object.keys(parsed);
        if (keys.length !== 2 || !keys.includes("t") || !keys.includes("id")) {
            return null;
        }
        const { t, id } = parsed as { t: unknown; id: unknown };
        if (typeof t !== "string" || typeof id !== "string") {
            return null;
        }
        if (t.length < 10 || Number.isNaN(Date.parse(t))) {
            return null;
        }
        if (id.trim().length === 0 || id.length > 64) {
            return null;
        }
        return { t, id };
    } catch {
        return null;
    }
}
