import type { FastifyReply, FastifyRequest } from "fastify";
import type { PanelContext } from "../../auth/fastify.js";

declare module "fastify" {
  interface FastifyRequest {
    /** Preenchido pelo hook de autenticação do painel; null fora dele. */
    panel: PanelContext | null;
  }
}

export const ROLE_LABELS = { owner: "dono", assistant: "assistente" } as const;

/** Contexto do painel numa rota já protegida pelo hook. */
export function panelOf(request: FastifyRequest): PanelContext {
  if (!request.panel) throw new Error("Rota do painel registrada fora do plugin protegido.");
  return request.panel;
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
