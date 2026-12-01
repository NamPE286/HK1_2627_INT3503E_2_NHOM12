export interface Env {
    API_BASE_URL?: string;
    ASSETS: Fetcher;
}

export default {
    async fetch(request: Request, env: Env): Promise<Response> {
        const url = new URL(request.url);
        if (url.pathname === "/config.json") {
            return new Response(
                JSON.stringify({
                    api_base_url: env.API_BASE_URL ?? "http://localhost:8080",
                }),
                {
                    status: 200,
                    headers: {
                        "content-type": "application/json; charset=utf-8",
                        "cache-control": "no-store",
                    },
                },
            );
        }

        return env.ASSETS.fetch(request);
    },
};
