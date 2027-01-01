/**
 * Vocabulário do catálogo (ADR-006): tipos de imóvel, finalidades e estados da
 * oferta. Os códigos (em inglês) vão para o banco; os rótulos, para as telas.
 */

export const PROPERTY_TYPES = ["house", "apartment", "land", "commercial", "rural"] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const PROPERTY_TYPE_LABELS: Record<PropertyType, string> = {
  house: "Casa",
  apartment: "Apartamento",
  land: "Terreno ou lote",
  commercial: "Comercial",
  rural: "Rural (chácara, sítio ou fazenda)",
};

/**
 * Subtipo opcional do imóvel (#174), com vocabulário fechado por tipo. Os
 * portais (VRSync) classificam o anúncio por ele; o site continua pelo tipo.
 * Sem subtipo vale o padrão do tipo (`PROPERTY_SUBTYPE_DEFAULTS`); o tipo
 * Comercial não tem padrão, porque nenhum valor serve a sala, loja e galpão.
 */
export const PROPERTY_SUBTYPES = {
  house: ["house", "sobrado", "condo_house", "village_house"],
  apartment: ["apartment", "penthouse", "kitnet", "studio", "flat", "loft"],
  land: ["residential_lot", "commercial_lot"],
  commercial: ["office", "store", "warehouse", "clinic", "commercial_building"],
  rural: ["farm"],
} as const satisfies Record<PropertyType, readonly string[]>;
export type PropertySubtype = (typeof PROPERTY_SUBTYPES)[PropertyType][number];

export const PROPERTY_SUBTYPE_LABELS: Record<PropertySubtype, string> = {
  house: "Casa",
  sobrado: "Sobrado",
  condo_house: "Casa de condomínio",
  village_house: "Casa de vila",
  apartment: "Apartamento",
  penthouse: "Cobertura",
  kitnet: "Kitnet ou conjugado",
  studio: "Studio",
  flat: "Flat",
  loft: "Loft",
  residential_lot: "Lote residencial",
  commercial_lot: "Lote comercial",
  office: "Sala ou escritório",
  store: "Loja ou ponto comercial",
  warehouse: "Galpão ou depósito",
  clinic: "Consultório",
  commercial_building: "Prédio comercial",
  farm: "Chácara, sítio ou fazenda",
};

/** Subtipo que vale quando o imóvel não tem um; o Comercial não tem. */
export const PROPERTY_SUBTYPE_DEFAULTS: Record<PropertyType, PropertySubtype | null> = {
  house: "house",
  apartment: "apartment",
  land: "residential_lot",
  commercial: null,
  rural: "farm",
};

/** O subtipo pertence ao tipo? */
export function isSubtypeOf(type: PropertyType, value: string): value is PropertySubtype {
  return (PROPERTY_SUBTYPES[type] as readonly string[]).includes(value);
}

/** Subtipo em vigor: o escolhido, se for do tipo atual, ou o padrão do tipo. */
export function effectiveSubtype(
  type: PropertyType,
  subtype: string | null | undefined,
): PropertySubtype | null {
  return subtype && isSubtypeOf(type, subtype) ? subtype : PROPERTY_SUBTYPE_DEFAULTS[type];
}

/**
 * CEP (#174): oito dígitos, guardados sem o hífen. Aceita "45810-000",
 * "45810000" e "45.810-000". Devolve null se não for um CEP.
 */
export function parsePostalCode(input: string): string | null {
  const digits = input.trim().replace(/^(\d{2})\.(\d{3})/, "$1$2");
  const match = /^(\d{5})-?(\d{3})$/.exec(digits);
  return match ? `${match[1]}${match[2]}` : null;
}

/** "45810000" → "45810-000". */
export function formatPostalCode(digits: string): string {
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

/**
 * Venda (preço total), aluguel (preço mensal) ou temporada (#241: diária "a
 * partir de"; as datas são combinadas com o corretor, fora do site).
 */
export const OFFER_PURPOSES = ["sale", "rent", "seasonal"] as const;
export type OfferPurpose = (typeof OFFER_PURPOSES)[number];

export const OFFER_PURPOSE_LABELS: Record<OfferPurpose, string> = {
  sale: "Venda",
  rent: "Aluguel",
  seasonal: "Temporada",
};

/**
 * Finalidades que os feeds do marketplace (/v1) e dos portais e as consultas de
 * agentes de IA conhecem. A temporada fica fora deles (#241): o contrato /v1 só
 * tem venda e aluguel mensal, e o VRSync não aceita os dois aluguéis no mesmo
 * anúncio. Lista fechada à parte, para os contratos não mudarem com OFFER_PURPOSES.
 */
export const SHARED_PURPOSES = ["sale", "rent"] as const;
export type SharedPurpose = (typeof SHARED_PURPOSES)[number];

export function isSharedPurpose(value: string): value is SharedPurpose {
  return (SHARED_PURPOSES as readonly string[]).includes(value);
}

/**
 * Rascunho (nunca publicada), publicada (aparece no site) ou retirada (saiu do
 * site e pode ser publicada de novo).
 */
export const OFFER_STATUSES = ["draft", "published", "withdrawn"] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

export const OFFER_STATUS_LABELS: Record<OfferStatus, string> = {
  draft: "Rascunho",
  published: "Publicada",
  withdrawn: "Retirada",
};

export function isPropertyType(value: string): value is PropertyType {
  return (PROPERTY_TYPES as readonly string[]).includes(value);
}

export function isOfferPurpose(value: string): value is OfferPurpose {
  return (OFFER_PURPOSES as readonly string[]).includes(value);
}

/** Maior preço aceito: R$ 10 bilhões, em centavos. */
export const MAX_PRICE_CENTS = 1_000_000_000_000;

/**
 * Converte um preço digitado no formato brasileiro ("450.000", "1.800,50",
 * "R$ 2500") em centavos. Ponto separa milhares; vírgula separa os centavos.
 * Retorna null se o texto não for um preço válido e positivo.
 */
export function parsePriceCents(input: string): number | null {
  const text = input.replace(/^\s*R\$\s*/i, "").trim();
  const match = text.match(/^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/);
  if (!match?.[1]) return null;
  const reais = Number(match[1].replaceAll(".", ""));
  const cents = Number((match[2] ?? "0").padEnd(2, "0"));
  const total = reais * 100 + cents;
  if (!Number.isSafeInteger(total) || total <= 0 || total > MAX_PRICE_CENTS) return null;
  return total;
}

const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const decimal = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Preço para exibição: "R$ 450.000,00". */
export function formatPrice(cents: number): string {
  return currency.format(cents / 100);
}

const wholeCurrency = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/**
 * Preço anunciado (#610): sem os centavos quando forem zero, "R$ 330.000"; com
 * centavos, completo. Vale para o preço da oferta e o total mensal junto dele;
 * os custos ("Quanto custa por mês") usam formatPrice.
 */
export function formatAdvertisedPrice(cents: number): string {
  return cents % 100 === 0 ? wholeCurrency.format(cents / 100) : formatPrice(cents);
}

/** Preço para preencher o formulário: "450.000,00". */
export function formatPriceInput(cents: number): string {
  return decimal.format(cents / 100);
}

/** Unidade do preço: total na venda, por mês no aluguel e por diária na temporada. */
const PRICE_UNITS: Record<OfferPurpose, string> = { sale: "", rent: "/mês", seasonal: "/diária" };

/**
 * Preço anunciado com a unidade da finalidade: "R$ 2.500/mês" no aluguel e
 * "R$ 500/diária" na temporada. A diária nunca sai sem a unidade (#241).
 */
export function formatOfferPrice(
  purpose: OfferPurpose,
  cents: number,
  format: (cents: number) => string = formatAdvertisedPrice,
): string {
  return `${format(cents)}${PRICE_UNITS[purpose]}`;
}

/** Antes da diária: o corretor informa o menor valor, e as datas mudam o preço (#241). */
export const SEASONAL_PRICE_PREFIX = "A partir de";

/** No lugar do preço que o corretor escolheu não mostrar (#526). */
export const PRICE_ON_REQUEST = "Preço sob consulta";

/**
 * Preço como aparece sozinho (cartão, faixa do WhatsApp, ficha): na temporada,
 * "A partir de R$ 500/diária"; nas outras, como formatOfferPrice. Null é a
 * oferta sem preço público (#526).
 */
export function offerPriceLabel(purpose: OfferPurpose, cents: number | null): string {
  if (cents === null) return PRICE_ON_REQUEST;
  const price = formatOfferPrice(purpose, cents);
  return purpose === "seasonal" ? `${SEASONAL_PRICE_PREFIX} ${price}` : price;
}

/** Preço nas telas do painel: sempre o valor, com o aviso quando o site não o mostra (#526). */
export function panelPriceLabel(purpose: OfferPurpose, cents: number, hidden: boolean): string {
  const price = offerPriceLabel(purpose, cents);
  return hidden ? `${price} (não aparece no site)` : price;
}

/** A finalidade no meio de uma frase: "Casa à venda". */
export const OFFER_PURPOSE_PHRASES: Record<OfferPurpose, string> = {
  sale: "à venda",
  rent: "para alugar",
  seasonal: "para temporada",
};

/** Aviso do anúncio de temporada: o site não controla datas nem reservas (#241). */
export const SEASONAL_NOTICE = "Consulte datas e valores com o corretor.";

/**
 * Condições da oferta (#153), marcadas pelo corretor. Cada código é também o
 * nome da coluna em `offers` (camelCase no Drizzle). As de venda e de aluguel
 * valem só para a finalidade; a documentação em dia vale para as duas. A
 * temporada (#241) só tem "aceita animais", a mesma coluna do aluguel.
 */
export const SALE_CONDITIONS = ["acceptsFinancing", "acceptsFgts", "acceptsExchange"] as const;
export const RENT_CONDITIONS = [
  "acceptsPets",
  "furnished",
  "suretyInsurance",
  "securityDeposit",
] as const;
export const COMMON_CONDITIONS = ["documentsOk"] as const;
export const SEASONAL_CONDITIONS = ["acceptsPets"] as const;
export type OfferCondition =
  | (typeof SALE_CONDITIONS)[number]
  | (typeof RENT_CONDITIONS)[number]
  | (typeof COMMON_CONDITIONS)[number];

export const CONDITION_LABELS: Record<OfferCondition, string> = {
  acceptsFinancing: "Aceita financiamento",
  acceptsFgts: "Aceita FGTS",
  acceptsExchange: "Aceita permuta",
  acceptsPets: "Aceita animais",
  furnished: "Mobiliado",
  suretyInsurance: "Aceita seguro-fiança",
  securityDeposit: "Aceita caução",
  documentsOk: "Documentação em dia",
};

/** Todas as condições desmarcadas. */
export function noConditions(): Record<OfferCondition, boolean> {
  return Object.fromEntries(
    [...SALE_CONDITIONS, ...RENT_CONDITIONS, ...COMMON_CONDITIONS].map((name) => [name, false]),
  ) as Record<OfferCondition, boolean>;
}

const CONDITIONS_BY_PURPOSE: Record<OfferPurpose, readonly OfferCondition[]> = {
  sale: [...SALE_CONDITIONS, ...COMMON_CONDITIONS],
  rent: [...RENT_CONDITIONS, ...COMMON_CONDITIONS],
  seasonal: SEASONAL_CONDITIONS,
};

/** Condições que se aplicam à finalidade, na ordem em que aparecem. */
export function conditionsFor(purpose: OfferPurpose): readonly OfferCondition[] {
  return CONDITIONS_BY_PURPOSE[purpose];
}

/** A finalidade tem condomínio e IPTU? A temporada não (#241): a diária já os inclui. */
export function hasMonthlyCosts(purpose: OfferPurpose): boolean {
  return purpose !== "seasonal";
}

/** Maior número de hóspedes e de noites mínimas aceito na oferta de temporada. */
export const MAX_GUESTS = 99;
export const MAX_MIN_NIGHTS = 90;
/** Maior texto de "Valores e regras" da temporada. */
export const SEASONAL_RULES_MAX = 2000;

/**
 * Hospedagem da oferta de temporada (#241). `maxGuests` é obrigatório para
 * salvar a oferta e para publicá-la; os outros são opcionais (null = não
 * informado). O site não guarda datas, reservas nem pagamento.
 */
export interface SeasonalTerms {
  maxGuests: number | null;
  minNights: number | null;
  cleaningFeeCents: number | null;
  /** "Valores e regras": alta temporada, feriados, horários e regras da casa. Vazio = nada. */
  rules: string;
}

/**
 * Hospedagem em frases curtas, só o que foi informado: "Até 6 hóspedes",
 * "Mínimo de 2 noites", "Taxa de limpeza R$ 150,00". "Valores e regras" fica
 * de fora: é texto livre, mostrado à parte.
 */
export function seasonalFacts(terms: SeasonalTerms): string[] {
  const facts: string[] = [];
  if (terms.maxGuests !== null) {
    facts.push(`Até ${terms.maxGuests} ${terms.maxGuests === 1 ? "hóspede" : "hóspedes"}`);
  }
  if (terms.minNights !== null) {
    facts.push(`Mínimo de ${terms.minNights} ${terms.minNights === 1 ? "noite" : "noites"}`);
  }
  if (terms.cleaningFeeCents !== null) {
    facts.push(`Taxa de limpeza ${formatPrice(terms.cleaningFeeCents)}`);
  }
  return facts;
}

/**
 * Lembrete do formulário: a locação para temporada tem prazo máximo em lei
 * (Lei 8.245/1991, art. 48) e o condomínio pode ter regras próprias.
 */
export const SEASONAL_LEGAL_NOTE =
  "A locação para temporada vai até 90 dias (Lei 8.245/1991, art. 48). Confira também as regras do condomínio para esse uso.";

/** Condições marcadas, só as que valem para a finalidade. */
export function markedConditions(
  purpose: OfferPurpose,
  flags: Readonly<Record<OfferCondition, boolean>>,
): OfferCondition[] {
  return conditionsFor(purpose).filter((condition) => flags[condition]);
}

/** O IPTU é informado por mês ou por ano; o anúncio sempre mostra por mês. */
export const IPTU_PERIODS = ["month", "year"] as const;
export type IptuPeriod = (typeof IPTU_PERIODS)[number];

export const IPTU_PERIOD_LABELS: Record<IptuPeriod, string> = {
  month: "por mês",
  year: "por ano",
};

export function isIptuPeriod(value: string): value is IptuPeriod {
  return (IPTU_PERIODS as readonly string[]).includes(value);
}

/** IPTU por mês, em centavos (o anual é dividido por 12 e arredondado). */
export function iptuMonthlyCents(iptuCents: number | null, period: IptuPeriod): number | null {
  if (iptuCents === null) return null;
  return period === "year" ? Math.round(iptuCents / 12) : iptuCents;
}

/**
 * Custos mensais que o anúncio mostra em "Quanto custa por mês". `monthlyTotalCents`
 * (aluguel + condomínio + IPTU) só existe no aluguel: na venda o preço é único.
 * Sem preço público (#526), o total também não sai: dele se calcula o aluguel.
 */
export interface MonthlyCosts {
  condoFeeCents: number | null;
  iptuMonthlyCents: number | null;
  monthlyTotalCents: number | null;
}

/**
 * Custos do anúncio, ou null quando nem condomínio nem IPTU foram informados
 * (ofertas anteriores à #153): o anúncio fica sem o bloco. A temporada nunca
 * tem o bloco (#241), mesmo com valores gravados. `priceCents` null é a oferta
 * sem preço público (#526).
 */
export function monthlyCosts(offer: {
  purpose: OfferPurpose;
  priceCents: number | null;
  condoFeeCents: number | null;
  iptuCents: number | null;
  iptuPeriod: IptuPeriod;
}): MonthlyCosts | null {
  if (!hasMonthlyCosts(offer.purpose)) return null;
  const iptu = iptuMonthlyCents(offer.iptuCents, offer.iptuPeriod);
  if (offer.condoFeeCents === null && iptu === null) return null;
  return {
    condoFeeCents: offer.condoFeeCents,
    iptuMonthlyCents: iptu,
    monthlyTotalCents:
      offer.purpose === "rent" && offer.priceCents !== null
        ? offer.priceCents + (offer.condoFeeCents ?? 0) + (iptu ?? 0)
        : null,
  };
}

/**
 * Precisão da localização que o anúncio pode mostrar, da menor para a maior.
 * Cada nível inclui os anteriores: o município aparece sempre; o bairro a partir
 * de "neighborhood"; a referência a partir de "reference"; o ponto só em "point".
 */
export const LOCATION_PRECISIONS = ["city", "neighborhood", "reference", "point"] as const;
export type LocationPrecision = (typeof LOCATION_PRECISIONS)[number];

export const LOCATION_PRECISION_LABELS: Record<LocationPrecision, string> = {
  city: "Só o município",
  neighborhood: "Município e bairro ou localidade",
  reference: "Município, bairro e referência",
  point: "Município, bairro, referência e ponto no mapa",
};

export function isLocationPrecision(value: string): value is LocationPrecision {
  return (LOCATION_PRECISIONS as readonly string[]).includes(value);
}

/** O nível autorizado inclui o nível pedido? */
export function precisionAllows(authorized: LocationPrecision, level: LocationPrecision): boolean {
  return LOCATION_PRECISIONS.indexOf(authorized) >= LOCATION_PRECISIONS.indexOf(level);
}

/**
 * Níveis em que o anúncio mostra o bairro (#176). As páginas de bairro só
 * contam imóveis nesses níveis: listar ali um imóvel com "só o município"
 * revelaria o bairro que o corretor escondeu.
 */
export const NEIGHBORHOOD_PRECISIONS: readonly LocationPrecision[] = LOCATION_PRECISIONS.filter(
  (level) => precisionAllows(level, "neighborhood"),
);

/**
 * Parte da foto à vista quando ela é cortada na capa: o cartão e o topo da
 * página inicial (#615). O centro é o padrão.
 */
export const PHOTO_FOCUSES = ["top", "center", "bottom"] as const;
export type PhotoFocus = (typeof PHOTO_FOCUSES)[number];

export const PHOTO_FOCUS_LABELS: Record<PhotoFocus, string> = {
  top: "Topo",
  center: "Centro",
  bottom: "Base",
};

/** Localização completa, como o painel guarda. */
export interface LocationData {
  /**
   * Nome do município: o oficial, da lista do IBGE (#163), ou o texto antigo
   * de um imóvel cujo município ainda não foi confirmado. Vazio sem município.
   */
  city: string;
  /** Sigla da UF do município da lista; null enquanto ele não foi confirmado. */
  state: string | null;
  /**
   * Nome do bairro da lista do dono (#176) ou, enquanto ele não foi ligado, o
   * texto antigo. Vazio sem bairro.
   */
  neighborhood: string;
  /** Endereço da página do bairro (/bairros/:slug); null sem bairro da lista. */
  neighborhoodSlug?: string | null;
  reference: string;
  /**
   * CEP em 8 dígitos (#174); null ou ausente sem CEP. O site o mostra junto da
   * referência; os portais o recebem com o bairro (src/portals/vrsync.ts).
   */
  postalCode?: string | null;
  /** Graus decimais como texto ("-12.345600"); null quando não há ponto. */
  latitude: string | null;
  longitude: string | null;
  locationPrecision: LocationPrecision;
}

/** Só a parte da localização que o corretor autorizou mostrar no site. */
export interface PublicLocation {
  city: string;
  /** Sigla da UF; ausente só no imóvel com o município ainda por confirmar. */
  state?: string;
  neighborhood?: string;
  /** Só com o bairro autorizado e da lista do dono: liga à página do bairro (#176). */
  neighborhoodSlug?: string;
  reference?: string;
  /** CEP formatado ("45810-000"), só a partir da referência: em muitos municípios ele aponta a rua. */
  postalCode?: string;
  point?: { latitude: string; longitude: string };
}

/**
 * Corta a localização na precisão autorizada. Todo dado de localização que sai
 * para o site público (ou para o feed) passa por aqui.
 */
export function publicLocation(location: LocationData): PublicLocation {
  const result: PublicLocation = { city: location.city };
  if (location.city && location.state) result.state = location.state;
  const allows = (level: LocationPrecision) => precisionAllows(location.locationPrecision, level);
  if (allows("neighborhood") && location.neighborhood) {
    result.neighborhood = location.neighborhood;
    if (location.neighborhoodSlug) result.neighborhoodSlug = location.neighborhoodSlug;
  }
  if (allows("reference") && location.reference) result.reference = location.reference;
  if (allows("reference") && location.postalCode) {
    result.postalCode = formatPostalCode(location.postalCode);
  }
  if (allows("point") && location.latitude !== null && location.longitude !== null) {
    result.point = {
      latitude: trimDecimal(location.latitude),
      longitude: trimDecimal(location.longitude),
    };
  }
  return result;
}

/** "-12.345600" → "-12.3456"; "39.000000" → "39". */
export function trimDecimal(value: string): string {
  return value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;
}

/**
 * Lê uma coordenada em graus decimais. Aceita ponto ou vírgula como separador
 * ("-12.3456" ou "-12,3456") e até 6 casas. Retorna o texto normalizado com ponto,
 * ou null se for inválida ou estiver fora de [-limit, limit].
 */
export function parseCoordinate(input: string, limit: 90 | 180): string | null {
  const text = input.trim().replace(",", ".");
  const match = text.match(/^([+-]?)(\d{1,3})(?:\.(\d{1,6}))?$/);
  if (!match?.[2]) return null;
  const sign = match[1] === "-" ? "-" : "";
  const integer = String(Number(match[2]));
  const fraction = match[3] ?? "";
  if (Math.abs(Number(`${integer}.${fraction || "0"}`)) > limit) return null;
  const normalized = `${sign}${integer}${fraction ? `.${fraction}` : ""}`;
  return Number(normalized) === 0 ? normalized.replace(/^-/, "") : normalized;
}

/** Maior texto aceito no filtro de localidade da busca. */
export const LOCALITY_QUERY_MAX = 100;

/**
 * Texto para comparar na busca: sem acentos, em minúsculas e com os espaços
 * reduzidos ("  São  João " → "sao joao").
 */
export function normalizeSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Maior endereço de página de bairro. Cabe na coluna neighborhoods.slug (160) e
 * no limite de parâmetro de rota do Fastify (100), acima do qual a página
 * responderia 414.
 */
export const NEIGHBORHOOD_SLUG_MAX = 100;

/** Imóveis por página da busca: enche as grades de uma, duas e três colunas. */
export const SEARCH_PAGE_SIZE = 12;
/** Quartos e vagas aceitos nos filtros da busca (inteiro de 1 a este valor). */
export const SEARCH_COUNT_MAX = 20;
/** Bairros que uma busca aceita marcar de uma vez. */
export const SEARCH_NEIGHBORHOODS_MAX = 20;

/** Endereço de bairro no formato certo: minúsculas, números e hífens entre eles. */
export const NEIGHBORHOOD_SLUG_PATTERN = "^[a-z0-9]+(?:-[a-z0-9]+)*$";

/**
 * Texto para endereço (#176): sem acento, minúsculas, letras e números
 * separados por hífen ("Arraial d'Ajuda" → "arraial-d-ajuda"). Vazio se o
 * texto não tiver letra nem número.
 */
export function slugify(value: string): string {
  return normalizeSearchText(value)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, NEIGHBORHOOD_SLUG_MAX)
    .replace(/-+$/g, "");
}

/**
 * A localização pública contém o texto buscado no município, no bairro ou na
 * referência? Compara só o que já passou por publicLocation: um bairro ou uma
 * referência que o corretor não autorizou mostrar não serve de filtro, senão a
 * busca o revelaria. A comparação é de trecho de texto, então `%` e `_` valem
 * como texto.
 */
export function matchesLocality(location: PublicLocation, query: string): boolean {
  const wanted = normalizeSearchText(query);
  if (!wanted) return true;
  return [location.city, location.neighborhood ?? "", location.reference ?? ""].some((place) =>
    normalizeSearchText(place).includes(wanted),
  );
}

/**
 * Campos adicionais por tipo de imóvel (ADR-007): o dono define o campo para um
 * tipo (ex.: "Distância da praia", número, em metros, para casas) e o valor é
 * preenchido em cada imóvel desse tipo. Texto livre curto ou número inteiro.
 */
export const ATTRIBUTE_VALUE_TYPES = ["text", "number"] as const;
export type AttributeValueType = (typeof ATTRIBUTE_VALUE_TYPES)[number];

export const ATTRIBUTE_VALUE_TYPE_LABELS: Record<AttributeValueType, string> = {
  text: "Texto",
  number: "Número",
};

export function isAttributeValueType(value: string): value is AttributeValueType {
  return (ATTRIBUTE_VALUE_TYPES as readonly string[]).includes(value);
}

/** Campos adicionais por tipo de imóvel, no máximo. */
export const MAX_ATTRIBUTES_PER_TYPE = 20;
