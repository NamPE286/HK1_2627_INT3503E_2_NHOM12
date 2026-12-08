<script lang="ts">
    import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
    import { EditorState } from "@codemirror/state";
    import { oneDark } from "@codemirror/theme-one-dark";
    import {
        EditorView,
        highlightActiveLine,
        highlightActiveLineGutter,
        keymap,
        lineNumbers,
    } from "@codemirror/view";
    import { ChevronRight } from "lucide-svelte";
    import { onDestroy, onMount } from "svelte";
    import { ide } from "$lib/stores/ide.svelte";

    let host: HTMLDivElement | undefined = $state();
    let view: EditorView | undefined;
    let currentTabId: string | null = null;
    let suppressingUpdate = false;

    const vscodeTheme = EditorView.theme(
        {
            "&": {
                height: "100%",
                backgroundColor: "#1e1e1e",
                color: "#d4d4d4",
                fontSize: "13px",
                fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
            },
            ".cm-scroller": { overflow: "auto" },
            ".cm-gutters": {
                backgroundColor: "#1e1e1e",
                color: "#858585",
                borderRight: "1px solid #2b2b2b",
            },
            ".cm-activeLineGutter": { backgroundColor: "#282828", color: "#c6c6c6" },
            ".cm-activeLine": { backgroundColor: "#28282866" },
        },
        { dark: true },
    );

    function jumpToLine(line: number) {
        if (!view) return;
        const clamped = Math.max(1, Math.min(line, view.state.doc.lines));
        const pos = view.state.doc.line(clamped).from;
        view.dispatch({
            selection: { anchor: pos },
            effects: EditorView.scrollIntoView(pos, { y: "center" }),
        });
        view.focus();
    }

    onMount(() => {
        if (!host) return;
        const startDoc = ide.activeTab?.content ?? "";
        currentTabId = ide.activeTab?.id ?? null;

        view = new EditorView({
            state: EditorState.create({
                doc: startDoc,
                extensions: [
                    lineNumbers(),
                    highlightActiveLineGutter(),
                    highlightActiveLine(),
                    history(),
                    keymap.of([...defaultKeymap, ...historyKeymap]),
                    oneDark,
                    vscodeTheme,
                    EditorView.lineWrapping,
                    EditorView.updateListener.of((update) => {
                        if (update.selectionSet || update.docChanged) {
                            const head = update.state.selection.main.head;
                            const lineInfo = update.state.doc.lineAt(head);
                            ide.cursorLine = lineInfo.number;
                            ide.cursorCol = head - lineInfo.from + 1;
                        }
                        if (update.docChanged && !suppressingUpdate) {
                            ide.updateActiveContent(update.state.doc.toString());
                        }
                    }),
                ],
            }),
            parent: host,
        });

        ide.registerJumpHandler(jumpToLine);
    });

    $effect(() => {
        const tab = ide.activeTab;
        if (!view || !tab) return;
        if (tab.id !== currentTabId) {
            currentTabId = tab.id;
            suppressingUpdate = true;
            view.dispatch({
                changes: { from: 0, to: view.state.doc.length, insert: tab.content },
            });
            suppressingUpdate = false;
        }
    });

    onDestroy(() => {
        ide.registerJumpHandler(null);
        view?.destroy();
        view = undefined;
    });
</script>

<div class="editor-shell">
    {#if ide.activeTab}
        <div class="breadcrumb">
            <span>{ide.activeWorkspace?.name ?? "Workspace"}</span>
            <ChevronRight size={12} />
            <span class="crumb-title">{ide.activeTab.title}</span>
        </div>
    {/if}
    <div class="cm-host" bind:this={host}></div>
</div>

<style>
    .editor-shell {
        display: flex;
        flex-direction: column;
        flex: 1;
        min-height: 0;
        background: #1e1e1e;
    }
    .breadcrumb {
        height: 24px;
        padding: 0 12px;
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 11px;
        color: #858585;
        background: #1e1e1e;
        border-bottom: 1px solid #252526;
        flex-shrink: 0;
    }
    .crumb-title {
        color: #cccccc;
    }
    .cm-host {
        flex: 1;
        min-height: 0;
        overflow: hidden;
    }
</style>
