import { access } from "node:fs/promises";
import { join } from "node:path";
import {
  type Connection,
  compareSchemas,
  engineOf,
  extraObjects,
  type Fingerprint,
  listTables,
  mediaReferences,
  migrationRows,
  schemaShape,
  serverVersion,
  tableCounts,
} from "./database.js";
import {
  DATABASE_FILE,
  MEDIA_DIR,
  MINIMUM_ENGINE_VERSION,
  type PackageManifest,
  VOLATILE_SETTINGS,
  VOLATILE_TABLES,
} from "./format.js";
import { type CheckResult, check, error, type Finding, info, listed, warning } from "./report.js";

/**
 * Etapas do verificador que leem o banco (#459). O pacote é carregado num banco
 * vazio ("pacote"), e a versão oficial indicada no manifesto aplica as próprias
 * migrações num segundo banco vazio do mesmo servidor ("referência"). A
 * estrutura e o registro das migrações do pacote precisam ser iguais aos da
 * referência.
 */

/** Resultado da carga do database.sql pelo cliente do banco. Só o código e a linha do erro. */
export function loadResult(exitCode: number, stderr: string): CheckResult {
  if (exitCode === 0) {
    return check("load", "Carga do banco", [info(`${DATABASE_FILE} carregado num banco vazio.`)]);
  }
  const match = stderr.match(/ERROR (\d+) \(([0-9A-Z]{5})\)(?: at line (\d+))?/);
  const where = match?.[3] ? `, na linha ${match[3]}` : "";
  const code = match ? ` (erro ${match[1]}, SQLSTATE ${match[2]})` : "";
  return check("load", "Carga do banco", [
    error(
      `${DATABASE_FILE} não carregou num banco vazio, com um usuário sem privilégios de administrador${code}${where}.`,
    ),
  ]);
}

const versionParts = (version: string) =>
  (version.match(/^\d+(\.\d+){0,2}/)?.[0] ?? "0").split(".").map(Number);

/** a >= b, comparando só os números do começo da versão. */
export function versionAtLeast(version: string, minimum: string): boolean {
  const a = versionParts(version);
  const b = versionParts(minimum);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return true;
}

/**
 * Etapa de estrutura: tabelas, colunas, índices e chaves iguais aos da versão
 * oficial, e o registro das migrações igual ao que ela grava.
 */
export async function checkStructure(
  pkg: Connection,
  reference: Connection,
  manifest: PackageManifest,
): Promise<CheckResult> {
  const findings: Finding[] = [];
  const { engine } = manifest.database;
  if (!versionAtLeast(manifest.database.version, MINIMUM_ENGINE_VERSION[engine])) {
    findings.push(
      error(
        `O banco de origem é ${engine} ${manifest.database.version}; o projeto pede ${engine} ${MINIMUM_ENGINE_VERSION[engine]} ou superior.`,
      ),
    );
  }
  const loadedEngine = engineOf(await serverVersion(pkg));
  if (loadedEngine !== engine) {
    findings.push(
      warning(
        `O manifesto diz ${engine}, e o pacote foi carregado num ${loadedEngine}: a comparação vale para essa família.`,
      ),
    );
  }
  const problems = [
    ...compareSchemas(await schemaShape(reference), await schemaShape(pkg)),
    ...(await extraObjects(pkg)).map((name) => `${name} não existe na versão oficial`),
  ];
  for (const problem of problems.slice(0, 40)) findings.push(error(`Estrutura: ${problem}.`));
  if (problems.length > 40) {
    findings.push(error(`Estrutura: mais ${problems.length - 40} diferenças.`));
  }
  const expected = await migrationRows(reference);
  const actual = await migrationRows(pkg);
  if (actual === null) {
    findings.push(error("Falta o registro das migrações (tabela __drizzle_migrations)."));
  } else if (expected) {
    const same =
      actual.length === expected.length &&
      actual.every(
        (row, index) =>
          row.hash === expected[index]?.hash && row.createdAt === expected[index]?.createdAt,
      );
    if (!same) {
      findings.push(
        error(
          `O registro das migrações tem ${actual.length} migrações e não é o da versão ${manifest.application.version}, que grava ${expected.length}.`,
        ),
      );
    }
  }
  if (!findings.some((finding) => finding.level === "error")) {
    findings.push(
      info(
        `Estrutura igual à da versão ${manifest.application.version}, com ${expected?.length ?? 0} migrações registradas.`,
      ),
    );
  }
  return check("structure", "Estrutura do banco e migrações", findings);
}

/** Etapa das quantidades: cada tabela com o número de registros do manifesto. */
export async function checkCounts(
  pkg: Connection,
  manifest: PackageManifest,
): Promise<CheckResult> {
  const findings: Finding[] = [];
  const counts = await tableCounts(pkg);
  const declared = manifest.counts.tables;
  const missing = Object.keys(counts).filter((table) => declared[table] === undefined);
  if (missing.length > 0) {
    findings.push(error(`O manifesto não informa a quantidade de: ${listed(missing)}.`));
  }
  for (const [table, expected] of Object.entries(declared)) {
    const actual = counts[table];
    if (actual === undefined) {
      findings.push(error(`O manifesto cita a tabela ${table}, que não está no banco do pacote.`));
    } else if (actual !== expected) {
      const diff = expected - actual;
      findings.push(
        error(
          diff > 0
            ? `${table}: o manifesto diz ${expected} registros, e o banco tem ${actual} (faltam ${diff}).`
            : `${table}: o manifesto diz ${expected} registros, e o banco tem ${actual} (${-diff} a mais).`,
        ),
      );
    }
  }
  if (!findings.some((finding) => finding.level === "error")) {
    const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
    findings.push(
      info(`${Object.keys(counts).length} tabelas e ${total} registros, como no manifesto.`),
    );
  }
  return check("counts", "Quantidades", findings);
}

/** Etapa das mídias: todo arquivo citado no banco está em media/. */
export async function checkMedia(
  pkg: Connection,
  dir: string,
  manifest: PackageManifest,
): Promise<CheckResult> {
  const findings: Finding[] = [];
  const references = await mediaReferences(pkg);
  const missing: string[] = [];
  const cited = new Set<string>();
  for (const reference of references) {
    cited.add(reference.key);
    try {
      await access(join(dir, MEDIA_DIR, reference.key));
    } catch {
      missing.push(`${reference.key} (${reference.source})`);
    }
  }
  if (missing.length > 0) {
    findings.push(
      error(
        `Mídias citadas no banco que faltam em media/ (${missing.length}): ${listed(missing)}.`,
      ),
    );
  }
  const unused = manifest.files
    .map((file) => file.path)
    .filter((path) => path.startsWith(`${MEDIA_DIR}/`))
    .map((path) => path.slice(MEDIA_DIR.length + 1))
    .filter((key) => !cited.has(key));
  if (unused.length > 0) {
    findings.push(
      warning(`Arquivos em media/ que o banco não cita (${unused.length}): ${listed(unused)}.`),
    );
  }
  if (missing.length === 0) {
    findings.push(info(`${cited.size} mídias citadas no banco, todas no pacote.`));
  }
  return check("media", "Mídias citadas", findings);
}

const isVolatile = (table: string, record?: string) =>
  VOLATILE_TABLES.includes(table) ||
  (table === "app_settings" && record !== undefined && VOLATILE_SETTINGS.includes(record));

/**
 * Comparação de dois retratos (origem e destino): o que faltou, sobrou ou mudou
 * em cada tabela. Os dados de funcionamento da instalação aparecem só como nota.
 */
export function compareFingerprints(
  origin: Fingerprint,
  target: Fingerprint,
  title = "Comparação com a origem",
): CheckResult {
  const findings: Finding[] = [];
  const notes: string[] = [];
  for (const table of Object.keys(origin.tables)) {
    if (!target.tables[table]) findings.push(error(`Falta a tabela ${table}.`));
  }
  for (const table of Object.keys(target.tables)) {
    if (!origin.tables[table]) findings.push(error(`A tabela ${table} não existe na origem.`));
  }
  for (const [table, before] of Object.entries(origin.tables)) {
    const after = target.tables[table];
    if (!after || after.sha256 === before.sha256) continue;
    const gone: string[] = [];
    const changed: string[] = [];
    const added: string[] = [];
    for (const [record, digest] of Object.entries(before.records)) {
      const other = after.records[record];
      const target = other === undefined ? gone : other !== digest ? changed : undefined;
      if (!target) continue;
      if (isVolatile(table, record)) notes.push(`${table} ${record}`);
      else target.push(record);
    }
    for (const record of Object.keys(after.records)) {
      if (before.records[record] !== undefined) continue;
      if (isVolatile(table, record)) notes.push(`${table} ${record}`);
      else added.push(record);
    }
    if (gone.length > 0) {
      findings.push(error(`${table}: faltam ${gone.length} registros: ${listed(gone)}.`));
    }
    if (changed.length > 0) {
      findings.push(error(`${table}: ${changed.length} registros mudaram: ${listed(changed)}.`));
    }
    if (added.length > 0) {
      findings.push(error(`${table}: ${added.length} registros a mais: ${listed(added)}.`));
    }
  }
  if (notes.length > 0) {
    findings.push(
      info(`Dados de funcionamento da instalação que mudaram, sem reprovar: ${listed(notes, 10)}.`),
    );
  }
  if (!findings.some((finding) => finding.level === "error")) {
    const tables = Object.keys(origin.tables).length;
    const records = Object.values(origin.tables).reduce((sum, item) => sum + item.rows, 0);
    findings.push(info(`${tables} tabelas e ${records} registros iguais aos da origem.`));
  }
  return check("comparison", title, findings);
}

export interface SiteCheckOptions {
  /** Endereço em que o site responde dentro da rede do verificador. */
  url: string;
  /** Migrações que a versão em execução tem (drizzle/meta/_journal.json dela). */
  journal: { entries: { when: number; tag: string }[] };
  /** Prazo para o site ficar saudável. */
  timeoutMs?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Etapa do site: a versão oficial sobe com o pacote, aplica as migrações que
 * faltam e mostra os imóveis publicados e as fotos deles.
 */
export async function checkSite(pkg: Connection, options: SiteCheckOptions): Promise<CheckResult> {
  const request = options.fetch ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise((done) => setTimeout(done, ms)));
  const findings: Finding[] = [];
  const deadline = Date.now() + (options.timeoutMs ?? 300_000);
  let healthy = false;
  let lastStatus = "sem resposta";
  while (Date.now() < deadline) {
    try {
      const response = await request(new URL("/healthz", options.url), {
        signal: AbortSignal.timeout(5_000),
      });
      const body = (await response.json().catch(() => ({}))) as { status?: unknown };
      lastStatus = `HTTP ${response.status}`;
      if (response.ok && body.status === "ok") {
        healthy = true;
        break;
      }
    } catch {
      lastStatus = "sem resposta";
    }
    await sleep(2_000);
  }
  if (!healthy) {
    findings.push(
      error(
        `O site não ficou saudável (/healthz: ${lastStatus}). Uma migração pode ter falhado; veja o log do contêiner.`,
      ),
    );
    return check("site", "Site no ar com o pacote", findings);
  }
  findings.push(info("O site iniciou e o /healthz respondeu ok."));

  const applied = (await migrationRows(pkg)) ?? [];
  const expected = options.journal.entries;
  const last = expected.at(-1);
  if (applied.length !== expected.length || applied.at(-1)?.createdAt !== String(last?.when)) {
    findings.push(
      error(
        `Depois de iniciar, o banco tem ${applied.length} migrações registradas; a versão em execução tem ${expected.length}.`,
      ),
    );
  } else {
    findings.push(info(`Migrações aplicadas até ${last?.tag ?? "a primeira"}.`));
  }

  const get = async (path: string) => {
    try {
      return await request(new URL(path, options.url), {
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      return null;
    }
  };
  const home = await get("/");
  if (home?.status !== 200) {
    findings.push(
      error(`A página inicial respondeu ${home ? `HTTP ${home.status}` : "sem resposta"}.`),
    );
  }

  const tables = new Set(await listTables(pkg));
  if (!tables.has("offers") || !tables.has("property_photos")) {
    findings.push(error("O banco não tem as tabelas de ofertas e fotos para conferir os imóveis."));
    return check("site", "Site no ar com o pacote", findings);
  }
  const [published] = (await pkg.query(
    `SELECT DISTINCT o.property_id AS id FROM offers o
      WHERE o.status = 'published' ORDER BY o.property_id LIMIT 5`,
  )) as unknown as [{ id: string }[]];
  if (published.length === 0) {
    findings.push(
      warning("O pacote não tem imóvel publicado: a página do imóvel não foi conferida."),
    );
  }
  const pages: string[] = [];
  const photos: string[] = [];
  for (const { id } of published) {
    const page = await get(`/imoveis/${encodeURIComponent(id)}`);
    if (page?.status !== 200)
      pages.push(`${id} (${page ? `HTTP ${page.status}` : "sem resposta"})`);
    const [rows] = (await pkg.query(
      "SELECT storage_key AS k FROM property_photos WHERE property_id = ? ORDER BY position LIMIT 1",
      [id],
    )) as unknown as [{ k: string }[]];
    const key = rows[0]?.k;
    if (!key) continue;
    const photo = await get(`/fotos/${encodeURIComponent(key)}`);
    const type = photo?.headers.get("content-type") ?? "";
    if (photo?.status !== 200 || !type.startsWith("image/")) {
      photos.push(`${key} (${photo ? `HTTP ${photo.status}` : "sem resposta"})`);
    }
  }
  if (pages.length > 0)
    findings.push(error(`Imóveis publicados que não abriram: ${listed(pages)}.`));
  if (photos.length > 0) findings.push(error(`Fotos que não abriram: ${listed(photos)}.`));
  if (published.length > 0 && pages.length === 0 && photos.length === 0) {
    findings.push(
      info(`${published.length} imóveis publicados abriram, com a primeira foto de cada um.`),
    );
  }
  return check("site", "Site no ar com o pacote", findings);
}
