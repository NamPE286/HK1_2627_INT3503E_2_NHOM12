import type { Db } from "../db/client.js";
import { type AuditResult, auditLogs } from "../db/schema/audit-logs.js";
import type { RequestMeta } from "./request-context.js";

export interface AuditEntry {
  actorId: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  result: AuditResult;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
  meta: Pick<RequestMeta, "id" | "ipAddress" | "userAgent">;
}

export async function recordAuditLog(db: Db, entry: AuditEntry): Promise<void> {
  await db.insert(auditLogs).values({
    actorId: entry.actorId,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    result: entry.result,
    beforeState: entry.beforeState ?? null,
    afterState: entry.afterState ?? null,
    ipAddress: entry.meta.ipAddress,
    userAgent: entry.meta.userAgent,
    requestId: entry.meta.id,
  });
}
