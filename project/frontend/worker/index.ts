export interface Env {
    API_BASE_URL?: string;
    ASSETS: Fetcher;
}

export default {
    async fetch(request: Request, env: Env): Promise<Response> {
        if (new URL(request.url).pathname === "/config.json") {
            return Response.json(
                { api_base_url: env.API_BASE_URL ?? "http://localhost:8080" },
                { headers: { "cache-control": "no-store" } },
            );
        }

        return env.ASSETS.fetch(request);
    },
};
