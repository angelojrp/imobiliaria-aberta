import type { PublicOffer } from "../catalog/catalog.js";
import type { DemandListItem } from "./demands.js";

/**
 * A oferta no ar atende à demanda (#274): mesma finalidade, tipo e município, o
 * bairro pedido e o preço na faixa. Compara só com o que o anúncio mostra: o
 * imóvel que esconde o bairro não aparece na demanda por bairro, para a lista
 * não revelar onde ele fica.
 */
export function offerMatches(
  demand: Pick<
    DemandListItem,
    | "purpose"
    | "propertyType"
    | "cityCode"
    | "neighborhoodId"
    | "neighborhoodSlug"
    | "minPriceCents"
    | "maxPriceCents"
  >,
  offer: Pick<PublicOffer, "purpose" | "property" | "cityCode" | "location" | "priceCents">,
): boolean {
  return (
    offer.purpose === demand.purpose &&
    (demand.propertyType === null || offer.property.type === demand.propertyType) &&
    offer.cityCode === demand.cityCode &&
    (demand.neighborhoodId === null ||
      (demand.neighborhoodSlug !== null &&
        offer.location.neighborhoodSlug === demand.neighborhoodSlug)) &&
    (demand.minPriceCents === null || offer.priceCents >= demand.minPriceCents) &&
    (demand.maxPriceCents === null || offer.priceCents <= demand.maxPriceCents)
  );
}
