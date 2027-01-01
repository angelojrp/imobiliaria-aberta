import type { PublicListing, PublicOfferSummary } from "../catalog/catalog.js";
import {
  formatOfferPrice,
  formatPrice,
  OFFER_PURPOSE_PHRASES,
  type OfferPurpose,
  offerPriceLabel,
  PROPERTY_TYPE_LABELS,
  type PropertyType,
} from "../catalog/model.js";
import { characteristicItems, locationText } from "../views/catalog.js";

/**
 * Título, descrição e dados estruturados (schema.org) da página do imóvel
 * (#152). Tudo aqui parte de PublicListing, que já passou por publicLocation:
 * o que o corretor não autorizou mostrar não chega a estas funções.
 */

/** Descrições acima disso são cortadas nos resultados do Google. */
export const DESCRIPTION_LIMIT = 160;

/** Texto do anúncio abaixo disso (sem espaços repetidos) conta como descrição curta no painel. */
export const SHORT_DESCRIPTION_CHARS = 100;

const PURPOSE_PHRASES: Record<OfferPurpose, string> = {
  sale: "à venda por",
  rent: "para alugar por",
  seasonal: "para temporada a partir de",
};

/**
 * Título da página: o do corretor, ou "Título · Preço · Nome do site". Na
 * temporada, o preço é "A partir de R$ 500,00/diária" (#241).
 */
export function listingSeoTitle(listing: PublicListing, siteName: string): string {
  const custom = listing.property.seoTitle.trim();
  if (custom) return custom;
  const price = offerPriceLabel(listing.featured.purpose, listing.featured.priceCents);
  return `${listing.property.title} · ${price} · ${siteName}`;
}

/** Corta no limite, na última palavra inteira, com reticências. */
export function truncateText(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit - 1);
  const lastSpace = cut.lastIndexOf(" ");
  const base = lastSpace > limit / 2 ? cut.slice(0, lastSpace) : cut;
  return `${base.replace(/[\s,.;:·–-]+$/, "")}…`;
}

function offerPhrase(offer: PublicOfferSummary, format?: (cents: number) => string): string {
  if (offer.priceCents === null) {
    return `${OFFER_PURPOSE_PHRASES[offer.purpose]} com preço sob consulta`;
  }
  return `${PURPOSE_PHRASES[offer.purpose]} ${formatOfferPrice(offer.purpose, offer.priceCents, format)}`;
}

/**
 * Descrição da página: a do corretor, ou um resumo do tipo, do preço (de cada
 * oferta), das características e do local, até 160 caracteres. Sem
 * referência, que só aparece na página do imóvel.
 */
export function listingSeoDescription(
  listing: PublicListing,
  format?: (cents: number) => string,
): string {
  const custom = listing.property.seoDescription.trim();
  if (custom) return custom;
  const kind = PROPERTY_TYPE_LABELS[listing.property.type].replace(/ \(.*\)$/, "");
  const offers = listing.offers.map((offer) => offerPhrase(offer, format)).join(" e ");
  const features = characteristicItems(listing.property).map((item) => item.text);
  const place = locationText({ ...listing.location, reference: "" });
  const sentences = [`${kind} ${offers}.`];
  const details = [...features, place].filter(Boolean).join(" · ");
  if (details) sentences.push(`${details}.`);
  return truncateText(sentences.join(" "), DESCRIPTION_LIMIT);
}

/**
 * Tipo de residência do schema.org. Terreno, comercial e rural não têm tipo
 * próprio de acomodação: ficam só como Product, com as medidas em
 * additionalProperty.
 */
const RESIDENCE_TYPES: Partial<Record<PropertyType, string>> = {
  house: "SingleFamilyResidence",
  apartment: "Apartment",
};

const BUSINESS_FUNCTIONS: Record<OfferPurpose, string> = {
  sale: "http://purl.org/goodrelations/v1#Sell",
  rent: "http://purl.org/goodrelations/v1#LeaseOut",
  seasonal: "http://purl.org/goodrelations/v1#LeaseOut",
};

/** Unidade do preço de locação (UN/CEFACT): mês no aluguel, dia na temporada (#241). */
const PRICE_UNIT_CODES: Partial<Record<OfferPurpose, string>> = { rent: "MON", seasonal: "DAY" };

type JsonObject = { [key: string]: unknown };

function squareMeters(value: number): JsonObject {
  return { "@type": "QuantitativeValue", value, unitCode: "MTK" };
}

function measure(name: string, value: number | string, unitCode?: string): JsonObject {
  return {
    "@type": "PropertyValue",
    name,
    value,
    ...(unitCode ? { unitCode } : {}),
  };
}

const reais = (cents: number) => Number((cents / 100).toFixed(2));

function offerNode(
  offer: PublicOfferSummary,
  url: string,
  place: JsonObject | undefined,
): JsonObject {
  // Sem preço público (#526), a oferta sai sem nenhum campo de preço.
  const price = offer.priceCents === null ? null : reais(offer.priceCents);
  const node: JsonObject = {
    "@type": "Offer",
    // Cada oferta tem o endereço que a destaca, igual em qualquer requisição: o
    // destaque da página muda com ?finalidade=, então o endereço sem ele não
    // identifica uma oferta só.
    url: `${url}?finalidade=${offer.purpose}`,
    ...(price === null ? {} : { price, priceCurrency: "BRL" }),
    availability: "https://schema.org/InStock",
    businessFunction: BUSINESS_FUNCTIONS[offer.purpose],
  };
  const unitCode = PRICE_UNIT_CODES[offer.purpose];
  if (unitCode && price !== null) {
    // Aluguel é mensal e temporada é por diária: a unidade fica explícita, para
    // o preço nunca ser lido como valor de venda.
    node.priceSpecification = {
      "@type": "UnitPriceSpecification",
      price,
      priceCurrency: "BRL",
      referenceQuantity: { "@type": "QuantitativeValue", value: 1, unitCode },
      // A diária é "a partir de": o menor valor, que muda com as datas.
      ...(offer.purpose === "seasonal" ? { minPrice: price } : {}),
    };
  }
  if (offer.publishedAt) node.validFrom = offer.publishedAt.toISOString();
  if (place) node.availableAtOrFrom = place;
  return node;
}

/**
 * Lugar do imóvel nos dados estruturados: município, UF e bairro, e as
 * coordenadas só quando a localização autorizada chega ao ponto (`point`).
 * Com precisão menor, nenhuma coordenada sai daqui.
 */
function placeNode(listing: PublicListing): JsonObject | undefined {
  const { location } = listing;
  if (!location.city) return undefined;
  const address: JsonObject = {
    "@type": "PostalAddress",
    addressLocality: location.city,
    ...(location.state ? { addressRegion: location.state } : {}),
    addressCountry: "BR",
  };
  const place: JsonObject = { "@type": "Place", address };
  if (location.neighborhood) place.name = location.neighborhood;
  if (location.point) {
    place.geo = {
      "@type": "GeoCoordinates",
      latitude: Number(location.point.latitude),
      longitude: Number(location.point.longitude),
    };
  }
  return place;
}

/**
 * Dados estruturados do imóvel (JSON-LD, schema.org): um Product (e, para casa
 * e apartamento, também a residência) com uma Offer por finalidade no ar, o
 * preço em reais, área, quartos, banheiros e o local. `url` é o endereço
 * absoluto da página; `photoUrls`, os das fotos.
 */
export function listingJsonLd(
  listing: PublicListing,
  options: { url: string; photoUrls: string[] },
): JsonObject {
  const { property } = listing;
  const residence = RESIDENCE_TYPES[property.type];
  const place = placeNode(listing);
  const extra: JsonObject[] = [];
  const node: JsonObject = {
    "@context": "https://schema.org",
    "@type": residence ? ["Product", residence] : "Product",
    "@id": `${options.url}#imovel`,
    name: property.title,
    // Os dados estruturados levam o preço completo, com os centavos (#610).
    description: listingSeoDescription(listing, formatPrice),
    category: PROPERTY_TYPE_LABELS[property.type],
    sku: listing.id.slice(0, 8).toUpperCase(),
    url: options.url,
  };
  if (options.photoUrls.length > 0) node.image = options.photoUrls;
  if (residence) {
    if (property.bedrooms !== null) node.numberOfBedrooms = property.bedrooms;
    if (property.bathrooms !== null) node.numberOfBathroomsTotal = property.bathrooms;
    if (property.builtArea !== null) node.floorSize = squareMeters(property.builtArea);
  } else {
    if (property.bedrooms !== null) extra.push(measure("Quartos", property.bedrooms));
    if (property.bathrooms !== null) extra.push(measure("Banheiros", property.bathrooms));
    if (property.builtArea !== null) extra.push(measure("Área útil", property.builtArea, "MTK"));
  }
  if (property.landArea !== null) extra.push(measure("Área do terreno", property.landArea, "MTK"));
  if (property.parkingSpaces !== null) {
    extra.push(measure("Vagas de garagem", property.parkingSpaces));
  }
  if (extra.length > 0) node.additionalProperty = extra;
  // Hóspedes da temporada (#241), na residência (Accommodation do schema.org).
  const guests = listing.offers.find((offer) => offer.terms.seasonal)?.terms.seasonal?.maxGuests;
  if (residence && guests) {
    node.occupancy = { "@type": "QuantitativeValue", maxValue: guests };
  }
  node.offers = listing.offers.map((offer) => offerNode(offer, options.url, place));
  return node;
}

/**
 * Serializa o JSON-LD para um `<script type="application/ld+json">`. Esse
 * bloco é dado, não script: a CSP `script-src 'self'` não o executa nem o
 * bloqueia. Os caracteres que poderiam fechar o bloco ou quebrar o HTML saem
 * como escape JSON, que continua sendo o mesmo JSON.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}
