/**
 * Notas finais da release: as geradas pelo release-please (arquivo informado)
 * com as seções Segurança, Migrações, Configuração e Contrato do tema. Uso (via
 * make release-notes, no job de publicação do release.yml):
 *   sh scripts/git-input.sh notes vX.Y.Z | npm run release:notes -- <notas.md>
 * Escreve as notas na saída padrão.
 */
import { readFileSync } from "node:fs";
import {
  type ConventionalCommit,
  envVariables,
  mergeNotes,
  parseCommitMessage,
  parseGitInput,
  releaseSections,
} from "./release/conventional.js";
import { CATALOG_FILE, parseCatalog } from "./variables/catalog.js";

const bodyFile = process.argv[2];
if (!bodyFile) {
  console.error("Informe o arquivo com as notas do release-please.");
  process.exit(2);
}

const input = parseGitInput(readFileSync(0, "utf8"));
const commits: ConventionalCommit[] = [];
for (const { message } of input.commits) {
  const result = parseCommitMessage(message);
  if (result.ok) commits.push(result.commit);
}

const previousEnv = envVariables(input.previousEnv ?? "");
const currentEnv = envVariables(readFileSync(".env.example", "utf8"));

// Só as variáveis do corretor entram nas notas, com a explicação do catálogo.
const catalog = parseCatalog(readFileSync(CATALOG_FILE, "utf8"));
if (catalog.errors.length > 0) {
  console.error(`${CATALOG_FILE}:\n- ${catalog.errors.join("\n- ")}`);
  process.exit(1);
}

const sections = releaseSections({
  previousTag: input.previousTag,
  commits,
  migrations: input.files
    .filter(([status, path]) => status === "A" && /^drizzle\/[^/]+\.sql$/.test(path))
    .map(([, path]) => path),
  configAdded: catalog.variables.filter(
    ({ name, audience }) => audience === "site" && currentEnv.has(name) && !previousEnv.has(name),
  ),
  configRemoved: [...previousEnv].filter((name) => !currentEnv.has(name)),
  previousContract: input.previousContract,
  contract: readFileSync("config/theme-contract.json", "utf8"),
});

process.stdout.write(mergeNotes(readFileSync(bodyFile, "utf8"), sections));
