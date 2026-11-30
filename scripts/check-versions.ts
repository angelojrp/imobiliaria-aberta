/**
 * Confere se a versão é a mesma em todos os arquivos que a guardam:
 * package.json, package-lock.json (topo e pacote raiz) e o manifest do
 * release-please. O release-please atualiza todos no PR de release; não edite
 * as versões à mão. Uso: npm run check:versions (parte do make verify).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseVersion } from "./release/conventional.js";

const root = resolve(import.meta.dirname, "..");
const readJson = (path: string) => JSON.parse(readFileSync(resolve(root, path), "utf8"));

const version: string = readJson("package.json").version;
const lock = readJson("package-lock.json");
const found: Record<string, unknown> = {
  "package-lock.json": lock.version,
  'package-lock.json (packages[""])': lock.packages?.[""]?.version,
  ".release-please-manifest.json": readJson(".release-please-manifest.json")["."],
};

const errors: string[] = [];
if (!parseVersion(version) || version.startsWith("v")) {
  errors.push(`package.json: versão "${version}" fora do formato X.Y.Z.`);
}
for (const [file, value] of Object.entries(found)) {
  if (value !== version) {
    errors.push(`${file}: versão ${String(value)}, diferente de ${version} do package.json.`);
  }
}

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(
  `Versão: ${version} no package.json, no package-lock.json e no manifest do release-please.`,
);
