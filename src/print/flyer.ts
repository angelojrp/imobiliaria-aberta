import type { PublicListing } from "../catalog/catalog.js";
import { SOURCE_PARAM } from "../stats/model.js";

/**
 * Endereço que o QR Code da placa e da ficha abrem (#155): a página do anúncio
 * com a origem `qr` (ADR-010), para a visita contar como "QR Code da placa".
 * O endereço leva `finalidade` só quando o imóvel tem venda e aluguel no ar,
 * para abrir a oferta da ficha; com uma oferta só, o QR fica menor e mais fácil
 * de ler de longe.
 */
export function qrTarget(baseUrl: string, listing: PublicListing): string {
  const url = new URL(`/imoveis/${listing.id}`, baseUrl);
  if (listing.offers.length > 1) url.searchParams.set("finalidade", listing.featured.purpose);
  url.searchParams.set(SOURCE_PARAM, "qr");
  return url.href;
}

/** Quanto da descrição cabe na ficha sem passar de uma folha A4. */
export const FLYER_DESCRIPTION_MAX = 650;

/** Descrição para a ficha: espaços reduzidos e corte em palavra inteira, com reticências. */
export function flyerDescription(description: string | null | undefined): string {
  const text = (description ?? "").replace(/\s+/g, " ").trim();
  if (text.length <= FLYER_DESCRIPTION_MAX) return text;
  const cut = text.slice(0, FLYER_DESCRIPTION_MAX);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), FLYER_DESCRIPTION_MAX / 2)).trimEnd()}…`;
}

/** Fotos da ficha: a principal e até três de apoio. */
export const FLYER_PHOTOS = 4;
