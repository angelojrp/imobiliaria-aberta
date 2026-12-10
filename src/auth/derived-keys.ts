import { hkdfSync } from "node:crypto";

/**
 * Chaves derivadas do AUTH_SECRET por HKDF-SHA256, uma por finalidade (`info`).
 *
 * O salt é o nome do projeto. Até a #327 era o nome antigo (ADR-015): o que foi
 * cifrado ou assinado antes disso (senha SMTP, links por e-mail, selos de
 * formulário, endereço do feed dos portais) só confere com o salt antigo. Por
 * isso quem emite usa HKDF_SALT e quem confere tenta HKDF_SALT e depois
 * LEGACY_HKDF_SALT. Nada novo é emitido com o salt antigo.
 */
export const HKDF_SALT = "imobiliaria-aberta";
/** Salt anterior à troca do nome: só para conferir o que já foi emitido. */
export const LEGACY_HKDF_SALT = "open-real-estate";

/** Chave de 32 bytes para a finalidade, com o salt atual (ou o informado). */
export function deriveKey(secret: string, info: string, salt: string = HKDF_SALT): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, salt, info, 32));
}

/** As chaves aceitas na conferência: a atual primeiro, depois a anterior à #327. */
export function acceptedKeys(secret: string, info: string): Buffer[] {
  return [deriveKey(secret, info), deriveKey(secret, info, LEGACY_HKDF_SALT)];
}
