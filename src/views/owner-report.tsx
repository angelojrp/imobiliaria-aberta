import { dateToBrasilia } from "../agenda/model.js";
import type { OwnerReport } from "../owners/report.js";
import { dayText } from "./owner.js";

const numberFormat = new Intl.NumberFormat("pt-BR");

function formatNumber(value: number): string {
  return numberFormat.format(value);
}

/** Instante → dia de Brasília "DD/MM/AAAA". */
export function brasiliaDayText(date: Date): string {
  return dayText(dateToBrasilia(date).day);
}

/** "2026-11-28" → "28/11". */
function shortDay(day: string): string {
  const [, month, date] = day.split("-");
  return `${date}/${month}`;
}

function Kpi({ value, label }: { value: number; label: string }): JSX.Element {
  return (
    <div class="box stat">
      <b class="num" safe>
        {formatNumber(value)}
      </b>
      <span class="small t2" safe>
        {label}
      </span>
    </div>
  );
}

function Sources({ report }: { report: OwnerReport }): JSX.Element {
  if (report.views === 0) return <p class="t2">Nenhuma visualização no período.</p>;
  const max = Math.max(...report.sources.map((source) => source.views));
  return (
    <ul class="bars">
      {report.sources.map((source) => (
        <li>
          <span class="bar-label">
            <span safe>{source.label}</span>
            <b class="num" safe>
              {formatNumber(source.views)}
            </b>
          </span>
          <meter
            class="bar"
            min="0"
            max={String(max)}
            value={String(source.views)}
            aria-hidden="true"
          ></meter>
        </li>
      ))}
    </ul>
  );
}

/**
 * Relatório do anúncio para o proprietário (#177, protótipo P16): o imóvel, a
 * referência e a data do anúncio, quatro números, as origens em barras e as
 * datas em que a disponibilidade foi confirmada. Só contagens (ADR-011 §2).
 */
export function OwnerReportContent({
  report,
  expiresAt,
}: {
  report: OwnerReport;
  expiresAt: Date;
}): JSX.Element {
  const listed = report.listedSince
    ? `anunciado desde ${brasiliaDayText(report.listedSince)}`
    : "fora do ar no momento";
  return (
    <div class="wrap page-body stack owner-report">
      <header class="stack">
        <p class="eyebrow">Relatório para o proprietário · últimos 30 dias</p>
        <h1 safe>{report.title}</h1>
        <p class="t2" safe>
          {`Cód. ${report.code} · ${listed}`}
        </p>
        <p class="small t2" safe>
          {`De ${dayText(report.range.start)} a ${dayText(report.range.end)}.`}
        </p>
      </header>
      <section class="stats report-kpis" aria-label="Números do período">
        <Kpi value={report.views} label="visualizações" />
        <Kpi value={report.whatsappClicks} label="cliques no WhatsApp" />
        <Kpi value={report.visitRequests} label="pedidos de visita" />
        <Kpi value={report.doneVisits} label="visitas feitas" />
      </section>
      <section class="box stack" aria-labelledby="relatorio-origens">
        <h2 id="relatorio-origens">De onde vieram as visitas</h2>
        <Sources report={report} />
      </section>
      <section class="box stack" aria-labelledby="relatorio-disponibilidade">
        <h2 id="relatorio-disponibilidade">Disponibilidade confirmada</h2>
        {report.confirmedDays.length > 0 ? (
          <p safe>{report.confirmedDays.map(shortDay).join(" · ")}</p>
        ) : (
          <p class="t2">Nenhuma confirmação no período.</p>
        )}
      </section>
      <p class="small t2" safe>
        {`Este link é privado e vale até ${brasiliaDayText(expiresAt)}. Não mostra dados de interessados.`}
      </p>
    </div>
  );
}
