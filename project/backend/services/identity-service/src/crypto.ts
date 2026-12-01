import { SignJWT, base64url, exportJWK, generateKeyPair, importJWK, jwtVerify, type JWK } from "jose";

export interface PublicJwk extends JWK {
    kty: string;
    kid: string;
    use: string;
    alg: string;
}

interface StoredRsaKeys {
    kid: string;
    publicJwk: PublicJwk;
    privateJwk: JWK;
}

const KEY_CACHE_KV_KEY = "identity:rsa-keypair:v1";
const JWT_ISSUER = "lexide-identity-service";

let cachedKeys: StoredRsaKeys | null = null;
let cachedPrivateCryptoKey: CryptoKey | Uint8Array | null = null;
let cachedPublicCryptoKey: CryptoKey | Uint8Array | null = null;

export async function sha256Hex(input: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
    return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
}

export async function hashPassword(password: string, existingSaltHex?: string): Promise<{ hashHex: string; saltHex: string }> {
    const salt = existingSaltHex
        ? new Uint8Array(existingSaltHex.match(/.{1,2}/g)!.map((h) => Number.parseInt(h, 16)))
        : crypto.getRandomValues(new Uint8Array(16));
    const saltHex = existingSaltHex ?? Array.from(salt).map((b) => b.toString(16).padStart(2, "0")).join("");

    const keyMaterial = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
    const derivedBits = await crypto.subtle.deriveBits(
        { name: "PBKDF2", salt, iterations: 100_000, hash: "SHA-256" },
        keyMaterial,
        256,
    );
    const hashHex = Array.from(new Uint8Array(derivedBits))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    return { hashHex, saltHex };
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i += 1) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
}

export async function getOrCreateRsaKeyPair(kv: KVNamespace): Promise<StoredRsaKeys> {
    if (cachedKeys) return cachedKeys;

    const existing = await kv.get<StoredRsaKeys>(KEY_CACHE_KV_KEY, "json");
    if (existing?.privateJwk && existing?.publicJwk) {
        cachedKeys = existing;
        return existing;
    }

    const { publicKey, privateKey } = await generateKeyPair("RS256", { extractable: true });
    const kid = `lexide-rsa-${crypto.randomUUID().slice(0, 8)}`;
    const pubJwkRaw = await exportJWK(publicKey);
    const privJwkRaw = await exportJWK(privateKey);

    const stored: StoredRsaKeys = {
        kid,
        publicJwk: { ...pubJwkRaw, kty: "RSA", kid, use: "sig", alg: "RS256" },
        privateJwk: { ...privJwkRaw, kid, use: "sig", alg: "RS256" },
    };

    await kv.put(KEY_CACHE_KV_KEY, JSON.stringify(stored));
    cachedKeys = stored;
    return stored;
}

export async function signRs256Jwt(
    kv: KVNamespace,
    claims: { sub: string; email: string; role: string },
    ttlSeconds: number,
): Promise<string> {
    const keys = await getOrCreateRsaKeyPair(kv);
    if (!cachedPrivateCryptoKey) {
        cachedPrivateCryptoKey = (await importJWK(keys.privateJwk, "RS256")) as CryptoKey;
    }

    return new SignJWT({ email: claims.email, role: claims.role })
        .setProtectedHeader({ alg: "RS256", typ: "JWT", kid: keys.kid })
        .setSubject(claims.sub)
        .setIssuer(JWT_ISSUER)
        .setIssuedAt()
        .setExpirationTime(`${ttlSeconds}s`)
        .sign(cachedPrivateCryptoKey);
}

export async function verifyRs256Jwt(
    kv: KVNamespace,
    token: string,
): Promise<{ sub: string; email: string; role: string; iss: string; iat: number; exp: number } | null> {
    try {
        const keys = await getOrCreateRsaKeyPair(kv);
        if (!cachedPublicCryptoKey) {
            cachedPublicCryptoKey = (await importJWK(keys.publicJwk, "RS256")) as CryptoKey;
        }
        const { payload } = await jwtVerify(token, cachedPublicCryptoKey, {
            algorithms: ["RS256"],
            issuer: JWT_ISSUER,
        });
        if (typeof payload.sub !== "string" || typeof payload.email !== "string" || typeof payload.role !== "string") {
            return null;
        }
        return {
            sub: payload.sub,
            email: payload.email,
            role: payload.role,
            iss: payload.iss ?? JWT_ISSUER,
            iat: payload.iat ?? 0,
            exp: payload.exp ?? 0,
        };
    } catch {
        return null;
    }
}

export function generateOpaqueRefreshToken(): string {
    return base64url.encode(crypto.getRandomValues(new Uint8Array(36)));
}
