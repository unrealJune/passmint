import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { migrate, openDb } from "./db/index.js";
import { log } from "./lib/log.js";
import { loadSigner } from "./passes/signer.js";
import { Services } from "./services.js";
import { openStore } from "./storage.js";

const config = loadConfig();
const signer = loadSigner(config.signing);
const db = await openDb(config.databaseUrl, config.dataDir);
await migrate(db);
const services = new Services({ config, db, store: openStore(config.storage), signer });

const webDist = process.env.WEB_DIST ?? fileURLToPath(new URL("../web/dist", import.meta.url));
const app = createApp({ services, webDist });

const server = app.listen(config.port, () => {
  log.info(
    {
      port: config.port,
      url: config.publicUrl,
      passTypeId: signer.passTypeId,
      certExpires: signer.notAfter,
    },
    "passmint listening",
  );
});

const cleanup = setInterval(
  () => {
    services.cleanup().catch((err) => log.error({ err }, "cleanup failed"));
  },
  15 * 60 * 1000,
);

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    log.info({ signal }, "shutting down");
    clearInterval(cleanup);
    server.close(() => {
      db.close().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
