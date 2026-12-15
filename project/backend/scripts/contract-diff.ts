// Breaking-change gate: bun scripts/contract-diff.ts <old.yaml> <new.yaml> [--demo-v2]
import yaml from "js-yaml";
import { readFileSync } from "node:fs";

const [a, b] = process.argv.slice(2).filter((x) => !x.startsWith("--")).map((f) => yaml.load(readFileSync(f, "utf8")) as any);
if (process.argv.includes("--demo-v2")) { // v2 scenario: Document.content moves to GET /documents/{id}/content
    const d = b.components.schemas.Document;
    delete d.properties.content;
    d.required = d.required.filter((r: string) => r !== "content");
}
const out: string[] = [];
for (const [p, ops] of Object.entries<any>(a.paths))
    for (const m of ["get", "post", "put", "patch", "delete"])
        if (ops[m] && !b.paths[p]?.[m]) out.push(`${m.toUpperCase()} ${p}: operation removed`);
for (const [n, s] of Object.entries<any>(a.components.schemas)) {
    const t = b.components.schemas[n];
    if (!t) { out.push(`${n}: schema removed`); continue; }
    for (const [k, v] of Object.entries<any>(s.properties ?? {})) {
        const w = t.properties?.[k];
        if (!w) out.push(`${n}.${k}: field removed`);
        else if (JSON.stringify(v.type) !== JSON.stringify(w.type)) out.push(`${n}.${k}: type ${v.type} → ${w.type}`);
        else if (v.enum && v.enum.some((e: unknown) => !w.enum?.includes(e))) out.push(`${n}.${k}: enum value removed`);
    }
    for (const r of t.required ?? []) if (!s.required?.includes(r)) out.push(`${n}.${r}: became required`);
}
console.log(out.length ? out.map((l) => `✗ BREAKING ${l}`).join("\n") : "✓ No breaking changes (safe as v1.x minor/patch)");
process.exit(out.length ? 1 : 0);
