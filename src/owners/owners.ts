import { and, asc, eq, isNotNull, lte, type SQL } from "drizzle-orm";
import { dateToBrasilia } from "../agenda/model.js";
import {
  type CatalogActor,
  canManageProperty,
  findPropertyOwnership,
  managedPropertiesFilter,
} from "../catalog/access.js";
import type { Database } from "../db/client.js";
import { properties, propertyOwners } from "../db/schema.js";
import type { Transaction } from "../site/team.js";
import { type AuthorizationType, daysUntil, noticeLimit, type OwnerInput } from "./model.js";

/**
 * Proprietário e autorização de venda (#171, ADR-011). Quem vê é a mesma
 * regra do catálogo (canManageProperty): dono e assistente, todos; o corretor,
 * os imóveis que ele mantém. Nenhuma consulta pública passa por aqui.
 */

export interface OwnerRecord {
  propertyId: string;
  name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  authType: AuthorizationType | null;
  startsOn: string | null;
  expiresOn: string | null;
  commissionBp: number | null;
  notifyBeforeExpiry: boolean;
}

/** O ator mantém o imóvel? Falha fechado: imóvel inexistente também é não. */
async function canSee(db: Database, actor: CatalogActor, propertyId: string): Promise<boolean> {
  const property = await findPropertyOwnership(db, propertyId);
  return property !== null && canManageProperty(actor, property);
}

/** Proprietário do imóvel, ou null se não há, se o imóvel não existe ou se o ator não o mantém. */
export async function findOwner(
  db: Database,
  actor: CatalogActor,
  propertyId: string,
): Promise<OwnerRecord | null> {
  if (!(await canSee(db, actor, propertyId))) return null;
  const [row] = await db
    .select({
      propertyId: propertyOwners.propertyId,
      name: propertyOwners.name,
      phone: propertyOwners.phone,
      email: propertyOwners.email,
      notes: propertyOwners.notes,
      authType: propertyOwners.authType,
      startsOn: propertyOwners.startsOn,
      expiresOn: propertyOwners.expiresOn,
      commissionBp: propertyOwners.commissionBp,
      notifyBeforeExpiry: propertyOwners.notifyBeforeExpiry,
    })
    .from(propertyOwners)
    .where(eq(propertyOwners.propertyId, propertyId))
    .limit(1);
  return row ?? null;
}

/** Grava (ou substitui) o proprietário do imóvel. "not-found": imóvel inexistente ou alheio. */
export async function saveOwner(
  db: Database,
  actor: CatalogActor,
  propertyId: string,
  input: OwnerInput,
  now: Date = new Date(),
): Promise<"saved" | "not-found"> {
  if (!(await canSee(db, actor, propertyId))) return "not-found";
  const values = { ...input, updatedAt: now };
  await db
    .insert(propertyOwners)
    .values({ propertyId, ...values, createdAt: now })
    .onDuplicateKeyUpdate({ set: values });
  return "saved";
}

/**
 * Proprietário do imóvel recém-criado pela conversão de um contato de captação
 * (#210), na transação dela. Quem chama já conferiu o acesso ao contato e
 * acabou de criar o imóvel. Ainda sem autorização de venda.
 */
export async function insertOwner(
  tx: Transaction,
  propertyId: string,
  owner: Pick<OwnerInput, "name" | "phone" | "email" | "notes">,
  now: Date,
): Promise<void> {
  await tx.insert(propertyOwners).values({ propertyId, ...owner, createdAt: now, updatedAt: now });
}

/**
 * "Apagar dados do proprietário" (ADR-011 §4): remove a linha, com o nome, o
 * telefone, as observações e a autorização. O imóvel não muda. Devolve false
 * se o imóvel é inexistente ou alheio; apagar de quem não tem dados é um sucesso.
 */
export async function eraseOwner(
  db: Database,
  actor: CatalogActor,
  propertyId: string,
): Promise<boolean> {
  if (!(await canSee(db, actor, propertyId))) return false;
  await db.delete(propertyOwners).where(eq(propertyOwners.propertyId, propertyId));
  return true;
}

/** Autorização perto de vencer (ou vencida), para as pendências do início. */
export interface ExpiringAuthorization {
  propertyId: string;
  propertyTitle: string;
  authType: AuthorizationType;
  expiresOn: string;
  /** Negativo: já venceu. */
  daysLeft: number;
}

/**
 * Autorizações que vencem em até 15 dias (as vencidas também), com "Avisar"
 * ligado, dos imóveis que o ator mantém, da que vence primeiro para a última.
 * Só o título do imóvel e a validade saem: nada do proprietário. A tarefa
 * semanal da #156 usa esta mesma consulta.
 */
export async function listExpiringAuthorizations(
  db: Database,
  actor: CatalogActor,
  now: Date,
): Promise<ExpiringAuthorization[]> {
  const today = dateToBrasilia(now).day;
  const rows = await db
    .select({
      propertyId: propertyOwners.propertyId,
      propertyTitle: properties.title,
      authType: propertyOwners.authType,
      expiresOn: propertyOwners.expiresOn,
    })
    .from(propertyOwners)
    .innerJoin(properties, eq(properties.id, propertyOwners.propertyId))
    .where(
      and(
        eq(propertyOwners.notifyBeforeExpiry, true),
        isNotNull(propertyOwners.authType),
        isNotNull(propertyOwners.expiresOn),
        lte(propertyOwners.expiresOn, noticeLimit(today)),
        managedPropertiesFilter(actor) as SQL | undefined,
      ),
    )
    .orderBy(asc(propertyOwners.expiresOn), asc(properties.title));
  return rows.flatMap((row) =>
    row.authType && row.expiresOn
      ? [
          {
            propertyId: row.propertyId,
            propertyTitle: row.propertyTitle,
            authType: row.authType,
            expiresOn: row.expiresOn,
            daysLeft: daysUntil(row.expiresOn, today),
          },
        ]
      : [],
  );
}
