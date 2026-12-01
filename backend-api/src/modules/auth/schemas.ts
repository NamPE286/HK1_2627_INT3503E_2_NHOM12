import { t } from "elysia";

export const RegisterBody = t.Object(
  {
    email: t.String({ format: "email", maxLength: 254 }),
    password: t.String({ minLength: 8, maxLength: 128 }),
    display_name: t.String({ minLength: 1, maxLength: 120 }),
  },
  { additionalProperties: false },
);

export const LoginBody = t.Object(
  {
    email: t.String({ format: "email", maxLength: 254 }),
    password: t.String({ minLength: 1, maxLength: 128 }),
  },
  { additionalProperties: false },
);

export type RegisterInput = typeof RegisterBody.static;
export type LoginInput = typeof LoginBody.static;
