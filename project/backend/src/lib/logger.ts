export function logJson(
    level: "info" | "warn" | "error",
    correlationId: string,
    msg: string,
    extra?: Record<string, unknown>,
): void {
    console.log(JSON.stringify({
        ts: new Date().toISOString(),
        level,
        service: "lexide-backend",
        correlation_id: correlationId,
        msg,
        ...extra,
    }));
}
