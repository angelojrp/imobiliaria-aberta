/**
 * Prepara a próxima versão: calcula o número SemVer pelos commits desde a
 * última tag vX.Y.Z, atualiza package.json e package-lock.json e gera o
 * rascunho das notas em docs/releases/vX.Y.Z.md. Uso (via make release-prepare):
 *   sh scripts/git-input.sh release | npm run release:prepare [-- X.Y.Z]
 * O número explícito substitui o calculado (por exemplo, para a 1.0.0).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  bumpFor,
  type ConventionalCommit,
  compareVersions,
  envVariables,
  formatVersion,
  nextVersion,
  parseCommitMessage,
  parseGitInput,
  parseVersion,
  renderNotes,
  setLockVersion,
  setTopLevelVersion,
} from "./release/conventional.js";

const root = resolve(import.meta.dirname, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const input = parseGitInput(readFileSync(0, "utf8"));
const packageJson = read("package.json");
const packageVersion = (JSON.parse(packageJson) as { version: string }).version;

const current = parseVersion(input.previousTag ?? packageVersion);
if (!current) fail(`Versão atual inválida: ${input.previousTag ?? packageVersion}.`);

const commits: ConventionalCommit[] = [];
const ignored: string[] = [];
for (const { hash, message } of input.commits) {
  const result = parseCommitMessage(message);
  if (result.ok) commits.push(result.commit);
  else ignored.push(`${hash.slice(0, 7)} ${message.split("\n")[0]}`);
}

const requested = process.argv[2];
let next: readonly [number, number, number];
if (requested) {
  const parsed = parseVersion(requested);
  if (!parsed) fail(`Versão pedida inválida: ${requested} (use X.Y.Z).`);
  if (compareVersions(parsed, current) <= 0) {
    fail(
      `A versão pedida (${requested}) precisa ser maior que a atual (${formatVersion(current)}).`,
    );
  }
  next = parsed;
} else {
  const bump = bumpFor(commits);
  if (!bump) {
    fail(
      `Nenhum commit feat, fix, perf ou incompatível desde ${input.previousTag ?? "o início"}: nada a publicar. Para publicar mesmo assim, informe o número: make release-prepare VERSION=X.Y.Z.`,
    );
  }
  next = nextVersion(current, bump);
}

const version = formatVersion(next);
const notesPath = `docs/releases/v${version}.md`;
if (existsSync(resolve(root, notesPath))) fail(`${notesPath} já existe.`);

const previousEnv = input.previousEnv === undefined ? undefined : envVariables(input.previousEnv);
const currentEnv = envVariables(read(".env.example"));
const changed = new Set(input.files.map(([, path]) => path));

const notes = renderNotes({
  version,
  previousTag: input.previousTag,
  commits,
  migrations: input.files
    .filter(([status, path]) => status === "A" && /^drizzle\/[^/]+\.sql$/.test(path))
    .map(([, path]) => path),
  configAdded: previousEnv ? [...currentEnv].filter((name) => !previousEnv.has(name)) : [],
  configRemoved: previousEnv ? [...previousEnv].filter((name) => !currentEnv.has(name)) : [],
  configChanged: changed.has(".env.example") || changed.has("src/config.ts"),
});

writeFileSync(resolve(root, "package.json"), setTopLevelVersion(packageJson, version));
writeFileSync(
  resolve(root, "package-lock.json"),
  setLockVersion(read("package-lock.json"), version),
);
mkdirSync(resolve(root, "docs/releases"), { recursive: true });
writeFileSync(resolve(root, notesPath), notes);

console.log(`Versão ${formatVersion(current)} → ${version}.`);
console.log(`Atualizados: package.json, package-lock.json. Rascunho das notas: ${notesPath}.`);
if (ignored.length > 0) {
  console.log(`\nCommits fora do padrão, ignorados no cálculo:\n  ${ignored.join("\n  ")}`);
}
console.log(
  `\nRevise ${notesPath}, apague as marcas REVISAR e abra o PR "chore(release): v${version}" para a develop.`,
);
