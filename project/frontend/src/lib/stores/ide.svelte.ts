import { AI_REVIEW_INSTRUCTION_MAX, formatAiReviewError } from "$lib/ai-review";
import { ApiClient } from "$lib/api";
import { testIdempotencyConflict409, testInternal404, testUnauth401 } from "$lib/api-probes";
import { SAMPLE_DRAFT } from "$lib/sample-draft";
import type {
    AiReviewRequest,
    AiReviewResponse,
    ApiLogEntry,
    DocumentKind,
    DocumentVersion,
    EditorTab,
    LegalDocument,
    OutlineNode,
    ProblemDetails,
    Workspace,
} from "$lib/types";

export type SidebarTab = "EXPLORER" | "SEARCH" | "ACCOUNT";
export type BottomTab = "OUTPUT" | "PROBLEMS" | "VERSIONS";

export class IdeStore {
    api = new ApiClient();

    // Gateway & Auth
    apiBase = $state("http://localhost:8080");
    gatewayStatus = $state<"unknown" | "online" | "offline">("unknown");
    email = $state("demo@lexide.vn");
    password = $state("Password123!");
    fullName = $state("Demo User");
    isAuthenticated = $state(false);
    authBusy = $state(false);

    // Workspaces & Documents
    workspaces = $state<Workspace[]>([]);
    activeWorkspaceId = $state("");
    documents = $state<LegalDocument[]>([]);
    searchResults = $state<LegalDocument[]>([]);
    searchQuery = $state("");
    searchBusy = $state(false);

    // Tabs & Editor
    tabs = $state<EditorTab[]>([]);
    activeTabId = $state<string | null>(null);
    outline = $state<OutlineNode[]>([]);
    versions = $state<DocumentVersion[]>([]);
    cursorLine = $state(1);
    cursorCol = $state(1);

    // Layout & Diagnostics
    sidebarTab = $state<SidebarTab>("EXPLORER");
    sidebarOpen = $state(true);
    bottomTab = $state<BottomTab>("OUTPUT");
    bottomPanelOpen = $state(true);
    logs = $state<ApiLogEntry[]>([]);
    selectedProblem = $state<ProblemDetails | null>(null);
    statusMessage = $state("Ready");

    // AI Review
    aiReviewBusy = $state(false);
    aiReviewResults = $state<Record<string, AiReviewResponse>>({});
    aiReviewError = $state<string | null>(null);

    private jumpHandler: ((line: number) => void) | null = null;

    activeTab = $derived(this.tabs.find((t) => t.id === this.activeTabId) ?? null);
    activeWorkspace = $derived(this.workspaces.find((w) => w.id === this.activeWorkspaceId) ?? null);
    activeAiReview = $derived(
        this.activeTabId ? (this.aiReviewResults[this.activeTabId] ?? null) : null,
    );

    constructor() {
        this.api.onLog = (entry) => {
            this.logs = [entry, ...this.logs].slice(0, 200);
            if (entry.problem) {
                this.selectedProblem = entry.problem;
            }
        };
    }

    registerJumpHandler(fn: ((line: number) => void) | null) {
        this.jumpHandler = fn;
    }

    jumpToLine(line: number) {
        this.jumpHandler?.(line);
    }

    async init() {
        this.apiBase = await this.api.loadConfig();
        await this.checkGateway();
    }

    async checkGateway() {
        const res = await this.api.checkReady();
        // 401 or any HTTP response means the gateway is reachable (not offline)
        this.gatewayStatus = res.status === 0 ? "offline" : "online";
        this.statusMessage =
            this.gatewayStatus === "online" ? "Backend API connected" : "Backend API unreachable";
    }

    async loginOrRegister() {
        this.authBusy = true;
        try {
            let res = await this.api.login(this.email, this.password);
            if (!res.ok && (res.status === 401 || res.status === 404)) {
                const reg = await this.api.register(
                    this.email,
                    this.password,
                    this.fullName,
                    `reg-${this.email}`,
                );
                if (reg.ok) {
                    res = await this.api.login(this.email, this.password);
                }
            }
            if (res.ok) {
                this.isAuthenticated = true;
                this.statusMessage = `Signed in as ${this.email}`;
                await this.loadWorkspaces();
            }
        } finally {
            this.authBusy = false;
        }
    }

    async logout() {
        await this.api.logout();
        this.isAuthenticated = false;
        this.workspaces = [];
        this.activeWorkspaceId = "";
        this.documents = [];
        this.searchResults = [];
        this.tabs = [];
        this.activeTabId = null;
        this.outline = [];
        this.versions = [];
        this.aiReviewResults = {};
        this.aiReviewError = null;
        this.statusMessage = "Signed out";
    }

    async loadWorkspaces() {
        const res = await this.api.listWorkspaces();
        if (res.ok && res.data) {
            this.workspaces = res.data.items;
            if (!this.activeWorkspaceId && this.workspaces.length > 0) {
                await this.selectWorkspace(this.workspaces[0].id);
            }
        }
    }

    async selectWorkspace(id: string) {
        this.activeWorkspaceId = id;
        this.api.workspaceId = id;
        this.tabs = [];
        this.activeTabId = null;
        this.outline = [];
        this.versions = [];
        this.aiReviewResults = {};
        this.aiReviewError = null;
        await this.loadDocuments();
    }

    async createWorkspace(name: string) {
        const trimmed = name.trim();
        if (!trimmed) return;
        const res = await this.api.createWorkspace(trimmed);
        if (res.ok && res.data) {
            this.workspaces = [...this.workspaces, res.data];
            await this.selectWorkspace(res.data.id);
        }
    }

    async loadDocuments() {
        if (!this.activeWorkspaceId) return;
        const res = await this.api.listDocuments();
        if (res.ok && res.data) {
            this.documents = res.data.items;
        }
    }

    async searchDocuments(query: string) {
        this.searchQuery = query;
        if (!this.activeWorkspaceId) return;
        this.searchBusy = true;
        try {
            const res = await this.api.listDocuments(query);
            if (res.ok && res.data) {
                this.searchResults = res.data.items;
            }
        } finally {
            this.searchBusy = false;
        }
    }

    async openDocument(id: string) {
        const existing = this.tabs.find((t) => t.id === id);
        if (existing) {
            this.activeTabId = existing.id;
            await this.refreshActiveMeta(existing.id);
            return;
        }
        const res = await this.api.getDocument(id);
        if (res.ok && res.data) {
            const doc = res.data;
            const tab: EditorTab = {
                id: doc.id,
                title: doc.title,
                kind: doc.kind,
                version: doc.version,
                content: doc.content,
                savedContent: doc.content,
                dirty: false,
            };
            this.tabs = [...this.tabs, tab];
            this.activeTabId = tab.id;
            this.outline = doc.outline ?? [];
            await this.loadVersions(doc.id);
        }
    }

    private async refreshActiveMeta(id: string) {
        const [docRes] = await Promise.all([this.api.getDocument(id), this.loadVersions(id)]);
        if (docRes.ok && docRes.data && this.activeTabId === id) {
            this.outline = docRes.data.outline ?? [];
        }
    }

    async loadVersions(id: string) {
        const res = await this.api.listVersions(id);
        if (res.ok && res.data) {
            this.versions = res.data.items;
        }
    }

    async createSampleDraft() {
        if (!this.isAuthenticated || !this.activeWorkspaceId) return;
        const res = await this.api.createDocument(
            `Dự thảo Nghị định ${new Date().toLocaleTimeString("vi-VN")}`,
            "DRAFT",
            SAMPLE_DRAFT,
        );
        if (res.ok && res.data) {
            await this.loadDocuments();
            await this.openDocument(res.data.id);
        }
    }

    async importFile(file: File, kind: DocumentKind) {
        if (!this.isAuthenticated || !this.activeWorkspaceId) return;
        const title = file.name.replace(/\.(txt|docx)$/i, "");
        const res = await this.api.importDocument(file, title, kind);
        if (res.ok && res.data) {
            await this.loadDocuments();
            await this.openDocument(res.data.id);
        }
    }

    updateActiveContent(content: string) {
        const id = this.activeTabId;
        if (!id) return;
        this.tabs = this.tabs.map((t) =>
            t.id === id ? { ...t, content, dirty: content !== t.savedContent } : t,
        );
    }

    async saveActiveTab() {
        const target = this.activeTab;
        if (!target || !target.dirty) return;
        const { id, title, content } = target;
        const res = await this.api.updateDocument(id, title, content);
        if (res.ok && res.data) {
            const updated = res.data;
            this.tabs = this.tabs.map((t) =>
                t.id === id
                    ? {
                          ...t,
                          version: updated.version,
                          savedContent: content,
                          dirty: t.content !== content,
                      }
                    : t,
            );
            if (this.activeTabId === id) {
                this.outline = updated.outline ?? this.outline;
                await this.loadVersions(id);
            }
            this.statusMessage = `Saved ${title} (v${updated.version})`;
        }
    }

    closeTab(id: string) {
        const idx = this.tabs.findIndex((t) => t.id === id);
        if (idx === -1) return;
        const nextTabs = this.tabs.filter((t) => t.id !== id);
        this.tabs = nextTabs;
        if (this.activeTabId === id) {
            this.activeTabId = nextTabs[Math.min(idx, nextTabs.length - 1)]?.id ?? null;
            if (!this.activeTabId) {
                this.outline = [];
                this.versions = [];
            }
        }
    }

    async deleteDocument(id: string) {
        const res = await this.api.deleteDocument(id);
        if (res.ok) {
            this.closeTab(id);
            const { [id]: _removed, ...restReviews } = this.aiReviewResults;
            this.aiReviewResults = restReviews;
            this.documents = this.documents.filter((d) => d.id !== id);
            this.searchResults = this.searchResults.filter((d) => d.id !== id);
        }
    }

    async runAiReview(options: AiReviewRequest = {}) {
        const target = this.activeTab;
        if (!target || this.aiReviewBusy) return null;

        const docId = target.id;
        const instruction = options.instruction?.trim();
        if (instruction && instruction.length > AI_REVIEW_INSTRUCTION_MAX) {
            this.aiReviewError = `Hướng dẫn rà soát tối đa ${AI_REVIEW_INSTRUCTION_MAX} ký tự.`;
            return null;
        }

        this.aiReviewBusy = true;
        this.aiReviewError = null;
        this.statusMessage = "Đang rà soát…";

        try {
            const res = await this.api.aiReview(docId, {
                instruction: instruction || undefined,
                reference_document_id: options.reference_document_id || undefined,
            });
            if (res.ok && res.data) {
                this.aiReviewResults = { ...this.aiReviewResults, [docId]: res.data };
                this.bottomPanelOpen = true;
                this.bottomTab = "PROBLEMS";
                this.statusMessage = `AI Review hoàn tất (${res.data.issues.length} vấn đề)`;
                return res.data;
            }
            const message = formatAiReviewError(res.status, res.problem);
            this.aiReviewError = message;
            this.bottomPanelOpen = true;
            this.statusMessage = message;
            return null;
        } finally {
            this.aiReviewBusy = false;
        }
    }

    async runProbe(kind: "401" | "404" | "409") {
        this.bottomPanelOpen = true;
        this.bottomTab = "OUTPUT";
        if (kind === "401") await testUnauth401(this.api);
        else if (kind === "404") await testInternal404(this.api);
        else await testIdempotencyConflict409(this.api, this.email);
    }
}

export const ide = new IdeStore();
