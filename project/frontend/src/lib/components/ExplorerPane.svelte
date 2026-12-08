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

    <div class="pane-section">
        <div class="pane-section-title">WORKSPACE</div>
        {#if !ide.isAuthenticated}
            <p class="ide-muted">Sign in via Account tab to load workspaces.</p>
        {:else}
            <select
                class="ide-input"
                value={ide.activeWorkspaceId}
                onchange={(e) => ide.selectWorkspace((e.currentTarget as HTMLSelectElement).value)}
            >
                {#each ide.workspaces as ws (ws.id)}
                    <option value={ws.id}>{ws.name}</option>
                {/each}
            </select>
            <form class="inline-row" onsubmit={handleCreateWs}>
                <input class="ide-input" bind:value={newWsName} placeholder="New workspace…" />
                <button class="ide-icon-btn" type="submit" title="Create Workspace">
                    <FolderPlus size={14} />
                </button>
            </form>
        {/if}
    </div>

    <div class="pane-section">
        <div class="section-header">
            <span class="pane-section-title">DOCUMENTS</span>
            <div class="inline-row">
                <button
                    class="ide-icon-btn"
                    onclick={() => ide.createSampleDraft()}
                    disabled={!ide.activeWorkspaceId}
                    title="New Sample Draft"
                >
                    <FilePlus2 size={14} />
                </button>
                <button
                    class="ide-icon-btn"
                    onclick={() => ide.loadDocuments()}
                    disabled={!ide.activeWorkspaceId}
                    title="Refresh"
                >
                    <RefreshCw size={14} />
                </button>
            </div>
        </div>

        <div class="inline-row">
            <select class="ide-input kind-select" bind:value={importKind} aria-label="Import kind">
                <option value="CORPUS">CORPUS</option>
                <option value="DRAFT">DRAFT</option>
            </select>
            <button
                class="ide-btn import-btn"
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
                        <span class="ide-badge">{doc.kind}</span>
                    </button>
                    <button
                        class="ide-icon-btn del-btn"
                        onclick={() => ide.deleteDocument(doc.id)}
                        title="Delete document"
                    >
                        <Trash2 size={12} />
                    </button>
                </li>
            {/each}
            {#if ide.activeWorkspaceId && ide.documents.length === 0}
                <li class="ide-muted">No documents yet.</li>
            {/if}
        </ul>
    </div>

    <div class="pane-section">
        <div class="pane-section-title">OUTLINE</div>
        {#if ide.outline.length > 0}
            <OutlineTree nodes={ide.outline} />
        {:else}
            <p class="ide-muted">Open a document to view outline.</p>
        {/if}
    </div>
</div>

<style>
    .section-header,
    .inline-row {
        display: flex;
        align-items: center;
        gap: 4px;
    }
    .section-header {
        justify-content: space-between;
    }
    .kind-select {
        width: auto;
        flex-shrink: 0;
    }
    .import-btn {
        flex: 1;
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
        background: var(--bg-hover);
    }
    .doc-btn {
        flex: 1;
        min-width: 0;
        padding: 4px 6px;
        display: flex;
        align-items: center;
        gap: 6px;
        text-align: left;
    }
    .doc-title {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .del-btn:hover {
        color: var(--text-err);
        background: transparent;
    }
    .hidden {
        display: none;
    }
</style>
