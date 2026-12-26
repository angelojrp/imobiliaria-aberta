import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, gte, lt, ne, sql } from "drizzle-orm";
import { decryptSecret, encryptSecret } from "../auth/email-settings.js";
import { publicLocation } from "../catalog/model.js";
import { activeContact, retentionCutoff } from "../contacts/contacts.js";
import type { Database } from "../db/client.js";
import {
  calendarFeeds,
  cities,
  contacts,
  neighborhoods,
  properties,
  visits,
} from "../db/schema.js";
import { listingCode } from "../routes/listing.js";
import { locationText } from "../views/catalog.js";
import { buildCalendar, type CalendarEvent } from "./ical.js";
import { firstName, VISIT_STATUS_LABELS, type VisitStatus, visitEnd } from "./model.js";

/**
 * Assinatura da agenda no celular (#169, ADR-011 §6): um endereço com chave
 * por usuário, que o aplicativo de calendário lê sem login. A chave é
 * aleatória, guardada como hash SHA-256 (para achar o usuário) e cifrada (para o
 * painel mostrar o endereço de novo). O endereço mostra só as visitas do próprio
 * usuário, de 30 dias atrás a 180 à frente, com o mínimo para a visita.
 */

/** Endereço da assinatura; a chave vai na querystring, que o log descarta. */
export const FEED_PATH = "/agenda.ics";

/** Janela da assinatura: de 30 dias atrás a 180 dias à frente. */
export const FEED_PAST_DAYS = 30;
export const FEED_FUTURE_DAYS = 180;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Formato da chave: 32 bytes em base64url, sem preenchimento. */
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isFeedKeyFormat(value: string): boolean {
  return KEY_PATTERN.test(value);
}

function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** Endereço https da assinatura. */
export function feedUrl(baseUrl: string, key: string): string {
  const url = new URL(FEED_PATH, baseUrl);
  url.searchParams.set("chave", key);
  return url.href;
}

/** O mesmo endereço com webcal://, que o celular abre direto no aplicativo de calendário. */
export function webcalUrl(httpsUrl: string): string {
  return httpsUrl.replace(/^https?:\/\//, "webcal://");
}

/**
 * Cria a chave do usuário ou troca a que existe: o endereço antigo para na
 * hora. Devolve a chave nova.
 */
export async function renewFeedKey(
  db: Database,
  userId: string,
  secret: string,
  now: Date = new Date(),
): Promise<string> {
  const key = randomBytes(32).toString("base64url");
  const row = { keyHash: hashKey(key), keyEncrypted: encryptSecret(key, secret), createdAt: now };
  await db
    .insert(calendarFeeds)
    .values({ userId, ...row })
    .onDuplicateKeyUpdate({ set: row });
  return key;
}

/** Desliga o endereço do usuário. */
export async function removeFeedKey(db: Database, userId: string): Promise<void> {
  await db.delete(calendarFeeds).where(eq(calendarFeeds.userId, userId));
}

/**
 * A chave do usuário para o painel mostrar: `none` sem endereço; `unreadable`
 * quando o AUTH_SECRET mudou e ela não abre mais (o endereço continua valendo,
 * mas só trocando a chave o painel volta a mostrá-lo).
 */
export async function readFeedKey(
  db: Database,
  userId: string,
  secret: string,
): Promise<{ state: "none" } | { state: "unreadable" } | { state: "ok"; key: string }> {
  const [row] = await db
    .select({ keyEncrypted: calendarFeeds.keyEncrypted })
    .from(calendarFeeds)
    .where(eq(calendarFeeds.userId, userId))
    .limit(1);
  if (!row) return { state: "none" };
  const key = decryptSecret(row.keyEncrypted, secret);
  return key === null ? { state: "unreadable" } : { state: "ok", key };
}

/** O usuário dono da chave, ou null (chave desconhecida, trocada ou desligada). */
export async function findFeedUser(db: Database, key: string): Promise<string | null> {
  if (!isFeedKeyFormat(key)) return null;
  const [row] = await db
    .select({ userId: calendarFeeds.userId })
    .from(calendarFeeds)
    .where(eq(calendarFeeds.keyHash, hashKey(key)))
    .limit(1);
  return row?.userId ?? null;
}

const STATUS_ICAL: Record<VisitStatus, CalendarEvent["status"]> = {
  requested: "TENTATIVE",
  pending: "TENTATIVE",
  confirmed: "CONFIRMED",
  done: "CONFIRMED",
  canceled: "TENTATIVE",
};

/**
 * Arquivo .ics da assinatura do usuário: as visitas não canceladas que ele faz,
 * na janela, com o primeiro nome do interessado, o imóvel, a referência e a
 * localização pública. Nada de sobrenome, telefone, e-mail, mensagem, retorno
 * nem endereço completo: o evento leva o link da visita no painel, que exige login.
 */
export async function buildFeed({
  db,
  userId,
  baseUrl,
  siteName,
  now = new Date(),
}: {
  db: Database;
  userId: string;
  baseUrl: string;
  siteName: string;
  now?: Date;
}): Promise<string> {
  const rows = await db
    .select({
      id: visits.id,
      startsAt: visits.startsAt,
      durationMinutes: visits.durationMinutes,
      status: visits.status,
      sequence: visits.sequence,
      contactId: visits.contactId,
      contactName: contacts.name,
      guestName: visits.guestName,
      propertyId: properties.id,
      title: properties.title,
      // O município da lista (#163) vale sobre o texto antigo, que só resta nos imóveis por confirmar.
      city: sql<string>`coalesce(${cities.name}, ${properties.city})`,
      state: cities.stateCode,
      // O bairro da lista (#176) vale sobre o texto livre anterior.
      neighborhood: sql<string>`coalesce(${neighborhoods.name}, ${properties.neighborhood})`,
      reference: properties.reference,
      latitude: properties.latitude,
      longitude: properties.longitude,
      locationPrecision: properties.locationPrecision,
    })
    .from(visits)
    .innerJoin(properties, eq(visits.propertyId, properties.id))
    .leftJoin(cities, eq(properties.cityCode, cities.ibgeCode))
    .leftJoin(neighborhoods, eq(properties.neighborhoodId, neighborhoods.id))
    .leftJoin(contacts, and(eq(visits.contactId, contacts.id), activeContact(now)))
    .where(
      and(
        eq(visits.agentUserId, userId),
        ne(visits.status, "canceled"),
        gte(visits.startsAt, new Date(now.getTime() - FEED_PAST_DAYS * DAY_MS)),
        lt(visits.startsAt, new Date(now.getTime() + FEED_FUTURE_DAYS * DAY_MS)),
      ),
    )
    .orderBy(asc(visits.startsAt));
  const cutoff = retentionCutoff(now);
  const host = new URL(baseUrl).host;
  const events = rows.map((row): CalendarEvent => {
    const name =
      row.contactId !== null ? row.contactName : row.startsAt < cutoff ? null : row.guestName;
    const first = name ? firstName(name) : "";
    const code = listingCode(row.propertyId);
    const panelLink = new URL(`/painel/agenda/${row.id}`, baseUrl).href;
    return {
      uid: `visita-${row.id}@${host}`,
      sequence: row.sequence,
      start: row.startsAt,
      end: visitEnd(row),
      stamp: now,
      summary: first ? `Visita: ${first} · ${row.title}` : `Visita · ${row.title}`,
      description: [
        `Imóvel: ${row.title} (cód. ${code})`,
        `Situação: ${VISIT_STATUS_LABELS[row.status]}`,
        `Detalhes no painel: ${panelLink}`,
      ].join("\n"),
      location: locationText(publicLocation(row)) || undefined,
      url: panelLink,
      status: STATUS_ICAL[row.status],
    };
  });
  return buildCalendar({ name: `Visitas · ${siteName}`, events, refreshHourly: true });
}
