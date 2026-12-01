import { Hono, type Context } from "hono";
import type { EventEnvelope, ProblemDetails, WorkspaceEventData } from "../../../contracts/types";
import {
    generateOpaqueRefreshToken,
    generateUuidV7,
    getOrCreateRsaKeyPair,
    hashPassword,
    sha256Hex,
    signRs256Jwt,
    timingSafeEqualStrings,
    verifyRs256Jwt,
    type JwtPayload,
} from "./crypto";

export interface Env {
    SERVICE_NAME?: string;
    ACCESS_TOKEN_TTL_SECONDS?: string;
    REFRESH_TOKEN_TTL_SECONDS?: string;
    IDENTITY_DB: D1Database;
    IDENTITY_KV: KVNamespace;
    WORKSPACE_EVENTS_QUEUE: Queue<EventEnvelope<WorkspaceEventData>>;
}

interface UserRow {
    id: string;
    email: string;
    password_hash: string;
    password_salt: string;
    full_name: string;
    role: string;
    created_at: string;
}

interface RefreshTokenRow {
    token_hash: string;
    family_id: string;
    user_id: string;
    revoked: number;
    replaced_by_hash: string | null;
    expires_at: string;
}

interface WorkspaceRow {
    id: string;
    owner_user_id: string;
    name: string;
    description: string | null;
    status: string;
    created_at: string;
}

interface WorkspaceMemberRow {
    workspace_id: string;
    user_id: string;
    member_role: string;
}

interface IdempotencyRow {
    payload_hash: string;
    status_code: number;
    response_body: string;
}

let totalRequests = 0;
let totalLatencyMs = 0;

function logJson(level: "info" | "warn" | "error", correlationId: string, msg: string, extra?: Record<string, unknown>): void {
    console.log(JSON.stringify({
        ts: new Date().toISOString(),
        level,
        service: "identity-service",
        correlation_id: correlationId,
        msg,
        ...extra,
    }));
}

function getCorrelationId(c: Context<{ Bindings: Env }>): string {
    return c.req.header("x-correlation-id") ?? crypto.randomUUID();
}

function problemResponse(
    c: Context<{ Bindings: Env }>,
    status: number,
    slug: string,
    title: string,
    detail: string,
    errors?: Array<{ field: string; message: string }>,
): Response {
    const correlationId = getCorrelationId(c);
    const body: ProblemDetails = {
        type: `https://lexide.local/problems/${slug}`,
        title,
        status,
        detail,
        instance: new URL(c.req.url).pathname,
        correlation_id: correlationId,
        ...(errors ? { errors } : {}),
    };
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            "content-type": "application/problem+json; charset=utf-8",
            "x-correlation-id": correlationId,
        },
    });
}

async function authenticateBearer(c: Context<{ Bindings: Env }>): Promise<JwtPayload | null> {
    const authHeader = c.req.header("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return null;
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
        return null;
    }
    const keyPair = await getOrCreateRsaKeyPair(c.env.IDENTITY_KV);
    return verifyRs256Jwt(keyPair, token);
}

async function flushOutboxEvent(
    env: Env,
    envelope: EventEnvelope<WorkspaceEventData>,
    correlationId: string,
): Promise<void> {
    try {
        await env.WORKSPACE_EVENTS_QUEUE.send(envelope);
        await env.IDENTITY_DB.prepare(
            "UPDATE outbox_events SET published_at = ? WHERE event_id = ?",
        ).bind(new Date().toISOString(), envelope.event_id).run();
    } catch (err) {
        logJson("warn", correlationId, "outbox relay deferred", {
            event_id: envelope.event_id,
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

export function createIdentityApp(): Hono<{ Bindings: Env }> {
    const app = new Hono<{ Bindings: Env }>();

    app.use("*", async (c, next) => {
        const start = performance.now();
        const correlationId = getCorrelationId(c);
        c.header("X-Correlation-Id", correlationId);
        await next();
        const durationMs = Number((performance.now() - start).toFixed(2));
        totalRequests += 1;
        totalLatencyMs += durationMs;
        logJson("info", correlationId, "request completed", {
            method: c.req.method,
            path: new URL(c.req.url).pathname,
            status: c.res.status,
            duration_ms: durationMs,
        });
    });

    app.get("/healthz", (c) => c.json({ status: "ok", service: "identity-service", version: "1.0.0" }));

    app.get("/ready", async (c) => {
        try {
            await c.env.IDENTITY_DB.prepare("SELECT 1 AS ok").first();
            await getOrCreateRsaKeyPair(c.env.IDENTITY_KV);
            return c.json({
                status: "ready",
                service: "identity-service",
                checks: { d1: "ok", kv_jwks: "ok" },
            });
        } catch (err) {
            return problemResponse(c, 503, "not-ready", "Service Unavailable", err instanceof Error ? err.message : "Dependency check failed");
        }
    });

    app.get("/metrics", (c) => c.json({
        service: "identity-service",
        total_requests: totalRequests,
        avg_latency_ms: totalRequests > 0 ? Number((totalLatencyMs / totalRequests).toFixed(2)) : 0,
    }));

    app.get("/.well-known/jwks.json", async (c) => {
        const keyPair = await getOrCreateRsaKeyPair(c.env.IDENTITY_KV);
        return c.json({ keys: [keyPair.publicJwk] });
    });

    app.post("/api/v1/auth/register", async (c) => {
        let body: { email?: string; password?: string; full_name?: string };
        try {
            body = await c.req.json();
        } catch {
            return problemResponse(c, 400, "invalid-json", "Bad Request", "Malformed JSON request body.");
        }

        const email = (body.email ?? "").trim().toLowerCase();
        const password = body.password ?? "";
        const fullName = (body.full_name ?? "").trim();

        const errors: Array<{ field: string; message: string }> = [];
        if (!email || !email.includes("@")) {
            errors.push({ field: "email", message: "Valid email is required." });
        }
        if (password.length < 8) {
            errors.push({ field: "password", message: "Password must be at least 8 characters." });
        }
        if (!fullName) {
            errors.push({ field: "full_name", message: "Full name is required." });
        }
        if (errors.length > 0) {
            return problemResponse(c, 400, "validation-error", "Bad Request", "Invalid registration payload.", errors);
        }

        const idemKey = c.req.header("idempotency-key")?.trim();
        const payloadHash = await sha256Hex(JSON.stringify({ email, full_name: fullName }));
        if (idemKey) {
            const existingIdem = await c.env.IDENTITY_DB.prepare(
                "SELECT payload_hash, status_code, response_body FROM idempotency_keys WHERE idem_key = ? AND endpoint = ?",
            ).bind(idemKey, "POST /api/v1/auth/register").first<IdempotencyRow>();

            if (existingIdem) {
                if (existingIdem.payload_hash !== payloadHash) {
                    return problemResponse(c, 409, "idempotency-conflict", "Conflict", "Idempotency-Key reused with different payload.");
                }
                return new Response(existingIdem.response_body, {
                    status: existingIdem.status_code,
                    headers: {
                        "content-type": "application/json; charset=utf-8",
                        "x-correlation-id": getCorrelationId(c),
                    },
                });
            }
        }

        const existingUser = await c.env.IDENTITY_DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<{ id: string }>();
        if (existingUser) {
            return problemResponse(c, 409, "email-exists", "Conflict", `User with email ${email} already exists.`);
        }

        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const { hash, salt } = await hashPassword(password);
        const profile = { id, email, full_name: fullName, role: "DRAFTER", created_at: now };

        await c.env.IDENTITY_DB.prepare(
            "INSERT INTO users (id, email, password_hash, password_salt, full_name, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        ).bind(id, email, hash, salt, fullName, "DRAFTER", now).run();

        if (idemKey) {
            await c.env.IDENTITY_DB.prepare(
                "INSERT OR IGNORE INTO idempotency_keys (idem_key, endpoint, payload_hash, status_code, response_body, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            ).bind(idemKey, "POST /api/v1/auth/register", payloadHash, 201, JSON.stringify(profile), now).run();
        }

        c.header("Location", `/api/v1/users/${id}`);
        return c.json(profile, 201);
    });

    app.post("/api/v1/auth/login", async (c) => {
        let body: { email?: string; password?: string };
        try {
            body = await c.req.json();
        } catch {
            return problemResponse(c, 400, "invalid-json", "Bad Request", "Malformed JSON request body.");
        }

        const email = (body.email ?? "").trim().toLowerCase();
        const password = body.password ?? "";
        if (!email || !password) {
            return problemResponse(c, 400, "validation-error", "Bad Request", "Email and password are required.");
        }

        const user = await c.env.IDENTITY_DB.prepare(
            "SELECT id, email, password_hash, password_salt, full_name, role, created_at FROM users WHERE email = ?",
        ).bind(email).first<UserRow>();

        if (!user) {
            return problemResponse(c, 401, "invalid-credentials", "Unauthorized", "Invalid email or password.");
        }

        const { hash } = await hashPassword(password, user.password_salt);
        if (!timingSafeEqualStrings(hash, user.password_hash)) {
            return problemResponse(c, 401, "invalid-credentials", "Unauthorized", "Invalid email or password.");
        }

        const accessTtl = Number(c.env.ACCESS_TOKEN_TTL_SECONDS ?? "3600");
        const refreshTtl = Number(c.env.REFRESH_TOKEN_TTL_SECONDS ?? "604800");
        const keyPair = await getOrCreateRsaKeyPair(c.env.IDENTITY_KV);
        const accessToken = await signRs256Jwt(
            keyPair,
            { sub: user.id, email: user.email, role: user.role, full_name: user.full_name },
            accessTtl,
        );

        const refreshToken = generateOpaqueRefreshToken();
        const refreshHash = await sha256Hex(refreshToken);
        const familyId = crypto.randomUUID();
        const now = new Date();
        const expiresAt = new Date(now.getTime() + refreshTtl * 1000).toISOString();

        await c.env.IDENTITY_DB.prepare(
            "INSERT INTO refresh_tokens (token_hash, family_id, user_id, revoked, expires_at, created_at) VALUES (?, ?, ?, 0, ?, ?)",
        ).bind(refreshHash, familyId, user.id, expiresAt, now.toISOString()).run();

        return c.json({
            access_token: accessToken,
            refresh_token: refreshToken,
            token_type: "Bearer",
            expires_in: accessTtl,
            user: {
                id: user.id,
                email: user.email,
                full_name: user.full_name,
                role: user.role,
                created_at: user.created_at,
            },
        });
    });

    app.post("/api/v1/auth/refresh", async (c) => {
        let body: { refresh_token?: string };
        try {
            body = await c.req.json();
        } catch {
            return problemResponse(c, 400, "invalid-json", "Bad Request", "Malformed JSON request body.");
        }

        const rawToken = (body.refresh_token ?? "").trim();
        if (rawToken.length < 20) {
            return problemResponse(c, 400, "validation-error", "Bad Request", "Valid refresh_token is required in request body.");
        }

        const tokenHash = await sha256Hex(rawToken);
        const tokenRow = await c.env.IDENTITY_DB.prepare(
            "SELECT token_hash, family_id, user_id, revoked, replaced_by_hash, expires_at FROM refresh_tokens WHERE token_hash = ?",
        ).bind(tokenHash).first<RefreshTokenRow>();

        if (!tokenRow) {
            return problemResponse(c, 401, "invalid-refresh-token", "Unauthorized", "Refresh token is unknown.");
        }

        if (tokenRow.revoked === 1) {
            // Token reuse detected -> revoke entire family
            await c.env.IDENTITY_DB.prepare("UPDATE refresh_tokens SET revoked = 1 WHERE family_id = ?").bind(tokenRow.family_id).run();
            return problemResponse(c, 401, "refresh-token-reused", "Unauthorized", "Refresh token reuse detected; token family revoked.");
        }

        if (Date.parse(tokenRow.expires_at) <= Date.now()) {
            return problemResponse(c, 401, "refresh-token-expired", "Unauthorized", "Refresh token has expired.");
        }

        const user = await c.env.IDENTITY_DB.prepare(
            "SELECT id, email, password_hash, password_salt, full_name, role, created_at FROM users WHERE id = ?",
        ).bind(tokenRow.user_id).first<UserRow>();
        if (!user) {
            return problemResponse(c, 401, "invalid-refresh-token", "Unauthorized", "Account no longer exists.");
        }

        const accessTtl = Number(c.env.ACCESS_TOKEN_TTL_SECONDS ?? "3600");
        const refreshTtl = Number(c.env.REFRESH_TOKEN_TTL_SECONDS ?? "604800");
        const keyPair = await getOrCreateRsaKeyPair(c.env.IDENTITY_KV);
        const accessToken = await signRs256Jwt(
            keyPair,
            { sub: user.id, email: user.email, role: user.role, full_name: user.full_name },
            accessTtl,
        );

        const nextRefreshToken = generateOpaqueRefreshToken();
        const nextHash = await sha256Hex(nextRefreshToken);
        const now = new Date();
        const expiresAt = new Date(now.getTime() + refreshTtl * 1000).toISOString();

        await c.env.IDENTITY_DB.batch([
            c.env.IDENTITY_DB.prepare("UPDATE refresh_tokens SET revoked = 1, replaced_by_hash = ? WHERE token_hash = ?").bind(nextHash, tokenHash),
            c.env.IDENTITY_DB.prepare(
                "INSERT INTO refresh_tokens (token_hash, family_id, user_id, revoked, expires_at, created_at) VALUES (?, ?, ?, 0, ?, ?)",
            ).bind(nextHash, tokenRow.family_id, user.id, expiresAt, now.toISOString()),
        ]);

        return c.json({
            access_token: accessToken,
            refresh_token: nextRefreshToken,
            token_type: "Bearer",
            expires_in: accessTtl,
            user: {
                id: user.id,
                email: user.email,
                full_name: user.full_name,
                role: user.role,
                created_at: user.created_at,
            },
        });
    });

    app.post("/api/v1/auth/logout", async (c) => {
        let body: { refresh_token?: string };
        try {
            body = await c.req.json();
        } catch {
            return problemResponse(c, 400, "invalid-json", "Bad Request", "Malformed JSON request body.");
        }

        const rawToken = (body.refresh_token ?? "").trim();
        if (!rawToken) {
            return problemResponse(c, 400, "validation-error", "Bad Request", "refresh_token is required.");
        }

        const tokenHash = await sha256Hex(rawToken);
        await c.env.IDENTITY_DB.prepare("UPDATE refresh_tokens SET revoked = 1 WHERE token_hash = ?").bind(tokenHash).run();
        return new Response(null, { status: 204, headers: { "x-correlation-id": getCorrelationId(c) } });
    });

    app.get("/api/v1/workspaces", async (c) => {
        const claims = await authenticateBearer(c);
        if (!claims) {
            return problemResponse(c, 401, "unauthorized", "Unauthorized", "Valid Bearer token is required.");
        }

        const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? "20") || 20));
        const cursor = c.req.query("cursor") ?? null;

        const rows = cursor
            ? await c.env.IDENTITY_DB.prepare(
                `SELECT w.id, w.owner_user_id, w.name, w.description, w.status, w.created_at
                 FROM workspaces w
                 INNER JOIN workspace_members m ON m.workspace_id = w.id
                 WHERE m.user_id = ? AND w.status = 'ACTIVE' AND w.created_at < ?
                 ORDER BY w.created_at DESC
                 LIMIT ?`,
            ).bind(claims.sub, cursor, limit + 1).all<WorkspaceRow>()
            : await c.env.IDENTITY_DB.prepare(
                `SELECT w.id, w.owner_user_id, w.name, w.description, w.status, w.created_at
                 FROM workspaces w
                 INNER JOIN workspace_members m ON m.workspace_id = w.id
                 WHERE m.user_id = ? AND w.status = 'ACTIVE'
                 ORDER BY w.created_at DESC
                 LIMIT ?`,
            ).bind(claims.sub, limit + 1).all<WorkspaceRow>();

        const list = rows.results ?? [];
        const hasMore = list.length > limit;
        const items = hasMore ? list.slice(0, limit) : list;
        const nextCursor = hasMore ? items[items.length - 1].created_at : null;

        return c.json({
            items,
            pagination: { limit, has_more: hasMore, next_cursor: nextCursor },
        });
    });

    app.post("/api/v1/workspaces", async (c) => {
        const claims = await authenticateBearer(c);
        if (!claims) {
            return problemResponse(c, 401, "unauthorized", "Unauthorized", "Valid Bearer token is required.");
        }

        let body: { name?: string; description?: string | null };
        try {
            body = await c.req.json();
        } catch {
            return problemResponse(c, 400, "invalid-json", "Bad Request", "Malformed JSON request body.");
        }

        const name = (body.name ?? "").trim();
        if (!name) {
            return problemResponse(c, 400, "validation-error", "Bad Request", "Workspace name is required.");
        }

        const workspaceId = crypto.randomUUID();
        const now = new Date().toISOString();
        const correlationId = getCorrelationId(c);
        const eventId = generateUuidV7();
        const envelope: EventEnvelope<WorkspaceEventData> = {
            event_id: eventId,
            event_type: "workspace.created",
            event_version: 1,
            occurred_at: now,
            correlation_id: correlationId,
            workspace_id: workspaceId,
            producer: "identity-service",
            data: { workspace_id: workspaceId, name, owner_user_id: claims.sub },
        };

        await c.env.IDENTITY_DB.batch([
            c.env.IDENTITY_DB.prepare(
                "INSERT INTO workspaces (id, owner_user_id, name, description, status, created_at) VALUES (?, ?, ?, ?, 'ACTIVE', ?)",
            ).bind(workspaceId, claims.sub, name, body.description ?? null, now),
            c.env.IDENTITY_DB.prepare(
                "INSERT INTO workspace_members (workspace_id, user_id, member_role, created_at) VALUES (?, ?, 'OWNER', ?)",
            ).bind(workspaceId, claims.sub, now),
            c.env.IDENTITY_DB.prepare(
                "INSERT INTO outbox_events (event_id, event_type, workspace_id, correlation_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            ).bind(eventId, "workspace.created", workspaceId, correlationId, JSON.stringify(envelope), now),
        ]);

        const relayPromise = flushOutboxEvent(c.env, envelope, correlationId);
        try {
            c.executionCtx.waitUntil(relayPromise);
        } catch {
            await relayPromise;
        }

        c.header("Location", `/api/v1/workspaces/${workspaceId}`);
        return c.json({
            id: workspaceId,
            owner_user_id: claims.sub,
            name,
            description: body.description ?? null,
            status: "ACTIVE",
            created_at: now,
        }, 201);
    });

    app.get("/api/v1/workspaces/:workspaceId", async (c) => {
        const claims = await authenticateBearer(c);
        if (!claims) {
            return problemResponse(c, 401, "unauthorized", "Unauthorized", "Valid Bearer token is required.");
        }

        const workspaceId = c.req.param("workspaceId");
        const member = await c.env.IDENTITY_DB.prepare(
            "SELECT member_role FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
        ).bind(workspaceId, claims.sub).first<{ member_role: string }>();

        if (!member) {
            return problemResponse(c, 403, "forbidden", "Forbidden", "You are not a member of this workspace.");
        }

        const workspace = await c.env.IDENTITY_DB.prepare(
            "SELECT id, owner_user_id, name, description, status, created_at FROM workspaces WHERE id = ?",
        ).bind(workspaceId).first<WorkspaceRow>();
        if (!workspace || workspace.status !== "ACTIVE") {
            return problemResponse(c, 404, "not-found", "Not Found", "Workspace not found.");
        }

        return c.json(workspace);
    });

    app.delete("/api/v1/workspaces/:workspaceId", async (c) => {
        const claims = await authenticateBearer(c);
        if (!claims) {
            return problemResponse(c, 401, "unauthorized", "Unauthorized", "Valid Bearer token is required.");
        }

        const workspaceId = c.req.param("workspaceId");
        const member = await c.env.IDENTITY_DB.prepare(
            "SELECT member_role FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
        ).bind(workspaceId, claims.sub).first<{ member_role: string }>();

        if (!member || member.member_role !== "OWNER") {
            return problemResponse(c, 403, "forbidden", "Forbidden", "Only workspace OWNER can delete a workspace.");
        }

        const workspace = await c.env.IDENTITY_DB.prepare(
            "SELECT id, owner_user_id, name, description, status, created_at FROM workspaces WHERE id = ?",
        ).bind(workspaceId).first<WorkspaceRow>();
        if (!workspace) {
            return problemResponse(c, 404, "not-found", "Not Found", "Workspace not found.");
        }

        const now = new Date().toISOString();
        const correlationId = getCorrelationId(c);
        const eventId = generateUuidV7();
        const envelope: EventEnvelope<WorkspaceEventData> = {
            event_id: eventId,
            event_type: "workspace.deleted",
            event_version: 1,
            occurred_at: now,
            correlation_id: correlationId,
            workspace_id: workspaceId,
            producer: "identity-service",
            data: { workspace_id: workspaceId, name: workspace.name, owner_user_id: workspace.owner_user_id },
        };

        await c.env.IDENTITY_DB.batch([
            c.env.IDENTITY_DB.prepare("UPDATE workspaces SET status = 'DELETING' WHERE id = ?").bind(workspaceId),
            c.env.IDENTITY_DB.prepare(
                "INSERT INTO outbox_events (event_id, event_type, workspace_id, correlation_id, payload, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            ).bind(eventId, "workspace.deleted", workspaceId, correlationId, JSON.stringify(envelope), now),
        ]);

        const relayPromise = flushOutboxEvent(c.env, envelope, correlationId);
        try {
            c.executionCtx.waitUntil(relayPromise);
        } catch {
            await relayPromise;
        }

        return c.json({ ...workspace, status: "DELETING" }, 202);
    });

    app.post("/api/v1/workspaces/:workspaceId/members", async (c) => {
        const claims = await authenticateBearer(c);
        if (!claims) {
            return problemResponse(c, 401, "unauthorized", "Unauthorized", "Valid Bearer token is required.");
        }

        const workspaceId = c.req.param("workspaceId");
        const actor = await c.env.IDENTITY_DB.prepare(
            "SELECT member_role FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
        ).bind(workspaceId, claims.sub).first<{ member_role: string }>();

        if (!actor || actor.member_role !== "OWNER") {
            return problemResponse(c, 403, "forbidden", "Forbidden", "Only workspace OWNER can add members.");
        }

        let body: { email?: string; member_role?: string };
        try {
            body = await c.req.json();
        } catch {
            return problemResponse(c, 400, "invalid-json", "Bad Request", "Malformed JSON request body.");
        }

        const email = (body.email ?? "").trim().toLowerCase();
        const memberRole = body.member_role ?? "EDITOR";
        if (!email || !["OWNER", "EDITOR", "VIEWER"].includes(memberRole)) {
            return problemResponse(c, 400, "validation-error", "Bad Request", "Valid email and member_role (OWNER|EDITOR|VIEWER) are required.");
        }

        const targetUser = await c.env.IDENTITY_DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<{ id: string }>();
        if (!targetUser) {
            return problemResponse(c, 404, "not-found", "Not Found", `User ${email} not found.`);
        }

        await c.env.IDENTITY_DB.prepare(
            "INSERT INTO workspace_members (workspace_id, user_id, member_role, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(workspace_id, user_id) DO UPDATE SET member_role = excluded.member_role",
        ).bind(workspaceId, targetUser.id, memberRole, new Date().toISOString()).run();

        return c.json({ workspace_id: workspaceId, user_id: targetUser.id, member_role: memberRole }, 201);
    });

    app.get("/internal/v1/workspaces/:workspaceId/authorize", async (c) => {
        const workspaceId = c.req.param("workspaceId");
        const userId = c.req.query("user_id");
        if (!userId) {
            return problemResponse(c, 400, "validation-error", "Bad Request", "user_id query parameter is required.");
        }

        const workspace = await c.env.IDENTITY_DB.prepare(
            "SELECT id, status FROM workspaces WHERE id = ?",
        ).bind(workspaceId).first<{ id: string; status: string }>();
        if (!workspace || workspace.status !== "ACTIVE") {
            return c.json({ allowed: false, role: null });
        }

        const member = await c.env.IDENTITY_DB.prepare(
            "SELECT workspace_id, user_id, member_role FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
        ).bind(workspaceId, userId).first<WorkspaceMemberRow>();

        return c.json({
            allowed: Boolean(member),
            role: member?.member_role ?? null,
        });
    });

    app.onError((err, c) => {
        const correlationId = getCorrelationId(c);
        logJson("error", correlationId, "unhandled error", { error: err.message });
        return problemResponse(c, 500, "internal-error", "Internal Server Error", "An unexpected error occurred.");
    });

    return app;
}

const app = createIdentityApp();

export default {
    fetch: app.fetch,
};
