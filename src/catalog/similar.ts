import type { Database } from "../db/client.js";
import { groupListings, listPublishedOffers, type PublicListing } from "./catalog.js";

/** Quantos imóveis parecidos o e-mail do pedido mostra (#167). */
export const SIMILAR_LIMIT = 3;

/**
 * Faixa de preço dos imóveis parecidos: até 30% abaixo ou acima do preço da
 * oferta, na mesma finalidade. Fixa no código, para o dono não precisar decidir.
 */
export const SIMILAR_PRICE_RANGE = 0.3;

/**
 * Até três imóveis parecidos com o do pedido (#167): do mesmo site, com a mesma
 * finalidade e o mesmo tipo, preço próximo e oferta publicada e disponível,
 * dos mais próximos no preço aos mais distantes. Parte da consulta pública do
 * catálogo, então só leva campos públicos. `listing.featured` é a oferta do pedido.
 *
 * A oferta sem preço público (#526) não entra entre as de preço próximo, e no
 * pedido dela vão os mais recentes: a faixa e a ordem por preço revelariam o valor.
 */
export async function findSimilarListings(
  db: Database,
  listing: PublicListing,
): Promise<PublicListing[]> {
  const { purpose, priceCents } = listing.featured;
  const offers = await listPublishedOffers(db, { purpose, type: listing.property.type });
  const others = offers.filter((offer) => offer.propertyId !== listing.id);
  if (priceCents === null) return groupListings(others, purpose).slice(0, SIMILAR_LIMIT);
  const lowest = priceCents * (1 - SIMILAR_PRICE_RANGE);
  const highest = priceCents * (1 + SIMILAR_PRICE_RANGE);
  const near = others.filter(
    (offer) =>
      offer.priceCents !== null && offer.priceCents >= lowest && offer.priceCents <= highest,
  );
  // O filtro de finalidade deixa uma oferta por imóvel; a ordem final é a do preço mais próximo.
  const distance = (item: PublicListing) => Math.abs((item.featured.priceCents ?? 0) - priceCents);
  return groupListings(near, purpose)
    .sort((a, b) => distance(a) - distance(b) || a.id.localeCompare(b.id))
    .slice(0, SIMILAR_LIMIT);
}
