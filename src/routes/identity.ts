import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import type { MediaStorage } from "../media/storage.js";
import { SITE_IMAGE_KINDS, SITE_IMAGE_VARIANTS, type SiteSettings } from "../site/settings.js";
import { imageFilePattern, requestedImage, sendStoredImage } from "./photos.js";

/** Todas as variantes; cada imagem só aceita as do próprio conjunto (SITE_IMAGE_VARIANTS). */
const ALL_VARIANTS = {
  ...SITE_IMAGE_VARIANTS.logo,
  ...SITE_IMAGE_VARIANTS.portrait,
  ...SITE_IMAGE_VARIANTS.cover,
  ...SITE_IMAGE_VARIANTS.about,
};

const FileParams = Type.Object(
  { file: Type.String({ pattern: imageFilePattern(ALL_VARIANTS) }) },
  { additionalProperties: false },
);

export interface IdentityImageOptions {
  site: SiteSettings;
  storage: MediaStorage;
}

/**
 * Logotipo, foto profissional e foto de capa no site público
 * (/identidade/:arquivo), e as versões reduzidas de cada um
 * (/identidade/<uuid>-h128.png, -400.jpg, -800.jpg...). Só
 * responde a chave em uso: a imagem substituída ou removida dá 404, mesmo que
 * o arquivo ainda exista no armazenamento.
 */
export const identityImageRoutes: FastifyPluginAsyncTypebox<IdentityImageOptions> = async (
  app,
  { site, storage },
) => {
  app.get("/identidade/:file", { schema: { params: FileParams } }, async (request, reply) => {
    const identity = await site.identity();
    const { keys, variant } = requestedImage(request.params.file, ALL_VARIANTS);
    const kind = SITE_IMAGE_KINDS.find((item) => {
      const current = identity[item];
      return current !== undefined && keys.includes(current.key);
    });
    const image = kind ? identity[kind] : undefined;
    const set = kind ? SITE_IMAGE_VARIANTS[kind] : {};
    if (!image || (variant && !(variant in set))) {
      return reply.code(404).type("text/plain; charset=utf-8").send("Imagem não encontrada.");
    }
    // A chave muda a cada troca; o cache curto só limita a imagem removida.
    reply.header("cache-control", "public, max-age=3600");
    return sendStoredImage(request, reply, storage, image, variant, set);
  });
};
