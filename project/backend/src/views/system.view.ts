import type { Context } from "hono";
import type { PublicJwk } from "../lib/crypto";
import type { AppEnv } from "../types";

export function renderRoot(c: Context<AppEnv>, frontendUrl: string | null): Response {
    return c.json({
        service: "lexide-backend",
        version: "1.0.0",
        status: "ok",
        frontend_url: frontendUrl,
    });
}

export function renderHealthz(c: Context<AppEnv>): Response {
    return c.json({
        status: "ok",
        service: "lexide-backend",
        version: "1.0.0",
    });
}

export function renderReady(c: Context<AppEnv>, checks: { db: string; jwks: string }): Response {
    return c.json({
        status: "ready",
        service: "lexide-backend",
        checks,
    }, 200);
}

export function renderJwks(c: Context<AppEnv>, publicJwk: PublicJwk): Response {
    return c.json({ keys: [publicJwk] }, 200);
}
