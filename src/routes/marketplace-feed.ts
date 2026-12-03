import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyRequest } from "fastify";
import type { Database } from "../db/client.js";
import { FEED_PATH, FEED_RATE_LIMIT_PER_MINUTE, Feed, FeedError } from "../marketplace/contract.js";
import { bearerToken, hashToken, verifyToken } from "../marketplace/credentials.js";
import { loadFeed } from "../marketplace/feed.js";
import type { SiteSettings } from "../site/settings.js";

export interface MarketplaceFeedOptions {
  db: Database;
  site: SiteSettings;
  baseUrl: string;
}

/**
 * Limite por credencial: a chave do balde é o hash da chave enviada, nunca a
 * chave em si; sem chave, o IP (calculado com TRUST_PROXY).
 *
 * O limite protege a montagem do feed, que só acontece com a chave válida.
 * Uma chave inventada custa uma consulta pelo hash (índice único), como
 * qualquer página pública, e cada uma cai num balde próprio. Não use o IP
 * para todas: sem TRUST_PROXY ele é o mesmo para todo mundo na hospedagem
 * compartilhada, e quem mandasse chaves erradas esgotaria o balde do
 * marketplace.
 */
function rateLimitKey(request: FastifyRequest): string {
  const token = bearerToken(request.headers.authorization);
  return token ? `feed:${hashToken(token)}` : `ip:${request.ip}`;
}

/**
 * Feed autenticado do marketplace (ADR-004, #27): GET /api/marketplace/v1/offers
 * com "Authorization: Bearer <chave>". Sem conexão ativa, com a chave revogada
 * ou desconhecida, responde 401, e o marketplace retira as ofertas do site.
 * Contrato em src/marketplace/contract.ts e docs/api/.
 */
export const marketplaceFeedRoutes: FastifyPluginAsyncTypebox<MarketplaceFeedOptions> = async (
  app,
  { db, site, baseUrl },
) => {
  app.get(
    FEED_PATH,
    {
      schema: { response: { 200: Feed, 401: FeedError } },
      config: {
        rateLimit: {
          max: FEED_RATE_LIMIT_PER_MINUTE,
          timeWindow: "1 minute",
          keyGenerator: rateLimitKey,
        },
      },
    },
    async (request, reply) => {
      // O feed muda a cada publicação: nenhum intermediário guarda a resposta.
      reply.header("cache-control", "no-store");
      const token = bearerToken(request.headers.authorization);
      if (!token || !(await verifyToken(db, token))) {
        return reply
          .code(401)
          .header("www-authenticate", 'Bearer realm="marketplace", error="invalid_token"')
          .send({ error: "invalid_token" as const });
      }
      return reply.send(await loadFeed(db, await site.identity(), baseUrl));
    },
  );
};
