import { MESSAGE_MAX, NAME_MAX, NAME_MIN } from "../contacts/model.js";

/**
 * Vocabulário da agenda de visitas (#169, protótipo P19). Os códigos (em
 * inglês) vão para o banco; os rótulos, para as telas e o calendário.
 */

/**
 * Situação da visita: aguardando a resposta do interessado, confirmada, feita
 * (com o retorno) ou cancelada. A cancelada fica na lista da semana, mas sai da
 * contagem, do aviso de horário ocupado e da assinatura do calendário.
 */
export const VISIT_STATUSES = ["pending", "confirmed", "done", "canceled"] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

export const VISIT_STATUS_LABELS: Record<VisitStatus, string> = {
  pending: "Aguardando resposta",
  confirmed: "Confirmada",
  done: "Feita",
  canceled: "Cancelada",
};

export function isVisitStatus(value: string): value is VisitStatus {
  return (VISIT_STATUSES as readonly string[]).includes(value);
}

/** Toda visita dura uma hora: é o bloco do calendário e a janela do aviso de horário ocupado. */
export const VISIT_DURATION_MS = 60 * 60 * 1000;

/** Tamanho máximo do retorno da visita (texto livre, ADR-010 §1). */
export const FEEDBACK_MAX = MESSAGE_MAX;

/**
 * Diferença do horário de Brasília para o UTC. O Brasil não tem horário de
 * verão desde 2019; o dia e a hora digitados no painel são de Brasília.
 */
const BRASILIA_OFFSET_MS = -3 * 60 * 60 * 1000;

/** Dia e hora de Brasília ("2026-12-03", "10:00") para o instante em UTC, ou null se inválidos. */
export function brasiliaToDate(day: string, time: string): Date | null {
  const dayMatch = day.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const timeMatch = time.match(/^(\d{2}):(\d{2})$/);
  if (!dayMatch || !timeMatch) return null;
  const [year, month, date, hour, minute] = [
    Number(dayMatch[1]),
    Number(dayMatch[2]),
    Number(dayMatch[3]),
    Number(timeMatch[1]),
    Number(timeMatch[2]),
  ];
  if (hour > 23 || minute > 59) return null;
  const local = Date.UTC(year, month - 1, date, hour, minute);
  const check = new Date(local);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1) return null;
  if (check.getUTCDate() !== date) return null;
  return new Date(local - BRASILIA_OFFSET_MS);
}

/** O instante no horário de Brasília, como dia ("2026-12-03") e hora ("10:00"). */
export function dateToBrasilia(date: Date): { day: string; time: string } {
  const iso = new Date(date.getTime() + BRASILIA_OFFSET_MS).toISOString();
  return { day: iso.slice(0, 10), time: iso.slice(11, 16) };
}

/** Segunda-feira (dia de Brasília, "2026-11-30") da semana que contém o dia. */
export function weekStart(day: string): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const value = new Date(Date.UTC(year, month - 1, date));
  const weekday = (value.getUTCDay() + 6) % 7;
  value.setUTCDate(value.getUTCDate() - weekday);
  return value.toISOString().slice(0, 10);
}

/** O dia somado de `days` dias. */
export function addDays(day: string, days: number): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

/** Um dia de Brasília ("2026-12-03") válido? */
export function isDay(value: string): boolean {
  return brasiliaToDate(value, "00:00") !== null;
}

/** Primeiro nome, o único que sai na assinatura do calendário (ADR-010 §6). */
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
