/**
 * Confere a versão do projeto antes da publicação (parte do make verify):
 * package.json e package-lock.json com a mesma versão X.Y.Z e, a partir da
 * primeira versão, notas revisadas em docs/releases/vX.Y.Z.md.
 * Uso: npm run check:release
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { notesProblems, parseVersion } from "./release/conventional.js";

const root = resolve(import.meta.dirname, "..");
const readJson = (path: string) => JSON.parse(readFileSync(resolve(root, path), "utf8"));

const errors: string[] = [];
const version: string = readJson("package.json").version;
const lock = readJson("package-lock.json");

if (!parseVersion(version) || version.startsWith("v")) {
  errors.push(`package.json: versão "${version}" fora do formato X.Y.Z.`);
}
if (lock.version !== version || lock.packages?.[""]?.version !== version) {
  errors.push(
    `package-lock.json: versão diferente da do package.json (${version}). Rode make release-prepare ou npm install.`,
  );
}

const releases = resolve(root, "docs/releases");
const notesFile = `docs/releases/v${version}.md`;
if (version !== "0.0.0") {
  if (!existsSync(resolve(root, notesFile))) {
    errors.push(`${notesFile} não existe: toda versão publicada tem notas.`);
  } else {
    for (const problem of notesProblems(readFileSync(resolve(root, notesFile), "utf8"))) {
      errors.push(`${notesFile}: ${problem}.`);
    }
  }
}
if (existsSync(releases)) {
  for (const file of readdirSync(releases)) {
    if (file !== "README.md" && !/^v\d+\.\d+\.\d+\.md$/.test(file)) {
      errors.push(`docs/releases/${file}: nome fora do padrão vX.Y.Z.md.`);
    }
  }
}

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(
  version === "0.0.0"
    ? "Versão: 0.0.0, nenhuma versão publicada ainda."
    : `Versão: ${version}, notas em ${notesFile} prontas.`,
);
