import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  consentCovers,
  type DirectoryOrigins,
  readDirectoryConsent,
} from "../agency-directory/consent.js";
import { AGENCY_PROFILE_PATH } from "../agency-directory/contract.js";
import { buildAgencyProfile } from "../agency-directory/profile.js";
import type { Database } from "../db/client.js";
import type { SiteSettings } from "../site/settings.js";

export interface AgencyDirectoryOptions {
  db: Database;
  site: SiteSettings;
  origins: DirectoryOrigins;
}

/**
 * Dados do site para a lista pública de imobiliárias (ADR-025, #417). Só com o
 * aceite do dono; sem ele, ou faltando um dado obrigatório, responde o mesmo
 * 404 de um endereço que não existe, sem dizer o motivo.
 */
export const agencyDirectoryRoutes: FastifyPluginAsyncTypebox<AgencyDirectoryOptions> = async (
  app,
  { db, site, origins },
) => {
  app.get(AGENCY_PROFILE_PATH, async (_request, reply) => {
    if (consentCovers(await readDirectoryConsent(db), origins)) {
      const { profile } = await buildAgencyProfile(db, await site.identity(), origins.site);
      if (profile) {
        return reply
          .header("cache-control", "no-store")
          .header("x-robots-tag", "noindex")
          .send(profile);
      }
    }
    reply.callNotFound();
    return reply;
  });
};
