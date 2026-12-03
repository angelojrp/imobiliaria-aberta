import {
  addDays,
  dateToBrasilia,
  VISIT_STATUS_LABELS,
  type VisitFormErrors,
  type VisitFormInput,
  type VisitStatus,
} from "../agenda/model.js";
import type { AgentChoice, PropertyChoice, VisitConflict, VisitSummary } from "../agenda/visits.js";
import { CONTACT_KIND_LABELS, type ContactKind } from "../contacts/model.js";
import { CsrfField } from "./forms.js";
import { Icon, type IconName } from "./icons.js";
import { Chip } from "./panel.js";

/**
 * Telas da agenda de visitas (#169, protótipo P19): a semana agrupada por dia,
 * a situação de cada visita e o formulário "Marcar visita", que também remarca.
 */

const STATUS_CHIPS: Record<
  VisitStatus,
  { tone: "warn" | "ok" | "brand" | "line"; icon: IconName }
> = {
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

const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

/** "30/11" a partir do dia "2026-11-30". */
export function shortDay(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

/** "Hoje · quarta, 02/12", "Ontem · terça, 01/12" ou "Quinta, 03/12". */
export function dayLabel(day: string, today: string): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, date)).getUTCDay()] ?? "";
  const text = `${weekday}, ${shortDay(day)}`;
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

/** As visitas da semana, agrupadas por dia (só os dias com visita). */
export function WeekList({
  visits,
  today,
}: {
  visits: VisitSummary[];
  today: string;
}): JSX.Element {
  if (visits.length === 0) {
    return (
      <div class="empty">
        <span class="ic">
          <Icon name="calendar" size={28} />
        </span>
        <h2>Nenhuma visita nesta semana.</h2>
        <p>Marque uma visita para um pedido do site ou para quem chamou por outro canal.</p>
      </div>
    );
  }
  const days = new Map<string, VisitSummary[]>();
  for (const visit of visits) {
    const { day } = dateToBrasilia(visit.startsAt);
    days.set(day, [...(days.get(day) ?? []), visit]);
  }
  return (
    <section class="box visit-week" aria-label="Visitas da semana">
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
    </section>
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
  errors?: VisitFormErrors | undefined;
  /** Horário ocupado: o aviso e o botão "Salvar mesmo assim". */
  conflict?: { text: string } | undefined;
  contacts: ContactChoice[];
  properties: PropertyChoice[];
  /** Quem pode fazer a visita; null: o corretor, que marca só para si. */
  agents: AgentChoice[] | null;
  /** Na remarcação de uma visita de contato: o nome, que não muda aqui. */
  fixedName?: string | undefined;
}

/**
 * Formulário "Marcar visita" (e "Remarcar"): interessado (um pedido do site ou
 * um nome avulso), imóvel, quem faz, dia, hora e o convite ao interessado. Sem
 * JavaScript; o aviso de horário ocupado volta a tela com "Salvar mesmo assim".
 */
export function VisitForm(props: VisitFormProps): JSX.Element {
  const { values, errors = {}, mode } = props;
  const prefix = mode === "create" ? "nova" : "remarcar";
  const invalid = (key: keyof VisitFormErrors) => (errors[key] ? "true" : undefined);
  const described = (key: keyof VisitFormErrors) =>
    errors[key] ? `${prefix}-${key}-erro` : undefined;
  return (
    <form class="stack visit-form" method="post" action={props.action} novalidate>
      <CsrfField token={props.csrf} />
      {mode === "create" ? (
        <>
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
            >
              <option value="" selected={values.contact === ""}>
                Outra pessoa (informe o nome abaixo)
              </option>
              {props.contacts.map((contact) => (
                <option value={contact.id} selected={values.contact === contact.id} safe>
                  {contactChoiceLabel(contact)}
                </option>
              ))}
            </select>
            <FieldError id={`${prefix}-contact-erro`} message={errors.contact} />
          </div>
          <div class="field">
            <label class="label" for={`${prefix}-nome`}>
              Nome, se não for um pedido do site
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
            />
            <span class="hint" id={`${prefix}-nome-dica`}>
              Quem pediu a visita pelo WhatsApp ou pelo telefone. Só o nome: o sistema apaga 6 meses
              depois da visita.
            </span>
            <FieldError id={`${prefix}-guestName-erro`} message={errors.guestName} />
          </div>
        </>
      ) : props.fixedName !== undefined ? (
        <p class="small t2">
          <span>Interessado: </span>
          <b safe>{props.fixedName}</b>
        </p>
      ) : (
        <div class="field">
          <label class="label" for={`${prefix}-nome`}>
            Nome do interessado
          </label>
          <input
            class="input"
            id={`${prefix}-nome`}
            name="nome"
            maxlength="120"
            autocomplete="off"
            value={values.guestName}
            aria-invalid={invalid("guestName")}
            aria-describedby={described("guestName")}
          />
          <FieldError id={`${prefix}-guestName-erro`} message={errors.guestName} />
        </div>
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
          />
          <FieldError id={`${prefix}-time-erro`} message={errors.time} />
        </div>
      </div>
      {props.conflict ? (
        <div class="alert alert-err" role="alert" id={`${prefix}-ocupado`}>
          <Icon name="alert" />
          <span safe>{props.conflict.text}</span>
        </div>
      ) : (
        ""
      )}
      <label class="check">
        <input type="checkbox" name="convite" value="1" checked={values.sendInvite} />
        <span>Enviar ao interessado a confirmação com o convite de agenda</span>
      </label>
      <p class="hint">
        O convite sai só para um pedido do site que deixou e-mail, com o dia, a hora, o imóvel e a
        localização que o anúncio mostra.
      </p>
      <div class="row">
        <button class="btn btn-primary" type="submit">
          {mode === "create" ? "Salvar visita" : "Salvar remarcação"}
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

/** Texto do aviso de horário ocupado. */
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
