// Closed-model load generator: bun load.ts <base> <scenario> <vus> <seconds> [label]
// Each VU loops request→response with no think time; prints p50/p95/p99, req/s, error rate; appends JSONL.
import { appendFileSync } from "node:fs";

const [BASE = "http://127.0.0.1:8090", SC = "read", V = "10", S = "30", LABEL = SC] = process.argv.slice(2);
const OUT = `${import.meta.dir}/../../docs/evidence/week15/perf-results.jsonl`;
const PW = "load-test-password";
const j = (method: string, body: unknown, h: Record<string, string> = {}) =>
    ({ method, headers: { "content-type": "application/json", ...h }, body: JSON.stringify(body) });
const call = (p: string, init?: RequestInit) => fetch(BASE + p, init);

// ~64 KB Vietnamese legal text (Chương / Điều / Khoản / Điểm)
const text = (i: number) => Array.from({ length: 60 }, (_, d) =>
    `Điều ${d + 1}. Quy định ${i}\n` + [1, 2, 3].map((k) => `${k}. ${"Cơ quan, tổ chức, cá nhân thực hiện đúng quy định. ".repeat(6)}`).join("\n") + "\na) Điểm a;\nb) Điểm b.").join("\n");

const email = `load-${Date.now()}@t.vn`;
await call("/api/v1/auth/register", j("POST", { email, password: PW, full_name: "L" }));
const { access_token } = (await (await call("/api/v1/auth/login", j("POST", { email, password: PW }))).json()) as { access_token: string };
const auth = { authorization: `Bearer ${access_token}` };
const { id: ws } = (await (await call("/api/v1/workspaces", j("POST", { name: "L" }, auth))).json()) as { id: string };
const h = { ...auth, "x-workspace-id": ws };
const ids: string[] = [];
if (!["login", "burst"].includes(SC))
    for (let i = 0; i < 50; i++) ids.push(((await (await call("/api/v1/documents", j("POST", { title: `S${i}`, kind: "CORPUS", content: text(i) }, h))).json()) as { id: string }).id);
const any = () => ids[Math.floor(Math.random() * ids.length)];

const ops: Record<string, () => Promise<Response>> = {
    list: () => call("/api/v1/documents?limit=50", { headers: h }),
    get: () => call(`/api/v1/documents/${any()}`, { headers: h }),
    outline: () => call(`/api/v1/documents/${any()}/outline`, { headers: h }),
    create: () => call("/api/v1/documents", j("POST", { title: "N", kind: "DRAFT", content: "Điều 1. Mới." }, h)),
    update: () => call(`/api/v1/documents/${any()}`, j("PUT", { title: `U${Math.random()}` }, h)),
    login: () => call("/api/v1/auth/login", j("POST", { email, password: PW })),
    burst: () => call("/api/v1/auth/me", { headers: auth }),
};
const mixes: Record<string, string[]> = { // 10 slots = weights
    read: ["list", "list", "list", "list", "list", "list", "list", "get", "get", "outline"],
    list: ["list"], write: ["create", "update"], login: ["login"], burst: ["burst"],
    mixed: ["list", "list", "list", "list", "list", "get", "get", "outline", "create", "update"],
};

const samples: { op: string; ms: number; st: number }[] = [];
const end = performance.now() + +S * 1000, t0 = performance.now();
await Promise.all(Array.from({ length: +V }, async () => {
    while (performance.now() < end) {
        const op = mixes[SC]![Math.floor(Math.random() * mixes[SC]!.length)]!;
        const t = performance.now();
        const st = await ops[op]!().then(async (r) => (await r.arrayBuffer(), r.status), () => 0);
        samples.push({ op, ms: performance.now() - t, st });
    }
}));

const pct = (xs: number[], p: number) => +xs[Math.min(xs.length - 1, Math.ceil((p / 100) * xs.length) - 1)]!.toFixed(1);
const lat = samples.map((s) => s.ms).sort((a, b) => a - b);
const expected = (st: number) => st < 400 || st === 409 || (SC === "burst" && st === 429); // 409/429 = API working as designed
const status = samples.reduce<Record<number, number>>((m, s) => ((m[s.st] = (m[s.st] ?? 0) + 1), m), {});
const r = {
    ts: new Date().toISOString(), label: LABEL, scenario: SC, vus: +V, duration_s: +S, requests: samples.length,
    rps: +(samples.length / ((performance.now() - t0) / 1000)).toFixed(1),
    p50_ms: pct(lat, 50), p95_ms: pct(lat, 95), p99_ms: pct(lat, 99),
    error_rate_pct: +((samples.filter((s) => !expected(s.st)).length / samples.length) * 100).toFixed(2), status,
};
console.log(`\n▶ ${LABEL}  VUs=${V} ${S}s  requests=${r.requests}  ${r.rps} req/s  errors=${r.error_rate_pct}%  ${JSON.stringify(status)}`);
console.log(`  p50=${r.p50_ms}ms  p95=${r.p95_ms}ms  p99=${r.p99_ms}ms`);
for (const op of new Set(samples.map((s) => s.op))) {
    const xs = samples.filter((s) => s.op === op).map((s) => s.ms).sort((a, b) => a - b);
    console.log(`    ${op.padEnd(8)} n=${String(xs.length).padStart(6)}  p50=${pct(xs, 50)}ms  p95=${pct(xs, 95)}ms`);
}
appendFileSync(OUT, JSON.stringify(r) + "\n");
