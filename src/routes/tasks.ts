import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import type { Database } from "../db/client.js";
import { bearerToken } from "../marketplace/credentials.js";
import { TASKS_RUN_PATH } from "../tasks/model.js";
import type { TaskRegistry } from "../tasks/registry.js";
import { recordCall, verifyTriggerKey } from "../tasks/trigger-key.js";

/** Recusas por IP e disparos com a chave certa, por minuto. */
export const TASKS_REFUSALS_PER_MINUTE = 10;
export const TASKS_CALLS_PER_MINUTE = 10;

declare module "fastify" {
  interface FastifyRequest {
    /** Id da chave aceita no disparo externo das tarefas. */
    taskKeyId: string | null;
  }
}

/**
 * Disparo externo das tarefas periódicas (#502), para um agendador. A chave vem
 * só no Authorization, nunca na URL. Sem chave gerada, com a chave errada ou sem
 * nenhuma, a resposta é o mesmo 404 vazio.
 *
 * A chave é conferida antes dos limites: sem TRUST_PROXY, todo acesso chega com
 * o mesmo IP, e quem manda chaves erradas não pode gastar o limite do agendador
 * do dono.
 *
 * A resposta só diz se as tarefas rodaram. Uma falha aparece na tela "Tarefas
 * agendadas" e no log, nunca aqui.
 */
export const taskRoutes: FastifyPluginAsyncTypebox<{
  db: Database;
  tasks: TaskRegistry;
}> = async (app, { db, tasks }) => {
  app.decorateRequest("taskKeyId", null);
  const refusals = app.createRateLimit({
    max: TASKS_REFUSALS_PER_MINUTE,
    timeWindow: "1 minute",
    keyGenerator: (request: FastifyRequest) => `tasks:ip:${request.ip}`,
  });
  const calls = app.createRateLimit({
    max: TASKS_CALLS_PER_MINUTE,
    timeWindow: "1 minute",
    keyGenerator: (request: FastifyRequest) => `tasks:key:${request.taskKeyId ?? ""}`,
  });

  // O pedido não tem corpo. O que o agendador mandar é descartado sem ser lido
  // como JSON: um corpo vazio com esse tipo não pode virar erro.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: 4096 }, (_request, _body, done) =>
    done(null, undefined),
  );

  /** Confere a chave e os limites antes de ler o corpo; a recusa não diz o motivo. */
  async function authorize(request: FastifyRequest, reply: FastifyReply) {
    reply.header("cache-control", "no-store");
    request.taskKeyId = await verifyTriggerKey(db, bearerToken(request.headers.authorization));
    const limit = await (request.taskKeyId ? calls : refusals)(request);
    if (!limit.isAllowed && limit.isExceeded) {
      return reply.code(429).header("retry-after", limit.ttlInSeconds).send();
    }
    if (!request.taskKeyId) return reply.code(404).send();
  }

  app.post(
    TASKS_RUN_PATH,
    {
      schema: {
        response: { 200: Type.Object({ ran: Type.Boolean() }, { additionalProperties: false }) },
      },
      onRequest: authorize,
    },
    async (request, reply) => {
      if (request.taskKeyId) await recordCall(db, request.taskKeyId);
      return reply.send({ ran: await tasks.call() });
    },
  );
};
