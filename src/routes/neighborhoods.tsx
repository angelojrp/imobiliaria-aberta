import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply } from "fastify";
import { Type } from "typebox";
import {
  findPublicNeighborhood,
  hasSingleCity,
  listPublicNeighborhoods,
  listPublishedListings,
  type PublicNeighborhood,
} from "../catalog/catalog.js";
import {
  NEIGHBORHOOD_SLUG_MAX,
  NEIGHBORHOOD_SLUG_PATTERN,
  OFFER_PURPOSES,
  type OfferPurpose,
} from "../catalog/model.js";
import { currentNeighborhoodSlug } from "../catalog/neighborhoods.js";
import { cityLabel } from "../catalog/places.js";
import type { Database } from "../db/client.js";
import { neighborhoodPath } from "../seo/sitemap.js";
import type { SiteIdentity, SiteSettings } from "../site/settings.js";
import { Icon } from "../views/icons.js";
import { photoOgUrl } from "../views/images.js";
import { ListingCard, PUBLIC_PHOTO_PREFIX } from "../views/offer-card.js";
import { AgentBand, NotFoundContent, PublicPage } from "../views/site.js";

export interface NeighborhoodOptions {
  db: Database;
  site: SiteSettings;
  /** Endereço público do site, para o endereço canônico e a imagem de compartilhamento. */
  baseUrl: string;
}

/** Cartões na página do bairro; o link "Ver os N imóveis" leva à busca com todos. */
export const NEIGHBORHOOD_CARDS = 6;

const SlugParams = Type.Object(
  {
    slug: Type.String({ maxLength: NEIGHBORHOOD_SLUG_MAX, pattern: NEIGHBORHOOD_SLUG_PATTERN }),
  },
  { additionalProperties: false },
);

const PURPOSE_COUNTS: Record<OfferPurpose, (n: number) => string> = {
  sale: (n) => `${n} à venda`,
  rent: (n) => `${n} para alugar`,
  seasonal: (n) => `${n} para temporada`,
};

/** "8 à venda · 3 para alugar · 2 para temporada": só as finalidades com oferta no ar. */
export function purposeCounts(purposes: Record<OfferPurpose, number>): string[] {
  return OFFER_PURPOSES.filter((purpose) => purposes[purpose] > 0).map((purpose) =>
    PURPOSE_COUNTS[purpose](purposes[purpose]),
  );
}

const listingsText = (n: number) =>
  n === 1 ? "Ver o imóvel do bairro" : `Ver os ${n} imóveis do bairro`;

/** Busca já filtrada pelo bairro (#176). */
export const neighborhoodSearchUrl = (slug: string) =>
  `/?${new URLSearchParams({ bairro: slug }).toString()}`;

/** Descrição para buscadores: o texto do corretor ou um resumo com as contagens. */
function neighborhoodDescription(item: PublicNeighborhood, identity: SiteIdentity): string {
  if (item.description) return item.description.slice(0, 160);
  const counts = purposeCounts(item.purposes).join(" e ");
  return `Imóveis em ${item.name}, ${cityLabel(item.city)}: ${counts}. Fale com ${identity.name}.`;
}

/**
 * Páginas públicas por bairro (#176): /bairros lista os bairros com oferta no
 * ar e /bairros/:slug mostra o texto do corretor, as contagens por finalidade e
 * os imóveis. Só contam ofertas publicadas e disponíveis de imóveis que mostram
 * o bairro no anúncio; bairro sem elas responde 404 e fica fora do menu e do
 * mapa do site.
 */
export const neighborhoodRoutes: FastifyPluginAsyncTypebox<NeighborhoodOptions> = async (
  app,
  { db, site, baseUrl },
) => {
  // Como a página do imóvel (#90): sem cache do navegador, para um 404 não
  // ficar guardado quando o bairro volta a ter oferta.
  app.addHook("onRequest", async (_request, reply) => {
    reply.header("cache-control", "no-cache");
  });

  const send = (reply: FastifyReply, html: JSX.Element) =>
    reply.type("text/html; charset=utf-8").send(html);

  const notFound = async (reply: FastifyReply, identity: SiteIdentity) =>
    send(
      reply.code(404),
      await (
        <PublicPage
          identity={identity}
          title={`Página não encontrada · ${identity.name}`}
          current=""
        >
          <NotFoundContent />
        </PublicPage>
      ),
    );

  app.get("/bairros", async (_request, reply) => {
    const [identity, list] = await Promise.all([site.identity(), listPublicNeighborhoods(db)]);
    if (list.length === 0) return notFound(reply, identity);
    const cityCount = new Set(list.map((item) => item.city.ibgeCode)).size;
    return send(
      reply,
      await (
        <PublicPage
          identity={identity}
          title={`Bairros · ${identity.name}`}
          current="bairros"
          meta={{
            description: `Imóveis por bairro: ${list
              .map((item) => item.name)
              .join(", ")
              .slice(0, 120)}. ${identity.name}.`,
            siteName: identity.name,
            canonical: new URL("/bairros", baseUrl).href,
          }}
        >
          <div class="wrap page-body">
            <nav class="crumbs-path small t2" aria-label="Você está em">
              <a href="/">Início</a> › <span aria-current="page">Bairros</span>
            </nav>
            <div class="page-hero">
              <h1>Imóveis por bairro</h1>
              <p class="t2">Escolha o bairro ou a localidade para ver os imóveis anunciados.</p>
            </div>
            <ul class="nb-list">
              {list.map((item) => (
                <li>
                  <a class="nb-item" href={neighborhoodPath(item.slug)}>
                    <span class="stack">
                      <b safe>{item.name}</b>
                      {cityCount > 1 ? (
                        <span class="small t2" safe>
                          {cityLabel(item.city)}
                        </span>
                      ) : (
                        ""
                      )}
                    </span>
                    <span class="small t2" safe>
                      {purposeCounts(item.purposes).join(" · ")}
                    </span>
                    <Icon name="chevron-right" />
                  </a>
                </li>
              ))}
            </ul>
            <div class="sec-end">
              <AgentBand identity={identity} />
            </div>
          </div>
        </PublicPage>
      ),
    );
  });

  app.get(
    "/bairros/:slug",
    { schema: { params: SlugParams }, attachValidation: true },
    async (request, reply) => {
      const slug = request.validationError ? undefined : request.params.slug;
      const [identity, item] = await Promise.all([
        site.identity(),
        slug ? findPublicNeighborhood(db, slug) : undefined,
      ]);
      if (!item) {
        // Endereço antigo (#274): leva ao atual, se o bairro tiver página.
        const current = slug ? await currentNeighborhoodSlug(db, slug) : undefined;
        return current && (await findPublicNeighborhood(db, current))
          ? reply.redirect(neighborhoodPath(current), 301)
          : notFound(reply, identity);
      }
      const [listings, singleCity] = await Promise.all([
        listPublishedListings(db, { neighborhoodSlug: item.slug }),
        hasSingleCity(db),
      ]);
      // O bairro saiu do ar entre as duas leituras: o mesmo 404.
      if (listings.length === 0) return notFound(reply, identity);
      const cover = listings[0]?.photos[0];
      const counts = purposeCounts(item.purposes);
      return send(
        reply,
        await (
          <PublicPage
            identity={identity}
            title={`Imóveis em ${item.name}, ${cityLabel(item.city)} · ${identity.name}`}
            current="bairros"
            meta={{
              description: neighborhoodDescription(item, identity),
              siteName: identity.name,
              canonical: new URL(neighborhoodPath(item.slug), baseUrl).href,
              ogImage: cover
                ? new URL(photoOgUrl(PUBLIC_PHOTO_PREFIX, cover), baseUrl).href
                : undefined,
              ogImageAlt: cover ? `Foto de um imóvel em ${item.name}` : undefined,
            }}
          >
            <div class="wrap page-body">
              <nav class="crumbs-path small t2" aria-label="Você está em">
                <a href="/">Início</a> › <a href="/bairros">Bairros</a> ›{" "}
                <span aria-current="page" safe>
                  {item.name}
                </span>
              </nav>
              <div class="page-hero">
                <p class="eyebrow" safe>
                  {cityLabel(item.city)}
                </p>
                <h1 safe>{`Imóveis em ${item.name}`}</h1>
                {item.description ? (
                  <p class="lead nb-text" safe>
                    {item.description}
                  </p>
                ) : (
                  ""
                )}
                <ul class="row" aria-label="Imóveis no ar">
                  {counts.map((text) => (
                    <li class="chip chip-brand" safe>
                      {text}
                    </li>
                  ))}
                </ul>
              </div>
              <ul class="cards">
                {listings.slice(0, NEIGHBORHOOD_CARDS).map((listing, index) => (
                  <ListingCard listing={listing} eager={index === 0} singleCity={singleCity} />
                ))}
              </ul>
              <div class="row nb-more">
                <a class="btn btn-primary btn-lg" href={neighborhoodSearchUrl(item.slug)}>
                  <Icon name="search" />
                  <span safe>{listingsText(listings.length)}</span>
                </a>
              </div>
              <div class="sec-end">
                <AgentBand identity={identity} />
              </div>
            </div>
          </PublicPage>
        ),
      );
    },
  );
};
