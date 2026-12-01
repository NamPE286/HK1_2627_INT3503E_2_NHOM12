import { Elysia, t } from "elysia";
import { requireRole } from "../../auth/require-user.js";
import type { AppDeps } from "../../deps.js";
import { linkHeader, parseFields, pick } from "../../lib/pagination.js";
import { getRequestMeta } from "../../lib/request-context.js";
import { USER_FIELDS } from "../users/schemas.js";
import { AdminUsersListQuery, AdminUserUpdate } from "./schemas.js";
import { adminUsersService } from "./service.js";

const Uuid = t.String({ format: "uuid" });

export const adminUsersRoutes = ({ db, ephemeralStore }: AppDeps) => {
  const service = adminUsersService(db, ephemeralStore);

  return new Elysia({ prefix: "/admin/users", tags: ["AdminUsers"] })
    .use(requireRole(ephemeralStore, db, ["ADMIN"]))
    .get(
      "",
      async ({ query, request, set }) => {
        const fields = parseFields(query.fields, USER_FIELDS);
        const result = await service.list(query);
        const link = linkHeader(request.url, result.pagination);
        if (link) set.headers.link = link;
        return { data: result.data.map((u) => pick(u, fields)), pagination: result.pagination };
      },
      { query: AdminUsersListQuery },
    )
    .get(
      "/:user_id",
      ({ params }) => service.get(params.user_id),
      { params: t.Object({ user_id: Uuid }) },
    )
    .patch(
      "/:user_id",
      ({ user, params, body, request }) => service.update(user.id, params.user_id, body, getRequestMeta(request)),
      { params: t.Object({ user_id: Uuid }), body: AdminUserUpdate },
    );
};
