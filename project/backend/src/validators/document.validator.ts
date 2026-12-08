import { z } from "zod";
import { decodeKeysetCursor } from "../lib/cursor";

export const documentKindSchema = z.enum(["CORPUS", "DRAFT"]);

export const createDocumentSchema = z
    .object({
        title: z.string().trim().min(1).max(300),
        kind: documentKindSchema,
        doc_number: z.string().trim().min(1).max(120).optional(),
        doc_type: z.string().trim().min(1).max(120).optional(),
        issuing_body: z.string().trim().min(1).max(200).optional(),
        content: z.string().min(1),
    })
    .strict();

export const updateDocumentSchema = z
    .object({
        title: z.string().trim().min(1).max(300).optional(),
        kind: documentKindSchema.optional(),
        doc_number: z.string().trim().min(1).max(120).nullable().optional(),
        doc_type: z.string().trim().min(1).max(120).nullable().optional(),
        issuing_body: z.string().trim().min(1).max(200).nullable().optional(),
        content: z.string().min(1).optional(),
        change_note: z.string().trim().max(500).optional(),
    })
    .strict()
    .refine(
        (v) =>
            v.title !== undefined ||
            v.kind !== undefined ||
            v.doc_number !== undefined ||
            v.doc_type !== undefined ||
            v.issuing_body !== undefined ||
            v.content !== undefined,
        { message: "At least one updatable field is required" },
    );

export const documentIdParamSchema = z.object({
    id: z.string().uuid("Document ID must be a valid UUID."),
});

export const listDocumentsQuerySchema = z.object({
    kind: documentKindSchema.optional(),
    q: z.string().trim().max(200).optional(),
    cursor: z
        .string()
        .min(1)
        .refine((v) => decodeKeysetCursor(v) !== null, { message: "Invalid pagination cursor." })
        .optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const documentVersionQuerySchema = z.object({
    version: z.preprocess(
        (val) => (val === "" ? NaN : val),
        z.coerce.number().int().min(1),
    ),
});

export const importFieldsSchema = z.object({
    title: z.string().trim().min(1).max(300),
    kind: documentKindSchema,
    doc_number: z.string().trim().min(1).max(120).optional(),
    doc_type: z.string().trim().min(1).max(120).optional(),
    issuing_body: z.string().trim().min(1).max(200).optional(),
});

export const aiReviewSchema = z
    .object({
        instruction: z.string().trim().min(1).max(500).optional(),
        reference_document_id: z.string().uuid("Reference document ID must be a valid UUID.").optional(),
    })
    .strict();

export type CreateDocumentInput = z.infer<typeof createDocumentSchema>;
export type UpdateDocumentInput = z.infer<typeof updateDocumentSchema>;
export type ListDocumentsQuery = z.infer<typeof listDocumentsQuerySchema>;
export type DocumentVersionQuery = z.infer<typeof documentVersionQuerySchema>;
export type AiReviewInput = z.infer<typeof aiReviewSchema>;
