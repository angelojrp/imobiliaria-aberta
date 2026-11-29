import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { IMAGE_MEDIA_TYPES } from "../media/images.js";
import { type MediaStorage, STORAGE_KEY_PATTERN } from "../media/storage.js";
import type { SiteSettings } from "../site/settings.js";
import { sendImage } from "./photos.js";

const FileParams = Type.Object(
  { file: Type.String({ pattern: STORAGE_KEY_PATTERN }) },
  { additionalProperties: false },
);

export interface IdentityImageOptions {
  site: SiteSettings;
  storage: MediaStorage;
}

/**
 * Logotipo e foto profissional no site público (/identidade/:arquivo). Só
 * responde a chave em uso: a imagem substituída ou removida dá 404, mesmo que
 * o arquivo ainda exista no armazenamento.
 */
export const identityImageRoutes: FastifyPluginAsyncTypebox<IdentityImageOptions> = async (
  app,
  { site, storage },
) => {
  app.get("/identidade/:file", { schema: { params: FileParams } }, async (request, reply) => {
    const { logo, portrait } = await site.identity();
    const image = [logo, portrait].find((item) => item?.key === request.params.file);
    const data = image ? await storage.get(image.key) : null;
    if (!image || !data) {
      if (image) request.log.warn("identidade: arquivo ausente no armazenamento");
      return reply.code(404).type("text/plain; charset=utf-8").send("Imagem não encontrada.");
    }
    // A chave muda a cada troca; o cache curto só limita a imagem removida.
    reply.header("cache-control", "public, max-age=3600");
    return sendImage(reply, IMAGE_MEDIA_TYPES[image.format], data);
  });
};
