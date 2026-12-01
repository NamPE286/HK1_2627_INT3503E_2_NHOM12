<script lang="ts">
    import { FilePlus2, LogIn, Scale } from "lucide-svelte";
    import { ide } from "$lib/stores/ide.svelte";
</script>

<div class="welcome">
    <div class="welcome-card">
        <div class="hero">
            <Scale size={36} class="hero-icon" />
            <div>
                <h1>LexIDE</h1>
                <p>Vietnamese Legal Drafting & Corpus Workbench</p>
            </div>
        </div>

        <div class="actions">
            {#if !ide.isAuthenticated}
                <button class="action-btn" onclick={() => { ide.sidebarTab = "ACCOUNT"; ide.sidebarOpen = true; }}>
                    <LogIn size={16} class="shrink-icon" />
                    <span>Sign in to Backend API (<code>{ide.apiBase}</code>)</span>
                </button>
            {:else}
                <button class="action-btn" onclick={() => ide.createSampleDraft()}>
                    <FilePlus2 size={16} class="shrink-icon" />
                    <span>Create Sample Draft (<code>Nghị định</code>)</span>
                </button>
            {/if}
        </div>

        <div class="shortcuts">
            <div><span>Save Active Document</span><kbd>Ctrl/Cmd + S</kbd></div>
            <div><span>Toggle Sidebar</span><kbd>Explorer / Search</kbd></div>
        </div>
    </div>
</div>

<style>
    .welcome {
        flex: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        background: #1e1e1e;
        color: #cccccc;
        padding: 24px;
    }
    .welcome-card {
        max-width: 460px;
        width: 100%;
        display: flex;
        flex-direction: column;
        gap: 20px;
    }
    .hero {
        display: flex;
        align-items: center;
        gap: 14px;
    }
    :global(.hero-icon) {
        color: #007acc;
        flex-shrink: 0;
    }
    h1 {
        margin: 0;
        font-size: 22px;
        color: #ffffff;
    }
    p {
        margin: 2px 0 0;
        font-size: 13px;
        color: #858585;
    }
    .actions {
        display: flex;
        flex-direction: column;
        gap: 8px;
    }
    .action-btn {
        display: flex;
        align-items: center;
        gap: 10px;
        background: #252526;
        border: 1px solid #333333;
        color: #cccccc;
        padding: 10px 14px;
        border-radius: 4px;
        cursor: pointer;
        font-size: 13px;
        text-align: left;
    }
    .action-btn:hover {
        background: #2a2d2e;
        border-color: #007acc;
    }
    :global(.shrink-icon) {
        flex-shrink: 0;
        color: #9cdcfe;
    }
    code {
        background: #333333;
        padding: 1px 5px;
        border-radius: 3px;
        font-size: 12px;
        color: #ce9178;
    }
    .shortcuts {
        display: flex;
        flex-direction: column;
        gap: 6px;
        font-size: 12px;
        color: #858585;
    }
    .shortcuts > div {
        display: flex;
        justify-content: space-between;
    }
    kbd {
        background: #2d2d2d;
        border: 1px solid #3c3c3c;
        padding: 1px 6px;
        border-radius: 3px;
        font-size: 11px;
        color: #cccccc;
    }
</style>
