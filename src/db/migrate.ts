import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { linkLegacyNeighborhoods } from "../catalog/neighborhoods.js";
import { linkLegacyCities } from "../catalog/places.js";
import { loadConfig } from "../config.js";
import {
  adoptLegacyConnections,
  purgeRevokedConnectionTokens,
} from "../marketplace/credentials.js";
import { markCatalogReset } from "../marketplace/notice-marks.js";
import { loadDefaultState } from "../site/settings.js";
import { createDb, type Database } from "./client.js";

// Pasta drizzle/ na raiz do projeto, válida tanto em src/ (tsx) quanto em dist/ (build).
const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

export interface MigrationOptions {
  /**
   * MARKETPLACE_URL: dá a origem da conexão por redirecionamento (#206, retirada
   * na #333) quando ela vira conexão migrada (#331).
   */
  marketplaceUrl?: string | null;
  /**
   * IDENTITY_PROVIDER_URL: a origem da conexão da #206 quando MARKETPLACE_URL
   * está vazia. Antes da #330, as duas eram o mesmo serviço, e a documentação
   * manda passar o valor de uma para a outra (#350). Sem nenhuma das duas, a
   * conexão espera uma inicialização com o endereço.
   */
  identityProviderUrl?: string | null;
  /** Aplica as migrações; só os testes trocam o migrador do Drizzle. */
  migrator?: (db: Database) => Promise<void>;
}

/**
 * Aplica as migrações pendentes e liga os imóveis antigos ao município da
 * lista do IBGE (#163) e ao bairro da lista do dono (#176). Depois, converte a
 * chave do marketplace de antes da #331 em conexão migrada. As ligações e a
 * conversão só mexem no que ainda está pendente, então rodar de novo não muda nada.
 * Por fim, apaga o connection_token das conexões já revogadas (#383).
 */
export async function runMigrations(db: Database, options: MigrationOptions = {}): Promise<void> {
  const before = await appliedMigrations(db);
  await (options.migrator ?? ((target) => migrate(target, { migrationsFolder })))(db);
  // Uma migração pode mudar o que o feed do marketplace mostra sem mudar a data
  // das ofertas: as conexões com aviso recebem um catalog.reset (#375). Fora
  // de um POST do painel, a marcação também marca a pendência.
  try {
    if ((await appliedMigrations(db)) > before) await markCatalogReset(db);
  } catch (error) {
    console.warn("Não foi possível marcar o aviso de mudança ao marketplace:", error);
  }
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
  // Sem a conversão, a chave antiga continua lendo o feed: só a tela a mostra
  // como manual sem nome. A próxima inicialização tenta de novo.
  try {
    await adoptLegacyConnections(db, options.marketplaceUrl || options.identityProviderUrl || null);
  } catch (error) {
    console.warn("Não foi possível converter a conexão antiga com o marketplace:", error);
  }
  // A conexão revogada não usa mais o connection_token (#383): as linhas
  // revogadas antes da correção perdem o token. Sem migração SQL, para não
  // mandar um catalog.reset que não muda o feed. Repete na próxima inicialização.
  try {
    await purgeRevokedConnectionTokens(db);
  } catch (error) {
    console.warn("Não foi possível apagar o token das conexões revogadas:", error);
  }
}

/** Migrações já aplicadas pelo Drizzle; 0 no banco novo, sem a tabela de controle. */
async function appliedMigrations(db: Database): Promise<number> {
  try {
    const [rows] = (await db.execute(
      sql`select count(*) as total from __drizzle_migrations`,
    )) as unknown as [{ total: number | string }[]];
    return Number(rows[0]?.total ?? 0);
  } catch {
    return 0;
  }
}

// Execução direta: npm run db:migrate. Sem top-level await, porque o carregador do
// Node.js gerenciado da hospedagem importa a aplicação com require().
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const config = loadConfig();
  const { db, close } = createDb(config.DATABASE_URL);
  runMigrations(db, {
    marketplaceUrl: config.MARKETPLACE_URL,
    identityProviderUrl: config.IDENTITY_PROVIDER_URL,
  })
    .then(() => console.log("Migrações aplicadas."))
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => close());
}
