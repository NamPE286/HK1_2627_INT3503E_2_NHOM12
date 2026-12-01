import { t } from "elysia";
import type { Role, UserRow, UserStatus } from "../../db/schema/auth.js";

export const CurrentUserUpdate = t.Object(
  {
    display_name: t.String({ minLength: 1, maxLength: 120 }),
  },
  { additionalProperties: false },
);

export type CurrentUserUpdateInput = typeof CurrentUserUpdate.static;

export function toUserDto(
  row: Pick<UserRow, "id" | "email" | "displayName" | "userStatus" | "createdAt" | "updatedAt">,
  roles: Role[],
) {
  return {
    id: row.id,
    email: row.email,
    display_name: row.displayName,
    user_status: row.userStatus as UserStatus,
    roles,
    created_at: new Date(row.createdAt).toISOString(),
    updated_at: new Date(row.updatedAt).toISOString(),
  };
}

export type UserDto = ReturnType<typeof toUserDto>;
export const USER_FIELDS = [
  "id",
  "email",
  "display_name",
  "user_status",
  "roles",
  "created_at",
  "updated_at",
] as const satisfies readonly (keyof UserDto)[];
