import { randomUUID } from "node:crypto";
import { and, asc, eq, gte, inArray, isNull, lt, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import { type CatalogActor, canManageProperty, isScoped } from "../catalog/access.js";
import {
  activeContact,
  contactAccess,
  lockActiveContact,
  lockActiveCustomer,
} from "../contacts/contacts.js";
import { canSeeCustomer, customerAccess, linkedToActiveCustomer } from "../customers/conditions.js";
import type { Database } from "../db/client.js";
import {
  contacts,
  customers,
  offers,
  properties,
  serviceTasks,
  teamMembers,
  users,
} from "../db/schema.js";
import type { Transaction } from "../site/team.js";
import { endOfToday, type TaskData, type TaskTarget } from "./model.js";

/**
 * Tarefas do atendimento (#499, ADR-011). Toda leitura passa por aqui com o ator: dono e
 * assistente veem todas; o corretor, as dele e as dos registros que pode ver. A tarefa de
 * um contato ou de uma ficha vencidos some antes da limpeza. Só o painel usa.
 */

// ── Leitura ─────────────────────────────────────────────────────────────────

export interface TaskSummary {
  id: string;
  text: string;
  dueAt: Date;
  createdAt: Date;
  authorUserId: string | null;
  authorName: string | null;
  assigneeUserId: string | null;
  /** Null: o acesso da pessoa foi removido. */
  assigneeName: string | null;
  completedAt: Date | null;
  completedByName: string | null;
  record: TaskTarget;
  /**
   * Nome do contato ou da ficha, ou título do imóvel. Null para quem recebeu a tarefa e
   * não vê (ou deixou de ver) o registro.
   */
  recordName: string | null;
}

const assignee = alias(users, "task_assignee");
const author = alias(users, "task_author");
const completer = alias(users, "task_completer");

const columns = {
  id: serviceTasks.id,
  text: serviceTasks.text,
  dueAt: serviceTasks.dueAt,
  createdAt: serviceTasks.createdAt,
  authorUserId: serviceTasks.authorUserId,
  authorName: author.name,
  assigneeUserId: serviceTasks.assigneeUserId,
  assigneeName: assignee.name,
  completedAt: serviceTasks.completedAt,
  completedByName: completer.name,
  contactId: serviceTasks.contactId,
  customerId: serviceTasks.customerId,
  propertyId: serviceTasks.propertyId,
  contactName: contacts.name,
  contactMemberId: contacts.assignedMemberId,
  customerName: customers.name,
  customerMemberId: customers.assignedMemberId,
  propertyTitle: properties.title,
  createdByUserId: properties.createdByUserId,
  responsibleMemberId: properties.responsibleMemberId,
};

/**
 * Junção de `properties`: o imóvel da tarefa ou o do contato dela. As regras do catálogo
 * e dos contatos (contactAccess) leem os dois casos daqui.
 */
export const taskProperty = (): SQL =>
  eq(properties.id, sql`coalesce(${serviceTasks.propertyId}, ${offers.propertyId})`);

const baseQuery = (db: Database) =>
  db
    .select(columns)
    .from(serviceTasks)
    .leftJoin(contacts, eq(serviceTasks.contactId, contacts.id))
    .leftJoin(offers, eq(contacts.offerId, offers.id))
    .leftJoin(properties, taskProperty())
    .leftJoin(customers, eq(serviceTasks.customerId, customers.id))
    .leftJoin(assignee, eq(serviceTasks.assigneeUserId, assignee.id))
    .leftJoin(author, eq(serviceTasks.authorUserId, author.id))
    .leftJoin(completer, eq(serviceTasks.completedByUserId, completer.id));

type TaskRow = Awaited<ReturnType<typeof baseQuery>>[number];

/** O contato ou a ficha da tarefa ainda está no prazo. O imóvel não tem prazo. */
export const activeRecord = (now: Date): SQL =>
  or(
    sql`${serviceTasks.propertyId} is not null`,
    and(sql`${serviceTasks.contactId} is not null`, activeContact(now)),
    linkedToActiveCustomer(serviceTasks.customerId, now),
  ) as SQL;

/** O ator vê o registro da tarefa; undefined sem restrição (dono e assistente). */
function recordAccess(actor: CatalogActor): SQL | undefined {
  if (!isScoped(actor)) return undefined;
  // Sem contato nem imóvel, a comparação é com NULL e nunca é verdadeira; idem na ficha.
  return or(contactAccess(actor), customerAccess(actor));
}

function visibleTo(actor: CatalogActor, now: Date): SQL {
  const access = recordAccess(actor);
  return and(
    activeRecord(now),
    access ? or(eq(serviceTasks.assigneeUserId, actor.userId), access) : undefined,
  ) as SQL;
}

/** O que decide quem vê o registro de uma tarefa. */
type RecordOwnership = Pick<
  TaskRow,
  "createdByUserId" | "responsibleMemberId" | "contactMemberId" | "customerMemberId"
> & { kind: TaskTarget["kind"] };

/** A mesma regra de recordAccess para um registro já lido. */
function canSeeRecord(actor: CatalogActor, record: RecordOwnership): boolean {
  if (record.kind === "customer") {
    return canSeeCustomer(actor, { assignedMemberId: record.customerMemberId });
  }
  if (canManageProperty(actor, record)) return true;
  return (
    record.kind === "contact" &&
    actor.memberId !== null &&
    record.contactMemberId === actor.memberId
  );
}

const targetOf = (row: Pick<TaskRow, "contactId" | "customerId" | "propertyId">): TaskTarget =>
  row.contactId !== null
    ? { kind: "contact", id: row.contactId }
    : row.customerId !== null
      ? { kind: "customer", id: row.customerId }
      : { kind: "property", id: row.propertyId ?? "" };

function toSummary(row: TaskRow, actor: CatalogActor): TaskSummary {
  const record = targetOf(row);
  const name = {
    contact: row.contactName,
    customer: row.customerName,
    property: row.propertyTitle,
  };
  return {
    id: row.id,
    text: row.text,
    dueAt: row.dueAt,
    createdAt: row.createdAt,
    authorUserId: row.authorUserId,
    authorName: row.authorName,
    assigneeUserId: row.assigneeUserId,
    assigneeName: row.assigneeName,
    completedAt: row.completedAt,
    completedByName: row.completedByName,
    record,
    recordName: canSeeRecord(actor, { ...row, kind: record.kind }) ? name[record.kind] : null,
  };
}

async function readTasks(
  db: Database,
  actor: CatalogActor,
  now: Date,
  where: SQL | undefined,
): Promise<TaskSummary[]> {
  const rows = await baseQuery(db)
    .where(and(visibleTo(actor, now), where))
    .orderBy(asc(serviceTasks.dueAt), asc(serviceTasks.id));
  return rows.map((row) => toSummary(row, actor));
}

/** Uma tarefa que o ator vê, ou null: a rota responde o mesmo 404 em todos os casos. */
export async function findTask(
  db: Database,
  actor: CatalogActor,
  id: string,
  now: Date,
): Promise<TaskSummary | null> {
  const [task] = await readTasks(db, actor, now, eq(serviceTasks.id, id));
  return task ?? null;
}

/** Tarefas dos registros de uma tela, abertas e concluídas, na ordem do horário. */
export async function listRecordTasks(
  db: Database,
  actor: CatalogActor,
  {
    contactIds = [],
    customerId,
    propertyId,
  }: { contactIds?: string[]; customerId?: string; propertyId?: string },
  now: Date,
): Promise<TaskSummary[]> {
  const targets = [
    contactIds.length > 0 ? inArray(serviceTasks.contactId, contactIds) : undefined,
    customerId ? eq(serviceTasks.customerId, customerId) : undefined,
    propertyId ? eq(serviceTasks.propertyId, propertyId) : undefined,
  ].filter((target) => target !== undefined);
  return targets.length === 0 ? [] : readTasks(db, actor, now, or(...targets));
}

/**
 * Tarefas abertas de hoje e atrasadas da pessoa, da mais atrasada à última do dia: a
 * pendência do Início e a contagem do resumo semanal. A que ficou sem responsável
 * aparece para quem vê o registro dela. Não depende do lembrete ter saído.
 */
export async function listDueTasks(
  db: Database,
  actor: CatalogActor,
  now: Date,
): Promise<TaskSummary[]> {
  return readTasks(
    db,
    actor,
    now,
    and(
      isNull(serviceTasks.completedAt),
      lt(serviceTasks.dueAt, endOfToday(now)),
      or(eq(serviceTasks.assigneeUserId, actor.userId), isNull(serviceTasks.assigneeUserId)),
    ),
  );
}

// ── Quem pode fazer ─────────────────────────────────────────────────────────

export interface AssigneeChoice {
  id: string;
  name: string;
}

/**
 * Quem pode ficar com uma tarefa do registro: para dono e assistente, quem tem acesso ao
 * painel e vê o registro; para o corretor, só ele mesmo. Quem chama já conferiu que o
 * ator vê o registro; ele deixou de existir: lista vazia.
 */
export async function listAssigneeChoices(
  db: Database,
  actor: CatalogActor,
  target: TaskTarget,
): Promise<AssigneeChoice[]> {
  const people = await db
    .select({ id: users.id, name: users.name, role: users.role, memberId: teamMembers.id })
    .from(users)
    .leftJoin(teamMembers, eq(teamMembers.userId, users.id))
    .where(isScoped(actor) ? eq(users.id, actor.userId) : undefined)
    .orderBy(asc(users.name), asc(users.id));
  if (isScoped(actor)) return people.map(({ id, name }) => ({ id, name }));
  const record = await readOwnership(db, target);
  if (!record) return [];
  return people
    .filter(({ id, role, memberId }) => canSeeRecord({ userId: id, role, memberId }, record))
    .map(({ id, name }) => ({ id, name }));
}

async function readOwnership(db: Database, target: TaskTarget): Promise<RecordOwnership | null> {
  const none = {
    kind: target.kind,
    createdByUserId: null,
    responsibleMemberId: null,
    contactMemberId: null,
    customerMemberId: null,
  };
  const { createdByUserId, responsibleMemberId } = properties;
  if (target.kind === "customer") {
    const [row] = await db
      .select({ customerMemberId: customers.assignedMemberId })
      .from(customers)
      .where(eq(customers.id, target.id))
      .limit(1);
    return row ? { ...none, ...row } : null;
  }
  if (target.kind === "property") {
    const [row] = await db
      .select({ createdByUserId, responsibleMemberId })
      .from(properties)
      .where(eq(properties.id, target.id))
      .limit(1);
    return row ? { ...none, ...row } : null;
  }
  const [row] = await db
    .select({ createdByUserId, responsibleMemberId, contactMemberId: contacts.assignedMemberId })
    .from(contacts)
    .leftJoin(offers, eq(contacts.offerId, offers.id))
    .leftJoin(properties, eq(offers.propertyId, properties.id))
    .where(eq(contacts.id, target.id))
    .limit(1);
  return row ? { ...none, ...row } : null;
}

// ── Ações ───────────────────────────────────────────────────────────────────

/**
 * Uma segunda tarefa igual, com o mesmo autor e o mesmo responsável, neste intervalo é o
 * mesmo envio.
 */
const REPEAT_MS = 60 * 1000;

/**
 * Trava o registro da tarefa ou da parceria (#528), na ordem da exclusão dele. False se
 * ele já saiu ou venceu: criar ou concluir uma tarefa conta como atendimento e traria de
 * volta uma ficha que a limpeza ainda não apagou.
 */
export async function lockRecord(
  tx: Transaction,
  { kind, id }: TaskTarget,
  now: Date,
): Promise<boolean> {
  if (kind === "customer") return lockActiveCustomer(tx, id, now);
  if (kind === "property") {
    const [row] = await tx
      .select({ id: properties.id })
      .from(properties)
      .where(eq(properties.id, id))
      .limit(1)
      .for("update");
    return row !== undefined;
  }
  const [row] = await tx
    .select({ customerId: contacts.customerId })
    .from(contacts)
    .where(eq(contacts.id, id))
    .limit(1);
  return row !== undefined && (await lockActiveContact(tx, id, row.customerId, now)) !== null;
}

/** O contato aberto não vence como esquecido depois de uma tarefa criada ou concluída nele. */
async function touchContact(tx: Transaction, { kind, id }: TaskTarget, now: Date): Promise<void> {
  if (kind === "contact") {
    await tx.update(contacts).set({ updatedAt: now }).where(eq(contacts.id, id));
  }
}

const targetColumns = {
  contact: "contactId",
  customer: "customerId",
  property: "propertyId",
} as const;

/** Cria a tarefa. Quem chama já conferiu que o ator vê o registro. Null se ele saiu ou venceu. */
export async function createTask(
  db: Database,
  target: TaskTarget,
  data: TaskData,
  authorUserId: string,
  now: Date = new Date(),
): Promise<string | null> {
  return db.transaction(async (tx) => {
    if (!(await lockRecord(tx, target, now))) return null;
    const column = targetColumns[target.kind];
    const [repeated] = await tx
      .select({ id: serviceTasks.id })
      .from(serviceTasks)
      .where(
        and(
          eq(serviceTasks[column], target.id),
          eq(serviceTasks.authorUserId, authorUserId),
          eq(serviceTasks.text, data.text),
          eq(serviceTasks.dueAt, data.dueAt),
          eq(serviceTasks.assigneeUserId, data.assigneeUserId),
          gte(serviceTasks.createdAt, new Date(now.getTime() - REPEAT_MS)),
        ),
      )
      .limit(1);
    if (repeated) return repeated.id;
    const id = randomUUID();
    await tx
      .insert(serviceTasks)
      .values({ id, [column]: target.id, ...data, authorUserId, createdAt: now });
    await touchContact(tx, target, now);
    return id;
  });
}

/**
 * Corrige uma tarefa aberta; false se ela já foi concluída ou apagada. Outro horário ou
 * outra pessoa é outro lembrete. Não conta como atendimento.
 */
export async function updateTask(db: Database, id: string, data: TaskData): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ dueAt: serviceTasks.dueAt, assigneeUserId: serviceTasks.assigneeUserId })
      .from(serviceTasks)
      .where(and(eq(serviceTasks.id, id), isNull(serviceTasks.completedAt)))
      .limit(1)
      .for("update");
    if (!current) return false;
    const remindAgain =
      current.dueAt.getTime() !== data.dueAt.getTime() ||
      current.assigneeUserId !== data.assigneeUserId;
    await tx
      .update(serviceTasks)
      .set({ ...data, ...(remindAgain ? { remindedAt: null } : {}) })
      .where(eq(serviceTasks.id, id));
    return true;
  });
}

/** Conclui a tarefa. Dois toques são uma conclusão só; false se o registro saiu ou venceu. */
export async function completeTask(
  db: Database,
  task: Pick<TaskSummary, "id" | "record">,
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  return db.transaction(async (tx) => {
    if (!(await lockRecord(tx, task.record, now))) return false;
    const [result] = await tx
      .update(serviceTasks)
      .set({ completedAt: now, completedByUserId: userId })
      .where(and(eq(serviceTasks.id, task.id), isNull(serviceTasks.completedAt)));
    if (result.affectedRows > 0) await touchContact(tx, task.record, now);
    return true;
  });
}

/** Volta a tarefa concluída por engano para as abertas. O lembrete que já saiu não se repete. */
export async function reopenTask(db: Database, id: string): Promise<void> {
  await db
    .update(serviceTasks)
    .set({ completedAt: null, completedByUserId: null })
    .where(eq(serviceTasks.id, id));
}

/** Quem apaga: quem criou, o dono e o assistente, como nas notas do histórico. */
export const canEraseTask = (
  actor: CatalogActor,
  task: Pick<TaskSummary, "authorUserId">,
): boolean => !isScoped(actor) || task.authorUserId === actor.userId;

/** Apaga a tarefa, com o texto. Quem chama já conferiu canEraseTask. */
export async function eraseTask(db: Database, id: string): Promise<void> {
  await db.delete(serviceTasks).where(eq(serviceTasks.id, id));
}
