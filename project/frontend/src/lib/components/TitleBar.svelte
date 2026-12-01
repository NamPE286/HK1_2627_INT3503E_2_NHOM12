<script lang="ts">
    import { PanelBottom, PanelLeft, Scale } from "lucide-svelte";
    import { ide } from "$lib/stores/ide.svelte";
</script>

<header class="titlebar">
    <div class="titlebar-left">
        <Scale size={14} class="brand-icon" />
        <span class="brand-name">LexIDE</span>
        {#if ide.activeWorkspace}
            <span class="sep">—</span>
            <span class="ws-name">{ide.activeWorkspace.name}</span>
        {/if}
        {#if ide.activeTab}
            <span class="sep">—</span>
            <span class="doc-name">{ide.activeTab.title}{ide.activeTab.dirty ? " •" : ""}</span>
        {/if}
    </div>
    <div class="titlebar-right">
        <button
            class="icon-btn"
            class:active={ide.sidebarOpen}
            onclick={() => (ide.sidebarOpen = !ide.sidebarOpen)}
            title="Toggle Sidebar"
        >
            <PanelLeft size={14} />
        </button>
        <button
            class="icon-btn"
            class:active={ide.bottomPanelOpen}
            onclick={() => (ide.bottomPanelOpen = !ide.bottomPanelOpen)}
            title="Toggle Bottom Panel"
        >
            <PanelBottom size={14} />
        </button>
    </div>
</header>

<style>
    .titlebar {
        height: 32px;
        background: #323233;
        border-bottom: 1px solid #252526;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0 10px;
        font-size: 12px;
        color: #cccccc;
        user-select: none;
    }
    .titlebar-left {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        overflow: hidden;
    }
    .brand-name {
        font-weight: 600;
        color: #ffffff;
    }
    .sep {
        color: #6b7280;
    }
    .ws-name,
    .doc-name {
        color: #9cdcfe;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .titlebar-right {
        display: flex;
        align-items: center;
        gap: 4px;
    }
    .icon-btn {
        background: transparent;
        border: none;
        color: #858585;
        padding: 4px;
        border-radius: 3px;
        cursor: pointer;
        display: flex;
        align-items: center;
    }
    .icon-btn:hover,
    .icon-btn.active {
        color: #ffffff;
        background: #3e3e42;
    }
</style>
