import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { loadConfig } from "../config.js";
import { createDb, type Database } from "./client.js";

// Pasta drizzle/ na raiz do projeto, válida tanto em src/ (tsx) quanto em dist/ (build).
const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

export async function runMigrations(db: Database): Promise<void> {
  await migrate(db, { migrationsFolder });
}

// Execução direta: npm run db:migrate
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { db, close } = createDb(loadConfig().DATABASE_URL);
  try {
    await runMigrations(db);
    console.log("Migrações aplicadas.");
  } finally {
    await close();
  }
}
