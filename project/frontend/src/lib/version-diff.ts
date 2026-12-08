import { diffLines } from "diff";
import type { DocumentVersion, EditorTab } from "./types";

export const BUFFER_SOURCE_ID = "current-buffer";

export interface DiffSource {
    id: string;
    label: string;
    content: string | null;
    version?: number;
}

export interface DiffLine {
    type: "added" | "removed" | "unchanged";
    oldLine: number | null;
    newLine: number | null;
    text: string;
}

export interface UnifiedDiffResult {
    lines: DiffLine[];
    addedCount: number;
    removedCount: number;
}

export function computeUnifiedDiff(oldText: string, newText: string): UnifiedDiffResult {
    const changes = diffLines(oldText, newText, { ignoreNewlineAtEof: true });
    const lines: DiffLine[] = [];
    let oldLine = 1;
    let newLine = 1;
    let addedCount = 0;
    let removedCount = 0;

    for (const change of changes) {
        const raw = change.value.split("\n");
        if (raw.length > 1 && raw[raw.length - 1] === "") {
            raw.pop();
        }
        for (const text of raw) {
            if (change.added) {
                lines.push({ type: "added", oldLine: null, newLine: newLine++, text });
                addedCount++;
            } else if (change.removed) {
                lines.push({ type: "removed", oldLine: oldLine++, newLine: null, text });
                removedCount++;
            } else {
                lines.push({ type: "unchanged", oldLine: oldLine++, newLine: newLine++, text });
            }
        }
    }

    return { lines, addedCount, removedCount };
}

export function buildDiffSources(
    versions: DocumentVersion[],
    activeTab: EditorTab | null,
    versionCache?: Record<number, string>,
): DiffSource[] {
    const sources: DiffSource[] = [];

    if (activeTab) {
        sources.push({
            id: BUFFER_SOURCE_ID,
            label: activeTab.dirty
                ? "Bản đang soạn (chưa lưu)"
                : `Bản đang soạn (v${activeTab.version})`,
            content: activeTab.content,
        });
    }

    const sorted = [...versions].sort((a, b) => b.version - a.version);
    for (const ver of sorted) {
        const content =
            ver.content ??
            versionCache?.[ver.version] ??
            (activeTab && ver.version === activeTab.version ? activeTab.savedContent : null);

        sources.push({
            id: `v${ver.version}`,
            label: content === null ? `v${ver.version} (chỉ metadata)` : `v${ver.version}`,
            content,
            version: ver.version,
        });
    }

    return sources;
}

export function getDefaultDiffPair(sources: DiffSource[]): { fromId: string; toId: string } {
    const savedComparable = sources.filter(
        (s) => s.id !== BUFFER_SOURCE_ID && s.content !== null,
    );

    if (savedComparable.length >= 2) {
        return { fromId: savedComparable[1].id, toId: savedComparable[0].id };
    }

    const buffer = sources.find((s) => s.id === BUFFER_SOURCE_ID);
    if (savedComparable.length === 1 && buffer) {
        return { fromId: savedComparable[0].id, toId: buffer.id };
    }

    if (sources.length >= 2) {
        return { fromId: sources[1].id, toId: sources[0].id };
    }

    const onlyId = sources[0]?.id ?? "";
    return { fromId: onlyId, toId: onlyId };
}
