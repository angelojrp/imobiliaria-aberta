import { and, desc, eq, isNotNull } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { offers, properties } from "../db/schema.js";
import { groupListings, listPublishedOffers, type PublicListing } from "./catalog.js";
import type { OfferPurpose } from "./model.js";

/** Quantos imóveis parecidos o e-mail do pedido (#167) e o site (#613) mostram. */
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
 * A finalidade só escolhe e ordena: cada imóvel volta com todas as ofertas no ar.
 */
export async function findSimilarListings(
  db: Database,
  listing: PublicListing,
): Promise<PublicListing[]> {
  const { purpose, priceCents } = listing.featured;
  const offers = await listPublishedOffers(db, { purpose, type: listing.property.type });
  const others = offers.filter((offer) => offer.propertyId !== listing.id);
  if (priceCents === null) {
    const recent = groupListings(others, purpose).slice(0, SIMILAR_LIMIT);
    return withAllOffers(db, recent, purpose);
  }
  const lowest = priceCents * (1 - SIMILAR_PRICE_RANGE);
  const highest = priceCents * (1 + SIMILAR_PRICE_RANGE);
  const near = others.filter(
    (offer) =>
      offer.priceCents !== null && offer.priceCents >= lowest && offer.priceCents <= highest,
  );
  // O filtro de finalidade deixa uma oferta por imóvel; a ordem final é a do preço mais próximo.
  const distance = (item: PublicListing) => Math.abs((item.featured.priceCents ?? 0) - priceCents);
  const closest = groupListings(near, purpose)
    .sort((a, b) => distance(a) - distance(b) || a.id.localeCompare(b.id))
    .slice(0, SIMILAR_LIMIT);
  return withAllOffers(db, closest, purpose);
}

/**
 * Os imóveis escolhidos com todas as ofertas no ar, como no cartão da busca
 * (#74), e a da finalidade em destaque. O que saiu do ar no meio do caminho cai.
 */
async function withAllOffers(
  db: Database,
  chosen: PublicListing[],
  purpose: OfferPurpose,
): Promise<PublicListing[]> {
  if (chosen.length === 0) return [];
  const ids = chosen.map((item) => item.id);
  // Uma consulta para todos: a página do anúncio não pode tomar as conexões do banco.
  const found = groupListings(await listPublishedOffers(db, { propertyIds: ids }), purpose);
  return found.sort((x, y) => ids.indexOf(x.id) - ids.indexOf(y.id));
}

/**
 * Opções para quem chega a um imóvel que saiu do ar (#613): até três ofertas
 * publicadas e disponíveis da mesma finalidade e do mesmo tipo, as mais
 * recentes primeiro. O preço do imóvel retirado não é lido, para a escolha não
 * revelar o valor. A finalidade é a pedida, se o imóvel já a anunciou, ou a da
 * última publicação. Imóvel que nunca foi publicado não tem opções: o tipo e a
 * finalidade de um rascunho não são públicos.
 */
export async function findAlternativeListings(
  db: Database,
  propertyId: string,
  requested?: OfferPurpose,
): Promise<{ purpose: OfferPurpose; listings: PublicListing[] } | null> {
  const published = await db
    .select({ type: properties.type, purpose: offers.purpose })
    .from(offers)
    .innerJoin(properties, eq(offers.propertyId, properties.id))
    .where(and(eq(offers.propertyId, propertyId), isNotNull(offers.publishedAt)))
    .orderBy(desc(offers.publishedAt));
  const removed = published.find((offer) => offer.purpose === requested) ?? published[0];
  if (!removed) return null;
  const { purpose, type } = removed;
  const found = await listPublishedOffers(db, { purpose, type });
  const others = found.filter((offer) => offer.propertyId !== propertyId);
  const recent = groupListings(others, purpose).slice(0, SIMILAR_LIMIT);
  return { purpose, listings: await withAllOffers(db, recent, purpose) };
}
