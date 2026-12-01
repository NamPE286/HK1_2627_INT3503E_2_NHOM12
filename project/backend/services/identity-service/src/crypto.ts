const KEY_STORAGE_KEY = "rs256:active_keypair:v1";

export interface StoredRsaKeyPair {
    kid: string;
    publicJwk: JsonWebKey & { kty: string; n: string; e: string; kid: string; use: string; alg: string };
    privateJwk: JsonWebKey;
}

export interface JwtPayload {
    sub: string;
    email: string;
    role: string;
    full_name: string;
    iat: number;
    exp: number;
    iss: string;
}

export function generateUuidV7(): string {
    const now = Date.now();
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);

    bytes[0] = Math.floor(now / 2 ** 40) & 0xff;
    bytes[1] = Math.floor(now / 2 ** 32) & 0xff;
    bytes[2] = Math.floor(now / 2 ** 24) & 0xff;
    bytes[3] = Math.floor(now / 2 ** 16) & 0xff;
    bytes[4] = Math.floor(now / 2 ** 8) & 0xff;
    bytes[5] = now & 0xff;
    bytes[6] = (bytes[6] & 0x0f) | 0x70;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;

    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function base64UrlEncode(input: Uint8Array | string): string {
    const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlDecode(input: string): Uint8Array<ArrayBuffer> {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
    const binary = atob(padded);
    const out = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) {
        out[i] = binary.charCodeAt(i);
    }
    return out;
}

export async function sha256Hex(value: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hashPassword(password: string, existingSalt?: string): Promise<{ hash: string; salt: string }> {
    const salt = existingSalt ?? base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));
    const keyMaterial = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(password),
        "PBKDF2",
        false,
        ["deriveBits"],
    );
    const bits = await crypto.subtle.deriveBits(
        {
            name: "PBKDF2",
            salt: new TextEncoder().encode(salt),
            iterations: 100_000,
            hash: "SHA-256",
        },
        keyMaterial,
        256,
    );
    const hash = Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, "0")).join("");
    return { hash, salt };
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
    const bytesA = new TextEncoder().encode(a);
    const bytesB = new TextEncoder().encode(b);
    if (bytesA.length !== bytesB.length) {
        return false;
    }
    let diff = 0;
    for (let i = 0; i < bytesA.length; i += 1) {
        diff |= bytesA[i] ^ bytesB[i];
    }
    return diff === 0;
}

export async function getOrCreateRsaKeyPair(kv: KVNamespace): Promise<StoredRsaKeyPair> {
    const cached = await kv.get<StoredRsaKeyPair>(KEY_STORAGE_KEY, "json");
    if (cached && cached.kid && cached.publicJwk && cached.privateJwk) {
        return cached;
    }

    const pair = await crypto.subtle.generateKey(
        {
            name: "RSASSA-PKCS1-v1_5",
            modulusLength: 2048,
            publicExponent: new Uint8Array([1, 0, 1]),
            hash: "SHA-256",
        },
        true,
        ["sign", "verify"],
    );

    const kid = `lexide-rsa-${crypto.randomUUID().slice(0, 8)}`;
    const exportedPublic = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
    const exportedPrivate = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;

    const stored: StoredRsaKeyPair = {
        kid,
        publicJwk: {
            kty: exportedPublic.kty ?? "RSA",
            n: exportedPublic.n ?? "",
            e: exportedPublic.e ?? "AQAB",
            kid,
            use: "sig",
            alg: "RS256",
        },
        privateJwk: exportedPrivate,
    };

    await kv.put(KEY_STORAGE_KEY, JSON.stringify(stored));
    return stored;
}

export async function signRs256Jwt(
    keyPair: StoredRsaKeyPair,
    claims: Omit<JwtPayload, "iat" | "exp" | "iss">,
    ttlSeconds: number,
): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: "RS256", typ: "JWT", kid: keyPair.kid };
    const payload: JwtPayload = {
        ...claims,
        iat: now,
        exp: now + ttlSeconds,
        iss: "lexide-identity-service",
    };

    const encodedHeader = base64UrlEncode(JSON.stringify(header));
    const encodedPayload = base64UrlEncode(JSON.stringify(payload));
    const signingInput = `${encodedHeader}.${encodedPayload}`;

    const privateKey = await crypto.subtle.importKey(
        "jwk",
        keyPair.privateJwk,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["sign"],
    );

    const signature = await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        privateKey,
        new TextEncoder().encode(signingInput),
    );

    return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}

export async function verifyRs256Jwt(keyPair: StoredRsaKeyPair, token: string): Promise<JwtPayload | null> {
    const parts = token.split(".");
    if (parts.length !== 3) {
        return null;
    }

    const [encodedHeader, encodedPayload, encodedSig] = parts;
    const signingInput = `${encodedHeader}.${encodedPayload}`;

    const publicKey = await crypto.subtle.importKey(
        "jwk",
        keyPair.publicJwk,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"],
    );

    const valid = await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        publicKey,
        base64UrlDecode(encodedSig),
        new TextEncoder().encode(signingInput),
    );
    if (!valid) {
        return null;
    }

    try {
        const decoded = JSON.parse(new TextDecoder().decode(base64UrlDecode(encodedPayload))) as JwtPayload;
        const now = Math.floor(Date.now() / 1000);
        if (typeof decoded.exp !== "number" || decoded.exp <= now) {
            return null;
        }
        return decoded;
    } catch {
        return null;
    }
}

export function generateOpaqueRefreshToken(): string {
    const raw = crypto.getRandomValues(new Uint8Array(32));
    return `rt_${base64UrlEncode(raw)}`;
}
