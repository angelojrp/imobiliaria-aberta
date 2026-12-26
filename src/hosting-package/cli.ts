import { realpathSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config.js";
import { createStorage } from "../media/storage.js";
import { INSTALLED_VERSION } from "../updates/releases.js";
import {
  type Connection,
  connect,
  engineOf,
  type Fingerprint,
  fingerprint,
  mediaReferences,
  serverVersion,
  tableCounts,
} from "./database.js";
import { checkFiles, describeFiles, readManifest } from "./files.js";
import {
  INSTRUCTIONS_FILE,
  MANIFEST_FILE,
  MEDIA_DIR,
  PACKAGE_FORMAT,
  PACKAGE_VERSION,
  type PackageManifest,
} from "./format.js";
import { packageInstructions } from "./instructions.js";
import { buildReport, type CheckResult, check, renderMarkdown } from "./report.js";
import {
  checkCounts,
  checkMedia,
  checkSite,
  checkStructure,
  compareFingerprints,
  loadResult,
} from "./verify.js";

/**
 * Comandos do pacote de mudança (#459), na imagem oficial. O script
 * scripts/hosting-package.sh os chama em contêineres, numa rede sem saída para
 * a internet; ninguém precisa chamá-los à mão.
 *
 * Verificação (cada etapa grava check-<etapa>.json na pasta de saída):
 *   manifest-info <pacote>                    engine= e version= do manifesto
 *   files <pacote> <saída>                    manifesto, somas, partes e SQL
 *   load <código> <stderr> <saída>            resultado da carga do database.sql
 *   database <pacote> <saída>                 estrutura, quantidades, mídias e retrato
 *                                             (DATABASE_URL: pacote; REFERENCE_DATABASE_URL: referência)
 *   site <url> <journal.json> <saída>         site no ar, migrações, imóveis e fotos
 *   report <pacote> <saída> [versão] [banco]  relatório final (report.json e report.md)
 *   compare <retrato-a> <retrato-b> [saída]   o que faltou, sobrou ou mudou de a para b
 *
 * Exportação de referência, numa instalação oficial (DATABASE_URL: o banco do site):
 *   snapshot <arquivo>                        versão, banco e quantidades
 *   copy-media <pasta>                        originais citados no banco
 *   fingerprint <arquivo>                     retrato do banco
 *   manifest <pacote> <snapshot>              README.md e manifest.json
 *
 * Testes do verificador (scripts/hosting-package-smoke.sh):
 *   rehash <pacote>                           refaz a lista de arquivos, sem mudar as quantidades
 */

const ORDER = ["files", "load", "structure", "counts", "media", "site", "comparison"];
const TITLES: Record<string, string> = {
  files: "Manifesto e arquivos",
  load: "Carga do banco",
  structure: "Estrutura do banco e migrações",
  counts: "Quantidades",
  media: "Mídias citadas",
  site: "Site no ar com o pacote",
};

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Defina ${name}.`);
  return value;
}

const writeJson = (path: string, value: unknown) =>
  writeFile(path, `${JSON.stringify(value, null, 2)}\n`);

const readJson = async <T>(path: string): Promise<T> =>
  JSON.parse(await readFile(path, "utf8")) as T;

async function withConnection<T>(url: string, run: (connection: Connection) => Promise<T>) {
  const connection = await connect(url);
  try {
    return await run(connection);
  } finally {
    await connection.end();
  }
}

async function saveChecks(out: string, results: CheckResult[]) {
  await mkdir(out, { recursive: true });
  for (const result of results) await writeJson(join(out, `check-${result.id}.json`), result);
}

export interface Snapshot {
  application: { version: string };
  database: { engine: "mysql" | "mariadb"; version: string };
  counts: Record<string, number>;
  createdAt: string;
}

/** Retrato rápido do banco de origem, para o manifesto. */
export async function takeSnapshot(connection: Connection, now = new Date()): Promise<Snapshot> {
  const version = await serverVersion(connection);
  return {
    application: { version: INSTALLED_VERSION },
    database: { engine: engineOf(version), version: version.split("-")[0] ?? version },
    counts: await tableCounts(connection),
    createdAt: now.toISOString(),
  };
}

/** Escreve o README.md e o manifest.json do pacote, depois de database.sql e media/. */
export async function writeManifest(dir: string, snapshot: Snapshot): Promise<PackageManifest> {
  await writeFile(
    join(dir, INSTRUCTIONS_FILE),
    packageInstructions(snapshot.application.version, snapshot.database.engine),
  );
  const files = await describeFiles(dir);
  const manifest: PackageManifest = {
    format: PACKAGE_FORMAT,
    formatVersion: PACKAGE_VERSION,
    createdAt: snapshot.createdAt,
    application: { version: snapshot.application.version, modified: false },
    database: snapshot.database,
    counts: {
      tables: snapshot.counts,
      media: files.filter((file) => file.path.startsWith(`${MEDIA_DIR}/`)).length,
    },
    files,
  };
  await writeJson(join(dir, MANIFEST_FILE), manifest);
  return manifest;
}

async function run(args: string[]): Promise<number> {
  const [command, ...rest] = args;
  switch (command) {
    case "manifest-info": {
      const { manifest } = await readManifest(rest[0] ?? ".");
      if (!manifest) return 2;
      // Valores já conferidos pelo schema (só letras, números e pontos): seguros para o shell.
      console.log(`engine=${manifest.database.engine}`);
      console.log(`version=${manifest.application.version}`);
      return 0;
    }
    case "files": {
      const [dir = ".", out = "."] = rest;
      const { manifest, findings } = await readManifest(dir);
      const result = manifest
        ? await checkFiles(dir, manifest)
        : check("files", TITLES.files ?? "", findings);
      if (manifest) result.findings.unshift(...findings);
      await saveChecks(out, [result]);
      return result.status === "passed" ? 0 : 1;
    }
    case "load": {
      const [code = "1", stderrFile = "", out = "."] = rest;
      const stderr = stderrFile ? await readFile(stderrFile, "utf8").catch(() => "") : "";
      const result = loadResult(Number(code), stderr);
      await saveChecks(out, [result]);
      return result.status === "passed" ? 0 : 1;
    }
    case "database": {
      const [dir = ".", out = "."] = rest;
      const { manifest } = await readManifest(dir);
      if (!manifest) throw new Error("Manifesto ilegível.");
      const results = await withConnection(env("DATABASE_URL"), (pkg) =>
        withConnection(env("REFERENCE_DATABASE_URL"), async (reference) => {
          const list = [
            await checkStructure(pkg, reference, manifest),
            await checkCounts(pkg, manifest),
            await checkMedia(pkg, dir, manifest),
          ];
          await writeJson(join(out, "fingerprint.json"), await fingerprint(pkg));
          return list;
        }),
      );
      await saveChecks(out, results);
      return results.every((item) => item.status === "passed") ? 0 : 1;
    }
    case "site": {
      const [url = "", journalFile = "", out = "."] = rest;
      const journal = await readJson<{ entries: { when: number; tag: string }[] }>(journalFile);
      const result = await withConnection(env("DATABASE_URL"), (pkg) =>
        checkSite(pkg, { url, journal }),
      );
      await saveChecks(out, [result]);
      return result.status === "passed" ? 0 : 1;
    }
    case "report": {
      const [dir = ".", out = ".", targetVersion, databaseImage] = rest;
      const { manifest } = await readManifest(dir);
      const saved = new Map<string, CheckResult>();
      for (const name of await readdir(out)) {
        const match = name.match(/^check-([a-z]+)\.json$/);
        if (match?.[1]) saved.set(match[1], await readJson<CheckResult>(join(out, name)));
      }
      const checks = ORDER.flatMap((id): CheckResult[] => {
        const found = saved.get(id);
        if (found) return [found];
        const title = TITLES[id];
        return title ? [{ id, title, status: "skipped", findings: [] }] : [];
      });
      const report = buildReport({
        verifier: { version: INSTALLED_VERSION },
        package: {
          formatVersion: manifest?.formatVersion,
          applicationVersion: manifest?.application.version,
          modified: manifest?.application.modified,
          engine: manifest?.database.engine,
          engineVersion: manifest?.database.version,
          createdAt: manifest?.createdAt,
        },
        target: { version: targetVersion, databaseImage },
        checks,
      });
      const markdown = renderMarkdown(report);
      await writeJson(join(out, "report.json"), report);
      await writeFile(join(out, "report.md"), markdown);
      console.log(markdown);
      return report.result === "approved" ? 0 : 1;
    }
    case "compare": {
      const [first = "", second = "", out] = rest;
      const result = compareFingerprints(
        await readJson<Fingerprint>(first),
        await readJson<Fingerprint>(second),
      );
      if (out) await saveChecks(out, [result]);
      for (const finding of result.findings) console.log(`- ${finding.level}: ${finding.message}`);
      return result.status === "passed" ? 0 : 1;
    }
    case "snapshot": {
      const snapshot = await withConnection(env("DATABASE_URL"), (db) => takeSnapshot(db));
      await writeJson(rest[0] ?? "snapshot.json", snapshot);
      return 0;
    }
    case "fingerprint": {
      const print = await withConnection(env("DATABASE_URL"), (db) => fingerprint(db));
      await writeJson(rest[0] ?? "fingerprint.json", print);
      return 0;
    }
    case "copy-media": {
      const target = join(rest[0] ?? ".", MEDIA_DIR);
      await mkdir(target, { recursive: true });
      const storage = createStorage(loadConfig());
      const references = await withConnection(env("DATABASE_URL"), (db) => mediaReferences(db));
      const keys = [...new Set(references.map((item) => item.key))];
      const missing: string[] = [];
      for (const key of keys) {
        // null só quando a mídia não existe; erro de permissão ou de rede interrompe a cópia.
        const data = await storage.get(key);
        if (data) await writeFile(join(target, key), data);
        else missing.push(key);
      }
      console.log(`${keys.length - missing.length} mídias copiadas.`);
      // A falta vai para o pacote como está: o verificador a aponta, e a origem precisa ser corrigida.
      if (missing.length > 0)
        console.error(`Mídias citadas que não estão no armazenamento: ${missing.length}.`);
      return 0;
    }
    case "rehash": {
      // Só para os testes do verificador: recalcula a lista de arquivos de um
      // pacote alterado de propósito, mantendo as quantidades das tabelas.
      const dir = rest[0] ?? ".";
      const manifest = await readJson<PackageManifest>(join(dir, MANIFEST_FILE));
      manifest.files = await describeFiles(dir);
      manifest.counts.media = manifest.files.filter((file) =>
        file.path.startsWith(`${MEDIA_DIR}/`),
      ).length;
      await writeJson(join(dir, MANIFEST_FILE), manifest);
      return 0;
    }
    case "manifest": {
      const [dir = ".", snapshotFile = ""] = rest;
      await writeManifest(dir, await readJson<Snapshot>(snapshotFile));
      return 0;
    }
    default:
      console.error("Comando desconhecido. Veja o começo de src/hosting-package/cli.ts.");
      return 2;
  }
}

/** Caminho real do script chamado pelo node, ou vazio (node -e, REPL). */
function invokedScript(): string {
  try {
    return process.argv[1] ? realpathSync(process.argv[1]) : "";
  } catch {
    return "";
  }
}

// Só como comando: o make require-check carrega o módulo sem rodar nada.
if (invokedScript() === fileURLToPath(import.meta.url)) {
  run(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (failure: unknown) => {
      // Vai só para a tela de quem roda o verificador, nunca para o relatório.
      console.error((failure as Error).message ?? failure);
      process.exitCode = 3;
    },
  );
}

/** Para os testes. */
export { run as runCommand };
