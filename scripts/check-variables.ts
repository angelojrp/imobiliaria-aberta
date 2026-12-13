/**
 * Confere se toda variável de ambiente tem explicação completa em
 * config/variables.json e se o roteiro de instalação está em dia com ela.
 * Uso: npm run check:variables (parte do make verify). Com --write
 * (npm run variables:guide), atualiza antes as tabelas do roteiro.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { CATALOG_FILE, parseCatalog, renderGuide } from "./variables/catalog.js";
import { checkVariables } from "./variables/check.js";
import { GUIDE_FILE, ROOT, readSources } from "./variables/sources.js";

const sources = readSources();
const { variables, errors: invalid } = parseCatalog(sources.catalog);
if (process.argv.includes("--write") && invalid.length === 0) {
  sources.guide = renderGuide(sources.guide, variables);
  writeFileSync(join(ROOT, GUIDE_FILE), sources.guide);
}

const errors = checkVariables(sources);
if (errors.length > 0) {
  console.error(`Variáveis de ambiente (${CATALOG_FILE}):\n- ${errors.join("\n- ")}`);
  process.exit(1);
}
console.log(`Variáveis: ${variables.length} explicadas em ${CATALOG_FILE}.`);
