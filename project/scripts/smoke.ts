#!/usr/bin/env bun
/**
 * Unified E2E & Live Smoke Test Runner for LexIDE (zero extra dependencies, native fetch).
 *
 * Usage:
 *   bun project/scripts/smoke.ts --backend http://127.0.0.1:8080 [--check-seed]
 *   bun project/scripts/smoke.ts --live --backend https://... --frontend https://...
 */

export {}; // ES module → enables top-level await

const args = Bun.argv.slice(2);
const hasFlag = (flag: string) => args.includes(flag);
const getArg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
};

const isLive = hasFlag("--live");
const checkSeed = hasFlag("--check-seed");
const backendUrl = (getArg("--backend") ?? (isLive ? "https://lexide-backend.nampe.workers.dev" : "http://127.0.0.1:8080")).replace(/\/+$/, "");
const frontendUrl = (getArg("--frontend") ?? (isLive ? "https://lexide-frontend.nampe.workers.dev" : ""))?.replace(/\/+$/, "");

function assert(cond: unknown, msg: string): asserts cond {
    if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function req(
    url: string,
    opts: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): Promise<{ status: number; headers: Headers; text: string; json: <T = any>() => T }> {
    const headers: Record<string, string> = { ...opts.headers };
    let body: string | undefined;
    if (opts.body !== undefined) {
        headers["content-type"] ??= "application/json";
        body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    }
    const res = await fetch(url, { method: opts.method ?? "GET", headers, body });
    const text = await res.text();
    return {
        status: res.status,
        headers: res.headers,
        text,
        json: <T = any>() => JSON.parse(text) as T,
    };
}

const api = (path: string, opts?: { method?: string; headers?: Record<string, string>; body?: unknown }) =>
    req(`${backendUrl}${path}`, opts);

const runId = `${Date.now()}-${process.pid}`;
const password = "Password123!";
const ownerEmail = `smoke-owner-${runId}@lexide.vn`;
const viewerEmail = `smoke-viewer-${runId}@lexide.vn`;

console.log(`Running LexIDE ${isLive ? "live smoke" : "local E2E"} checks:`);
console.log(`  Backend : ${backendUrl}`);
if (frontendUrl) console.log(`  Frontend: ${frontendUrl}`);

// 1. System & JWKS
const root = await api("/");
assert(root.status === 200 && root.json().service === "lexide-backend", `GET / expected 200 lexide-backend, got ${root.status}`);

const health = await api("/healthz");
assert(health.status === 200 && health.json().status === "ok", `GET /healthz failed (${health.status})`);

const ready = await api("/ready");
assert(ready.status === 200, `GET /ready failed (${ready.status}): ${ready.text}`);
const readyBody = ready.json();
console.log(`  Ready   : ${ready.text}`);
assert(readyBody.checks?.db === "ok" && readyBody.checks?.jwks === "ok", `Ready check unhealthy: ${ready.text}`);

const jwks = await api("/.well-known/jwks.json");
assert(jwks.status === 200 && jwks.json().keys?.some((k: any) => k.alg === "RS256"), "JWKS missing RS256 key");

// 2. CORS preflight (when frontend URL is provided)
if (frontendUrl) {
    const cors = await api("/api/v1/documents", {
        method: "OPTIONS",
        headers: { Origin: frontendUrl, "Access-Control-Request-Method": "GET" },
    });
    assert(cors.status === 204, `CORS preflight expected 204, got ${cors.status}`);
    assert(cors.headers.get("access-control-allow-origin"), "CORS missing access-control-allow-origin header");
}

// 3. Register with Idempotency-Key + replay + 409 conflict
const idemKey = `smoke-reg-${runId}`;
const ownerPayload = { email: ownerEmail, password, full_name: "Smoke Owner" };
const reg1 = await api("/api/v1/auth/register", { method: "POST", headers: { "idempotency-key": idemKey }, body: ownerPayload });
assert(reg1.status === 201, `Register expected 201, got ${reg1.status}: ${reg1.text}`);
const userId = reg1.json().id;

const regReplay = await api("/api/v1/auth/register", { method: "POST", headers: { "idempotency-key": idemKey }, body: ownerPayload });
assert(regReplay.status === 201 && regReplay.json().id === userId, "Idempotent register replay mismatch");

const regConflict = await api("/api/v1/auth/register", {
    method: "POST",
    headers: { "idempotency-key": idemKey },
    body: { email: `other-${runId}@lexide.vn`, password, full_name: "Other" },
});
assert(regConflict.status === 409, `Idempotency conflict expected 409, got ${regConflict.status}`);

// 4. Login + Refresh rotation + reuse detection + /me
const login1 = await api("/api/v1/auth/login", { method: "POST", body: { email: ownerEmail, password } });
assert(login1.status === 200, `Login expected 200, got ${login1.status}`);
const firstRefresh = login1.json().refresh_token as string;

const rotated = await api("/api/v1/auth/refresh", { method: "POST", body: { refresh_token: firstRefresh } });
assert(rotated.status === 200 && Boolean(rotated.json().access_token), `Refresh rotation failed (${rotated.status})`);

const reuse = await api("/api/v1/auth/refresh", { method: "POST", body: { refresh_token: firstRefresh } });
assert(reuse.status === 401, `Refresh reuse expected 401, got ${reuse.status}`);

const login2 = await api("/api/v1/auth/login", { method: "POST", body: { email: ownerEmail, password } });
assert(login2.status === 200, `Second login expected 200, got ${login2.status}`);
const ownerToken = login2.json().access_token as string;
const activeRefresh = login2.json().refresh_token as string;

const me = await api("/api/v1/auth/me", { headers: { authorization: `Bearer ${ownerToken}` } });
assert(me.status === 200 && me.json().email === ownerEmail, `GET /auth/me failed (${me.status})`);

// 5. Workspace CRUD + add ephemeral VIEWER member
const wsRes = await api("/api/v1/workspaces", {
    method: "POST",
    headers: { authorization: `Bearer ${ownerToken}` },
    body: { name: `Smoke Workspace ${runId}` },
});
assert(wsRes.status === 201, `Create workspace expected 201, got ${wsRes.status}`);
const wsId = wsRes.json().id as string;

const wsList = await api("/api/v1/workspaces", { headers: { authorization: `Bearer ${ownerToken}` } });
assert(wsList.status === 200 && wsList.text.includes(wsId), "Created workspace missing from list");

const regViewer = await api("/api/v1/auth/register", {
    method: "POST",
    body: { email: viewerEmail, password, full_name: "Smoke Viewer" },
});
assert(regViewer.status === 201, `Register viewer expected 201, got ${regViewer.status}`);

const loginViewer = await api("/api/v1/auth/login", { method: "POST", body: { email: viewerEmail, password } });
assert(loginViewer.status === 200, `Login viewer expected 200, got ${loginViewer.status}`);
const viewerToken = loginViewer.json().access_token as string;

const addViewer = await api(`/api/v1/workspaces/${wsId}/members`, {
    method: "POST",
    headers: { authorization: `Bearer ${ownerToken}` },
    body: { email: viewerEmail, role: "VIEWER" },
});
assert(addViewer.status === 201 && addViewer.json().role === "VIEWER", `Add VIEWER failed (${addViewer.status})`);

// 6. Documents CRUD, outline, versions
const ownerWsHeaders = { authorization: `Bearer ${ownerToken}`, "x-workspace-id": wsId };
const viewerWsHeaders = { authorization: `Bearer ${viewerToken}`, "x-workspace-id": wsId };

const corpusRes = await api("/api/v1/documents", {
    method: "POST",
    headers: ownerWsHeaders,
    body: { title: "Luật nền smoke", kind: "CORPUS", content: "Điều 1. Phạm vi\n1. Quy định chung." },
});
assert(corpusRes.status === 201, `Create CORPUS expected 201, got ${corpusRes.status}`);
const corpusId = corpusRes.json().id as string;

const draftRes = await api("/api/v1/documents", {
    method: "POST",
    headers: ownerWsHeaders,
    body: {
        title: "Dự thảo smoke",
        kind: "DRAFT",
        content: "Chương I. QUY ĐỊNH CHUNG\nĐiều 1. Xử phạt\n1. Phạt tiền từ 1.000.000 đồng.",
    },
});
assert(draftRes.status === 201 && Array.isArray(draftRes.json().outline), `Create DRAFT failed (${draftRes.status})`);
const draftId = draftRes.json().id as string;

const updRes = await api(`/api/v1/documents/${draftId}`, {
    method: "PUT",
    headers: ownerWsHeaders,
    body: { title: "Dự thảo smoke v2", content: "Điều 1. Xử phạt\n1. Phạt tiền từ 2.000.000 đồng." },
});
assert(updRes.status === 200 && updRes.json().version === 2, `Update DRAFT expected v2, got ${updRes.status}`);

const verRes = await api(`/api/v1/documents/${draftId}/versions`, { headers: ownerWsHeaders });
assert(verRes.status === 200 && verRes.json().items?.some((v: any) => v.version === 2), "Versions missing v2");

const outlineV1 = await api(`/api/v1/documents/${draftId}/outline?version=1`, { headers: ownerWsHeaders });
assert(outlineV1.status === 200 && outlineV1.json().version === 1, "Outline v1 check failed");

// 7. RBAC: VIEWER can read (200) but cannot write (403)
const viewerList = await api("/api/v1/documents", { headers: viewerWsHeaders });
assert(viewerList.status === 200, `VIEWER GET /documents expected 200, got ${viewerList.status}`);

const viewerCreate = await api("/api/v1/documents", {
    method: "POST",
    headers: viewerWsHeaders,
    body: { title: "Unauthorized", kind: "DRAFT", content: "Điều 1. Test" },
});
assert(viewerCreate.status === 403 && viewerCreate.json().code === "FORBIDDEN", `VIEWER POST expected 403 FORBIDDEN, got ${viewerCreate.status}`);

const viewerUpdate = await api(`/api/v1/documents/${draftId}`, {
    method: "PUT",
    headers: viewerWsHeaders,
    body: { title: "Unauthorized update" },
});
assert(viewerUpdate.status === 403 && viewerUpdate.json().code === "FORBIDDEN", `VIEWER PUT expected 403 FORBIDDEN, got ${viewerUpdate.status}`);

const viewerDelete = await api(`/api/v1/documents/${draftId}`, { method: "DELETE", headers: viewerWsHeaders });
assert(viewerDelete.status === 403 && viewerDelete.json().code === "FORBIDDEN", `VIEWER DELETE expected 403 FORBIDDEN, got ${viewerDelete.status}`);

// 8. AI Review assertions (VIEWER -> 403, self-reference -> 422, normal -> 200 or 503 AI_UNAVAILABLE)
const viewerAi = await api(`/api/v1/documents/${draftId}/ai-review`, { method: "POST", headers: viewerWsHeaders, body: {} });
assert(viewerAi.status === 403 && viewerAi.json().code === "FORBIDDEN", `VIEWER ai-review expected 403 FORBIDDEN, got ${viewerAi.status}`);

const selfRefAi = await api(`/api/v1/documents/${draftId}/ai-review`, {
    method: "POST",
    headers: ownerWsHeaders,
    body: { reference_document_id: draftId },
});
assert(
    selfRefAi.status === 422 && selfRefAi.json().code === "INVALID_REFERENCE_DOCUMENT",
    `Self-reference ai-review expected 422 INVALID_REFERENCE_DOCUMENT, got ${selfRefAi.status}: ${selfRefAi.text}`,
);

// The LLM provider can be briefly overloaded (HTTP 503): retry up to 3 times before judging.
let normalAi = await api(`/api/v1/documents/${draftId}/ai-review`, { method: "POST", headers: ownerWsHeaders, body: { reference_document_id: corpusId, instruction: "Kiểm tra nhanh cấu trúc và câu chữ." } });
for (let attempt = 2; normalAi.status === 503 && attempt <= 3; attempt++) {
    console.log(`  AI Review: 503 (${normalAi.json().detail}), retry ${attempt}/3 in ${attempt * 5}s`);
    await Bun.sleep(attempt * 5000);
    normalAi = await api(`/api/v1/documents/${draftId}/ai-review`, { method: "POST", headers: ownerWsHeaders, body: { reference_document_id: corpusId, instruction: "Kiểm tra nhanh cấu trúc và câu chữ." } });
}
if (normalAi.status === 200) {
    const aiBody = normalAi.json();
    assert(
        aiBody.document_id === draftId && typeof aiBody.summary === "string" && Array.isArray(aiBody.issues),
        `AI review 200 payload invalid: ${normalAi.text}`,
    );
    console.log(`  AI Review: 200 OK (model=${aiBody.model}, issues=${aiBody.issues.length})`);
} else if (normalAi.status === 503) {
    if (process.env.REQUIRE_AI === "1") throw new Error(`AI review required (REQUIRE_AI=1) but got 503: ${normalAi.text}`);
    const aiErr = normalAi.json();
    assert(
        aiErr.code === "AI_UNAVAILABLE" && (normalAi.headers.get("content-type") ?? "").includes("application/problem+json"),
        `AI review 503 payload invalid: ${normalAi.text}`,
    );
    console.log("  AI Review: 503 AI_UNAVAILABLE (expected when AI secrets are not configured)");
} else {
    throw new Error(`AI review expected 200 or 503 AI_UNAVAILABLE, got ${normalAi.status}: ${normalAi.text}`);
}

// 9. Optional seeded demo VIEWER check (local e2e)
if (checkSeed) {
    const seedWsId = "33333333-3333-4333-8333-333333333333";
    const seedLogin = await api("/api/v1/auth/login", {
        method: "POST",
        body: { email: "viewer@lexide.vn", password: "Password123!" },
    });
    assert(seedLogin.status === 200, `Seeded viewer@lexide.vn login failed (${seedLogin.status})`);
    const seedViewerHeaders = {
        authorization: `Bearer ${seedLogin.json().access_token}`,
        "x-workspace-id": seedWsId,
    };
    const seedDocs = await api("/api/v1/documents", { headers: seedViewerHeaders });
    assert(seedDocs.status === 200 && seedDocs.json().items?.length >= 2, "Seeded viewer should read >= 2 demo docs");
    const seedWrite = await api("/api/v1/documents", {
        method: "POST",
        headers: seedViewerHeaders,
        body: { title: "Blocked", kind: "DRAFT", content: "Điều 1. Test" },
    });
    assert(seedWrite.status === 403 && seedWrite.json().code === "FORBIDDEN", `Seeded viewer write expected 403, got ${seedWrite.status}`);
    console.log("  Seeded viewer@lexide.vn: read 200 + write 403 verified");
}

// 10. Cleanup smoke data
const delDoc = await api(`/api/v1/documents/${draftId}`, { method: "DELETE", headers: ownerWsHeaders });
assert(delDoc.status === 200, `Delete draft expected 200, got ${delDoc.status}`);
const getDeletedDoc = await api(`/api/v1/documents/${draftId}`, { headers: ownerWsHeaders });
assert(getDeletedDoc.status === 404, `Deleted draft GET expected 404, got ${getDeletedDoc.status}`);

const delWs = await api(`/api/v1/workspaces/${wsId}`, { method: "DELETE", headers: { authorization: `Bearer ${ownerToken}` } });
assert(delWs.status === 204, `Delete workspace expected 204, got ${delWs.status}`);
const getDeletedWs = await api(`/api/v1/workspaces/${wsId}`, { headers: { authorization: `Bearer ${ownerToken}` } });
assert(getDeletedWs.status === 403, `Deleted workspace GET expected 403, got ${getDeletedWs.status}`);

const logout = await api("/api/v1/auth/logout", { method: "POST", body: { refresh_token: activeRefresh } });
assert(logout.status === 204, `Logout expected 204, got ${logout.status}`);

// 11. Negative security probes
const unauth = await api("/api/v1/documents");
assert(unauth.status === 401 && (unauth.headers.get("content-type") ?? "").includes("application/problem+json"), "Unauth probe expected 401 problem+json");

const internal = await api("/internal/v1/documents");
assert(internal.status === 404 && (internal.headers.get("content-type") ?? "").includes("application/problem+json"), "Internal probe expected 404 problem+json");

// 12. Frontend Worker checks (when frontend URL is provided)
if (frontendUrl) {
    const cfg = await req(`${frontendUrl}/config.json`);
    assert(cfg.status === 200 && cfg.json().api_base_url === backendUrl, `Frontend /config.json mismatch: ${cfg.text}`);
    console.log(`  Frontend config.json: ${cfg.text}`);

    const home = await req(`${frontendUrl}/`);
    assert(home.status === 200 && (home.headers.get("content-type") ?? "").includes("text/html"), `Frontend / failed (${home.status})`);

    const spa = await req(`${frontendUrl}/workspace/smoke-spa-check`);
    assert(spa.status === 200 && (spa.headers.get("content-type") ?? "").includes("text/html"), `Frontend SPA fallback failed (${spa.status})`);
}

console.log(`ALL ${isLive ? "LIVE SMOKE" : "BACKEND WORKER E2E"} CHECKS PASSED!`);
