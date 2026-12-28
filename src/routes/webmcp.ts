import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { Value } from "typebox/value";
import {
  AGENT_GLOBAL_LIMIT_PER_HOUR,
  AGENT_RATE_LIMIT_PER_MINUTE,
  SEARCH_RESULTS_MAX,
} from "../agents/contract.js";
import { createHourlyQuota } from "../agents/limit.js";
import { PRICE_UNIT } from "../agents/queries.js";
import { agentAccessEnabled } from "../agents/settings.js";
import { listPublishedListings, neighborhoodNamesBySlugs } from "../catalog/catalog.js";
import { normalizeSearchText, SEARCH_PAGE_SIZE } from "../catalog/model.js";
import { currentNeighborhoodSlug } from "../catalog/neighborhoods.js";
import type { Database } from "../db/client.js";
import { listingUrl } from "../views/offer-card.js";
import { pageSlice } from "../views/pagination.js";
import { WEBMCP_SEARCH_PATH, WebMcpSearchInput } from "../webmcp/contract.js";
import { parseSearch, type RawSearch, searchUrl } from "./home.js";

export interface WebMcpOptions {
  db: Database;
  baseUrl: string;
  /** WEBMCP_EXPERIMENTAL: o experimento, desligado por padrão. */
  experimental: boolean;
}

const BODY_LIMIT = 16 * 1024;
const TOO_MANY_REQUESTS = "Muitas consultas seguidas. Espere um pouco.";
/** Como no /mcp (#334): sem filtro, a busca serviria para copiar o catálogo. */
const FILTER_REQUIRED =
  "Informe pelo menos um filtro: purpose (sale, rent ou seasonal), type (house, apartment, land, commercial ou rural), locality (município, bairro ou referência) ou neighborhoods. Os demais filtros só refinam a busca.";

/** Recusa devolvida ao agente, em texto. */
class SearchRefusal extends Error {}

const SORT_QUERY = { recent: "", "price-asc": "menor-preco", "price-desc": "maior-preco" };

/** Reais como o visitante digita ("2500,50"), para a mesma conferência do formulário. */
const typedPrice = (value: number | undefined) => value?.toFixed(2).replace(".", ",");

/** Os filtros da ferramenta como a querystring do formulário de busca. */
function formQuery(input: WebMcpSearchInput): RawSearch {
  return {
    finalidade: input.purpose,
    tipo: input.type,
    local: input.locality,
    bairro: input.neighborhoods,
    preco: typedPrice(input.maxPrice),
    preco_min: typedPrice(input.minPrice),
    quartos: input.minBedrooms?.toString(),
    vagas: input.minParkingSpaces?.toString(),
    hospedes: input.minGuests?.toString(),
    financiamento: input.acceptsFinancing ? "1" : "",
    animais: input.acceptsPets ? "1" : "",
    ordem: SORT_QUERY[input.sort ?? "recent"],
  };
}

/** Confere os argumentos, sem converter tipos: filtro desconhecido não amplia a busca. */
function checkInput(input: unknown): asserts input is WebMcpSearchInput {
  if (Value.Check(WebMcpSearchInput, input)) return;
  const problems = Value.Errors(WebMcpSearchInput, input)
    .filter((error) => error.keyword !== "boolean")
    .slice(0, 5)
    .map((error) => `${error.instancePath.slice(0, 60) || "/"}: ${error.message}`);
  throw new SearchRefusal(`Argumentos inválidos. ${problems.join("; ")}`);
}

/** Bairros da lista do dono; o endereço antigo vale pelo atual, como na busca do site. */
async function knownNeighborhoods(db: Database, slugs: string[]): Promise<string[]> {
  if (slugs.length === 0) return slugs;
  const names = await neighborhoodNamesBySlugs(db, slugs);
  return Promise.all(
    slugs.map(async (slug) => {
      if (names.has(slug)) return slug;
      const current = await currentNeighborhoodSlug(db, slug);
      if (!current) throw new SearchRefusal(`Bairro desconhecido: ${slug}`);
      return current;
    }),
  );
}

/**
 * A busca do formulário, em JSON: mesma validação (parseSearch), mesma consulta
 * e mesmas páginas. Diferenças, por ser um canal de agentes: a oferta que o dono
 * ocultou deles não sai, a busca exige um filtro e para nos primeiros
 * SEARCH_RESULTS_MAX imóveis (#334).
 */
async function search(db: Database, baseUrl: string, input: unknown) {
  checkInput(input);
  // Um locality só de espaços ou acentos não filtra nada, então não conta.
  const place = normalizeSearchText(input.locality ?? "") || input.neighborhoods?.length;
  if (!input.purpose && !input.type && !place) throw new SearchRefusal(FILTER_REQUIRED);
  const bairro = await knownNeighborhoods(db, input.neighborhoods ?? []);
  const parsed = parseSearch({ ...formQuery(input), bairro });
  if (!parsed) throw new SearchRefusal("Argumentos inválidos.");
  if (parsed.priceRangeError) {
    throw new SearchRefusal("O preço a partir de é maior que o preço até.");
  }
  const listings = await listPublishedListings(
    db,
    { ...parsed.filters, agents: true },
    parsed.sort,
  );
  // As páginas param no teto, para uma busca não enumerar o catálogo (#334).
  const list = pageSlice(listings.slice(0, SEARCH_RESULTS_MAX), input.page ?? 1, SEARCH_PAGE_SIZE);
  const absolute = (path: string) => new URL(path, baseUrl).href;
  return {
    // O total completo, para o agente saber que precisa refinar.
    total: listings.length,
    page: list.page,
    pages: list.pages,
    searchUrl: absolute(searchUrl(parsed.values, list.page)),
    // Campo a campo: só o que o cartão da busca mostra, com a localização já cortada.
    listings: list.items.map((listing) => ({
      url: absolute(listingUrl(listing.id, parsed.filters.purpose)),
      title: listing.property.title,
      type: listing.property.type,
      city: listing.location.city,
      state: listing.location.state ?? null,
      neighborhood: listing.location.neighborhood ?? null,
      bedrooms: listing.property.bedrooms,
      bathrooms: listing.property.bathrooms,
      parkingSpaces: listing.property.parkingSpaces,
      builtArea: listing.property.builtArea,
      landArea: listing.property.landArea,
      // A oferta em destaque no cartão vem primeiro.
      offers: listing.offers.map((offer) => ({
        purpose: offer.purpose,
        // Null: preço sob consulta (#526).
        price: offer.priceCents === null ? null : offer.priceCents / 100,
        priceUnit: PRICE_UNIT[offer.purpose],
      })),
    })),
  };
}

/**
 * Consulta da ferramenta WebMCP da página inicial (#295, experimento): POST
 * /webmcp/search, pública e só de leitura, sem cookie nem chave. Responde 404
 * sem WEBMCP_EXPERIMENTAL ou com o acesso de agentes desligado (ADR-018).
 */
export const webMcpRoutes: FastifyPluginAsyncTypebox<WebMcpOptions> = async (
  app,
  { db, baseUrl, experimental },
) => {
  const siteOrigin = new URL(baseUrl).origin;
  // Teto de todos os clientes somados (#334), com contador próprio: o experimento não gasta o do /mcp.
  const quota = createHourlyQuota(AGENT_GLOBAL_LIMIT_PER_HOUR);

  app.addHook("onRequest", async (request, reply) => {
    reply.header("cache-control", "no-store");
    if (!experimental || !(await agentAccessEnabled(db))) {
      reply.callNotFound();
      return reply;
    }
    const { origin } = request.headers;
    if (origin !== undefined && origin !== siteOrigin) {
      return reply.code(403).send({ error: "Origem não permitida." });
    }
  });

  app.setErrorHandler<{ statusCode?: number }>((error, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) {
      request.log.error(error);
      return reply.code(500).send({ error: "Busca indisponível." });
    }
    const message = status === 429 ? TOO_MANY_REQUESTS : "Pedido inválido.";
    return reply.code(status).send({ error: message });
  });

  app.post(
    WEBMCP_SEARCH_PATH,
    {
      bodyLimit: BODY_LIMIT,
      // Conferido em checkInput: o validador do Fastify converteria tipos.
      schema: { body: Type.Unknown() },
      config: { rateLimit: { max: AGENT_RATE_LIMIT_PER_MINUTE, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      // Aqui, e não num hook: o pedido recusado pelo limite do IP não gasta o teto global.
      const wait = quota();
      if (wait > 0) {
        return reply.code(429).header("retry-after", wait).send({ error: TOO_MANY_REQUESTS });
      }
      try {
        return await search(db, baseUrl, request.body);
      } catch (error) {
        if (!(error instanceof SearchRefusal)) throw error;
        return reply.code(400).send({ error: error.message });
      }
    },
  );
};
