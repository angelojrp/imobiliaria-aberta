import { asc, isNotNull } from "drizzle-orm";
import { listAttributes } from "../catalog/catalog.js";
import { trimDecimal } from "../catalog/model.js";
import { listStoredContactLists } from "../contacts/funnels.js";
import type { Database } from "../db/client.js";
import {
  neighborhoodSlugs,
  neighborhoods,
  offers,
  partnerships,
  properties,
  propertyAttributeValues,
  propertyPhotos,
} from "../db/schema.js";
import { listAllDemands } from "../demands/demands.js";
import type { ImageFormat } from "../media/images.js";
import { type MediaStorage, STORAGE_KEY_PATTERN } from "../media/storage.js";
import { listStoredTemplates } from "../messages/templates.js";
import { loadSiteIdentity, type SiteImage } from "../site/settings.js";
import { listTeam, memberPhoto } from "../site/team.js";
import { localDay } from "../stats/model.js";
import { listTermVersions } from "../terms/terms.js";
import { INSTALLED_VERSION } from "../updates/releases.js";
import {
  DATA_ENTRY,
  EXPORT_FORMAT,
  EXPORT_VERSION,
  type ExportData,
  type ExportImage,
  type ExportManifest,
  type ExportPartner,
  type ExportProperty,
  type ExportSite,
  MANIFEST_ENTRY,
  MEDIA_PREFIX,
} from "./format.js";
import type { ZipInput } from "./zip.js";

/**
 * Exportação dos dados do site (#25, ADR-012): lê tudo o que o corretor
 * cadastrou e entrega as entradas do ZIP, uma por vez. As imagens vão primeiro,
 * lidas do armazenamento uma a uma; uma imagem que sumiu do armazenamento fica
 * de fora do data.json, que vai no fim, com o manifest.
 */

const STORAGE_KEY = new RegExp(STORAGE_KEY_PATTERN);

interface ImageRef {
  key: string;
  format: ImageFormat;
  width: number;
  height: number;
}

/** Tudo o que a exportação lê do banco, antes de ler os arquivos. */
async function loadSnapshot(db: Database) {
  const identity = await loadSiteIdentity(db, "");
  const team = await listTeam(db);
  const areas = await db
    .select()
    .from(neighborhoods)
    .orderBy(asc(neighborhoods.createdAt), asc(neighborhoods.id));
  const areaSlugs = await db.select().from(neighborhoodSlugs).orderBy(asc(neighborhoodSlugs.slug));
  const attributes = await listAttributes(db);
  const propertyRows = await db
    .select()
    .from(properties)
    .orderBy(asc(properties.createdAt), asc(properties.id));
  const offerRows = await db.select().from(offers).orderBy(asc(offers.createdAt), asc(offers.id));
  const valueRows = await db.select().from(propertyAttributeValues);
  const photoRows = await db
    .select()
    .from(propertyPhotos)
    .orderBy(asc(propertyPhotos.position), asc(propertyPhotos.createdAt));
  // Só a parceria do imóvel: contatos e fichas não vão no pacote (ADR-012 §4).
  const partnerRows = await db
    .select()
    .from(partnerships)
    .where(isNotNull(partnerships.propertyId));
  const demandRows = await listAllDemands(db);
  const termRows = await listTermVersions(db);
  return {
    identity,
    team,
    areas,
    areaSlugs,
    attributes,
    propertyRows,
    offerRows,
    valueRows,
    photoRows,
    partnerRows,
    demandRows,
    termRows,
    templateRows: await listStoredTemplates(db),
    contactLists: await listStoredContactLists(db),
  };
}

type Snapshot = Awaited<ReturnType<typeof loadSnapshot>>;

function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const list = groups.get(key(row));
    if (list) list.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

/** Chaves das imagens citadas, na ordem em que vão para o ZIP. */
function mediaKeys(snapshot: Snapshot): string[] {
  const { identity } = snapshot;
  const keys = [
    ...[identity.logo, identity.portrait, identity.cover, identity.about].flatMap((image) =>
      image ? [image.key] : [],
    ),
    ...snapshot.team.flatMap((member) => (member.photoKey ? [member.photoKey] : [])),
    ...snapshot.photoRows.map((photo) => photo.storageKey),
  ];
  return [...new Set(keys)].filter((key) => STORAGE_KEY.test(key));
}

const partnerEntry = (row: Snapshot["partnerRows"][number] | undefined): ExportPartner | null =>
  row
    ? {
        name: row.name,
        creci: row.creci,
        phone: row.phone,
        shareBp: row.shareBp,
        notes: row.notes ?? "",
      }
    : null;

function buildData(snapshot: Snapshot, present: Set<string>): ExportData {
  const image = (ref: ImageRef | SiteImage | undefined | null): ExportImage | null =>
    ref && present.has(ref.key)
      ? {
          file: `${MEDIA_PREFIX}${ref.key}`,
          format: ref.format,
          width: ref.width,
          height: ref.height,
        }
      : null;
  const { identity } = snapshot;
  const site: ExportSite | null = identity.configured
    ? {
        name: identity.name,
        cities: identity.cities,
        color: identity.color,
        whatsapp: identity.whatsapp ?? null,
        instagram: identity.social.instagram ?? null,
        facebook: identity.social.facebook ?? null,
        youtube: identity.social.youtube ?? null,
        tagline: identity.tagline ?? null,
        aboutText: identity.aboutText ?? null,
        activeSince: identity.activeSince ?? null,
        creci: identity.creci ?? null,
        email: identity.email ?? null,
        phone: identity.phone ?? null,
        address: identity.address ?? null,
        hours: identity.hours ?? null,
        appearance: identity.appearance,
        theme: identity.themeId ?? null,
        defaultState: identity.defaultState ?? null,
        searchConsoleCode: identity.searchConsoleCode ?? null,
        logo: image(identity.logo),
        portrait: image(identity.portrait),
        cover: image(identity.cover),
        aboutPhoto: image(identity.about),
      }
    : null;
  const offersOf = groupBy(snapshot.offerRows, (row) => row.propertyId);
  const valuesOf = groupBy(snapshot.valueRows, (row) => row.propertyId);
  const photosOf = groupBy(snapshot.photoRows, (row) => row.propertyId);
  const partnerOf = new Map(snapshot.partnerRows.map((row) => [row.propertyId, row]));
  const attributeTypes = new Map(
    snapshot.attributes.map((attribute) => [attribute.id, attribute.valueType]),
  );
  return {
    site,
    team: snapshot.team.map((member) => ({
      id: member.id,
      name: member.name,
      role: member.role,
      creci: member.creci,
      whatsapp: member.whatsapp,
      instagram: member.instagram,
      isPublic: member.isPublic,
      photo: image(memberPhoto(member)),
    })),
    neighborhoods: snapshot.areas.map((area) => ({
      id: area.id,
      cityCode: area.cityCode,
      name: area.name,
      slug: area.slug,
      description: area.description,
      previousSlugs: snapshot.areaSlugs
        .filter((item) => item.neighborhoodId === area.id)
        .map((item) => item.slug),
    })),
    attributes: snapshot.attributes.map((attribute) => ({
      id: attribute.id,
      propertyType: attribute.propertyType,
      label: attribute.label,
      valueType: attribute.valueType,
      unit: attribute.unit,
      isPublic: attribute.isPublic,
    })),
    properties: snapshot.propertyRows.map(
      (property): ExportProperty => ({
        id: property.id,
        type: property.type,
        subtype: property.subtype,
        title: property.title,
        description: property.description,
        bedrooms: property.bedrooms,
        bathrooms: property.bathrooms,
        parkingSpaces: property.parkingSpaces,
        builtArea: property.builtArea,
        landArea: property.landArea,
        location: {
          cityCode: property.cityCode,
          cityText: property.city,
          neighborhoodId: property.neighborhoodId,
          neighborhoodText: property.neighborhood,
          reference: property.reference,
          latitude: property.latitude === null ? null : trimDecimal(property.latitude),
          longitude: property.longitude === null ? null : trimDecimal(property.longitude),
          postalCode: property.postalCode,
          precision: property.locationPrecision,
        },
        videoUrl: property.videoUrl,
        tourUrl: property.tourUrl,
        seoTitle: property.seoTitle,
        seoDescription: property.seoDescription,
        responsibleMemberId: property.responsibleMemberId,
        createdAt: property.createdAt.toISOString(),
        updatedAt: property.updatedAt.toISOString(),
        offers: (offersOf.get(property.id) ?? []).map((offer) => ({
          id: offer.id,
          purpose: offer.purpose,
          priceCents: offer.priceCents,
          hidePrice: offer.hidePrice,
          condoFeeCents: offer.condoFeeCents,
          iptuCents: offer.iptuCents,
          iptuPeriod: offer.iptuPeriod,
          conditions: {
            acceptsFinancing: offer.acceptsFinancing,
            acceptsFgts: offer.acceptsFgts,
            acceptsExchange: offer.acceptsExchange,
            acceptsPets: offer.acceptsPets,
            furnished: offer.furnished,
            suretyInsurance: offer.suretyInsurance,
            securityDeposit: offer.securityDeposit,
            documentsOk: offer.documentsOk,
          },
          status: offer.status,
          publishedAt: offer.publishedAt?.toISOString() ?? null,
          available: offer.available,
          availabilityCheckedAt: offer.availabilityCheckedAt?.toISOString() ?? null,
          shareOnMarketplace: offer.shareOnMarketplace,
          shareOnPortals: offer.shareOnPortals,
          shareWithAgents: offer.shareWithAgents,
          maxGuests: offer.maxGuests,
          minNights: offer.minNights,
          cleaningFeeCents: offer.cleaningFeeCents,
          seasonalRules: offer.seasonalRules ?? "",
          createdAt: offer.createdAt.toISOString(),
          updatedAt: offer.updatedAt.toISOString(),
        })),
        attributeValues: (valuesOf.get(property.id) ?? []).flatMap((row) => {
          const valueType = attributeTypes.get(row.attributeId);
          const value = valueType === "number" ? row.numberValue : row.textValue;
          return value === null || value === undefined
            ? []
            : [{ attributeId: row.attributeId, value }];
        }),
        photos: (photosOf.get(property.id) ?? []).flatMap((photo) => {
          const ref = image({
            key: photo.storageKey,
            format: photo.format,
            width: photo.width,
            height: photo.height,
          });
          return ref ? [{ ...ref, focus: photo.focus }] : [];
        }),
        partner: partnerEntry(partnerOf.get(property.id)),
        authorizationWaiver: property.authorizationWaiver,
      }),
    ),
    messageTemplates: snapshot.templateRows,
    contactLists: snapshot.contactLists,
    demands: snapshot.demandRows.map((demand) => ({
      id: demand.id,
      purpose: demand.purpose,
      propertyType: demand.propertyType,
      cityCode: demand.cityCode,
      neighborhoodId: demand.neighborhoodId,
      minPriceCents: demand.minPriceCents,
      maxPriceCents: demand.maxPriceCents,
      minBedrooms: demand.minBedrooms,
      minParkingSpaces: demand.minParkingSpaces,
      minArea: demand.minArea,
      clientName: demand.clientName,
      clientContact: demand.clientContact,
      notes: demand.notes,
      visibility: demand.visibility,
      status: demand.status,
      createdAt: demand.createdAt.toISOString(),
      updatedAt: demand.updatedAt.toISOString(),
      closedAt: demand.closedAt?.toISOString() ?? null,
    })),
    terms: snapshot.termRows.map((term) => ({
      kind: term.kind,
      version: term.version,
      origin: term.origin,
      text: term.text,
      baseVersion: term.baseVersion,
      publishedAt: term.publishedAt.toISOString(),
      inForce: term.inForce,
    })),
  };
}

function manifestOf(data: ExportData, now: Date): ExportManifest {
  return {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    appVersion: INSTALLED_VERSION,
    exportedAt: now.toISOString(),
    siteName: data.site?.name ?? "",
    counts: {
      properties: data.properties.length,
      offers: data.properties.reduce((total, property) => total + property.offers.length, 0),
      photos: data.properties.reduce((total, property) => total + property.photos.length, 0),
      team: data.team.length,
      neighborhoods: data.neighborhoods.length,
      attributes: data.attributes.length,
      demands: data.demands?.length ?? 0,
      terms: data.terms?.length ?? 0,
      messageTemplates: data.messageTemplates?.length ?? 0,
      contactLists: data.contactLists?.length ?? 0,
    },
  };
}

/** Entradas do pacote, em ordem: imagens, data.json e manifest.json. */
export async function* exportEntries(
  db: Database,
  storage: MediaStorage,
  now = new Date(),
): AsyncGenerator<ZipInput> {
  const snapshot = await loadSnapshot(db);
  const present = new Set<string>();
  for (const key of mediaKeys(snapshot)) {
    const data = await storage.get(key);
    if (!data) continue;
    present.add(key);
    yield { name: `${MEDIA_PREFIX}${key}`, data };
  }
  const data = buildData(snapshot, present);
  yield { name: DATA_ENTRY, data: Buffer.from(JSON.stringify(data)), compress: true };
  yield {
    name: MANIFEST_ENTRY,
    data: Buffer.from(`${JSON.stringify(manifestOf(data, now), null, 2)}\n`),
    compress: true,
  };
}

/** Nome do arquivo baixado: exportacao-AAAA-MM-DD.zip, com o dia de Brasília. */
export function exportFileName(now = new Date()): string {
  return `exportacao-${localDay(now)}.zip`;
}
