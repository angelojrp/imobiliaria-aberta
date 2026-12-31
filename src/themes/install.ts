import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { access, lstat, mkdir, readdir, rename, rm, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { extractTheme } from "./archive.js";
import { checkTheme } from "./package.js";
import {
  externalFolder,
  shown,
  THEME_LIMITS,
  type Theme,
  type ThemeCatalog,
  type ThemeFolders,
  type ThemeLibrary,
  type ThemeProblem,
  themeFolders,
} from "./reader.js";

/**
 * Instala, atualiza e remove temas de THEMES_DIR pelo painel (ADR-030 §7, #594).
 *
 * O ZIP é aberto e conferido numa subpasta oculta de THEMES_DIR, que o leitor ignora, e só
 * entra no lugar por troca de nome, no mesmo disco: um envio interrompido nunca deixa um
 * tema pela metade. O resultado é igual ao de copiar a pasta à mão.
 */

/** Subpastas ocultas de trabalho, cada uma com um código sorteado no fim do nome. */
const STAGED = ".envio-";
/** Guarda a versão anterior durante a troca; `tidy` a devolve se o site cair no meio. */
const SWAPPED = ".troca-";
const REMOVED = ".removido-";

/** Um envio que ninguém confirmou é apagado depois deste prazo... */
export const STAGED_MAX_AGE_MS = 60 * 60 * 1000;
/** ...ou quando há outros mais novos do que ele. */
const STAGED_MAX = 3;

/**
 * Uma troca leva milissegundos. Antes deste prazo, a subpasta dela pode ser de outro
 * processo do site que ainda está trabalhando, e a limpeza não mexe.
 */
const ABANDONED_AFTER_MS = 5_000;
/**
 * Folga da espera de `tidy`, além do prazo: o temporizador, o relógio e a data do arquivo
 * diferem em frações de milissegundo, e sem ela a segunda limpeza pode chegar cedo.
 */
const WAIT_MARGIN_MS = 100;

const TOKEN = /^[0-9a-f]{32}$/;
const newToken = () => randomBytes(16).toString("hex");

/** O painel mexe nos temas, ou o motivo para não mexer. */
export type ThemeInstallStatus =
  | { open: true }
  /** locked: THEMES_INSTALL=false; unset e unusable: THEMES_DIR; readonly: sem gravação. */
  | { open: false; cause: "demo" | "locked" | "unset" | "unusable" | "readonly"; reason: string };

/** Tema de fora que já está na pasta e que o envio substitui. */
export interface InstalledTheme {
  /** Nome real da subpasta. */
  folder: string;
  /** null quando o tema da pasta foi recusado. */
  version: string | null;
}

export interface StagedTheme {
  theme: Theme;
  /** O que o envio substitui; null quando o tema é novo. */
  installed: InstalledTheme | null;
}

export type ReceiveResult = { ok: true; token: string } | { ok: false; problems: ThemeProblem[] };

export type ConfirmResult =
  | { status: "installed" | "updated"; theme: Theme }
  /** O envio venceu, foi cancelado ou já foi confirmado. */
  | { status: "missing" }
  | { status: "refused"; problems: ThemeProblem[] };

/** O disco recusou uma gravação; nada mudou no tema em uso. */
export class ThemeFolderError extends Error {
  constructor(cause: unknown) {
    super(
      "O site não conseguiu gravar na pasta dos temas. Nada mudou no site. Quem cuida da hospedagem pode conferir o espaço livre e a permissão da pasta.",
      { cause },
    );
  }
}

/** O tema da subpasta é o escolhido para o site, funcionando ou não. */
export function isChosenTheme(
  { themes, refused }: ThemeCatalog,
  folder: string,
  chosen: string | undefined,
): boolean {
  if (chosen === undefined) return false;
  const accepted = themes.find((theme) => theme.sheet.id === chosen);
  if (accepted) return accepted.origin === "external" && accepted.folder === folder;
  return refused.some(
    (theme) => theme.origin === "external" && theme.folder === folder && theme.id === chosen,
  );
}

export interface ThemeInstaller {
  status(): Promise<ThemeInstallStatus>;
  /** Abre e confere um ZIP, sem mudar nenhum tema. O código serve às outras chamadas. */
  receive(zipPath: string): Promise<ReceiveResult>;
  /** Tema de um envio à espera da confirmação, ou null. */
  staged(token: string): Promise<StagedTheme | null>;
  /** Confere de novo e põe o tema no lugar. */
  confirm(token: string): Promise<ConfirmResult>;
  discard(token: string): Promise<void>;
  /** Apaga a subpasta de um tema de fora. `chosen` é lido na hora: o escolhido não sai. */
  remove(
    folder: string,
    chosen: () => Promise<string | undefined>,
  ): Promise<"removed" | "missing" | "chosen">;
  /** Desfaz o que uma queda do site interrompeu e apaga os envios vencidos. */
  tidy(): Promise<void>;
}

export interface ThemeInstallerOptions extends ThemeFolders {
  library: ThemeLibrary;
  /** THEMES_INSTALL. */
  enabled: boolean;
  /** Site de demonstração: a instalação fica fechada. */
  demo?: boolean;
  /** Relógio em milissegundos; os testes passam outro. */
  now?: () => number;
  /** Prazo para considerar uma troca abandonada; os testes passam outro. */
  abandonedAfterMs?: number;
}

const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );
const erase = (path: string) => rm(path, { recursive: true, force: true });

export function createThemeInstaller({
  library,
  enabled,
  demo = false,
  now = Date.now,
  abandonedAfterMs = ABANDONED_AFTER_MS,
  ...folders
}: ThemeInstallerOptions): ThemeInstaller {
  /** Uma operação por vez neste processo; entre processos, a troca de nome decide. */
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  };

  /**
   * Pasta que o painel pode mudar, ou o motivo. `locked: false` desconsidera THEMES_INSTALL,
   * para desfazer uma troca interrompida antes de quem hospeda desligar a instalação.
   */
  const writable = async ({
    locked = !enabled,
  } = {}): Promise<{ path: string } | Exclude<ThemeInstallStatus, { open: true }>> => {
    const closed = (
      cause: Exclude<ThemeInstallStatus, { open: true }>["cause"],
      reason: string,
    ) => ({ open: false as const, cause, reason });
    if (demo) return closed("demo", "Na demonstração, instalar e remover temas ficam desligados.");
    if (locked) {
      return closed(
        "locked",
        "Quem cuida da hospedagem escolhe os temas deste site, e a instalação pelo painel está desligada.",
      );
    }
    const folder = await externalFolder(folders);
    if (!folder) return closed("unset", "Este site não tem uma pasta para os temas de fora.");
    if ("reason" in folder) return closed("unusable", folder.reason);
    try {
      await readdir(folder.path);
    } catch {
      return closed("unusable", "O site não encontrou ou não consegue ler a pasta de THEMES_DIR.");
    }
    try {
      await access(folder.path, constants.W_OK | constants.X_OK);
    } catch {
      return closed(
        "readonly",
        "O site só pode ler a pasta dos temas. Para instalar pelo painel, quem cuida da hospedagem precisa liberar a gravação nela.",
      );
    }
    return folder;
  };

  /** Pasta gravável; as rotas já conferiram a situação antes de chamar. */
  const root = async (): Promise<string> => {
    const folder = await writable();
    if ("path" in folder) return folder.path;
    throw new ThemeFolderError(new Error(folder.reason));
  };

  /** Executa uma operação na pasta e troca a falha do disco pelo motivo para a tela. */
  const change = <T>(task: (path: string) => Promise<T>): Promise<T> =>
    exclusive(async () => {
      const path = await root();
      try {
        await cleanUp(path);
        return await task(path);
      } catch (error) {
        throw error instanceof ThemeFolderError ? error : new ThemeFolderError(error);
      }
    });

  /**
   * Nada aqui impede a operação seguinte: o que sobrar fica oculto até a próxima. Devolve
   * true se pulou uma troca recente, que pode ser de outro processo.
   */
  const cleanUp = async (path: string): Promise<boolean> => {
    const staged: { full: string; at: number }[] = [];
    let skipped = false;
    for (const name of await readdir(path)) {
      const full = join(path, name);
      if (![STAGED, SWAPPED, REMOVED].some((prefix) => name.startsWith(prefix))) continue;
      const info = await lstat(full).catch(() => null);
      if (!info) continue;
      if (name.startsWith(STAGED)) staged.push({ full, at: info.mtimeMs });
      // Valor absoluto: um relógio que andou para trás não prende a subpasta para sempre.
      else if (Math.abs(now() - info.mtimeMs) < abandonedAfterMs) skipped = true;
      else if (name.startsWith(REMOVED)) await erase(full).catch(() => undefined);
      else await restore(path, full).catch(() => undefined);
    }
    staged.sort((a, b) => b.at - a.at);
    for (const [index, { full, at }] of staged.entries()) {
      if (index >= STAGED_MAX || now() - at > STAGED_MAX_AGE_MS) {
        await erase(full).catch(() => undefined);
      }
    }
    return skipped;
  };

  /** Devolve a versão anterior ao lugar, ou a apaga se a nova já chegou. */
  const restore = async (path: string, swap: string): Promise<void> => {
    for (const folder of await readdir(swap)) {
      const target = join(path, folder);
      if (await exists(target)) await erase(join(swap, folder));
      else await rename(join(swap, folder), target);
    }
    // Sem recursive: só sai vazia.
    await rmdir(swap);
  };

  /** Nome real da subpasta que a lista mostra; null se ela sumiu ou o nome é ambíguo. */
  const realFolder = async (path: string, name: string): Promise<string | null> => {
    const found = (await themeFolders(path)).filter((folder) => shown(folder) === name);
    return found.length === 1 ? (found[0] ?? null) : null;
  };

  /** Tema de fora com o mesmo id: o aceito ou, sem ele, um recusado, que a versão nova conserta. */
  const installedTheme = async (path: string, id: string): Promise<InstalledTheme | null> => {
    const { themes, refused } = await library.reload();
    const accepted = themes.find((theme) => theme.origin === "external" && theme.sheet.id === id);
    const current =
      accepted ?? refused.find((theme) => theme.origin === "external" && theme.id === id);
    const folder = current && (await realFolder(path, current.folder));
    return folder ? { folder, version: accepted?.sheet.version ?? null } : null;
  };

  /** Confere a subpasta do envio, como o site confere uma pasta copiada. */
  const checkStaged = async (path: string, directory: string) => {
    const result = await checkTheme(directory, folders.appRoot);
    if (!result.ok) return { ok: false as const, problems: result.problems };
    const installed = await installedTheme(path, result.theme.sheet.id);
    if (!installed && (await themeFolders(path)).length >= THEME_LIMITS.themes) {
      const message = `A pasta já tem ${THEME_LIMITS.themes} temas, o máximo que o site lê. Remova um antes.`;
      return { ok: false as const, problems: [{ file: null, message }] };
    }
    return { ok: true as const, theme: result.theme, installed };
  };

  const stagedPath = async (path: string, token: string): Promise<string | null> => {
    if (!TOKEN.test(token)) return null;
    const directory = join(path, STAGED + token);
    const info = await lstat(directory).catch(() => null);
    return info && now() - info.mtimeMs <= STAGED_MAX_AGE_MS ? directory : null;
  };

  /** Nome livre para um tema novo: o id ou, se outra pasta já o usa, id-2, id-3... */
  const freeFolder = async (path: string, id: string): Promise<string> => {
    let name = id;
    for (let count = 2; await exists(join(path, name)); count++) name = `${id}-${count}`;
    return name;
  };

  /** Troca a subpasta pela do envio. Se a nova não entrar, a anterior volta. */
  const swap = async (path: string, directory: string, folder: string): Promise<void> => {
    const aside = join(path, SWAPPED + newToken());
    await mkdir(aside, { mode: 0o750 });
    try {
      await rename(join(path, folder), join(aside, folder));
      await rename(directory, join(path, folder));
    } finally {
      await restore(path, aside).catch(() => undefined);
    }
  };

  return {
    async status() {
      const folder = await writable();
      return "path" in folder ? { open: true } : folder;
    },

    receive: (zipPath) =>
      change(async (path) => {
        const token = newToken();
        const directory = join(path, STAGED + token);
        await mkdir(directory, { mode: 0o750 });
        let kept = false;
        try {
          const problems = await extractTheme(zipPath, directory);
          if (problems.length > 0) return { ok: false, problems };
          const checked = await checkStaged(path, directory);
          if (!checked.ok) return { ok: false, problems: checked.problems };
          kept = true;
          return { ok: true, token };
        } finally {
          if (!kept) await erase(directory).catch(() => undefined);
        }
      }),

    async staged(token) {
      const path = await root();
      const directory = await stagedPath(path, token);
      if (!directory) return null;
      const checked = await checkStaged(path, directory);
      return checked.ok ? { theme: checked.theme, installed: checked.installed } : null;
    },

    confirm: (token) =>
      change(async (path) => {
        const directory = await stagedPath(path, token);
        if (!directory) return { status: "missing" };
        const checked = await checkStaged(path, directory);
        if (!checked.ok) {
          await erase(directory);
          return { status: "refused", problems: checked.problems };
        }
        const { theme, installed } = checked;
        if (installed) await swap(path, directory, installed.folder);
        else await rename(directory, join(path, await freeFolder(path, theme.sheet.id)));
        await library.reload();
        return { status: installed ? "updated" : "installed", theme };
      }),

    discard: (token) =>
      change(async (path) => {
        const directory = await stagedPath(path, token);
        if (directory) await erase(directory);
      }),

    remove: (name, chosen) =>
      change(async (path) => {
        const folder = await realFolder(path, name);
        if (folder === null) return "missing";
        if (isChosenTheme(await library.reload(), name, await chosen())) return "chosen";
        // Primeiro some da lista, de uma vez; apagar os arquivos pode falhar no meio.
        const aside = join(path, REMOVED + newToken());
        await mkdir(aside, { mode: 0o750 });
        try {
          await rename(join(path, folder), join(aside, folder));
        } finally {
          await erase(aside).catch(() => undefined);
        }
        await library.reload();
        return "removed";
      }),

    tidy: () =>
      exclusive(async () => {
        const folder = await writable({ locked: false });
        if (!("path" in folder) || !(await cleanUp(folder.path))) return;
        // O site pode ter caído há instantes: espera o prazo e confere de novo.
        await sleep(abandonedAfterMs + WAIT_MARGIN_MS);
        await cleanUp(folder.path);
      }),
  };
}
