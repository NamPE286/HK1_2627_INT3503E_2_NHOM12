<script lang="ts">
    import { ChevronDown, ChevronRight } from "lucide-svelte";
    import { ide } from "$lib/stores/ide.svelte";
    import type { OutlineNode } from "$lib/types";
    import OutlineTree from "./OutlineTree.svelte";

    let { nodes, depth = 0 }: { nodes: OutlineNode[]; depth?: number } = $props();
    let collapsed = $state<Record<string, boolean>>({});

    function nodeKey(node: OutlineNode): string {
        return `${node.kind}:${node.start_line}:${node.number}`;
    }

    function toggle(key: string) {
        collapsed[key] = !collapsed[key];
    }

    function formatLabel(node: OutlineNode): string {
        const num = node.number?.trim() ?? "";
        const title = node.title?.trim() ?? "";
        if (node.kind === "CHAPTER") {
            const cleanNum = num.replace(/^Chương\s+/i, "");
            return cleanNum
                ? `Chương ${cleanNum}${title ? `. ${title}` : ""}`
                : title || "Chương";
        }
        if (node.kind === "ARTICLE") {
            const cleanNum = num.replace(/^Điều\s+/i, "");
            return cleanNum
                ? `Điều ${cleanNum}${title ? `. ${title}` : ""}`
                : title || "Điều";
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
                        onclick={() => toggle(key)}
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
        background: #2a2d2e;
    }
    .chev-btn {
        background: transparent;
        border: none;
        color: #858585;
        padding: 2px;
        cursor: pointer;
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
        background: transparent;
        border: none;
        color: #cccccc;
        font-size: 12px;
        text-align: left;
        cursor: pointer;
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
