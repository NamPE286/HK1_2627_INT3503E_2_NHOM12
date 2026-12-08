<script lang="ts">
    import { AlertCircle, X } from "lucide-svelte";
    import { formatReviewedAt } from "$lib/ai-review";
    import { ide, type BottomTab, type IdeStore } from "$lib/stores/ide.svelte";
    import type { AiReviewIssue } from "$lib/types";

    let { store = ide }: { store?: IdeStore } = $props();

    const tabs: BottomTab[] = ["OUTPUT", "PROBLEMS", "VERSIONS"];
    let problemLogs = $derived(store.logs.filter((l) => l.problem));
    let aiIssues = $derived(store.activeAiReview?.issues ?? []);
    let problemsCount = $derived(aiIssues.length + problemLogs.length);
</script>

{#snippet issueBody(issue: AiReviewIssue)}
    <div class="issue-head">
        <span class={`sev-badge sev-${issue.severity.toLowerCase()}`}>{issue.severity}</span>
        <span class="cat-badge">{issue.category}</span>
        {#if issue.location}
            <span class="issue-loc">{issue.location}</span>
        {/if}
        <span class="issue-line" class:muted-line={issue.line === null}>
            {issue.line !== null ? `Dòng ${issue.line}` : "Toàn văn"}
        </span>
    </div>
    <p class="issue-msg">{issue.message}</p>
    <p class="issue-sug">Gợi ý: {issue.suggestion}</p>
{/snippet}

<section class="bottom-panel" aria-label="Bottom Panel">
    <div class="panel-header">
        <div class="panel-tabs">
            {#each tabs as tab}
                <button
                    type="button"
                    class="panel-tab"
                    class:active={store.bottomTab === tab}
                    onclick={() => (store.bottomTab = tab)}
                >
                    {tab}
                    {#if tab === "PROBLEMS" && problemsCount > 0}
                        <span class="count">{problemsCount}</span>
                    {/if}
                </button>
            {/each}
        </div>
        <button
            type="button"
            class="close-btn"
            onclick={() => (store.bottomPanelOpen = false)}
            aria-label="Close Panel"
        >
            <X size={14} />
        </button>
    </div>

    <div class="panel-body">
        {#if store.bottomTab === "OUTPUT"}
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
                        {#each store.logs as entry (entry.id)}
                            <tr
                                class:error={entry.status >= 400 || entry.status === 0}
                                onclick={() => {
                                    if (entry.problem) store.selectedProblem = entry.problem;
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
        {:else if store.bottomTab === "PROBLEMS"}
            <div class="table-wrap problems-wrap">
                {#if store.aiReviewBusy}
                    <div class="review-loading">
                        <span>Đang rà soát…</span>
                        <progress aria-label="Đang rà soát AI"></progress>
                    </div>
                {/if}

                {#if store.aiReviewError}
                    <div class="review-error" role="alert">
                        <AlertCircle size={13} aria-hidden="true" />
                        <span>{store.aiReviewError}</span>
                    </div>
                {/if}

                {#if store.activeAiReview}
                    {@const review = store.activeAiReview}
                    {@const refDoc = review.reference_document_id
                        ? store.documents.find((d) => d.id === review.reference_document_id)
                        : null}
                    <div class="review-summary">
                        <p class="summary-text">{review.summary}</p>
                        <div class="review-meta">
                            <span class="meta-chip">Model: {review.model}</span>
                            <span class="meta-chip">v{review.version}</span>
                            {#if review.reference_document_id}
                                <span class="meta-chip">
                                    Đối chiếu: {refDoc?.title ?? review.reference_document_id}
                                </span>
                            {/if}
                            <time class="meta-chip" datetime={review.reviewed_at}>
                                {formatReviewedAt(review.reviewed_at)}
                            </time>
                        </div>
                    </div>

                    {#if review.issues.length === 0}
                        <p class="empty-msg">Không phát hiện vấn đề nào trong văn bản.</p>
                    {:else}
                        <ul class="issue-list">
                            {#each review.issues as issue, i (`${issue.severity}-${issue.category}-${issue.line ?? "doc"}-${i}`)}
                                <li class="issue-item">
                                    {#if issue.line !== null}
                                        <button
                                            type="button"
                                            class="issue-card clickable"
                                            onclick={() => store.jumpToLine(issue.line!)}
                                        >
                                            {@render issueBody(issue)}
                                        </button>
                                    {:else}
                                        <div class="issue-card">
                                            {@render issueBody(issue)}
                                        </div>
                                    {/if}
                                </li>
                            {/each}
                        </ul>
                    {/if}
                {/if}

                {#if problemLogs.length > 0}
                    {#if store.activeAiReview}
                        <div class="sub-heading">API Errors ({problemLogs.length})</div>
                    {/if}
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
                                    onclick={() => (store.selectedProblem = entry.problem ?? null)}
                                >
                                    <td>{entry.status}</td>
                                    <td>{entry.problem?.title}</td>
                                    <td>{entry.problem?.detail ?? "-"}</td>
                                    <td class="mono">{entry.path}</td>
                                </tr>
                            {/each}
                        </tbody>
                    </table>
                {:else if !store.activeAiReview && !store.aiReviewBusy && !store.aiReviewError}
                    <p class="empty-msg">
                        Chưa có vấn đề nào. Nhấn AI Review để rà soát văn bản đang mở.
                    </p>
                {/if}
            </div>
        {:else if store.bottomTab === "VERSIONS"}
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
                        {#each store.versions as ver (ver.version)}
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

        {#if store.selectedProblem}
            <aside class="problem-drawer">
                <div class="drawer-header">
                    <span>RFC 9457 ProblemDetails ({store.selectedProblem.status})</span>
                    <button
                        type="button"
                        class="close-btn"
                        onclick={() => (store.selectedProblem = null)}
                        aria-label="Close ProblemDetails"
                    >
                        <X size={13} />
                    </button>
                </div>
                <pre>{JSON.stringify(store.selectedProblem, null, 2)}</pre>
            </aside>
        {/if}
    </div>
</section>

<style>
    .bottom-panel {
        height: 240px;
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
    .problems-wrap {
        display: flex;
        flex-direction: column;
    }
    .review-loading {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 6px 10px;
        background: #252526;
        border-bottom: 1px solid #2b2b2b;
        color: #9cdcfe;
    }
    .review-loading progress {
        width: 120px;
        height: 6px;
    }
    .review-error {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 6px 10px;
        background: #3a1d1d;
        border-bottom: 1px solid #a1260d;
        color: #f48771;
    }
    .review-summary {
        padding: 8px 10px;
        background: #232325;
        border-bottom: 1px solid #2b2b2b;
        display: flex;
        flex-direction: column;
        gap: 5px;
    }
    .summary-text {
        margin: 0;
        color: #e4e4e4;
        line-height: 1.4;
    }
    .review-meta {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        font-size: 10px;
        color: #9cdcfe;
    }
    .meta-chip {
        background: #2d2d30;
        padding: 1px 6px;
        border-radius: 2px;
    }
    .issue-list {
        list-style: none;
        margin: 0;
        padding: 0;
    }
    .issue-item {
        border-bottom: 1px solid #252526;
    }
    .issue-card {
        width: 100%;
        box-sizing: border-box;
        padding: 7px 10px;
        display: flex;
        flex-direction: column;
        gap: 3px;
        background: transparent;
        border: none;
        color: inherit;
        text-align: left;
        font: inherit;
    }
    .issue-card.clickable {
        cursor: pointer;
    }
    .issue-card.clickable:hover {
        background: #2a2d2e;
    }
    .issue-card.clickable:focus-visible {
        outline: 2px solid #007acc;
        outline-offset: -2px;
    }
    .issue-head {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
    }
    .sev-badge {
        font-size: 10px;
        font-weight: 700;
        padding: 1px 5px;
        border-radius: 2px;
        letter-spacing: 0.03em;
    }
    .sev-error {
        background: #5a1d1d;
        color: #f48771;
    }
    .sev-warning {
        background: #4d3b14;
        color: #e5c07b;
    }
    .sev-info {
        background: #173a56;
        color: #75beff;
    }
    .cat-badge {
        font-size: 10px;
        padding: 1px 5px;
        border-radius: 2px;
        background: #333333;
        color: #cccccc;
    }
    .issue-loc {
        color: #9cdcfe;
        font-weight: 500;
    }
    .issue-line {
        margin-left: auto;
        font-family: monospace;
        color: #4ec9b0;
    }
    .issue-line.muted-line {
        color: #858585;
    }
    .issue-msg {
        margin: 0;
        color: #d4d4d4;
        line-height: 1.4;
    }
    .issue-sug {
        margin: 0;
        color: #9cdcfe;
        line-height: 1.35;
    }
    .sub-heading {
        padding: 5px 10px;
        font-size: 10px;
        font-weight: 700;
        color: #858585;
        background: #252526;
        border-top: 1px solid #2b2b2b;
        border-bottom: 1px solid #2b2b2b;
        text-transform: uppercase;
    }
    .empty-msg {
        margin: 0;
        padding: 10px;
        color: #858585;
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
