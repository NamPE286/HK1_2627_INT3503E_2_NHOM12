import type { EphemeralStore } from "./cache/ephemeral-store.js";
import type { Config } from "./config.js";
import type { Db } from "./db/client.js";

/** Phụ thuộc được inject vào app (DB + Redis/RAM store thật khi chạy; PGlite + RAM store khi test). */
export interface AppDeps {
  db: Db;
  config: Config;
  ephemeralStore: EphemeralStore;
}
