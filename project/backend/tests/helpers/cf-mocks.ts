import { Database } from "bun:sqlite";

export function createTestD1(migrationSql: string): D1Database {
    const db = new Database(":memory:");
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec(migrationSql);

    const sqlOf = new WeakMap<D1PreparedStatement, { sql: string; params: unknown[] }>();
    const makeStmt = (sql: string, params: unknown[] = []): D1PreparedStatement => {
        const stmt: D1PreparedStatement = {
        bind(...values: unknown[]) {
            return makeStmt(sql, values);
        },
        async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
            const row = db.query(sql).get(...(params as never[])) as Record<string, unknown> | null;
            if (!row) {
                return null;
            }
            return (col ? row[col] : row) as T;
        },
        async run() {
            db.query(sql).run(...(params as never[]));
            return { success: true, meta: {} } as D1Result;
        },
        async all<T = Record<string, unknown>>() {
            const results = db.query(sql).all(...(params as never[])) as T[];
            return { success: true, results, meta: {} } as D1Result<T>;
        },
        async raw() {
            return [] as never;
        },
        } as D1PreparedStatement;
        sqlOf.set(stmt, { sql, params });
        return stmt;
    };

    return {
        prepare: (sql: string) => makeStmt(sql),
        async batch<T = unknown>(stmts: D1PreparedStatement[]): Promise<D1Result<T>[]> {
            // Like real D1, a batch is one implicit transaction: any failing statement rolls back all of them.
            return db.transaction(() => stmts.map((stmt) => {
                const { sql, params } = sqlOf.get(stmt)!;
                db.query(sql).run(...(params as never[]));
                return { success: true, meta: {} } as D1Result<T>;
            }))();
        },
        async dump() {
            return new ArrayBuffer(0);
        },
        async exec(query: string) {
            db.exec(query);
            return { count: 1, duration: 0 };
        },
        withSession() {
            throw new Error("not implemented");
        },
    } as unknown as D1Database;
}

export function createMemoryKv(): KVNamespace {
    const store = new Map<string, string>();
    return {
        async get(key: string, type?: string) {
            const raw = store.get(key) ?? null;
            if (raw === null) {
                return null;
            }
            return type === "json" ? JSON.parse(raw) : raw;
        },
        async put(key: string, value: string) {
            store.set(key, value);
        },
        async delete(key: string) {
            store.delete(key);
        },
        async list() {
            return { keys: [], list_complete: true, cacheStatus: null };
        },
        async getWithMetadata() {
            return { value: null, metadata: null, cacheStatus: null };
        },
    } as unknown as KVNamespace;
}
