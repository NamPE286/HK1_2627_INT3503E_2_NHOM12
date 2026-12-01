import { v7 as uuidv7 } from "uuid";
import type { EventEnvelope, WorkspaceEventData } from "../../../contracts/types";
import { logJson } from "./http";
import type { Env } from "./types";

export function buildWorkspaceEvent(
    eventType: "workspace.created" | "workspace.deleted",
    correlationId: string,
    workspaceId: string,
    data: WorkspaceEventData,
): EventEnvelope<WorkspaceEventData> {
    return {
        event_id: uuidv7(),
        event_type: eventType,
        event_version: 1,
        occurred_at: new Date().toISOString(),
        correlation_id: correlationId,
        workspace_id: workspaceId,
        producer: "identity-service",
        data,
    };
}

export async function relayOutboxEvent(
    env: Env,
    envelope: EventEnvelope<WorkspaceEventData>,
    correlationId: string,
): Promise<void> {
    if (!env.WORKSPACE_EVENTS_QUEUE) return;
    try {
        await env.WORKSPACE_EVENTS_QUEUE.send(envelope);
        await env.IDENTITY_DB.prepare("UPDATE outbox_events SET published_at = ? WHERE event_id = ?")
            .bind(new Date().toISOString(), envelope.event_id)
            .run();
    } catch (err) {
        logJson("warn", correlationId, "outbox relay deferred", {
            event_id: envelope.event_id,
            error: err instanceof Error ? err.message : String(err),
        });
    }
}

export function scheduleOutboxRelay(
    ctx: { executionCtx?: { waitUntil(p: Promise<unknown>): void } },
    env: Env,
    envelope: EventEnvelope<WorkspaceEventData>,
    correlationId: string,
): void {
    const task = relayOutboxEvent(env, envelope, correlationId);
    try {
        ctx.executionCtx?.waitUntil(task);
    } catch {
        void task;
    }
}
