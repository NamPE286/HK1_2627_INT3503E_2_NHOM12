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
            class="ide-input"
            bind:value={query}
            placeholder="Search corpus & drafts…"
            disabled={!ide.activeWorkspaceId}
        />
        <button class="ide-btn" type="submit" disabled={!ide.activeWorkspaceId || ide.searchBusy}>
            <Search size={13} />
        </button>
    </form>

    <ul class="results">
        {#each ide.searchResults as doc (doc.id)}
            <li>
                <button class="result-btn" onclick={() => ide.openDocument(doc.id)}>
                    <FileText size={13} />
                    <span class="title">{doc.title}</span>
                    <span class="ide-badge">{doc.kind}</span>
                </button>
            </li>
        {/each}
        {#if ide.searchQuery && !ide.searchBusy && ide.searchResults.length === 0}
            <li class="ide-muted empty">No matching documents.</li>
        {/if}
    </ul>
</div>

<style>
    .search-form {
        display: flex;
        gap: 4px;
        padding: 0 12px 8px;
    }
    .results {
        list-style: none;
        margin: 0;
        padding: 0 8px;
        overflow-y: auto;
    }
    .result-btn {
        width: 100%;
        padding: 5px 6px;
        display: flex;
        align-items: center;
        gap: 6px;
        border-radius: 3px;
        text-align: left;
    }
    .result-btn:hover {
        background: var(--bg-hover);
    }
    .title {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .empty {
        padding: 8px 6px;
    }
</style>
