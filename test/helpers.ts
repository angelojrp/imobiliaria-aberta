import { buildApp } from "../src/app.js";
import { type Config, loadConfig } from "../src/config.js";
import { createDb } from "../src/db/client.js";

export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("Defina TEST_DATABASE_URL (veja .env.example).");
  return url;
}

export async function createTestApp(overrides: Partial<Record<keyof Config, string>> = {}) {
  const config = loadConfig({
    ...process.env,
    DATABASE_URL: testDatabaseUrl(),
    LOG_LEVEL: "silent",
    ...overrides,
  });
  const { db, close } = createDb(config.DATABASE_URL);
  const app = await buildApp({ config, db });
  app.addHook("onClose", async () => close());
  return { app, db };
}
