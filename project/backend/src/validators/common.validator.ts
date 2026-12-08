import { z } from "zod";
import { decodeKeysetCursor } from "../lib/cursor";

export const keysetCursorParamSchema = z
    .string()
    .min(1)
    .transform((raw, ctx) => {
        const decoded = decodeKeysetCursor(raw);
        if (!decoded) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Invalid pagination cursor." });
            return z.NEVER;
        }
        return decoded;
    });

export const paginationQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: keysetCursorParamSchema.optional(),
});
