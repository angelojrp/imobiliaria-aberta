import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { buildFeed, FEED_PATH, findFeedUser } from "../agenda/feeds.js";
import type { Database } from "../db/client.js";
import type { SiteSettings } from "../site/settings.js";

export interface CalendarFeedOptions {
  db: Database;
  site: SiteSettings;
  baseUrl: string;
}

const Query = Type.Object(
  { chave: Type.Optional(Type.String({ maxLength: 100 })) },
  { additionalProperties: false },
);

/** Limite por IP (só em memória): o calendário do celular lê o endereço poucas vezes por hora. */
const RATE_LIMIT = { max: 60, timeWindow: "1 minute" };

/**
 * Assinatura da agenda no celular (#169, ADR-010 §6): GET /agenda.ics?chave=,
 * lido pelo aplicativo de calendário sem login. Chave ausente, desconhecida,
 * trocada ou desligada responde o mesmo 404. A chave vai na querystring, que o
 * log de requisição descarta.
 */
export const calendarFeedRoutes: FastifyPluginAsyncTypebox<CalendarFeedOptions> = async (
  app,
  { db, site, baseUrl },
) => {
  app.get(
    FEED_PATH,
    { schema: { querystring: Query }, config: { rateLimit: RATE_LIMIT } },
    async (request, reply) => {
      reply.header("cache-control", "private, no-store");
      reply.header("x-robots-tag", "noindex");
      const userId = await findFeedUser(db, request.query.chave ?? "");
      if (!userId) {
        return reply
          .code(404)
          .type("text/plain; charset=utf-8")
          .send("Endereço de agenda não encontrado.");
      }
      const identity = await site.identity();
      const body = await buildFeed({ db, userId, baseUrl, siteName: identity.name });
      return reply
        .type("text/calendar; charset=utf-8")
        .header("content-disposition", 'inline; filename="agenda.ics"')
        .send(body);
    },
  );
};
