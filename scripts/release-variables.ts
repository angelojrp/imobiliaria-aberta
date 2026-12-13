/**
 * Explicações das variáveis do corretor para o release.json do assistente.
 * Uso (wizard.yml): npm run release:variables -- <catálogo da versão publicada>
 * Escreve a lista na saída padrão. Sem o arquivo, ou com um que não serve
 * (versões até a v0.12.0 não têm o catálogo), usa o deste repositório.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CATALOG_FILE, parseCatalog, wizardVariables } from "./variables/catalog.js";

function load(path: string) {
  try {
    const { variables, errors } = parseCatalog(readFileSync(path, "utf8"));
    if (errors.length === 0 && variables.length > 0) return variables;
  } catch {
    // Arquivo ausente: vale o do repositório.
  }
  return null;
}

const file = process.argv[2];
let variables = file ? load(file) : null;
if (!variables) {
  if (file) console.error(`A versão não tem ${CATALOG_FILE} válido: uso o deste repositório.`);
  variables = load(join(resolve(import.meta.dirname, ".."), CATALOG_FILE));
}
if (!variables) {
  console.error(`${CATALOG_FILE} inválido. Rode npm run check:variables.`);
  process.exit(1);
}
process.stdout.write(`${JSON.stringify(wizardVariables(variables))}\n`);
