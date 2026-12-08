<script lang="ts">
    import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
    import { EditorState } from "@codemirror/state";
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
    const tabStates = new Map<string, EditorState>();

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
            ".cm-content": { caretColor: "#aeafad" },
            ".cm-cursor, .cm-dropCursor": { borderLeftColor: "#aeafad" },
            "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
                backgroundColor: "#264f78",
            },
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

    const extensions = [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        vscodeTheme,
        EditorView.lineWrapping,
        EditorView.updateListener.of((update) => {
            if (update.selectionSet || update.docChanged) {
                syncCursor(update.state);
            }
            if (update.docChanged) {
                ide.updateActiveContent(update.state.doc.toString());
            }
        }),
    ];

    function syncCursor(state: EditorState) {
        const head = state.selection.main.head;
        const lineInfo = state.doc.lineAt(head);
        ide.cursorLine = lineInfo.number;
        ide.cursorCol = head - lineInfo.from + 1;
    }

    function createEditorState(doc: string): EditorState {
        return EditorState.create({ doc, extensions });
    }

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
        const initialTab = ide.activeTab;
        const initialState = createEditorState(initialTab?.content ?? "");
        currentTabId = initialTab?.id ?? null;
        if (currentTabId) tabStates.set(currentTabId, initialState);

        view = new EditorView({ state: initialState, parent: host });
        syncCursor(initialState);
        ide.registerJumpHandler(jumpToLine);
    });

    $effect(() => {
        const tab = ide.activeTab;
        const openIds = new Set(ide.tabs.map((t) => t.id));
        for (const id of tabStates.keys()) {
            if (!openIds.has(id)) tabStates.delete(id);
        }

        if (!view || !tab || tab.id === currentTabId) return;
        if (currentTabId && openIds.has(currentTabId)) {
            tabStates.set(currentTabId, view.state);
        }
        const nextState = tabStates.get(tab.id) ?? createEditorState(tab.content);
        tabStates.set(tab.id, nextState);
        currentTabId = tab.id;
        view.setState(nextState);
        syncCursor(nextState);
    });

    onDestroy(() => {
        ide.registerJumpHandler(null);
        tabStates.clear();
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
        background: var(--bg-editor);
    }
    .breadcrumb {
        height: 24px;
        padding: 0 12px;
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 11px;
        color: var(--text-muted);
        background: var(--bg-editor);
        border-bottom: 1px solid var(--bg-panel);
        flex-shrink: 0;
    }
    .crumb-title {
        color: var(--text);
    }
    .cm-host {
        flex: 1;
        min-height: 0;
        overflow: hidden;
    }
</style>
