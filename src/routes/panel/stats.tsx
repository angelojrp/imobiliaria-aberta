import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { isScoped, managedPropertiesFilter } from "../../catalog/access.js";
import { OFFER_PURPOSE_LABELS } from "../../catalog/model.js";
import type { Database } from "../../db/client.js";
import type { SiteSettings } from "../../site/settings.js";
import {
  loadStatsReport,
  type OfferStatsRow,
  rollupDailyStats,
  type StatsReport,
  type StatsTotals,
} from "../../stats/counters.js";
import {
  type DayRange,
  DEFAULT_STATS_PERIOD,
  isStatsPeriod,
  localDay,
  STATS_ALERT_LABELS,
  STATS_PERIOD_LABELS,
  STATS_PERIODS,
  TRAFFIC_SOURCE_LABELS,
  TRAFFIC_SOURCES,
} from "../../stats/model.js";
import { Section } from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import { Chip, PanelHead, PanelPage, panelShell } from "../../views/panel.js";
import { catalogActorOf } from "./context.js";

const Query = Type.Object(
  { periodo: Type.Optional(Type.String({ maxLength: 10 })) },
  { additionalProperties: false },
);

export interface StatsPanelOptions {
  db: Database;
  site: SiteSettings;
}

const numberFormat = new Intl.NumberFormat("pt-BR");

function formatNumber(value: number): string {
  return numberFormat.format(value);
}

/** AAAA-MM-DD → DD/MM/AAAA. */
function formatDay(day: string): string {
  const [year, month, date] = day.split("-");
  return `${date}/${month}/${year}`;
}

function rangeText(range: DayRange): string {
  return `${formatDay(range.start)} a ${formatDay(range.end)}`;
}

/** Variação em relação ao período anterior, em texto (nunca só por cor). */
export function changeText(current: number, previous: number): string {
  if (current === previous) return "Igual ao período anterior";
  if (previous === 0) return `${formatNumber(previous)} no período anterior`;
  const percent = Math.round(((current - previous) / previous) * 100);
  if (percent === 0) return "Quase igual ao período anterior";
  return `${percent > 0 ? "+" : "−"}${formatNumber(Math.abs(percent))}% em relação ao período anterior`;
}

function Kpi({
  label,
  value,
  previous,
}: {
  label: string;
  value: number;
  previous: number;
}): JSX.Element {
  return (
    <div class="box stat">
      <span class="small t2" safe>
        {label}
      </span>
      <b class="num" safe>
        {formatNumber(value)}
      </b>
      <span class="xs t2" safe>
        {changeText(value, previous)}
      </span>
    </div>
  );
}

function Sources({ totals }: { totals: StatsTotals }): JSX.Element {
  const max = Math.max(...TRAFFIC_SOURCES.map((source) => totals.viewsBySource[source]));
  if (totals.views === 0) {
    return <p class="t2">Nenhuma visualização no período.</p>;
  }
  return (
    <ul class="bars">
      {TRAFFIC_SOURCES.map((source) => {
        const views = totals.viewsBySource[source];
        const share = Math.round((views / totals.views) * 100);
        return (
          <li>
            <span class="bar-label">
              <span safe>{TRAFFIC_SOURCE_LABELS[source]}</span>
              <b class="num" safe>{`${formatNumber(views)} (${share}%)`}</b>
            </span>
            <meter
              class="bar"
              min="0"
              max={String(max)}
              value={String(views)}
              aria-hidden="true"
            ></meter>
          </li>
        );
      })}
    </ul>
  );
}

function OfferRow({ row }: { row: OfferStatsRow }): JSX.Element {
  return (
    <tr>
      <th scope="row">
        <a href={`/painel/imoveis/${row.propertyId}`} safe>
          {row.title}
        </a>
        <span class="xs t2 cell-sub" safe>
          {[OFFER_PURPOSE_LABELS[row.purpose], row.onAir ? "" : "fora do ar"]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </th>
      <td class="num" safe>
        {formatNumber(row.views)}
      </td>
      <td class="num" safe>
        {formatNumber(row.whatsappClicks)}
      </td>
      <td class="num" safe>
        {row.viewsPerClick === null
          ? "—"
          : `${formatNumber(row.viewsPerClick)} ${row.viewsPerClick === 1 ? "visita" : "visitas"}`}
      </td>
      <td>
        {row.alert ? (
          <Chip tone="warn" icon="alert">
            <span safe>{STATS_ALERT_LABELS[row.alert]}</span>
          </Chip>
        ) : (
          ""
        )}
      </td>
    </tr>
  );
}

function StatsContent({ report, scoped }: { report: StatsReport; scoped: boolean }): JSX.Element {
  const { totals, previousTotals } = report;
  return (
    <>
      <p class="t2">
        Contadas no próprio site, sem cookies e sem dados de quem visita.
        {scoped ? " Só os anúncios que você mantém." : ""}
      </p>
      <form method="get" action="/painel/estatisticas" class="row period">
        <label class="field">
          <span class="label">Período</span>
          <select class="select" name="periodo">
            {STATS_PERIODS.map((period) => (
              <option value={period} selected={period === report.period} safe>
                {STATS_PERIOD_LABELS[period]}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" class="btn btn-secondary">
          Ver
        </button>
      </form>
      <p class="small t2" safe>
        {`De ${rangeText(report.current)}, comparado com ${rangeText(report.previous)}.`}
      </p>
      <section class="stats kpis" aria-label="Totais do período">
        <Kpi label="Visualizações" value={totals.views} previous={previousTotals.views} />
        <Kpi
          label="Cliques no WhatsApp"
          value={totals.whatsappClicks}
          previous={previousTotals.whatsappClicks}
        />
        <Kpi
          label="Acessos pelo QR Code da placa"
          value={totals.viewsBySource.qr}
          previous={previousTotals.viewsBySource.qr}
        />
      </section>
      <Section title="Origem das visitas">
        <Sources totals={totals} />
      </Section>
      <Section title="Por anúncio">
        {report.rows.length === 0 ? (
          <p class="t2">
            Nenhum anúncio no ar nem visitado no período.{" "}
            <a href="/painel/imoveis">Ver os imóveis</a>
          </p>
        ) : (
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th scope="col">Anúncio</th>
                  <th scope="col" class="num">
                    Visualizações
                  </th>
                  <th scope="col" class="num">
                    WhatsApp
                  </th>
                  <th scope="col" class="num">
                    Contato a cada
                  </th>
                  <th scope="col">Atenção</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row) => (
                  <OfferRow row={row} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <p class="small t2">
        <Icon name="info" size={16} /> Cada abertura da página do anúncio conta uma visualização, e
        cada toque no botão do WhatsApp, um clique. Robôs de busca e a navegação de quem está com o
        painel aberto não contam. Os números diários dos últimos meses viram totais mensais.
      </p>
    </>
  );
}

/**
 * Tela Estatísticas (/painel/estatisticas, ADR-010, #154): totais do período e
 * comparação com o anterior, origem das visitas e tabela por anúncio com os
 * alertas. Todos os papéis entram; o corretor vê e soma só as ofertas dos
 * imóveis que mantém (managedPropertiesFilter).
 */
export const statsPanelRoutes: FastifyPluginAsyncTypebox<StatsPanelOptions> = async (
  app,
  { db, site },
) => {
  app.get("/", { schema: { querystring: Query } }, async (request, reply) => {
    const period = isStatsPeriod(request.query.periodo)
      ? request.query.periodo
      : DEFAULT_STATS_PERIOD;
    const now = new Date();
    // Sem tarefa agendada na hospedagem compartilhada: a consolidação dos dias
    // antigos roda aqui. Uma falha não impede a tela, que soma as duas tabelas.
    try {
      await rollupDailyStats(db, localDay(now));
    } catch (error) {
      request.log.warn({ err: error }, "Falha ao consolidar as estatísticas antigas.");
    }
    const actor = catalogActorOf(request);
    const [identity, report] = await Promise.all([
      site.identity(),
      loadStatsReport(db, { period, scope: managedPropertiesFilter(actor), now }),
    ]);
    const shell = panelShell(request, reply, identity.name);
    const html = (
      <PanelPage shell={shell} title="Estatísticas" current="estatisticas">
        <PanelHead title="Estatísticas" />
        <StatsContent report={report} scoped={isScoped(actor)} />
      </PanelPage>
    );
    return reply.type("text/html; charset=utf-8").send(await html);
  });
};
