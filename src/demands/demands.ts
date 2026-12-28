import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNull, or, type SQL, sql } from "drizzle-orm";
import { type CatalogActor, isScoped } from "../catalog/access.js";
import { activeCustomer, canSeeCustomer, customerAccess } from "../customers/conditions.js";
import type { Database } from "../db/client.js";
import { cities, customers, demands, neighborhoods } from "../db/schema.js";
import { hasActiveConnection } from "../marketplace/credentials.js";
import { formatWhatsapp } from "../site/settings.js";
import type { Transaction } from "../site/team.js";
import type { DemandInput } from "./forms.js";
import { type Demand, type DemandStatus, type ShareableDemand, shareableDemand } from "./model.js";

/**
 * Demandas de compra ou aluguel (#28, ADR-013). Toda leitura e gravação do
 * painel passa por aqui com o ator: dono e assistente mantêm todas; o corretor
 * (#139), só as que cadastrou. A demanda ligada a uma ficha de cliente (#487) lê
 * dela o nome e o contato, só para quem vê a ficha. A única leitura para fora do
 * painel é listShareableDemands.
 */

/** Demanda com o nome do município e do bairro, para a lista do painel. */
export interface DemandListItem extends Demand {
  cityName: string;
  stateCode: string;
  neighborhoodName: string | null;
  /** Endereço do bairro, para comparar com o bairro que o anúncio mostra. */
  neighborhoodSlug: string | null;
}

const columns = {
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
  erased: sql<boolean>`${demands.anonymizedAt} is not null`.mapWith(Boolean),
  clientName: demands.clientName,
  clientContact: demands.clientContact,
  notes: demands.notes,
  visibility: demands.visibility,
  status: demands.status,
  createdByUserId: demands.createdByUserId,
  createdAt: demands.createdAt,
  updatedAt: demands.updatedAt,
  closedAt: demands.closedAt,
};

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
  if (demand.customerId === null) return demand;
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
      ...columns,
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
  const rows = await listQuery(db, now)
    .where(and(managedDemandsFilter(actor), status ? eq(demands.status, status) : undefined))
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
    .where(and(eq(demands.status, "active"), responsibleFilter(actor)))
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
  const rows = await listQuery(db, now).where(eq(demands.status, "active"));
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
    .select({ ...columns, customer: linkedCustomer })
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
      createdByUserId: actor.userId,
      createdAt: now,
      updatedAt: now,
      closedAt: null,
    });
  });
  return id;
}

/**
 * Grava a edição; false se a demanda não existe, não é do ator ou já perdeu os dados
 * do cliente com a ficha: um formulário aberto antes não os traz de volta. A demanda
 * ligada a uma ficha continua sem o nome e o contato em texto (#487).
 */
export async function updateDemand(
  db: Database,
  actor: CatalogActor,
  id: string,
  input: DemandInput,
  now = new Date(),
): Promise<boolean> {
  const demand = await findDemand(db, actor, id, now);
  if (!demand || demand.erased) return false;
  const { clientName, clientContact, ...rest } = input;
  return db.transaction(async (tx) => {
    // A trava lê a ligação de agora: a demanda pode ter ganhado ou perdido a ficha com a tela aberta.
    const [row] = await tx
      .select({ customerId: demands.customerId })
      .from(demands)
      .where(and(eq(demands.id, id), isNull(demands.anonymizedAt)))
      .limit(1)
      .for("update");
    if (!row) return false;
    await tx
      .update(demands)
      .set({
        ...rest,
        ...(row.customerId ? {} : { clientName, clientContact }),
        updatedAt: now,
      })
      .where(eq(demands.id, id));
    return true;
  });
}

/**
 * Encerra ("closed") ou reabre ("active") a demanda. Encerrar grava a data e
 * tira a demanda de qualquer compartilhamento; reabrir mantém a visibilidade. A que
 * perdeu os dados do cliente com a ficha (#487) não muda: reabrir uma demanda de ficha
 * vencida contaria como atendimento e traria a ficha de volta.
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
    .where(and(eq(demands.id, id), isNull(demands.anonymizedAt)));
  return result.affectedRows > 0;
}

/**
 * Única leitura das demandas para fora do painel (ADR-013). Sem conexão ativa
 * com algum marketplace, não há nada para compartilhar. Com ela, só as demandas
 * ativas e marcadas para o marketplace, pela projeção sem os dados do cliente.
 */
export async function listShareableDemands(db: Database): Promise<ShareableDemand[]> {
  if (!(await hasActiveConnection(db))) return [];
  const rows = await db
    .select(columns)
    .from(demands)
    .where(and(eq(demands.status, "active"), eq(demands.visibility, "marketplace")))
    .orderBy(desc(demands.updatedAt));
  // A regra é conferida de novo na projeção, para a consulta e a regra nunca divergirem.
  return rows.map(shareableDemand).filter((demand): demand is ShareableDemand => demand !== null);
}

/**
 * Todas as demandas, para a exportação (#25). A ligada a uma ficha de cliente sai
 * só com os critérios (#487): nada da ficha nem do atendimento vai na exportação aberta.
 */
export async function listAllDemands(db: Database): Promise<Demand[]> {
  const rows = await db
    .select(columns)
    .from(demands)
    .orderBy(asc(demands.createdAt), asc(demands.id));
  return rows.map((row) =>
    row.customerId === null ? row : { ...row, clientName: "", clientContact: "", notes: "" },
  );
}
