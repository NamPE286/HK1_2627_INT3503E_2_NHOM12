<script lang="ts">
    import { ide, type IdeStore } from "$lib/stores/ide.svelte";
    import {
        buildDiffSources,
        computeUnifiedDiff,
        getDefaultDiffPair,
    } from "$lib/version-diff";

    let {
        store = ide,
        selectedFromId = $bindable(""),
        selectedToId = $bindable(""),
    }: {
        store?: IdeStore;
        selectedFromId?: string;
        selectedToId?: string;
    } = $props();

    let sources = $derived(
        buildDiffSources(
            store.versions,
            store.activeTab,
            store.activeTabId ? store.versionContents[store.activeTabId] : undefined,
        ),
    );
    let defaultPair = $derived(getDefaultDiffPair(sources));

    let effectiveFromId = $derived(
        selectedFromId && sources.some((s) => s.id === selectedFromId)
            ? selectedFromId
            : defaultPair.fromId,
    );
    let effectiveToId = $derived(
        selectedToId && sources.some((s) => s.id === selectedToId)
            ? selectedToId
            : defaultPair.toId,
    );

    let fromSource = $derived(sources.find((s) => s.id === effectiveFromId) ?? null);
    let toSource = $derived(sources.find((s) => s.id === effectiveToId) ?? null);

    let diff = $derived(
        fromSource?.content != null && toSource?.content != null
            ? computeUnifiedDiff(fromSource.content, toSource.content)
            : null,
    );
</script>

<div class="version-diff">
    <div class="diff-toolbar">
        <label class="diff-label" for="version-diff-from">So sánh</label>
        <select
            id="version-diff-from"
            class="ide-input diff-select"
            value={effectiveFromId}
            disabled={sources.length === 0}
            onchange={(e) => (selectedFromId = e.currentTarget.value)}
        >
            {#each sources as src (src.id)}
                <option value={src.id} disabled={src.content === null}>{src.label}</option>
            {/each}
        </select>

        <span class="diff-arrow" aria-hidden="true">→</span>

        <label class="visually-hidden" for="version-diff-to">So sánh với</label>
        <select
            id="version-diff-to"
            class="ide-input diff-select"
            value={effectiveToId}
            disabled={sources.length === 0}
            onchange={(e) => (selectedToId = e.currentTarget.value)}
        >
            {#each sources as src (src.id)}
                <option value={src.id} disabled={src.content === null}>{src.label}</option>
            {/each}
        </select>

        {#if diff}
            <span class="diff-summary" aria-label={`Thêm ${diff.addedCount} dòng, xóa ${diff.removedCount} dòng`}>
                <span class="stat-add">+{diff.addedCount}</span>
                <span>/</span>
                <span class="stat-del">-{diff.removedCount}</span>
                <span>dòng</span>
            </span>
        {/if}
    </div>

    <div class="diff-body">
        {#if sources.length === 0}
            <p class="ide-muted diff-empty">Mở một văn bản để xem so sánh phiên bản.</p>
        {:else if !diff}
            <p class="ide-muted diff-empty">
                Phiên bản đã chọn chỉ có metadata từ máy chủ. Chọn hai phiên bản có nội dung hoặc so
                sánh với bản đang soạn.
            </p>
        {:else if diff.addedCount === 0 && diff.removedCount === 0}
            <p class="ide-muted diff-empty">Không có thay đổi giữa {fromSource?.label} và {toSource?.label}.</p>
        {:else}
            <div class="diff-lines mono" role="region" aria-label="Chi tiết thay đổi theo dòng">
                {#each diff.lines as line, i (`${line.type}-${line.oldLine ?? "n"}-${line.newLine ?? "n"}-${i}`)}
                    <div class={`diff-row diff-${line.type}`}>
                        <span class="ln">{line.oldLine ?? ""}</span>
                        <span class="ln">{line.newLine ?? ""}</span>
                        <span class="sigil">
                            {line.type === "added" ? "+" : line.type === "removed" ? "-" : " "}
                        </span>
                        <span class="code">{line.text}</span>
                    </div>
                {/each}
            </div>
        {/if}
    </div>
</div>

<style>
    .version-diff {
        flex: 1;
        min-width: 0;
        min-height: 0;
        display: flex;
        flex-direction: column;
        background: var(--bg-editor);
    }
    .diff-toolbar {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
        padding: 4px 8px;
        background: var(--bg-panel);
        border-bottom: 1px solid var(--border);
        flex-shrink: 0;
    }
    .diff-label {
        font-size: 11px;
        color: var(--accent-link);
        white-space: nowrap;
    }
    .diff-select {
        width: auto;
        max-width: 190px;
        padding: 2px 6px;
        font-size: 11px;
    }
    .diff-arrow {
        color: var(--text-muted);
        font-size: 11px;
    }
    .diff-summary {
        margin-left: auto;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 11px;
        font-family: var(--font-mono);
        color: var(--text-muted);
        background: var(--bg-surface);
        padding: 1px 6px;
        border-radius: 2px;
        white-space: nowrap;
    }
    .stat-add {
        color: var(--ok);
        font-weight: 600;
    }
    .stat-del {
        color: var(--text-err);
        font-weight: 600;
    }
    .diff-body {
        flex: 1;
        min-height: 0;
        overflow: auto;
    }
    .diff-empty {
        padding: 10px;
    }
    .diff-lines {
        font-size: 11px;
        line-height: 1.5;
    }
    .diff-row {
        display: flex;
        align-items: baseline;
        padding: 0 8px;
        gap: 6px;
    }
    .diff-added {
        background: rgba(78, 201, 176, 0.14);
        color: var(--ok);
    }
    .diff-removed {
        background: rgba(241, 76, 76, 0.16);
        color: var(--text-err);
    }
    .diff-unchanged {
        color: var(--text-muted);
    }
    .ln {
        width: 26px;
        text-align: right;
        color: var(--text-muted);
        font-variant-numeric: tabular-nums;
        user-select: none;
        flex-shrink: 0;
    }
    .sigil {
        width: 10px;
        text-align: center;
        font-weight: 700;
        user-select: none;
        flex-shrink: 0;
    }
    .code {
        flex: 1;
        min-width: 0;
        white-space: pre-wrap;
        word-break: break-word;
    }
</style>
