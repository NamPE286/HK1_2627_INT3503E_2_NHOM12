import type { Context } from "hono";
import { sha256Hex } from "../lib/hash";
import { findIdempotency, type IdempotencyRow } from "../models/idempotency.model";
import type { AppEnv } from "../types";
import { renderCachedJson } from "../views/common.view";
import { problemResponse } from "../views/problem.view";

export type PendingIdempotency = Pick<IdempotencyRow, "scope" | "idem_key" | "payload_hash">;

export async function checkIdempotency(
    c: Context<AppEnv>,
    scope: string,
    payloadSeed: string,
): Promise<{ replay: Response; pending?: undefined } | { replay?: undefined; pending?: PendingIdempotency }> {
    const idemKey = c.req.header("idempotency-key")?.trim();
    if (!idemKey) {
        return {};
    }

    const payloadHash = await sha256Hex(payloadSeed);
    const existing = await findIdempotency(c.env.DB, scope, idemKey);
    if (existing) {
        if (existing.payload_hash !== payloadHash) {
            return {
                replay: problemResponse(
                    c,
                    409,
                    "idempotency-conflict",
                    "Idempotency Conflict",
                    "Idempotency-Key reused with different payload.",
                ),
            };
        }
        return { replay: renderCachedJson(c, existing.response_body, existing.status_code) };
    }

    return { pending: { scope, idem_key: idemKey, payload_hash: payloadHash } };
}
