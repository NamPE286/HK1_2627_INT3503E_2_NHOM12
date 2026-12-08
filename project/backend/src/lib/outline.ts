import type { OutlineCounts, OutlineNode } from "../types";

const CHAPTER_RE = /^Chương\s+([IVXLCDM]+|\d+)\b(?:[.:—–-]?\s*(.*))?$/i;
const ARTICLE_RE = /^Điều\s+(\d+)\b(?:[.:—–-]?\s*(.*))?$/i;
const CLAUSE_RE = /^(\d+)\.\s+(.*)$/;
const POINT_RE = /^([a-zđ])\)\s+(.*)$/i;

function closeNode(node: OutlineNode | null, endLine: number): void {
    if (node) {
        node.end_line = endLine;
    }
}

export function parseVietnameseOutline(content: string): {
    outline: OutlineNode[];
    counts: OutlineCounts;
} {
    const lines = content.replace(/\r\n?/g, "\n").split("\n");
    const outline: OutlineNode[] = [];
    const counts: OutlineCounts = { chapters: 0, articles: 0, clauses: 0, points: 0 };

    let currentChapter: OutlineNode | null = null;
    let currentArticle: OutlineNode | null = null;
    let currentClause: OutlineNode | null = null;
    let currentPoint: OutlineNode | null = null;

    const closePoint = (endLine: number) => {
        closeNode(currentPoint, endLine);
        currentPoint = null;
    };
    const closeClause = (endLine: number) => {
        closePoint(endLine);
        closeNode(currentClause, endLine);
        currentClause = null;
    };
    const closeArticle = (endLine: number) => {
        closeClause(endLine);
        closeNode(currentArticle, endLine);
        currentArticle = null;
    };
    const closeChapter = (endLine: number) => {
        closeArticle(endLine);
        closeNode(currentChapter, endLine);
        currentChapter = null;
    };

    for (let idx = 0; idx < lines.length; idx += 1) {
        const lineNum = idx + 1;
        const trimmed = lines[idx]!.trim();
        if (!trimmed) {
            continue;
        }

        const chapterMatch = CHAPTER_RE.exec(trimmed);
        if (chapterMatch) {
            closeChapter(lineNum - 1);
            let title = (chapterMatch[2] ?? "").trim();
            if (!title && idx + 1 < lines.length) {
                const next = lines[idx + 1]!.trim();
                if (next && !ARTICLE_RE.test(next) && !CHAPTER_RE.test(next)) {
                    title = next;
                }
            }
            const node: OutlineNode = {
                kind: "CHAPTER",
                number: chapterMatch[1]!.toUpperCase(),
                title,
                start_line: lineNum,
                end_line: lineNum,
                children: [],
            };
            outline.push(node);
            currentChapter = node;
            counts.chapters += 1;
            continue;
        }

        const articleMatch = ARTICLE_RE.exec(trimmed);
        if (articleMatch) {
            closeArticle(lineNum - 1);
            const node: OutlineNode = {
                kind: "ARTICLE",
                number: articleMatch[1]!,
                title: (articleMatch[2] ?? "").trim(),
                start_line: lineNum,
                end_line: lineNum,
                children: [],
            };
            (currentChapter ? (currentChapter.children ??= []) : outline).push(node);
            currentArticle = node;
            counts.articles += 1;
            continue;
        }

        const clauseMatch = CLAUSE_RE.exec(trimmed);
        if (clauseMatch && currentArticle) {
            closeClause(lineNum - 1);
            const node: OutlineNode = {
                kind: "CLAUSE",
                number: clauseMatch[1]!,
                title: clauseMatch[2]!.trim(),
                start_line: lineNum,
                end_line: lineNum,
                children: [],
            };
            (currentArticle.children ??= []).push(node);
            currentClause = node;
            counts.clauses += 1;
            continue;
        }

        const pointMatch = POINT_RE.exec(trimmed);
        if (pointMatch && currentClause) {
            closePoint(lineNum - 1);
            const node: OutlineNode = {
                kind: "POINT",
                number: pointMatch[1]!.toLowerCase(),
                title: pointMatch[2]!.trim(),
                start_line: lineNum,
                end_line: lineNum,
                children: [],
            };
            (currentClause.children ??= []).push(node);
            currentPoint = node;
            counts.points += 1;
        }
    }

    closeChapter(lines.length);
    return { outline, counts };
}
