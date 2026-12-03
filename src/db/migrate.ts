import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { linkLegacyNeighborhoods } from "../catalog/neighborhoods.js";
import { linkLegacyCities } from "../catalog/places.js";
import { loadConfig } from "../config.js";
import { loadDefaultState } from "../site/settings.js";
import { createDb, type Database } from "./client.js";

// Pasta drizzle/ na raiz do projeto, válida tanto em src/ (tsx) quanto em dist/ (build).
const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

/**
 * Aplica as migrações pendentes e liga os imóveis antigos ao município da
 * lista do IBGE (#163) e ao bairro da lista do dono (#176). As ligações só
 * mexem no que ainda está pendente, então rodar de novo não muda nada.
 */
export async function runMigrations(db: Database): Promise<void> {
  await migrate(db, { migrationsFolder });
  // Ligação best-effort: o esquema já está atualizado, então uma falha aqui não
  // pode derrubar o site em modo de manutenção. Ela roda de novo na próxima
  // inicialização e quando o dono salva a UF padrão.
  try {
    await linkLegacyCities(db, await loadDefaultState(db));
  } catch (error) {
    console.warn("Não foi possível ligar os imóveis antigos aos municípios do IBGE:", error);
  }
  // Depois dos municípios: só o imóvel com município confirmado tem o bairro ligado.
  try {
    await linkLegacyNeighborhoods(db);
  } catch (error) {
    console.warn("Não foi possível levar os bairros antigos para a lista de bairros:", error);
  }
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
