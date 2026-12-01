import type { ApiClient } from "./api";

export function testUnauth401(api: ApiClient) {
    return api.request("GET", "/api/v1/documents", { auth: false, workspace: false });
}

export function testInternal404(api: ApiClient) {
    return api.request("GET", "/internal/v1/documents", { auth: false, workspace: false });
}

export function testIdempotencyConflict409(api: ApiClient, email: string) {
    return api.register(
        `conflict-${Date.now()}@lexide.vn`,
        "Password123!",
        "Conflict Test",
        `reg-${email}`,
    );
}
