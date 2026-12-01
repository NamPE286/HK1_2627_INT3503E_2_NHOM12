<script lang="ts">
    import { Files, Search, UserCheck } from "lucide-svelte";
    import { ide, type SidebarTab } from "$lib/stores/ide.svelte";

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
    <button
        class="activity-btn"
        class:active={ide.sidebarOpen && ide.sidebarTab === "EXPLORER"}
        onclick={() => selectTab("EXPLORER")}
        title="Explorer"
    >
        <Files size={20} />
    </button>
    <button
        class="activity-btn"
        class:active={ide.sidebarOpen && ide.sidebarTab === "SEARCH"}
        onclick={() => selectTab("SEARCH")}
        title="Search"
    >
        <Search size={20} />
    </button>
    <button
        class="activity-btn"
        class:active={ide.sidebarOpen && ide.sidebarTab === "ACCOUNT"}
        onclick={() => selectTab("ACCOUNT")}
        title="Account & Backend"
    >
        <UserCheck size={20} />
    </button>
</nav>

<style>
    .activity-bar {
        width: 48px;
        background: #333333;
        border-right: 1px solid #252526;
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
        background: transparent;
        border: none;
        border-left: 2px solid transparent;
        color: #858585;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
    }
    .activity-btn:hover {
        color: #ffffff;
    }
    .activity-btn.active {
        color: #ffffff;
        border-left-color: #007acc;
    }
</style>
