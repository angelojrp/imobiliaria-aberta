import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Config, loadConfig, s3Settings } from "../config.js";
import { S3MediaStorage } from "./s3.js";
import { LocalDiskStorage, type MediaStorage, mediaDirectory } from "./storage.js";

/**
 * Cópia das mídias entre o disco e o serviço compatível com S3 (#448), para
 * mudar MEDIA_STORAGE sem perder fotos. Copia cada chave com o mesmo nome
 * (originais e versões reduzidas), confere a cópia pelo tamanho e não apaga
 * nada da origem nem mexe no banco: as chaves gravadas nele continuam valendo.
 *
 * Uso, com as variáveis do site no ambiente (MEDIA_DIR e as S3_*), qualquer
 * que seja o MEDIA_STORAGE atual:
 *
 *   node dist/media/copy.js disk s3    # do disco para o bucket
 *   node dist/media/copy.js s3 disk    # do bucket para o disco
 *
 * Pode rodar de novo: o que já existe no destino é gravado outra vez.
 */

export type StorageKind = "disk" | "s3";

const KINDS: readonly StorageKind[] = ["disk", "s3"];

export interface CopyResult {
  copied: number;
}

/** Copia todas as chaves da origem para o destino, uma por vez. */
export async function copyMedia(
  from: MediaStorage,
  to: MediaStorage,
  progress: (done: number, total: number) => void = () => {},
): Promise<CopyResult> {
  const keys = await from.keys();
  let copied = 0;
  for (const key of keys) {
    const data = await from.get(key);
    // Apagado no meio da cópia: nada a levar.
    if (!data) continue;
    await to.put(key, data);
    const check = await to.get(key);
    if (check?.length !== data.length) {
      throw new Error(`A cópia de ${key} não confere com a origem.`);
    }
    copied++;
    progress(copied, keys.length);
  }
  return { copied };
}

/** O armazenamento de cada lado, com a configuração do site. */
export function storageOf(kind: StorageKind, config: Config): MediaStorage {
  return kind === "s3"
    ? new S3MediaStorage(s3Settings(config))
    : new LocalDiskStorage(mediaDirectory(config));
}

export function parseDirection(args: readonly string[]): [StorageKind, StorageKind] {
  const [from, to] = args;
  if (
    args.length !== 2 ||
    !KINDS.includes(from as StorageKind) ||
    !KINDS.includes(to as StorageKind) ||
    from === to
  ) {
    throw new Error("Uso: node dist/media/copy.js disk s3 (ou s3 disk).");
  }
  return [from as StorageKind, to as StorageKind];
}

async function main(): Promise<void> {
  const [from, to] = parseDirection(process.argv.slice(2));
  // A configuração do site vale como está; só a escolha do armazenamento fica de fora,
  // porque a cópia usa os dois lados.
  const config = loadConfig({ ...process.env, MEDIA_STORAGE: "disk" });
  const source = storageOf(from, config);
  const target = storageOf(to, config);
  const { copied } = await copyMedia(source, target, (done, total) => {
    if (done % 50 === 0 || done === total) console.log(`${done} de ${total} arquivos copiados.`);
  });
  console.log(
    copied === 0
      ? "Nenhum arquivo na origem."
      : `Pronto: ${copied} arquivos copiados de ${from} para ${to}. A origem continua como estava.`,
  );
}

/** Caminho real do script chamado pelo node, ou vazio (node -e, REPL). */
function invokedScript(): string {
  try {
    return process.argv[1] ? realpathSync(process.argv[1]) : "";
  } catch {
    return "";
  }
}

// Só como comando: o make require-check carrega o módulo sem rodar a cópia.
if (invokedScript() === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error((error as Error).message ?? error);
    process.exit(1);
  });
}
