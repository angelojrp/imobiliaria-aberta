import { createDb } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { testDatabaseUrl } from "./helpers.js";

export default async function setup(): Promise<void> {
  const { db, close } = createDb(testDatabaseUrl());
  try {
    await runMigrations(db);
  } finally {
    await close();
  }
}
