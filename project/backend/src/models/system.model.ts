import { getOrCreateRsaKeyPair } from "../lib/crypto";

export async function checkDatabase(db: D1Database): Promise<void> {
    await db.prepare("SELECT 1").first();
}

export async function getOrCreateJwks(kv: KVNamespace) {
    return await getOrCreateRsaKeyPair(kv);
}
