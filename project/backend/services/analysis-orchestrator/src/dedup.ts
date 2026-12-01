import type { ContractDiagnostic, QualityMetrics } from "../../../contracts/types";

function extractArticleKey(provisionRef: string | null | undefined, startLine: number): string {
    if (provisionRef) {
        const m = provisionRef.match(/Điều\s+(\d+[a-zđ]?)/iu);
        if (m) {
            return `dieu:${m[1].toLowerCase()}`;
        }
    }
    return `line:${startLine}`;
}

function extractNormalizedValueKey(diag: ContractDiagnostic): string {
    // Normalize numeric intervals / values from excerpt, title, message, or counterexample
    // so Tier 0 LP003 ("10 – 15 km/h") and AI-verified LP003 ("(10, 15) km/h") map to the SAME semantic key.
    const text = `${diag.title} ${diag.message} ${diag.excerpt} ${diag.counterexample?.summary ?? ""}`;

    // Extract unit if present
    const unitMatch = text.match(/\b(km\/h|mg\/100ml|triệu\s*đồng|tỷ\s*đồng|đồng|mét|kg|%|ngày|tháng|năm)\b/iu);
    const unit = unitMatch ? unitMatch[1].toLowerCase().replace(/\s+/g, "") : "";

    // Extract gap/overlap pair of numbers if present (e.g. "10 – 15", "(10, 15)", "từ 10 đến dưới 15", "từ 6 triệu đến 4 triệu")
    const pairRegexes = [
        /\((\d+(?:[.,]\d+)?)\s*,\s*(\d+(?:[.,]\d+)?)\)/u,
        /(\d+(?:[.,]\d+)?)\s*[–—-]\s*(\d+(?:[.,]\d+)?)/u,
        /từ\s+(\d+(?:[.,]\d+)?)\s*(?:triệu|tỷ|km\/h|%)?\s*(?:đồng\s*)?đến\s+(?:dưới\s+)?(\d+(?:[.,]\d+)?)/iu,
    ];

    for (const rx of pairRegexes) {
        const m = text.match(rx);
        if (m) {
            const n1 = Number(m[1].replace(",", "."));
            const n2 = Number(m[2].replace(",", "."));
            if (Number.isFinite(n1) && Number.isFinite(n2)) {
                const lo = Math.min(n1, n2);
                const hi = Math.max(n1, n2);
                return `interval:${lo}:${hi}:${unit}`;
            }
        }
    }

    if (diag.counterexample?.witness_value !== undefined && diag.counterexample?.witness_value !== null) {
        return `witness:${String(diag.counterexample.witness_value)}:${unit}`;
    }

    const normalizedExcerpt = diag.excerpt.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 64);
    return `excerpt:${normalizedExcerpt}`;
}

export function semanticKeyForDiagnostic(diag: ContractDiagnostic): string {
    const articleKey = extractArticleKey(diag.provision_ref, diag.range.start_line);
    const valueKey = extractNormalizedValueKey(diag);
    return `${diag.code}::${articleKey}::${valueKey}`;
}

/**
 * Phase 2b Fix #5: Semantic deduplication across Tier 0 + AI-verified diagnostics.
 * Two diagnostics sharing (code, articleNo, normalized interval/value) — or identical (code, start_offset, end_offset) —
 * are merged into one entry so quality score is never double-penalized.
 */
export function mergeAndDeduplicateDiagnostics(
    staticDiagnostics: readonly ContractDiagnostic[],
    aiDiagnostics: readonly ContractDiagnostic[],
): { merged: ContractDiagnostic[]; deduplicatedCount: number } {
    const bySemantic = new Map<string, ContractDiagnostic>();
    const bySpan = new Set<string>();
    let deduplicatedCount = 0;

    const all = [...staticDiagnostics, ...aiDiagnostics];
    for (const diag of all) {
        const spanKey = `${diag.code}:${diag.range.start_offset}:${diag.range.end_offset}`;
        const semKey = semanticKeyForDiagnostic(diag);

        if (bySpan.has(spanKey)) {
            deduplicatedCount += 1;
            continue;
        }

        const existing = bySemantic.get(semKey);
        if (existing) {
            deduplicatedCount += 1;
            // Enrich existing diagnostic with counterexample/verdict if the duplicate has richer proof metadata
            if (!existing.counterexample && diag.counterexample) {
                bySemantic.set(semKey, {
                    ...existing,
                    counterexample: diag.counterexample,
                    verdict: existing.verdict ?? diag.verdict ?? null,
                });
            }
            continue;
        }

        bySpan.add(spanKey);
        bySemantic.set(semKey, diag);
    }

    const severityRank = { error: 0, warning: 1, info: 2 } as const;
    const merged = [...bySemantic.values()].sort(
        (a, b) => severityRank[a.severity] - severityRank[b.severity] || a.range.start_line - b.range.start_line,
    );

    return { merged, deduplicatedCount };
}

export function recomputeQualityMetrics(
    baseMetrics: QualityMetrics,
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

    return {
        overall_score: overallScore,
        loophole_score: loopholeScore,
        clarity_score: clarityScore,
        logic_score: logicScore,
        article_count: baseMetrics.article_count,
        clause_count: baseMetrics.clause_count,
        point_count: baseMetrics.point_count,
        counts_by_category: countsByCategory,
        counts_by_severity: countsBySeverity,
    };
}
