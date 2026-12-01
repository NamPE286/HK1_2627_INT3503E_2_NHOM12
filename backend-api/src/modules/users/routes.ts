import { Elysia } from "elysia";
import { requireUser } from "../../auth/require-user.js";
import type { AppDeps } from "../../deps.js";
import { getRequestMeta } from "../../lib/request-context.js";
import { CurrentUserUpdate } from "./schemas.js";
import { usersService } from "./service.js";

/** Hồ sơ người dùng hiện tại: GET & PATCH /api/v1/users/me (1.0). */
export const usersRoutes = ({ db, ephemeralStore }: AppDeps) => {
  const service = usersService(db);

  return new Elysia({ prefix: "/users", tags: ["Users"] })
    .use(requireUser(ephemeralStore, db))
    .get("/me", ({ user }) => service.getMe(user))
    .patch(
      "/me",
      ({ user, body, request }) => service.updateMe(user, body, getRequestMeta(request)),
      { body: CurrentUserUpdate },
    );
};
