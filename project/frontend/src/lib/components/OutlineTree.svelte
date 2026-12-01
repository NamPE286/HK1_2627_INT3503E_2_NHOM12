<script lang="ts">
    import { ChevronDown, ChevronRight, BookOpen, FileCode2, ListOrdered, Dot } from "lucide-svelte";
    import type { OutlineNode } from "../types";
    import OutlineTree from "./OutlineTree.svelte";

    let {
        nodes = [],
        depth = 0,
        onSelectLine,
    }: {
        nodes: OutlineNode[];
        depth?: number;
        onSelectLine: (line: number) => void;
    } = $props();

    let collapsed = $state<Record<number, boolean>>({});

    function toggle(idx: number) {
        collapsed[idx] = !collapsed[idx];
    }

    function labelFor(node: OutlineNode): string {
        const prefix =
            node.kind === "CHAPTER"
                ? `Chương ${node.number}`
                : node.kind === "ARTICLE"
                  ? `Điều ${node.number}`
                  : node.kind === "CLAUSE"
                    ? `Khoản ${node.number}`
                    : `Điểm ${node.number}`;
        return node.title ? `${prefix}. ${node.title}` : prefix;
    }
</script>

{#each nodes as node, idx}
    {@const hasChildren = Boolean(node.children && node.children.length > 0)}
    {@const isCollapsed = Boolean(collapsed[idx])}
    <div class="tree-row-wrap">
        <div
            class="tree-row"
            style="padding-left: {8 + depth * 12}px"
            role="button"
            tabindex="0"
            onclick={() => onSelectLine(node.start_line)}
            onkeydown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectLine(node.start_line);
                }
            }}
        >
            {#if hasChildren}
                <button
                    class="chevron-btn"
                    type="button"
                    aria-label="Toggle node"
                    onclick={(e) => {
                        e.stopPropagation();
                        toggle(idx);
                    }}
                >
                    {#if isCollapsed}
                        <ChevronRight size={13} />
                    {:else}
                        <ChevronDown size={13} />
                    {/if}
                </button>
            {:else}
                <span class="chevron-spacer"></span>
            {/if}

            <span class="node-icon {node.kind.toLowerCase()}">
                {#if node.kind === "CHAPTER"}
                    <BookOpen size={13} />
                {:else if node.kind === "ARTICLE"}
                    <FileCode2 size={13} />
                {:else if node.kind === "CLAUSE"}
                    <ListOrdered size={13} />
                {:else}
                    <Dot size={13} />
                {/if}
            </span>

            <span class="node-label" title={labelFor(node)}>{labelFor(node)}</span>
            <span class="node-line">:{node.start_line}</span>
        </div>

        {#if hasChildren && !isCollapsed && node.children}
            <OutlineTree nodes={node.children} depth={depth + 1} {onSelectLine} />
        {/if}
    </div>
{/each}

<style>
    .tree-row {
        display: flex;
        align-items: center;
        gap: 4px;
        height: 22px;
        padding-right: 8px;
        cursor: pointer;
        color: var(--text);
        font-size: 12px;
        user-select: none;
    }

    .tree-row:hover {
        background: var(--bg-hover);
    }

    .chevron-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 14px;
        height: 14px;
        color: var(--text-muted);
        flex-shrink: 0;
    }

    .chevron-spacer {
        width: 14px;
        flex-shrink: 0;
    }

    .node-icon {
        display: inline-flex;
        align-items: center;
        flex-shrink: 0;
    }

    .node-icon.chapter {
        color: var(--corpus);
    }

    .node-icon.article {
        color: var(--draft);
    }

    .node-icon.clause {
        color: var(--ok);
    }

    .node-icon.point {
        color: var(--text-muted);
    }

    .node-label {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .node-line {
        font-family: var(--font-mono);
        font-size: 10px;
        color: var(--text-muted);
        flex-shrink: 0;
    }
</style>
