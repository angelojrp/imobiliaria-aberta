import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import { UFS } from "../install-stats/contract.js";

/**
 * Protocolo de conexão a marketplaces (ADR-019, #329). A instalação é o
 * servidor de autorização OAuth 2.0 e o servidor do feed; o marketplace é um
 * cliente público, identificado por um documento de metadados do cliente, que
 * usa código de autorização com PKCE S256. O token de acesso é a chave do
 * feed (src/marketplace/contract.ts). Desde a #372 (ADR-023), o marketplace
 * que declara a capacidade feed.notify recebe o aviso de mudança
 * (ChangeNotice) no webhook_endpoint do documento do cliente.
 *
 * Estes schemas são a fonte única dos documentos trocados na conexão. Os
 * JSON Schema de docs/api/marketplace/ saem daqui (npm run marketplace:schema),
 * e servem também para conferir o que um marketplace publica e responde.
 *
 * Os schemas descrevem a forma. As regras entre campos (o `client_id` igual ao
 * endereço do documento, endereços na mesma origem do `client_id`, `issuer`
 * igual à origem do site) estão na especificação (docs/api/marketplace/) e são
 * conferidas por quem lê o documento.
 *
 * Versionamento: a versão do protocolo é um número inteiro ("1"). Campo novo e
 * opcional não muda a versão; quem lê ignora campos que não conhece. Mudança
 * incompatível abre a versão "2", anunciada ao lado da "1" em
 * `protocol_versions` enquanto houver instalações e marketplaces antigos.
 */
export const PROTOCOL_VERSION = "1";
export const PROTOCOL_VERSIONS = [PROTOCOL_VERSION] as const;

/** Único escopo da versão 1: leitura do feed de ofertas. */
export const FEED_READ_SCOPE = "feed.read";
/** Capacidade do aviso de mudança (ADR-023): o marketplace recebe avisos no webhook_endpoint. */
export const FEED_NOTIFY_CAPABILITY = "feed.notify";
/**
 * Capacidade da busca por agentes de IA (ADR-026): o marketplace entrega a
 * agentes as ofertas que o feed marca com shareWithAgents true. Guardada na
 * conexão, ela vale como autorização do dono, porque o consentimento mostra o
 * aviso sempre que o documento a declara (src/views/marketplace-consent.tsx).
 */
export const AGENTS_SEARCH_CAPABILITY = "agents.search";
/** Capacidades conhecidas. Capacidades desconhecidas são ignoradas. */
export const KNOWN_CAPABILITIES = [
  FEED_READ_SCOPE,
  FEED_NOTIFY_CAPABILITY,
  AGENTS_SEARCH_CAPABILITY,
] as const;

/** Caminhos da instalação (servidor de autorização). */
export const AUTHORIZATION_SERVER_METADATA_PATH = "/.well-known/oauth-authorization-server";
export const PROTECTED_RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource";
export const AUTHORIZE_PATH = "/oauth/authorize";
export const TOKEN_PATH = "/oauth/token";
export const REVOKE_PATH = "/oauth/revoke";

/** Documento de descoberta que o marketplace publica, para o início pelo painel. */
export const MARKETPLACE_DISCOVERY_PATH = "/.well-known/imobiliaria-aberta";

/** Nome do objeto que agrupa as extensões nos documentos de metadados. */
export const EXTENSION_KEY = "imobiliaria_aberta";
/** Parâmetro de extensão do pedido de token: credencial da consulta de status. */
export const CONNECTION_TOKEN_PARAM = "connection_token";

/** Prazos e limites do protocolo (ADR-019). */
export const AUTHORIZATION_CODE_TTL_SECONDS = 60;
export const MAX_MARKETPLACE_CONNECTIONS = 10;
/** Autorizações pendentes do dono por origem do client_id (#350). */
export const MAX_PENDING_AUTHORIZATIONS_PER_OWNER = 3;
/** Pedidos por minuto com o mesmo código (/oauth/token) ou a mesma chave (/oauth/revoke) (#350). */
export const TOKEN_RATE_LIMIT_PER_MINUTE = 10;
export const MAX_STATUS_MESSAGE_LENGTH = 500;
export const MAX_ACCESS_TOKEN_LENGTH = 255;
export const MAX_URL_LENGTH = 2000;

/**
 * Aviso de mudança (ADR-023, #372). Tipos fechados na versão 1: um tipo novo
 * entra com uma capacidade nova, para a instalação só mandá-lo a quem o
 * declarou.
 */
export const CHANGE_NOTICE_TYPES = [
  "offers.changed",
  "advertiser.changed",
  "connection.revoked",
  "catalog.reset",
] as const;
export type ChangeNoticeType = (typeof CHANGE_NOTICE_TYPES)[number];
/** Ids de oferta num aviso offers.changed: o mesmo limite da busca por ids. */
export const MAX_NOTICE_OFFER_IDS = 100;
/** Espera por resposta do webhook_endpoint; depois, a tentativa falhou. */
export const NOTICE_TIMEOUT_SECONDS = 5;
/** Agrupamento: envia depois deste silêncio sem mudanças... */
export const NOTICE_QUIET_SECONDS = 60;
/** ...mas nunca espera mais que isto desde a primeira mudança pendente. */
export const NOTICE_MAX_DELAY_SECONDS = 300;
/** Esperas entre as novas tentativas; depois da última, repete a última enquanto houver pendência. */
export const NOTICE_RETRY_DELAYS_SECONDS = [60, 300, 900, 3600, 21600] as const;

/** Situação da conexão do lado do marketplace (lista fechada na versão 1). */
export const CONNECTION_STATUSES = [
  "pending",
  "approved",
  "suspended",
  "rejected",
  "ended",
] as const;
export type ConnectionStatusValue = (typeof CONNECTION_STATUSES)[number];
/** Situações em que a instalação revoga a chave ao ler o status. */
export const REVOKING_STATUSES: readonly ConnectionStatusValue[] = ["rejected", "ended"];

const HttpsUrl = (description: string) =>
  Type.String({ pattern: "^https://[^\\s]+$", maxLength: MAX_URL_LENGTH, description });
const Origin = (description: string) =>
  Type.String({ pattern: "^https://[^/?#\\s]+$", maxLength: MAX_URL_LENGTH, description });
const ProtocolVersions = (description: string) =>
  Type.Array(Type.String({ pattern: "^[1-9][0-9]{0,3}$" }), {
    minItems: 1,
    maxItems: 10,
    uniqueItems: true,
    contains: { const: PROTOCOL_VERSION },
    description,
  });
/** Lista que precisa conter o valor; outros valores são ignorados por quem lê. */
const ListWith = (value: string, description: string) =>
  Type.Array(Type.String(), { uniqueItems: true, contains: { const: value }, description });

/**
 * Metadados da instalação (RFC 8414), em /.well-known/oauth-authorization-server.
 * O `issuer` é a origem do site (BASE_URL), sem caminho e sem barra no fim.
 */
export const InstallationExtension = Type.Object(
  {
    protocol_versions: ProtocolVersions(
      'Versões do protocolo de conexão que a instalação aceita. Hoje, ["1"].',
    ),
    feed_endpoint: HttpsUrl(
      "Endereço do feed v2 de ofertas, paginado por cursor (GET com Authorization: Bearer <access_token>); a busca por ids fica em <feed_endpoint>/lookup.",
    ),
  },
  { description: "Extensões da Imobiliária Aberta. A presença do objeto identifica a instalação." },
);

export const InstallationMetadata = Type.Object(
  {
    issuer: Origin("Origem do site, igual à usada para buscar este documento."),
    authorization_endpoint: HttpsUrl("Endpoint de autorização (navegador do dono)."),
    token_endpoint: HttpsUrl("Endpoint de token (chamada direta do marketplace)."),
    revocation_endpoint: HttpsUrl("Endpoint de revogação (RFC 7009)."),
    response_types_supported: ListWith("code", 'Contém "code".'),
    grant_types_supported: ListWith(
      "authorization_code",
      'Contém "authorization_code". A instalação não emite refresh token.',
    ),
    scopes_supported: ListWith(FEED_READ_SCOPE, 'Contém "feed.read".'),
    code_challenge_methods_supported: ListWith("S256", 'Contém "S256", o único método aceito.'),
    token_endpoint_auth_methods_supported: ListWith(
      "none",
      'Contém "none": o marketplace é cliente público.',
    ),
    revocation_endpoint_auth_methods_supported: Type.Optional(ListWith("none", 'Contém "none".')),
    authorization_response_iss_parameter_supported: Type.Literal(true, {
      description: "A resposta da autorização traz iss (RFC 9207).",
    }),
    client_id_metadata_document_supported: Type.Literal(true, {
      description: "O client_id é o endereço https do documento de metadados do cliente.",
    }),
    service_documentation: Type.Optional(HttpsUrl("Especificação do protocolo.")),
    [EXTENSION_KEY]: InstallationExtension,
  },
  {
    description:
      "Metadados do servidor de autorização (RFC 8414) publicados pela instalação. Campos desconhecidos são ignorados.",
  },
);
export type InstallationMetadata = Static<typeof InstallationMetadata>;

/**
 * Metadados do recurso protegido (RFC 9728), opcionais. O marketplace não
 * depende deles: o feed está em `imobiliaria_aberta.feed_endpoint`.
 */
export const ProtectedResourceMetadata = Type.Object(
  {
    resource: Origin("Origem do site: o recurso protegido é o feed dele."),
    authorization_servers: Type.Array(Origin("issuer da instalação."), {
      minItems: 1,
      maxItems: 1,
    }),
    scopes_supported: ListWith(FEED_READ_SCOPE, 'Contém "feed.read".'),
    bearer_methods_supported: ListWith("header", 'Contém "header": a chave nunca vai na URL.'),
    resource_documentation: Type.Optional(HttpsUrl("Especificação do protocolo.")),
  },
  { description: "Metadados do recurso protegido (RFC 9728), opcionais." },
);
export type ProtectedResourceMetadata = Static<typeof ProtectedResourceMetadata>;

/** Região de atuação do marketplace: só informativa, mostrada no consentimento. */
export const ClientRegion = Type.Object(
  {
    states: Type.Optional(
      Type.Array(Type.Enum([...UFS]), {
        minItems: 1,
        uniqueItems: true,
        description: "UFs atendidas (siglas).",
      }),
    ),
    cities: Type.Optional(
      Type.Array(Type.Integer({ minimum: 1000000, maximum: 9999999 }), {
        minItems: 1,
        maxItems: 1000,
        uniqueItems: true,
        description: "Municípios atendidos (código IBGE de 7 dígitos).",
      }),
    ),
  },
  { description: "Região de atuação. Sem o campo, a região não foi informada." },
);

export const ClientExtension = Type.Object(
  {
    protocol_versions: ProtocolVersions(
      'Versões do protocolo que o marketplace implementa. Precisa conter "1".',
    ),
    capabilities: Type.Array(Type.String({ pattern: "^[a-z][a-z0-9_.-]{0,63}$" }), {
      minItems: 1,
      maxItems: 32,
      uniqueItems: true,
      contains: { const: FEED_READ_SCOPE },
      description:
        'O que o marketplace implementa. Na versão 1, precisa conter "feed.read"; "feed.notify" pede o aviso de mudança no webhook_endpoint; "agents.search" declara que o marketplace entrega ofertas a agentes de IA e pede a marca shareWithAgents no feed. Capacidades desconhecidas são ignoradas.',
    }),
    connection_status_endpoint: HttpsUrl(
      "Endpoint de status da conexão (GET com Authorization: Bearer <connection_token>), na origem do client_id.",
    ),
    webhook_endpoint: Type.Optional(
      HttpsUrl(
        'Endereço que recebe o aviso de mudança (POST com Authorization: Bearer <connection_token>), na origem do client_id. A instalação só avisa se capabilities também contiver "feed.notify".',
      ),
    ),
    assistant_uri: Type.Optional(
      HttpsUrl(
        'Endereço público do assistente de busca do marketplace, para o link no site. Pode estar em outra origem. Só vale se capabilities também contiver "agents.search".',
      ),
    ),
    region: Type.Optional(ClientRegion),
  },
  { description: "Extensões da Imobiliária Aberta no documento do cliente." },
);

/**
 * Documento de metadados do cliente: o marketplace o publica no endereço
 * https que é o próprio `client_id`.
 */
export const ClientMetadata = Type.Object(
  {
    client_id: HttpsUrl("Endereço exato deste documento."),
    client_name: Type.String({
      minLength: 1,
      maxLength: 100,
      description: "Nome do marketplace, mostrado como informado por ele.",
    }),
    client_uri: HttpsUrl("Página inicial do marketplace, na origem do client_id."),
    policy_uri: HttpsUrl("Política de privacidade do marketplace."),
    logo_uri: Type.Optional(
      HttpsUrl("Logotipo, na origem do client_id. A instalação pode não mostrar."),
    ),
    redirect_uris: Type.Array(HttpsUrl("Endereço de retorno, na origem do client_id."), {
      minItems: 1,
      maxItems: 10,
      uniqueItems: true,
      description: "Endereços de retorno aceitos, comparados por igualdade exata.",
    }),
    scope: Type.String({
      pattern: "(^| )feed\\.read( |$)",
      maxLength: 200,
      description:
        'Escopos que o marketplace pede, separados por espaço. Precisa conter "feed.read".',
    }),
    grant_types: Type.Optional(
      Type.Array(Type.String(), {
        contains: { const: "authorization_code" },
        description: 'Se presente, contém "authorization_code".',
      }),
    ),
    response_types: Type.Optional(
      Type.Array(Type.String(), {
        contains: { const: "code" },
        description: 'Se presente, contém "code".',
      }),
    ),
    token_endpoint_auth_method: Type.Optional(
      Type.Literal("none", { description: "Se presente, none: cliente público, sem segredo." }),
    ),
    [EXTENSION_KEY]: ClientExtension,
  },
  {
    description:
      "Documento de metadados do cliente publicado pelo marketplace no endereço do client_id. Campos desconhecidos são ignorados.",
  },
);
export type ClientMetadata = Static<typeof ClientMetadata>;

/** Documento de descoberta do marketplace, em /.well-known/imobiliaria-aberta. */
export const MarketplaceDiscovery = Type.Object(
  {
    client_id: HttpsUrl("client_id do marketplace, na mesma origem deste documento."),
    connect_uri: HttpsUrl(
      "Onde o dono começa a conexão no marketplace; a instalação acrescenta ?site=<origem do site>.",
    ),
    protocol_versions: ProtocolVersions('Versões do protocolo. Precisa conter "1".'),
  },
  {
    description:
      "Descoberta do marketplace para o início da conexão pelo painel da instalação. Campos desconhecidos são ignorados.",
  },
);
export type MarketplaceDiscovery = Static<typeof MarketplaceDiscovery>;

/** Resposta de sucesso do /oauth/token. */
export const TokenResponse = Type.Object(
  {
    access_token: Type.String({
      minLength: 1,
      maxLength: MAX_ACCESS_TOKEN_LENGTH,
      description: "Chave do feed, opaca para o marketplace. Não expira.",
    }),
    token_type: Type.Literal("Bearer"),
    scope: Type.String({ description: 'Escopos concedidos. Na versão 1, "feed.read".' }),
  },
  { description: "Resposta do token: sem expires_in e sem refresh_token." },
);
export type TokenResponse = Static<typeof TokenResponse>;

/** Resposta do endpoint de status da conexão, publicado pelo marketplace. */
export const ConnectionStatus = Type.Object(
  {
    status: Type.Enum([...CONNECTION_STATUSES], {
      description:
        "pending, approved, suspended, rejected ou ended. Com rejected ou ended, a instalação revoga a chave.",
    }),
    updated_at: Type.String({
      format: "date-time",
      description: "Quando o status mudou pela última vez (RFC 3339).",
    }),
    message: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: MAX_STATUS_MESSAGE_LENGTH,
        description: "Texto livre do marketplace, mostrado como texto simples ao dono.",
      }),
    ),
    action_url: Type.Optional(
      HttpsUrl(
        "Página do marketplace onde o dono conclui ou resolve algo, na origem do client_id.",
      ),
    ),
  },
  {
    description:
      "Status da conexão informado pelo marketplace. Campos desconhecidos são ignorados; valor de status desconhecido conta como falha da verificação.",
  },
);
export type ConnectionStatus = Static<typeof ConnectionStatus>;

const NoticeId = Type.String({
  format: "uuid",
  description: "Identificador do aviso. Um reenvio do mesmo conteúdo repete o eventId.",
});
const NoticeVersion = Type.Literal(PROTOCOL_VERSION, {
  description: "Versão do protocolo de conexão em que o aviso foi escrito.",
});
const NoticeOccurredAt = Type.String({
  format: "date-time",
  description: "Momento da mudança mais recente que o aviso cobre (RFC 3339).",
});

/**
 * Aviso de mudança que a instalação manda ao webhook_endpoint do marketplace
 * (ADR-023). É só uma pista: o marketplace nunca publica nada com base nele e
 * sempre busca os dados no feed.
 */
export const OffersChangedNotice = Type.Object(
  {
    version: NoticeVersion,
    eventId: NoticeId,
    type: Type.Literal("offers.changed", {
      description:
        "Estas ofertas mudaram: criadas, editadas, retiradas, despublicadas, desmarcadas ou apagadas. Busque-as por ids; a que não voltar sai do marketplace.",
    }),
    offerIds: Type.Array(Type.String({ format: "uuid" }), {
      minItems: 1,
      maxItems: MAX_NOTICE_OFFER_IDS,
      uniqueItems: true,
      description: `Ids das ofertas que mudaram, até ${MAX_NOTICE_OFFER_IDS}; cabem num pedido da busca por ids.`,
    }),
    occurredAt: NoticeOccurredAt,
  },
  { description: "Aviso offers.changed." },
);

export const SiteNotice = Type.Object(
  {
    version: NoticeVersion,
    eventId: NoticeId,
    type: Type.Enum(["advertiser.changed", "connection.revoked", "catalog.reset"], {
      description:
        "advertiser.changed: o bloco advertiser mudou; leia uma página do feed. connection.revoked: o dono desligou a conexão; confirme com 401 no feed antes de retirar as ofertas. catalog.reset: muita coisa mudou de uma vez (importação, restauração); faça a leitura completa.",
    }),
    occurredAt: NoticeOccurredAt,
  },
  { description: "Aviso sem ids: advertiser.changed, connection.revoked ou catalog.reset." },
);

export const ChangeNotice = Type.Union([OffersChangedNotice, SiteNotice], {
  description:
    "Aviso de mudança enviado pela instalação ao webhook_endpoint do marketplace, com Authorization: Bearer <connection_token>. É só uma pista: busque os dados no feed e descarte avisos repetidos pelo eventId. Campos desconhecidos são ignorados.",
});
export type ChangeNotice = Static<typeof ChangeNotice>;

/** Endereço `https` na mesma origem de `origin`, ou null. */
function sameOriginHttps(value: unknown, origin: string): string | null {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === origin ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Lê a resposta do endpoint de status como a instalação a trata (#332): um
 * `action_url` fora de `https` ou de outra origem que não a do `client_id` é
 * descartado antes da conferência, e o resto vale. Assim um `rejected` ou
 * `ended` com link ruim ainda revoga a chave. Qualquer outro desvio do schema
 * (status desconhecido, data inválida, mensagem longa) devolve null: falha da
 * verificação, sem mudar a conexão.
 *
 * O schema ConnectionStatus continua estrito: é o que o marketplace precisa
 * responder.
 */
export function readConnectionStatus(body: unknown, clientId: string): ConnectionStatus | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  let origin: string;
  try {
    origin = new URL(clientId).origin;
  } catch {
    return null;
  }
  const { action_url, ...rest } = body as Record<string, unknown>;
  const link = action_url === undefined ? null : sameOriginHttps(action_url, origin);
  const candidate = link ? { ...rest, action_url: link } : rest;
  return Value.Check(ConnectionStatus, candidate) ? candidate : null;
}

/** Documentos publicados em docs/api/marketplace/, com o nome do arquivo. */
export const PROTOCOL_DOCUMENTS = {
  "installation-metadata": {
    schema: InstallationMetadata,
    title: "Metadados da instalação (RFC 8414)",
    publishedAt: `<site>${AUTHORIZATION_SERVER_METADATA_PATH}`,
  },
  "protected-resource": {
    schema: ProtectedResourceMetadata,
    title: "Metadados do recurso protegido (RFC 9728, opcional)",
    publishedAt: `<site>${PROTECTED_RESOURCE_METADATA_PATH}`,
  },
  "client-metadata": {
    schema: ClientMetadata,
    title: "Documento de metadados do cliente (marketplace)",
    publishedAt: "<client_id>",
  },
  "marketplace-discovery": {
    schema: MarketplaceDiscovery,
    title: "Descoberta do marketplace",
    publishedAt: `<marketplace>${MARKETPLACE_DISCOVERY_PATH}`,
  },
  "token-response": {
    schema: TokenResponse,
    title: "Resposta do token",
    publishedAt: `<site>${TOKEN_PATH}`,
  },
  "connection-status": {
    schema: ConnectionStatus,
    title: "Status da conexão",
    publishedAt: "<connection_status_endpoint>",
  },
  "change-notice": {
    schema: ChangeNotice,
    title: "Aviso de mudança",
    publishedAt: "<webhook_endpoint> (corpo do POST da instalação)",
  },
} as const;
export type ProtocolDocument = keyof typeof PROTOCOL_DOCUMENTS;

/** JSON Schema publicado de um documento do protocolo. */
export function protocolJsonSchema(name: ProtocolDocument) {
  const { schema, title, publishedAt } = PROTOCOL_DOCUMENTS[name];
  const { description, ...rest } = JSON.parse(JSON.stringify(schema));
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: `${title} · protocolo de conexão a marketplaces ${PROTOCOL_VERSION}`,
    description: `${description} Publicado em ${publishedAt}. Gerado por npm run marketplace:schema a partir de src/marketplace/protocol.ts.`,
    ...rest,
  };
}

/** Nome do arquivo do JSON Schema em docs/api/marketplace/. */
export const protocolSchemaFile = (name: ProtocolDocument) =>
  `${name}-v${PROTOCOL_VERSION}.schema.json`;
