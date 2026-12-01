import type { Context } from "hono";
import { checkDatabase, getOrCreateJwks } from "../models/system.model";
import type { AppEnv } from "../types";
import { problemResponse } from "../views/problem.view";
import { renderHealthz, renderReady, renderRoot } from "../views/system.view";

export const SystemController = {
    root(c: Context<AppEnv>): Response {
        return renderRoot(c, c.env.FRONTEND_URL ?? null);
    },

    healthz(c: Context<AppEnv>): Response {
        return renderHealthz(c);
    },

    async ready(c: Context<AppEnv>): Promise<Response> {
        try {
            await checkDatabase(c.env.DB);
            const keys = await getOrCreateJwks(c.env.KV);
            return renderReady(c, {
                db: "ok",
                jwks: keys.publicJwk ? "ok" : "uninitialized",
            });
        } catch (err) {
            return problemResponse(
                c,
                503,
                "not-ready",
                "Service Unavailable",
                err instanceof Error ? err.message : "Database or KV unavailable.",
            );
        }
    },
};
