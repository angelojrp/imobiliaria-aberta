/**
 * Regras puras das pendências do Início e do resumo semanal (#156): prazo de
 * reconfirmação, semana do resumo e quando ele vence. Sem banco.
 */
import type { Role } from "../db/schema.js";
import { addDays, type DayRange, localDay, STATS_TIME_ZONE } from "../stats/model.js";

/** Prazo padrão para reconfirmar a disponibilidade de uma oferta no ar. */
export const DEFAULT_STALE_DAYS = 30;
export const MIN_STALE_DAYS = 1;
export const MAX_STALE_DAYS = 365;

/** Prazo válido a partir de um texto (formulário ou app_settings); undefined se não for. */
export function parseStaleDays(value: unknown): number | undefined {
  if (typeof value !== "string" || !/^\d{1,3}$/.test(value.trim())) return undefined;
  const days = Number(value.trim());
  return days >= MIN_STALE_DAYS && days <= MAX_STALE_DAYS ? days : undefined;
}

/** Dias inteiros desde a data, contados por 24 h. */
export function daysSince(date: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - date.getTime()) / 86_400_000));
}

/** Instante antes do qual uma confirmação já venceu: agora menos o prazo. */
export function staleBefore(now: Date, staleDays: number): Date {
  return new Date(now.getTime() - staleDays * 86_400_000);
}

/** O resumo semanal vem ligado por padrão só para o dono; os outros papéis ligam se quiserem. */
export function digestEnabledByDefault(role: Role): boolean {
  return role === "owner";
}

/** A pessoa recebe o resumo: a escolha dela ou, sem escolha, o padrão do papel. */
export function digestEnabled(role: Role, choice: boolean | null | undefined): boolean {
  return choice ?? digestEnabledByDefault(role);
}

/** Hora (local, 0–23) a partir da qual o resumo da segunda-feira pode sair. */
export const DIGEST_HOUR = 7;

const weekdayParts = new Intl.DateTimeFormat("en-US", {
  timeZone: STATS_TIME_ZONE,
  weekday: "short",
  hour: "2-digit",
  hourCycle: "h23",
});

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function localWeekdayAndHour(now: Date): { weekday: number; hour: number } {
  const parts = Object.fromEntries(
    weekdayParts.formatToParts(now).map((part) => [part.type, part.value]),
  );
  return { weekday: WEEKDAYS.indexOf(parts.weekday ?? ""), hour: Number(parts.hour) };
}

/**
 * Semana do resumo: a segunda-feira (AAAA-MM-DD, no fuso das estatísticas) da
 * semana do instante. É a chave que impede o envio duplicado.
 */
export function digestWeek(now: Date): string {
  return addDays(localDay(now), -localWeekdayAndHour(now).weekday);
}

/** O resumo da semana já pode sair: qualquer momento da semana depois de segunda às 7h. */
export function isDigestDue(now: Date): boolean {
  const { weekday, hour } = localWeekdayAndHour(now);
  return weekday > 0 || hour >= DIGEST_HOUR;
}

/** Semana fechada que o resumo conta (segunda a domingo anteriores) e a semana antes dela. */
export function digestRanges(week: string): { current: DayRange; previous: DayRange } {
  const start = addDays(week, -7);
  return {
    current: { start, end: addDays(week, -1) },
    previous: { start: addDays(start, -7), end: addDays(start, -1) },
  };
}

/** AAAA-MM-DD → DD/MM. */
export function shortDay(day: string): string {
  const [, month, date] = day.split("-");
  return `${date}/${month}`;
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}
