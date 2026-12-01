import { z } from "zod";

export const registerSchema = z.object({
    email: z.string().trim().email("Valid email is required.").transform((s) => s.toLowerCase()),
    password: z.string().min(8, "Password must be at least 8 characters."),
    full_name: z.string().trim().min(1, "full_name is required.").max(120),
});

export const loginSchema = z.object({
    email: z.string().trim().email().transform((s) => s.toLowerCase()),
    password: z.string().min(1, "password is required."),
});

export const refreshSchema = z.object({
    refresh_token: z.string().trim().min(20, "refresh_token is required."),
});

export const logoutSchema = z.object({
    refresh_token: z.string().trim().min(20, "refresh_token is required."),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type RefreshInput = z.infer<typeof refreshSchema>;
export type LogoutInput = z.infer<typeof logoutSchema>;
