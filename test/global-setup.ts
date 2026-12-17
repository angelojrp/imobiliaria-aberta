import { createDb } from "../src/db/client.js";
import { runMigrations } from "../src/db/migrate.js";
import { testDatabaseUrl } from "./helpers.js";
import { ensureTestBucket } from "./s3-helpers.js";

export default async function setup(): Promise<void> {
  // Bucket do serviço compatível com S3 local (#448), para os testes de MEDIA_STORAGE=s3.
  await ensureTestBucket();
  const { db, close } = createDb(testDatabaseUrl());
  try {
    await runMigrations(db);
  } finally {
    await close();
  }
}
