import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { and, count, eq, gt, isNull, lt } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { marketplaceAuthorizations } from "../db/schema.js";
import type { AuthorizedClient } from "./client-metadata.js";
import { FEED_V2_PATH } from "./contract.js";
import {
  activateConnectionKey,
  endConnectionByMarketplace,
  findActiveConnectionByToken,
  generateToken,
  hashToken,
  originOf,
  revokeConnectionByTokenHash,
} from "./credentials.js";
import {
  AUTHORIZATION_CODE_TTL_SECONDS,
  AUTHORIZE_PATH,
  EXTENSION_KEY,
  FEED_READ_SCOPE,
  type InstallationMetadata,
  MAX_PENDING_AUTHORIZATIONS_PER_OWNER,
  PROTOCOL_VERSIONS,
  type ProtectedResourceMetadata,
  REVOKE_PATH,
  TOKEN_PATH,
} from "./protocol.js";

/**
 * Servidor de autorização OAuth 2.0 da instalação (ADR-019 §3 e §5, #323):
 * implementação própria mínima, só com primitivas de node:crypto (números
 * aleatórios, SHA-256 e comparação em tempo constante), sem assinatura nem JWT.
 *
 * - O pedido de autorização é gravado quando o dono abre o consentimento, com
 *   o documento do cliente já conferido; conta como pendente até ser trocado
 *   ou vencer, e o dono tem no máximo MAX_PENDING_AUTHORIZATIONS_PER_OWNER
 *   por origem.
 * - Ao autorizar, o pedido recebe o SHA-256 de um código aleatório, que vale
 *   por AUTHORIZATION_CODE_TTL_SECONDS e é de uso único.
 * - A troca confere código, client_id, redirect_uri e PKCE S256 e ativa a
 *   chave pela activateConnectionKey: uma conexão por origem do client_id.
 * - Código reutilizado revoga a chave emitida com ele (RFC 6749 §4.1.2).
 *
 * Código, code_verifier, chave e connection_token nunca vão para o log.
 */

/** Prazo para o dono decidir na tela de consentimento. */
export const AUTHORIZATION_REQUEST_TTL_MS = 10 * 60 * 1000;
/**
 * Por quanto tempo um pedido vencido ou já trocado continua no banco: o
 * suficiente para reconhecer o código reutilizado e revogar a chave dele.
 */
export const AUTHORIZATION_RETENTION_MS = 10 * 60 * 1000;
/** Especificação do protocolo, citada nos metadados (service_documentation). */
export const PROTOCOL_DOCUMENTATION_URL =
  "https://github.com/angelojrp/imobiliaria-aberta/blob/main/docs/api/marketplace/README.md";

const sha256Hex = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

/** Origem do site, sem barra no fim: o issuer (RFC 8414 e RFC 9207). */
export function issuerOf(baseUrl: string): string {
  return new URL(baseUrl).origin;
}

/** Metadados do servidor de autorização, em /.well-known/oauth-authorization-server. */
export function installationMetadata(baseUrl: string): InstallationMetadata {
  const issuer = issuerOf(baseUrl);
  const at = (path: string) => new URL(path, issuer).href;
  return {
    issuer,
    authorization_endpoint: at(AUTHORIZE_PATH),
    token_endpoint: at(TOKEN_PATH),
    revocation_endpoint: at(REVOKE_PATH),
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    scopes_supported: [FEED_READ_SCOPE],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
    service_documentation: PROTOCOL_DOCUMENTATION_URL,
    [EXTENSION_KEY]: {
      protocol_versions: [...PROTOCOL_VERSIONS],
      feed_endpoint: at(FEED_V2_PATH),
    },
  };
}

/** Metadados do recurso protegido (RFC 9728), em /.well-known/oauth-protected-resource. */
export function protectedResourceMetadata(baseUrl: string): ProtectedResourceMetadata {
  const issuer = issuerOf(baseUrl);
  return {
    resource: issuer,
    authorization_servers: [issuer],
    scopes_supported: [FEED_READ_SCOPE],
    bearer_methods_supported: ["header"],
    resource_documentation: PROTOCOL_DOCUMENTATION_URL,
  };
}

/** Parâmetros do pedido já conferidos, como ficam guardados. */
export interface AuthorizationParams {
  clientId: string;
  /** Origem do client_id: identifica a conexão. */
  origin: string;
  redirectUri: string;
  state: string;
  scope: string;
  codeChallenge: string;
}

/** Pedido aberto, à espera da decisão do dono. */
export interface PendingAuthorization extends AuthorizationParams {
  id: string;
  client: AuthorizedClient;
  expiresAt: Date;
}

/** Pedidos do dono ainda não trocados e não vencidos. */
function pendingOf(userId: string, now: Date) {
  return and(
    eq(marketplaceAuthorizations.userId, userId),
    isNull(marketplaceAuthorizations.usedAt),
    gt(marketplaceAuthorizations.expiresAt, now),
  );
}

/**
 * Abre o pedido de autorização do dono, ou devolve "busy" se ele já tem
 * MAX_PENDING_AUTHORIZATIONS_PER_OWNER pendentes da mesma origem do client_id.
 * A conta é por origem para que os pedidos abertos por uma página com o
 * documento de outro cliente não bloqueiem o marketplace legítimo (#350); o
 * total segue limitado pelos pedidos por minuto do /oauth/authorize, por
 * sessão, e pelo prazo de 10 minutos. O mesmo pedido aberto de novo
 * (a página recarregada) reaproveita a linha, com o documento lido agora.
 * Aproveita para apagar os pedidos vencidos há mais de AUTHORIZATION_RETENTION_MS.
 */
export async function openAuthorization(
  db: Database,
  userId: string,
  params: AuthorizationParams,
  client: AuthorizedClient,
  now = new Date(),
): Promise<PendingAuthorization | "busy"> {
  await db
    .delete(marketplaceAuthorizations)
    .where(
      lt(marketplaceAuthorizations.expiresAt, new Date(now.getTime() - AUTHORIZATION_RETENTION_MS)),
    );
  const [same] = await db
    .select({ id: marketplaceAuthorizations.id, expiresAt: marketplaceAuthorizations.expiresAt })
    .from(marketplaceAuthorizations)
    .where(
      and(
        pendingOf(userId, now),
        isNull(marketplaceAuthorizations.codeHash),
        eq(marketplaceAuthorizations.clientId, params.clientId),
        eq(marketplaceAuthorizations.redirectUri, params.redirectUri),
        eq(marketplaceAuthorizations.state, params.state),
        eq(marketplaceAuthorizations.scope, params.scope),
        eq(marketplaceAuthorizations.codeChallenge, params.codeChallenge),
      ),
    )
    .limit(1);
  if (same) {
    await db
      .update(marketplaceAuthorizations)
      .set({ client: JSON.stringify(client) })
      .where(eq(marketplaceAuthorizations.id, same.id));
    return { id: same.id, ...params, client, expiresAt: same.expiresAt };
  }
  const [pending] = await db
    .select({ total: count() })
    .from(marketplaceAuthorizations)
    .where(and(pendingOf(userId, now), eq(marketplaceAuthorizations.origin, params.origin)));
  if ((pending?.total ?? 0) >= MAX_PENDING_AUTHORIZATIONS_PER_OWNER) return "busy";
  const id = randomUUID();
  const expiresAt = new Date(now.getTime() + AUTHORIZATION_REQUEST_TTL_MS);
  await db.insert(marketplaceAuthorizations).values({
    id,
    userId,
    ...params,
    client: JSON.stringify(client),
    createdAt: now,
    expiresAt,
  });
  return { id, ...params, client, expiresAt };
}

/** Pedido do dono ainda sem decisão e no prazo, ou null. */
export async function findOpenAuthorization(
  db: Database,
  userId: string,
  id: string,
  now = new Date(),
): Promise<PendingAuthorization | null> {
  const [row] = await db
    .select()
    .from(marketplaceAuthorizations)
    .where(
      and(
        eq(marketplaceAuthorizations.id, id),
        pendingOf(userId, now),
        isNull(marketplaceAuthorizations.codeHash),
      ),
    )
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    clientId: row.clientId,
    origin: row.origin,
    redirectUri: row.redirectUri,
    state: row.state,
    scope: row.scope,
    codeChallenge: row.codeChallenge,
    client: JSON.parse(row.client) as AuthorizedClient,
    expiresAt: row.expiresAt,
  };
}

/** O dono recusou: o pedido sai, e a vaga dele volta. */
export async function denyAuthorization(db: Database, id: string): Promise<void> {
  await db
    .delete(marketplaceAuthorizations)
    .where(and(eq(marketplaceAuthorizations.id, id), isNull(marketplaceAuthorizations.codeHash)));
}

/**
 * O dono autorizou: emite o código, que vale AUTHORIZATION_CODE_TTL_SECONDS.
 * Devolve null se o pedido já tinha decisão ou venceu (dois cliques, por
 * exemplo): o UPDATE condicional decide.
 */
export async function issueAuthorizationCode(
  db: Database,
  id: string,
  now = new Date(),
): Promise<string | null> {
  const code = randomBytes(32).toString("base64url");
  const [result] = await db
    .update(marketplaceAuthorizations)
    .set({
      codeHash: sha256Hex(code),
      expiresAt: new Date(now.getTime() + AUTHORIZATION_CODE_TTL_SECONDS * 1000),
    })
    .where(
      and(
        eq(marketplaceAuthorizations.id, id),
        isNull(marketplaceAuthorizations.codeHash),
        isNull(marketplaceAuthorizations.usedAt),
        gt(marketplaceAuthorizations.expiresAt, now),
      ),
    );
  return result.affectedRows > 0 ? code : null;
}

/** O que o marketplace manda ao /oauth/token, já conferido quanto à forma. */
export interface TokenRequest {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
  connectionToken: string;
}

/**
 * - `invalid-code`: código desconhecido, vencido, ou client_id, redirect_uri
 *   ou code_verifier que não conferem;
 * - `reused`: código já trocado; a chave emitida com ele foi revogada;
 * - `limit`: a origem é nova e já há 10 conexões; nada foi gravado.
 */
export type TokenExchange =
  | { token: string; scope: string; origin: string; outcome: "created" | "replaced" }
  | "invalid-code"
  | "reused"
  | "limit";

/** PKCE S256 (RFC 7636 §4.6), comparado em tempo constante. */
export function pkceMatches(codeVerifier: string, codeChallenge: string): boolean {
  const computed = Buffer.from(
    createHash("sha256").update(codeVerifier, "ascii").digest("base64url"),
  );
  const expected = Buffer.from(codeChallenge);
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}

/** Marca o reuso do código e revoga a chave emitida com ele, se ainda for a da conexão. */
async function handleReuse(db: Database, id: string, now: Date): Promise<"reused"> {
  await db
    .update(marketplaceAuthorizations)
    .set({ reusedAt: now })
    .where(eq(marketplaceAuthorizations.id, id));
  const [row] = await db
    .select({ issuedTokenHash: marketplaceAuthorizations.issuedTokenHash })
    .from(marketplaceAuthorizations)
    .where(eq(marketplaceAuthorizations.id, id))
    .limit(1);
  if (row?.issuedTokenHash) await revokeConnectionByTokenHash(db, row.issuedTokenHash, now);
  return "reused";
}

/**
 * Troca o código pela chave do feed. O código é consumido num UPDATE
 * condicional (uso único) que já grava o hash da chave; só depois a chave
 * passa a valer, pela activateConnectionKey. Se outra troca do mesmo código
 * chegar no meio, ela marca o reuso, e esta revoga a chave que acabou de
 * ativar.
 */
export async function exchangeAuthorizationCode(
  db: Database,
  request: TokenRequest,
  secret: string,
  now = new Date(),
): Promise<TokenExchange> {
  const [row] = await db
    .select()
    .from(marketplaceAuthorizations)
    .where(eq(marketplaceAuthorizations.codeHash, sha256Hex(request.code)))
    .limit(1);
  if (!row) return "invalid-code";
  if (row.usedAt) return handleReuse(db, row.id, now);
  if (row.expiresAt.getTime() <= now.getTime()) return "invalid-code";
  if (row.clientId !== request.clientId || row.redirectUri !== request.redirectUri) {
    return "invalid-code";
  }
  if (!pkceMatches(request.codeVerifier, row.codeChallenge)) return "invalid-code";

  const token = generateToken();
  const tokenHash = hashToken(token);
  const [consumed] = await db
    .update(marketplaceAuthorizations)
    .set({ usedAt: now, issuedTokenHash: tokenHash })
    .where(and(eq(marketplaceAuthorizations.id, row.id), isNull(marketplaceAuthorizations.usedAt)));
  if (consumed.affectedRows === 0) return handleReuse(db, row.id, now);

  const client = JSON.parse(row.client) as AuthorizedClient;
  const activated = await activateConnectionKey(
    db,
    token,
    {
      kind: "oauth",
      name: client.name,
      origin: row.origin,
      details: {
        clientId: row.clientId,
        policyUri: client.policyUri,
        region: client.region ?? undefined,
        capabilities: client.capabilities,
        statusEndpoint: client.statusEndpoint,
        webhookEndpoint: client.webhookEndpoint ?? null,
        assistantUri: client.assistantUri ?? null,
        connectionToken: request.connectionToken,
        secret,
      },
    },
    row.userId,
    now,
  );
  if (activated === "limit") return "limit";
  const [after] = await db
    .select({ reusedAt: marketplaceAuthorizations.reusedAt })
    .from(marketplaceAuthorizations)
    .where(eq(marketplaceAuthorizations.id, row.id))
    .limit(1);
  if (after?.reusedAt) {
    await revokeConnectionByTokenHash(db, tokenHash, now);
    return "reused";
  }
  return { token, scope: row.scope, origin: row.origin, outcome: activated.outcome };
}

/**
 * - `revoked`: a chave deixou de valer agora;
 * - `unknown`: chave desconhecida, fora do formato ou já revogada (a resposta
 *   é a mesma 200, RFC 7009 §2.2);
 * - `unauthorized-client`: a chave é de uma conexão por OAuth de outra origem.
 */
export type RevocationResult = "revoked" | "unknown" | "unauthorized-client";

/**
 * Revogação pelo marketplace (RFC 7009). Na conexão por OAuth, o client_id
 * precisa ser da origem dela; a chave de conexão manual ou migrada é revogada
 * sem essa conferência, porque essas conexões não têm client_id.
 */
export async function revokeByMarketplace(
  db: Database,
  token: string,
  clientId: string | undefined,
  now = new Date(),
): Promise<RevocationResult> {
  const connection = await findActiveConnectionByToken(db, token);
  if (!connection) return "unknown";
  if (connection.kind === "oauth") {
    const origin = clientId ? originOf(clientId) : null;
    if (!origin || origin !== connection.origin) return "unauthorized-client";
  }
  // O hash da chave enviada vai no WHERE: se uma reconexão trocou a chave
  // entre a busca e o encerramento, nada muda e o resultado é unknown (#360).
  const ended = await endConnectionByMarketplace(db, connection.id, hashToken(token), now);
  return ended ? "revoked" : "unknown";
}
