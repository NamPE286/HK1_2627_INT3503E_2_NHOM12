import type {
    AiReviewRequest,
    AiReviewResponse,
    ApiLogEntry,
    DocumentKind,
    DocumentVersion,
    LegalDocument,
    ProblemDetails,
    Workspace,
} from "./types";

interface TokenPair {
    access_token: string;
    refresh_token: string;
}

export class ApiClient {
    baseUrl = "http://localhost:8080";
    accessToken = "";
    refreshToken = "";
    workspaceId = "";
    onLog?: (entry: ApiLogEntry) => void;

    setBaseUrl(url: string): string {
        this.baseUrl = url.replace(/\/+$/, "");
        return this.baseUrl;
    }

    async loadConfig(): Promise<string> {
        try {
            const res = await fetch("/config.json");
            if (res.ok) {
                const cfg = (await res.json()) as { api_base_url?: string };
                if (cfg.api_base_url) this.setBaseUrl(cfg.api_base_url);
            }
        } catch {
            // fallback to default
        }
        return this.baseUrl;
    }

    async request<T>(
        method: string,
        path: string,
        options: {
            body?: unknown;
            formData?: FormData;
            auth?: boolean;
            workspace?: boolean;
            headers?: Record<string, string>;
        } = {},
    ): Promise<{ ok: boolean; status: number; data: T | null; problem?: ProblemDetails }> {
        const url = `${this.baseUrl.replace(/\/+$/, "")}${path}`;
        const headers: Record<string, string> = { ...(options.headers ?? {}) };
        if (options.auth && this.accessToken) {
            headers.authorization = `Bearer ${this.accessToken}`;
        }
        if (options.workspace && this.workspaceId) {
            headers["x-workspace-id"] = this.workspaceId;
        }
        let fetchBody: BodyInit | undefined;
        if (options.formData) {
            fetchBody = options.formData;
        } else if (options.body !== undefined) {
            headers["content-type"] = "application/json";
            fetchBody = JSON.stringify(options.body);
        }

        const start = performance.now();
        let res: Response;
        try {
            res = await fetch(url, { method, headers, body: fetchBody });
        } catch (err) {
            const durationMs = Math.round(performance.now() - start);
            const problem: ProblemDetails = {
                type: "about:blank",
                title: "Network Error",
                status: 0,
                detail: err instanceof Error ? err.message : "Failed to connect to Backend API",
            };
            this.emitLog(method, path, 0, durationMs, "-", problem.detail ?? problem.title, problem);
            return { ok: false, status: 0, data: null, problem };
        }

        const durationMs = Math.round(performance.now() - start);
        const correlationId = res.headers.get("x-correlation-id") ?? "-";
        const text = await res.text();
        let parsed: unknown = null;
        try {
            parsed = text ? JSON.parse(text) : null;
        } catch {
            parsed = null;
        }

        if (!res.ok) {
            const problem = (parsed && typeof parsed === "object"
                ? parsed
                : {
                      type: "about:blank",
                      title: res.statusText || "Error",
                      status: res.status,
                      detail: text || `HTTP ${res.status}`,
                  }) as ProblemDetails;
            const summary = problem.detail ? `${problem.title}: ${problem.detail}` : problem.title;
            this.emitLog(method, path, res.status, durationMs, correlationId, summary, problem);
            return { ok: false, status: res.status, data: null, problem };
        }

        this.emitLog(method, path, res.status, durationMs, correlationId, "OK");
        return { ok: true, status: res.status, data: parsed as T };
    }

    private emitLog(
        method: string,
        path: string,
        status: number,
        durationMs: number,
        correlationId: string,
        summary: string,
        problem?: ProblemDetails,
    ): void {
        if (!this.onLog) return;
        this.onLog({
            id: crypto.randomUUID(),
            timestamp: new Date().toTimeString().slice(0, 8),
            method,
            path,
            status,
            durationMs,
            correlationId,
            summary,
            problem,
        });
    }

    private applyTokens(tokens: TokenPair | null) {
        if (!tokens) return;
        this.accessToken = tokens.access_token;
        this.refreshToken = tokens.refresh_token;
    }

    private docRequest<T>(
        method: string,
        suffix = "",
        options: { body?: unknown; formData?: FormData } = {},
    ) {
        return this.request<T>(method, `/api/v1/documents${suffix}`, {
            auth: true,
            workspace: true,
            ...options,
        });
    }

    checkReady() {
        return this.request<{ status: string; checks?: Record<string, string> }>("GET", "/ready");
    }

    getJwks() {
        return this.request<{ keys: unknown[] }>("GET", "/.well-known/jwks.json");
    }

    register(email: string, password: string, fullName: string, idempotencyKey?: string) {
        return this.request<{ id: string; email: string }>("POST", "/api/v1/auth/register", {
            body: { email, password, full_name: fullName },
            headers: idempotencyKey ? { "idempotency-key": idempotencyKey } : undefined,
        });
    }

    async login(email: string, password: string) {
        const res = await this.request<TokenPair>("POST", "/api/v1/auth/login", {
            body: { email, password },
        });
        if (res.ok) this.applyTokens(res.data);
        return res;
    }

    async refresh() {
        const res = await this.request<TokenPair>("POST", "/api/v1/auth/refresh", {
            body: { refresh_token: this.refreshToken },
        });
        if (res.ok) this.applyTokens(res.data);
        return res;
    }

    async logout() {
        if (this.refreshToken) {
            await this.request("POST", "/api/v1/auth/logout", {
                body: { refresh_token: this.refreshToken },
            });
        }
        this.accessToken = "";
        this.refreshToken = "";
        this.workspaceId = "";
    }

    listWorkspaces() {
        return this.request<{ items: Workspace[] }>("GET", "/api/v1/workspaces", { auth: true });
    }

    createWorkspace(name: string) {
        return this.request<Workspace>("POST", "/api/v1/workspaces", {
            auth: true,
            body: { name },
        });
    }

    listDocuments(q?: string, kind?: DocumentKind) {
        const params = new URLSearchParams();
        if (q?.trim()) params.set("q", q.trim());
        if (kind) params.set("kind", kind);
        const qs = params.toString();
        return this.docRequest<{ items: LegalDocument[] }>("GET", qs ? `?${qs}` : "");
    }

    getDocument(id: string) {
        return this.docRequest<LegalDocument>("GET", `/${encodeURIComponent(id)}`);
    }

    createDocument(title: string, kind: DocumentKind, content: string) {
        return this.docRequest<LegalDocument>("POST", "", { body: { title, kind, content } });
    }

    updateDocument(id: string, title: string, content: string) {
        return this.docRequest<LegalDocument>("PUT", `/${encodeURIComponent(id)}`, {
            body: { title, content },
        });
    }

    deleteDocument(id: string) {
        return this.docRequest<void>("DELETE", `/${encodeURIComponent(id)}`);
    }

    importDocument(file: File, title: string, kind: DocumentKind) {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("title", title);
        formData.append("kind", kind);
        return this.docRequest<LegalDocument>("POST", "/import", { formData });
    }

    listVersions(id: string) {
        return this.docRequest<{ items: DocumentVersion[] }>(
            "GET",
            `/${encodeURIComponent(id)}/versions`,
        );
    }

    aiReview(documentId: string, options: AiReviewRequest = {}) {
        const body: AiReviewRequest = {};
        const instruction = options.instruction?.trim();
        if (instruction) body.instruction = instruction;
        if (options.reference_document_id) {
            body.reference_document_id = options.reference_document_id;
        }
        return this.docRequest<AiReviewResponse>(
            "POST",
            `/${encodeURIComponent(documentId)}/ai-review`,
            { body },
        );
    }
}
