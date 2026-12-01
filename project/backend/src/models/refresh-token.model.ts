export interface RefreshTokenRow {
    token_hash: string;
    user_id: string;
    family_id: string;
    expires_at: string;
    revoked: number;
}

export async function createRefreshToken(
    db: D1Database,
    row: {
        token_hash: string;
        family_id: string;
        user_id: string;
        expires_at: string;
        created_at: string;
    },
): Promise<void> {
    await db
        .prepare("INSERT INTO refresh_tokens (token_hash, family_id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?)")
        .bind(row.token_hash, row.family_id, row.user_id, row.expires_at, row.created_at)
        .run();
}

export async function findRefreshTokenByHash(db: D1Database, tokenHash: string): Promise<RefreshTokenRow | null> {
    return await db
        .prepare("SELECT token_hash, user_id, family_id, expires_at, revoked FROM refresh_tokens WHERE token_hash = ?")
        .bind(tokenHash)
        .first<RefreshTokenRow>();
}

export async function revokeRefreshTokenByHash(db: D1Database, tokenHash: string): Promise<void> {
    await db.prepare("UPDATE refresh_tokens SET revoked = 1 WHERE token_hash = ?").bind(tokenHash).run();
}

export async function revokeActiveRefreshTokenByHash(db: D1Database, tokenHash: string): Promise<void> {
    await db.prepare("UPDATE refresh_tokens SET revoked = 1 WHERE token_hash = ? AND revoked = 0").bind(tokenHash).run();
}

export async function revokeRefreshTokenFamily(db: D1Database, familyId: string): Promise<void> {
    await db.prepare("UPDATE refresh_tokens SET revoked = 1 WHERE family_id = ?").bind(familyId).run();
}
