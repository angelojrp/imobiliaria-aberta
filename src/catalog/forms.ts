import { Type } from "typebox";
import { parseMapLink } from "./map-link.js";
import { mediaUrlError, normalizeMediaUrl } from "./media-links.js";
import {
  type AttributeValueType,
  COMMON_CONDITIONS,
  conditionsFor,
  hasMonthlyCosts,
  type IptuPeriod,
  isAttributeValueType,
  isIptuPeriod,
  isLocationPrecision,
  isOfferPurpose,
  isPropertyType,
  isSubtypeOf,
  type LocationPrecision,
  MAX_GUESTS,
  MAX_MIN_NIGHTS,
  type OfferCondition,
  type OfferPurpose,
  type PropertySubtype,
  type PropertyType,
  parseCoordinate,
  parsePostalCode,
  parsePriceCents,
  RENT_CONDITIONS,
  SALE_CONDITIONS,
  SEASONAL_RULES_MAX,
  type SeasonalTerms,
} from "./model.js";
import {
  NEIGHBORHOOD_DESCRIPTION_MAX,
  NEIGHBORHOOD_NAME_MAX,
  type Neighborhood,
  type NeighborhoodInput,
} from "./neighborhoods.js";
import type { City } from "./places.js";

/**
 * Formulários do catálogo. O schema TypeBox só limita o formato (texto, tamanho
 * e campos aceitos); as regras de negócio ficam nas funções parse*, que devolvem
 * mensagens fixas por campo para a tela mostrar junto do formulário.
 */

const text = (maxLength: number) => Type.Optional(Type.String({ maxLength }));

/** Aba Dados: tipo, textos e características. */
const detailsFields = {
  type: text(20),
  /** Subtipo do tipo escolhido (#174); vazio = o padrão do tipo. */
  subtype: text(40),
  title: text(200),
  description: text(5000),
  seoTitle: text(200),
  seoDescription: text(400),
  bedrooms: text(10),
  bathrooms: text(10),
  parkingSpaces: text(10),
  builtArea: text(20),
  landArea: text(20),
};

/** Aba Localização. */
const locationFields = {
  /** UF que filtra a lista de municípios (#163). */
  state: text(10),
  /** Código do IBGE do município escolhido. */
  cityCode: text(20),
  /** Bairro da lista do dono (#176): o id, ou vazio para nenhum. */
  neighborhoodId: text(40),
  /** Bairro escrito por quem pode criá-lo (#274); vale mais que neighborhoodId. */
  newNeighborhood: text(200),
  reference: text(400),
  /** CEP (#174), com ou sem hífen. */
  postalCode: text(20),
  /** Link do mapa colado (#527); os links dos mapas passam de mil caracteres. */
  mapLink: text(8000),
  latitude: text(30),
  longitude: text(30),
  locationPrecision: text(20),
};

/** Links de vídeo e tour da aba Fotos e vídeo (#173). */
const mediaFields = { videoUrl: text(600), tourUrl: text(600) };

/** Campos de cada formulário da edição: cada aba lê e grava só os seus (#251). */
export const DETAILS_FIELDS = Object.keys(detailsFields);
export const LOCATION_FIELDS = Object.keys(locationFields);
export const MEDIA_FIELDS = Object.keys(mediaFields);

/**
 * Botão "Atualizar municípios" do formulário sem JavaScript: o envio só
 * remonta a tela com os municípios da UF escolhida, sem gravar.
 */
const formAction = { acao: Type.Optional(Type.Literal("municipios")) };

/**
 * Custos e condições da oferta (#153). As condições são caixas de marcação: o
 * navegador só envia as marcadas, com o valor "1".
 */
const termsFields = {
  condoFee: text(30),
  iptu: text(30),
  iptuPeriod: text(10),
  // Hospedagem da temporada (#241).
  maxGuests: text(10),
  minNights: text(10),
  cleaningFee: text(30),
  seasonalRules: text(SEASONAL_RULES_MAX * 2),
  ...Object.fromEntries(
    [...SALE_CONDITIONS, ...RENT_CONDITIONS, ...COMMON_CONDITIONS].map((name) => [name, text(5)]),
  ),
};

const offerFields = {
  purpose: text(10),
  price: text(30),
  hidePrice: text(5),
  ...termsFields,
};

const csrf = { _csrf: Type.Optional(Type.String({ maxLength: 200 })) };

/** Rascunho do imóvel com a primeira oferta (#253): só o essencial; o resto fica nas abas. */
const draftFields = {
  purpose: offerFields.purpose,
  type: detailsFields.type,
  price: offerFields.price,
  title: detailsFields.title,
  state: locationFields.state,
  cityCode: locationFields.cityCode,
  neighborhoodId: locationFields.neighborhoodId,
  newNeighborhood: locationFields.newNeighborhood,
};
export const DRAFT_FIELDS = Object.keys(draftFields);
export const DraftBody = Type.Object(
  { ...csrf, ...formAction, ...draftFields },
  { additionalProperties: false },
);
export const LocationBody = Type.Object(
  { ...csrf, ...formAction, ...locationFields },
  { additionalProperties: false },
);
export const MediaBody = Type.Object({ ...csrf, ...mediaFields }, { additionalProperties: false });
export const NewOfferBody = Type.Object(
  { ...csrf, ...offerFields },
  { additionalProperties: false },
);
/** Oferta que já existe: preço, custos e condições; a finalidade não muda. */
export const OfferBody = Type.Object(
  { ...csrf, price: offerFields.price, hidePrice: offerFields.hidePrice, ...termsFields },
  { additionalProperties: false },
);

/** Valores como chegaram do formulário, para preencher a tela de novo após um erro. */
export type FormValues = Partial<Record<string, string>>;
export type FieldErrors = Partial<Record<string, string>>;

export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: FieldErrors };

/** Localização como o formulário grava (#163): o município é sempre um da lista. */
export interface LocationInput {
  cityCode: number;
  /** Texto livre anterior à #163: gravar com um município da lista o apaga. */
  city: "";
  /**
   * Bairro da lista do dono (#176), do mesmo município; null sem bairro. Gravar
   * um bairro apaga o texto livre anterior (properties.neighborhood).
   */
  neighborhoodId: string | null;
  reference: string;
  /**
   * CEP em 8 dígitos (#174); null sem CEP. Ausente só em gravações feitas por
   * código, sem formulário: a gravação então não mexe no CEP.
   */
  postalCode?: string | null;
  latitude: string | null;
  longitude: string | null;
  locationPrecision: LocationPrecision;
}

/** O que a aba Dados grava. */
export interface DetailsInput {
  type: PropertyType;
  /** Subtipo do tipo (#174); null = o padrão do tipo. Ausente: a gravação não mexe nele. */
  subtype?: PropertySubtype | null;
  title: string;
  description: string;
  /** Título e descrição para o Google (#152); vazios usam o texto gerado. */
  seoTitle?: string;
  seoDescription?: string;
  bedrooms: number | null;
  bathrooms: number | null;
  parkingSpaces: number | null;
  builtArea: number | null;
  landArea: number | null;
}

/** Links de mídia (#173); null apaga o link. Omitidos, não mudam o que está gravado. */
export interface MediaInput {
  videoUrl?: string | null;
  tourUrl?: string | null;
}

export interface PropertyInput extends DetailsInput, LocationInput, MediaInput {}

/**
 * Custos e condições da oferta (#153); as condições que não valem para a
 * finalidade ficam false. Na temporada (#241), condomínio e IPTU ficam null e
 * `seasonal` traz a hospedagem; nas outras finalidades, `seasonal` é null.
 */
export interface OfferTermsInput {
  condoFeeCents: number | null;
  iptuCents: number | null;
  iptuPeriod: IptuPeriod;
  conditions: Record<OfferCondition, boolean>;
  /** Ausente nas gravações por código anteriores à #241: vale como null. */
  seasonal?: SeasonalTerms | null;
}

export interface OfferInput {
  purpose: OfferPurpose;
  priceCents: number;
  /** "Não mostrar o preço" (#526). Ausente: a oferta nova o mostra, e a gravada não muda. */
  hidePrice?: boolean;
  /** Sem custos nem condições quando ausente (ofertas criadas por código, sem formulário). */
  terms?: OfferTermsInput;
}

export const TITLE_MIN = 3;
export const TITLE_MAX = 120;
export const DESCRIPTION_MAX = 5000;
/** Títulos acima de ~60 caracteres são cortados nos resultados do Google; 70 dá folga. */
export const SEO_TITLE_MAX = 70;
export const SEO_DESCRIPTION_MAX = 160;
export const COUNT_MAX = 99;
/** 10.000 hectares, em m². */
export const AREA_MAX = 100_000_000;
export const REFERENCE_MAX = 200;

/** Inteiro opcional; aceita ponto de milhar ("1.200"). undefined = inválido. */
export function optionalInteger(raw: string | undefined, min: number, max: number) {
  const value = (raw ?? "").trim();
  if (value === "") return null;
  if (!/^(\d{1,3}(\.\d{3})+|\d+)$/.test(value)) return undefined;
  const number = Number(value.replaceAll(".", ""));
  return number >= min && number <= max ? number : undefined;
}

/**
 * Área opcional em m², com até uma casa decimal. Aceita vírgula ou ponto como
 * decimal ("120,5", "120.5") e ponto de milhar ("1.200", "1.200,5"): com uma só
 * casa depois do ponto, ele é decimal; com três, é milhar. undefined = inválido.
 */
export function optionalArea(raw: string | undefined, max: number) {
  const value = (raw ?? "").trim();
  if (value === "") return null;
  let normalized: string;
  if (/^\d+\.\d$/.test(value)) normalized = value;
  else if (/^(\d{1,3}(\.\d{3})+|\d+)(,\d)?$/.test(value)) {
    normalized = value.replaceAll(".", "").replace(",", ".");
  } else return undefined;
  const number = Number(normalized);
  return number > 0 && number <= max ? number : undefined;
}

/** Aba Dados: tipo, subtipo, textos e características do imóvel. */
export function parseDetails(body: FormValues): ParseResult<DetailsInput> {
  const errors: FieldErrors = {};
  const type = (body.type ?? "").trim();
  if (!isPropertyType(type)) errors.type = "Escolha o tipo do imóvel.";
  const rawSubtype = (body.subtype ?? "").trim();
  let subtype: PropertySubtype | null = null;
  if (rawSubtype !== "" && isPropertyType(type)) {
    if (isSubtypeOf(type, rawSubtype)) subtype = rawSubtype;
    else errors.subtype = "Escolha um subtipo do tipo escolhido, ou deixe o padrão.";
  }

  const title = (body.title ?? "").trim().replace(/\s+/g, " ");
  if (title.length < TITLE_MIN || title.length > TITLE_MAX) {
    errors.title = `Escreva um título de ${TITLE_MIN} a ${TITLE_MAX} caracteres.`;
  }

  const description = (body.description ?? "").trim().replace(/\r\n/g, "\n");
  if (description.length > DESCRIPTION_MAX) {
    errors.description = `A descrição pode ter até ${DESCRIPTION_MAX} caracteres.`;
  }

  const seoTitle = oneLine(body.seoTitle);
  if (seoTitle.length > SEO_TITLE_MAX) {
    errors.seoTitle = `O título para o Google pode ter até ${SEO_TITLE_MAX} caracteres.`;
  }
  const seoDescription = oneLine(body.seoDescription);
  if (seoDescription.length > SEO_DESCRIPTION_MAX) {
    errors.seoDescription = `A descrição para o Google pode ter até ${SEO_DESCRIPTION_MAX} caracteres.`;
  }

  const countError = `Use um número inteiro de 0 a ${COUNT_MAX}, ou deixe em branco.`;
  const areaError =
    "Use a área em m², com até uma casa decimal (ex.: 120 ou 120,5), ou deixe em branco.";
  const bedrooms = optionalInteger(body.bedrooms, 0, COUNT_MAX);
  const bathrooms = optionalInteger(body.bathrooms, 0, COUNT_MAX);
  const parkingSpaces = optionalInteger(body.parkingSpaces, 0, COUNT_MAX);
  const builtArea = optionalArea(body.builtArea, AREA_MAX);
  const landArea = optionalArea(body.landArea, AREA_MAX);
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
    value: {
      type,
      subtype,
      title,
      description,
      seoTitle,
      seoDescription,
      bedrooms,
      bathrooms,
      parkingSpaces,
      builtArea,
      landArea,
    },
  };
}

/** Links de vídeo e de tour 360° (#173). */
export function parseMedia(body: FormValues): ParseResult<MediaInput> {
  const errors: FieldErrors = {};
  const videoUrl = normalizeMediaUrl(body.videoUrl);
  const tourUrl = normalizeMediaUrl(body.tourUrl);
  if (videoUrl === undefined) errors.videoUrl = mediaUrlError("video");
  if (tourUrl === undefined) errors.tourUrl = mediaUrlError("tour");
  if (videoUrl === undefined || tourUrl === undefined) return { ok: false, errors };
  return { ok: true, value: { videoUrl, tourUrl } };
}

/**
 * Confere o imóvel inteiro, no cadastro; na edição, cada aba confere a sua parte. `city` é o município do código enviado, já
 * lido do banco (findCity); undefined se o código não existe na lista.
 * `legacyNeighborhood` é o bairro digitado antes da lista (#176) que o imóvel
 * ainda guarda: ele vale como bairro até ser ligado à lista.
 */
export function parseProperty(
  body: FormValues,
  city: City | undefined,
  neighborhood?: Pick<Neighborhood, "id" | "cityCode"> | undefined,
  legacyNeighborhood = "",
): ParseResult<PropertyInput> {
  const details = parseDetails(body);
  const location = parseLocation(body, city, neighborhood, legacyNeighborhood);
  const media = parseMedia(body);
  if (details.ok && location.ok && media.ok) {
    return { ok: true, value: { ...details.value, ...media.value, ...location.value } };
  }
  const errors: FieldErrors = {};
  for (const part of [details, location, media]) if (!part.ok) Object.assign(errors, part.errors);
  return { ok: false, errors };
}

/**
 * Rascunho do cadastro (#253). Sem escolha explícita, o anúncio mostra o bairro,
 * se houver, ou só o município; nunca a referência nem o ponto no mapa.
 */
export function parseDraft(
  body: FormValues,
  city: City | undefined,
  neighborhood?: Pick<Neighborhood, "id" | "cityCode"> | undefined,
): ParseResult<{ property: PropertyInput; offer: OfferInput }> {
  const locationPrecision = (body.neighborhoodId ?? "").trim() === "" ? "city" : "neighborhood";
  const property = parseProperty({ ...body, locationPrecision }, city, neighborhood);
  const offer = parseOffer(body, { draft: true });
  if (property.ok && offer.ok) {
    return { ok: true, value: { property: property.value, offer: offer.value } };
  }
  const errors: FieldErrors = {};
  for (const part of [property, offer]) if (!part.ok) Object.assign(errors, part.errors);
  return { ok: false, errors };
}

const MAP_LINK_ERRORS = {
  short:
    "Este link é encurtado e não traz o ponto. Abra o link no navegador e copie o endereço completo.",
  unknown:
    "Não achamos o ponto neste texto. Cole o link completo do mapa ou um endereço que comece com geo:.",
};

const oneLine = (raw: string | undefined) => (raw ?? "").trim().replace(/\s+/g, " ");

/**
 * Localização do imóvel: município da lista do IBGE obrigatório, da UF
 * escolhida (#163); bairro da lista do dono (#176), referência e ponto
 * opcionais. A precisão escolhida precisa do próprio dado: mostrar o bairro
 * exige o bairro, a referência exige a referência e o ponto exige as coordenadas.
 *
 * `neighborhood` é o bairro do id enviado, lido do banco pela rota (undefined
 * se não estiver na lista); ele precisa ser do município escolhido.
 *
 * Sem bairro escolhido, o bairro digitado antes da lista (`legacyNeighborhood`)
 * ainda autoriza mostrar o bairro: quem não é dono não cadastra bairro, e é o
 * salvar com o município confirmado que leva o texto para a lista
 * (linkLegacyNeighborhoods).
 */
export function parseLocation(
  body: FormValues,
  city: City | undefined,
  neighborhood?: Pick<Neighborhood, "id" | "cityCode"> | undefined,
  legacyNeighborhood = "",
): ParseResult<LocationInput> {
  const errors: FieldErrors = {};
  const state = (body.state ?? "").trim();
  const neighborhoodId = (body.neighborhoodId ?? "").trim();
  const reference = oneLine(body.reference);
  if (state === "") {
    errors.state = "Escolha a UF.";
  } else if (!city) {
    errors.cityCode = "Escolha o município na lista.";
  } else if (city.stateCode !== state) {
    errors.cityCode = "Escolha um município da UF escolhida.";
  }
  if (neighborhoodId !== "") {
    if (!neighborhood || neighborhood.id !== neighborhoodId) {
      errors.neighborhoodId = "Escolha o bairro na lista.";
    } else if (city && neighborhood.cityCode !== city.ibgeCode) {
      errors.neighborhoodId = "Escolha um bairro do município escolhido.";
    }
  }
  if (reference.length > REFERENCE_MAX) {
    errors.reference = `A referência pode ter até ${REFERENCE_MAX} caracteres.`;
  }
  const rawPostalCode = (body.postalCode ?? "").trim();
  const postalCode = rawPostalCode === "" ? null : parsePostalCode(rawPostalCode);
  if (rawPostalCode !== "" && postalCode === null) {
    errors.postalCode = "Use o CEP com 8 números, como 45810-000, ou deixe em branco.";
  }

  // O link colado vale mais que os campos, que na edição já vêm com o ponto anterior.
  const mapLink = (body.mapLink ?? "").trim();
  const linked = mapLink === "" ? undefined : parseMapLink(mapLink);
  if (linked && !linked.ok) errors.mapLink = MAP_LINK_ERRORS[linked.reason];
  const rawLatitude = linked?.ok ? linked.latitude : (body.latitude ?? "").trim();
  const rawLongitude = linked?.ok ? linked.longitude : (body.longitude ?? "").trim();
  let latitude: string | null = null;
  let longitude: string | null = null;
  if (rawLatitude !== "" || rawLongitude !== "") {
    latitude = parseCoordinate(rawLatitude, 90);
    longitude = parseCoordinate(rawLongitude, 180);
    if (latitude === null) {
      errors.latitude = "Use a latitude em graus decimais, de -90 a 90, como -12,3456.";
    }
    if (longitude === null) {
      errors.longitude = "Use a longitude em graus decimais, de -180 a 180, como -45,6789.";
    }
  }

  const locationPrecision = (body.locationPrecision ?? "").trim();
  if (!isLocationPrecision(locationPrecision)) {
    errors.locationPrecision = "Escolha o que o anúncio mostra da localização.";
  } else if (
    locationPrecision === "neighborhood" &&
    neighborhoodId === "" &&
    legacyNeighborhood.trim() === ""
  ) {
    errors.locationPrecision = "Para mostrar o bairro, escolha o bairro ou localidade.";
  } else if (locationPrecision === "reference" && reference === "") {
    errors.locationPrecision = "Para mostrar a referência, informe a referência.";
  } else if (locationPrecision === "point" && (rawLatitude === "" || rawLongitude === "")) {
    errors.locationPrecision =
      "Para mostrar o ponto no mapa, cole o link do mapa ou informe a latitude e a longitude.";
  }

  if (Object.keys(errors).length > 0 || !city || !isLocationPrecision(locationPrecision)) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: {
      cityCode: city.ibgeCode,
      city: "",
      neighborhoodId: neighborhoodId === "" ? null : neighborhoodId,
      reference,
      postalCode,
      latitude,
      longitude,
      locationPrecision,
    },
  };
}

export function parsePrice(raw: string | undefined): ParseResult<number> {
  const priceCents = parsePriceCents(raw ?? "");
  if (priceCents === null) {
    return { ok: false, errors: { price: "Informe o preço em reais, como 450.000 ou 2.500,00." } };
  }
  return { ok: true, value: priceCents };
}

/** Valor opcional em reais; vazio = não informado. undefined = inválido. */
function optionalMoney(raw: string | undefined) {
  const value = (raw ?? "").trim();
  if (value === "") return null;
  return parsePriceCents(value) ?? undefined;
}

/**
 * Como ler a oferta: o rascunho do cadastro (#253) não tem os campos da
 * hospedagem, então a temporada nasce sem o máximo de hóspedes (#241), que a
 * aba Preço e condições exige depois e sem o qual a oferta não é publicada.
 */
export interface OfferParseOptions {
  draft?: boolean;
}

/**
 * Hospedagem da temporada (#241): o máximo de hóspedes é obrigatório (menos no
 * rascunho do cadastro); mínimo de noites, taxa de limpeza e "Valores e regras"
 * são opcionais.
 */
function parseSeasonal(
  body: FormValues,
  { draft = false }: OfferParseOptions,
): ParseResult<SeasonalTerms> {
  const errors: FieldErrors = {};
  const maxGuests = optionalInteger(body.maxGuests, 1, MAX_GUESTS);
  if (maxGuests === undefined || (maxGuests === null && !draft)) {
    errors.maxGuests = `Informe quantos hóspedes o imóvel recebe, de 1 a ${MAX_GUESTS}.`;
  }
  const minNights = optionalInteger(body.minNights, 1, MAX_MIN_NIGHTS);
  if (minNights === undefined) {
    errors.minNights = `Informe o mínimo de noites, de 1 a ${MAX_MIN_NIGHTS}, ou deixe em branco.`;
  }
  const cleaningFeeCents = optionalMoney(body.cleaningFee);
  if (cleaningFeeCents === undefined) {
    errors.cleaningFee = "Informe o valor em reais, como 150 ou 180,50, ou deixe em branco.";
  }
  const rules = (body.seasonalRules ?? "").replace(/\r\n/g, "\n").trim();
  if (rules.length > SEASONAL_RULES_MAX) {
    errors.seasonalRules = `Use até ${SEASONAL_RULES_MAX} caracteres.`;
  }
  if (
    Object.keys(errors).length > 0 ||
    maxGuests === undefined ||
    minNights === undefined ||
    cleaningFeeCents === undefined
  ) {
    return { ok: false, errors };
  }
  return { ok: true, value: { maxGuests, minNights, cleaningFeeCents, rules } };
}

/**
 * Custos e condições da oferta (#153). Condomínio e IPTU são opcionais; o IPTU
 * vale por mês (padrão) ou por ano. Só as condições da finalidade são lidas:
 * a marcação de aluguel enviada para uma venda, por exemplo, é descartada. Na
 * temporada (#241), condomínio e IPTU não valem e são descartados; vale a
 * hospedagem (parseSeasonal).
 */
export function parseTerms(
  body: FormValues,
  purpose: OfferPurpose,
  options: OfferParseOptions = {},
): ParseResult<OfferTermsInput> {
  const applicable = new Set<OfferCondition>(conditionsFor(purpose));
  const conditions = Object.fromEntries(
    [...SALE_CONDITIONS, ...RENT_CONDITIONS, ...COMMON_CONDITIONS].map((name) => [
      name,
      applicable.has(name) && body[name] === "1",
    ]),
  ) as Record<OfferCondition, boolean>;
  if (!hasMonthlyCosts(purpose)) {
    const seasonal = parseSeasonal(body, options);
    if (!seasonal.ok) return seasonal;
    return {
      ok: true,
      value: {
        condoFeeCents: null,
        iptuCents: null,
        iptuPeriod: "month",
        conditions,
        seasonal: seasonal.value,
      },
    };
  }
  const errors: FieldErrors = {};
  const moneyError = "Informe o valor em reais, como 450 ou 1.250,50, ou deixe em branco.";
  const condoFeeCents = optionalMoney(body.condoFee);
  const iptuCents = optionalMoney(body.iptu);
  if (condoFeeCents === undefined) errors.condoFee = moneyError;
  if (iptuCents === undefined) errors.iptu = moneyError;
  const period = (body.iptuPeriod ?? "").trim() || "month";
  if (!isIptuPeriod(period)) errors.iptuPeriod = "Escolha se o IPTU é por mês ou por ano.";
  if (
    Object.keys(errors).length > 0 ||
    condoFeeCents === undefined ||
    iptuCents === undefined ||
    !isIptuPeriod(period)
  ) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: { condoFeeCents, iptuCents, iptuPeriod: period, conditions, seasonal: null },
  };
}

/** Oferta nova (finalidade no formulário) ou já gravada (`purpose: oferta.purpose`). */
export function parseOffer(
  body: FormValues,
  options: OfferParseOptions = {},
): ParseResult<OfferInput> {
  const errors: FieldErrors = {};
  const purpose = (body.purpose ?? "").trim();
  if (!isOfferPurpose(purpose)) errors.purpose = "Escolha venda, aluguel ou temporada.";
  const price = parsePrice(body.price);
  if (!price.ok) Object.assign(errors, price.errors);
  // Sem finalidade válida não há como saber quais condições valem: o erro dela basta.
  const terms = isOfferPurpose(purpose) ? parseTerms(body, purpose, options) : undefined;
  if (terms && !terms.ok) Object.assign(errors, terms.errors);
  if (!isOfferPurpose(purpose) || !price.ok || !terms?.ok) return { ok: false, errors };
  return {
    ok: true,
    value: {
      purpose,
      priceCents: price.value,
      hidePrice: body.hidePrice === "1",
      terms: terms.value,
    },
  };
}

// ── Campos adicionais (ADR-007) ──────────────────────────────────────────────

export const ATTRIBUTE_LABEL_MIN = 2;
export const ATTRIBUTE_LABEL_MAX = 60;
export const ATTRIBUTE_UNIT_MAX = 20;
export const ATTRIBUTE_TEXT_MAX = 200;
/** Maior número aceito num campo adicional. */
export const ATTRIBUTE_NUMBER_MAX = 999_999_999;

const attributeFields = {
  label: text(100),
  unit: text(40),
  isPublic: text(5),
};

/** Novo campo: tipo de imóvel e formato só se escolhem na criação. */
export const NewAttributeBody = Type.Object(
  { ...csrf, ...attributeFields, propertyType: text(20), valueType: text(10) },
  { additionalProperties: false },
);
export const AttributeBody = Type.Object(
  { ...csrf, ...attributeFields },
  { additionalProperties: false },
);

// ── Bairros (#176) ────────────────────────────────────────────────────────────

const neighborhoodFields = { name: text(200), description: text(1200) };

/** Nomes de bairro aceitos num envio só, um por linha. */
export const NEIGHBORHOOD_NAMES_MAX = 100;
/** Maior texto do campo com os nomes. */
export const NEIGHBORHOOD_NAMES_LENGTH = 12_000;

/** Bairros novos: o município só se escolhe na criação. */
export const NewNeighborhoodsBody = Type.Object(
  {
    ...csrf,
    ...formAction,
    names: text(NEIGHBORHOOD_NAMES_LENGTH),
    state: text(10),
    cityCode: text(20),
  },
  { additionalProperties: false },
);
export const NeighborhoodBody = Type.Object(
  { ...csrf, ...neighborhoodFields },
  { additionalProperties: false },
);

const hasLetter = (name: string) => /[\p{L}\p{N}]/u.test(name);

/** Nome e texto do bairro, como o dono escreve. */
export function parseNeighborhood(body: FormValues): ParseResult<NeighborhoodInput> {
  const errors: FieldErrors = {};
  const name = oneLine(body.name);
  if (!hasLetter(name)) {
    errors.name = "Escreva o nome do bairro ou localidade.";
  } else if (name.length > NEIGHBORHOOD_NAME_MAX) {
    errors.name = `O nome pode ter até ${NEIGHBORHOOD_NAME_MAX} caracteres.`;
  }
  const description = (body.description ?? "").trim().replace(/\s+/g, " ");
  if (description.length > NEIGHBORHOOD_DESCRIPTION_MAX) {
    errors.description = `O texto pode ter até ${NEIGHBORHOOD_DESCRIPTION_MAX} caracteres.`;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { name, description } };
}

/** Bairros novos: o município da lista do IBGE, da UF escolhida, e um nome por linha. */
export function parseNewNeighborhoods(
  body: FormValues,
  city: City | undefined,
): ParseResult<{ city: City; names: string[] }> {
  const errors: FieldErrors = {};
  const state = (body.state ?? "").trim();
  if (state === "") {
    errors.state = "Escolha a UF.";
  } else if (!city) {
    errors.cityCode = "Escolha o município na lista.";
  } else if (city.stateCode !== state) {
    errors.cityCode = "Escolha um município da UF escolhida.";
  }
  // Uma lista colada pode trazer marcadores no começo da linha.
  const names = (body.names ?? "")
    .split(/\r?\n/)
    .map((line) => oneLine(line.replace(/^[\s•*–-]+/, "")))
    .filter((name) => name !== "");
  const long = names.find((name) => name.length > NEIGHBORHOOD_NAME_MAX);
  const invalid = names.find((name) => !hasLetter(name));
  if (names.length === 0) {
    errors.names = "Escreva o nome de pelo menos um bairro.";
  } else if (names.length > NEIGHBORHOOD_NAMES_MAX) {
    errors.names = `São ${names.length} nomes. Envie até ${NEIGHBORHOOD_NAMES_MAX} por vez.`;
  } else if (long) {
    errors.names = `Cada nome pode ter até ${NEIGHBORHOOD_NAME_MAX} caracteres. Confira a linha “${long.slice(0, 40)}…”.`;
  } else if (invalid) {
    errors.names = `A linha “${invalid}” não tem letra nem número.`;
  }
  if (!city || Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { city, names } };
}

/** Prefixo do nome dos campos adicionais no formulário do imóvel: campo_<id>. */
export const ATTRIBUTE_FIELD_PREFIX = "campo_";
export const attributeFieldName = (attributeId: string) =>
  `${ATTRIBUTE_FIELD_PREFIX}${attributeId}`;

/**
 * Aba Dados (#251): os dados do imóvel e os campos adicionais num envio só. Dos
 * campos adicionais, só aceita nomes campo_<uuid>; os ids que não forem campos
 * do tipo do imóvel são ignorados.
 */
export const DetailsBody = Type.Unsafe<Record<string, string>>({
  type: "object",
  properties: { ...csrf, ...detailsFields },
  patternProperties: {
    [`^${ATTRIBUTE_FIELD_PREFIX}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`]: {
      type: "string",
      maxLength: 400,
    },
  },
  additionalProperties: false,
  maxProperties: 80,
});

export interface AttributeInput {
  label: string;
  unit: string;
  isPublic: boolean;
}

export interface NewAttributeInput extends AttributeInput {
  propertyType: PropertyType;
  valueType: AttributeValueType;
}

export function parseAttribute(body: FormValues): ParseResult<AttributeInput> {
  const errors: FieldErrors = {};
  const label = (body.label ?? "").trim().replace(/\s+/g, " ");
  if (label.length < ATTRIBUTE_LABEL_MIN || label.length > ATTRIBUTE_LABEL_MAX) {
    errors.label = `Escreva um nome de ${ATTRIBUTE_LABEL_MIN} a ${ATTRIBUTE_LABEL_MAX} caracteres.`;
  }
  const unit = (body.unit ?? "").trim().replace(/\s+/g, " ");
  if (unit.length > ATTRIBUTE_UNIT_MAX) {
    errors.unit = `A unidade pode ter até ${ATTRIBUTE_UNIT_MAX} caracteres.`;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { label, unit, isPublic: body.isPublic === "1" } };
}

export function parseNewAttribute(body: FormValues): ParseResult<NewAttributeInput> {
  const errors: FieldErrors = {};
  const propertyType = (body.propertyType ?? "").trim();
  if (!isPropertyType(propertyType)) errors.propertyType = "Escolha o tipo do imóvel.";
  const valueType = (body.valueType ?? "").trim();
  if (!isAttributeValueType(valueType)) errors.valueType = "Escolha texto ou número.";
  const common = parseAttribute(body);
  if (!common.ok) Object.assign(errors, common.errors);
  if (!common.ok || !isPropertyType(propertyType) || !isAttributeValueType(valueType)) {
    return { ok: false, errors };
  }
  // Unidade só se aplica a números: no formato texto, avisa em vez de descartá-la.
  if (valueType === "text" && common.value.unit !== "") {
    return {
      ok: false,
      errors: {
        unit: "A unidade só vale para o formato Número. Apague a unidade ou escolha Número.",
      },
    };
  }
  return { ok: true, value: { ...common.value, propertyType, valueType } };
}

/** Definição mínima de um campo para validar o valor digitado. */
export interface AttributeDefinition {
  id: string;
  valueType: AttributeValueType;
}

/** Valor de um campo: texto ou número; null apaga o valor. */
export type AttributeValue = { text: string } | { number: number } | null;

/**
 * Valores dos campos adicionais. Lê só os campos da lista (os do tipo do imóvel);
 * campo em branco vira null (apaga o valor); campo ausente do envio fica de fora
 * do resultado e mantém o valor gravado (ex.: formulário aberto antes de o imóvel
 * mudar de tipo). Os erros saem pelo nome campo_<id>.
 */
export function parseAttributeValues(
  body: FormValues,
  attributes: readonly AttributeDefinition[],
): ParseResult<Map<string, AttributeValue>> {
  const errors: FieldErrors = {};
  const values = new Map<string, AttributeValue>();
  for (const attribute of attributes) {
    const name = attributeFieldName(attribute.id);
    const submitted = body[name];
    if (submitted === undefined) continue;
    const raw = submitted.trim().replace(/\s+/g, " ");
    if (raw === "") {
      values.set(attribute.id, null);
    } else if (attribute.valueType === "number") {
      const number = optionalInteger(raw, 0, ATTRIBUTE_NUMBER_MAX);
      if (number === undefined || number === null) {
        errors[name] = "Use um número inteiro, sem letras, ou deixe em branco.";
      } else {
        values.set(attribute.id, { number });
      }
    } else if (raw.length > ATTRIBUTE_TEXT_MAX) {
      errors[name] = `Use até ${ATTRIBUTE_TEXT_MAX} caracteres.`;
    } else {
      values.set(attribute.id, { text: raw });
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: values };
}
