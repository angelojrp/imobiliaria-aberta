// Tema de exemplo dos testes (ADR-030), com um arquivo de cada tipo aceito.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { writeZip } from "../src/portability/zip.js";
import type { ThemeSheet } from "../src/themes/model.js";
import { JPEG, PNG } from "./fixtures/images.js";

export const WOFF2 = Buffer.from("wOF2 conteudo ficticio");

/** Ficha de exemplo, que passa na conferência. */
export const SHEET: ThemeSheet = {
  id: "tema-exemplo",
  name: "Tema de exemplo",
  version: "1.0.0",
  author: "Pessoa Exemplo",
  license: "MIT",
  contract: 1,
  colors: {
    light: {
      bg: "#ffffff",
      surface: "#ffffff",
      surface2: "#f3f4f1",
      line: "#e3e5df",
      lineStrong: "#c5c9bf",
      field: "#858b7f",
      text: "#20241f",
      text2: "#50564e",
      muted: "#646a61",
    },
    dark: {
      bg: "#151816",
      surface: "#1e2220",
      surface2: "#282d2a",
      line: "#343a36",
      lineStrong: "#525a54",
      field: "#7f887f",
      text: "#eff2ed",
      text2: "#c6ccc4",
      muted: "#a3aaa1",
    },
  },
  corners: { sm: 8, md: 12, lg: 18, xl: 24, pill: 999 },
  shadows: {
    light: { small: "0 1px 2px rgba(32,36,31,.08)", large: "0 10px 28px rgba(32,36,31,.12)" },
    dark: { small: "0 1px 2px rgba(0,0,0,.4)", large: "none" },
  },
  fonts: {
    title: {
      family: "Fonte Exemplo",
      fallback: "serif",
      files: [{ file: "fonts/titulo.woff2", weight: "600" }],
    },
  },
};

export const CSS = `
/* Cartões do exemplo */
.card { background: var(--surface) url("images/fundo.png"); }
.hero::after { content: "https://exemplo.test"; background: url( ./images/fundo.png ) }
`;

/** Arquivos de um tema pelo caminho dentro da pasta. */
export type ThemeFiles = Record<string, string | Buffer>;
export const EXAMPLE: ThemeFiles = {
  "theme.json": JSON.stringify(SHEET),
  "theme.css": CSS,
  "preview.jpg": JPEG,
  "fonts/titulo.woff2": WOFF2,
  "fonts/OFL.txt": "Licença fictícia",
  "images/fundo.png": PNG,
  LICENSE: "Licença fictícia",
  "README.md": "# Tema de exemplo",
};

/** Ficha de exemplo com alguns campos trocados. */
export const sheetWith = (change: Record<string, unknown>) =>
  JSON.stringify({ ...SHEET, ...change });

/** Grava os arquivos de um tema em `root/folder` e devolve a pasta. */
export async function writeThemeFiles(root: string, folder: string, files: ThemeFiles = EXAMPLE) {
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, folder, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  return join(root, folder);
}

/** ZIP com os arquivos de um tema; `prefix` é a pasta de dentro, como "tema-main/". */
export async function themeZip(files: ThemeFiles = EXAMPLE, prefix = ""): Promise<Buffer> {
  const entries = Object.entries(files).map(([path, content]) => ({
    name: prefix + path,
    data: Buffer.from(content),
    compress: true,
  }));
  const parts: Buffer[] = [];
  for await (const part of writeZip(entries)) parts.push(part);
  return Buffer.concat(parts);
}
