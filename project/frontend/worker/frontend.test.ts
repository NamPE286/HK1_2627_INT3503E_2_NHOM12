import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import worker from "./index";

function walkSourceFiles(dir: string): string[] {
    const results: string[] = [];
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
            results.push(...walkSourceFiles(full));
        } else if (full.endsWith(".svelte") || full.endsWith(".ts")) {
            results.push(full);
        }
    }
    return results;
}

describe("lexide-soa-frontend", () => {
    test("serves /config.json with configured API_BASE_URL", async () => {
        const res = await worker.fetch(new Request("http://frontend.local/config.json"), {
            API_BASE_URL: "https://lexide-soa-gateway.example.workers.dev",
            ASSETS: {
                async fetch() {
                    return new Response("not-called", { status: 404 });
                },
            } as unknown as Fetcher,
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { api_base_url: string };
        expect(body.api_base_url).toBe("https://lexide-soa-gateway.example.workers.dev");
    });

    test("serves /config.json with default API_BASE_URL when unset", async () => {
        const res = await worker.fetch(new Request("http://frontend.local/config.json"), {
            ASSETS: {
                async fetch() {
                    return new Response("not-called", { status: 404 });
                },
            } as unknown as Fetcher,
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { api_base_url: string };
        expect(body.api_base_url).toBe("http://localhost:8080");
    });

    test("passes non-config requests through to ASSETS.fetch", async () => {
        let calledUrl = "";
        const res = await worker.fetch(new Request("http://frontend.local/index.html"), {
            ASSETS: {
                async fetch(req: Request) {
                    calledUrl = req.url;
                    return new Response("<html>ok</html>", { status: 200 });
                },
            } as unknown as Fetcher,
        });
        expect(res.status).toBe(200);
        expect(calledUrl).toBe("http://frontend.local/index.html");
        expect(await res.text()).toBe("<html>ok</html>");
    });

    test("src/**/*.{svelte,ts} has zero literal lean wording", () => {
        const files = walkSourceFiles(join(import.meta.dir, "../src"));
        expect(files.length).toBeGreaterThan(0);
        for (const file of files) {
            const content = readFileSync(file, "utf8");
            expect(content).not.toMatch(/\blean\b/i);
        }
    });
});
