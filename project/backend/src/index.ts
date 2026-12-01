import { createApp } from "./app";

export { createApp } from "./app";
export type { AppEnv, AppVars, Env, VerifiedJwtClaims } from "./types";

const app = createApp();

export default {
    fetch: app.fetch,
};
