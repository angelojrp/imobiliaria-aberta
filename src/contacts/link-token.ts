import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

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

function linkKey(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "open-real-estate", "link-token", 32));
}

function sign(secret: string, purpose: LinkPurpose, id: string): string {
  return createHmac("sha256", linkKey(secret)).update(`${purpose}:${id}`).digest("base64url");
}

/** Token do link da finalidade para o registro. */
export function signLinkToken(secret: string, purpose: LinkPurpose, id: string): string {
  return sign(secret, purpose, id);
}

/** O token foi assinado por este site para essa finalidade e esse registro? (tempo constante) */
export function verifyLinkToken(
  secret: string,
  purpose: LinkPurpose,
  id: string,
  token: string,
): boolean {
  const expected = Buffer.from(sign(secret, purpose, id));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
