import type { FastifyReply, FastifyRequest } from "fastify";
import type { PanelContext } from "../../auth/fastify.js";
import type { CatalogActor } from "../../catalog/access.js";

declare module "fastify" {
  interface FastifyInstance {
    /** Contatos novos que a pessoa da requisição vê, para o menu; só dentro do painel (#249). */
    countNewContacts(request: FastifyRequest): Promise<number>;
  }
  interface FastifyRequest {
    /** Preenchido pelo hook de autenticação do painel; null fora dele. */
    panel: PanelContext | null;
  }
}

export const ROLE_LABELS = { owner: "dono", assistant: "assistente", broker: "corretor" } as const;

/** Contexto do painel numa rota já protegida pelo hook. */
export function panelOf(request: FastifyRequest): PanelContext {
  if (!request.panel) throw new Error("Rota do painel registrada fora do plugin protegido.");
  return request.panel;
}

/** Quem mexe no catálogo nesta requisição, para canManageProperty (src/catalog/access.ts). */
export function catalogActorOf(request: FastifyRequest): CatalogActor {
  const { user, memberId } = panelOf(request);
  return { userId: user.id, role: user.role, memberId };
}

/**
 * Hook de rota (onRequest): só o dono passa. Use em toda ação restrita ao dono.
 * Roda depois do hook de sessão do painel e antes da validação do corpo.
 */
export async function requireOwner(request: FastifyRequest, reply: FastifyReply) {
  if (panelOf(request).user.role !== "owner") {
    return reply
      .code(403)
      .type("text/plain; charset=utf-8")
      .send("Ação restrita ao dono da instalação.");
  }
}

/**
 * Hook de rota (onRequest): o corretor não passa (#139). Use nas ações do
 * catálogo que só o dono e o assistente fazem, como trocar o responsável.
 */
export async function denyBroker(request: FastifyRequest, reply: FastifyReply) {
  if (panelOf(request).user.role === "broker") {
    return reply
      .code(403)
      .type("text/plain; charset=utf-8")
      .send("Ação restrita ao dono e ao assistente.");
  }
}
