import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { FastifyPluginAsync } from "fastify";
import type { MediaStorage } from "../media/storage.js";
import { ensureVariant, LOGO_VARIANTS, VariantError } from "../media/variants.js";
import {
  APP_BASE,
  APP_ICON_NAMES,
  APP_ICONS,
  APP_SCOPE,
  type AppIconName,
  initialIconPng,
  MANIFEST_PATH,
  SERVICE_WORKER_PATH,
  webManifest,
} from "../pwa/manifest.js";
import type { SiteSettings } from "../site/settings.js";
import { sendImage } from "./photos.js";

export interface InstallableOptions {
  site: SiteSettings;
  storage: MediaStorage;
}

/** Service worker, lido uma vez na montagem (assets/painel-sw.js). */
const SERVICE_WORKER = readFileSync(
  fileURLToPath(new URL("../../assets/painel-sw.js", import.meta.url)),
);

/**
 * Painel instalável (#233, ADR-021): manifesto, ícones e service worker, sem
 * sessão. Só mostram o que o site já mostra: o nome, a cor e o logotipo.
 */
export const installableRoutes: FastifyPluginAsync<InstallableOptions> = async (
  app,
  { site, storage },
) => {
  app.get(MANIFEST_PATH, async (_request, reply) => {
    const identity = await site.identity();
    // no-cache: o nome e a cor novos chegam ao aparelho na próxima verificação.
    return reply
      .header("cache-control", "no-cache")
      .type("application/manifest+json; charset=utf-8")
      .send(JSON.stringify(webManifest(identity)));
  });

  app.get(SERVICE_WORKER_PATH, async (_request, reply) =>
    reply
      // O arquivo fica em /aplicativo/, mas o escopo é a raiz (painel e entrada).
      .header("service-worker-allowed", APP_SCOPE)
      // Sempre revalidado: a versão nova do service worker vale na abertura seguinte.
      .header("cache-control", "no-cache")
      .type("text/javascript; charset=utf-8")
      .send(SERVICE_WORKER),
  );

  for (const name of APP_ICON_NAMES) {
    app.get(`${APP_BASE}/icone-${name}.png`, async (request, reply) => {
      const identity = await site.identity();
      // O endereço do manifesto muda (?v=) quando o ícone muda; o cache curto cobre o resto.
      reply.header("cache-control", "public, max-age=3600");
      const logo = identity.logo;
      if (logo) {
        const variant = APP_ICONS[name as AppIconName].variant;
        try {
          const rendered = await ensureVariant(storage, logo, variant, LOGO_VARIANTS[variant]);
          if (rendered) return sendImage(reply, "image/png", rendered.data);
          request.log.warn("aplicativo: logotipo ausente no armazenamento; ícone com a inicial");
        } catch (error) {
          if (!(error instanceof VariantError)) throw error;
          request.log.warn(
            { err: error },
            "aplicativo: ícone do logotipo não gerado; ícone com a inicial",
          );
        }
      }
      return sendImage(reply, "image/png", initialIconPng(identity, name));
    });
  }
};
