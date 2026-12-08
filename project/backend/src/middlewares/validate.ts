import { zValidator } from "@hono/zod-validator";
import type { ValidationTargets } from "hono";
import type { ZodSchema } from "zod";
import { zodErrorHook } from "../views/problem.view";

export function validate<Target extends keyof ValidationTargets, Schema extends ZodSchema>(
    target: Target,
    schema: Schema,
) {
    return zValidator(target, schema, zodErrorHook);
}
