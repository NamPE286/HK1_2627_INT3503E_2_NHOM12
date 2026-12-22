import { describe, expect, test } from "bun:test";
import worker from "./index";

describe("lexide-frontend", () => {
    test("serves /config.json with configured API_BASE_URL", async () => {
        const res = await worker.fetch(new Request("http://frontend.local/config.json"), {
            API_BASE_URL: "https://lexide-backend.example.workers.dev",
            ASSETS: {
                async fetch() {
                    return new Response("not-called", { status: 404 });
                },
            } as unknown as Fetcher,
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { api_base_url: string };
        expect(body.api_base_url).toBe("https://lexide-backend.example.workers.dev");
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
});
