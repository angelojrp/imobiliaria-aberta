import { Value } from "typebox/value";
import { SafeFetchError, type SafeFetchErrorCode, safeFetchMessage } from "../net/safe-fetch.js";
import type { FetchClientDocument } from "./client-metadata.js";
import {
  MARKETPLACE_DISCOVERY_PATH,
  MAX_URL_LENGTH,
  MarketplaceDiscovery,
  PROTOCOL_VERSION,
} from "./protocol.js";

/**
 * Início da conexão pelo painel (ADR-019 §4, #333). No OAuth, quem inicia a
 * conexão é o marketplace. Quando o dono começa pela instalação, ela só o leva
 * até lá: informa o endereço do marketplace, a instalação lê o documento de
 * descoberta dele (`/.well-known/imobiliaria-aberta`) e leva o navegador a
 * `connect_uri?site=<origem da instalação>`. Dali em diante, o marketplace
 * segue o fluxo comum: autoriza em `/oauth/authorize` (src/routes/oauth.tsx).
 *
 * O documento vem de um endereço que o dono digitou: a busca usa as proteções
 * de rede de src/net/safe-fetch.ts (só `https`, sem redirecionamento, IP
 * público, prazo e tamanho), e nada do documento vira marcação.
 */

/** Tamanho máximo e prazo da busca da descoberta (especificação, "Limites e erros"). */
export const DISCOVERY_MAX_BYTES = 16 * 1024;
export const DISCOVERY_TIMEOUT_MS = 5000;

/** O que o início pelo painel guarda da descoberta. */
export interface DiscoveredMarketplace {
  /** Origem do marketplace (`https://host[:porta]`). */
  origin: string;
  /** Onde o dono começa a conexão no marketplace. */
  connectUri: string;
}

/** Motivo da recusa. A tela mostra {@link discoveryRefusalMessage}, nunca o erro bruto. */
export type DiscoveryRefusal =
  /** Endereço vazio, malformado ou com usuário e senha. */
  | { reason: "address" }
  /** O endereço não é `https`. */
  | { reason: "not-https" }
  | { reason: "fetch"; code: SafeFetchErrorCode }
  /** Documento fora do schema MarketplaceDiscovery. */
  | { reason: "schema" }
  /** protocol_versions sem a versão "1". */
  | { reason: "protocol-version" }
  /** client_id ou connect_uri fora da origem do documento. */
  | { reason: "origin" };

const REFUSALS: Record<Exclude<DiscoveryRefusal["reason"], "fetch">, string> = {
  address: "Informe o endereço do marketplace, por exemplo https://marketplace.exemplo.test.",
  "not-https": "O endereço do marketplace precisa usar HTTPS.",
  schema:
    "O marketplace não publica o documento de descoberta esperado. Peça a ele o endereço de conexão ou gere uma chave para copiar.",
  "protocol-version": "O marketplace não implementa a versão 1 do protocolo de conexão.",
  origin:
    "O documento do marketplace aponta para endereços fora da origem dele. Por segurança, a conexão não foi iniciada.",
};

/** Mensagem fixa, em português, para a tela. */
export function discoveryRefusalMessage(refusal: DiscoveryRefusal): string {
  if (refusal.reason === "fetch") {
    return `Não foi possível ler o documento do marketplace. ${safeFetchMessage(refusal.code)}`;
  }
  return REFUSALS[refusal.reason];
}

/**
 * Reduz o que o dono digitou à origem do marketplace. Sem esquema, vale
 * `https://`. Recusa o que não é `https`, usuário e senha, e endereço vazio.
 */
export function marketplaceOrigin(input: string): string | DiscoveryRefusal {
  const typed = input.trim();
  if (typed === "" || typed.length > MAX_URL_LENGTH) return { reason: "address" };
  const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  if (!URL.canParse(address)) return { reason: "address" };
  const url = new URL(address);
  if (url.protocol !== "https:") return { reason: "not-https" };
  if (url.username !== "" || url.password !== "" || url.hostname === "") {
    return { reason: "address" };
  }
  return url.origin;
}

/** Endereço `https` da origem informada, ou null. */
function inOrigin(value: string, origin: string): URL | null {
  if (value.length > MAX_URL_LENGTH || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === "https:" && url.origin === origin ? url : null;
}

/**
 * Confere o documento já lido: forma, versão e origens. Devolve o
 * `connect_uri` conferido, que está na origem do marketplace.
 */
export function checkDiscovery(
  document: unknown,
  origin: string,
): DiscoveredMarketplace | DiscoveryRefusal {
  if (typeof document !== "object" || document === null || Array.isArray(document)) {
    return { reason: "schema" };
  }
  // A versão vem antes do schema, que também a exige: a mensagem fica mais clara.
  const versions = (document as { protocol_versions?: unknown }).protocol_versions;
  if (Array.isArray(versions) && !versions.includes(PROTOCOL_VERSION)) {
    return { reason: "protocol-version" };
  }
  if (!Value.Check(MarketplaceDiscovery, document)) return { reason: "schema" };
  const connect = inOrigin(document.connect_uri, origin);
  if (!connect || !inOrigin(document.client_id, origin)) return { reason: "origin" };
  return { origin, connectUri: connect.href };
}

/**
 * Lê e confere o documento de descoberta do marketplace informado. Falha de
 * rede vira `{ reason: "fetch" }`, com o código de safeFetchJson.
 */
export async function discoverMarketplace(
  fetchDocument: FetchClientDocument,
  input: string,
): Promise<DiscoveredMarketplace | DiscoveryRefusal> {
  const origin = marketplaceOrigin(input);
  if (typeof origin !== "string") return origin;
  let document: unknown;
  try {
    document = await fetchDocument(`${origin}${MARKETPLACE_DISCOVERY_PATH}`);
  } catch (error) {
    return { reason: "fetch", code: error instanceof SafeFetchError ? error.code : "network" };
  }
  return checkDiscovery(document, origin);
}

/**
 * Endereço do marketplace para onde o dono é levado: `connect_uri` com o
 * parâmetro `site`, a origem da instalação. Uma querystring que o
 * `connect_uri` já tenha é mantida.
 */
export function connectUrl(connectUri: string, baseUrl: string): string {
  const url = new URL(connectUri);
  url.searchParams.set("site", new URL(baseUrl).origin);
  return url.href;
}
