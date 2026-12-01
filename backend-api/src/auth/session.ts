import { ProblemError } from "../lib/problem.js";
import type { EphemeralStore } from "../cache/ephemeral-store.js";

export const SESSION_COOKIE_NAME = "leximpact_session";

// Argon2id (Bun.password) theo khuyến nghị OWASP / RFC 9106: m = 64 MiB, t = 3
const ARGON2 = { algorithm: "argon2id", memoryCost: 65536, timeCost: 3 } as const;

export interface SessionRecord {
  userId: string;
  createdAt: string;
  expiresAt: string;
}

const sessionKey = (token: string) => `session:${token}`;
const activeSessionsKey = (userId: string) => `active-sessions:${userId}`;

export function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password, ARGON2);
}

export function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  return Bun.password.verify(password, storedHash);
}

async function readActiveTokens(store: EphemeralStore, userId: string): Promise<string[]> {
  const raw = await store.get(activeSessionsKey(userId));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
  } catch {
    return [];
  }
}

export async function createSession(
  store: EphemeralStore,
  userId: string,
  ttlSeconds: number,
): Promise<{ token: string; expiresAt: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = Buffer.from(bytes).toString("base64url");
  const now = Date.now();
  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + ttlSeconds * 1000).toISOString();

  await store.set(sessionKey(token), JSON.stringify({ userId, createdAt, expiresAt } satisfies SessionRecord), ttlSeconds);

  const existing = await readActiveTokens(store, userId);
  const active: string[] = [];
  for (const t of existing) {
    if (await store.get(sessionKey(t))) active.push(t);
  }
  active.push(token);
  await store.set(activeSessionsKey(userId), JSON.stringify(active), ttlSeconds);

  return { token, expiresAt };
}

export async function getSessionByToken(store: EphemeralStore, token: string): Promise<SessionRecord | null> {
  if (!token) return null;
  const raw = await store.get(sessionKey(token));
  if (!raw) return null;
  try {
    const record = JSON.parse(raw) as Partial<SessionRecord>;
    if (!record.userId || !record.expiresAt || Date.parse(record.expiresAt) <= Date.now()) {
      await store.delete(sessionKey(token));
      return null;
    }
    return {
      userId: record.userId,
      createdAt: record.createdAt ?? record.expiresAt,
      expiresAt: record.expiresAt,
    };
  } catch {
    return null;
  }
}

export async function revokeSession(store: EphemeralStore, token: string): Promise<void> {
  const record = await getSessionByToken(store, token);
  await store.delete(sessionKey(token));
  if (!record) return;

  const remaining = (await readActiveTokens(store, record.userId)).filter((t) => t !== token);
  if (remaining.length === 0) {
    await store.delete(activeSessionsKey(record.userId));
    return;
  }
  const ttlLeft = Math.max(1, Math.ceil((Date.parse(record.expiresAt) - Date.now()) / 1000));
  await store.set(activeSessionsKey(record.userId), JSON.stringify(remaining), ttlLeft);
}

/**
 * Thu hồi toàn bộ phiên đang hoạt động của một user khỏi Redis / RAM
 * (gọi khi Admin khóa tài khoản `user_status = SUSPENDED`).
 */
export async function revokeUserSessions(store: EphemeralStore, userId: string): Promise<void> {
  const tokens = await readActiveTokens(store, userId);
  for (const t of tokens) {
    await store.delete(sessionKey(t));
  }
  await store.delete(activeSessionsKey(userId));
}

/**
 * Trích xuất token phiên từ Request:
 * - Nếu request có header `Authorization`, chỉ chấp nhận `Bearer <token>` (tuyệt đối không fallback sang Cookie).
 * - Nếu không có header `Authorization`, đọc cookie `leximpact_session`.
 */
export function extractSessionToken(request: Request): string | null {
  if (request.headers.has("authorization")) {
    const authHeader = request.headers.get("authorization") ?? "";
    const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
    return match?.[1] ?? null;
  }

  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name !== SESSION_COOKIE_NAME) continue;
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!rawVal) return null;
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return null;
}

export function buildSessionCookie(token: string, maxAgeSeconds: number, isProduction: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    `Max-Age=${maxAgeSeconds}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (isProduction) parts.push("Secure");
  return parts.join("; ");
}

export function buildClearSessionCookie(isProduction: boolean): string {
  const parts = [`${SESSION_COOKIE_NAME}=`, "Path=/", "Max-Age=0", "HttpOnly", "SameSite=Lax"];
  if (isProduction) parts.push("Secure");
  return parts.join("; ");
}

export async function enforceRateLimit(
  store: EphemeralStore,
  key: string,
  limit: number,
  windowSeconds: number,
  enabled: boolean,
): Promise<void> {
  if (!enabled) return;
  const count = await store.increment(key, windowSeconds);
  if (count > limit) {
    throw new ProblemError(429, "RATE_LIMITED", "Quá nhiều yêu cầu, vui lòng thử lại sau.", {
      headers: { "Retry-After": String(windowSeconds) },
    });
  }
}
