<script lang="ts">
    import { AlertCircle, LoaderCircle, Sparkles, X } from "lucide-svelte";
    import { AI_REVIEW_INSTRUCTION_MAX, getReferenceDocuments } from "$lib/ai-review";
    import { ide, type IdeStore } from "$lib/stores/ide.svelte";

    let { store = ide }: { store?: IdeStore } = $props();

    let instruction = $state("");
    let referenceDocumentId = $state("");

    let referenceDocs = $derived(
        getReferenceDocuments(store.documents, store.activeTabId, store.activeWorkspaceId),
    );

    $effect(() => {
        if (referenceDocumentId && !referenceDocs.some((d) => d.id === referenceDocumentId)) {
            referenceDocumentId = "";
        }
    });

    async function handleSubmit(e: SubmitEvent) {
        e.preventDefault();
        await store.runAiReview({
            instruction,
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
                    id="ai-review-instruction"
                    name="instruction"
                    type="text"
                    class="input"
                    maxlength={AI_REVIEW_INSTRUCTION_MAX}
                    bind:value={instruction}
                    placeholder="Tuỳ chọn (≤ 500 ký tự), VD: kiểm tra mâu thuẫn mức phạt…"
                    aria-describedby="ai-review-instruction-count"
                    oninput={() => {
                        if (store.aiReviewError) store.aiReviewError = null;
                    }}
                />
                <span id="ai-review-instruction-count" class="char-count" aria-live="off">
                    {instruction.length}/{AI_REVIEW_INSTRUCTION_MAX}
                </span>
            </div>

            <div class="field ref-field">
                <label class="field-label" for="ai-review-ref">Đối chiếu</label>
                <select
                    id="ai-review-ref"
                    name="reference_document_id"
                    class="input select"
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
                class="review-btn"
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

        {#if store.aiReviewError}
            <div class="error-banner" role="alert">
                <AlertCircle size={14} class="shrink-0" aria-hidden="true" />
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
                    class="dismiss-btn"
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
        background: #252526;
        border-bottom: 1px solid #1e1e1e;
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
        color: #9cdcfe;
        white-space: nowrap;
        flex-shrink: 0;
    }
    .input {
        flex: 1;
        min-width: 0;
        background: #3c3c3c;
        border: 1px solid #4c4c4c;
        color: #cccccc;
        padding: 3px 7px;
        font-size: 11px;
        border-radius: 2px;
    }
    .input:focus-visible,
    .review-btn:focus-visible,
    .link-btn:focus-visible,
    .dismiss-btn:focus-visible {
        outline: 2px solid #007acc;
        outline-offset: 1px;
    }
    .select {
        max-width: 210px;
    }
    .char-count {
        font-size: 10px;
        color: #858585;
        font-variant-numeric: tabular-nums;
        flex-shrink: 0;
    }
    .review-btn {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        background: #0e639c;
        color: #ffffff;
        border: none;
        padding: 4px 10px;
        font-size: 11px;
        font-weight: 500;
        border-radius: 2px;
        cursor: pointer;
        flex-shrink: 0;
    }
    .review-btn:hover:not(:disabled) {
        background: #1177bb;
    }
    .review-btn:disabled {
        opacity: 0.65;
        cursor: wait;
    }
    .unsaved-hint {
        font-size: 10px;
        color: #e5c07b;
        white-space: nowrap;
    }
    .error-banner {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 5px 8px;
        background: #3a1d1d;
        border: 1px solid #a1260d;
        border-radius: 2px;
        color: #f48771;
        font-size: 11px;
    }
    .error-text {
        flex: 1;
        min-width: 0;
    }
    .link-btn {
        background: transparent;
        border: 1px solid #f4877166;
        color: #ffd6cc;
        font-size: 10px;
        padding: 2px 6px;
        border-radius: 2px;
        cursor: pointer;
        flex-shrink: 0;
    }
    .dismiss-btn {
        background: transparent;
        border: none;
        color: #f48771;
        padding: 2px;
        cursor: pointer;
        display: flex;
        align-items: center;
    }
    .dismiss-btn:hover {
        color: #ffffff;
    }
    :global(.spin) {
        animation: ai-spin 1s linear infinite;
    }
    @keyframes ai-spin {
        from {
            transform: rotate(0deg);
        }
        to {
            transform: rotate(360deg);
        }
    }
</style>
