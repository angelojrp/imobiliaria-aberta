import { STATUS_CODES } from "node:http";
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { FEED_PATH as CALENDAR_PATH } from "../agenda/feeds.js";
import { AUTH_BASE_PATH } from "../auth/auth.js";
import { LOGIN_PATH, loginUrl, PANEL_PATH, refererPath } from "../auth/return-to.js";
import { AUTHORIZE_PATH } from "../marketplace/protocol.js";
import { PORTAL_FEED_PATH } from "../portals/keys.js";
import type { SiteIdentity, SiteSettings } from "../site/settings.js";
import {
  type ErrorContent,
  PanelErrorPage,
  PlainErrorPage,
  PublicErrorPage,
} from "../views/error-page.js";
import { panelShell } from "../views/panel.js";

/** Situações com página própria (#274). O texto nunca vem do erro nem da URL. */
export type ErrorKind =
  | "not-found"
  | "expired-form"
  | "session-ended"
  | "owner-only"
  | "staff-only"
  | "broker-only"
  | "provider-only"
  | "bad-request"
  | "too-large"
  | "too-many"
  | "failure";

const STATUS: Record<ErrorKind, number> = {
  "not-found": 404,
  "expired-form": 403,
  "session-ended": 401,
  "owner-only": 403,
  "staff-only": 403,
  "broker-only": 403,
  "provider-only": 403,
  "bad-request": 400,
  "too-large": 413,
  "too-many": 429,
  failure: 500,
};

declare module "fastify" {
  interface FastifyReply {
    /** Responde a página de erro da situação, em português e com uma saída. */
    errorPage(kind: ErrorKind, status?: number): Promise<FastifyReply>;
  }
}

/** Respostas lidas por programas: mantêm o formato de antes, sem página. */
const MACHINE_PATHS = [CALENDAR_PATH, PORTAL_FEED_PATH, "/healthz"];
const MACHINE_PREFIXES = ["/api/", "/oauth/"];

type ErrorFormat = "html" | "json" | "text";

const pathOf = (request: FastifyRequest) => request.url.split("?", 1)[0] ?? "";

const isUnder = (path: string, root: string) => path === root || path.startsWith(`${root}/`);

function errorFormat(request: FastifyRequest): ErrorFormat {
  const path = pathOf(request);
  const { accept } = request.headers;
  // O botão do link por e-mail e a volta do provedor de identidade abrem /api/auth no navegador.
  if (isUnder(path, AUTH_BASE_PATH) && accept?.includes("text/html")) return "html";
  // O consentimento do marketplace (#323) é uma tela do dono, apesar do /oauth/.
  if (path === AUTHORIZE_PATH) return "html";
  if (MACHINE_PATHS.includes(path) || MACHINE_PREFIXES.some((prefix) => path.startsWith(prefix)))
    return "json";
  // Lista de municípios (assets/municipios.js); por POST, o mesmo endereço é uma página.
  if (request.method === "GET" && path.endsWith("/municipios")) return "json";
  if (!accept || accept.includes("text/html") || accept === "*/*") return "html";
  if (accept.includes("application/json")) return "json";
  // Imagem, fonte ou script que não existe: ninguém vê a página.
  return "text";
}

/** Telas sem o cabeçalho do site público. */
const STAFF_PATHS = [PANEL_PATH, LOGIN_PATH, AUTH_BASE_PATH, AUTHORIZE_PATH, "/instalar"];

/** Espera curta pela identidade: com o banco fora, a página sai sem ela. */
const IDENTITY_TIMEOUT_MS = 1500;

async function identityOrNull(site: SiteSettings): Promise<SiteIdentity | null> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), IDENTITY_TIMEOUT_MS);
  });
  try {
    return await Promise.race([site.identity().catch(() => null), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function contentOf(kind: ErrorKind, request: FastifyRequest, baseUrl: string): ErrorContent {
  const path = pathOf(request);
  const inPanel = isUnder(path, PANEL_PATH);
  const login = isUnder(path, LOGIN_PATH) || isUnder(path, AUTH_BASE_PATH);
  const home = inPanel
    ? { href: PANEL_PATH, label: "Ir para o Início" }
    : login
      ? { href: LOGIN_PATH, label: "Ir para a entrada" }
      : { href: "/", label: "Ver os imóveis" };
  // Só a página do próprio site serve de volta; sem ela, o início.
  const previous = refererPath(request, baseUrl);
  const again = previous ? { href: previous, label: "Abrir a página de novo" } : home;
  switch (kind) {
    case "not-found":
      return {
        title: "Não achamos esta página",
        text:
          inPanel || login
            ? "O endereço pode ter mudado, ou o item foi apagado."
            : "O endereço pode ter mudado. Os imóveis continuam aqui:",
        action: home,
      };
    case "expired-form":
      return {
        title: "A página ficou aberta tempo demais",
        text: "Nada foi enviado. Use o Voltar do navegador, copie o que digitou, recarregue a página e envie de novo.",
        action: again,
      };
    case "session-ended":
      return {
        title: "Sua sessão terminou",
        text: "Nada foi salvo. Use o Voltar do navegador para copiar o que digitou e entre de novo: você volta à mesma página.",
        action: { href: loginUrl(previous), label: "Entrar" },
      };
    case "owner-only":
      return {
        title: "Só o dono abre esta página",
        text: "Peça ao dono do site para fazer esta mudança.",
        action: home,
      };
    case "staff-only":
      return {
        title: "Só o dono e o assistente fazem isso",
        text: "Peça a um deles para fazer esta mudança.",
        action: home,
      };
    case "broker-only":
      return {
        title: "Esta página é do corretor",
        text: "Os dados que aparecem no site ficam em Equipe e usuários.",
        action: home,
      };
    case "provider-only":
      return {
        title: "Esta forma de entrar está desligada",
        text: "Este painel só aceita a entrada pelo provedor de identidade escolhido por quem o hospeda.",
        action: { href: LOGIN_PATH, label: "Ir para a entrada" },
      };
    case "bad-request":
      return {
        title: "Não foi possível ler o envio",
        text: "Nada foi salvo. Abra a página de novo, confira os dados e envie outra vez.",
        action: again,
      };
    case "too-large":
      return {
        title: "O envio é grande demais",
        text: "Nada foi salvo. Envie menos arquivos ou arquivos menores.",
        action: again,
      };
    case "too-many":
      return {
        title: "Muitas tentativas seguidas",
        text: "Espere alguns minutos e tente de novo.",
        action: again,
      };
    case "failure":
      return {
        title: "Algo deu errado do nosso lado",
        text: "Tente de novo em alguns minutos.",
        action: home,
      };
  }
}

/** Situação de um erro que a aplicação não tratou. */
function kindOf(error: FastifyError, status: number): ErrorKind {
  if (status >= 500) return "failure";
  if (error.code?.startsWith("FST_CSRF_")) return "expired-form";
  if (status === 429) return "too-many";
  if (status === 413) return "too-large";
  // Endereço com um valor que não vale (/painel/imoveis/abc): é uma página que não existe.
  if (status === 404 || error.validationContext === "params") return "not-found";
  if (error.validationContext === "querystring") return "not-found";
  return "bad-request";
}

/**
 * Erro para o log. O erro de consulta do Drizzle traz os valores (nome,
 * telefone, e-mail) na mensagem: dele ficam só o código e a consulta.
 */
function loggable(error: FastifyError): unknown {
  const { query, cause } = error as { query?: unknown; cause?: { code?: string; errno?: number } };
  if (typeof query !== "string") return { err: error };
  const stack = error.stack?.split("\n").filter((line) => /^\s+at /.test(line));
  return { query, code: cause?.code, errno: cause?.errno, stack };
}

export interface ErrorPagesOptions {
  site: SiteSettings;
  baseUrl: string;
}

/**
 * Páginas de erro do site e do painel. Chame antes de registrar as rotas. Os
 * plugins que tratam os próprios erros (limites de upload) repassam o resto.
 */
export function registerErrorPages(
  app: FastifyInstance,
  { site, baseUrl }: ErrorPagesOptions,
): void {
  const render = async (kind: ErrorKind, request: FastifyRequest, reply: FastifyReply) => {
    const content = contentOf(kind, request, baseUrl);
    const identity = await identityOrNull(site);
    const siteName = identity?.name;
    if (identity && kind !== "failure" && kind !== "session-ended") {
      try {
        if (request.panel) {
          const shell = panelShell(request, reply, identity.name);
          return await PanelErrorPage({ shell, content });
        }
        const path = pathOf(request);
        if (!STAFF_PATHS.some((root) => isUnder(path, root)))
          return await PublicErrorPage({ identity, content });
      } catch (error) {
        request.log.error(loggable(error as FastifyError), "página de erro: versão simples");
      }
    }
    return PlainErrorPage({ siteName, content });
  };

  const sendPage = async (
    request: FastifyRequest,
    reply: FastifyReply,
    kind: ErrorKind,
    status: number,
  ) => {
    // O que a rota já tinha preparado para a resposta boa não vale para o erro.
    reply.removeHeader("etag").removeHeader("content-disposition");
    const html = await render(kind, request, reply);
    return reply
      .code(status)
      .header("cache-control", "no-store")
      .type("text/html; charset=utf-8")
      .send(html);
  };

  app.decorateReply(
    "errorPage",
    async function errorPage(this: FastifyReply, kind: ErrorKind, status = STATUS[kind]) {
      return sendPage(this.request, this, kind, status);
    },
  );

  app.setErrorHandler<FastifyError>(async (error, request, reply) => {
    const thrown = error.statusCode ?? 500;
    const status = thrown >= 400 && thrown < 600 ? thrown : 500;
    const format = errorFormat(request);
    if (status >= 500) request.log.error(loggable(error), "erro não tratado");
    else request.log.info({ code: error.code, status }, "requisição recusada");
    if (format === "html") return sendPage(request, reply, kindOf(error, status), status);
    reply
      .removeHeader("etag")
      .removeHeader("content-disposition")
      .code(status)
      .header("cache-control", "no-store");
    if (format === "text")
      return reply.type("text/plain; charset=utf-8").send("Não foi possível responder.");
    // Mesmo formato do Fastify; a falha interna não mostra a mensagem do erro.
    return reply
      .type("application/json; charset=utf-8")
      .serializer(JSON.stringify)
      .send({
        statusCode: status,
        ...(status < 500 && error.code ? { code: error.code } : {}),
        error: STATUS_CODES[status] ?? "Error",
        message: status >= 500 ? "Erro interno." : error.message,
      });
  });

  app.setNotFoundHandler((request, reply) => notFound(request, reply));
}

/** Endereço sem rota, no site e (com a sessão conferida) no painel. */
export async function notFound(request: FastifyRequest, reply: FastifyReply) {
  const format = errorFormat(request);
  if (format === "html") return reply.errorPage("not-found");
  reply.code(404);
  if (format === "text") return reply.type("text/plain; charset=utf-8").send("Não encontrado.");
  return reply.send({
    message: `Route ${request.method}:${pathOf(request)} not found`,
    error: "Not Found",
    statusCode: 404,
  });
}
