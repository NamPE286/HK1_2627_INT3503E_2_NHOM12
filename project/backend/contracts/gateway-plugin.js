module.exports = {
    id: "gateway",
    decorators: {
        oas3: {
            "normalize-gateway-root": () => ({
                Root: {
                    leave(root) {
                        if (!root.paths || !root.paths["/api/v1/documents"]) {
                            return;
                        }
                        root.servers = [
                            {
                                url: "http://localhost:8080",
                                description: "Local Wrangler Multi-Worker API Gateway",
                            },
                        ];
                        root.security = [{ BearerAuth: [] }];
                        if (Array.isArray(root.tags)) {
                            root.tags = root.tags.filter((t) => t.name !== "Internal");
                        }
                        if (root.paths) {
                            for (const [pathKey, pathItem] of Object.entries(root.paths)) {
                                const ops = ["get", "post", "put", "patch", "delete", "options", "head"];
                                const hasOp = ops.some((m) => pathItem && pathItem[m]);
                                if (!hasOp || pathKey.startsWith("/internal/")) {
                                    delete root.paths[pathKey];
                                }
                            }
                        }
                    },
                },
            }),
        },
    },
};
