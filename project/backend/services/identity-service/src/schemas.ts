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

export const createWorkspaceSchema = z.object({
    name: z.string().trim().min(1, "Workspace name is required.").max(120),
});

export const listWorkspacesQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().optional(),
});

export const addMemberSchema = z.object({
    email: z.string().trim().email().transform((s) => s.toLowerCase()),
    role: z.enum(["OWNER", "EDITOR", "VIEWER"]).default("VIEWER"),
});

export const authorizeQuerySchema = z.object({
    user_id: z.string().trim().min(1, "user_id query parameter is required."),
});
