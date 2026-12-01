import type { ContractDiagnostic, QualityMetrics } from "../../../../contracts/types";
import { detectDeonticConflictInNodes } from "./debug-matching";
import { extractFineRanges, extractNumericThresholds } from "./intervals";
import { analyzeAgainstLocalWorkspace, buildLocalWorkspaceContext, type LocalWorkspaceFile } from "./local-workspace";
import { parseDraftDocument, rangeFromOffsets } from "./parser";
import { analyzeAmbiguities } from "./rules-ambiguity";
import { analyzeLogic } from "./rules-logic";
import { analyzeLoopholes } from "./rules-loophole";
import type { LegalDiagnostic } from "./types";
import { auditDraftReferencesAndBases, buildWorkspaceRelationGraph } from "./workspace-relations";

export interface CorpusDocInput {
    id: string;
    title: string;
    doc_number?: string | null;
    doc_type?: string | null;
    content: string;
}

export interface StaticLintOutput {
    diagnostics: ContractDiagnostic[];
    metrics: QualityMetrics;
}

function toContractDiagnostic(diag: LegalDiagnostic): ContractDiagnostic {
    const src = diag.source === "CORPUS" ? "CORPUS" : "STATIC";
    return {
        id: diag.id,
        code: diag.code,
        category: diag.category,
        severity: diag.severity,
        title: diag.title,
        message: diag.message,
        exploit_scenario: diag.exploitScenario ?? null,
        suggestion: diag.suggestion,
        excerpt: diag.excerpt,
        provision_ref: diag.provisionRef ?? null,
        range: {
            start_line: diag.range.startLine,
            end_line: diag.range.endLine,
            start_col: diag.range.startCol,
            end_col: diag.range.endCol,
            start_offset: diag.range.startOffset,
            end_offset: diag.range.endOffset,
        },
        source: src,
        verdict: "REFUTED",
        counterexample: diag.counterexample ? { summary: diag.counterexample } : null,
        provenance: {
            source: src,
            model: null,
            prompt_version: null,
            verified_by: "rule-engine",
            verdict: "REFUTED",
        },
    };
}

function dedupeStaticDiagnostics(diagnostics: LegalDiagnostic[]): LegalDiagnostic[] {
    const seen = new Set<string>();
    const out: LegalDiagnostic[] = [];
    for (const d of diagnostics) {
        const key = `${d.code}:${d.range.startOffset}:${d.range.endOffset}`;
        if (!seen.has(key)) {
            seen.add(key);
            out.push(d);
        }
    }
    return out;
}

function computeQualityMetrics(
    draftNodes: ReturnType<typeof parseDraftDocument>["nodes"],
    diagnostics: readonly ContractDiagnostic[],
): QualityMetrics {
    const countsByCategory = { LOOPHOLE: 0, AMBIGUITY: 0, LOGIC: 0 };
    const countsBySeverity = { error: 0, warning: 0, info: 0 };
    const penalties = { LOOPHOLE: 0, AMBIGUITY: 0, LOGIC: 0 };

    for (const diag of diagnostics) {
        countsByCategory[diag.category] += 1;
        countsBySeverity[diag.severity] += 1;
        const weight = diag.severity === "error" ? 16 : diag.severity === "warning" ? 8 : 3;
        penalties[diag.category] += weight;
    }

    const loopholeScore = Math.max(0, 100 - penalties.LOOPHOLE);
    const clarityScore = Math.max(0, 100 - penalties.AMBIGUITY);
    const logicScore = Math.max(0, 100 - penalties.LOGIC);
    const overallScore = Math.round(loopholeScore * 0.4 + clarityScore * 0.25 + logicScore * 0.35);

    let articleCount = 0;
    let clauseCount = 0;
    let pointCount = 0;
    for (const node of draftNodes) {
        if (node.level === "ARTICLE") {
            articleCount += 1;
        } else if (node.level === "CLAUSE") {
            clauseCount += 1;
        } else if (node.level === "POINT") {
            pointCount += 1;
        }
    }

    return {
        overall_score: overallScore,
        loophole_score: loopholeScore,
        clarity_score: clarityScore,
        logic_score: logicScore,
        article_count: articleCount,
        clause_count: clauseCount,
        point_count: pointCount,
        counts_by_category: countsByCategory,
        counts_by_severity: countsBySeverity,
    };
}

export function runTier0StaticLint(
    content: string,
    corpusDocuments: readonly CorpusDocInput[] = [],
    documentTitle = "Dự thảo hiện tại",
): StaticLintOutput {
    const draft = parseDraftDocument(content);
    const fineRanges = extractFineRanges(draft);
    const thresholds = extractNumericThresholds(draft, fineRanges);

    const workspaceFiles: LocalWorkspaceFile[] = corpusDocuments.map((doc) => ({
        path: `library/${doc.id}.txt`,
        name: doc.doc_number ? `${doc.doc_number} - ${doc.title}` : doc.title,
        title: doc.title,
        documentNumber: doc.doc_number ?? null,
        documentType: doc.doc_type ?? null,
        content: doc.content,
        isLibrary: true,
        updatedAt: new Date().toISOString(),
    }));

    const workspaceContext = buildLocalWorkspaceContext(workspaceFiles);

    const loopholeDiags = analyzeLoopholes(draft, fineRanges, thresholds);
    const ambiguity = analyzeAmbiguities(draft, workspaceContext.definedTerms);
    const logic = analyzeLogic(draft, fineRanges, thresholds);
    const draftVirtualPath = `draft/${documentTitle}.txt`;
    const workspaceDiags = analyzeAgainstLocalWorkspace(draft, workspaceFiles, draftVirtualPath);

    const relationGraph = buildWorkspaceRelationGraph(
        workspaceFiles,
        draftVirtualPath,
        content,
    );
    const relationAudit = auditDraftReferencesAndBases(draft, relationGraph, draftVirtualPath);

    const deonticDiags: LegalDiagnostic[] = [];
    const deonticConflict = detectDeonticConflictInNodes(draft.nodes, draft.nodes);
    if (deonticConflict) {
        const range = rangeFromOffsets(
            draft.content,
            draft.lineStarts,
            deonticConflict.prohibitedNode.startOffset,
            Math.min(deonticConflict.prohibitedNode.endOffset, deonticConflict.prohibitedNode.startOffset + 120),
        );
        deonticDiags.push({
            id: `LG002-deontic-${deonticConflict.prohibitedNode.startOffset}`,
            code: "LG002",
            category: "LOGIC",
            severity: "error",
            title: `Xung đột nghĩa vụ Cấm/Cho phép (${deonticConflict.prohibitedNode.refLabel} ↔ ${deonticConflict.permittedNode.refLabel})`,
            message: `${deonticConflict.prohibitedNode.refLabel} nghiêm cấm hành vi nhưng ${deonticConflict.permittedNode.refLabel} lại cho phép cùng đối tượng/hành vi.`,
            exploitScenario: "Đối tượng áp dụng viện dẫn điều khoản cho phép để vô hiệu hóa điều khoản cấm.",
            suggestion: "Làm rõ điều kiện ngoại lệ hoặc thống nhất một nghĩa vụ duy nhất.",
            excerpt: deonticConflict.prohibitedNode.text.slice(0, 120),
            provisionRef: deonticConflict.prohibitedNode.refLabel,
            range,
            source: "STATIC",
            quickFix: null,
            corpusLink: null,
        });
    }

    const rawCombined = dedupeStaticDiagnostics([
        ...loopholeDiags,
        ...ambiguity.diagnostics,
        ...logic.diagnostics,
        ...workspaceDiags,
        ...relationAudit,
        ...deonticDiags,
    ]);

    const severityRank = { error: 0, warning: 1, info: 2 } as const;
    rawCombined.sort((a, b) => severityRank[a.severity] - severityRank[b.severity] || a.range.startLine - b.range.startLine);

    const diagnostics = rawCombined.map(toContractDiagnostic);
    const metrics = computeQualityMetrics(draft.nodes, diagnostics);

    return { diagnostics, metrics };
}
