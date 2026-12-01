import { Hono } from "hono";
import { SystemController } from "../controllers/system.controller";
import type { AppEnv } from "../types";

export function createSystemRoutes(): Hono<AppEnv> {
    const app = new Hono<AppEnv>();

    app.get("/", (c) => SystemController.root(c));
    app.get("/healthz", (c) => SystemController.healthz(c));
    app.get("/ready", (c) => SystemController.ready(c));

    return app;
}
