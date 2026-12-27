import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { count, eq, ne, notInArray } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { deleteAllAlerts } from "../alerts/alerts.js";
import type { Database } from "../db/client.js";
import {
  appSettings,
  cities,
  contacts,
  customers,
  demands,
  feedOfferChanges,
  marketplaceConnections,
  messageTemplates,
  neighborhoods,
  portalFeedKeys,
  properties,
  propertyAttributes,
  propertyAttributeValues,
  propertyPhotos,
  propertySelections,
  states,
  teamMembers,
  terms,
  users,
  verifications,
} from "../db/schema.js";
import type { MediaStorage } from "../media/storage.js";
import { DATA_ENTRY, type ExportData, MANIFEST_ENTRY } from "../portability/format.js";
import { importPackage, type PackageSource } from "../portability/import.js";
import { INSTALLED_VERSION } from "../updates/releases.js";
import { DEMO_USER_IDS } from "./profiles.js";
import { seedDemoPanel, seedDemoProfiles } from "./sample.js";

/**
 * Restauração do site de demonstração (#58, ADR-017). A pasta demo/ é um pacote
 * de exportação (ADR-012) descompactado, com dados fictícios. Restaurar é apagar
 * o conteúdo do banco e importar o pacote, numa transação: quem navega vê os
 * dados antigos até a confirmação.
 *
 * Depois do pacote, entram as contas dos três perfis e o movimento do painel
 * (sample.ts), e saem os arquivos que os visitantes enviaram (#224).
 *
 * Roda na inicialização, se a versão ou o pacote mudou, e a cada RESTORE_INTERVAL,
 * antes de responder ao primeiro acesso depois do prazo (a hospedagem
 * compartilhada não garante cron).
 */

/** Intervalo entre as restaurações. */
export const RESTORE_INTERVAL_MS = 2 * 60 * 60 * 1000;
/** Espera depois de uma falha, para não repetir a cada acesso. */
const RETRY_MS = 5 * 60 * 1000;
/**
 * Intervalo máximo entre duas conferências da marca no banco: trocar o valor de
 * demo.restored por {} restaura no acesso seguinte a este prazo, sem reiniciar.
 */
export const MARKER_CHECK_MS = 60 * 1000;

/**
 * Chave de app_settings que marca o banco como sendo da demonstração. Sem ela,
 * só um banco vazio é aceito: DEMO_MODE ligado por engano não apaga um site real.
 * Com ela, o banco pode ter contas, mas só as dos perfis fictícios (profiles.ts).
 */
export const DEMO_MARKER = "demo.restored";

/** Pasta demo/ na raiz do projeto, válida em src/ (tsx) e em dist/ (build). */
export const DEMO_DIR = fileURLToPath(new URL("../../demo/", import.meta.url));

/** Município fictício: nenhuma cidade real aparece na demonstração. */
export const DEMO_STATE = { code: "EX", ibgeCode: 59, name: "Estado Exemplo" };
export const DEMO_CITY = { ibgeCode: 5999999, name: "Cidade Exemplo", stateCode: "EX" };

/**
 * Tabelas esvaziadas, na ordem das chaves estrangeiras. As que não estão aqui
 * caem em cascata (visitas e proprietários, do ADR-011, e as sessões, passkeys e
 * preferências das contas) ou são do IBGE. Os alertas saem por deleteAllAlerts:
 * só o módulo deles lê a tabela. Dos termos (#482) saem só as versões do dono: as
 * do projeto vêm com as migrações.
 */
export const RESTORED_TABLES = [
  contacts,
  demands,
  customers,
  propertySelections,
  messageTemplates,
  propertyAttributeValues,
  propertyAttributes,
  properties,
  neighborhoods,
  teamMembers,
  marketplaceConnections,
  feedOfferChanges,
  portalFeedKeys,
  verifications,
  users,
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

interface DemoFiles {
  manifest: Buffer;
  data: Buffer;
  /** Muda com a versão da aplicação e com os dados do pacote. */
  fingerprint: string;
}

/** Põe a cidade fictícia na lista de municípios: o pacote só entra com ela. */
export async function addDemoCity(tx: Pick<Database, "insert">): Promise<void> {
  await tx
    .insert(states)
    .values(DEMO_STATE)
    .onDuplicateKeyUpdate({ set: { name: DEMO_STATE.name } });
  await tx
    .insert(cities)
    .values(DEMO_CITY)
    .onDuplicateKeyUpdate({ set: { name: DEMO_CITY.name } });
}

/** Lê demo/ uma vez por processo: os arquivos só mudam com uma publicação, que reinicia. */
export async function readDemoFiles(): Promise<DemoFiles> {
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
  const fingerprint = createHash("sha256")
    .update(INSTALLED_VERSION)
    .update(manifest)
    .update(data)
    .digest("hex");
  return { manifest, data, fingerprint };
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

/**
 * Abre demo/ como pacote, com as datas contadas de agora em vez de exportedAt.
 * `edit` muda o data.json antes da importação (carga do piloto, pilot.ts).
 */
export function demoPackage(
  { manifest, data }: DemoFiles,
  now: Date,
  edit: (data: ExportData) => ExportData = (same) => same,
): PackageSource {
  const { exportedAt } = JSON.parse(manifest.toString("utf8")) as { exportedAt: string };
  const offset = now.getTime() - Date.parse(exportedAt);
  const edited = edit(JSON.parse(data.toString("utf8")) as ExportData);
  const shifted = Buffer.from(JSON.stringify(shiftDates(edited, offset)));
  return {
    // Os nomes das fotos já passaram pelo padrão media/<uuid>.<ext> do formato.
    async read(name, maxBytes) {
      if (name === MANIFEST_ENTRY) return manifest;
      if (name === DATA_ENTRY) return shifted;
      const file = join(DEMO_DIR, name);
      if ((await stat(file)).size > maxBytes) throw new Error(`Foto grande demais: ${name}`);
      return readFile(file);
    },
  };
}

interface Marker {
  at: number;
  fingerprint: string;
}

/** Marca ilegível ou trocada por {} conta como vencida: a próxima conferência restaura. */
function parseMarker(value: string | undefined): Marker | null {
  if (value === undefined) return null;
  try {
    const parsed = JSON.parse(value) as Partial<Marker> | null;
    return {
      at: typeof parsed?.at === "number" ? parsed.at : 0,
      fingerprint: typeof parsed?.fingerprint === "string" ? parsed.fingerprint : "",
    };
  } catch {
    return { at: 0, fingerprint: "" };
  }
}

/** UUID da chave, comum à original e às variantes (`<uuid>.<ext>`, `<uuid>-<nome>.<ext>`). */
const keyId = (key: string) => key.slice(0, 36);

/**
 * Restaura os dados, se for hora (ou se a versão ou o pacote mudou). Devolve o
 * momento da restauração em vigor e se esta chamada a fez. Lança DemoRefused se
 * o banco não for da demonstração.
 */
export async function restoreDemo(
  db: Database,
  storage: MediaStorage,
  now: Date,
  {
    secret,
    files,
    force = false,
  }: {
    /** AUTH_SECRET: cifra a chave do link da seleção de exemplo. */
    secret: string;
    files?: DemoFiles;
    force?: boolean;
  },
): Promise<{ restored: boolean; at: number }> {
  const demo = files ?? (await readDemoFiles());
  const { fingerprint } = demo;
  const result = await db.transaction(async (tx) => {
    // A linha travada põe em fila dois processos que restaurem ao mesmo tempo.
    const [row] = await tx
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, DEMO_MARKER))
      .for("update");
    const marker = parseMarker(row?.value);
    const isEmpty = async (table: typeof properties | typeof appSettings) =>
      ((await tx.select({ total: count() }).from(table))[0]?.total ?? 0) === 0;
    // Só as contas dos perfis fictícios, de identificador fixo; qualquer outra recusa.
    const [others] = await tx
      .select({ total: count() })
      .from(users)
      .where(notInArray(users.id, [...DEMO_USER_IDS]));
    if ((others?.total ?? 0) > 0) throw new DemoRefused();
    if (!marker && !((await isEmpty(properties)) && (await isEmpty(appSettings)))) {
      throw new DemoRefused();
    }
    if (
      !force &&
      marker &&
      marker.fingerprint === fingerprint &&
      now.getTime() - marker.at < RESTORE_INTERVAL_MS
    ) {
      return { restored: false, at: marker.at };
    }

    await deleteAllAlerts(tx);
    for (const table of RESTORED_TABLES) await tx.delete(table);
    await tx.delete(terms).where(eq(terms.origin, "owner"));
    await tx.delete(appSettings).where(ne(appSettings.key, DEMO_MARKER));
    await addDemoCity(tx);
    // A transação tem os métodos de consulta de Database; as internas viram savepoints.
    const tdb = tx as unknown as Database;
    const report = await importPackage(tdb, storage, demoPackage(demo, now), {
      replaceIdentity: true,
      keepPhotoKeys: true,
    });
    const [issue] = report.skipped;
    if (issue) throw new Error(`Pacote da demonstração: ${issue.subject}: ${issue.reason}`);
    await seedDemoProfiles(tdb, now);
    await seedDemoPanel(tdb, now, secret);
    const value = JSON.stringify({ at: now.getTime(), fingerprint } satisfies Marker);
    await tx
      .insert(appSettings)
      .values({ key: DEMO_MARKER, value })
      .onDuplicateKeyUpdate({ set: { value } });
    return { restored: true, at: now.getTime() };
  });
  if (result.restored) await removeVisitorFiles(db, storage);
  return result;
}

/**
 * Depois da confirmação, apaga os arquivos que nenhuma foto do pacote usa: os
 * enviados pelos visitantes (fotos, logotipo, capa, Equipe, perfil) e os de uma
 * versão anterior do pacote. Logo depois da restauração, só o pacote tem fotos.
 */
async function removeVisitorFiles(db: Database, storage: MediaStorage): Promise<void> {
  const photos = await db.select({ key: propertyPhotos.storageKey }).from(propertyPhotos);
  const kept = new Set(photos.map((photo) => keyId(photo.key)));
  for (const key of await storage.keys()) {
    if (!kept.has(keyId(key))) await storage.delete(key);
  }
}

export interface DemoRestorer {
  /** Na inicialização: restaura se for hora. Banco errado ou pacote ausente interrompem. */
  start(): Promise<void>;
  /**
   * Antes de cada resposta: restaura se for hora, e a resposta espera. Entre as
   * conferências, nada consulta o banco. Uma falha fica no log e a página sai.
   */
  ready(): Promise<void>;
  /** Restaura agora, mesmo dentro do prazo (POST /demonstracao/restaurar). */
  force(): Promise<void>;
  /** Momento da próxima restauração (ms), para a faixa do painel. */
  nextRestoreAt(): number;
  /** Espera a restauração em andamento. */
  idle(): Promise<void>;
}

export function createDemoRestorer({
  db,
  storage,
  log,
  secret,
  now = () => new Date(),
}: {
  db: Database;
  storage: MediaStorage;
  log: FastifyBaseLogger;
  secret: string;
  now?: () => Date;
}): DemoRestorer {
  let restoredAt = 0;
  // Próxima conferência da marca, em memória.
  let checkAt = 0;
  let running: Promise<void> | undefined;
  let files: Promise<DemoFiles> | undefined;

  async function run(force = false): Promise<void> {
    files ??= readDemoFiles();
    const current = now();
    const { restored, at } = await restoreDemo(db, storage, current, {
      secret,
      files: await files.catch((error) => {
        files = undefined;
        throw error;
      }),
      force,
    });
    restoredAt = at;
    checkAt = Math.min(at + RESTORE_INTERVAL_MS, current.getTime() + MARKER_CHECK_MS);
    if (restored) log.info("Demonstração: dados fictícios restaurados.");
  }

  function shared(): Promise<void> {
    running ??= run().finally(() => {
      running = undefined;
    });
    return running;
  }

  return {
    start: shared,
    async force() {
      // Espera a restauração em andamento e força a seguinte.
      await running?.catch(() => undefined);
      running = run(true).finally(() => {
        running = undefined;
      });
      return running;
    },
    async ready() {
      if (!running && now().getTime() < checkAt) return;
      try {
        await shared();
      } catch (error) {
        checkAt = now().getTime() + RETRY_MS;
        log.error({ err: error }, "Demonstração: a restauração falhou.");
      }
    },
    nextRestoreAt: () => restoredAt + RESTORE_INTERVAL_MS,
    idle: async () => {
      await running?.catch(() => undefined);
    },
  };
}
