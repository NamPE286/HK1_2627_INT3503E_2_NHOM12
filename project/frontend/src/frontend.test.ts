import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import worker from "./index";

describe("lexide-soa-frontend", () => {
    test("serves /config.json with API_BASE_URL and index.html has zero Lean wording", async () => {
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

        const html = readFileSync(join(import.meta.dir, "../public/index.html"), "utf8");
        expect(html).toContain("LexIDE SOA Linter");
        expect(html).not.toMatch(/\blean\b/i);
    });
});
