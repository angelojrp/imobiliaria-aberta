import { fileURLToPath } from "node:url";
import { count } from "drizzle-orm";
import { loadConfig } from "../config.js";
import { createDb, type Database } from "../db/client.js";
import { properties } from "../db/schema.js";
import { lockDestinations } from "../destinations/selection.js";
import { createStorage, type MediaStorage } from "../media/storage.js";
import type { ExportData } from "../portability/format.js";
import { importPackage } from "../portability/import.js";
import { addDemoCity, demoPackage, readDemoFiles } from "./restore.js";

/**
 * Carga da instalação de teste do piloto da busca por agentes (#296, ADR-017
 * §7): uma instalação comum, sem DEMO_MODE, com os mesmos dados fictícios do
 * pacote demo/ e só as ofertas escolhidas marcadas para os marketplaces.
 *
 *   node --env-file=<arquivo de variáveis do site> dist/demo/pilot.js --confirm
 *
 * Só acrescenta a um site recém-instalado, sem imóveis: não apaga nada, e rodar
 * de novo é recusado, sem tocar no que o dono mudou nem nas conexões.
 */

/** Ofertas de demo/data.json que os marketplaces do piloto recebem. */
export const PILOT_SHARED_OFFERS: readonly string[] = [
  // Venda: "Apartamento de 2 quartos com varanda", R$ 310.000.
  "b7cf63f5-5958-43dc-8114-690f6c73df5e",
  // Aluguel: "Apartamento compacto de 1 quarto", R$ 1.100/mês.
  "494e7222-b68a-4733-8ec3-d8e4ba7a3145",
  // Aluguel do apartamento de 2 quartos: vai ao marketplace, oculto dos agentes.
  "9bc3e420-d850-41bb-8264-8e8ea59ddb7a",
];

/** Destas, as que o marketplace não pode entregar a agentes de IA (ADR-026). */
export const PILOT_HIDDEN_FROM_AGENTS: readonly string[] = ["9bc3e420-d850-41bb-8264-8e8ea59ddb7a"];

/** A carga foi recusada: nada foi gravado. */
export class PilotRefused extends Error {}

/** Marca no pacote só as ofertas do piloto; as outras ficam fora dos marketplaces. */
function markPilotOffers(data: ExportData): ExportData {
  return {
    ...data,
    properties: data.properties.map((property) => ({
      ...property,
      offers: property.offers.map((offer) => ({
        ...offer,
        shareOnMarketplace: PILOT_SHARED_OFFERS.includes(offer.id),
        shareWithAgents: !PILOT_HIDDEN_FROM_AGENTS.includes(offer.id),
      })),
    })),
  };
}

/**
 * Importa o pacote numa transação. A identidade do site passa a ser a da
 * imobiliária fictícia; contas, sessões e conexões ficam como estão.
 */
export async function loadPilotData(
  db: Database,
  storage: MediaStorage,
  now = new Date(),
): Promise<{ properties: number; offers: number }> {
  const files = await readDemoFiles();
  return db.transaction(async (tx) => {
    // Duas cargas ao mesmo tempo entram em fila, e a segunda já vê os imóveis.
    await lockDestinations(tx);
    const [existing] = await tx.select({ total: count() }).from(properties);
    if ((existing?.total ?? 0) > 0) {
      throw new PilotRefused(
        "Este site já tem imóveis. A carga do piloto só roda num site recém-instalado; nada foi mudado.",
      );
    }
    await addDemoCity(tx);
    // A transação tem os métodos de consulta de Database; as internas viram savepoints.
    const report = await importPackage(
      tx as unknown as Database,
      storage,
      demoPackage(files, now, markPilotOffers),
      { replaceIdentity: true },
    );
    const [issue] = report.skipped;
    if (issue) throw new Error(`Pacote da demonstração: ${issue.subject}: ${issue.reason}`);
    return { properties: report.properties.added, offers: report.offers };
  });
}

async function main(args: string[]): Promise<void> {
  if (!args.includes("--confirm")) {
    throw new PilotRefused(
      "A carga troca o nome e a identidade do site e cria imóveis fictícios. " +
        "Use só numa instalação de teste, com --confirm.",
    );
  }
  const config = loadConfig();
  if (config.DEMO_MODE) {
    throw new PilotRefused("A instalação do piloto é comum: tire a variável DEMO_MODE.");
  }
  const { db, close } = createDb(config.DATABASE_URL);
  try {
    const result = await loadPilotData(db, createStorage(config));
    console.log(`Piloto carregado: ${result.properties} imóveis e ${result.offers} ofertas.`);
    console.log(`Marcadas para marketplaces: ${PILOT_SHARED_OFFERS.length}.`);
  } finally {
    await close();
  }
}

// Só na execução direta. Sem top-level await, como em db/migrate.ts.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    // A recusa é esperada e sai só com o texto; o resto, com o erro inteiro.
    console.error(error instanceof PilotRefused ? error.message : error);
    process.exitCode = 1;
  });
}
