import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ZipError, ZipReader } from "../portability/zip.js";
import {
  classifyThemeFile,
  shown,
  THEME_FILE_BYTES,
  THEME_LIMITS,
  type ThemeProblem,
  TOO_BIG,
  TOO_MANY_FILES,
} from "./reader.js";

/**
 * Tira um tema do ZIP enviado pelo painel (ADR-030 §7, #594). Aqui só passam o lugar, o
 * nome e o tamanho de cada arquivo, antes de gravar qualquer um; o conteúdo é conferido
 * depois, por readTheme, como o de uma pasta copiada à mão.
 */

/** Maior ZIP aceito: o tema inteiro, sem compactar, já não pode passar disso. */
export const MAX_THEME_ZIP_BYTES = THEME_LIMITS.totalBytes;

/** Entradas do ZIP, com as pastas e os arquivos ocultos, que não vão para o tema. */
const MAX_ENTRIES = 500;

/** Pasta que o macOS acrescenta a um ZIP. */
const MAC_FOLDER = "__MACOSX";

/** Motivo para recusar o caminho de uma entrada, ou null. Vale também para as ocultas. */
function pathProblem(name: string): string | null {
  const segments = name.split(/[\\/]/);
  if (/^[\\/]|^[A-Za-z]:/.test(name) || segments.includes("..")) {
    return "O caminho sai da pasta do tema.";
  }
  if (name.includes("\\") || /\p{Cc}/u.test(name) || segments.some((s) => s === "" || s === ".")) {
    return "Caminho não aceito num ZIP. Gere o ZIP de novo com outro programa.";
  }
  return null;
}

/** Início comum dos arquivos: "" com a ficha na raiz, ou a única pasta, como a do GitHub. */
function themePrefix(names: readonly string[]): string {
  if (names.includes("theme.json")) return "";
  const first = names[0]?.split("/", 1)[0];
  return first !== undefined && names.every((name) => name.startsWith(`${first}/`))
    ? `${first}/`
    : "";
}

/**
 * Grava os arquivos do tema em `directory`, que precisa existir e estar vazia. Devolve os
 * motivos da recusa, ou uma lista vazia. Lança o erro do disco, se houver.
 */
export async function extractTheme(zipPath: string, directory: string): Promise<ThemeProblem[]> {
  const refuse = (message: string, file: string | null = null): ThemeProblem[] => [
    { file: file === null ? null : shown(file), message },
  ];
  let zip: ZipReader;
  try {
    zip = await ZipReader.open(zipPath, MAX_ENTRIES);
  } catch (error) {
    if (error instanceof ZipError) return refuse(error.message.slice(0, 200));
    throw error;
  }
  try {
    const names = [...zip.entries.keys(), ...zip.unreadable];
    const problems = names.flatMap((name) => {
      const message = pathProblem(name);
      return message ? refuse(message, name) : [];
    });
    if (problems.length > 0) return problems.slice(0, THEME_LIMITS.problems);

    // Como na leitura da pasta, os ocultos (.github, .gitignore) não fazem parte do tema.
    const visible = names.filter(
      (name) => !name.split("/").some((part) => part.startsWith(".") || part === MAC_FOLDER),
    );
    const prefix = themePrefix(visible);
    if (!visible.includes(`${prefix}theme.json`)) {
      return refuse(
        "Falta a ficha do tema (theme.json). Ela fica na raiz do ZIP ou dentro da única pasta dele.",
      );
    }
    if (visible.length > THEME_LIMITS.files) return refuse(TOO_MANY_FILES);

    const files: { name: string; path: string; max: number }[] = [];
    let total = 0;
    for (const name of visible) {
      const path = name.slice(prefix.length);
      const entry = zip.entries.get(name);
      if (!entry) {
        problems.push(...refuse("O arquivo tem senha ou uma compactação não aceita.", path));
        continue;
      }
      if (entry.link) {
        problems.push(...refuse("É um link. Ponha no ZIP o próprio arquivo.", path));
        continue;
      }
      const checked = classifyThemeFile(path, entry.size);
      if ("message" in checked) problems.push(...refuse(checked.message, path));
      else files.push({ name, path, max: THEME_FILE_BYTES[checked.kind] });
      total += entry.size;
    }
    if (total > THEME_LIMITS.totalBytes) problems.push(...refuse(TOO_BIG));
    if (problems.length > 0) return problems.slice(0, THEME_LIMITS.problems);

    for (const { name, path, max } of files) {
      let data: Buffer | null;
      try {
        data = await zip.read(name, max);
      } catch (error) {
        if (error instanceof ZipError) return refuse("O arquivo está corrompido no ZIP.", path);
        throw error;
      }
      const target = join(directory, path);
      await mkdir(dirname(target), { recursive: true, mode: 0o750 });
      // wx: nunca grava por cima de outro arquivo nem segue um link.
      await writeFile(target, data ?? "", { flag: "wx", mode: 0o640 });
    }
    return [];
  } finally {
    await zip.close();
  }
}
