import { listPublishedOffers, offerWhatsapp, type PublicOffer } from "../catalog/catalog.js";
import { isSharedPurpose, type OfferPurpose, type SharedPurpose } from "../catalog/model.js";
import { publicPhotoUrl } from "../catalog/photos.js";
import type { Database } from "../db/client.js";
import { reducedPhotoVariants } from "../media/variants.js";
import type { SiteIdentity } from "../site/settings.js";
import { INSTALLED_VERSION, parseVersion } from "../updates/releases.js";
import { connectionAnswersAgents } from "./capabilities.js";
import {
  FEED_V2_VERSION,
  type FeedLookupData,
  type FeedOfferData,
  type FeedPageData,
} from "./contract.js";

/**
 * Monta o feed v2 do marketplace (ADR-004, ADR-023, #373) a partir de
 * listPublishedOffers com a seleção da conexão dona da chave (ADR-024, #398):
 * só ofertas publicadas, disponíveis e marcadas para ela, com a localização já
 * cortada por publicLocation e só os campos públicos. Nada aqui lê o banco por
 * outro caminho, para o feed nunca mostrar mais do que o site. A página e a
 * busca por ids só acrescentam o recorte (cursor e limit, ou ids) à mesma
 * consulta e à mesma montagem.
 *
 * A conexão autorizada para agentes de IA (ADR-026, #402) recebe também
 * shareWithAgents em toda oferta; a oferta oculta dos agentes continua no feed,
 * com false. Para as outras conexões, o campo não sai.
 */

/**
 * Uma página da leitura completa: as ofertas com id maior que `afterId`, em
 * ordem crescente de id. Lê limit + 1 linhas para saber se há próxima página
 * sem uma segunda consulta; `lastId` é o id da última oferta entregue, ou null
 * quando esta é a última página.
 */
export async function loadFeedPage(
  db: Database,
  connectionId: string,
  identity: SiteIdentity,
  baseUrl: string,
  { limit, afterId }: { limit: number; afterId?: string | undefined },
  now = new Date(),
): Promise<{ body: Omit<FeedPageData, "nextCursor">; lastId: string | null }> {
  const [agentMark, rows] = await Promise.all([
    connectionAnswersAgents(db, connectionId),
    listPublishedOffers(db, {
      selection: { destinationId: connectionId },
      orderById: true,
      ...(afterId ? { afterOfferId: afterId } : {}),
      limit: limit + 1,
    }),
  ]);
  const page = rows.slice(0, limit);
  const lastId = rows.length > limit ? (page.at(-1)?.id ?? null) : null;
  return { body: buildFeed(page, identity, baseUrl, now, agentMark), lastId };
}

/**
 * Busca por ids (ADR-023 §4): só as pedidas que passam no filtro do feed, em
 * ordem crescente de id e cada uma uma vez. Id desconhecido, de oferta fora
 * da seleção da conexão ou de outra instalação simplesmente não volta.
 */
export async function loadFeedLookup(
  db: Database,
  connectionId: string,
  identity: SiteIdentity,
  baseUrl: string,
  ids: string[],
  now = new Date(),
): Promise<FeedLookupData> {
  const [agentMark, offers] = await Promise.all([
    connectionAnswersAgents(db, connectionId),
    listPublishedOffers(db, {
      selection: { destinationId: connectionId },
      orderById: true,
      offerIds: [...new Set(ids)],
    }),
  ]);
  return buildFeed(offers, identity, baseUrl, now, agentMark);
}

/**
 * Oferta que o contrato do feed conhece: venda ou aluguel mensal, nunca
 * temporada (#241), e com preço público (#526).
 */
export type SharedOffer = PublicOffer & { purpose: SharedPurpose; priceCents: number };

export function isSharedOffer(offer: PublicOffer): offer is SharedOffer {
  return isSharedPurpose(offer.purpose) && offer.priceCents !== null;
}

/**
 * Envelope comum à página e à busca, com as ofertas montadas por feedOffer.
 * `agentMark`: a conexão recebe shareWithAgents (connectionAnswersAgents).
 */
export function buildFeed(
  offers: PublicOffer[],
  identity: SiteIdentity,
  baseUrl: string,
  now: Date,
  agentMark: boolean,
): FeedLookupData {
  return {
    version: FEED_V2_VERSION,
    generatedAt: now.toISOString(),
    installationVersion: parseVersion(INSTALLED_VERSION) ? INSTALLED_VERSION : null,
    advertiser: {
      name: identity.name,
      url: new URL("/", baseUrl).href,
      creci: identity.creci ?? null,
      whatsapp: identity.whatsapp ?? null,
      email: identity.email ?? null,
    },
    // listPublishedOffers já tira a temporada e a sem preço público; o filtro aqui garante o contrato.
    offers: offers.filter(isSharedOffer).map((offer) => feedOffer(offer, baseUrl, agentMark)),
  };
}

const coordinate = (value: string | undefined) => (value === undefined ? null : Number(value));

export function feedOffer(offer: SharedOffer, baseUrl: string, agentMark: boolean): FeedOfferData {
  return {
    ...publicOfferData(offer, baseUrl),
    purpose: offer.purpose,
    priceCents: offer.priceCents,
    // Ausente, e não false, para quem não foi autorizado: o feed dele não muda.
    ...(agentMark ? { shareWithAgents: offer.shareWithAgents } : {}),
  };
}

/**
 * Os campos do feed para qualquer finalidade: a temporada (#364) e a oferta sem
 * preço público (#526, `priceCents` null) só saem pelos agentes. Sem
 * shareWithAgents, que é só do feed de uma conexão autorizada.
 */
export type PublicOfferData = Omit<FeedOfferData, "purpose" | "priceCents" | "shareWithAgents"> & {
  purpose: OfferPurpose;
  priceCents: number | null;
};

/**
 * Montagem comum ao feed e às consultas de agentes (ADR-018): só campos
 * públicos, com a localização já cortada. O feed a recebe por feedOffer, que
 * aceita só venda e aluguel.
 */
export function publicOfferData(offer: PublicOffer, baseUrl: string): PublicOfferData {
  const { property, location, terms, responsible } = offer;
  const page = new URL(`/imoveis/${offer.propertyId}`, baseUrl);
  page.searchParams.set("finalidade", offer.purpose);
  return {
    id: offer.id,
    propertyId: offer.propertyId,
    url: page.href,
    purpose: offer.purpose,
    priceCents: offer.priceCents,
    currency: "BRL",
    condoFeeCents: terms.costs?.condoFeeCents ?? null,
    iptu: terms.iptu ? { amountCents: terms.iptu.cents, period: terms.iptu.period } : null,
    conditions: terms.conditions,
    property: {
      type: property.type,
      title: property.title,
      description: property.description,
      bedrooms: property.bedrooms,
      bathrooms: property.bathrooms,
      parkingSpaces: property.parkingSpaces,
      builtArea: property.builtArea,
      landArea: property.landArea,
    },
    location: {
      precision: offer.locationPrecision,
      cityCode: offer.cityCode,
      city: location.city,
      state: location.state ?? null,
      neighborhood: location.neighborhood ?? null,
      reference: location.reference ?? null,
      latitude: coordinate(location.point?.latitude),
      longitude: coordinate(location.point?.longitude),
    },
    photos: offer.photos.map((photo, index) => {
      const variants = reducedPhotoVariants(photo);
      return {
        url: new URL(photo.url, baseUrl).href,
        position: index + 1,
        width: photo.width,
        height: photo.height,
        // Sem versão reduzida (foto pequena ou grande demais), o campo sai: o cliente usa a url.
        ...(variants.length > 0
          ? {
              variants: variants.map((variant) => ({
                url: new URL(publicPhotoUrl(variant.key), baseUrl).href,
                width: variant.width,
                height: variant.height,
              })),
            }
          : {}),
      };
    }),
    attributes: offer.attributes.map((attribute) => ({
      label: attribute.label,
      value: attribute.value,
      unit: attribute.unit || null,
    })),
    // Mesmo corretor que o anúncio mostra (offerWhatsapp): só a pessoa visível no site.
    responsible:
      responsible && offerWhatsapp(offer, undefined)
        ? {
            name: responsible.name,
            creci: responsible.creci || null,
            whatsapp: responsible.whatsapp,
          }
        : null,
    // Oferta publicada sempre tem a data; o recuo só protege o contrato.
    publishedAt: (offer.publishedAt ?? offer.updatedAt).toISOString(),
    availabilityCheckedAt: offer.availabilityCheckedAt?.toISOString() ?? null,
    updatedAt: offer.updatedAt.toISOString(),
  };
}
