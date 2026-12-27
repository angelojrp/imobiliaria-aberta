import { type AnyColumn, eq, gte, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/mysql-core";
import { type CatalogActor, isScoped } from "../catalog/access.js";
import {
  contacts,
  customers,
  demands,
  serviceHistory,
  serviceTasks,
  visits,
} from "../db/schema.js";
import { PERSON_KINDS } from "../history/model.js";
import { recordMonths, retentionCutoff } from "../retention/settings.js";

/**
 * Condições SQL da ficha de cliente (#487, ADR-011, emenda da #486): quem a vê e
 * até quando ela vale. Ficam fora de customers.ts porque o contato, a visita e a
 * demanda ligados também as usam.
 */

// ── Quem vê ─────────────────────────────────────────────────────────────────

/**
 * Dono e assistente veem todas as fichas (undefined); o corretor, só as que têm
 * ele como responsável. O acesso sem pessoa da Equipe ligada não vê nenhuma.
 */
export function customerAccess(actor: CatalogActor): SQL | undefined {
  if (!isScoped(actor)) return undefined;
  return actor.memberId === null ? sql`false` : eq(customers.assignedMemberId, actor.memberId);
}

/** A mesma regra para uma ficha já lida. */
export function canSeeCustomer(
  actor: CatalogActor,
  customer: { assignedMemberId: string | null },
): boolean {
  if (!isScoped(actor)) return true;
  return actor.memberId !== null && customer.assignedMemberId === actor.memberId;
}

/** O corretor responde pela ficha que cria: sem pessoa da Equipe, ele não a veria. */
export const canCreateCustomer = (actor: CatalogActor): boolean =>
  !isScoped(actor) || actor.memberId !== null;

// ── Prazo ───────────────────────────────────────────────────────────────────

/** Registro que pode ser ligado a uma ficha. A visita é a de nome avulso. */
export type LinkKind = "contact" | "demand" | "visit";
export interface LinkedRecord {
  kind: LinkKind;
  id: string;
}

const linkedContact = alias(contacts, "linked_contact");
const visitContact = alias(contacts, "visit_contact");
const contactVisit = alias(visits, "contact_visit");
const linkedVisit = alias(visits, "linked_visit");
const linkedDemand = alias(demands, "linked_demand");
const ownEntry = alias(serviceHistory, "own_entry");
const entryContact = alias(contacts, "entry_contact");
const contactEntry = alias(serviceHistory, "contact_entry");
const ownTask = alias(serviceTasks, "own_task");
const taskContact = alias(contacts, "task_contact");
const contactTask = alias(serviceTasks, "contact_task");

/**
 * Data da última interação da ficha da consulta, calculada dos fatos e não de uma
 * cópia: a chegada e a última mudança de etapa dos contatos ligados, o dia das
 * visitas não canceladas (mesmo no futuro), a criação e a reabertura das demandas, as
 * notas e os retornos (#498) e a criação e a conclusão das tarefas (#499) da ficha e dos
 * contatos dela e o que a própria ficha guarda (`interacted_at`). O dia marcado na tarefa
 * não conta. Vale a data do fato, não a da ligação. Com `without`, a
 * data que ficaria sem esse registro.
 */
export function lastInteraction(without?: LinkedRecord): SQL<Date> {
  const base = customers.interactedAt;
  const other = (kind: LinkKind, id: AnyColumn) =>
    without?.kind === kind ? sql` and ${id} <> ${without.id}` : sql``;
  const contactFacts = sql`(select max(greatest(${linkedContact.createdAt}, coalesce(${linkedContact.stageChangedAt}, ${linkedContact.createdAt})))
    from ${contacts} ${sql.identifier("linked_contact")}
    where ${linkedContact.customerId} = ${customers.id}${other("contact", linkedContact.id)})`;
  const contactVisits = sql`(select max(${contactVisit.startsAt})
    from ${contacts} ${sql.identifier("visit_contact")}
    join ${visits} ${sql.identifier("contact_visit")} on ${contactVisit.contactId} = ${visitContact.id}
    where ${visitContact.customerId} = ${customers.id} and ${contactVisit.status} <> 'canceled'${other("contact", visitContact.id)})`;
  const ownVisits = sql`(select max(${linkedVisit.startsAt})
    from ${visits} ${sql.identifier("linked_visit")}
    where ${linkedVisit.customerId} = ${customers.id} and ${linkedVisit.status} <> 'canceled'${other("visit", linkedVisit.id)})`;
  const demandFacts = sql`(select max(greatest(${linkedDemand.createdAt}, coalesce(${linkedDemand.reopenedAt}, ${linkedDemand.createdAt})))
    from ${demands} ${sql.identifier("linked_demand")}
    where ${linkedDemand.customerId} = ${customers.id}${other("demand", linkedDemand.id)})`;
  const personKinds = sql.join(
    PERSON_KINDS.map((kind) => sql`${kind}`),
    sql`, `,
  );
  const ownEntries = sql`(select max(${ownEntry.createdAt})
    from ${serviceHistory} ${sql.identifier("own_entry")}
    where ${ownEntry.customerId} = ${customers.id} and ${ownEntry.kind} in (${personKinds}))`;
  const contactEntries = sql`(select max(${contactEntry.createdAt})
    from ${contacts} ${sql.identifier("entry_contact")}
    join ${serviceHistory} ${sql.identifier("contact_entry")} on ${contactEntry.contactId} = ${entryContact.id}
    where ${entryContact.customerId} = ${customers.id} and ${contactEntry.kind} in (${personKinds})${other("contact", entryContact.id)})`;
  const ownTasks = sql`(select max(greatest(${ownTask.createdAt}, coalesce(${ownTask.completedAt}, ${ownTask.createdAt})))
    from ${serviceTasks} ${sql.identifier("own_task")}
    where ${ownTask.customerId} = ${customers.id})`;
  const contactTasks = sql`(select max(greatest(${contactTask.createdAt}, coalesce(${contactTask.completedAt}, ${contactTask.createdAt})))
    from ${contacts} ${sql.identifier("task_contact")}
    join ${serviceTasks} ${sql.identifier("contact_task")} on ${contactTask.contactId} = ${taskContact.id}
    where ${taskContact.customerId} = ${customers.id}${other("contact", taskContact.id)})`;
  const facts = [
    contactFacts,
    contactVisits,
    ownVisits,
    demandFacts,
    ownEntries,
    contactEntries,
    ownTasks,
    contactTasks,
  ].map((fact) => sql`coalesce(${fact}, ${base})`);
  // O sql de fora mantém o nome da tabela nas colunas: numa consulta de uma tabela só, o
  // Drizzle o tira das colunas do primeiro nível.
  return sql`${sql`greatest(${base}, ${sql.join(facts, sql`, `)})`}`.mapWith(base) as SQL<Date>;
}

/** Prazo da ficha, em meses: o menor entre o dela e o aplicado. */
export const customerMonths = (applied?: number): SQL<number> =>
  recordMonths("customer", customers.retentionMonths, applied);

/**
 * Ficha dentro do prazo, na consulta que já lê `customers`. As consultas escondem
 * a vencida mesmo antes da limpeza. `applied` simula outro prazo aplicado.
 */
export function activeCustomer(now: Date, applied?: number, without?: LinkedRecord): SQL {
  return gte(lastInteraction(without), retentionCutoff(now, customerMonths(applied)));
}

/** O registro aponta para uma ficha dentro do prazo. `column` é o `customer_id` dele. */
export function linkedToActiveCustomer(column: AnyColumn, now: Date, applied?: number): SQL {
  return sql`exists (select 1 from ${customers} where ${customers.id} = ${column} and ${activeCustomer(now, applied)})`;
}
