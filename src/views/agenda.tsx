import {
  addDays,
  dateToBrasilia,
  VISIT_STATUS_LABELS,
  type VisitFormErrors,
  type VisitFormInput,
  type VisitStatus,
} from "../agenda/model.js";
import { shortDay, weekdayName, weekdayOf } from "../agenda/time.js";
import type { AgentChoice, PropertyChoice, VisitConflict, VisitSummary } from "../agenda/visits.js";
import { CONTACT_KIND_LABELS, type ContactKind } from "../contacts/model.js";
import {
  fillMessage,
  type MessageContext,
  messageFor,
  type Sender,
} from "../messages/templates.js";
import { monthsLabel } from "../terms/model.js";
import { CsrfField } from "./forms.js";
import { Icon, type IconName } from "./icons.js";
import { Chip } from "./panel.js";

/**
 * Telas da agenda de visitas (#169, protótipo P19): os dias com visita, a
 * situação de cada uma e o formulário "Marcar visita", que também remarca.
 */

const STATUS_CHIPS: Record<
  VisitStatus,
  { tone: "warn" | "ok" | "brand" | "line"; icon: IconName }
> = {
  requested: { tone: "warn", icon: "alert" },
  pending: { tone: "warn", icon: "clock" },
  confirmed: { tone: "ok", icon: "check" },
  done: { tone: "brand", icon: "check-circle" },
  canceled: { tone: "line", icon: "x-circle" },
};

/** Situação da visita com ícone e texto (nunca só por cor). */
export function VisitStatusChip({ status }: { status: VisitStatus }): JSX.Element {
  const chip = STATUS_CHIPS[status];
  return (
    <Chip tone={chip.tone} icon={chip.icon}>
      <span safe>{VISIT_STATUS_LABELS[status]}</span>
    </Chip>
  );
}

/** "Hoje · quarta, 02/12", "Ontem · terça, 01/12" ou "Quinta, 03/12". */
export function dayLabel(day: string, today: string): string {
  const text = `${weekdayName(weekdayOf(day))}, ${shortDay(day)}`;
  const prefix =
    day === today
      ? "Hoje"
      : day === addDays(today, -1)
        ? "Ontem"
        : day === addDays(today, 1)
          ? "Amanhã"
          : "";
  if (prefix) return `${prefix} · ${text}`;
  return text.charAt(0).toLocaleUpperCase("pt-BR") + text.slice(1);
}

/** Nome do interessado na agenda; o apagado aparece como tal. */
export function visitName(visit: Pick<VisitSummary, "name">): string {
  return visit.name ?? "Nome apagado";
}

/** "Ana Souza · com Davi Reis". */
export function visitWho(visit: Pick<VisitSummary, "name" | "agentName">): string {
  return `${visitName(visit)} · com ${visit.agentName ?? "corretor removido"}`;
}

/** "dia 10/12 às 10:00". */
export function visitWhen(startsAt: Date): string {
  const when = dateToBrasilia(startsAt);
  return `dia ${shortDay(when.day)} às ${when.time}`;
}

/** Aviso de cancelamento: não é um dos modelos que se editam. */
const CANCELED_VISIT =
  'Olá[, {nome}]! Aqui é[ {corretor},] de {imobiliaria}. A visita[ ao imóvel "{titulo}"][ do dia {dia}][ às {hora}] foi cancelada. Quer marcar outro dia?';

/** Mensagem pronta do WhatsApp para o interessado, conforme a situação e se a visita já passou. */
export function visitMessage(
  visit: Pick<VisitSummary, "status" | "startsAt">,
  sender: Sender,
  context: Omit<MessageContext, "visitAt">,
  now: Date,
): string {
  const full = { ...context, visitAt: visit.startsAt };
  const ahead = visit.startsAt > now;
  if (visit.status === "canceled") {
    return ahead
      ? fillMessage(CANCELED_VISIT, sender.name, full)
      : messageFor(sender, "follow_up", full);
  }
  // O pedido do site que passou sem resposta (#495) não foi uma visita: retoma a conversa.
  if (visit.status === "requested" && !ahead) return messageFor(sender, "follow_up", full);
  const before = ahead && visit.status !== "done";
  return messageFor(sender, before ? "visit_confirmation" : "after_visit", full);
}

/** "3 visitas", sem contar as canceladas. */
export function visitCount(visits: VisitSummary[]): string {
  const total = visits.filter((visit) => visit.status !== "canceled").length;
  return `${total} ${total === 1 ? "visita" : "visitas"}`;
}

/** Visitas agrupadas por dia (só os dias com visita). */
function VisitDays({ visits, today }: { visits: VisitSummary[]; today: string }): JSX.Element {
  const days = new Map<string, VisitSummary[]>();
  for (const visit of visits) {
    const { day } = dateToBrasilia(visit.startsAt);
    days.set(day, [...(days.get(day) ?? []), visit]);
  }
  return (
    <>
      {[...days.entries()].map(([day, items]) => (
        <div class="visit-day">
          <h2 class="visit-day-h" safe>
            {dayLabel(day, today)}
          </h2>
          <ul class="visit-list">
            {items.map((visit) => (
              <li class="visit-row" data-status={visit.status}>
                <span class="visit-time num" safe>
                  {dateToBrasilia(visit.startsAt).time}
                </span>
                <span class="stack visit-main">
                  <a class="visit-title" href={`/painel/agenda/${visit.id}`} safe>
                    {visit.propertyTitle}
                  </a>
                  <span class="small t2" safe>
                    {visitWho(visit)}
                  </span>
                </span>
                <span class="visit-status">
                  <VisitStatusChip status={visit.status} />
                  {visit.status === "done" && visit.feedback === null && visit.name !== null ? (
                    <a class="small" href={`/painel/agenda/${visit.id}#retorno`}>
                      Registrar retorno
                    </a>
                  ) : (
                    ""
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

/**
 * Sete dias de visitas. Na agenda de hoje, os dias anteriores (`past`) vêm
 * recolhidos acima, para a tela começar no que falta fazer (#274).
 */
export function VisitPeriod({
  visits,
  past,
  openPast,
  today,
}: {
  visits: VisitSummary[];
  /** Visitas dos 7 dias anteriores; null fora da agenda de hoje. */
  past: VisitSummary[] | null;
  openPast: boolean;
  today: string;
}): JSX.Element {
  return (
    <>
      {past && past.length > 0 ? (
        <details class="box visit-week visit-past" open={openPast}>
          <summary>
            <span>Últimos 7 dias</span>
            <span class="small t2" safe>
              {visitCount(past)}
            </span>
            <Icon name="chevron-down" size={18} />
          </summary>
          <VisitDays visits={past} today={today} />
        </details>
      ) : past ? (
        <p class="small t2">Últimos 7 dias: nenhuma visita.</p>
      ) : (
        ""
      )}
      {visits.length === 0 ? (
        <div class="empty">
          <span class="ic">
            <Icon name="calendar" size={28} />
          </span>
          <h2>{past ? "Nenhuma visita nos próximos 7 dias." : "Nenhuma visita nestes dias."}</h2>
        </div>
      ) : (
        <section class="box visit-week" aria-label="Visitas">
          <VisitDays visits={visits} today={today} />
        </section>
      )}
    </>
  );
}

function FieldError({ id, message }: { id: string; message: string | undefined }): JSX.Element {
  if (!message) return "";
  return (
    <span class="err-msg" id={id}>
      <Icon name="alert" size={18} />
      <span safe>{message}</span>
    </span>
  );
}

/** Pedido aberto oferecido como interessado. */
export interface ContactChoice {
  id: string;
  name: string;
  kind: ContactKind;
}

/** "Ana Souza · pedido de visita". */
export function contactChoiceLabel(contact: ContactChoice): string {
  return `${contact.name} · pedido de ${CONTACT_KIND_LABELS[contact.kind]}`;
}

export interface VisitFormProps {
  action: string;
  csrf: string;
  /** "create": escolhe o interessado; "edit": remarca a visita que já existe. */
  mode: "create" | "edit";
  values: VisitFormInput;
  /** Horário da visita que está sendo remarcada: se mudar até o envio, nada é gravado. */
  shownStart?: Date;
  errors?: VisitFormErrors | undefined;
  /** Horário ocupado: o aviso e o botão "Salvar mesmo assim". */
  conflict?: { text: string } | undefined;
  contacts: ContactChoice[];
  properties: PropertyChoice[];
  /** Quem pode fazer a visita; null: o corretor, que marca só para si. */
  agents: AgentChoice[] | null;
  /** Interessado que não muda nesta tela: na remarcação ou vindo do contato. */
  fixedName?: string | undefined;
  /** O convite por e-mail pode sair: o interessado é ou pode ser um pedido com e-mail. */
  canInvite: boolean;
  /** Meses até o nome avulso ser apagado, depois da data da visita. */
  retentionMonths: number;
  /** Outro horário para o pedido do site (#495): o interessado ainda precisa aceitar. */
  proposal?: boolean;
}

/**
 * Formulário "Marcar visita" (e "Remarcar"): interessado (um pedido do site ou
 * um nome avulso), imóvel, quem faz, dia, hora e o convite ao interessado. Sem
 * JavaScript; o aviso de horário ocupado volta a tela com "Salvar mesmo assim".
 */
export function VisitForm(props: VisitFormProps): JSX.Element {
  const { values, errors = {}, mode } = props;
  const prefix = mode === "create" ? "nova" : "remarcar";
  // O primeiro campo com erro recebe o foco: a tela volta nele, e não no topo.
  const first = (["contact", "guestName", "property", "agent", "day", "time"] as const).find(
    (key) => errors[key],
  );
  const focus = (key: keyof VisitFormErrors) => key === first;
  const invalid = (key: keyof VisitFormErrors) => (errors[key] ? "true" : undefined);
  const described = (key: keyof VisitFormErrors) =>
    errors[key] ? `${prefix}-${key}-erro` : undefined;
  return (
    <form class="stack visit-form" method="post" action={props.action} novalidate>
      <CsrfField token={props.csrf} />
      {props.shownStart ? (
        <input type="hidden" name="inicio" value={props.shownStart.toISOString()} />
      ) : (
        ""
      )}
      {props.conflict ? (
        <div class="alert alert-err" role="alert" id={`${prefix}-ocupado`}>
          <Icon name="alert" />
          <span safe>{props.conflict.text}</span>
        </div>
      ) : (
        ""
      )}
      {props.fixedName !== undefined ? (
        <p>
          <span class="t2">Interessado: </span>
          <b safe>{props.fixedName}</b>
          {mode === "create" ? (
            <>
              <input type="hidden" name="contato" value={values.contact} />
              <input type="hidden" name="fixo" value="1" />{" "}
              <a class="small" href="/painel/agenda/nova">
                Trocar
              </a>
            </>
          ) : (
            ""
          )}
        </p>
      ) : (
        <>
          {props.contacts.length > 0 ? (
            <div class="field">
              <label class="label" for={`${prefix}-contato`}>
                Interessado
              </label>
              <select
                class="select"
                id={`${prefix}-contato`}
                name="contato"
                aria-invalid={invalid("contact")}
                aria-describedby={described("contact")}
                autofocus={focus("contact")}
              >
                <option value="" selected={values.contact === ""}>
                  Outra pessoa
                </option>
                {props.contacts.map((contact) => (
                  <option value={contact.id} selected={values.contact === contact.id} safe>
                    {contactChoiceLabel(contact)}
                  </option>
                ))}
              </select>
              <FieldError id={`${prefix}-contact-erro`} message={errors.contact} />
            </div>
          ) : (
            ""
          )}
          <div class="field">
            <label class="label" for={`${prefix}-nome`}>
              {props.contacts.length > 0 ? "Nome, se for outra pessoa" : "Nome do interessado"}
            </label>
            <input
              class="input"
              id={`${prefix}-nome`}
              name="nome"
              maxlength="120"
              autocomplete="off"
              value={values.guestName}
              aria-invalid={invalid("guestName")}
              aria-describedby={described("guestName") ?? `${prefix}-nome-dica`}
              autofocus={focus("guestName")}
            />
            <span class="hint" id={`${prefix}-nome-dica`} safe>
              {`Só o nome. O sistema o apaga ${monthsLabel(props.retentionMonths)} depois da visita.`}
            </span>
            <FieldError id={`${prefix}-guestName-erro`} message={errors.guestName} />
          </div>
        </>
      )}
      <div class="field">
        <label class="label" for={`${prefix}-imovel`}>
          Imóvel
        </label>
        <select
          class="select"
          id={`${prefix}-imovel`}
          name="imovel"
          aria-invalid={invalid("property")}
          aria-describedby={described("property")}
          autofocus={focus("property")}
        >
          {values.property === "" ? <option value="">Escolha o imóvel</option> : ""}
          {props.properties.map((property) => (
            <option value={property.id} selected={values.property === property.id} safe>
              {property.title}
            </option>
          ))}
        </select>
        <FieldError id={`${prefix}-property-erro`} message={errors.property} />
      </div>
      {props.agents ? (
        <div class="field">
          <label class="label" for={`${prefix}-corretor`}>
            Quem faz a visita
          </label>
          <select
            class="select"
            id={`${prefix}-corretor`}
            name="corretor"
            aria-invalid={invalid("agent")}
            aria-describedby={described("agent")}
            autofocus={focus("agent")}
          >
            {props.agents.map((agent) => (
              <option value={agent.id} selected={values.agent === agent.id} safe>
                {agent.name}
              </option>
            ))}
          </select>
          <FieldError id={`${prefix}-agent-erro`} message={errors.agent} />
        </div>
      ) : (
        ""
      )}
      <div class="visit-when">
        <div class="field">
          <label class="label" for={`${prefix}-dia`}>
            Dia
          </label>
          <input
            class="input"
            type="date"
            id={`${prefix}-dia`}
            name="dia"
            value={values.day}
            aria-invalid={invalid("day") ?? (props.conflict ? "true" : undefined)}
            aria-describedby={described("day")}
            autofocus={focus("day")}
          />
          <FieldError id={`${prefix}-day-erro`} message={errors.day} />
        </div>
        <div class="field">
          <label class="label" for={`${prefix}-hora`}>
            Hora
          </label>
          <input
            class="input"
            type="time"
            id={`${prefix}-hora`}
            name="hora"
            value={values.time}
            aria-invalid={invalid("time") ?? (props.conflict ? "true" : undefined)}
            aria-describedby={
              described("time") ?? (props.conflict ? `${prefix}-ocupado` : undefined)
            }
            autofocus={focus("time")}
          />
          <FieldError id={`${prefix}-time-erro`} message={errors.time} />
        </div>
      </div>
      {props.canInvite ? (
        <label class="check">
          <input
            type="checkbox"
            name="convite"
            value="1"
            checked={values.sendInvite}
            aria-describedby={`${prefix}-convite-dica`}
          />
          <span>
            {props.proposal ? "Enviar a proposta por e-mail" : "Enviar o convite por e-mail"}
            <span class="hint" id={`${prefix}-convite-dica`}>
              {props.fixedName === undefined ? "Só para contato com e-mail. " : ""}
              Leva o dia, a hora e o local que o anúncio mostra.
            </span>
          </span>
        </label>
      ) : (
        ""
      )}
      <div class="row">
        <button class="btn btn-primary" type="submit">
          {mode === "create"
            ? "Salvar visita"
            : props.proposal
              ? "Propor horário"
              : "Salvar remarcação"}
        </button>
        {props.conflict ? (
          <button class="btn btn-secondary" type="submit" name="mesmo_assim" value="1">
            Salvar mesmo assim
          </button>
        ) : (
          ""
        )}
      </div>
    </form>
  );
}

/**
 * Texto do aviso de horário ocupado. Sem `conflict` (a visita que ocupa o
 * horário é de um imóvel que o ator não vê), o aviso não diz hora nem imóvel.
 */
export function conflictText(
  conflict: VisitConflict | null,
  own: boolean,
  agentName: string | null,
): string {
  const who = own ? "Você já tem" : `${agentName ?? "Quem faz a visita"} já tem`;
  if (!conflict) {
    return `${who} outra visita nesse horário. Escolha outro horário ou salve mesmo assim.`;
  }
  return `${who} visita às ${dateToBrasilia(conflict.startsAt).time} no imóvel ${conflict.propertyTitle}. Escolha outro horário ou salve mesmo assim.`;
}
