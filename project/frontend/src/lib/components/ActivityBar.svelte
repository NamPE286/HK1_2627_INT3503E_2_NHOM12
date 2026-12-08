<script lang="ts">
    import { Files, Search, UserCheck } from "lucide-svelte";
    import { ide, type SidebarTab } from "$lib/stores/ide.svelte";

    const items: Array<{ tab: SidebarTab; title: string; Icon: typeof Files }> = [
        { tab: "EXPLORER", title: "Explorer", Icon: Files },
        { tab: "SEARCH", title: "Search", Icon: Search },
        { tab: "ACCOUNT", title: "Account & Backend", Icon: UserCheck },
    ];

    function selectTab(tab: SidebarTab) {
        if (ide.sidebarTab === tab && ide.sidebarOpen) {
            ide.sidebarOpen = false;
        } else {
            ide.sidebarTab = tab;
            ide.sidebarOpen = true;
        }
    }
</script>

<nav class="activity-bar" aria-label="Activity Bar">
    {#each items as { tab, title, Icon } (tab)}
        <button
            class="activity-btn"
            class:active={ide.sidebarOpen && ide.sidebarTab === tab}
            onclick={() => selectTab(tab)}
            {title}
            aria-label={title}
        >
            <Icon size={20} aria-hidden="true" />
        </button>
    {/each}
</nav>

<style>
    .activity-bar {
        width: 48px;
        background: #333333;
        border-right: 1px solid var(--bg-panel);
        display: flex;
        flex-direction: column;
        align-items: center;
        padding-top: 6px;
        gap: 4px;
        flex-shrink: 0;
    }
    .activity-btn {
        width: 48px;
        height: 44px;
        border-left: 2px solid transparent;
        color: var(--text-muted);
        display: flex;
        align-items: center;
        justify-content: center;
    }
    .activity-btn:hover,
    .activity-btn.active {
        color: var(--text-bright);
    }
    .activity-btn.active {
        border-left-color: var(--accent);
    }
</style>
