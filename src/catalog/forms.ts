import { Type } from "typebox";
import {
  isOfferPurpose,
  isPropertyType,
  type OfferPurpose,
  type PropertyType,
  parsePriceCents,
} from "./model.js";

/**
 * Formulários do catálogo. O schema TypeBox só limita o formato (texto, tamanho
 * e campos aceitos); as regras de negócio ficam nas funções parse*, que devolvem
 * mensagens fixas por campo para a tela mostrar junto do formulário.
 */

const text = (maxLength: number) => Type.Optional(Type.String({ maxLength }));

const propertyFields = {
  type: text(20),
  title: text(200),
  description: text(5000),
  bedrooms: text(10),
  bathrooms: text(10),
  parkingSpaces: text(10),
  builtArea: text(20),
  landArea: text(20),
};

const offerFields = {
  purpose: text(10),
  price: text(30),
};

const csrf = { _csrf: Type.Optional(Type.String({ maxLength: 200 })) };

/** Novo imóvel com a primeira oferta. */
export const NewListingBody = Type.Object(
  { ...csrf, ...propertyFields, ...offerFields },
  { additionalProperties: false },
);
export const PropertyBody = Type.Object(
  { ...csrf, ...propertyFields },
  { additionalProperties: false },
);
export const NewOfferBody = Type.Object(
  { ...csrf, ...offerFields },
  { additionalProperties: false },
);
export const OfferPriceBody = Type.Object(
  { ...csrf, price: text(30) },
  { additionalProperties: false },
);

/** Valores como chegaram do formulário, para preencher a tela de novo após um erro. */
export type FormValues = Partial<Record<string, string>>;
export type FieldErrors = Partial<Record<string, string>>;

export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: FieldErrors };

export interface PropertyInput {
  type: PropertyType;
  title: string;
  description: string;
  bedrooms: number | null;
  bathrooms: number | null;
  parkingSpaces: number | null;
  builtArea: number | null;
  landArea: number | null;
}

export interface OfferInput {
  purpose: OfferPurpose;
  priceCents: number;
}

export const TITLE_MIN = 3;
export const TITLE_MAX = 120;
export const DESCRIPTION_MAX = 5000;
const COUNT_MAX = 99;
/** 10.000 hectares, em m². */
const AREA_MAX = 100_000_000;

/** Inteiro opcional; aceita ponto de milhar ("1.200"). undefined = inválido. */
function optionalInteger(raw: string | undefined, min: number, max: number) {
  const value = (raw ?? "").trim();
  if (value === "") return null;
  if (!/^(\d{1,3}(\.\d{3})+|\d+)$/.test(value)) return undefined;
  const number = Number(value.replaceAll(".", ""));
  return number >= min && number <= max ? number : undefined;
}

export function parseProperty(body: FormValues): ParseResult<PropertyInput> {
  const errors: FieldErrors = {};
  const type = (body.type ?? "").trim();
  if (!isPropertyType(type)) errors.type = "Escolha o tipo do imóvel.";

  const title = (body.title ?? "").trim().replace(/\s+/g, " ");
  if (title.length < TITLE_MIN || title.length > TITLE_MAX) {
    errors.title = `Escreva um título de ${TITLE_MIN} a ${TITLE_MAX} caracteres.`;
  }

  const description = (body.description ?? "").trim().replace(/\r\n/g, "\n");
  if (description.length > DESCRIPTION_MAX) {
    errors.description = `A descrição pode ter até ${DESCRIPTION_MAX} caracteres.`;
  }

  const countError = `Use um número inteiro de 0 a ${COUNT_MAX}, ou deixe em branco.`;
  const areaError = "Use a área em m², só com números, ou deixe em branco.";
  const bedrooms = optionalInteger(body.bedrooms, 0, COUNT_MAX);
  const bathrooms = optionalInteger(body.bathrooms, 0, COUNT_MAX);
  const parkingSpaces = optionalInteger(body.parkingSpaces, 0, COUNT_MAX);
  const builtArea = optionalInteger(body.builtArea, 1, AREA_MAX);
  const landArea = optionalInteger(body.landArea, 1, AREA_MAX);
  if (bedrooms === undefined) errors.bedrooms = countError;
  if (bathrooms === undefined) errors.bathrooms = countError;
  if (parkingSpaces === undefined) errors.parkingSpaces = countError;
  if (builtArea === undefined) errors.builtArea = areaError;
  if (landArea === undefined) errors.landArea = areaError;

  if (
    Object.keys(errors).length > 0 ||
    !isPropertyType(type) ||
    bedrooms === undefined ||
    bathrooms === undefined ||
    parkingSpaces === undefined ||
    builtArea === undefined ||
    landArea === undefined
  ) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: { type, title, description, bedrooms, bathrooms, parkingSpaces, builtArea, landArea },
  };
}

export function parsePrice(raw: string | undefined): ParseResult<number> {
  const priceCents = parsePriceCents(raw ?? "");
  if (priceCents === null) {
    return { ok: false, errors: { price: "Informe o preço em reais, como 450.000 ou 2.500,00." } };
  }
  return { ok: true, value: priceCents };
}

export function parseOffer(body: FormValues): ParseResult<OfferInput> {
  const errors: FieldErrors = {};
  const purpose = (body.purpose ?? "").trim();
  if (!isOfferPurpose(purpose)) errors.purpose = "Escolha venda ou aluguel.";
  const price = parsePrice(body.price);
  if (!price.ok) Object.assign(errors, price.errors);
  if (!isOfferPurpose(purpose) || !price.ok) return { ok: false, errors };
  return { ok: true, value: { purpose, priceCents: price.value } };
}
