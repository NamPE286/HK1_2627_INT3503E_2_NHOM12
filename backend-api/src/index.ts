import { createApp } from "./app.js";
import { createEphemeralStore } from "./cache/ephemeral-store.js";
import { loadConfig } from "./config.js";
import { createPgDb } from "./db/client.js";
import { configureLogger, log } from "./lib/logger.js";

const config = loadConfig();
configureLogger(config.LOG_LEVEL);

const { db, close: closeDb } = createPgDb(config.DATABASE_URL);
const ephemeralStore = createEphemeralStore(config.REDIS_URL);
const app = createApp({ db, config, ephemeralStore }).listen(config.PORT);

log("info", "server_started", {
  url: `http://localhost:${config.PORT}`,
  cache: ephemeralStore.kind,
  docs: "/docs",
  openapi: "/api/v1/openapi.json",
});

const shutdown = async () => {
  await app.stop();
  await ephemeralStore.close();
  await closeDb();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
