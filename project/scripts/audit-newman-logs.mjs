import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const [reportPath, logPath, backendUrl, frontendUrl] = process.argv.slice(2);
const backendRequire = createRequire(new URL("../backend/package.json", import.meta.url));
const contract = backendRequire("js-yaml").load(
    readFileSync(new URL("../backend/contracts/openapi.yaml", import.meta.url), "utf8"),
);
const workspaceUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function check(condition, message) {
    if (!condition) throw new Error(message);
}

function optionalJson(value) {
    try {
        return JSON.parse(value);
    } catch {
        return undefined;
    }
}

function header(message, name) {
    return message.header?.find(({ key }) => key.toLowerCase() === name)?.value;
}

function requestUrl({ protocol, host, port, path }) {
    const origin = protocol + "://" + host.join(".") + (port ? ":" + port : "");
    return new URL("/" + (path ?? []).join("/"), origin);
}

function responseBody(response) {
    return optionalJson(Buffer.from(response.stream?.data ?? []).toString("utf8"));
}

function routeTemplate(path) {
    return path.replace(/\{[^}]+\}|:[\w]+/g, "{param}");
}

const implementedRoutes = Object.entries(contract.paths).flatMap(([template, item]) => {
    const pattern = template.split("/").map((segment) => {
        if (segment.startsWith("{")) return "[^/]+";
        return segment.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
    }).join("/");
    return Object.entries(item)
        .filter(([, operation]) => operation?.["x-implementation-status"] === "implemented")
        .map(([method]) => ({ method: method.toUpperCase(), template: routeTemplate(template), pattern: new RegExp("^" + pattern + "$") }));
});

function expectedWorkspaceId(request, pathname, response, body) {
    if (response.code === 401 || response.code === 429) return null;
    if (request.method === "POST" && pathname === "/api/v1/workspaces" && response.code === 201) {
        check(typeof body?.id === "string" && workspaceUuid.test(body.id), "Workspace creation is missing a valid ID.");
        return body.id;
    }
    const workspaceMatch = pathname.match(/^\/api\/v1\/workspaces\/([^/]+)(?:\/members)?$/);
    const id = pathname === "/api/v1/documents" || pathname.startsWith("/api/v1/documents/") || pathname.startsWith("/api/v2/documents/")
        ? header(request, "x-workspace-id")?.trim()
        : workspaceMatch?.[1];
    return id && workspaceUuid.test(id) ? id : null;
}

function addFixtureSecrets(secrets, request, body) {
    const input = optionalJson(request.body?.raw);
    for (const value of [input?.password, input?.refresh_token, body?.access_token, body?.refresh_token,
        header(request, "authorization")?.replace(/^Bearer\s+/i, "")]) {
        if (typeof value === "string" && value.length > 0) secrets.add(value);
    }
}

function assertionPassed(execution, name) {
    return execution.assertions?.some((result) => result.assertion === name && !result.error && !result.skipped);
}

try {
    const backendOrigin = new URL(backendUrl).origin;
    const frontendOrigin = new URL(frontendUrl).origin;
    const run = optionalJson(readFileSync(reportPath, "utf8"))?.run;
    check(run?.executions?.length && run.failures.length === 0, "Newman must complete without failures before auditing logs.");

    const applicationLogs = readFileSync(logPath, "utf8").split("\n")
        .map(optionalJson).filter((entry) => entry?.service === "lexide-backend");
    const completedById = new Map();
    for (const entry of applicationLogs) {
        if (entry.msg !== "request completed") continue;
        const matches = completedById.get(entry.correlation_id) ?? [];
        matches.push(entry);
        completedById.set(entry.correlation_id, matches);
    }

    const seenIds = new Set();
    const secrets = new Set();
    let frontendRequests = 0;
    let errors = 0;
    let bearerErrors = 0;
    for (const execution of run.executions) {
        const { request, response } = execution;
        const { origin, pathname } = requestUrl(request.url);
        if (origin === frontendOrigin) {
            frontendRequests++;
            continue;
        }
        const label = execution.item.name;
        check(origin === backendOrigin && response, label + " did not receive a response from the local backend.");
        const correlationId = header(response, "x-correlation-id");
        check(correlationId && !seenIds.has(correlationId), label + " is missing a unique correlation ID.");
        const logs = completedById.get(correlationId);
        check(logs?.length === 1, label + " must match exactly one completed request log.");
        const [entry] = logs;
        const route = implementedRoutes.find(({ method, pattern }) => method === request.method && pattern.test(pathname));
        check(typeof entry.path === "string" && routeTemplate(entry.path) === (route?.template ?? "[unmatched]"),
            label + " did not log the expected route template.");
        check(entry.method === request.method && entry.status === response.code, label + " logged the wrong method or status.");
        check(Number.isFinite(entry.duration_ms) && entry.duration_ms >= 0, label + " logged an invalid duration.");

        const body = responseBody(response);
        check(entry.workspace_id === expectedWorkspaceId(request, pathname, response, body),
            label + " logged the wrong workspace context.");
        if (response.code >= 400 && response.code <= 599) {
            errors++;
            check(assertionPassed(execution, "Backend error follows Problem Details"), label + " did not pass the Problem Details check.");
        }
        if (response.code === 401) {
            bearerErrors++;
            check(assertionPassed(execution, "Backend 401 advertises Bearer authentication"), label + " did not pass the Bearer check.");
        }
        seenIds.add(correlationId);
        addFixtureSecrets(secrets, request, body);
    }

    check(seenIds.size > 0 && errors > 0 && secrets.size > 0,
        "The audit requires backend requests, error responses, and authentication fixtures.");
    const serializedLogs = JSON.stringify(applicationLogs);
    check(![...secrets].some((secret) => serializedLogs.includes(JSON.stringify(secret).slice(1, -1))),
        "A credential from the Newman fixtures appeared in the application logs.");

    console.log("Problem Details coverage: " + errors + "/" + errors + " backend errors.");
    console.log("Bearer challenge coverage: " + bearerErrors + "/" + bearerErrors + " backend 401 responses.");
    console.log("Request log coverage: " + seenIds.size + "/" + (run.executions.length - frontendRequests)
        + " backend requests; " + frontendRequests + " frontend requests excluded.");
    console.log("Application logs contain no credentials from the Newman fixtures.");
} catch (error) {
    console.error("Local evidence audit failed: " + error.message);
    process.exitCode = 1;
}
