import { eq } from "drizzle-orm";
import type { AuthenticatedUser } from "../../auth/require-user.js";
import type { Db } from "../../db/client.js";
import { users as userTable } from "../../db/schema/auth.js";
import { recordAuditLog } from "../../lib/audit.js";
import { notFound, ProblemError } from "../../lib/problem.js";
import type { RequestMeta } from "../../lib/request-context.js";
import { type CurrentUserUpdateInput, toUserDto } from "./schemas.js";

export function usersService(db: Db) {
  return {
    getMe(current: AuthenticatedUser) {
      return toUserDto(current, current.roles);
    },

    async updateMe(current: AuthenticatedUser, input: CurrentUserUpdateInput, meta: RequestMeta) {
      const nextName = input.display_name.trim();
      if (nextName.length === 0) {
        throw new ProblemError(422, "VALIDATION_ERROR", "Tên hiển thị không được để trống.", {
          errors: [{ field: "display_name", code: "INVALID", message: "Không được để trống" }],
        });
      }

      const [updated] = await db
        .update(userTable)
        .set({ displayName: nextName, updatedAt: new Date() })
        .where(eq(userTable.id, current.id))
        .returning();
      if (!updated) throw notFound("tài khoản");

      await recordAuditLog(db, {
        actorId: current.id,
        action: "USER_PROFILE_UPDATED",
        targetType: "USER",
        targetId: current.id,
        result: "SUCCESS",
        beforeState: { display_name: current.displayName },
        afterState: { display_name: updated.displayName },
        meta,
      });

      return toUserDto(updated, current.roles);
    },
  };
}
