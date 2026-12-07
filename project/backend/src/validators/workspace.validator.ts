import { z } from "zod";
import { decodeKeysetCursor } from "../lib/cursor";

export const createWorkspaceSchema = z.object({
    name: z.string().trim().min(1, "Workspace name is required.").max(120),
});

export const listWorkspacesQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z
        .string()
        .min(1)
        .refine((v) => decodeKeysetCursor(v) !== null, { message: "Invalid pagination cursor." })
        .optional(),
});

export const addMemberSchema = z.object({
    email: z.string().trim().email().transform((s) => s.toLowerCase()),
    role: z.enum(["OWNER", "EDITOR", "VIEWER"]).default("VIEWER"),
});

export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;
export type ListWorkspacesQuery = z.infer<typeof listWorkspacesQuerySchema>;
export type AddMemberInput = z.infer<typeof addMemberSchema>;
