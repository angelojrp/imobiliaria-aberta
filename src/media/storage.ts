import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { type Config, s3Settings } from "../config.js";
import { assertKey, isStorageKey } from "./keys.js";
import { S3MediaStorage, type S3Options } from "./s3.js";

export { newStorageKey, STORAGE_KEY_PATTERN } from "./keys.js";

/**
 * Armazenamento das mídias (ADR-002 §3): fotos dos imóveis, imagens da
 * identidade do site, fotos da equipe e as versões reduzidas. A aplicação só
 * conhece chaves; a implementação decide onde o arquivo fica: o disco local
 * (padrão, MEDIA_DIR) ou um serviço compatível com S3 (MEDIA_STORAGE=s3, #448).
 *
 * As duas implementações seguem o mesmo contrato (test/media-storage-contract.test.ts):
 * chave fora do padrão é recusada; arquivo inexistente é null ou false; falha de
 * rede, de permissão ou de disco é erro, nunca "não existe".
 */
export interface MediaStorage {
  put(key: string, data: Buffer): Promise<void>;
  /** Conteúdo do arquivo, ou null se a chave não existir. */
  get(key: string): Promise<Buffer | null>;
  /** O arquivo existe, sem ler o conteúdo inteiro. */
  has(key: string): Promise<boolean>;
  /** Apaga o arquivo; chave inexistente não é erro. */
  delete(key: string): Promise<void>;
  /** Todas as chaves guardadas, com as variantes (restauração da demonstração e cópia entre armazenamentos). */
  keys(): Promise<string[]>;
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

  async has(key: string): Promise<boolean> {
    try {
      return (await stat(this.path(key))).isFile();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }

  async keys(): Promise<string[]> {
    try {
      return (await readdir(this.dir)).filter(isStorageKey);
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

/** Configuração lida por createStorage; sem MEDIA_STORAGE, vale o disco. */
export type StorageConfig = Pick<Config, "MEDIA_DIR"> &
  Partial<
    Pick<
      Config,
      | "MEDIA_STORAGE"
      | "S3_ENDPOINT"
      | "S3_REGION"
      | "S3_BUCKET"
      | "S3_ACCESS_KEY_ID"
      | "S3_SECRET_ACCESS_KEY"
      | "S3_PREFIX"
    >
  >;

/** O armazenamento escolhido por MEDIA_STORAGE: o disco em MEDIA_DIR (padrão) ou o S3. */
export function createStorage(config: StorageConfig, options: S3Options = {}): MediaStorage {
  if (config.MEDIA_STORAGE === "s3") return new S3MediaStorage(s3Settings(config), options);
  return new LocalDiskStorage(mediaDirectory(config));
}
