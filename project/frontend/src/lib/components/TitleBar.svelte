<script lang="ts">
    import { PanelBottom, PanelLeft, Scale } from "lucide-svelte";
    import { ide } from "$lib/stores/ide.svelte";
</script>

<header class="titlebar">
    <div class="titlebar-left">
        <Scale size={14} />
        <span class="brand-name">LexIDE</span>
        {#if ide.activeWorkspace}
            <span class="sep">—</span>
            <span class="crumb">{ide.activeWorkspace.name}</span>
        {/if}
        {#if ide.activeTab}
            <span class="sep">—</span>
            <span class="crumb">{ide.activeTab.title}{ide.activeTab.dirty ? " •" : ""}</span>
        {/if}
    </div>
    <div class="titlebar-right">
        <button
            class="ide-icon-btn"
            class:active={ide.sidebarOpen}
            onclick={() => (ide.sidebarOpen = !ide.sidebarOpen)}
            title="Toggle Sidebar"
        >
            <PanelLeft size={14} />
        </button>
        <button
            class="ide-icon-btn"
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
        border-bottom: 1px solid var(--bg-panel);
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0 10px;
        font-size: 12px;
        user-select: none;
    }
    .titlebar-left,
    .titlebar-right {
        display: flex;
        align-items: center;
        gap: 6px;
    }
    .titlebar-left {
        min-width: 0;
        overflow: hidden;
    }
    .brand-name {
        font-weight: 600;
        color: var(--text-bright);
    }
    .sep {
        color: #6b7280;
    }
    .crumb {
        color: var(--accent-link);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }
</style>
