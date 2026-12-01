import { eq } from "drizzle-orm";
import { Elysia } from "elysia";
import type { EphemeralStore } from "../cache/ephemeral-store.js";
import type { Db } from "../db/client.js";
import { type Role, userRoles, users, type UserStatus } from "../db/schema/auth.js";
import { recordAuditLog } from "../lib/audit.js";
import { ProblemError } from "../lib/problem.js";
import { getRequestMeta } from "../lib/request-context.js";
import { extractSessionToken, getSessionByToken } from "./session.js";

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  userStatus: UserStatus;
  roles: Role[];
  createdAt: Date;
  updatedAt: Date;
}

export interface ActiveSession {
  token: string;
  expiresAt: string;
}

const unauthenticated = (detail = "Cần đăng nhập để truy cập tài nguyên này.") =>
  new ProblemError(401, "UNAUTHENTICATED", detail, {
    headers: { "WWW-Authenticate": 'Bearer realm="leximpact"' },
  });

async function resolveAuthenticatedContext(
  ephemeralStore: EphemeralStore,
  db: Db,
  request: Request,
): Promise<{ user: AuthenticatedUser; session: ActiveSession }> {
  const token = extractSessionToken(request);
  if (!token) throw unauthenticated();

  const session = await getSessionByToken(ephemeralStore, token);
  if (!session) throw unauthenticated("Phiên đăng nhập không hợp lệ hoặc đã hết hạn.");

  const [dbUser] = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
  if (!dbUser || dbUser.userStatus !== "ACTIVE") {
    throw unauthenticated("Phiên đăng nhập không hợp lệ hoặc tài khoản đã bị tạm khóa.");
  }

  const roleRows = await db
    .select({ role: userRoles.role })
    .from(userRoles)
    .where(eq(userRoles.userId, dbUser.id));

  return {
    user: {
      id: dbUser.id,
      email: dbUser.email,
      displayName: dbUser.displayName,
      userStatus: dbUser.userStatus,
      roles: roleRows.map((r) => r.role),
      createdAt: dbUser.createdAt,
      updatedAt: dbUser.updatedAt,
    },
    session: {
      token,
      expiresAt: session.expiresAt,
    },
  };
}

/**
 * Mặc định DENY: mọi route sử dụng plugin này đều yêu cầu phiên hợp lệ trên Redis/RAM
 * và tài khoản đang ở trạng thái ACTIVE.
 */
export const requireUser = (ephemeralStore: EphemeralStore, db: Db) =>
  new Elysia({ name: "require-user", seed: ephemeralStore }).resolve({ as: "scoped" }, async ({ request, set }) => {
    const ctx = await resolveAuthenticatedContext(ephemeralStore, db, request);
    set.headers["cache-control"] = "private, no-store";
    return ctx;
  });

/**
 * Bảo vệ endpoint theo danh sách vai trò RBAC (mặc định trả 403 FORBIDDEN và ghi audit DENIED).
 */
export const requireRole = (ephemeralStore: EphemeralStore, db: Db, allowed: readonly Role[]) =>
  new Elysia({ name: `require-role-${allowed.join(",")}`, seed: { ephemeralStore, allowed } }).resolve(
    { as: "scoped" },
    async ({ request, set }) => {
      const ctx = await resolveAuthenticatedContext(ephemeralStore, db, request);
      set.headers["cache-control"] = "private, no-store";
      const ok = ctx.user.roles.some((r) => allowed.includes(r));
      if (!ok) {
        const meta = getRequestMeta(request);
        await recordAuditLog(db, {
          actorId: ctx.user.id,
          action: "ACCESS_DENIED",
          targetType: "ROUTE",
          targetId: null,
          result: "DENIED",
          afterState: { path: new URL(request.url).pathname, required_roles: allowed, user_roles: ctx.user.roles },
          meta,
        });
        throw new ProblemError(403, "FORBIDDEN", "Bạn không có quyền thực hiện thao tác này.");
      }
      return ctx;
    },
  );
