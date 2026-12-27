import type { FastifyReply } from "fastify";
import { dateToBrasilia } from "../agenda/model.js";
import type { ContactSummary, MonthSummary } from "../contacts/contacts.js";
import {
  CONTACT_CHANNEL_LABELS,
  CONTACT_KIND_LABELS,
  CONTACT_STATUS_LABELS,
  CONTACT_STATUSES,
  type ContactKind,
  type ContactStatus,
  LOST_REASON_LABELS,
  LOST_REASONS,
  lostReasonLabel,
} from "../contacts/model.js";
import { stalledFor } from "../contacts/stalled.js";
import { plural } from "../pending/model.js";
import { CsrfField } from "./forms.js";
import { Icon, type IconName } from "./icons.js";
import { Layout } from "./layout.js";
import { Chip } from "./panel.js";
import { MoreLink, PENDING_LIMIT } from "./pending.js";

const dayFormat = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "America/Sao_Paulo",
});
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" });

/** Quando chegou: "agora", "há 25 min", "há 2 h", "ontem" ou "29/11" (horário de Brasília). */
export function whenText(date: Date, now: Date = new Date()): string {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  const today = dayKey.format(now);
  if (dayKey.format(date) === today) return `há ${Math.floor(minutes / 60)} h`;
  const yesterday = dayKey.format(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  if (dayKey.format(date) === yesterday) return "ontem";
  return dayFormat.format(date);
}

/** "chegou há 25 min", "chegou ontem" ou "chegou em 29/11". */
export function arrivedText(date: Date, now: Date): string {
  const when = whenText(date, now);
  return `chegou ${/^\d/.test(when) ? "em " : ""}${when}`;
}

const STATUS_CHIPS: Record<
  ContactStatus,
  { tone: "warn" | "brand" | "line" | "ok" | "err"; icon: IconName }
> = {
  new: { tone: "warn", icon: "clock" },
  talking: { tone: "brand", icon: "chat" },
  visit_scheduled: { tone: "brand", icon: "calendar" },
  proposal: { tone: "brand", icon: "tag" },
  closed: { tone: "ok", icon: "check-circle" },
  lost: { tone: "line", icon: "x-circle" },
};

/** Etapa do contato com ícone e texto (nunca só por cor). */
export function ContactStatusChip({ status }: { status: ContactStatus }): JSX.Element {
  const chip = STATUS_CHIPS[status];
  return (
    <Chip tone={chip.tone} icon={chip.icon}>
      <span safe>{CONTACT_STATUS_LABELS[status]}</span>
    </Chip>
  );
}

/** Marca "Parado há N dias" (#490); vazia enquanto o contato não passa do prazo. */
export function StalledChip({
  contact,
  now,
  stalledDays,
}: {
  contact: Pick<ContactSummary, "status" | "updatedAt">;
  now: Date;
  /** Prazo em dias escolhido pelo dono. */
  stalledDays: number;
}): JSX.Element {
  const days = stalledFor(contact, now, stalledDays);
  if (days === null) return "";
  return (
    <Chip tone="warn" icon="clock">
      <span safe>{`Parado há ${plural(days, "dia", "dias")}`}</span>
    </Chip>
  );
}

/** "Perdido: preço", para os cartões e as linhas da etapa Perdido. */
export function lostReasonText({
  lostReason,
  kind,
}: Pick<ContactSummary, "lostReason" | "kind">): string | null {
  return lostReason
    ? `Motivo: ${lostReasonLabel(lostReason, kind).toLocaleLowerCase("pt-BR")}`
    : null;
}

const weekdayFormat = new Intl.DateTimeFormat("pt-BR", {
  weekday: "long",
  timeZone: "America/Sao_Paulo",
});
const shortDay = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  timeZone: "America/Sao_Paulo",
});

/** "hoje", "amanhã", "quinta" (nos próximos 6 dias) ou "12/12", no horário de Brasília. */
export function visitDayText(startsAt: Date, now: Date): string {
  const day = (date: Date) => dateToBrasilia(date).day;
  const diff = Math.round(
    (Date.parse(`${day(startsAt)}T00:00:00Z`) - Date.parse(`${day(now)}T00:00:00Z`)) /
      (24 * 60 * 60 * 1000),
  );
  if (diff <= 0) return "hoje";
  if (diff === 1) return "amanhã";
  if (diff <= 6) return (weekdayFormat.format(startsAt).split("-")[0] ?? "").toLowerCase();
  return shortDay.format(startsAt);
}

/** "de hoje", "de amanhã", "de quinta" ou "do dia 12/12". */
function visitWhenText(day: string): string {
  return /^\d/.test(day) ? `do dia ${day}` : `de ${day}`;
}

/** Próximo passo de um contato de captação (#210): da resposta à conversão em imóvel. */
function ownerLeadStep(
  contact: Pick<ContactSummary, "status" | "createdAt">,
  now: Date,
): string | null {
  switch (contact.status) {
    case "new":
      return `Responder (${arrivedText(contact.createdAt, now)})`;
    case "talking":
      return "Combinar uma visita ao imóvel";
    case "visit_scheduled":
      return "Visitar o imóvel";
    case "proposal":
    case "closed":
      return "Converter em imóvel";
    case "lost":
      return null;
  }
}

/** Próximo passo sugerido de um contato (#170): uma frase curta, sem tarefa nem automação. */
export function nextStep(
  contact: Pick<ContactSummary, "kind" | "status" | "createdAt" | "offerAvailable" | "nextVisit">,
  now: Date,
): string | null {
  if (contact.kind === "owner") return ownerLeadStep(contact, now);
  switch (contact.status) {
    case "new":
      return `Responder (${arrivedText(contact.createdAt, now)})`;
    case "talking":
      return "Propor visita";
    case "visit_scheduled": {
      if (!contact.nextVisit) return "Registrar o retorno da visita";
      const day = visitDayText(contact.nextVisit.startsAt, now);
      const when = visitWhenText(day);
      return contact.nextVisit.confirmed ? `Fazer a visita ${when}` : `Confirmar visita ${when}`;
    }
    case "proposal":
      return "Levar proposta ao proprietário";
    case "closed":
      return contact.offerAvailable ? "Marcar a oferta como indisponível" : null;
    case "lost":
      return null;
  }
}

/** "Ana Souza · visita". */
export function contactTitle(contact: Pick<ContactSummary, "name" | "kind">): string {
  return `${contact.name} · ${CONTACT_KIND_LABELS[contact.kind]}`;
}

/**
 * Pendência "Contatos sem resposta" do início do painel (protótipo P14): a
 * contagem e quem espera há mais tempo, com o botão Responder. Some sem contato novo.
 */
export function NewContactsPending({
  total,
  items,
  now,
  stalledDays,
}: {
  total: number;
  items: ContactSummary[];
  now: Date;
  stalledDays: number;
}): JSX.Element {
  if (total === 0) return "";
  return (
    <section class="box stack pending" aria-labelledby="pendencia-contatos">
      <div class="pending-h">
        <h2 id="pendencia-contatos">Contatos sem resposta</h2>
        <span class="chip chip-err" safe>
          {String(total)}
        </span>
      </div>
      <ul class="pending-list">
        {items.map((contact) => (
          <li class="pending-item">
            <span class="stack pending-text">
              <b safe>{contactTitle(contact)}</b>
              <span class="small t2" safe>
                {`${contact.propertyTitle} · ${whenText(contact.createdAt, now)}`}
              </span>
              <span class="row">
                <StalledChip contact={contact} now={now} stalledDays={stalledDays} />
              </span>
            </span>
            <a class="btn btn-secondary btn-sm" href={`/painel/contatos/${contact.id}`}>
              Responder
            </a>
          </li>
        ))}
      </ul>
      {total > items.length ? (
        <a class="small pending-more" href="/painel/contatos">
          <span safe>{`Ver os ${total} contatos novos`}</span>
          <Icon name="chevron-right" size={16} />
        </a>
      ) : (
        ""
      )}
    </section>
  );
}

/**
 * Pendência "Contatos parados" do início do painel (#490): os já respondidos
 * sem alteração há mais tempo. Os novos ficam em "Contatos sem resposta".
 */
export function StalledContactsPending({
  items,
  now,
  stalledDays,
  all = false,
}: {
  items: ContactSummary[];
  now: Date;
  stalledDays: number;
  /** Mostra todos, sem o limite. */
  all?: boolean;
}): JSX.Element {
  if (items.length === 0) return "";
  const shown = all ? items : items.slice(0, PENDING_LIMIT);
  return (
    <section class="box stack pending" id="contatos-parados" aria-labelledby="pendencia-parados">
      <div class="pending-h">
        <h2 id="pendencia-parados">Contatos parados</h2>
        <span class="chip chip-warn" safe>
          {String(items.length)}
        </span>
      </div>
      <ul class="pending-list">
        {shown.map((contact) => (
          <li class="pending-item">
            <span class="stack pending-text">
              <b safe>{contactTitle(contact)}</b>
              <span class="small t2" safe>
                {`${contact.propertyTitle} · ${contact.assignedName ?? "Número da imobiliária"}`}
              </span>
              <span class="row">
                <StalledChip contact={contact} now={now} stalledDays={stalledDays} />
              </span>
            </span>
            <a
              class="btn btn-secondary btn-sm"
              href={`/painel/contatos/${contact.id}`}
              aria-label={`Ver o contato: ${contactTitle(contact)}`}
            >
              Ver contato
            </a>
          </li>
        ))}
      </ul>
      {shown.length < items.length ? (
        <MoreLink
          href={`/painel?ver=${STALLED_PENDING}#${STALLED_PENDING}`}
          count={items.length - shown.length}
          label="contatos parados"
        />
      ) : (
        ""
      )}
    </section>
  );
}

/** Valor de `?ver=` no Início e âncora do bloco dos contatos parados. */
export const STALLED_PENDING = "contatos-parados";

/** "4 por preço": o motivo mais comum da perda no mês, ou null sem perdidos. */
export function topReasonText(summary: MonthSummary): string | null {
  if (!summary.topReason) return null;
  const reason = LOST_REASON_LABELS[summary.topReason.reason].toLocaleLowerCase("pt-BR");
  return `${summary.topReason.count} por ${reason}`;
}

/** "Site 5 · Telefone 2": como chegaram os contatos do mês (#488), ou null sem nenhum. */
export function channelsText({ byChannel }: Pick<MonthSummary, "byChannel">): string | null {
  if (byChannel.length === 0) return null;
  return byChannel
    .map(({ channel, count }) => `${CONTACT_CHANNEL_LABELS[channel]} ${count}`)
    .join(" · ");
}

/** Resumo do mês no topo de Contatos: chegaram (e como), fechados, perdidos e o motivo mais comum. */
export function MonthSummaryBox({ summary }: { summary: MonthSummary }): JSX.Element {
  const top = topReasonText(summary);
  const channels = channelsText(summary);
  return (
    <section class="box month-summary" aria-labelledby="resumo-mes">
      <h2 id="resumo-mes" class="month-h">
        Resumo do mês
      </h2>
      <dl class="month-grid">
        <div>
          <dt>Contatos</dt>
          <dd class="num" safe>
            {String(summary.total)}
          </dd>
        </div>
        <div>
          <dt>Fechados</dt>
          <dd class="num" safe>
            {String(summary.closed)}
          </dd>
        </div>
        <div>
          <dt>Perdidos</dt>
          <dd class="num" safe>
            {String(summary.lost)}
          </dd>
          {top ? (
            <dd class="small t2" safe>
              {top}
            </dd>
          ) : (
            ""
          )}
        </div>
      </dl>
      {channels ? (
        <p class="small t2" safe>
          {`Como chegaram: ${channels}`}
        </p>
      ) : (
        ""
      )}
    </section>
  );
}

/** Aba da lista de cada etapa, no `?situacao=` da URL. */
export const STAGE_TABS: Record<ContactStatus, string> = {
  new: "novos",
  talking: "conversa",
  visit_scheduled: "visita",
  proposal: "proposta",
  closed: "fechados",
  lost: "perdidos",
};

/** Mensagens fixas da mudança de etapa. */
export const STAGE_FORM_MESSAGES = {
  stage: "Escolha uma das etapas.",
  reason: "Escolha o motivo da perda.",
} as const;

interface StageActionProps {
  /** Endereço do contato no painel, sem barra no fim. */
  url: string;
  csrf: string;
  /** Para onde voltar depois de salvar; só o valor fixo "etapas" é aceito. */
  back?: "etapas" | undefined;
}

/**
 * As seis etapas em botões (#274): um toque muda a etapa, sem JavaScript. Só
 * "Perdido" abre outra página, porque pede o motivo.
 */
export function StageButtons({
  url,
  csrf,
  status,
  back,
}: StageActionProps & { status: ContactStatus }): JSX.Element {
  return (
    <form class="stages" method="post" action={`${url}/etapa`} aria-label="Mudar etapa">
      <CsrfField token={csrf} />
      {back ? <input type="hidden" name="voltar" value={back} /> : ""}
      {CONTACT_STATUSES.map((item) =>
        item === "lost" ? (
          <a
            class="stage"
            href={`${url}/etapa?etapa=lost${back ? `&voltar=${back}` : ""}`}
            aria-current={item === status ? "step" : undefined}
            safe
          >
            {CONTACT_STATUS_LABELS[item]}
          </a>
        ) : item === status ? (
          <span class="stage" aria-current="step" safe>
            {CONTACT_STATUS_LABELS[item]}
          </span>
        ) : (
          <button class="stage" type="submit" name="etapa" value={item} safe>
            {CONTACT_STATUS_LABELS[item]}
          </button>
        ),
      )}
    </form>
  );
}

/** Motivo da perda, um botão para cada: escolher já marca o contato como perdido. */
export function LostReasonButtons({
  url,
  csrf,
  kind,
  back,
}: StageActionProps & { kind: ContactKind }): JSX.Element {
  return (
    <form
      class="stages stages-list"
      method="post"
      action={`${url}/etapa`}
      aria-label="Motivo da perda"
    >
      <CsrfField token={csrf} />
      <input type="hidden" name="etapa" value="lost" />
      {back ? <input type="hidden" name="voltar" value={back} /> : ""}
      {LOST_REASONS.map((reason) => (
        <button class="stage" type="submit" name="motivo" value={reason} safe>
          {lostReasonLabel(reason, kind)}
        </button>
      ))}
    </form>
  );
}

/**
 * Página de passagem para o WhatsApp, depois do POST que registra a resposta
 * (#274). Como em external-redirect.tsx, o cabeçalho Refresh abre a conversa
 * fora do formulário, porque o `form-action` da CSP é só 'self'.
 */
export async function sendWhatsappPassage(
  reply: FastifyReply,
  { url, back }: { url: string; back: string },
) {
  const html = await (
    <Layout title="Abrindo o WhatsApp">
      <main class="auth">
        <div class="box auth-card stack">
          <h1>Abrindo o WhatsApp</h1>
          <p class="small t2">Se a conversa não abrir sozinha, use o botão.</p>
          <a class="btn btn-primary btn-block" href={url} rel="noopener noreferrer">
            <Icon name="chat" />
            Abrir a conversa
          </a>
          <a class="btn btn-secondary btn-block" href={back}>
            Voltar ao contato
          </a>
        </div>
      </main>
    </Layout>
  );
  return reply.header("refresh", `0;url=${url}`).type("text/html; charset=utf-8").send(html);
}

/**
 * Quadro por etapa (#170): uma coluna por etapa, com a contagem, e um cartão
 * por contato com o próximo passo. "Mudar etapa" é um link para a página do
 * formulário (teclado, sem JavaScript); assets/etapas.js acrescenta o arrastar.
 */
export function StageBoard({
  columns,
  totals,
  csrf,
  now,
  stalledDays,
}: {
  columns: Record<ContactStatus, ContactSummary[]>;
  totals: Record<ContactStatus, number>;
  csrf: string;
  now: Date;
  stalledDays: number;
}): JSX.Element {
  return (
    <div class="board" data-board data-csrf={csrf}>
      <p class="small t2 board-help">
        Arraste um cartão para outra coluna ou use o botão &quot;Mudar etapa&quot; do cartão.
      </p>
      <p class="sr-only" role="status" aria-live="polite" data-board-status />
      <div class="board-cols">
        {CONTACT_STATUSES.map((status) => {
          const cards = columns[status];
          return (
            <section class="board-col" data-stage={status} aria-labelledby={`col-${status}`}>
              <h2 class="board-h" id={`col-${status}`}>
                <span safe>{CONTACT_STATUS_LABELS[status]}</span>
                <span class="n" safe>
                  {String(totals[status])}
                </span>
              </h2>
              <ul class="board-list">
                {cards.map((contact) => {
                  const step = nextStep(contact, now);
                  const reason = lostReasonText(contact);
                  return (
                    <li class="board-card" data-contact={contact.id} data-status={contact.status}>
                      <a class="lead-name" href={`/painel/contatos/${contact.id}`} safe>
                        {contactTitle(contact)}
                      </a>
                      <span class="small t2" safe>
                        {contact.propertyTitle}
                      </span>
                      <StalledChip contact={contact} now={now} stalledDays={stalledDays} />
                      {step ? (
                        <span class="board-step small" safe>
                          {step}
                        </span>
                      ) : (
                        ""
                      )}
                      {reason ? (
                        <span class="small t2" safe>
                          {reason}
                        </span>
                      ) : (
                        ""
                      )}
                      <a
                        class="btn btn-secondary btn-sm"
                        href={`/painel/contatos/${contact.id}/etapa?voltar=etapas`}
                        aria-label={`Mudar etapa de ${contact.name}`}
                      >
                        Mudar etapa
                      </a>
                    </li>
                  );
                })}
              </ul>
              {totals[status] > cards.length ? (
                <a class="small" href={`/painel/contatos?situacao=${STAGE_TABS[status]}`} safe>
                  {`Ver os ${totals[status]} na lista`}
                </a>
              ) : (
                ""
              )}
              {cards.length === 0 ? <p class="small t2 board-empty">Nenhum contato.</p> : ""}
            </section>
          );
        })}
      </div>
    </div>
  );
}
