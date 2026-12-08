<script lang="ts">
    import { ChevronDown, ChevronRight } from "lucide-svelte";
    import { ide } from "$lib/stores/ide.svelte";
    import type { OutlineNode } from "$lib/types";
    import OutlineTree from "./OutlineTree.svelte";

    const KIND_PREFIX: Partial<Record<OutlineNode["kind"], string>> = {
        CHAPTER: "Chương",
        ARTICLE: "Điều",
    };

    let { nodes, depth = 0 }: { nodes: OutlineNode[]; depth?: number } = $props();
    let collapsed = $state<Record<string, boolean>>({});

    function nodeKey(node: OutlineNode): string {
        return `${node.kind}:${node.start_line}:${node.number}`;
    }

    function formatLabel(node: OutlineNode): string {
        const num = node.number?.trim() ?? "";
        const title = node.title?.trim() ?? "";
        const prefix = KIND_PREFIX[node.kind];
        if (prefix) {
            const label = num ? `${prefix} ${num.replace(new RegExp(`^${prefix}\\s+`, "i"), "")}` : "";
            return [label, title].filter(Boolean).join(". ") || prefix;
        }
        return [num, title].filter(Boolean).join(". ") || node.kind;
    }
</script>

<ul class="outline-list" style="padding-left: {depth === 0 ? 0 : 12}px">
    {#each nodes as node (nodeKey(node))}
        {@const key = nodeKey(node)}
        {@const hasChildren = (node.children?.length ?? 0) > 0}
        {@const isCollapsed = !!collapsed[key]}
        <li>
            <div class="outline-row">
                {#if hasChildren}
                    <button
                        class="chev-btn"
                        onclick={() => (collapsed[key] = !collapsed[key])}
                        aria-label="Toggle section"
                    >
                        {#if isCollapsed}
                            <ChevronRight size={12} />
                        {:else}
                            <ChevronDown size={12} />
                        {/if}
                    </button>
                {:else}
                    <span class="chev-spacer"></span>
                {/if}
                <button
                    class="node-btn"
                    onclick={() => ide.jumpToLine(node.start_line)}
                    title={`Line ${node.start_line}`}
                >
                    <span class="node-label">{formatLabel(node)}</span>
                    <span class="node-line">L{node.start_line}</span>
                </button>
            </div>
            {#if hasChildren && !isCollapsed && node.children}
                <OutlineTree nodes={node.children} depth={depth + 1} />
            {/if}
        </li>
    {/each}
</ul>

<style>
    .outline-list {
        list-style: none;
        margin: 0;
        padding: 0;
    }
    .outline-row {
        display: flex;
        align-items: center;
        gap: 2px;
        padding: 2px 4px;
        border-radius: 3px;
    }
    .outline-row:hover {
        background: var(--bg-hover);
    }
    .chev-btn {
        color: var(--text-muted);
        padding: 2px;
        display: flex;
        align-items: center;
        flex-shrink: 0;
    }
    .chev-spacer {
        width: 16px;
        flex-shrink: 0;
    }
    .node-btn {
        flex: 1;
        min-width: 0;
        font-size: 12px;
        text-align: left;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 1px 2px;
    }
    .node-label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .node-line {
        color: #6b7280;
        font-size: 10px;
        flex-shrink: 0;
    }
</style>
