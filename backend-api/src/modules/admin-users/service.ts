import { and, asc, count, desc, eq, exists, ilike, inArray, or, type SQL } from "drizzle-orm";
import { revokeUserSessions } from "../../auth/session.js";
import type { EphemeralStore } from "../../cache/ephemeral-store.js";
import type { Db } from "../../db/client.js";
import { type Role, userRoles, users as userTable } from "../../db/schema/auth.js";
import { recordAuditLog } from "../../lib/audit.js";
import { buildPagination, parseSort } from "../../lib/pagination.js";
import { notFound, ProblemError } from "../../lib/problem.js";
import type { RequestMeta } from "../../lib/request-context.js";
import { toUserDto } from "../users/schemas.js";
import { type AdminUsersListQueryInput, type AdminUserUpdateInput, USER_SORTABLE } from "./schemas.js";

const SORT_COLUMNS = {
  created_at: userTable.createdAt,
  updated_at: userTable.updatedAt,
  email: userTable.email,
  display_name: userTable.displayName,
} as const;

type DbOrTx = Pick<Db, "select">;

export function adminUsersService(db: Db, ephemeralStore: EphemeralStore) {
  async function loadRolesMap(executor: DbOrTx, userIds: string[]): Promise<Map<string, Role[]>> {
    const map = new Map<string, Role[]>();
    if (userIds.length === 0) return map;
    const rows = await executor
      .select({ userId: userRoles.userId, role: userRoles.role })
      .from(userRoles)
      .where(inArray(userRoles.userId, userIds))
      .orderBy(asc(userRoles.role));
    for (const r of rows) {
      const list = map.get(r.userId) ?? [];
      list.push(r.role);
      map.set(r.userId, list);
    }
    return map;
  }

  async function countActiveAdmins(executor: DbOrTx): Promise<number> {
    const [row] = await executor
      .select({ n: count() })
      .from(userRoles)
      .innerJoin(userTable, eq(userTable.id, userRoles.userId))
      .where(and(eq(userRoles.role, "ADMIN"), eq(userTable.userStatus, "ACTIVE")));
    return Number(row?.n ?? 0);
  }

  return {
    async list(q: AdminUsersListQueryInput) {
      const page = q.page ?? 1;
      const pageSize = q.page_size ?? 20;
      const sort = parseSort(q.sort ?? "-created_at", USER_SORTABLE);

      const filters: (SQL | undefined)[] = [];
      if (q.user_status) filters.push(eq(userTable.userStatus, q.user_status));
      if (q.q) {
        const like = `%${q.q.replace(/[%_\\]/g, "\\$&")}%`;
        filters.push(or(ilike(userTable.displayName, like), ilike(userTable.email, like)));
      }
      if (q.role) {
        filters.push(
          exists(
            db
              .select({ one: userRoles.role })
              .from(userRoles)
              .where(and(eq(userRoles.userId, userTable.id), eq(userRoles.role, q.role))),
          ),
        );
      }

      const where = filters.length ? and(...filters) : undefined;
      const orderBy = [
        ...sort.map((s) => {
          const col = SORT_COLUMNS[s.field as keyof typeof SORT_COLUMNS];
          return s.desc ? desc(col) : asc(col);
        }),
        asc(userTable.id),
      ];

      const [rows, totals] = await Promise.all([
        db.select().from(userTable).where(where).orderBy(...orderBy).limit(pageSize).offset((page - 1) * pageSize),
        db.select({ n: count() }).from(userTable).where(where),
      ]);

      const rolesMap = await loadRolesMap(db, rows.map((r) => r.id));
      return {
        data: rows.map((r) => toUserDto(r, rolesMap.get(r.id) ?? [])),
        pagination: buildPagination(page, pageSize, Number(totals[0]?.n ?? 0)),
      };
    },

    async get(userId: string) {
      const [row] = await db.select().from(userTable).where(eq(userTable.id, userId)).limit(1);
      if (!row) throw notFound("tài khoản");
      const rolesMap = await loadRolesMap(db, [row.id]);
      return toUserDto(row, rolesMap.get(row.id) ?? []);
    },

    async update(actorId: string, targetUserId: string, input: AdminUserUpdateInput, meta: RequestMeta) {
      const { current, currentRoles, nextRoles, updatedRow } = await db.transaction(async (tx) => {
        const [found] = await tx.select().from(userTable).where(eq(userTable.id, targetUserId)).limit(1);
        if (!found) throw notFound("tài khoản");

        const existingRoles = (await loadRolesMap(tx, [found.id])).get(found.id) ?? [];
        const nextStatus = input.user_status ?? found.userStatus;
        const computedRoles = input.roles ? Array.from(new Set(input.roles)) : existingRoles;

        const wasActiveAdmin = found.userStatus === "ACTIVE" && existingRoles.includes("ADMIN");
        const staysActiveAdmin = nextStatus === "ACTIVE" && computedRoles.includes("ADMIN");
        if (wasActiveAdmin && !staysActiveAdmin) {
          const activeAdmins = await countActiveAdmins(tx);
          if (activeAdmins <= 1) {
            throw new ProblemError(
              409,
              "CANNOT_REMOVE_LAST_ADMIN",
              "Không thể thu hồi quyền ADMIN hoặc tạm khóa quản trị viên hoạt động cuối cùng.",
            );
          }
        }

        let row = found;
        const statusChanged = input.user_status !== undefined && input.user_status !== found.userStatus;
        if (statusChanged || input.roles !== undefined) {
          const [u] = await tx
            .update(userTable)
            .set({
              ...(statusChanged ? { userStatus: input.user_status } : {}),
              updatedAt: new Date(),
            })
            .where(eq(userTable.id, targetUserId))
            .returning();
          if (u) row = u;
        }
        if (input.roles !== undefined) {
          await tx.delete(userRoles).where(eq(userRoles.userId, targetUserId));
          await tx.insert(userRoles).values(
            computedRoles.map((role) => ({
              userId: targetUserId,
              role,
              assignedBy: actorId,
            })),
          );
        }

        return { current: found, currentRoles: existingRoles, nextRoles: computedRoles, updatedRow: row };
      });

      if (updatedRow.userStatus === "SUSPENDED") {
        await revokeUserSessions(ephemeralStore, targetUserId);
      }

      const action =
        input.roles !== undefined && input.user_status === undefined
          ? "USER_ROLES_UPDATED"
          : input.user_status !== undefined && input.roles === undefined
            ? "USER_STATUS_UPDATED"
            : "USER_ADMIN_UPDATED";

      await recordAuditLog(db, {
        actorId,
        action,
        targetType: "USER",
        targetId: targetUserId,
        result: "SUCCESS",
        beforeState: { user_status: current.userStatus, roles: currentRoles },
        afterState: { user_status: updatedRow.userStatus, roles: nextRoles },
        meta,
      });

      return toUserDto(updatedRow, nextRoles);
    },
  };
}
