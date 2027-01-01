import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { hasSingleCity, listPublishedOffers } from "../catalog/catalog.js";
import type { Database } from "../db/client.js";
import { SELECTION_PATH } from "../selections/model.js";
import { findPublicSelection, selectionListings } from "../selections/selections.js";
import type { SiteSettings } from "../site/settings.js";
import { listPublicTeam, memberIdOfUser } from "../site/team.js";
import { SelectionContent, SelectionUnavailable } from "../views/selection-page.js";
import { PublicPage } from "../views/site.js";

export interface SelectionOptions {
  db: Database;
  site: SiteSettings;
}

const Query = Type.Object(
  { chave: Type.Optional(Type.String({ maxLength: 100 })) },
  { additionalProperties: false },
);

/**
 * Limite por IP (só em memória). Folgado porque o link pode ir a um grupo e,
 * sem TRUST_PROXY, todos chegam com o mesmo endereço.
 */
const RATE_LIMIT = { max: 120, timeWindow: "1 minute" };

/**
 * Seleção de imóveis enviada por link (#493): GET /selecao?chave=, sem login.
 * Chave ausente, malformada, desconhecida, encerrada, excluída ou vencida
 * responde a mesma página 404, que não diz se o link existiu. A chave vai na
 * querystring, que o log de requisição descarta; a página não é indexada, não
 * vai para o cache e não manda o endereço como Referer. Mostra só o que o
 * anúncio publica, e abrir a seleção não conta como visualização do anúncio.
 */
export const selectionRoutes: FastifyPluginAsyncTypebox<SelectionOptions> = async (
  app,
  { db, site },
) => {
  /** WhatsApp de quem montou a seleção, se aparece no site; senão, o do site. */
  async function whatsappOf(userId: string | null, siteWhatsapp: string | undefined) {
    const memberId = userId ? await memberIdOfUser(db, userId) : null;
    if (!memberId) return siteWhatsapp;
    const member = (await listPublicTeam(db)).find((item) => item.id === memberId);
    return member?.whatsapp || siteWhatsapp;
  }

  app.get(
    SELECTION_PATH,
    {
      schema: { querystring: Query },
      attachValidation: true,
      config: { rateLimit: RATE_LIMIT },
    },
    async (request, reply) => {
      reply.header("cache-control", "private, no-store");
      reply.header("x-robots-tag", "noindex");
      reply.header("referrer-policy", "no-referrer");
      const identity = await site.identity();
      const selection = request.validationError
        ? null
        : await findPublicSelection(db, request.query.chave ?? "");
      if (!selection) {
        const html = await (
          <PublicPage
            identity={identity}
            title={`Seleção indisponível · ${identity.name}`}
            current=""
          >
            <SelectionUnavailable />
          </PublicPage>
        );
        return reply.code(404).type("text/html; charset=utf-8").send(html);
      }
      const [offers, singleCity] = await Promise.all([
        listPublishedOffers(db, { propertyIds: selection.items.map((item) => item.propertyId) }),
        hasSingleCity(db),
      ]);
      const html = await (
        <PublicPage identity={identity} title={`${selection.title} · ${identity.name}`} current="">
          <SelectionContent
            title={selection.title}
            intro={selection.intro}
            listings={selectionListings(selection.items, offers)}
            singleCity={singleCity}
            whatsapp={await whatsappOf(selection.createdByUserId, identity.whatsapp)}
          />
        </PublicPage>
      );
      return reply.type("text/html; charset=utf-8").send(html);
    },
  );
};
