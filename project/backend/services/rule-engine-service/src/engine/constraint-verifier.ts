// Deterministic Constraint Verifier (renamed from lean-compiler.ts; pure TypeScript, zero external prover dependency).
import type {
    ContractDiagnostic,
    ContractFinding,
    Counterexample,
    PartitionRule,
    Provenance,
    Verdict,
} from "../../../../contracts/types";
import { detectDeonticConflictInNodes } from "./debug-matching";
import { integerWitnessInGap } from "./intervals";
import { parseDraftDocument, rangeFromOffsets, type ParsedDraft } from "./parser";

const DISCRETE_UNITS = new Set(["ảnh", "đơn vị", "giấy tờ giả", "người", "nụ xuỳ", "ống nổ", "lần"]);

export interface ConstraintVerificationResult {
    verifiedDiagnostics: ContractDiagnostic[];
    provedCount: number;
    refutedCount: number;
    unverifiableCount: number;
}

function normalizeDomainKey(raw: string): string {
    return raw
        .toLowerCase()
        .replace(/(?:_?(?:hoan_thanh_xuat_sac|hoan_thanh_tot|khong_hoan_thanh|hoan_thanh|xuat_sac|tot|khoan_\d+))+$/i, "")
        .replace(/_+$/g, "") || raw.toLowerCase();
}

function describeGap(lo: number, loIncluded: boolean, hi: number, hiIncluded: boolean, countable: boolean): {
    witness: number;
    label: string;
    expression: string;
} {
    const mid = lo === hi ? lo : (lo + hi) / 2;
    const midpoint = Number.isInteger(mid) ? mid : Number(mid.toFixed(2));
    const wholeNumber = countable
        ? integerWitnessInGap(lo, loIncluded, hi, hiIncluded)
        : (Number.isInteger(midpoint) ? midpoint : null);
    const witness = wholeNumber ?? midpoint;
    const left = `x ${loIncluded ? "≤" : "<"} ${lo}`;
    const right = `${hi} ${hiIncluded ? "≤" : "<"} x`;
    const label = lo === hi
        ? `đúng mốc ${lo}`
        : `${loIncluded ? "(" : "["}${lo}, ${hi}${hiIncluded ? ")" : "]"}`;

    return {
        witness,
        label,
        expression: `(${left}) ∨ (${right})`,
    };
}

function buildProvenance(model: string, promptVersion: string, verdict: Verdict): Provenance {
    return {
        source: "AI",
        model,
        prompt_version: promptVersion,
        verified_by: "rule-engine",
        verdict,
    };
}

function toContractRange(draft: ParsedDraft, startOffset: number, endOffset: number): {
    start_line: number;
    end_line: number;
    start_col: number;
    end_col: number;
    start_offset: number;
    end_offset: number;
} {
    const safeStart = Math.max(0, Math.min(draft.content.length, startOffset));
    const safeEnd = Math.max(safeStart, Math.min(draft.content.length, endOffset));
    const r = rangeFromOffsets(draft.content, draft.lineStarts, safeStart, safeEnd);
    return {
        start_line: r.startLine,
        end_line: r.endLine,
        start_col: r.startCol,
        end_col: r.endCol,
        start_offset: r.startOffset,
        end_offset: r.endOffset,
    };
}

function verifyPartitions(
    draft: ParsedDraft,
    partitions: readonly PartitionRule[],
    model: string,
    promptVersion: string,
    out: ContractDiagnostic[],
): { proved: number; refuted: number } {
    let proved = 0;
    let refuted = 0;

    const groups = new Map<string, PartitionRule[]>();
    for (const item of partitions) {
        if (
            (item.unit === "năm" || item.unit === "tháng")
            && /phạt tù|cấm đảm nhiệm|cấm kinh doanh|cấm hành nghề|đình chỉ hoạt động|cải tạo không giam giữ/iu.test(item.quote)
        ) {
            continue;
        }
        const key = `${normalizeDomainKey(item.domain_key)}::${item.unit}`;
        const list = groups.get(key) ?? [];
        list.push(item);
        groups.set(key, list);
    }

    let seq = 0;
    for (const group of groups.values()) {
        group.sort((a, b) => (a.min ?? -Infinity) - (b.min ?? -Infinity) || (a.max ?? Infinity) - (b.max ?? Infinity));

        for (const item of group) {
            if (item.min !== null && item.max !== null) {
                if (item.min > item.max) {
                    seq += 1;
                    refuted += 1;
                    const ce: Counterexample = {
                        summary: `${item.min} > ${item.max} (${item.unit})`,
                        witness_value: item.min,
                        unit: item.unit,
                        expression: `${item.min} ≤ ${item.max}`,
                    };
                    out.push({
                        id: `CV-INV-${item.start_offset}-${seq}`,
                        code: "LG001",
                        category: "LOGIC",
                        severity: "error",
                        title: `Khoảng định lượng đảo ngược (${item.domain_key})`,
                        message: `Bộ kiểm chứng ràng buộc bác bỏ cận ${item.min} ≤ ${item.max} (${item.unit}) tại ${item.tier_label}.`,
                        exploit_scenario: "Khoảng giá trị rỗng khiến quy phạm không thể áp dụng trên thực tế.",
                        suggestion: "Sắp xếp lại cận dưới ≤ cận trên.",
                        excerpt: item.quote,
                        provision_ref: item.provision_ref ?? null,
                        range: toContractRange(draft, item.start_offset, item.end_offset),
                        source: "AI",
                        verdict: "REFUTED",
                        counterexample: ce,
                        provenance: buildProvenance(model, promptVersion, "REFUTED"),
                    });
                } else {
                    proved += 1;
                }
            }
        }

        if (
            group.length === 1
            && group[0].unit === "%"
            && group[0].min !== null
            && group[0].min >= 50
            && group[0].max === 100
            && !/(?:xuất sắc|hoàn thành tốt)/iu.test(group[0].tier_label)
        ) {
            const only = group[0];
            const minVal = only.min ?? 50;
            const witness = Math.floor(minVal / 2);
            seq += 1;
            refuted += 1;
            const ce: Counterexample = {
                summary: `x = ${witness}% không thuộc mức nào (thiếu khoảng [0%, ${minVal}%))`,
                witness_value: witness,
                unit: "%",
                expression: `0 ≤ x ≤ 100 → x ≥ ${minVal}`,
            };
            out.push({
                id: `CV-LVOID-${only.start_offset}-${seq}`,
                code: "LP003",
                category: "LOOPHOLE",
                severity: "error",
                title: `Khoảng trống phân loại [0%, ${minVal}%) (${only.domain_key})`,
                message: `Bộ kiểm chứng ràng buộc xác định chỉ có ngưỡng từ ${minVal}% trở lên mà thiếu quy định cho vùng [0%, ${minVal}%).`,
                exploit_scenario: `Trường hợp đạt ${witness}% không rơi vào bất kỳ mức xếp loại hay chế tài nào.`,
                suggestion: `Bổ sung ngưỡng xử lý cho khoảng dưới ${minVal}%.`,
                excerpt: only.quote,
                provision_ref: only.provision_ref ?? null,
                range: toContractRange(draft, only.start_offset, only.end_offset),
                source: "AI",
                verdict: "REFUTED",
                counterexample: ce,
                provenance: buildProvenance(model, promptVersion, "REFUTED"),
            });
        }

        for (let idx = 1; idx < group.length; idx += 1) {
            const prev = group[idx - 1];
            const curr = group[idx];

            if (prev.max === null || curr.min === null) {
                continue;
            }
            if (
                prev.min === curr.min
                && prev.max === curr.max
                && prev.min_inclusive === curr.min_inclusive
                && prev.max_inclusive === curr.max_inclusive
            ) {
                continue;
            }

            const isDiscreteAdjacent = DISCRETE_UNITS.has(curr.unit)
                && prev.max_inclusive
                && curr.min_inclusive
                && curr.min === prev.max + 1;
            if (isDiscreteAdjacent) {
                proved += 1;
                continue;
            }

            const overlaps = prev.max > curr.min || (prev.max === curr.min && prev.max_inclusive && curr.min_inclusive);
            const hasGap = prev.max < curr.min || (prev.max === curr.min && !prev.max_inclusive && !curr.min_inclusive);

            if (overlaps) {
                seq += 1;
                refuted += 1;
                const witness = curr.min;
                const ce: Counterexample = {
                    summary: `x = ${witness} ${curr.unit} thỏa mãn đồng thời cả "${prev.tier_label}" và "${curr.tier_label}"`,
                    witness_value: witness,
                    unit: curr.unit,
                    expression: `¬((${prev.min ?? 0} ≤ x ≤ ${prev.max}) ∧ (${curr.min} ≤ x ≤ ${curr.max ?? curr.min}))`,
                };
                out.push({
                    id: `CV-OVL-${curr.start_offset}-${seq}`,
                    code: "LG002",
                    category: "LOGIC",
                    severity: "error",
                    title: `Chồng chéo phân hoạch ngưỡng (${curr.unit})`,
                    message: `Bộ kiểm chứng ràng buộc xác định "${prev.tier_label}" và "${curr.tier_label}" giao nhau tại x = ${witness} ${curr.unit}.`,
                    exploit_scenario: "Một giá trị thực tế rơi đồng thời vào hai khung phân loại/chế tài khác nhau.",
                    suggestion: "Tách ranh giới rạch ròi giữa hai ngưỡng liên tiếp.",
                    excerpt: curr.quote,
                    provision_ref: curr.provision_ref ?? null,
                    range: toContractRange(draft, curr.start_offset, curr.end_offset),
                    source: "AI",
                    verdict: "REFUTED",
                    counterexample: ce,
                    provenance: buildProvenance(model, promptVersion, "REFUTED"),
                });
            } else if (hasGap) {
                seq += 1;
                refuted += 1;
                const gap = describeGap(prev.max, prev.max_inclusive, curr.min, curr.min_inclusive, DISCRETE_UNITS.has(curr.unit));
                const gapDesc = prev.max === curr.min
                    ? `đúng mốc ${curr.min} ${curr.unit}`
                    : `khoảng (${prev.max}, ${curr.min}) ${curr.unit}`;
                const ce: Counterexample = {
                    summary: `x = ${gap.witness} ${curr.unit} (${gapDesc}) không thuộc khung nào`,
                    witness_value: gap.witness,
                    unit: curr.unit,
                    expression: gap.expression,
                };
                out.push({
                    id: `CV-GAP-${curr.start_offset}-${seq}`,
                    code: "LP003",
                    category: "LOOPHOLE",
                    severity: "error",
                    title: `Khoảng trống phân hoạch ngưỡng tại ${gapDesc}`,
                    message: `Bộ kiểm chứng ràng buộc xác định giữa "${prev.tier_label}" và "${curr.tier_label}" bỏ sót ${gapDesc}.`,
                    exploit_scenario: `Trường hợp x = ${gap.witness} ${curr.unit} không rơi vào bất kỳ khung xử lý nào.`,
                    suggestion: "Khép kín ranh giới giữa hai mức liên tiếp.",
                    excerpt: curr.quote,
                    provision_ref: curr.provision_ref ?? null,
                    range: toContractRange(draft, curr.start_offset, curr.end_offset),
                    source: "AI",
                    verdict: "REFUTED",
                    counterexample: ce,
                    provenance: buildProvenance(model, promptVersion, "REFUTED"),
                });
            } else {
                proved += 1;
            }
        }
    }

    return { proved, refuted };
}

function verifyDeonticOrSemanticFinding(
    draft: ParsedDraft,
    finding: ContractFinding,
    model: string,
    promptVersion: string,
): { diagnostic: ContractDiagnostic; verdict: Verdict } {
    const code = finding.kind === "QUANTITATIVE_PARADOX"
        ? "LG016"
        : finding.kind === "PROCEDURAL_GAP"
          ? "LP001"
          : "LG002";
    const category = code === "LP001" ? "LOOPHOLE" : "LOGIC";

    // Grounded verbatim check against draft text
    const isVerbatimGrounded = finding.quote.length > 0 && draft.content.includes(finding.quote);
    let verdict: Verdict = "UNVERIFIABLE";
    let counterexample: Counterexample | null = null;

    if (finding.kind === "INTERNAL_CONTRADICTION") {
        const deontic = detectDeonticConflictInNodes(draft.nodes, draft.nodes);
        if (deontic) {
            verdict = "REFUTED";
            counterexample = {
                summary: `Xung đột nghĩa vụ Cấm/Cho phép giữa ${deontic.prohibitedNode.refLabel} và ${deontic.permittedNode.refLabel}`,
                witness_value: `${deontic.prohibitedNode.refLabel} vs ${deontic.permittedNode.refLabel}`,
                unit: null,
                expression: `¬(Forbid("${deontic.prohibitedNode.refLabel}") ∧ Permit("${deontic.permittedNode.refLabel}"))`,
            };
        } else if (isVerbatimGrounded && finding.second_quote && draft.content.includes(finding.second_quote)) {
            verdict = "REFUTED";
            counterexample = {
                summary: `Hai mệnh đề đối lập cùng tồn tại nguyên văn trong văn bản`,
                witness_value: finding.quote.slice(0, 80),
                unit: null,
                expression: "¬(ClauseA ∧ ¬ClauseA)",
            };
        }
    } else if (finding.kind === "QUANTITATIVE_PARADOX" && isVerbatimGrounded) {
        // Check for inverted numeric bounds directly inside the quoted span
        const invMatch = finding.quote.match(/từ\s+(\d+(?:[.,]\d+)?)\s*(triệu|tỷ|km\/h|%)?\s*đến\s+(\d+(?:[.,]\d+)?)/iu);
        if (invMatch) {
            const lo = Number(invMatch[1].replace(",", "."));
            const hi = Number(invMatch[3].replace(",", "."));
            if (Number.isFinite(lo) && Number.isFinite(hi) && lo > hi) {
                verdict = "REFUTED";
                counterexample = {
                    summary: `Cận dưới (${lo}) lớn hơn cận trên (${hi})`,
                    witness_value: lo,
                    unit: invMatch[2] ?? null,
                    expression: `${lo} ≤ ${hi}`,
                };
            }
        }
    } else if (finding.kind === "PROCEDURAL_GAP" || finding.kind === "UNBOUNDED_CRITERIA" || finding.kind === "BOOLEAN_LOGIC" || finding.kind === "TIER_COLLAPSE") {
        // Semantic findings without a closed arithmetic refutation stay UNVERIFIABLE (never falsely labeled PROVED)
        verdict = isVerbatimGrounded ? "UNVERIFIABLE" : "UNVERIFIABLE";
        counterexample = {
            summary: finding.title,
            witness_value: null,
            unit: null,
            expression: null,
        };
    }

    const diagnostic: ContractDiagnostic = {
        id: `CV-SEM-${finding.range.start_offset}-${finding.id}`,
        code,
        category,
        severity: finding.severity,
        title: finding.title,
        message: finding.message,
        exploit_scenario: finding.message,
        suggestion: finding.suggestion,
        excerpt: finding.quote,
        provision_ref: finding.provision_ref ?? null,
        range: finding.range,
        source: "AI",
        verdict,
        counterexample,
        provenance: buildProvenance(model, promptVersion, verdict),
    };

    return { diagnostic, verdict };
}

export function verifyAiProposals(params: {
    content: string;
    model: string;
    promptVersion: string;
    partitions: readonly PartitionRule[];
    findings: readonly ContractFinding[];
}): ConstraintVerificationResult {
    const draft = parseDraftDocument(params.content);
    const verifiedDiagnostics: ContractDiagnostic[] = [];

    const partRes = verifyPartitions(
        draft,
        params.partitions,
        params.model,
        params.promptVersion,
        verifiedDiagnostics,
    );

    let provedCount = partRes.proved;
    let refutedCount = partRes.refuted;
    let unverifiableCount = 0;

    for (const finding of params.findings) {
        const res = verifyDeonticOrSemanticFinding(draft, finding, params.model, params.promptVersion);
        verifiedDiagnostics.push(res.diagnostic);
        if (res.verdict === "PROVED") {
            provedCount += 1;
        } else if (res.verdict === "REFUTED") {
            refutedCount += 1;
        } else {
            unverifiableCount += 1;
        }
    }

    return {
        verifiedDiagnostics,
        provedCount,
        refutedCount,
        unverifiableCount,
    };
}
