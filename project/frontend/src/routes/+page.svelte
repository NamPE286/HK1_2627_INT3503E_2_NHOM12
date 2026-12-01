<script lang="ts">
    import { onMount } from "svelte";
    import {
        Files,
        Search,
        GitBranch,
        UserCircle2,
        ChevronDown,
        ChevronRight,
        FileText,
        BookMarked,
        Plus,
        Upload,
        RefreshCw,
        Trash2,
        Save,
        X,
        PanelBottom,
        Terminal,
        AlertTriangle,
        CheckCircle2,
        KeyRound,
        LogOut,
        ShieldAlert,
        Sparkles,
        FolderPlus,
    } from "lucide-svelte";
    import { ApiClient } from "$lib/api";
    import OutlineTree from "$lib/components/OutlineTree.svelte";
    import type {
        ApiLogEntry,
        DocumentKind,
        DocumentVersion,
        LegalDocument,
        OutlineNode,
        ProblemDetails,
        Workspace,
    } from "$lib/types";

    const SAMPLE_DRAFT = `Chương I. QUY ĐỊNH CHUNG

Điều 1. Phạm vi điều chỉnh
1. Nghị định này quy định về hành vi vi phạm hành chính trong lĩnh vực giao thông đường bộ.
2. Mức phạt tiền tối đa đối với cá nhân là 75.000.000 đồng.

Điều 2. Đối tượng áp dụng
1. Cá nhân, tổ chức có hành vi vi phạm hành chính.
2. Người có thẩm quyền xử phạt theo quy định của pháp luật.`;

    interface EditorTab {
        key: string;
        id: string | null;
        title: string;
        kind: DocumentKind;
        version: number;
        content: string;
        savedContent: string;
        savedTitle: string;
        outline: OutlineNode[];
        versions: DocumentVersion[];
    }

    const api = new ApiClient();

    // Gateway & Auth state
    let apiBase = $state("http://localhost:8080");
    let gatewayOnline = $state<"unknown" | "online" | "offline">("unknown");
    let email = $state("demo@lexide.vn");
    let password = $state("Password123!");
    let isAuthenticated = $state(false);
    let workspaces = $state<Workspace[]>([]);
    let activeWorkspaceId = $state("");
    let newWorkspaceName = $state("");

    // Layout state
    let activeView = $state<"explorer" | "search" | "versions" | "account">("explorer");
    let sidebarOpen = $state(true);
    let panelOpen = $state(true);
    let activePanelTab = $state<"output" | "versions" | "problems">("output");
    let draftsExpanded = $state(true);
    let corpusExpanded = $state(true);
    let outlineExpanded = $state(true);

    // Documents & Tabs
    let documents = $state<LegalDocument[]>([]);
    let searchQuery = $state("");
    let tabs = $state<EditorTab[]>([]);
    let activeTabKey = $state<string | null>(null);
    let busy = $state(false);

    // Editor cursor & refs
    let editorRef = $state<HTMLTextAreaElement | null>(null);
    let gutterRef = $state<HTMLDivElement | null>(null);
    let fileInputRef = $state<HTMLInputElement | null>(null);
    let cursorLine = $state(1);
    let cursorCol = $state(1);

    // Logs & JWKS preview
    let logs = $state<ApiLogEntry[]>([]);
    let selectedProblem = $state<ProblemDetails | null>(null);
    let jwksPreview = $state<string>("");

    let activeTab = $derived(tabs.find((t) => t.key === activeTabKey) ?? null);
    let draftDocs = $derived(documents.filter((d) => d.kind === "DRAFT"));
    let corpusDocs = $derived(documents.filter((d) => d.kind === "CORPUS"));
    let lineCount = $derived(activeTab ? activeTab.content.split("\n").length : 0);
    let lineNumbers = $derived(Array.from({ length: Math.max(lineCount, 1) }, (_, i) => i + 1));
    let activeWorkspace = $derived(workspaces.find((w) => w.id === activeWorkspaceId) ?? null);

    api.onLog = (entry) => {
        logs = [entry, ...logs].slice(0, 80);
        if (entry.problem) {
            selectedProblem = entry.problem;
        }
    };

    onMount(async () => {
        apiBase = await api.loadConfig();
        await pingGateway();
    });

    async function pingGateway() {
        api.baseUrl = apiBase;
        const res = await api.checkReady();
        gatewayOnline = res.ok ? "online" : "offline";
    }

    async function quickAuthAndWorkspace() {
        busy = true;
        try {
            api.baseUrl = apiBase;
            await api.register(email.trim(), password, "Demo User", `reg-${email.trim()}`);
            const loginRes = await api.login(email.trim(), password);
            if (!loginRes.ok) {
                gatewayOnline = "offline";
                return;
            }
            gatewayOnline = "online";
            isAuthenticated = true;

            const wsList = await api.listWorkspaces();
            if (wsList.ok && wsList.data && wsList.data.items.length > 0) {
                workspaces = wsList.data.items;
                activeWorkspaceId = workspaces[0].id;
            } else {
                const wsRes = await api.createWorkspace("Workspace Tuần 13");
                if (wsRes.ok && wsRes.data) {
                    workspaces = [wsRes.data];
                    activeWorkspaceId = wsRes.data.id;
                }
            }
            api.workspaceId = activeWorkspaceId;
            await refreshDocuments();
        } finally {
            busy = false;
        }
    }

    async function quickStartDemo() {
        await quickAuthAndWorkspace();
        if (!isAuthenticated || !activeWorkspaceId) return;
        if (documents.length > 0) {
            await openDocument(documents[0].id);
        } else {
            openNewDraftTab();
            await saveActiveTab();
        }
    }

    async function handleRefreshToken() {
        if (!api.refreshToken) return;
        await api.refresh();
    }

    async function handleShowJwks() {
        const res = await api.getJwks();
        if (res.ok && res.data) {
            jwksPreview = JSON.stringify(res.data, null, 2);
        }
    }

    async function handleCreateWorkspace() {
        const name = newWorkspaceName.trim();
        if (!name || !isAuthenticated) return;
        const res = await api.createWorkspace(name);
        if (res.ok && res.data) {
            workspaces = [res.data, ...workspaces];
            activeWorkspaceId = res.data.id;
            api.workspaceId = res.data.id;
            newWorkspaceName = "";
            tabs = [];
            activeTabKey = null;
            await refreshDocuments();
        }
    }

    async function switchWorkspace(id: string) {
        activeWorkspaceId = id;
        api.workspaceId = id;
        tabs = [];
        activeTabKey = null;
        await refreshDocuments();
    }

    async function handleLogout() {
        await api.logout();
        isAuthenticated = false;
        workspaces = [];
        activeWorkspaceId = "";
        documents = [];
        tabs = [];
        activeTabKey = null;
    }

    async function refreshDocuments() {
        if (!isAuthenticated || !activeWorkspaceId) return;
        const res = await api.listDocuments(searchQuery);
        if (res.ok && res.data) {
            documents = res.data.items ?? [];
        }
    }

    async function openDocument(docId: string) {
        const existing = tabs.find((t) => t.id === docId);
        if (existing) {
            activeTabKey = existing.key;
            return;
        }
        const [docRes, verRes] = await Promise.all([
            api.getDocument(docId),
            api.listVersions(docId),
        ]);
        if (!docRes.ok || !docRes.data) return;
        const doc = docRes.data;
        const newTab: EditorTab = {
            key: doc.id,
            id: doc.id,
            title: doc.title,
            kind: doc.kind,
            version: doc.version,
            content: doc.content,
            savedContent: doc.content,
            savedTitle: doc.title,
            outline: doc.outline ?? [],
            versions: verRes.ok && verRes.data ? verRes.data.items : [],
        };
        tabs = [...tabs, newTab];
        activeTabKey = newTab.key;
    }

    function openNewDraftTab() {
        const key = `new-${Date.now()}`;
        const newTab: EditorTab = {
            key,
            id: null,
            title: "Dự thảo Nghị định xử phạt giao thông",
            kind: "DRAFT",
            version: 0,
            content: SAMPLE_DRAFT,
            savedContent: "",
            savedTitle: "",
            outline: [],
            versions: [],
        };
        tabs = [...tabs, newTab];
        activeTabKey = key;
    }

    function closeTab(key: string) {
        tabs = tabs.filter((t) => t.key !== key);
        if (activeTabKey === key) {
            activeTabKey = tabs.length > 0 ? tabs[tabs.length - 1].key : null;
        }
    }

    async function saveActiveTab() {
        if (!activeTab || !isAuthenticated || !activeWorkspaceId) return;
        busy = true;
        try {
            if (activeTab.id === null) {
                const res = await api.createDocument(activeTab.title.trim() || "Văn bản mới", activeTab.kind, activeTab.content);
                if (res.ok && res.data) {
                    const doc = res.data;
                    const verRes = await api.listVersions(doc.id);
                    tabs = tabs.map((t) =>
                        t.key === activeTab!.key
                            ? {
                                  ...t,
                                  key: doc.id,
                                  id: doc.id,
                                  title: doc.title,
                                  version: doc.version,
                                  savedContent: doc.content,
                                  savedTitle: doc.title,
                                  outline: doc.outline ?? [],
                                  versions: verRes.ok && verRes.data ? verRes.data.items : [],
                              }
                            : t,
                    );
                    activeTabKey = doc.id;
                    await refreshDocuments();
                }
            } else {
                const res = await api.updateDocument(activeTab.id, activeTab.title.trim() || "Văn bản mới", activeTab.content);
                if (res.ok && res.data) {
                    const doc = res.data;
                    const verRes = await api.listVersions(doc.id);
                    tabs = tabs.map((t) =>
                        t.key === activeTab!.key
                            ? {
                                  ...t,
                                  title: doc.title,
                                  version: doc.version,
                                  savedContent: doc.content,
                                  savedTitle: doc.title,
                                  outline: doc.outline ?? [],
                                  versions: verRes.ok && verRes.data ? verRes.data.items : [],
                              }
                            : t,
                    );
                    await refreshDocuments();
                }
            }
        } finally {
            busy = false;
        }
    }

    async function deleteDoc(docId: string) {
        const res = await api.deleteDocument(docId);
        if (res.ok) {
            closeTab(docId);
            await refreshDocuments();
        }
    }

    async function handleFileImport(e: Event) {
        const input = e.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        if (!file || !isAuthenticated || !activeWorkspaceId) return;
        const title = file.name.replace(/\.(txt|docx)$/i, "");
        const res = await api.importDocument(file, title, "DRAFT");
        input.value = "";
        if (res.ok && res.data) {
            await refreshDocuments();
            await openDocument(res.data.id);
        }
    }

    function updateCursorPosition() {
        if (!editorRef || !activeTab) return;
        const pos = editorRef.selectionStart ?? 0;
        const before = activeTab.content.slice(0, pos);
        const lines = before.split("\n");
        cursorLine = lines.length;
        cursorCol = lines[lines.length - 1].length + 1;
    }

    function jumpToLine(line: number) {
        if (!editorRef || !activeTab) return;
        const lines = activeTab.content.split("\n");
        let offset = 0;
        for (let i = 0; i < Math.min(line - 1, lines.length); i++) {
            offset += lines[i].length + 1;
        }
        editorRef.focus();
        editorRef.setSelectionRange(offset, offset);
        const lineHeight = 20;
        editorRef.scrollTop = Math.max(0, (line - 4) * lineHeight);
        if (gutterRef) gutterRef.scrollTop = editorRef.scrollTop;
        cursorLine = line;
        cursorCol = 1;
    }

    function syncScroll() {
        if (editorRef && gutterRef) {
            gutterRef.scrollTop = editorRef.scrollTop;
        }
    }

    function handleEditorKeydown(e: KeyboardEvent) {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            saveActiveTab();
        }
    }

    function toggleSidebarView(view: "explorer" | "search" | "versions" | "account") {
        if (activeView === view) {
            sidebarOpen = !sidebarOpen;
        } else {
            activeView = view;
            sidebarOpen = true;
        }
    }
</script>

<div class="workbench">
    <!-- 1. TITLE BAR -->
    <header class="titlebar">
        <div class="titlebar-left">
            <span class="traffic-dots" aria-hidden="true">
                <i class="dot red"></i><i class="dot yellow"></i><i class="dot green"></i>
            </span>
            <span class="brand">LexIDE SOA</span>
            <span class="tag-week">Tuần 13</span>
        </div>

        <div class="titlebar-center">
            <input
                class="gateway-input"
                bind:value={apiBase}
                aria-label="Gateway URL"
                onchange={pingGateway}
            />
            {#if isAuthenticated && workspaces.length > 0}
                <select
                    class="ws-select"
                    value={activeWorkspaceId}
                    onchange={(e) => switchWorkspace((e.currentTarget as HTMLSelectElement).value)}
                    aria-label="Chọn Workspace"
                >
                    {#each workspaces as ws}
                        <option value={ws.id}>{ws.name}</option>
                    {/each}
                </select>
            {/if}
        </div>

        <div class="titlebar-right">
            <button class="pill {gatewayOnline}" type="button" onclick={pingGateway}>
                <span class="pill-dot"></span>
                Gateway: {gatewayOnline === "online" ? "Online" : gatewayOnline === "offline" ? "Offline" : "Check"}
            </button>
            <button
                class="account-pill"
                type="button"
                onclick={() => {
                    activeView = "account";
                    sidebarOpen = true;
                }}
            >
                <UserCircle2 size={14} />
                <span>{isAuthenticated ? email : "Đăng nhập"}</span>
            </button>
        </div>
    </header>

    <!-- 2. MAIN WORKSPACE ROW -->
    <div class="workspace-row">
        <!-- 2A. ACTIVITY BAR -->
        <aside class="activity-bar" aria-label="Activity Bar">
            <button
                class="act-btn {sidebarOpen && activeView === 'explorer' ? 'active' : ''}"
                type="button"
                title="Explorer & Outline"
                onclick={() => toggleSidebarView("explorer")}
            >
                <Files size={20} />
            </button>
            <button
                class="act-btn {sidebarOpen && activeView === 'search' ? 'active' : ''}"
                type="button"
                title="Tìm kiếm văn bản"
                onclick={() => toggleSidebarView("search")}
            >
                <Search size={20} />
            </button>
            <button
                class="act-btn {sidebarOpen && activeView === 'versions' ? 'active' : ''}"
                type="button"
                title="Lịch sử phiên bản"
                onclick={() => toggleSidebarView("versions")}
            >
                <GitBranch size={20} />
            </button>
            <button
                class="act-btn {sidebarOpen && activeView === 'account' ? 'active' : ''}"
                type="button"
                title="Tài khoản RS256 & Workspace"
                onclick={() => toggleSidebarView("account")}
            >
                <UserCircle2 size={20} />
            </button>

            <div class="act-spacer"></div>
            <div class="act-pinned" title="Tuần 14: Rule Engine & AI Pipeline (đã ghim)">
                <Sparkles size={16} />
            </div>
        </aside>

        <!-- 2B. PRIMARY SIDE BAR -->
        {#if sidebarOpen}
            <aside class="sidebar">
                {#if activeView === "explorer"}
                    <div class="sidebar-header">
                        <span>EXPLORER</span>
                        <div class="sidebar-actions">
                            <button type="button" title="Tạo văn bản mới" onclick={openNewDraftTab} disabled={!isAuthenticated}>
                                <Plus size={14} />
                            </button>
                            <button
                                type="button"
                                title="Nhập .txt / .docx"
                                onclick={() => fileInputRef?.click()}
                                disabled={!isAuthenticated}
                            >
                                <Upload size={14} />
                            </button>
                            <button type="button" title="Tải lại" onclick={refreshDocuments} disabled={!isAuthenticated}>
                                <RefreshCw size={13} />
                            </button>
                            <input
                                bind:this={fileInputRef}
                                type="file"
                                accept=".txt,.docx"
                                style="display:none"
                                onchange={handleFileImport}
                            />
                        </div>
                    </div>

                    <div class="explorer-split">
                        <div class="explorer-files">
                            {#if !isAuthenticated}
                                <div class="sidebar-empty">
                                    <p>Chưa đăng nhập workspace.</p>
                                    <button class="primary-btn" type="button" onclick={quickStartDemo} disabled={busy}>
                                        Đăng nhập &amp; Mở mẫu
                                    </button>
                                </div>
                            {:else}
                                <button class="section-hdr" type="button" onclick={() => (draftsExpanded = !draftsExpanded)}>
                                    {#if draftsExpanded}<ChevronDown size={14} />{:else}<ChevronRight size={14} />{/if}
                                    <span>DỰ THẢO (DRAFT)</span>
                                    <span class="count">{draftDocs.length}</span>
                                </button>
                                {#if draftsExpanded}
                                    {#each draftDocs as doc}
                                        <div class="file-row {activeTab?.id === doc.id ? 'active' : ''}">
                                            <button class="file-btn" type="button" onclick={() => openDocument(doc.id)}>
                                                <FileText size={14} class="icon-draft" />
                                                <span class="file-name">{doc.title}</span>
                                                <span class="file-ver">v{doc.version}</span>
                                            </button>
                                            <button class="file-del" type="button" title="Xóa" onclick={() => deleteDoc(doc.id)}>
                                                <Trash2 size={12} />
                                            </button>
                                        </div>
                                    {/each}
                                {/if}

                                <button class="section-hdr" type="button" onclick={() => (corpusExpanded = !corpusExpanded)}>
                                    {#if corpusExpanded}<ChevronDown size={14} />{:else}<ChevronRight size={14} />{/if}
                                    <span>VĂN BẢN NỀN (CORPUS)</span>
                                    <span class="count">{corpusDocs.length}</span>
                                </button>
                                {#if corpusExpanded}
                                    {#each corpusDocs as doc}
                                        <div class="file-row {activeTab?.id === doc.id ? 'active' : ''}">
                                            <button class="file-btn" type="button" onclick={() => openDocument(doc.id)}>
                                                <BookMarked size={14} class="icon-corpus" />
                                                <span class="file-name">{doc.title}</span>
                                                <span class="file-ver">v{doc.version}</span>
                                            </button>
                                            <button class="file-del" type="button" title="Xóa" onclick={() => deleteDoc(doc.id)}>
                                                <Trash2 size={12} />
                                            </button>
                                        </div>
                                    {/each}
                                {/if}
                            {/if}
                        </div>

                        <div class="explorer-outline">
                            <button class="section-hdr" type="button" onclick={() => (outlineExpanded = !outlineExpanded)}>
                                {#if outlineExpanded}<ChevronDown size={14} />{:else}<ChevronRight size={14} />{/if}
                                <span>OUTLINE (CẤU TRÚC)</span>
                            </button>
                            {#if outlineExpanded}
                                <div class="outline-scroll">
                                    {#if activeTab && activeTab.outline.length > 0}
                                        <OutlineTree nodes={activeTab.outline} onSelectLine={jumpToLine} />
                                    {:else}
                                        <div class="outline-empty">Lưu văn bản để xem cây Chương / Điều / Khoản.</div>
                                    {/if}
                                </div>
                            {/if}
                        </div>
                    </div>
                {:else if activeView === "search"}
                    <div class="sidebar-header"><span>SEARCH</span></div>
                    <div class="sidebar-pad">
                        <div class="search-box">
                            <input
                                placeholder="Tìm theo tiêu đề..."
                                bind:value={searchQuery}
                                onkeydown={(e) => e.key === "Enter" && refreshDocuments()}
                            />
                            <button class="secondary-btn" type="button" onclick={refreshDocuments}>Tìm</button>
                        </div>
                        <div class="search-results">
                            {#each documents as doc}
                                <button class="file-btn" type="button" onclick={() => openDocument(doc.id)}>
                                    <FileText size={14} />
                                    <span class="file-name">{doc.title}</span>
                                    <span class="file-ver">v{doc.version}</span>
                                </button>
                            {/each}
                        </div>
                    </div>
                {:else if activeView === "versions"}
                    <div class="sidebar-header"><span>TIMELINE / VERSIONS</span></div>
                    <div class="sidebar-pad">
                        {#if activeTab && activeTab.versions.length > 0}
                            {#each activeTab.versions as ver}
                                <div class="ver-card">
                                    <div class="ver-top">
                                        <strong>v{ver.version}</strong>
                                        <span>{ver.created_at.slice(0, 19).replace("T", " ")}</span>
                                    </div>
                                    <div class="ver-hash">{ver.content_hash.slice(0, 16)}...</div>
                                </div>
                            {/each}
                        {:else}
                            <p class="muted-note">Mở văn bản đã lưu để xem lịch sử phiên bản.</p>
                        {/if}
                    </div>
                {:else}
                    <div class="sidebar-header"><span>IDENTITY &amp; WORKSPACE</span></div>
                    <div class="sidebar-pad account-form">
                        <label>
                            <span>Email</span>
                            <input bind:value={email} />
                        </label>
                        <label>
                            <span>Mật khẩu</span>
                            <input type="password" bind:value={password} />
                        </label>
                        <button class="primary-btn" type="button" onclick={quickAuthAndWorkspace} disabled={busy}>
                            Đăng ký / Đăng nhập &amp; Workspace
                        </button>

                        {#if isAuthenticated}
                            <div class="btn-row">
                                <button class="secondary-btn" type="button" onclick={handleRefreshToken}>
                                    <KeyRound size={12} /> Xoay vòng Token
                                </button>
                                <button class="secondary-btn" type="button" onclick={handleShowJwks}>
                                    JWKS
                                </button>
                                <button class="secondary-btn" type="button" onclick={handleLogout}>
                                    <LogOut size={12} /> Thoát
                                </button>
                            </div>
                            <div class="ws-create">
                                <input placeholder="Tên workspace mới..." bind:value={newWorkspaceName} />
                                <button class="secondary-btn" type="button" onclick={handleCreateWorkspace}>
                                    <FolderPlus size={12} /> Tạo
                                </button>
                            </div>
                        {/if}

                        {#if jwksPreview}
                            <pre class="jwks-box">{jwksPreview}</pre>
                        {/if}
                    </div>
                {/if}
            </aside>
        {/if}

        <!-- 2C. CENTER EDITOR + BOTTOM PANEL -->
        <div class="center-col">
            <main class="editor-area">
                <!-- Tabs -->
                <div class="tabbar">
                    <div class="tabs-list">
                        {#each tabs as tab}
                            {@const isDirty = tab.content !== tab.savedContent || tab.title !== tab.savedTitle}
                            <div class="tab {tab.key === activeTabKey ? 'active' : ''}">
                                <button class="tab-main" type="button" onclick={() => (activeTabKey = tab.key)}>
                                    <FileText size={13} />
                                    <span class="tab-title">{tab.title || "Untitled"}</span>
                                    {#if isDirty}<span class="dirty-dot" title="Chưa lưu">●</span>{/if}
                                </button>
                                <button class="tab-close" type="button" aria-label="Đóng tab" onclick={() => closeTab(tab.key)}>
                                    <X size={12} />
                                </button>
                            </div>
                        {/each}
                    </div>

                    <div class="tab-actions">
                        {#if activeTab}
                            <select
                                class="kind-select"
                                bind:value={activeTab.kind}
                                disabled={activeTab.id !== null}
                                aria-label="Loại văn bản"
                            >
                                <option value="DRAFT">DRAFT</option>
                                <option value="CORPUS">CORPUS</option>
                            </select>
                            <button class="primary-btn sm" type="button" onclick={saveActiveTab} disabled={busy || !isAuthenticated}>
                                <Save size={13} /> Lưu (Ctrl+S)
                            </button>
                        {/if}
                    </div>
                </div>

                {#if activeTab}
                    <!-- Breadcrumb -->
                    <div class="breadcrumb">
                        <span>{activeWorkspace?.name ?? "Workspace"}</span>
                        <ChevronRight size={12} />
                        <span class="crumb-kind">{activeTab.kind}</span>
                        <ChevronRight size={12} />
                        <input class="crumb-title-input" bind:value={activeTab.title} aria-label="Tiêu đề văn bản" />
                        <span class="crumb-ver">{activeTab.version > 0 ? `v${activeTab.version}` : "chưa lưu"}</span>
                    </div>

                    <!-- Code / Legal Text Editor -->
                    <div class="editor-canvas">
                        <div class="gutter" bind:this={gutterRef} aria-hidden="true">
                            {#each lineNumbers as ln}
                                <div class="gutter-ln {ln === cursorLine ? 'active' : ''}">{ln}</div>
                            {/each}
                        </div>
                        <textarea
                            bind:this={editorRef}
                            class="code-input"
                            bind:value={activeTab.content}
                            spellcheck="false"
                            onscroll={syncScroll}
                            onclick={updateCursorPosition}
                            onkeyup={updateCursorPosition}
                            onkeydown={handleEditorKeydown}
                        ></textarea>
                    </div>
                {:else}
                    <!-- Welcome Screen -->
                    <div class="welcome">
                        <div class="welcome-inner">
                            <h1>LexIDE SOA Linter</h1>
                            <p class="welcome-sub">
                                Legal IDE trên Cloudflare Workers · Tuần 13 Core (<code>gateway</code> + <code>identity</code> + <code>library</code>)
                            </p>
                            <div class="welcome-actions">
                                <button class="primary-btn lg" type="button" onclick={quickStartDemo} disabled={busy}>
                                    <Sparkles size={15} /> Đăng nhập nhanh &amp; Mở dự thảo mẫu
                                </button>
                                {#if isAuthenticated}
                                    <button class="secondary-btn lg" type="button" onclick={openNewDraftTab}>
                                        <Plus size={15} /> Tạo văn bản mới
                                    </button>
                                {/if}
                            </div>
                            <div class="welcome-notes">
                                <div><CheckCircle2 size={14} /> RS256 JWT + JWKS stateless qua API Gateway</div>
                                <div><CheckCircle2 size={14} /> Quản lý phiên bản văn bản &amp; tách cây Chương / Điều / Khoản</div>
                                <div><AlertTriangle size={14} /> Rule Engine (Tầng 0) &amp; AI Pipeline ghim sang Tuần 14 (<code>feat/week2-rule-ai-pipeline</code>)</div>
                            </div>
                        </div>
                    </div>
                {/if}
            </main>

            <!-- 2D. BOTTOM PANEL -->
            {#if panelOpen}
                <section class="bottom-panel">
                    <div class="panel-tabs">
                        <div class="panel-tab-btns">
                            <button
                                class="panel-tab {activePanelTab === 'output' ? 'active' : ''}"
                                type="button"
                                onclick={() => (activePanelTab = "output")}
                            >
                                <Terminal size={12} /> OUTPUT (API LOG)
                            </button>
                            <button
                                class="panel-tab {activePanelTab === 'versions' ? 'active' : ''}"
                                type="button"
                                onclick={() => (activePanelTab = "versions")}
                            >
                                <GitBranch size={12} /> VERSIONS ({activeTab?.versions.length ?? 0})
                            </button>
                            <button
                                class="panel-tab {activePanelTab === 'problems' ? 'active' : ''}"
                                type="button"
                                onclick={() => (activePanelTab = "problems")}
                            >
                                <ShieldAlert size={12} /> PROBLEMS (0)
                            </button>
                        </div>

                        <div class="panel-actions">
                            <button class="mini-btn" type="button" onclick={() => api.testUnauth401()}>Test 401</button>
                            <button class="mini-btn" type="button" onclick={() => api.testInternal404()}>Test 404 /internal/*</button>
                            <button class="mini-btn" type="button" onclick={() => api.testIdempotencyConflict409(email)}>Test 409</button>
                            <button class="mini-btn" type="button" onclick={() => { logs = []; selectedProblem = null; }}>Clear</button>
                        </div>
                    </div>

                    <div class="panel-body">
                        {#if activePanelTab === "output"}
                            <div class="output-split">
                                <div class="log-table-wrap">
                                    {#if logs.length === 0}
                                        <div class="panel-empty">Chưa có request nào tới Gateway.</div>
                                    {:else}
                                        <table class="log-table">
                                            <thead>
                                                <tr>
                                                    <th>TIME</th><th>METHOD</th><th>PATH</th><th>STATUS</th><th>MS</th><th>CORRELATION-ID</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {#each logs as log}
                                                    <tr
                                                        class={log.problem ? "row-clickable" : ""}
                                                        onclick={() => { if (log.problem) selectedProblem = log.problem; }}
                                                    >
                                                        <td>{log.timestamp}</td>
                                                        <td class="mono">{log.method}</td>
                                                        <td class="mono">{log.path}</td>
                                                        <td class="status-{log.status >= 400 || log.status === 0 ? 'err' : 'ok'}">{log.status}</td>
                                                        <td>{log.durationMs}ms</td>
                                                        <td class="mono">{log.correlationId.slice(0, 12)}</td>
                                                    </tr>
                                                {/each}
                                            </tbody>
                                        </table>
                                    {/if}
                                </div>
                                {#if selectedProblem}
                                    <pre class="problem-box">{JSON.stringify(selectedProblem, null, 2)}</pre>
                                {/if}
                            </div>
                        {:else if activePanelTab === "versions"}
                            {#if activeTab && activeTab.versions.length > 0}
                                <table class="log-table">
                                    <thead>
                                        <tr><th>VERSION</th><th>CONTENT HASH</th><th>CREATED AT</th></tr>
                                    </thead>
                                    <tbody>
                                        {#each activeTab.versions as ver}
                                            <tr>
                                                <td>v{ver.version}</td>
                                                <td class="mono">{ver.content_hash}</td>
                                                <td>{ver.created_at}</td>
                                            </tr>
                                        {/each}
                                    </tbody>
                                </table>
                            {:else}
                                <div class="panel-empty">Chưa có dữ liệu phiên bản cho tab hiện tại.</div>
                            {/if}
                        {:else}
                            <div class="panel-empty">
                                0 problems trong phạm vi Tuần 13. Bộ kiểm lỗi Tầng 0 &amp; AI Inference (Tầng 1/2) được ghim tại nhánh <code>feat/week2-rule-ai-pipeline</code>.
                            </div>
                        {/if}
                    </div>
                </section>
            {/if}
        </div>
    </div>

    <!-- 3. STATUS BAR -->
    <footer class="statusbar">
        <div class="status-left">
            <span>⑂ feat/c5-frontend-tests-docs</span>
            <span>Gateway: {gatewayOnline}</span>
            <span>WS: {activeWorkspace?.name ?? "none"}</span>
        </div>
        <div class="status-right">
            {#if activeTab}
                <span>Ln {cursorLine}, Col {cursorCol}</span>
            {/if}
            <span>UTF-8</span>
            <span>VN Legal Text</span>
            <span>RS256 JWKS</span>
            <button class="status-toggle" type="button" onclick={() => (panelOpen = !panelOpen)} title="Toggle Bottom Panel">
                <PanelBottom size={13} />
            </button>
        </div>
    </footer>
</div>

<style>
    .workbench {
        display: flex;
        flex-direction: column;
        width: 100vw;
        height: 100vh;
        overflow: hidden;
        background: var(--bg-chrome);
    }

    /* Titlebar */
    .titlebar {
        height: 36px;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0 12px;
        background: var(--bg-chrome);
        border-bottom: 1px solid var(--border);
        gap: 12px;
    }

    .titlebar-left,
    .titlebar-center,
    .titlebar-right {
        display: flex;
        align-items: center;
        gap: 8px;
    }

    .traffic-dots {
        display: inline-flex;
        gap: 6px;
        margin-right: 4px;
    }

    .dot {
        width: 11px;
        height: 11px;
        border-radius: 50%;
        display: inline-block;
    }
    .dot.red { background: #ff5f56; }
    .dot.yellow { background: #ffbd2e; }
    .dot.green { background: #27c93f; }

    .brand {
        font-weight: 600;
        color: var(--text-bright);
    }

    .tag-week {
        font-size: 11px;
        padding: 1px 6px;
        border-radius: 3px;
        background: var(--bg-active);
        color: var(--text-muted);
    }

    .gateway-input {
        width: 240px;
        height: 24px;
        padding: 0 8px;
        font-size: 12px;
        background: var(--bg-input);
        border: 1px solid var(--border-strong);
        border-radius: 4px;
    }

    .ws-select {
        height: 24px;
        padding: 0 6px;
        font-size: 12px;
        background: var(--bg-input);
        border: 1px solid var(--border-strong);
        border-radius: 4px;
    }

    .pill,
    .account-pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 24px;
        padding: 0 8px;
        border-radius: 4px;
        font-size: 11px;
        background: var(--bg-input);
        border: 1px solid var(--border-strong);
    }

    .pill-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: var(--text-muted);
    }
    .pill.online .pill-dot { background: var(--ok); }
    .pill.offline .pill-dot { background: var(--err); }

    /* Workspace Row */
    .workspace-row {
        flex: 1;
        display: flex;
        min-height: 0;
    }

    /* Activity Bar */
    .activity-bar {
        width: 48px;
        flex-shrink: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        padding: 6px 0;
        background: var(--bg-chrome);
        border-right: 1px solid var(--border);
    }

    .act-btn {
        width: 48px;
        height: 44px;
        display: flex;
        align-items: center;
        justify-content: center;
        color: var(--text-muted);
        border-left: 2px solid transparent;
    }

    .act-btn:hover { color: var(--text-bright); }
    .act-btn.active {
        color: var(--text-bright);
        border-left-color: var(--accent);
    }

    .act-spacer { flex: 1; }
    .act-pinned {
        width: 36px;
        height: 36px;
        display: flex;
        align-items: center;
        justify-content: center;
        color: var(--warn);
    }

    /* Sidebar */
    .sidebar {
        width: 270px;
        flex-shrink: 0;
        display: flex;
        flex-direction: column;
        background: var(--bg-chrome);
        border-right: 1px solid var(--border);
        min-height: 0;
    }

    .sidebar-header {
        height: 35px;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0 12px;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.04em;
        color: var(--text-muted);
        border-bottom: 1px solid var(--border);
    }

    .sidebar-actions {
        display: flex;
        gap: 6px;
    }
    .sidebar-actions button {
        width: 22px;
        height: 22px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 3px;
        color: var(--text);
    }
    .sidebar-actions button:hover:not(:disabled) { background: var(--bg-hover); }
    .sidebar-actions button:disabled { opacity: 0.35; cursor: not-allowed; }

    .explorer-split {
        flex: 1;
        display: flex;
        flex-direction: column;
        min-height: 0;
    }

    .explorer-files {
        flex: 1.2;
        overflow-y: auto;
        min-height: 0;
    }

    .explorer-outline {
        flex: 1;
        display: flex;
        flex-direction: column;
        border-top: 1px solid var(--border);
        min-height: 0;
    }

    .outline-scroll {
        flex: 1;
        overflow-y: auto;
        padding: 4px 0;
    }

    .outline-empty,
    .sidebar-empty,
    .muted-note {
        padding: 12px;
        font-size: 12px;
        color: var(--text-muted);
    }

    .section-hdr {
        width: 100%;
        height: 24px;
        display: flex;
        align-items: center;
        gap: 4px;
        padding: 0 8px;
        font-size: 11px;
        font-weight: 700;
        color: var(--text);
        background: #202020;
    }
    .section-hdr .count {
        margin-left: auto;
        font-size: 10px;
        color: var(--text-muted);
    }

    .file-row {
        display: flex;
        align-items: center;
        height: 24px;
        padding-right: 6px;
    }
    .file-row:hover { background: var(--bg-hover); }
    .file-row.active { background: var(--bg-active); }

    .file-btn {
        flex: 1;
        display: flex;
        align-items: center;
        gap: 6px;
        height: 24px;
        padding: 0 8px 0 18px;
        min-width: 0;
        text-align: left;
    }
    .file-name {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 12px;
    }
    .file-ver {
        font-family: var(--font-mono);
        font-size: 10px;
        color: var(--text-muted);
    }
    .file-del {
        opacity: 0;
        color: var(--text-muted);
        padding: 2px;
    }
    .file-row:hover .file-del { opacity: 1; }
    .file-del:hover { color: var(--err); }

    :global(.icon-draft) { color: var(--draft); flex-shrink: 0; }
    :global(.icon-corpus) { color: var(--corpus); flex-shrink: 0; }

    .sidebar-pad {
        padding: 12px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 10px;
    }

    .account-form label {
        display: flex;
        flex-direction: column;
        gap: 4px;
        font-size: 11px;
        color: var(--text-muted);
    }
    .account-form input,
    .search-box input,
    .ws-create input {
        height: 28px;
        padding: 0 8px;
        background: var(--bg-input);
        border: 1px solid var(--border-strong);
        border-radius: 4px;
        font-size: 12px;
    }

    .search-box,
    .ws-create,
    .btn-row {
        display: flex;
        gap: 6px;
    }
    .search-box input,
    .ws-create input { flex: 1; min-width: 0; }

    .ver-card {
        padding: 8px;
        background: var(--bg-editor);
        border: 1px solid var(--border);
        border-radius: 4px;
    }
    .ver-top {
        display: flex;
        justify-content: space-between;
        font-size: 12px;
    }
    .ver-hash {
        font-family: var(--font-mono);
        font-size: 11px;
        color: var(--text-muted);
        margin-top: 2px;
    }
    .jwks-box {
        margin: 0;
        padding: 8px;
        background: var(--bg-editor);
        border: 1px solid var(--border);
        border-radius: 4px;
        font-family: var(--font-mono);
        font-size: 10px;
        max-height: 160px;
        overflow: auto;
    }

    /* Center Column */
    .center-col {
        flex: 1;
        display: flex;
        flex-direction: column;
        min-width: 0;
        min-height: 0;
        background: var(--bg-editor);
    }

    .editor-area {
        flex: 1;
        display: flex;
        flex-direction: column;
        min-height: 0;
    }

    .tabbar {
        height: 35px;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: space-between;
        background: var(--bg-chrome);
        border-bottom: 1px solid var(--border);
    }

    .tabs-list {
        display: flex;
        overflow-x: auto;
        height: 100%;
    }

    .tab {
        display: flex;
        align-items: center;
        height: 100%;
        border-right: 1px solid var(--border);
        background: #1a1a1a;
        border-top: 1px solid transparent;
    }
    .tab.active {
        background: var(--bg-editor);
        border-top-color: var(--accent);
        color: var(--text-bright);
    }

    .tab-main {
        display: flex;
        align-items: center;
        gap: 6px;
        height: 100%;
        padding: 0 8px 0 12px;
        font-size: 12px;
    }
    .tab-title {
        max-width: 180px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .dirty-dot { color: var(--warn); font-size: 10px; }
    .tab-close {
        padding: 4px 8px 4px 2px;
        color: var(--text-muted);
    }
    .tab-close:hover { color: var(--text-bright); }

    .tab-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 0 10px;
    }
    .kind-select {
        height: 24px;
        padding: 0 6px;
        font-size: 11px;
        background: var(--bg-input);
        border: 1px solid var(--border-strong);
        border-radius: 3px;
    }

    .breadcrumb {
        height: 26px;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 0 12px;
        font-size: 12px;
        color: var(--text-muted);
        border-bottom: 1px solid var(--border);
    }
    .crumb-kind { color: var(--draft); font-weight: 600; }
    .crumb-title-input {
        flex: 1;
        min-width: 140px;
        max-width: 420px;
        height: 20px;
        padding: 0 6px;
        background: transparent;
        border: 1px solid transparent;
        border-radius: 3px;
        color: var(--text-bright);
        font-size: 12px;
    }
    .crumb-title-input:hover,
    .crumb-title-input:focus {
        background: var(--bg-input);
        border-color: var(--border-strong);
    }
    .crumb-ver {
        margin-left: auto;
        font-family: var(--font-mono);
        font-size: 11px;
    }

    .editor-canvas {
        flex: 1;
        display: flex;
        min-height: 0;
        overflow: hidden;
    }

    .gutter {
        width: 48px;
        flex-shrink: 0;
        padding: 10px 8px 10px 0;
        text-align: right;
        font-family: var(--font-mono);
        font-size: 13px;
        line-height: 20px;
        color: #6e7681;
        background: var(--bg-editor);
        overflow: hidden;
        user-select: none;
    }
    .gutter-ln.active { color: var(--text-bright); }

    .code-input {
        flex: 1;
        padding: 10px 14px;
        border: none;
        resize: none;
        background: var(--bg-editor);
        color: var(--text);
        font-family: var(--font-mono);
        font-size: 13px;
        line-height: 20px;
        overflow: auto;
    }
    .code-input:focus { outline: none; }

    /* Welcome */
    .welcome {
        flex: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
    }
    .welcome-inner { max-width: 520px; }
    .welcome-inner h1 {
        margin: 0 0 6px;
        font-size: 26px;
        font-weight: 600;
        color: var(--text-bright);
    }
    .welcome-sub {
        margin: 0 0 18px;
        color: var(--text-muted);
    }
    .welcome-actions {
        display: flex;
        gap: 10px;
        flex-wrap: wrap;
        margin-bottom: 20px;
    }
    .welcome-notes {
        display: flex;
        flex-direction: column;
        gap: 8px;
        font-size: 12px;
        color: var(--text-muted);
    }
    .welcome-notes div {
        display: flex;
        align-items: center;
        gap: 8px;
    }

    /* Bottom Panel */
    .bottom-panel {
        height: 195px;
        flex-shrink: 0;
        display: flex;
        flex-direction: column;
        background: var(--bg-chrome);
        border-top: 1px solid var(--border);
    }

    .panel-tabs {
        height: 30px;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0 10px;
        border-bottom: 1px solid var(--border);
    }
    .panel-tab-btns,
    .panel-actions {
        display: flex;
        align-items: center;
        gap: 8px;
    }
    .panel-tab {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 30px;
        padding: 0 6px;
        font-size: 11px;
        font-weight: 600;
        color: var(--text-muted);
        border-bottom: 1px solid transparent;
    }
    .panel-tab.active {
        color: var(--text-bright);
        border-bottom-color: var(--accent);
    }

    .mini-btn {
        height: 20px;
        padding: 0 8px;
        font-size: 11px;
        background: var(--bg-input);
        border: 1px solid var(--border-strong);
        border-radius: 3px;
    }
    .mini-btn:hover { background: var(--bg-hover); }

    .panel-body {
        flex: 1;
        overflow: auto;
        padding: 6px 10px;
    }
    .panel-empty {
        padding: 12px 4px;
        font-size: 12px;
        color: var(--text-muted);
    }
    .output-split {
        display: flex;
        gap: 12px;
        height: 100%;
    }
    .log-table-wrap {
        flex: 1;
        overflow: auto;
    }
    .log-table {
        width: 100%;
        border-collapse: collapse;
        font-size: 11px;
    }
    .log-table th {
        text-align: left;
        color: var(--text-muted);
        font-weight: 600;
        padding: 3px 6px;
        border-bottom: 1px solid var(--border);
    }
    .log-table td {
        padding: 3px 6px;
        border-bottom: 1px solid #222;
    }
    .row-clickable { cursor: pointer; }
    .row-clickable:hover { background: var(--bg-hover); }
    .mono { font-family: var(--font-mono); }
    .status-ok { color: var(--ok); font-weight: 600; }
    .status-err { color: var(--err); font-weight: 600; }

    .problem-box {
        width: 340px;
        margin: 0;
        padding: 8px;
        background: var(--bg-editor);
        border: 1px solid var(--border-strong);
        border-radius: 4px;
        font-family: var(--font-mono);
        font-size: 11px;
        overflow: auto;
    }

    /* Statusbar */
    .statusbar {
        height: 24px;
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0 10px;
        background: var(--accent);
        color: #ffffff;
        font-size: 11px;
    }
    .status-left,
    .status-right {
        display: flex;
        align-items: center;
        gap: 14px;
    }
    .status-toggle {
        display: inline-flex;
        align-items: center;
        color: #ffffff;
    }

    /* Buttons */
    .primary-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        height: 28px;
        padding: 0 12px;
        background: var(--accent);
        color: #ffffff;
        border-radius: 4px;
        font-size: 12px;
        font-weight: 600;
    }
    .primary-btn:hover:not(:disabled) { background: var(--accent-hover); }
    .primary-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .primary-btn.sm { height: 24px; padding: 0 10px; font-size: 11px; }
    .primary-btn.lg,
    .secondary-btn.lg { height: 34px; padding: 0 16px; font-size: 13px; }

    .secondary-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        height: 28px;
        padding: 0 10px;
        background: var(--bg-input);
        border: 1px solid var(--border-strong);
        border-radius: 4px;
        font-size: 12px;
    }
    .secondary-btn:hover { background: var(--bg-hover); }
</style>
