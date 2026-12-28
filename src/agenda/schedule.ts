import { and, eq, gt, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { getDistribution } from "../contacts/distribution.js";
import type { Database } from "../db/client.js";
import {
  contacts,
  offers,
  properties,
  teamMembers,
  users,
  visitSchedules,
  visits,
} from "../db/schema.js";
import { retentionInForce } from "../retention/settings.js";
import type { Transaction } from "../site/team.js";
import {
  DEFAULT_VISIT_MINUTES,
  MAX_VISIT_MINUTES,
  VISIT_DURATIONS,
  visitEnd,
  visitsOverlap,
} from "./model.js";
import { addDays, brasiliaToDate, dateToBrasilia, weekdayName, weekdayOf } from "./time.js";

/**
 * Horários de visita (#495): quando cada pessoa atende, os horários livres que o
 * formulário do anúncio mostra e o pedido que o visitante faz num deles.
 *
 * `publicSlots` é a única leitura de `visits` por uma página pública (emenda
 * #495 do ADR-011). Ela devolve só os instantes livres: nada de quem atende, de
 * outra visita, de outro imóvel nem do motivo de um horário faltar.
 */

/** Dias do calendário que o formulário mostra, a partir de hoje. */
export const SLOT_DAYS = 14;
/** Antecedência mínima, para o corretor ter tempo de ver o pedido. */
export const SLOT_NOTICE_MS = 2 * 60 * 60 * 1000;
/** Visitas ainda a confirmar que o mesmo telefone pode ter, no site todo. */
export const MAX_REQUESTED_PER_PHONE = 3;
/** Períodos por dia da semana (manhã e tarde, por exemplo). */
export const WINDOWS_PER_DAY = 2;

/** Período de atendimento num dia da semana (0: domingo), no horário de Brasília. */
export interface VisitWindow {
  weekday: number;
  from: string;
  to: string;
}

export interface VisitSchedule {
  durationMinutes: number;
  windows: VisitWindow[];
}

// ── Formulário ──────────────────────────────────────────────────────────────

/** Dias na ordem da tela: de segunda a domingo. */
export const SCHEDULE_WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;

/** Nome do campo de um período: "de-1-0", "ate-1-0". */
export const windowField = (edge: "de" | "ate", weekday: number, index: number) =>
  `${edge}-${weekday}-${index}`;

export interface ScheduleErrors {
  duration?: string;
  /** Mensagem por dia da semana. */
  days: Map<number, string>;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function minutesOf(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

function timeOf(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * Confere o formulário "Meus horários de visita". Dia em branco é dia sem
 * atendimento. As mensagens são fixas: nada digitado é refletido nelas.
 */
export function parseScheduleForm(
  body: Readonly<Record<string, string | undefined>>,
): { ok: true; value: VisitSchedule } | { ok: false; errors: ScheduleErrors } {
  const errors: ScheduleErrors = { days: new Map() };
  const duration = VISIT_DURATIONS.find((item) => String(item) === body.duracao);
  if (!duration) errors.duration = "Escolha a duração da visita.";
  const windows: VisitWindow[] = [];
  for (const weekday of SCHEDULE_WEEKDAYS) {
    const day: VisitWindow[] = [];
    for (let index = 0; index < WINDOWS_PER_DAY; index++) {
      // O navegador pode mandar os segundos ("09:00:00"); só o minuto conta.
      const from = (body[windowField("de", weekday, index)] ?? "").trim().slice(0, 5);
      const to = (body[windowField("ate", weekday, index)] ?? "").trim().slice(0, 5);
      if (!from && !to) continue;
      if (!TIME.test(from) || !TIME.test(to)) {
        errors.days.set(weekday, "Informe o começo e o fim do período, por exemplo 09:00 e 12:00.");
      } else if (minutesOf(to) - minutesOf(from) < (duration ?? 1)) {
        errors.days.set(weekday, "O fim precisa vir depois do começo, com tempo para uma visita.");
      } else {
        day.push({ weekday, from, to });
      }
    }
    day.sort((a, b) => a.from.localeCompare(b.from));
    if (day.some((window, index) => index > 0 && window.from < (day[index - 1]?.to ?? ""))) {
      errors.days.set(weekday, "Os dois períodos deste dia se sobrepõem.");
    }
    windows.push(...day);
  }
  if (!duration || errors.days.size > 0) return { ok: false, errors };
  return { ok: true, value: { durationMinutes: duration, windows } };
}

// ── Gravação e leitura ──────────────────────────────────────────────────────

/** Períodos gravados; o que não tiver o formato esperado é descartado. */
function readWindows(value: string): VisitWindow[] {
  let list: unknown;
  try {
    list = JSON.parse(value);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list.filter(
    (item): item is VisitWindow =>
      typeof item === "object" &&
      item !== null &&
      weekdayName(item.weekday) !== "" &&
      TIME.test(String(item.from)) &&
      TIME.test(String(item.to)),
  );
}

/** Horários da pessoa, ou null se ela não configurou nenhum. */
export async function readSchedule(
  db: Database | Transaction,
  userId: string,
): Promise<VisitSchedule | null> {
  const [row] = await db
    .select({ durationMinutes: visitSchedules.durationMinutes, windows: visitSchedules.windows })
    .from(visitSchedules)
    .where(eq(visitSchedules.userId, userId))
    .limit(1);
  return row ? { durationMinutes: row.durationMinutes, windows: readWindows(row.windows) } : null;
}

/** Grava os horários da própria pessoa. Sem nenhum período, o formulário do anúncio volta ao período. */
export async function saveSchedule(
  db: Database,
  userId: string,
  { durationMinutes, windows }: VisitSchedule,
  now: Date = new Date(),
): Promise<void> {
  const fields = { durationMinutes, windows: JSON.stringify(windows), updatedAt: now };
  await db
    .insert(visitSchedules)
    .values({ userId, ...fields })
    .onDuplicateKeyUpdate({ set: fields });
}

/** Duração das visitas da pessoa: a escolhida por ela ou uma hora. */
export async function visitMinutes(db: Database | Transaction, userId: string): Promise<number> {
  return (await readSchedule(db, userId))?.durationMinutes ?? DEFAULT_VISIT_MINUTES;
}

// ── Horários livres ─────────────────────────────────────────────────────────

/** Intervalo já ocupado: só o começo e a duração. */
export interface BusyTime {
  startsAt: Date;
  durationMinutes: number;
}

/**
 * Horários livres, em ordem: os de cada período, de uma duração em uma duração,
 * sem os que já passaram (ou estão em cima da hora) e sem os que se sobrepõem a
 * uma visita.
 */
export function freeSlots(schedule: VisitSchedule, busy: BusyTime[], now: Date): Date[] {
  const { durationMinutes } = schedule;
  const earliest = new Date(now.getTime() + SLOT_NOTICE_MS);
  const today = dateToBrasilia(now).day;
  const slots: Date[] = [];
  for (let offset = 0; offset < SLOT_DAYS; offset++) {
    const day = addDays(today, offset);
    const weekday = weekdayOf(day);
    const windows = schedule.windows
      .filter((window) => window.weekday === weekday)
      .sort((a, b) => a.from.localeCompare(b.from));
    for (const window of windows) {
      const end = minutesOf(window.to);
      for (
        let start = minutesOf(window.from);
        start + durationMinutes <= end;
        start += durationMinutes
      ) {
        const startsAt = brasiliaToDate(day, timeOf(start));
        if (!startsAt || startsAt < earliest) continue;
        const slot = { startsAt, durationMinutes };
        if (!busy.some((visit) => visitsOverlap(slot, visit))) slots.push(startsAt);
      }
    }
  }
  return slots;
}

/** Visitas não canceladas da pessoa que tocam [from, to): só o começo e a duração. */
export async function busyTimes(
  db: Database | Transaction,
  userId: string,
  from: Date,
  to: Date,
  excludeId?: string,
): Promise<BusyTime[]> {
  const rows = await db
    .select({ startsAt: visits.startsAt, durationMinutes: visits.durationMinutes })
    .from(visits)
    .where(
      and(
        eq(visits.agentUserId, userId),
        ne(visits.status, "canceled"),
        gt(visits.startsAt, new Date(from.getTime() - MAX_VISIT_MINUTES * 60 * 1000)),
        lt(visits.startsAt, to),
        excludeId ? ne(visits.id, excludeId) : undefined,
      ),
    );
  return rows.filter((visit) => visitEnd(visit) > from);
}

/**
 * De quem são os horários do imóvel, na ordem do aviso de contato novo: o
 * responsável com acesso ao painel; sem ele, o dono. Null (o formulário pede só
 * o período) se essa pessoa não configurou horários, se há mais de um dono com
 * horários ou se o rodízio só escolhe quem atende depois do envio.
 */
async function propertySchedule(
  db: Database | Transaction,
  propertyId: string,
): Promise<{ userId: string; schedule: VisitSchedule } | null> {
  const [property] = await db
    .select({ memberId: properties.responsibleMemberId, userId: teamMembers.userId })
    .from(properties)
    .leftJoin(teamMembers, eq(properties.responsibleMemberId, teamMembers.id))
    .where(eq(properties.id, propertyId))
    .limit(1);
  if (!property) return null;
  let userId = property.userId;
  if (!userId) {
    if (!property.memberId && (await getDistribution(db)) === "rotation") return null;
    const owners = await db
      .select({ userId: visitSchedules.userId, windows: visitSchedules.windows })
      .from(visitSchedules)
      .innerJoin(users, eq(visitSchedules.userId, users.id))
      .where(eq(users.role, "owner"));
    const available = owners.filter((owner) => readWindows(owner.windows).length > 0);
    if (available.length !== 1) return null;
    userId = available[0]?.userId ?? null;
  }
  const schedule = userId ? await readSchedule(db, userId) : null;
  return userId && schedule && schedule.windows.length > 0 ? { userId, schedule } : null;
}

async function slotsOf(
  db: Database | Transaction,
  { userId, schedule }: { userId: string; schedule: VisitSchedule },
  now: Date,
  excludeId?: string,
): Promise<Date[]> {
  const end = new Date(now.getTime() + (SLOT_DAYS + 1) * 24 * 60 * 60 * 1000);
  return freeSlots(schedule, await busyTimes(db, userId, now, end, excludeId), now);
}

/** Horários livres para visitar o imóvel; vazio quando o formulário deve pedir só o período. */
export async function publicSlots(
  db: Database,
  propertyId: string,
  now: Date = new Date(),
): Promise<Date[]> {
  const agent = await propertySchedule(db, propertyId);
  return agent ? slotsOf(db, agent, now) : [];
}

// ── Pedido do visitante ─────────────────────────────────────────────────────

/** O horário pedido não pode ser reservado; nada do pedido é gravado. */
export class VisitSlotError extends Error {
  constructor(readonly reason: "taken" | "limit") {
    super(`Horário de visita recusado: ${reason}.`);
  }
}

/**
 * Grava o horário pedido no anúncio como visita a confirmar, dentro da transação
 * do pedido, que já tomou lockIntake: os pedidos entram um por vez, e o segundo
 * para o mesmo horário encontra o primeiro. O horário é conferido de novo aqui,
 * e não só na página. O contato que já tem um horário do site ainda sem acordo (a
 * confirmar, ou com a proposta do corretor) troca esse horário em vez de ocupar
 * dois. "updated": o corretor já tinha um pedido a confirmar, só a hora mudou.
 */
export async function requestVisit(
  tx: Transaction,
  request: { id: string; contactId: string; offerId: string; phone: string; startsAt: Date },
  now: Date,
): Promise<"created" | "updated"> {
  const [offer] = await tx
    .select({ propertyId: offers.propertyId, purpose: offers.purpose })
    .from(offers)
    .where(eq(offers.id, request.offerId))
    .limit(1);
  // Na temporada, o pedido é para consultar datas, sem visita marcada.
  const agent =
    offer && offer.purpose !== "seasonal" ? await propertySchedule(tx, offer.propertyId) : null;
  if (!offer || !agent) throw new VisitSlotError("taken");

  const open = await tx
    .select({ id: visits.id, contactId: visits.contactId, status: visits.status })
    .from(visits)
    .innerJoin(contacts, eq(visits.contactId, contacts.id))
    .where(
      and(
        eq(contacts.phone, request.phone),
        eq(visits.fromSite, true),
        inArray(visits.status, ["requested", "pending"]),
        gte(visits.startsAt, now),
      ),
    );
  const current = open.find((visit) => visit.contactId === request.contactId);
  const slots = await slotsOf(tx, agent, now, current?.id);
  if (!slots.some((slot) => slot.getTime() === request.startsAt.getTime())) {
    throw new VisitSlotError("taken");
  }
  const fields = {
    // O corretor pode ter proposto outro imóvel: vale o do anúncio em que a pessoa pediu.
    propertyId: offer.propertyId,
    agentUserId: agent.userId,
    startsAt: request.startsAt,
    durationMinutes: agent.schedule.durationMinutes,
    retentionMonths: await retentionInForce(tx, "contact"),
    updatedAt: now,
  };
  const waiting = open.filter((visit) => visit.status === "requested" && visit !== current);
  if (waiting.length >= MAX_REQUESTED_PER_PHONE) throw new VisitSlotError("limit");
  if (current) {
    await tx
      .update(visits)
      .set({ ...fields, status: "requested", sequence: sql`${visits.sequence} + 1` })
      .where(eq(visits.id, current.id));
    return current.status === "requested" ? "updated" : "created";
  }
  await tx.insert(visits).values({
    ...fields,
    id: request.id,
    contactId: request.contactId,
    status: "requested",
    fromSite: true,
    createdAt: now,
  });
  return "created";
}
