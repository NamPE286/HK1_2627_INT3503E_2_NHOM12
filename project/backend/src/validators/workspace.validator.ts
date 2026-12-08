import { z } from "zod";
import { decodeKeysetCursor } from "../lib/cursor";
import { UUID_RE } from "../lib/hash";

export const workspaceIdParamSchema = z.object({
    workspaceId: z.string().regex(UUID_RE),
});

export const createWorkspaceSchema = z.object({
    name: z.string().trim().min(1, "Workspace name is required.").max(120),
}).strict();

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
}).strict();

export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;
export type ListWorkspacesQuery = z.infer<typeof listWorkspacesQuerySchema>;
export type AddMemberInput = z.infer<typeof addMemberSchema>;
