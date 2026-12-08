import { Hono } from "hono";
import { AuthController } from "../controllers/auth.controller";
import { requireAuth } from "../middlewares/guards";
import { validate } from "../middlewares/validate";
import type { AppEnv } from "../types";
import { loginSchema, logoutSchema, refreshSchema, registerSchema } from "../validators/auth.validator";

export function createAuthRoutes(): Hono<AppEnv> {
    const app = new Hono<AppEnv>();

    app.get("/.well-known/jwks.json", (c) => AuthController.getJwks(c));
    app.post("/api/v1/auth/register", validate("json", registerSchema), (c) =>
        AuthController.register(c, c.req.valid("json")),
    );
    app.post("/api/v1/auth/login", validate("json", loginSchema), (c) =>
        AuthController.login(c, c.req.valid("json")),
    );
    app.post("/api/v1/auth/refresh", validate("json", refreshSchema), (c) =>
        AuthController.refresh(c, c.req.valid("json")),
    );
    app.post("/api/v1/auth/logout", validate("json", logoutSchema), (c) =>
        AuthController.logout(c, c.req.valid("json")),
    );
    app.get("/api/v1/auth/me", requireAuth, (c) => AuthController.me(c));

    return app;
}
