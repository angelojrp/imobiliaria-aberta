// @ts-check
// Cliente HTTP dos adaptadores automáticos (ADR-009). Fala só com a origem da
// API declarada pelo adaptador (a mesma do connect-src da CSP) e manda o token
// só no cabeçalho Authorization dessas chamadas. O token fica na memória do
// cliente: nunca vai para o endereço, o armazenamento ou o registro.

/** Erro de uma chamada à API, com o status HTTP (0 = sem resposta). */
export class ApiError extends Error {
  /**
   * @param {string} message
   * @param {number} status
   * @param {unknown} [body]
   */
  constructor(message, status, body) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

/**
 * @typedef {(ms: number) => Promise<void>} Sleep
 * @typedef {{
 *   get(path: string): Promise<any>,
 *   post(path: string, body?: unknown): Promise<any>,
 *   put(path: string, body?: unknown): Promise<any>,
 *   patch(path: string, body?: unknown): Promise<any>,
 *   del(path: string): Promise<any>,
 *   requests(): number,
 * }} ApiClient
 */

/** Pausas entre as novas tentativas depois de um 429 (o navegador não lê o Retry-After). */
export const RETRY_DELAYS = [10_000, 20_000, 40_000];

/**
 * @param {{ origin: string, token: string, fetch: typeof globalThis.fetch, sleep: Sleep }} options
 * @returns {ApiClient}
 */
export function createClient({ origin, token, fetch: fetchFn, sleep }) {
  if (!/^https:\/\/[a-z0-9.-]+$/.test(origin)) throw new Error("Origem da API inválida.");
  let count = 0;

  /**
   * @param {string} method
   * @param {string} path
   * @param {unknown} [body]
   */
  async function request(method, path, body) {
    if (!path.startsWith("/")) throw new Error("Caminho da API inválido.");
    for (let attempt = 0; ; attempt++) {
      count++;
      /** @type {Response} */
      let response;
      try {
        /** @type {RequestInit} */
        const init = {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          },
          credentials: "omit",
          cache: "no-store",
          referrerPolicy: "no-referrer",
        };
        if (body !== undefined) init.body = JSON.stringify(body);
        response = await fetchFn(origin + path, init);
      } catch {
        throw new ApiError(
          "Sem resposta da API da hospedagem. Confira a internet e tente de novo.",
          0,
        );
      }
      const text = await response.text();
      const data = parse(text);
      const delay = RETRY_DELAYS[attempt];
      if (response.status === 429 && delay !== undefined) {
        await sleep(delay);
        continue;
      }
      if (!response.ok) {
        throw new ApiError(messageFor(response.status, data), response.status, data);
      }
      return data;
    }
  }

  return {
    get: (path) => request("GET", path),
    post: (path, body = {}) => request("POST", path, body),
    put: (path, body = {}) => request("PUT", path, body),
    patch: (path, body = {}) => request("PATCH", path, body),
    del: (path) => request("DELETE", path),
    requests: () => count,
  };
}

/** @param {string} text */
function parse(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Mensagem legível de um erro da API, com a mensagem do provedor quando houver.
 * @param {number} status
 * @param {unknown} data
 */
export function messageFor(status, data) {
  if (status === 401) {
    return "A chave de acesso não foi aceita. Ela pode ter expirado ou sido copiada pela metade.";
  }
  if (status === 403) return "A chave de acesso não tem permissão para esta operação.";
  if (status === 429) return "Muitas requisições seguidas. Espere um minuto e tente de novo.";
  const detail =
    data && typeof data === "object" && "message" in data && typeof data.message === "string"
      ? data.message
      : "";
  return detail
    ? `A hospedagem respondeu: ${detail} (HTTP ${status})`
    : `A hospedagem respondeu com erro HTTP ${status}.`;
}
