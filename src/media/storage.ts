import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import type { Config } from "../config.js";

/**
 * Armazenamento das fotos (ADR-002 §3). A aplicação só conhece chaves; a
 * implementação decide onde o arquivo fica. Hoje há o disco local; o serviço
 * compatível com S3 entra como outra implementação desta interface.
 */
export interface MediaStorage {
  put(key: string, data: Buffer): Promise<void>;
  /** Conteúdo do arquivo, ou null se a chave não existir. */
  get(key: string): Promise<Buffer | null>;
  /** Apaga o arquivo; chave inexistente não é erro. */
  delete(key: string): Promise<void>;
  /** Todas as chaves guardadas, com as variantes; usado só pela restauração da demonstração. */
  keys(): Promise<string[]>;
}

/** Chave gerada pela aplicação: UUID aleatório e extensão do formato. Nunca o nome enviado. */
export const STORAGE_KEY_PATTERN =
  "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(jpg|png|webp)$";
/** Chave aceita pelo armazenamento: a original ou uma variante (`<uuid>-<nome>.<ext>`, ADR-008). */
const KEY =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(-[a-z0-9]{2,8})?\.(jpg|png|webp)$/;

export function newStorageKey(extension: string): string {
  const key = `${randomUUID()}.${extension}`;
  assertKey(key);
  return key;
}

function assertKey(key: string): void {
  // Também impede caminhos como ../ ao montar o nome do arquivo.
  if (!KEY.test(key)) throw new Error("Chave de armazenamento inválida.");
}

/** Fotos num diretório do disco, fora da pasta de deploy (recriada a cada deploy). */
export class LocalDiskStorage implements MediaStorage {
  constructor(private readonly dir: string) {}

  private path(key: string): string {
    assertKey(key);
    return join(this.dir, key);
  }

  async put(key: string, data: Buffer): Promise<void> {
    const target = this.path(key);
    await mkdir(this.dir, { recursive: true, mode: 0o750 });
    // Grava num temporário e renomeia: quem lê nunca vê um arquivo pela metade.
    const temporary = join(this.dir, `.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, data, { mode: 0o640, flag: "wx" });
      await rename(temporary, target);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }

  async get(key: string): Promise<Buffer | null> {
    try {
      return await readFile(this.path(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }

  async keys(): Promise<string[]> {
    try {
      return (await readdir(this.dir)).filter((name) => KEY.test(name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }
}

/** Diretório das fotos: MEDIA_DIR, relativo à pasta de execução se não for absoluto. */
export function mediaDirectory(config: Pick<Config, "MEDIA_DIR">): string {
  return isAbsolute(config.MEDIA_DIR) ? config.MEDIA_DIR : resolve(config.MEDIA_DIR);
}

export function createStorage(config: Pick<Config, "MEDIA_DIR">): MediaStorage {
  return new LocalDiskStorage(mediaDirectory(config));
}
