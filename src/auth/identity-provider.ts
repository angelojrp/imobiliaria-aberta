import type { BetterAuthPlugin } from "better-auth";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { and, eq } from "drizzle-orm";
import type { Config } from "../config.js";
import type { Database } from "../db/client.js";
import { accounts } from "../db/schema.js";

/**
 * "Entrar com Google" pelo provedor de identidade (ADR-003 §6, issues #37 e #330).
 * O nome "Google" é só o padrão: IDENTITY_PROVIDER_NAME o troca nas telas (#414).
 *
 * A instalação é cliente OpenID Connect de um provedor de identidade, que faz a
 * ponte com o Google. O fluxo é todo do plugin genericOAuth do Better Auth (PKCE,
 * state, nonce e conferência do id_token pelas chaves publicadas do provedor); o
 * projeto só configura e liga as telas. O provedor de identidade não é
 * marketplace: não lê ofertas (ADR-019).
 */

/**
 * Identificador do provedor no Better Auth e na tabela accounts. Continua
 * "marketplace", o nome da #37, de propósito (#330): os vínculos já gravados
 * usam esse valor, e o Better Auth deriva dele o retorno
 * (/api/auth/callback/marketplace), que o provedor confere pelo documento de
 * metadados, às vezes em cache. Trocá-lo exigiria migração sem ganho para o dono.
 */
export const IDENTITY_PROVIDER_ID = "marketplace";

/**
 * Caminho do documento de metadados do cliente. A URL completa é o client_id:
 * o provedor lê o documento e confere o endereço de retorno, sem cadastro
 * prévio nem segredo por instalação (OAuth Client ID Metadata Document).
 */
export const CLIENT_METADATA_PATH = "/oauth/client-metadata.json";

/** Escopos pedidos ao provedor: o e-mail identifica a conta na tela. */
export const IDENTITY_PROVIDER_SCOPES = ["openid", "email"];

/**
 * Prazo da busca do discovery na inicialização. Todas as entradas do painel
 * esperam a inicialização do Better Auth: sem prazo, um provedor que não
 * responde travaria a passkey e o link por e-mail.
 */
export const DISCOVERY_STARTUP_TIMEOUT_MS = 3000;

/** Endereço de um emissor normalizado (sem barra no fim), ou null se vazio. */
export function normalizeIssuer(value: string): string | null {
  const trimmed = value.trim().replace(/\/+$/, "");
  return trimmed === "" ? null : trimmed;
}

/** Endereço do provedor de identidade e se ele veio do nome antigo da variável. */
export interface IdentityProviderSetting {
  issuer: string | null;
  /** true: veio de MARKETPLACE_URL, aceito só durante a transição (#330). */
  legacyName: boolean;
  /** Nome do provedor no botão e nos textos. */
  name: string;
  /** Entrar só pelo provedor (#414): as outras formas de entrar são recusadas. */
  only: boolean;
}

type IdentityProviderConfig = Pick<
  Config,
  "IDENTITY_PROVIDER_URL" | "MARKETPLACE_URL" | "IDENTITY_PROVIDER_NAME" | "IDENTITY_PROVIDER_ONLY"
>;

/**
 * IDENTITY_PROVIDER_URL, ou, vazia, MARKETPLACE_URL, o nome antigo da #37.
 * As duas vazias desligam a entrada com Google.
 */
export function identityProviderSetting(config: IdentityProviderConfig): IdentityProviderSetting {
  const shown = {
    name: config.IDENTITY_PROVIDER_NAME.replace(/\s+/g, " ").trim() || "Google",
    only: config.IDENTITY_PROVIDER_ONLY,
  };
  const current = normalizeIssuer(config.IDENTITY_PROVIDER_URL);
  if (current) return { issuer: current, legacyName: false, ...shown };
  const legacy = normalizeIssuer(config.MARKETPLACE_URL);
  return { issuer: legacy, legacyName: legacy !== null, ...shown };
}

export function clientMetadataUrl(baseUrl: string): string {
  return new URL(CLIENT_METADATA_PATH, baseUrl).toString();
}

export function identityProviderCallbackUrl(baseUrl: string, authBasePath: string): string {
  return new URL(`${authBasePath}/callback/${IDENTITY_PROVIDER_ID}`, baseUrl).toString();
}

/**
 * Documento de metadados do cliente, servido em CLIENT_METADATA_PATH: o
 * client_id da entrada com Google (#37), com o retorno dela. A conexão do feed
 * por redirecionamento (#206) saiu na #333.
 */
export function clientMetadata(options: {
  baseUrl: string;
  authBasePath: string;
  siteName: string;
  identityProvider: boolean;
}) {
  const { baseUrl } = options;
  return {
    client_id: clientMetadataUrl(baseUrl),
    client_name: options.siteName,
    client_uri: new URL("/", baseUrl).toString(),
    redirect_uris: options.identityProvider
      ? [identityProviderCallbackUrl(baseUrl, options.authBasePath)]
      : [],
    grant_types: ["authorization_code"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: IDENTITY_PROVIDER_SCOPES.join(" "),
  };
}

/** Plugin do Better Auth com o provedor de identidade. */
export function identityProviderPlugin(options: {
  issuer: string;
  baseUrl: string;
  startupTimeoutMs?: number;
}) {
  const config = {
    providerId: IDENTITY_PROVIDER_ID,
    name: "Provedor de identidade",
    discoveryUrl: `${options.issuer}/.well-known/openid-configuration`,
    // Sem as chaves publicadas, o provedor não é registrado: nunca aceita id_token sem conferir.
    requireIdTokenVerification: true,
    clientId: clientMetadataUrl(options.baseUrl),
    tokenEndpointAuth: { method: "none" as const },
    pkce: true,
    scopes: IDENTITY_PROVIDER_SCOPES,
    // A conta Google não cria usuário: só entra quem a vinculou no painel.
    disableSignUp: true,
    disableImplicitSignUp: true,
    // O nome e o e-mail do usuário do painel não mudam pelo provedor.
    overrideUserInfo: false,
  };
  return withStartupTimeout(
    genericOAuth({ config: [config] }),
    [config],
    options.startupTimeoutMs ?? DISCOVERY_STARTUP_TIMEOUT_MS,
  );
}

/**
 * Limita o tempo do init do genericOAuth. Vencido o prazo, o provedor fica na
 * lista de discovery pendente do próprio plugin, que o busca de novo (com prazo
 * de 10 s) só nas requisições que pedem o provedor de identidade.
 */
function withStartupTimeout<P extends BetterAuthPlugin>(
  plugin: P,
  configs: { providerId: string }[],
  timeoutMs: number,
): P {
  const init = plugin.init;
  if (!init) return plugin;
  return {
    ...plugin,
    init: (async (ctx: Parameters<typeof init>[0]) => {
      let timer: NodeJS.Timeout | undefined;
      const pending = new Promise<Awaited<ReturnType<typeof init>>>((resolve) => {
        timer = setTimeout(() => {
          ctx.logger.warn(
            "Provedor de identidade sem resposta na inicialização; nova tentativa ao entrar.",
          );
          resolve({
            context: {
              genericOAuthPendingDiscovery: new Map(configs.map((item) => [item.providerId, item])),
            },
          } as Awaited<ReturnType<typeof init>>);
        }, timeoutMs);
        timer.unref();
      });
      try {
        return await Promise.race([init(ctx), pending]);
      } finally {
        clearTimeout(timer);
      }
    }) as typeof init,
  };
}

/** Vínculo da pessoa com a conta Google, ou null. */
export async function findGoogleAccount(db: Database, userId: string) {
  const [row] = await db
    .select({ id: accounts.id, createdAt: accounts.createdAt })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.providerId, IDENTITY_PROVIDER_ID)))
    .limit(1);
  return row ?? null;
}

/**
 * Desfaz o vínculo da pessoa: a conta Google deixa de entrar no painel na
 * hora. Devolve false se não havia vínculo.
 */
export async function unlinkGoogleAccount(db: Database, userId: string): Promise<boolean> {
  const [result] = await db
    .delete(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.providerId, IDENTITY_PROVIDER_ID)));
  return result.affectedRows > 0;
}
