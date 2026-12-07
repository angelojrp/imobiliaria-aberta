import { and, asc, eq, isNull, lt, or, type SQL, sql } from "drizzle-orm";
import type { OfferPurpose } from "../catalog/model.js";
import type { Database } from "../db/client.js";
import { appSettings, offers, properties } from "../db/schema.js";
import { loadStatsReport } from "../stats/counters.js";
import { DEFAULT_STALE_DAYS, daysSince, parseStaleDays, plural, staleBefore } from "./model.js";

/**
 * Pendências de oferta do Início do painel e do resumo semanal (#156). Cada
 * grupo vem de um carregador da lista PENDING_LOADERS; um tipo novo de oferta
 * entra como mais um carregador, sem mudar a tela. Contatos sem resposta e
 * autorizações vencendo têm a matriz de acesso do próprio módulo e entram à
 * parte (src/routes/panel/index.tsx e digest.ts).
 * Todos recebem o escopo do ator (managedPropertiesFilter): o corretor só vê
 * as pendências dos imóveis que mantém.
 */

/** Chave do prazo de reconfirmação em app_settings, alterado só pelo dono. */
export const STALE_DAYS_KEY = "pending.stale_days";

export async function readStaleDays(db: Database): Promise<number> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, STALE_DAYS_KEY))
    .limit(1);
  return parseStaleDays(row?.value) ?? DEFAULT_STALE_DAYS;
}

export async function writeStaleDays(db: Database, days: number): Promise<void> {
  const value = String(days);
  await db
    .insert(appSettings)
    .values({ key: STALE_DAYS_KEY, value })
    .onDuplicateKeyUpdate({ set: { value } });
}

export type PendingKind = "stale-offer" | "low-views";

/** Uma pendência: a oferta, o motivo em texto e a ação que resolve. */
export interface PendingItem {
  propertyId: string;
  offerId: string;
  title: string;
  purpose: OfferPurpose;
  /** Motivo, já em texto (ex.: "Confirmada há 34 dias"). */
  detail: string;
}

export interface PendingGroup {
  kind: PendingKind;
  title: string;
  items: PendingItem[];
}

export interface PendingContext {
  db: Database;
  scope: SQL | undefined;
  now: Date;
  staleDays: number;
}

/**
 * Ofertas publicadas e disponíveis cuja última confirmação passou do prazo (ou
 * que nunca foram confirmadas), da mais antiga para a mais recente.
 */
async function staleOffers({ db, scope, now, staleDays }: PendingContext): Promise<PendingGroup> {
  const rows = await db
    .select({
      offerId: offers.id,
      propertyId: offers.propertyId,
      purpose: offers.purpose,
      checkedAt: offers.availabilityCheckedAt,
      title: properties.title,
    })
    .from(offers)
    .innerJoin(properties, eq(properties.id, offers.propertyId))
    .where(
      and(
        eq(offers.status, "published"),
        eq(offers.available, true),
        or(
          isNull(offers.availabilityCheckedAt),
          lt(offers.availabilityCheckedAt, staleBefore(now, staleDays)),
        ),
        scope,
      ),
    )
    // Nunca confirmadas primeiro (null), depois a confirmação mais antiga.
    .orderBy(sql`${offers.availabilityCheckedAt} is not null`, asc(offers.availabilityCheckedAt));
  return {
    kind: "stale-offer",
    title: "Disponibilidade para reconfirmar",
    items: rows.map((row) => ({
      propertyId: row.propertyId,
      offerId: row.offerId,
      title: row.title,
      purpose: row.purpose,
      detail: row.checkedAt
        ? `Confirmada há ${plural(daysSince(row.checkedAt, now), "dia", "dias")}`
        : "Disponibilidade nunca confirmada",
    })),
  };
}

/** Anúncios no ar com o alerta "pouco visto" dos últimos 30 dias (#154). */
async function lowViews({ db, scope, now }: PendingContext): Promise<PendingGroup> {
  const report = await loadStatsReport(db, { period: "30", scope, now });
  return {
    kind: "low-views",
    title: "Anúncios pouco vistos",
    items: report.rows
      .filter((row) => row.alert === "low-views")
      .map((row) => ({
        propertyId: row.propertyId,
        offerId: row.offerId,
        title: row.title,
        purpose: row.purpose,
        detail: `${row.views} ${row.views === 1 ? "visualização" : "visualizações"} em 30 dias, bem abaixo da média`,
      })),
  };
}

const PENDING_LOADERS: ((context: PendingContext) => Promise<PendingGroup>)[] = [
  staleOffers,
  lowViews,
];

/** Todos os grupos, na ordem da tela, inclusive os vazios. */
export async function loadPending(context: PendingContext): Promise<PendingGroup[]> {
  return Promise.all(PENDING_LOADERS.map((load) => load(context)));
}

export function pendingCount(groups: PendingGroup[]): number {
  return groups.reduce((sum, group) => sum + group.items.length, 0);
}
