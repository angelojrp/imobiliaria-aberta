import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ROLES, type Role } from "../db/schema.js";
import { AUTH_BASE_PATH, type Auth, CLIENT_IP_HEADER } from "./auth.js";
import { IDENTITY_PROVIDER_ID } from "./identity-provider.js";

/** Usuário e sessão do painel, conferidos no banco a cada requisição. */
export interface PanelContext {
  user: { id: string; name: string; email: string; role: Role };
  session: { id: string; createdAt: Date };
  /**
   * Pessoa da Equipe ligada ao acesso do corretor (#139), lida a cada requisição
   * pelo hook do painel; null para os outros papéis ou sem ligação.
   */
  memberId: string | null;
}

const isRole = (value: unknown): value is Role => ROLES.includes(value as Role);

/** Converte os cabeçalhos da requisição para o Better Auth, com o IP calculado pelo Fastify. */
export function authHeaders(request: FastifyRequest): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
  }
  headers.set(CLIENT_IP_HEADER, request.ip);
  return headers;
}

/** Repassa ao navegador os cookies definidos pelo Better Auth. */
export function forwardSetCookies(reply: FastifyReply, headers: Headers): void {
  for (const cookie of headers.getSetCookie()) reply.header("set-cookie", cookie);
}

/** Sessão válida da requisição, ou null. Renova o cookie quando o Better Auth estende a sessão. */
export async function loadPanelContext(
  auth: Auth,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<PanelContext | null> {
  const result = await auth.api.getSession({ headers: authHeaders(request), returnHeaders: true });
  forwardSetCookies(reply, result.headers);
  const found = result.response;
  if (!found) return null;
  const role = found.user.role;
  if (!isRole(role)) return null;
  return {
    user: { id: found.user.id, name: found.user.name, email: found.user.email, role },
    session: { id: found.session.id, createdAt: new Date(found.session.createdAt) },
    memberId: null,
  };
}

const SKIPPED_RESPONSE_HEADERS = new Set(["set-cookie", "content-length", "transfer-encoding"]);

/**
 * Tudo o que /api/auth/* atende, como "MÉTODO /caminho" depois de AUTH_BASE_PATH
 * (#580). O resto responde 404, para uma versão nova da biblioteca não abrir nada
 * sozinha. O que o painel faz no servidor (pedir o link, o código, o Google, sair)
 * passa por rotas próprias, com CSRF, e chama auth.api.
 */
export const AUTH_HTTP_ENDPOINTS: ReadonlySet<string> = new Set([
  "GET /passkey/generate-authenticate-options",
  "POST /passkey/verify-authentication",
  "GET /passkey/generate-register-options",
  "POST /passkey/verify-registration",
  // Botão da página /entrar/confirmar.
  "GET /magic-link/verify",
  // Retorno do provedor de identidade (#37); sem provedor, a biblioteca não o atende.
  `GET /callback/${IDENTITY_PROVIDER_ID}`,
]);

export interface AuthBridgeOptions {
  auth: Auth;
  baseUrl: string;
  /** Entrada só pelo provedor de identidade (#414): só o retorno dele é atendido. */
  providerOnly: boolean;
}

/**
 * Encaminha /api/auth/* ao Better Auth (passkey, verificação do link, sessão).
 * O corpo chega já interpretado pelo Fastify e segue como JSON.
 */
export async function authBridgeRoutes(
  app: FastifyInstance,
  { auth, baseUrl, providerOnly }: AuthBridgeOptions,
): Promise<void> {
  const providerCallback = `${AUTH_BASE_PATH}/callback/${IDENTITY_PROVIDER_ID}`;
  const prefix = `${AUTH_BASE_PATH}/`;
  app.route({
    method: ["GET", "POST"],
    url: `${AUTH_BASE_PATH}/*`,
    config: { rateLimit: { max: 30, timeWindow: "1 minute" } },
    handler: async (request, reply) => {
      // Lista do que passa, e não do que é recusado: um endpoint novo da biblioteca
      // (ou outra grafia do caminho) não reabre a passkey nem o link por e-mail.
      const path = request.url.split("?", 1)[0] ?? "";
      if (providerOnly && path !== providerCallback) {
        if (request.headers.accept?.includes("text/html")) return reply.errorPage("provider-only");
        return reply.code(403).send({
          code: "PROVIDER_ONLY",
          message: "Este painel só aceita a entrada pelo provedor de identidade.",
        });
      }
      // Comparação literal: outra grafia do caminho (barra a mais, "..", %xx) não passa.
      const endpoint = `${request.method} ${path.slice(AUTH_BASE_PATH.length)}`;
      if (!path.startsWith(prefix) || !AUTH_HTTP_ENDPOINTS.has(endpoint)) {
        return reply.callNotFound();
      }
      const headers = authHeaders(request);
      const init: RequestInit = { method: request.method, headers };
      if (request.method === "POST") {
        headers.set("content-type", "application/json");
        init.body = JSON.stringify(request.body ?? {});
      }
      const response = await auth.handler(new Request(new URL(request.url, baseUrl), init));
      reply.status(response.status);
      response.headers.forEach((value, name) => {
        if (!SKIPPED_RESPONSE_HEADERS.has(name)) reply.header(name, value);
      });
      forwardSetCookies(reply, response.headers);
      return reply.send(Buffer.from(await response.arrayBuffer()));
    },
  });
}
