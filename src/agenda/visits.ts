import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import {
  type CatalogActor,
  canManageProperty,
  isScoped,
  managedPropertiesFilter,
} from "../catalog/access.js";
import { type LocationData, type PublicLocation, publicLocation } from "../catalog/model.js";
import {
  activeContact,
  contactPhones,
  findContact,
  isListingContact,
  retentionCutoff,
} from "../contacts/contacts.js";
import { lockIntake } from "../contacts/distribution.js";
import type { Database } from "../db/client.js";
import {
  cities,
  contacts,
  neighborhoods,
  offers,
  properties,
  users,
  visits,
} from "../db/schema.js";
import type { Transaction } from "../site/team.js";
import {
  addDays,
  brasiliaToDate,
  dateToBrasilia,
  MAX_VISIT_MINUTES,
  type VisitDraft,
  type VisitStatus,
  visitEnd,
  visitsOverlap,
} from "./model.js";
import { visitMinutes } from "./schedule.js";

/**
 * Visitas da agenda (#169) e as regras do ADR-011: quem vê (dono e assistente,
 * todas; o corretor, as dos imóveis que mantém e as que ele faz), o nome do
 * interessado só enquanto o contato está no prazo, e a limpeza do nome avulso
 * 6 meses depois da visita. Nenhuma consulta pública passa por aqui, exceto a
 * assinatura com chave (src/agenda/feeds.ts), que lê só o mínimo. Os horários
 * livres do anúncio (#495) saem de src/agenda/schedule.ts.
 */

/**
 * Quem vê a visita (ADR-011 §2): dono e assistente, todas; o corretor, as dos
 * imóveis que ele mantém e as que ele mesmo faz, mesmo em imóvel alheio.
 */
function accessFilter(actor: CatalogActor): SQL | undefined {
  const managed = managedPropertiesFilter(actor);
  if (!managed) return undefined;
  return or(managed, eq(visits.agentUserId, actor.userId));
}

/** Nome que a visita pode mostrar: o do contato no prazo ou o avulso até 6 meses depois da visita. */
function visibleName(
  row: { contactId: string | null; contactName: string | null; guestName: string | null },
  startsAt: Date,
  now: Date,
): string | null {
  if (row.contactId !== null) return row.contactName;
  if (startsAt < retentionCutoff(now)) return null;
  return row.guestName;
}

/** Visita de uma lista ou do detalhe. */
export interface VisitSummary {
  id: string;
  startsAt: Date;
  status: VisitStatus;
  propertyId: string;
  propertyTitle: string;
  /** Nome do interessado; null quando já foi apagado (prazo ou "Apagar agora"). */
  name: string | null;
  /** O contato do site que originou a visita; null na visita com nome avulso. */
  contactId: string | null;
  agentUserId: string | null;
  /** Quem faz a visita; null se o acesso foi removido. */
  agentName: string | null;
  /** Retorno registrado; null se não houver ou se já foi apagado. */
  feedback: string | null;
  sequence: number;
  durationMinutes: number;
  /** O interessado escolheu o horário no anúncio (#495). */
  fromSite: boolean;
}

const summaryColumns = {
  id: visits.id,
  startsAt: visits.startsAt,
  status: visits.status,
  propertyId: properties.id,
  propertyTitle: properties.title,
  contactId: visits.contactId,
  contactName: contacts.name,
  guestName: visits.guestName,
  agentUserId: visits.agentUserId,
  agentName: users.name,
  feedback: visits.feedback,
  sequence: visits.sequence,
  durationMinutes: visits.durationMinutes,
  fromSite: visits.fromSite,
};

type SummaryRow = Omit<VisitSummary, "name"> & {
  contactName: string | null;
  guestName: string | null;
};

function baseQuery(db: Database, now: Date) {
  return db
    .select(summaryColumns)
    .from(visits)
    .innerJoin(properties, eq(visits.propertyId, properties.id))
    .leftJoin(contacts, and(eq(visits.contactId, contacts.id), activeContact(now)))
    .leftJoin(users, eq(visits.agentUserId, users.id));
}

function toSummary(row: SummaryRow, now: Date): VisitSummary {
  const { contactName, guestName, ...rest } = row;
  const name = visibleName({ contactId: row.contactId, contactName, guestName }, row.startsAt, now);
  // Sem nome, o retorno também não aparece: ele fala do interessado.
  return { ...rest, name, feedback: name === null ? null : row.feedback };
}

/** Visitas que o ator vê com início em [from, to), em ordem de horário. */
export async function listVisits(
  db: Database,
  actor: CatalogActor,
  from: Date,
  to: Date,
  now: Date = new Date(),
): Promise<VisitSummary[]> {
  const rows = await baseQuery(db, now)
    .where(and(gte(visits.startsAt, from), lt(visits.startsAt, to), accessFilter(actor)))
    .orderBy(asc(visits.startsAt), asc(visits.id));
  return rows.map((row) => toSummary(row, now));
}

/** Visita do dia, com o telefone do contato quando o ator vê o contato. */
export interface DayVisit extends VisitSummary {
  phone: string | null;
}

/** Visitas de hoje (dia de Brasília) ainda por fazer, para o Início do painel (#274). */
export async function listTodayVisits(
  db: Database,
  actor: CatalogActor,
  now: Date = new Date(),
): Promise<DayVisit[]> {
  const { day } = dateToBrasilia(now);
  const from = brasiliaToDate(day, "00:00") as Date;
  const to = brasiliaToDate(addDays(day, 1), "00:00") as Date;
  const open = (await listVisits(db, actor, from, to, now)).filter(
    (visit) => visit.status !== "done" && visit.status !== "canceled",
  );
  const phones = await contactPhones(
    db,
    actor,
    open.flatMap((visit) => visit.contactId ?? []),
    now,
  );
  return open.map((visit) => ({ ...visit, phone: phones.get(visit.contactId ?? "") ?? null }));
}

/**
 * Uma visita que o ator vê, ou null: a de imóvel alheio (que ele não faz) e a
 * inexistente dão o mesmo null, e a rota responde o mesmo 404.
 */
export async function findVisit(
  db: Database,
  actor: CatalogActor,
  id: string,
  now: Date = new Date(),
): Promise<VisitSummary | null> {
  const [row] = await baseQuery(db, now)
    .where(and(eq(visits.id, id), accessFilter(actor)))
    .limit(1);
  return row ? toSummary(row, now) : null;
}

/** Horário que o interessado pediu no site e ainda espera o corretor (#495). */
export async function findRequestedVisit(
  db: Database,
  contactId: string,
): Promise<{ id: string; startsAt: Date } | null> {
  const [row] = await db
    .select({ id: visits.id, startsAt: visits.startsAt })
    .from(visits)
    .where(and(eq(visits.contactId, contactId), eq(visits.status, "requested")))
    .orderBy(desc(visits.startsAt))
    .limit(1);
  return row ?? null;
}

/** Visita que já ocupa o horário: outra, do mesmo usuário, não cancelada, que se sobrepõe. */
export interface VisitConflict {
  id: string;
  startsAt: Date;
  propertyTitle: string;
}

/**
 * Procura outra visita do mesmo usuário que se sobreponha à que começa em
 * `startsAt` e dura `durationMinutes`. A que está sendo remarcada não conta.
 */
export async function findConflict(
  db: Database,
  agentUserId: string,
  slot: { startsAt: Date; durationMinutes: number },
  excludeId?: string,
): Promise<VisitConflict | null> {
  const rows = await db
    .select({
      id: visits.id,
      startsAt: visits.startsAt,
      durationMinutes: visits.durationMinutes,
      propertyTitle: properties.title,
    })
    .from(visits)
    .innerJoin(properties, eq(visits.propertyId, properties.id))
    .where(
      and(
        eq(visits.agentUserId, agentUserId),
        ne(visits.status, "canceled"),
        gte(visits.startsAt, new Date(slot.startsAt.getTime() - MAX_VISIT_MINUTES * 60 * 1000)),
        lt(visits.startsAt, visitEnd(slot)),
        excludeId ? ne(visits.id, excludeId) : undefined,
      ),
    )
    .orderBy(asc(visits.startsAt));
  const found = rows.find((visit) => visitsOverlap(slot, visit));
  if (!found) return null;
  const { durationMinutes: _duration, ...conflict } = found;
  return conflict;
}

/** Imóvel que pode receber uma visita: o id e o título. */
export interface PropertyChoice {
  id: string;
  title: string;
}

/** Imóveis que o ator mantém, em ordem de título: as opções do "Marcar visita". */
export async function listPropertyChoices(
  db: Database,
  actor: CatalogActor,
): Promise<PropertyChoice[]> {
  return db
    .select({ id: properties.id, title: properties.title })
    .from(properties)
    .where(managedPropertiesFilter(actor))
    .orderBy(asc(properties.title), asc(properties.id));
}

/** Nome do usuário, para o aviso de horário ocupado. */
export async function userName(db: Database, id: string): Promise<string | null> {
  const [row] = await db.select({ name: users.name }).from(users).where(eq(users.id, id)).limit(1);
  return row?.name ?? null;
}

/** Usuário que pode fazer a visita. */
export interface AgentChoice {
  id: string;
  name: string;
}

/**
 * Quem pode fazer a visita: para dono e assistente, qualquer usuário do painel;
 * para o corretor, só ele mesmo.
 */
export async function listAgentChoices(db: Database, actor: CatalogActor): Promise<AgentChoice[]> {
  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(isScoped(actor) ? eq(users.id, actor.userId) : undefined)
    .orderBy(asc(users.name), asc(users.id));
}

/** Por que a visita não pôde ser gravada: algo que o ator não vê ou que não existe. */
export type VisitRejection = "contact" | "property" | "agent";

/** Imóvel, contato e usuário da visita, conferidos para o ator. */
export interface CheckedVisit {
  draft: VisitDraft;
  /** Contato ligado (visível ao ator e no prazo), com o e-mail para o convite. */
  contact: { id: string; name: string; email: string | null; propertyId: string } | null;
  property: { id: string; title: string } & LocationData;
  /** Duração: a da visita remarcada ou a de quem a faz (#495). */
  durationMinutes: number;
}

/** Imóvel da visita, com a localização completa e os campos que decidem quem o mantém. */
async function propertyPlace(db: Database, id: string) {
  const [row] = await db
    .select({
      id: properties.id,
      title: properties.title,
      // O município da lista (#163) vale sobre o texto antigo, que só resta nos imóveis por confirmar.
      city: sql<string>`coalesce(${cities.name}, ${properties.city})`,
      state: cities.stateCode,
      // O bairro da lista (#176) vale sobre o texto livre anterior.
      neighborhood: sql<string>`coalesce(${neighborhoods.name}, ${properties.neighborhood})`,
      reference: properties.reference,
      latitude: properties.latitude,
      longitude: properties.longitude,
      locationPrecision: properties.locationPrecision,
      createdByUserId: properties.createdByUserId,
      responsibleMemberId: properties.responsibleMemberId,
    })
    .from(properties)
    .leftJoin(cities, eq(properties.cityCode, cities.ibgeCode))
    .leftJoin(neighborhoods, eq(properties.neighborhoodId, neighborhoods.id))
    .where(eq(properties.id, id))
    .limit(1);
  return row;
}

/** Local da visita como o ator já o vê: completo para quem mantém o imóvel, o do anúncio para os demais. */
export interface VisitPlace {
  canManage: boolean;
  location: PublicLocation;
}

/** Local da visita para "Como chegar" (#274). Quem chama já conferiu o acesso à visita. */
export async function findVisitPlace(
  db: Database,
  actor: CatalogActor,
  propertyId: string,
): Promise<VisitPlace | null> {
  const property = await propertyPlace(db, propertyId);
  if (!property) return null;
  const canManage = canManageProperty(actor, property);
  const locationPrecision = canManage ? "point" : property.locationPrecision;
  return { canManage, location: publicLocation({ ...property, locationPrecision }) };
}

/** Contato ainda com dados e no prazo, sem a matriz de acesso (a visita já foi conferida). */
async function activeContactById(
  db: Database,
  id: string,
  now: Date,
): Promise<CheckedVisit["contact"]> {
  const [row] = await db
    .select({
      id: contacts.id,
      name: contacts.name,
      email: contacts.email,
      propertyId: offers.propertyId,
    })
    .from(contacts)
    .innerJoin(offers, eq(contacts.offerId, offers.id))
    .where(and(eq(contacts.id, id), activeContact(now)))
    .limit(1);
  if (!row || row.name === null) return null;
  return { ...row, name: row.name };
}

/**
 * Confere, para o ator, o contato, o imóvel e quem faz a visita (ADR-011 §2,
 * falhando fechado). O corretor marca em imóvel que mantém, no imóvel do
 * contato que ele vê ou, ao remarcar, no imóvel em que a visita já estava; e a
 * visita é sempre dele. Dono e assistente escolhem qualquer imóvel e usuário.
 */
export async function checkVisitDraft(
  db: Database,
  actor: CatalogActor,
  draft: VisitDraft,
  current?: Pick<VisitSummary, "propertyId" | "agentUserId" | "contactId" | "durationMinutes">,
  now: Date = new Date(),
): Promise<{ ok: true; value: CheckedVisit } | { ok: false; reason: VisitRejection }> {
  let contact: CheckedVisit["contact"] = null;
  if (draft.contactId !== null && current) {
    // Na remarcação o interessado não muda: o contato só é lido para o convite,
    // e o que já foi apagado ou venceu fica de fora sem barrar a remarcação.
    contact = await activeContactById(db, draft.contactId, now);
  } else if (draft.contactId !== null) {
    const found = await findContact(db, actor, draft.contactId, now);
    // O pedido do proprietário (#210) não tem imóvel no painel para visitar.
    if (!found || !isListingContact(found)) return { ok: false, reason: "contact" };
    contact = {
      id: found.id,
      name: found.name,
      email: found.email,
      propertyId: found.propertyId,
    };
  }
  const property = await propertyPlace(db, draft.propertyId);
  if (!property) return { ok: false, reason: "property" };
  const allowed =
    canManageProperty(actor, property) ||
    contact?.propertyId === property.id ||
    current?.propertyId === property.id;
  if (!allowed) return { ok: false, reason: "property" };
  let agentUserId = draft.agentUserId;
  if (isScoped(actor)) {
    // O corretor marca para si; ao remarcar a visita de outra pessoa, ela continua com quem estava.
    agentUserId = current ? (current.agentUserId ?? actor.userId) : actor.userId;
  } else {
    const [agent] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, agentUserId))
      .limit(1);
    if (!agent) return { ok: false, reason: "agent" };
  }
  const { createdByUserId: _author, responsibleMemberId: _responsible, ...location } = property;
  const durationMinutes =
    current?.agentUserId === agentUserId
      ? current.durationMinutes
      : await visitMinutes(db, agentUserId);
  return {
    ok: true,
    value: { draft: { ...draft, agentUserId }, contact, property: location, durationMinutes },
  };
}

/** A visita combinada passa o contato "Novo" ou "Em conversa" à etapa "Visita marcada" (#170). */
async function markScheduled(tx: Transaction, contactId: string | null, now: Date): Promise<void> {
  if (contactId === null) return;
  await tx
    .update(contacts)
    .set({ status: "visit_scheduled", updatedAt: now })
    .where(
      and(
        eq(contacts.id, contactId),
        inArray(contacts.status, ["new", "talking"]),
        isNull(contacts.anonymizedAt),
      ),
    );
}

/**
 * Grava a visita nova, aguardando a resposta do interessado. Marcar a visita de
 * um contato "Novo" ou "Em conversa" o passa à etapa "Visita marcada" (#170).
 */
export async function createVisit(
  db: Database,
  actor: CatalogActor,
  { draft, durationMinutes }: CheckedVisit,
  now: Date = new Date(),
): Promise<string> {
  const id = randomUUID();
  await db.transaction(async (tx) => {
    await tx.insert(visits).values({
      id,
      propertyId: draft.propertyId,
      contactId: draft.contactId,
      guestName: draft.guestName,
      agentUserId: draft.agentUserId,
      startsAt: draft.startsAt,
      durationMinutes,
      status: "pending",
      createdByUserId: actor.userId,
      createdAt: now,
      updatedAt: now,
    });
    await markScheduled(tx, draft.contactId, now);
  });
  return id;
}

/** O corretor está propondo outro horário para o pedido do site (#495)? */
export function isProposal(
  current: Pick<VisitSummary, "status" | "startsAt">,
  startsAt: Date,
): boolean {
  return current.status === "requested" && current.startsAt.getTime() !== startsAt.getTime();
}

/**
 * Remarca a visita: imóvel, quem faz, dia e hora (e o nome avulso). Mudar o
 * horário, o imóvel ou quem acompanha (vai no .ics do convite) sobe a versão
 * do convite, para o calendário do interessado trocar o evento em vez de
 * ignorar a atualização. Devolve a versão nova. Outro horário para a visita
 * pedida no site (#495) é uma proposta: ela passa a aguardar a resposta do
 * interessado, em vez de se confirmar.
 */
export async function rescheduleVisit(
  db: Database,
  current: VisitSummary,
  { draft, durationMinutes }: CheckedVisit,
  now: Date = new Date(),
): Promise<number> {
  const moved =
    draft.startsAt.getTime() !== current.startsAt.getTime() ||
    draft.propertyId !== current.propertyId ||
    draft.agentUserId !== current.agentUserId;
  const sequence = moved ? current.sequence + 1 : current.sequence;
  const proposed = isProposal(current, draft.startsAt);
  await db.transaction(async (tx) => {
    await tx
      .update(visits)
      .set({
        propertyId: draft.propertyId,
        agentUserId: draft.agentUserId,
        startsAt: draft.startsAt,
        durationMinutes,
        sequence,
        updatedAt: now,
        ...(proposed ? { status: "pending" as const } : {}),
        ...(current.contactId === null && current.name !== null && draft.guestName !== null
          ? { guestName: draft.guestName }
          : {}),
      })
      .where(eq(visits.id, current.id));
    if (proposed) await markScheduled(tx, current.contactId, now);
  });
  return sequence;
}

/** Muda a situação e o retorno (texto livre, guardado só enquanto há nome). */
export async function setVisitStatus(
  db: Database,
  current: VisitSummary,
  status: VisitStatus,
  feedback: string | null,
  now: Date = new Date(),
): Promise<void> {
  await db
    .update(visits)
    .set({ status, feedback: current.name === null ? null : feedback, updatedAt: now })
    .where(eq(visits.id, current.id));
}

/** Resultado de confirmar uma visita pedida no site. */
export type ConfirmResult = "confirmed" | "taken" | "changed";

/**
 * Confirma a visita cujo horário o interessado escolheu no anúncio (#495). A
 * trava da entrada dos pedidos (lockIntake) serializa as confirmações entre si e
 * com os pedidos novos: "taken" se outra visita vinda do site já está confirmada
 * no mesmo intervalo, "changed" se o horário mudou desde a leitura de `current`.
 */
export async function confirmRequestedVisit(
  db: Database,
  current: VisitSummary,
  now: Date = new Date(),
): Promise<ConfirmResult> {
  return db.transaction(async (tx) => {
    await lockIntake(tx);
    const [visit] = await tx
      .select({
        startsAt: visits.startsAt,
        durationMinutes: visits.durationMinutes,
        agentUserId: visits.agentUserId,
        status: visits.status,
      })
      .from(visits)
      .where(eq(visits.id, current.id))
      .limit(1)
      .for("update");
    if (
      !visit ||
      visit.status !== current.status ||
      visit.startsAt.getTime() !== current.startsAt.getTime()
    ) {
      return "changed";
    }
    if (visit.agentUserId !== null) {
      const confirmed = await tx
        .select({ startsAt: visits.startsAt, durationMinutes: visits.durationMinutes })
        .from(visits)
        .where(
          and(
            eq(visits.agentUserId, visit.agentUserId),
            eq(visits.fromSite, true),
            eq(visits.status, "confirmed"),
            ne(visits.id, current.id),
            gte(
              visits.startsAt,
              new Date(visit.startsAt.getTime() - MAX_VISIT_MINUTES * 60 * 1000),
            ),
            lt(visits.startsAt, visitEnd(visit)),
          ),
        );
      if (confirmed.some((other) => visitsOverlap(visit, other))) return "taken";
    }
    await tx
      .update(visits)
      .set({ status: "confirmed", updatedAt: now })
      .where(eq(visits.id, current.id));
    await markScheduled(tx, current.contactId, now);
    return "confirmed";
  });
}

/**
 * "Apagar agora" da visita com nome avulso (ADR-011 §4): o nome e o retorno
 * somem; dia, hora, imóvel, corretor e situação ficam para as contagens. A
 * visita de um contato se apaga pelo contato. Quem chama já conferiu o acesso.
 */
export async function eraseVisitName(
  db: Database,
  id: string,
  now: Date = new Date(),
): Promise<void> {
  await db
    .update(visits)
    .set({ guestName: null, feedback: null, anonymizedAt: dayOf(now), updatedAt: now })
    .where(and(eq(visits.id, id), isNull(visits.contactId)));
}

/** Só o dia, sem a hora (ADR-011 §5). */
function dayOf(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

/**
 * Aplica o prazo das visitas (ADR-011 §3), idempotente: 6 meses depois da
 * data, a visita com nome avulso perde o nome e o retorno. A visita fica para
 * as contagens (dia, hora, imóvel, corretor e situação). A visita ligada a um
 * contato segue o prazo do contato (purgeExpiredContacts). Devolve quantas mudaram.
 */
export async function purgeExpiredVisits(db: Database, now: Date = new Date()): Promise<number> {
  const cutoff = retentionCutoff(now);
  const expired = await db
    .select({ id: visits.id })
    .from(visits)
    .where(
      and(
        isNull(visits.contactId),
        isNull(visits.anonymizedAt),
        lt(visits.startsAt, cutoff),
        or(isNotNull(visits.guestName), isNotNull(visits.feedback)),
      ),
    );
  for (const row of expired) {
    await db
      .update(visits)
      .set({ guestName: null, feedback: null, anonymizedAt: dayOf(now) })
      .where(eq(visits.id, row.id));
  }
  return expired.length;
}

/**
 * Visitas feitas a um imóvel com início entre `from` (incluído) e `to`
 * (excluído), para o relatório ao proprietário (#177). Só a contagem: nada do
 * interessado, do nome avulso nem do retorno sai daqui.
 */
export async function countDoneVisits(
  db: Database,
  propertyId: string,
  { from, to }: { from: Date; to: Date },
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(visits)
    .where(
      and(
        eq(visits.propertyId, propertyId),
        eq(visits.status, "done"),
        gte(visits.startsAt, from),
        lt(visits.startsAt, to),
      ),
    );
  return Number(row?.total ?? 0);
}
