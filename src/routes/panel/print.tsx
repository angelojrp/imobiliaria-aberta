import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply, FastifyRequest } from "fastify";
import { Type } from "typebox";
import { findOffer, findPublicListing } from "../../catalog/catalog.js";
import type { Database } from "../../db/client.js";
import { qrTarget } from "../../print/flyer.js";
import { encodeQr, qrPng, qrSvg } from "../../print/qr.js";
import type { SiteSettings } from "../../site/settings.js";
import { Ficha } from "../../views/ficha.js";
import { listingCode } from "../listing.js";

const OfferParams = Type.Object(
  { id: Type.String({ format: "uuid" }), offerId: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);

export interface PrintOptions {
  db: Database;
  site: SiteSettings;
  /** Endereço público do site (BASE_URL); vazio, vale o endereço da requisição. */
  baseUrl: string;
  /** Para onde voltar quando a oferta não está no ar: a página do imóvel com o aviso. */
  unavailable: (reply: FastifyReply, propertyId: string) => FastifyReply;
  notFound: (reply: FastifyReply) => FastifyReply;
}

/**
 * Ficha para imprimir e QR Code da placa (#155), por oferta do imóvel:
 * `/painel/imoveis/:id/ofertas/:offerId/ficha`, `qr.png` e `qr.svg`. Só valem
 * para oferta publicada e disponível, a mesma que o site mostra: o QR abre o
 * anúncio, que responde 410 para o resto. O hook de escopo do catálogo (#139)
 * já protege o `:id`; o corretor só imprime o que mantém.
 */
export const printRoutes: FastifyPluginAsyncTypebox<PrintOptions> = async (
  app,
  { db, site, baseUrl, unavailable, notFound },
) => {
  const origin = (request: FastifyRequest) => baseUrl || `${request.protocol}://${request.host}`;

  /** A oferta no ar com o QR pronto, ou a resposta de erro já enviada. */
  async function load(
    request: FastifyRequest,
    reply: FastifyReply,
    { id, offerId }: { id: string; offerId: string },
  ) {
    const offer = await findOffer(db, id, offerId);
    if (!offer) return notFound(reply);
    const listing = await findPublicListing(db, id, offer.purpose);
    if (!listing || listing === "gone" || listing.featured.id !== offerId) {
      return unavailable(reply, id);
    }
    const target = qrTarget(origin(request), listing);
    return { listing, target, code: encodeQr(target) };
  }

  const isReply = (value: unknown): value is FastifyReply =>
    typeof value === "object" && value !== null && "raw" in value;

  app.get(
    "/:id/ofertas/:offerId/ficha",
    { schema: { params: OfferParams } },
    async (request, reply) => {
      const loaded = await load(request, reply, request.params);
      if (isReply(loaded)) return loaded;
      const { listing, target, code } = loaded;
      const base = `/painel/imoveis/${listing.id}/ofertas/${listing.featured.id}`;
      const html = await (
        <Ficha
          listing={listing}
          identity={await site.identity()}
          target={target}
          qr={code}
          downloads={{ png: `${base}/qr.png`, svg: `${base}/qr.svg` }}
          back={`/painel/imoveis/${listing.id}/divulgar?finalidade=${listing.featured.purpose}`}
        />
      );
      return reply
        .header("cache-control", "no-store")
        .header("referrer-policy", "no-referrer")
        .type("text/html; charset=utf-8")
        .send(html);
    },
  );

  for (const [ext, type] of [
    ["png", "image/png"],
    ["svg", "image/svg+xml; charset=utf-8"],
  ] as const) {
    app.get(
      `/:id/ofertas/:offerId/qr.${ext}`,
      { schema: { params: OfferParams } },
      async (request, reply) => {
        const loaded = await load(request, reply, request.params);
        if (isReply(loaded)) return loaded;
        const body = ext === "png" ? qrPng(loaded.code) : qrSvg(loaded.code);
        return reply
          .header("cache-control", "no-store")
          .header(
            "content-disposition",
            `attachment; filename="qr-${listingCode(loaded.listing.id).toLowerCase()}.${ext}"`,
          )
          .type(type)
          .send(body);
      },
    );
  }
};
