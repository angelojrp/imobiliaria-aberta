import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import { Type } from "typebox";
import { hasCriteria } from "../alerts/model.js";
import {
  listPublishedListings,
  neighborhoodNameBySlug,
  type PublicListing,
  type PublicOfferFilters,
} from "../catalog/catalog.js";
import {
  formatOfferPrice,
  formatPrice,
  formatPriceInput,
  isOfferPurpose,
  isPropertyType,
  LOCALITY_QUERY_MAX,
  NEIGHBORHOOD_SLUG_MAX,
  NEIGHBORHOOD_SLUG_PATTERN,
  normalizeSearchText,
  OFFER_PURPOSES,
  type OfferPurpose,
  PROPERTY_TYPE_LABELS,
  PROPERTY_TYPES,
  type PropertyType,
  parsePriceCents,
} from "../catalog/model.js";
import { currentNeighborhoodSlug } from "../catalog/neighborhoods.js";
import type { PublicPhoto } from "../catalog/photos.js";
import type { GlobalCap } from "../contacts/form-guard.js";
import type { Database } from "../db/client.js";
import { type SiteIdentity, type SiteSettings, whatsappUrl } from "../site/settings.js";
import { listPublicTeam, type TeamMember } from "../site/team.js";
import { AlertBlock, type AlertFormState } from "../views/alert-form.js";
import { Icon, type IconName } from "../views/icons.js";
import { photoOgUrl, responsivePhoto } from "../views/images.js";
import { ListingCard, listingUrl, PUBLIC_PHOTO_PREFIX } from "../views/offer-card.js";
import { type PageSlice, Pagination, pageSlice } from "../views/pagination.js";
import { AgentBand, EmptyState, IDENTITY_PREFIX, PublicPage } from "../views/site.js";
import { MemberBand } from "../views/team.js";
import { alertFormState, resolveAlertCriteria } from "./alerts.js";

export interface HomeOptions {
  db: Database;
  site: SiteSettings;
  /** Endereço público do site, para a imagem de compartilhamento (og:image). */
  baseUrl: string;
  /** AUTH_SECRET: carimbo do formulário do alerta (#175). */
  secret: string;
  /** Teto global de alertas por hora (#175). */
  alertCap: GlobalCap;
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
    // Bairro da lista (#176), pelo endereço da página do bairro.
    bairro: Type.Optional(Type.String({ maxLength: NEIGHBORHOOD_SLUG_MAX })),
    // Preço até (#175), como digitado: "450.000" ou "2.500,50".
    preco: Type.Optional(Type.String({ maxLength: 30 })),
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
  /** Endereço do bairro (#176): só os imóveis que mostram esse bairro no anúncio. */
  bairro: string;
  /** Preço até (#175), já normalizado ("450.000"); vazio = sem limite. */
  preco: string;
}

const EMPTY_SEARCH: SearchValues = {
  finalidade: "",
  tipo: "",
  local: "",
  financiamento: "",
  animais: "",
  bairro: "",
  preco: "",
};

/** Imóveis por página: enche as grades de uma, duas e três colunas. */
const PAGE_SIZE = 12;
/** Onde a lista começa: trocar de página não volta ao alto do site. */
const LIST_ID = "lista";

const integer = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

/** Preço da busca como volta no endereço e no campo: "450.000", ou "2.500,50" com centavos. */
function priceQueryValue(cents: number): string {
  return cents % 100 === 0 ? integer.format(cents / 100) : formatPriceInput(cents);
}

/**
 * Confere os filtros. Retorna null se algum não for reconhecido (link antigo ou
 * editado à mão): a página responde 400 com a busca limpa, sem refletir o valor.
 */
function parseSearch(query: Partial<SearchValues>): {
  values: SearchValues;
  filters: PublicOfferFilters;
} | null {
  const finalidade = query.finalidade ?? "";
  const tipo = query.tipo ?? "";
  const local = (query.local ?? "").replace(/\s+/g, " ").trim();
  const financiamento = query.financiamento ?? "";
  const animais = query.animais ?? "";
  const bairro = query.bairro ?? "";
  const typedPrice = (query.preco ?? "").trim();
  const maxPriceCents = typedPrice ? parsePriceCents(typedPrice) : null;
  if (typedPrice && maxPriceCents === null) return null;
  const preco = maxPriceCents === null ? "" : priceQueryValue(maxPriceCents);
  if ((financiamento && financiamento !== "1") || (animais && animais !== "1")) return null;
  if (bairro && !new RegExp(NEIGHBORHOOD_SLUG_PATTERN).test(bairro)) return null;
  const filters: PublicOfferFilters = {};
  if (bairro) filters.neighborhoodSlug = bairro;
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
  return {
    values: { finalidade, tipo, local, financiamento, animais, bairro, preco },
    filters,
  };
}

/** Finalidade como o visitante escolhe na busca. */
const PURPOSE_CHOICES: Record<OfferPurpose, string> = { sale: "Comprar", rent: "Alugar" };
/** Finalidade nos títulos e nos filtros ativos. */
const PURPOSE_PHRASES: Record<OfferPurpose, string> = { sale: "à venda", rent: "para alugar" };
const PURPOSE_CHIPS: Record<OfferPurpose, string> = { sale: "À venda", rent: "Para alugar" };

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
  bairroName: string | undefined,
  pageSuffix: string,
): string {
  const lead = values ? resultsTitle(values, bairroName) + pageSuffix : headline(identity);
  const contact = identity.whatsapp ? " pelo WhatsApp" : "";
  return `${lead}. Veja fotos, preços e fale direto com ${identity.name}${contact}.`;
}

/**
 * "Casas à venda em Centro": o título da busca a partir dos filtros. O bairro
 * da lista (#176) vale sobre o texto digitado.
 */
function resultsTitle(values: SearchValues, bairroName?: string): string {
  const type = isPropertyType(values.tipo) ? TYPE_PLURALS[values.tipo] : "Imóveis";
  const purpose = isOfferPurpose(values.finalidade)
    ? PURPOSE_PHRASES[values.finalidade]
    : "à venda e para alugar";
  const place = bairroName ?? values.local;
  return place ? `${type} ${purpose} em ${place}` : `${type} ${purpose}`;
}

/** Endereço da busca com os valores dados (campos vazios ficam de fora). */
function searchUrl(values: SearchValues, page = 1): string {
  const params = new URLSearchParams();
  if (values.finalidade) params.set("finalidade", values.finalidade);
  if (values.tipo) params.set("tipo", values.tipo);
  if (values.local) params.set("local", values.local);
  if (values.financiamento) params.set("financiamento", values.financiamento);
  if (values.animais) params.set("animais", values.animais);
  if (values.bairro) params.set("bairro", values.bairro);
  if (values.preco) params.set("preco", values.preco);
  if (page > 1) params.set("pagina", String(page));
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

/**
 * Busca (#256). No celular, "Mais filtros" recolhe os campos .more-field; no
 * computador, todos aparecem. Os campos ficam ao lado do <details>, não dentro
 * dele: um <details> fechado esconderia o conteúdo também no computador. Quem
 * os mostra ou esconde é o CSS, pelo atributo open. Filtro novo: mais um .more-field.
 */
function SearchForm({ values }: { values: SearchValues }): JSX.Element {
  const moreActive = Boolean(values.tipo || values.preco || values.financiamento || values.animais);
  return (
    // biome-ignore lint/a11y/useSemanticElements: o @kitajs/html não tipa <search>; role="search" é equivalente.
    <form class="search" method="get" action="/" role="search" aria-label="Buscar imóveis">
      {values.bairro ? <input type="hidden" name="bairro" value={values.bairro} /> : ""}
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
          />
        </div>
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
  bairroName,
}: {
  values: SearchValues;
  bairroName: string | undefined;
}): JSX.Element {
  const chips: { label: string; without: SearchValues }[] = [];
  if (values.bairro && bairroName) {
    chips.push({ label: bairroName, without: { ...values, bairro: "" } });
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
  const maxPrice = values.preco ? parsePriceCents(values.preco) : null;
  if (maxPrice !== null) {
    chips.push({ label: `Até ${formatPrice(maxPrice)}`, without: { ...values, preco: "" } });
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

function OfferGrid({
  offers,
  highlight,
}: {
  offers: PublicListing[];
  highlight?: OfferPurpose | undefined;
}): JSX.Element {
  return (
    <ul class="cards">
      {offers.map((listing, index) => (
        <ListingCard listing={listing} highlight={highlight} eager={index === 0} />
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
 * Foto do topo da home: a capa do corretor ou a foto principal do anúncio mais
 * recente. Só aparece no computador (#256); com loading="lazy", o celular não a baixa.
 */
function HeroMedia({
  identity,
  latest,
}: {
  identity: SiteIdentity;
  latest: PublicListing | undefined;
}): JSX.Element {
  const cover = identity.cover;
  const photo: PublicPhoto | undefined = latest?.photos[0];
  const image = cover
    ? responsivePhoto(
        IDENTITY_PREFIX,
        { storageKey: cover.key, width: cover.width, height: cover.height },
        800,
      )
    : photo
      ? responsivePhoto(PUBLIC_PHOTO_PREFIX, photo, 800)
      : undefined;
  if (!image) return "";
  return (
    <div class="hero-media">
      <img
        src={image.src}
        srcset={image.srcset}
        sizes="(min-width: 880px) 560px, 100vw"
        width={image.width}
        height={image.height}
        alt=""
        loading="lazy"
        fetchpriority="high"
      />
      {!cover && latest ? (
        <a class="hero-tag" href={listingUrl(latest.id)}>
          <b safe>{latest.property.title}</b>
          <span class="t2 num" safe>
            {formatOfferPrice(latest.featured.purpose, latest.featured.priceCents)}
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
}: {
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
        <ContactBand identity={identity} solo={solo} />
      </div>
    );
  }
  return (
    <>
      <section class="hero">
        <div class="wrap hero-grid">
          <HeroMedia identity={identity} latest={offers[0]} />
          <div class="hero-copy">
            <p class="eyebrow" safe>
              {identity.name}
            </p>
            <h1 safe>{headline(identity)}</h1>
            <p class="lead show-wide">Diga o que procura:</p>
            <SearchForm values={EMPTY_SEARCH} />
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
          <OfferGrid offers={list.items} />
          <ListPages list={list} values={EMPTY_SEARCH} />
        </div>
      </section>
      <div class="wrap sec-end">
        <ContactBand identity={identity} solo={solo} />
      </div>
    </>
  );
}

/** Resultados de uma busca, da segunda página em diante da home ou o aviso de filtro inválido. */
function ResultsContent({
  identity,
  values,
  bairroName,
  list,
  filtered,
  invalid,
  alert,
}: {
  identity: SiteIdentity;
  values: SearchValues;
  bairroName: string | undefined;
  list: PageSlice<PublicListing>;
  /** false: todos os imóveis, da segunda página em diante. */
  filtered: boolean;
  invalid: boolean;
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
        <SearchForm values={EMPTY_SEARCH} />
      </div>
    );
  }
  const title = resultsTitle(values, bairroName);
  return (
    <div class="wrap page-body">
      <SearchForm values={values} />
      <div class="results-bar" id={LIST_ID}>
        <div class="stack">
          <h1 safe>{title}</h1>
          <p class="t2" role="status">
            {list.total > 0
              ? resultCount(list.total)
              : "Nenhum imóvel encontrado com esses filtros."}
          </p>
        </div>
        {filtered ? <FilterChips values={values} bairroName={bairroName} /> : ""}
      </div>
      {list.total > 0 ? (
        <>
          <OfferGrid
            offers={list.items}
            highlight={isOfferPurpose(values.finalidade) ? values.finalidade : undefined}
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
      <WhatsappInvite identity={identity} />
    </div>
  );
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
      // Bairro fora da lista (link antigo ou editado): filtro inválido, como os outros.
      const bairroName = search?.values.bairro
        ? await neighborhoodNameBySlug(opts.db, search.values.bairro)
        : undefined;
      if (search?.values.bairro && !bairroName) {
        // Endereço antigo do bairro (#274): a mesma busca, com o atual.
        const current = await currentNeighborhoodSlug(opts.db, search.values.bairro);
        if (current) {
          const query = new URLSearchParams(request.query as Record<string, string>);
          query.set("bairro", current);
          return reply.header("cache-control", "no-cache").redirect(`/?${query}`, 301);
        }
        search = null;
      }
      const values = search?.values ?? EMPTY_SEARCH;
      const filtered = Boolean(
        values.finalidade ||
          values.tipo ||
          values.local ||
          values.financiamento ||
          values.animais ||
          values.bairro ||
          values.preco,
      );
      const [identity, offers] = await Promise.all([
        opts.site.identity(),
        search ? listPublishedListings(opts.db, search.filters) : [],
      ]);

      // Página além da última (o imóvel saiu do ar, link antigo): leva à última que existe.
      const asked = Number((search && request.query.pagina) || 1);
      const list = pageSlice(offers, asked, PAGE_SIZE);
      if (asked > list.page) return reply.redirect(searchUrl(values, list.page), 302);

      // Busca sem resultado (#175): o bloco do alerta, com os critérios dela. Só
      // com algum critério do alerta e com o e-mail de envio, sem o qual ninguém confirmaria.
      // Financiamento e animais não são critérios do alerta (ADR-011): com eles
      // marcados, o alerta avisaria de imóveis que a busca recusa, então não aparece.
      let alert: AlertFormState | null = null;
      if (
        search &&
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
          bairro: values.bairro,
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
                  fields,
                  resolved.labels,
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

      // Cada página tem título, descrição e endereço canônico próprios. O mapa
      // do site continua com a primeira: as outras são achadas pelos links.
      const asResults = search !== null && (filtered || list.page > 1);
      const pageSuffix = list.page > 1 ? `, página ${list.page}` : "";

      const content =
        !search || asResults ? (
          <ResultsContent
            identity={identity}
            values={values}
            bairroName={bairroName}
            list={list}
            filtered={filtered}
            invalid={!search}
            alert={alert}
          />
        ) : (
          <HomeContent identity={identity} offers={offers} list={list} solo={solo} />
        );

      const html = await (
        <PublicPage
          identity={identity}
          title={
            asResults
              ? `${resultsTitle(values, bairroName)}${pageSuffix} · ${identity.name}`
              : identity.name
          }
          current="imoveis"
          meta={{
            description: homeDescription(
              identity,
              asResults ? values : undefined,
              bairroName,
              pageSuffix,
            ),
            siteName: identity.name,
            canonical: new URL(searchUrl(values, list.page), opts.baseUrl).href,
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
        </PublicPage>
      );
      return reply
        .code(search ? 200 : 400)
        .type("text/html; charset=utf-8")
        .send(html);
    },
  );
};
