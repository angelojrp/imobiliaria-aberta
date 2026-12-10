import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { acceptedKeys, deriveKey } from "./derived-keys.js";

/**
 * Termo das buscas do painel por nome ou telefone de cliente (#274). O termo é
 * dado pessoal e o endereço da página fica no log da hospedagem e no histórico:
 * por isso ele chega por POST e vai para a URL cifrado (AES-256-GCM), com uma
 * chave só para isso, derivada do AUTH_SECRET, e preso a quem buscou.
 */
export const SEARCH_TERM_MAX = 80;
/** Tamanho máximo do termo cifrado: 80 caracteres de até 3 bytes, em base64url, com folga. */
export const SEALED_TERM_MAX = 400;

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;

const KEY_INFO = "panel-search";

/** Termo sem espaços sobrando e no tamanho aceito. */
export function cleanSearchTerm(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, SEARCH_TERM_MAX);
}

export function sealSearchTerm(term: string, secret: string, userId: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, deriveKey(secret, KEY_INFO), iv, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(Buffer.from(userId));
  const data = Buffer.concat([cipher.update(term, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}

/**
 * Termo da URL; vazio se ausente, adulterado ou cifrado para outra pessoa. Um
 * endereço de busca anterior à #327 ainda abre (chave do salt antigo).
 */
export function openSearchTerm(sealed: string | undefined, secret: string, userId: string): string {
  if (!sealed) return "";
  const raw = Buffer.from(sealed, "base64url");
  if (raw.length <= IV_BYTES + TAG_BYTES) return "";
  for (const key of acceptedKeys(secret, KEY_INFO)) {
    try {
      const decipher = createDecipheriv(ALGORITHM, key, raw.subarray(0, IV_BYTES), {
        authTagLength: TAG_BYTES,
      });
      decipher.setAAD(Buffer.from(userId));
      decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      return Buffer.concat([
        decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      // Tenta a próxima chave.
    }
  }
  return "";
}
