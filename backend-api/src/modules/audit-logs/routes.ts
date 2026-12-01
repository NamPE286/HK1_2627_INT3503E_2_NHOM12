import { Elysia, t } from "elysia";
import { requireRole } from "../../auth/require-user.js";
import type { AppDeps } from "../../deps.js";
import { linkHeader } from "../../lib/pagination.js";
import { AuditLogsListQuery } from "./schemas.js";
import { auditLogsService } from "./service.js";

const Uuid = t.String({ format: "uuid" });

export const auditLogsRoutes = ({ db, ephemeralStore }: AppDeps) => {
  const service = auditLogsService(db);

  return new Elysia({ prefix: "/admin/audit-logs", tags: ["AuditLogs"] })
    .use(requireRole(ephemeralStore, db, ["ADMIN"]))
    .get(
      "",
      async ({ query, request, set }) => {
        const result = await service.list(query);
        const link = linkHeader(request.url, result.pagination);
        if (link) set.headers.link = link;
        return result;
      },
      { query: AuditLogsListQuery },
    )
    .get(
      "/:log_id",
      ({ params }) => service.get(params.log_id),
      { params: t.Object({ log_id: Uuid }) },
    );
};
