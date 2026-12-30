/**
 * Comandos de quem faz temas (#593, docs/guides/criar-um-tema.md):
 *
 *   node dist/themes/cli.js check <pasta do tema>
 *   node dist/themes/cli.js zip <pasta do tema> [pasta de saída]
 *
 * No repositório, `npm run theme:check` e `npm run theme:zip`. Não precisam de banco
 * nem de variável de ambiente. Saem com 1 quando o tema é recusado e 2 no uso errado.
 */
import { realpath, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isInside } from "../paths.js";
import { writeZip } from "../portability/zip.js";
import { THEME_CONTRACT } from "./model.js";
import { checkTheme, themeZipEntries, themeZipName } from "./package.js";
import type { Theme, ThemeCheck } from "./reader.js";

const USAGE = `Uso:
  check <pasta do tema>                  confere o tema e lista o que corrigir
  zip <pasta do tema> [pasta de saída]   confere e gera o ZIP (padrão: a pasta atual)`;

export interface CliOutput {
  log(line: string): void;
  error(line: string): void;
  /** Pasta atual, base dos caminhos relativos; os testes passam outra. */
  cwd?: string;
}

function report(result: ThemeCheck & { ok: false }, output: CliOutput): number {
  const total = result.problems.length;
  const what = total === 1 ? "1 problema" : `${total} problemas`;
  output.error(`Tema recusado: ${what} para corrigir.`);
  for (const { file, message } of result.problems) {
    output.error(`- ${file ?? "tema"}: ${message}`);
  }
  return 1;
}

function approved({ sheet }: Theme, output: CliOutput): void {
  output.log(
    `Tema aprovado: ${sheet.name} ${sheet.version} (${sheet.id}), contrato ${THEME_CONTRACT}.`,
  );
  output.log(
    "A conferência não mede o que o theme.css muda: confira as páginas no claro e no escuro, o CRECI, os avisos de privacidade, o foco e o toque.",
  );
}

async function zip(theme: Theme, folder: string, output: CliOutput): Promise<number> {
  const target = await realpath(folder).catch(() => null);
  if (target === null) {
    output.error(`A pasta de saída não existe: ${folder}`);
    return 2;
  }
  // Um ZIP dentro do tema o reprovaria na próxima conferência.
  if (isInside(theme.directory, target)) {
    output.error("Escolha uma pasta de saída fora da pasta do tema.");
    return 2;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of writeZip(await themeZipEntries(theme))) chunks.push(chunk);
  const file = join(target, themeZipName(theme));
  // Escreve ao lado e renomeia: uma falha não deixa um ZIP pela metade.
  await writeFile(`${file}.parcial`, Buffer.concat(chunks));
  await rename(`${file}.parcial`, file);
  output.log(`ZIP gerado: ${file}`);
  return 0;
}

export async function runThemeCli(args: string[], output: CliOutput): Promise<number> {
  const [command, path, out, ...rest] = args;
  const known = command === "check" ? out === undefined : command === "zip" && rest.length === 0;
  if (!known || !path) {
    output.error(USAGE);
    return 2;
  }
  const cwd = output.cwd ?? process.cwd();
  const result = await checkTheme(resolve(cwd, path));
  if (!result.ok) return report(result, output);
  approved(result.theme, output);
  return command === "zip" ? zip(result.theme, resolve(cwd, out ?? "."), output) : 0;
}

// Só na execução direta. Sem top-level await, como em db/migrate.ts.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runThemeCli(process.argv.slice(2), {
    log: (line) => console.log(line),
    error: (line) => console.error(line),
  }).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    },
  );
}
