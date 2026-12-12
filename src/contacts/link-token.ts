import { createHmac, timingSafeEqual } from "node:crypto";
import { acceptedKeys, deriveKey } from "../auth/derived-keys.js";

/**
 * Token dos links por e-mail enviados a quem deixou dados (ADR-011 §4): sem
 * estado, sem tabela. O token é HMAC-SHA256(chave, finalidade + ":" + id), com a
 * chave derivada do AUTH_SECRET por HKDF. Cada finalidade tem o seu token, então
 * o link de apagar um contato não serve para outra ação.
 *
 * O token só prova que o link saiu deste site. O "uso único" vem do registro:
 * depois de apagado, o mesmo link não encontra mais dados.
 */

/** Finalidades dos links: apagar o pedido (#167) e confirmar ou cancelar o alerta (#175). */
export type LinkPurpose = "contact-erase" | "alert-confirm" | "alert-cancel";

const KEY_INFO = "link-token";

function sign(key: Buffer, purpose: LinkPurpose, id: string): string {
  return createHmac("sha256", key).update(`${purpose}:${id}`).digest("base64url");
}

/** Token do link da finalidade para o registro. */
export function signLinkToken(secret: string, purpose: LinkPurpose, id: string): string {
  return sign(deriveKey(secret, KEY_INFO), purpose, id);
}

/**
 * O token foi assinado por este site para essa finalidade e esse registro?
 * (tempo constante). Os links não vencem: os enviados antes da #327 conferem
 * com a chave do salt antigo.
 */
export function verifyLinkToken(
  secret: string,
  purpose: LinkPurpose,
  id: string,
  token: string,
): boolean {
  const given = Buffer.from(token);
  return acceptedKeys(secret, KEY_INFO).some((key) => {
    const expected = Buffer.from(sign(key, purpose, id));
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
}
