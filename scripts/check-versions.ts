/**
 * Confere se a versão é a mesma em todos os arquivos que a guardam:
 * package.json, package-lock.json (topo e pacote raiz), o manifest do
 * release-please e a imagem do docker-comp.yml de produção (ADR-020). O release-please atualiza todos no PR de release; não edite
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
  "docker-compose.yml (imagem da aplicação)": composeImageVersion(),
};

/**
 * Versão da imagem da aplicação no docker-compose.yml, nas linhas marcadas para o
 * release-please: a da aplicação e a do agendador, que precisam ser iguais.
 */
function composeImageVersion(): string | undefined {
  const compose = readFileSync(resolve(root, "docker-compose.yml"), "utf8");
  const images = compose.match(/^\s*image: ghcr\.io\/angelojrp\/imobiliaria-aberta:.*$/gm) ?? [];
  const versions = images.map((line) => line.match(/:(\S+) # x-release-please-version$/)?.[1]);
  return new Set(versions).size === 1 ? versions[0] : versions.map(String).join(" e ");
}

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
  `Versão: ${version} no package.json, no package-lock.json, no manifest do release-please e no docker-compose.yml.`,
);
