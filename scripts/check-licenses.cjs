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

// Arquivos de terceiros copiados em assets/ (ADR-008) e site/ (ADR-015):
// cada um precisa da licença ao lado e do aviso no NOTICE.
const { existsSync, readdirSync } = require("node:fs");
const root = resolve(__dirname, "..");
const notice = readFileSync(resolve(root, "NOTICE"), "utf8");
// Fontes: só OFL-1.1, com o texto da licença na mesma pasta. A pasta site/ não
// vai no ZIP da release, então pode faltar.
function fonts(dir, notice) {
  if (!existsSync(resolve(root, dir))) return [];
  return readdirSync(resolve(root, dir))
    .filter((file) => file.endsWith(".woff2"))
    .map((file) => ({ file: `${dir}/${file}`, license: `${dir}/OFL.txt`, notice }));
}
const VENDORED = [
  ...fonts("assets/fonts", "Fonte Figtree"),
  ...fonts("site/fonts", "Fonte Inter"),
  // Temas do projeto (ADR-030): o NOTICE cita o caminho de cada fonte.
  ...readdirSync(resolve(root, "themes")).flatMap((theme) =>
    fonts(`themes/${theme}/fonts`).map((item) => ({ ...item, notice: item.file })),
  ),
  { file: "assets/icones.svg", license: "assets/icons-LICENSE.txt", notice: "Lucide" },
  ...(existsSync(resolve(root, "site/icons/lucide.svg"))
    ? [{ file: "site/icons/lucide.svg", license: "site/icons/LICENSE.txt", notice: "Lucide" }]
    : []),
];
for (const item of VENDORED) {
  if (!existsSync(resolve(root, item.license))) {
    failures.push(`${item.file}: falta a licença ${item.license}`);
  }
  if (!notice.includes(item.notice)) failures.push(`${item.file}: falta o aviso no NOTICE`);
  checked++;
}

if (failures.length > 0) {
  console.error("Licenças não aceitas (ver ADR-005, ADR-008 e ADR-015):");
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
console.log(
  `Licenças: ${checked} pacotes e arquivos conferidos, todos compatíveis com a Apache-2.0.`,
);
