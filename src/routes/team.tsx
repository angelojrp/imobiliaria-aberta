import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import type { Database } from "../db/client.js";
import type { MediaStorage } from "../media/storage.js";
import { formatWhatsapp, type SiteSettings, whatsappUrl } from "../site/settings.js";
import {
  findMemberPhoto,
  listPublicTeam,
  MEMBER_PHOTO_VARIANTS,
  TEAM_PAGE_MIN,
} from "../site/team.js";
import { Icon } from "../views/icons.js";
import { NotFoundContent, PublicPage } from "../views/site.js";
import { MemberCard } from "../views/team.js";
import { imageFilePattern, requestedImage, sendStoredImage } from "./photos.js";

export interface TeamOptions {
  db: Database;
  site: SiteSettings;
  storage: MediaStorage;
}

const FileParams = Type.Object(
  { file: Type.String({ pattern: imageFilePattern(MEMBER_PHOTO_VARIANTS) }) },
  { additionalProperties: false },
);

/**
 * Página da equipe (/equipe, #67): os corretores visíveis, cada um com o próprio
 * WhatsApp. Com menos de 2 pessoas visíveis, responde 404 e não aparece no menu
 * (com 1 pessoa, o cartão dela fica na home). Fotos em /equipe/fotos/:arquivo,
 * só de pessoas visíveis.
 */
export const teamRoutes: FastifyPluginAsyncTypebox<TeamOptions> = async (
  app,
  { db, site, storage },
) => {
  app.get("/equipe", async (_request, reply) => {
    const [identity, team] = await Promise.all([site.identity(), listPublicTeam(db)]);
    if (team.length < TEAM_PAGE_MIN) {
      const html = await (
        <PublicPage
          identity={identity}
          title={`Página não encontrada · ${identity.name}`}
          current=""
        >
          <NotFoundContent />
        </PublicPage>
      );
      return reply.code(404).type("text/html; charset=utf-8").send(html);
    }
    const html = await (
      <PublicPage identity={identity} title={`Equipe · ${identity.name}`} current="equipe">
        <div class="wrap page-body">
          <div class="page-hero">
            <p class="eyebrow">Equipe</p>
            <h1>Fale direto com quem vai atender você</h1>
            <p class="lead">Cada corretor responde pelo próprio WhatsApp.</p>
          </div>
          <ul class="team">
            {team.map((member) => (
              <MemberCard member={member} />
            ))}
          </ul>
          {identity.whatsapp ? (
            <div class="box-soft invite">
              <div class="stack">
                <b>Não sabe com quem falar?</b>
                <span class="t2 small">Use o número geral e a gente encaminha.</span>
              </div>
              <a
                class="btn btn-secondary"
                href={whatsappUrl(identity.whatsapp)}
                rel="noopener noreferrer"
              >
                <Icon name="chat" />
                <span safe>{formatWhatsapp(identity.whatsapp)}</span>
              </a>
            </div>
          ) : (
            ""
          )}
        </div>
      </PublicPage>
    );
    return reply.type("text/html; charset=utf-8").send(html);
  });

  app.get("/equipe/fotos/:file", { schema: { params: FileParams } }, async (request, reply) => {
    const { keys, variant } = requestedImage(request.params.file, MEMBER_PHOTO_VARIANTS);
    const photo = await findMemberPhoto(db, keys, true);
    if (!photo) {
      return reply.code(404).type("text/plain; charset=utf-8").send("Foto não encontrada.");
    }
    // A chave muda a cada troca; o cache curto só limita a pessoa ocultada.
    reply.header("cache-control", "public, max-age=3600");
    return sendStoredImage(request, reply, storage, photo, variant, MEMBER_PHOTO_VARIANTS);
  });
};
