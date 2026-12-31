import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { detectImageFormat } from "../media/images.js";
import { APP_ROOT, canonicalPath, isInside } from "../paths.js";
import { contrastProblems } from "./contrast.js";
import { cssProblems } from "./css.js";
import { BASE_THEME_ID, FILE_NAME_PATTERN, sheetProblems, type ThemeSheet } from "./model.js";

/**
 * Leitor dos temas (ADR-030): lê as pastas de themes/ e de THEMES_DIR e confere cada
 * tema antes de alguém usá-lo. É a única porta de entrada de um arquivo de tema.
 *
 * Nada aqui lança erro por causa de um tema ou da pasta: o que não serve volta com o
 * motivo em português, e os outros temas continuam valendo. Os motivos citam só nomes
 * dentro da pasta dos temas, nunca o caminho no servidor.
 */

const KB = 1024;
const MB = 1024 * KB;

/** Limites de cada tema e da pasta. */
export const THEME_LIMITS = {
  /** Subpastas lidas em cada pasta de temas. */
  themes: 50,
  /** Arquivos de um tema, fora os ocultos. */
  files: 60,
  totalBytes: 10 * MB,
  /** Motivos guardados por tema recusado. */
  problems: 50,
} as const;

export type ThemeFileKind = "sheet" | "css" | "font" | "image" | "text";

/** Tamanho máximo de um arquivo de cada tipo. */
export const THEME_FILE_BYTES: Record<ThemeFileKind, number> = {
  sheet: 64 * KB,
  css: 256 * KB,
  font: 1 * MB,
  image: 2 * MB,
  text: 256 * KB,
};

export type ThemeOrigin = "project" | "external";

export interface ThemeFile {
  /** Caminho dentro do tema, com barra: fonts/titulo.woff2. */
  path: string;
  kind: ThemeFileKind;
  size: number;
  /** SHA-256 do conteúdo conferido; só nas fontes e imagens, que o site serve. */
  hash?: string;
}

export interface Theme {
  origin: ThemeOrigin;
  /** Nome da subpasta em themes/ ou em THEMES_DIR. */
  folder: string;
  /** Caminho real da pasta do tema no servidor; não vai para a tela. */
  directory: string;
  sheet: ThemeSheet;
  /** O theme.css conferido, ou null sem ele. */
  css: string | null;
  /** Miniatura da escolha, dentro do tema, ou null sem ela. */
  preview: string | null;
  files: ThemeFile[];
  /** Hash de tudo o que o site usa do tema: muda o endereço quando o conteúdo muda. */
  fingerprint: string;
}

export interface ThemeProblem {
  /** Arquivo ou pasta dentro do tema; null quando é o tema todo. */
  file: string | null;
  message: string;
}

export interface RefusedTheme {
  origin: ThemeOrigin;
  folder: string;
  /** Da ficha, quando ela pôde ser lida. */
  id: string | null;
  name: string | null;
  problems: ThemeProblem[];
}

/** Situação de THEMES_DIR: sem a variável, em uso, ou não usada, com o motivo. */
export type ExternalFolder =
  | { status: "unset" }
  | { status: "ready" }
  | { status: "unusable"; reason: string };

export interface ThemeCatalog {
  /** Temas aceitos: os do projeto e depois os de fora. O Reto não tem pasta e não aparece. */
  themes: Theme[];
  refused: RefusedTheme[];
  external: ExternalFolder;
}

export type ThemeCheck =
  | { ok: true; theme: Theme }
  | { ok: false; id: string | null; name: string | null; problems: ThemeProblem[] };

const ACCEPTED =
  "Um tema só tem theme.json, theme.css, a miniatura preview.jpg, fontes .woff2 em fonts/, imagens .png, .jpg ou .webp em images/ e textos .md, .txt ou LICENSE.";

const IMAGE = /\.(?:png|jpe?g|webp)$/i;
const TEXT = /^(?:.+\.(?:md|txt)|(?:LICEN[CS]E|COPYING|NOTICE)(?:-\w+)?)$/i;
const FOLDERS = ["fonts", "images"];

/** Tipo de um arquivo pelo lugar e pela extensão, ou null se não for aceito. */
function kindOf(folder: string, name: string): ThemeFileKind | null {
  if (TEXT.test(name)) return "text";
  if (folder === "fonts") return /\.woff2$/i.test(name) ? "font" : null;
  if (folder === "images") return IMAGE.test(name) ? "image" : null;
  if (name === "theme.json") return "sheet";
  if (name === "theme.css") return "css";
  return /^preview\.(?:png|jpe?g|webp)$/i.test(name) ? "image" : null;
}

/** Nome de um arquivo do disco num motivo: curto e sem caracteres de controle. */
export const shown = (name: string) => name.replace(/\p{C}/gu, "?").slice(0, 100);
const size = (bytes: number) => (bytes >= MB ? `${bytes / MB} MB` : `${bytes / KB} KB`);

/** Motivos que valem para o tema todo, iguais na leitura da pasta e no envio por ZIP. */
export const TOO_MANY_FILES = `Mais de ${THEME_LIMITS.files} arquivos no tema.`;
export const TOO_BIG = `Tema grande demais. O limite é ${size(THEME_LIMITS.totalBytes)} no total.`;

/**
 * Confere o lugar, o nome e o tamanho de um arquivo pelo caminho dentro do tema, sem ler
 * o conteúdo: o tipo dele, ou o motivo da recusa.
 */
export function classifyThemeFile(
  path: string,
  bytes: number,
): { kind: ThemeFileKind } | { message: string } {
  const slash = path.lastIndexOf("/");
  const folder = path.slice(0, Math.max(slash, 0));
  const name = path.slice(slash + 1);
  if (folder !== "" && !FOLDERS.includes(folder))
    return { message: `Pasta não aceita. ${ACCEPTED}` };
  const kind = kindOf(folder, name);
  if (kind === null) return { message: `Arquivo não aceito. ${ACCEPTED}` };
  if (!FILE_NAME_PATTERN.test(name)) {
    return {
      message:
        "Nome não aceito. Use letras sem acento, números, ponto, hífen e sublinhado, até 100 caracteres.",
    };
  }
  if (bytes > THEME_FILE_BYTES[kind]) {
    return { message: `Arquivo grande demais. O limite é ${size(THEME_FILE_BYTES[kind])}.` };
  }
  return { kind };
}

const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code;

/** Motivo de uma falha de leitura; `what` é, por exemplo, "a pasta do tema". */
function ioMessage(what: string, error: unknown): string {
  switch (errorCode(error)) {
    case "EACCES":
    case "EPERM":
      return `O site não tem permissão para ler ${what}.`;
    case "ENOENT":
      return `O site não encontrou ${what}.`;
    case "ENOTDIR":
      return `O site não conseguiu abrir ${what}: não é uma pasta.`;
    default:
      return `O site não conseguiu ler ${what}.`;
  }
}

/** Conteúdo de um arquivo comum, só até o limite. Nunca segue um link. */
async function readRegularFile(path: string, max: number): Promise<Buffer> {
  // NONBLOCK: abrir um arquivo trocado por um canal (FIFO) não trava o site.
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const handle = await open(path, flags);
  try {
    if (!(await handle.stat()).isFile()) throw new Error("não é um arquivo comum");
    const buffer = Buffer.alloc(max);
    let length = 0;
    while (length < max) {
      const { bytesRead } = await handle.read(buffer, length, max - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    return buffer.subarray(0, length);
  } finally {
    await handle.close();
  }
}

/** Texto UTF-8, sem a marca de ordem dos bytes; null com bytes de outra codificação. */
function decode(data: Buffer): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return null;
  }
}

/** Arquivos de um tema pela lista das pastas, sem ler o conteúdo. */
async function listFiles(root: string, problems: ThemeProblem[]): Promise<ThemeFile[]> {
  const files: ThemeFile[] = [];
  let seen = 0;

  const visit = async (folder: string): Promise<void> => {
    let names: string[];
    try {
      names = (await readdir(join(root, folder))).sort();
    } catch (error) {
      problems.push({ file: folder || null, message: ioMessage("a pasta", error) });
      return;
    }
    for (const name of names) {
      // Ocultos (.git, .gitignore, .DS_Store) não fazem parte do tema: nunca são lidos.
      if (name.startsWith(".")) continue;
      if (++seen > THEME_LIMITS.files) return;
      const path = folder ? `${folder}/${name}` : name;
      const refuse = (message: string) => problems.push({ file: shown(path), message });
      try {
        const full = join(root, path);
        const info = await lstat(full);
        if (info.isSymbolicLink()) {
          // Um link para dentro do próprio tema é ignorado; os outros reprovam.
          const target = await realpath(full).catch(() => null);
          if (target === null) refuse("É um link quebrado.");
          else if (!isInside(root, target)) refuse("É um link para fora da pasta do tema.");
        } else if (info.isDirectory()) {
          if (folder === "" && FOLDERS.includes(name)) await visit(name);
          else refuse(`Pasta não aceita. ${ACCEPTED}`);
        } else if (!info.isFile()) {
          refuse(`Arquivo não aceito. ${ACCEPTED}`);
        } else {
          const checked = classifyThemeFile(path, info.size);
          if ("message" in checked) refuse(checked.message);
          else files.push({ path, kind: checked.kind, size: info.size });
        }
      } catch (error) {
        refuse(ioMessage("o arquivo", error));
      }
    }
  };

  await visit("");
  if (seen > THEME_LIMITS.files) {
    problems.push({ file: null, message: TOO_MANY_FILES });
  }
  if (files.reduce((sum, file) => sum + file.size, 0) > THEME_LIMITS.totalBytes) {
    problems.push({ file: null, message: TOO_BIG });
  }
  return files;
}

/** O conteúdo de uma imagem ou fonte é do tipo que a extensão diz. */
function matchesExtension({ path, kind }: ThemeFile, header: Buffer): boolean {
  if (kind === "font") return header.toString("latin1", 0, 4) === "wOF2";
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return detectImageFormat(header) === (extension === "jpg" ? "jpeg" : extension);
}

/**
 * Lê e confere a pasta de um tema. A própria pasta pode ser um link; dentro dela, nada
 * é lido de fora. Serve à leitura do site, ao comando de conferência (#593) e ao envio
 * por ZIP (#594).
 */
export async function readTheme(
  path: string,
  { origin, folder }: { origin: ThemeOrigin; folder: string },
): Promise<ThemeCheck> {
  const problems: ThemeProblem[] = [];
  const refused = (id: string | null = null, name: string | null = null): ThemeCheck => {
    const extra = problems.length - THEME_LIMITS.problems;
    const list = problems.slice(0, THEME_LIMITS.problems);
    if (extra > 0) list.push({ file: null, message: `Há mais ${extra} problemas neste tema.` });
    return { ok: false, id, name, problems: list };
  };

  let root: string;
  try {
    root = await realpath(path);
  } catch (error) {
    problems.push({ file: null, message: ioMessage("a pasta do tema", error) });
    return refused();
  }

  const files = await listFiles(root, problems);
  const find = (kind: ThemeFileKind) => files.find((file) => file.kind === kind);

  /** Texto da ficha ou do CSS; undefined, com o motivo guardado, quando não dá para ler. */
  const readText = async ({ path: file, kind }: ThemeFile): Promise<string | undefined> => {
    try {
      const data = await readRegularFile(join(root, file), THEME_FILE_BYTES[kind] + 1);
      // O arquivo pode ter crescido depois da lista.
      if (data.length > THEME_FILE_BYTES[kind]) {
        problems.push({ file, message: "O arquivo mudou durante a leitura." });
        return undefined;
      }
      const text = decode(data);
      if (text !== null) return text;
      problems.push({ file, message: "O texto precisa estar em UTF-8." });
    } catch (error) {
      problems.push({ file, message: ioMessage("o arquivo", error) });
    }
    return undefined;
  };

  for (const file of files) {
    if (file.kind !== "font" && file.kind !== "image") continue;
    try {
      const data = await readRegularFile(join(root, file.path), file.size + 1);
      if (data.length !== file.size) {
        problems.push({ file: file.path, message: "O arquivo mudou durante a leitura." });
      } else if (!matchesExtension(file, data)) {
        problems.push({ file: file.path, message: "O conteúdo não é do tipo que o nome diz." });
      }
      file.hash = sha256(data);
    } catch (error) {
      problems.push({ file: file.path, message: ioMessage("o arquivo", error) });
    }
  }

  let sheet: ThemeSheet | undefined;
  let id: string | null = null;
  let name: string | null = null;
  const sheetFile = find("sheet");
  if (sheetFile) {
    const text = await readText(sheetFile);
    if (text !== undefined) {
      const add = (messages: string[]) => {
        for (const message of messages) problems.push({ file: sheetFile.path, message });
      };
      let value: unknown;
      let parsed = true;
      try {
        value = JSON.parse(text);
      } catch {
        parsed = false;
        add(["A ficha não é um JSON válido."]);
      }
      if (parsed) {
        const invalid = sheetProblems(value);
        add(invalid);
        const given = value as { id?: unknown; name?: unknown } | null;
        if (typeof given?.id === "string") id = shown(given.id);
        if (typeof given?.name === "string") name = shown(given.name);
        if (invalid.length === 0) {
          sheet = value as ThemeSheet;
          add(contrastProblems(sheet.colors));
          const fonts = new Set(files.filter((f) => f.kind === "font").map((f) => f.path));
          for (const [key, font] of Object.entries(sheet.fonts ?? {})) {
            const missing = font.files.filter(({ file }) => !fonts.has(file));
            add(missing.map(({ file }) => `fonts.${key}: falta o arquivo ${file} no tema.`));
          }
        }
      }
    }
  } else if (!problems.some(({ file }) => file === "theme.json" || file === null)) {
    // Sem outro motivo que já explique a falta dela, como a pasta sem permissão.
    problems.push({ file: "theme.json", message: "Falta a ficha do tema." });
  }

  let css: string | null = null;
  const cssFile = find("css");
  if (cssFile) {
    const text = await readText(cssFile);
    if (text !== undefined) {
      css = text;
      const usable = files.filter((file) => file.kind === "font" || file.kind === "image");
      const found = cssProblems(text, { files: new Set(usable.map((file) => file.path)) });
      for (const message of found) problems.push({ file: cssFile.path, message });
    }
  }

  if (problems.length > 0 || !sheet) return refused(id, name);
  const preview = files.find((file) => file.kind === "image" && !file.path.includes("/"))?.path;
  const served = files.map((file) => [file.path, file.hash ?? ""]);
  const fingerprint = sha256(JSON.stringify([sheet, css, served])).slice(0, 12);
  return {
    ok: true,
    theme: {
      origin,
      folder,
      directory: root,
      sheet,
      css,
      preview: preview ?? null,
      files,
      fingerprint,
    },
  };
}

/**
 * Conteúdo de uma fonte ou imagem de um tema aceito, para o site servir. Só devolve o que
 * passou na conferência: se a pasta mudou depois da leitura, o hash não bate e volta null.
 */
export async function readThemeFile(theme: Theme, file: ThemeFile): Promise<Buffer | null> {
  if (file.hash === undefined) return null;
  try {
    const data = await readRegularFile(join(theme.directory, file.path), file.size + 1);
    return sha256(data) === file.hash ? data : null;
  } catch {
    return null;
  }
}

export interface ThemeFolders {
  /** THEMES_DIR; vazio, só valem os temas do projeto. */
  themesDir: string;
  /** MEDIA_DIR, a pasta das fotos. */
  mediaDir: string;
  production: boolean;
  /** Raiz do projeto; os testes passam outra. */
  appRoot?: string;
}

/**
 * Pasta de THEMES_DIR pronta para ler, já sem links, ou o motivo para não usá-la. Em
 * produção, ela não pode ser, conter nem ficar dentro da pasta da aplicação ou das fotos:
 * uma publicação apagaria os temas, e um envio de foto não pode virar arquivo de tema.
 */
export async function externalFolder({
  themesDir,
  mediaDir,
  production,
  appRoot = APP_ROOT,
}: ThemeFolders): Promise<{ path: string } | { reason: string } | null> {
  const given = themesDir.trim();
  if (given === "") return null;
  if (production && !isAbsolute(given)) {
    return { reason: "THEMES_DIR precisa ser um caminho completo, começando por /." };
  }
  const path = await canonicalPath(given);
  if (!production) return { path };
  const overlaps = (other: string) => isInside(other, path) || isInside(path, other);
  // A pasta de execução pode ser a raiz do disco: ela não diz onde está a aplicação.
  const roots = await Promise.all([appRoot, process.cwd()].map(canonicalPath));
  if (roots.some((root) => root !== "/" && overlaps(root))) {
    return {
      reason:
        "THEMES_DIR precisa ficar fora da pasta da aplicação, que é apagada a cada nova publicação. Use uma pasta só de temas.",
    };
  }
  if (overlaps(await canonicalPath(mediaDir))) {
    return {
      reason:
        "THEMES_DIR precisa ficar separada da pasta das fotos (MEDIA_DIR). Use uma pasta só de temas.",
    };
  }
  return { path };
}

/**
 * Cria a pasta de THEMES_DIR que ainda não existe, numa instalação nova. Só um caminho
 * que o leitor aceita é criado. Devolve o motivo quando a pasta não pode ser usada, e
 * null quando pode ou a variável está vazia. Nunca lança erro.
 */
export async function createThemesFolder(options: ThemeFolders): Promise<string | null> {
  try {
    const folder = await externalFolder(options);
    if (!folder) return null;
    if ("reason" in folder) return folder.reason;
    await mkdir(folder.path, { recursive: true, mode: 0o750 });
    await readdir(folder.path);
    return null;
  } catch {
    return "O site não conseguiu criar nem ler a pasta de THEMES_DIR. Informe o caminho completo de uma pasta da sua conta.";
  }
}

/** Subpastas de uma pasta de temas, em ordem. Arquivos soltos e ocultos não contam. */
export async function themeFolders(path: string): Promise<string[]> {
  const folders: string[] = [];
  for (const name of (await readdir(path)).sort()) {
    // lost+found: criada pelo sistema na raiz de um volume.
    if (name.startsWith(".") || name === "lost+found") continue;
    const info = await lstat(join(path, name)).catch(() => null);
    // Um link, mesmo quebrado, entra: readTheme diz o motivo.
    if (info?.isDirectory() || info?.isSymbolicLink()) folders.push(name);
  }
  return folders;
}

/** Motivo para ignorar um tema de fora cujo id já é usado. */
export function takenIdMessage(id: string, owner: ThemeOrigin): string {
  const whose = owner === "project" ? "um tema do projeto" : "outro tema da pasta";
  return `id: ${whose} já usa "${id}", então este foi ignorado. Troque o id na ficha.`;
}

/**
 * Conteúdo de um arquivo de um tema aceito, para o ZIP (#593); null se ele mudou
 * depois da conferência.
 */
export async function readThemeContent(theme: Theme, file: ThemeFile): Promise<Buffer | null> {
  if (file.hash !== undefined) return readThemeFile(theme, file);
  try {
    const data = await readRegularFile(join(theme.directory, file.path), file.size + 1);
    return data.length === file.size ? data : null;
  } catch {
    return null;
  }
}

/** Lê e confere todos os temas, do projeto e de fora. Nunca lança erro. */
export async function readThemes(options: ThemeFolders): Promise<ThemeCatalog> {
  const catalog: ThemeCatalog = { themes: [], refused: [], external: { status: "unset" } };
  /** Quem já usa cada id; o do projeto vale mesmo com o tema dele recusado. */
  const taken = new Map<string, ThemeOrigin>([[BASE_THEME_ID, "project"]]);

  const readAll = async (path: string, origin: ThemeOrigin) => {
    const folders = await themeFolders(path);
    for (const [index, folder] of folders.entries()) {
      const refuse = (
        problems: ThemeProblem[],
        id: string | null = null,
        name: string | null = null,
      ) => catalog.refused.push({ origin, folder: shown(folder), id, name, problems });
      if (index >= THEME_LIMITS.themes) {
        refuse([{ file: null, message: `O site lê até ${THEME_LIMITS.themes} temas por pasta.` }]);
        continue;
      }
      try {
        const result = await readTheme(join(path, folder), { origin, folder: shown(folder) });
        if (!result.ok) {
          refuse(result.problems, result.id, result.name);
          if (origin === "project" && result.id) taken.set(result.id, origin);
          continue;
        }
        const { id, name } = result.theme.sheet;
        const owner = taken.get(id);
        if (owner) {
          refuse([{ file: "theme.json", message: takenIdMessage(id, owner) }], id, name);
          continue;
        }
        taken.set(id, origin);
        catalog.themes.push(result.theme);
      } catch {
        refuse([{ file: null, message: "Não foi possível conferir o tema." }]);
      }
    }
  };

  // Sem a pasta themes/, o projeto só tem o Reto.
  await readAll(join(options.appRoot ?? APP_ROOT, "themes"), "project").catch(() => undefined);
  try {
    const folder = await externalFolder(options);
    if (folder && "reason" in folder) {
      catalog.external = { status: "unusable", reason: folder.reason };
    } else if (folder) {
      await readAll(folder.path, "external");
      catalog.external = { status: "ready" };
    }
  } catch (error) {
    catalog.external = { status: "unusable", reason: ioMessage("a pasta de THEMES_DIR", error) };
  }
  return catalog;
}

export interface ThemeLibrary {
  /** Temas da última leitura; a primeira chamada lê as pastas. */
  catalog(): Promise<ThemeCatalog>;
  /** Lê as pastas de novo, sem reiniciar o site. */
  reload(): Promise<ThemeCatalog>;
  /** Lê de novo só se a última leitura tiver mais de `maxAge` milissegundos. */
  refresh(maxAge: number): Promise<ThemeCatalog>;
  /**
   * Tema aceito com o id, ou undefined quando ele falta ou foi recusado. Dispara uma leitura
   * nova quando a última tem mais de THEMES_REFRESH_MS.
   */
  find(id: string): Promise<Theme | undefined>;
}

/** Intervalo mínimo entre as leituras que o próprio site dispara, em milissegundos. */
export const THEMES_REFRESH_MS = 60_000;

export interface ThemeLibraryOptions extends ThemeFolders {
  /** Desenvolvimento: lê as pastas a cada página, para a mudança aparecer ao recarregar. */
  alwaysReload?: boolean;
  /** Relógio em milissegundos; os testes passam outro. */
  now?: () => number;
}

/** Temas desta instalação, guardados na memória entre uma leitura e outra. */
export function createThemeLibrary({
  alwaysReload = false,
  now = () => performance.now(),
  ...folders
}: ThemeLibraryOptions): ThemeLibrary {
  /** Última leitura pronta: continua valendo enquanto outra está em andamento. */
  let current: { catalog: ThemeCatalog; order: number; at: number } | undefined;
  let reading: Promise<ThemeCatalog> | undefined;
  let reads = 0;

  const reload = () => {
    const order = ++reads;
    const at = now();
    const read = readThemes(folders).then((catalog) => {
      // Uma leitura mais nova pode ter terminado antes desta.
      if (!current || current.order < order) current = { catalog, order, at };
      if (reading === read) reading = undefined;
      return catalog;
    });
    reading = read;
    return read;
  };
  const catalog = async () => current?.catalog ?? reading ?? reload();
  const refresh = async (maxAge: number) => {
    if (reading) return reading;
    return current && now() - current.at < maxAge ? current.catalog : reload();
  };
  const find = async (id: string) => {
    const pick = ({ themes }: ThemeCatalog) => themes.find((theme) => theme.sheet.id === id);
    if (alwaysReload) return pick(await reload());
    const known = pick(await catalog());
    // O tema escolhido pode voltar à pasta: sem ele, a página espera a leitura.
    if (!known) return pick(await refresh(THEMES_REFRESH_MS));
    // Outro processo do site, ou quem copia a pasta à mão, pode ter trocado a versão. A
    // página não espera: usa a da memória, e as seguintes, a nova.
    void refresh(THEMES_REFRESH_MS);
    return known;
  };
  return { catalog, reload, refresh, find };
}
