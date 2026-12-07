import { createHash, randomBytes } from "node:crypto";
import { and, between, desc, eq, gt, isNotNull, min } from "drizzle-orm";
import { addDays, brasiliaToDate } from "../agenda/model.js";
import { countDoneVisits } from "../agenda/visits.js";
import { decryptSecret, encryptSecret } from "../auth/email-settings.js";
import { type CatalogActor, canManageProperty, findPropertyOwnership } from "../catalog/access.js";
import { countVisitRequests } from "../contacts/contacts.js";
import type { Database } from "../db/client.js";
import { offerAvailabilityChecks, offers, ownerReportLinks, properties } from "../db/schema.js";
import { listingCode } from "../routes/listing.js";
import { loadRangeTotals } from "../stats/counters.js";
import { type DayRange, localDay, periodRanges, type TrafficSource } from "../stats/model.js";

/**
 * Relatório do anúncio ao proprietário (#177, protótipo P16, ADR-011 §6): um
 * link privado por imóvel, aberto sem login, com os números dos últimos 30
 * dias. Só contagens e datas de confirmação: nada de interessado, de visita
 * nem do proprietário. A chave é aleatória, guardada como hash SHA-256 (para
 * achar o imóvel) e cifrada (para o painel mostrar o link de novo); vale 30
 * dias, e gerar outra ou revogar corta o link antigo na hora.
 */

/** Endereço do relatório; a chave vai na querystring, que o log descarta. */
export const REPORT_PATH = "/relatorio";

/** Validade do link, em dias. Fixa, como o texto da tela. */
export const REPORT_LINK_DAYS = 30;

/** Período do relatório: os últimos 30 dias, com hoje (o mesmo da tela Estatísticas). */
export const REPORT_PERIOD = "30" as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Formato da chave: 32 bytes em base64url, sem preenchimento. */
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isReportKeyFormat(value: string): boolean {
  return KEY_PATTERN.test(value);
}

function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** Endereço https do relatório. */
export function reportUrl(baseUrl: string, key: string): string {
  const url = new URL(REPORT_PATH, baseUrl);
  url.searchParams.set("chave", key);
  return url.href;
}

/** O ator mantém o imóvel? Falha fechado: imóvel inexistente também é não. */
async function canSee(db: Database, actor: CatalogActor, propertyId: string): Promise<boolean> {
  const property = await findPropertyOwnership(db, propertyId);
  return property !== null && canManageProperty(actor, property);
}

/**
 * Gera o link do imóvel ou troca o que existe (o antigo para na hora), com
 * validade de 30 dias a partir de agora. Devolve a chave nova, ou null se o
 * imóvel não existe ou o ator não o mantém.
 */
export async function renewReportLink(
  db: Database,
  actor: CatalogActor,
  propertyId: string,
  secret: string,
  now: Date = new Date(),
): Promise<string | null> {
  if (!(await canSee(db, actor, propertyId))) return null;
  const key = randomBytes(32).toString("base64url");
  const row = {
    keyHash: hashKey(key),
    keyEncrypted: encryptSecret(key, secret),
    createdAt: now,
    expiresAt: new Date(now.getTime() + REPORT_LINK_DAYS * DAY_MS),
  };
  await db
    .insert(ownerReportLinks)
    .values({ propertyId, ...row })
    .onDuplicateKeyUpdate({ set: row });
  return key;
}

/** "Revogar link": o endereço para na hora. False se o imóvel é inexistente ou alheio. */
export async function revokeReportLink(
  db: Database,
  actor: CatalogActor,
  propertyId: string,
): Promise<boolean> {
  if (!(await canSee(db, actor, propertyId))) return false;
  await db.delete(ownerReportLinks).where(eq(ownerReportLinks.propertyId, propertyId));
  return true;
}

/**
 * Situação do link para a aba Proprietário: `none` sem link; `expired` depois
 * da validade; `unreadable` quando o AUTH_SECRET mudou e a chave não abre mais
 * (o link continua valendo até vencer, mas só gerando outro o painel volta a
 * mostrá-lo); `ok` com a chave.
 */
export type ReportLinkState =
  | { state: "none" }
  | { state: "expired"; expiresAt: Date }
  | { state: "unreadable"; expiresAt: Date }
  | { state: "ok"; key: string; expiresAt: Date };

export async function readReportLink(
  db: Database,
  actor: CatalogActor,
  propertyId: string,
  secret: string,
  now: Date = new Date(),
): Promise<ReportLinkState> {
  if (!(await canSee(db, actor, propertyId))) return { state: "none" };
  const [row] = await db
    .select({ keyEncrypted: ownerReportLinks.keyEncrypted, expiresAt: ownerReportLinks.expiresAt })
    .from(ownerReportLinks)
    .where(eq(ownerReportLinks.propertyId, propertyId))
    .limit(1);
  if (!row) return { state: "none" };
  if (row.expiresAt <= now) return { state: "expired", expiresAt: row.expiresAt };
  const key = decryptSecret(row.keyEncrypted, secret);
  return key === null
    ? { state: "unreadable", expiresAt: row.expiresAt }
    : { state: "ok", key, expiresAt: row.expiresAt };
}

/** O imóvel do link e a validade, ou null (chave desconhecida, trocada, revogada ou vencida). */
export async function findReportLink(
  db: Database,
  key: string,
  now: Date = new Date(),
): Promise<{ propertyId: string; expiresAt: Date } | null> {
  if (!isReportKeyFormat(key)) return null;
  const [row] = await db
    .select({ propertyId: ownerReportLinks.propertyId, expiresAt: ownerReportLinks.expiresAt })
    .from(ownerReportLinks)
    .where(and(eq(ownerReportLinks.keyHash, hashKey(key)), gt(ownerReportLinks.expiresAt, now)))
    .limit(1);
  return row ?? null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Conteúdo do relatório
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Grupos de origem do relatório (P16): a lista fechada das estatísticas
 * (ADR-010) somada em quatro barras, na ordem da tela.
 */
export const REPORT_SOURCE_GROUPS: readonly { label: string; sources: TrafficSource[] }[] = [
  { label: "Busca no Google", sources: ["google"] },
  { label: "WhatsApp e redes", sources: ["wa", "ig"] },
  { label: "QR Code da placa", sources: ["qr"] },
  { label: "Site e outros", sources: ["site", "direct"] },
];

export interface ReportSource {
  label: string;
  views: number;
}

/** Visualizações por grupo de origem, a partir das visualizações por origem. */
export function groupSources(viewsBySource: Record<TrafficSource, number>): ReportSource[] {
  return REPORT_SOURCE_GROUPS.map(({ label, sources }) => ({
    label,
    views: sources.reduce((sum, source) => sum + viewsBySource[source], 0),
  }));
}

export interface OwnerReport {
  title: string;
  /** Código do anúncio ("F3D8CEEA"), o mesmo "Cód." do site. */
  code: string;
  /** Primeira publicação entre as ofertas no ar; null se nenhuma está publicada. */
  listedSince: Date | null;
  range: DayRange;
  views: number;
  whatsappClicks: number;
  visitRequests: number;
  doneVisits: number;
  sources: ReportSource[];
  /** Dias (AAAA-MM-DD) com a disponibilidade confirmada no período, do mais recente. */
  confirmedDays: string[];
}

/** Os dias do intervalo como instantes: do começo do primeiro dia ao começo do dia seguinte ao último. */
function instants(range: DayRange): { from: Date; to: Date } {
  const from = brasiliaToDate(range.start, "00:00");
  const to = brasiliaToDate(addDays(range.end, 1), "00:00");
  if (!from || !to) throw new Error("Intervalo inválido.");
  return { from, to };
}

/**
 * Números do relatório do imóvel nos últimos 30 dias. Só contagens: as
 * visualizações e os cliques vêm dos contadores agregados (ADR-010), os pedidos
 * e as visitas de funções que devolvem só o total. Null se o imóvel não existe.
 */
export async function buildOwnerReport(
  db: Database,
  propertyId: string,
  now: Date = new Date(),
): Promise<OwnerReport | null> {
  const [property] = await db
    .select({ title: properties.title })
    .from(properties)
    .where(eq(properties.id, propertyId))
    .limit(1);
  if (!property) return null;
  const range = periodRanges(REPORT_PERIOD, localDay(now)).current;
  const period = instants(range);
  const [listed, totals, visitRequests, doneVisits, checks] = await Promise.all([
    db
      .select({ since: min(offers.publishedAt) })
      .from(offers)
      .where(
        and(
          eq(offers.propertyId, propertyId),
          eq(offers.status, "published"),
          isNotNull(offers.publishedAt),
        ),
      ),
    loadRangeTotals(db, { range, scope: eq(properties.id, propertyId) }),
    countVisitRequests(db, propertyId, period),
    countDoneVisits(db, propertyId, period),
    db
      .selectDistinct({ day: offerAvailabilityChecks.day })
      .from(offerAvailabilityChecks)
      .innerJoin(offers, eq(offers.id, offerAvailabilityChecks.offerId))
      .where(
        and(
          eq(offers.propertyId, propertyId),
          between(offerAvailabilityChecks.day, range.start, range.end),
        ),
      )
      .orderBy(desc(offerAvailabilityChecks.day)),
  ]);
  return {
    title: property.title,
    code: listingCode(propertyId),
    listedSince: listed[0]?.since ?? null,
    range,
    views: totals.views,
    whatsappClicks: totals.whatsappClicks,
    visitRequests,
    doneVisits,
    sources: groupSources(totals.viewsBySource),
    confirmedDays: checks.map((row) => row.day),
  };
}
