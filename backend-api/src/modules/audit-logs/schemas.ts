import { t } from "elysia";
import { AUDIT_RESULTS, type AuditLogRow } from "../../db/schema/audit-logs.js";
import { enumString } from "../../lib/enum.js";
import { PageQuery } from "../../lib/pagination.js";

const Uuid = t.String({ format: "uuid" });
const DateTimeStr = t.String({ format: "date-time" });

export const AuditLogsListQuery = t.Object(
  {
    page: PageQuery.page,
    page_size: PageQuery.page_size,
    actor_id: t.Optional(Uuid),
    action: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
    target_type: t.Optional(t.String({ minLength: 1, maxLength: 64 })),
    target_id: t.Optional(Uuid),
    result: t.Optional(enumString(AUDIT_RESULTS)),
    created_after: t.Optional(DateTimeStr),
    created_before: t.Optional(DateTimeStr),
    sort: t.Optional(t.String({ maxLength: 64 })),
  },
  { additionalProperties: false },
);

export const AUDIT_SORTABLE = ["created_at"] as const;
export type AuditLogsListQueryInput = typeof AuditLogsListQuery.static;

export function toAuditLogDto(row: AuditLogRow) {
  return {
    id: row.id,
    actor_id: row.actorId,
    action: row.action,
    target_type: row.targetType,
    target_id: row.targetId,
    result: row.result,
    before_state: row.beforeState ?? null,
    after_state: row.afterState ?? null,
    ip_address: row.ipAddress ?? null,
    user_agent: row.userAgent ?? null,
    request_id: row.requestId,
    created_at: row.createdAt.toISOString(),
  };
}
