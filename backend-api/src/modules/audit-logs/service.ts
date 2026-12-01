import { and, asc, count, desc, eq, gte, lte, type SQL } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { auditLogs } from "../../db/schema/audit-logs.js";
import { buildPagination, parseSort } from "../../lib/pagination.js";
import { notFound } from "../../lib/problem.js";
import { AUDIT_SORTABLE, type AuditLogsListQueryInput, toAuditLogDto } from "./schemas.js";

export function auditLogsService(db: Db) {
  return {
    async list(q: AuditLogsListQueryInput) {
      const page = q.page ?? 1;
      const pageSize = q.page_size ?? 20;
      const sort = parseSort(q.sort ?? "-created_at", AUDIT_SORTABLE);

      const filters: (SQL | undefined)[] = [];
      if (q.actor_id) filters.push(eq(auditLogs.actorId, q.actor_id));
      if (q.action) filters.push(eq(auditLogs.action, q.action));
      if (q.target_type) filters.push(eq(auditLogs.targetType, q.target_type));
      if (q.target_id) filters.push(eq(auditLogs.targetId, q.target_id));
      if (q.result) filters.push(eq(auditLogs.result, q.result));
      if (q.created_after) filters.push(gte(auditLogs.createdAt, new Date(q.created_after)));
      if (q.created_before) filters.push(lte(auditLogs.createdAt, new Date(q.created_before)));

      const where = filters.length ? and(...filters) : undefined;
      const orderBy = [
        ...sort.map((s) => (s.desc ? desc(auditLogs.createdAt) : asc(auditLogs.createdAt))),
        desc(auditLogs.id),
      ];

      const [rows, totals] = await Promise.all([
        db.select().from(auditLogs).where(where).orderBy(...orderBy).limit(pageSize).offset((page - 1) * pageSize),
        db.select({ n: count() }).from(auditLogs).where(where),
      ]);

      return {
        data: rows.map(toAuditLogDto),
        pagination: buildPagination(page, pageSize, Number(totals[0]?.n ?? 0)),
      };
    },

    async get(logId: string) {
      const [row] = await db.select().from(auditLogs).where(eq(auditLogs.id, logId)).limit(1);
      if (!row) throw notFound("bản ghi audit log");
      return toAuditLogDto(row);
    },
  };
}
