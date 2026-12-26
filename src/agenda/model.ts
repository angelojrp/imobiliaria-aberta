import { MESSAGE_MAX, NAME_MAX, NAME_MIN } from "../contacts/model.js";
import { brasiliaToDate, isDay } from "./time.js";

export { addDays, brasiliaToDate, dateToBrasilia, isDay, weekStart } from "./time.js";

/**
 * Vocabulário da agenda de visitas (#169, protótipo P19). Os códigos (em
 * inglês) vão para o banco; os rótulos, para as telas e o calendário.
 */

/**
 * Situação da visita: horário pedido no site e à espera do corretor (#495),
 * aguardando a resposta do interessado, confirmada, feita (com o retorno) ou
 * cancelada. A pedida já ocupa o horário, mas nunca se confirma sozinha. A cancelada fica na lista da semana, mas sai da
 * contagem, do aviso de horário ocupado e da assinatura do calendário.
 */
export const VISIT_STATUSES = ["requested", "pending", "confirmed", "done", "canceled"] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

export const VISIT_STATUS_LABELS: Record<VisitStatus, string> = {
  requested: "A confirmar",
  pending: "Aguardando resposta",
  confirmed: "Confirmada",
  done: "Feita",
  canceled: "Cancelada",
};

export function isVisitStatus(value: string): value is VisitStatus {
  return (VISIT_STATUSES as readonly string[]).includes(value);
}

/** Durações que o corretor pode escolher (#495), em minutos. */
export const VISIT_DURATIONS = [30, 45, 60, 90, 120] as const;
/** Duração de quem não escolheu: a de toda visita antes da #495. */
export const DEFAULT_VISIT_MINUTES = 60;
/** A maior duração: nenhuma visita que começou antes disso ainda ocupa o horário. */
export const MAX_VISIT_MINUTES = 120;

/** Fim da visita: o bloco do calendário e a janela do aviso de horário ocupado. */
export function visitEnd(visit: { startsAt: Date; durationMinutes: number }): Date {
  return new Date(visit.startsAt.getTime() + visit.durationMinutes * 60 * 1000);
}

/** As duas visitas se sobrepõem? Uma que começa quando a outra termina, não. */
export function visitsOverlap(
  a: { startsAt: Date; durationMinutes: number },
  b: { startsAt: Date; durationMinutes: number },
): boolean {
  return a.startsAt < visitEnd(b) && b.startsAt < visitEnd(a);
}

/** Tamanho máximo do retorno da visita (texto livre, ADR-011 §1). */
export const FEEDBACK_MAX = MESSAGE_MAX;

/** Primeiro nome, o único que sai na assinatura do calendário (ADR-011 §6). */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? "";
}

/** Campos do formulário "Marcar visita" como chegaram, para devolver a tela com o que foi digitado. */
export interface VisitFormInput {
  /** Id do contato do site, ou vazio para o nome avulso. */
  contact: string;
  guestName: string;
  property: string;
  /** Usuário que faz a visita (só dono e assistente escolhem). */
  agent: string;
  day: string;
  time: string;
  sendInvite: boolean;
}

export type VisitFormErrors = Partial<
  Record<"contact" | "guestName" | "property" | "agent" | "day" | "time", string>
>;

/** Mensagens fixas do formulário: nada digitado é refletido nelas. */
export const VISIT_FORM_MESSAGES = {
  contact: "Escolha um pedido da lista ou deixe em branco e informe o nome.",
  guestName: `Informe o nome do interessado (de ${NAME_MIN} a ${NAME_MAX} letras).`,
  property: "Escolha um imóvel da lista.",
  agent: "Escolha quem faz a visita.",
  day: "Informe o dia da visita.",
  time: "Informe a hora, por exemplo 10:00.",
  feedback: `O retorno pode ter até ${FEEDBACK_MAX} caracteres.`,
} as const;

/** Visita conferida no formato, pronta para a checagem de acesso e a gravação. */
export interface VisitDraft {
  contactId: string | null;
  guestName: string | null;
  propertyId: string;
  agentUserId: string;
  startsAt: Date;
  sendInvite: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Confere o formato do formulário. Se o contato, o imóvel e o usuário existem e
 * o ator os vê, quem decide é a gravação (src/agenda/visits.ts).
 */
export function parseVisitForm(
  input: VisitFormInput,
): { ok: true; value: VisitDraft } | { ok: false; errors: VisitFormErrors } {
  const errors: VisitFormErrors = {};
  const contactId = input.contact.trim() || null;
  if (contactId !== null && !UUID.test(contactId)) errors.contact = VISIT_FORM_MESSAGES.contact;
  const name = input.guestName.trim().replace(/\s+/g, " ");
  if (contactId === null && ([...name].length < NAME_MIN || [...name].length > NAME_MAX)) {
    errors.guestName = VISIT_FORM_MESSAGES.guestName;
  }
  if (!UUID.test(input.property)) errors.property = VISIT_FORM_MESSAGES.property;
  if (!UUID.test(input.agent)) errors.agent = VISIT_FORM_MESSAGES.agent;
  if (!isDay(input.day)) errors.day = VISIT_FORM_MESSAGES.day;
  const startsAt = brasiliaToDate(input.day, input.time);
  if (!errors.day && !startsAt) errors.time = VISIT_FORM_MESSAGES.time;
  if (!startsAt || Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      contactId,
      guestName: contactId === null ? name : null,
      propertyId: input.property,
      agentUserId: input.agent,
      startsAt,
      sendInvite: input.sendInvite,
    },
  };
}
