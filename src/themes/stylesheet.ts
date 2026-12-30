import { createHash } from "node:crypto";
import { type Neutrals, palette, paletteVariables, type ThemeNeutrals } from "../site/palette.js";
import type { ThemeSheet } from "./model.js";
import type { Theme } from "./reader.js";

/**
 * CSS de um tema no site público (ADR-030): a ficha vira as variáveis do contrato, com a
 * paleta da cor do corretor calculada contra os fundos do tema, e o theme.css vem no fim.
 * A folha é ligada depois do /assets/site.css, só nas páginas públicas.
 */

/** Início do endereço dos arquivos de um tema. */
export const THEMES_PATH = "/temas";
/** Nome da folha de estilo no endereço: os url() do theme.css partem da pasta dela. */
export const THEME_STYLESHEET = "theme.css";

/** Variável do CSS de cada neutro. */
export const NEUTRAL_VARIABLES: Record<keyof Neutrals, string> = {
  bg: "--bg",
  surface: "--surface",
  surface2: "--surface-2",
  line: "--line",
  lineStrong: "--line-strong",
  field: "--field",
  text: "--text",
  text2: "--text-2",
  muted: "--muted",
};

/** Seletores da aparência escura, os mesmos do CSS base. */
const DARK = ':root[data-aparencia="escura"]';
const DARK_AUTO = ':root:not([data-aparencia="clara"])';

type Font = NonNullable<NonNullable<ThemeSheet["fonts"]>["text"]>;
type Declarations = [name: string, value: string][];

const block = (selector: string, declarations: Declarations) =>
  `${selector}{${declarations.map(([name, value]) => `${name}:${value}`).join(";")}}`;

function modeVariables({ colors, shadows }: ThemeSheet, mode: keyof ThemeNeutrals): Declarations {
  const keys = Object.keys(NEUTRAL_VARIABLES) as (keyof Neutrals)[];
  return [
    ...keys.map((key): [string, string] => [NEUTRAL_VARIABLES[key], colors[mode][key]]),
    ["--sh-1", shadows[mode].small],
    ["--sh-2", shadows[mode].large],
  ];
}

const fontFaces = ({ family, files }: Font) =>
  files.map(({ file, weight, style = "normal" }) =>
    block("@font-face", [
      ["font-family", `"${family}"`],
      ["font-style", style],
      ["font-weight", weight],
      ["font-display", "swap"],
      ["src", `url("${file}") format("woff2")`],
    ]),
  );

/** Folha de estilo do tema com a cor do corretor. Os valores da ficha já vêm conferidos. */
export function themeStylesheet({ sheet, css }: Pick<Theme, "sheet" | "css">, color: string) {
  const { text, title } = sheet.fonts ?? {};
  const stack = ({ family, fallback }: Font) => `"${family}",${fallback}`;
  const light: Declarations = [
    ...modeVariables(sheet, "light"),
    ...Object.entries(sheet.corners).map(([name, size]): [string, string] => [
      `--r-${name}`,
      `${size}px`,
    ]),
    ...(text ? [["--font", stack(text)] as [string, string]] : []),
    ...(title ? [["--font-title", stack(title)] as [string, string]] : []),
    ...paletteVariables(palette(color, sheet.colors)),
  ];
  const dark = modeVariables(sheet, "dark");
  return [
    ...[text, title].flatMap((font) => (font ? fontFaces(font) : [])),
    block(":root", light),
    block(DARK, dark),
    `@media (prefers-color-scheme:dark){${block(DARK_AUTO, dark)}}`,
    css ?? "",
  ].join("\n");
}

/** O que uma página pública precisa para usar um tema. */
export interface PageTheme {
  id: string;
  /** Endereço da folha de estilo, com a versão do conteúdo. */
  stylesheet: string;
  /** O tema troca a fonte do texto: a do projeto não precisa ser carregada antes. */
  ownTextFont: boolean;
}

/** Endereço de um arquivo do tema, versionado pelo conteúdo dele. */
export const themeFileUrl = ({ sheet, fingerprint }: Theme, path: string) =>
  `${THEMES_PATH}/${sheet.id}/${fingerprint}/${path}`;

/** Última folha gerada de cada tema: a cor só muda quando o dono a troca. */
const generated = new WeakMap<Theme, { color: string; css: string; version: string }>();

/** Folha de um tema e o hash do conteúdo, sem gerar de novo para a mesma cor. */
export function stylesheetOf(theme: Theme, color: string) {
  const known = generated.get(theme);
  if (known?.color === color) return known;
  const css = themeStylesheet(theme, color);
  const version = createHash("sha256").update(css).digest("hex").slice(0, 12);
  const sheet = { color, css, version };
  generated.set(theme, sheet);
  return sheet;
}

export function pageTheme(theme: Theme, color: string): PageTheme {
  const { version } = stylesheetOf(theme, color);
  return {
    id: theme.sheet.id,
    stylesheet: `${themeFileUrl(theme, THEME_STYLESHEET)}?v=${version}`,
    ownTextFont: theme.sheet.fonts?.text !== undefined,
  };
}
