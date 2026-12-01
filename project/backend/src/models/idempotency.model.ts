export interface IdempotencyRow {
    scope: string;
    idem_key: string;
    payload_hash: string;
    status_code: number;
    response_body: string;
    created_at: string;
}

export async function findIdempotency(
    db: D1Database,
    scope: string,
    idemKey: string,
): Promise<IdempotencyRow | null> {
    return await db
        .prepare("SELECT * FROM idempotency_keys WHERE scope = ? AND idem_key = ?")
        .bind(scope, idemKey)
        .first<IdempotencyRow>();
}

export function prepareSaveIdempotency(
    db: D1Database,
    row: IdempotencyRow,
): D1PreparedStatement {
    return db
        .prepare(
            `INSERT OR IGNORE INTO idempotency_keys (scope, idem_key, payload_hash, status_code, response_body, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(row.scope, row.idem_key, row.payload_hash, row.status_code, row.response_body, row.created_at);
}
