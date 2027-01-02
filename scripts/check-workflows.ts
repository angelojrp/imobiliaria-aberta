/**
 * Confere os workflows do GitHub Actions e as imagens-base: actions pelo SHA,
 * permissões dos jobs, credencial do checkout e digest das imagens. As regras
 * estão em scripts/workflows/rules.ts. Uso: npm run check:workflows (parte do
 * make verify). Sai com código 1 se alguma regra for descumprida.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { composeErrors, dockerfileErrors, workflowErrors } from "./workflows/rules.js";

const root = resolve(import.meta.dirname, "..");
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const readScript = (path: string) => (existsSync(resolve(root, path)) ? read(path) : undefined);

const WORKFLOWS = ".github/workflows";
const workflows = readdirSync(resolve(root, WORKFLOWS))
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => `${WORKFLOWS}/${name}`);

const errors = [
  ...workflows.flatMap((file) => workflowErrors(file, read(file), readScript)),
  ...dockerfileErrors("Dockerfile", read("Dockerfile")),
  ...composeErrors("compose.dev.yaml", read("compose.dev.yaml")),
];

if (errors.length > 0) {
  console.error(errors.join("\n"));
  console.error(
    "\nRegras no handbook de infra, seção 3 (architecture/handbook/handbook-infra.md).",
  );
  process.exit(1);
}
console.log(
  `Workflows: ${workflows.length} arquivos com as actions por SHA e a escrita separada da instalação; imagens-base por digest.`,
);
