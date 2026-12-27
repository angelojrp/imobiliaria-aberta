import { randomUUID } from "node:crypto";
import { and, asc, count, eq, isNull, ne, not, type SQL, sql } from "drizzle-orm";
import { eraseVisitNamesIn, findVisit, pastVisitTerm } from "../agenda/visits.js";
import type { CatalogActor } from "../catalog/access.js";
import {
  anonymizeIn,
  dayOf,
  findContact,
  lockCustomer,
  pastOwnTerm,
  personSearch,
} from "../contacts/contacts.js";
import { lockIntake } from "../contacts/distribution.js";
import type { Database } from "../db/client.js";
import { contacts, customers, demands, teamMembers, users, visits } from "../db/schema.js";
import { findDemand } from "../demands/demands.js";
import { insertEntry } from "../history/entries.js";
import { readRetention } from "../retention/settings.js";
import { normalizeEmail, normalizeWhatsapp } from "../site/settings.js";
import type { Transaction } from "../site/team.js";
import {
  activeCustomer,
  customerAccess,
  customerMonths,
  type LinkedRecord,
  lastInteraction,
} from "./conditions.js";
import type { CustomerData } from "./model.js";

/**
 * Fichas de cliente (#487, ADR-011, emenda da #486). Toda leitura do painel passa
 * por aqui com o ator: dono e assistente veem todas; o corretor, só as que têm ele
 * como responsável. A ficha alheia, a inexistente e a vencida dão o mesmo null. Ver
 * a ficha não abre os registros ligados: cada lista continua com a regra dela.
 */

/** Fichas por página na lista. */
export const CUSTOMER_PAGE_SIZE = 30;
/** Fichas com o mesmo telefone mostradas na sugestão. */
const SAME_PHONE_LIMIT = 5;
/** Fichas oferecidas em "Ligar a uma ficha". */
export const CUSTOMER_CHOICES = 200;
/** Antecedência do aviso nas pendências (ADR-011). */
export const EXPIRY_NOTICE_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface CustomerSummary {
  id: string;
  name: string;
  phone: string;
  assignedMemberId: string | null;
  assignedName: string | null;
  lastInteraction: Date;
  /** Quando a ficha vence, se nada mais acontecer. */
  expiresAt: Date;
}

export interface CustomerDetail extends CustomerSummary {
  email: string | null;
  notes: string;
  consentVersion: string;
  consentOn: string;
  /** Prazo que o texto mostrava, em meses. */
  promisedMonths: number;
  /** Prazo que vale para a ficha, em meses: o menor entre o prometido e o aplicado. */
  months: number;
  /** Quem criou a ficha; null sem o acesso da pessoa. */
  registeredByName: string | null;
  createdAt: Date;
}

/** Fim do prazo da ficha: a última interação somada do prazo dela. */
const expiry = (applied?: number): SQL<Date> =>
  sql`${sql`date_add(${lastInteraction()}, interval ${customerMonths(applied)} month)`}`.mapWith(
    customers.interactedAt,
  ) as SQL<Date>;

const summaryColumns = () => ({
  id: customers.id,
  name: customers.name,
  phone: customers.phone,
  assignedMemberId: customers.assignedMemberId,
  assignedName: teamMembers.name,
  lastInteraction: lastInteraction(),
  expiresAt: expiry(),
});

const visibleTo = (actor: CatalogActor, now: Date) =>
  and(customerAccess(actor), activeCustomer(now));

function summaries(db: Database | Transaction) {
  return db
    .select(summaryColumns())
    .from(customers)
    .leftJoin(teamMembers, eq(customers.assignedMemberId, teamMembers.id))
    .$dynamic();
}

/** Fichas que o ator vê, por nome. */
export async function listCustomers(
  db: Database,
  actor: CatalogActor,
  now: Date,
  { search = "", limit, offset = 0 }: { search?: string; limit: number; offset?: number },
): Promise<CustomerSummary[]> {
  return summaries(db)
    .where(and(visibleTo(actor, now), personSearch(customers, search)))
    .orderBy(asc(customers.name), asc(customers.id))
    .limit(limit)
    .offset(offset);
}

export async function countCustomers(
  db: Database,
  actor: CatalogActor,
  now: Date,
  search = "",
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(customers)
    .where(and(visibleTo(actor, now), personSearch(customers, search)));
  return row?.total ?? 0;
}

/** Uma ficha que o ator vê, ou null: a rota responde o mesmo 404 em todos os casos. */
export async function findCustomer(
  db: Database,
  actor: CatalogActor,
  id: string,
  now: Date,
): Promise<CustomerDetail | null> {
  const [row] = await db
    .select({
      ...summaryColumns(),
      email: customers.email,
      notes: customers.notes,
      consentVersion: customers.consentVersion,
      consentOn: customers.consentOn,
      promisedMonths: customers.retentionMonths,
      months: sql<number>`${customerMonths()}`.mapWith(Number),
      registeredByName: users.name,
      createdAt: customers.createdAt,
    })
    .from(customers)
    .leftJoin(teamMembers, eq(customers.assignedMemberId, teamMembers.id))
    .leftJoin(users, eq(customers.registeredByUserId, users.id))
    .where(and(eq(customers.id, id), visibleTo(actor, now)))
    .limit(1);
  return row ?? null;
}

/**
 * Fichas com o mesmo telefone, só entre as que o ator vê: a ficha de outro
 * corretor não aparece, nem como aviso de que existe (ADR-011).
 */
export async function listSamePhone(
  db: Database | Transaction,
  actor: CatalogActor,
  phone: string,
  now: Date,
  exceptId?: string,
): Promise<CustomerSummary[]> {
  return summaries(db)
    .where(
      and(
        eq(customers.phone, phone),
        visibleTo(actor, now),
        exceptId ? ne(customers.id, exceptId) : undefined,
      ),
    )
    .orderBy(asc(customers.name), asc(customers.id))
    .limit(SAME_PHONE_LIMIT);
}

// ── Registros que viram ou se ligam a uma ficha ─────────────────────────────

/** Registro que o ator vê e ainda não tem ficha, com o que serve para preencher uma. */
export interface LinkSource extends LinkedRecord {
  name: string;
  /** Só dígitos, com o DDI, ou vazio. */
  phone: string;
  email: string;
  /** Pessoa da Equipe que já atende, sugerida como responsável. */
  assignedMemberId: string | null;
}

export type LinkSourceResult =
  | { state: "open"; source: LinkSource }
  /** Já tem ficha: a tela volta ao registro. */
  | { state: "linked" }
  | null;

const memberOfUser = async (db: Database, userId: string | null): Promise<string | null> => {
  if (userId === null) return null;
  const [row] = await db
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .where(eq(teamMembers.userId, userId))
    .limit(1);
  return row?.id ?? null;
};

/**
 * O registro de onde a ficha sai, pela regra de acesso dele. Null para o que o
 * ator não vê e para o que não vira ficha: o pedido do proprietário (ADR-011), a
 * visita de um contato (a ficha é a do contato) e o registro já sem nome.
 */
export async function findLinkSource(
  db: Database,
  actor: CatalogActor,
  record: LinkedRecord,
  now: Date,
): Promise<LinkSourceResult> {
  const { kind, id } = record;
  if (kind === "contact") {
    const contact = await findContact(db, actor, id, now);
    if (!contact || contact.kind === "owner") return null;
    if (contact.customerId) return { state: "linked" };
    const { name, phone, email, assignedMemberId } = contact;
    return {
      state: "open",
      source: { kind, id, name, phone, email: email ?? "", assignedMemberId },
    };
  }
  if (kind === "visit") {
    const visit = await findVisit(db, actor, id, now);
    if (!visit || visit.contactId !== null || visit.name === null) return null;
    if (visit.customerId) return { state: "linked" };
    return {
      state: "open",
      source: {
        kind,
        id,
        name: visit.name,
        phone: "",
        email: "",
        assignedMemberId: await memberOfUser(db, visit.agentUserId),
      },
    };
  }
  const demand = await findDemand(db, actor, id, now);
  if (!demand || demand.erased) return null;
  if (demand.customerId) return { state: "linked" };
  return {
    state: "open",
    source: {
      kind,
      id,
      name: demand.clientName,
      // O contato da demanda é texto livre: só aproveita o que é um telefone ou um e-mail.
      phone: normalizeWhatsapp(demand.clientContact) ?? "",
      email: normalizeEmail(demand.clientContact) ?? "",
      assignedMemberId: await memberOfUser(db, demand.createdByUserId),
    },
  };
}

/** A ficha do registro, para a seção "Ficha de cliente" das telas de contato, visita e demanda. */
export type CustomerLink =
  | { state: "linked"; customer: CustomerSummary }
  /** A pessoa vê o registro, mas não a ficha: a tela não diz de quem é. */
  | { state: "hidden" }
  /** Sem ficha: as do mesmo telefone, sugeridas, e todas as que a pessoa pode escolher. */
  | { state: "none"; samePhone: CustomerSummary[]; choices: CustomerSummary[] };

export async function loadCustomerLink(
  db: Database,
  actor: CatalogActor,
  { customerId, phone }: { customerId: string | null; phone: string | null },
  now: Date,
): Promise<CustomerLink> {
  if (customerId !== null) {
    const [customer] = await summaries(db)
      .where(and(eq(customers.id, customerId), visibleTo(actor, now)))
      .limit(1);
    return customer ? { state: "linked", customer } : { state: "hidden" };
  }
  const [samePhone, choices] = await Promise.all([
    phone ? listSamePhone(db, actor, phone, now) : [],
    listCustomers(db, actor, now, { limit: CUSTOMER_CHOICES }),
  ]);
  return { state: "none", samePhone, choices };
}

/**
 * Liga o registro à ficha, na transação aberta. False se ele já tem ficha ou foi
 * apagado nesse meio-tempo: dois cliques não ligam duas vezes. A demanda deixa de
 * guardar o nome e o contato em texto livre. A data de alteração do registro não
 * muda, porque ligar não é atendimento.
 */
async function linkIn(
  tx: Transaction,
  customerId: string,
  { kind, id }: LinkedRecord,
): Promise<boolean> {
  if (kind === "contact") {
    const [result] = await tx
      .update(contacts)
      .set({ customerId })
      .where(
        and(
          eq(contacts.id, id),
          isNull(contacts.customerId),
          isNull(contacts.anonymizedAt),
          ne(contacts.kind, "owner"),
        ),
      );
    return result.affectedRows > 0;
  }
  if (kind === "visit") {
    const [result] = await tx
      .update(visits)
      .set({ customerId })
      .where(
        and(
          eq(visits.id, id),
          isNull(visits.customerId),
          isNull(visits.contactId),
          isNull(visits.anonymizedAt),
        ),
      );
    return result.affectedRows > 0;
  }
  const [result] = await tx
    .update(demands)
    .set({ customerId, clientName: "", clientContact: "" })
    .where(and(eq(demands.id, id), isNull(demands.customerId), isNull(demands.anonymizedAt)));
  return result.affectedRows > 0;
}

/** Desfaz a transação quando o registro mudou depois da conferência. */
class LinkLost extends Error {}

export type CreateCustomerResult =
  | { outcome: "created"; id: string }
  /** Há ficha com o mesmo telefone, entre as que o ator vê: nada foi gravado. */
  | { outcome: "same-phone"; customers: CustomerSummary[] }
  /** O registro de origem ganhou ficha ou foi apagado com a tela aberta. */
  | { outcome: "source-changed" }
  /** A pessoa escolhida saiu da Equipe com a tela aberta. */
  | { outcome: "invalid-member" };

export interface NewCustomer extends CustomerData {
  assignedMemberId: string | null;
  consentVersion: string;
  consentOn: string;
  retentionMonths: number;
}

/**
 * Cria a ficha e liga o registro de onde ela saiu. Só por ação de uma pessoa no
 * painel, com a concordância registrada (ADR-011). A trava da entrada dos contatos
 * (lockIntake) faz o segundo de dois cliques encontrar a ficha do primeiro.
 */
export async function createCustomer(
  db: Database,
  actor: CatalogActor,
  data: NewCustomer,
  {
    source,
    allowSamePhone,
    now,
  }: { source: LinkedRecord | null; allowSamePhone: boolean; now: Date },
): Promise<CreateCustomerResult> {
  try {
    return await db.transaction(async (tx): Promise<CreateCustomerResult> => {
      await lockIntake(tx);
      if (data.assignedMemberId !== null && !(await lockMember(tx, data.assignedMemberId))) {
        return { outcome: "invalid-member" };
      }
      if (!allowSamePhone) {
        const same = await listSamePhone(tx, actor, data.phone, now);
        if (same.length > 0) return { outcome: "same-phone", customers: same };
      }
      const id = randomUUID();
      await tx.insert(customers).values({
        ...data,
        id,
        registeredByUserId: actor.userId,
        interactedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      if (source && !(await linkIn(tx, id, source))) throw new LinkLost();
      return { outcome: "created", id };
    });
  } catch (error) {
    if (error instanceof LinkLost) return { outcome: "source-changed" };
    throw error;
  }
}

/** Trava a pessoa da Equipe antes da ficha, na mesma ordem de reassignContact. */
async function lockMember(tx: Transaction, id: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .where(eq(teamMembers.id, id))
    .limit(1)
    .for("update");
  return row !== undefined;
}

/**
 * Liga o registro a uma ficha que já existe. Quem chama já conferiu que o ator vê
 * os dois; false se a ficha ou o registro mudou nesse meio-tempo. Com a trava da
 * entrada, quem apaga o contato ao mesmo tempo sempre enxerga a ligação.
 */
export async function linkToCustomer(
  db: Database,
  customerId: string,
  record: LinkedRecord,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await lockIntake(tx);
    return (await lockCustomer(tx, customerId)) && linkIn(tx, customerId, record);
  });
}

/** O que acontece ao desligar um registro, para a tela avisar antes. */
export interface UnlinkEffect {
  /** O registro já passou do prazo do formulário: a limpeza seguinte o apaga. */
  recordExpires: boolean;
  /** Sem ele, a ficha fica sem interação dentro do prazo: a limpeza seguinte a apaga. */
  customerExpires: boolean;
}

export async function unlinkEffect(
  db: Database,
  customerId: string,
  record: LinkedRecord,
  now: Date,
): Promise<UnlinkEffect> {
  const { kind, id } = record;
  const [left] = await db
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.id, customerId), activeCustomer(now, undefined, record)))
    .limit(1);
  return {
    recordExpires:
      kind === "contact"
        ? await pastOwnTerm(db, id, now)
        : kind === "visit"
          ? await pastVisitTerm(db, id, now)
          : false,
    customerExpires: left === undefined,
  };
}

/**
 * Desliga o registro da ficha: ele volta ao prazo do formulário. A demanda não
 * recebe o nome de volta, porque a concordância é a da ficha.
 */
export async function unlinkFromCustomer(
  db: Database,
  customerId: string,
  { kind, id }: LinkedRecord,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    if (!(await lockCustomer(tx, customerId))) return false;
    const table = { contact: contacts, visit: visits, demand: demands }[kind];
    const [result] = await tx
      .update(table)
      .set({ customerId: null })
      .where(and(eq(table.id, id), eq(table.customerId, customerId)));
    return result.affectedRows > 0;
  });
}

// ── Mudanças na ficha ───────────────────────────────────────────────────────

/** Corrige os dados da pessoa. Não conta como atendimento: o prazo não recomeça. */
export async function updateCustomer(
  db: Database,
  id: string,
  data: CustomerData,
  now: Date,
): Promise<void> {
  await db
    .update(customers)
    .set({ ...data, updatedAt: now })
    .where(eq(customers.id, id));
}

/** Troca o responsável (só dono e assistente); null deixa a ficha sem corretor. */
export async function reassignCustomer(
  db: Database,
  id: string,
  memberId: string | null,
  now: Date,
  authorUserId: string | null = null,
): Promise<"changed" | "invalid-member" | "not-found"> {
  return db.transaction(async (tx) => {
    if (memberId !== null && !(await lockMember(tx, memberId))) return "invalid-member";
    if (!(await lockCustomer(tx, id))) return "not-found";
    const [current] = await tx
      .select({ memberId: customers.assignedMemberId })
      .from(customers)
      .where(eq(customers.id, id))
      .limit(1);
    if (current?.memberId === memberId) return "changed";
    await tx
      .update(customers)
      .set({ assignedMemberId: memberId, updatedAt: now })
      .where(eq(customers.id, id));
    await insertEntry(
      tx,
      { customerId: id },
      memberId === null ? { kind: "unassigned" } : { kind: "assigned", memberId },
      authorUserId,
      now,
    );
    return "changed";
  });
}

// ── Exclusão e prazo ────────────────────────────────────────────────────────

/**
 * Apaga a ficha, com o histórico dela (#498, em cascata), e o que identifica a pessoa
 * nos registros ligados, tudo na mesma transação (ADR-011): o contato e a visita ficam
 * só para as contagens, e a demanda perde o nome, o contato e as observações, é
 * encerrada e fica só para consulta. Com `onlyExpired`, confere de novo o prazo depois da trava: um atendimento de última
 * hora salva a ficha.
 */
export async function eraseCustomer(
  db: Database,
  id: string,
  now: Date,
  options: { onlyExpired?: boolean } = {},
): Promise<boolean> {
  return db.transaction((tx) => eraseCustomerIn(tx, id, now, options));
}

async function eraseCustomerIn(
  tx: Transaction,
  id: string,
  now: Date,
  { onlyExpired = false }: { onlyExpired?: boolean } = {},
): Promise<boolean> {
  if (!(await lockCustomer(tx, id))) return false;
  if (onlyExpired) {
    const [active] = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.id, id), activeCustomer(now)))
      .limit(1);
    if (active) return false;
  }
  const linked = await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(eq(contacts.customerId, id));
  if (linked.length > 0) {
    await anonymizeIn(
      tx,
      linked.map((row) => row.id),
      now,
    );
  }
  const ownVisits = await tx
    .select({ id: visits.id })
    .from(visits)
    .where(eq(visits.customerId, id));
  await eraseVisitNamesIn(
    tx,
    ownVisits.map((row) => row.id),
    now,
  );
  await tx
    .update(demands)
    .set({
      customerId: null,
      clientName: "",
      clientContact: "",
      notes: "",
      status: "closed",
      anonymizedAt: dayOf(now),
      closedAt: sql`coalesce(${demands.closedAt}, ${sql.param(now, demands.closedAt)})`,
      updatedAt: now,
    })
    .where(eq(demands.customerId, id));
  await tx.delete(customers).where(eq(customers.id, id));
  return true;
}

/**
 * Aplica o prazo da ficha ligada à visita, direto ou pelo contato, antes de alguém
 * agir nela. Sem isso, remarcar ou reabrir a visita entre o vencimento e a limpeza
 * contaria como atendimento e traria de volta uma ficha que já não podia existir.
 */
export async function settleVisitCustomer(
  db: Database,
  visitId: string,
  now: Date = new Date(),
): Promise<void> {
  const [row] = await db
    .select({ own: visits.customerId, ofContact: contacts.customerId })
    .from(visits)
    .leftJoin(contacts, eq(visits.contactId, contacts.id))
    .where(eq(visits.id, visitId))
    .limit(1);
  const customerId = row?.own ?? row?.ofContact;
  if (customerId) await eraseCustomer(db, customerId, now, { onlyExpired: true });
}

/**
 * "Apagar meus dados" do e-mail (ADR-011): a pessoa pediu para sair, então a ficha
 * do contato vai junto, com tudo o que está ligado a ela. Tudo numa transação, com a
 * trava de quem liga o contato a uma ficha: nenhuma ligação passa no meio.
 */
export async function eraseContactPerson(
  db: Database,
  contactId: string,
  now: Date = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockIntake(tx);
    const [row] = await tx
      .select({ customerId: contacts.customerId })
      .from(contacts)
      .where(eq(contacts.id, contactId))
      .limit(1);
    if (row?.customerId) await eraseCustomerIn(tx, row.customerId, now);
    // Cobre o contato sem ficha e o desligado nesse meio-tempo; já apagado, não muda nada.
    await anonymizeIn(tx, [contactId], now);
  });
}

/** Aplica o prazo das fichas (ADR-011 §3), idempotente. Devolve quantas saíram. */
export async function purgeExpiredCustomers(db: Database, now: Date): Promise<number> {
  const expired = await db
    .select({ id: customers.id })
    .from(customers)
    .where(not(activeCustomer(now)));
  let erased = 0;
  for (const { id } of expired) {
    if (await eraseCustomer(db, id, now, { onlyExpired: true })) erased += 1;
  }
  return erased;
}

/** Ficha perto de vencer, para as pendências do Início. */
export type ExpiringCustomer = Pick<CustomerSummary, "id" | "name" | "assignedName"> & {
  expiresAt: Date;
};

/**
 * Fichas que o ator vê e que vencem nos próximos 30 dias, da mais urgente à menos.
 * Uma redução do prazo que entra em vigor nessa janela também conta: é ela que
 * apagaria a ficha.
 */
export async function listExpiringCustomers(
  db: Database,
  actor: CatalogActor,
  now: Date,
): Promise<ExpiringCustomer[]> {
  const horizon = new Date(now.getTime() + EXPIRY_NOTICE_DAYS * DAY_MS);
  const { reduction } = await readRetention(db, "customer");
  const next = reduction && reduction.at <= horizon ? reduction : null;
  const rows = await db
    .select({
      id: customers.id,
      name: customers.name,
      assignedName: teamMembers.name,
      current: expiry(),
      reduced: expiry(next?.months),
    })
    .from(customers)
    .leftJoin(teamMembers, eq(customers.assignedMemberId, teamMembers.id))
    .where(and(visibleTo(actor, now), not(activeCustomer(horizon, next?.months))));
  return rows
    .map(({ current, reduced, ...row }) => {
      // A redução só apaga a partir do dia dela, e nunca depois do prazo de hoje.
      const applied = Math.max(reduced.getTime(), next?.at.getTime() ?? 0);
      return { ...row, expiresAt: new Date(Math.min(applied, current.getTime())) };
    })
    .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime() || a.id.localeCompare(b.id));
}

/** Fichas que saem em `at` só porque o prazo aplicado passou a `months` (fim da carência). */
export async function countCustomersErasedByReduction(
  db: Database,
  months: number,
  at: Date,
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(customers)
    .where(and(activeCustomer(at), not(activeCustomer(at, months))));
  return row?.total ?? 0;
}

/** Fichas guardadas que registraram a concordância com uma versão do termo (#484). */
export async function countAcceptedCustomers(
  db: Database,
  version: string,
  now: Date,
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(customers)
    .where(and(eq(customers.consentVersion, version), activeCustomer(now)));
  return row?.total ?? 0;
}
