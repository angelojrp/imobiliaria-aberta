import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import type { MediaStorage } from "../media/storage.js";
import { LOGO_VARIANTS, PORTRAIT_VARIANTS } from "../media/variants.js";
import type { SiteSettings } from "../site/settings.js";
import { imageFilePattern, requestedImage, sendStoredImage } from "./photos.js";

/** Variantes da identidade: o logotipo só tem as de logotipo; a foto, as de retrato. */
export const IDENTITY_VARIANTS = { logo: LOGO_VARIANTS, portrait: PORTRAIT_VARIANTS } as const;
const ALL_VARIANTS = { ...LOGO_VARIANTS, ...PORTRAIT_VARIANTS };

const FileParams = Type.Object(
  { file: Type.String({ pattern: imageFilePattern(ALL_VARIANTS) }) },
  { additionalProperties: false },
);

export interface IdentityImageOptions {
  site: SiteSettings;
  storage: MediaStorage;
}

/**
 * Logotipo e foto profissional no site público (/identidade/:arquivo), e as
 * versões reduzidas de cada um (/identidade/<uuid>-h128.png, -400.jpg...). Só
 * responde a chave em uso: a imagem substituída ou removida dá 404, mesmo que
 * o arquivo ainda exista no armazenamento.
 */
export const identityImageRoutes: FastifyPluginAsyncTypebox<IdentityImageOptions> = async (
  app,
  { site, storage },
) => {
  app.get("/identidade/:file", { schema: { params: FileParams } }, async (request, reply) => {
    const { logo, portrait } = await site.identity();
    const { keys, variant } = requestedImage(request.params.file, ALL_VARIANTS);
    const kind = logo && keys.includes(logo.key) ? "logo" : "portrait";
    const image = kind === "logo" ? logo : portrait;
    const set = IDENTITY_VARIANTS[kind];
    if (!image || !keys.includes(image.key) || (variant && !(variant in set))) {
      return reply.code(404).type("text/plain; charset=utf-8").send("Imagem não encontrada.");
    }
    // A chave muda a cada troca; o cache curto só limita a imagem removida.
    reply.header("cache-control", "public, max-age=3600");
    return sendStoredImage(request, reply, storage, image, variant, set);
  });
};
