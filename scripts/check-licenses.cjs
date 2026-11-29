// Confere as licenças de todas as dependências do package-lock.json contra a
// lista de licenças compatíveis com a Apache-2.0 (ADR-005). Falha com licença
// fora da lista ou ausente. Expressões SPDX com OR passam se uma das opções for
// aceita; com AND, todas as partes precisam ser aceitas.
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");

// Mantenha igual a dependency_licenses.allowed no blueprint-infra.
const ALLOWED = new Set([
  "0BSD",
  "Apache-2.0",
  "BlueOak-1.0.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "CC0-1.0",
  "ISC",
  "MIT",
  "MIT-0",
  "MPL-2.0",
  "Unlicense",
]);

function accepted(expression) {
  const clean = expression.replace(/[()]/g, " ").trim();
  return clean
    .split(/\s+OR\s+/)
    .some((option) => option.split(/\s+AND\s+/).every((id) => ALLOWED.has(id.trim())));
}

const lock = JSON.parse(readFileSync(resolve(__dirname, "..", "package-lock.json"), "utf8"));
const failures = [];
let checked = 0;
for (const [path, info] of Object.entries(lock.packages ?? {})) {
  if (path === "" || info.link) continue;
  checked++;
  const license = info.license;
  if (typeof license !== "string" || !accepted(license)) {
    const name = path.replace(/^.*node_modules\//, "");
    failures.push(`${name}@${info.version}: ${license ?? "sem licença declarada"}`);
  }
}

if (failures.length > 0) {
  console.error("Licenças não aceitas (ver ADR-005):");
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
console.log(`Licenças: ${checked} pacotes conferidos, todos compatíveis com a Apache-2.0.`);
