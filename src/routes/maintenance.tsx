import type { FastifyReply, FastifyRequest } from "fastify";
import { PlainErrorPage } from "../views/error-page.js";

/** Rotas que continuam respondendo no modo de manutenção. */
export const MAINTENANCE_ALLOWED = ["/instalar", "/tema.css"];

/** Arquivos estáticos (CSS, fonte, ícones, scripts) não usam o banco e também respondem. */
const STATIC_PREFIX = "/assets/";

/**
 * Modo de manutenção, ativado quando as migrações falham na inicialização. Só o
 * instalador (que mostra o diagnóstico do banco), o tema e os arquivos de
 * /assets respondem; o resto
 * recebe 503, para nenhuma rota usar um banco sem as tabelas atualizadas.
 */
export async function maintenanceHook(request: FastifyRequest, reply: FastifyReply) {
  const path = request.url.split("?")[0] ?? "";
  if (MAINTENANCE_ALLOWED.includes(path) || path.startsWith(STATIC_PREFIX)) return;
  reply.code(503).header("cache-control", "no-store").header("retry-after", "300");
  if (path === "/healthz") return reply.send({ status: "error", database: "unavailable" });
  const html = await (
    <PlainErrorPage
      content={{
        title: "Site em manutenção",
        text: "O site está temporariamente indisponível. Tente de novo em alguns minutos.",
      }}
    />
  );
  return reply.type("text/html; charset=utf-8").send(html);
}
