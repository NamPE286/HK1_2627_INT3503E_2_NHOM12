import { z } from "zod";

function passwordSchema(minimum: number, requiredMessage: string) {
    return z
        .string()
        .min(minimum, requiredMessage)
        .max(256, "Password must be at most 128 characters.")
        .refine((password) => Array.from(password).length <= 128, "Password must be at most 128 characters.");
}

export const registerSchema = z
    .object({
        email: z.string().trim().email("Valid email is required.").toLowerCase(),
        password: passwordSchema(8, "Password must be at least 8 characters."),
        full_name: z.string().trim().min(1, "full_name is required.").max(120),
    })
    .strict();

export const loginSchema = z
    .object({
        email: z.string().trim().email().toLowerCase(),
        password: passwordSchema(1, "password is required."),
    })
    .strict();

export const refreshSchema = z
    .object({
        refresh_token: z.string().trim().min(20, "refresh_token is required."),
    })
    .strict();

export const logoutSchema = refreshSchema;

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type RefreshInput = z.infer<typeof refreshSchema>;
export type LogoutInput = z.infer<typeof logoutSchema>;
