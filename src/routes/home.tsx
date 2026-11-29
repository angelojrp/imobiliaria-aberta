import type { FastifyInstance } from "fastify";
import { listPublishedOffers } from "../catalog/catalog.js";
import { formatOfferPrice, OFFER_PURPOSE_LABELS, PROPERTY_TYPE_LABELS } from "../catalog/model.js";
import type { Database } from "../db/client.js";
import { characteristicsText, LocationLine } from "../views/catalog.js";
import { Layout } from "../views/layout.js";

export interface HomeOptions {
  db: Database;
  siteName: string;
}

/**
 * Página inicial do site público: as ofertas publicadas. A busca (#20) e a
 * página de cada oferta (#21) partem da mesma consulta (listPublishedOffers).
 */
export async function homeRoutes(app: FastifyInstance, opts: HomeOptions): Promise<void> {
  app.get("/", async (_request, reply) => {
    const offers = await listPublishedOffers(opts.db);
    const html = await (
      <Layout title={opts.siteName}>
        <main>
          <h1 safe>{opts.siteName}</h1>
          <h2>Imóveis</h2>
          {offers.length === 0 ? (
            <p>Nenhum imóvel anunciado no momento.</p>
          ) : (
            <ul>
              {offers.map((offer) => {
                const characteristics = characteristicsText(offer.property);
                return (
                  <li>
                    <article>
                      <h3 safe>{offer.property.title}</h3>
                      <p safe>
                        {`${OFFER_PURPOSE_LABELS[offer.purpose]} · ${PROPERTY_TYPE_LABELS[offer.property.type]} · ${formatOfferPrice(offer.purpose, offer.priceCents)}`}
                      </p>
                      <LocationLine location={offer.location} />
                      {characteristics ? <p safe>{characteristics}</p> : ""}
                      {offer.property.description ? <p safe>{offer.property.description}</p> : ""}
                    </article>
                  </li>
                );
              })}
            </ul>
          )}
        </main>
      </Layout>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });
}
