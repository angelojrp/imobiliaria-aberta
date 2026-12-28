import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { findPublicListing, type PublicListing } from "../catalog/catalog.js";
import { listPhotos } from "../catalog/photos.js";
import type { Database } from "../db/client.js";
import { offers } from "../db/schema.js";
import type { StoredPhoto } from "../media/pregenerate.js";
import type { MediaStorage } from "../media/storage.js";
import {
  ensureVariant,
  SOCIAL_VARIANTS,
  VARIANT_MAX_PIXELS,
  VariantError,
  variantSize,
} from "../media/variants.js";
import { type ShareIdentity, shareTexts } from "../share/texts.js";
import type { ChosenAccount } from "./connection.js";
import type { Integrator, PostLimits } from "./integrator.js";
import { MAX_POST_PHOTOS } from "./model.js";

/**
 * Prévia da postagem (ADR-028 §3 e §6, #465): a conta, as fotos e a legenda
 * como vão sair. Montada na hora, a partir do que o anúncio público mostra
 * (PublicListing): a legenda é a da tela Divulgar, com a localização cortada
 * pela precisão do anúncio. O resumo (`digest`) prende a aprovação ao que o dono
 * viu, como no aceite da lista pública (ADR-025).
 */

export type SocialFrame = keyof typeof SOCIAL_VARIANTS;

export interface PostTarget {
  /** Id do adaptador. */
  integrator: string;
  account: ChosenAccount;
  limits: PostLimits;
  /** Como o integrador conta a legenda ({@link Integrator.captionLength}). */
  captionLength?: Integrator["captionLength"];
}

export interface PostPreview {
  account: ChosenAccount;
  caption: string;
  /** As primeiras fotos do anúncio, na ordem, até o limite da rede. */
  photos: readonly StoredPhoto[];
  /** Recorte de todas as fotos: a rede usa a proporção da primeira no carrossel inteiro. */
  frame: SocialFrame;
  /** Null com "Preço sob consulta" (#526). */
  priceCents: number | null;
  /** O que falta para poder postar. */
  problem: "no-photos" | "caption-too-long" | null;
  digest: string;
}

/**
 * A proporção da lista mais próxima da primeira foto, entre as que a rede aceita
 * para todas. Vale a medida de cada arquivo que vai sair: numa foto pequena, o
 * arredondamento muda um pouco a proporção. O quadrado não arredonda e sempre
 * cabe: os limites incluem 1.
 */
export function frameFor(
  photos: readonly { width: number; height: number }[],
  limits: PostLimits,
): SocialFrame {
  const [first] = photos;
  if (!first) return "ig11";
  const ratio = first.width / first.height;
  const fits = (spec: (typeof SOCIAL_VARIANTS)[SocialFrame]) =>
    photos.every((photo) => {
      const { width, height } = variantSize(spec, photo.width, photo.height);
      return width / height >= limits.minRatio && width / height <= limits.maxRatio;
    });
  let best: SocialFrame = "ig11";
  let distance = Number.POSITIVE_INFINITY;
  for (const [name, spec] of Object.entries(SOCIAL_VARIANTS)) {
    const gap = Math.abs(Math.log(spec.width / spec.height / ratio));
    if (gap >= distance || !fits(spec)) continue;
    best = name as SocialFrame;
    distance = gap;
  }
  return best;
}

/** A oferta como o site a mostra, ou null se ela não está no ar. */
export async function findOfferListing(
  db: Database,
  offerId: string,
): Promise<PublicListing | null> {
  const [offer] = await db
    .select({ propertyId: offers.propertyId, purpose: offers.purpose })
    .from(offers)
    .where(eq(offers.id, offerId))
    .limit(1);
  if (!offer) return null;
  const listing = await findPublicListing(db, offer.propertyId, offer.purpose);
  // Sem a oferta pedida no ar, a busca devolve a outra oferta do imóvel.
  return listing && listing !== "gone" && listing.featured.id === offerId ? listing : null;
}

export async function buildPreview(
  db: Database,
  offerId: string,
  baseUrl: string,
  identity: ShareIdentity,
  { integrator, account, limits, captionLength = (text) => [...text].length }: PostTarget,
): Promise<PostPreview | null> {
  const listing = await findOfferListing(db, offerId);
  if (!listing) return null;
  const shown = new Set(listing.photos.map((photo) => photo.storageKey));
  const photos = (await listPhotos(db, listing.id))
    // Acima desse tamanho, o servidor não consegue recortar a foto.
    .filter((photo) => photo.width * photo.height <= VARIANT_MAX_PIXELS)
    .filter((photo) => shown.has(photo.storageKey))
    .slice(0, Math.min(limits.photosMax, MAX_POST_PHOTOS))
    .map(({ storageKey, format, width, height }) => ({ key: storageKey, format, width, height }));
  const frame = frameFor(photos, limits);
  const caption = shareTexts(listing, baseUrl, identity).instagram;
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        integrator,
        account.project.id,
        account.id,
        caption,
        frame,
        photos.map((photo) => photo.key),
      ]),
    )
    .digest("hex");
  return {
    account,
    caption,
    photos,
    frame,
    priceCents: listing.featured.priceCents,
    problem:
      photos.length === 0
        ? "no-photos"
        : captionLength(caption) > limits.captionMax
          ? "caption-too-long"
          : null,
    digest,
  };
}

/** O arquivo de uma foto da prévia, o mesmo que sai no envio; null se não der para gerá-lo. */
export async function previewPhoto(
  storage: MediaStorage,
  preview: PostPreview,
  index: number,
): Promise<Buffer | null> {
  const photo = preview.photos[index];
  if (!photo) return null;
  try {
    const spec = SOCIAL_VARIANTS[preview.frame];
    return (await ensureVariant(storage, photo, preview.frame, spec))?.data ?? null;
  } catch (error) {
    if (error instanceof VariantError) return null;
    throw error;
  }
}
