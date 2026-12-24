import { lookup as dnsLookup } from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";

/**
 * Busca de documentos JSON em endereços informados por terceiros (#337):
 * o endereço do cliente OAuth, do marketplace, do status da aprovação...
 * Quem escolhe o endereço não é o dono do servidor, então a busca não pode
 * alcançar a rede interna da hospedagem (SSRF).
 *
 * Regras:
 * - só `https:`, sem usuário e senha na URL;
 * - nunca segue redirecionamento (a resposta 3xx é uma recusa);
 * - o IP é conferido depois da resolução do DNS, **na própria conexão**
 *   (a função de resolução do socket), e não numa consulta anterior: o IP
 *   conferido é o IP usado, o que fecha o DNS rebinding. Endereço escrito
 *   como IP na URL é conferido antes de conectar;
 * - recusa faixas privadas, loopback, link-local, CGNAT, reservadas, de
 *   documentação, multicast e as de IPv6 local (inclusive IPv4 embutido em
 *   IPv4-mapeado, NAT64 e 6to4);
 * - tempo-limite total curto e corpo com tamanho máximo;
 * - Content-Type `application/json` (ou `+json`).
 *
 * Não depende do marketplace: serve a quem precisar de JSON externo. Os envios
 * por POST ({@link safePost} e {@link safePostJson}) usam a mesma conexão protegida.
 */

/** Motivo da recusa; a tela mostra a mensagem de {@link safeFetchMessage}. */
export type SafeFetchErrorCode =
  /** Endereço malformado ou com usuário e senha. */
  | "invalid-url"
  /** O endereço não é `https:`. */
  | "not-https"
  /** O nome resolve (ou o endereço é) para IP privado, local ou reservado. */
  | "private-address"
  /** O servidor respondeu com redirecionamento. */
  | "redirect"
  /** Passou do tempo-limite. */
  | "timeout"
  /** O servidor respondeu com status diferente de 2xx. */
  | "http-error"
  /** O Content-Type da resposta não é JSON. */
  | "unsupported-content-type"
  /** O corpo passou do tamanho máximo. */
  | "too-large"
  /** O corpo não é um JSON válido. */
  | "invalid-document"
  /** Não resolveu o nome, não conectou ou a conexão caiu. */
  | "network";

export class SafeFetchError extends Error {
  override readonly name = "SafeFetchError";

  constructor(
    readonly code: SafeFetchErrorCode,
    /** Status HTTP, só em `http-error` e `redirect`. */
    readonly status?: number,
  ) {
    super(`safe-fetch: ${code}${status === undefined ? "" : ` (${status})`}`);
  }
}

const MESSAGES: Record<SafeFetchErrorCode, string> = {
  "invalid-url": "O endereço informado não é válido.",
  "not-https": "O endereço precisa usar HTTPS.",
  "private-address": "O endereço aponta para uma rede interna e não pode ser usado.",
  redirect: "O endereço redireciona para outro lugar, e a instalação não segue redirecionamentos.",
  timeout: "O endereço demorou demais para responder.",
  "http-error": "O endereço respondeu com um erro.",
  "unsupported-content-type": "O endereço não devolveu um documento JSON.",
  "too-large": "O documento é grande demais.",
  "invalid-document": "O documento recebido não é um JSON válido.",
  network: "Não foi possível conectar ao endereço.",
};

/** Mensagem fixa, em português, para a tela (sem texto do erro bruto). */
export function safeFetchMessage(code: SafeFetchErrorCode): string {
  return MESSAGES[code];
}

export const SAFE_FETCH_TIMEOUT_MS = 5_000;
export const SAFE_FETCH_MAX_BYTES = 256 * 1024;

/** Função de resolução no formato de `dns.lookup` com `all: true`. */
export type ResolveAll = (
  hostname: string,
  callback: (
    error: NodeJS.ErrnoException | null,
    addresses: ReadonlyArray<{ address: string; family: number }>,
  ) => void,
) => void;

/**
 * Exceção para testes com dublês locais (servidor em `127.0.0.1`, sem TLS).
 * Nunca vale em produção.
 */
export interface LocalDoubles {
  /** Aceita `http:`. */
  allowHttp?: boolean;
  /** Aceita IP privado e loopback. */
  allowPrivateAddresses?: boolean;
  /** Troca o DNS (para simular um nome que resolve para um IP privado). */
  resolve?: ResolveAll;
}

export interface SafeFetchOptions {
  /** Tempo-limite total, da conexão ao último byte do corpo. */
  timeoutMs?: number;
  /** Tamanho máximo do corpo, em bytes. */
  maxBytes?: number;
  /**
   * Cabeçalhos extras (por exemplo `user-agent`). Nunca cookie. `authorization`
   * só para a consulta de status do marketplace (#332), no endereço que o
   * próprio marketplace declarou, e para a API do integrador de redes sociais
   * (#464, #465), no endereço fixo do adaptador ou na origem que o dono
   * autorizou (#466); sem seguir redirecionamentos.
   */
  headers?: Record<string, string>;
  /** Passe `config.NODE_ENV === "production"`: com `localDoubles`, a busca nem começa. */
  production: boolean;
  localDoubles?: LocalDoubles;
}

// --- Conferência do IP ------------------------------------------------------

const BLOCKED = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], // "esta rede"
  ["10.0.0.0", 8], // privada
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local (inclui os metadados de nuvem)
  ["172.16.0.0", 12], // privada
  ["192.0.0.0", 24], // protocolo IETF
  ["192.0.2.0", 24], // documentação
  ["192.88.99.0", 24], // retransmissão 6to4 (obsoleta)
  ["192.168.0.0", 16], // privada
  ["198.18.0.0", 15], // testes de desempenho
  ["198.51.100.0", 24], // documentação
  ["203.0.113.0", 24], // documentação
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reservada e broadcast
] as const) {
  BLOCKED.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 128], // não especificado
  ["::1", 128], // loopback
  ["64:ff9b:1::", 48], // NAT64 local
  ["100::", 64], // descarte
  ["2001::", 32], // Teredo
  ["2001:db8::", 32], // documentação
  ["fc00::", 7], // local único
  ["fe80::", 10], // link-local
  ["fec0::", 10], // site-local (obsoleta)
  ["ff00::", 8], // multicast
] as const) {
  BLOCKED.addSubnet(network, prefix, "ipv6");
}

/** Os 8 grupos de 16 bits de um IPv6 válido (aceita `::` e IPv4 no fim). */
function ipv6Groups(address: string): number[] | null {
  let text = address.split("%")[0] ?? "";
  const tail = text.slice(text.lastIndexOf(":") + 1);
  if (tail.includes(".")) {
    const octets = tail.split(".").map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return null;
    }
    const [a = 0, b = 0, c = 0, d = 0] = octets;
    text = `${text.slice(0, text.lastIndexOf(":") + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const parts = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...rest];
  const groups = parts.map((part) => Number.parseInt(part, 16));
  if (groups.length !== 8 || groups.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) {
    return null;
  }
  return groups;
}

function ipv4FromGroups(high: number, low: number): string {
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
}

/**
 * `true` quando o endereço é público e roteável. Qualquer dúvida (texto que
 * não é IP, IPv6 que não dá para ler) conta como não público.
 */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !BLOCKED.check(address, "ipv4");
  if (family !== 6) return false;
  const groups = ipv6Groups(address);
  if (!groups) return false;
  const [g0, g1, g2, g3, g4, g5, g6 = 0, g7 = 0] = groups;
  // IPv4 embutido: vale o que valer para o IPv4.
  const mapped = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff;
  const compatible = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  const nat64 = g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  if (mapped || compatible || nat64) return isPublicAddress(ipv4FromGroups(g6, g7));
  if (g0 === 0x2002) return isPublicAddress(ipv4FromGroups(g1 ?? 0, g2 ?? 0)); // 6to4
  return !BLOCKED.check(groups.map((n) => n.toString(16)).join(":"), "ipv6");
}

// --- Busca ------------------------------------------------------------------

/** Tira os colchetes de um IPv6 escrito na URL. */
function hostOf(url: URL): string {
  return url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
}

function isJsonContentType(value: string | undefined): boolean {
  const type = (value ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  return type === "application/json" || (type.startsWith("application/") && type.endsWith("+json"));
}

/** O que as duas chamadas (GET de JSON e POST de bytes) pedem à conexão protegida. */
interface GuardedRequest {
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: Buffer;
}

type Finish<T> = (error: SafeFetchError | null, value?: T) => void;

/**
 * Abre a conexão com as proteções de rede (https, IP conferido na conexão, sem
 * agente compartilhado, tempo-limite) e entrega a resposta a `onResponse`, que
 * termina com `finish`. Falha sempre com {@link SafeFetchError}.
 */
async function guardedRequest<T>(
  address: string,
  options: SafeFetchOptions,
  { method, headers, body }: GuardedRequest,
  onResponse: (response: IncomingMessage, finish: Finish<T>) => void,
): Promise<T> {
  const doubles = options.localDoubles;
  if (doubles && options.production) {
    throw new Error("safe-fetch: dublês locais não valem em produção.");
  }
  const timeoutMs = options.timeoutMs ?? SAFE_FETCH_TIMEOUT_MS;

  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new SafeFetchError("invalid-url");
  }
  if (url.username !== "" || url.password !== "") throw new SafeFetchError("invalid-url");
  const secure = url.protocol === "https:";
  if (!secure && !(url.protocol === "http:" && doubles?.allowHttp)) {
    throw new SafeFetchError(url.protocol === "http:" ? "not-https" : "invalid-url");
  }

  const allowPrivate = doubles?.allowPrivateAddresses === true;
  const host = hostOf(url);
  // Endereço escrito como IP não passa pela resolução: confere antes de conectar.
  if (isIP(host) !== 0 && !allowPrivate && !isPublicAddress(host)) {
    throw new SafeFetchError("private-address");
  }

  const resolve: ResolveAll =
    doubles?.resolve ??
    ((hostname, callback) => {
      dnsLookup(hostname, { all: true }, callback);
    });

  return await new Promise<T>((done, fail) => {
    let settled = false;
    let blocked = false;
    let timer: NodeJS.Timeout | undefined;
    const finish: Finish<T> = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        request?.destroy();
        fail(error);
      } else {
        done(value as T);
      }
    };

    // A resolução e a conferência acontecem na mesma chamada que entrega o IP
    // ao socket: não há segunda resolução entre a conferência e a conexão.
    const lookup = (
      hostname: string,
      lookupOptions: { all?: boolean },
      callback: (...args: unknown[]) => void,
    ) => {
      resolve(hostname, (error, addresses) => {
        if (error || addresses.length === 0) {
          callback(error ?? new Error("sem endereço"));
          return;
        }
        if (!allowPrivate && !addresses.every((entry) => isPublicAddress(entry.address))) {
          blocked = true;
          callback(new Error("endereço não público"));
          return;
        }
        if (lookupOptions.all) callback(null, addresses);
        else callback(null, addresses[0]?.address, addresses[0]?.family);
      });
    };

    const send = secure ? httpsRequest : httpRequest;
    let request: ReturnType<typeof httpRequest> | undefined;
    try {
      request = send(
        url,
        { method, headers, lookup, agent: false } as Parameters<typeof httpRequest>[1],
        (response) => {
          const status = response.statusCode ?? 0;
          if (status >= 300 && status < 400) {
            response.resume();
            finish(new SafeFetchError("redirect", status));
            return;
          }
          onResponse(response, finish);
        },
      );
    } catch {
      fail(new SafeFetchError("network"));
      return;
    }
    timer = setTimeout(() => finish(new SafeFetchError("timeout")), timeoutMs);
    request.on("error", () => finish(new SafeFetchError(blocked ? "private-address" : "network")));
    request.end(body);
  });
}

/** Lê o corpo da resposta até `maxBytes`; mais que isso é `too-large`. */
function readBody(response: IncomingMessage, maxBytes: number, finish: Finish<Buffer>): void {
  const declared = Number(response.headers["content-length"]);
  if (Number.isFinite(declared) && declared > maxBytes) {
    response.resume();
    finish(new SafeFetchError("too-large"));
    return;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  response.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size > maxBytes) {
      finish(new SafeFetchError("too-large"));
      return;
    }
    chunks.push(chunk);
  });
  response.on("end", () => finish(null, Buffer.concat(chunks)));
  response.on("error", () => finish(new SafeFetchError("network")));
  response.on("aborted", () => finish(new SafeFetchError("network")));
}

/**
 * Busca um documento JSON e o devolve já lido. Falha sempre com
 * {@link SafeFetchError}: o código diz o que mostrar na tela.
 */
export async function safeFetchJson(address: string, options: SafeFetchOptions): Promise<unknown> {
  const maxBytes = options.maxBytes ?? SAFE_FETCH_MAX_BYTES;
  return guardedRequest<unknown>(
    address,
    options,
    { method: "GET", headers: { ...options.headers, accept: "application/json" } },
    (response, finish) => {
      const status = response.statusCode ?? 0;
      if (status < 200 || status >= 300) {
        response.resume();
        finish(new SafeFetchError("http-error", status));
        return;
      }
      if (!isJsonContentType(response.headers["content-type"])) {
        response.resume();
        finish(new SafeFetchError("unsupported-content-type"));
        return;
      }
      readBody(response, maxBytes, (error, body) => {
        if (!body) return finish(error);
        try {
          finish(null, JSON.parse(body.toString("utf8")));
        } catch {
          finish(new SafeFetchError("invalid-document"));
        }
      });
    },
  );
}

/** Corpo máximo de um envio por {@link safePost}: uma mensagem de Web Push tem até 4 KiB. */
export const SAFE_POST_MAX_BYTES = 8 * 1024;

/**
 * Envia bytes por POST a um endereço que um terceiro informou (o endereço do
 * aparelho no serviço de notificação do navegador, #234) e devolve só o status
 * da resposta: o corpo é descartado sem ser lido. Vale tudo o que vale para
 * {@link safeFetchJson} (https, IP conferido na conexão, sem redirecionamento,
 * tempo-limite). Status fora de 2xx **não** é erro aqui: quem chama decide
 * (404 e 410 dizem que o aparelho saiu). Nunca envia cookie.
 */
export async function safePost(
  address: string,
  body: Buffer,
  options: SafeFetchOptions,
): Promise<{ status: number }> {
  if (body.length > SAFE_POST_MAX_BYTES) throw new SafeFetchError("too-large");
  return guardedRequest<{ status: number }>(
    address,
    options,
    {
      method: "POST",
      headers: { ...options.headers, "content-length": String(body.length) },
      body,
    },
    (response, finish) => {
      // O corpo da resposta não interessa: a conexão fecha sem que ele seja lido.
      finish(null, { status: response.statusCode ?? 0 });
      response.destroy();
    },
  );
}

/** Corpo máximo de um envio por {@link safePostJson}: uma foto e os campos do formulário. */
export const SAFE_POST_JSON_MAX_BYTES = 10 * 1024 * 1024;

export interface SafePostJsonResult {
  status: number;
  /** Documento da resposta, ou null se ela não trouxe um JSON legível. */
  document: unknown;
}

/**
 * Envia bytes por POST e devolve o status com o JSON da resposta (#465), com as
 * mesmas proteções de {@link safeFetchJson}. Serve à API do integrador de redes
 * sociais, no endereço fixo do adaptador ou na origem que o dono autorizou.
 * Status fora de 2xx **não** é erro aqui: o documento diz o motivo. Uma falha de
 * rede não diz se o pedido foi atendido: quem chama só pode repetir com o mesmo
 * identificador.
 */
export async function safePostJson(
  address: string,
  body: Buffer,
  options: SafeFetchOptions,
): Promise<SafePostJsonResult> {
  if (body.length > SAFE_POST_JSON_MAX_BYTES) throw new SafeFetchError("too-large");
  return guardedRequest<SafePostJsonResult>(
    address,
    options,
    {
      method: "POST",
      headers: {
        ...options.headers,
        accept: "application/json",
        "content-length": String(body.length),
      },
      body,
    },
    (response, finish) => {
      const status = response.statusCode ?? 0;
      const isJson = isJsonContentType(response.headers["content-type"]);
      readBody(response, options.maxBytes ?? SAFE_FETCH_MAX_BYTES, (error, data) => {
        if (!data) return finish(error);
        let document: unknown = null;
        try {
          if (isJson) document = JSON.parse(data.toString("utf8"));
        } catch {
          // Sem documento: o status basta para decidir.
        }
        finish(null, { status, document });
      });
    },
  );
}
