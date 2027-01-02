import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNull, or, type SQL, sql } from "drizzle-orm";
import { type CatalogActor, isScoped } from "../catalog/access.js";
import { keepInteraction, lockCustomer } from "../contacts/contacts.js";
import { lockIntake } from "../contacts/distribution.js";
import { activeCustomer, canSeeCustomer, customerAccess } from "../customers/conditions.js";
import type { Database } from "../db/client.js";
import { cities, customers, demands, neighborhoods } from "../db/schema.js";
import { hasActiveConnection } from "../marketplace/credentials.js";
import { retentionInForce } from "../retention/settings.js";
import { formatWhatsapp } from "../site/settings.js";
import type { Transaction } from "../site/team.js";
import type { DemandInput } from "./forms.js";
import { type Demand, type DemandStatus, type ShareableDemand, shareableDemand } from "./model.js";
import {
  activeDemand,
  closedPastTerm,
  erasedDemand,
  expiredDemand,
  expiryWindow,
  openToChange,
} from "./retention.js";

/**
 * Demandas de compra ou aluguel (#28, ADR-013). Toda leitura e gravação do
 * painel passa por aqui com o ator: dono e assistente mantêm todas; o corretor
 * (#139), só as que cadastrou. A demanda ligada a uma ficha de cliente (#487) lê
 * dela o nome e o contato, só para quem vê a ficha. Sem ficha, os dados do cliente
 * têm prazo próprio (#574, retention.ts): a vencida já sai daqui sem eles e
 * encerrada. A única leitura para fora do painel é listShareableDemands.
 */

/** Demanda com o nome do município e do bairro, para a lista do painel. */
export interface DemandListItem extends Demand {
  cityName: string;
  stateCode: string;
  neighborhoodName: string | null;
  /** Endereço do bairro, para comparar com o bairro que o anúncio mostra. */
  neighborhoodSlug: string | null;
}

const columns = (now: Date) => ({
  id: demands.id,
  purpose: demands.purpose,
  propertyType: demands.propertyType,
  cityCode: demands.cityCode,
  neighborhoodId: demands.neighborhoodId,
  minPriceCents: demands.minPriceCents,
  maxPriceCents: demands.maxPriceCents,
  minBedrooms: demands.minBedrooms,
  minParkingSpaces: demands.minParkingSpaces,
  minArea: demands.minArea,
  customerId: demands.customerId,
  erased: sql<boolean>`(${demands.anonymizedAt} is not null or ${expiredDemand(now)})`.mapWith(
    Boolean,
  ),
  clientName: demands.clientName,
  clientContact: demands.clientContact,
  notes: demands.notes,
  visibility: demands.visibility,
  status: demands.status,
  createdByUserId: demands.createdByUserId,
  createdAt: demands.createdAt,
  updatedAt: demands.updatedAt,
  closedAt: demands.closedAt,
});

/** A demanda que perdeu os dados do cliente, ou que já passou do prazo, está encerrada e sem eles. */
const withoutClient = <T extends Demand>(demand: T): T => ({
  ...demand,
  clientName: "",
  clientContact: "",
  notes: "",
  status: "closed",
});

/** Condição SQL das demandas que o ator mantém; undefined = todas. */
export function managedDemandsFilter(actor: CatalogActor): SQL | undefined {
  return isScoped(actor) ? eq(demands.createdByUserId, actor.userId) : undefined;
}

/** A mesma regra para uma demanda já lida. */
export function canManageDemand(
  actor: CatalogActor,
  demand: Pick<Demand, "createdByUserId">,
): boolean {
  return !isScoped(actor) || demand.createdByUserId === actor.userId;
}

/** A ficha da demanda, dentro do prazo; quem decide se a pessoa a vê é withClient. */
const linkedCustomer = {
  id: customers.id,
  name: customers.name,
  phone: customers.phone,
  assignedMemberId: customers.assignedMemberId,
};
const ofDemand = (now: Date) => and(eq(demands.customerId, customers.id), activeCustomer(now));

type DemandRow<T extends Demand> = T & {
  customer: { id: string; name: string; phone: string; assignedMemberId: string | null } | null;
};

/**
 * Troca o nome e o contato da demanda ligada pelos da ficha (#487). Quem não vê a
 * ficha recebe os dois vazios, e as observações continuam: são da demanda. Com a
 * ficha vencida, nem elas, mesmo antes da limpeza.
 */
function withClient<T extends Demand>(
  { customer, ...row }: DemandRow<T>,
  actor: CatalogActor | null,
): Demand & Omit<T, "customer"> {
  const demand = row as unknown as Demand & Omit<T, "customer">;
  if (demand.customerId === null) return demand.erased ? withoutClient(demand) : demand;
  if (!customer) return { ...demand, erased: true, clientName: "", clientContact: "", notes: "" };
  if (!actor || !canSeeCustomer(actor, customer)) {
    return { ...demand, clientName: "", clientContact: "" };
  }
  return {
    ...demand,
    clientName: customer.name,
    clientContact: formatWhatsapp(customer.phone),
  };
}

function listQuery(db: Database, now: Date) {
  return db
    .select({
      ...columns(now),
      customer: linkedCustomer,
      cityName: cities.name,
      stateCode: cities.stateCode,
      neighborhoodName: neighborhoods.name,
      neighborhoodSlug: neighborhoods.slug,
    })
    .from(demands)
    .innerJoin(cities, eq(demands.cityCode, cities.ibgeCode))
    .leftJoin(neighborhoods, eq(demands.neighborhoodId, neighborhoods.id))
    .leftJoin(customers, ofDemand(now));
}

/** Demandas do ator, as alteradas mais recentemente no topo. */
export async function listDemands(
  db: Database,
  actor: CatalogActor,
  status?: DemandStatus,
  now = new Date(),
): Promise<DemandListItem[]> {
  const inStatus = {
    active: activeDemand(now),
    closed: or(eq(demands.status, "closed"), expiredDemand(now)),
  };
  const rows = await listQuery(db, now)
    .where(and(managedDemandsFilter(actor), status && inStatus[status]))
    .orderBy(desc(demands.updatedAt));
  return rows.map((row) => withClient(row, actor));
}

/** Demandas de uma ficha de cliente que o ator já podia ver (#487), as ativas primeiro. */
export async function listCustomerDemands(
  db: Database,
  actor: CatalogActor,
  customerId: string,
  now = new Date(),
): Promise<DemandListItem[]> {
  const rows = await listQuery(db, now)
    .where(and(eq(demands.customerId, customerId), managedDemandsFilter(actor)))
    .orderBy(asc(demands.status), desc(demands.updatedAt));
  return rows.map((row) => withClient(row, actor));
}

/**
 * Condição das demandas pelas quais a pessoa responde (#492): as que cadastrou
 * e, para o dono, também as que ficaram sem autor (acesso removido ou importação).
 */
function responsibleFilter(actor: Pick<CatalogActor, "userId" | "role">): SQL | undefined {
  const own = eq(demands.createdByUserId, actor.userId);
  return actor.role === "owner" ? or(own, isNull(demands.createdByUserId)) : own;
}

/** Demandas ativas pelas quais a pessoa responde: é sobre elas que ela é avisada. */
export async function listResponsibleDemands(
  db: Database,
  actor: Pick<CatalogActor, "userId" | "role"> & Partial<CatalogActor>,
  now = new Date(),
): Promise<DemandListItem[]> {
  const rows = await listQuery(db, now)
    .where(and(activeDemand(now), responsibleFilter(actor)))
    .orderBy(desc(demands.updatedAt));
  return rows.map((row) => withClient(row, { ...actor, memberId: actor.memberId ?? null }));
}

/**
 * Todas as demandas ativas, sem escopo: só para o aviso no celular (#492), que
 * separa por responsável antes de contar. Nenhuma tela usa esta leitura, e o nome
 * de uma ficha de cliente não sai nela.
 */
export async function listAllActiveDemands(
  db: Database,
  now = new Date(),
): Promise<DemandListItem[]> {
  const rows = await listQuery(db, now).where(activeDemand(now));
  return rows.map((row) => withClient(row, null));
}

/** A demanda da página de leitura, com a região; a mesma regra de findDemand. */
export async function findDemandItem(
  db: Database,
  actor: CatalogActor,
  id: string,
  now = new Date(),
): Promise<DemandListItem | undefined> {
  const [row] = await listQuery(db, now)
    .where(and(eq(demands.id, id), managedDemandsFilter(actor)))
    .limit(1);
  return row && withClient(row, actor);
}

/**
 * Uma demanda que o ator mantém. Devolve undefined tanto para a inexistente
 * quanto para a de outro corretor, sem revelar que ela existe.
 */
export async function findDemand(
  db: Database | Transaction,
  actor: CatalogActor,
  id: string,
  now = new Date(),
): Promise<Demand | undefined> {
  const [row] = await db
    .select({ ...columns(now), customer: linkedCustomer })
    .from(demands)
    .leftJoin(customers, ofDemand(now))
    .where(eq(demands.id, id))
    .limit(1);
  if (!row || !canManageDemand(actor, row)) return undefined;
  return withClient(row, actor);
}

/**
 * Cadastra a demanda. Com `customerId`, ela nasce ligada à ficha de cliente (#487)
 * e sem o nome e o contato em texto; a ficha que o ator não vê é ignorada, e a
 * demanda fica com o que foi digitado.
 */
export async function createDemand(
  db: Database,
  actor: CatalogActor,
  input: DemandInput,
  now = new Date(),
  customerId: string | null = null,
): Promise<string> {
  const id = randomUUID();
  await db.transaction(async (tx) => {
    const [customer] = customerId
      ? await tx
          .select({ id: customers.id })
          .from(customers)
          .where(and(eq(customers.id, customerId), customerAccess(actor), activeCustomer(now)))
          .limit(1)
          .for("update")
      : [];
    await tx.insert(demands).values({
      id,
      ...input,
      ...(customer ? { customerId: customer.id, clientName: "", clientContact: "" } : {}),
      status: "active",
      retentionMonths: await retentionInForce(tx, "contact"),
      createdByUserId: actor.userId,
      createdAt: now,
      updatedAt: now,
      closedAt: null,
    });
  });
  return id;
}

/**
 * Grava a edição; null se a demanda não existe, não é do ator ou já perdeu os dados
 * do cliente: um formulário aberto antes não os traz de volta. Na ativa, a edição
 * adia o prazo deles (#574). A demanda ligada a uma ficha continua sem o nome e o
 * contato em texto (#487). "reopen-first": a demanda foi encerrada há mais tempo que o
 * prazo, e os dados do cliente seriam apagados assim que gravados; nada muda.
 */
export async function updateDemand(
  db: Database,
  actor: CatalogActor,
  id: string,
  input: DemandInput,
  now = new Date(),
): Promise<"saved" | "reopen-first" | null> {
  const demand = await findDemand(db, actor, id, now);
  if (!demand || demand.erased) return null;
  const { clientName, clientContact, ...rest } = input;
  return db.transaction(async (tx) => {
    // A trava lê a ligação de agora: a demanda pode ter ganhado ou perdido a ficha com a tela aberta.
    const [row] = await tx
      .select({
        customerId: demands.customerId,
        pastTerm: sql<boolean>`${closedPastTerm(now)}`.mapWith(Boolean),
      })
      .from(demands)
      .where(and(eq(demands.id, id), openToChange(now)))
      .limit(1)
      .for("update");
    if (!row) return null;
    if (row.pastTerm && (clientName || clientContact || rest.notes)) return "reopen-first";
    await tx
      .update(demands)
      .set({
        ...rest,
        ...(row.customerId ? {} : { clientName, clientContact }),
        updatedAt: now,
      })
      .where(eq(demands.id, id));
    return "saved";
  });
}

/**
 * Encerra ("closed") ou reabre ("active") a demanda. Encerrar grava a data e
 * tira a demanda de qualquer compartilhamento; reabrir mantém a visibilidade. A que
 * perdeu os dados do cliente não muda: reabrir uma demanda vencida contaria como
 * atendimento e traria de volta os dados (#574) ou a ficha (#487).
 */
export async function setDemandStatus(
  db: Database,
  actor: CatalogActor,
  id: string,
  status: DemandStatus,
  now = new Date(),
): Promise<boolean> {
  const demand = await findDemand(db, actor, id, now);
  if (!demand || demand.erased) return false;
  if (demand.status === status) return true;
  const [result] = await db
    .update(demands)
    .set({
      status,
      updatedAt: now,
      ...(status === "closed" ? { closedAt: now } : { closedAt: null, reopenedAt: now }),
    })
    .where(and(eq(demands.id, id), openToChange(now)));
  return result.affectedRows > 0;
}

/**
 * "Ainda procura" (#574): o prazo dos dados do cliente recomeça hoje. Só vale na
 * demanda ativa e sem ficha, porque a ligada segue a ficha; nas outras, nada muda
 * ("unchanged"). Null para a que o ator não vê ou que já perdeu os dados.
 */
export async function renewDemand(
  db: Database,
  actor: CatalogActor,
  id: string,
  now = new Date(),
): Promise<"renewed" | "unchanged" | null> {
  const demand = await findDemand(db, actor, id, now);
  if (!demand || demand.erased) return null;
  const [result] = await db
    .update(demands)
    .set({ updatedAt: now })
    .where(
      and(eq(demands.id, id), isNull(demands.customerId), activeDemand(now), openToChange(now)),
    );
  return result.affectedRows > 0 ? "renewed" : "unchanged";
}

/**
 * "Apagar agora" (#574, ADR-011): tira o nome, o contato e as observações, encerra a
 * demanda e deixa só os critérios, para consulta. A ficha ligada continua, como no
 * contato, e guarda o dia da interação desta demanda. False para a que o ator não vê
 * ou que já perdeu os dados.
 */
export async function eraseDemand(
  db: Database,
  actor: CatalogActor,
  id: string,
  now = new Date(),
): Promise<boolean> {
  const demand = await findDemand(db, actor, id, now);
  if (!demand || demand.erased) return false;
  return db.transaction(async (tx) => {
    // A mesma trava de quem liga a demanda a uma ficha, e a ficha antes do registro.
    await lockIntake(tx);
    const [link] = await tx
      .select({
        customerId: demands.customerId,
        createdAt: demands.createdAt,
        reopenedAt: demands.reopenedAt,
      })
      .from(demands)
      .where(eq(demands.id, id))
      .limit(1);
    if (link?.customerId) {
      await lockCustomer(tx, link.customerId);
      await keepInteraction(tx, link.customerId, link.createdAt, link.reopenedAt);
    }
    const [result] = await tx
      .update(demands)
      .set(erasedDemand(now))
      .where(and(eq(demands.id, id), isNull(demands.anonymizedAt)));
    return result.affectedRows > 0;
  });
}

/** Demanda ativa perto de perder os dados do cliente, para as pendências do Início. */
export type ExpiringDemand = DemandListItem & { expiresAt: Date };

/**
 * Demandas ativas do ator que perdem os dados do cliente nos próximos 30 dias, da
 * mais urgente à menos. Uma redução do prazo que entra em vigor nessa janela conta.
 */
export async function listExpiringDemands(
  db: Database,
  actor: CatalogActor,
  now = new Date(),
): Promise<ExpiringDemand[]> {
  const window = await expiryWindow(db, now);
  const where = and(managedDemandsFilter(actor), eq(demands.status, "active"), window.expiring);
  const dates = await db
    .select({ id: demands.id, ...window.columns })
    .from(demands)
    .where(where);
  if (dates.length === 0) return [];
  const expiresAt = new Map(dates.map((row) => [row.id, window.date(row)]));
  const rows = await listQuery(db, now).where(where);
  return rows
    .flatMap((row) => {
      const at = expiresAt.get(row.id);
      return at ? [{ ...withClient(row, actor), expiresAt: at }] : [];
    })
    .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime() || a.id.localeCompare(b.id));
}

/**
 * Única leitura das demandas para fora do painel (ADR-013). Sem conexão ativa
 * com algum marketplace, não há nada para compartilhar. Com ela, só as demandas
 * ativas e marcadas para o marketplace, pela projeção sem os dados do cliente.
 */
export async function listShareableDemands(
  db: Database,
  now = new Date(),
): Promise<ShareableDemand[]> {
  if (!(await hasActiveConnection(db))) return [];
  const rows = await db
    .select(columns(now))
    .from(demands)
    .where(and(activeDemand(now), eq(demands.visibility, "marketplace")))
    .orderBy(desc(demands.updatedAt));
  // A regra é conferida de novo na projeção, para a consulta e a regra nunca divergirem.
  return rows.map(shareableDemand).filter((demand): demand is ShareableDemand => demand !== null);
}

/**
 * Todas as demandas, para a exportação (#25), só com os critérios (#574): o nome, o
 * contato e as observações do cliente ficam nesta instalação, com ou sem ficha.
 */
export async function listAllDemands(db: Database, now = new Date()): Promise<Demand[]> {
  const rows = await db
    .select(columns(now))
    .from(demands)
    .orderBy(asc(demands.createdAt), asc(demands.id));
  return rows.map((row) =>
    row.erased ? withoutClient(row) : { ...row, clientName: "", clientContact: "", notes: "" },
  );
}
