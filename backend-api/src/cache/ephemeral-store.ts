import Redis from "ioredis";
import { log } from "../lib/logger.js";

/**
 * Kho lưu trữ key-value ngắn hạn (TTL) cho session, rate limiting và idempotency cache.
 * - Khi có `REDIS_URL` → lưu trên Redis.
 * - Khi chưa triển khai Redis → tự động fallback sang RAM in-memory (`InMemoryTTLStore`).
 */
export interface EphemeralStore {
  readonly kind: "redis" | "memory";
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttl?: number): Promise<void>;
  delete(key: string): Promise<void>;
  increment(key: string, ttl: number): Promise<number>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

const REDIS_INCREMENT_SCRIPT = `
local count = redis.call("INCR", KEYS[1])
if count == 1 and tonumber(ARGV[1]) > 0 then
  redis.call("EXPIRE", KEYS[1], ARGV[1])
end
return count
`;

interface Entry {
  value: string;
  expiresAt?: number;
}

export class InMemoryTTLStore implements EphemeralStore {
  readonly kind = "memory" as const;
  private readonly store = new Map<string, Entry>();

  get = async (key: string): Promise<string | null> => {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== undefined && Date.now() >= entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  };

  increment = async (key: string, ttl: number): Promise<number> => {
    const now = Date.now();
    const entry = this.store.get(key);
    if (entry && (entry.expiresAt === undefined || now < entry.expiresAt)) {
      const next = (Number.parseInt(entry.value, 10) || 0) + 1;
      entry.value = String(next);
      return next;
    }
    const expiresAt = ttl > 0 ? now + ttl * 1000 : undefined;
    this.store.set(key, { value: "1", expiresAt });
    return 1;
  };

  set = async (key: string, value: string, ttl?: number): Promise<void> => {
    const expiresAt = ttl !== undefined && ttl > 0 ? Date.now() + ttl * 1000 : undefined;
    this.store.set(key, { value, expiresAt });
  };

  delete = async (key: string): Promise<void> => {
    this.store.delete(key);
  };

  ping = async (): Promise<boolean> => {
    return true;
  };

  close = async (): Promise<void> => {
    this.store.clear();
  };
}

export class RedisTTLStore implements EphemeralStore {
  readonly kind = "redis" as const;
  private readonly client: Redis;

  constructor(redisUrl: string, keyPrefix = "leximpact:") {
    this.client = new Redis(redisUrl, {
      keyPrefix,
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
    });
  }

  get = async (key: string): Promise<string | null> => {
    return this.client.get(key);
  };

  increment = async (key: string, ttl: number): Promise<number> => {
    const seconds = ttl > 0 ? Math.ceil(ttl) : 0;
    const result = await this.client.eval(REDIS_INCREMENT_SCRIPT, 1, key, seconds);
    return Number(result);
  };

  set = async (key: string, value: string, ttl?: number): Promise<void> => {
    if (ttl !== undefined && ttl > 0) {
      await this.client.set(key, value, "EX", Math.ceil(ttl));
      return;
    }
    await this.client.set(key, value);
  };

  delete = async (key: string): Promise<void> => {
    await this.client.del(key);
  };

  ping = async (): Promise<boolean> => {
    const res = await this.client.ping();
    return res === "PONG";
  };

  close = async (): Promise<void> => {
    await this.client.quit();
  };
}

export function createEphemeralStore(redisUrl?: string): EphemeralStore {
  if (redisUrl) {
    log("info", "ephemeral_store_init", { backend: "redis" });
    return new RedisTTLStore(redisUrl);
  }
  log("info", "ephemeral_store_init", { backend: "memory", reason: "REDIS_URL not configured" });
  return new InMemoryTTLStore();
}
