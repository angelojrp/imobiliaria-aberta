import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { listPublicNeighborhoods, listSitemapListings } from "../catalog/catalog.js";
import type { Database } from "../db/client.js";
import { buildRobots, buildSitemap, SITEMAP_PATH, sitemapEntries } from "../seo/sitemap.js";
import type { SiteSettings } from "../site/settings.js";

export interface SeoOptions {
  db: Database;
  site: SiteSettings;
  /** Endereço público do site: os endereços do mapa são absolutos. */
  baseUrl: string;
}

/**
 * /sitemap.xml e /robots.txt (#152). Sem cache do navegador: o mapa muda a cada
 * publicação, retirada ou mudança de disponibilidade, e o Google relê sempre.
 */
export const seoRoutes: FastifyPluginAsyncTypebox<SeoOptions> = async (
  app,
  { db, site, baseUrl },
) => {
  app.addHook("onRequest", async (_request, reply) => {
    reply.header("cache-control", "no-cache");
  });

  app.get(SITEMAP_PATH, async (_request, reply) => {
    const [identity, listings, neighborhoods] = await Promise.all([
      site.identity(),
      listSitemapListings(db),
      listPublicNeighborhoods(db),
    ]);
    return reply
      .type("application/xml; charset=utf-8")
      .send(buildSitemap(sitemapEntries(baseUrl, identity, listings, neighborhoods)));
  });

  app.get("/robots.txt", async (_request, reply) =>
    reply.type("text/plain; charset=utf-8").send(buildRobots(baseUrl)),
  );
};
