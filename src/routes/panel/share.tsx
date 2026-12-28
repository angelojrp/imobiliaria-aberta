import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import { findPublicListing } from "../../catalog/catalog.js";
import { isOfferPurpose, OFFER_PURPOSE_LABELS } from "../../catalog/model.js";
import type { Database } from "../../db/client.js";
import {
  SHARE_CHANNEL_SOURCES,
  SHARE_CHANNELS,
  type ShareChannel,
  shareImageData,
  shareSignature,
  shareTexts,
  shortLink,
} from "../../share/texts.js";
import type { SiteSettings } from "../../site/settings.js";
import type { SocialPosts } from "../../social/posts.js";
import { responsivePhoto } from "../../views/images.js";
import { PUBLIC_PHOTO_PREFIX } from "../../views/offer-card.js";
import { PanelHead, PanelPage, type PanelShell } from "../../views/panel.js";
import { type CreciFix, SHARE_SCRIPT, ShareContent, type SharePhoto } from "../../views/share.js";
import { SharePost } from "../../views/social-post.js";
import { panelOf } from "./context.js";

const Params = Type.Object(
  { id: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);
const Query = Type.Object(
  { finalidade: Type.Optional(Type.String({ maxLength: 20 })) },
  { additionalProperties: false },
);

/** Largura da foto pedida para as imagens: cobre os 1080 px do feed e do story. */
const SHARE_PHOTO_WIDTH = 1600;

export interface ShareOptions {
  db: Database;
  site: SiteSettings;
  /** Endereço público do site (BASE_URL); vazio, vale o endereço da requisição. */
  baseUrl: string;
  /** Imóvel sem oferta no ar: volta à página do imóvel com o aviso. */
  unavailable: (reply: FastifyReply, propertyId: string) => FastifyReply;
  notFound: (reply: FastifyReply) => FastifyReply;
  shellOf: (reply: FastifyReply) => Promise<PanelShell>;
  /** Postagens nas redes sociais (#465): o botão só aparece para o dono, com o integrador ligado. */
  socialPosts: SocialPosts;
}

/**
 * Onde preencher o CRECI que falta, conforme quem vê: o dono alcança o do site e
 * o da Equipe; o corretor, só o do próprio perfil, que vale quando ele é o
 * responsável visível no site (sem isso, depende do dono).
 */
function creciFix(
  role: PanelShell["role"],
  memberId: string | null,
  responsibleId: string | undefined,
): CreciFix[] {
  if (role === "owner") {
    return [
      ...(responsibleId
        ? [{ href: `/painel/site/equipe/${responsibleId}`, label: "CRECI do responsável" }]
        : []),
      { href: "/painel/site/sobre", label: "CRECI do site" },
    ];
  }
  return responsibleId && responsibleId === memberId
    ? [{ href: "/painel/perfil", label: "Preencher no meu perfil" }]
    : [];
}

/**
 * Tela "Divulgar este imóvel" (#172): `/painel/imoveis/:id/divulgar`, com os
 * textos prontos de cada canal e as imagens para postar, montadas no
 * navegador. Só vale para oferta publicada e disponível, a que o site mostra.
 * O hook de escopo do catálogo (#139) já protege o `:id`: o corretor só
 * divulga o que mantém. Nada é gravado: o texto editado fica no navegador.
 */
export const shareRoutes: FastifyPluginAsyncTypebox<ShareOptions> = async (
  app,
  { db, site, baseUrl, unavailable, notFound, shellOf, socialPosts },
) => {
  const origin = (request: FastifyRequest) => baseUrl || `${request.protocol}://${request.host}`;

  app.get(
    "/:id/divulgar",
    { schema: { params: Params, querystring: Query } },
    async (request, reply) => {
      const { id } = request.params;
      const asked = request.query.finalidade;
      const purpose = asked && isOfferPurpose(asked) ? asked : undefined;
      const listing = await findPublicListing(db, id, purpose);
      if (!listing) return notFound(reply);
      if (listing === "gone") return unavailable(reply, id);
      const identity = await site.identity();
      const base = origin(request);
      const links = Object.fromEntries(
        SHARE_CHANNELS.map((channel) => [
          channel,
          shortLink(base, listing, SHARE_CHANNEL_SOURCES[channel]),
        ]),
      ) as Record<ShareChannel, string>;
      const photos: SharePhoto[] = listing.photos.map((photo, index) => ({
        url: responsivePhoto(PUBLIC_PHOTO_PREFIX, photo, SHARE_PHOTO_WIDTH).src,
        label: index === 0 ? "Foto principal" : `Foto ${index + 1}`,
      }));
      const page = `/painel/imoveis/${id}`;
      const offer = `${page}/ofertas/${listing.featured.id}`;
      const purposeLinks = listing.offers.map((offer) => ({
        href: `${page}/divulgar?finalidade=${offer.purpose}`,
        label: OFFER_PURPOSE_LABELS[offer.purpose],
        current: offer.id === listing.featured.id,
      }));
      const shell = await shellOf(reply);
      const offerId = listing.featured.id;
      const canPost = shell.role === "owner" && (await socialPosts.connected());
      const posts = canPost ? await socialPosts.ofOffers([offerId]) : undefined;
      const html = await (
        <PanelPage
          shell={shell}
          title="Divulgar este imóvel"
          current="imoveis"
          scripts={[SHARE_SCRIPT]}
        >
          <PanelHead
            title="Divulgar este imóvel"
            back={{ href: page, label: listing.property.title }}
          >
            <a
              class="btn btn-secondary btn-sm"
              href={`/imoveis/${id}${listing.offers.length > 1 ? `?finalidade=${listing.featured.purpose}` : ""}`}
            >
              Ver no site
            </a>
          </PanelHead>
          <ShareContent
            listing={listing}
            texts={shareTexts(listing, base, identity)}
            links={links}
            image={shareImageData(listing, identity)}
            creciFix={
              shareSignature(listing, identity)
                ? undefined
                : creciFix(shell.role, panelOf(request).memberId, listing.responsible?.id)
            }
            photos={photos}
            purposeLinks={purposeLinks}
            print={{ ficha: `${offer}/ficha`, png: `${offer}/qr.png`, svg: `${offer}/qr.svg` }}
          >
            {canPost ? (
              <SharePost offerId={offerId} last={posts?.get(offerId)?.[0]} csrf={shell.csrf} />
            ) : (
              ""
            )}
          </ShareContent>
        </PanelPage>
      );
      return reply.header("cache-control", "no-store").type("text/html; charset=utf-8").send(html);
    },
  );
};
