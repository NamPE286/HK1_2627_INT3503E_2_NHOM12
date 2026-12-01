import { t } from "elysia";
import { ROLES, USER_STATUSES } from "../../db/schema/auth.js";
import { enumString } from "../../lib/enum.js";
import { PageQuery } from "../../lib/pagination.js";

export const AdminUsersListQuery = t.Object(
  {
    ...PageQuery,
    q: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
    role: t.Optional(enumString(ROLES)),
    user_status: t.Optional(enumString(USER_STATUSES)),
    sort: t.Optional(t.String({ maxLength: 100 })),
  },
  { additionalProperties: false },
);

export const AdminUserUpdate = t.Object(
  {
    user_status: t.Optional(enumString(USER_STATUSES)),
    roles: t.Optional(
      t.Array(enumString(ROLES), {
        minItems: 1,
        uniqueItems: true,
      }),
    ),
  },
  { additionalProperties: false, minProperties: 1 },
);

export const USER_SORTABLE = ["created_at", "updated_at", "email", "display_name"] as const;

export type AdminUsersListQueryInput = typeof AdminUsersListQuery.static;
export type AdminUserUpdateInput = typeof AdminUserUpdate.static;
