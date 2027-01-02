import {
  and,
  asc,
  eq,
  exists,
  gte,
  isNotNull,
  isNull,
  lt,
  lte,
  not,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { dateToBrasilia } from "../agenda/model.js";
import {
  type CatalogActor,
  canManageProperty,
  findPropertyOwnership,
  managedPropertiesFilter,
} from "../catalog/access.js";
import type { Database } from "../db/client.js";
import { offers, properties, propertyOwners } from "../db/schema.js";
import type { Transaction } from "../site/team.js";
import {
  type AuthorizationType,
  type AuthorizationWaiver,
  daysUntil,
  noticeLimit,
  type OwnerInput,
} from "./model.js";

/**
 * Proprietário e a autorização dele (#171, ADR-011). Quem vê é a mesma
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

/**
 * Grava (ou substitui) o proprietário do imóvel. "not-found": imóvel inexistente ou alheio.
 * Registrar uma autorização, ou mudar o tipo ou as datas dela, desfaz a marca da #577: a
 * autorização anotada passa a valer, e o vencimento dela volta a avisar.
 */
export async function saveOwner(
  db: Database,
  actor: CatalogActor,
  propertyId: string,
  input: OwnerInput,
  now: Date = new Date(),
): Promise<"saved" | "not-found"> {
  if (!(await canSee(db, actor, propertyId))) return "not-found";
  const values = { ...input, updatedAt: now };
  await db.transaction(async (tx) => {
    const [before] = await tx
      .select({
        authType: propertyOwners.authType,
        startsOn: propertyOwners.startsOn,
        expiresOn: propertyOwners.expiresOn,
      })
      .from(propertyOwners)
      .where(eq(propertyOwners.propertyId, propertyId))
      .limit(1);
    await tx
      .insert(propertyOwners)
      .values({ propertyId, ...values, createdAt: now })
      .onDuplicateKeyUpdate({ set: values });
    const registered =
      input.authType !== null &&
      (before?.authType !== input.authType ||
        before.startsOn !== input.startsOn ||
        before.expiresOn !== input.expiresOn);
    if (registered) {
      await tx
        .update(properties)
        .set({ authorizationWaiver: null })
        .where(eq(properties.id, propertyId));
    }
  });
  return "saved";
}

/**
 * Proprietário do imóvel recém-criado pela conversão de um contato de captação
 * (#210), na transação dela. Quem chama já conferiu o acesso ao contato e
 * acabou de criar o imóvel. Ainda sem autorização.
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

/** O imóvel tem oferta publicada e disponível. */
function onAir(db: Database): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(offers)
      .where(
        and(
          eq(offers.propertyId, properties.id),
          eq(offers.status, "published"),
          eq(offers.available, true),
        ),
      ),
  );
}

/** Imóvel no ar sem autorização válida anotada (#577). */
export interface UnauthorizedListing {
  propertyId: string;
  propertyTitle: string;
  /** Dias desde o vencimento, negativo; null se nenhuma autorização foi anotada. */
  daysLeft: number | null;
}

/**
 * Imóveis com oferta no ar e sem autorização anotada, ou com ela vencida, sem a
 * marca que tira o aviso (#577). Só os que o ator mantém, as vencidas primeiro.
 * Não depende de "Avisar": aquela opção vale para o aviso antes do vencimento.
 * Com `propertyId`, só aquele imóvel. Nada do proprietário sai daqui.
 */
export async function listUnauthorizedListings(
  db: Database,
  actor: CatalogActor,
  now: Date,
  propertyId?: string,
): Promise<UnauthorizedListing[]> {
  const today = dateToBrasilia(now).day;
  const rows = await db
    .select({
      propertyId: properties.id,
      propertyTitle: properties.title,
      expiresOn: propertyOwners.expiresOn,
    })
    .from(properties)
    .leftJoin(propertyOwners, eq(propertyOwners.propertyId, properties.id))
    .where(
      and(
        propertyId ? eq(properties.id, propertyId) : undefined,
        isNull(properties.authorizationWaiver),
        or(isNull(propertyOwners.authType), lt(propertyOwners.expiresOn, today)),
        onAir(db),
        managedPropertiesFilter(actor),
      ),
    )
    .orderBy(
      sql`${propertyOwners.expiresOn} is null`,
      asc(propertyOwners.expiresOn),
      asc(properties.title),
    );
  return rows.map(({ expiresOn, ...row }) => ({
    ...row,
    daysLeft: expiresOn ? daysUntil(expiresOn, today) : null,
  }));
}

/**
 * Marca o imóvel ("Tenho a autorização fora do sistema" ou "Imóvel próprio") ou,
 * com null, desfaz a marca. Não mexe em updated_at: o anúncio não mudou. Devolve
 * false se o imóvel é inexistente ou alheio.
 */
export async function setAuthorizationWaiver(
  db: Database,
  actor: CatalogActor,
  propertyId: string,
  waiver: AuthorizationWaiver | null,
): Promise<boolean> {
  if (!(await canSee(db, actor, propertyId))) return false;
  await db
    .update(properties)
    .set({ authorizationWaiver: waiver })
    .where(eq(properties.id, propertyId));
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
 * Autorizações que vencem em até 15 dias, com "Avisar" ligado, dos imóveis que o ator
 * mantém, da que vence primeiro para a última. A vencida também entra, menos a do imóvel
 * no ar, que já está em listUnauthorizedListings, e a do imóvel com a marca da #577.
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
        or(
          gte(propertyOwners.expiresOn, today),
          and(isNull(properties.authorizationWaiver), not(onAir(db))),
        ),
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
