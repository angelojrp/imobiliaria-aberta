import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";

const config = loadConfig();
const { db, close } = createDb(config.DATABASE_URL);

// Hospedagem compartilhada pode não oferecer terminal: as migrações rodam na inicialização.
if (config.MIGRATE_ON_START) {
  await runMigrations(db);
}

const app = await buildApp({ config, db });
app.addHook("onClose", async () => close());

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    app.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}

await app.listen({ host: config.HOST, port: config.PORT });
