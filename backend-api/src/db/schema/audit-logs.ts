import { index, inet, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth.js";

export const AUDIT_RESULTS = ["SUCCESS", "FAILURE", "DENIED"] as const;
export type AuditResult = (typeof AUDIT_RESULTS)[number];

/** Nhật ký kiểm toán bất biến (append-only, được bảo vệ bằng trigger DB trg_audit_logs_immutable). */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id"),
    result: text("result").$type<AuditResult>().notNull(),
    beforeState: jsonb("before_state").$type<Record<string, unknown> | null>(),
    afterState: jsonb("after_state").$type<Record<string, unknown> | null>(),
    ipAddress: inet("ip_address"),
    userAgent: text("user_agent"),
    requestId: text("request_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("audit_logs_created_at_idx").on(t.createdAt.desc()),
    index("audit_logs_actor_created_idx").on(t.actorId, t.createdAt.desc()),
    index("audit_logs_target_idx").on(t.targetType, t.targetId, t.createdAt.desc()),
    index("audit_logs_action_idx").on(t.action, t.createdAt.desc()),
  ],
);

export type AuditLogRow = typeof auditLogs.$inferSelect;
