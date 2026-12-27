import type { PublicListing } from "../catalog/catalog.js";
import {
  CONDITION_LABELS,
  formatPrice,
  normalizeSearchText,
  OFFER_PURPOSE_LABELS,
  type OfferPurpose,
  offerPriceLabel,
  PROPERTY_TYPE_LABELS,
  SEASONAL_NOTICE,
  seasonalFacts,
} from "../catalog/model.js";
import { formatCreci } from "../site/creci.js";
import type { SiteIdentity } from "../site/settings.js";
import { SOURCE_PARAM, type TrafficSource } from "../stats/model.js";
import { characteristicItems, locationText } from "../views/catalog.js";

/**
 * Divulgação do anúncio nas redes (#172): os textos prontos de cada canal e o
 * link curto com a marca do canal. Funções puras, montadas só com o que o
 * anúncio público já mostra (PublicListing): nada de dado interno nem de
 * terceiros vai para o texto.
 */

/** Canais com texto pronto, na ordem das abas. */
export const SHARE_CHANNELS = ["whatsapp", "instagram", "short"] as const;
export type ShareChannel = (typeof SHARE_CHANNELS)[number];

export const SHARE_CHANNEL_LABELS: Record<ShareChannel, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  short: "Texto curto",
};

/** Rótulo do campo de cada canal na tela Divulgar. */
export const SHARE_TEXT_LABELS: Record<ShareChannel, string> = {
  whatsapp: "Mensagem para o WhatsApp",
  instagram: "Legenda para o Instagram",
  short: "Texto curto para status e mensagem rápida",
};

/**
 * Origem (#154) que o link de cada canal leva. O texto curto serve ao status do
 * WhatsApp, à mensagem rápida e à legenda curta; conta como WhatsApp.
 */
export const SHARE_CHANNEL_SOURCES: Record<ShareChannel, TrafficSource> = {
  whatsapp: "wa",
  instagram: "ig",
  short: "wa",
};

/** Prefixo do link curto: `/i/<código>`. */
export const SHORT_LINK_PREFIX = "/i/";

/**
 * Código do link curto: o começo do id do imóvel, o mesmo "Cód." que o anúncio
 * mostra (listingCode). Oito dígitos hexadecimais, sem diferença de caixa.
 */
export const SHORT_CODE_PATTERN = /^[0-9a-f]{8}$/i;

export function shortCode(propertyId: string): string {
  return propertyId.slice(0, 8).toUpperCase();
}

/**
 * Link curto do anúncio com a marca do canal: `https://site/i/F3D8CEEA?o=wa`.
 * Com venda e aluguel no ar, leva também a finalidade, para abrir a oferta
 * divulgada.
 */
export function shortLink(baseUrl: string, listing: PublicListing, source: TrafficSource): string {
  const url = new URL(`${SHORT_LINK_PREFIX}${shortCode(listing.id)}`, baseUrl);
  url.searchParams.set(SOURCE_PARAM, source);
  if (listing.offers.length > 1) url.searchParams.set("finalidade", listing.featured.purpose);
  return url.href;
}

const PURPOSE_PHRASES: Record<OfferPurpose, string> = {
  sale: "à venda",
  rent: "para alugar",
  seasonal: "para temporada",
};

/** "Casa", "Terreno ou lote", "Rural": o tipo sem o parêntese. */
function kindLabel(listing: PublicListing): string {
  return PROPERTY_TYPE_LABELS[listing.property.type].replace(/ \(.*\)$/, "");
}

/** Bairro, município e UF, sem a referência (que fica só na página do imóvel). */
function placeText(listing: PublicListing): string {
  return locationText({ ...listing.location, reference: "" });
}

/** "Condomínio R$ 500,00/mês · IPTU R$ 80,00/mês · Total R$ 2.580,00/mês"; vazio sem custos. */
function costsText(listing: PublicListing): string {
  const costs = listing.featured.terms.costs;
  if (!costs) return "";
  const parts: string[] = [];
  if (costs.condoFeeCents !== null)
    parts.push(`Condomínio ${formatPrice(costs.condoFeeCents)}/mês`);
  if (costs.iptuMonthlyCents !== null)
    parts.push(`IPTU ${formatPrice(costs.iptuMonthlyCents)}/mês`);
  if (costs.monthlyTotalCents !== null) {
    parts.push(`Total ${formatPrice(costs.monthlyTotalCents)}/mês`);
  }
  return parts.join(" · ");
}

/**
 * Hospedagem da temporada (#241) e o aviso de consultar datas: "Até 6 hóspedes ·
 * Mínimo de 2 noites · Consulte datas e valores com o corretor."; vazio fora dela.
 */
function stayText(listing: PublicListing): string {
  const stay = listing.featured.terms.seasonal;
  if (!stay) return "";
  return [...seasonalFacts(stay), SEASONAL_NOTICE].join(" · ");
}

function conditionsText(listing: PublicListing): string {
  return listing.featured.terms.conditions.map((code) => CONDITION_LABELS[code]).join(" · ");
}

function featuresText(listing: PublicListing): string {
  return characteristicItems(listing.property)
    .map((item) => item.text)
    .join(" · ");
}

/** Hashtag sem acento, espaço nem pontuação: "Porto Seguro" → "#portoseguro". */
export function hashtag(text: string): string {
  const tag = normalizeSearchText(text).replace(/[^a-z0-9]/g, "");
  return tag ? `#${tag}` : "";
}

/** "Casa à venda · R$ 480.000,00"; "Casa para temporada · A partir de R$ 500,00/diária" (#241). */
function headline(listing: PublicListing): string {
  const offer = listing.featured;
  return `${kindLabel(listing)} ${PURPOSE_PHRASES[offer.purpose]} · ${offerPriceLabel(offer.purpose, offer.priceCents)}`;
}

/** Do site, a divulgação usa só o nome e o CRECI. */
export type ShareIdentity = Pick<SiteIdentity, "name" | "creci">;

/** Quem assina o anúncio divulgado (#525): o nome e o CRECI já formatado, da mesma pessoa. */
export interface ShareSignature {
  name: string;
  creci: string;
}

/**
 * O CRECI do corretor responsável visível no site e, na falta, o do site, sempre
 * com o nome de quem é o registro. Sem nenhum dos dois, null: a divulgação sai
 * sem assinatura.
 */
export function shareSignature(
  listing: PublicListing,
  identity: ShareIdentity,
): ShareSignature | null {
  const signer = listing.responsible?.creci?.trim() ? listing.responsible : identity;
  const creci = signer.creci?.trim();
  return creci ? { name: signer.name, creci: formatCreci(creci) } : null;
}

/** Mensagem do WhatsApp: título em negrito, local, preço, tópicos e o link. */
function whatsappText(listing: PublicListing, link: string): string {
  const place = placeText(listing);
  const bullets = [
    featuresText(listing),
    stayText(listing),
    costsText(listing),
    conditionsText(listing),
  ]
    .filter(Boolean)
    .map((line) => `• ${line}`);
  return [
    `*${listing.property.title}*`,
    headline(listing),
    ...(place ? [place] : []),
    ...(bullets.length > 0 ? ["", ...bullets] : []),
    "",
    "Fotos e detalhes:",
    link,
  ].join("\n");
}

/** Legenda do Instagram: sem negrito (o Instagram não formata), com hashtags no fim. */
function instagramText(listing: PublicListing, link: string): string {
  const place = placeText(listing);
  const lines = [
    featuresText(listing),
    stayText(listing),
    costsText(listing),
    conditionsText(listing),
  ].filter(Boolean);
  const location = listing.location;
  const tags = [
    "#imoveis",
    hashtag(`${kindLabel(listing)} ${PURPOSE_PHRASES[listing.featured.purpose]}`),
    hashtag(location.city),
    location.neighborhood ? hashtag(location.neighborhood) : "",
  ].filter((tag, index, all) => tag && all.indexOf(tag) === index);
  return [
    listing.property.title,
    headline(listing),
    ...(place ? [place] : []),
    ...(lines.length > 0 ? ["", ...lines] : []),
    "",
    `Fotos e detalhes: ${link}`,
    "",
    tags.join(" "),
  ].join("\n");
}

/** Uma linha só, para o status e a mensagem rápida. */
function shortText(listing: PublicListing, link: string): string {
  const features = characteristicItems(listing.property)
    .slice(0, 3)
    .map((item) => item.text)
    .join(", ");
  const place = listing.location.neighborhood || listing.location.city;
  return [headline(listing), place, features, link].filter(Boolean).join(" · ");
}

/** Textos prontos de cada canal, cada um com o link curto da sua origem. */
export function shareTexts(
  listing: PublicListing,
  baseUrl: string,
  identity: ShareIdentity,
): Record<ShareChannel, string> {
  const signature = shareSignature(listing, identity);
  const signed = signature ? `${signature.name} · ${signature.creci}` : "";
  // Os textos terminam na assinatura: em parágrafo próprio ou, no curto, na mesma linha.
  const sign = (text: string, separator = "\n\n") =>
    signed ? `${text}${separator}${signed}` : text;
  const link = (channel: ShareChannel) =>
    shortLink(baseUrl, listing, SHARE_CHANNEL_SOURCES[channel]);
  return {
    whatsapp: sign(whatsappText(listing, link("whatsapp"))),
    instagram: sign(instagramText(listing, link("instagram"))),
    short: sign(shortText(listing, link("short")), " · "),
  };
}

/**
 * O que as imagens para postar mostram (#172), pronto para o script do
 * navegador desenhar no canvas: finalidade, preço, local, características e a
 * marca do site.
 */
export interface ShareImageData {
  purpose: string;
  price: string;
  place: string;
  features: string;
  siteName: string;
  /** CRECI formatado; vazio sem CRECI, e a imagem sai só com o nome do site. */
  creci: string;
  /** Nome do responsável, quando o CRECI é o dele e o nome não é o do site. */
  creciName: string;
}

export function shareImageData(listing: PublicListing, identity: ShareIdentity): ShareImageData {
  const signature = shareSignature(listing, identity);
  const offer = listing.featured;
  const location = listing.location;
  const city = location.state ? `${location.city} – ${location.state}` : location.city;
  return {
    purpose: OFFER_PURPOSE_LABELS[offer.purpose],
    price: offerPriceLabel(offer.purpose, offer.priceCents),
    place: location.neighborhood ? `${location.neighborhood} · ${city}` : city,
    features: characteristicItems(listing.property)
      .slice(0, 3)
      .map((item) => item.text)
      .join(" · "),
    siteName: identity.name,
    creci: signature?.creci ?? "",
    creciName: signature && signature.name !== identity.name ? signature.name : "",
  };
}
