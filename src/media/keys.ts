import { randomUUID } from "node:crypto";

/**
 * Chaves do armazenamento das mídias (ADR-002 §3), as mesmas no disco e no
 * serviço compatível com S3: a aplicação só conhece a chave, e a implementação
 * decide onde o arquivo fica.
 */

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

export function isStorageKey(key: string): boolean {
  return KEY.test(key);
}

export function assertKey(key: string): void {
  // Também impede caminhos como ../ ao montar o nome do arquivo ou o endereço no bucket.
  if (!KEY.test(key)) throw new Error("Chave de armazenamento inválida.");
}

const MEDIA_TYPES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;

/** Tipo do arquivo pela extensão da chave (já conferida por assertKey). */
export function keyMediaType(key: string): string {
  const extension = key.slice(key.lastIndexOf(".") + 1) as keyof typeof MEDIA_TYPES;
  return MEDIA_TYPES[extension];
}
