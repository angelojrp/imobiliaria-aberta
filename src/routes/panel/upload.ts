import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { MultipartFile } from "@fastify/multipart";
import type { FastifyRequest } from "fastify";

/**
 * Envio grande gravado no disco (#25): o pacote da importação passa de
 * centenas de MB e não cabe na memória da hospedagem. A rota liga com
 * `config: { uploadToDisk: true }` e um limite próprio em `multipartOptions`;
 * o arquivo vai para uma pasta temporária do sistema, apagada quando a resposta
 * sai (inclusive quando o CSRF recusa o envio depois de lido).
 */

declare module "fastify" {
  interface FastifyContextConfig {
    /** O multipart do painel grava o arquivo num temporário, em vez de guardá-lo na memória. */
    uploadToDisk?: boolean;
  }
  interface FastifyRequest {
    /** Pastas temporárias dos envios desta requisição, apagadas no onResponse. */
    uploadDirs: string[] | null;
  }
}

/** Arquivo enviado para o disco, como aparece no corpo da rota. */
export interface DiskUpload {
  filename: string;
  path: string;
  /** O envio passou do limite e foi cortado: o arquivo está incompleto. */
  truncated: boolean;
}

export function isDiskUpload(value: unknown): value is DiskUpload {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as DiskUpload).path === "string" &&
    typeof (value as DiskUpload).truncated === "boolean"
  );
}

/** Grava a parte do multipart num arquivo temporário novo. */
export async function saveToDisk(
  request: FastifyRequest,
  part: MultipartFile,
): Promise<DiskUpload> {
  const dir = await mkdtemp(join(tmpdir(), "imobiliaria-aberta-envio-"));
  request.uploadDirs = [...(request.uploadDirs ?? []), dir];
  const path = join(dir, "envio");
  try {
    await pipeline(part.file, createWriteStream(path, { mode: 0o600, flags: "wx" }));
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  return { filename: part.filename, path, truncated: part.file.truncated };
}

/** Apaga as pastas temporárias da requisição. */
export async function cleanUploads(request: FastifyRequest): Promise<void> {
  const dirs = request.uploadDirs ?? [];
  request.uploadDirs = null;
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
}
