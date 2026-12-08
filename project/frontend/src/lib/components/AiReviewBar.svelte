<script lang="ts">
    import { AlertCircle, LoaderCircle, Sparkles, X } from "lucide-svelte";
    import {
        AI_REVIEW_INSTRUCTION_MAX,
        AI_REVIEW_PRESETS,
        getReferenceDocuments,
        type AiReviewPreset,
    } from "$lib/ai-review";
    import { ide, type IdeStore } from "$lib/stores/ide.svelte";

    let { store = ide }: { store?: IdeStore } = $props();

    let referenceDocumentId = $state("");
    let instructionInput = $state<HTMLInputElement | null>(null);

    let referenceDocs = $derived(
        getReferenceDocuments(store.documents, store.activeTabId, store.activeWorkspaceId),
    );

    $effect(() => {
        if (referenceDocumentId && !referenceDocs.some((d) => d.id === referenceDocumentId)) {
            referenceDocumentId = "";
        }
    });

    function selectPreset(preset: AiReviewPreset) {
        store.applyAiReviewPreset(preset);
        instructionInput?.focus();
    }

    async function handleSubmit(e: SubmitEvent) {
        e.preventDefault();
        await store.runAiReview({
            instruction: store.aiReviewInstruction,
            reference_document_id: referenceDocumentId || undefined,
        });
    }
</script>

{#if store.activeTab}
    <div class="ai-review-bar">
        <form class="review-form" onsubmit={handleSubmit} aria-label="AI Review">
            <div class="field instruction-field">
                <label class="field-label" for="ai-review-instruction">Hướng dẫn</label>
                <input
                    bind:this={instructionInput}
                    id="ai-review-instruction"
                    name="instruction"
                    type="text"
                    class="ide-input compact-input"
                    maxlength={AI_REVIEW_INSTRUCTION_MAX}
                    bind:value={store.aiReviewInstruction}
                    placeholder="Tuỳ chọn (≤ 500 ký tự), VD: kiểm tra mâu thuẫn mức phạt…"
                    aria-describedby="ai-review-instruction-count"
                    oninput={() => {
                        if (store.aiReviewError) store.aiReviewError = null;
                    }}
                />
                <span id="ai-review-instruction-count" class="char-count" aria-live="off">
                    {store.aiReviewInstruction.length}/{AI_REVIEW_INSTRUCTION_MAX}
                </span>
            </div>

            <div class="field ref-field">
                <label class="field-label" for="ai-review-ref">Đối chiếu</label>
                <select
                    id="ai-review-ref"
                    name="reference_document_id"
                    class="ide-input compact-input select"
                    bind:value={referenceDocumentId}
                    onchange={() => {
                        if (store.aiReviewError) store.aiReviewError = null;
                    }}
                >
                    <option value="">Không đối chiếu</option>
                    {#each referenceDocs as doc (doc.id)}
                        <option value={doc.id}>{doc.title} ({doc.kind})</option>
                    {/each}
                </select>
            </div>

            <button
                class="ide-btn review-btn"
                type="submit"
                disabled={store.aiReviewBusy}
                aria-busy={store.aiReviewBusy}
            >
                {#if store.aiReviewBusy}
                    <LoaderCircle size={13} class="spin" aria-hidden="true" />
                    <span>Đang rà soát…</span>
                {:else}
                    <Sparkles size={13} aria-hidden="true" />
                    <span>AI Review</span>
                {/if}
            </button>

            {#if store.activeTab.dirty}
                <span class="unsaved-hint">
                    Chưa lưu (rà soát bản v{store.activeTab.version})
                </span>
            {/if}
        </form>

        <div class="preset-row" role="group" aria-label="Mẫu hướng dẫn rà soát nhanh">
            <span class="preset-label">Mẫu nhanh:</span>
            {#each AI_REVIEW_PRESETS as preset (preset.id)}
                {@const isActive = store.aiReviewInstruction.trim() === preset.instruction}
                <button
                    type="button"
                    class="preset-chip"
                    class:active={isActive}
                    aria-pressed={isActive}
                    disabled={store.aiReviewBusy}
                    onclick={() => selectPreset(preset)}
                >
                    {preset.label}
                </button>
            {/each}
        </div>

        {#if store.aiReviewError}
            <div class="error-banner" role="alert">
                <AlertCircle size={14} aria-hidden="true" />
                <span class="error-text">{store.aiReviewError}</span>
                <button
                    type="button"
                    class="link-btn"
                    onclick={() => {
                        store.bottomPanelOpen = true;
                        store.bottomTab = "OUTPUT";
                    }}
                >
                    Xem OUTPUT
                </button>
                <button
                    type="button"
                    class="ide-icon-btn dismiss-btn"
                    onclick={() => (store.aiReviewError = null)}
                    aria-label="Đóng thông báo lỗi"
                >
                    <X size={13} aria-hidden="true" />
                </button>
            </div>
        {/if}
    </div>
{/if}

<style>
    .ai-review-bar {
        background: var(--bg-panel);
        border-bottom: 1px solid var(--bg-editor);
        padding: 5px 10px;
        display: flex;
        flex-direction: column;
        gap: 6px;
        flex-shrink: 0;
    }
    .review-form {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
    }
    .field {
        display: flex;
        align-items: center;
        gap: 5px;
    }
    .instruction-field {
        flex: 1 1 240px;
        min-width: 180px;
    }
    .ref-field {
        flex: 0 1 240px;
        min-width: 160px;
    }
    .field-label {
        font-size: 11px;
        color: var(--accent-link);
        white-space: nowrap;
        flex-shrink: 0;
    }
    .compact-input {
        padding: 3px 7px;
        font-size: 11px;
    }
    .select {
        max-width: 210px;
    }
    .char-count {
        font-size: 10px;
        color: var(--text-muted);
        font-variant-numeric: tabular-nums;
        flex-shrink: 0;
    }
    .review-btn {
        padding: 4px 10px;
        font-weight: 500;
    }
    .review-btn:disabled {
        cursor: wait;
    }
    .unsaved-hint {
        font-size: 10px;
        color: var(--warn);
        white-space: nowrap;
    }
    .preset-row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 5px;
    }
    .preset-label {
        font-size: 10px;
        color: var(--text-muted);
        white-space: nowrap;
    }
    .preset-chip {
        padding: 2px 7px;
        font-size: 10px;
        line-height: 1.4;
        border-radius: 2px;
        background: var(--bg-surface);
        border: 1px solid var(--border-strong);
        color: var(--text);
        white-space: nowrap;
    }
    .preset-chip:hover:not(:disabled) {
        background: var(--bg-active);
        color: var(--text-bright);
    }
    .preset-chip.active {
        background: var(--accent-btn);
        border-color: var(--accent);
        color: var(--text-bright);
    }
    .preset-chip:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }
    .error-banner {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 5px 8px;
        background: var(--bg-error);
        border: 1px solid var(--border-error);
        border-radius: 2px;
        color: var(--text-err);
        font-size: 11px;
    }
    .error-text {
        flex: 1;
        min-width: 0;
    }
    .link-btn {
        border: 1px solid #f4877166;
        color: #ffd6cc;
        font-size: 10px;
        padding: 2px 6px;
        border-radius: 2px;
        flex-shrink: 0;
    }
    .dismiss-btn {
        color: var(--text-err);
        padding: 2px;
    }
</style>
