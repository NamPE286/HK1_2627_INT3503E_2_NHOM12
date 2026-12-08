<script lang="ts">
    import { Wifi, WifiOff } from "lucide-svelte";
    import { ide } from "$lib/stores/ide.svelte";
</script>

<footer class="statusbar">
    <div class="status-left">
        <span class="status-item gateway" class:online={ide.gatewayStatus === "online"}>
            {#if ide.gatewayStatus === "online"}
                <Wifi size={12} />
                <span>Backend: Online</span>
            {:else if ide.gatewayStatus === "offline"}
                <WifiOff size={12} />
                <span>Backend: Offline</span>
            {:else}
                <span>Backend: Checking…</span>
            {/if}
        </span>
        <span class="status-item">{ide.statusMessage}</span>
    </div>
    <div class="status-right">
        {#if ide.activeTab}
            <span class="status-item">Ln {ide.cursorLine}, Col {ide.cursorCol}</span>
            <span class="status-item">{ide.activeTab.kind}</span>
            <span class="status-item">v{ide.activeTab.version}</span>
        {/if}
        <span class="status-item">UTF-8</span>
    </div>
</footer>

<style>
    .statusbar {
        height: 22px;
        background: var(--accent);
        color: var(--text-bright);
        font-size: 11px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 0 10px;
        user-select: none;
        flex-shrink: 0;
    }
    .status-left,
    .status-right {
        display: flex;
        align-items: center;
        gap: 12px;
    }
    .status-item {
        display: inline-flex;
        align-items: center;
        gap: 4px;
    }
</style>
