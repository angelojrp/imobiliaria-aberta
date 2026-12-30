/**
 * Conferência e ZIP de um tema para quem faz temas (#593): as mesmas regras com que o
 * site lê a pasta de THEMES_DIR.
 */
import { basename, resolve } from "node:path";
import type { ZipInput } from "../portability/zip.js";
import { BASE_THEME_ID } from "./model.js";
import {
  readTheme,
  readThemeContent,
  readThemes,
  type Theme,
  type ThemeCheck,
  takenIdMessage,
} from "./reader.js";

/** Ids que um tema de fora não pode usar: o do Reto e os dos temas do projeto. */
export async function reservedThemeIds(appRoot?: string): Promise<Set<string>> {
  // Sem THEMES_DIR, o leitor só olha a pasta themes/ do projeto.
  const { themes, refused } = await readThemes({
    themesDir: "",
    mediaDir: "",
    production: false,
    ...(appRoot === undefined ? {} : { appRoot }),
  });
  return new Set([
    BASE_THEME_ID,
    ...themes.map((theme) => theme.sheet.id),
    ...refused.flatMap((theme) => theme.id ?? []),
  ]);
}

/** Confere a pasta de um tema de fora, como o painel faria. */
export async function checkTheme(path: string, appRoot?: string): Promise<ThemeCheck> {
  const folder = basename(resolve(path));
  const result = await readTheme(path, { origin: "external", folder });
  const id = result.ok ? result.theme.sheet.id : result.id;
  if (id === null || !(await reservedThemeIds(appRoot)).has(id)) return result;
  const taken = { file: "theme.json", message: takenIdMessage(id, "project") };
  return result.ok
    ? { ok: false, id, name: result.theme.sheet.name, problems: [taken] }
    : { ...result, problems: [...result.problems, taken] };
}

/** Nome do ZIP de um tema: meu-tema-1.0.0.zip. */
export const themeZipName = ({ sheet }: Theme) => `${sheet.id}-${sheet.version}.zip`;

/**
 * Entradas do ZIP de um tema aceito: uma pasta com o id e, nela, só os arquivos
 * conferidos. Extraído dentro de THEMES_DIR, o ZIP já instala o tema.
 */
export async function themeZipEntries(theme: Theme): Promise<ZipInput[]> {
  const entries: ZipInput[] = [];
  for (const file of theme.files) {
    const data = await readThemeContent(theme, file);
    if (!data) throw new Error(`${file.path}: o arquivo mudou durante a leitura. Tente de novo.`);
    const compress = file.kind !== "font" && file.kind !== "image";
    entries.push({ name: `${theme.sheet.id}/${file.path}`, data, compress });
  }
  return entries;
}
