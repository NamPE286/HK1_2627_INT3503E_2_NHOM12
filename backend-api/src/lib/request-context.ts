export interface RequestMeta {
  id: string;
  start: number;
  ipAddress: string | null;
  userAgent: string | null;
}

const requestContexts = new WeakMap<Request, RequestMeta>();

function extractClientIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  const candidate = forwarded ? forwarded.split(",")[0]?.trim() : request.headers.get("x-real-ip")?.trim();
  if (!candidate) return null;
  // Chỉ giữ IPv4/IPv6 hợp lệ để ghi an toàn vào cột inet PostgreSQL
  if (/^[0-9a-fA-F:.]{2,45}$/.test(candidate)) return candidate;
  return null;
}

export function initRequestMeta(request: Request): RequestMeta {
  const incoming = request.headers.get("x-request-id");
  const id = incoming && incoming.length > 0 && incoming.length <= 64 ? incoming : crypto.randomUUID();
  const meta: RequestMeta = {
    id,
    start: performance.now(),
    ipAddress: extractClientIp(request),
    userAgent: request.headers.get("user-agent")?.slice(0, 500) ?? null,
  };
  requestContexts.set(request, meta);
  return meta;
}

export function getRequestMeta(request: Request): RequestMeta {
  return (
    requestContexts.get(request) ?? {
      id: crypto.randomUUID(),
      start: performance.now(),
      ipAddress: extractClientIp(request),
      userAgent: request.headers.get("user-agent")?.slice(0, 500) ?? null,
    }
  );
}
