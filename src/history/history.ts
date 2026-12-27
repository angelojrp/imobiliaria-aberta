import { and, desc, eq, gte, inArray, or, type SQL } from "drizzle-orm";
import { dayTimeText } from "../agenda/time.js";
import { listContactVisits, type VisitSummary } from "../agenda/visits.js";
import { type CatalogActor, isScoped } from "../catalog/access.js";
import {
  type ContactDetail,
  type ContactSummary,
  lockActiveContact,
  lockActiveCustomer,
  lockContactStage,
  setContactStageIn,
} from "../contacts/contacts.js";
import {
  type ContactConfig,
  inSentence,
  lostReasonLabel,
  readContactConfig,
  repliedStage,
  stageOf,
} from "../contacts/funnels.js";
import {
  CONTACT_CHANNEL_LABELS,
  CONTACT_KIND_LABELS,
  type ContactStatus,
  type LostReason,
} from "../contacts/model.js";
import type { CustomerDetail } from "../customers/customers.js";
import type { Database } from "../db/client.js";
import { contacts, serviceHistory, teamMembers, users } from "../db/schema.js";
import type { DemandListItem } from "../demands/demands.js";
import type { TaskSummary } from "../service-tasks/tasks.js";
import type { Transaction } from "../site/team.js";
import { firstReturn, type HistoryTarget, insertEntry } from "./entries.js";
import {
  ANSWER_KINDS,
  type HistoryKind,
  isPersonKind,
  isReturnKind,
  PERSON_KINDS,
  type PersonKind,
  RETURN_LABELS,
  type ReturnKind,
} from "./model.js";

/**
 * Histórico do atendimento no contato e na ficha de cliente (#498, ADR-011). Quem
 * chama já carregou o registro pela matriz de acesso (findContact, findCustomer): o
 * histórico é de quem vê o registro. Na ficha, as linhas de cada contato ligado só
 * entram para quem já podia ver esse contato.
 */

// ── Registrar ───────────────────────────────────────────────────────────────

/** Um segundo toque igual, da mesma pessoa, neste intervalo é o mesmo registro. */
export const REPEAT_MS = 60 * 1000;

export type PersonEntry = { kind: "note"; note: string } | { kind: ReturnKind };

/** Resultado de registrar uma nota ou um retorno. `repeated`: já estava registrado. */
export type AddResult = "added" | "repeated" | "not-found";

const targetFilter = (target: HistoryTarget): SQL =>
  "contactId" in target
    ? eq(serviceHistory.contactId, target.contactId)
    : eq(serviceHistory.customerId, target.customerId);

/** O registro já está travado: dois toques ao mesmo tempo passam um por vez aqui. */
async function isRepeated(
  tx: Transaction,
  target: HistoryTarget,
  entry: PersonEntry,
  authorUserId: string,
  now: Date,
): Promise<boolean> {
  const recent = await tx
    .select({ note: serviceHistory.note })
    .from(serviceHistory)
    .where(
      and(
        targetFilter(target),
        eq(serviceHistory.kind, entry.kind),
        eq(serviceHistory.authorUserId, authorUserId),
        gte(serviceHistory.createdAt, new Date(now.getTime() - REPEAT_MS)),
      ),
    );
  return entry.kind === "note" ? recent.some((row) => row.note === entry.note) : recent.length > 0;
}

/**
 * Registra uma nota ou um retorno num contato. O primeiro retorno guarda a hora
 * (`first_return_at`), e o que responde à pessoa tira o contato de Novo, pela mesma
 * regra do "Responder no WhatsApp" (repliedStage). Com `onlyNew`, só age num contato
 * ainda em Novo.
 */
export async function addContactEntry(
  db: Database,
  contact: Pick<ContactDetail, "id" | "customerId">,
  entry: PersonEntry,
  authorUserId: string,
  now: Date = new Date(),
  { onlyNew = false }: { onlyNew?: boolean } = {},
): Promise<AddResult> {
  const { id } = contact;
  return db.transaction(async (tx) => {
    const current = await lockActiveContact(tx, id, contact.customerId, now);
    if (!current) return "not-found";
    if (onlyNew && current.status !== "new") return "repeated";
    if (await isRepeated(tx, { contactId: id }, entry, authorUserId, now)) return "repeated";
    await insertEntry(tx, { contactId: id }, entry, authorUserId, now);
    await tx
      .update(contacts)
      .set({
        updatedAt: now,
        ...(isReturnKind(entry.kind) && current.firstReturnAt === null
          ? { firstReturnAt: now }
          : {}),
      })
      .where(eq(contacts.id, id));
    if (current.status === "new" && ANSWER_KINDS.includes(entry.kind)) {
      const replied = repliedStage(await readContactConfig(tx), current.funnel);
      await setContactStageIn(tx, id, replied, null, { now, from: "new", authorUserId });
    }
    return "added";
  });
}

/** Registra uma nota ou um retorno na ficha de cliente. Não muda os contatos ligados. */
export async function addCustomerEntry(
  db: Database,
  customerId: string,
  entry: PersonEntry,
  authorUserId: string,
  now: Date = new Date(),
): Promise<AddResult> {
  return db.transaction(async (tx) => {
    if (!(await lockActiveCustomer(tx, customerId, now))) return "not-found";
    if (await isRepeated(tx, { customerId }, entry, authorUserId, now)) return "repeated";
    await insertEntry(tx, { customerId }, entry, authorUserId, now);
    return "added";
  });
}

/**
 * "Desfazer" o "Responder no WhatsApp": o contato que ainda está na etapa da resposta
 * volta para Novo, e o retorno registrado com ela sai. False se ele já mudou ou se o
 * retorno é de outra pessoa e o ator não pode apagá-lo (canRemove): nada muda.
 */
export async function undoReply(
  db: Database,
  id: string,
  actor: CatalogActor,
  now: Date = new Date(),
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const current = await lockContactStage(tx, id);
    if (!current) return false;
    const [row] = await tx
      .select({ repliedAt: contacts.stageChangedAt })
      .from(contacts)
      .where(eq(contacts.id, id))
      .limit(1);
    // A resposta grava o retorno e a etapa com a mesma hora.
    const [reply] = row?.repliedAt
      ? await tx
          .select({ id: serviceHistory.id, authorUserId: serviceHistory.authorUserId })
          .from(serviceHistory)
          .where(
            and(
              eq(serviceHistory.contactId, id),
              eq(serviceHistory.kind, "messaged"),
              eq(serviceHistory.createdAt, row.repliedAt),
            ),
          )
          .limit(1)
      : [];
    if (reply && !canRemove(actor, reply.authorUserId)) return false;
    const from = repliedStage(await readContactConfig(tx), current.funnel);
    const result = await setContactStageIn(tx, id, "new", null, {
      now,
      from,
      authorUserId: actor.userId,
    });
    if (result !== "changed") return false;
    if (reply) {
      await tx.delete(serviceHistory).where(eq(serviceHistory.id, reply.id));
      await settleFirstReturn(tx, id);
    }
    return true;
  });
}

/** Refaz a hora do primeiro retorno depois de um deles sair. */
async function settleFirstReturn(tx: Transaction, contactId: string): Promise<void> {
  await tx
    .update(contacts)
    .set({ firstReturnAt: await firstReturn(tx, contactId) })
    .where(eq(contacts.id, contactId));
}

// ── Apagar uma nota ou um retorno ───────────────────────────────────────────

/** Quem apaga: quem registrou, o dono e o assistente. */
const canRemove = (actor: CatalogActor, authorUserId: string | null): boolean =>
  !isScoped(actor) || authorUserId === actor.userId;

const removable = (target: HistoryTarget, id: string) =>
  and(
    eq(serviceHistory.id, id),
    targetFilter(target),
    inArray(serviceHistory.kind, [...PERSON_KINDS]),
  );

/** A nota ou o retorno que o ator pode apagar neste registro, ou null (o mesmo 404). */
export async function findRemovableEntry(
  db: Database | Transaction,
  actor: CatalogActor,
  target: HistoryTarget,
  id: string,
): Promise<{ id: string; kind: PersonKind } | null> {
  const [row] = await db
    .select({ kind: serviceHistory.kind, authorUserId: serviceHistory.authorUserId })
    .from(serviceHistory)
    .where(removable(target, id))
    .limit(1);
  if (!row || !isPersonKind(row.kind) || !canRemove(actor, row.authorUserId)) return null;
  return { id, kind: row.kind };
}

/** Apaga uma nota ou um retorno registrado por engano. O que o sistema registrou fica. */
export async function removeEntry(
  db: Database,
  actor: CatalogActor,
  target: HistoryTarget,
  id: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    // A mesma trava de quem registra: a hora do primeiro retorno não muda no meio.
    if ("contactId" in target && !(await lockContactStage(tx, target.contactId))) return false;
    const entry = await findRemovableEntry(tx, actor, target, id);
    if (!entry) return false;
    await tx.delete(serviceHistory).where(removable(target, id));
    if ("contactId" in target && isReturnKind(entry.kind)) {
      await settleFirstReturn(tx, target.contactId);
    }
    return true;
  });
}

// ── Linha do tempo ──────────────────────────────────────────────────────────

/** Fato que não está na tabela do histórico: vem do próprio registro. */
type RecordKind = "request" | "visit" | "visit_done" | "customer" | "demand" | "task" | "task_done";

export interface TimelineItem {
  at: Date;
  kind: HistoryKind | RecordKind;
  title: string;
  /** Texto da nota ou retorno da visita. */
  note: string | null;
  authorName: string | null;
  /** O registro de que a linha fala, quando não é o da própria tela. */
  link: { href: string; label: string } | null;
  /** Linha que o ator pode apagar nesta tela. */
  removableId: string | null;
}

const item = (
  fields: Pick<TimelineItem, "at" | "kind" | "title"> & Partial<TimelineItem>,
): TimelineItem => ({ note: null, authorName: null, link: null, removableId: null, ...fields });

/** Do mais recente ao mais antigo; no mesmo instante, a ordem em que entraram. */
const newestFirst = (items: TimelineItem[]) =>
  items.sort((a, b) => b.at.getTime() - a.at.getTime());

interface EntryRow {
  id: string;
  contactId: string | null;
  kind: HistoryKind;
  note: string | null;
  stage: ContactStatus | null;
  lostReason: LostReason | null;
  memberName: string | null;
  authorUserId: string | null;
  authorName: string | null;
  createdAt: Date;
}

async function readEntries(db: Database, where: SQL | undefined): Promise<EntryRow[]> {
  return (
    db
      .select({
        id: serviceHistory.id,
        contactId: serviceHistory.contactId,
        kind: serviceHistory.kind,
        note: serviceHistory.note,
        stage: serviceHistory.stage,
        lostReason: serviceHistory.lostReason,
        memberName: teamMembers.name,
        authorUserId: serviceHistory.authorUserId,
        authorName: users.name,
        createdAt: serviceHistory.createdAt,
      })
      .from(serviceHistory)
      .leftJoin(teamMembers, eq(serviceHistory.memberId, teamMembers.id))
      .leftJoin(users, eq(serviceHistory.authorUserId, users.id))
      .where(where)
      // Na mesma hora, a etapa fica acima do retorno que a mudou.
      .orderBy(desc(serviceHistory.createdAt), desc(serviceHistory.kind))
  );
}

type StagedContact = Pick<ContactSummary, "funnel" | "kind">;

/** "Etapa: Perdido (preço)", com os nomes de hoje das listas do dono. */
function stageTitle(
  config: ContactConfig,
  contact: StagedContact,
  stage: ContactStatus,
  lostReason: LostReason | null,
): string {
  const { label } = stageOf(config, { funnel: contact.funnel, status: stage });
  const reason = lostReason
    ? ` (${inSentence(lostReasonLabel(config, lostReason, contact.kind))})`
    : "";
  return `Etapa: ${label}${reason}`;
}

function entryTitle(row: EntryRow, config: ContactConfig, contact: StagedContact | null): string {
  if (row.kind === "note") return "Nota";
  if (isReturnKind(row.kind)) return RETURN_LABELS[row.kind];
  if (row.kind === "stage") {
    return contact && row.stage ? stageTitle(config, contact, row.stage, row.lostReason) : "Etapa";
  }
  if (row.kind === "unassigned") return "Responsável: sem corretor";
  return `Responsável: ${row.memberName ?? "pessoa que saiu da Equipe"}`;
}

const entryItem = (
  row: EntryRow,
  config: ContactConfig,
  contact: StagedContact | null,
  actor: CatalogActor | null,
): TimelineItem =>
  item({
    at: row.createdAt,
    kind: row.kind,
    title: entryTitle(row, config, contact),
    note: row.note,
    authorName: row.authorName,
    removableId:
      actor && isPersonKind(row.kind) && canRemove(actor, row.authorUserId) ? row.id : null,
  });

/**
 * O que o próprio contato já conta: a chegada e, se o histórico não a tem (contato de
 * antes da #498), a última mudança de etapa.
 */
function contactFacts(
  contact: ContactSummary,
  entries: EntryRow[],
  config: ContactConfig,
  registeredByName: string | null = null,
): TimelineItem[] {
  const title = contact.lead
    ? "Pedido do proprietário pelo site"
    : contact.channel === "site"
      ? `Pedido de ${CONTACT_KIND_LABELS[contact.kind]} pelo site`
      : `Contato registrado: ${CONTACT_CHANNEL_LABELS[contact.channel]}`;
  const facts = [
    item({ at: contact.createdAt, kind: "request", title, authorName: registeredByName }),
  ];
  const { stageChangedAt } = contact;
  if (
    stageChangedAt &&
    !entries.some((row) => row.kind === "stage" && row.createdAt >= stageChangedAt)
  ) {
    facts.push(
      item({
        at: stageChangedAt,
        kind: "stage",
        title: stageTitle(config, contact, contact.status, contact.lostReason),
      }),
    );
  }
  return facts;
}

/** A visita marcada, com a situação de hoje, e a feita, no dia dela, com o retorno. */
function visitItems(visit: VisitSummary): TimelineItem[] {
  const link = { href: `/painel/agenda/${visit.id}`, label: visit.propertyTitle };
  const when = dayTimeText(visit.startsAt);
  const title = visit.fromSite ? `Visita pedida no anúncio para ${when}` : `Visita para ${when}`;
  const suffix = { requested: " (a confirmar)", canceled: " (cancelada)" } as Record<
    string,
    string
  >;
  const items = [
    item({
      at: visit.createdAt,
      kind: "visit",
      title: `${title}${suffix[visit.status] ?? ""}`,
      link,
    }),
  ];
  if (visit.status === "done") {
    items.push(
      item({
        at: visit.startsAt,
        kind: "visit_done",
        title: "Visita feita",
        note: visit.feedback,
        authorName: visit.agentName,
        link,
      }),
    );
  }
  return items;
}

/**
 * A tarefa criada e a concluída (#499), lidas da própria tarefa: reaberta, a conclusão
 * sai da linha do tempo; apagada, saem as duas.
 */
function taskItems(task: TaskSummary): TimelineItem[] {
  const items = [
    item({
      at: task.createdAt,
      kind: "task",
      title: `Tarefa criada para ${dayTimeText(task.dueAt)}`,
      note: task.text,
      authorName: task.authorName,
    }),
  ];
  if (task.completedAt) {
    items.push(
      item({
        at: task.completedAt,
        kind: "task_done",
        title: "Tarefa concluída",
        note: task.text,
        authorName: task.completedByName,
      }),
    );
  }
  return items;
}

/** Tudo o que o site sabe do atendimento de um contato, do mais recente ao mais antigo. */
export async function contactTimeline(
  db: Database,
  actor: CatalogActor,
  contact: ContactDetail,
  tasks: TaskSummary[],
  config: ContactConfig,
  now: Date,
): Promise<TimelineItem[]> {
  const [entries, visits] = await Promise.all([
    readEntries(db, eq(serviceHistory.contactId, contact.id)),
    listContactVisits(db, actor, contact.id, now),
  ]);
  return newestFirst([
    ...entries.map((row) => entryItem(row, config, contact, actor)),
    ...visits.flatMap(visitItems),
    ...tasks.flatMap(taskItems),
    ...contactFacts(contact, entries, config, contact.registeredByName),
  ]);
}

/**
 * O histórico da ficha: o dela e o dos registros ligados. As listas chegam já
 * filtradas pela matriz de acesso de cada registro. As linhas de um contato levam o
 * link dele e se apagam na tela dele.
 */
export async function customerTimeline(
  db: Database,
  actor: CatalogActor,
  customer: CustomerDetail,
  linked: {
    contacts: ContactSummary[];
    visits: VisitSummary[];
    demands: { demand: DemandListItem; title: string }[];
    /** Da ficha e dos contatos ligados. */
    tasks: TaskSummary[];
  },
  config: ContactConfig,
): Promise<TimelineItem[]> {
  const ids = linked.contacts.map((contact) => contact.id);
  const entries = await readEntries(
    db,
    or(
      eq(serviceHistory.customerId, customer.id),
      ids.length > 0 ? inArray(serviceHistory.contactId, ids) : undefined,
    ),
  );
  const entriesOf = (contactId: string | null) =>
    entries.filter((row) => row.contactId === contactId);
  return newestFirst([
    ...entriesOf(null).map((row) => entryItem(row, config, null, actor)),
    ...linked.tasks.filter(({ record }) => record.kind === "customer").flatMap(taskItems),
    ...linked.contacts.flatMap((contact) => {
      const rows = entriesOf(contact.id);
      const link = { href: `/painel/contatos/${contact.id}`, label: contact.propertyTitle };
      return [
        ...rows.map((row) => entryItem(row, config, contact, null)),
        ...contactFacts(contact, rows, config),
        ...linked.tasks.filter(({ record }) => record.id === contact.id).flatMap(taskItems),
      ].map((entry) => ({ ...entry, link }));
    }),
    ...linked.visits.flatMap(visitItems),
    ...linked.demands.map(({ demand, title }) =>
      item({
        at: demand.createdAt,
        kind: "demand",
        title: "Procura registrada",
        link: { href: `/painel/demandas/${demand.id}`, label: title },
      }),
    ),
    item({
      at: customer.createdAt,
      kind: "customer",
      title: "Ficha criada",
      authorName: customer.registeredByName,
    }),
  ]);
}
