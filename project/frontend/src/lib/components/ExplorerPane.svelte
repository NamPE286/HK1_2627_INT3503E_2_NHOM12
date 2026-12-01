<script lang="ts">
    import { FilePlus2, FileText, FolderPlus, RefreshCw, Trash2, Upload } from "lucide-svelte";
    import { ide } from "$lib/stores/ide.svelte";
    import type { DocumentKind } from "$lib/types";
    import OutlineTree from "./OutlineTree.svelte";

    let newWsName = $state("");
    let importKind = $state<DocumentKind>("CORPUS");
    let fileInput: HTMLInputElement | undefined = $state();

    async function handleCreateWs(e: Event) {
        e.preventDefault();
        if (!newWsName.trim()) return;
        await ide.createWorkspace(newWsName);
        newWsName = "";
    }

    async function handleFileChange(e: Event) {
        const input = e.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        if (!file) return;
        await ide.importFile(file, importKind);
        input.value = "";
    }
</script>

<div class="pane">
    <div class="pane-header">EXPLORER</div>

    <div class="section">
        <div class="section-title">WORKSPACE</div>
        {#if !ide.isAuthenticated}
            <p class="muted">Sign in via Account tab to load workspaces.</p>
        {:else}
            <select
                class="input"
                value={ide.activeWorkspaceId}
                onchange={(e) => ide.selectWorkspace((e.currentTarget as HTMLSelectElement).value)}
            >
                {#each ide.workspaces as ws (ws.id)}
                    <option value={ws.id}>{ws.name}</option>
                {/each}
            </select>
            <form class="row-form" onsubmit={handleCreateWs}>
                <input
                    class="input"
                    bind:value={newWsName}
                    placeholder="New workspace…"
                />
                <button class="icon-btn" type="submit" title="Create Workspace">
                    <FolderPlus size={14} />
                </button>
            </form>
        {/if}
    </div>

    <div class="section">
        <div class="section-header">
            <span class="section-title">DOCUMENTS</span>
            <div class="actions">
                <button
                    class="icon-btn"
                    onclick={() => ide.createSampleDraft()}
                    disabled={!ide.activeWorkspaceId}
                    title="New Sample Draft"
                >
                    <FilePlus2 size={14} />
                </button>
                <button
                    class="icon-btn"
                    onclick={() => ide.loadDocuments()}
                    disabled={!ide.activeWorkspaceId}
                    title="Refresh"
                >
                    <RefreshCw size={14} />
                </button>
            </div>
        </div>

        <div class="import-row">
            <select class="input kind-select" bind:value={importKind} aria-label="Import kind">
                <option value="CORPUS">CORPUS</option>
                <option value="DRAFT">DRAFT</option>
            </select>
            <button
                class="btn-sm"
                onclick={() => fileInput?.click()}
                disabled={!ide.activeWorkspaceId}
            >
                <Upload size={12} />
                <span>Import .txt/.docx</span>
            </button>
            <input
                bind:this={fileInput}
                type="file"
                accept=".txt,.docx"
                class="hidden"
                onchange={handleFileChange}
            />
        </div>

        <ul class="doc-list">
            {#each ide.documents as doc (doc.id)}
                <li class="doc-item" class:active={ide.activeTabId === doc.id}>
                    <button class="doc-btn" onclick={() => ide.openDocument(doc.id)}>
                        <FileText size={13} class="shrink-0" />
                        <span class="doc-title">{doc.title}</span>
                        <span class="badge">{doc.kind}</span>
                    </button>
                    <button
                        class="del-btn"
                        onclick={() => ide.deleteDocument(doc.id)}
                        title="Delete document"
                    >
                        <Trash2 size={12} />
                    </button>
                </li>
            {/each}
            {#if ide.activeWorkspaceId && ide.documents.length === 0}
                <li class="muted">No documents yet.</li>
            {/if}
        </ul>
    </div>

    <div class="section outline-section">
        <div class="section-title">OUTLINE</div>
        {#if ide.outline.length > 0}
            <OutlineTree nodes={ide.outline} />
        {:else}
            <p class="muted">Open a document to view outline.</p>
        {/if}
    </div>
</div>

<style>
    .pane {
        display: flex;
        flex-direction: column;
        height: 100%;
        overflow-y: auto;
        font-size: 12px;
        color: #cccccc;
    }
    .pane-header {
        padding: 8px 12px;
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.05em;
        color: #bbbbbb;
    }
    .section {
        padding: 8px 12px;
        border-top: 1px solid #2b2b2b;
        display: flex;
        flex-direction: column;
        gap: 6px;
    }
    .section-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
    }
    .section-title {
        font-size: 10px;
        font-weight: 700;
        color: #858585;
        letter-spacing: 0.06em;
    }
    .actions,
    .row-form,
    .import-row {
        display: flex;
        align-items: center;
        gap: 4px;
    }
    .input {
        width: 100%;
        background: #3c3c3c;
        border: 1px solid #3c3c3c;
        color: #cccccc;
        padding: 4px 6px;
        font-size: 12px;
        border-radius: 2px;
    }
    .kind-select {
        width: auto;
        flex-shrink: 0;
    }
    .btn-sm {
        flex: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        background: #0e639c;
        color: #ffffff;
        border: none;
        padding: 4px 8px;
        font-size: 11px;
        border-radius: 2px;
        cursor: pointer;
    }
    .btn-sm:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }
    .icon-btn {
        background: transparent;
        border: none;
        color: #cccccc;
        padding: 4px;
        cursor: pointer;
        border-radius: 3px;
        display: flex;
        align-items: center;
    }
    .icon-btn:hover:not(:disabled) {
        background: #3e3e42;
    }
    .icon-btn:disabled {
        opacity: 0.4;
        cursor: not-allowed;
    }
    .doc-list {
        list-style: none;
        margin: 0;
        padding: 0;
    }
    .doc-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        border-radius: 3px;
    }
    .doc-item:hover,
    .doc-item.active {
        background: #2a2d2e;
    }
    .doc-btn {
        flex: 1;
        min-width: 0;
        background: transparent;
        border: none;
        color: #cccccc;
        padding: 4px 6px;
        display: flex;
        align-items: center;
        gap: 6px;
        cursor: pointer;
        text-align: left;
    }
    .doc-title {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .badge {
        font-size: 9px;
        padding: 1px 4px;
        border-radius: 2px;
        background: #333333;
        color: #9cdcfe;
        flex-shrink: 0;
    }
    .del-btn {
        background: transparent;
        border: none;
        color: #858585;
        padding: 4px;
        cursor: pointer;
        display: flex;
        align-items: center;
    }
    .del-btn:hover {
        color: #f48771;
    }
    .muted {
        color: #858585;
        margin: 0;
        font-size: 11px;
    }
    .hidden {
        display: none;
    }
</style>
