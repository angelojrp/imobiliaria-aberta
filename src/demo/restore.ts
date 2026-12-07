import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { count, eq, ne } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { deleteAllAlerts } from "../alerts/alerts.js";
import type { Database } from "../db/client.js";
import {
  appSettings,
  cities,
  demands,
  marketplaceConnectionRequests,
  marketplaceCredentials,
  neighborhoods,
  portalFeedKeys,
  properties,
  propertyAttributes,
  propertyAttributeValues,
  propertyPhotos,
  states,
  teamMembers,
  users,
  verifications,
} from "../db/schema.js";
import type { MediaStorage } from "../media/storage.js";
import { deleteWithVariants, PHOTO_VARIANTS } from "../media/variants.js";
import { DATA_ENTRY, MANIFEST_ENTRY } from "../portability/format.js";
import { importPackage, type PackageSource } from "../portability/import.js";
import { INSTALLED_VERSION } from "../updates/releases.js";

/**
 * Restauração do site de demonstração (#58, ADR-017). A pasta demo/ é um pacote
 * de exportação (ADR-012) descompactado, com dados fictícios. Restaurar é apagar
 * o conteúdo do banco e importar o pacote, numa transação: quem navega vê os
 * dados antigos até a confirmação.
 *
 * Roda na inicialização, se a versão ou o pacote mudou, e a cada RESTORE_INTERVAL,
 * disparada pelo acesso (a hospedagem compartilhada não garante cron).
 */

/** Intervalo entre as restaurações. */
export const RESTORE_INTERVAL_MS = 2 * 60 * 60 * 1000;
/** Espera depois de uma falha, para não repetir a cada acesso. */
const RETRY_MS = 5 * 60 * 1000;

/**
 * Chave de app_settings que marca o banco como sendo da demonstração. Sem ela,
 * só um banco vazio é aceito: DEMO_MODE ligado por engano não apaga um site real.
 */
export const DEMO_MARKER = "demo.restored";

/** Pasta demo/ na raiz do projeto, válida em src/ (tsx) e em dist/ (build). */
export const DEMO_DIR = fileURLToPath(new URL("../../demo/", import.meta.url));

/** Município fictício: nenhuma cidade real aparece na demonstração. */
export const DEMO_STATE = { code: "EX", ibgeCode: 59, name: "Estado Exemplo" };
export const DEMO_CITY = { ibgeCode: 5999999, name: "Cidade Exemplo", stateCode: "EX" };

/**
 * Tabelas esvaziadas, na ordem das chaves estrangeiras. As que não estão aqui
 * caem em cascata (inclusive contatos, visitas e proprietários, do ADR-011), são
 * do IBGE ou dependem de users, sempre vazia na demonstração. Os alertas saem por
 * deleteAllAlerts: só o módulo deles lê a tabela.
 */
export const RESTORED_TABLES = [
  demands,
  propertyAttributeValues,
  propertyAttributes,
  properties,
  neighborhoods,
  teamMembers,
  marketplaceConnectionRequests,
  marketplaceCredentials,
  portalFeedKeys,
  verifications,
] as const;

/** O banco tem conta ou conteúdo que não é da demonstração: nada foi apagado. */
export class DemoRefused extends Error {
  constructor() {
    super(
      "DEMO_MODE está ligado, mas este banco não é de uma demonstração. Nada foi apagado. " +
        "Tire a variável DEMO_MODE ou use um banco vazio, só para a demonstração.",
    );
  }
}

interface DemoPackage {
  source: PackageSource;
  /** Muda com a versão da aplicação e com os dados do pacote. */
  fingerprint: string;
}

/** Adianta as datas (campos terminados em At), para os anúncios parecerem sempre recentes. */
function shiftDates(value: unknown, offset: number): unknown {
  if (Array.isArray(value)) return value.map((item) => shiftDates(item, offset));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key.endsWith("At") && typeof item === "string"
        ? new Date(Date.parse(item) + offset).toISOString()
        : shiftDates(item, offset),
    ]),
  );
}

/** Abre demo/ como pacote, com as datas contadas de agora em vez de exportedAt. */
async function openDemoPackage(now: Date): Promise<DemoPackage> {
  let manifest: Buffer;
  let data: Buffer;
  try {
    manifest = await readFile(join(DEMO_DIR, MANIFEST_ENTRY));
    data = await readFile(join(DEMO_DIR, DATA_ENTRY));
  } catch (cause) {
    throw new Error(
      "DEMO_MODE precisa da pasta demo/, que não vai no ZIP da versão: publique a branch demo.",
      { cause },
    );
  }
  const { exportedAt } = JSON.parse(manifest.toString("utf8")) as { exportedAt: string };
  const offset = now.getTime() - Date.parse(exportedAt);
  const shifted = Buffer.from(
    JSON.stringify(shiftDates(JSON.parse(data.toString("utf8")), offset)),
  );
  return {
    fingerprint: createHash("sha256")
      .update(INSTALLED_VERSION)
      .update(manifest)
      .update(data)
      .digest("hex"),
    source: {
      // Os nomes das fotos já passaram pelo padrão media/<uuid>.<ext> do formato.
      async read(name, maxBytes) {
        if (name === MANIFEST_ENTRY) return manifest;
        if (name === DATA_ENTRY) return shifted;
        const file = join(DEMO_DIR, name);
        if ((await stat(file)).size > maxBytes) throw new Error(`Foto grande demais: ${name}`);
        return readFile(file);
      },
    },
  };
}

interface Marker {
  at: number;
  fingerprint: string;
}

function parseMarker(value: string | undefined): Marker | null {
  if (value === undefined) return null;
  try {
    return JSON.parse(value) as Marker;
  } catch {
    return { at: 0, fingerprint: "" };
  }
}

/**
 * Restaura os dados, se for hora (ou se a versão ou o pacote mudou). Devolve o
 * momento da restauração em vigor e se esta chamada a fez. Lança DemoRefused se
 * o banco não for da demonstração.
 */
export async function restoreDemo(
  db: Database,
  storage: MediaStorage,
  now: Date,
): Promise<{ restored: boolean; at: number }> {
  const { source, fingerprint } = await openDemoPackage(now);
  const result = await db.transaction(async (tx) => {
    // A linha travada põe em fila dois processos que restaurem ao mesmo tempo.
    const [row] = await tx
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, DEMO_MARKER))
      .for("update");
    const marker = parseMarker(row?.value);
    const isEmpty = async (table: typeof users | typeof properties | typeof appSettings) =>
      ((await tx.select({ total: count() }).from(table))[0]?.total ?? 0) === 0;
    if (!(await isEmpty(users))) throw new DemoRefused();
    if (!marker && !((await isEmpty(properties)) && (await isEmpty(appSettings)))) {
      throw new DemoRefused();
    }
    if (
      marker &&
      marker.fingerprint === fingerprint &&
      now.getTime() - marker.at < RESTORE_INTERVAL_MS
    ) {
      return { restored: false, at: marker.at, stale: [] };
    }

    const before = await tx.select({ key: propertyPhotos.storageKey }).from(propertyPhotos);
    await deleteAllAlerts(tx);
    for (const table of RESTORED_TABLES) await tx.delete(table);
    await tx.delete(appSettings).where(ne(appSettings.key, DEMO_MARKER));
    await tx
      .insert(states)
      .values(DEMO_STATE)
      .onDuplicateKeyUpdate({ set: { name: DEMO_STATE.name } });
    await tx
      .insert(cities)
      .values(DEMO_CITY)
      .onDuplicateKeyUpdate({ set: { name: DEMO_CITY.name } });
    // A transação tem os métodos de consulta de Database; as internas viram savepoints.
    const report = await importPackage(tx as unknown as Database, storage, source, {
      replaceIdentity: true,
      keepPhotoKeys: true,
    });
    const [issue] = report.skipped;
    if (issue) throw new Error(`Pacote da demonstração: ${issue.subject}: ${issue.reason}`);
    const value = JSON.stringify({ at: now.getTime(), fingerprint } satisfies Marker);
    await tx
      .insert(appSettings)
      .values({ key: DEMO_MARKER, value })
      .onDuplicateKeyUpdate({ set: { value } });
    const after = await tx.select({ key: propertyPhotos.storageKey }).from(propertyPhotos);
    const kept = new Set(after.map((photo) => photo.key));
    return {
      restored: true,
      at: now.getTime(),
      stale: before.map((photo) => photo.key).filter((key) => !kept.has(key)),
    };
  });
  // Fotos de uma versão anterior do pacote: só depois da confirmação.
  for (const key of result.stale) await deleteWithVariants(storage, key, PHOTO_VARIANTS);
  return { restored: result.restored, at: result.at };
}

export interface DemoRestorer {
  /** Na inicialização: restaura se for hora. Banco errado ou pacote ausente interrompem. */
  start(): Promise<void>;
  /** Depois de uma resposta: restaura em segundo plano se for hora. */
  trigger(): void;
  /** Espera a restauração em andamento. */
  idle(): Promise<void>;
}

export function createDemoRestorer({
  db,
  storage,
  log,
  now = () => new Date(),
}: {
  db: Database;
  storage: MediaStorage;
  log: FastifyBaseLogger;
  now?: () => Date;
}): DemoRestorer {
  // Próxima conferência, em memória: entre duas restaurações, nada consulta o banco.
  let nextAt = 0;
  let running: Promise<void> | undefined;

  async function run(): Promise<void> {
    const { restored, at } = await restoreDemo(db, storage, now());
    nextAt = at + RESTORE_INTERVAL_MS;
    if (restored) log.info("Demonstração: dados fictícios restaurados.");
  }

  return {
    start: run,
    trigger() {
      if (running || now().getTime() < nextAt) return;
      running = run()
        .catch((error: unknown) => {
          nextAt = now().getTime() + RETRY_MS;
          log.error({ err: error }, "Demonstração: a restauração falhou.");
        })
        .finally(() => {
          running = undefined;
        });
    },
    idle: async () => running,
  };
}
