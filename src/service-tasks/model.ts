import { brasiliaToDate, dateToBrasilia, isDay } from "../agenda/time.js";

/**
 * Regras das tarefas do atendimento (#499, ADR-011), sem banco: os registros a que
 * uma tarefa pertence, o formulário e quando ela está atrasada.
 */

/** A tarefa é de um contato, de uma ficha de cliente ou de um imóvel. */
export type TaskRecordKind = "contact" | "customer" | "property";
export interface TaskTarget {
  kind: TaskRecordKind;
  id: string;
}

/** Parâmetro de cada registro em `/painel/atendimento/tarefas/nova?contato=`. */
export const TASK_PARAMS = {
  contato: "contact",
  cliente: "customer",
  imovel: "property",
} as const satisfies Record<string, TaskRecordKind>;
export type TaskParam = keyof typeof TASK_PARAMS;

/** Âncora da preferência do lembrete em Minha conta. */
export const TASK_REMINDER_SECTION = "lembretes-de-tarefas";

/** Tamanho do texto da tarefa (texto livre, ADR-011 §1). */
export const TASK_TEXT_MAX = 200;
/** Até quando dá para marcar uma tarefa, em dias. */
export const TASK_MAX_DAYS = 730;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Campos do formulário como chegaram, para devolver a tela com o que foi digitado. */
export interface TaskFormInput {
  text: string;
  day: string;
  time: string;
  /** Usuário do painel que faz a tarefa. */
  assignee: string;
}
export type TaskFormErrors = Partial<Record<keyof TaskFormInput, string>>;

/** Mensagens fixas: nada digitado é refletido nelas. */
export const TASK_FORM_MESSAGES = {
  text: `Escreva o que fazer, com até ${TASK_TEXT_MAX} caracteres.`,
  day: "Informe o dia da tarefa.",
  tooFar: "Escolha um dia dentro dos próximos 2 anos.",
  time: "Informe a hora, por exemplo 10:00.",
  past: "Escolha um horário que ainda não passou.",
  assignee: "Escolha quem faz a tarefa.",
} as const;

export interface TaskData {
  text: string;
  dueAt: Date;
  assigneeUserId: string;
}

/**
 * Confere o formulário. `current` é o horário já gravado: corrigir só o texto de uma
 * tarefa atrasada não exige outro horário. `assignees` é quem a pessoa pode escolher.
 */
export function parseTask(
  input: TaskFormInput,
  { now, assignees, current }: { now: Date; assignees: readonly string[]; current?: Date },
): { ok: true; value: TaskData } | { ok: false; errors: TaskFormErrors } {
  const errors: TaskFormErrors = {};
  const text = input.text.trim().replace(/\s+/g, " ");
  if (!text || [...text].length > TASK_TEXT_MAX) errors.text = TASK_FORM_MESSAGES.text;
  const dueAt = brasiliaToDate(input.day, input.time);
  if (!isDay(input.day)) errors.day = TASK_FORM_MESSAGES.day;
  else if (!dueAt) errors.time = TASK_FORM_MESSAGES.time;
  else if (dueAt.getTime() !== current?.getTime()) {
    if (dueAt <= now) errors.time = TASK_FORM_MESSAGES.past;
    else if (dueAt.getTime() > now.getTime() + TASK_MAX_DAYS * DAY_MS) {
      errors.day = TASK_FORM_MESSAGES.tooFar;
    }
  }
  if (!assignees.includes(input.assignee)) errors.assignee = TASK_FORM_MESSAGES.assignee;
  if (!dueAt || Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { text, dueAt, assigneeUserId: input.assignee } };
}

/** O horário marcado já passou e a tarefa continua aberta. */
export const isOverdue = (task: { dueAt: Date; completedAt: Date | null }, now: Date): boolean =>
  task.completedAt === null && task.dueAt <= now;

/** Fim do dia de hoje, em Brasília: até ele, a tarefa aberta está nas pendências. */
export function endOfToday(now: Date): Date {
  const start = brasiliaToDate(dateToBrasilia(now).day, "00:00") as Date;
  return new Date(start.getTime() + DAY_MS);
}
