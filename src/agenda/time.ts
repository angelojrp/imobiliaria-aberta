/**
 * Dia e hora de Brasília: a agenda e o formulário do anúncio digitam e mostram
 * nesse horário e gravam em UTC. Sem dependências, para qualquer módulo usar.
 */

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

const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

/** Dia da semana de um dia ("2026-12-03"), de 0 (domingo) a 6 (sábado). */
export function weekdayOf(day: string): number {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, date)).getUTCDay();
}

/** "quinta" (o dia da semana de 0 a 6). */
export function weekdayName(weekday: number): string {
  return WEEKDAYS[weekday] ?? "";
}

/** "30/11" a partir do dia "2026-11-30". */
export function shortDay(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`;
}

/** "quinta, 03/12 às 10:00". */
export function dayTimeText(date: Date): string {
  const { day, time } = dateToBrasilia(date);
  return `${weekdayName(weekdayOf(day))}, ${shortDay(day)} às ${time}`;
}
