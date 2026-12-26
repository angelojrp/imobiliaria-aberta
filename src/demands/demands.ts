import { randomUUID } from "node:crypto";
import { and, desc, eq, isNull, or, type SQL } from "drizzle-orm";
import { type CatalogActor, isScoped } from "../catalog/access.js";
import type { Database } from "../db/client.js";
import { cities, demands, neighborhoods } from "../db/schema.js";
import { hasActiveConnection } from "../marketplace/credentials.js";
import type { DemandInput } from "./forms.js";
import { type Demand, type DemandStatus, type ShareableDemand, shareableDemand } from "./model.js";

/**
 * Demandas de compra ou aluguel (#28, ADR-013). Toda leitura e gravação do
 * painel passa por aqui com o ator: dono e assistente mantêm todas; o corretor
 * (#139), só as que cadastrou. A única leitura para fora do painel é
 * listShareableDemands.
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

function listQuery(db: Database) {
  return db
    .select({
      ...columns,
      cityName: cities.name,
      stateCode: cities.stateCode,
      neighborhoodName: neighborhoods.name,
      neighborhoodSlug: neighborhoods.slug,
    })
    .from(demands)
    .innerJoin(cities, eq(demands.cityCode, cities.ibgeCode))
    .leftJoin(neighborhoods, eq(demands.neighborhoodId, neighborhoods.id));
}

/** Demandas do ator, as alteradas mais recentemente no topo. */
export async function listDemands(
  db: Database,
  actor: CatalogActor,
  status?: DemandStatus,
): Promise<DemandListItem[]> {
  return listQuery(db)
    .where(and(managedDemandsFilter(actor), status ? eq(demands.status, status) : undefined))
    .orderBy(desc(demands.updatedAt));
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
  actor: Pick<CatalogActor, "userId" | "role">,
): Promise<DemandListItem[]> {
  return listQuery(db)
    .where(and(eq(demands.status, "active"), responsibleFilter(actor)))
    .orderBy(desc(demands.updatedAt));
}

/**
 * Todas as demandas ativas, sem escopo: só para o aviso no celular (#492), que
 * separa por responsável antes de contar. Nenhuma tela usa esta leitura.
 */
export async function listAllActiveDemands(db: Database): Promise<DemandListItem[]> {
  return listQuery(db).where(eq(demands.status, "active"));
}

/** A demanda da página de leitura, com a região; a mesma regra de findDemand. */
export async function findDemandItem(
  db: Database,
  actor: CatalogActor,
  id: string,
): Promise<DemandListItem | undefined> {
  const [row] = await listQuery(db)
    .where(and(eq(demands.id, id), managedDemandsFilter(actor)))
    .limit(1);
  return row;
}

/**
 * Uma demanda que o ator mantém. Devolve undefined tanto para a inexistente
 * quanto para a de outro corretor, sem revelar que ela existe.
 */
export async function findDemand(
  db: Database,
  actor: CatalogActor,
  id: string,
): Promise<Demand | undefined> {
  const [row] = await db.select(columns).from(demands).where(eq(demands.id, id)).limit(1);
  if (!row || !canManageDemand(actor, row)) return undefined;
  return row;
}

export async function createDemand(
  db: Database,
  actor: CatalogActor,
  input: DemandInput,
  now = new Date(),
): Promise<string> {
  const id = randomUUID();
  await db.insert(demands).values({
    id,
    ...input,
    status: "active",
    createdByUserId: actor.userId,
    createdAt: now,
    updatedAt: now,
    closedAt: null,
  });
  return id;
}

/** Grava a edição; false se a demanda não existe ou não é do ator. */
export async function updateDemand(
  db: Database,
  actor: CatalogActor,
  id: string,
  input: DemandInput,
  now = new Date(),
): Promise<boolean> {
  if (!(await findDemand(db, actor, id))) return false;
  await db
    .update(demands)
    .set({ ...input, updatedAt: now })
    .where(eq(demands.id, id));
  return true;
}

/**
 * Encerra ("closed") ou reabre ("active") a demanda. Encerrar grava a data e
 * tira a demanda de qualquer compartilhamento; reabrir mantém a visibilidade.
 */
export async function setDemandStatus(
  db: Database,
  actor: CatalogActor,
  id: string,
  status: DemandStatus,
  now = new Date(),
): Promise<boolean> {
  const demand = await findDemand(db, actor, id);
  if (!demand) return false;
  if (demand.status === status) return true;
  await db
    .update(demands)
    .set({ status, closedAt: status === "closed" ? now : null, updatedAt: now })
    .where(eq(demands.id, id));
  return true;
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

/** Todas as demandas, para a exportação (#25). */
export async function listAllDemands(db: Database): Promise<Demand[]> {
  return db.select(columns).from(demands).orderBy(demands.createdAt);
}
