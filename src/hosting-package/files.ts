import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { createInterface } from "node:readline";
import {
  DATABASE_FILE,
  INSTRUCTIONS_FILE,
  MANIFEST_FILE,
  MEDIA_DIR,
  manifestErrors,
  PACKAGE_FORMAT,
  PACKAGE_MAJOR,
  type PackageFile,
  type PackageManifest,
} from "./format.js";
import { type CheckResult, check, error, type Finding, info, listed, warning } from "./report.js";

/** Lê e confere o manifest.json. Sem manifesto legível, nada mais pode ser conferido. */
export async function readManifest(
  dir: string,
): Promise<{ manifest?: PackageManifest; findings: Finding[] }> {
  let raw: string;
  try {
    raw = await readFile(join(dir, MANIFEST_FILE), "utf8");
  } catch {
    return { findings: [error(`O pacote não tem o ${MANIFEST_FILE} na raiz.`)] };
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { findings: [error(`O ${MANIFEST_FILE} não é um JSON válido.`)] };
  }
  const format = (value as { format?: unknown } | null)?.format;
  if (format !== PACKAGE_FORMAT) {
    return { findings: [error(`O ${MANIFEST_FILE} não é de um pacote ${PACKAGE_FORMAT}.`)] };
  }
  const version = String((value as { formatVersion?: unknown }).formatVersion ?? "");
  const major = Number(version.split(".")[0]);
  if (Number.isInteger(major) && major > PACKAGE_MAJOR) {
    return {
      findings: [
        error(
          `O pacote é do formato ${version}, mais novo que o deste verificador (${PACKAGE_MAJOR}.x). Use a versão mais recente do verificador.`,
        ),
      ],
    };
  }
  const problems = manifestErrors(value);
  if (problems.length > 0) {
    return {
      findings: problems.map((problem) => error(`${MANIFEST_FILE} fora do formato em ${problem}`)),
    };
  }
  const manifest = value as PackageManifest;
  const findings: Finding[] = [];
  if (manifest.application.modified && !manifest.application.changes?.trim()) {
    findings.push(
      warning("O pacote vem de uma versão modificada, mas o manifesto não diz o que ela muda."),
    );
  }
  return { manifest, findings };
}

/** SHA-256 e tamanho do arquivo, lido em fluxo. */
export async function hashFile(path: string): Promise<{ size: number; sha256: string }> {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
    size += (chunk as Buffer).length;
  }
  return { size, sha256: hash.digest("hex") };
}

/**
 * Todos os itens da pasta, com o caminho relativo em barras normais. Link
 * simbólico, dispositivo ou qualquer coisa que não seja arquivo ou pasta vai
 * para `unsafe`: o pacote só tem arquivos comuns.
 */
export async function listPackage(dir: string): Promise<{ files: string[]; unsafe: string[] }> {
  const files: string[] = [];
  const unsafe: string[] = [];
  const walk = async (current: string) => {
    for (const entry of await readdir(current)) {
      const path = join(current, entry);
      const name = relative(dir, path).split(sep).join("/");
      const stat = await lstat(path);
      if (stat.isDirectory()) await walk(path);
      else if (stat.isFile()) files.push(name);
      else unsafe.push(name);
    }
  };
  await walk(dir);
  return { files: files.sort(), unsafe: unsafe.sort() };
}

/** Lista de arquivos do manifesto a partir da pasta: usada por quem monta o pacote. */
export async function describeFiles(dir: string): Promise<PackageFile[]> {
  const { files } = await listPackage(dir);
  const described: PackageFile[] = [];
  for (const path of files) {
    if (path === MANIFEST_FILE) continue;
    described.push({ path, ...(await hashFile(join(dir, path))) });
  }
  return described;
}

/**
 * Comandos que não fazem parte de uma cópia de dados: criam usuários, mudam
 * permissões, escolhem outro banco ou criam objetos fora da estrutura oficial
 * (gatilhos, rotinas, eventos, visões). Num dump, cada comando começa numa
 * linha, e as quebras de linha dos dados vêm escapadas, então as linhas de
 * INSERT não são examinadas e um texto cadastrado não gera alarme falso.
 */
const FORBIDDEN_SQL: { pattern: RegExp; label: string }[] = [
  {
    pattern: /^\s*(\/\*!\d*\s*)?CREATE\s+USER\b/i,
    label: "cria usuário do servidor (CREATE USER)",
  },
  { pattern: /^\s*(\/\*!\d*\s*)?(ALTER|DROP|RENAME)\s+USER\b/i, label: "muda usuário do servidor" },
  { pattern: /^\s*(\/\*!\d*\s*)?GRANT\b/i, label: "dá permissão (GRANT)" },
  { pattern: /^\s*(\/\*!\d*\s*)?REVOKE\b/i, label: "tira permissão (REVOKE)" },
  { pattern: /^\s*(\/\*!\d*\s*)?SET\s+PASSWORD\b/i, label: "define senha (SET PASSWORD)" },
  { pattern: /^\s*(\/\*!\d*\s*)?CREATE\s+(DATABASE|SCHEMA)\b/i, label: "cria um banco" },
  { pattern: /^\s*(\/\*!\d*\s*)?USE\s/i, label: "escolhe o banco pelo nome (USE)" },
  { pattern: /\bDEFINER\s*=/i, label: "fixa o dono de um objeto (DEFINER)" },
  {
    // O mysqldump quebra o comando em comentários: /*!50003 CREATE*/ ... /*!50003 TRIGGER ...
    pattern: /\bCREATE\b.*\b(TRIGGER|PROCEDURE|FUNCTION|EVENT|VIEW)\b|^\s*\/\*!\d+\s+VIEW\b/i,
    label: "cria gatilho, rotina, evento ou visão, fora da estrutura oficial",
  },
  {
    pattern: /^\s*(\/\*!\d*\s*)?SET\s+(@@)?(GLOBAL|PERSIST)\b/i,
    label: "muda configuração global do servidor",
  },
  {
    pattern: /\bmysql\.(user|db|global_priv)\b/i,
    label: "mexe nas tabelas de usuários do servidor",
  },
];

/** Linhas do SQL com comando proibido (só o número da linha e o motivo). */
export async function scanSql(path: string): Promise<Finding[]> {
  const hits = new Map<string, number[]>();
  const lines = createInterface({
    input: createReadStream(path),
    crlfDelay: Number.POSITIVE_INFINITY,
  });
  let number = 0;
  for await (const line of lines) {
    number += 1;
    if (/^\s*INSERT\s+INTO\b/i.test(line) || /^\s*--/.test(line)) continue;
    for (const rule of FORBIDDEN_SQL) {
      if (!rule.pattern.test(line)) continue;
      const found = hits.get(rule.label) ?? [];
      found.push(number);
      hits.set(rule.label, found);
    }
  }
  return [...hits].map(([label, numbers]) =>
    error(`${DATABASE_FILE}: ${label}, na linha ${listed(numbers.map(String), 5)}.`),
  );
}

/**
 * Etapa 1: arquivos. Confere a lista do manifesto com a pasta (nada a mais,
 * nada a menos), o tamanho e a soma de cada arquivo, as partes obrigatórias,
 * a quantidade de mídias e os comandos do SQL.
 */
export async function checkFiles(dir: string, manifest: PackageManifest): Promise<CheckResult> {
  const findings: Finding[] = [];
  const { files, unsafe } = await listPackage(dir);
  if (unsafe.length > 0) {
    findings.push(error(`O pacote tem itens que não são arquivos comuns: ${listed(unsafe)}.`));
  }
  const present = new Set(files.filter((path) => path !== MANIFEST_FILE));
  const declared = new Map<string, PackageFile>();
  const repeated: string[] = [];
  for (const file of manifest.files) {
    if (declared.has(file.path)) repeated.push(file.path);
    declared.set(file.path, file);
  }
  if (repeated.length > 0) {
    findings.push(error(`O manifesto repete arquivos: ${listed(repeated)}.`));
  }
  for (const required of [DATABASE_FILE, INSTRUCTIONS_FILE]) {
    if (!declared.has(required) || !present.has(required)) {
      findings.push(error(`Falta o ${required}, parte obrigatória do pacote.`));
    }
  }
  const missing = [...declared.keys()].filter((path) => !present.has(path));
  if (missing.length > 0) {
    findings.push(error(`Arquivos do manifesto que faltam no pacote: ${listed(missing)}.`));
  }
  const extra = [...present].filter((path) => !declared.has(path));
  if (extra.length > 0) {
    findings.push(error(`Arquivos do pacote fora do manifesto: ${listed(extra)}.`));
  }
  const changed: string[] = [];
  for (const [path, file] of declared) {
    if (!present.has(path)) continue;
    const actual = await hashFile(join(dir, path));
    if (actual.size !== file.size || actual.sha256 !== file.sha256) changed.push(path);
  }
  if (changed.length > 0) {
    findings.push(
      error(`Arquivos com tamanho ou soma SHA-256 diferente do manifesto: ${listed(changed)}.`),
    );
  }
  const media = [...present].filter((path) => path.startsWith(`${MEDIA_DIR}/`)).length;
  if (media !== manifest.counts.media) {
    findings.push(
      error(`O manifesto diz ${manifest.counts.media} mídias, e o pacote tem ${media} em media/.`),
    );
  }
  if (present.has(DATABASE_FILE)) findings.push(...(await scanSql(join(dir, DATABASE_FILE))));
  if (!findings.some((finding) => finding.level === "error")) {
    findings.push(info(`${present.size} arquivos conferidos, ${media} deles em media/.`));
  }
  return check("files", "Manifesto e arquivos", findings);
}
