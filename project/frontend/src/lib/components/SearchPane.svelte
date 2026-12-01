<script lang="ts">
    import { FileText, Search } from "lucide-svelte";
    import { ide } from "$lib/stores/ide.svelte";

    let query = $state(ide.searchQuery);

    async function handleSearch(e: Event) {
        e.preventDefault();
        await ide.searchDocuments(query);
    }
</script>

<div class="pane">
    <div class="pane-header">SEARCH</div>
    <form class="search-form" onsubmit={handleSearch}>
        <input
            class="input"
            bind:value={query}
            placeholder="Search corpus & drafts…"
            disabled={!ide.activeWorkspaceId}
        />
        <button class="btn" type="submit" disabled={!ide.activeWorkspaceId || ide.searchBusy}>
            <Search size={13} />
        </button>
    </form>

    <ul class="results">
        {#each ide.searchResults as doc (doc.id)}
            <li>
                <button class="result-btn" onclick={() => ide.openDocument(doc.id)}>
                    <FileText size={13} />
                    <span class="title">{doc.title}</span>
                    <span class="badge">{doc.kind}</span>
                </button>
            </li>
        {/each}
        {#if ide.searchQuery && !ide.searchBusy && ide.searchResults.length === 0}
            <li class="muted">No matching documents.</li>
        {/if}
    </ul>
</div>

<style>
    .pane {
        display: flex;
        flex-direction: column;
        height: 100%;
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
    .search-form {
        display: flex;
        gap: 4px;
        padding: 0 12px 8px;
    }
    .input {
        flex: 1;
        background: #3c3c3c;
        border: 1px solid #3c3c3c;
        color: #cccccc;
        padding: 4px 6px;
        font-size: 12px;
        border-radius: 2px;
    }
    .btn {
        background: #0e639c;
        border: none;
        color: #ffffff;
        padding: 4px 8px;
        border-radius: 2px;
        cursor: pointer;
        display: flex;
        align-items: center;
    }
    .btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }
    .results {
        list-style: none;
        margin: 0;
        padding: 0 8px;
        overflow-y: auto;
    }
    .result-btn {
        width: 100%;
        background: transparent;
        border: none;
        color: #cccccc;
        padding: 5px 6px;
        display: flex;
        align-items: center;
        gap: 6px;
        cursor: pointer;
        border-radius: 3px;
        text-align: left;
    }
    .result-btn:hover {
        background: #2a2d2e;
    }
    .title {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .badge {
        font-size: 9px;
        padding: 1px 4px;
        background: #333333;
        color: #9cdcfe;
        border-radius: 2px;
    }
    .muted {
        color: #858585;
        padding: 8px 6px;
        font-size: 11px;
    }
</style>
