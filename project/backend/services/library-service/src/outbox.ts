import { v7 as uuidv7 } from "uuid";
import { logJson } from "./http";
import type { DocumentEvent, DocumentEventType, DocumentKind, Env } from "./types";

export function buildDocumentEvent(
    eventType: DocumentEventType,
    workspaceId: string,
    correlationId: string,
    payload: { document_id: string; kind: DocumentKind; version: number; content_hash?: string },
): DocumentEvent {
    return {
        event_id: uuidv7(),
        event_type: eventType,
        event_version: "1.0",
        occurred_at: new Date().toISOString(),
        workspace_id: workspaceId,
        correlation_id: correlationId,
        payload,
    };
}

export async function relayDocumentEvent(env: Env, event: DocumentEvent): Promise<void> {
    try {
        await env.DOCUMENT_EVENTS_QUEUE.send(event);
        await env.LIBRARY_DB.prepare("UPDATE outbox_events SET published_at = ? WHERE event_id = ?")
            .bind(new Date().toISOString(), event.event_id)
            .run();
    } catch (error) {
        logJson("warn", "outbox_relay_deferred", {
            event_id: event.event_id,
            event_type: event.event_type,
            error: error instanceof Error ? error.message : String(error),
        });
    }
}

export function scheduleEventRelay(
    c: { readonly executionCtx: { waitUntil(promise: Promise<unknown>): void } },
    env: Env,
    event: DocumentEvent,
): void {
    const promise = relayDocumentEvent(env, event);
    try {
        c.executionCtx.waitUntil(promise);
    } catch {
        // No ExecutionContext in unit tests; promise runs to completion.
    }
}
