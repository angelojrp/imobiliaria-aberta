import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import { findPublicPhoto } from "../catalog/photos.js";
import type { Database } from "../db/client.js";
import { IMAGE_MEDIA_TYPES, type ImageFormat } from "../media/images.js";
import { type MediaStorage, STORAGE_KEY_PATTERN } from "../media/storage.js";
import {
  ensureVariant,
  originalKeyCandidates,
  PHOTO_VARIANTS,
  parseVariantKey,
  VariantError,
  type VariantSet,
  variantKeyPattern,
} from "../media/variants.js";

/** Resposta de imagem: Content-Type fixo do formato conferido, sem conteúdo ativo. */
export function sendImage(reply: FastifyReply, mediaType: string, data: Buffer): FastifyReply {
  return reply
    .type(mediaType)
    .header("content-disposition", "inline")
    .header("content-security-policy", "default-src 'none'; sandbox")
    .send(data);
}

/** Padrão do arquivo pedido: a original ou uma variante do conjunto. */
export function imageFilePattern(set: VariantSet): string {
  return `${STORAGE_KEY_PATTERN}|${variantKeyPattern(set)}`;
}

/** Arquivo pedido: chaves possíveis da original e o nome da variante, se for uma. */
export function requestedImage(
  file: string,
  set: VariantSet,
): { keys: string[]; variant: string | undefined } {
  const variant = parseVariantKey(file, set);
  if (variant) return { keys: originalKeyCandidates(variant.uuid), variant: variant.name };
  return { keys: [file], variant: undefined };
}

interface StoredImage {
  key: string;
  format: ImageFormat;
  width: number;
  height: number;
}

/**
 * Envia a original ou a variante pedida, gerando a variante na primeira vez. Se
 * a variante não puder ser gerada (imagem grande demais ou ilegível pelo codec),
 * envia a original, que continua válida. Responde 404 se o arquivo não existir.
 */
export async function sendStoredImage(
  request: FastifyRequest,
  reply: FastifyReply,
  storage: MediaStorage,
  image: StoredImage,
  variant: string | undefined,
  set: VariantSet,
): Promise<FastifyReply> {
  const spec = variant ? set[variant] : undefined;
  if (spec) {
    try {
      const rendered = await ensureVariant(storage, image, variant as string, spec);
      if (rendered) return sendImage(reply, IMAGE_MEDIA_TYPES[rendered.format], rendered.data);
    } catch (error) {
      if (!(error instanceof VariantError)) throw error;
      request.log.warn({ err: error }, "imagens: variante não gerada, enviando a original");
    }
  }
  const data = await storage.get(image.key);
  if (!data) {
    request.log.warn("imagens: arquivo ausente no armazenamento");
    reply.removeHeader("cache-control");
    return reply.code(404).type("text/plain; charset=utf-8").send("Imagem não encontrada.");
  }
  return sendImage(reply, IMAGE_MEDIA_TYPES[image.format], data);
}

const FileParams = Type.Object(
  { file: Type.String({ pattern: imageFilePattern(PHOTO_VARIANTS) }) },
  { additionalProperties: false },
);

export interface PhotoFileOptions {
  db: Database;
  storage: MediaStorage;
}

/**
 * Fotos no site público (/fotos/:arquivo), referenciadas também pelo feed do
 * marketplace (ADR-004), e as versões reduzidas (/fotos/<uuid>-480.jpg). Só de
 * imóvel com oferta publicada e disponível: a foto de um rascunho ou de uma
 * oferta retirada responde 404.
 */
export const publicPhotoRoutes: FastifyPluginAsyncTypebox<PhotoFileOptions> = async (
  app,
  { db, storage },
) => {
  app.get("/fotos/:file", { schema: { params: FileParams } }, async (request, reply) => {
    const { keys, variant } = requestedImage(request.params.file, PHOTO_VARIANTS);
    const photo = await findPublicPhoto(db, keys);
    if (!photo) {
      return reply.code(404).type("text/plain; charset=utf-8").send("Foto não encontrada.");
    }
    // Cache curto: retirar a oferta tira a foto do ar em até uma hora.
    reply.header("cache-control", "public, max-age=3600");
    return sendStoredImage(
      request,
      reply,
      storage,
      { ...photo, key: photo.storageKey },
      variant,
      PHOTO_VARIANTS,
    );
  });
};
