// Vì sao có v2: v1 GET /documents/{id} luôn trả kèm toàn bộ `content`, kể cả khi client chỉ cần metadata.
// Bỏ `content` khỏi response là breaking change nên phải lên major mới; v1 vẫn chạy song song tới ngày sunset.
import { Hono } from "hono";
import { DocumentV2Controller } from "../controllers/document.v2.controller";
import { requireAuth, requireWorkspaceAccess } from "../middlewares/guards";
import { validate } from "../middlewares/validate";
import type { AppEnv } from "../types";
import { documentIdParamSchema } from "../validators/document.validator";

export function createDocumentV2Routes(): Hono<AppEnv> {
    const app = new Hono<AppEnv>();
    app.use("*", requireAuth, requireWorkspaceAccess);
    app.get("/:id", validate("param", documentIdParamSchema), (c) => DocumentV2Controller.get(c));
    app.get("/:id/content", validate("param", documentIdParamSchema), (c) => DocumentV2Controller.getContent(c));
    return app;
}
