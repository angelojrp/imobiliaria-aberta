/** Documentos gerados para quem faz temas (#593): a referência do contrato e o schema. */
import { readFileSync } from "node:fs";
import { themeJsonSchema } from "../../src/themes/model.js";

/** A mesma lista que test/theme-contract.test.ts confere contra as páginas (#589). */
export const CONTRACT_FILE = "config/theme-contract.json";
export const CONTRACT_GUIDE = "docs/guides/contrato-do-tema.md";
export const THEME_SCHEMA_FILE = "docs/api/themes/theme-v1.schema.json";

export interface ThemeContract {
  version: number;
  variables: { name: string; use: "define" | "read"; description: string }[];
  classes: { name: string; group: string; description: string }[];
}

export const readContract = (): ThemeContract =>
  JSON.parse(readFileSync(CONTRACT_FILE, "utf8")) as ThemeContract;

const cell = (text: string) => text.replaceAll("|", "\\|");

const table = (head: string, rows: [string, string][]) =>
  [
    `| ${head} | Para que serve |`,
    "| --- | --- |",
    ...rows.map(([name, description]) => `| \`${name}\` | ${cell(description)} |`),
  ].join("\n");

export function contractGuide({ version, variables, classes }: ThemeContract): string {
  const of = (use: "define" | "read") =>
    table(
      "Variável",
      variables.filter((item) => item.use === use).map((item) => [item.name, item.description]),
    );
  const groups = [...new Set(classes.map((item) => item.group))];
  return [
    `<!-- Gerado por npm run theme:docs a partir de ${CONTRACT_FILE}. Não edite à mão. -->`,
    "",
    `# Contrato ${version} dos temas`,
    "",
    "As variáveis e as classes das páginas públicas em que um tema pode se apoiar. Dentro desta versão, nenhuma muda de nome nem some. O que não está aqui pode mudar sem aviso. Como usá-las: [Como criar um tema](criar-um-tema.md).",
    "",
    "## Variáveis que o tema define",
    "",
    "Os valores vêm da ficha (`theme.json`): cores, cantos, sombras e fontes. O `theme.css` também pode usá-las.",
    "",
    of("define"),
    "",
    "## Variáveis que o tema só lê",
    "",
    "Vêm da cor que o corretor escolheu ou são cores de estado. Use-as no `theme.css`, sem redefinir.",
    "",
    of("read"),
    "",
    "## Classes",
    "",
    ...groups.flatMap((group) => [
      `### ${group}`,
      "",
      table(
        "Classe",
        classes
          .filter((item) => item.group === group)
          .map((item) => [`.${item.name}`, item.description]),
      ),
      "",
    ]),
  ].join("\n");
}

export const themeSchemaFile = (): string => `${JSON.stringify(themeJsonSchema(), null, 2)}\n`;
