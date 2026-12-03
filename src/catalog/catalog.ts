import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  like,
  ne,
  type SQL,
  sql,
} from "drizzle-orm";
import type { Database } from "../db/client.js";
import {
  cities,
  offers,
  properties,
  propertyAttributes,
  propertyAttributeValues,
  teamMembers,
} from "../db/schema.js";
import { listPublicTeam, type TeamMember } from "../site/team.js";
import type {
  AttributeInput,
  AttributeValue,
  NewAttributeInput,
  OfferInput,
  OfferTermsInput,
  PropertyInput,
} from "./forms.js";
import { type MediaLink, resolveMediaLink } from "./media-links.js";
import {
  type AttributeValueType,
  type LocationData,
  MAX_ATTRIBUTES_PER_TYPE,
  type MonthlyCosts,
  markedConditions,
  matchesLocality,
  monthlyCosts,
  noConditions,
  type OfferCondition,
  type OfferPurpose,
  type PropertyType,
  type PublicLocation,
  publicLocation,
} from "./model.js";
import { type PublicPhoto, publicPhotosByProperty } from "./photos.js";
import type { City } from "./places.js";

/**
 * Consultas e gravações do catálogo. As rotas do painel e do site público só
 * falam com o banco por aqui, para que a regra "só ofertas publicadas aparecem
 * no site" fique num lugar só (listPublishedOffers).
 */

export type Property = typeof properties.$inferSelect;
export type Offer = typeof offers.$inferSelect;
export type PropertyWithOffers = Property & {
  offers: Offer[];
  /** Município da lista do IBGE (#163); null enquanto falta confirmar. */
  place: City | null;
};

/**
 * Localização completa do imóvel: o município da lista e a UF ou, enquanto
 * ele não foi confirmado, o texto antigo sem UF (#163).
 */
export function propertyLocation(property: PropertyWithOffers): LocationData {
  return {
    city: property.place?.name ?? property.city,
    state: property.place?.stateCode ?? null,
    neighborhood: property.neighborhood,
    reference: property.reference,
    latitude: property.latitude,
    longitude: property.longitude,
    locationPrecision: property.locationPrecision,
  };
}

const citySelection = {
  ibgeCode: cities.ibgeCode,
  name: cities.name,
  stateCode: cities.stateCode,
};

/** Municípios pelo código, para montar os imóveis do painel. */
async function citiesByCode(db: Database, codes: (number | null)[]): Promise<Map<number, City>> {
  const wanted = [...new Set(codes.filter((code): code is number => code !== null))];
  if (wanted.length === 0) return new Map();
  const rows = await db.select(citySelection).from(cities).where(inArray(cities.ibgeCode, wanted));
  return new Map(rows.map((row) => [row.ibgeCode, row]));
}

export class DuplicatePurposeError extends Error {
  constructor() {
    super("O imóvel já tem uma oferta com essa finalidade.");
  }
}

function isDuplicateKey(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } }).cause ?? error;
  return (cause as { code?: string }).code === "ER_DUP_ENTRY";
}

/** Colunas de custos e condições (#153); sem `terms`, a oferta fica sem custos nem condições. */
function termsColumns(terms: OfferTermsInput | undefined) {
  return {
    condoFeeCents: terms?.condoFeeCents ?? null,
    iptuCents: terms?.iptuCents ?? null,
    iptuPeriod: terms?.iptuPeriod ?? ("month" as const),
    ...(terms?.conditions ?? noConditions()),
  };
}

function offerRow(propertyId: string, offer: OfferInput, now: Date) {
  return {
    id: randomUUID(),
    propertyId,
    purpose: offer.purpose,
    priceCents: offer.priceCents,
    ...termsColumns(offer.terms),
    status: "draft" as const,
    publishedAt: null,
    available: true,
    availabilityCheckedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

/** Quem cadastra pelo painel (#139): o autor e, para o corretor, a pessoa da Equipe dele. */
export interface ListingAuthor {
  userId: string;
  /** Responsável inicial; o corretor vira o responsável pelo que cadastra. */
  responsibleMemberId?: string | null;
}

/** Cria o imóvel com a primeira oferta, em rascunho. Retorna o id do imóvel. */
export async function createListing(
  db: Database,
  property: PropertyInput,
  offer: OfferInput,
  author?: ListingAuthor,
): Promise<string> {
  const now = new Date();
  const id = randomUUID();
  await db.transaction(async (tx) => {
    await tx.insert(properties).values({
      id,
      ...property,
      createdByUserId: author?.userId ?? null,
      responsibleMemberId: author?.responsibleMemberId ?? null,
      createdAt: now,
      updatedAt: now,
    });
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
  const places = await citiesByCode(db, [property.cityCode]);
  const place = property.cityCode === null ? null : (places.get(property.cityCode) ?? null);
  return { ...property, offers: list, place };
}

/**
 * Imóveis do painel com as ofertas, do alterado mais recentemente ao mais
 * antigo. `scope` restringe aos imóveis que o ator mantém
 * (managedPropertiesFilter, src/catalog/access.ts).
 */
export async function listProperties(db: Database, scope?: SQL): Promise<PropertyWithOffers[]> {
  const list = await db.select().from(properties).where(scope).orderBy(desc(properties.updatedAt));
  if (list.length === 0) return [];
  // Toda oferta pertence a um imóvel: ler todas evita uma lista enorme de ids na consulta.
  // Com escopo, só as ofertas dos imóveis da lista.
  const allOffers = await db
    .select()
    .from(offers)
    .where(
      scope
        ? inArray(
            offers.propertyId,
            list.map((property) => property.id),
          )
        : undefined,
    )
    .orderBy(asc(offers.createdAt));
  const places = await citiesByCode(
    db,
    list.map((property) => property.cityCode),
  );
  return list.map((property) => ({
    ...property,
    offers: allOffers.filter((offer) => offer.propertyId === property.id),
    place: property.cityCode === null ? null : (places.get(property.cityCode) ?? null),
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

/** A oferta do imóvel, ou null se não existir. */
export async function findOffer(
  db: Database,
  propertyId: string,
  offerId: string,
): Promise<Offer | null> {
  const [offer] = await db.select().from(offers).where(offerOf(propertyId, offerId)).limit(1);
  return offer ?? null;
}

/**
 * Grava os custos e as condições (#153) de uma oferta, publicada ou não.
 * Retorna false se ela não existir.
 */
export async function updateOfferTerms(
  db: Database,
  propertyId: string,
  offerId: string,
  terms: OfferTermsInput,
): Promise<boolean> {
  const now = new Date();
  const [result] = await db
    .update(offers)
    .set({ ...termsColumns(terms), updatedAt: now })
    .where(offerOf(propertyId, offerId));
  if (result.affectedRows === 0) return false;
  await touchProperty(db, propertyId, now);
  return true;
}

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

/**
 * Publica a oferta (de rascunho ou retirada). Publicar de novo não muda a data.
 * Publicar uma oferta disponível vale como confirmação da disponibilidade e
 * grava a data da verificação; a indisponível mantém a data que tinha.
 */
export async function publishOffer(
  db: Database,
  propertyId: string,
  offerId: string,
): Promise<TransitionResult> {
  const now = new Date();
  const [result] = await db
    .update(offers)
    .set({
      status: "published",
      publishedAt: now,
      availabilityCheckedAt: sql`case when ${offers.available} then ${now} else ${offers.availabilityCheckedAt} end`,
      updatedAt: now,
    })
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
  /** Imóvel da oferta: agrupa as ofertas na busca (#74) e leva à página do imóvel (#21). */
  propertyId: string;
  purpose: OfferPurpose;
  priceCents: number;
  publishedAt: Date | null;
  /** Custos mensais e condições marcadas (#153). */
  terms: PublicTerms;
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
    | "seoTitle"
    | "seoDescription"
  >;
  /** Links de vídeo e de tour 360° (#173), já conferidos; o site decide como mostrá-los. */
  media: { video: MediaLink | null; tour: MediaLink | null };
  /** Só o que o corretor autorizou mostrar (publicLocation). */
  location: PublicLocation;
  /** Campos adicionais do tipo do imóvel autorizados para o site e preenchidos. */
  attributes: PublicAttribute[];
  /** Galeria na ordem salva; a primeira é a foto principal. */
  photos: PublicPhoto[];
  /**
   * Corretor responsável (#71), só se estiver visível no site e com WhatsApp
   * válido. Sem ele, o anúncio usa o WhatsApp do site (offerWhatsapp).
   */
  responsible: TeamMember | undefined;
}

/**
 * Custos e condições de uma oferta prontos para o site (#153). `costs` é null
 * sem condomínio e sem IPTU (o anúncio omite o bloco); `conditions` traz só as
 * marcadas e válidas para a finalidade.
 */
export interface PublicTerms {
  costs: MonthlyCosts | null;
  conditions: OfferCondition[];
}

/** Campo adicional pronto para o site: nome, valor e unidade. */
export interface PublicAttribute {
  label: string;
  valueType: AttributeValueType;
  unit: string;
  value: string | number;
}

/** Filtros da busca pública; os ausentes não restringem. */
export interface PublicOfferFilters {
  purpose?: OfferPurpose;
  type?: PropertyType;
  /** Trecho do município, do bairro ou da referência públicos, sem diferença de acento ou maiúscula. */
  locality?: string;
  /** Só as ofertas de um imóvel (página do imóvel, #21). */
  propertyId?: string;
  /** Só vendas que aceitam financiamento (#153). */
  acceptsFinancing?: boolean;
  /** Só aluguéis que aceitam animais (#153). */
  acceptsPets?: boolean;
}

/**
 * Ofertas que o site público pode mostrar: só as publicadas e disponíveis, das mais recentes
 * às mais antigas. Devolve só campos públicos: a localização sai cortada na
 * precisão autorizada pelo corretor. Toda consulta pública do catálogo parte daqui.
 *
 * Os filtros se somam. Finalidade e tipo vão para a consulta; a localidade é
 * comparada depois do corte de precisão (matchesLocality), para que a busca
 * nunca encontre uma oferta por um bairro ou uma referência que o anúncio não mostra.
 */
export async function listPublishedOffers(
  db: Database,
  filters: PublicOfferFilters = {},
): Promise<PublicOffer[]> {
  const rows = await db
    .select({
      id: offers.id,
      propertyId: offers.propertyId,
      purpose: offers.purpose,
      priceCents: offers.priceCents,
      publishedAt: offers.publishedAt,
      condoFeeCents: offers.condoFeeCents,
      iptuCents: offers.iptuCents,
      iptuPeriod: offers.iptuPeriod,
      acceptsFinancing: offers.acceptsFinancing,
      acceptsFgts: offers.acceptsFgts,
      acceptsExchange: offers.acceptsExchange,
      acceptsPets: offers.acceptsPets,
      furnished: offers.furnished,
      suretyInsurance: offers.suretyInsurance,
      securityDeposit: offers.securityDeposit,
      documentsOk: offers.documentsOk,
      type: properties.type,
      title: properties.title,
      description: properties.description,
      bedrooms: properties.bedrooms,
      bathrooms: properties.bathrooms,
      parkingSpaces: properties.parkingSpaces,
      builtArea: properties.builtArea,
      landArea: properties.landArea,
      videoUrl: properties.videoUrl,
      tourUrl: properties.tourUrl,
      seoTitle: properties.seoTitle,
      seoDescription: properties.seoDescription,
      // Lidos para o corte de precisão abaixo; o que não for autorizado não sai daqui.
      // O município da lista (#163) vale sobre o texto antigo, que só resta nos
      // imóveis ainda por confirmar.
      legacyCity: properties.city,
      cityName: cities.name,
      state: cities.stateCode,
      neighborhood: properties.neighborhood,
      reference: properties.reference,
      latitude: properties.latitude,
      longitude: properties.longitude,
      locationPrecision: properties.locationPrecision,
      responsibleMemberId: properties.responsibleMemberId,
    })
    .from(offers)
    .innerJoin(properties, eq(offers.propertyId, properties.id))
    .leftJoin(cities, eq(properties.cityCode, cities.ibgeCode))
    .where(
      and(
        eq(offers.status, "published"),
        eq(offers.available, true),
        filters.purpose ? eq(offers.purpose, filters.purpose) : undefined,
        filters.type ? eq(properties.type, filters.type) : undefined,
        filters.propertyId ? eq(properties.id, filters.propertyId) : undefined,
        // Financiamento é condição de venda; animais, de aluguel (#153).
        filters.acceptsFinancing
          ? and(eq(offers.purpose, "sale"), eq(offers.acceptsFinancing, true))
          : undefined,
        filters.acceptsPets
          ? and(eq(offers.purpose, "rent"), eq(offers.acceptsPets, true))
          : undefined,
      ),
    )
    .orderBy(desc(offers.publishedAt), asc(offers.id));
  const propertyIds = rows.map((row) => row.propertyId);
  const attributes = await publicAttributesOf(db, propertyIds);
  const photos = await publicPhotosByProperty(db, propertyIds);
  // Só pessoas visíveis no site: ocultar ou excluir devolve o anúncio ao WhatsApp do site.
  const team = rows.some((row) => row.responsibleMemberId) ? await listPublicTeam(db) : [];
  const members = new Map(team.map((member) => [member.id, member]));
  const list = rows.map(
    ({
      id,
      propertyId,
      purpose,
      priceCents,
      publishedAt,
      condoFeeCents,
      iptuCents,
      iptuPeriod,
      acceptsFinancing,
      acceptsFgts,
      acceptsExchange,
      acceptsPets,
      furnished,
      suretyInsurance,
      securityDeposit,
      documentsOk,
      legacyCity,
      cityName,
      state,
      neighborhood,
      reference,
      latitude,
      longitude,
      locationPrecision,
      responsibleMemberId,
      videoUrl,
      tourUrl,
      ...property
    }) => ({
      id,
      propertyId,
      purpose,
      priceCents,
      publishedAt,
      terms: {
        costs: monthlyCosts({ purpose, priceCents, condoFeeCents, iptuCents, iptuPeriod }),
        conditions: markedConditions(purpose, {
          acceptsFinancing,
          acceptsFgts,
          acceptsExchange,
          acceptsPets,
          furnished,
          suretyInsurance,
          securityDeposit,
          documentsOk,
        }),
      },
      property,
      media: {
        video: resolveMediaLink("video", videoUrl),
        tour: resolveMediaLink("tour", tourUrl),
      },
      location: publicLocation({
        city: cityName ?? legacyCity,
        state,
        neighborhood,
        reference,
        latitude,
        longitude,
        locationPrecision,
      }),
      attributes: attributes.get(propertyId) ?? [],
      photos: photos.get(propertyId) ?? [],
      responsible: responsibleMemberId ? members.get(responsibleMemberId) : undefined,
    }),
  );
  const locality = filters.locality;
  return locality ? list.filter((offer) => matchesLocality(offer.location, locality)) : list;
}

/**
 * Campos adicionais que o site pode mostrar: só os marcados como públicos, do
 * tipo atual do imóvel (o valor de um tipo antigo fica guardado, mas oculto) e
 * preenchidos. Ordem de criação dos campos.
 */
async function publicAttributesOf(
  db: Database,
  propertyIds: string[],
): Promise<Map<string, PublicAttribute[]>> {
  const result = new Map<string, PublicAttribute[]>();
  if (propertyIds.length === 0) return result;
  const rows = await db
    .select({
      propertyId: propertyAttributeValues.propertyId,
      label: propertyAttributes.label,
      valueType: propertyAttributes.valueType,
      unit: propertyAttributes.unit,
      textValue: propertyAttributeValues.textValue,
      numberValue: propertyAttributeValues.numberValue,
    })
    .from(propertyAttributeValues)
    .innerJoin(propertyAttributes, eq(propertyAttributeValues.attributeId, propertyAttributes.id))
    .innerJoin(properties, eq(propertyAttributeValues.propertyId, properties.id))
    .where(
      and(
        inArray(propertyAttributeValues.propertyId, [...new Set(propertyIds)]),
        eq(propertyAttributes.isPublic, true),
        eq(propertyAttributes.propertyType, properties.type),
      ),
    )
    .orderBy(asc(propertyAttributes.createdAt), asc(propertyAttributes.id));
  for (const row of rows) {
    const value = row.valueType === "number" ? row.numberValue : row.textValue;
    if (value === null) continue;
    const list = result.get(row.propertyId) ?? [];
    list.push({ label: row.label, valueType: row.valueType, unit: row.unit, value });
    result.set(row.propertyId, list);
  }
  return result;
}

// ── Campos adicionais por tipo de imóvel (ADR-007) ───────────────────────────

export type Attribute = typeof propertyAttributes.$inferSelect;
/** Campo adicional com o valor preenchido no imóvel (null = em branco). */
export type AttributeWithValue = Attribute & { value: string | number | null };

export class DuplicateAttributeError extends Error {
  constructor() {
    super("Já existe um campo com esse nome para esse tipo de imóvel.");
  }
}

export class AttributeLimitError extends Error {
  constructor() {
    super(`Cada tipo de imóvel aceita até ${MAX_ATTRIBUTES_PER_TYPE} campos adicionais.`);
  }
}

/** Campos de todos os tipos, na ordem de criação. */
export async function listAttributes(db: Database): Promise<Attribute[]> {
  return db
    .select()
    .from(propertyAttributes)
    .orderBy(asc(propertyAttributes.createdAt), asc(propertyAttributes.id));
}

export async function findAttribute(db: Database, id: string): Promise<Attribute | null> {
  const [row] = await db
    .select()
    .from(propertyAttributes)
    .where(eq(propertyAttributes.id, id))
    .limit(1);
  return row ?? null;
}

/** Quantos imóveis preencheram cada campo: só campos sem valores podem ser excluídos. */
export async function countAttributeUsage(db: Database): Promise<Map<string, number>> {
  const rows = await db
    .select({ attributeId: propertyAttributeValues.attributeId, total: count() })
    .from(propertyAttributeValues)
    .groupBy(propertyAttributeValues.attributeId);
  return new Map(rows.map((row) => [row.attributeId, row.total]));
}

/** Cria um campo para um tipo de imóvel. Retorna o id. */
export async function createAttribute(db: Database, input: NewAttributeInput): Promise<string> {
  const now = new Date();
  const id = randomUUID();
  try {
    await db.transaction(async (tx) => {
      // Trava os campos do tipo para que dois cadastros simultâneos não passem do limite.
      const existing = await tx
        .select({ id: propertyAttributes.id })
        .from(propertyAttributes)
        .where(eq(propertyAttributes.propertyType, input.propertyType))
        .for("update");
      if (existing.length >= MAX_ATTRIBUTES_PER_TYPE) throw new AttributeLimitError();
      await tx.insert(propertyAttributes).values({ id, ...input, createdAt: now, updatedAt: now });
    });
  } catch (error) {
    if (isDuplicateKey(error)) throw new DuplicateAttributeError();
    throw error;
  }
  return id;
}

/** Muda nome, unidade e exibição no site. Tipo e formato não mudam. */
export async function updateAttribute(
  db: Database,
  id: string,
  input: AttributeInput,
): Promise<boolean> {
  try {
    const [result] = await db
      .update(propertyAttributes)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(propertyAttributes.id, id));
    return result.affectedRows > 0;
  } catch (error) {
    if (isDuplicateKey(error)) throw new DuplicateAttributeError();
    throw error;
  }
}

function isReferenced(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } }).cause ?? error;
  const code = (cause as { code?: string }).code;
  return code === "ER_ROW_IS_REFERENCED_2" || code === "ER_ROW_IS_REFERENCED";
}

/**
 * Exclui um campo que nenhum imóvel preencheu. A chave estrangeira sem cascata
 * garante que um valor gravado ao mesmo tempo impeça a exclusão.
 */
export async function deleteAttribute(
  db: Database,
  id: string,
): Promise<"deleted" | "in-use" | "not-found"> {
  try {
    const [result] = await db.delete(propertyAttributes).where(eq(propertyAttributes.id, id));
    return result.affectedRows > 0 ? "deleted" : "not-found";
  } catch (error) {
    if (isReferenced(error)) return "in-use";
    throw error;
  }
}

/** Campos do tipo de imóvel, com o valor preenchido neste imóvel. */
export async function attributesOfProperty(
  db: Database,
  propertyId: string,
  propertyType: PropertyType,
): Promise<AttributeWithValue[]> {
  const rows = await db
    .select({
      attribute: propertyAttributes,
      textValue: propertyAttributeValues.textValue,
      numberValue: propertyAttributeValues.numberValue,
    })
    .from(propertyAttributes)
    .leftJoin(
      propertyAttributeValues,
      and(
        eq(propertyAttributeValues.attributeId, propertyAttributes.id),
        eq(propertyAttributeValues.propertyId, propertyId),
      ),
    )
    .where(eq(propertyAttributes.propertyType, propertyType))
    .orderBy(asc(propertyAttributes.createdAt), asc(propertyAttributes.id));
  return rows.map(({ attribute, textValue, numberValue }) => ({
    ...attribute,
    value: attribute.valueType === "number" ? numberValue : textValue,
  }));
}

/**
 * Grava os valores dos campos adicionais de um imóvel: null apaga o valor.
 * Só grava campos do tipo atual do imóvel. Retorna false se o imóvel não existir.
 */
export async function saveAttributeValues(
  db: Database,
  propertyId: string,
  values: Map<string, AttributeValue>,
): Promise<boolean> {
  const now = new Date();
  return db.transaction(async (tx) => {
    const [property] = await tx
      .select({ id: properties.id, type: properties.type })
      .from(properties)
      .where(eq(properties.id, propertyId))
      .for("update");
    if (!property) return false;
    const ids = [...values.keys()];
    const allowed =
      ids.length === 0
        ? []
        : await tx
            .select({ id: propertyAttributes.id, valueType: propertyAttributes.valueType })
            .from(propertyAttributes)
            .where(
              and(
                inArray(propertyAttributes.id, ids),
                eq(propertyAttributes.propertyType, property.type),
              ),
            );
    for (const attribute of allowed) {
      const value = values.get(attribute.id) ?? null;
      const where = and(
        eq(propertyAttributeValues.propertyId, propertyId),
        eq(propertyAttributeValues.attributeId, attribute.id),
      );
      if (value === null) {
        await tx.delete(propertyAttributeValues).where(where);
        continue;
      }
      const row = {
        textValue: "text" in value && attribute.valueType === "text" ? value.text : null,
        numberValue: "number" in value && attribute.valueType === "number" ? value.number : null,
        updatedAt: now,
      };
      if (row.textValue === null && row.numberValue === null) continue;
      await tx
        .insert(propertyAttributeValues)
        .values({ propertyId, attributeId: attribute.id, ...row })
        .onDuplicateKeyUpdate({ set: row });
    }
    await tx.update(properties).set({ updatedAt: now }).where(eq(properties.id, propertyId));
    return true;
  });
}

/**
 * WhatsApp do anúncio (#71): o do corretor responsável, se houver um visível no
 * site, ou o do site. Undefined se nenhum dos dois existir.
 */
export function offerWhatsapp(
  offer: Pick<PublicOffer, "responsible">,
  siteWhatsapp: string | undefined,
): string | undefined {
  return offer.responsible?.whatsapp || siteWhatsapp;
}

/**
 * Define (ou tira, com null) o corretor responsável pelo imóvel. Devolve
 * "not-found" se o imóvel não existir e "invalid-member" se a pessoa não for
 * da equipe.
 */
export async function setResponsibleMember(
  db: Database,
  propertyId: string,
  memberId: string | null,
): Promise<"saved" | "not-found" | "invalid-member"> {
  if (memberId) {
    const [member] = await db
      .select({ id: teamMembers.id })
      .from(teamMembers)
      .where(eq(teamMembers.id, memberId))
      .limit(1);
    if (!member) return "invalid-member";
  }
  const [result] = await db
    .update(properties)
    .set({ responsibleMemberId: memberId, updatedAt: new Date() })
    .where(eq(properties.id, propertyId));
  return result.affectedRows > 0 ? "saved" : "not-found";
}

/** Oferta dentro de um imóvel do site: finalidade e preço. */
export type PublicOfferSummary = Pick<
  PublicOffer,
  "id" | "purpose" | "priceCents" | "publishedAt" | "terms"
>;

/**
 * Imóvel do site público (#74): aparece uma vez, com todas as ofertas
 * publicadas e disponíveis. `featured` é a oferta em destaque (a da finalidade
 * filtrada, ou a publicada mais recente); `offers` começa por ela.
 */
export interface PublicListing
  extends Omit<PublicOffer, "id" | "purpose" | "priceCents" | "publishedAt" | "terms"> {
  id: string;
  offers: PublicOfferSummary[];
  featured: PublicOfferSummary;
  /** Publicação mais recente entre as ofertas, para a ordem da busca. */
  publishedAt: Date | null;
}

/** Agrupa ofertas (já na ordem das mais recentes) por imóvel, destacando a finalidade pedida. */
export function groupListings(list: PublicOffer[], purpose?: OfferPurpose): PublicListing[] {
  const byProperty = new Map<string, PublicOffer[]>();
  for (const offer of list) {
    const group = byProperty.get(offer.propertyId) ?? [];
    group.push(offer);
    byProperty.set(offer.propertyId, group);
  }
  const listings: PublicListing[] = [];
  for (const group of byProperty.values()) {
    const featured = purpose ? group.find((offer) => offer.purpose === purpose) : group[0];
    if (!featured) continue;
    const {
      id: _id,
      purpose: _purpose,
      priceCents: _price,
      terms: _terms,
      publishedAt,
      propertyId,
      ...rest
    } = featured;
    const summary = (offer: PublicOffer): PublicOfferSummary => ({
      id: offer.id,
      purpose: offer.purpose,
      priceCents: offer.priceCents,
      publishedAt: offer.publishedAt,
      terms: offer.terms,
    });
    listings.push({
      ...rest,
      propertyId,
      id: propertyId,
      featured: summary(featured),
      offers: [featured, ...group.filter((offer) => offer !== featured)].map(summary),
      publishedAt: group[0]?.publishedAt ?? publishedAt,
    });
  }
  return listings;
}

/**
 * Imóveis que o site público pode mostrar (#74): cada um uma vez, com todas as
 * ofertas publicadas e disponíveis. O filtro de finalidade encontra o imóvel se
 * alguma oferta combinar e destaca o preço dela; tipo e localidade como em
 * listPublishedOffers. Ordem: publicação mais recente primeiro.
 */
export async function listPublishedListings(
  db: Database,
  filters: PublicOfferFilters = {},
): Promise<PublicListing[]> {
  const { purpose, ...rest } = filters;
  return groupListings(await listPublishedOffers(db, rest), purpose);
}

/**
 * Imóvel para a página pública (#21): o imóvel com as ofertas publicadas e
 * disponíveis, ou "gone" se ele existe mas nenhuma está no ar, ou null se não
 * existe.
 */
export async function findPublicListing(
  db: Database,
  propertyId: string,
  purpose?: OfferPurpose,
): Promise<PublicListing | "gone" | null> {
  const [listing] = groupListings(await listPublishedOffers(db, { propertyId }));
  if (listing) {
    if (!purpose) return listing;
    // Quem chega da busca com uma finalidade vê essa oferta em destaque.
    return groupListings(await listPublishedOffers(db, { propertyId }), purpose)[0] ?? listing;
  }
  const [row] = await db
    .select({ id: properties.id })
    .from(properties)
    .where(eq(properties.id, propertyId))
    .limit(1);
  return row ? "gone" : null;
}

/**
 * Imóvel do link curto `/i/<código>` (#172): o código é o começo do id (o
 * "Cód." do anúncio). Só acha imóvel com oferta que já foi publicada, no ar ou
 * não: o link de um anúncio vendido leva à página do imóvel, que responde 410
 * com os outros imóveis. Rascunho nunca publicado não é achado, para o link
 * não revelar o id dele. Se dois ids começarem igual, vale a publicação mais
 * recente. Recebe o código já conferido (8 dígitos hexadecimais).
 */
export async function findShortLinkProperty(db: Database, code: string): Promise<string | null> {
  const [row] = await db
    .select({ id: properties.id })
    .from(properties)
    .innerJoin(offers, eq(offers.propertyId, properties.id))
    .where(and(like(properties.id, `${code.toLowerCase()}-%`), isNotNull(offers.publishedAt)))
    .orderBy(desc(offers.publishedAt))
    .limit(1);
  return row?.id ?? null;
}

/**
 * Imóvel no mapa do site (#152): o endereço depende só do id, e a data da
 * última alteração é a mais recente entre o imóvel (que também muda com as
 * fotos) e as ofertas no ar.
 */
export interface SitemapListing {
  id: string;
  updatedAt: Date;
  /** Finalidades com oferta publicada e disponível, para as buscas do mapa. */
  purposes: OfferPurpose[];
}

/**
 * Imóveis que entram no mapa do site: os mesmos que o site público mostra, com
 * oferta publicada e disponível. Oferta indisponível, retirada ou em rascunho
 * não conta; o imóvel sem nenhuma oferta no ar fica de fora.
 */
export async function listSitemapListings(db: Database): Promise<SitemapListing[]> {
  const rows = await db
    .select({
      id: properties.id,
      purpose: offers.purpose,
      propertyUpdatedAt: properties.updatedAt,
      offerUpdatedAt: offers.updatedAt,
    })
    .from(offers)
    .innerJoin(properties, eq(offers.propertyId, properties.id))
    .where(and(eq(offers.status, "published"), eq(offers.available, true)))
    .orderBy(desc(properties.updatedAt), asc(properties.id));
  const byId = new Map<string, SitemapListing>();
  for (const row of rows) {
    const updatedAt = new Date(
      Math.max(row.offerUpdatedAt.getTime(), row.propertyUpdatedAt.getTime()),
    );
    const entry = byId.get(row.id);
    if (!entry) {
      byId.set(row.id, { id: row.id, updatedAt, purposes: [row.purpose] });
      continue;
    }
    if (updatedAt > entry.updatedAt) entry.updatedAt = updatedAt;
    entry.purposes.push(row.purpose);
  }
  return [...byId.values()];
}
