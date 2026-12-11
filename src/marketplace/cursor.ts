import { createHmac, timingSafeEqual } from "node:crypto";
import { deriveKey } from "../auth/derived-keys.js";

/**
 * Cursor da leitura paginada do feed v2 (ADR-023 §2, #373).
 *
 * Para o marketplace o cursor é opaco. Por dentro, ele marca o último id de
 * oferta entregue: 1 byte de formato, os 16 bytes do UUID e os 16 primeiros
 * bytes do HMAC-SHA256 dos dois, com uma chave derivada do AUTH_SECRET, tudo em
 * base64url (44 caracteres). A assinatura faz um cursor adulterado ou montado
 * pelo cliente responder 400 invalid_cursor em vez de uma página que começa
 * noutro ponto. Trocar o AUTH_SECRET ou o formato invalida os cursores, o que
 * o contrato permite ("pode deixar de valer depois de uma atualização").
 */
const KEY_INFO = "marketplace-feed-cursor";
const FORMAT = 1;
const TAG_BYTES = 16;
const UUID_BYTES = 16;
const CURSOR_BYTES = 1 + UUID_BYTES + TAG_BYTES;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const tag = (key: Buffer, body: Buffer) =>
  createHmac("sha256", key).update(body).digest().subarray(0, TAG_BYTES);

function uuidBytes(id: string): Buffer {
  if (!UUID.test(id)) throw new Error("Id de oferta fora do formato UUID.");
  return Buffer.from(id.replaceAll("-", ""), "hex");
}

function uuidText(bytes: Buffer): string {
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Cursor que continua a leitura depois da oferta `lastId`. */
export function encodeCursor(secret: string, lastId: string): string {
  const body = Buffer.concat([Buffer.from([FORMAT]), uuidBytes(lastId)]);
  return Buffer.concat([body, tag(deriveKey(secret, KEY_INFO), body)]).toString("base64url");
}

/**
 * Último id entregue, ou null se o cursor não vale: outro formato, outro
 * tamanho, assinatura que não confere ou outro AUTH_SECRET. O formato do texto
 * (base64url, até 512 caracteres) é conferido antes, pela rota.
 */
export function decodeCursor(secret: string, cursor: string): string | null {
  const bytes = Buffer.from(cursor, "base64url");
  // Buffer.from ignora o que não é base64url; a volta confirma que nada foi descartado.
  if (bytes.length !== CURSOR_BYTES || bytes.toString("base64url") !== cursor) return null;
  if (bytes[0] !== FORMAT) return null;
  const body = bytes.subarray(0, 1 + UUID_BYTES);
  const received = bytes.subarray(1 + UUID_BYTES);
  // Só a chave atual: nenhum cursor foi emitido com o salt anterior à #327.
  return timingSafeEqual(tag(deriveKey(secret, KEY_INFO), body), received)
    ? uuidText(body.subarray(1))
    : null;
}
