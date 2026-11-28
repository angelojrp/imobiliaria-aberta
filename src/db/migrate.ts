import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { loadConfig } from "../config.js";
import { createDb, type Database } from "./client.js";

// Pasta drizzle/ na raiz do projeto, válida tanto em src/ (tsx) quanto em dist/ (build).
const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

export async function runMigrations(db: Database): Promise<void> {
  await migrate(db, { migrationsFolder });
}

// Execução direta: npm run db:migrate. Sem top-level await, porque o carregador do
// Node.js gerenciado da hospedagem importa a aplicação com require().
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { db, close } = createDb(loadConfig().DATABASE_URL);
  runMigrations(db)
    .then(() => console.log("Migrações aplicadas."))
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => close());
}
