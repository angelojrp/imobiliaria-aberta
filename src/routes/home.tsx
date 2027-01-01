import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { agentAccessEnabled } from "../agents/settings.js";
import { hasCriteria } from "../alerts/model.js";
import {
  hasSingleCity,
  type ListingSort,
  listPublicNeighborhoods,
  listPublishedListings,
  neighborhoodNamesBySlugs,
  type PublicListing,
  type PublicOfferFilters,
} from "../catalog/catalog.js";
import {
  formatPrice,
  formatPriceInput,
  isOfferPurpose,
  isPropertyType,
  LOCALITY_QUERY_MAX,
  MAX_GUESTS,
  NEIGHBORHOOD_SLUG_MAX,
  NEIGHBORHOOD_SLUG_PATTERN,
  normalizeSearchText,
  OFFER_PURPOSES,
  type OfferPurpose,
  offerPriceLabel,
  type PhotoFocus,
  PROPERTY_TYPE_LABELS,
  PROPERTY_TYPES,
  type PropertyType,
  parsePriceCents,
  SEARCH_COUNT_MAX,
  SEARCH_NEIGHBORHOODS_MAX,
  SEARCH_PAGE_SIZE,
} from "../catalog/model.js";
import { currentNeighborhoodSlug } from "../catalog/neighborhoods.js";
import type { PublicPhoto } from "../catalog/photos.js";
import type { GlobalCap } from "../contacts/form-guard.js";
import type { Database } from "../db/client.js";
import {
  ASSISTANT_REFRESH_INTERVAL_MS,
  type AssistantLink,
  siteAssistant,
} from "../marketplace/assistant-link.js";
import { refreshConnectionStatus, type StatusDeps } from "../marketplace/status.js";
import { serializeJsonLd } from "../seo/listing.js";
import { type SiteIdentity, type SiteSettings, whatsappUrl } from "../site/settings.js";
import { listPublicTeam, type TeamMember } from "../site/team.js";
import { consentInForce } from "../terms/terms.js";
import { AlertBlock, type AlertFormState } from "../views/alert-form.js";
import { Icon, type IconName } from "../views/icons.js";
import { focusClass, photoOgUrl, responsivePhoto } from "../views/images.js";
import { ListingCard, listingUrl, PUBLIC_PHOTO_PREFIX } from "../views/offer-card.js";
import { type PageSlice, Pagination, pageSlice } from "../views/pagination.js";
import {
  AgentBand,
  AssistantInvite,
  EmptyState,
  IDENTITY_PREFIX,
  PublicPage,
} from "../views/site.js";
import { MemberBand } from "../views/team.js";
import { WEBMCP_DATA_ID, WEBMCP_SCRIPT, webMcpData } from "../webmcp/contract.js";
import { alertFormState, resolveAlertCriteria } from "./alerts.js";
import { assetUrl } from "./assets.js";

export interface HomeOptions {
  db: Database;
  site: SiteSettings;
  /** Endereço público do site, para a imagem de compartilhamento (og:image). */
  baseUrl: string;
  /** AUTH_SECRET: carimbo do formulário do alerta (#175). */
  secret: string;
  /** Teto global de alertas por hora (#175). */
  alertCap: GlobalCap;
  /** WEBMCP_EXPERIMENTAL (#295): a busca como ferramenta do navegador. */
  webMcp: boolean;
  /** Consulta do marketplace cujo assistente o site mostra (#302), depois da resposta. */
  marketplaceStatus: StatusDeps;
}

/**
 * Filtros da busca na querystring. O formulário envia o campo vazio para
 * "todas"/"todos"; os valores de finalidade e tipo são os códigos de model.ts.
 */
const SearchQuery = Type.Object(
  {
    finalidade: Type.Optional(Type.String({ maxLength: 20 })),
    tipo: Type.Optional(Type.String({ maxLength: 20 })),
    local: Type.Optional(Type.String({ maxLength: LOCALITY_QUERY_MAX })),
    // Caixas de marcação (#153): só chegam marcadas, com o valor "1".
    financiamento: Type.Optional(Type.String({ maxLength: 5 })),
    animais: Type.Optional(Type.String({ maxLength: 5 })),
    // Bairros da lista (#176, vários desde a #235), pelo endereço da página do
    // bairro: `?bairro=a&bairro=b`. Um só valor também chega como lista.
    bairro: Type.Optional(
      Type.Array(Type.String({ maxLength: NEIGHBORHOOD_SLUG_MAX }), {
        maxItems: SEARCH_NEIGHBORHOODS_MAX,
      }),
    ),
    // Preço até (#175), como digitado: "450.000" ou "2.500,50".
    preco: Type.Optional(Type.String({ maxLength: 30 })),
    // Preço a partir de (#235), no mesmo formato.
    preco_min: Type.Optional(Type.String({ maxLength: 30 })),
    // Quartos e vagas no mínimo (#235): um número inteiro.
    quartos: Type.Optional(Type.String({ maxLength: 3 })),
    vagas: Type.Optional(Type.String({ maxLength: 3 })),
    // Hóspedes no mínimo (#241): só ofertas de temporada para esse número.
    hospedes: Type.Optional(Type.String({ maxLength: 3 })),
    // Ordem dos resultados (#235); sem ela, os mais recentes.
    ordem: Type.Optional(Type.String({ maxLength: 20 })),
    // Volta do formulário do alerta (#175): mostra "Confira seu e-mail".
    alerta: Type.Optional(Type.String({ maxLength: 20 })),
    // Página da lista (#274); sem ela, a primeira.
    pagina: Type.Optional(Type.String({ pattern: "^[1-9][0-9]{0,3}$" })),
  },
  { additionalProperties: false },
);

/** Valores do formulário, como o visitante os enviou (já conferidos). */
interface SearchValues {
  finalidade: string;
  tipo: string;
  local: string;
  /** "1" quando marcado: só vendas que aceitam financiamento. */
  financiamento: string;
  /** "1" quando marcado: só aluguéis que aceitam animais. */
  animais: string;
  /** Endereços dos bairros (#176, #235): só os imóveis que mostram algum deles no anúncio. */
  bairros: string[];
  /** Preço até (#175), já normalizado ("450.000"); vazio = sem limite. */
  preco: string;
  /** Preço a partir de (#235), já normalizado; vazio = sem piso. */
  precoMin: string;
  /** Quartos no mínimo (#235), em dígitos; vazio = qualquer. */
  quartos: string;
  /** Vagas no mínimo (#235), em dígitos; vazio = qualquer. */
  vagas: string;
  /** Hóspedes no mínimo (#241), em dígitos; vazio = qualquer. Só a temporada tem hóspedes. */
  hospedes: string;
  /** Código da ordem na URL (SORT_CODES); vazio = mais recentes. */
  ordem: string;
}

const EMPTY_SEARCH: SearchValues = {
  finalidade: "",
  tipo: "",
  local: "",
  financiamento: "",
  animais: "",
  bairros: [],
  preco: "",
  precoMin: "",
  quartos: "",
  vagas: "",
  hospedes: "",
  ordem: "",
};

/** Opções do campo; valor maior que as opções (link editado) continua valendo. */
const COUNT_CHOICES = [1, 2, 3, 4, 5];
/** Hóspedes (#241): até o máximo que a oferta aceita, com opções para grupos. */
const GUEST_CHOICES = [2, 3, 4, 5, 6, 8, 10, 12];

/** Ordens da busca (#235): o código na URL e o da consulta. A padrão fica fora da URL. */
const SORT_CODES: Record<string, ListingSort> = {
  "menor-preco": "price-asc",
  "maior-preco": "price-desc",
};
const SORT_LABELS: [string, string][] = [
  ["", "Mais recentes"],
  ["menor-preco", "Menor preço"],
  ["maior-preco", "Maior preço"],
];

/** Onde a lista começa: trocar de página não volta ao alto do site. */
const LIST_ID = "lista";

const integer = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

/** Preço da busca como volta no endereço e no campo: "450.000", ou "2.500,50" com centavos. */
function priceQueryValue(cents: number): string {
  return cents % 100 === 0 ? integer.format(cents / 100) : formatPriceInput(cents);
}

/** Número de quartos, vagas ou hóspedes do filtro: inteiro de 1 a `max`, ou null se for outra coisa. */
function parseCount(text: string, max = SEARCH_COUNT_MAX): number | null {
  if (!/^[1-9][0-9]{0,2}$/.test(text)) return null;
  const value = Number(text);
  return value <= max ? value : null;
}

interface ParsedSearch {
  values: SearchValues;
  filters: PublicOfferFilters;
  sort: ListingSort;
  /** Preço a partir de maior que o preço até: a página explica e não lista (#235). */
  priceRangeError: boolean;
}

/** Os campos como chegam da querystring: texto, e os bairros em lista. */
export interface RawSearch {
  finalidade?: string | undefined;
  tipo?: string | undefined;
  local?: string | undefined;
  financiamento?: string | undefined;
  animais?: string | undefined;
  bairro?: string[] | undefined;
  preco?: string | undefined;
  preco_min?: string | undefined;
  quartos?: string | undefined;
  vagas?: string | undefined;
  hospedes?: string | undefined;
  ordem?: string | undefined;
}

/**
 * Confere os filtros. Retorna null se algum não for reconhecido (link antigo ou
 * editado à mão): a página responde 400 com a busca limpa, sem refletir o valor.
 */
export function parseSearch(query: RawSearch): ParsedSearch | null {
  const finalidade = query.finalidade ?? "";
  const tipo = query.tipo ?? "";
  const local = (query.local ?? "").replace(/\s+/g, " ").trim();
  const financiamento = query.financiamento ?? "";
  const animais = query.animais ?? "";
  const bairros = [...new Set(query.bairro ?? [])].filter(Boolean);
  const typedPrice = (query.preco ?? "").trim();
  const maxPriceCents = typedPrice ? parsePriceCents(typedPrice) : null;
  if (typedPrice && maxPriceCents === null) return null;
  const preco = maxPriceCents === null ? "" : priceQueryValue(maxPriceCents);
  const typedMin = (query.preco_min ?? "").trim();
  const minPriceCents = typedMin ? parsePriceCents(typedMin) : null;
  if (typedMin && minPriceCents === null) return null;
  const precoMin = minPriceCents === null ? "" : priceQueryValue(minPriceCents);
  const quartos = query.quartos ?? "";
  const vagas = query.vagas ?? "";
  const hospedes = query.hospedes ?? "";
  const minBedrooms = quartos ? parseCount(quartos) : null;
  const minParking = vagas ? parseCount(vagas) : null;
  const minGuests = hospedes ? parseCount(hospedes, MAX_GUESTS) : null;
  if ((quartos && minBedrooms === null) || (vagas && minParking === null)) return null;
  if (hospedes && minGuests === null) return null;
  const ordem = query.ordem ?? "";
  if (ordem && !(ordem in SORT_CODES)) return null;
  if ((financiamento && financiamento !== "1") || (animais && animais !== "1")) return null;
  const slug = new RegExp(NEIGHBORHOOD_SLUG_PATTERN);
  if (bairros.some((item) => !slug.test(item))) return null;
  const filters: PublicOfferFilters = {};
  if (bairros.length > 0) filters.neighborhoodSlugs = bairros;
  if (financiamento) filters.acceptsFinancing = true;
  if (animais) filters.acceptsPets = true;
  if (finalidade) {
    if (!isOfferPurpose(finalidade)) return null;
    filters.purpose = finalidade;
  }
  if (tipo) {
    if (!isPropertyType(tipo)) return null;
    filters.type = tipo;
  }
  if (normalizeSearchText(local)) filters.locality = local;
  if (maxPriceCents !== null) filters.maxPriceCents = maxPriceCents;
  if (minPriceCents !== null) filters.minPriceCents = minPriceCents;
  if (minBedrooms !== null) filters.minBedrooms = minBedrooms;
  if (minParking !== null) filters.minParkingSpaces = minParking;
  if (minGuests !== null) filters.minGuests = minGuests;
  return {
    values: {
      finalidade,
      tipo,
      local,
      financiamento,
      animais,
      bairros,
      preco,
      precoMin,
      quartos: minBedrooms === null ? "" : String(minBedrooms),
      vagas: minParking === null ? "" : String(minParking),
      hospedes: minGuests === null ? "" : String(minGuests),
      ordem,
    },
    filters,
    sort: SORT_CODES[ordem] ?? "recent",
    priceRangeError:
      minPriceCents !== null && maxPriceCents !== null && minPriceCents > maxPriceCents,
  };
}

/** Finalidade como o visitante escolhe na busca. */
const PURPOSE_CHOICES: Record<OfferPurpose, string> = {
  sale: "Comprar",
  rent: "Alugar",
  seasonal: "Temporada",
};
/** Finalidade nos títulos e nos filtros ativos. */
const PURPOSE_PHRASES: Record<OfferPurpose, string> = {
  sale: "à venda",
  rent: "para alugar",
  seasonal: "para temporada",
};
const PURPOSE_CHIPS: Record<OfferPurpose, string> = {
  sale: "À venda",
  rent: "Para alugar",
  seasonal: "Temporada",
};

/** Tipo no plural, para os títulos e os atalhos. */
const TYPE_PLURALS: Record<PropertyType, string> = {
  house: "Casas",
  apartment: "Apartamentos",
  land: "Terrenos e lotes",
  commercial: "Imóveis comerciais",
  rural: "Imóveis rurais",
};
const TYPE_ICONS: Record<PropertyType, IconName> = {
  house: "house",
  apartment: "building",
  land: "land",
  commercial: "store",
  rural: "tree",
};

const cityList = new Intl.ListFormat("pt-BR", { style: "long", type: "conjunction" });

/** Chamada da home: a do corretor ou um texto padrão com as cidades. */
function headline(identity: SiteIdentity): string {
  if (identity.tagline) return identity.tagline;
  return identity.cities.length > 0
    ? `Imóveis à venda e para alugar em ${cityList.format(identity.cities)}`
    : "Imóveis à venda e para alugar";
}

/**
 * Descrição para buscadores e para a prévia ao compartilhar (meta description
 * e og:description): a chamada, ou o título da busca, e quem atende.
 */
function homeDescription(
  identity: SiteIdentity,
  values: SearchValues | undefined,
  bairroNames: string[],
  pageSuffix: string,
): string {
  const lead = values ? resultsTitle(values, bairroNames) + pageSuffix : headline(identity);
  const contact = identity.whatsapp ? " pelo WhatsApp" : "";
  return `${lead}. Veja fotos, preços e fale direto com ${identity.name}${contact}.`;
}

/**
 * "Casas à venda em Centro": o título da busca a partir dos filtros. Os bairros
 * da lista (#176) valem sobre o texto digitado; com mais de três, só a quantidade.
 */
function resultsTitle(values: SearchValues, bairroNames: string[] = []): string {
  const type = isPropertyType(values.tipo) ? TYPE_PLURALS[values.tipo] : "Imóveis";
  const purpose = isOfferPurpose(values.finalidade)
    ? PURPOSE_PHRASES[values.finalidade]
    : "à venda e para alugar";
  const place =
    bairroNames.length > 3
      ? `${bairroNames.length} bairros`
      : bairroNames.length > 0
        ? cityList.format(bairroNames)
        : values.local;
  return place ? `${type} ${purpose} em ${place}` : `${type} ${purpose}`;
}

/** Endereço da busca com os valores dados (campos vazios ficam de fora). */
export function searchUrl(values: SearchValues, page = 1, withSort = true): string {
  const params = new URLSearchParams();
  if (values.finalidade) params.set("finalidade", values.finalidade);
  if (values.tipo) params.set("tipo", values.tipo);
  if (values.local) params.set("local", values.local);
  if (values.financiamento) params.set("financiamento", values.financiamento);
  if (values.animais) params.set("animais", values.animais);
  for (const bairro of values.bairros) params.append("bairro", bairro);
  if (values.preco) params.set("preco", values.preco);
  if (values.precoMin) params.set("preco_min", values.precoMin);
  if (values.quartos) params.set("quartos", values.quartos);
  if (values.vagas) params.set("vagas", values.vagas);
  if (values.hospedes) params.set("hospedes", values.hospedes);
  if (withSort && values.ordem) params.set("ordem", values.ordem);
  if (page > 1) params.set("pagina", String(page));
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

/** Bairro da lista como opção da busca (#235): o endereço e o texto do campo. */
interface HoodChoice {
  slug: string;
  label: string;
}

/**
 * Quartos ou vagas no mínimo (#235): "Qualquer" e 1+ a 5+. Valor de um link
 * editado, fora dessas opções, entra na lista para o campo não o perder.
 */
function CountSelect({
  id,
  name,
  label,
  value,
  options = COUNT_CHOICES,
}: {
  id: string;
  name: string;
  label: string;
  value: string;
  options?: readonly number[];
}): JSX.Element {
  const choices = [...options];
  const current = Number(value);
  if (value && !choices.includes(current)) choices.push(current);
  return (
    <div class="field more-field">
      <label class="label" for={id} safe>
        {label}
      </label>
      <select class="select" id={id} name={name}>
        <option value="" selected={!value}>
          Qualquer
        </option>
        {choices.map((count) => (
          <option value={String(count)} selected={value === String(count)} safe>
            {`${count}+`}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Busca (#256). No celular, "Mais filtros" recolhe os campos .more-field. No
 * computador, os resultados mostram todos e o topo da home mostra também o tipo,
 * com o resto em "Mais filtros" (#611). Os campos ficam ao lado do <details>,
 * não dentro dele: um <details> fechado esconderia o conteúdo também nos
 * resultados. Quem os mostra ou esconde é o CSS, pelo atributo open; a ordem do
 * HTML é a que se vê, para o foco a seguir. Filtro novo: mais um .more-field.
 * `hoods` é a lista de bairros para marcar (#235); com menos de dois, não há o
 * que escolher e os bairros já marcados seguem em campos ocultos.
 */
function SearchForm({
  values,
  hoods = [],
  priceError = false,
}: {
  values: SearchValues;
  hoods?: HoodChoice[];
  priceError?: boolean;
}): JSX.Element {
  const moreActive = Boolean(
    values.tipo ||
      values.preco ||
      values.precoMin ||
      values.quartos ||
      values.vagas ||
      values.hospedes ||
      values.bairros.length > 0 ||
      values.financiamento ||
      values.animais,
  );
  const hoodField = hoods.length >= 2;
  const priceProps = priceError
    ? { "aria-invalid": "true", "aria-describedby": "busca-preco-erro" }
    : {};
  return (
    // biome-ignore lint/a11y/useSemanticElements: o @kitajs/html não tipa <search>; role="search" é equivalente.
    <form class="search" method="get" action="/" role="search" aria-label="Buscar imóveis">
      {hoodField
        ? ""
        : values.bairros.map((bairro) => <input type="hidden" name="bairro" value={bairro} />)}
      {values.ordem ? <input type="hidden" name="ordem" value={values.ordem} /> : ""}
      <fieldset class="seg">
        <legend class="sr-only">Finalidade</legend>
        <label>
          <input type="radio" name="finalidade" value="" checked={!values.finalidade} />
          <span>Todos</span>
        </label>
        {OFFER_PURPOSES.map((purpose) => (
          <label>
            <input
              type="radio"
              name="finalidade"
              value={purpose}
              checked={values.finalidade === purpose}
            />
            <span safe>{PURPOSE_CHOICES[purpose]}</span>
          </label>
        ))}
      </fieldset>
      <div class="search-fields">
        <div class="field field-place">
          <label class="label" for="busca-local">
            Município, bairro ou referência
          </label>
          <span class="input-icon">
            <Icon name="pin" />
            <input
              class="input"
              id="busca-local"
              name="local"
              type="search"
              value={values.local}
              maxlength={LOCALITY_QUERY_MAX}
              placeholder="Ex.: Centro"
            />
          </span>
        </div>
        <details class="more" open={moreActive}>
          <summary>
            Mais filtros
            <Icon name="chevron-down" size={18} />
          </summary>
        </details>
        <div class="field field-type more-field">
          <label class="label" for="busca-tipo">
            Tipo de imóvel
          </label>
          <select class="select" id="busca-tipo" name="tipo">
            <option value="" selected={!values.tipo}>
              Todos os tipos
            </option>
            {PROPERTY_TYPES.map((type) => (
              <option value={type} selected={values.tipo === type} safe>
                {PROPERTY_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </div>
        <div class="field more-field">
          <label class="label" for="busca-preco-min">
            Preço a partir de (R$)
          </label>
          <input
            class="input"
            id="busca-preco-min"
            name="preco_min"
            type="text"
            inputmode="decimal"
            value={values.precoMin}
            maxlength="20"
            placeholder="Ex.: 200.000"
            {...priceProps}
          />
        </div>
        <div class="field more-field">
          <label class="label" for="busca-preco">
            Preço até (R$)
          </label>
          <input
            class="input"
            id="busca-preco"
            name="preco"
            type="text"
            inputmode="decimal"
            value={values.preco}
            maxlength="20"
            placeholder="Ex.: 450.000"
            {...priceProps}
          />
        </div>
        <CountSelect
          id="busca-quartos"
          name="quartos"
          label="Quartos (mínimo)"
          value={values.quartos}
        />
        <CountSelect id="busca-vagas" name="vagas" label="Vagas (mínimo)" value={values.vagas} />
        <CountSelect
          id="busca-hospedes"
          name="hospedes"
          label="Hóspedes na temporada"
          value={values.hospedes}
          options={GUEST_CHOICES}
        />
        {hoodField ? (
          <fieldset class="field field-hoods more-field">
            <legend class="label">Bairros</legend>
            <div class="hood-list">
              {hoods.map((hood) => (
                <label class="check">
                  <input
                    type="checkbox"
                    name="bairro"
                    value={hood.slug}
                    checked={values.bairros.includes(hood.slug)}
                  />
                  <span safe>{hood.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : (
          ""
        )}
        <div class="search-checks more-field">
          <label class="check">
            <input
              type="checkbox"
              name="financiamento"
              value="1"
              checked={values.financiamento === "1"}
            />
            <span>Aceita financiamento</span>
          </label>
          <label class="check">
            <input type="checkbox" name="animais" value="1" checked={values.animais === "1"} />
            <span>Aceita animais</span>
          </label>
        </div>
        <button class="btn btn-primary" type="submit">
          <Icon name="search" />
          Buscar
        </button>
      </div>
    </form>
  );
}

const resultCount = (count: number) =>
  count === 1 ? "1 imóvel encontrado." : `${count} imóveis encontrados.`;

/** Filtros ativos, cada um com o link que o tira da busca. */
function FilterChips({
  values,
  bairroNames,
}: {
  values: SearchValues;
  bairroNames: Map<string, string>;
}): JSX.Element {
  const chips: { label: string; without: SearchValues }[] = [];
  // Cada bairro tem o seu chip: tirar um deixa os outros (#235).
  for (const bairro of values.bairros) {
    const name = bairroNames.get(bairro);
    if (name) {
      chips.push({
        label: name,
        without: { ...values, bairros: values.bairros.filter((item) => item !== bairro) },
      });
    }
  }
  if (isOfferPurpose(values.finalidade)) {
    chips.push({
      label: PURPOSE_CHIPS[values.finalidade],
      without: { ...values, finalidade: "" },
    });
  }
  if (isPropertyType(values.tipo)) {
    chips.push({ label: PROPERTY_TYPE_LABELS[values.tipo], without: { ...values, tipo: "" } });
  }
  if (values.local) chips.push({ label: values.local, without: { ...values, local: "" } });
  // Na temporada, a faixa de preço é da diária, e o chip diz isso (#364).
  const unit = values.finalidade === "seasonal" ? "/diária" : "";
  const minPrice = values.precoMin ? parsePriceCents(values.precoMin) : null;
  if (minPrice !== null) {
    chips.push({
      label: `A partir de ${formatPrice(minPrice)}${unit}`,
      without: { ...values, precoMin: "" },
    });
  }
  const maxPrice = values.preco ? parsePriceCents(values.preco) : null;
  if (maxPrice !== null) {
    chips.push({ label: `Até ${formatPrice(maxPrice)}${unit}`, without: { ...values, preco: "" } });
  }
  if (values.quartos) {
    chips.push({
      label: `${values.quartos}+ ${values.quartos === "1" ? "quarto" : "quartos"}`,
      without: { ...values, quartos: "" },
    });
  }
  if (values.vagas) {
    chips.push({
      label: `${values.vagas}+ ${values.vagas === "1" ? "vaga" : "vagas"}`,
      without: { ...values, vagas: "" },
    });
  }
  if (values.hospedes) {
    chips.push({
      label: `${values.hospedes}+ ${values.hospedes === "1" ? "hóspede" : "hóspedes"}`,
      without: { ...values, hospedes: "" },
    });
  }
  if (values.financiamento) {
    chips.push({
      label: "Aceita financiamento",
      without: { ...values, financiamento: "" },
    });
  }
  if (values.animais) {
    chips.push({ label: "Aceita animais", without: { ...values, animais: "" } });
  }
  return (
    <div class="filter-chips">
      {chips.map((chip) => (
        <a
          class="chip chip-x"
          href={searchUrl(chip.without)}
          aria-label={`Remover filtro ${chip.label}`}
        >
          <span safe>{chip.label}</span>
          <Icon name="close" size={16} />
        </a>
      ))}
      <a href="/" class="btn btn-ghost btn-sm">
        Limpar filtros
      </a>
    </div>
  );
}

/**
 * Ordem dos resultados (#235): links que mantêm os filtros, então funcionam
 * sem JavaScript. A ordem atual leva `aria-current`.
 */
function SortLinks({ values }: { values: SearchValues }): JSX.Element {
  return (
    <nav class="sort-links" aria-label="Ordenar resultados">
      <span class="t2 small">Ordenar por</span>
      <ul>
        {SORT_LABELS.map(([code, label]) => (
          <li>
            <a
              href={searchUrl({ ...values, ordem: code })}
              aria-current={values.ordem === code ? "true" : undefined}
              safe
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function OfferGrid({
  offers,
  highlight,
  singleCity,
}: {
  singleCity: boolean;
  offers: PublicListing[];
  highlight?: OfferPurpose | undefined;
}): JSX.Element {
  return (
    <ul class="cards">
      {offers.map((listing, index) => (
        <ListingCard
          listing={listing}
          highlight={highlight}
          eager={index === 0}
          singleCity={singleCity}
        />
      ))}
    </ul>
  );
}

function ListPages({
  list,
  values,
}: {
  list: PageSlice<PublicListing>;
  values: SearchValues;
}): JSX.Element {
  return (
    <Pagination
      page={list.page}
      pages={list.pages}
      href={(page) => `${searchUrl(values, page)}#${LIST_ID}`}
      label="Páginas de imóveis"
    />
  );
}

/** Atalhos por tipo, com a quantidade de ofertas; só os tipos que têm alguma. */
function TypePills({ offers }: { offers: PublicListing[] }): JSX.Element {
  const counts = new Map<PropertyType, number>();
  for (const offer of offers) {
    counts.set(offer.property.type, (counts.get(offer.property.type) ?? 0) + 1);
  }
  const types = PROPERTY_TYPES.filter((type) => counts.has(type));
  if (types.length < 2) return "";
  return (
    <nav class="wrap type-nav" aria-label="Atalhos por tipo">
      <ul class="type-pills">
        {types.map((type) => (
          <li>
            <a class="type-pill" href={searchUrl({ ...EMPTY_SEARCH, tipo: type })}>
              <Icon name={TYPE_ICONS[type]} />
              <span safe>{TYPE_PLURALS[type]}</span>
              <span class="n" safe>
                {String(counts.get(type))}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * Imóvel da foto do topo quando o corretor não enviou capa (#611): outro que não
 * o primeiro da lista, para a foto não se repetir logo abaixo, de preferência com
 * a foto principal deitada. Se só o primeiro tem foto, é ele.
 */
function heroListing(offers: PublicListing[]): PublicListing | undefined {
  const others = offers.slice(1).filter((offer) => offer.photos.length > 0);
  const landscape = others.find((offer) => {
    const photo = offer.photos[0];
    return photo !== undefined && photo.width > photo.height;
  });
  return landscape ?? others[0] ?? offers[0];
}

/** A foto do topo e, quando é de um anúncio, o imóvel da etiqueta. */
interface HeroPhoto {
  image: ReturnType<typeof responsivePhoto>;
  /** Enquadramento da foto do anúncio (#615); a capa do corretor fica no centro. */
  focus?: PhotoFocus | undefined;
  listing?: PublicListing | undefined;
}

/**
 * Foto do topo da home: a capa do corretor ou a foto principal de um anúncio
 * (heroListing). null: o site não tem foto nenhuma, e o topo fica numa coluna só.
 */
function heroPhoto(identity: SiteIdentity, offers: PublicListing[]): HeroPhoto | null {
  const cover = identity.cover;
  if (cover) {
    const source = { storageKey: cover.key, width: cover.width, height: cover.height };
    return { image: responsivePhoto(IDENTITY_PREFIX, source, 800) };
  }
  const listing = heroListing(offers);
  const photo: PublicPhoto | undefined = listing?.photos[0];
  if (!photo) return null;
  return {
    image: responsivePhoto(PUBLIC_PHOTO_PREFIX, photo, 800),
    focus: photo.focus,
    listing,
  };
}

/** Só aparece no computador (#256); com loading="lazy", o celular não baixa a foto. */
function HeroMedia({ image, focus, listing }: HeroPhoto): JSX.Element {
  return (
    <div class="hero-media">
      <img
        class={focusClass(focus)}
        src={image.src}
        srcset={image.srcset}
        sizes="(min-width: 880px) 560px, 100vw"
        width={image.width}
        height={image.height}
        alt=""
        loading="lazy"
        fetchpriority="high"
      />
      {listing ? (
        <a class="hero-tag" href={listingUrl(listing.id)}>
          <b safe>{listing.property.title}</b>
          <span class="t2 num" safe>
            {offerPriceLabel(listing.featured.purpose, listing.featured.priceCents)}
          </span>
        </a>
      ) : (
        ""
      )}
    </div>
  );
}

function WhatsappInvite({ identity }: { identity: SiteIdentity }): JSX.Element {
  if (!identity.whatsapp) return "";
  return (
    <div class="box-soft invite">
      <div class="stack">
        <b>Não achou o que procura?</b>
        <span class="t2 small">
          Conte pelo WhatsApp. Muitos imóveis chegam antes de serem anunciados.
        </span>
      </div>
      <a class="btn btn-primary" href={whatsappUrl(identity.whatsapp)} rel="noopener noreferrer">
        <Icon name="chat" />
        Conversar no WhatsApp
      </a>
    </div>
  );
}

/** Com uma pessoa visível na equipe, o cartão dela; senão, o convite do site. */
function ContactBand({
  identity,
  solo,
}: {
  identity: SiteIdentity;
  solo: TeamMember | undefined;
}): JSX.Element {
  return solo ? <MemberBand member={solo} /> : <AgentBand identity={identity} />;
}

/** Home sem filtros: chamada, busca, atalhos por tipo, imóveis recentes e o corretor. */
function HomeContent({
  identity,
  offers,
  list,
  solo,
  hoods,
  assistant,
  singleCity,
}: {
  singleCity: boolean;
  hoods: HoodChoice[];
  assistant: AssistantLink | null;
  identity: SiteIdentity;
  /** Todos os imóveis no ar, para o topo e os atalhos por tipo. */
  offers: PublicListing[];
  /** A primeira página deles. */
  list: PageSlice<PublicListing>;
  solo: TeamMember | undefined;
}): JSX.Element {
  if (offers.length === 0) {
    // Sem nenhuma oferta, a busca fica escondida: não há o que filtrar.
    return (
      <div class="wrap page-body stack">
        <h1 safe>{headline(identity)}</h1>
        <EmptyState icon="house" title="Nenhum imóvel anunciado no momento.">
          {identity.whatsapp ? <p>Conte o que procura pelo WhatsApp.</p> : ""}
          {identity.whatsapp ? (
            <a
              class="btn btn-primary"
              href={whatsappUrl(identity.whatsapp)}
              rel="noopener noreferrer"
            >
              <Icon name="chat" />
              Conversar no WhatsApp
            </a>
          ) : (
            ""
          )}
        </EmptyState>
        <AssistantInvite link={assistant} />
        <ContactBand identity={identity} solo={solo} />
      </div>
    );
  }
  const photo = heroPhoto(identity, offers);
  return (
    <>
      <section class="hero">
        <div class="wrap hero-grid" data-photo={photo ? "" : undefined}>
          {photo ? <HeroMedia {...photo} /> : ""}
          <div class="hero-copy">
            <h1 safe>{headline(identity)}</h1>
            <p class="lead show-wide">Diga o que procura:</p>
            <SearchForm values={EMPTY_SEARCH} hoods={hoods} />
          </div>
        </div>
      </section>
      <TypePills offers={offers} />
      <section class="sec" id={LIST_ID} aria-labelledby="recentes">
        <div class="wrap">
          <div class="sec-h">
            <h2 id="recentes">Imóveis recentes</h2>
            {list.pages > 1 ? <span class="t2 num" safe>{`${list.total} imóveis`}</span> : ""}
          </div>
          <SortLinks values={EMPTY_SEARCH} />
          <OfferGrid offers={list.items} singleCity={singleCity} />
          <ListPages list={list} values={EMPTY_SEARCH} />
        </div>
      </section>
      <div class="wrap sec-end stack">
        <AssistantInvite link={assistant} />
        <ContactBand identity={identity} solo={solo} />
      </div>
    </>
  );
}

/** Resultados de uma busca, da segunda página em diante da home ou o aviso de filtro inválido. */
function ResultsContent({
  singleCity,
  identity,
  values,
  bairroNames,
  hoods,
  list,
  filtered,
  invalid,
  priceError,
  alert,
  assistant,
}: {
  assistant: AssistantLink | null;
  singleCity: boolean;
  identity: SiteIdentity;
  values: SearchValues;
  /** Nome de cada bairro marcado, pelo endereço. */
  bairroNames: Map<string, string>;
  hoods: HoodChoice[];
  list: PageSlice<PublicListing>;
  /** false: todos os imóveis, da segunda página em diante. */
  filtered: boolean;
  invalid: boolean;
  /** Preço a partir de maior que o preço até (#235): a mensagem no lugar da lista. */
  priceError: boolean;
  /** Bloco do alerta de imóvel novo na busca sem resultado (#175); null: não oferecido. */
  alert: AlertFormState | null;
}): JSX.Element {
  if (invalid) {
    return (
      <div class="wrap page-body stack">
        <h1>Buscar imóveis</h1>
        <div class="alert alert-err" role="alert">
          <Icon name="alert" />
          <span>A busca tem um filtro inválido. Escolha os filtros de novo.</span>
        </div>
        <SearchForm values={EMPTY_SEARCH} hoods={hoods} />
      </div>
    );
  }
  if (priceError) {
    return (
      <div class="wrap page-body stack">
        <h1>Buscar imóveis</h1>
        <div class="alert alert-err" role="alert" id="busca-preco-erro">
          <Icon name="alert" />
          <span>
            O preço a partir de é maior que o preço até. Ajuste os valores e busque de novo.
          </span>
        </div>
        <SearchForm values={values} hoods={hoods} priceError />
      </div>
    );
  }
  const bairroList = [...bairroNames.values()];
  const title = resultsTitle(values, bairroList);
  return (
    <div class="wrap page-body">
      <SearchForm values={values} hoods={hoods} />
      <div class="results-bar" id={LIST_ID}>
        <div class="stack">
          <h1 safe>{title}</h1>
          <p class="t2" role="status">
            {list.total > 0
              ? resultCount(list.total)
              : "Nenhum imóvel encontrado com esses filtros."}
          </p>
        </div>
        {filtered ? <FilterChips values={values} bairroNames={bairroNames} /> : ""}
      </div>
      {list.total > 1 ? <SortLinks values={values} /> : ""}
      {list.total > 0 ? (
        <>
          <OfferGrid
            offers={list.items}
            highlight={isOfferPurpose(values.finalidade) ? values.finalidade : undefined}
            singleCity={singleCity}
          />
          <ListPages list={list} values={values} />
        </>
      ) : (
        <>
          <EmptyState icon="search" title="Nenhum imóvel com esses filtros">
            <p>
              {alert
                ? "Tente outro filtro ou peça para ser avisado quando aparecer."
                : "Tire um dos filtros ou veja o que temos em toda a região."}
            </p>
            <a class="btn btn-secondary" href="/">
              Ver todos os imóveis
            </a>
          </EmptyState>
          {alert ? (
            <AlertBlock
              state={alert}
              chatUrl={identity.whatsapp ? whatsappUrl(identity.whatsapp) : undefined}
            />
          ) : (
            ""
          )}
        </>
      )}
      <AssistantInvite link={assistant} />
      <WhatsappInvite identity={identity} />
    </div>
  );
}

/**
 * Bairros para marcar na busca (#235): os que têm imóvel no ar, mais os já
 * marcados (a busca não os perde), por nome. Nomes iguais em municípios
 * diferentes ganham o município no texto.
 */
async function hoodChoices(db: Database, selected: Map<string, string>): Promise<HoodChoice[]> {
  const listed = await listPublicNeighborhoods(db);
  const choices = listed.map((item) => ({
    slug: item.slug,
    name: item.name,
    city: item.city.name,
  }));
  for (const [slug, name] of selected) {
    if (!choices.some((choice) => choice.slug === slug)) choices.push({ slug, name, city: "" });
  }
  const count = new Map<string, number>();
  for (const choice of choices) count.set(choice.name, (count.get(choice.name) ?? 0) + 1);
  return choices.map((choice) => ({
    slug: choice.slug,
    label:
      (count.get(choice.name) ?? 0) > 1 && choice.city
        ? `${choice.name} (${choice.city})`
        : choice.name,
  }));
}

/**
 * Campos da busca que o alerta não guarda, na querystring, para o formulário do
 * alerta devolvê-los: depois de criar o alerta, a página volta à mesma busca.
 */
function alertCarry(values: SearchValues): string {
  const params = new URLSearchParams();
  if (values.precoMin) params.set("preco_min", values.precoMin);
  if (values.quartos) params.set("quartos", values.quartos);
  if (values.vagas) params.set("vagas", values.vagas);
  if (values.hospedes) params.set("hospedes", values.hospedes);
  if (values.ordem) params.set("ordem", values.ordem);
  if (values.bairros.length > 1) {
    for (const bairro of values.bairros) params.append("bairro", bairro);
  }
  return params.toString();
}

/**
 * Página inicial do site público (ADR-008): chamada, busca por finalidade, tipo
 * e localidade (#20), imóveis recentes e o corretor. Com filtros, mostra os
 * resultados. Cada imóvel aparece uma vez, com as ofertas publicadas e
 * disponíveis (listPublishedListings, #74).
 * A página de cada oferta (#21) parte da mesma consulta.
 */
export const homeRoutes: FastifyPluginAsyncTypebox<HomeOptions> = async (app, opts) => {
  app.get(
    "/",
    { schema: { querystring: SearchQuery }, attachValidation: true },
    async (request, reply) => {
      let search = request.validationError ? null : parseSearch(request.query);
      // Bairros fora da lista (link antigo ou editado): filtro inválido, como os outros.
      const names = search ? await neighborhoodNamesBySlugs(opts.db, search.values.bairros) : null;
      const unknown = search?.values.bairros.filter((bairro) => !names?.has(bairro)) ?? [];
      if (search && unknown.length > 0) {
        // Endereço antigo do bairro (#274): a mesma busca, com o atual.
        const renamed = new Map<string, string>();
        for (const bairro of unknown) {
          const current = await currentNeighborhoodSlug(opts.db, bairro);
          if (current) renamed.set(bairro, current);
        }
        if (renamed.size === unknown.length) {
          const query = new URLSearchParams();
          for (const [key, value] of Object.entries(request.query)) {
            for (const item of Array.isArray(value) ? value : [value]) {
              query.append(key, key === "bairro" ? (renamed.get(item) ?? item) : String(item));
            }
          }
          return reply.header("cache-control", "no-cache").redirect(`/?${query}`, 301);
        }
        search = null;
      }
      const values = search?.values ?? EMPTY_SEARCH;
      // Os bairros marcados, com o nome da lista, na ordem em que vieram.
      const bairroNames = new Map<string, string>();
      for (const bairro of values.bairros) {
        const name = names?.get(bairro);
        if (name) bairroNames.set(bairro, name);
      }
      const filtered = Boolean(
        values.finalidade ||
          values.tipo ||
          values.local ||
          values.financiamento ||
          values.animais ||
          values.bairros.length > 0 ||
          values.preco ||
          values.precoMin ||
          values.quartos ||
          values.vagas ||
          values.hospedes,
      );
      const priceError = search?.priceRangeError ?? false;
      const [identity, offers, hoods, singleCity] = await Promise.all([
        opts.site.identity(),
        search && !priceError ? listPublishedListings(opts.db, search.filters, search.sort) : [],
        hoodChoices(opts.db, bairroNames),
        hasSingleCity(opts.db),
      ]);

      // Página além da última (o imóvel saiu do ar, link antigo): leva à última que existe.
      const asked = Number((search && request.query.pagina) || 1);
      const list = pageSlice(offers, asked, SEARCH_PAGE_SIZE);
      if (asked > list.page) return reply.redirect(searchUrl(values, list.page), 302);

      // Busca sem resultado (#175): o bloco do alerta, com os critérios dela. Só
      // com algum critério do alerta e com o e-mail de envio, sem o qual ninguém confirmaria.
      // Financiamento e animais não são critérios do alerta (ADR-011): com eles
      // marcados, o alerta avisaria de imóveis que a busca recusa, então não aparece.
      // Quartos, vagas, preço a partir de e mais de um bairro (#235) e hóspedes
      // (#241) também não são critérios dele; o bloco aparece e avisa quais ficam de fora.
      let alert: AlertFormState | null = null;
      if (
        search &&
        !priceError &&
        filtered &&
        !values.financiamento &&
        !values.animais &&
        offers.length === 0 &&
        app.mailer.isConfigured()
      ) {
        const fields = {
          finalidade: values.finalidade,
          tipo: values.tipo,
          local: values.local,
          bairro: values.bairros.length === 1 ? (values.bairros[0] ?? "") : "",
          preco: values.preco,
        };
        const resolved = await resolveAlertCriteria(opts.db, fields);
        if (resolved && hasCriteria(resolved.criteria)) {
          alert =
            request.query.alerta === "enviado"
              ? { mode: "sent" }
              : alertFormState(
                  reply,
                  { secret: opts.secret, cap: opts.alertCap, clock: () => new Date() },
                  await consentInForce(opts.db, "alert"),
                  fields,
                  resolved.labels,
                  { carry: alertCarry(values) },
                );
        }
      }

      // Com uma só pessoa visível na equipe, o cartão dela fica na home.
      const team = identity.teamSize === 1 ? await listPublicTeam(opts.db) : [];
      const solo = team.length === 1 ? team[0] : undefined;

      // Prévia ao compartilhar o site: a foto principal do anúncio mais recente.
      const cover = list.items[0]?.photos[0];
      const ogImage = cover
        ? new URL(photoOgUrl(PUBLIC_PHOTO_PREFIX, cover), opts.baseUrl).href
        : undefined;

      // Experimento de WebMCP (#295): só com a variável e o acesso de agentes ligado.
      const webMcp =
        opts.webMcp && (await agentAccessEnabled(opts.db))
          ? serializeJsonLd(webMcpData(hoods.map((hood) => hood.slug)))
          : null;

      // Link do assistente de um marketplace (#302). O status e o endereço dele são
      // consultados depois da resposta, para o link sair sem o dono abrir o painel.
      const assistant = await siteAssistant(opts.db);
      const { refreshId } = assistant;
      if (refreshId) {
        app.backgroundTasks.run(async () => {
          await refreshConnectionStatus(opts.marketplaceStatus, refreshId, {
            minAgeMs: ASSISTANT_REFRESH_INTERVAL_MS,
          });
        });
      }

      // Cada página tem título, descrição e endereço canônico próprios. O mapa
      // do site continua com a primeira: as outras são achadas pelos links.
      const asResults = search !== null && (filtered || list.page > 1 || values.ordem !== "");
      const pageSuffix = list.page > 1 ? `, página ${list.page}` : "";

      const content =
        !search || asResults ? (
          <ResultsContent
            singleCity={singleCity}
            identity={identity}
            values={values}
            bairroNames={bairroNames}
            hoods={hoods}
            list={list}
            filtered={filtered}
            invalid={!search}
            priceError={priceError}
            alert={alert}
            assistant={assistant.link}
          />
        ) : (
          <HomeContent
            singleCity={singleCity}
            identity={identity}
            offers={offers}
            list={list}
            solo={solo}
            hoods={hoods}
            assistant={assistant.link}
          />
        );

      const html = await (
        <PublicPage
          identity={identity}
          title={
            asResults
              ? `${resultsTitle(values, [...bairroNames.values()])}${pageSuffix} · ${identity.name}`
              : identity.name
          }
          current="imoveis"
          scripts={webMcp ? [assetUrl(WEBMCP_SCRIPT)] : []}
          meta={{
            description: homeDescription(
              identity,
              asResults ? values : undefined,
              [...bairroNames.values()],
              pageSuffix,
            ),
            siteName: identity.name,
            // A ordem não muda o conjunto: o endereço canônico não a leva.
            canonical: new URL(searchUrl(values, list.page, false), opts.baseUrl).href,
            ogImage,
            ogImageAlt: list.items[0]
              ? `Foto principal: ${list.items[0].property.title}`
              : undefined,
            // O Google confere a página inicial sem filtros (#152).
            searchConsoleCode: asResults || !search ? undefined : identity.searchConsoleCode,
          }}
        >
          {identity.configured ? (
            ""
          ) : (
            <div class="wrap page-top">
              <div class="alert alert-info" role="status">
                <Icon name="info" />
                <span>Instalação em configuração.</span>
              </div>
            </div>
          )}
          {content}
          {webMcp ? (
            <script type="application/json" id={WEBMCP_DATA_ID}>
              {webMcp}
            </script>
          ) : (
            ""
          )}
        </PublicPage>
      );
      return reply
        .code(search && !priceError ? 200 : 400)
        .type("text/html; charset=utf-8")
        .send(html);
    },
  );
};
