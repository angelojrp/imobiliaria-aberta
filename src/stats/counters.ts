import { and, between, eq, lt, type SQL, sql } from "drizzle-orm";
import { unionAll } from "drizzle-orm/mysql-core";
import type { OfferPurpose, OfferStatus } from "../catalog/model.js";
import type { Database } from "../db/client.js";
import { offerDailyStats, offerMonthlyStats, offers, properties } from "../db/schema.js";
import {
  type DayRange,
  dailyRetentionStart,
  firstOfMonth,
  hasFewContacts,
  LOW_VIEWS_MIN_AVERAGE,
  LOW_VIEWS_SHARE,
  localDay,
  periodRanges,
  type StatsAlert,
  type StatsPeriod,
  TRAFFIC_SOURCES,
  type TrafficSource,
} from "./model.js";

/** O que se conta: a página do imóvel aberta ou o clique no WhatsApp do anúncio. */
export type StatsEvent = "view" | "whatsapp";

/**
 * Soma um evento ao contador do dia da oferta, na origem dada: uma única
 * escrita (INSERT … ON DUPLICATE KEY UPDATE), sem nada de quem visitou.
 */
export async function countEvent(
  db: Database,
  {
    offerId,
    source,
    event,
    at = new Date(),
  }: { offerId: string; source: TrafficSource; event: StatsEvent; at?: Date },
): Promise<void> {
  const column = event === "view" ? offerDailyStats.views : offerDailyStats.whatsappClicks;
  const key = event === "view" ? "views" : "whatsappClicks";
  await db
    .insert(offerDailyStats)
    .values({ offerId, day: localDay(at), source, [key]: 1 })
    .onDuplicateKeyUpdate({ set: { [key]: sql`${column} + 1` } });
}

/**
 * Consolida em totais mensais os dias anteriores a dailyRetentionStart(today) e
 * apaga esses dias. As linhas são travadas (SELECT … FOR UPDATE) antes da
 * soma: uma segunda consolidação ao mesmo tempo espera e não encontra mais
 * nada, então nenhum dia é somado duas vezes. Devolve quantos dias (linhas)
 * foram consolidados.
 */
export async function rollupDailyStats(db: Database, today: string): Promise<number> {
  const boundary = dailyRetentionStart(today);
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(offerDailyStats)
      .where(lt(offerDailyStats.day, boundary))
      .for("update");
    if (rows.length === 0) return 0;
    const totals = new Map<
      string,
      { offerId: string; month: string; source: TrafficSource; views: number; clicks: number }
    >();
    for (const row of rows) {
      const month = firstOfMonth(row.day);
      const key = `${row.offerId}|${month}|${row.source}`;
      const total = totals.get(key) ?? {
        offerId: row.offerId,
        month,
        source: row.source,
        views: 0,
        clicks: 0,
      };
      total.views += row.views;
      total.clicks += row.whatsappClicks;
      totals.set(key, total);
    }
    for (const total of totals.values()) {
      await tx
        .insert(offerMonthlyStats)
        .values({
          offerId: total.offerId,
          month: total.month,
          source: total.source,
          views: total.views,
          whatsappClicks: total.clicks,
        })
        .onDuplicateKeyUpdate({
          set: {
            views: sql`${offerMonthlyStats.views} + ${total.views}`,
            whatsappClicks: sql`${offerMonthlyStats.whatsappClicks} + ${total.clicks}`,
          },
        });
    }
    await tx.delete(offerDailyStats).where(lt(offerDailyStats.day, boundary));
    return rows.length;
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Relatório do painel
// ─────────────────────────────────────────────────────────────────────────────

export interface Counts {
  views: number;
  whatsappClicks: number;
}

export interface StatsTotals extends Counts {
  /** Visualizações por origem, com todas as origens (zero quando não houve). */
  viewsBySource: Record<TrafficSource, number>;
}

/** Uma oferta na tabela "Por anúncio". */
export interface OfferStatsRow extends Counts {
  offerId: string;
  propertyId: string;
  title: string;
  purpose: OfferPurpose;
  /** Publicada e disponível agora. */
  onAir: boolean;
  /** Visualizações para cada clique no WhatsApp; null sem clique. */
  viewsPerClick: number | null;
  alert: StatsAlert | null;
}

export interface StatsReport {
  period: StatsPeriod;
  current: DayRange;
  previous: DayRange;
  totals: StatsTotals;
  previousTotals: StatsTotals;
  rows: OfferStatsRow[];
}

type CountsBySource = Map<string, Map<TrafficSource, Counts>>;

function emptyTotals(): StatsTotals {
  return {
    views: 0,
    whatsappClicks: 0,
    viewsBySource: Object.fromEntries(TRAFFIC_SOURCES.map((source) => [source, 0])) as Record<
      TrafficSource,
      number
    >,
  };
}

/**
 * Contadores do intervalo por oferta e origem, só das ofertas dos imóveis que
 * `scope` libera (managedPropertiesFilter). Soma os dias guardados um a um e os
 * totais mensais cujo mês começa dentro do intervalo: um dia está em uma das
 * duas tabelas, nunca nas duas.
 */
async function countsInRange(
  db: Database,
  range: DayRange,
  scope: SQL | undefined,
): Promise<CountsBySource> {
  const daily = db
    .select({
      offerId: offerDailyStats.offerId,
      source: offerDailyStats.source,
      views: sql<string>`sum(${offerDailyStats.views})`,
      clicks: sql<string>`sum(${offerDailyStats.whatsappClicks})`,
    })
    .from(offerDailyStats)
    .innerJoin(offers, eq(offers.id, offerDailyStats.offerId))
    .innerJoin(properties, eq(properties.id, offers.propertyId))
    .where(and(between(offerDailyStats.day, range.start, range.end), scope))
    .groupBy(offerDailyStats.offerId, offerDailyStats.source);
  const monthly = db
    .select({
      offerId: offerMonthlyStats.offerId,
      source: offerMonthlyStats.source,
      views: sql<string>`sum(${offerMonthlyStats.views})`,
      clicks: sql<string>`sum(${offerMonthlyStats.whatsappClicks})`,
    })
    .from(offerMonthlyStats)
    .innerJoin(offers, eq(offers.id, offerMonthlyStats.offerId))
    .innerJoin(properties, eq(properties.id, offers.propertyId))
    .where(and(between(offerMonthlyStats.month, range.start, range.end), scope))
    .groupBy(offerMonthlyStats.offerId, offerMonthlyStats.source);
  const result: CountsBySource = new Map();
  // Um só comando: a leitura das duas tabelas vê o mesmo instante, então uma
  // consolidação concorrente não conta os mesmos dias nas duas.
  for (const row of await unionAll(daily, monthly)) {
    const bySource = result.get(row.offerId) ?? new Map<TrafficSource, Counts>();
    const counts = bySource.get(row.source) ?? { views: 0, whatsappClicks: 0 };
    counts.views += Number(row.views);
    counts.whatsappClicks += Number(row.clicks);
    bySource.set(row.source, counts);
    result.set(row.offerId, bySource);
  }
  return result;
}

function totalsOf(counts: CountsBySource): StatsTotals {
  const totals = emptyTotals();
  for (const bySource of counts.values()) {
    for (const [source, value] of bySource) {
      totals.views += value.views;
      totals.whatsappClicks += value.whatsappClicks;
      totals.viewsBySource[source] += value.views;
    }
  }
  return totals;
}

/**
 * Totais de um intervalo de dias qualquer, só das ofertas que `scope` libera.
 * Usado pelo resumo semanal (#156), que fecha a semana de segunda a domingo.
 */
export async function loadRangeTotals(
  db: Database,
  { range, scope }: { range: DayRange; scope: SQL | undefined },
): Promise<StatsTotals> {
  return totalsOf(await countsInRange(db, range, scope));
}

function offerCounts(bySource: Map<TrafficSource, Counts> | undefined): Counts {
  const counts = { views: 0, whatsappClicks: 0 };
  for (const value of bySource?.values() ?? []) {
    counts.views += value.views;
    counts.whatsappClicks += value.whatsappClicks;
  }
  return counts;
}

/**
 * Relatório da tela Estatísticas: totais do período e do anterior, origens e
 * uma linha por oferta que está no ar ou teve algum evento no período. `scope`
 * é o managedPropertiesFilter do ator: o corretor só soma e vê as próprias.
 */
export async function loadStatsReport(
  db: Database,
  { period, scope, now = new Date() }: { period: StatsPeriod; scope: SQL | undefined; now?: Date },
): Promise<StatsReport> {
  const today = localDay(now);
  const { current, previous } = periodRanges(period, today);
  const [currentCounts, previousCounts, offerRows] = await Promise.all([
    countsInRange(db, current, scope),
    countsInRange(db, previous, scope),
    db
      .select({
        offerId: offers.id,
        propertyId: offers.propertyId,
        purpose: offers.purpose,
        status: offers.status,
        available: offers.available,
        publishedAt: offers.publishedAt,
        title: properties.title,
      })
      .from(offers)
      .innerJoin(properties, eq(properties.id, offers.propertyId))
      .where(scope),
  ]);

  const rows: (OfferStatsRow & { publishedAt: Date | null })[] = [];
  for (const offer of offerRows) {
    const onAir = isOnAir(offer.status, offer.available);
    const counts = offerCounts(currentCounts.get(offer.offerId));
    if (!onAir && counts.views === 0 && counts.whatsappClicks === 0) continue;
    rows.push({
      offerId: offer.offerId,
      propertyId: offer.propertyId,
      title: offer.title,
      purpose: offer.purpose,
      onAir,
      publishedAt: offer.publishedAt,
      ...counts,
      viewsPerClick:
        counts.whatsappClicks > 0 ? Math.round(counts.views / counts.whatsappClicks) : null,
      alert: null,
    });
  }

  // "Pouco visto" compara só ofertas no ar desde antes do começo do período.
  const steady = rows.filter(
    (row) => row.onAir && row.publishedAt !== null && localDay(row.publishedAt) <= current.start,
  );
  const average =
    steady.length > 0 ? steady.reduce((sum, row) => sum + row.views, 0) / steady.length : 0;
  for (const row of rows) {
    if (hasFewContacts(row.views, row.whatsappClicks)) row.alert = "few-contacts";
    else if (
      average >= LOW_VIEWS_MIN_AVERAGE &&
      steady.includes(row) &&
      row.views < average * LOW_VIEWS_SHARE
    ) {
      row.alert = "low-views";
    }
  }
  rows.sort((a, b) => b.views - a.views || a.title.localeCompare(b.title, "pt-BR"));

  return {
    period,
    current,
    previous,
    totals: totalsOf(currentCounts),
    previousTotals: totalsOf(previousCounts),
    rows: rows.map(({ publishedAt: _publishedAt, ...row }) => row),
  };
}

function isOnAir(status: OfferStatus, available: boolean): boolean {
  return status === "published" && available;
}
