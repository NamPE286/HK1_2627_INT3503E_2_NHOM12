import { prepareSaveIdempotency, type IdempotencyRow } from "./idempotency.model";

export interface UserRow {
    id: string;
    email: string;
    password_hash: string;
    password_salt: string;
    full_name: string;
    role: string;
    created_at: string;
}

export type UserPublicRow = Pick<UserRow, "id" | "email" | "full_name" | "role" | "created_at">;

export async function findUserIdByEmail(db: D1Database, email: string): Promise<string | null> {
    const row = await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<{ id: string }>();
    return row?.id ?? null;
}

export async function findUserByEmail(db: D1Database, email: string): Promise<UserRow | null> {
    return await db
        .prepare("SELECT id, email, password_hash, password_salt, full_name, role, created_at FROM users WHERE email = ?")
        .bind(email)
        .first<UserRow>();
}

export async function findUserById(db: D1Database, id: string): Promise<UserPublicRow | null> {
    return await db
        .prepare("SELECT id, email, full_name, role, created_at FROM users WHERE id = ?")
        .bind(id)
        .first<UserPublicRow>();
}

export async function createUser(
    db: D1Database,
    user: UserRow,
    idempotency?: IdempotencyRow,
): Promise<void> {
    const stmts: D1PreparedStatement[] = [
        db.prepare(
            "INSERT INTO users (id, email, password_hash, password_salt, full_name, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        ).bind(user.id, user.email, user.password_hash, user.password_salt, user.full_name, user.role, user.created_at),
    ];

    if (idempotency) {
        stmts.push(prepareSaveIdempotency(db, idempotency));
    }

    await db.batch(stmts);
}
