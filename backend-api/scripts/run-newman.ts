/** Chạy Postman/Newman collection: tái sử dụng server đang chạy hoặc tự khởi chạy test app tạm thời. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
// @ts-expect-error newman does not bundle TypeScript declarations
import newman from "newman";
import { makeTestApp } from "../test/helpers.js";

type PostmanEnvFile = {
  values: Array<{ key: string; value: string; enabled?: boolean; type?: string }>;
  [k: string]: unknown;
};

type NewmanRunSummary = {
  run: {
    failures: Array<{ error?: { message?: string } }>;
  };
};

async function isHealthy(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch {
    return false;
  }
}

const DEFAULT_BASE_URL = "http://127.0.0.1:8000";
const collectionPath = fileURLToPath(
  new URL("../postman/leximpact.postman_collection.json", import.meta.url),
);
const environmentPath = fileURLToPath(
  new URL("../postman/local.postman_environment.json", import.meta.url),
);

let baseUrl = process.env.NEWMAN_BASE_URL?.replace(/\/$/, "");
let cleanup: (() => Promise<void>) | undefined;

if (!baseUrl) {
  if (await isHealthy(DEFAULT_BASE_URL)) {
    baseUrl = DEFAULT_BASE_URL;
    console.log(`newman: using running server at ${baseUrl}`);
  } else {
    const testApp = await makeTestApp({ BOOTSTRAP_ADMIN_EMAIL: "admin@leximpact.local" });
    testApp.app.listen({ hostname: "127.0.0.1", port: 0 });
    const port = testApp.app.server?.port;
    if (!port) {
      await testApp.close();
      throw new Error("Failed to bind ephemeral server for Newman");
    }
    baseUrl = `http://127.0.0.1:${port}`;
    console.log(`newman: started ephemeral test server at ${baseUrl}`);
    cleanup = async () => {
      await testApp.app.stop(true);
      await testApp.close();
    };
  }
} else {
  console.log(`newman: using NEWMAN_BASE_URL=${baseUrl}`);
}

const environment = JSON.parse(readFileSync(environmentPath, "utf8")) as PostmanEnvFile;
environment.values = environment.values.map((entry) =>
  entry.key === "base_url" ? { ...entry, value: baseUrl } : entry,
);

let exitCode = 0;
try {
  const summary = await new Promise<NewmanRunSummary>((resolve, reject) => {
    newman.run(
      {
        collection: collectionPath,
        environment,
        envVar: [{ key: "base_url", value: baseUrl }],
        reporters: "cli",
      },
      (err: Error | null, result: NewmanRunSummary) => {
        if (err) reject(err);
        else resolve(result);
      },
    );
  });

  if (summary.run.failures.length > 0) {
    exitCode = 1;
  }
} finally {
  if (cleanup) {
    await cleanup();
  }
}

process.exit(exitCode);
