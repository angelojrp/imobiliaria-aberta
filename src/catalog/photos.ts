import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { offers, properties, propertyPhotos } from "../db/schema.js";
import { IMAGE_EXTENSIONS, type ImageFormat, type SanitizedImage } from "../media/images.js";
import type { StoredPhoto, VariantPregenerator } from "../media/pregenerate.js";
import { type MediaStorage, newStorageKey } from "../media/storage.js";
import { deleteWithVariants, STORED_PHOTO_VARIANTS } from "../media/variants.js";
import type { PhotoFocus } from "./model.js";

/**
 * Fotos dos imóveis: gravação no armazenamento e no banco, ordem da galeria e
 * leitura pública. A foto na posição 1 é a principal. Os arquivos chegam aqui
 * já conferidos e sem metadados (src/media/images.ts). As versões reduzidas
 * (src/media/variants.ts) são geradas na primeira leitura e apagadas com a foto.
 */

/** Máximo de fotos por imóvel. */
export const MAX_PHOTOS_PER_PROPERTY = 20;
/** Máximo de arquivos num envio (limite do multipart). */
export const MAX_PHOTOS_PER_UPLOAD = 10;
/** Tamanho máximo de cada arquivo enviado: 10 MB (limite do multipart). */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export type Photo = typeof propertyPhotos.$inferSelect;

/** Foto que o site público pode mostrar: endereço, chave e dimensões, nada mais. */
export interface PublicPhoto {
  url: string;
  /** Chave da original, base dos endereços das variantes. */
  storageKey: string;
  width: number;
  height: number;
  /** Parte à vista na capa: o cartão e o topo da página inicial (#615). */
  focus: PhotoFocus;
}

/** Original de uma foto: chave, formato e dimensões, para servir a foto ou uma variante. */
export interface PhotoFile {
  storageKey: string;
  format: ImageFormat;
  width: number;
  height: number;
}

export const publicPhotoUrl = (storageKey: string) => `/fotos/${storageKey}`;

export async function listPhotos(db: Database, propertyId: string): Promise<Photo[]> {
  return db
    .select()
    .from(propertyPhotos)
    .where(eq(propertyPhotos.propertyId, propertyId))
    .orderBy(asc(propertyPhotos.position), asc(propertyPhotos.createdAt));
}

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

/** Trava o imóvel para serializar mudanças na galeria. False se ele não existir. */
async function lockProperty(tx: Tx, propertyId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: properties.id })
    .from(properties)
    .where(eq(properties.id, propertyId))
    .for("update");
  return row !== undefined;
}

async function photosOf(tx: Tx, propertyId: string): Promise<Photo[]> {
  return tx
    .select()
    .from(propertyPhotos)
    .where(eq(propertyPhotos.propertyId, propertyId))
    .orderBy(asc(propertyPhotos.position), asc(propertyPhotos.createdAt));
}

/** Grava as posições 1..n na ordem dada, só nas linhas que mudaram. */
async function savePositions(tx: Tx, ordered: Photo[], now: Date): Promise<void> {
  for (const [index, photo] of ordered.entries()) {
    const position = index + 1;
    if (photo.position === position) continue;
    await tx
      .update(propertyPhotos)
      .set({ position, updatedAt: now })
      .where(eq(propertyPhotos.id, photo.id));
  }
}

async function touchProperty(tx: Tx, propertyId: string, now: Date): Promise<void> {
  await tx.update(properties).set({ updatedAt: now }).where(eq(properties.id, propertyId));
}

/** Grava os arquivos; se algo falhar, apaga os já gravados. Devolve as chaves. */
async function storeAll(storage: MediaStorage, images: SanitizedImage[]): Promise<string[]> {
  const keys: string[] = [];
  try {
    for (const image of images) {
      const key = newStorageKey(IMAGE_EXTENSIONS[image.format]);
      await storage.put(key, image.data);
      keys.push(key);
    }
    return keys;
  } catch (error) {
    await removeFiles(storage, keys);
    throw error;
  }
}

/** Dados da foto gravada para a geração das variantes. */
function storedPhoto(key: string, image: SanitizedImage): StoredPhoto {
  return { key, format: image.format, width: image.width, height: image.height };
}

/** Apaga as originais e as variantes já geradas: nada fica órfão no armazenamento. */
async function removeFiles(storage: MediaStorage, keys: string[]): Promise<void> {
  for (const key of keys) await deleteWithVariants(storage, key, STORED_PHOTO_VARIANTS);
}

export type AddPhotosResult = "added" | "not-found" | "limit";

/** Acrescenta as fotos no fim da galeria, todas ou nenhuma. */
export async function addPhotos(
  db: Database,
  storage: MediaStorage,
  propertyId: string,
  images: SanitizedImage[],
  variants?: VariantPregenerator,
): Promise<AddPhotosResult> {
  const keys = await storeAll(storage, images);
  // Até a transação confirmar a inclusão, os arquivos gravados são descartáveis.
  let result: AddPhotosResult | null = null;
  try {
    result = await db.transaction(async (tx) => {
      if (!(await lockProperty(tx, propertyId))) return "not-found" as const;
      const current = await photosOf(tx, propertyId);
      if (current.length + images.length > MAX_PHOTOS_PER_PROPERTY) return "limit" as const;
      const now = new Date();
      await tx.insert(propertyPhotos).values(
        images.map((image, index) => ({
          id: randomUUID(),
          propertyId,
          storageKey: keys[index] as string,
          format: image.format,
          width: image.width,
          height: image.height,
          byteSize: image.data.length,
          position: current.length + index + 1,
          createdAt: now,
          updatedAt: now,
        })),
      );
      await touchProperty(tx, propertyId, now);
      return "added" as const;
    });
  } finally {
    if (result !== "added") await removeFiles(storage, keys);
  }
  // Só depois de confirmada a inclusão: a geração não atrasa a resposta (#388).
  if (result === "added") {
    variants?.schedule(images.map((image, index) => storedPhoto(keys[index] as string, image)));
  }
  return result;
}

/** Troca o arquivo da foto e mantém a posição. False se a foto não for do imóvel. */
export async function replacePhoto(
  db: Database,
  storage: MediaStorage,
  propertyId: string,
  photoId: string,
  image: SanitizedImage,
  variants?: VariantPregenerator,
): Promise<boolean> {
  const [key] = await storeAll(storage, [image]);
  let oldKey: string | null = null;
  try {
    oldKey = await db.transaction(async (tx) => {
      if (!(await lockProperty(tx, propertyId))) return null;
      const [photo] = await tx
        .select({ storageKey: propertyPhotos.storageKey })
        .from(propertyPhotos)
        .where(and(eq(propertyPhotos.id, photoId), eq(propertyPhotos.propertyId, propertyId)));
      if (!photo) return null;
      const now = new Date();
      await tx
        .update(propertyPhotos)
        .set({
          storageKey: key as string,
          format: image.format,
          width: image.width,
          height: image.height,
          byteSize: image.data.length,
          // O enquadramento era da imagem antiga (#615).
          focus: "center",
          updatedAt: now,
        })
        .where(eq(propertyPhotos.id, photoId));
      await touchProperty(tx, propertyId, now);
      return photo.storageKey;
    });
  } finally {
    // Sem troca, o arquivo novo sai; com troca, sai o antigo, com as variantes.
    await removeFiles(storage, [oldKey ?? (key as string)]);
  }
  if (oldKey !== null) variants?.schedule([storedPhoto(key as string, image)]);
  return oldKey !== null;
}

/** Exclui a foto e renumera as seguintes. False se a foto não for do imóvel. */
export async function deletePhoto(
  db: Database,
  storage: MediaStorage,
  propertyId: string,
  photoId: string,
): Promise<boolean> {
  const removedKey = await db.transaction(async (tx) => {
    if (!(await lockProperty(tx, propertyId))) return null;
    const list = await photosOf(tx, propertyId);
    const photo = list.find((item) => item.id === photoId);
    if (!photo) return null;
    const now = new Date();
    await tx.delete(propertyPhotos).where(eq(propertyPhotos.id, photoId));
    await savePositions(
      tx,
      list.filter((item) => item.id !== photoId),
      now,
    );
    await touchProperty(tx, propertyId, now);
    return photo.storageKey;
  });
  if (removedKey === null) return false;
  await removeFiles(storage, [removedKey]);
  return true;
}

export const PHOTO_MOVES = ["first", "up", "down"] as const;
export type PhotoMove = (typeof PHOTO_MOVES)[number];

export type MoveResult = "moved" | "unchanged" | "not-found";

/** Muda a foto de lugar: para o início (principal), uma posição acima ou abaixo. */
export async function movePhoto(
  db: Database,
  propertyId: string,
  photoId: string,
  move: PhotoMove,
): Promise<MoveResult> {
  return db.transaction(async (tx) => {
    if (!(await lockProperty(tx, propertyId))) return "not-found" as const;
    const list = await photosOf(tx, propertyId);
    const from = list.findIndex((item) => item.id === photoId);
    if (from === -1) return "not-found" as const;
    const to = move === "first" ? 0 : move === "up" ? from - 1 : from + 1;
    if (to === from || to < 0 || to >= list.length) return "unchanged" as const;
    const ordered = [...list];
    const [photo] = ordered.splice(from, 1);
    ordered.splice(to, 0, photo as Photo);
    const now = new Date();
    // Renumera todas: corrige também posições repetidas ou com buracos.
    await savePositions(tx, ordered, now);
    await touchProperty(tx, propertyId, now);
    return "moved" as const;
  });
}

/**
 * Escolhe a parte da foto à vista na capa (#615). Não toca no arquivo nem no
 * `updated_at` do imóvel: o anúncio é o mesmo, e nenhum feed leva o
 * enquadramento. False se a foto não for do imóvel.
 */
export async function setPhotoFocus(
  db: Database,
  propertyId: string,
  photoId: string,
  focus: PhotoFocus,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    if (!(await lockProperty(tx, propertyId))) return false;
    const list = await photosOf(tx, propertyId);
    if (!list.some((photo) => photo.id === photoId)) return false;
    await tx
      .update(propertyPhotos)
      .set({ focus, updatedAt: new Date() })
      .where(eq(propertyPhotos.id, photoId));
    return true;
  });
}

/**
 * Foto deitada para sugerir no lugar da capa em pé (#615): a primeira da
 * galeria. undefined se a capa não está em pé ou não há foto deitada.
 */
export function landscapeAlternative<T extends Pick<Photo, "width" | "height">>(
  photos: readonly T[],
): T | undefined {
  const [cover, ...others] = photos;
  if (!cover || cover.height <= cover.width) return undefined;
  return others.find((photo) => photo.width > photo.height);
}

const photoFileColumns = {
  storageKey: propertyPhotos.storageKey,
  format: propertyPhotos.format,
  width: propertyPhotos.width,
  height: propertyPhotos.height,
};

/**
 * Arquivo de uma foto do imóvel, para o painel; null se a chave não for dele.
 * Aceita mais de uma chave candidata (a original de uma variante pode ter
 * qualquer extensão).
 */
export async function findPropertyPhoto(
  db: Database,
  propertyId: string,
  storageKey: string | string[],
): Promise<PhotoFile | null> {
  const keys = Array.isArray(storageKey) ? storageKey : [storageKey];
  const [photo] = await db
    .select(photoFileColumns)
    .from(propertyPhotos)
    .where(and(inArray(propertyPhotos.storageKey, keys), eq(propertyPhotos.propertyId, propertyId)))
    .limit(1);
  return photo ?? null;
}

/**
 * Arquivo de uma foto para o site público: só de imóvel com alguma oferta
 * publicada e disponível, o mesmo filtro de listPublishedOffers.
 */
export async function findPublicPhoto(
  db: Database,
  storageKey: string | string[],
): Promise<PhotoFile | null> {
  const keys = Array.isArray(storageKey) ? storageKey : [storageKey];
  const [photo] = await db
    .select(photoFileColumns)
    .from(propertyPhotos)
    .innerJoin(offers, eq(offers.propertyId, propertyPhotos.propertyId))
    .where(
      and(
        inArray(propertyPhotos.storageKey, keys),
        eq(offers.status, "published"),
        eq(offers.available, true),
      ),
    )
    .limit(1);
  return photo ?? null;
}

/**
 * Arquivos das fotos de cada imóvel, na ordem da galeria, para o feed dos
 * portais (#174) escolher a original JPEG ou a variante JPEG. Só chamada por
 * listPortalOffers, depois do filtro de publicada e disponível.
 */
export async function portalPhotosByProperty(
  db: Database,
  propertyIds: string[],
): Promise<Map<string, PortalPhotoFile[]>> {
  const byProperty = new Map<string, PortalPhotoFile[]>();
  const ids = [...new Set(propertyIds)];
  if (ids.length === 0) return byProperty;
  const rows = await db
    .select({
      propertyId: propertyPhotos.propertyId,
      storageKey: propertyPhotos.storageKey,
      format: propertyPhotos.format,
      width: propertyPhotos.width,
      height: propertyPhotos.height,
      byteSize: propertyPhotos.byteSize,
    })
    .from(propertyPhotos)
    .where(inArray(propertyPhotos.propertyId, ids))
    .orderBy(asc(propertyPhotos.position), asc(propertyPhotos.createdAt));
  for (const { propertyId, ...file } of rows) {
    byProperty.set(propertyId, [...(byProperty.get(propertyId) ?? []), file]);
  }
  return byProperty;
}

/** Arquivo de uma foto como o feed dos portais precisa. */
export interface PortalPhotoFile extends PhotoFile {
  byteSize: number;
}

/** Fotos públicas de cada imóvel, na ordem da galeria. */
export async function publicPhotosByProperty(
  db: Database,
  propertyIds: string[],
): Promise<Map<string, PublicPhoto[]>> {
  const byProperty = new Map<string, PublicPhoto[]>();
  const ids = [...new Set(propertyIds)];
  if (ids.length === 0) return byProperty;
  const rows = await db
    .select({
      propertyId: propertyPhotos.propertyId,
      storageKey: propertyPhotos.storageKey,
      width: propertyPhotos.width,
      height: propertyPhotos.height,
      focus: propertyPhotos.focus,
    })
    .from(propertyPhotos)
    .where(inArray(propertyPhotos.propertyId, ids))
    .orderBy(asc(propertyPhotos.position), asc(propertyPhotos.createdAt));
  for (const row of rows) {
    const list = byProperty.get(row.propertyId) ?? [];
    list.push({
      url: publicPhotoUrl(row.storageKey),
      storageKey: row.storageKey,
      width: row.width,
      height: row.height,
      focus: row.focus,
    });
    byProperty.set(row.propertyId, list);
  }
  return byProperty;
}

/** Foto principal (posição 1) e total de fotos de cada imóvel, para a lista do painel. */
export async function photoSummaries(
  db: Database,
): Promise<Map<string, { main: Photo | undefined; count: number }>> {
  const rows = await db
    .select()
    .from(propertyPhotos)
    .orderBy(asc(propertyPhotos.position), asc(propertyPhotos.createdAt));
  const result = new Map<string, { main: Photo | undefined; count: number }>();
  for (const row of rows) {
    const current = result.get(row.propertyId) ?? { main: undefined, count: 0 };
    current.count++;
    current.main ??= row;
    result.set(row.propertyId, current);
  }
  return result;
}
