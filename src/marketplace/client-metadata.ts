import type { Static } from "typebox";
import { Value } from "typebox/value";
import {
  SafeFetchError,
  type SafeFetchErrorCode,
  type safeFetchJson,
  safeFetchMessage,
} from "../net/safe-fetch.js";
import {
  AGENTS_SEARCH_CAPABILITY,
  ClientMetadata,
  type ClientRegion,
  EXTENSION_KEY,
  FEED_NOTIFY_CAPABILITY,
  FEED_READ_SCOPE,
  KNOWN_CAPABILITIES,
  MAX_URL_LENGTH,
  PROTOCOL_VERSION,
} from "./protocol.js";

/**
 * Documento de metadados do cliente (ADR-019, #323): o marketplace o publica
 * no endereço `https` que é o próprio `client_id`. A instalação o busca a cada
 * pedido de autorização, com as proteções de rede de src/net/safe-fetch.ts, e
 * só segue com ele depois de conferir a forma (schema ClientMetadata) e as
 * regras entre campos da especificação (docs/api/marketplace/README.md).
 *
 * Nada do documento vira marcação: a tela mostra os textos com escape e os
 * links só depois de conferidos aqui.
 */

/** Tamanho máximo e prazo da busca do documento (especificação, "Limites e erros"). */
export const CLIENT_METADATA_MAX_BYTES = 16 * 1024;
export const CLIENT_METADATA_TIMEOUT_MS = 5000;

/** Escopos que a instalação concede na versão 1. */
const KNOWN_SCOPES: ReadonlySet<string> = new Set([FEED_READ_SCOPE]);

/** Busca um documento JSON de terceiro; em produção, safeFetchJson com os limites acima. */
export type FetchClientDocument = (url: string) => Promise<unknown>;

/** O que a conexão guarda do documento, no consentimento. */
export interface AuthorizedClient {
  /** client_name: texto informado pelo marketplace. */
  name: string;
  clientUri: string;
  policyUri: string;
  region: Static<typeof ClientRegion> | null;
  /** Capacidades declaradas que a instalação conhece (KNOWN_CAPABILITIES). */
  capabilities: string[];
  statusEndpoint: string;
  /**
   * Endereço do aviso de mudança (ADR-023, #374), já conferido na origem do
   * client_id. Só existe quando o documento declara o webhook_endpoint e a
   * capacidade feed.notify; senão, null (e ausente nos pedidos gravados antes).
   */
  webhookEndpoint?: string | null;
  /**
   * Endereço público do assistente de busca (ADR-026 §8, #302), em https. Só
   * existe quando o documento declara agents.search; senão, null (e ausente
   * nos pedidos gravados antes).
   */
  assistantUri?: string | null;
}

/**
 * Motivo da recusa do documento. A tela mostra clientRefusalMessage(motivo),
 * sem redirecionar ao marketplace (RFC 6749 §4.1.2.1).
 */
export type ClientRefusal =
  /** client_id que não é um endereço https utilizável. */
  | { reason: "client-id" }
  | { reason: "fetch"; code: SafeFetchErrorCode }
  /** Documento fora do schema ClientMetadata. */
  | { reason: "schema" }
  /** protocol_versions sem a versão "1". */
  | { reason: "protocol-version" }
  /** O client_id do documento não é o endereço buscado. */
  | { reason: "client-id-mismatch" }
  /** Segredo de cliente ou chaves: o marketplace precisa ser cliente público. */
  | { reason: "not-public" }
  /** Endereço fora da origem do client_id, ou link que não é https. */
  | { reason: "origin" }
  /** redirect_uri do pedido que não está, idêntico, em redirect_uris. */
  | { reason: "redirect-uri" };

const REFUSALS: Record<Exclude<ClientRefusal["reason"], "fetch">, string> = {
  "client-id":
    "O endereço de identificação do marketplace (client_id) precisa ser um endereço HTTPS.",
  schema: "O documento do marketplace não segue a especificação de conexão.",
  "protocol-version": "O marketplace não implementa a versão 1 do protocolo de conexão.",
  "client-id-mismatch":
    "O documento do marketplace não corresponde ao endereço de onde foi lido (client_id diferente).",
  "not-public":
    "O documento do marketplace declara um segredo de cliente. A conexão só aceita clientes públicos.",
  origin:
    "O documento do marketplace usa endereços fora da origem dele ou links que não são HTTPS.",
  "redirect-uri":
    "O endereço de retorno pedido não está entre os declarados pelo marketplace. Por segurança, o pedido não volta ao marketplace.",
};

/** Mensagem fixa, em português, para a tela de erro do pedido de autorização. */
export function clientRefusalMessage(refusal: ClientRefusal): string {
  if (refusal.reason === "fetch") {
    return `Não foi possível ler o documento do marketplace. ${safeFetchMessage(refusal.code)}`;
  }
  return REFUSALS[refusal.reason];
}

/** Endereço `https` válido, sem usuário e senha, ou null. */
function httpsUrl(value: string): URL | null {
  if (value.length > MAX_URL_LENGTH || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return null;
  return url;
}

/** O endereço é `https` e da origem informada. */
function inOrigin(value: string, origin: string): boolean {
  return httpsUrl(value)?.origin === origin;
}

/**
 * assistant_uri da extensão do documento, se valer (ADR-026 §8): só com
 * agents.search e só `https`, sem usuário e senha, em qualquer origem. A
 * instalação só o usa como link: nunca o busca nem manda nada a ele.
 */
export function declaredAssistantUri(extension: unknown): string | null {
  const { capabilities, assistant_uri: address } = (extension ?? {}) as {
    capabilities?: unknown;
    assistant_uri?: unknown;
  };
  if (!Array.isArray(capabilities) || !capabilities.includes(AGENTS_SEARCH_CAPABILITY)) return null;
  if (typeof address !== "string") return null;
  const url = httpsUrl(address);
  return url && url.href.length <= MAX_URL_LENGTH ? url.href : null;
}

/**
 * O endereço que o documento relido depois do consentimento declara (#302), ou
 * null: se ele não é mais deste client_id ou não declara um que valha, o link
 * sai do site. A releitura só atualiza ou retira o endereço, nunca capacidades.
 */
export function rereadAssistantUri(document: unknown, clientId: string): string | null {
  if (typeof document !== "object" || document === null) return null;
  const fields = document as Record<string, unknown>;
  return fields.client_id === clientId ? declaredAssistantUri(fields[EXTENSION_KEY]) : null;
}

/** Busca do documento do cliente, com as proteções de rede e os limites da especificação. */
export function clientDocumentFetcher(
  safeFetch: typeof safeFetchJson,
  production: boolean,
): FetchClientDocument {
  return (url) =>
    safeFetch(url, {
      production,
      maxBytes: CLIENT_METADATA_MAX_BYTES,
      timeoutMs: CLIENT_METADATA_TIMEOUT_MS,
    });
}

/**
 * Origem do client_id, se ele puder ser buscado: `https`, sem usuário e
 * senha, sem fragmento e até MAX_URL_LENGTH. Senão, null.
 */
export function clientOrigin(clientId: string): string | null {
  const url = httpsUrl(clientId);
  if (!url || clientId.includes("#")) return null;
  return url.origin;
}

/**
 * Confere o documento já lido contra o pedido: forma, versão, client_id
 * idêntico ao endereço, cliente público, origens e redirect_uri idêntico a um
 * dos declarados.
 */
export function checkClientMetadata(
  document: unknown,
  clientId: string,
  redirectUri: string,
): { client: AuthorizedClient; scope: string } | ClientRefusal {
  const origin = clientOrigin(clientId);
  if (!origin) return { reason: "client-id" };
  if (typeof document !== "object" || document === null || Array.isArray(document)) {
    return { reason: "schema" };
  }
  const fields = document as Record<string, unknown>;
  // A versão vem antes do schema, que também a exige: a mensagem fica mais clara.
  const versions = (fields[EXTENSION_KEY] as { protocol_versions?: unknown } | undefined)
    ?.protocol_versions;
  if (Array.isArray(versions) && !versions.includes(PROTOCOL_VERSION)) {
    return { reason: "protocol-version" };
  }
  if (!Value.Check(ClientMetadata, document)) return { reason: "schema" };
  const metadata = document as ClientMetadata;
  if (metadata.client_id !== clientId) return { reason: "client-id-mismatch" };
  if ("client_secret" in fields || "jwks" in fields || "jwks_uri" in fields) {
    return { reason: "not-public" };
  }
  const extension = metadata[EXTENSION_KEY];
  const sameOrigin = [
    metadata.client_uri,
    ...metadata.redirect_uris,
    extension.connection_status_endpoint,
    ...(metadata.logo_uri === undefined ? [] : [metadata.logo_uri]),
    // O aviso leva o connection_token: o endereço fica na origem do client_id
    // mesmo quando o documento não declara feed.notify.
    ...(extension.webhook_endpoint === undefined ? [] : [extension.webhook_endpoint]),
  ];
  if (!sameOrigin.every((url) => inOrigin(url, origin)) || !httpsUrl(metadata.policy_uri)) {
    return { reason: "origin" };
  }
  if (!metadata.redirect_uris.includes(redirectUri)) return { reason: "redirect-uri" };
  const known = new Set<string>(KNOWN_CAPABILITIES);
  const capabilities = extension.capabilities.filter((item) => known.has(item));
  return {
    client: {
      name: metadata.client_name,
      clientUri: metadata.client_uri,
      policyUri: metadata.policy_uri,
      region: extension.region ?? null,
      capabilities,
      statusEndpoint: extension.connection_status_endpoint,
      webhookEndpoint: capabilities.includes(FEED_NOTIFY_CAPABILITY)
        ? (extension.webhook_endpoint ?? null)
        : null,
      assistantUri: declaredAssistantUri(extension),
    },
    scope: metadata.scope,
  };
}

/** Busca e confere o documento do cliente; falha de rede vira { reason: "fetch" }. */
export async function loadClientMetadata(
  fetchDocument: FetchClientDocument,
  clientId: string,
  redirectUri: string,
): Promise<{ client: AuthorizedClient; scope: string } | ClientRefusal> {
  if (!clientOrigin(clientId)) return { reason: "client-id" };
  let document: unknown;
  try {
    document = await fetchDocument(clientId);
  } catch (error) {
    return { reason: "fetch", code: error instanceof SafeFetchError ? error.code : "network" };
  }
  return checkClientMetadata(document, clientId, redirectUri);
}

/**
 * Escopos pedidos, se valerem: todos conhecidos, todos no `scope` do
 * documento e com feed.read. Senão, null (invalid_scope).
 */
export function grantedScope(requested: string, documentScope: string): string | null {
  const tokens = requested.split(" ").filter((item) => item !== "");
  const allowed = new Set(documentScope.split(" "));
  if (!tokens.includes(FEED_READ_SCOPE)) return null;
  if (!tokens.every((item) => KNOWN_SCOPES.has(item) && allowed.has(item))) return null;
  return [...new Set(tokens)].join(" ");
}
