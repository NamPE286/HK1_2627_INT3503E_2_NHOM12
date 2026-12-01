import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import { AuthController } from "../controllers/auth.controller";
import { requireAuth } from "../middlewares/guards";
import type { AppEnv } from "../types";
import { loginSchema, logoutSchema, refreshSchema, registerSchema } from "../validators/auth.validator";
import { zodErrorHook } from "../views/problem.view";

export function createAuthRoutes(): Hono<AppEnv> {
    const app = new Hono<AppEnv>();

    app.get("/.well-known/jwks.json", (c) => AuthController.getJwks(c));
    app.post("/api/v1/auth/register", zValidator("json", registerSchema, zodErrorHook), (c) =>
        AuthController.register(c, c.req.valid("json")),
    );
    app.post("/api/v1/auth/login", zValidator("json", loginSchema, zodErrorHook), (c) =>
        AuthController.login(c, c.req.valid("json")),
    );
    app.post("/api/v1/auth/refresh", zValidator("json", refreshSchema, zodErrorHook), (c) =>
        AuthController.refresh(c, c.req.valid("json")),
    );
    app.post("/api/v1/auth/logout", zValidator("json", logoutSchema, zodErrorHook), (c) =>
        AuthController.logout(c, c.req.valid("json")),
    );
    app.get("/api/v1/auth/me", requireAuth, (c) => AuthController.me(c));

    return app;
}
