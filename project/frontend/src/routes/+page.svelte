<script lang="ts">
    import { onMount } from "svelte";
    import AccountPane from "$lib/components/AccountPane.svelte";
    import ActivityBar from "$lib/components/ActivityBar.svelte";
    import AiReviewBar from "$lib/components/AiReviewBar.svelte";
    import BottomPanel from "$lib/components/BottomPanel.svelte";
    import ExplorerPane from "$lib/components/ExplorerPane.svelte";
    import LegalEditor from "$lib/components/LegalEditor.svelte";
    import SearchPane from "$lib/components/SearchPane.svelte";
    import StatusBar from "$lib/components/StatusBar.svelte";
    import TabBar from "$lib/components/TabBar.svelte";
    import TitleBar from "$lib/components/TitleBar.svelte";
    import WelcomeScreen from "$lib/components/WelcomeScreen.svelte";
    import { ide } from "$lib/stores/ide.svelte";

    onMount(() => {
        ide.init();
    });

    function handleKeydown(e: KeyboardEvent) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
            e.preventDefault();
            ide.saveActiveTab();
        }
    }
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="workbench">
    <TitleBar />
    <div class="workspace-body">
        <ActivityBar />
        {#if ide.sidebarOpen}
            <aside class="sidebar">
                {#if ide.sidebarTab === "EXPLORER"}
                    <ExplorerPane />
                {:else if ide.sidebarTab === "SEARCH"}
                    <SearchPane />
                {:else}
                    <AccountPane />
                {/if}
            </aside>
        {/if}

        <main class="main-column">
            {#if ide.tabs.length > 0}
                <TabBar />
                <AiReviewBar />
                <LegalEditor />
            {:else}
                <WelcomeScreen />
            {/if}

            {#if ide.bottomPanelOpen}
                <BottomPanel />
            {/if}
        </main>
    </div>
    <StatusBar />
</div>

<style>
    :global(body) {
        margin: 0;
        padding: 0;
        background: #1e1e1e;
        color: #cccccc;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        overflow: hidden;
    }
    .workbench {
        display: flex;
        flex-direction: column;
        height: 100vh;
        width: 100vw;
        overflow: hidden;
    }
    .workspace-body {
        flex: 1;
        min-height: 0;
        display: flex;
        overflow: hidden;
    }
    .sidebar {
        width: 270px;
        background: #252526;
        border-right: 1px solid #1e1e1e;
        flex-shrink: 0;
        overflow: hidden;
    }
    .main-column {
        flex: 1;
        min-width: 0;
        min-height: 0;
        display: flex;
        flex-direction: column;
        overflow: hidden;
    }
</style>
