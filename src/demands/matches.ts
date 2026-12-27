import type { PanelOffer } from "../catalog/catalog.js";
import type { PropertyType } from "../catalog/model.js";
import type { DemandListItem } from "./demands.js";

/** O que da demanda entra na combinação. */
export type MatchCriteria = Pick<
  DemandListItem,
  | "status"
  | "purpose"
  | "propertyType"
  | "cityCode"
  | "neighborhoodId"
  | "neighborhoodSlug"
  | "minPriceCents"
  | "maxPriceCents"
  | "minBedrooms"
  | "minParkingSpaces"
  | "minArea"
>;

/**
 * O que da oferta entra na combinação: o que o anúncio mostra e o valor, mesmo
 * sob consulta (#526), porque o resultado só aparece no painel.
 */
type MatchOffer = Pick<
  PanelOffer,
  "purpose" | "property" | "cityCode" | "location" | "panelPriceCents"
>;

/** Tipos em que a área que o cliente procura é a do terreno. */
const LAND_TYPES: readonly PropertyType[] = ["land", "rural"];

/** Mínimo da demanda contra o dado do imóvel; como na busca pública, sem o dado não atende. */
const atLeast = (value: number | null, minimum: number | null): boolean =>
  minimum === null || (value !== null && value >= minimum);

/**
 * A oferta no ar atende à demanda (#274): mesma finalidade, tipo e município, o
 * bairro pedido, o preço na faixa e, quando informados, os mínimos de quartos,
 * vagas e área (#492). Fora o preço, compara só com o que o anúncio mostra: o
 * imóvel que esconde o bairro não aparece na demanda por bairro, para a lista não
 * revelar onde ele fica.
 *
 * É a única regra: a página da demanda, a do imóvel e os avisos passam por aqui.
 * A oferta vem sempre de listPanelOffers, que só traz a publicada e
 * disponível.
 */
export function offerMatches(demand: Omit<MatchCriteria, "status">, offer: MatchOffer): boolean {
  const { property } = offer;
  return (
    offer.purpose === demand.purpose &&
    (demand.propertyType === null || property.type === demand.propertyType) &&
    offer.cityCode === demand.cityCode &&
    (demand.neighborhoodId === null ||
      (demand.neighborhoodSlug !== null &&
        offer.location.neighborhoodSlug === demand.neighborhoodSlug)) &&
    (demand.minPriceCents === null || offer.panelPriceCents >= demand.minPriceCents) &&
    (demand.maxPriceCents === null || offer.panelPriceCents <= demand.maxPriceCents) &&
    atLeast(property.bedrooms, demand.minBedrooms) &&
    atLeast(property.parkingSpaces, demand.minParkingSpaces) &&
    atLeast(
      LAND_TYPES.includes(property.type) ? property.landArea : property.builtArea,
      demand.minArea,
    )
  );
}

/** Uma demanda ativa e a oferta do imóvel que a atende. */
export interface DemandMatch<D extends MatchCriteria, O extends MatchOffer> {
  demand: D;
  offer: O;
}

/**
 * O outro lado da mesma regra (#492): quais das demandas as ofertas de um imóvel
 * atendem. A demanda encerrada fica de fora.
 */
export function matchingDemands<D extends MatchCriteria, O extends MatchOffer>(
  demands: readonly D[],
  offers: readonly O[],
): DemandMatch<D, O>[] {
  const matches: DemandMatch<D, O>[] = [];
  for (const demand of demands) {
    if (demand.status !== "active") continue;
    const offer = offers.find((item) => offerMatches(demand, item));
    if (offer) matches.push({ demand, offer });
  }
  return matches;
}
