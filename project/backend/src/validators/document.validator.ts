import { z } from "zod";
import { paginationQuerySchema } from "./common.validator";

export const documentKindSchema = z.enum(["CORPUS", "DRAFT"]);

export const importFieldsSchema = z.object({
    title: z.string().trim().min(1).max(300),
    kind: documentKindSchema,
    doc_number: z.string().trim().min(1).max(120).optional(),
    doc_type: z.string().trim().min(1).max(120).optional(),
    issuing_body: z.string().trim().min(1).max(200).optional(),
});

export const createDocumentSchema = importFieldsSchema
    .extend({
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
        ({ change_note: _, ...fields }) => Object.values(fields).some((v) => v !== undefined),
        { message: "At least one updatable field is required" },
    );

export const documentIdParamSchema = z.object({
    id: z.string().uuid("Document ID must be a valid UUID."),
});

export const listDocumentsQuerySchema = paginationQuerySchema.extend({
    kind: documentKindSchema.optional(),
    q: z.string().trim().max(200).optional(),
});

export const documentVersionQuerySchema = z.object({
    version: z.coerce.number().int().min(1),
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
