import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply } from "fastify";
import { Type } from "typebox";
import { findPublicPhoto } from "../catalog/photos.js";
import type { Database } from "../db/client.js";
import { IMAGE_MEDIA_TYPES } from "../media/images.js";
import { type MediaStorage, STORAGE_KEY_PATTERN } from "../media/storage.js";

/** Resposta de imagem: Content-Type fixo do formato conferido, sem conteúdo ativo. */
export function sendImage(reply: FastifyReply, mediaType: string, data: Buffer): FastifyReply {
  return reply
    .type(mediaType)
    .header("content-disposition", "inline")
    .header("content-security-policy", "default-src 'none'; sandbox")
    .send(data);
}

const FileParams = Type.Object(
  { file: Type.String({ pattern: STORAGE_KEY_PATTERN }) },
  { additionalProperties: false },
);

export interface PhotoFileOptions {
  db: Database;
  storage: MediaStorage;
}

/**
 * Fotos no site público (/fotos/:arquivo), referenciadas também pelo feed do
 * marketplace (ADR-004). Só de imóvel com oferta publicada e disponível: a foto
 * de um rascunho ou de uma oferta retirada responde 404.
 */
export const publicPhotoRoutes: FastifyPluginAsyncTypebox<PhotoFileOptions> = async (
  app,
  { db, storage },
) => {
  app.get("/fotos/:file", { schema: { params: FileParams } }, async (request, reply) => {
    const photo = await findPublicPhoto(db, request.params.file);
    const data = photo ? await storage.get(photo.storageKey) : null;
    if (!photo || !data) {
      if (photo) request.log.warn("fotos: arquivo ausente no armazenamento");
      return reply.code(404).type("text/plain; charset=utf-8").send("Foto não encontrada.");
    }
    // Cache curto: retirar a oferta tira a foto do ar em até uma hora.
    reply.header("cache-control", "public, max-age=3600");
    return sendImage(reply, IMAGE_MEDIA_TYPES[photo.format], data);
  });
};
