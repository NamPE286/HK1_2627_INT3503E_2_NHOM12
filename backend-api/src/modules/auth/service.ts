import { asc, eq } from "drizzle-orm";
import {
  createSession,
  enforceRateLimit,
  hashPassword,
  revokeSession,
  verifyPassword,
} from "../../auth/session.js";
import type { EphemeralStore } from "../../cache/ephemeral-store.js";
import type { Config } from "../../config.js";
import type { Db } from "../../db/client.js";
import { type Role, userRoles, users } from "../../db/schema/auth.js";
import { recordAuditLog } from "../../lib/audit.js";
import { ProblemError } from "../../lib/problem.js";
import type { RequestMeta } from "../../lib/request-context.js";
import { toUserDto } from "../users/schemas.js";
import type { LoginInput, RegisterInput } from "./schemas.js";

function isUniqueViolation(err: unknown): boolean {
  const code = (err as { code?: string; cause?: { code?: string } })?.code ?? (err as { cause?: { code?: string } })?.cause?.code;
  return code === "23505";
}

export function authService(db: Db, config: Config, ephemeralStore: EphemeralStore) {
  const rateLimitEnabled = config.NODE_ENV !== "test";

  async function loadRoles(userId: string): Promise<Role[]> {
    const rows = await db
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(eq(userRoles.userId, userId))
      .orderBy(asc(userRoles.role));
    return rows.map((r) => r.role);
  }

  return {
    async register(input: RegisterInput, meta: RequestMeta) {
      await enforceRateLimit(ephemeralStore, `rate-limit:register:${meta.ipAddress ?? "unknown"}`, 5, 60, rateLimitEnabled);

      const displayName = input.display_name.trim();
      if (displayName.length === 0) {
        throw new ProblemError(422, "VALIDATION_ERROR", "Tên hiển thị không được để trống.", {
          errors: [{ field: "display_name", code: "INVALID", message: "Không được để trống" }],
        });
      }

      const email = input.email.trim().toLowerCase();
      const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      if (existing) {
        throw new ProblemError(409, "DUPLICATE_RESOURCE", "Email này đã được đăng ký.");
      }

      const passwordHash = await hashPassword(input.password);
      const roles: Role[] = ["PUBLIC_READER"];
      if (config.BOOTSTRAP_ADMIN_EMAIL && email === config.BOOTSTRAP_ADMIN_EMAIL) {
        roles.push("ADMIN");
      }

      let createdRow: typeof users.$inferSelect;
      try {
        createdRow = await db.transaction(async (tx) => {
          const [inserted] = await tx
            .insert(users)
            .values({ email, displayName, passwordHash })
            .returning();
          if (!inserted) throw new Error("Failed to insert user");

          await tx.insert(userRoles).values(roles.map((role) => ({ userId: inserted.id, role })));
          return inserted;
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ProblemError(409, "DUPLICATE_RESOURCE", "Email này đã được đăng ký.");
        }
        throw err;
      }

      await recordAuditLog(db, {
        actorId: createdRow.id,
        action: "USER_REGISTERED",
        targetType: "USER",
        targetId: createdRow.id,
        result: "SUCCESS",
        afterState: { email: createdRow.email, roles },
        meta,
      });

      const session = await createSession(ephemeralStore, createdRow.id, config.SESSION_TTL_SECONDS);
      return {
        token: session.token,
        expires_at: session.expiresAt,
        user: toUserDto(createdRow, roles),
      };
    },

    async login(input: LoginInput, meta: RequestMeta) {
      await enforceRateLimit(ephemeralStore, `rate-limit:login:${meta.ipAddress ?? "unknown"}`, 10, 60, rateLimitEnabled);

      const email = input.email.trim().toLowerCase();
      const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
      if (!row || !(await verifyPassword(input.password, row.passwordHash))) {
        throw new ProblemError(401, "UNAUTHENTICATED", "Email hoặc mật khẩu không đúng.", {
          headers: { "WWW-Authenticate": 'Bearer realm="leximpact"' },
        });
      }

      if (row.userStatus !== "ACTIVE") {
        throw new ProblemError(401, "UNAUTHENTICATED", "Tài khoản đã bị tạm khóa.", {
          headers: { "WWW-Authenticate": 'Bearer realm="leximpact"' },
        });
      }

      const roles = await loadRoles(row.id);
      const session = await createSession(ephemeralStore, row.id, config.SESSION_TTL_SECONDS);
      return {
        token: session.token,
        expires_at: session.expiresAt,
        user: toUserDto(row, roles),
      };
    },

    async logout(token: string) {
      await revokeSession(ephemeralStore, token);
    },
  };
}
