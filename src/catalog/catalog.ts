import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, ne } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { offers, properties } from "../db/schema.js";
import type { OfferInput, PropertyInput } from "./forms.js";
import {
  matchesLocality,
  type OfferPurpose,
  type PropertyType,
  type PublicLocation,
  publicLocation,
} from "./model.js";

/**
 * Consultas e gravações do catálogo. As rotas do painel e do site público só
 * falam com o banco por aqui, para que a regra "só ofertas publicadas aparecem
 * no site" fique num lugar só (listPublishedOffers).
 */

export type Property = typeof properties.$inferSelect;
export type Offer = typeof offers.$inferSelect;
export type PropertyWithOffers = Property & { offers: Offer[] };

export class DuplicatePurposeError extends Error {
  constructor() {
    super("O imóvel já tem uma oferta com essa finalidade.");
  }
}

function isDuplicateKey(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } }).cause ?? error;
  return (cause as { code?: string }).code === "ER_DUP_ENTRY";
}

function offerRow(propertyId: string, offer: OfferInput, now: Date) {
  return {
    id: randomUUID(),
    propertyId,
    purpose: offer.purpose,
    priceCents: offer.priceCents,
    status: "draft" as const,
    publishedAt: null,
    available: true,
    availabilityCheckedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

/** Cria o imóvel com a primeira oferta, em rascunho. Retorna o id do imóvel. */
export async function createListing(
  db: Database,
  property: PropertyInput,
  offer: OfferInput,
): Promise<string> {
  const now = new Date();
  const id = randomUUID();
  await db.transaction(async (tx) => {
    await tx.insert(properties).values({ id, ...property, createdAt: now, updatedAt: now });
    await tx.insert(offers).values(offerRow(id, offer, now));
  });
  return id;
}

/** Atualiza os dados do imóvel. Retorna false se ele não existir. */
export async function updateProperty(
  db: Database,
  id: string,
  property: PropertyInput,
): Promise<boolean> {
  const [result] = await db
    .update(properties)
    .set({ ...property, updatedAt: new Date() })
    .where(eq(properties.id, id));
  return result.affectedRows > 0;
}

export async function findProperty(db: Database, id: string): Promise<PropertyWithOffers | null> {
  const [property] = await db.select().from(properties).where(eq(properties.id, id)).limit(1);
  if (!property) return null;
  const list = await db
    .select()
    .from(offers)
    .where(eq(offers.propertyId, id))
    .orderBy(asc(offers.createdAt));
  return { ...property, offers: list };
}

/** Imóveis do painel com as ofertas, do alterado mais recentemente ao mais antigo. */
export async function listProperties(db: Database): Promise<PropertyWithOffers[]> {
  const list = await db.select().from(properties).orderBy(desc(properties.updatedAt));
  if (list.length === 0) return [];
  // Toda oferta pertence a um imóvel: ler todas evita uma lista enorme de ids na consulta.
  const allOffers = await db.select().from(offers).orderBy(asc(offers.createdAt));
  return list.map((property) => ({
    ...property,
    offers: allOffers.filter((offer) => offer.propertyId === property.id),
  }));
}

/** Acrescenta uma oferta, em rascunho. Um imóvel tem no máximo uma oferta por finalidade. */
export async function addOffer(
  db: Database,
  propertyId: string,
  offer: OfferInput,
): Promise<"added" | "not-found"> {
  const now = new Date();
  try {
    return await db.transaction(async (tx) => {
      const [property] = await tx
        .select({ id: properties.id })
        .from(properties)
        .where(eq(properties.id, propertyId))
        .for("update");
      if (!property) return "not-found" as const;
      await tx.insert(offers).values(offerRow(propertyId, offer, now));
      await tx.update(properties).set({ updatedAt: now }).where(eq(properties.id, propertyId));
      return "added" as const;
    });
  } catch (error) {
    if (isDuplicateKey(error)) throw new DuplicatePurposeError();
    throw error;
  }
}

const offerOf = (propertyId: string, offerId: string) =>
  and(eq(offers.id, offerId), eq(offers.propertyId, propertyId));

async function touchProperty(db: Database, propertyId: string, now: Date) {
  await db.update(properties).set({ updatedAt: now }).where(eq(properties.id, propertyId));
}

/** Muda o preço da oferta, publicada ou não. Retorna false se ela não existir. */
export async function updateOfferPrice(
  db: Database,
  propertyId: string,
  offerId: string,
  priceCents: number,
): Promise<boolean> {
  const now = new Date();
  const [result] = await db
    .update(offers)
    .set({ priceCents, updatedAt: now })
    .where(offerOf(propertyId, offerId));
  if (result.affectedRows === 0) return false;
  await touchProperty(db, propertyId, now);
  return true;
}

export type TransitionResult = "changed" | "unchanged" | "not-found";

/** Publica a oferta (de rascunho ou retirada). Publicar de novo não muda a data. */
export async function publishOffer(
  db: Database,
  propertyId: string,
  offerId: string,
): Promise<TransitionResult> {
  const now = new Date();
  const [result] = await db
    .update(offers)
    .set({ status: "published", publishedAt: now, updatedAt: now })
    .where(and(offerOf(propertyId, offerId), ne(offers.status, "published")));
  if (result.affectedRows > 0) {
    await touchProperty(db, propertyId, now);
    return "changed";
  }
  return (await offerExists(db, propertyId, offerId)) ? "unchanged" : "not-found";
}

/** Retira a oferta publicada do site; ela continua no painel e pode voltar. */
export async function withdrawOffer(
  db: Database,
  propertyId: string,
  offerId: string,
): Promise<TransitionResult> {
  const now = new Date();
  const [result] = await db
    .update(offers)
    .set({ status: "withdrawn", updatedAt: now })
    .where(and(offerOf(propertyId, offerId), eq(offers.status, "published")));
  if (result.affectedRows > 0) {
    await touchProperty(db, propertyId, now);
    return "changed";
  }
  return (await offerExists(db, propertyId, offerId)) ? "unchanged" : "not-found";
}

/**
 * Registra a disponibilidade da oferta e a data da verificação. Confirmar de
 * novo atualiza a data: é o registro de que alguém conferiu.
 */
export async function setOfferAvailability(
  db: Database,
  propertyId: string,
  offerId: string,
  available: boolean,
): Promise<boolean> {
  const now = new Date();
  const [result] = await db
    .update(offers)
    .set({ available, availabilityCheckedAt: now, updatedAt: now })
    .where(offerOf(propertyId, offerId));
  if (result.affectedRows === 0) return false;
  await touchProperty(db, propertyId, now);
  return true;
}

async function offerExists(db: Database, propertyId: string, offerId: string) {
  const [row] = await db
    .select({ id: offers.id })
    .from(offers)
    .where(offerOf(propertyId, offerId))
    .limit(1);
  return row !== undefined;
}

/** Campos de uma oferta que podem aparecer no site público. */
export interface PublicOffer {
  id: string;
  purpose: OfferPurpose;
  priceCents: number;
  publishedAt: Date | null;
  property: Pick<
    Property,
    | "type"
    | "title"
    | "description"
    | "bedrooms"
    | "bathrooms"
    | "parkingSpaces"
    | "builtArea"
    | "landArea"
  >;
  /** Só o que o corretor autorizou mostrar (publicLocation). */
  location: PublicLocation;
}

/** Filtros da busca pública; os ausentes não restringem. */
export interface PublicOfferFilters {
  purpose?: OfferPurpose;
  type?: PropertyType;
  /** Trecho do município ou do bairro, sem diferença de acento ou maiúscula. */
  locality?: string;
}

/**
 * Ofertas que o site público pode mostrar: só as publicadas e disponíveis, das mais recentes
 * às mais antigas. Devolve só campos públicos: a localização sai cortada na
 * precisão autorizada pelo corretor. Toda consulta pública do catálogo parte daqui.
 *
 * Os filtros se somam. Finalidade e tipo vão para a consulta; a localidade é
 * comparada depois do corte de precisão (matchesLocality), para que a busca
 * nunca encontre uma oferta por um bairro que o anúncio não mostra.
 */
export async function listPublishedOffers(
  db: Database,
  filters: PublicOfferFilters = {},
): Promise<PublicOffer[]> {
  const rows = await db
    .select({
      id: offers.id,
      purpose: offers.purpose,
      priceCents: offers.priceCents,
      publishedAt: offers.publishedAt,
      type: properties.type,
      title: properties.title,
      description: properties.description,
      bedrooms: properties.bedrooms,
      bathrooms: properties.bathrooms,
      parkingSpaces: properties.parkingSpaces,
      builtArea: properties.builtArea,
      landArea: properties.landArea,
      // Lidos para o corte de precisão abaixo; o que não for autorizado não sai daqui.
      city: properties.city,
      neighborhood: properties.neighborhood,
      reference: properties.reference,
      latitude: properties.latitude,
      longitude: properties.longitude,
      locationPrecision: properties.locationPrecision,
    })
    .from(offers)
    .innerJoin(properties, eq(offers.propertyId, properties.id))
    .where(
      and(
        eq(offers.status, "published"),
        eq(offers.available, true),
        filters.purpose ? eq(offers.purpose, filters.purpose) : undefined,
        filters.type ? eq(properties.type, filters.type) : undefined,
      ),
    )
    .orderBy(desc(offers.publishedAt), asc(offers.id));
  const list = rows.map(
    ({
      id,
      purpose,
      priceCents,
      publishedAt,
      city,
      neighborhood,
      reference,
      latitude,
      longitude,
      locationPrecision,
      ...property
    }) => ({
      id,
      purpose,
      priceCents,
      publishedAt,
      property,
      location: publicLocation({
        city,
        neighborhood,
        reference,
        latitude,
        longitude,
        locationPrecision,
      }),
    }),
  );
  const locality = filters.locality;
  return locality ? list.filter((offer) => matchesLocality(offer.location, locality)) : list;
}
