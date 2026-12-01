<script lang="ts">
    import { X } from "lucide-svelte";
    import { ide, type BottomTab } from "$lib/stores/ide.svelte";

    const tabs: BottomTab[] = ["OUTPUT", "PROBLEMS", "VERSIONS"];
    let problemLogs = $derived(ide.logs.filter((l) => l.problem));
</script>

<section class="bottom-panel" aria-label="Bottom Panel">
    <div class="panel-header">
        <div class="panel-tabs">
            {#each tabs as tab}
                <button
                    class="panel-tab"
                    class:active={ide.bottomTab === tab}
                    onclick={() => (ide.bottomTab = tab)}
                >
                    {tab}
                    {#if tab === "PROBLEMS" && problemLogs.length > 0}
                        <span class="count">{problemLogs.length}</span>
                    {/if}
                </button>
            {/each}
        </div>
        <button
            class="close-btn"
            onclick={() => (ide.bottomPanelOpen = false)}
            aria-label="Close Panel"
        >
            <X size={14} />
        </button>
    </div>

    <div class="panel-body">
        {#if ide.bottomTab === "OUTPUT"}
            <div class="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>Time</th>
                            <th>Method</th>
                            <th>Path</th>
                            <th>Status</th>
                            <th>Duration</th>
                            <th>Summary</th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each ide.logs as entry (entry.id)}
                            <tr
                                class:error={entry.status >= 400 || entry.status === 0}
                                onclick={() => {
                                    if (entry.problem) ide.selectedProblem = entry.problem;
                                }}
                            >
                                <td>{entry.timestamp}</td>
                                <td class="mono">{entry.method}</td>
                                <td class="mono">{entry.path}</td>
                                <td>{entry.status}</td>
                                <td>{entry.durationMs}ms</td>
                                <td>{entry.summary}</td>
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>
        {:else if ide.bottomTab === "PROBLEMS"}
            <div class="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>Status</th>
                            <th>Title</th>
                            <th>Detail</th>
                            <th>Path</th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each problemLogs as entry (entry.id)}
                            <tr
                                class="error"
                                onclick={() => (ide.selectedProblem = entry.problem ?? null)}
                            >
                                <td>{entry.status}</td>
                                <td>{entry.problem?.title}</td>
                                <td>{entry.problem?.detail ?? "-"}</td>
                                <td class="mono">{entry.path}</td>
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>
        {:else if ide.bottomTab === "VERSIONS"}
            <div class="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>Version</th>
                            <th>Hash</th>
                            <th>Created At</th>
                        </tr>
                    </thead>
                    <tbody>
                        {#each ide.versions as ver (ver.version)}
                            <tr>
                                <td>v{ver.version}</td>
                                <td class="mono">{ver.content_hash}</td>
                                <td>{ver.created_at}</td>
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>
        {/if}

        {#if ide.selectedProblem}
            <aside class="problem-drawer">
                <div class="drawer-header">
                    <span>RFC 9457 ProblemDetails ({ide.selectedProblem.status})</span>
                    <button
                        class="close-btn"
                        onclick={() => (ide.selectedProblem = null)}
                        aria-label="Close ProblemDetails"
                    >
                        <X size={13} />
                    </button>
                </div>
                <pre>{JSON.stringify(ide.selectedProblem, null, 2)}</pre>
            </aside>
        {/if}
    </div>
</section>

<style>
    .bottom-panel {
        height: 200px;
        background: #1e1e1e;
        border-top: 1px solid #2b2b2b;
        display: flex;
        flex-direction: column;
        flex-shrink: 0;
    }
    .panel-header {
        height: 30px;
        padding: 0 10px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        border-bottom: 1px solid #2b2b2b;
        background: #252526;
        flex-shrink: 0;
    }
    .panel-tabs {
        display: flex;
        gap: 12px;
    }
    .panel-tab {
        background: transparent;
        border: none;
        border-bottom: 2px solid transparent;
        color: #858585;
        font-size: 11px;
        padding: 6px 2px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
    }
    .panel-tab.active {
        color: #ffffff;
        border-bottom-color: #007acc;
    }
    .count {
        background: #a1260d;
        color: #ffffff;
        border-radius: 8px;
        padding: 0 5px;
        font-size: 10px;
    }
    .close-btn {
        background: transparent;
        border: none;
        color: #858585;
        cursor: pointer;
        display: flex;
        align-items: center;
        padding: 2px;
    }
    .close-btn:hover {
        color: #ffffff;
    }
    .panel-body {
        flex: 1;
        min-height: 0;
        display: flex;
        overflow: hidden;
    }
    .table-wrap {
        flex: 1;
        overflow: auto;
        font-size: 11px;
        color: #cccccc;
    }
    table {
        width: 100%;
        border-collapse: collapse;
    }
    thead th {
        position: sticky;
        top: 0;
        background: #252526;
        text-align: left;
        padding: 4px 8px;
        color: #858585;
        font-weight: 600;
        border-bottom: 1px solid #2b2b2b;
    }
    tbody td {
        padding: 3px 8px;
        border-bottom: 1px solid #252526;
    }
    tbody tr:hover {
        background: #2a2d2e;
    }
    tbody tr.error td {
        color: #f48771;
    }
    .mono {
        font-family: monospace;
    }
    .problem-drawer {
        width: 340px;
        border-left: 1px solid #2b2b2b;
        background: #252526;
        display: flex;
        flex-direction: column;
        flex-shrink: 0;
    }
    .drawer-header {
        padding: 4px 8px;
        font-size: 11px;
        font-weight: 600;
        color: #f48771;
        display: flex;
        align-items: center;
        justify-content: space-between;
        border-bottom: 1px solid #2b2b2b;
    }
    pre {
        margin: 0;
        padding: 8px;
        font-size: 11px;
        color: #ce9178;
        overflow: auto;
        flex: 1;
    }
</style>
