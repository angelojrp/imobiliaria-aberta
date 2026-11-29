import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import {
  listPublishedOffers,
  type PublicOffer,
  type PublicOfferFilters,
} from "../catalog/catalog.js";
import {
  formatOfferPrice,
  isOfferPurpose,
  isPropertyType,
  LOCALITY_QUERY_MAX,
  normalizeSearchText,
  OFFER_PURPOSE_LABELS,
  OFFER_PURPOSES,
  PROPERTY_TYPE_LABELS,
  PROPERTY_TYPES,
} from "../catalog/model.js";
import type { PublicPhoto } from "../catalog/photos.js";
import type { Database } from "../db/client.js";
import type { SiteSettings } from "../site/settings.js";
import { attributeValueText, characteristicsText, LocationLine } from "../views/catalog.js";
import { photoOgUrl, responsivePhoto } from "../views/images.js";
import { Layout } from "../views/layout.js";
import { SiteContact, SiteHeader } from "../views/site.js";

export interface HomeOptions {
  db: Database;
  site: SiteSettings;
  /** Endereço público do site, para a imagem de compartilhamento (og:image). */
  baseUrl: string;
}

/** Prefixo das fotos públicas (src/routes/photos.ts). */
const PUBLIC_PHOTO_PREFIX = "/fotos";

/**
 * Filtros da busca na querystring. O formulário envia o campo vazio para
 * "todas"/"todos"; os valores de finalidade e tipo são os códigos de model.ts.
 */
const SearchQuery = Type.Object(
  {
    finalidade: Type.Optional(Type.String({ maxLength: 20 })),
    tipo: Type.Optional(Type.String({ maxLength: 20 })),
    local: Type.Optional(Type.String({ maxLength: LOCALITY_QUERY_MAX })),
  },
  { additionalProperties: false },
);

/** Valores do formulário, como o visitante os enviou (já conferidos). */
interface SearchValues {
  finalidade: string;
  tipo: string;
  local: string;
}

const EMPTY_SEARCH: SearchValues = { finalidade: "", tipo: "", local: "" };

/**
 * Confere os filtros. Retorna null se algum não for reconhecido (link antigo ou
 * editado à mão): a página responde 400 com a busca limpa, sem refletir o valor.
 */
function parseSearch(query: Partial<SearchValues>): {
  values: SearchValues;
  filters: PublicOfferFilters;
} | null {
  const finalidade = query.finalidade ?? "";
  const tipo = query.tipo ?? "";
  const local = (query.local ?? "").replace(/\s+/g, " ").trim();
  const filters: PublicOfferFilters = {};
  if (finalidade) {
    if (!isOfferPurpose(finalidade)) return null;
    filters.purpose = finalidade;
  }
  if (tipo) {
    if (!isPropertyType(tipo)) return null;
    filters.type = tipo;
  }
  if (normalizeSearchText(local)) filters.locality = local;
  return { values: { finalidade, tipo, local }, filters };
}

function SearchForm({ values }: { values: SearchValues }): JSX.Element {
  const filtered = Boolean(values.finalidade || values.tipo || values.local);
  return (
    <form method="get" action="/" aria-label="Buscar imóveis">
      <p>
        <label>
          Finalidade{" "}
          <select name="finalidade">
            <option value="" selected={!values.finalidade}>
              Venda ou aluguel
            </option>
            {OFFER_PURPOSES.map((purpose) => (
              <option value={purpose} selected={values.finalidade === purpose} safe>
                {OFFER_PURPOSE_LABELS[purpose]}
              </option>
            ))}
          </select>
        </label>
      </p>
      <p>
        <label>
          Tipo de imóvel{" "}
          <select name="tipo">
            <option value="" selected={!values.tipo}>
              Todos os tipos
            </option>
            {PROPERTY_TYPES.map((type) => (
              <option value={type} selected={values.tipo === type} safe>
                {PROPERTY_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </label>
      </p>
      <p>
        <label>
          Município ou bairro{" "}
          <input name="local" type="search" value={values.local} maxlength={LOCALITY_QUERY_MAX} />
        </label>
      </p>
      <p>
        <button type="submit">Buscar</button>
        {filtered ? (
          <>
            {" "}
            <a href="/">Limpar filtros</a>
          </>
        ) : (
          ""
        )}
      </p>
    </form>
  );
}

/** Foto principal no tamanho em que aparece: até 480 px de largura. */
function CoverImage({ cover, title }: { cover: PublicPhoto; title: string }): JSX.Element {
  const image = responsivePhoto(PUBLIC_PHOTO_PREFIX, cover, 480);
  return (
    <img
      src={image.src}
      srcset={image.srcset}
      sizes="(min-width: 560px) 480px, 100vw"
      width={image.width}
      height={image.height}
      alt={`Foto principal: ${title}`}
      loading="lazy"
    />
  );
}

function OfferList({ offers }: { offers: PublicOffer[] }): JSX.Element {
  return (
    <ul>
      {offers.map((offer) => {
        const characteristics = characteristicsText(offer.property);
        const [cover] = offer.photos;
        return (
          <li>
            <article>
              {cover ? <CoverImage cover={cover} title={offer.property.title} /> : ""}
              <h3 safe>{offer.property.title}</h3>
              <p safe>
                {`${OFFER_PURPOSE_LABELS[offer.purpose]} · ${PROPERTY_TYPE_LABELS[offer.property.type]} · ${formatOfferPrice(offer.purpose, offer.priceCents)}`}
              </p>
              <LocationLine location={offer.location} />
              {characteristics ? <p safe>{characteristics}</p> : ""}
              {offer.attributes.length > 0 ? (
                <dl>
                  {offer.attributes.map((attribute) => (
                    <>
                      <dt safe>{attribute.label}</dt>
                      <dd safe>{attributeValueText(attribute)}</dd>
                    </>
                  ))}
                </dl>
              ) : (
                ""
              )}
              {offer.property.description ? <p safe>{offer.property.description}</p> : ""}
            </article>
          </li>
        );
      })}
    </ul>
  );
}

const resultCount = (count: number) =>
  count === 1 ? "1 imóvel encontrado." : `${count} imóveis encontrados.`;

/**
 * Página inicial do site público: identidade do site (nome, logotipo, cidades,
 * cor e contatos, editados no painel em #13) e o catálogo com a busca por finalidade, tipo e
 * localidade (#20). Só mostra ofertas publicadas e disponíveis (listPublishedOffers).
 * A página de cada oferta (#21) parte da mesma consulta.
 */
export const homeRoutes: FastifyPluginAsyncTypebox<HomeOptions> = async (app, opts) => {
  app.get(
    "/",
    { schema: { querystring: SearchQuery }, attachValidation: true },
    async (request, reply) => {
      const search = request.validationError ? null : parseSearch(request.query);
      const values = search?.values ?? EMPTY_SEARCH;
      const filtered = Boolean(values.finalidade || values.tipo || values.local);
      const [identity, offers] = await Promise.all([
        opts.site.identity(),
        search ? listPublishedOffers(opts.db, search.filters) : [],
      ]);

      let status: JSX.Element;
      if (!search) {
        status = <p>A busca tem um filtro inválido. Escolha os filtros de novo.</p>;
      } else if (offers.length > 0) {
        status = filtered ? <p safe>{resultCount(offers.length)}</p> : "";
      } else if (filtered) {
        status = (
          <p>
            Nenhum imóvel encontrado com esses filtros. <a href="/">Limpar filtros</a>
          </p>
        );
      } else {
        status = <p>Nenhum imóvel anunciado no momento.</p>;
      }

      // Prévia ao compartilhar o site: a foto principal do anúncio mais recente.
      const cover = offers[0]?.photos[0];
      const ogImage = cover
        ? new URL(photoOgUrl(PUBLIC_PHOTO_PREFIX, cover), opts.baseUrl).href
        : undefined;
      const html = await (
        <Layout title={identity.name} ogImage={ogImage}>
          <SiteHeader identity={identity} />
          <main>
            {identity.configured ? "" : <p>Instalação em configuração.</p>}
            <h2>Imóveis</h2>
            <SearchForm values={values} />
            <section aria-live="polite">{status}</section>
            {offers.length > 0 ? <OfferList offers={offers} /> : ""}
          </main>
          <SiteContact identity={identity} />
        </Layout>
      );
      return reply
        .code(search ? 200 : 400)
        .type("text/html; charset=utf-8")
        .send(html);
    },
  );
};
