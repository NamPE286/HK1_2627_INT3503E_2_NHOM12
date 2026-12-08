<script lang="ts">
    import { FileText, Save, X } from "lucide-svelte";
    import { ide } from "$lib/stores/ide.svelte";
</script>

<div class="tabbar">
    <div class="tabs" role="tablist">
        {#each ide.tabs as tab (tab.id)}
            <div
                class="tab"
                class:active={ide.activeTabId === tab.id}
                role="tab"
                aria-selected={ide.activeTabId === tab.id}
            >
                <button class="tab-btn" onclick={() => ide.openDocument(tab.id)}>
                    <FileText size={13} />
                    <span class="tab-title">{tab.title}</span>
                    {#if tab.dirty}
                        <span class="dirty-dot" title="Unsaved changes">•</span>
                    {/if}
                </button>
                <button
                    class="ide-icon-btn close-tab"
                    onclick={() => ide.closeTab(tab.id)}
                    aria-label={`Close ${tab.title}`}
                >
                    <X size={12} />
                </button>
            </div>
        {/each}
    </div>
    {#if ide.activeTab?.dirty}
        <button class="ide-btn save-btn" onclick={() => ide.saveActiveTab()} title="Save (Ctrl/Cmd+S)">
            <Save size={13} />
            <span>Save</span>
        </button>
    {/if}
</div>

<style>
    .tabbar {
        height: 34px;
        background: var(--bg-panel);
        border-bottom: 1px solid var(--bg-editor);
        display: flex;
        align-items: center;
        justify-content: space-between;
        overflow-x: auto;
        flex-shrink: 0;
    }
    .tabs {
        display: flex;
        align-items: stretch;
        height: 100%;
    }
    .tab {
        display: flex;
        align-items: center;
        background: var(--bg-surface);
        border-right: 1px solid var(--bg-panel);
        border-top: 1px solid transparent;
        padding-right: 4px;
    }
    .tab.active {
        background: var(--bg-editor);
        border-top-color: var(--accent);
    }
    .tab-btn {
        color: #969696;
        padding: 0 8px 0 10px;
        height: 100%;
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 12px;
    }
    .tab.active .tab-btn {
        color: var(--text-bright);
    }
    .tab-title {
        max-width: 160px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .dirty-dot {
        color: var(--warn);
        font-weight: bold;
    }
    .close-tab {
        padding: 2px;
    }
    .save-btn {
        margin-right: 8px;
    }
</style>
