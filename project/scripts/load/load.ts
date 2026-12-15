/**
 * LexIDE closed-model load generator (zero dependencies, Bun).
 *
 *   bun project/scripts/load/load.ts --base http://127.0.0.1:8090 --scenario read --vus 50 --duration 30
 *
 * Each virtual user (VU) loops: pick a request from the scenario mix → await response → repeat
 * (no think time), for --duration seconds. Records per-request latency and status, then prints
 * p50/p95/p99, throughput (req/s) and error rate, and appends a JSON line to --out.
 *
 * Scenarios
 *   read    70% GET /documents (list) · 20% GET /documents/{id} · 10% GET /documents/{id}/outline
 *   list    100% GET /documents?limit=50  (used for the before/after bottleneck experiment)
 *   write   50% POST /documents · 50% PUT /documents/{id}
 *   mixed   80% read mix · 20% write mix
 *   login   100% POST /auth/login  (PBKDF2 100k iterations — CPU-bound by design)
 *   burst   single fixed key, counts 2xx vs 429 to demonstrate the rate limiter
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i]!.replace(/^--/, ""), process.argv[i + 1] ?? "");
const BASE = (args.get("base") ?? "http://127.0.0.1:8090").replace(/\/+$/, "");
const SCENARIO = args.get("scenario") ?? "read";
const VUS = Number(args.get("vus") ?? 10);
const DURATION_S = Number(args.get("duration") ?? 30);
const SEED_DOCS = Number(args.get("seed-docs") ?? 50);
const DOC_KB = Number(args.get("doc-kb") ?? 64);
const LABEL = args.get("label") ?? "";
const OUT = args.get("out") ?? "";
const PASSWORD = "load-test-password";

type Sample = { ms: number; status: number; op: string };

async function call(path: string, init: RequestInit = {}): Promise<Response> {
    return fetch(BASE + path, init);
}

function legalText(kb: number, seed: number): string {
    const parts: string[] = [];
    let size = 0;
    for (let chuong = 1; size < kb * 1024; chuong++) {
        parts.push(`Chương ${chuong}. QUY ĐỊNH CHUNG ${seed}`);
        for (let dieu = 1; dieu <= 10 && size < kb * 1024; dieu++) {
            parts.push(`Điều ${chuong * 10 + dieu}. Phạm vi điều chỉnh của văn bản số ${seed}`);
            for (let khoan = 1; khoan <= 3; khoan++) {
                const line = `${khoan}. Cơ quan, tổ chức, cá nhân có trách nhiệm thực hiện đúng quy định tại Điều này và các văn bản hướng dẫn thi hành.`;
                parts.push(line);
                size += line.length * 1.2;
            }
            parts.push("a) Trường hợp áp dụng thứ nhất;", "b) Trường hợp áp dụng thứ hai.");
        }
    }
    return parts.join("\n");
}

async function setup() {
    const email = `load-${Date.now()}-${Math.floor(Math.random() * 1e6)}@lexide.test`;
    const reg = await call("/api/v1/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password: PASSWORD, full_name: "Load tester" }),
    });
    if (reg.status !== 201) throw new Error(`register failed: ${reg.status} ${await reg.text()}`);
    const login = await call("/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password: PASSWORD }),
    });
    const { access_token } = (await login.json()) as { access_token: string };
    const auth = `Bearer ${access_token}`;
    const ws = await call("/api/v1/workspaces", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: auth },
        body: JSON.stringify({ name: "Load workspace" }),
    });
    const workspaceId = ((await ws.json()) as { id: string }).id;
    const headers = { authorization: auth, "x-workspace-id": workspaceId };
    const docIds: string[] = [];
    if (SCENARIO !== "login" && SCENARIO !== "burst") {
        for (let i = 0; i < SEED_DOCS; i++) {
            const res = await call("/api/v1/documents", {
                method: "POST",
                headers: { ...headers, "content-type": "application/json" },
                body: JSON.stringify({ title: `Seed ${i}`, kind: "CORPUS", content: legalText(DOC_KB, i) }),
            });
            if (res.status !== 201) throw new Error(`seed failed: ${res.status} ${await res.text()}`);
            docIds.push(((await res.json()) as { id: string }).id);
        }
    }
    return { email, headers, docIds };
}

function pick<T>(xs: T[]): T {
    return xs[Math.floor(Math.random() * xs.length)]!;
}

type Ctx = Awaited<ReturnType<typeof setup>>;
type Op = { name: string; run: (ctx: Ctx, vu: number, n: number) => Promise<Response> };

const ops: Record<string, Op> = {
    list: { name: "GET /documents", run: (c) => call("/api/v1/documents?limit=50", { headers: c.headers }) },
    get: { name: "GET /documents/{id}", run: (c) => call(`/api/v1/documents/${pick(c.docIds)}`, { headers: c.headers }) },
    outline: { name: "GET /documents/{id}/outline", run: (c) => call(`/api/v1/documents/${pick(c.docIds)}/outline`, { headers: c.headers }) },
    create: {
        name: "POST /documents",
        run: (c, vu, n) => call("/api/v1/documents", {
            method: "POST",
            headers: { ...c.headers, "content-type": "application/json" },
            body: JSON.stringify({ title: `VU${vu}-${n}`, kind: "DRAFT", content: "Điều 1. Nội dung tạo khi load test.\n1. Khoản một." }),
        }),
    },
    update: {
        name: "PUT /documents/{id}",
        run: (c, vu, n) => call(`/api/v1/documents/${pick(c.docIds)}`, {
            method: "PUT",
            headers: { ...c.headers, "content-type": "application/json" },
            body: JSON.stringify({ title: `Updated by VU${vu} #${n}` }),
        }),
    },
    login: {
        name: "POST /auth/login",
        run: (c) => call("/api/v1/auth/login", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email: c.email, password: PASSWORD }),
        }),
    },
    burst: { name: "GET /auth/me", run: (c) => call("/api/v1/auth/me", { headers: { authorization: c.headers.authorization } }) },
};

const mixes: Record<string, [string, number][]> = {
    read: [["list", 70], ["get", 20], ["outline", 10]],
    list: [["list", 100]],
    write: [["create", 50], ["update", 50]],
    mixed: [["list", 56], ["get", 16], ["outline", 8], ["create", 10], ["update", 10]],
    login: [["login", 100]],
    burst: [["burst", 100]],
};

function chooseOp(mix: [string, number][]): Op {
    let r = Math.random() * 100;
    for (const [k, w] of mix) {
        if ((r -= w) < 0) return ops[k]!;
    }
    return ops[mix[0]![0]]!;
}

function pct(sorted: number[], p: number): number {
    if (sorted.length === 0) return 0;
    return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
}

async function main() {
    const mix = mixes[SCENARIO];
    if (!mix) throw new Error(`unknown scenario ${SCENARIO}`);
    const ctx = await setup();
    const samples: Sample[] = [];
    const deadline = performance.now() + DURATION_S * 1000;
    const started = performance.now();

    await Promise.all(Array.from({ length: VUS }, async (_, vu) => {
        let n = 0;
        while (performance.now() < deadline) {
            const op = chooseOp(mix);
            const t0 = performance.now();
            let status = 0;
            try {
                const res = await op.run(ctx, vu, n++);
                await res.arrayBuffer();
                status = res.status;
            } catch {
                status = 0;
            }
            samples.push({ ms: performance.now() - t0, status, op: op.name });
        }
    }));
    const elapsed = (performance.now() - started) / 1000;

    const lat = samples.map((s) => s.ms).sort((a, b) => a - b);
    // Errors = network failures, 5xx, and unexpected 4xx. 409 EDIT_CONFLICT (two VUs editing the same
    // document) and 429 in the burst scenario are the API working as designed and are reported separately.
    const expected4xx = (st: number) => st === 409 || (SCENARIO === "burst" && st === 429);
    const errors = samples.filter((s) => s.status === 0 || s.status >= 500 || (s.status >= 400 && !expected4xx(s.status))).length;
    const conflicts = samples.filter((s) => s.status === 409).length;
    const byStatus: Record<string, number> = {};
    for (const s of samples) byStatus[s.status] = (byStatus[s.status] ?? 0) + 1;
    const byOp: Record<string, number[]> = {};
    for (const s of samples) (byOp[s.op] ??= []).push(s.ms);

    const result = {
        label: LABEL, scenario: SCENARIO, vus: VUS, duration_s: DURATION_S, seed_docs: ctx.docIds.length, doc_kb: DOC_KB,
        requests: samples.length, rps: +(samples.length / elapsed).toFixed(1),
        p50_ms: +pct(lat, 50).toFixed(1), p95_ms: +pct(lat, 95).toFixed(1), p99_ms: +pct(lat, 99).toFixed(1), max_ms: +lat.at(-1)!.toFixed(1),
        error_rate_pct: +((errors / samples.length) * 100).toFixed(2),
        conflict_409_pct: +((conflicts / samples.length) * 100).toFixed(2), status: byStatus,
        per_op: Object.fromEntries(Object.entries(byOp).map(([k, v]) => {
            v.sort((a, b) => a - b);
            return [k, { n: v.length, p50: +pct(v, 50).toFixed(1), p95: +pct(v, 95).toFixed(1) }];
        })),
    };

    const pad = (s: string | number, w: number) => String(s).padStart(w);
    console.log(`\n▶ ${LABEL || SCENARIO}  scenario=${SCENARIO}  VUs=${VUS}  duration=${DURATION_S}s  base=${BASE}`);
    console.log(`  requests=${result.requests}  throughput=${result.rps} req/s  error_rate=${result.error_rate_pct}%  409_conflicts=${result.conflict_409_pct}%  status=${JSON.stringify(byStatus)}`);
    console.log(`  latency  p50=${result.p50_ms}ms  p95=${result.p95_ms}ms  p99=${result.p99_ms}ms  max=${result.max_ms}ms`);
    for (const [k, v] of Object.entries(result.per_op)) {
        console.log(`    ${k.padEnd(30)} n=${pad(v.n, 6)}  p50=${pad(v.p50, 7)}ms  p95=${pad(v.p95, 7)}ms`);
    }
    if (OUT) {
        mkdirSync(dirname(OUT), { recursive: true });
        appendFileSync(OUT, JSON.stringify({ ts: new Date().toISOString(), ...result }) + "\n");
    }
}

await main();
