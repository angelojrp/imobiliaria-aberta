import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import type { Database } from "../db/client.js";
import { buildOwnerReport, findReportLink, REPORT_PATH } from "../owners/report.js";
import type { SiteSettings } from "../site/settings.js";
import { OwnerReportContent } from "../views/owner-report.js";
import { PublicPage } from "../views/site.js";

export interface OwnerReportOptions {
  db: Database;
  site: SiteSettings;
}

const Query = Type.Object(
  { chave: Type.Optional(Type.String({ maxLength: 100 })) },
  { additionalProperties: false },
);

/** Limite por IP (só em memória): o proprietário abre o link poucas vezes. */
const RATE_LIMIT = { max: 60, timeWindow: "1 minute" };

/**
 * Relatório do anúncio ao proprietário (#177, ADR-011 §6): GET
 * /relatorio?chave=, sem login. Chave ausente, malformada, desconhecida,
 * trocada, revogada ou vencida responde a mesma página 404, que não diz se o
 * link existiu. A chave vai na querystring, que o log de requisição descarta;
 * a página não é indexada, não vai para o cache e não manda o endereço como
 * Referer. Abrir o relatório não conta como visualização do anúncio.
 */
export const ownerReportRoutes: FastifyPluginAsyncTypebox<OwnerReportOptions> = async (
  app,
  { db, site },
) => {
  app.get(
    REPORT_PATH,
    {
      schema: { querystring: Query },
      attachValidation: true,
      config: { rateLimit: RATE_LIMIT },
    },
    async (request, reply) => {
      reply.header("cache-control", "private, no-store");
      reply.header("x-robots-tag", "noindex");
      reply.header("referrer-policy", "no-referrer");
      const identity = await site.identity();
      const link = request.validationError
        ? null
        : await findReportLink(db, request.query.chave ?? "");
      const report = link ? await buildOwnerReport(db, link.propertyId) : null;
      if (!link || !report) {
        const html = await (
          <PublicPage
            identity={identity}
            title={`Relatório indisponível · ${identity.name}`}
            current=""
          >
            <div class="wrap page-body stack not-found">
              <h1>Relatório indisponível</h1>
              <p class="t2">
                Este link venceu ou foi desligado. Peça um link novo ao corretor que cuida do
                imóvel.
              </p>
            </div>
          </PublicPage>
        );
        return reply.code(404).type("text/html; charset=utf-8").send(html);
      }
      const html = await (
        <PublicPage
          identity={identity}
          title={`Relatório do anúncio · ${identity.name}`}
          current=""
        >
          <OwnerReportContent report={report} expiresAt={link.expiresAt} />
        </PublicPage>
      );
      return reply.type("text/html; charset=utf-8").send(html);
    },
  );
};
