/**
 * Preparo do ambiente de quem cria um tema (#593, theme-kit/compose.yaml): aplica as
 * migrações, carrega os dados fictícios de demo/ num banco vazio e escolhe o tema da
 * pasta de THEMES_DIR. Roda antes do site:
 *
 *   node dist/themes/preview.js && node dist/server.js
 *
 * Não serve a um site de verdade: recusa rodar em produção e num banco com conteúdo
 * que não carregou.
 */
import { fileURLToPath } from "node:url";
import { count, eq } from "drizzle-orm";
import { installOwner } from "../auth/users.js";
import { type Config, loadConfig } from "../config.js";
import { createDb, type Database } from "../db/client.js";
import { runMigrations } from "../db/migrate.js";
import { appSettings, properties, users } from "../db/schema.js";
import { addDemoCity, demoPackage, readDemoFiles } from "../demo/restore.js";
import { lockDestinations } from "../destinations/selection.js";
import { createStorage, type MediaStorage } from "../media/storage.js";
import { importPackage } from "../portability/import.js";
import { SITE_KEYS } from "../site/settings.js";
import { reservedThemeIds } from "./package.js";
import { readThemes, type ThemeCatalog } from "./reader.js";

/** Dono fictício da prévia, para entrar no painel pelo link de acesso (auth/owner-link). */
export const PREVIEW_OWNER_EMAIL = "tema@exemplo.test";

/** Marca, em app_settings, o banco carregado por este preparo. */
export const PREVIEW_MARKER = "theme.preview";

/** O preparo foi recusado: nada foi gravado. */
export class PreviewRefused extends Error {}

async function save(db: Pick<Database, "insert">, key: string, value: string): Promise<void> {
  await db.insert(appSettings).values({ key, value }).onDuplicateKeyUpdate({ set: { value } });
}

/** Carrega os dados fictícios na primeira vez; devolve se carregou agora. */
export async function loadPreviewData(
  db: Database,
  storage: MediaStorage,
  now = new Date(),
): Promise<boolean> {
  const files = await readDemoFiles();
  return db.transaction(async (tx) => {
    // Duas cargas ao mesmo tempo entram em fila, como na do piloto.
    await lockDestinations(tx);
    const [marker] = await tx
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, PREVIEW_MARKER));
    if (marker) return false;
    for (const table of [properties, users]) {
      const [existing] = await tx.select({ total: count() }).from(table);
      if ((existing?.total ?? 0) > 0) {
        throw new PreviewRefused(
          "Este banco já tem um site. O ambiente de criação de temas precisa de um banco vazio; nada foi mudado.",
        );
      }
    }
    await addDemoCity(tx);
    // A transação tem os métodos de consulta de Database; as internas viram savepoints.
    const tdb = tx as unknown as Database;
    // Antes dos dados: o /instalar não cria o dono num site que já tem identidade.
    await installOwner(tdb, { name: "Dono Exemplo", email: PREVIEW_OWNER_EMAIL });
    const report = await importPackage(tdb, storage, demoPackage(files, now), {
      replaceIdentity: true,
    });
    const [issue] = report.skipped;
    if (issue) throw new Error(`Dados fictícios: ${issue.subject}: ${issue.reason}`);
    await save(tx, PREVIEW_MARKER, now.toISOString());
    return true;
  });
}

/**
 * Escolhe o tema de fora: o primeiro aceito ou, sem nenhum, o primeiro recusado com um
 * id próprio, para ele aparecer assim que for corrigido. Devolve o que dizer a quem roda.
 */
export async function choosePreviewTheme(
  db: Pick<Database, "insert">,
  { themes, refused, external }: ThemeCatalog,
): Promise<string[]> {
  if (external.status === "unset") return ["THEMES_DIR não foi definida: o site abre no Reto."];
  if (external.status === "unusable") return [external.reason];

  const accepted = themes.find((theme) => theme.origin === "external");
  if (accepted) {
    await save(db, SITE_KEYS.theme, accepted.sheet.id);
    return [`Tema em uso: ${accepted.sheet.name} (${accepted.sheet.id}).`];
  }
  const broken = refused.filter((theme) => theme.origin === "external");
  if (broken.length === 0) {
    return [
      "Nenhum tema na pasta: o site abre no Reto. Coloque o tema e rode docker compose restart app.",
    ];
  }
  const reserved = await reservedThemeIds();
  const chosen = broken.find((theme) => theme.id !== null && !reserved.has(theme.id));
  if (chosen?.id) await save(db, SITE_KEYS.theme, chosen.id);
  return [
    "O tema não passou na conferência, e o site mostra o Reto:",
    ...broken.flatMap(({ problems }) =>
      problems.map(({ file, message }) => `- ${file ?? "tema"}: ${message}`),
    ),
    chosen
      ? "Corrija e recarregue a página."
      : "Corrija o theme.json e rode docker compose restart app.",
  ];
}

/** Migrações, dados fictícios e escolha do tema, com a configuração da prévia. */
export async function preparePreview(config: Config): Promise<void> {
  if (config.NODE_ENV === "production") {
    throw new PreviewRefused(
      "Este preparo é só para criar temas, com NODE_ENV=development. Nada foi mudado.",
    );
  }
  const { db, close } = createDb(config.DATABASE_URL);
  try {
    await runMigrations(db);
    if (await loadPreviewData(db, createStorage(config)))
      console.log("Dados fictícios carregados.");
    const catalog = await readThemes({
      themesDir: config.THEMES_DIR,
      mediaDir: config.MEDIA_DIR,
      production: false,
    });
    for (const line of await choosePreviewTheme(db, catalog)) console.log(line);
    console.log(`Site de prévia: ${config.BASE_URL}`);
    console.log(`Para entrar no painel: node dist/auth/owner-link.js ${PREVIEW_OWNER_EMAIL}`);
  } finally {
    await close();
  }
}

async function main(): Promise<void> {
  await preparePreview(loadConfig());
}

// Só na execução direta. Sem top-level await, como em db/migrate.ts.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error: unknown) => {
    // A recusa é esperada e sai só com o texto; o resto, com o erro inteiro.
    console.error(error instanceof PreviewRefused ? error.message : error);
    process.exitCode = 1;
  });
}
