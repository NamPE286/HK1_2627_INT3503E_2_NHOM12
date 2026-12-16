import type { Context } from "hono";
import type { PublicJwk } from "../lib/crypto";
import type { AppEnv } from "../types";
import { API_VERSION } from "../lib/version";
import { renderJson } from "./common.view";

const SERVICE_NAME = "lexide-backend";
const SERVICE_VERSION = API_VERSION;

export function renderRoot(c: Context<AppEnv>, frontendUrl: string | null): Response {
    return renderJson(c, {
        service: SERVICE_NAME,
        version: SERVICE_VERSION,
        status: "ok",
        frontend_url: frontendUrl,
    });
}

export function renderHealthz(c: Context<AppEnv>): Response {
    return renderJson(c, {
        status: "ok",
        service: SERVICE_NAME,
        version: SERVICE_VERSION,
    });
}

export function renderReady(c: Context<AppEnv>, checks: { db: string; jwks: string }): Response {
    return renderJson(c, {
        status: "ready",
        service: SERVICE_NAME,
        checks,
    });
}

export function renderJwks(c: Context<AppEnv>, publicJwk: PublicJwk): Response {
    return renderJson(c, { keys: [publicJwk] });
}
