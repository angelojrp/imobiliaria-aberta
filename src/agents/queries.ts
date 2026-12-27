import type { TSchema } from "typebox";
import { Value } from "typebox/value";
import { listPublishedOffers, type PublicOffer } from "../catalog/catalog.js";
import { normalizeSearchText, type OfferPurpose } from "../catalog/model.js";
import type { Database } from "../db/client.js";
import { type PublicOfferData, publicOfferData } from "../marketplace/feed.js";
import type { SiteSettings } from "../site/settings.js";
import {
  type Advertiser,
  AGENT_TOOLS,
  type AgentToolName,
  type OfferDetail,
  type OfferSummary,
  type PriceUnit,
  SEARCH_LIMIT_DEFAULT,
  SEARCH_RESULTS_MAX,
  type SearchInput,
  type SearchOutput,
} from "./contract.js";

/**
 * Consultas dos agentes de IA (ADR-018, #30). As ofertas só são lidas por
 * listPublishedOffers com o filtro `agents`: publicadas, disponíveis e liberadas
 * pelo dono, já com a localização cortada na precisão do anúncio.
 */
export interface AgentDeps {
  db: Database;
  site: SiteSettings;
  baseUrl: string;
}

/** Recusa mostrada ao agente como resultado da ferramenta (isError). */
export class AgentQueryError extends Error {}

/**
 * A mesma recusa para a oferta inexistente, em rascunho, retirada, indisponível
 * ou que o dono não liberou: a resposta não revela qual é o caso.
 */
export const OFFER_NOT_FOUND = "Oferta não encontrada ou não liberada para agentes.";

/** Recusa da busca sem filtro (#334): diz ao agente o que perguntar ao visitante. */
export const FILTER_REQUIRED =
  "Informe pelo menos um filtro: purpose (sale, rent ou seasonal), type (house, apartment, land, commercial ou rural) ou locality (município, bairro ou referência). Os demais filtros só refinam a busca.";

const reais = (cents: number) => cents / 100;

/** A unidade do preço vem da finalidade (#364): a diária nunca passa por aluguel mensal. */
export const PRICE_UNIT: Record<OfferPurpose, PriceUnit> = {
  sale: "total",
  rent: "month",
  seasonal: "day",
};

/** Campo a campo, para um dado novo do feed não sair por aqui sem passar pelo contrato. */
function summary(offer: PublicOfferData): OfferSummary {
  const { property, location } = offer;
  return {
    id: offer.id,
    propertyId: offer.propertyId,
    url: offer.url,
    purpose: offer.purpose,
    // Sem preço público (#526), null: o site diz "Preço sob consulta".
    price: offer.priceCents === null ? null : reais(offer.priceCents),
    priceUnit: PRICE_UNIT[offer.purpose],
    type: property.type,
    title: property.title,
    bedrooms: property.bedrooms,
    bathrooms: property.bathrooms,
    parkingSpaces: property.parkingSpaces,
    builtArea: property.builtArea,
    landArea: property.landArea,
    city: location.city,
    state: location.state,
    neighborhood: location.neighborhood,
  };
}

function detail(source: PublicOffer, baseUrl: string): OfferDetail {
  const offer = publicOfferData(source, baseUrl);
  const { location, responsible } = offer;
  const stay = source.terms.seasonal;
  return {
    ...summary(offer),
    description: offer.property.description,
    condoFee: offer.condoFeeCents === null ? null : reais(offer.condoFeeCents),
    iptu: offer.iptu && { amount: reais(offer.iptu.amountCents), period: offer.iptu.period },
    // Hospedagem da temporada (#364); nas outras finalidades, null.
    stay: stay && {
      maxGuests: stay.maxGuests,
      minNights: stay.minNights,
      cleaningFee: stay.cleaningFeeCents === null ? null : reais(stay.cleaningFeeCents),
      rules: stay.rules || null,
    },
    conditions: offer.conditions,
    location: {
      precision: location.precision,
      reference: location.reference,
      latitude: location.latitude,
      longitude: location.longitude,
    },
    photos: offer.photos.map((photo) => photo.url),
    attributes: offer.attributes.map(({ label, value, unit }) => ({ label, value, unit })),
    responsible: responsible && {
      name: responsible.name,
      creci: responsible.creci,
      whatsapp: responsible.whatsapp,
    },
    publishedAt: offer.publishedAt,
    availabilityCheckedAt: offer.availabilityCheckedAt,
    updatedAt: offer.updatedAt,
  };
}

async function searchOffers({ db, baseUrl }: AgentDeps, input: SearchInput): Promise<SearchOutput> {
  const { purpose, type, locality, maxPrice, minGuests, minBedrooms = 0 } = input;
  const { limit = SEARCH_LIMIT_DEFAULT, offset = 0 } = input;
  // Um locality só de espaços ou acentos não filtra nada, então não conta.
  const place = locality && normalizeSearchText(locality) ? locality : undefined;
  if (!purpose && !type && !place) throw new AgentQueryError(FILTER_REQUIRED);
  const found = await listPublishedOffers(db, {
    agents: true,
    ...(purpose ? { purpose } : {}),
    ...(type ? { type } : {}),
    ...(place ? { locality: place } : {}),
    ...(maxPrice !== undefined ? { maxPriceCents: Math.round(maxPrice * 100) } : {}),
    ...(input.acceptsFinancing ? { acceptsFinancing: true } : {}),
    ...(input.acceptsPets ? { acceptsPets: true } : {}),
    ...(minGuests !== undefined ? { minGuests } : {}),
  });
  // Como na busca do site, maxPrice só compara a diária com purpose=seasonal (#364).
  const matches = found.filter(
    (offer: PublicOffer) => minBedrooms === 0 || (offer.property.bedrooms ?? 0) >= minBedrooms,
  );
  return {
    total: matches.length,
    offset,
    // A paginação para no teto, para uma busca não enumerar o catálogo (#334).
    offers: matches
      .slice(offset, Math.min(offset + limit, SEARCH_RESULTS_MAX))
      .map((offer) => summary(publicOfferData(offer, baseUrl))),
  };
}

async function getOffer({ db, baseUrl }: AgentDeps, id: string): Promise<OfferDetail> {
  const [offer] = await listPublishedOffers(db, { agents: true, offerId: id });
  if (!offer) throw new AgentQueryError(OFFER_NOT_FOUND);
  return detail(offer, baseUrl);
}

async function getAdvertiser({ site, baseUrl }: AgentDeps): Promise<Advertiser> {
  const identity = await site.identity();
  return {
    name: identity.name,
    url: new URL("/", baseUrl).href,
    creci: identity.creci ?? null,
    whatsapp: identity.whatsapp ?? null,
    email: identity.email ?? null,
    cities: identity.cities,
  };
}

export function isAgentTool(name: unknown): name is AgentToolName {
  return AGENT_TOOLS.some((tool) => tool.name === name);
}

/** Confere os argumentos, sem converter tipos, e diz quais campos corrigir. */
function checkInput(schema: TSchema, input: unknown): void {
  if (Value.Check(schema, input)) return;
  const problems = Value.Errors(schema, input)
    .filter((error) => error.keyword !== "boolean")
    .slice(0, 5)
    .map((error) => `${error.instancePath.slice(0, 60) || "/"}: ${error.message}`);
  throw new AgentQueryError(`Argumentos inválidos. ${problems.join("; ")}`);
}

/** Executa uma ferramenta da lista. Recusas saem como AgentQueryError. */
export async function runAgentTool(
  deps: AgentDeps,
  name: AgentToolName,
  input: unknown,
): Promise<SearchOutput | OfferDetail | Advertiser> {
  const tool = AGENT_TOOLS.find((item) => item.name === name);
  if (!tool) throw new AgentQueryError("Ferramenta desconhecida.");
  checkInput(tool.inputSchema, input);
  switch (name) {
    case "search_offers":
      return searchOffers(deps, input as SearchInput);
    case "get_offer":
      return getOffer(deps, (input as { id: string }).id);
    case "get_advertiser":
      return getAdvertiser(deps);
  }
}
