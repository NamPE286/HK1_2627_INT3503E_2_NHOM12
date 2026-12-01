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
                    class="close-btn"
                    onclick={() => ide.closeTab(tab.id)}
                    aria-label={`Close ${tab.title}`}
                >
                    <X size={12} />
                </button>
            </div>
        {/each}
    </div>
    {#if ide.activeTab?.dirty}
        <button class="save-btn" onclick={() => ide.saveActiveTab()} title="Save (Ctrl/Cmd+S)">
            <Save size={13} />
            <span>Save</span>
        </button>
    {/if}
</div>

<style>
    .tabbar {
        height: 34px;
        background: #252526;
        border-bottom: 1px solid #1e1e1e;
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
        background: #2d2d2d;
        border-right: 1px solid #252526;
        border-top: 1px solid transparent;
        padding-right: 4px;
    }
    .tab.active {
        background: #1e1e1e;
        border-top-color: #007acc;
    }
    .tab-btn {
        background: transparent;
        border: none;
        color: #969696;
        padding: 0 8px 0 10px;
        height: 100%;
        display: flex;
        align-items: center;
        gap: 6px;
        cursor: pointer;
        font-size: 12px;
    }
    .tab.active .tab-btn {
        color: #ffffff;
    }
    .tab-title {
        max-width: 160px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .dirty-dot {
        color: #e5c07b;
        font-weight: bold;
    }
    .close-btn {
        background: transparent;
        border: none;
        color: #858585;
        padding: 2px;
        border-radius: 3px;
        cursor: pointer;
        display: flex;
        align-items: center;
    }
    .close-btn:hover {
        color: #ffffff;
        background: #3e3e42;
    }
    .save-btn {
        margin-right: 8px;
        background: #0e639c;
        color: #ffffff;
        border: none;
        padding: 4px 10px;
        font-size: 11px;
        border-radius: 2px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
    }
</style>
