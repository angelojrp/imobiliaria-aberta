import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import type { FastifyReply } from "fastify";
import { Type } from "typebox";
import { dateToBrasilia } from "../../agenda/model.js";
import {
  canManageProperty,
  findPropertyOwnership,
  isScoped,
  managedPropertiesFilter,
} from "../../catalog/access.js";
import {
  type AttributeWithValue,
  addOffer,
  attributesOfProperty,
  createListing,
  DuplicatePurposeError,
  findOffer,
  findProperty,
  listProperties,
  type PropertyWithOffers,
  propertyLocation,
  publishOffer,
  saveAttributeValues,
  setOfferAvailability,
  setResponsibleMember,
  updateOfferPrice,
  updateOfferTerms,
  updateProperty,
  withdrawOffer,
} from "../../catalog/catalog.js";
import {
  AttributeValuesBody,
  attributeFieldName,
  type FieldErrors,
  type FormValues,
  NewListingBody,
  NewOfferBody,
  OfferPriceBody,
  OfferTermsBody,
  PropertyBody,
  parseAttributeValues,
  parseOffer,
  parsePrice,
  parseProperty,
  parseTerms,
} from "../../catalog/forms.js";
import {
  COMMON_CONDITIONS,
  CONDITION_LABELS,
  conditionsFor,
  formatOfferPrice,
  formatPostalCode,
  formatPrice,
  formatPriceInput,
  monthlyCosts,
  OFFER_PURPOSE_LABELS,
  OFFER_PURPOSES,
  OFFER_STATUS_LABELS,
  type OfferStatus,
  PROPERTY_TYPE_LABELS,
  publicLocation,
  RENT_CONDITIONS,
  SALE_CONDITIONS,
  trimDecimal,
} from "../../catalog/model.js";
import {
  findNeighborhood,
  legacyNeighborhoodOf,
  linkLegacyNeighborhoods,
  listNeighborhoods,
} from "../../catalog/neighborhoods.js";
import { listPhotos, type Photo, photoSummaries } from "../../catalog/photos.js";
import {
  cityLabel,
  findCity,
  listCities,
  listStates,
  parseCityCode,
} from "../../catalog/places.js";
import type { Database } from "../../db/client.js";
import type { Role } from "../../db/schema.js";
import type { MediaStorage } from "../../media/storage.js";
import { findOwner, type OwnerRecord } from "../../owners/owners.js";
import { type ReportLinkState, readReportLink, reportUrl } from "../../owners/report.js";
import type { SiteSettings } from "../../site/settings.js";
import { listTeam } from "../../site/team.js";
import {
  AttributeValueFields,
  characteristicsText,
  LocationLine,
  OfferFields,
  type PlaceOptions,
  PriceInput,
  PropertyFields,
  TermsFields,
} from "../../views/catalog.js";
import { ActionButton, CsrfField, formatDate, Notice, Section } from "../../views/forms.js";
import { Icon } from "../../views/icons.js";
import { photoVariantUrl } from "../../views/images.js";
import { OwnerSection, ownerFormValues } from "../../views/owner.js";
import { Chip, PanelHead, PanelPage, type PanelShell, panelShell } from "../../views/panel.js";
import { assetUrl } from "../assets.js";
import { catalogActorOf, denyBroker, panelOf } from "./context.js";
import { COPY_SCRIPT } from "./google.js";
import { ownerRoutes } from "./owner.js";
import { PHOTO_NOTICES, PHOTO_SCRIPTS, PhotosSection, photoRoutes } from "./photos.js";
import { printRoutes } from "./print.js";
import { shareRoutes } from "./share.js";

const FICHA_UNAVAILABLE =
  "Publique a oferta e confirme que está disponível antes de imprimir a ficha: o QR Code só abre um anúncio que está no ar.";

/** Avisos depois de cada ação; a URL só carrega o código, nunca o texto. */
const NOTICES: Record<string, string> = {
  "imovel-criado": "Imóvel cadastrado. A oferta está em rascunho: publique quando quiser.",
  captacao:
    "Imóvel criado em rascunho, com o proprietário do pedido. Confira os dados e acrescente a oferta com o preço para publicar.",
  "imovel-salvo": "Dados do imóvel salvos.",
  "oferta-criada": "Oferta criada em rascunho.",
  "preco-salvo": "Preço salvo.",
  "custos-salvos": "Custos e condições salvos.",
  "oferta-publicada": "Oferta publicada. Ela já aparece no site.",
  "oferta-retirada": "Oferta retirada do site. Ela continua aqui e pode ser publicada de novo.",
  "ja-publicada": "A oferta já estava publicada.",
  "nao-publicada": "A oferta não estava publicada.",
  "disponibilidade-confirmada": "Disponibilidade confirmada.",
  "oferta-indisponivel": "Oferta marcada como indisponível. Ela não aparece no site.",
  "campos-salvos": "Campos adicionais salvos.",
  "responsavel-salvo": "Corretor responsável salvo.",
  "proprietario-salvo": "Dados do proprietário salvos.",
  "proprietario-apagado": "Dados do proprietário apagados.",
  "proprietario-sem-dados": "Este imóvel não tem dados de proprietário gravados.",
  "relatorio-gerado": "Link do relatório gerado. Ele vale por 30 dias.",
  "relatorio-revogado": "Link do relatório revogado. Ele não abre mais.",
  "nao-encontrado": "Item não encontrado.",
  "ficha-indisponivel": FICHA_UNAVAILABLE,
  "divulgar-indisponivel":
    "Publique uma oferta e confirme que está disponível antes de divulgar: o link e as imagens levam a um anúncio que está no ar.",
  ...PHOTO_NOTICES,
};

/** Aviso no topo: de sucesso (verde) ou, nos textos de erro, um alerta de correção. */
function FormAlert({ message }: { message: string | undefined }): JSX.Element {
  if (!message) return "";
  if (!ERROR_MESSAGES.has(message)) return <Notice message={message} />;
  return (
    <div class="alert alert-err" role="alert">
      <Icon name="x-circle" />
      <span safe>{message}</span>
    </div>
  );
}

const FORM_ERROR = "Confira os campos destacados.";
const FORM_ERROR_PHOTOS = "Confira as fotos enviadas.";
const INVALID_FORM = "Não foi possível ler o formulário. Confira os dados e tente de novo.";
const ERROR_MESSAGES = new Set<string>([
  FORM_ERROR,
  FORM_ERROR_PHOTOS,
  INVALID_FORM,
  FICHA_UNAVAILABLE,
]);

const NoticeQuery = Type.Object(
  { aviso: Type.Optional(Type.String({ maxLength: 40 })) },
  { additionalProperties: false },
);

const PropertyParams = Type.Object(
  { id: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);

const OfferParams = Type.Object(
  { id: Type.String({ format: "uuid" }), offerId: Type.String({ format: "uuid" }) },
  { additionalProperties: false },
);

const ResponsibleBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    memberId: Type.Union([Type.Literal(""), Type.String({ format: "uuid" })]),
  },
  { additionalProperties: false },
);

const CsrfBody = Type.Object(
  { _csrf: Type.Optional(Type.String({ maxLength: 200 })) },
  { additionalProperties: false },
);

/** Confirmação da disponibilidade; `voltar=inicio` volta à lista de pendências do Início (#156). */
const AvailabilityBody = Type.Object(
  {
    _csrf: Type.Optional(Type.String({ maxLength: 200 })),
    voltar: Type.Optional(Type.Literal("inicio")),
  },
  { additionalProperties: false },
);

/** Só os campos de texto conhecidos, para repreencher o formulário depois de um erro. */
function formValues(body: unknown, fields: readonly string[]): FormValues {
  const values: FormValues = {};
  if (typeof body !== "object" || body === null) return values;
  for (const field of fields) {
    const value = (body as Record<string, unknown>)[field];
    if (typeof value === "string") values[field] = value.slice(0, 5000);
  }
  return values;
}

const PROPERTY_FIELDS = [
  "type",
  "subtype",
  "title",
  "description",
  "seoTitle",
  "seoDescription",
  "bedrooms",
  "bathrooms",
  "parkingSpaces",
  "builtArea",
  "landArea",
  "state",
  "cityCode",
  "neighborhoodId",
  "reference",
  "postalCode",
  "latitude",
  "longitude",
  "locationPrecision",
  "videoUrl",
  "tourUrl",
] as const;
const OFFER_FIELDS = [
  "purpose",
  "price",
  "condoFee",
  "iptu",
  "iptuPeriod",
  ...SALE_CONDITIONS,
  ...RENT_CONDITIONS,
  ...COMMON_CONDITIONS,
] as const;

/** Valores do formulário de custos e condições da oferta gravada (#153). */
function termsValues(offer: PropertyWithOffers["offers"][number]): FormValues {
  const values: FormValues = {
    condoFee: offer.condoFeeCents === null ? "" : formatPriceInput(offer.condoFeeCents),
    iptu: offer.iptuCents === null ? "" : formatPriceInput(offer.iptuCents),
    iptuPeriod: offer.iptuPeriod,
  };
  for (const condition of conditionsFor(offer.purpose)) {
    if (offer[condition]) values[condition] = "1";
  }
  return values;
}

/** Resumo dos custos e das condições gravadas, para a lista de ofertas do painel. */
function termsSummary(offer: PropertyWithOffers["offers"][number]): string {
  const parts: string[] = [];
  const costs = monthlyCosts(offer);
  if (costs?.condoFeeCents != null)
    parts.push(`Condomínio ${formatPrice(costs.condoFeeCents)}/mês`);
  if (costs?.iptuMonthlyCents != null)
    parts.push(`IPTU ${formatPrice(costs.iptuMonthlyCents)}/mês`);
  if (costs?.monthlyTotalCents != null)
    parts.push(`Total ${formatPrice(costs.monthlyTotalCents)}/mês`);
  for (const condition of conditionsFor(offer.purpose)) {
    if (offer[condition]) parts.push(CONDITION_LABELS[condition]);
  }
  return parts.join(" · ");
}

const numberValue = (value: number | null) => (value === null ? "" : String(value));
/** Área no formulário com vírgula decimal: 120.5 → "120,5". */
const areaValue = (value: number | null) => numberValue(value).replace(".", ",");

/**
 * Valores do formulário do imóvel gravado. O município ainda por confirmar
 * (#163) começa na UF padrão do site, sem município escolhido.
 */
function propertyValues(property: PropertyWithOffers, defaultState?: string): FormValues {
  return {
    type: property.type,
    subtype: property.subtype ?? "",
    title: property.title,
    description: property.description,
    seoTitle: property.seoTitle,
    seoDescription: property.seoDescription,
    bedrooms: numberValue(property.bedrooms),
    bathrooms: numberValue(property.bathrooms),
    parkingSpaces: numberValue(property.parkingSpaces),
    builtArea: areaValue(property.builtArea),
    landArea: areaValue(property.landArea),
    state: property.place?.stateCode ?? defaultState ?? "",
    cityCode: property.place ? String(property.place.ibgeCode) : "",
    neighborhoodId: property.neighborhoodId ?? "",
    // Texto digitado antes da lista de bairros (#176), ainda não ligado.
    legacyNeighborhood: property.neighborhoodId ? "" : property.neighborhood,
    reference: property.reference,
    postalCode: property.postalCode ? formatPostalCode(property.postalCode) : "",
    latitude: property.latitude === null ? "" : trimDecimal(property.latitude),
    longitude: property.longitude === null ? "" : trimDecimal(property.longitude),
    locationPrecision: property.locationPrecision,
    videoUrl: property.videoUrl ?? "",
    tourUrl: property.tourUrl ?? "",
  };
}

function attributeFormValues(attributes: readonly AttributeWithValue[]): FormValues {
  const values: FormValues = {};
  for (const attribute of attributes) {
    values[attributeFieldName(attribute.id)] =
      attribute.value === null ? "" : String(attribute.value);
  }
  return values;
}

/** Estado de um formulário da página do imóvel que voltou com erro. */
interface PropertyPageState {
  attributes?: { values: FormValues; errors: FieldErrors };
  notice?: string | undefined;
  property?: { values: FormValues; errors: FieldErrors };
  newOffer?: { values: FormValues; errors: FieldErrors };
  price?: { offerId: string; values: FormValues; errors: FieldErrors };
  terms?: { offerId: string; values: FormValues; errors: FieldErrors };
  /** Mensagens do envio de fotos que falhou. */
  photoErrors?: string[];
  /** Formulário do proprietário (#171) que voltou com erro. */
  owner?: { values: FormValues; errors: FieldErrors };
}

/** Avisos que ficam dentro da aba do proprietário, e não no topo da página. */
const OWNER_NOTICES = new Set<string>([
  "Dados do proprietário salvos.",
  "Dados do proprietário apagados.",
  "Este imóvel não tem dados de proprietário gravados.",
  "Link do relatório gerado. Ele vale por 30 dias.",
  "Link do relatório revogado. Ele não abre mais.",
]);

/** Filtros da lista de imóveis por situação das ofertas. */
const LIST_FILTERS = {
  todos: { label: "Todos", match: () => true },
  publicadas: {
    label: "Publicadas",
    match: (p: PropertyWithOffers) => p.offers.some((o) => o.status === "published"),
  },
  rascunhos: {
    label: "Rascunhos",
    // O imóvel da captação (#210) nasce sem oferta: também é um rascunho.
    match: (p: PropertyWithOffers) =>
      p.offers.length === 0 || p.offers.some((o) => o.status === "draft"),
  },
  retiradas: {
    label: "Retiradas",
    match: (p: PropertyWithOffers) => p.offers.some((o) => o.status === "withdrawn"),
  },
  indisponiveis: {
    label: "Indisponíveis",
    match: (p: PropertyWithOffers) => p.offers.some((o) => !o.available),
  },
} as const;
type ListFilter = keyof typeof LIST_FILTERS;
const LIST_FILTER_KEYS = Object.keys(LIST_FILTERS) as ListFilter[];
const isListFilter = (value: string | undefined): value is ListFilter =>
  value !== undefined && value in LIST_FILTERS;

const CitiesQuery = Type.Object(
  { uf: Type.String({ pattern: "^[A-Z]{2}$" }) },
  { additionalProperties: false },
);

const CitiesResponse = Type.Array(
  Type.Object({ code: Type.Integer(), name: Type.String() }, { additionalProperties: false }),
);

/** Lista de municípios que muda com a UF e busca (#163), melhoria progressiva. */
const CITY_SCRIPTS = ["/assets/municipios.js"];

/** Aviso do imóvel cujo município antigo não casou com a lista do IBGE (#163). */
const CONFIRM_CITY = "Confirme o município";

function ConfirmCityChip(): JSX.Element {
  return (
    <Chip tone="warn" icon="alert">
      {CONFIRM_CITY}
    </Chip>
  );
}

const ListQuery = Type.Object(
  {
    aviso: Type.Optional(Type.String({ maxLength: 40 })),
    situacao: Type.Optional(Type.String({ maxLength: 20 })),
  },
  { additionalProperties: false },
);

/** Situação da oferta com ícone e texto. */
function OfferStatusChip({ status }: { status: OfferStatus }): JSX.Element {
  if (status === "published") {
    return (
      <Chip tone="ok" icon="check">
        <span safe>{OFFER_STATUS_LABELS[status]}</span>
      </Chip>
    );
  }
  if (status === "draft") {
    return (
      <Chip tone="line" icon="edit">
        <span safe>{OFFER_STATUS_LABELS[status]}</span>
      </Chip>
    );
  }
  return (
    <Chip tone="neutral" icon="eye-off">
      <span safe>{OFFER_STATUS_LABELS[status]}</span>
    </Chip>
  );
}

/** Disponibilidade com ícone e texto. */
function AvailabilityChip({ available }: { available: boolean }): JSX.Element {
  return available ? (
    <Chip tone="ok" icon="check-circle">
      Disponível
    </Chip>
  ) : (
    <Chip tone="warn" icon="clock">
      Indisponível
    </Chip>
  );
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Id do imóvel na URL, lido antes da validação do schema: "absent" se a rota
 * não leva o imóvel, "invalid" se leva um valor fora do formato de UUID.
 */
function propertyIdOf(params: unknown): string | "absent" | "invalid" {
  const id = (params as { id?: unknown } | undefined)?.id;
  if (id === undefined) return "absent";
  return typeof id === "string" && UUID_PATTERN.test(id) ? id : "invalid";
}

export interface CatalogOptions {
  db: Database;
  site: SiteSettings;
  storage: MediaStorage;
  /** Endereço público do site (BASE_URL), para o QR Code da placa. */
  baseUrl?: string;
  /** AUTH_SECRET: cifra a chave do link do relatório ao proprietário (#177). */
  secret: string;
}

/**
 * Cadastro do catálogo no painel (/painel/imoveis): imóveis, ofertas de venda e
 * aluguel, publicação e retirada. Dono e assistente mantêm todos os imóveis; o
 * corretor, só os que canManageProperty libera (ADR-003, #139).
 */
export const catalogRoutes: FastifyPluginAsyncTypebox<CatalogOptions> = async (
  app,
  { db, site, storage, baseUrl = "", secret },
) => {
  const siteName = async () => (await site.identity()).name;
  const defaultState = async () => (await site.identity()).defaultState;

  /** UFs, os municípios da UF do formulário (#163) e os bairros da lista (#176). */
  const placesFor = async (values: FormValues): Promise<PlaceOptions> => {
    const [states, cities, neighborhoods] = await Promise.all([
      listStates(db),
      listCities(db, values.state ?? ""),
      listNeighborhoods(db),
    ]);
    return { states, cities, neighborhoods };
  };

  /** Município do código enviado, lido do banco; undefined se não estiver na lista. */
  const cityOf = (values: FormValues) => findCity(db, parseCityCode(values.cityCode));
  /** Bairro do id enviado, lido do banco; undefined se não estiver na lista (#176). */
  const neighborhoodOf = (values: FormValues) => {
    const id = (values.neighborhoodId ?? "").trim();
    return UUID_PATTERN.test(id) ? findNeighborhood(db, id) : Promise.resolve(undefined);
  };
  const base = "/painel/imoveis";
  const propertyUrl = (id: string, aviso?: keyof typeof NOTICES) =>
    `${base}/${id}${aviso ? `?aviso=${aviso}` : ""}`;

  const send = (reply: FastifyReply, html: JSX.Element) =>
    reply.type("text/html; charset=utf-8").send(html);

  /**
   * Imóvel que o ator não mantém, ou que não existe, para quem só vê parte do
   * catálogo: 404, a mesma resposta nos dois casos, sem revelar que ele existe.
   */
  const hiddenProperty = async (reply: FastifyReply) => {
    const shell = panelShell(reply.request, reply, await siteName());
    const html = await (
      <PanelPage shell={shell} title="Imóvel não encontrado" current="imoveis">
        <PanelHead title="Imóvel não encontrado" back={{ href: base, label: "Imóveis" }} />
        <p>Este imóvel não existe ou não está entre os seus.</p>
      </PanelPage>
    );
    return reply.code(404).type("text/html; charset=utf-8").send(html);
  };

  // Checagem única do imóvel (#139), antes de ler o corpo: vale para toda rota
  // com :id deste plugin e dos registrados depois dele (ofertas, campos
  // adicionais, responsável e fotos, inclusive os arquivos). O dono e o
  // assistente seguem para a rota, que trata o imóvel inexistente como antes.
  //
  // Falha fechado: um :id fora do formato (com espaço no fim, por exemplo) não
  // pula a checagem. As rotas POST usam attachValidation e mostrariam a página
  // do imóvel com esse id, e uma colação PAD SPACE ainda acharia o imóvel.
  app.addHook("onRequest", async (request, reply) => {
    const id = propertyIdOf(request.params);
    if (id === "absent") return;
    const actor = catalogActorOf(request);
    if (!isScoped(actor)) return;
    if (id === "invalid") return hiddenProperty(reply);
    const property = await findPropertyOwnership(db, id);
    if (property && canManageProperty(actor, property)) return;
    request.log.info("catálogo: imóvel fora do escopo do corretor");
    return hiddenProperty(reply);
  });

  // ── Lista ──────────────────────────────────────────────────────────────────

  app.get("/", { schema: { querystring: ListQuery } }, async (request, reply) => {
    const actor = catalogActorOf(request);
    const isOwner = actor.role === "owner";
    const [list, name, photos] = await Promise.all([
      listProperties(db, managedPropertiesFilter(actor)),
      siteName(),
      photoSummaries(db),
    ]);
    const notice = request.query.aviso ? NOTICES[request.query.aviso] : undefined;
    const filter = isListFilter(request.query.situacao) ? request.query.situacao : "todos";
    const shown = list.filter((property) => LIST_FILTERS[filter].match(property));
    const shell = panelShell(request, reply, name);
    const html = (
      <PanelPage shell={shell} title="Imóveis" current="imoveis">
        <PanelHead title="Imóveis">
          <a class="btn btn-primary" href={`${base}/novo`}>
            <Icon name="plus" />
            Cadastrar imóvel
          </a>
        </PanelHead>
        <Notice message={notice} />
        {list.length === 0 ? (
          <div class="empty">
            <span class="ic">
              <Icon name="house" size={28} />
            </span>
            <h2>
              {isScoped(actor) ? "Nenhum imóvel seu ainda." : "Nenhum imóvel cadastrado ainda."}
            </h2>
            <p>
              Comece pelo que você mais quer anunciar. Dá para salvar como rascunho e publicar
              depois.
            </p>
            <a class="btn btn-primary" href={`${base}/novo`}>
              <Icon name="plus" />
              Cadastrar imóvel
            </a>
          </div>
        ) : (
          <>
            <nav class="tabs" aria-label="Filtrar por situação">
              {LIST_FILTER_KEYS.map((key) => {
                const total = list.filter((property) => LIST_FILTERS[key].match(property)).length;
                const href = key === "todos" ? base : `${base}?situacao=${key}`;
                return key === filter ? (
                  <a class="tab" href={href} aria-current="page">
                    <span>{LIST_FILTERS[key].label}</span>
                    <span class="n" safe>
                      {String(total)}
                    </span>
                  </a>
                ) : (
                  <a class="tab" href={href}>
                    <span>{LIST_FILTERS[key].label}</span>
                    <span class="n" safe>
                      {String(total)}
                    </span>
                  </a>
                );
              })}
            </nav>
            {shown.length === 0 ? (
              <p class="t2">Nenhum imóvel nesta situação.</p>
            ) : (
              <ul class="box prop-list">
                {shown.map((property) => {
                  const summary = photos.get(property.id);
                  const main = summary?.main;
                  return (
                    <li class="prop-row">
                      <div class="th">
                        {main ? (
                          <img
                            src={photoVariantUrl(`${base}/${property.id}/fotos`, main, "160")}
                            width="88"
                            height="66"
                            alt=""
                            loading="lazy"
                          />
                        ) : (
                          <span class="th-empty">
                            <Icon name="photo" />
                          </span>
                        )}
                      </div>
                      <div class="stack prop-info">
                        <div class="stack prop-name">
                          <a class="prop-title" href={propertyUrl(property.id)} safe>
                            {property.title}
                          </a>
                          <span class="small t2" safe>
                            {[
                              PROPERTY_TYPE_LABELS[property.type],
                              property.place ? cityLabel(property.place) : property.city,
                              summary
                                ? `${summary.count} ${summary.count === 1 ? "foto" : "fotos"}`
                                : "sem fotos",
                              `alterado em ${formatDate(property.updatedAt)}`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </div>
                        {property.place ? "" : <ConfirmCityChip />}
                        {property.offers.length === 0 ? (
                          <span class="small t2">Rascunho sem oferta: falta o preço.</span>
                        ) : (
                          ""
                        )}
                        <ul class="offer-lines">
                          {property.offers.map((offer) => (
                            <li class="row">
                              <b class="small" safe>
                                {OFFER_PURPOSE_LABELS[offer.purpose]}
                              </b>
                              <span class="small num" safe>
                                {formatOfferPrice(offer.purpose, offer.priceCents)}
                              </span>
                              <OfferStatusChip status={offer.status} />
                              <AvailabilityChip available={offer.available} />
                              <span class="xs muted">
                                {offer.availabilityCheckedAt
                                  ? `confirmada em ${formatDate(offer.availabilityCheckedAt)}`
                                  : "disponibilidade nunca confirmada"}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div class="acts">
                        <a class="btn btn-secondary btn-sm" href={propertyUrl(property.id)}>
                          <Icon name="edit" size={18} />
                          Editar
                        </a>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
        {isOwner ? (
          <p class="small">
            <a href={`${base}/campos`}>Campos adicionais por tipo</a> ·{" "}
            <a href={`${base}/bairros`}>Bairros e localidades</a>
          </p>
        ) : (
          ""
        )}
      </PanelPage>
    );
    return send(reply, await html);
  });

  // ── Cadastro ───────────────────────────────────────────────────────────────

  const newPage = async (
    shell: PanelShell,
    values: FormValues,
    errors: FieldErrors,
    notice?: string,
  ) => (
    <PanelPage shell={shell} title="Cadastrar imóvel" current="imoveis" scripts={CITY_SCRIPTS}>
      <PanelHead title="Cadastrar imóvel" back={{ href: base, label: "Imóveis" }} />
      <FormAlert message={notice} />
      <form method="post" action={base} class="box pn-form">
        <CsrfField token={shell.csrf} />
        <PropertyFields values={values} errors={errors} places={await placesFor(values)} />
        <fieldset>
          <legend>Oferta</legend>
          <OfferFields values={values} errors={errors} />
        </fieldset>
        <p class="hint">A oferta fica em rascunho até você publicá-la na página do imóvel.</p>
        <button type="submit" class="btn btn-primary">
          Salvar
        </button>
      </form>
    </PanelPage>
  );

  const shellOf = async (reply: FastifyReply) => panelShell(reply.request, reply, await siteName());

  app.get("/novo", async (_request, reply) => {
    const state = await defaultState();
    return send(reply, await newPage(await shellOf(reply), state ? { state } : {}, {}));
  });

  // Municípios de uma UF para assets/municipios.js (#163): a lista é pública
  // (IBGE), mas a rota fica no painel, que é quem a usa.
  app.get(
    "/municipios",
    { schema: { querystring: CitiesQuery, response: { 200: CitiesResponse } } },
    async (request, reply) => {
      const list = await listCities(db, request.query.uf);
      return reply
        .header("cache-control", "private, max-age=86400")
        .send(list.map((city) => ({ code: city.ibgeCode, name: city.name })));
    },
  );

  app.post(
    "/",
    { schema: { body: NewListingBody }, attachValidation: true },
    async (request, reply) => {
      const values = formValues(request.body, [...PROPERTY_FIELDS, ...OFFER_FIELDS]);
      if (request.validationError) {
        return send(reply.code(400), await newPage(await shellOf(reply), values, {}, INVALID_FORM));
      }
      // "Atualizar municípios" sem JavaScript: só remonta a tela com a lista da UF.
      if (request.body.acao === "municipios") {
        return send(reply, await newPage(await shellOf(reply), values, {}));
      }
      const property = parseProperty(values, await cityOf(values), await neighborhoodOf(values));
      const offer = parseOffer(values);
      if (!property.ok || !offer.ok) {
        const errors = {
          ...(property.ok ? {} : property.errors),
          ...(offer.ok ? {} : offer.errors),
        };
        return send(
          reply.code(400),
          await newPage(await shellOf(reply), values, errors, FORM_ERROR),
        );
      }
      // Quem cadastra fica registrado; o corretor também vira o responsável (#139).
      const { user, memberId } = panelOf(request);
      const id = await createListing(db, property.value, offer.value, {
        userId: user.id,
        responsibleMemberId: user.role === "broker" ? memberId : null,
      });
      request.log.info({ purpose: offer.value.purpose }, "catálogo: imóvel cadastrado");
      return reply.redirect(propertyUrl(id, "imovel-criado"), 303);
    },
  );

  // ── Página do imóvel ───────────────────────────────────────────────────────

  const propertyPage = async (
    shell: PanelShell,
    property: PropertyWithOffers,
    attributes: AttributeWithValue[],
    role: Role,
    photos: Photo[],
    owner: OwnerRecord | null,
    report: ReportLinkState,
    state: PropertyPageState,
  ) => {
    const csrf = shell.csrf;
    const isOwner = role === "owner";
    const team = await listTeam(db);
    const responsible = team.find((member) => member.id === property.responsibleMemberId);
    // O corretor não troca o responsável (#139): só vê quem é.
    const responsibleText = responsible
      ? `Responsável: ${responsible.name}.`
      : "Sem corretor responsável.";
    const attributeForm = state.attributes ?? {
      values: attributeFormValues(attributes),
      errors: {},
    };
    const action = propertyUrl(property.id);
    const missing = OFFER_PURPOSES.filter(
      (purpose) => !property.offers.some((offer) => offer.purpose === purpose),
    );
    const propertyForm = state.property ?? {
      values: propertyValues(property, await defaultState()),
      errors: {},
    };
    const location = propertyLocation(property);
    const newOffer = state.newOffer ?? { values: {}, errors: {} };
    const ownerForm = state.owner ?? { values: ownerFormValues(owner), errors: {} };
    // O aviso do proprietário aparece dentro da aba dele, onde o corretor está olhando.
    const ownerAlert =
      state.owner || (state.notice !== undefined && OWNER_NOTICES.has(state.notice))
        ? state.notice
        : undefined;
    return (
      <PanelPage
        shell={shell}
        title={property.title}
        current="imoveis"
        scripts={[...PHOTO_SCRIPTS, ...CITY_SCRIPTS, assetUrl(COPY_SCRIPT)]}
      >
        <PanelHead title={property.title} back={{ href: base, label: "Imóveis" }}>
          {property.offers.some((offer) => offer.status === "published" && offer.available) ? (
            <a class="btn btn-secondary btn-sm" href={`/imoveis/${property.id}`}>
              <Icon name="external" size={18} />
              Ver anúncio
            </a>
          ) : (
            ""
          )}
        </PanelHead>
        <nav class="anchor-nav" aria-label="Seções do imóvel">
          <a href="#ofertas">Ofertas</a>
          <a href="#responsavel">Responsável</a>
          <a href="#fotos">Fotos</a>
          <a href="#dados">Dados</a>
          <a href="#campos">Campos adicionais</a>
          <a href="#proprietario">Proprietário</a>
          {property.offers.some((offer) => offer.status === "published" && offer.available) ? (
            <a href={`${base}/${property.id}/divulgar`}>Divulgar</a>
          ) : (
            ""
          )}
        </nav>
        <FormAlert message={ownerAlert === undefined ? state.notice : undefined} />
        {property.place ? (
          ""
        ) : (
          <div class="alert alert-warn" role="status" data-confirm-city>
            <Icon name="alert" />
            <span>
              <strong>{CONFIRM_CITY}.</strong>{" "}
              {property.city ? (
                <span safe>
                  {`O município “${property.city}” não foi encontrado na lista do IBGE. Escolha a UF e o município em `}
                </span>
              ) : (
                "Escolha a UF e o município em "
              )}
              <a href="#dados">Dados do imóvel</a>. Enquanto isso, o anúncio continua no site.
            </span>
          </div>
        )}

        <Section title="Ofertas" id="ofertas">
          {property.offers.length === 0 ? (
            <p class="t2">Este imóvel ainda não tem oferta. Acrescente uma, com o preço.</p>
          ) : (
            ""
          )}
          {property.offers.map((offer) => {
            const price =
              state.price?.offerId === offer.id
                ? state.price
                : { values: { price: formatPriceInput(offer.priceCents) }, errors: {} };
            const terms =
              state.terms?.offerId === offer.id
                ? state.terms
                : { values: termsValues(offer), errors: {} };
            const summary = termsSummary(offer);
            const offerUrl = `${action}/ofertas/${offer.id}`;
            return (
              <article class="offer">
                <div class="offer-h">
                  <h3 safe>
                    {`${OFFER_PURPOSE_LABELS[offer.purpose]} · ${formatOfferPrice(offer.purpose, offer.priceCents)}`}
                  </h3>
                  <div class="row">
                    <OfferStatusChip status={offer.status} />
                    <AvailabilityChip available={offer.available} />
                  </div>
                </div>
                <p class="small t2">
                  Situação: <strong safe>{OFFER_STATUS_LABELS[offer.status]}</strong>
                  {offer.status === "published" ? (
                    <>
                      {" "}
                      desde <span safe>{formatDate(offer.publishedAt)}</span>
                    </>
                  ) : (
                    ""
                  )}
                </p>
                <p class="small t2">
                  Disponibilidade:{" "}
                  <strong>{offer.available ? "Disponível" : "Indisponível"}</strong>
                  {" · "}
                  {offer.availabilityCheckedAt ? (
                    <>
                      última confirmação em{" "}
                      <span safe>{formatDate(offer.availabilityCheckedAt)}</span>
                    </>
                  ) : (
                    "nunca confirmada"
                  )}
                </p>
                <div class="row offer-acts">
                  <ActionButton
                    action={`${offerUrl}/disponivel`}
                    csrf={csrf}
                    label="Confirmar disponibilidade"
                  />
                  {offer.available ? (
                    <ActionButton
                      action={`${offerUrl}/indisponivel`}
                      csrf={csrf}
                      label="Marcar como indisponível"
                    />
                  ) : (
                    ""
                  )}
                  {offer.status === "published" && offer.available ? (
                    <>
                      <a
                        class="btn btn-secondary btn-sm"
                        href={`${base}/${property.id}/divulgar?finalidade=${offer.purpose}`}
                      >
                        Divulgar nas redes
                      </a>
                      <a class="btn btn-secondary btn-sm" href={`${offerUrl}/ficha`}>
                        Imprimir ficha
                      </a>
                      <a class="btn btn-secondary btn-sm" href={`${offerUrl}/qr.png`}>
                        Baixar QR Code (PNG)
                      </a>
                      <a class="btn btn-secondary btn-sm" href={`${offerUrl}/qr.svg`}>
                        Baixar QR Code (SVG)
                      </a>
                    </>
                  ) : (
                    ""
                  )}
                  {offer.status === "published" ? (
                    <ActionButton
                      action={`${offerUrl}/retirar`}
                      csrf={csrf}
                      label="Retirar do site"
                    />
                  ) : (
                    <ActionButton
                      action={`${offerUrl}/publicar`}
                      csrf={csrf}
                      label="Publicar no site"
                      variant="primary"
                    />
                  )}
                </div>
                <form method="post" action={`${offerUrl}/preco`} class="price-form">
                  <CsrfField token={csrf} />
                  <PriceInput values={price.values} errors={price.errors} />
                  <button type="submit" class="btn btn-secondary btn-sm">
                    Salvar preço
                  </button>
                </form>
                <details class="terms" open={Boolean(state.terms?.offerId === offer.id)}>
                  <summary>Custos e condições</summary>
                  <p class="small t2" data-terms-summary safe>
                    {summary || "Nenhum custo ou condição informado."}
                  </p>
                  <form method="post" action={`${offerUrl}/custos`} class="pn-form">
                    <CsrfField token={csrf} />
                    <TermsFields
                      values={terms.values}
                      errors={terms.errors}
                      purposes={[offer.purpose]}
                    />
                    <button type="submit" class="btn btn-secondary btn-sm">
                      Salvar custos e condições
                    </button>
                  </form>
                </details>
              </article>
            );
          })}
          {missing.length > 0 ? (
            <form method="post" action={`${action}/ofertas`} class="offer pn-form">
              <h3>Nova oferta</h3>
              <CsrfField token={csrf} />
              <OfferFields values={newOffer.values} errors={newOffer.errors} purposes={missing} />
              <button type="submit" class="btn btn-secondary">
                Criar oferta
              </button>
            </form>
          ) : (
            ""
          )}
        </Section>

        <Section title="Corretor responsável" id="responsavel">
          <p class="small t2">
            O WhatsApp do anúncio vai para esta pessoa enquanto ela estiver visível no site. Sem
            ninguém, vale o WhatsApp do site.
          </p>
          {responsible && !responsible.isPublic ? (
            <div class="alert alert-warn" role="status">
              <Icon name="alert" />
              <span safe>
                {`${responsible.name} está oculta no site: o anúncio usa o WhatsApp do site.`}
              </span>
            </div>
          ) : (
            ""
          )}
          {role === "broker" ? (
            <p data-responsible-readonly safe>
              {responsibleText}
            </p>
          ) : team.length === 0 ? (
            <p class="small">
              Ninguém na equipe ainda.
              {isOwner ? (
                <>
                  {" "}
                  <a href="/painel/site/equipe">Acrescentar pessoas à equipe</a>
                </>
              ) : (
                ""
              )}
            </p>
          ) : (
            <form method="post" action={`${action}/responsavel`} class="price-form">
              <CsrfField token={csrf} />
              <p>
                <label>
                  Corretor responsável
                  <select name="memberId">
                    <option value="" selected={!responsible}>
                      Ninguém (WhatsApp do site)
                    </option>
                    {team.map((member) => (
                      <option value={member.id} selected={member.id === responsible?.id} safe>
                        {member.isPublic ? member.name : `${member.name} (oculta no site)`}
                      </option>
                    ))}
                  </select>
                </label>
              </p>
              <button type="submit" class="btn btn-secondary btn-sm">
                Salvar responsável
              </button>
            </form>
          )}
        </Section>

        <PhotosSection
          propertyId={property.id}
          photos={photos}
          csrf={csrf}
          errors={state.photoErrors}
        />

        <Section title="Dados do imóvel" id="dados">
          <p safe>{characteristicsText(property)}</p>
          {location.city ? (
            <>
              <p>O anúncio mostra esta localização:</p>
              <LocationLine location={publicLocation(location)} />
            </>
          ) : (
            <p>Localização ainda não informada.</p>
          )}
          <form method="post" action={action} class="pn-form">
            <CsrfField token={csrf} />
            <PropertyFields
              values={propertyForm.values}
              errors={propertyForm.errors}
              places={await placesFor(propertyForm.values)}
            />
            <button type="submit" class="btn btn-primary">
              Salvar dados do imóvel
            </button>
          </form>
        </Section>

        <Section title="Campos adicionais" id="campos">
          {attributes.length === 0 ? (
            <p safe>{`Nenhum campo adicional para ${PROPERTY_TYPE_LABELS[property.type]}.`}</p>
          ) : (
            <form method="post" action={`${action}/campos`} class="pn-form">
              <CsrfField token={csrf} />
              <p>Deixe em branco o que não se aplica.</p>
              <AttributeValueFields
                attributes={attributes}
                values={attributeForm.values}
                errors={attributeForm.errors}
              />
              <button type="submit" class="btn btn-primary">
                Salvar campos adicionais
              </button>
            </form>
          )}
          {isOwner ? (
            <p>
              <a href={`${base}/campos`}>Configurar os campos de cada tipo</a>
            </p>
          ) : (
            ""
          )}
        </Section>

        <OwnerSection
          propertyId={property.id}
          propertyTitle={property.title}
          owner={owner}
          values={ownerForm.values}
          errors={ownerForm.errors}
          csrf={csrf}
          today={dateToBrasilia(new Date()).day}
          report={
            report.state === "ok" ? { ...report, url: reportUrl(baseUrl, report.key) } : report
          }
          notice={
            ownerAlert === undefined
              ? undefined
              : { text: ownerAlert, tone: ERROR_MESSAGES.has(ownerAlert) ? "err" : "ok" }
          }
        />
      </PanelPage>
    );
  };

  const notFound = (reply: FastifyReply) => reply.redirect(`${base}?aviso=nao-encontrado`, 303);
  const roleOf = (reply: FastifyReply) => panelOf(reply.request).user.role;

  app.get(
    "/:id",
    { schema: { params: PropertyParams, querystring: NoticeQuery } },
    async (request, reply) => {
      const property = await findProperty(db, request.params.id);
      if (!property) return notFound(reply);
      const notice = request.query.aviso ? NOTICES[request.query.aviso] : undefined;
      const attributes = await attributesOfProperty(db, property.id, property.type);
      const photos = await listPhotos(db, property.id);
      const owner = await findOwner(db, catalogActorOf(request), property.id);
      const report = await readReportLink(db, catalogActorOf(request), property.id, secret);
      return send(
        reply,
        await propertyPage(
          await shellOf(reply),
          property,
          attributes,
          roleOf(reply),
          photos,
          owner,
          report,
          {
            notice,
          },
        ),
      );
    },
  );

  /** Mostra a página do imóvel de novo, com o formulário que falhou preenchido. */
  async function rerender(
    reply: FastifyReply,
    id: string,
    state: PropertyPageState,
    status = 400,
  ): Promise<FastifyReply> {
    const property = await findProperty(db, id);
    if (!property) return notFound(reply);
    const attributes = await attributesOfProperty(db, property.id, property.type);
    const photos = await listPhotos(db, id);
    const owner = await findOwner(db, catalogActorOf(reply.request), id);
    const report = await readReportLink(db, catalogActorOf(reply.request), id, secret);
    return send(
      reply.code(status),
      await propertyPage(
        await shellOf(reply),
        property,
        attributes,
        roleOf(reply),
        photos,
        owner,
        report,
        state,
      ),
    );
  }

  app.post(
    "/:id",
    { schema: { params: PropertyParams, body: PropertyBody }, attachValidation: true },
    async (request, reply) => {
      const { id } = request.params;
      const values = formValues(request.body, PROPERTY_FIELDS);
      if (request.validationError) {
        return rerender(reply, id, { notice: INVALID_FORM, property: { values, errors: {} } });
      }
      if (request.body.acao === "municipios") {
        return rerender(reply, id, { property: { values, errors: {} } }, 200);
      }
      const parsed = parseProperty(
        values,
        await cityOf(values),
        await neighborhoodOf(values),
        await legacyNeighborhoodOf(db, id),
      );
      if (!parsed.ok) {
        return rerender(reply, id, {
          notice: FORM_ERROR,
          property: { values, errors: parsed.errors },
        });
      }
      if (!(await updateProperty(db, id, parsed.value))) return notFound(reply);
      // Com o município confirmado, o bairro digitado antes da lista vai para ela (#176).
      if (!parsed.value.neighborhoodId) await linkLegacyNeighborhoods(db);
      return reply.redirect(propertyUrl(id, "imovel-salvo"), 303);
    },
  );

  // ── Campos adicionais (ADR-007) ────────────────────────────────────────────

  app.post(
    "/:id/campos",
    { schema: { params: PropertyParams, body: AttributeValuesBody }, attachValidation: true },
    async (request, reply) => {
      const { id } = request.params;
      const property = await findProperty(db, id);
      if (!property) return notFound(reply);
      const attributes = await attributesOfProperty(db, id, property.type);
      const values = formValues(
        request.body,
        attributes.map((attribute) => attributeFieldName(attribute.id)),
      );
      if (request.validationError) {
        return rerender(reply, id, { notice: INVALID_FORM, attributes: { values, errors: {} } });
      }
      const parsed = parseAttributeValues(values, attributes);
      if (!parsed.ok) {
        return rerender(reply, id, {
          notice: FORM_ERROR,
          attributes: { values, errors: parsed.errors },
        });
      }
      if (!(await saveAttributeValues(db, id, parsed.value))) return notFound(reply);
      return reply.redirect(propertyUrl(id, "campos-salvos"), 303);
    },
  );

  // ── Ofertas ────────────────────────────────────────────────────────────────

  app.post(
    "/:id/ofertas",
    { schema: { params: PropertyParams, body: NewOfferBody }, attachValidation: true },
    async (request, reply) => {
      const { id } = request.params;
      const values = formValues(request.body, OFFER_FIELDS);
      if (request.validationError) {
        return rerender(reply, id, { notice: INVALID_FORM, newOffer: { values, errors: {} } });
      }
      const parsed = parseOffer(values);
      if (!parsed.ok) {
        return rerender(reply, id, {
          notice: FORM_ERROR,
          newOffer: { values, errors: parsed.errors },
        });
      }
      try {
        if ((await addOffer(db, id, parsed.value)) === "not-found") return notFound(reply);
      } catch (error) {
        if (!(error instanceof DuplicatePurposeError)) throw error;
        // O formulário só oferece as finalidades que faltam: o aviso vai no topo.
        return rerender(reply, id, {
          notice: "O imóvel já tem uma oferta com essa finalidade. Altere a oferta existente.",
        });
      }
      return reply.redirect(propertyUrl(id, "oferta-criada"), 303);
    },
  );

  app.post(
    "/:id/ofertas/:offerId/preco",
    { schema: { params: OfferParams, body: OfferPriceBody }, attachValidation: true },
    async (request, reply) => {
      const { id, offerId } = request.params;
      const values = formValues(request.body, ["price"]);
      const parsed = request.validationError ? null : parsePrice(values.price);
      if (!parsed?.ok) {
        return rerender(reply, id, {
          notice: parsed ? FORM_ERROR : INVALID_FORM,
          price: { offerId, values, errors: parsed?.ok === false ? parsed.errors : {} },
        });
      }
      if (!(await updateOfferPrice(db, id, offerId, parsed.value))) return notFound(reply);
      return reply.redirect(propertyUrl(id, "preco-salvo"), 303);
    },
  );

  app.post(
    "/:id/ofertas/:offerId/custos",
    { schema: { params: OfferParams, body: OfferTermsBody }, attachValidation: true },
    async (request, reply) => {
      const { id, offerId } = request.params;
      const values = formValues(request.body, OFFER_FIELDS.slice(2));
      const offer = await findOffer(db, id, offerId);
      if (!offer) return notFound(reply);
      if (request.validationError) {
        return rerender(reply, id, {
          notice: INVALID_FORM,
          terms: { offerId, values, errors: {} },
        });
      }
      const parsed = parseTerms(values, offer.purpose);
      if (!parsed.ok) {
        return rerender(reply, id, {
          notice: FORM_ERROR,
          terms: { offerId, values, errors: parsed.errors },
        });
      }
      if (!(await updateOfferTerms(db, id, offerId, parsed.value))) return notFound(reply);
      return reply.redirect(propertyUrl(id, "custos-salvos"), 303);
    },
  );

  app.post(
    "/:id/ofertas/:offerId/publicar",
    { schema: { params: OfferParams, body: CsrfBody } },
    async (request, reply) => {
      const { id, offerId } = request.params;
      const result = await publishOffer(db, id, offerId);
      if (result === "not-found") return notFound(reply);
      if (result === "changed") request.log.info("catálogo: oferta publicada");
      return reply.redirect(
        propertyUrl(id, result === "changed" ? "oferta-publicada" : "ja-publicada"),
        303,
      );
    },
  );

  app.post(
    "/:id/ofertas/:offerId/retirar",
    { schema: { params: OfferParams, body: CsrfBody } },
    async (request, reply) => {
      const { id, offerId } = request.params;
      const result = await withdrawOffer(db, id, offerId);
      if (result === "not-found") return notFound(reply);
      if (result === "changed") request.log.info("catálogo: oferta retirada");
      return reply.redirect(
        propertyUrl(id, result === "changed" ? "oferta-retirada" : "nao-publicada"),
        303,
      );
    },
  );

  for (const [path, available, notice] of [
    ["disponivel", true, "disponibilidade-confirmada"],
    ["indisponivel", false, "oferta-indisponivel"],
  ] as const) {
    app.post(
      `/:id/ofertas/:offerId/${path}`,
      { schema: { params: OfferParams, body: AvailabilityBody } },
      async (request, reply) => {
        const { id, offerId } = request.params;
        if (!(await setOfferAvailability(db, id, offerId, available))) return notFound(reply);
        request.log.info(`catálogo: disponibilidade ${available ? "confirmada" : "negada"}`);
        if (request.body.voltar === "inicio") {
          return reply.redirect(`/painel?aviso=${notice}#pendencias`, 303);
        }
        return reply.redirect(propertyUrl(id, notice), 303);
      },
    );
  }

  // ── Corretor responsável (#71) ─────────────────────────────────────────────

  // Só o dono e o assistente trocam o responsável; o corretor recebe 403 (#139).
  app.post(
    "/:id/responsavel",
    { schema: { params: PropertyParams, body: ResponsibleBody }, onRequest: denyBroker },
    async (request, reply) => {
      const memberId = request.body.memberId || null;
      const result = await setResponsibleMember(db, request.params.id, memberId);
      if (result === "not-found") return notFound(reply);
      if (result === "invalid-member") {
        return reply.redirect(propertyUrl(request.params.id, "nao-encontrado"), 303);
      }
      request.log.info("catálogo: corretor responsável salvo");
      return reply.redirect(propertyUrl(request.params.id, "responsavel-salvo"), 303);
    },
  );

  // ── Proprietário e autorização de venda (#171) ─────────────────────────────

  await app.register(ownerRoutes, {
    db,
    secret,
    rerender: (reply, id, owner, notice) =>
      rerender(reply, id, { notice: notice === "invalid" ? INVALID_FORM : FORM_ERROR, owner }, 400),
    redirectTo: (reply, id, aviso) => reply.redirect(`${propertyUrl(id, aviso)}#proprietario`, 303),
    notFound,
    shellOf,
  });

  // ── Ficha para imprimir e QR Code da placa (#155) ──────────────────────────

  await app.register(printRoutes, {
    db,
    site,
    baseUrl,
    unavailable: (reply, id) => reply.redirect(propertyUrl(id, "ficha-indisponivel"), 303),
    notFound,
  });

  // ── Divulgar nas redes (#172) ──────────────────────────────────────────────

  await app.register(shareRoutes, {
    db,
    site,
    baseUrl,
    unavailable: (reply, id) => reply.redirect(propertyUrl(id, "divulgar-indisponivel"), 303),
    notFound,
    shellOf,
  });

  // ── Fotos ──────────────────────────────────────────────────────────────────

  await app.register(photoRoutes, {
    db,
    storage,
    rerender: (reply, id, photoErrors, status) =>
      rerender(reply, id, { notice: FORM_ERROR_PHOTOS, photoErrors }, status),
    redirectTo: (reply, id, notice) => reply.redirect(propertyUrl(id, notice), 303),
    notFound,
    shellOf,
  });
};
