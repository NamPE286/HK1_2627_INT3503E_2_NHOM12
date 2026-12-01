import { Elysia } from "elysia";
import { requireUser } from "../../auth/require-user.js";
import { buildClearSessionCookie, buildSessionCookie } from "../../auth/session.js";
import type { AppDeps } from "../../deps.js";
import { getRequestMeta } from "../../lib/request-context.js";
import { toUserDto } from "../users/schemas.js";
import { LoginBody, RegisterBody } from "./schemas.js";
import { authService } from "./service.js";

/** Đăng ký, đăng nhập & quản lý phiên trên Redis/RAM (1.0). */
export const authRoutes = ({ db, config, ephemeralStore }: AppDeps) => {
  const service = authService(db, config, ephemeralStore);
  const isProd = config.NODE_ENV === "production";

  return new Elysia({ prefix: "/auth", tags: ["Auth"] })
    .post(
      "/register",
      async ({ body, request, set }) => {
        const result = await service.register(body, getRequestMeta(request));
        set.status = 201;
        set.headers["set-cookie"] = buildSessionCookie(result.token, config.SESSION_TTL_SECONDS, isProd);
        set.headers["cache-control"] = "private, no-store";
        return result;
      },
      { body: RegisterBody },
    )
    .post(
      "/sessions",
      async ({ body, request, set }) => {
        const result = await service.login(body, getRequestMeta(request));
        set.status = 201;
        set.headers["set-cookie"] = buildSessionCookie(result.token, config.SESSION_TTL_SECONDS, isProd);
        set.headers["cache-control"] = "private, no-store";
        return result;
      },
      { body: LoginBody },
    )
    .use(requireUser(ephemeralStore, db))
    .get("/sessions/current", ({ user, session }) => ({
      expires_at: session.expiresAt,
      user: toUserDto(user, user.roles),
    }))
    .delete("/sessions/current", async ({ session, set }) => {
      await service.logout(session.token);
      set.headers["set-cookie"] = buildClearSessionCookie(isProd);
      set.status = 204;
      return null;
    });
};
