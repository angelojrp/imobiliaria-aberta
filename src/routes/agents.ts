import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import {
  AGENT_GLOBAL_LIMIT_PER_HOUR,
  AGENT_PATH,
  AGENT_RATE_LIMIT_PER_MINUTE,
} from "../agents/contract.js";
import { createHourlyQuota } from "../agents/limit.js";
import {
  handleMcp,
  INVALID_REQUEST,
  mcpError,
  PARSE_ERROR,
  RATE_LIMITED,
  requestId,
} from "../agents/mcp.js";
import type { AgentDeps } from "../agents/queries.js";
import { agentAccessEnabled } from "../agents/settings.js";

/** Um pedido de ferramenta é pequeno; o limite padrão do Fastify é 1 MiB. */
const BODY_LIMIT = 16 * 1024;
const TOO_MANY_REQUESTS = "Rate limit exceeded";

/**
 * Consultas dos agentes de IA por MCP (ADR-018, #30): POST /mcp, público e só de
 * leitura. Desligado, o endereço responde 404, como um que não existe. Nada de
 * quem consulta é guardado, e as consultas não contam como visitas (ADR-010).
 */
export const agentRoutes: FastifyPluginAsyncTypebox<AgentDeps> = async (app, deps) => {
  const siteOrigin = new URL(deps.baseUrl).origin;
  // Teto de todos os clientes somados (#334): quem troca de IP não escapa dele.
  const quota = createHourlyQuota(AGENT_GLOBAL_LIMIT_PER_HOUR);

  app.addHook("onRequest", async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!(await agentAccessEnabled(deps.db))) {
      reply.callNotFound();
      return reply;
    }
    // Exigência do MCP: a página de outro site não usa o navegador do visitante como cliente.
    const { origin } = request.headers;
    if (origin !== undefined && origin !== siteOrigin) {
      const refused = mcpError(403, INVALID_REQUEST, "Origin not allowed");
      return reply.code(refused.status).send(refused.body);
    }
  });

  // Erros do Fastify (JSON malformado, corpo grande, limite) no formato do JSON-RPC, sem detalhes.
  app.setErrorHandler<{ statusCode?: number }>((error, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) {
      request.log.error(error);
      return reply.code(500).send(mcpError(500, -32603, "Internal error").body);
    }
    const [code, message] =
      status === 429
        ? [RATE_LIMITED, TOO_MANY_REQUESTS]
        : status === 400
          ? [PARSE_ERROR, "Parse error"]
          : [INVALID_REQUEST, "Invalid Request"];
    return reply.code(status).send(mcpError(status, code, message).body);
  });

  app.post(
    AGENT_PATH,
    {
      bodyLimit: BODY_LIMIT,
      // Conferido em handleMcp e pelo schema de cada ferramenta: o validador do
      // Fastify converteria tipos, e o id do JSON-RPC precisa voltar como veio.
      schema: { body: Type.Unknown() },
      config: { rateLimit: { max: AGENT_RATE_LIMIT_PER_MINUTE, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      // Aqui, e não num hook: o pedido recusado pelo limite do IP não gasta o teto global.
      const wait = quota();
      if (wait > 0) {
        const refused = mcpError(429, RATE_LIMITED, TOO_MANY_REQUESTS, requestId(request.body));
        return reply.code(refused.status).header("retry-after", wait).send(refused.body);
      }
      const { status, body } = await handleMcp(deps, request.headers, request.body);
      return reply.code(status).send(body);
    },
  );

  // Sem SSE nem sessão: só POST.
  app.route({
    method: ["GET", "DELETE"],
    url: AGENT_PATH,
    handler: async (_request, reply) => {
      const refused = mcpError(405, INVALID_REQUEST, "Method not allowed");
      return reply.code(refused.status).header("allow", "POST").send(refused.body);
    },
  });
};
