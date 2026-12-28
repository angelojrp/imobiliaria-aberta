import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, type SQL } from "drizzle-orm";
import { decryptSecret, encryptSecret } from "../auth/email-settings.js";
import { type CatalogActor, isScoped, managedPropertiesFilter } from "../catalog/access.js";
import { groupListings, type PublicListing, type PublicOffer } from "../catalog/catalog.js";
import type { OfferPurpose } from "../catalog/model.js";
import type { Database } from "../db/client.js";
import { properties, propertySelectionItems, propertySelections } from "../db/schema.js";
import {
  isSelectionKeyFormat,
  SELECTION_ITEMS_MAX,
  SELECTION_LINK_DAYS,
  type SelectionInput,
} from "./model.js";

/**
 * Seleções de imóveis (#493). Toda leitura e gravação do painel passa por aqui
 * com o ator: dono e assistente mantêm todas; o corretor (#139), só as que
 * criou, e só inclui os imóveis que mantém. A única leitura para fora do painel
 * é findPublicSelection, pela chave do link.
 */

export interface SelectionItem {
  propertyId: string;
  /** Finalidade em destaque; null = as ofertas que estiverem no ar. */
  purpose: OfferPurpose | null;
}

export type Selection = typeof propertySelections.$inferSelect;

export interface SelectionWithItems extends Selection {
  /** Na ordem escolhida. */
  items: SelectionItem[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

const expiry = (now: Date) => new Date(now.getTime() + SELECTION_LINK_DAYS * DAY_MS);

function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** Chave nova: o hash acha a seleção; a cifrada deixa o painel mostrar o link. */
function newKey(secret: string) {
  const key = randomBytes(32).toString("base64url");
  return { keyHash: hashKey(key), keyEncrypted: encryptSecret(key, secret) };
}

/** Condição SQL das seleções que o ator mantém; undefined = todas. */
function managedSelectionsFilter(actor: CatalogActor): SQL | undefined {
  return isScoped(actor) ? eq(propertySelections.createdByUserId, actor.userId) : undefined;
}

const itemColumns = {
  selectionId: propertySelectionItems.selectionId,
  propertyId: propertySelectionItems.propertyId,
  purpose: propertySelectionItems.purpose,
};

async function itemsOf(db: Pick<Database, "select">, selectionId: string) {
  return db
    .select(itemColumns)
    .from(propertySelectionItems)
    .where(eq(propertySelectionItems.selectionId, selectionId))
    .orderBy(asc(propertySelectionItems.position));
}

const toItem = ({ propertyId, purpose }: SelectionItem): SelectionItem => ({ propertyId, purpose });

/** Seleções do ator, as alteradas mais recentemente no topo. */
export async function listSelections(
  db: Database,
  actor: CatalogActor,
): Promise<SelectionWithItems[]> {
  const rows = await db
    .select()
    .from(propertySelections)
    .where(managedSelectionsFilter(actor))
    .orderBy(desc(propertySelections.updatedAt));
  if (rows.length === 0) return [];
  const items = await db
    .select(itemColumns)
    .from(propertySelectionItems)
    .where(
      inArray(
        propertySelectionItems.selectionId,
        rows.map((row) => row.id),
      ),
    )
    .orderBy(asc(propertySelectionItems.position));
  return rows.map((row) => ({
    ...row,
    items: items.filter((item) => item.selectionId === row.id).map(toItem),
  }));
}

/**
 * Uma seleção que o ator mantém. Undefined tanto para a inexistente quanto para
 * a de outro corretor, sem revelar que ela existe.
 */
export async function findSelection(
  db: Database,
  actor: CatalogActor,
  id: string,
): Promise<SelectionWithItems | undefined> {
  const [row] = await db
    .select()
    .from(propertySelections)
    .where(and(eq(propertySelections.id, id), managedSelectionsFilter(actor)))
    .limit(1);
  if (!row) return undefined;
  return { ...row, items: (await itemsOf(db, id)).map(toItem) };
}

/** Dos imóveis pedidos, os que o ator mantém: os únicos que ele pode incluir. */
export async function managedPropertyIds(
  db: Database,
  actor: CatalogActor,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: properties.id })
    .from(properties)
    .where(and(inArray(properties.id, [...ids]), managedPropertiesFilter(actor)));
  return new Set(rows.map((row) => row.id));
}

/**
 * Os pedidos que o ator pode incluir, sem repetir e na ordem do pedido, com a
 * finalidade em destaque que `purposeOf` der.
 */
async function includable(
  db: Database,
  actor: CatalogActor,
  propertyIds: readonly string[],
  purposeOf: (propertyId: string) => OfferPurpose | null,
): Promise<SelectionItem[]> {
  const ids = [...new Set(propertyIds)];
  const allowed = await managedPropertyIds(db, actor, ids);
  return ids
    .filter((id) => allowed.has(id))
    .map((propertyId) => ({ propertyId, purpose: purposeOf(propertyId) }));
}

export type CreateResult = { ok: true; id: string } | { ok: false; reason: "empty" | "too-many" };

export async function createSelection(
  db: Database,
  actor: CatalogActor,
  input: SelectionInput,
  propertyIds: readonly string[],
  secret: string,
  purposeOf: (propertyId: string) => OfferPurpose | null = () => null,
  now = new Date(),
): Promise<CreateResult> {
  const items = await includable(db, actor, propertyIds, purposeOf);
  if (items.length === 0) return { ok: false, reason: "empty" };
  if (items.length > SELECTION_ITEMS_MAX) return { ok: false, reason: "too-many" };
  const id = randomUUID();
  await db.transaction(async (tx) => {
    await tx.insert(propertySelections).values({
      id,
      ...input,
      ...newKey(secret),
      expiresAt: expiry(now),
      createdByUserId: actor.userId,
      createdAt: now,
      updatedAt: now,
    });
    await tx
      .insert(propertySelectionItems)
      .values(items.map((item, position) => ({ selectionId: id, position, ...item })));
  });
  return { ok: true, id };
}

/** Grava na seleção do ator; false se ela não existe ou não é dele. */
async function update(
  db: Database,
  actor: CatalogActor,
  id: string,
  set: Partial<typeof propertySelections.$inferInsert>,
  now: Date,
): Promise<boolean> {
  if (!(await findSelection(db, actor, id))) return false;
  await db
    .update(propertySelections)
    .set({ ...set, updatedAt: now })
    .where(eq(propertySelections.id, id));
  return true;
}

export function updateSelectionText(
  db: Database,
  actor: CatalogActor,
  id: string,
  input: SelectionInput,
  now = new Date(),
): Promise<boolean> {
  return update(db, actor, id, input, now);
}

/** Mais 30 dias a partir de agora, no mesmo endereço que o cliente já recebeu. */
export function renewSelection(
  db: Database,
  actor: CatalogActor,
  id: string,
  now = new Date(),
): Promise<boolean> {
  return update(db, actor, id, { expiresAt: expiry(now) }, now);
}

/** Encerra o link: o endereço para na hora e não volta. */
export function endSelectionLink(
  db: Database,
  actor: CatalogActor,
  id: string,
  now = new Date(),
): Promise<boolean> {
  return update(db, actor, id, { keyHash: null, keyEncrypted: null }, now);
}

/** Endereço novo, com 30 dias: depois de encerrar, ou quando a chave não abre mais. */
export function createSelectionLink(
  db: Database,
  actor: CatalogActor,
  id: string,
  secret: string,
  now = new Date(),
): Promise<boolean> {
  return update(db, actor, id, { ...newKey(secret), expiresAt: expiry(now) }, now);
}

export async function deleteSelection(
  db: Database,
  actor: CatalogActor,
  id: string,
): Promise<boolean> {
  if (!(await findSelection(db, actor, id))) return false;
  await db.delete(propertySelections).where(eq(propertySelections.id, id));
  return true;
}

export type ItemsResult = "saved" | "not-found" | "empty" | "too-many";

/**
 * Regrava a lista de imóveis com a seleção travada, para dois envios ao mesmo
 * tempo não se sobreporem. `change` devolve a lista nova ou o motivo da recusa.
 */
async function changeItems(
  db: Database,
  actor: CatalogActor,
  id: string,
  change: (items: SelectionItem[]) => SelectionItem[] | ItemsResult,
  now = new Date(),
): Promise<ItemsResult> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: propertySelections.id })
      .from(propertySelections)
      .where(and(eq(propertySelections.id, id), managedSelectionsFilter(actor)))
      .for("update");
    if (!row) return "not-found";
    const next = change((await itemsOf(tx, id)).map(toItem));
    if (typeof next === "string") return next;
    await tx.delete(propertySelectionItems).where(eq(propertySelectionItems.selectionId, id));
    if (next.length > 0) {
      await tx
        .insert(propertySelectionItems)
        .values(next.map((item, position) => ({ selectionId: id, position, ...item })));
    }
    await tx
      .update(propertySelections)
      .set({ updatedAt: now })
      .where(eq(propertySelections.id, id));
    return "saved";
  });
}

/** Acrescenta no fim os imóveis que o ator mantém e que ainda não estão na seleção. */
export async function addSelectionItems(
  db: Database,
  actor: CatalogActor,
  id: string,
  propertyIds: readonly string[],
): Promise<ItemsResult> {
  const added = await includable(db, actor, propertyIds, () => null);
  return changeItems(db, actor, id, (items) => {
    const present = new Set(items.map((item) => item.propertyId));
    const fresh = added.filter((item) => !present.has(item.propertyId));
    if (fresh.length === 0) return "empty";
    const next = [...items, ...fresh];
    return next.length > SELECTION_ITEMS_MAX ? "too-many" : next;
  });
}

export function removeSelectionItem(
  db: Database,
  actor: CatalogActor,
  id: string,
  propertyId: string,
): Promise<ItemsResult> {
  return changeItems(db, actor, id, (items) =>
    items.filter((item) => item.propertyId !== propertyId),
  );
}

/** Sobe (-1) ou desce (1) um imóvel uma posição. */
export function moveSelectionItem(
  db: Database,
  actor: CatalogActor,
  id: string,
  propertyId: string,
  step: -1 | 1,
): Promise<ItemsResult> {
  return changeItems(db, actor, id, (items) => {
    const from = items.findIndex((item) => item.propertyId === propertyId);
    const to = from + step;
    const moved = items[from];
    const other = items[to];
    if (!moved || !other) return items;
    const next = [...items];
    next[to] = moved;
    next[from] = other;
    return next;
  });
}

/**
 * Situação do link para o painel: `ended` encerrado; `expired` depois da
 * validade; `unreadable` quando o AUTH_SECRET mudou e a chave não abre mais (o
 * link continua valendo até vencer); `ok` com a chave.
 */
export type SelectionLinkState =
  | { state: "ended" }
  | { state: "expired"; expiresAt: Date }
  | { state: "unreadable"; expiresAt: Date }
  | { state: "ok"; key: string; expiresAt: Date };

export function selectionLinkState(
  selection: Pick<Selection, "keyEncrypted" | "expiresAt">,
  secret: string,
  now = new Date(),
): SelectionLinkState {
  const { keyEncrypted, expiresAt } = selection;
  if (keyEncrypted === null) return { state: "ended" };
  if (expiresAt <= now) return { state: "expired", expiresAt };
  const key = decryptSecret(keyEncrypted, secret);
  return key === null ? { state: "unreadable", expiresAt } : { state: "ok", key, expiresAt };
}

/** A seleção do link, ou null (chave desconhecida, encerrada, excluída ou vencida). */
export async function findPublicSelection(
  db: Database,
  key: string,
  now = new Date(),
): Promise<(Pick<SelectionWithItems, "title" | "intro" | "expiresAt" | "items"> & Author) | null> {
  if (!isSelectionKeyFormat(key)) return null;
  const [row] = await db
    .select({
      id: propertySelections.id,
      title: propertySelections.title,
      intro: propertySelections.intro,
      expiresAt: propertySelections.expiresAt,
      createdByUserId: propertySelections.createdByUserId,
    })
    .from(propertySelections)
    .where(and(eq(propertySelections.keyHash, hashKey(key)), gt(propertySelections.expiresAt, now)))
    .limit(1);
  if (!row) return null;
  const { id, ...selection } = row;
  return { ...selection, items: (await itemsOf(db, id)).map(toItem) };
}

type Author = Pick<Selection, "createdByUserId">;

/**
 * Os imóveis da seleção que estão no ar, na ordem escolhida. `offers` vem de
 * listPublishedOffers (só publicadas e disponíveis): o imóvel sem oferta no ar,
 * ou sem a da finalidade em destaque, fica de fora.
 */
export function selectionListings(
  items: readonly SelectionItem[],
  offers: readonly PublicOffer[],
): { item: SelectionItem; listing: PublicListing }[] {
  return items.flatMap((item) => {
    const own = offers.filter((offer) => offer.propertyId === item.propertyId);
    const [listing] = groupListings(own, item.purpose ?? undefined);
    return listing ? [{ item, listing }] : [];
  });
}
