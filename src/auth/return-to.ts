import type { FastifyRequest } from "fastify";
import { CONNECT_RETURN_PATH } from "../marketplace/connect.js";

/**
 * Volta à página pedida depois do login (#274). O destino vai em `?voltar=`, e
 * toda leitura dele passa por safeReturnTo: só um caminho do próprio painel
 * vale, para a tela de entrada nunca virar um redirecionamento aberto.
 */

export const PANEL_PATH = "/painel";
export const LOGIN_PATH = "/entrar";
export const RETURN_PARAM = "voltar";

/** Tamanho máximo do destino; um endereço maior volta ao Início. */
export const MAX_RETURN_LENGTH = 500;

/** Só para interpretar o caminho; nunca aparece no resultado. */
const PARSE_ORIGIN = "https://interno.invalid";

/**
 * Caminho interno (com a querystring) pronto para um link, ou undefined. Recusa
 * outra origem, `//`, barra invertida e caractere de controle.
 */
export function safeInternalPath(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > MAX_RETURN_LENGTH) return undefined;
  if (!/^\/(?!\/)[\x21-\x5b\x5d-\x7e]*$/.test(value)) return undefined;
  if (!URL.canParse(value, PARSE_ORIGIN)) return undefined;
  // O URL resolve `..`: as conferências seguintes valem para o caminho final.
  const url = new URL(value, PARSE_ORIGIN);
  if (url.origin !== PARSE_ORIGIN || url.pathname.startsWith("//")) return undefined;
  if (/%2f|%5c/i.test(url.pathname)) return undefined;
  // O aviso é da ação anterior: mostrá-lo de novo diria "salvo" sem ter salvado.
  if (url.searchParams.has("aviso")) url.searchParams.delete("aviso");
  return `${url.pathname}${url.search}`;
}

/**
 * Página do painel para depois do login, ou undefined. O retorno da conexão com
 * o marketplace fica de fora: o código de uso único não passa pela tela de entrada.
 */
export function safeReturnTo(value: unknown): string | undefined {
  const path = safeInternalPath(value);
  const pathname = path?.split("?", 1)[0];
  if (!path || !pathname?.startsWith(`${PANEL_PATH}/`)) return undefined;
  return pathname === CONNECT_RETURN_PATH ? undefined : path;
}

/** Tela de entrada que volta a `target`; sem destino válido, a entrada comum. */
export function loginUrl(target: unknown): string {
  const path = safeReturnTo(target);
  return path ? `${LOGIN_PATH}?${RETURN_PARAM}=${encodeURIComponent(path)}` : LOGIN_PATH;
}

/** Página do próprio site de onde veio a requisição, ou undefined. */
export function refererPath(request: FastifyRequest, baseUrl: string): string | undefined {
  const { referer } = request.headers;
  if (!referer || !URL.canParse(referer)) return undefined;
  const url = new URL(referer);
  if (url.origin !== new URL(baseUrl).origin) return undefined;
  return safeInternalPath(`${url.pathname}${url.search}`);
}
